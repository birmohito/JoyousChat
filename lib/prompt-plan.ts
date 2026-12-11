// Builds and checks a user's 60-prompt plan from their questionnaire answers.
//
// Pure code: no AI, no database. The code decides every prompt's Learning Path step, depth level,
// support, invited effort, topic and situation; the model only writes the wording later
// (lib/prompt-writer.ts). Relative imports only, so this can be tested outside Next.js.

import {
  CATEGORY_TONES,
  GENERIC_SITUATIONS,
  LEARNING_PATHS,
  MAX_LEVEL,
  PLAN_LENGTH,
  PROMPTS_PER_LEVEL,
  SITUATIONS,
  SUPPORT_DROP_FROM,
  effortAt,
  isCategoryId,
  levelAt,
  midLevelPosition,
  scaffoldAt,
  startEffortFor,
  startScaffoldFor,
  startsLevel,
  type CategoryId,
  type Situation,
} from './prompt-framework'
import { FOCUS_AREA_LABELS, choiceLimits, linkedArea, withinLimits, type QuestionnaireResponses } from './questionnaire'

/** How the 30-day check-in moved support and effort away from the Pace table, from prompt `from` on. */
export interface CheckinAdjustment {
  from: number
  support: -1 | 0 | 1
  effort: -1 | 0
}

export interface PlanSettings {
  /** The prompt where each chosen category's Learning Path started (always at L1). */
  categoryStarts: Partial<Record<CategoryId, number>>
  startScaffold: number
  startEffort: number
  adjustment?: CheckinAdjustment | null
  /** Situations for a "Something else" focus area, proposed from the user's own words. */
  customSituations?: Situation[] | null
}

export interface Slot {
  position: number
  categoryId: CategoryId
  category: string
  stepName: string
  /** Depth level, which is also the step of the Learning Path (1-6). */
  level: number
  scaffold: number
  effort: number
  focusAreaId: string | null
  focusArea: string | null
  situation: string | null
}

// --- Reading the answers -------------------------------------------------------------------

export function chosenCategoryIds(answers: QuestionnaireResponses): CategoryId[] {
  const goals = withinLimits(answers).journaling_goals
  return Array.isArray(goals) ? goals.filter(isCategoryId) : []
}

type Area = { id: string; label: string }

export function chosenAreas(answers: QuestionnaireResponses): Area[] {
  const areas = withinLimits(answers).focus_areas
  if (!Array.isArray(areas)) return []
  return areas
    .map(id => {
      if (id === 'other') {
        const own = typeof answers.focus_areas_other === 'string' ? answers.focus_areas_other.trim() : ''
        return own ? { id, label: own } : null
      }
      return FOCUS_AREA_LABELS[id] ? { id, label: FOCUS_AREA_LABELS[id] } : null
    })
    .filter((a): a is Area => a !== null)
}

export function hasOwnFocusArea(answers: QuestionnaireResponses) {
  return chosenAreas(answers).some(a => a.id === 'other')
}

/** The topics a category is practised in: the linked one for two pairs, otherwise every chosen topic. */
function areasForCategory(answers: QuestionnaireResponses, categoryId: CategoryId): Area[] {
  const areas = chosenAreas(answers)
  if (chosenCategoryIds(answers).length < 2 || areas.length < 2) return areas
  const linked = linkedArea(answers, categoryId)
  return areas.filter(a => a.id === linked)
}

// --- Settings ------------------------------------------------------------------------------

function startsOf(settings: PlanSettings): number[] {
  return Object.values(settings.categoryStarts)
}

export function initialSettings(answers: QuestionnaireResponses): PlanSettings {
  const experience = answers.experience_level as string | undefined
  return {
    categoryStarts: Object.fromEntries(chosenCategoryIds(answers).map(id => [id, 1])),
    startScaffold: startScaffoldFor(experience, answers.writing_ease as string | undefined),
    startEffort: startEffortFor(experience),
    adjustment: null,
  }
}

/**
 * Settings after new answers (the 30-day check-in or a retake), for prompts from `fromPosition` on.
 * Categories the user keeps continue at their level; a new one starts at L1. Support and effort do not
 * restart, and the depth pace never changes. At the check-in, `difficulty` moves support and effort
 * away from the Pace table for the remaining prompts.
 */
export function settingsAfterNewAnswers(
  previous: PlanSettings,
  answers: QuestionnaireResponses,
  fromPosition: number,
  difficulty?: string,
): PlanSettings {
  const settings: PlanSettings = {
    ...initialSettings(answers),
    adjustment: previous.adjustment ?? null,
    customSituations: previous.customSituations,
    categoryStarts: Object.fromEntries(
      chosenCategoryIds(answers).map(id => [id, previous.categoryStarts[id] ?? fromPosition]),
    ),
  }
  if (difficulty === 'too_hard') settings.adjustment = { from: fromPosition, support: 1, effort: -1 }
  if (difficulty === 'too_easy') {
    // Less support makes prompts harder, so it waits if a new level starts right now.
    const starts = startsOf(settings)
    const from = startsLevel(fromPosition, starts) ? midLevelPosition(fromPosition, starts) : fromPosition
    settings.adjustment = { from, support: -1, effort: 0 }
  }
  return settings
}

const clamp = (value: number, max: number) => Math.min(max, Math.max(1, value))

/** Support on this prompt: the Pace table, moved by the check-in answer. */
export function supportFor(position: number, settings: PlanSettings): number {
  const table = scaffoldAt(position, settings.startScaffold, midLevelPosition(SUPPORT_DROP_FROM, startsOf(settings)))
  const a = settings.adjustment
  return clamp(table + (a && position >= a.from ? a.support : 0), 4)
}

/** Invited effort on this prompt: the Pace table, moved by the check-in answer. */
export function effortFor(position: number, settings: PlanSettings): number {
  const a = settings.adjustment
  return clamp(effortAt(position, settings.startEffort) + (a && position >= a.from ? a.effort : 0), 4)
}

// --- Building -----------------------------------------------------------------------------

function situationsFor(areaId: string | null, settings: PlanSettings): Situation[] {
  if (areaId === 'other') return settings.customSituations ?? []
  return (areaId && SITUATIONS[areaId]) || []
}

function comboKey(s: Pick<Slot, 'categoryId' | 'level' | 'focusAreaId' | 'situation'>) {
  return [s.categoryId, s.level, s.focusAreaId, s.situation].join('|')
}

/**
 * Builds the slots for positions `fromPosition`..60. `history` holds the slots already sent,
 * so rotations continue from where they left off and no combination is repeated.
 */
export function buildSlots(
  answers: QuestionnaireResponses,
  settings: PlanSettings,
  fromPosition = 1,
  history: Slot[] = [],
): Slot[] {
  const categories = Object.keys(settings.categoryStarts) as CategoryId[]
  if (!categories.length) return []

  const used = new Set(history.map(comboKey))
  let lastCategory: CategoryId | null = history.at(-1)?.categoryId ?? null
  // Per-category topic rotation and per-topic situation rotation continue from history.
  const areaTurn = new Map<string, number>()
  const situationTurn = new Map<string, number>()
  for (const s of history) {
    areaTurn.set(s.categoryId, (areaTurn.get(s.categoryId) ?? 0) + 1)
    if (s.situation) situationTurn.set(String(s.focusAreaId), (situationTurn.get(String(s.focusAreaId)) ?? 0) + 1)
  }

  const nextCategory = (): CategoryId => {
    if (lastCategory === null || !categories.includes(lastCategory)) return categories[0]
    return categories[(categories.indexOf(lastCategory) + 1) % categories.length]
  }

  const slots: Slot[] = []

  // Next unused situation that fits the practice: the topic's own list first, then everyday ones.
  const pickSituation = (base: Omit<Slot, 'situation'>): string | null => {
    const tones = CATEGORY_TONES[base.categoryId]
    const fits = (list: Situation[]) => list.filter(x => !tones || tones.includes(x.tone)).map(x => x.text)
    const key = String(base.focusAreaId)
    const recent = [...history, ...slots].slice(-3).map(x => x.situation)
    const start = situationTurn.get(key) ?? 0
    for (const list of [fits(situationsFor(base.focusAreaId, settings)), fits(GENERIC_SITUATIONS)]) {
      const inOrder = list.map((_, i) => list[(start + i) % list.length])
      const free = inOrder.filter(situation => !used.has(comboKey({ ...base, situation })))
      // Not a situation from the last few prompts, so neighbouring prompts feel different.
      const situation = free.find(x => !recent.includes(x)) ?? free[0]
      if (situation) {
        situationTurn.set(key, start + 1)
        return situation
      }
    }
    return null // every combination used; the plan check reports it
  }

  for (let position = fromPosition; position <= PLAN_LENGTH; position++) {
    const categoryId = nextCategory()
    lastCategory = categoryId
    const path = LEARNING_PATHS[categoryId]
    const level = Math.min(MAX_LEVEL, levelAt(position, settings.categoryStarts[categoryId]))
    const areas = areasForCategory(answers, categoryId)
    const turn = areaTurn.get(categoryId) ?? 0
    areaTurn.set(categoryId, turn + 1)
    const area = areas.length ? areas[turn % areas.length] : null

    const base = {
      position,
      categoryId,
      category: path.name,
      stepName: path.steps[level - 1].name,
      level,
      scaffold: supportFor(position, settings),
      effort: effortFor(position, settings),
      focusAreaId: area?.id ?? null,
      focusArea: area?.label ?? null,
    }
    const slot: Slot = { ...base, situation: pickSituation(base) }
    used.add(comboKey(slot))
    slots.push(slot)
  }
  return slots
}

// --- Check 2: every plan, when it is created and when the check-in changes it -----------------------

/** Returns a list of problems; an empty list means the plan follows the framework. */
export function checkPlan(
  slots: Slot[],
  settings: PlanSettings,
  answers: QuestionnaireResponses,
  history: Slot[] = [],
): string[] {
  const problems: string[] = []
  const all = [...history, ...slots]
  const starts = startsOf(settings)
  const categories = Object.keys(settings.categoryStarts) as CategoryId[]
  const distinct = (values: (string | null)[]) => [...new Set(values)]

  // 60 prompts, and as many categories and topics as the Q1 answer allows.
  all.forEach((s, i) => {
    if (s.position !== i + 1) problems.push(`positions are not in order (found ${s.position} at index ${i})`)
  })
  if (all.length !== PLAN_LENGTH) problems.push(`plan has ${all.length} prompts, expected ${PLAN_LENGTH}`)
  const limits = choiceLimits(answers)
  const areaIds = distinct(slots.map(s => s.focusAreaId))
  if (distinct(slots.map(s => s.categoryId)).length > limits.journaling_goals) problems.push('more categories than Q1 allows')
  if (areaIds.length > limits.focus_areas) problems.push('more topics than Q1 allows')

  // Every Learning Path starts at L1, moves up one level at a time and never goes down.
  const lastLevel = new Map<CategoryId, number>()
  for (const s of all) {
    // A category added by new answers begins again at L1, even if it was in an earlier part of the plan.
    if (s === slots[0]) for (const id of categories) if (settings.categoryStarts[id]! >= s.position) lastLevel.delete(id)
    const previous = lastLevel.get(s.categoryId) ?? 0
    if (s.level !== previous && s.level !== previous + 1) problems.push(`prompt ${s.position}: ${s.category} went from L${previous} to L${s.level}`)
    lastLevel.set(s.categoryId, s.level)
  }

  // Support and effort follow the Pace table and the check-in answer; support never drops where a level starts.
  slots.forEach((s, i) => {
    if (s.scaffold !== supportFor(s.position, settings)) problems.push(`prompt ${s.position}: support S${s.scaffold} is off schedule`)
    if (s.effort !== effortFor(s.position, settings)) problems.push(`prompt ${s.position}: effort IE-${s.effort} is off schedule`)
    const before = i > 0 ? slots[i - 1] : history.at(-1)
    if (!before) return
    if (s.scaffold < before.scaffold && startsLevel(s.position, starts)) problems.push(`prompt ${s.position}: support drops where a new level starts`)
    if (i > 0 && s.effort > before.effort && s.position !== 21 && s.position !== 41) problems.push(`prompt ${s.position}: effort rises outside prompts 21 and 41`)
  })
  // Nobody can receive more than 30 prompts in the first 30 days, so prompts 1-30 share one support level.
  if (!history.length && distinct(slots.slice(0, 30).map(s => `S${s.scaffold}`)).length > 1) problems.push('support changes within the first 30 days')

  // Two categories take turns, and each one stays with the topic it is linked to.
  if (categories.length > 1) {
    all.forEach((s, i) => {
      if (i > 0 && i >= history.length && s.categoryId === all[i - 1].categoryId) problems.push(`prompt ${s.position}: same category twice in a row`)
    })
    for (const id of categories) {
      const topics = distinct(slots.filter(s => s.categoryId === id).map(s => s.focusAreaId))
      if (topics.length > 1) problems.push(`${id} is spread over ${topics.length} topics`)
      else if (areaIds.length > 1 && topics[0] !== linkedArea(answers, id)) problems.push(`${id} is not with the topic it was linked to`)
    }
  }

  // Every full level splits evenly: 5 prompts per pair, or 5 per topic for one category with two topics.
  for (const id of categories) {
    const start = settings.categoryStarts[id]!
    for (let from = start; from + PROMPTS_PER_LEVEL - 1 <= PLAN_LENGTH; from += PROMPTS_PER_LEVEL) {
      if (from < (slots[0]?.position ?? 1)) continue
      const block = slots.filter(s => s.categoryId === id && s.position >= from && s.position < from + PROMPTS_PER_LEVEL)
      const groups = distinct(block.map(s => s.focusAreaId)).map(a => block.filter(s => s.focusAreaId === a).length)
      const expected = PROMPTS_PER_LEVEL / Math.max(categories.length, areaIds.length)
      if (groups.some(n => n !== expected)) problems.push(`prompts ${from}-${from + 9}: ${id} is split ${groups.join('/')}, expected ${expected} each`)
    }
  }

  // Every prompt has a situation that fits its practice, and no step, topic and situation repeats.
  const toneOf = new Map<string, string>()
  for (const x of [...Object.values(SITUATIONS).flat(), ...GENERIC_SITUATIONS, ...(settings.customSituations ?? [])]) toneOf.set(x.text, x.tone)
  for (const s of slots) {
    const tones = CATEGORY_TONES[s.categoryId]
    const tone = s.situation ? toneOf.get(s.situation) : undefined
    if (!s.situation) problems.push(`prompt ${s.position}: no situation left for ${s.category}`)
    if (tones && tone && !tones.includes(tone as never)) problems.push(`prompt ${s.position}: "${s.situation}" does not fit ${s.category}`)
  }
  const seen = new Map<string, number>()
  for (const s of all) {
    const key = comboKey(s)
    if (seen.has(key)) problems.push(`prompts ${seen.get(key)} and ${s.position}: same step, topic and situation`)
    seen.set(key, s.position)
  }
  return problems
}

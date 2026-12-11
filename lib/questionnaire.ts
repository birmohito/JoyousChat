// Onboarding questionnaire, as specified in the "Onboarding questionnaire" tab of the Joyous design doc.
// Answers are stored as stable values (not display labels) so copy can change without breaking saved data.
// Shared by the client questionnaire and the server prompt code, so keep this file free of server-only imports.

export type QuestionnaireResponses = Record<string, string | string[]>

export interface ChoiceOption {
  value: string
  label: string
  /** Shown under the label, e.g. why an option is recommended. */
  hint?: string
  /** Taxonomy category this answer maps to (Q5 only). */
  category?: string
  /** A shorter name, used where two choices are shown together (the pairing question). */
  short?: string
}

interface BaseQuestion {
  key: string
  question: string
  description?: string
}

export interface SingleChoiceQuestion extends BaseQuestion {
  kind: 'single'
  options: ChoiceOption[]
  /** Values to badge as "Recommended for you", based on earlier answers. */
  recommended?: (answers: QuestionnaireResponses) => string[]
}

export interface MultiChoiceQuestion extends BaseQuestion {
  kind: 'multi'
  options: ChoiceOption[]
  /** For Q4 and Q5 this is replaced by the limit that goes with the Q1 answer (see stepsFor). */
  maxSelect: number
  /** Option value that reveals a free-text box; its text is saved under `${key}_other`. */
  otherValue?: string
}

export interface AnchorQuestion extends BaseQuestion {
  kind: 'anchor'
}

export interface TextQuestion extends BaseQuestion {
  kind: 'text'
  prefix: string
  examples: string[]
  optional: true
}

export type Question = SingleChoiceQuestion | MultiChoiceQuestion | AnchorQuestion | TextQuestion

export const WEEKDAYS = [
  { value: 'mon', label: 'Mon' },
  { value: 'tue', label: 'Tue' },
  { value: 'wed', label: 'Wed' },
  { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' },
  { value: 'sat', label: 'Sat' },
  { value: 'sun', label: 'Sun' },
] as const

export const DAY_PRESETS: { label: string; days: string[] }[] = [
  { label: 'Every day', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
  { label: 'Weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  { label: 'Every other day', days: ['mon', 'wed', 'fri', 'sun'] },
  { label: '3 days a week', days: ['mon', 'wed', 'fri'] },
]

/** Q7's day selector is pre-filled from the Q6 frequency. */
export function defaultDaysForFrequency(frequency: string | undefined): string[] {
  switch (frequency) {
    case 'every_day':
      return DAY_PRESETS[0].days
    case 'every_other_day':
      return DAY_PRESETS[2].days
    case 'three_days':
      return DAY_PRESETS[3].days
    default:
      return []
  }
}

export const ANCHOR_EXAMPLES = [
  'pour my morning coffee',
  'finish lunch',
  'get on my commute home',
  'brush my teeth at night',
]

export const STEPS: { section: string; questions: Question[] }[] = [
  {
    section: 'Your journaling experience',
    questions: [
      {
        kind: 'single',
        key: 'experience_level',
        question: 'How would you describe your journaling experience?',
        options: [
          { value: 'brand_new', label: "Brand new, I've never journaled before" },
          { value: 'tried_never_stuck', label: "I've tried it, but it never stuck" },
          { value: 'regular', label: 'I journal fairly regularly' },
          { value: 'experienced', label: "I'm experienced and want to deepen my practice" },
        ],
      },
      {
        kind: 'single',
        key: 'writing_ease',
        question: 'How easy is it for you to put your thoughts and feelings into words?',
        options: [
          {
            value: 'easy',
            label: 'Easy, the words usually come and I can describe how I feel and what I think most of the time',
          },
          {
            value: 'needs_a_start',
            label:
              'Fine once I get started; starting from a blank page is hard, but once I have a question or topic, I can describe my thoughts and feelings',
          },
          {
            value: 'jumbled',
            label:
              "I often don't know what to write. I have a lot on my mind, but my thoughts feel jumbled and I struggle to pick what matters or put it into sentences",
          },
          {
            value: 'hard_naming_feelings',
            label: 'Hard, I can describe what happened, but I struggle to name how I feel about it',
          },
        ],
      },
      {
        kind: 'multi',
        key: 'barriers',
        question: 'What has gotten in the way of journaling consistently, or what do you think might?',
        maxSelect: 3,
        otherValue: 'other',
        options: [
          { value: 'forgetting', label: "I forget, or don't have a set time for it" },
          { value: 'no_time', label: "I don't have much time in general" },
          { value: 'blank_page', label: "I stare at a blank page and don't know what to write" },
          { value: 'repetitive', label: 'It gets repetitive or boring' },
          { value: 'chore_guilt', label: 'It feels like a chore, or I feel guilty when I miss a day' },
          { value: 'privacy', label: 'I worry about my writing being private' },
          { value: 'uncomfortable_feelings', label: 'It brings up uncomfortable feelings' },
          { value: 'other', label: 'Something else' },
        ],
      },
    ],
  },
  {
    section: "What you'd like to focus on",
    questions: [
      {
        kind: 'multi',
        key: 'focus_areas',
        question: 'Which areas of your life would you most like your journal to focus on?',
        maxSelect: 2,
        otherValue: 'other',
        options: [
          { value: 'emotional_wellbeing', label: 'Stress, mood and emotional wellbeing', short: 'Stress and mood' },
          { value: 'relationships', label: 'Relationships, family and friends', short: 'Relationships' },
          { value: 'work_study', label: 'Work, study, or career', short: 'Work and study' },
          { value: 'health_routines', label: 'Physical health and daily routines', short: 'Health and routines' },
          { value: 'personal_growth', label: 'Personal growth and getting to know myself', short: 'Personal growth' },
          { value: 'other', label: 'Something else' },
        ],
      },
      {
        kind: 'multi',
        key: 'journaling_goals',
        question: 'Beyond building a steady journaling habit, what would you like it to help you with?',
        maxSelect: 2,
        options: [
          { value: 'goal_habit', label: 'Reach a goal or stick to a new habit', category: 'Goal Setting and Planning', short: 'Goals and habits' },
          {
            value: 'motivation_values',
            label: 'Stay motivated and clear about what matters to me',
            category: 'Motivation and Values',
            short: 'Motivation',
          },
          {
            value: 'process_emotions',
            label: 'Process my emotions whether positive or negative',
            category: 'Emotional Processing',
            short: 'Processing emotions',
          },
          {
            value: 'reframe',
            label: 'Identify and reframe unhelpful or negative ways of viewing situations, experiences, and emotions',
            category: 'Cognitive Reframing',
            short: 'Reframing',
          },
          { value: 'self_kindness', label: 'Practice kindness to myself when things go wrong', category: 'Self Compassion', short: 'Self-kindness' },
          {
            value: 'gratitude',
            label: 'Practice gratitude. Notice and appreciate the good things in my life',
            category: 'Gratitude',
            short: 'Gratitude',
          },
          { value: 'hopeful_future', label: 'Feel more hopeful about my future', category: 'Future Self and Optimism', short: 'Hope for the future' },
          { value: 'understand_self', label: 'Understand myself better', category: 'Reflective Self Discovery', short: 'Understanding myself' },
          { value: 'creative', label: 'Express myself creatively and have fun', category: 'Creative Writing', short: 'Creative writing' },
        ],
      },
    ],
  },
  {
    section: 'Your journaling rhythm',
    questions: [
      {
        kind: 'single',
        key: 'starting_frequency',
        question: 'For your first two weeks, how often would you like to journal?',
        description: "You'll build up from here, so start with what feels easy.",
        options: [
          { value: 'every_day', label: 'Every day', hint: "Recommended if you're experienced and want to deepen your practice" },
          {
            value: 'every_other_day',
            label: 'Every other day',
            hint: 'Recommended if you already journal fairly regularly and want a steady rhythm with rest days in between',
          },
          {
            value: 'three_days',
            label: '3 days a week',
            hint: "Recommended if you're new to journaling or it hasn't stuck before. This is the minimum we suggest for building a habit.",
          },
        ],
        recommended: answers => {
          const level = answers.experience_level
          if (level === 'experienced') return ['every_day']
          if (level === 'regular') return ['every_other_day']
          if (level === 'brand_new' || level === 'tried_never_stuck') return ['three_days']
          return []
        },
      },
      {
        kind: 'anchor',
        key: 'habit_anchor',
        question: 'Pick a moment in your day to anchor journaling to.',
        description:
          "Choose something you already do at about the same time every day, like making coffee, finishing lunch or getting into bed. We'll send your reminder when it usually happens.",
      },
      {
        kind: 'text',
        key: 'fallback_plan',
        optional: true,
        question: "Let's think of a fallback plan.",
        description:
          'Write down a small and easy action you can do in case you miss your journaling day. This will help account for obstacles you may face on a daily basis and protect you from accumulating missed entries.',
        prefix: 'If I miss my scheduled journaling session, I will…',
        examples: [
          'do a 2-minute check-in before bed',
          'journal at lunch instead',
          'write down 2 keywords: one for a feeling and one for the situation it connects to',
        ],
      },
    ],
  },
]

export const ALL_QUESTIONS = STEPS.flatMap(step => step.questions)

/**
 * The 30-day check-in: how the prompts feel, plus the focus and rhythm questions, pre-filled with the
 * person's current answers so they only change what they want to.
 */
const CHECKIN_FOCUS_KEYS = ['focus_areas', 'journaling_goals']
const CHECKIN_RHYTHM_KEYS = ['starting_frequency', 'habit_anchor']
const CHECKIN_STEPS: { section: string; questions: Question[] }[] = [
  {
    section: '30-day check-in',
    questions: [
      {
        kind: 'single',
        key: 'checkin_difficulty',
        question: 'How have your prompts felt so far?',
        description: "You've been journaling with us for a month. Your answers shape the rest of your prompts.",
        options: [
          { value: 'too_easy', label: 'A bit too easy', hint: 'Prompts will give you a little less guidance' },
          { value: 'about_right', label: 'About right', hint: 'Your plan continues at the same pace' },
          { value: 'too_hard', label: 'Too much', hint: 'Prompts will give you more support and ask for a little less' },
        ],
      },
    ],
  },
  { section: 'Your focus', questions: ALL_QUESTIONS.filter(q => CHECKIN_FOCUS_KEYS.includes(q.key)) },
  { section: 'Your rhythm', questions: ALL_QUESTIONS.filter(q => CHECKIN_RHYTHM_KEYS.includes(q.key)) },
]

// --- How many topics (Q4) and categories (Q5) a person can choose --------------------------------

/**
 * The limit depends on Q1. Brand new / Tried: one category and one topic, with an optional second topic
 * from the 30-day check-in on. Regular: one category, two topics. Experienced: two of each, linked in pairs.
 */
export function choiceLimits(answers: QuestionnaireResponses): { focus_areas: number; journaling_goals: number } {
  if (answers.experience_level === 'experienced') return { focus_areas: 2, journaling_goals: 2 }
  if (answers.experience_level === 'regular' || answers.checkin_difficulty) return { focus_areas: 2, journaling_goals: 1 }
  return { focus_areas: 1, journaling_goals: 1 }
}

function limitNote(key: string, answers: QuestionnaireResponses): string | undefined {
  const level = answers.experience_level
  const isNovice = level === 'brand_new' || level === 'tried_never_stuck'
  if (key === 'focus_areas') {
    if (isNovice && answers.checkin_difficulty) return 'You can add a second area now if you want more variety. What you practise stays the same.'
    if (isNovice) return "One area is enough while you build the habit. You can add a second one at your 30-day check-in."
    return undefined
  }
  if (level === 'experienced') return 'If you choose two, your prompts will take turns between them.'
  return 'Your prompts will build on this one step by step, so pick what matters most right now.'
}

/** Q4 topics by value, for the plan and the prompts. */
export const FOCUS_AREA_LABELS: Record<string, string> = optionMap('focus_areas', o => o.label)
const AREA_SHORT = optionMap('focus_areas', o => o.short ?? o.label)
const GOAL_SHORT = optionMap('journaling_goals', o => o.short ?? o.label)

function optionMap(key: string, pick: (option: ChoiceOption) => string): Record<string, string> {
  const question = ALL_QUESTIONS.find(q => q.key === key)
  return question?.kind === 'multi' ? Object.fromEntries(question.options.map(o => [o.value, pick(o)])) : {}
}

const asList = (value: string | string[] | undefined) => (Array.isArray(value) ? value : [])

/** The two ways to link two categories with two topics; empty when there is nothing to choose. */
function pairingOptions(answers: QuestionnaireResponses): ChoiceOption[] {
  const goals = asList(answers.journaling_goals)
  const areas = asList(answers.focus_areas)
  if (choiceLimits(answers).journaling_goals < 2 || goals.length !== 2 || areas.length !== 2) return []
  const own = typeof answers.focus_areas_other === 'string' ? answers.focus_areas_other.trim() : ''
  const areaName = (id: string) => (id === 'other' && own ? own : (AREA_SHORT[id] ?? id))
  return [areas, [...areas].reverse()].map(order => ({
    value: goals.map((goal, i) => `${goal}:${order[i]}`).join('|'),
    label: goals.map((goal, i) => `${GOAL_SHORT[goal] ?? goal} → ${areaName(order[i])}`).join('\n'),
  }))
}

/** The topic a category is linked to, for someone with two categories and two topics. */
export function linkedArea(answers: QuestionnaireResponses, categoryId: string): string | null {
  const options = pairingOptions(answers)
  const chosen = options.find(o => o.value === answers.pairing) ?? options[0]
  return chosen?.value.split('|').map(pair => pair.split(':')).find(([goal]) => goal === categoryId)?.[1] ?? null
}

/** Trims choices that go over the Q1 limit, and drops a pairing that no longer matches the choices. */
export function withinLimits(answers: QuestionnaireResponses): QuestionnaireResponses {
  const limits = choiceLimits(answers)
  const trimmed = { ...answers }
  for (const key of ['focus_areas', 'journaling_goals'] as const) {
    if (asList(answers[key]).length > limits[key]) trimmed[key] = asList(answers[key]).slice(0, limits[key])
  }
  if (trimmed.pairing && !pairingOptions(trimmed).some(o => o.value === trimmed.pairing)) delete trimmed.pairing
  return trimmed
}

/** The questions to show, given the answers so far: Q4 and Q5 limits follow Q1, and pairs are linked if needed. */
export function stepsFor(mode: 'onboarding' | 'checkin', answers: QuestionnaireResponses) {
  const limits = choiceLimits(answers)
  const options = pairingOptions(answers)
  const pairing: Question = {
    kind: 'single',
    key: 'pairing',
    question: 'How would you like to combine them?',
    description: "You'll work on two pairs side by side, taking turns between them.",
    options,
  }
  return (mode === 'checkin' ? CHECKIN_STEPS : STEPS).map(step => ({
    ...step,
    questions: step.questions.flatMap((q): Question[] => {
      if (q.kind !== 'multi' || (q.key !== 'focus_areas' && q.key !== 'journaling_goals')) return [q]
      const limited = { ...q, maxSelect: limits[q.key], description: limitNote(q.key, answers) }
      if (q.key === 'focus_areas' && limits.focus_areas === 1) limited.question = q.question.replace('areas', 'area')
      return q.key === 'journaling_goals' && options.length ? [limited, pairing] : [limited]
    }),
  }))
}

/** "08:00" -> "8:00 am" */
export function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return time
  const suffix = h >= 12 ? 'pm' : 'am'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`
}

export function formatDays(days: string[]): string {
  if (days.length === 7) return 'every day'
  const ordered = WEEKDAYS.filter(d => days.includes(d.value)).map(d => d.label)
  return ordered.join(' / ')
}

/** The if-then confirmation sentence shown after Q7, e.g. "After I pour my morning coffee (around 8:00 am, Mon / Wed / Fri), I'll open JoyousChat." */
export function anchorSentence(answers: QuestionnaireResponses): string | null {
  const activity = typeof answers.anchor_activity === 'string' ? answers.anchor_activity.trim() : ''
  const time = typeof answers.anchor_time === 'string' ? answers.anchor_time : ''
  const days = Array.isArray(answers.anchor_days) ? answers.anchor_days : []
  if (!activity || !time || days.length === 0) return null
  return `After I ${activity} (around ${formatTime(time)}, ${formatDays(days)}), I'll open JoyousChat.`
}

function labelFor(question: Question, value: string): string {
  if (question.kind !== 'single' && question.kind !== 'multi') return value
  return question.options.find(o => o.value === value)?.label ?? value
}

/**
 * Turns saved answers into readable lines for the LLM, using the question wording and option labels.
 * Pass `keys` to include only some questions.
 */
export function describeResponses(answers: QuestionnaireResponses, keys?: string[]): string {
  const lines: string[] = []
  for (const q of ALL_QUESTIONS) {
    if (keys && !keys.includes(q.key)) continue
    if (q.kind === 'anchor') {
      const sentence = anchorSentence(answers)
      if (sentence) lines.push(`Habit anchor: ${sentence}`)
      continue
    }
    const raw = answers[q.key]
    if (raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0)) continue
    if (q.kind === 'text') {
      lines.push(`${q.prefix} ${raw}`)
      continue
    }
    const values = Array.isArray(raw) ? raw : [raw]
    const labels = values.map(v => {
      if (q.kind === 'multi' && v === q.otherValue) {
        const other = answers[`${q.key}_other`]
        return typeof other === 'string' && other.trim() ? `Something else: ${other.trim()}` : 'Something else'
      }
      return labelFor(q, v)
    })
    lines.push(`${q.question} ${labels.join('; ')}`)
  }
  return lines.join('\n')
}

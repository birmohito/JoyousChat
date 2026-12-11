// Server-side only: database work for prompt plans. Imported from server actions.
//
// A plan holds 60 planned prompts. They are written in the background in batches, delivered one at a
// time (and crossed off), and re-planned from new questionnaire answers at the 30-day check-in.

import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { db } from './db'
import { planPrompts, promptPlans, questionnaireResponses } from './db/schema'
import { CHECKIN_AFTER_DAYS, PLAN_LENGTH, type CategoryId, type Situation } from './prompt-framework'
import {
  buildSlots,
  checkPlan,
  chosenAreas,
  hasOwnFocusArea,
  initialSettings,
  settingsAfterNewAnswers,
  type CheckinAdjustment,
  type PlanSettings,
  type Slot,
} from './prompt-plan'
import { proposeSituations, writeAndCheck, type EarlierPrompt } from './prompt-writer'
import { withinLimits, type QuestionnaireResponses } from './questionnaire'

type PlanRow = typeof promptPlans.$inferSelect
type PlanPromptRow = typeof planPrompts.$inferSelect
type AnswersRow = { id: string; responses: QuestionnaireResponses }

const WRITE_BATCH = 10

export async function latestAnswersRow(userId: string): Promise<AnswersRow | null> {
  const [row] = await db
    .select({ id: questionnaireResponses.id, responses: questionnaireResponses.responses })
    .from(questionnaireResponses)
    .where(eq(questionnaireResponses.userId, userId))
    .orderBy(desc(questionnaireResponses.completedAt))
    .limit(1)
  return row ? { id: row.id, responses: row.responses as QuestionnaireResponses } : null
}

export async function getActivePlan(userId: string): Promise<PlanRow | null> {
  const [plan] = await db
    .select()
    .from(promptPlans)
    .where(and(eq(promptPlans.userId, userId), eq(promptPlans.status, 'active')))
    .limit(1)
  return plan ?? null
}

function settingsOf(plan: PlanRow): PlanSettings {
  return {
    categoryStarts: plan.categoryStarts as PlanSettings['categoryStarts'],
    startScaffold: plan.startScaffold,
    startEffort: plan.startEffort,
    adjustment: plan.checkinAdjustment as CheckinAdjustment | null,
    customSituations: (plan.customSituations as Situation[] | null) ?? null,
  }
}

function rowToSlot(row: PlanPromptRow): Slot {
  return {
    position: row.position,
    categoryId: row.categoryId as CategoryId,
    category: row.category,
    stepName: row.stepName,
    level: row.level,
    scaffold: row.scaffold,
    effort: row.effort,
    focusAreaId: row.focusAreaId,
    focusArea: row.focusArea,
    situation: row.situation,
  }
}

function slotToRow(slot: Slot, planId: string, userId: string, questionnaireResponseId: string) {
  return {
    id: crypto.randomUUID(),
    planId,
    userId,
    questionnaireResponseId,
    position: slot.position,
    categoryId: slot.categoryId,
    category: slot.category,
    stepName: slot.stepName,
    level: slot.level,
    scaffold: slot.scaffold,
    effort: slot.effort,
    focusAreaId: slot.focusAreaId,
    focusArea: slot.focusArea,
    situation: slot.situation,
  }
}

async function customSituationsFor(answers: QuestionnaireResponses): Promise<Situation[] | null> {
  if (!hasOwnFocusArea(answers)) return null
  const own = chosenAreas(answers).find(a => a.id === 'other')!.label
  return proposeSituations(own).catch(() => null) // falls back to everyday situations
}

/** The check-in is offered once per plan, 30 calendar days after it starts, however many prompts were sent. */
function isCheckinDue(plan: PlanRow, now = new Date()): boolean {
  const day = (date: Date) => Math.floor(date.getTime() / 86_400_000)
  return !plan.checkinAt && day(now) - day(plan.createdAt) >= CHECKIN_AFTER_DAYS
}

/**
 * New answers as they should be saved: within the limits that go with Q1, and with the check-in question
 * only when a check-in is due (it also unlocks a second topic for newer journalers).
 */
export async function acceptedAnswers(userId: string, answers: QuestionnaireResponses): Promise<QuestionnaireResponses> {
  const accepted = { ...answers }
  if (accepted.checkin_difficulty) {
    const plan = await getActivePlan(userId)
    if (!plan || !isCheckinDue(plan)) delete accepted.checkin_difficulty
  }
  return withinLimits(accepted)
}

/** Creates a new active plan from the given answers. Returns the existing one if another request won the race. */
export async function createPlan(userId: string, answersRow: AnswersRow): Promise<PlanRow> {
  const answers = answersRow.responses
  const settings: PlanSettings = { ...initialSettings(answers), customSituations: await customSituationsFor(answers) }
  const slots = buildSlots(answers, settings)
  const problems = checkPlan(slots, settings, answers)
  if (problems.length) console.error('[plan] plan check found problems:', problems)

  const planId = crypto.randomUUID()
  try {
    await db.transaction(async tx => {
      await tx.insert(promptPlans).values({
        id: planId,
        userId,
        questionnaireResponseId: answersRow.id,
        categoryStarts: settings.categoryStarts,
        startScaffold: settings.startScaffold,
        startEffort: settings.startEffort,
        customSituations: settings.customSituations ?? null,
      })
      await tx.insert(planPrompts).values(slots.map(s => slotToRow(s, planId, userId, answersRow.id)))
    })
  } catch (error) {
    const existing = await getActivePlan(userId)
    if (existing) return existing
    throw error
  }
  return (await getActivePlan(userId))!
}

/** The user's active plan, creating one from their latest answers (or a fresh one after a finished plan). */
export async function ensureActivePlan(userId: string, answersRow: AnswersRow): Promise<PlanRow> {
  return (await getActivePlan(userId)) ?? createPlan(userId, answersRow)
}

async function answersById(id: string): Promise<QuestionnaireResponses> {
  const [row] = await db
    .select({ responses: questionnaireResponses.responses })
    .from(questionnaireResponses)
    .where(eq(questionnaireResponses.id, id))
    .limit(1)
  return (row?.responses as QuestionnaireResponses) ?? {}
}

/** The app's own written prompts in this plan (never anything the user wrote), for continuity and to avoid repeats. */
async function earlierPrompts(planId: string, excludeIds: string[] = []): Promise<EarlierPrompt[]> {
  const rows = await db
    .select({ id: planPrompts.id, position: planPrompts.position, category: planPrompts.category, stepName: planPrompts.stepName, prompt: planPrompts.prompt, status: planPrompts.status })
    .from(planPrompts)
    .where(eq(planPrompts.planId, planId))
    .orderBy(asc(planPrompts.position))
  return rows
    .filter(r => r.prompt && r.status !== 'replaced' && !excludeIds.includes(r.id))
    .map(r => ({ position: r.position, category: r.category, stepName: r.stepName, prompt: r.prompt! }))
}

async function writeRows(planId: string, rows: PlanPromptRow[]) {
  // Rows in one batch normally share the same answers; group them just in case.
  const groups = new Map<string, PlanPromptRow[]>()
  for (const row of rows) groups.set(row.questionnaireResponseId, [...(groups.get(row.questionnaireResponseId) ?? []), row])
  for (const [answersId, group] of groups) {
    const written = await writeAndCheck(group.map(rowToSlot), await answersById(answersId), await earlierPrompts(planId, group.map(r => r.id)))
    for (const w of written) {
      const row = group.find(r => r.position === w.position)
      if (!row) continue
      await db
        .update(planPrompts)
        .set({ prompt: w.prompt, flagged: w.flagged, writtenAt: new Date() })
        .where(and(eq(planPrompts.id, row.id), isNull(planPrompts.prompt)))
    }
  }
}

/** Makes sure a prompt has its wording, writing it now if the background writer has not reached it yet. */
export async function ensureWritten(plan: PlanRow, row: PlanPromptRow): Promise<string> {
  if (row.prompt) return row.prompt
  await writeRows(plan.id, [row])
  const [fresh] = await db.select({ prompt: planPrompts.prompt }).from(planPrompts).where(eq(planPrompts.id, row.id)).limit(1)
  if (!fresh?.prompt) throw new Error('The prompt could not be written')
  return fresh.prompt
}

const writing = new Set<string>()

/** Writes every remaining prompt of the plan in batches. Safe to call repeatedly; runs in the background. */
export async function writeAhead(planId: string) {
  if (writing.has(planId)) return
  writing.add(planId)
  try {
    for (let round = 0; round < Math.ceil(PLAN_LENGTH / WRITE_BATCH) + 2; round++) {
      const rows = await db
        .select()
        .from(planPrompts)
        .where(and(eq(planPrompts.planId, planId), eq(planPrompts.status, 'upcoming'), isNull(planPrompts.prompt)))
        .orderBy(asc(planPrompts.position))
        .limit(WRITE_BATCH)
      if (!rows.length) break
      await writeRows(planId, rows)
    }
  } catch (error) {
    console.error('[plan] background writing stopped:', error instanceof Error ? error.message : error)
  } finally {
    writing.delete(planId)
  }
}

/** The next prompt to deliver (lowest upcoming position), or null when all 60 have been delivered. */
export async function nextUpcoming(planId: string): Promise<PlanPromptRow | null> {
  const [row] = await db
    .select()
    .from(planPrompts)
    .where(and(eq(planPrompts.planId, planId), eq(planPrompts.status, 'upcoming')))
    .orderBy(asc(planPrompts.position))
    .limit(1)
  return row ?? null
}

/** Crosses a prompt off: it becomes the given journal entry and is never delivered again. */
export async function markDelivered(rowId: string, entryId: string) {
  await db.update(planPrompts).set({ status: 'delivered', entryId, deliveredAt: new Date() }).where(eq(planPrompts.id, rowId))
}

export async function finishPlan(planId: string) {
  await db.update(promptPlans).set({ status: 'finished', finishedAt: new Date() }).where(eq(promptPlans.id, planId))
}

async function deliveredRows(planId: string) {
  return db
    .select()
    .from(planPrompts)
    .where(and(eq(planPrompts.planId, planId), eq(planPrompts.status, 'delivered')))
    .orderBy(asc(planPrompts.position))
}

/**
 * Rebuilds the not-yet-delivered prompts from new answers (the 30-day check-in, or any retake).
 * Delivered prompts stay linked to the answers they came from; unused ones are marked "replaced" and kept.
 */
export async function replanWithNewAnswers(userId: string, answersRow: AnswersRow): Promise<string | null> {
  const plan = await getActivePlan(userId)
  if (!plan) return null
  const delivered = await deliveredRows(plan.id)
  const fromPosition = (delivered.at(-1)?.position ?? 0) + 1
  if (fromPosition > PLAN_LENGTH) return plan.id

  const answers = answersRow.responses
  const previous = settingsOf(plan)
  const isCheckin = isCheckinDue(plan)
  const difficulty = isCheckin ? (answers.checkin_difficulty as string | undefined) : undefined
  const settings = settingsAfterNewAnswers(previous, answers, fromPosition, difficulty)
  const ownArea = chosenAreas(answers).find(a => a.id === 'other')?.label
  const previousOwnArea = chosenAreas(await answersById(plan.questionnaireResponseId)).find(a => a.id === 'other')?.label
  if (ownArea && (ownArea !== previousOwnArea || !previous.customSituations?.length)) {
    settings.customSituations = await customSituationsFor(answers)
  }

  const history = delivered.map(rowToSlot)
  const slots = buildSlots(answers, settings, fromPosition, history)
  const problems = checkPlan(slots, settings, answers, history)
  if (problems.length) console.error('[plan] re-plan check found problems:', problems)

  await db.transaction(async tx => {
    await tx
      .update(planPrompts)
      .set({ status: 'replaced' })
      .where(and(eq(planPrompts.planId, plan.id), eq(planPrompts.status, 'upcoming')))
    if (slots.length) await tx.insert(planPrompts).values(slots.map(s => slotToRow(s, plan.id, userId, answersRow.id)))
    await tx
      .update(promptPlans)
      .set({
        categoryStarts: settings.categoryStarts,
        startScaffold: settings.startScaffold,
        startEffort: settings.startEffort,
        checkinAdjustment: settings.adjustment ?? null,
        customSituations: settings.customSituations ?? null,
        ...(isCheckin ? { checkinAt: new Date() } : {}),
      })
      .where(eq(promptPlans.id, plan.id))
  })
  return plan.id
}

/** Marks the 30-day check-in as done without changing anything (the user chose to skip it). */
export async function skipCheckin(userId: string) {
  await db
    .update(promptPlans)
    .set({ checkinAt: new Date() })
    .where(and(eq(promptPlans.userId, userId), eq(promptPlans.status, 'active'), isNull(promptPlans.checkinAt)))
}

export async function planProgress(userId: string) {
  const plan = await getActivePlan(userId)
  if (!plan) return null
  const [{ delivered }] = await db
    .select({ delivered: sql<number>`count(*)::int` })
    .from(planPrompts)
    .where(and(eq(planPrompts.planId, plan.id), eq(planPrompts.status, 'delivered')))
  return { delivered, total: PLAN_LENGTH, checkinDue: delivered < PLAN_LENGTH && isCheckinDue(plan) }
}


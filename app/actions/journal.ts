'use server'

import { cookies } from 'next/headers'
import { auth } from '@/lib/auth'
import { db } from '@/lib/db'
import { journalEntries, journalResponses, questionnaireResponses } from '@/lib/db/schema'
import { and, asc, desc, eq, exists, ilike, inArray, or } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { isEditable } from '@/lib/journal-companion'
import { type QuestionnaireResponses } from '@/lib/questionnaire'
import { PLAN_LENGTH } from '@/lib/prompt-framework'
import { buildSlots, initialSettings } from '@/lib/prompt-plan'
import { writeAndCheck } from '@/lib/prompt-writer'
import {
  acceptedAnswers,
  createPlan,
  ensureActivePlan,
  ensureWritten,
  finishPlan,
  latestAnswersRow,
  markDelivered,
  nextUpcoming,
  planProgress,
  replanWithNewAnswers,
  skipCheckin,
  writeAhead,
} from '@/lib/plan-service'

// Demo mode ("Demo it", no account): nothing goes in the database. Today's demo entry lives
// in a short-lived cookie so the generated prompt survives the page change.
const DEMO_COOKIE = 'joyous_demo_entry'

// Used in demo mode when someone opens the archive without having done the questionnaire.
const DEMO_QUESTIONNAIRE_RESPONSES: { responses: QuestionnaireResponses } = {
  responses: {
    experience_level: 'tried_never_stuck',
    writing_ease: 'needs_a_start',
    barriers: ['blank_page', 'repetitive'],
    focus_areas: ['work_study'],
    journaling_goals: ['reframe'],
    starting_frequency: 'three_days',
    anchor_activity: 'pour my morning coffee',
    anchor_time: '08:00',
    anchor_days: ['mon', 'wed', 'fri'],
    fallback_plan: 'do a 2-minute check-in before bed',
  },
}

const FREE_WRITE_PROMPT =
  'Free write: choose your own topic today and follow your thoughts wherever they go. There is no right answer.'

type DemoEntry = { id: string; title: string; prompt: string; localDate: string; createdAt: string }

async function getUserId() {
  try {
    const session = await auth.api.getSession()
    return session?.user?.id ?? null
  } catch {
    return null
  }
}

async function readDemoEntry() {
  const raw = (await cookies()).get(DEMO_COOKIE)?.value
  if (!raw) return null
  try {
    const e = JSON.parse(raw) as DemoEntry
    return { id: e.id, title: e.title, prompt: e.prompt, response: '', createdAt: new Date(e.createdAt) }
  } catch {
    return null
  }
}

function entryTitle(kind: string) {
  return `${kind} — ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`
}

export async function getJournalEntries(search?: string) {
  const userId = await getUserId()
  if (!userId) {
    const demo = await readDemoEntry()
    const entries = demo ? [demo] : []
    if (!search || !search.trim()) return entries
    const term = search.trim().toLowerCase()
    return entries.filter(
      entry =>
        entry.title.toLowerCase().includes(term) ||
        entry.prompt.toLowerCase().includes(term),
    )
  }

  const term = search?.trim() ? `%${search.trim()}%` : null
  const entries = await db
    .select()
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.userId, userId),
        term
          ? or(
              ilike(journalEntries.title, term),
              ilike(journalEntries.prompt, term),
              exists(
                db
                  .select({ id: journalResponses.id })
                  .from(journalResponses)
                  .where(
                    and(
                      eq(journalResponses.entryId, journalEntries.id),
                      ilike(journalResponses.body, term),
                    ),
                  ),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(journalEntries.createdAt))

  // A short preview for the archive: the person's responses, oldest first.
  const ids = entries.map(e => e.id)
  const responses = ids.length
    ? await db
        .select({ entryId: journalResponses.entryId, body: journalResponses.body })
        .from(journalResponses)
        .where(and(eq(journalResponses.userId, userId), inArray(journalResponses.entryId, ids)))
        .orderBy(asc(journalResponses.createdAt))
    : []
  const previews = new Map<string, string[]>()
  for (const r of responses) previews.set(r.entryId, [...(previews.get(r.entryId) ?? []), r.body])

  return entries.map(e => ({ ...e, response: (previews.get(e.id) ?? []).join('\n\n') }))
}

export async function getJournalEntry(id: string) {
  const userId = await getUserId()
  if (!userId) {
    const demo = await readDemoEntry()
    return demo && demo.id === id ? { ...demo, responses: [] } : null
  }

  const results = await db
    .select()
    .from(journalEntries)
    .where(and(eq(journalEntries.id, id), eq(journalEntries.userId, userId)))
    .limit(1)
  const entry = results[0]
  if (!entry) return null

  const responses = await db
    .select({ id: journalResponses.id, body: journalResponses.body, createdAt: journalResponses.createdAt })
    .from(journalResponses)
    .where(and(eq(journalResponses.entryId, id), eq(journalResponses.userId, userId)))
    .orderBy(asc(journalResponses.createdAt))

  return { ...entry, responses }
}

async function findEntryForDay(userId: string, localDate: string) {
  const result = await db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(and(eq(journalEntries.userId, userId), eq(journalEntries.localDate, localDate)))
    .limit(1)
  return result[0]?.id ?? null
}

/**
 * Opens today's entry, creating it if needed. The prompt is the next one in the person's 60-prompt plan
 * (see lib/prompt-framework.ts): its step, depth, support, effort, focus area and situation are set by
 * the plan, and Claude writes the wording from the questionnaire answers. There is no placeholder
 * prompt: if a prompt cannot be written, nothing is saved and the page asks the person to try again.
 *
 * `demoAnswers` is only used in demo mode (no account), where answers are never saved.
 */
export async function startTodaysEntry(
  localDate: string,
  demoAnswers?: QuestionnaireResponses,
): Promise<{ id: string } | { error: 'no_questionnaire' | 'prompt_failed' }> {
  const userId = await getUserId()

  if (!userId) {
    // Demo mode: build the plan in memory and write only its first prompt.
    const answers = demoAnswers ?? DEMO_QUESTIONNAIRE_RESPONSES.responses
    const [first] = buildSlots(answers, initialSettings(answers))
    const written = first ? await writeAndCheck([first], answers, []).catch(() => null) : null
    const prompt = written?.[0]?.prompt
    if (!prompt) return { error: 'prompt_failed' }
    const entry: DemoEntry = {
      id: `demo-${crypto.randomUUID()}`,
      title: entryTitle(`Prompt 1 of ${PLAN_LENGTH}`),
      prompt,
      localDate,
      createdAt: new Date().toISOString(),
    }
    ;(await cookies()).set(DEMO_COOKIE, JSON.stringify(entry), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24,
    })
    return { id: entry.id }
  }

  const existing = await findEntryForDay(userId, localDate)
  if (existing) return { id: existing }

  const answersRow = await latestAnswersRow(userId)
  if (!answersRow) return { error: 'no_questionnaire' }

  let plan = await ensureActivePlan(userId, answersRow).catch(error => {
    console.error('[plan] could not create a plan:', error instanceof Error ? error.message : error)
    return null
  })
  if (!plan) return { error: 'prompt_failed' }

  let row = await nextUpcoming(plan.id)
  if (!row) {
    // All 60 prompts delivered: the plan is finished and a new one starts from the latest answers.
    await finishPlan(plan.id)
    plan = await createPlan(userId, answersRow)
    row = await nextUpcoming(plan.id)
  }
  if (!row) return { error: 'prompt_failed' }

  const planId = plan.id
  const prompt = await ensureWritten(plan, row).catch(() => null)
  if (!prompt) {
    after(() => writeAhead(planId))
    return { error: 'prompt_failed' }
  }

  const id = crypto.randomUUID()
  try {
    await db.insert(journalEntries).values({
      id,
      userId,
      title: entryTitle(`Prompt ${row.position} of ${PLAN_LENGTH}`),
      prompt,
      category: row.category,
      focusArea: row.focusArea,
      localDate,
    })
  } catch (error) {
    // A second click or tab may have created today's entry meanwhile (one entry per day).
    const created = await findEntryForDay(userId, localDate)
    if (created) return { id: created }
    throw error
  }
  await markDelivered(row.id, id)
  // Write the rest of the plan in the background so later prompts are ready instantly.
  after(() => writeAhead(planId))
  revalidatePath('/archive')
  return { id }
}

/** Opens today's entry, creating a free-write entry (fixed prompt, chosen by the person) if needed. */
export async function startFreeWrite(localDate: string) {
  const userId = await getUserId()

  if (!userId) {
    const entry: DemoEntry = {
      id: `demo-${crypto.randomUUID()}`,
      title: entryTitle('Free Write'),
      prompt: FREE_WRITE_PROMPT,
      localDate,
      createdAt: new Date().toISOString(),
    }
    ;(await cookies()).set(DEMO_COOKIE, JSON.stringify(entry), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24,
    })
    return entry.id
  }

  const existing = await findEntryForDay(userId, localDate)
  if (existing) return existing

  const id = crypto.randomUUID()
  await db.insert(journalEntries).values({
    id,
    userId,
    title: entryTitle('Free Write'),
    prompt: FREE_WRITE_PROMPT,
    localDate,
  })
  revalidatePath('/archive')
  return id
}

export async function updateJournalEntry(id: string, data: { title: string }) {
  const userId = await getUserId()
  if (!userId) return
  await db
    .update(journalEntries)
    .set({ title: data.title, updatedAt: new Date() })
    .where(and(eq(journalEntries.id, id), eq(journalEntries.userId, userId)))
  revalidatePath('/archive')
}

// --- Responses ---------------------------------------------------------------
// Each response is saved as its own row with a UTC timestamp. Nothing here sends
// a response anywhere except the database.

export async function addJournalResponse(entryId: string, body: string) {
  const text = body.trim()
  if (!text) throw new Error('A response cannot be empty.')

  const userId = await getUserId()
  const response = { id: crypto.randomUUID(), body: text, createdAt: new Date() }
  if (!userId) return response // demo mode: nothing is saved

  const owned = await db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(and(eq(journalEntries.id, entryId), eq(journalEntries.userId, userId)))
    .limit(1)
  if (!owned.length) throw new Error('Journal entry not found.')

  const [saved] = await db
    .insert(journalResponses)
    .values({ id: response.id, entryId, userId, body: text })
    .returning({ id: journalResponses.id, body: journalResponses.body, createdAt: journalResponses.createdAt })
  revalidatePath('/archive')
  return saved
}

export async function updateJournalResponse(
  id: string,
  body: string,
): Promise<{ ok: true } | { error: 'locked' | 'empty' | 'not_found' }> {
  const text = body.trim()
  if (!text) return { error: 'empty' }

  const userId = await getUserId()
  if (!userId) return { ok: true } // demo mode: nothing is saved

  const [existing] = await db
    .select({ createdAt: journalResponses.createdAt })
    .from(journalResponses)
    .where(and(eq(journalResponses.id, id), eq(journalResponses.userId, userId)))
    .limit(1)
  if (!existing) return { error: 'not_found' }

  // The server's clock decides, so changing the device clock cannot unlock a response.
  if (!isEditable(existing.createdAt)) return { error: 'locked' }

  await db
    .update(journalResponses)
    .set({ body: text, updatedAt: new Date() })
    .where(and(eq(journalResponses.id, id), eq(journalResponses.userId, userId)))
  revalidatePath('/archive')
  return { ok: true }
}

export async function saveQuestionnaireResponses(responses: QuestionnaireResponses) {
  const userId = await getUserId()
  const id = crypto.randomUUID()
  if (!userId) return id
  const accepted = await acceptedAnswers(userId, responses)
  await db.insert(questionnaireResponses).values({ id, userId, responses: accepted })
  // New answers (the 30-day check-in or any retake) re-plan the prompts not yet delivered.
  try {
    const planId = await replanWithNewAnswers(userId, { id, responses: accepted })
    if (planId) after(() => writeAhead(planId))
  } catch (error) {
    console.error('[plan] re-plan failed:', error instanceof Error ? error.message : error)
  }
  return id
}

/** How far the person is through their plan, and whether the 30-day check-in is due. */
export async function getPlanProgress() {
  const userId = await getUserId()
  if (!userId) return null
  return planProgress(userId).catch(() => null)
}

/** The person chose to skip the 30-day check-in; the plan continues unchanged. */
export async function skipPlanCheckin() {
  const userId = await getUserId()
  if (!userId) return
  await skipCheckin(userId)
}

export async function getQuestionnaireResponses() {
  const userId = await getUserId()
  if (!userId) return DEMO_QUESTIONNAIRE_RESPONSES
  const results = await db
    .select()
    .from(questionnaireResponses)
    .where(eq(questionnaireResponses.userId, userId))
    .orderBy(desc(questionnaireResponses.completedAt))
    .limit(1)
  return results[0] ?? null
}

export async function deleteJournalEntry(id: string) {
  const userId = await getUserId()
  if (!userId) {
    const demo = await readDemoEntry()
    if (demo?.id === id) (await cookies()).delete(DEMO_COOKIE)
    return
  }
  await db
    .delete(journalEntries)
    .where(and(eq(journalEntries.id, id), eq(journalEntries.userId, userId)))
  revalidatePath('/archive')
}

import { pgTable, text, timestamp, boolean, jsonb, uniqueIndex, index, integer } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

// --- Auth tables (used by the local email + password auth in lib/auth.ts) ---
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('emailVerified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expiresAt').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
  ipAddress: text('ipAddress'),
  userAgent: text('userAgent'),
  userId: text('userId')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
})

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('accountId').notNull(),
  providerId: text('providerId').notNull(),
  userId: text('userId')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('accessToken'),
  refreshToken: text('refreshToken'),
  idToken: text('idToken'),
  accessTokenExpiresAt: timestamp('accessTokenExpiresAt'),
  refreshTokenExpiresAt: timestamp('refreshTokenExpiresAt'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('createdAt').notNull().defaultNow(),
  updatedAt: timestamp('updatedAt').notNull().defaultNow(),
})

// --- App tables ------------------------------------------------------------
export const questionnaireResponses = pgTable(
  'questionnaire_responses',
  {
    id: text('id').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    responses: jsonb('responses').notNull(),
    completedAt: timestamp('completedAt').notNull().defaultNow(),
  },
  t => [index('questionnaire_responses_user_idx').on(t.userId, t.completedAt)],
)

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: text('id').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('Untitled Entry'),
    prompt: text('prompt').notNull(),
    // Which journaling practice (taxonomy category) and focus area the prompt was written for.
    // Both are empty for free-write entries.
    category: text('category'),
    focusArea: text('focusArea'),
    localDate: text('localDate').notNull(),
    createdAt: timestamp('createdAt').notNull().defaultNow(),
    updatedAt: timestamp('updatedAt').notNull().defaultNow(),
  },
  // One entry per user per day, enforced by the database rather than only by app code.
  t => [uniqueIndex('journal_entries_user_day_idx').on(t.userId, t.localDate)],
)

// Each thing the person writes in an entry is its own row, so it carries its own timestamps.
// Times are stored as UTC ("with time zone"). A response can be edited for 24 hours after
// createdAt (see EDIT_WINDOW_MS in lib/journal-companion.ts); the server enforces this.
export const journalResponses = pgTable(
  'journal_responses',
  {
    id: text('id').primaryKey(),
    entryId: text('entryId')
      .notNull()
      .references(() => journalEntries.id, { onDelete: 'cascade' }),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updatedAt', { withTimezone: true }).notNull().defaultNow(),
  },
  t => [index('journal_responses_entry_idx').on(t.entryId, t.createdAt)],
)

// --- Prompt plans (see lib/prompt-framework.ts and the "LLM Training & linkage" design doc) ---

// One 60-prompt run per user. Only one plan per user can be active at a time.
export const promptPlans = pgTable(
  'prompt_plans',
  {
    id: text('id').primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // The answers the plan was first built from. Later answers (the 30-day check-in) are linked per prompt.
    questionnaireResponseId: text('questionnaireResponseId')
      .notNull()
      .references(() => questionnaireResponses.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('active'), // active | finished
    // The prompt where each category's Learning Path started, always at L1: { [categoryId]: position }.
    categoryStarts: jsonb('categoryStarts').notNull(),
    startScaffold: integer('startScaffold').notNull(),
    startEffort: integer('startEffort').notNull(),
    // Situations the model proposed for a "Something else" focus area (from questionnaire text only).
    customSituations: jsonb('customSituations'),
    checkinAt: timestamp('checkinAt', { withTimezone: true }),
    // How the check-in answer moved support and effort: { from, support, effort }.
    checkinAdjustment: jsonb('checkinAdjustment'),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finishedAt', { withTimezone: true }),
  },
  t => [uniqueIndex('prompt_plans_one_active_idx').on(t.userId).where(sql`status = 'active'`)],
)

// The prompts of a plan, in order. A prompt is "crossed off" when it is delivered.
export const planPrompts = pgTable(
  'plan_prompts',
  {
    id: text('id').primaryKey(),
    planId: text('planId')
      .notNull()
      .references(() => promptPlans.id, { onDelete: 'cascade' }),
    userId: text('userId')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(), // 1-60
    questionnaireResponseId: text('questionnaireResponseId')
      .notNull()
      .references(() => questionnaireResponses.id, { onDelete: 'cascade' }),
    categoryId: text('categoryId').notNull(), // a CategoryId
    category: text('category').notNull(), // readable category name
    stepName: text('stepName').notNull(),
    level: integer('level').notNull(), // depth level, and the Learning Path step, 1-6
    scaffold: integer('scaffold').notNull(), // support 1-4
    effort: integer('effort').notNull(), // invited effort, IE-1 to IE-4
    focusAreaId: text('focusAreaId'), // Q4 option value, e.g. work_study
    focusArea: text('focusArea'), // readable label
    situation: text('situation'),
    prompt: text('prompt'), // the wording; empty until written
    flagged: boolean('flagged').notNull().default(false), // failed the prompt check after retries
    status: text('status').notNull().default('upcoming'), // upcoming | delivered | replaced
    entryId: text('entryId').references(() => journalEntries.id, { onDelete: 'set null' }),
    writtenAt: timestamp('writtenAt', { withTimezone: true }),
    deliveredAt: timestamp('deliveredAt', { withTimezone: true }),
    createdAt: timestamp('createdAt', { withTimezone: true }).notNull().defaultNow(),
  },
  t => [
    // One live prompt per position; replaced prompts are kept for the record.
    uniqueIndex('plan_prompts_position_idx').on(t.planId, t.position).where(sql`status <> 'replaced'`),
    index('plan_prompts_user_idx').on(t.userId, t.status),
  ],
)

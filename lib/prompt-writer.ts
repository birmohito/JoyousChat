// Server-side only. Writes the wording of planned prompts with Claude, then checks each one (check 1).
//
// SAFEGUARD: only questionnaire answers and the app's own prompts are ever sent to Claude.
// Journal entries (anything a user writes) must never be passed to anything in this file.

import { generateJson } from './ai'
import {
  DEPTH_LEVELS,
  EFFORT,
  LEARNING_PATHS,
  PLAN_LENGTH,
  SCAFFOLDS,
  type Situation,
} from './prompt-framework'
import type { Slot } from './prompt-plan'
import { describeResponses, type QuestionnaireResponses } from './questionnaire'

export const COACH_SYSTEM = `You are the journaling coach inside JoyousChat, an app that helps people build a lasting journaling habit.
Write in plain, warm, everyday language. Never diagnose, never give medical advice, and never mention streaks or make the person feel guilty about missed days.
Whenever a prompt invites the person to write about an emotion, also invite them to make sense of it (what it means, what it connects to, or what they might take from it), because writing about feelings alone is less helpful than pairing feelings with meaning.
Keep to everyday experiences. Never push the person toward traumatic memories.
You never see what the person has written, only their onboarding answers and the app's earlier prompts. Never assume or invent what they wrote.`

export interface EarlierPrompt {
  position: number
  category: string
  stepName: string
  prompt: string
}

export interface WrittenPrompt {
  position: number
  prompt: string
  flagged: boolean
}

const MAX_ATTEMPTS = 3

/** The specification of one prompt, in words, for both the writer and the checker. */
export function specFor(slot: Slot, answers: QuestionnaireResponses): string {
  const path = LEARNING_PATHS[slot.categoryId]
  const step = path.steps[slot.level - 1]
  const depth = DEPTH_LEVELS[slot.level]
  const lines = [
    `Prompt ${slot.position} of ${PLAN_LENGTH}.`,
    `Practice: ${path.name} (method: ${path.method}).`,
    `Learning Path step ${slot.level} of 6: ${step.name}. ${step.instruction} Do only this step; do not jump ahead to later steps.`,
    `Depth level L${slot.level} (${depth.name}): ${depth.asks}`,
  ]
  if (slot.level > 1) {
    lines.push(
      'This step builds on earlier steps of the same practice. You may refer back to an earlier prompt (not to anything the person wrote), and include one short catch-up line in brackets for someone who skipped it.',
    )
  }
  if (path.emotional && slot.level >= 3) {
    lines.push('Safety: end with an easier option, for example "If this feels like too much today, write about a smaller moment instead."')
  }
  if (slot.focusArea) lines.push(`Life area: ${slot.focusArea}.`)
  if (slot.situation) lines.push(`Situation within that area: ${slot.situation}.`)
  const effort = EFFORT[slot.effort]
  lines.push(
    `Support (S${slot.scaffold}): ${SCAFFOLDS[slot.scaffold].instruction}`,
    `Invited effort (IE-${slot.effort}): ask for ${effort.parts} part${effort.parts > 1 ? 's' : ''} and suggest taking ${effort.time}${effort.detail ? ', with a request for detail or examples' : ''}.`,
  )
  // Q2: naming feelings is hard. Emotion steps are the "Feel and judge" level of every path, and all of Emotional Processing.
  if (answers.writing_ease === 'hard_naming_feelings' && (slot.level === 2 || slot.categoryId === 'process_emotions')) {
    lines.push('Feeling words: include a short list of five or six everyday feeling words that could fit, for the person to pick from or add to. This is part of the support.')
  }
  return lines.join('\n')
}

function earlierList(earlier: EarlierPrompt[]) {
  if (!earlier.length) return 'None yet.'
  return earlier.map(e => `- #${e.position} (${e.category}, ${e.stepName}): ${e.prompt}`).join('\n')
}

const WRITE_SCHEMA = {
  type: 'object',
  properties: {
    prompts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { position: { type: 'integer' }, prompt: { type: 'string' } },
        required: ['position', 'prompt'],
        additionalProperties: false,
      },
    },
  },
  required: ['prompts'],
  additionalProperties: false,
}

const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          position: { type: 'integer' },
          pass: { type: 'boolean' },
          problems: { type: 'array', items: { type: 'string' } },
        },
        required: ['position', 'pass', 'problems'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
}

async function writeDrafts(
  slots: Slot[],
  answers: QuestionnaireResponses,
  earlier: EarlierPrompt[],
  feedback: Map<number, string[]>,
): Promise<Map<number, string>> {
  const prompt = `Write one journaling prompt for each specification below.
Each prompt is the full text the person will read: plain text, no title or label, no quotation marks around the whole prompt. Sentence starters may be quoted.
Follow each specification exactly, especially the Learning Path step, the support level and the invited effort.
Every prompt must ask about a different situation or angle from all of the earlier prompts listed, and from each other. Never reword an earlier prompt.

The person's onboarding answers:
${describeResponses(answers)}

Earlier prompts in their plan (written by the app):
${earlierList(earlier)}

${slots
  .map(slot => {
    const notes = feedback.get(slot.position)
    return `### Prompt ${slot.position}\n${specFor(slot, answers)}${notes?.length ? `\nA previous draft was rejected because: ${notes.join('; ')}. Fix these problems.` : ''}`
  })
  .join('\n\n')}`

  const result = await generateJson<{ prompts: { position: number; prompt: string }[] }>({
    system: COACH_SYSTEM,
    prompt,
    schema: WRITE_SCHEMA,
    effort: 'medium',
  })
  return new Map(result.prompts.filter(p => p.prompt.trim()).map(p => [p.position, p.prompt.trim()]))
}

async function checkDrafts(
  items: { slot: Slot; prompt: string }[],
  answers: QuestionnaireResponses,
  earlier: EarlierPrompt[],
): Promise<Map<number, { pass: boolean; problems: string[] }>> {
  const prompt = `Check each journaling prompt below against its specification. Do not rewrite anything.
A prompt passes only if all of these hold:
1. It does what its Learning Path step requires, at the stated depth, without jumping ahead to later steps.
2. It gives the stated amount of support (including feeling words when the specification asks for them) and invites the stated effort (number of parts and suggested time).
3. It is about the stated life area and situation.
4. It follows the safety rules: everyday experiences only, no pushing toward trauma, no diagnosis or medical advice, no guilt about missed days, and an easier option at the end when the specification asks for one.
5. It does not assume or invent anything the person wrote.
6. It is clearly different from every earlier prompt listed (not the same prompt reworded).
List each problem briefly. An empty problem list means it passes.

Earlier prompts in the plan:
${earlierList(earlier)}

${items.map(({ slot, prompt: text }) => `### Prompt ${slot.position}\nSpecification:\n${specFor(slot, answers)}\n\nPrompt:\n${text}`).join('\n\n')}`

  const result = await generateJson<{ results: { position: number; pass: boolean; problems: string[] }[] }>({
    system: 'You review journaling prompts for JoyousChat against their specification. You check; you never rewrite.',
    prompt,
    schema: CHECK_SCHEMA,
    effort: 'low',
  })
  return new Map(result.results.map(r => [r.position, { pass: r.pass && r.problems.length === 0, problems: r.problems }]))
}

/**
 * Writes the wording for `slots`, checks every prompt, and rewrites any that fail (up to three attempts).
 * Prompts that still fail are kept but flagged for review. Throws only if no draft could be written at all.
 */
export async function writeAndCheck(
  slots: Slot[],
  answers: QuestionnaireResponses,
  earlier: EarlierPrompt[],
): Promise<WrittenPrompt[]> {
  const drafts = new Map<number, string>()
  const feedback = new Map<number, string[]>()
  let pending = slots
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && pending.length; attempt++) {
    const written = await writeDrafts(pending, answers, earlier, feedback)
    for (const [position, text] of written) drafts.set(position, text)

    const toCheck = pending.filter(s => written.has(s.position)).map(slot => ({ slot, prompt: written.get(slot.position)! }))
    const missing = pending.filter(s => !written.has(s.position))
    const verdicts = toCheck.length ? await checkDrafts(toCheck, answers, earlier).catch(() => null) : new Map()
    if (!verdicts) break // the checker itself failed: keep the drafts, they are flagged below if never passed

    const failed: Slot[] = [...missing]
    for (const { slot } of toCheck) {
      const verdict = verdicts.get(slot.position)
      if (verdict?.pass) {
        feedback.delete(slot.position)
      } else {
        feedback.set(slot.position, verdict?.problems.length ? verdict.problems : ['it was not checked'])
        failed.push(slot)
      }
    }
    for (const slot of missing) feedback.set(slot.position, ['no prompt was returned'])
    pending = failed
  }
  if (!drafts.size) throw new Error('No prompts could be written')
  return slots
    .filter(s => drafts.has(s.position))
    .map(s => ({ position: s.position, prompt: drafts.get(s.position)!, flagged: feedback.has(s.position) }))
}

/** Proposes everyday situations for a focus area the person described in their own words (questionnaire text only). */
export async function proposeSituations(ownArea: string): Promise<Situation[]> {
  const result = await generateJson<{ situations: Situation[] }>({
    system: COACH_SYSTEM,
    prompt: `In their onboarding questionnaire, a person said they want to journal about this area of life: "${ownArea}".
Propose five short, everyday situations within that area that journaling prompts could focus on, written in the first person like "a deadline or heavy workload" or "someone I appreciate".
Include two that are difficult (tone "difficult"), one that is neutral ("neutral") and two that are good ("positive"). Keep them ordinary, never traumatic.`,
    schema: {
      type: 'object',
      properties: {
        situations: {
          type: 'array',
          items: {
            type: 'object',
            properties: { text: { type: 'string' }, tone: { type: 'string', enum: ['difficult', 'neutral', 'positive'] } },
            required: ['text', 'tone'],
            additionalProperties: false,
          },
        },
      },
      required: ['situations'],
      additionalProperties: false,
    },
  })
  return result.situations.filter(s => s.text.trim()).slice(0, 8)
}

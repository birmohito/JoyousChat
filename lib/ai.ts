// Server-side only: imported from server actions, never from client components.
import Anthropic from '@anthropic-ai/sdk'

// Reads ANTHROPIC_API_KEY from the environment (.env.local locally, hosting env settings in production).
const MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-opus-5-5'

let client: Anthropic | null = null

function getClient() {
  client ??= new Anthropic()
  return client
}

/**
 * A structured JSON answer from Claude, constrained to `schema` (structured outputs). Throws on any failure.
 */
export async function generateJson<T>({
  system,
  prompt,
  schema,
  effort = 'low',
}: {
  system: string
  prompt: string
  schema: Record<string, unknown>
  effort?: 'low' | 'medium' | 'high'
}): Promise<T> {
  try {
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: prompt }],
      output_config: { effort, format: { type: 'json_schema', schema } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    })
    if (response.stop_reason === 'refusal') {
      throw new Error(`Claude declined the request (${response.stop_details?.category ?? 'no category'})`)
    }
    const text = response.content.map(block => (block.type === 'text' ? block.text : '')).join('')
    if (!text.trim()) throw new Error(`Claude returned no text (stop_reason: ${response.stop_reason})`)
    return JSON.parse(text) as T
  } catch (error) {
    console.error('[ai] generateJson failed:', error instanceof Error ? error.message : error)
    throw error
  }
}

/**
 * One short text completion from Claude. Throws on any failure so callers can fall back to static copy,
 * but logs the reason first so a broken key or model name doesn't fail silently.
 */
export async function generateText({ system, prompt }: { system: string; prompt: string }): Promise<string> {
  try {
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: prompt }],
      // Short, low-stakes writing: low effort keeps latency down. Thinking stays on (it can't be disabled on this model).
      output_config: { effort: 'low' },
      // If a safety classifier declines, retry server-side on Anthropic's recommended fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    })

    if (response.stop_reason === 'refusal') {
      throw new Error(`Claude declined the request (${response.stop_details?.category ?? 'no category'})`)
    }

    const text = response.content
      .map(block => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim()
    if (!text) throw new Error(`Claude returned no text (stop_reason: ${response.stop_reason})`)
    return text
  } catch (error) {
    console.error('[ai] generateText failed:', error instanceof Error ? error.message : error)
    throw error
  }
}

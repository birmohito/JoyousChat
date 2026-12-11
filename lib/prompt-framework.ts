// The JoyousChat prompt framework, as data.
//
// This file is the single source of truth for section 2 of the "LLM Training & linkage" tab of the
// design doc: the Depth Scale (2.1), support (2.2), invited effort (2.3), pace (2.4), the Learning
// Paths (2.5) and situations (2.6). Edit the wording here and the plan builder and prompt writer pick
// it up. Keep it free of '@/' imports so it can be tested outside Next.js.

export const PLAN_LENGTH = 60
export const PROMPTS_PER_LEVEL = 10
export const MAX_LEVEL = 6
/** The check-in is offered this many calendar days after the plan starts, however many prompts were sent. */
export const CHECKIN_AFTER_DAYS = 30

// --- 2.1 Depth Scale: Gibbs (1988) + Bloom revised (Krathwohl, 2002) + reflection -------------
export const DEPTH_LEVELS: Record<number, { name: string; gibbs: string; bloom: string; asks: string }> = {
  1: { name: 'Describe', gibbs: 'Description', bloom: 'Remember', asks: 'Say what happened, without judging yet.' },
  2: { name: 'Feel and judge', gibbs: 'Feelings + Evaluation', bloom: 'Understand', asks: 'Name what they felt and thought, and what felt good or bad about it.' },
  3: { name: 'Analyse', gibbs: 'Analysis', bloom: 'Analyse', asks: 'Make sense of it: causes, triggers, patterns.' },
  4: { name: 'Conclude', gibbs: 'Conclusion', bloom: 'Evaluate', asks: 'Weigh it up: what it shows, what could be different.' },
  5: { name: 'Plan', gibbs: 'Action plan', bloom: 'Create', asks: 'Build something new: a strategy, a plan, a new way of seeing it.' },
  6: { name: 'Apply and reflect', gibbs: 'Next cycle', bloom: 'Apply', asks: 'Use it in a new situation, then look back at what changed.' },
}

// --- 2.2 Support (scaffolding; Wood, Bruner & Ross, 1976) -------------------------------------
export const SCAFFOLDS: Record<number, { name: string; instruction: string }> = {
  4: { name: 'Full', instruction: 'Give full support: one or two sentence starters to complete, a very short example of what an answer could look like, and small numbered parts.' },
  3: { name: 'Guided', instruction: 'Give guided support: two or three short guiding sub-questions and one sentence starter.' },
  2: { name: 'Light', instruction: 'Give light support: one main question and one short hint.' },
  1: { name: 'Open', instruction: 'Give no extra support: ask the question only.' },
}

// --- 2.3 Invited effort (IE-1 to IE-4) ---------------------------------------------------------
export const EFFORT: Record<number, { parts: number; time: string; detail: boolean }> = {
  1: { parts: 1, time: 'about 2 minutes', detail: false },
  2: { parts: 2, time: 'about 5 minutes', detail: false },
  3: { parts: 3, time: 'about 10 minutes', detail: false },
  4: { parts: 3, time: 'about 15 minutes', detail: true },
}
export const MAX_EFFORT = 4

// --- Starting points from the questionnaire (Q1, plus the Q2 adjustment for support) -----------
export function startScaffoldFor(experience: string | undefined, writingEase: string | undefined): number {
  const base = experience === 'experienced' ? 1 : experience === 'regular' ? 2 : experience === 'tried_never_stuck' ? 3 : 4
  const needsMore = writingEase === 'needs_a_start' || writingEase === 'jumbled' || writingEase === 'hard_naming_feelings'
  return Math.min(4, base + (needsMore ? 1 : 0))
}

export function startEffortFor(experience: string | undefined): number {
  if (experience === 'experienced') return 3
  if (experience === 'regular') return 2
  return 1 // brand_new, tried_never_stuck, or unanswered
}

// --- 2.4 Pace: the same for everyone, counted in prompts ----------------------------------------
/** Depth level of a Learning Path that started at L1 on prompt `startPosition`. */
export function levelAt(position: number, startPosition = 1): number {
  return 1 + Math.floor((position - startPosition) / PROMPTS_PER_LEVEL)
}

/** Invited effort moves up one step at prompts 21 and 41. */
export function effortAt(position: number, startEffort: number): number {
  return Math.min(MAX_EFFORT, startEffort + (position >= 21 ? 1 : 0) + (position >= 41 ? 1 : 0))
}

/** Support stays the same until `dropAt`, then is one level lower (never below S1). */
export function scaffoldAt(position: number, startScaffold: number, dropAt: number): number {
  return Math.max(1, startScaffold - (position >= dropAt ? 1 : 0))
}

// "Change one dial at a time": support never drops on the prompt where a new level starts. It drops
// halfway through the block that starts at prompt 31 (L4 for a path that began at prompt 1).
export const SUPPORT_DROP_FROM = 36

/**
 * The first prompt from `from` that sits halfway into a level, or as far into one as possible when
 * two Learning Paths started at different prompts. `pathStarts` are the prompts where paths began.
 */
export function midLevelPosition(from: number, pathStarts: number[]): number {
  const half = PROMPTS_PER_LEVEL / 2
  const intoLevel = (position: number) =>
    Math.min(half, ...pathStarts.filter(s => s <= position).map(s => (position - s) % PROMPTS_PER_LEVEL))
  let best = from
  for (let p = from; p < from + PROMPTS_PER_LEVEL; p++) if (intoLevel(p) > intoLevel(best)) best = p
  return best
}

/** Whether a Learning Path starts a new level (or starts altogether) on this prompt. */
export function startsLevel(position: number, pathStarts: number[]): boolean {
  return pathStarts.some(s => position >= s && (position - s) % PROMPTS_PER_LEVEL === 0)
}

// --- 2.5 Learning Paths (index 0 = L1 ... index 5 = L6) ------------------------------------------
export type CategoryId =
  | 'goal_habit'
  | 'motivation_values'
  | 'process_emotions'
  | 'reframe'
  | 'self_kindness'
  | 'gratitude'
  | 'hopeful_future'
  | 'understand_self'
  | 'creative'

export interface PathStep {
  name: string
  instruction: string
}

export interface LearningPath {
  name: string
  method: string
  /** Emotionally focused paths offer an easier option from L3 upward (safety rule). */
  emotional: boolean
  steps: [PathStep, PathStep, PathStep, PathStep, PathStep, PathStep]
}

export const LEARNING_PATHS: Record<CategoryId, LearningPath> = {
  reframe: {
    name: 'Cognitive Reframing',
    method: 'the CBT seven-column thought record (Padesky, 1983; Greenberger & Padesky, 2016) and behavioural experiments (Bennett-Levy et al., 2004)',
    emotional: true,
    steps: [
      { name: 'Situation', instruction: 'Describe a recent moment that upset them: who, what, when, where.' },
      { name: 'Emotions', instruction: 'Name each emotion and rate how strong it was (0-100).' },
      { name: 'Automatic thoughts', instruction: 'Write down what went through their mind, find the thought that carried the most emotion (the "hot thought"), and notice whether it follows a common thinking trap such as all-or-nothing thinking or mind-reading.' },
      { name: 'Evidence for and against', instruction: 'List facts that support the hot thought and facts that do not.' },
      { name: 'Balanced thought and re-rating', instruction: 'Write a fairer, more balanced thought that takes all the evidence into account, then re-rate the emotion.' },
      { name: 'Behavioural experiment and review', instruction: 'Plan a small real-life test of the balanced thought in a new situation, then look back on what happened and what they learned.' },
    ],
  },
  process_emotions: {
    name: 'Emotional Processing',
    method: 'expressive writing (Pennebaker, 1997), affect labeling (Lieberman et al., 2007), the process model of emotion regulation (Gross, 1998) and emotion-focused therapy principles (Greenberg, 2004)',
    emotional: true,
    steps: [
      { name: 'Expression', instruction: 'Write openly about a recent experience that stirred them up.' },
      { name: 'Awareness and labeling', instruction: 'Name the feelings as precisely as they can ("frustrated" or "let down" rather than just "bad").' },
      { name: 'Appraisal', instruction: 'Explore what about the situation, and how they read it, created the feeling, and where they noticed it in their body.' },
      { name: 'Reflection and meaning', instruction: 'Consider what the feeling tells them about what they need or care about.' },
      { name: 'Regulation strategy', instruction: 'Choose what helps, drawing on choosing or changing the situation, shifting attention, seeing it differently, or changing the response.' },
      { name: 'Transformation', instruction: 'Use the strategy the next time the feeling comes up, then reflect on what changed.' },
    ],
  },
  self_kindness: {
    name: 'Self Compassion',
    method: "Neff's three components of self-compassion (Neff, 2003), practised as in the Mindful Self-Compassion programme (Neff & Germer, 2013)",
    emotional: true,
    steps: [
      { name: 'The hard moment', instruction: 'Describe a recent mistake, setback or difficult moment, factually.' },
      { name: 'Mindfulness', instruction: 'Name what they felt in a balanced way, neither brushing it aside nor getting lost in it.' },
      { name: 'The self-critical voice', instruction: 'Notice what they said to themselves about it, and whether that voice is a familiar pattern.' },
      { name: 'Common humanity', instruction: 'Consider how this is part of being human: who else might feel this way, and whether their self-talk was fair.' },
      { name: 'Self-kindness', instruction: 'Write the words a caring friend would say to them, or a short compassionate letter to themselves.' },
      { name: 'Apply and reflect', instruction: 'Use their kind words in a new hard moment and reflect on how it changed their response.' },
    ],
  },
  gratitude: {
    name: 'Gratitude',
    method: 'counting blessings (Emmons & McCullough, 2003), the gratitude exercises tested by Seligman et al. (2005) and mental subtraction (Koo et al., 2008)',
    emotional: false,
    steps: [
      { name: 'Counting blessings', instruction: 'List a few things, big or small, they are grateful for.' },
      { name: 'Feeling it', instruction: 'Choose one and describe it in detail, including how it felt.' },
      { name: 'Why it happened', instruction: 'Explore why it happened and who or what made it possible.' },
      { name: 'Mental subtraction', instruction: 'Imagine their life without it and consider what that shows about what matters to them.' },
      { name: 'Gratitude letter', instruction: 'Write a letter of thanks to someone, whether or not they send it.' },
      { name: 'Gratitude in difficulty', instruction: 'Find something to be grateful for within a hard situation, and reflect on how noticing the good has changed for them.' },
    ],
  },
  goal_habit: {
    name: 'Goal Setting and Planning',
    method: 'WOOP / mental contrasting with implementation intentions (Oettingen & Gollwitzer), goal-setting theory (Locke & Latham, 2002), implementation intentions (Gollwitzer & Sheeran, 2006) and progress monitoring (Harkin et al., 2016)',
    emotional: false,
    steps: [
      { name: 'Wish', instruction: 'Name the goal or habit and describe where they are with it now.' },
      { name: 'Outcome', instruction: 'Imagine the best outcome and how it would feel, and why it matters to them personally.' },
      { name: 'Obstacle', instruction: 'Identify the main obstacle within themselves that could get in the way.' },
      { name: 'Make it specific', instruction: 'Turn the wish into a specific, challenging but attainable goal and decide whether they are committed to it.' },
      { name: 'Plan', instruction: 'Write an if-then plan ("When [situation], I will [action]") linked to a cue, starting with a very small first version.' },
      { name: 'Progress and Habit Review', instruction: 'Review progress on their chosen habit: what happened compared with the plan, what worked, what did not, and how to adjust.' },
    ],
  },
  motivation_values: {
    name: 'Motivation and Values',
    method: 'self-determination theory (Ryan & Deci, 2000) and values work from Acceptance and Commitment Therapy (Wilson et al., 2010)',
    emotional: false,
    steps: [
      { name: 'A telling moment', instruction: 'Describe a recent moment when they felt energised, or drained.' },
      { name: 'What mattered', instruction: 'Describe how it felt and what seemed to matter to them in that moment.' },
      { name: 'Naming the value', instruction: 'Identify the value underneath, as a direction they care about (such as honesty or connection) rather than a goal to complete.' },
      { name: 'Importance and consistency', instruction: 'Rate how important this value is to them and how consistently they have lived by it lately, and consider the gap.' },
      { name: 'Committed action', instruction: 'Choose one action that moves them toward the value, and check that the reasons are their own.' },
      { name: 'Apply and reflect', instruction: 'After acting, reflect on how it felt, and consider where else in their life this value could guide them.' },
    ],
  },
  hopeful_future: {
    name: 'Future Self and Optimism',
    method: 'the Best Possible Self exercise (King, 2001), hope theory (Snyder, 2002) and mental contrasting',
    emotional: false,
    steps: [
      { name: 'Where I am now', instruction: 'Describe where they are in this area of life today.' },
      { name: 'Hopes and worries', instruction: 'Describe how they feel about the future in this area: what they hope for and what worries them.' },
      { name: 'What is within reach', instruction: 'Separate what is within their influence from what is not.' },
      { name: 'Best Possible Self', instruction: 'Imagine that everything has gone as well as it reasonably could and describe it, then choose the part that matters most.' },
      { name: 'Pathways and agency', instruction: 'Map more than one route toward that part, name a likely obstacle on each, and write down why they believe they can do it.' },
      { name: 'Take a step and update', instruction: 'Take one step, reflect on it, and update the picture of their future.' },
    ],
  },
  understand_self: {
    name: 'Reflective Self Discovery',
    method: 'the distinction between self-reflection and insight (Grant, Franklin & Langford, 2002) and narrative identity (McAdams & McLean, 2013)',
    emotional: false,
    steps: [
      { name: 'A revealing moment', instruction: 'Describe a recent choice or moment that felt very "like me", or "not like me".' },
      { name: 'What it suggests', instruction: 'Describe how it felt and what it might say about them.' },
      { name: 'Patterns', instruction: 'Look for patterns across situations: recurring reactions, strengths they keep using.' },
      { name: 'Insight', instruction: 'Name something they now understand about themselves that they did not before, and decide what they want to keep.' },
      { name: 'Life story', instruction: 'Write about a turning point and what it led to, as a chapter of their story.' },
      { name: 'Experiment and reflect', instruction: 'Try a small action based on that insight, then reflect on how their understanding of themselves has changed.' },
    ],
  },
  creative: {
    name: 'Creative Writing',
    method: "Mazza's RES model of poetry therapy (Mazza, 2003) and self-distancing (Kross & Ayduk, 2011)",
    emotional: false,
    steps: [
      { name: 'Scene', instruction: 'Describe a moment from their day using the five senses.' },
      { name: 'Image', instruction: 'Express a feeling from it as a metaphor, colour or image.' },
      { name: 'Another perspective', instruction: "Rewrite the moment in the third person, or through someone else's eyes." },
      { name: 'Another ending', instruction: 'Write an alternative ending and consider which version feels truer, and why.' },
      { name: 'A complete piece', instruction: 'Create a short poem, story or letter about something that matters to them.' },
      { name: 'Meaning and ritual', instruction: 'Look back at a piece they wrote earlier, consider what it means to them now, and mark it with a small closing ritual or title.' },
    ],
  },
}

export function isCategoryId(value: string): value is CategoryId {
  return value in LEARNING_PATHS
}

// --- 2.6 Situations for each focus area -------------------------------------------------------
// Each situation has a tone, so a practice only gets situations that fit it: reframing, emotional
// processing and self-compassion start from something difficult; gratitude from something good.
export type Tone = 'difficult' | 'neutral' | 'positive'
export interface Situation {
  text: string
  tone: Tone
}

const d = (text: string): Situation => ({ text, tone: 'difficult' })
const n = (text: string): Situation => ({ text, tone: 'neutral' })
const p = (text: string): Situation => ({ text, tone: 'positive' })

export const SITUATIONS: Record<string, Situation[]> = {
  emotional_wellbeing: [d('a stressful moment'), d('a low or flat day'), p('a calm or content moment'), d('something that set off a strong reaction'), n('how my body felt'), d("a worry about what's ahead")],
  relationships: [n('a conversation that stayed with me'), d('a disagreement or tension'), p('someone I appreciate'), d('feeling left out or disconnected'), n('a boundary'), n('supporting someone else')],
  work_study: [d('a deadline or heavy workload'), n('a colleague, classmate or manager'), n('a decision I need to make'), n('feedback I received'), p('a success'), n('where my work or studies are heading')],
  health_routines: [n('sleep'), n('movement'), n('food and energy'), n('my morning or evening routine'), n('rest and recovery'), n('screen time')],
  personal_growth: [p('a strength I used'), d('a fear or doubt'), n("a value I acted on, or didn't"), n('a recent change'), n("a skill I'm learning"), n("who I'm becoming")],
}

/** Everyday situations used when an area runs out, for a "Something else" area without its own list, or with no area. */
export const GENERIC_SITUATIONS: Situation[] = [
  n('a recent moment that stood out'), d('a small challenge'), p('something that went well'), n('a decision'), n('a change'),
  n('a conversation'), p('a moment I felt proud'), d("something I keep putting off"), n('a habit I noticed'), p('a place that matters to me'),
  d('a mistake I made'), d('a moment I felt stuck'), n('something I noticed about myself'), n('an ordinary part of my day'), p('a kind thing someone did'),
]

/** Which situation tones fit each practice. Practices not listed take any tone. */
export const CATEGORY_TONES: Partial<Record<CategoryId, Tone[]>> = {
  reframe: ['difficult', 'neutral'],
  process_emotions: ['difficult', 'neutral'],
  self_kindness: ['difficult', 'neutral'],
  gratitude: ['positive', 'neutral'],
}

'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { saveQuestionnaireResponses, startTodaysEntry } from '@/app/actions/journal'
import {
  WEEKDAYS,
  DAY_PRESETS,
  ANCHOR_EXAMPLES,
  anchorSentence,
  defaultDaysForFrequency,
  stepsFor,
  withinLimits,
  type Question,
  type QuestionnaireResponses,
} from '@/lib/questionnaire'
import { Compass, ChevronRight, ChevronLeft, Sparkles, ArrowLeft } from 'lucide-react'
import AccessibilityMenu from '@/components/accessibility/accessibility-menu'


const focusRing = 'focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary'
const chipClass = `rounded-full border-2 px-3 py-1.5 text-xs font-medium transition-colors ${focusRing}`
const inputClass =
  'w-full rounded-xl border-2 border-border bg-background px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none'

interface Props {
  userName: string
  /** 'checkin' is the 30-day check-in: fewer questions, pre-filled with the current answers. */
  mode?: 'onboarding' | 'checkin'
  initialAnswers?: QuestionnaireResponses
}

function asString(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

function asArray(value: string | string[] | undefined) {
  return Array.isArray(value) ? value : []
}

function isAnswered(q: Question, answers: QuestionnaireResponses) {
  switch (q.kind) {
    case 'single':
      return q.options.some(o => o.value === answers[q.key])
    case 'multi': {
      const selected = asArray(answers[q.key])
      if (selected.length === 0) return false
      if (q.otherValue && selected.includes(q.otherValue)) {
        return asString(answers[`${q.key}_other`]).trim().length > 0
      }
      return true
    }
    case 'anchor':
      return anchorSentence(answers) !== null
    case 'text':
      return true
  }
}

export default function QuestionnairePage({ userName, mode = 'onboarding', initialAnswers }: Props) {
  const router = useRouter()
  const savedRef = useRef(false)
  const isCheckin = mode === 'checkin'
  const [stepIndex, setStepIndex] = useState(0)
  const [qIndex, setQIndex] = useState(0)
  // At the check-in the person starts from their current answers (minus last time's check-in answer).
  const [answers, setAnswers] = useState<QuestionnaireResponses>(() => {
    const { checkin_difficulty: _previous, ...rest } = initialAnswers ?? {}
    return isCheckin ? rest : {}
  })
  // Q4 and Q5 limits follow the Q1 answer, and two pairs add a question, so the steps depend on the answers.
  const STEPS = stepsFor(mode, answers)
  const ALL_QUESTIONS = STEPS.flatMap(step => step.questions)
  const TOTAL = ALL_QUESTIONS.length
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const currentStep = STEPS[stepIndex]
  const currentQ = currentStep.questions[qIndex]
  const globalIndex = STEPS.slice(0, stepIndex).reduce((acc, s) => acc + s.questions.length, 0) + qIndex
  const progress = Math.round((globalIndex / TOTAL) * 100)
  const canContinue = isAnswered(currentQ, answers)
  const isLast = stepIndex === STEPS.length - 1 && qIndex === currentStep.questions.length - 1

  function setAnswer(key: string, value: string | string[]) {
    setAnswers(prev => withinLimits({ ...prev, [key]: value }))
  }

  function toggleMulti(key: string, value: string, maxSelect: number) {
    setAnswers(prev => {
      const existing = asArray(prev[key])
      if (maxSelect === 1) return withinLimits({ ...prev, [key]: [value] })
      if (existing.includes(value)) return withinLimits({ ...prev, [key]: existing.filter(v => v !== value) })
      if (existing.length >= maxSelect) return prev
      return withinLimits({ ...prev, [key]: [...existing, value] })
    })
  }

  function goTo(nextStep: number, nextQ: number) {
    const next = STEPS[nextStep].questions[nextQ]
    // Q7's day selector is pre-filled from Q6 the first time it is shown.
    if (next.kind === 'anchor' && answers.anchor_days === undefined) {
      setAnswer('anchor_days', defaultDaysForFrequency(asString(answers.starting_frequency)))
    }
    setStepIndex(nextStep)
    setQIndex(nextQ)
  }

  function handleNext() {
    if (!canContinue) return
    if (qIndex < currentStep.questions.length - 1) {
      goTo(stepIndex, qIndex + 1)
    } else if (stepIndex < STEPS.length - 1) {
      goTo(stepIndex + 1, 0)
    } else {
      handleFinish()
    }
  }

  function handleBack() {
    if (qIndex > 0) {
      setQIndex(qIndex - 1)
    } else if (stepIndex > 0) {
      setStepIndex(stepIndex - 1)
      setQIndex(STEPS[stepIndex - 1].questions.length - 1)
    }
  }

  function cleanedAnswers(): QuestionnaireResponses {
    const cleaned: QuestionnaireResponses = {}
    for (const [key, value] of Object.entries(answers)) {
      const trimmed = typeof value === 'string' ? value.trim() : value
      if (trimmed === '' || (Array.isArray(trimmed) && trimmed.length === 0)) continue
      cleaned[key] = trimmed
    }
    // Drop "Something else" text if that option was unticked.
    for (const q of ALL_QUESTIONS) {
      if (q.kind === 'multi' && q.otherValue && !asArray(answers[q.key]).includes(q.otherValue)) {
        delete cleaned[`${q.key}_other`]
      }
    }
    return withinLimits(cleaned)
  }

  async function handleFinish() {
    setLoading(true)
    setError('')
    try {
      const final = cleanedAnswers()
      // Save once, so retrying after a failed prompt does not store the answers twice.
      if (!savedRef.current) {
        await saveQuestionnaireResponses(final)
        savedRef.current = true
      }
      // Opens today's entry: the next prompt in the plan, built from these answers.
      const result = await startTodaysEntry(new Date().toLocaleDateString('en-CA'), final)
      if ('error' in result) throw new Error(result.error)
      router.push(`/journal/${result.id}`)
    } catch {
      setError(
        savedRef.current
          ? `Your answers are saved, but we could not write your ${isCheckin ? 'next' : 'first'} prompt just now. Please try again.`
          : 'Something went wrong. Please try again.',
      )
      setLoading(false)
    }
  }

  function renderOptions(q: Question) {
    if (q.kind !== 'single' && q.kind !== 'multi') return null
    const recommended = q.kind === 'single' && q.recommended ? q.recommended(answers) : []
    const isSingleChoice = q.kind === 'single' || q.maxSelect === 1
    const selected = q.kind === 'multi' ? asArray(answers[q.key]) : [asString(answers[q.key])]

    return (
      <div className="space-y-3" role={isSingleChoice ? 'radiogroup' : 'group'}>
        {q.options.map(opt => {
          const isChecked = selected.includes(opt.value)
          const isDisabled = q.kind === 'multi' && !isSingleChoice && !isChecked && selected.length >= q.maxSelect
          const isRecommended = recommended.includes(opt.value)
          return (
            <label
              key={opt.value}
              className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3.5 transition-colors focus-within:outline focus-within:outline-3 focus-within:outline-primary ${
                isChecked
                  ? 'border-primary bg-primary/5'
                  : isDisabled
                    ? 'border-border bg-background opacity-50 cursor-not-allowed'
                    : 'border-border bg-background hover:border-primary/40 cursor-pointer'
              }`}
            >
              <input
                type={isSingleChoice ? 'radio' : 'checkbox'}
                name={q.key}
                value={opt.value}
                checked={isChecked}
                disabled={isDisabled}
                onChange={() =>
                  q.kind === 'multi' ? toggleMulti(q.key, opt.value, q.maxSelect) : setAnswer(q.key, opt.value)
                }
                className="mt-0.5 h-4 w-4 shrink-0 text-primary"
              />
              <span className="flex-1 whitespace-pre-line text-sm text-foreground leading-relaxed">
                {opt.label}
                {isRecommended && (
                  <span className="ml-2 inline-block rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                    Recommended for you
                  </span>
                )}
                {opt.hint && <span className="mt-1 block text-xs text-muted-foreground">{opt.hint}</span>}
              </span>
            </label>
          )
        })}
        {q.kind === 'multi' && q.otherValue && selected.includes(q.otherValue) && (
          <div>
            <label htmlFor={`${q.key}_other`} className="sr-only">
              Tell us more
            </label>
            <input
              id={`${q.key}_other`}
              type="text"
              autoFocus
              maxLength={200}
              value={asString(answers[`${q.key}_other`])}
              onChange={e => setAnswer(`${q.key}_other`, e.target.value)}
              placeholder="Tell us in a few words"
              className={inputClass}
            />
          </div>
        )}
      </div>
    )
  }

  function renderAnchor() {
    const activity = asString(answers.anchor_activity)
    const time = asString(answers.anchor_time)
    const days = asArray(answers.anchor_days)
    const sentence = anchorSentence(answers)

    function toggleDay(day: string) {
      setAnswer('anchor_days', days.includes(day) ? days.filter(d => d !== day) : [...days, day])
    }

    return (
      <div className="space-y-6">
        <div>
          <label htmlFor="anchor_activity" className="mb-2 block text-sm font-semibold text-foreground">
            After I…
          </label>
          <input
            id="anchor_activity"
            type="text"
            maxLength={120}
            value={activity}
            onChange={e => setAnswer('anchor_activity', e.target.value)}
            placeholder="pour my morning coffee"
            className={inputClass}
          />
          <div className="mt-3 flex flex-wrap gap-2" aria-label="Example activities">
            {ANCHOR_EXAMPLES.map(example => (
              <button
                key={example}
                type="button"
                onClick={() => setAnswer('anchor_activity', example)}
                className={`${chipClass} ${
                  activity === example ? 'border-primary bg-primary/5 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
                }`}
              >
                {example}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="anchor_time" className="mb-2 block text-sm font-semibold text-foreground">
            Usually around…
          </label>
          <input
            id="anchor_time"
            type="time"
            value={time}
            onChange={e => setAnswer('anchor_time', e.target.value)}
            className={`${inputClass} max-w-40`}
          />
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-foreground">On these days…</legend>
          <div className="mb-3 flex flex-wrap gap-2">
            {DAY_PRESETS.map(preset => {
              const active = preset.days.length === days.length && preset.days.every(d => days.includes(d))
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setAnswer('anchor_days', preset.days)}
                  aria-pressed={active}
                  className={`${chipClass} ${
                    active ? 'border-primary bg-primary/5 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
                  }`}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {WEEKDAYS.map(day => {
              const active = days.includes(day.value)
              return (
                <button
                  key={day.value}
                  type="button"
                  onClick={() => toggleDay(day.value)}
                  aria-pressed={active}
                  className={`rounded-lg border-2 py-2 text-xs font-semibold transition-colors ${focusRing} ${
                    active ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground hover:border-primary/40'
                  }`}
                >
                  {day.label}
                </button>
              )
            })}
          </div>
        </fieldset>

        {sentence && (
          <p className="rounded-xl bg-primary/5 px-4 py-3 text-sm font-medium text-foreground" aria-live="polite">
            {sentence}
          </p>
        )}
      </div>
    )
  }

  function renderText(q: Extract<Question, { kind: 'text' }>) {
    const value = asString(answers[q.key])
    return (
      <div>
        <label htmlFor={q.key} className="mb-2 block text-sm font-semibold text-foreground">
          {q.prefix}
        </label>
        <input
          id={q.key}
          type="text"
          maxLength={200}
          value={value}
          onChange={e => setAnswer(q.key, e.target.value)}
          placeholder="do a 2-minute check-in before bed"
          className={inputClass}
        />
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Example fallback plans">
          {q.examples.map(example => (
            <button
              key={example}
              type="button"
              onClick={() => setAnswer(q.key, example)}
              className={`${chipClass} ${
                value === example ? 'border-primary bg-primary/5 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'
              }`}
            >
              {example}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top bar */}
      <div className="flex items-center justify-between px-6 pt-6">
        <Link
          href="/disclosure"
          className={`inline-flex items-center gap-1.5 rounded-xl border-2 border-border px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary ${focusRing}`}
          aria-label="Go back to disclosure page"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </Link>
        <AccessibilityMenu />
      </div>

      <main id="main-content" className="flex-1 flex flex-col items-center justify-center px-6 py-8">
        <div className="w-full max-w-xl">
          {/* Header */}
          <div className="mb-8 text-center">
            <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10" aria-hidden="true">
              <Compass className="h-6 w-6 text-primary" strokeWidth={1.5} />
            </div>
            <h1 className="text-xl font-bold text-foreground">Journaling Preferences</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {isCheckin
                ? `Hi ${userName.split(' ')[0]}, ${TOTAL} quick questions to shape the rest of your prompts`
                : `Hi ${userName.split(' ')[0]}, ${TOTAL} quick questions to personalise your prompts`}
            </p>
          </div>

          {/* Progress */}
          <div
            className="mb-8"
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Question ${globalIndex + 1} of ${TOTAL}`}
          >
            <div className="mb-2 flex justify-between text-xs text-muted-foreground">
              <span>{currentStep.section}</span>
              <span>
                {globalIndex + 1} of {TOTAL}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all duration-500"
                style={{ width: `${((globalIndex + 1) / TOTAL) * 100}%` }}
              />
            </div>
          </div>

          {/* Question card */}
          <div className="rounded-2xl border border-border bg-card px-6 py-8 shadow-sm sm:px-8">
            <fieldset key={currentQ.key}>
              <legend className="mb-1 text-lg font-semibold text-foreground leading-snug text-balance">
                {currentQ.question}
                {currentQ.kind === 'text' && (
                  <span className="ml-2 align-middle text-xs font-medium text-muted-foreground">(optional)</span>
                )}
              </legend>
              {currentQ.description && (
                <p className="mb-5 text-sm text-muted-foreground leading-relaxed">{currentQ.description}</p>
              )}
              {currentQ.kind === 'multi' && (
                <p className="mb-5 text-xs text-muted-foreground">
                  {currentQ.maxSelect === 1
                    ? 'Choose one'
                    : `Choose up to ${currentQ.maxSelect} — ${asArray(answers[currentQ.key]).length} selected`}
                </p>
              )}
              {!currentQ.description && currentQ.kind === 'single' && <div className="mb-6" />}

              {currentQ.kind === 'anchor' && renderAnchor()}
              {currentQ.kind === 'text' && renderText(currentQ)}
              {renderOptions(currentQ)}
            </fieldset>
          </div>

          {/* Error */}
          {error && (
            <p role="alert" className="mt-4 text-center text-sm text-destructive">
              {error}
            </p>
          )}

          {/* Navigation */}
          <div className="mt-6 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={handleBack}
              disabled={stepIndex === 0 && qIndex === 0}
              className={`inline-flex items-center gap-1.5 rounded-xl border-2 border-border px-5 py-2.5 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-30 disabled:cursor-not-allowed ${focusRing}`}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={!canContinue || loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-primary disabled:opacity-40 disabled:cursor-not-allowed"
              aria-busy={loading}
            >
              {loading ? (
                <>{isCheckin ? 'Updating your next prompts…' : 'Generating your first prompt…'}</>
              ) : isLast ? (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" /> {isCheckin ? 'Save and continue' : 'Begin Journaling'}
                </>
              ) : currentQ.kind === 'text' && !asString(answers[currentQ.key]).trim() ? (
                <>
                  Skip <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </>
              ) : (
                <>
                  Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </div>
      </main>
    </div>
  )
}

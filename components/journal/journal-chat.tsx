'use client'

import { useState, useRef, useEffect } from 'react'
import Link from 'next/link'
import { addJournalResponse, updateJournalEntry, updateJournalResponse } from '@/app/actions/journal'
import { ENCOURAGEMENT, isEditable } from '@/lib/journal-companion'
import { Send, Mic, MicOff, Volume2, VolumeX, BookOpen, ArrowLeft, Sparkles, Heart, LockKeyhole, Pencil } from 'lucide-react'
import AccessibilityMenu from '@/components/accessibility/accessibility-menu'

interface JournalResponse {
  id: string
  body: string
  createdAt: Date | string
}

interface Entry {
  id: string
  title: string
  prompt: string
  createdAt: Date
  responses: JournalResponse[]
}

interface Props {
  entry: Entry
  userName: string
}

/** Returns true if the entry was created on today's calendar date (in local time) */
function isSameDay(date: Date): boolean {
  const now = new Date()
  const d = new Date(date)
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  )
}

const LOCKED_HINT = 'Responses can be edited for 24 hours after you write them.'

export default function JournalChat({ entry, userName }: Props) {
  const createdAt = new Date(entry.createdAt)
  const isToday = isSameDay(createdAt)

  const [responses, setResponses] = useState<JournalResponse[]>(entry.responses)
  const [input, setInput] = useState('')
  const [listening, setListening] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState(entry.title)
  const [editingTitle, setEditingTitle] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  // Re-checked every minute so a pencil greys out on its own once 24 hours pass.
  const [now, setNow] = useState(() => Date.now())
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const recognitionRef = useRef<any>(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  // Scroll to bottom when a response is added
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [responses.length])

  // Auto-resize textarea
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.style.height = 'auto'
      inputRef.current.style.height = `${inputRef.current.scrollHeight}px`
    }
  }, [input])

  async function handleSend() {
    const text = input.trim()
    if (!text || !isToday || saving) return

    setSaving(true)
    setError(null)
    try {
      const saved = await addJournalResponse(entry.id, text)
      setResponses(prev => [...prev, saved])
      setInput('')
    } catch {
      setError('Your response could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  function startEditing(response: JournalResponse) {
    if (!isEditable(response.createdAt, now)) return
    setEditingId(response.id)
    setEditDraft(response.body)
    setError(null)
  }

  async function saveEdit() {
    const text = editDraft.trim()
    if (!editingId || !text) return

    setSaving(true)
    setError(null)
    try {
      const result = await updateJournalResponse(editingId, text)
      if ('ok' in result) {
        setResponses(prev => prev.map(r => (r.id === editingId ? { ...r, body: text } : r)))
        setEditingId(null)
      } else if (result.error === 'locked') {
        // The server's clock says the 24 hours are up: close the editor and lock the pencil.
        setError(LOCKED_HINT)
        setEditingId(null)
        setResponses(prev => prev.map(r => (r.id === editingId ? { ...r, createdAt: new Date(0) } : r)))
      } else {
        setError('Your edit could not be saved. Please try again.')
      }
    } catch {
      setError('Your edit could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function handleTitleSave() {
    setEditingTitle(false)
    await updateJournalEntry(entry.id, { title })
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  function toggleListening() {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) {
      alert('Speech recognition is not supported in this browser. Please try Chrome or Edge.')
      return
    }
    if (listening) {
      recognitionRef.current?.stop()
      setListening(false)
      return
    }
    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = 'en-US'
    recognition.onresult = (event: any) => {
      const transcript = Array.from(event.results).map((r: any) => r[0].transcript).join('')
      setInput(transcript)
    }
    recognition.onend = () => setListening(false)
    recognition.onerror = () => setListening(false)
    recognitionRef.current = recognition
    recognition.start()
    setListening(true)
  }

  function speakText(text: string) {
    if (!('speechSynthesis' in window)) {
      alert('Text-to-speech is not supported in this browser. Please try Chrome, Edge, or Safari.')
      return
    }

    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'en-US'
    utterance.rate = 1
    utterance.pitch = 1
    utterance.onstart = () => setSpeaking(true)
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => setSpeaking(false)

    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  }

  const formattedDate = createdAt.toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })

  return (
    <div className="flex h-screen flex-col bg-(--chat-bg)">
      {/* Header */}
      <header className="flex items-center gap-3 border-b border-border bg-card px-4 py-3 shadow-sm">
        <Link
          href="/archive"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary"
          aria-label="Back to journal archive"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Link>

        <div className="flex-1 min-w-0">
          {editingTitle && isToday ? (
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              onBlur={handleTitleSave}
              onKeyDown={e => { if (e.key === 'Enter') handleTitleSave() }}
              autoFocus
              className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm font-semibold text-foreground focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary"
              aria-label="Edit entry title"
            />
          ) : (
            <button
              type="button"
              onClick={() => isToday && setEditingTitle(true)}
              className={`block max-w-full truncate text-left text-sm font-semibold text-foreground rounded ${isToday ? 'hover:text-primary focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary cursor-pointer' : 'cursor-default'}`}
              aria-label={isToday ? `Entry title: ${title}. Click to edit.` : `Entry title: ${title}`}
              aria-disabled={!isToday}
            >
              {title}
            </button>
          )}
          <p className="text-xs text-muted-foreground">
            {saving ? 'Saving…' : (
              <time dateTime={createdAt.toISOString()}>{formattedDate}</time>
            )}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <AccessibilityMenu />
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10" aria-hidden="true">
            <BookOpen className="h-4 w-4 text-primary" />
          </div>
        </div>
      </header>

      {/* Banner for past entries */}
      {!isToday && (
        <div
          className="flex items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800"
          role="status"
        >
          <LockKeyhole className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            This entry is from <strong>{formattedDate}</strong>. New responses can only be added on the day of the entry. {LOCKED_HINT}
          </span>
        </div>
      )}

      {/* Prompt and responses */}
      <main
        id="main-content"
        className="flex-1 overflow-y-auto px-4 py-6"
        aria-label="Journal entry"
      >
        <div className="mx-auto max-w-2xl space-y-4">
          {/* Prompt of the day */}
          <div className="flex justify-start">
            <div className="mr-2 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10" aria-hidden="true">
              <Sparkles className="h-4 w-4 text-primary" />
            </div>
            <div
              className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-(--bubble-ai) px-4 py-3 text-sm leading-relaxed text-(--bubble-ai-text)"
              role="article"
              aria-label="Journaling prompt"
            >
              {entry.prompt}
            </div>
          </div>

          {responses.map((response, i) => {
            const editable = isEditable(response.createdAt, now)
            const isEditing = editingId === response.id

            return (
              <div key={response.id} className="space-y-4">
                <div className="flex justify-end">
                  <div className="flex max-w-[80%] flex-col items-end gap-1">
                    {isEditing ? (
                      <div className="w-full min-w-[16rem] rounded-2xl rounded-br-sm border-2 border-primary bg-background p-2">
                        <label htmlFor={`edit-${response.id}`} className="sr-only">Edit your response</label>
                        <textarea
                          id={`edit-${response.id}`}
                          value={editDraft}
                          onChange={e => setEditDraft(e.target.value)}
                          rows={4}
                          autoFocus
                          className="w-full resize-y bg-transparent px-2 py-1 text-sm leading-relaxed text-foreground focus:outline-none"
                        />
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={saveEdit}
                            disabled={!editDraft.trim() || saving}
                            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-40 focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="whitespace-pre-wrap rounded-2xl rounded-br-sm bg-(--bubble-user) px-4 py-3 text-sm leading-relaxed text-(--bubble-user-text)"
                        aria-label="Your response"
                      >
                        {response.body}
                      </div>
                    )}

                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => startEditing(response)}
                        disabled={!editable}
                        title={editable ? 'Edit this response' : LOCKED_HINT}
                        aria-label={editable ? 'Edit this response' : `Editing locked. ${LOCKED_HINT}`}
                        className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:text-primary focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-muted-foreground"
                      >
                        {editable
                          ? <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          : <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />}
                        {editable ? 'Edit' : 'Locked'}
                      </button>
                    )}
                  </div>
                  <div className="ml-2 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs font-bold text-primary" aria-hidden="true">
                    {userName.charAt(0).toUpperCase()}
                  </div>
                </div>

                {/* Fixed encouragement, shown once after the first response only */}
                {i === 0 && (
                  <div className="flex justify-center">
                    <div className="flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-4 py-2 text-xs text-primary/80 italic max-w-[85%] text-center">
                      <Heart className="h-3 w-3 shrink-0 text-primary/60" aria-hidden="true" />
                      <span role="note" aria-label="Words of encouragement">{ENCOURAGEMENT}</span>
                    </div>
                  </div>
                )}
              </div>
            )
          })}

          {error && (
            <p role="alert" className="text-center text-xs text-destructive">{error}</p>
          )}

          <div ref={bottomRef} aria-hidden="true" />
        </div>
      </main>

      {/* Input area: responses can only be added on the day of the entry */}
      {isToday && (
        <footer className="border-t border-border bg-card px-4 py-4">
          <div className="mx-auto max-w-2xl">
            <div
              className="flex items-end gap-3 rounded-2xl border-2 border-border bg-background px-4 py-3 focus-within:border-primary transition-colors"
              role="group"
              aria-label="Journal entry input"
            >
              <label htmlFor="journal-input" className="sr-only">
                Type your journal response. Press Enter to send, Shift+Enter for a new line.
              </label>
              <textarea
                id="journal-input"
                ref={inputRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Write your thoughts here… (Enter to send, Shift+Enter for new line)"
                rows={1}
                className="flex-1 resize-none bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none leading-relaxed max-h-40"
                aria-multiline="true"
                aria-label="Journal response"
              />

              <button
                type="button"
                onClick={toggleListening}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary ${
                  listening
                    ? 'bg-destructive text-white animate-pulse'
                    : 'bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                }`}
                aria-label={listening ? 'Stop voice input' : 'Start voice input (voice to text)'}
                aria-pressed={listening}
              >
                {listening
                  ? <MicOff className="h-4 w-4" aria-hidden="true" />
                  : <Mic className="h-4 w-4" aria-hidden="true" />
                }
              </button>

              <button
                type="button"
                onClick={() => speakText(entry.prompt)}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline focus-visible:outline-3 focus-visible:outline-primary ${
                  speaking
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                }`}
                aria-label={speaking ? 'Stop speaking prompt' : 'Read prompt aloud'}
              >
                {speaking
                  ? <VolumeX className="h-4 w-4" aria-hidden="true" />
                  : <Volume2 className="h-4 w-4" aria-hidden="true" />
                }
              </button>

              <button
                type="button"
                onClick={handleSend}
                disabled={!input.trim() || saving}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Send journal response"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-2 text-center text-xs text-muted-foreground">
              Each response is saved when you send it. {LOCKED_HINT}
            </p>
          </div>
        </footer>
      )}
    </div>
  )
}

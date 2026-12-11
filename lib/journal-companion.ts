// Shared by the browser and the server.
//
// SAFEGUARD: journal entries are never sent to Claude or any other AI. Nothing in an entry
// replies to what the person writes.

// Shown once, after the person's first response in an entry. Edit this line to change it.
export const ENCOURAGEMENT = 'Thank you for showing up for yourself today.'

// How long a response stays editable after it is written.
export const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000

export function isEditable(createdAt: Date | string, now: number = Date.now()) {
  return now - new Date(createdAt).getTime() < EDIT_WINDOW_MS
}

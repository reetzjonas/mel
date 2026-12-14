import { PREF, readPref, writePref } from './preferences'

/**
 * Whether the mail list groups messages into conversations.
 *
 * Stored per device (localStorage), like the theme and the calendar
 * visibility toggles — it is a view preference, not account state.
 */

export function conversationView(): boolean {
  // Default on: the stored value is only ever written by the settings toggle,
  // so "nothing stored" means "never touched it", not "turned it off".
  return readPref(PREF.conversations) !== 'off'
}

const listeners = new Set<(on: boolean) => void>()

/** Called after every change, so a mounted mail list can follow it. */
export function onConversationViewChange(listener: (on: boolean) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function setConversationView(on: boolean): void {
  writePref(PREF.conversations, on ? 'on' : 'off')
  for (const listener of listeners) listener(on)
}

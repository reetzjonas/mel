import { PREF, readPref, writePref } from './preferences'

/**
 * How long a sent message waits on this device before it really goes out.
 *
 * Stored per device (localStorage) and not part of settings sync, like the
 * remote-image policy.
 */

/** What Settings offers, in seconds. */
export const UNDO_SEND_CHOICES = [5, 10, 20, 30]

const DEFAULT_SECONDS = 10
const MAX_SECONDS = 60

export function undoSendSeconds(): number {
  // Any whole number of seconds is honoured, not only the ones on offer: the
  // e2e suite stores a shorter wait (playwright.config.ts).
  const stored = Number(readPref(PREF.undoSend))
  return Number.isInteger(stored) && stored >= 1 && stored <= MAX_SECONDS ? stored : DEFAULT_SECONDS
}

export function setUndoSendSeconds(seconds: number): void {
  writePref(PREF.undoSend, String(seconds))
}

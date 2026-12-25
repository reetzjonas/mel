import type { EmailHeader } from './email'

/*
 * JMAP has no snooze, so mel makes one out of two things every server has: a
 * folder the message waits in, and a keyword saying until when. The time is
 * part of the keyword's name, since a keyword has no value of its own.
 *
 * The keyword stays after the message has come back. It then says when that
 * was, which is where the message belongs in the list: filed under the day it
 * first arrived, it would return to a place nobody looks at.
 */
const PREFIX = 'mel-snoozed-until-'

export function snoozeKeyword(until: number): string {
  return `${PREFIX}${Math.floor(until / 1000)}`
}

export function snoozeKeywords(keywords: Record<string, true>): string[] {
  return Object.keys(keywords).filter((k) => k.startsWith(PREFIX))
}

/** When the message comes back, or came back, in epoch ms; null when it was never snoozed. */
export function snoozedUntil(keywords: Record<string, true>): number | null {
  const times = snoozeKeywords(keywords)
    .map((k) => Number(k.slice(PREFIX.length)) * 1000)
    .filter((n) => Number.isFinite(n) && n > 0)
  return times.length ? Math.max(...times) : null
}

/** The moment a list files the message under. */
export function listedAt(h: Pick<EmailHeader, 'receivedAt' | 'keywords'>): number {
  return snoozedUntil(h.keywords) ?? Date.parse(h.receivedAt)
}

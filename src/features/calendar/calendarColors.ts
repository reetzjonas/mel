import type { Calendar } from '../../domain/calendar'
import { BIRTHDAY_CALENDAR_ID, BIRTHDAY_COLOR } from './birthdays'

/** Colours for calendars the server has not coloured; also the first swatches offered. */
export const FALLBACK_COLORS = ['#2d5bd1', '#0e9488', '#c2560f', '#7c3aed', '#b91c62', '#4d7c0f']

/** What the calendar dialog offers: the fallbacks plus two neutrals-ish extras. */
export const CALENDAR_SWATCHES = [...FALLBACK_COLORS, '#ca8a04', '#64748b']

/** The colour a calendar is drawn in: its own, else a fallback by position. */
export function colorFor(calendars: Calendar[], calendarId: string | undefined): string | null {
  if (!calendarId) return null
  if (calendarId === BIRTHDAY_CALENDAR_ID) return BIRTHDAY_COLOR
  const cal = calendars.find((c) => c.id === calendarId)
  if (cal?.color) return cal.color
  const idx = calendars.findIndex((c) => c.id === calendarId)
  return idx >= 0 ? FALLBACK_COLORS[idx % FALLBACK_COLORS.length]! : null
}

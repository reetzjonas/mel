import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent } from '../domain/calendar'
import { currentLocale } from './i18n'
import { parseDuration } from './recurrence'

const VIEWER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

const dayFmt = new Intl.DateTimeFormat(currentLocale, {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})
const dateTimeFmt = new Intl.DateTimeFormat(currentLocale, {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
})
const timeFmt = new Intl.DateTimeFormat(currentLocale, { hour: 'numeric', minute: '2-digit' })

/** A date-only value shown as the day it names, wherever the reader is. */
function plainDay(date: Temporal.PlainDate): Date {
  return new Date(date.year, date.month - 1, date.day)
}

/** When an event is, spelled out: a day, a run of days, or a day with its hours. */
export function formatEventWhen(
  event: Pick<CalendarEvent, 'start' | 'duration' | 'timeZone' | 'showWithoutTime'>,
): string {
  if (event.showWithoutTime) {
    const start = Temporal.PlainDate.from(event.start.slice(0, 10))
    // The stored duration is exclusive; the last day a reader cares about is
    // the one before it ends.
    const days = Math.max(1, Math.round(parseDuration(event.duration).total({ unit: 'hour' }) / 24))
    return days > 1
      ? `${dayFmt.format(plainDay(start))} – ${dayFmt.format(plainDay(start.add({ days: days - 1 })))}`
      : dayFmt.format(plainDay(start))
  }
  const zoned = Temporal.PlainDateTime.from(event.start).toZonedDateTime(
    event.timeZone ?? VIEWER_ZONE,
  )
  const start = new Date(zoned.epochMilliseconds)
  const end = new Date(zoned.add(parseDuration(event.duration)).epochMilliseconds)
  return `${dateTimeFmt.format(start)} – ${timeFmt.format(end)}`
}

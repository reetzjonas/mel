import { Temporal } from 'temporal-polyfill'
import { Frequency, RRule, Weekday } from 'rrule'
import type { CalendarEvent, Occurrence, RecurrenceRule } from '../domain/calendar'
import { isExcluded, occurrenceEvent } from './occurrence'

/**
 * Recurrence expansion. rrule has known DST edge cases, so we never let it
 * touch real timezones: occurrences are generated in *wall-clock* time
 * (local date-times treated as fake-UTC) and each one is then anchored to
 * the event's IANA zone via Temporal. This keeps "10:00 every Monday"
 * at 10:00 across DST transitions.
 */

const FREQ: Record<RecurrenceRule['frequency'], Frequency> = {
  daily: RRule.DAILY,
  weekly: RRule.WEEKLY,
  monthly: RRule.MONTHLY,
  yearly: RRule.YEARLY,
}

const DAYS: Record<string, Weekday> = {
  mo: RRule.MO,
  tu: RRule.TU,
  we: RRule.WE,
  th: RRule.TH,
  fr: RRule.FR,
  sa: RRule.SA,
  su: RRule.SU,
}

/** "mo", or "2mo" for the second one of the period. */
function weekdayOf(code: string): Weekday | undefined {
  const day = DAYS[code.slice(-2).toLowerCase()]
  const nth = parseInt(code, 10)
  return nth ? day?.nth(nth) : day
}

function localToFakeUtc(local: string): Date {
  // "2026-08-03T10:00:00" → Date holding that wall time as if it were UTC.
  return new Date(`${local}Z`)
}

function fakeUtcToInstant(fake: Date, timeZone: string): Date {
  const pdt = Temporal.PlainDateTime.from(fake.toISOString().slice(0, 19))
  return new Date(pdt.toZonedDateTime(timeZone).epochMilliseconds)
}

/** A thousand years: longer than any event, short of where dates run out. */
const MAX_DURATION_DAYS = 365_000

/**
 * A JSCalendar duration (RFC 8984 S1.4.6) — which may be in weeks, "P1W3D".
 *
 * Weeks come back as days. Temporal refuses `total()` on a duration with
 * weeks unless given a `relativeTo` ("Missing relativeTo"), and a week is
 * always seven days here, so adding either to a date gives the same answer.
 *
 * Whatever is no such duration counts as none, and so does one that no
 * calendar date can be reached by: one bad event must not take the whole
 * calendar down. JSCalendar has no months or years, which Temporal would read.
 */
export function parseDuration(iso: string): Temporal.Duration {
  const none = new Temporal.Duration()
  try {
    const d = Temporal.Duration.from(iso || 'PT0S')
    if (d.years || d.months) return none
    const inDays = d.with({ weeks: 0, days: d.days + d.weeks * 7 })
    return Math.abs(inDays.total({ unit: 'days' })) > MAX_DURATION_DAYS ? none : inDays
  } catch {
    return none
  }
}

function durationMs(iso: string): number {
  return parseDuration(iso).total({ unit: 'milliseconds' })
}

/**
 * Where an occurrence starting at `start` ends, by RFC 8984 S1.4.6: days go
 * on the local date — the same wall-clock time, however long that day was —
 * and hours, minutes and seconds are added in absolute time. Temporal's
 * zoned `add` does exactly that. An all-day event lasts at least its day.
 */
function endOf(start: Date, duration: Temporal.Duration, zone: string, allDay: boolean): Date {
  const zoned = Temporal.Instant.fromEpochMilliseconds(start.getTime()).toZonedDateTimeISO(zone)
  let end = zoned.add(duration)
  if (allDay) {
    const nextDay = zoned.add({ days: 1 })
    if (Temporal.ZonedDateTime.compare(end, nextDay) < 0) end = nextDay
  }
  return new Date(end.epochMilliseconds)
}

const MAX_OCCURRENCES = 500

/** The local date-time an occurrence is keyed by, from its fake-UTC start. */
function recurrenceIdOf(fakeStart: Date): string {
  return fakeStart.toISOString().slice(0, 19)
}

export function expandOccurrences(
  event: CalendarEvent,
  windowStartUtc: Date,
  windowEndUtc: Date,
  viewerZone: string,
): Occurrence[] {
  const durMs = durationMs(event.duration)

  const toOccurrence = (
    fakeStart: Date,
    recurrenceId: string | null = null,
    forEvent: CalendarEvent = event,
  ): Occurrence => {
    const zone = forEvent.showWithoutTime ? viewerZone : (forEvent.timeZone ?? viewerZone)
    const start = fakeUtcToInstant(fakeStart, zone)
    return {
      eventId: event.id,
      recurrenceId,
      start,
      end: endOf(start, parseDuration(forEvent.duration), zone, forEvent.showWithoutTime),
      allDay: forEvent.showWithoutTime,
    }
  }

  if (!event.recurrenceRule) {
    const occ = toOccurrence(localToFakeUtc(event.start))
    return occ.end > windowStartUtc && occ.start < windowEndUtc ? [occ] : []
  }

  const overrides = event.recurrenceOverrides ?? {}

  /*
   * An overridden occurrence is built from its patch instead of the rule, and
   * every override is considered whatever the window is: one may have been
   * moved *into* view from a date the rule's own window does not reach, and a
   * recurrence id the rule never produces is an occurrence in its own right
   * (RFC 8984 allows an override to add one).
   */
  const overridden: Occurrence[] = []
  for (const [recurrenceId, patch] of Object.entries(overrides)) {
    if (isExcluded(patch)) continue
    const moved = occurrenceEvent(event, recurrenceId)
    if (!moved.start) continue
    overridden.push(toOccurrence(localToFakeUtc(moved.start), recurrenceId, moved))
  }

  const r = event.recurrenceRule
  const rule = new RRule({
    freq: FREQ[r.frequency],
    interval: r.interval ?? 1,
    count: r.count ? Math.min(r.count, MAX_OCCURRENCES) : undefined,
    until: r.until ? localToFakeUtc(r.until) : undefined,
    byweekday: r.byDay?.map(weekdayOf).filter((d): d is Weekday => !!d),
    bymonthday: r.byMonthDay,
    bymonth: r.byMonth?.map(Number).filter((m) => m >= 1 && m <= 12),
    bysetpos: r.bySetPosition,
    dtstart: localToFakeUtc(event.start),
  })

  // Widen the fake-UTC window by a day to survive the wall-clock/zone offset.
  const fakeFrom = new Date(windowStartUtc.getTime() - 86_400_000 - durMs)
  const fakeTo = new Date(windowEndUtc.getTime() + 86_400_000)
  const plain = rule
    .between(fakeFrom, fakeTo, true)
    .slice(0, MAX_OCCURRENCES)
    .filter((fake) => !(recurrenceIdOf(fake) in overrides))
    .map((fake) => toOccurrence(fake, recurrenceIdOf(fake)))

  return [...plain, ...overridden].filter((o) => o.end > windowStartUtc && o.start < windowEndUtc)
}

/** Occurrences of many events, sorted by start. */
export function expandAll(
  events: CalendarEvent[],
  windowStartUtc: Date,
  windowEndUtc: Date,
  viewerZone: string,
): Occurrence[] {
  const out: Occurrence[] = []
  for (const e of events) {
    if (e.status === 'cancelled') continue
    out.push(...expandOccurrences(e, windowStartUtc, windowEndUtc, viewerZone))
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime())
}

/**
 * The event as it stands after being dragged to a new place on the grid.
 *
 * The grid works in the viewer's wall clock; the event stores its own. So a
 * dropped instant has to be *read back* in the event's zone rather than
 * re-serialised from the viewer's: a 10:00 Berlin meeting dragged while the
 * calendar is being read in London must still be stored as 10:00, or it walks
 * an hour every time someone travels.
 *
 * The duration is rewritten too, since that is the only place an event's
 * length lives — there is no end field to move. Unless the event still ends
 * where its own duration says: a move that keeps the length keeps "P3D" as
 * it was, rather than turning it into hours that come out an hour wrong once
 * the event is moved across a DST change.
 */
export function rescheduleEvent(
  event: CalendarEvent,
  start: Date,
  end: Date,
  viewerZone: string,
): CalendarEvent {
  const zone = event.showWithoutTime ? viewerZone : (event.timeZone ?? viewerZone)
  const local = Temporal.Instant.fromEpochMilliseconds(start.getTime())
    .toZonedDateTimeISO(zone)
    .toPlainDateTime()
    .toString({ smallestUnit: 'second' })
  if (endOf(start, parseDuration(event.duration), zone, false).getTime() === end.getTime()) {
    return { ...event, start: local }
  }
  const minutes = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000))
  return {
    ...event,
    start: local,
    duration: Temporal.Duration.from({ minutes }).round({ largestUnit: 'hour' }).toString(),
  }
}

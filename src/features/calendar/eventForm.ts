import { Temporal } from 'temporal-polyfill'
import type { CalendarEvent, EventPrivacy, FreeBusyStatus } from '../../domain/calendar'
import { reminderOf, withReminder } from '../../lib/alerts'
import { formatCategories, parseCategories } from '../../lib/categories'
import { parseDuration } from '../../lib/recurrence'
import {
  followStartDay,
  formOf,
  repeatError,
  ruleOf,
  sameForm,
  type RepeatForm,
} from '../../lib/recurrenceForm'

export interface EventForm {
  title: string
  calendarId: string
  date: string
  time: string
  /** The last day of an all-day event, which is stored as ending the day after. */
  endDate: string
  endTime: string
  allDay: boolean
  location: string
  meetingUrl: string
  freeBusy: FreeBusyStatus
  privacy: EventPrivacy
  categories: string
  links: CalendarEvent['links']
  description: string
  repeat: RepeatForm
  participants: CalendarEvent['participants']
  reminder: number | null
}

const addDays = (date: string, days: number) =>
  Temporal.PlainDate.from(date).add({ days }).toString()

// The controls edit local wall time, even across DST. The zone stays on the original event.
function partsOf(start: string, duration: string) {
  const value = Temporal.PlainDateTime.from(start)
  const end = value.add(parseDuration(duration || 'PT1H'))
  return {
    date: value.toPlainDate().toString(),
    time: value.toPlainTime().toString({ smallestUnit: 'minute' }),
    endDate: end.toPlainDate().toString(),
    endTime: end.toPlainTime().toString({ smallestUnit: 'minute' }),
  }
}

function durationBetween(start: string, end: string, allDay: boolean) {
  const from = Temporal.PlainDateTime.from(start)
  const to = Temporal.PlainDateTime.from(end)
  if (Temporal.PlainDateTime.compare(to, from) <= 0) return null
  return from.until(to, { largestUnit: allDay ? 'day' : 'hour', smallestUnit: 'minute' }).toString()
}

export function eventToForm(event: CalendarEvent, fallbackCalendarId = ''): EventForm {
  const parts = partsOf(event.start, event.duration)
  if (event.showWithoutTime && parts.endDate > parts.date)
    parts.endDate = addDays(parts.endDate, -1)
  return {
    title: event.title,
    calendarId: Object.keys(event.calendarIds)[0] ?? fallbackCalendarId,
    ...parts,
    allDay: event.showWithoutTime,
    location: event.location,
    meetingUrl: event.meetingUrl ?? '',
    freeBusy: event.freeBusyStatus ?? 'busy',
    privacy: event.privacy ?? 'public',
    categories: formatCategories(event.categories),
    links: event.links,
    description: event.description,
    repeat: formOf(event.recurrenceRule, parts.date),
    participants: event.participants,
    reminder: reminderOf(event.alerts ?? {})?.minutes ?? null,
  }
}

export function eventTimes({ date, time, endDate, endTime, allDay }: EventForm) {
  const start = allDay ? `${date}T00:00:00` : `${date}T${time}:00`
  if (!date || !endDate || (!allDay && (!time || !endTime))) return { start, duration: null }
  const end = allDay ? `${addDays(endDate, 1)}T00:00:00` : `${endDate}T${endTime}:00`
  return { start, duration: durationBetween(start, end, allDay) }
}

export function formToEvent(form: EventForm, initial: CalendarEvent): CalendarEvent | null {
  const {
    title,
    date,
    repeat,
    calendarId,
    allDay,
    location,
    meetingUrl,
    freeBusy,
    privacy,
    categories,
    description,
    participants,
    links,
    reminder,
  } = form
  if (!title.trim() || !date || repeatError(repeat, date)) return null
  const { start, duration } = eventTimes(form)
  if (!duration) return null
  const { repeat: initialRepeat, reminder: initialReminder } = eventToForm(initial)
  return {
    ...initial,
    calendarIds: calendarId ? { [calendarId]: true } : initial.calendarIds,
    title: title.trim(),
    start,
    duration,
    showWithoutTime: allDay,
    location: location.trim(),
    // A row that never read the link stays "unknown" unless the field was
    // filled: an empty box there is not a request to clear the server's.
    meetingUrl: meetingUrl.trim() || (initial.meetingUrl === undefined ? undefined : ''),
    // Same rule for these: a row that never read them stays unknown while the
    // controls sit at their defaults, so a save does not clear the server's.
    freeBusyStatus:
      initial.freeBusyStatus === undefined && freeBusy === 'busy' ? undefined : freeBusy,
    privacy: initial.privacy === undefined && privacy === 'public' ? undefined : privacy,
    categories:
      initial.categories === undefined && !categories.trim()
        ? undefined
        : parseCategories(categories),
    description: description.trim(),
    // Untouched controls keep the rule as the server has it, including what
    // they cannot show (a `byMonthDay`, an `until` with a time of day).
    recurrenceRule: sameForm(initialRepeat, repeat)
      ? initial.recurrenceRule
      : ruleOf(repeat, date, initial.recurrenceRule),
    participants,
    // Left as it was unless changed: an event whose alerts were never read
    // must not be handed an empty map that then overwrites the server's.
    links,
    alerts:
      reminder === initialReminder ? initial.alerts : withReminder(initial.alerts ?? {}, reminder),
  }
}

export function toggleAllDay(
  { date, endDate, time, endTime }: EventForm,
  allDay: boolean,
): Partial<EventForm> {
  if (allDay) {
    // Ending at midnight, it is not on the day that begins there.
    const untilMidnight = endTime === '00:00' && endDate > date
    return { allDay, endDate: untilMidnight ? addDays(endDate, -1) : endDate }
  }
  if (time === '00:00' && endTime === '00:00') return { allDay, time: '10:00', endTime: '11:00' }
  return { allDay, endDate: endDate === date && endTime <= time ? addDays(endDate, 1) : endDate }
}

export function changeStartDate({ date, endDate, repeat }: EventForm, next: string) {
  const shift = Temporal.PlainDate.from(date).until(Temporal.PlainDate.from(next), {
    largestUnit: 'day',
  }).days
  return {
    date: next,
    endDate: endDate && addDays(endDate, shift),
    repeat: followStartDay(repeat, date, next),
  }
}

/** Keep the end in step with the start, including when it crosses midnight. */
export function changeStartTime(form: EventForm, time: string) {
  const { duration } = eventTimes({ ...form, allDay: false })
  if (!duration) return { time }
  const { endDate, endTime } = partsOf(`${form.date}T${time}:00`, duration)
  return { time, endDate, endTime }
}

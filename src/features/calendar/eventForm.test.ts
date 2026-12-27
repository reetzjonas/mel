import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../../domain/calendar'
import {
  changeStartDate,
  changeStartTime,
  eventTimes,
  eventToForm,
  formToEvent,
  toggleAllDay,
} from './eventForm'

const plain: CalendarEvent = {
  id: 'event',
  uid: 'uid',
  calendarIds: { work: true },
  title: 'Planning',
  description: 'Bring notes',
  location: 'Room 4',
  start: '2026-08-03T10:15:00',
  duration: 'PT1H30M',
  showWithoutTime: false,
  timeZone: null,
  status: 'confirmed',
  recurrenceRule: null,
  recurrenceOverrides: {},
  participants: [],
  isOrganizerCopy: true,
}

function roundTrip(event: CalendarEvent) {
  const saved = formToEvent(eventToForm(event), event)
  expect(JSON.stringify(saved)).toBe(JSON.stringify(event))
  return saved
}

describe('event form', () => {
  it('round-trips a floating event without clearing unknown optional fields', () => {
    expect(eventToForm(plain)).toMatchObject({
      title: 'Planning',
      calendarId: 'work',
      date: '2026-08-03',
      time: '10:15',
      endDate: '2026-08-03',
      endTime: '11:45',
      allDay: false,
      reminder: null,
    })
    const saved = roundTrip(plain)
    expect(saved?.alerts).toBeUndefined()
    expect(saved?.links).toBeUndefined()
  })

  it('keeps known empty values distinct from unknown ones', () => {
    roundTrip({
      ...plain,
      alerts: {},
      links: {},
      meetingUrl: '',
      privacy: 'public',
      freeBusyStatus: 'busy',
      categories: [],
    })
  })

  it('names the last day of an all-day event as its end and ignores hidden times', () => {
    const event = { ...plain, start: '2026-08-03T00:00:00', duration: 'P2D', showWithoutTime: true }
    const form = eventToForm(event)
    expect(form).toMatchObject({ allDay: true, endDate: '2026-08-04' })
    roundTrip(event)
    expect(formToEvent({ ...form, time: '10:00', endTime: '11:00' }, event)).toEqual(event)
  })

  it('keeps wall-clock duration and zone across the spring DST gap', () => {
    const event = {
      ...plain,
      start: '2026-03-29T01:30:00',
      timeZone: 'Europe/Berlin',
      duration: 'PT2H',
    }
    expect(eventToForm(event).endTime).toBe('03:30')
    roundTrip(event)
  })

  it('leaves unrepresented rule details and occurrence patches intact', () => {
    const event: CalendarEvent = {
      ...plain,
      recurrenceRule: { frequency: 'monthly', byMonthDay: [3], until: '2026-12-03T12:15:00' },
      recurrenceOverrides: {
        '2026-09-03T10:15:00': { excluded: true, updated: '2026-08-01T10:00:00Z' },
      },
    }
    expect(eventToForm(event).repeat.until).toBe('2026-12-03')
    roundTrip(event)
  })

  it('only replaces the editable alert when the reminder changes', () => {
    const email = { action: 'email' }
    const event = {
      ...plain,
      alerts: { email, custom: { trigger: { offset: '-PT17M' }, extra: true } },
    }
    const form = eventToForm(event)
    expect(form.reminder).toBe(17)
    roundTrip(event)
    expect(formToEvent({ ...form, reminder: null }, event)?.alerts).toEqual({ email })
    expect(formToEvent({ ...form, reminder: 0 }, event)?.alerts).toMatchObject({
      email,
      custom: { trigger: { offset: 'PT0S' } },
    })
  })

  it('keeps organizer and attendee replies until participants are edited', () => {
    const event: CalendarEvent = {
      ...plain,
      participants: [
        {
          id: 'owner',
          email: 'a@example.org',
          name: 'A',
          isOrganizer: true,
          required: true,
          status: 'accepted',
          expectReply: false,
        },
        {
          id: 'guest',
          email: 'b@example.org',
          name: 'B',
          isOrganizer: false,
          required: false,
          status: 'tentative',
          expectReply: true,
        },
      ],
    }
    expect(eventToForm(event).participants).toEqual(event.participants)
    roundTrip(event)
    expect(formToEvent({ ...eventToForm(event), participants: [] }, event)?.participants).toEqual(
      [],
    )
  })

  it('uses the fallback calendar and saves edited details and links', () => {
    const form = eventToForm({ ...plain, calendarIds: {} }, 'home')
    const links = { file: { rel: 'enclosure', href: 'https://example.org/doc' } }
    expect(
      formToEvent(
        {
          ...form,
          title: ' Updated ',
          location: ' Hall ',
          description: ' Notes ',
          meetingUrl: ' https://example.org ',
          categories: 'Work, work, Project',
          privacy: 'private',
          freeBusy: 'free',
          links,
        },
        plain,
      ),
    ).toEqual({
      ...plain,
      calendarIds: { home: true },
      title: 'Updated',
      location: 'Hall',
      description: 'Notes',
      meetingUrl: 'https://example.org',
      categories: ['Work', 'Project'],
      privacy: 'private',
      freeBusyStatus: 'free',
      links,
    })
  })

  it('shifts the end and weekly day with the start, even over midnight', () => {
    const form = eventToForm(plain)
    const late = { ...form, ...changeStartTime(form, '23:30') }
    expect(late).toMatchObject({ endDate: '2026-08-04', endTime: '01:00' })
    const moved = { ...late, ...changeStartDate(late, '2026-08-04') }
    expect(moved.endDate).toBe('2026-08-05')
    expect(
      formToEvent({ ...moved, repeat: { ...moved.repeat, frequency: 'weekly' } }, plain),
    ).toMatchObject({
      start: '2026-08-04T23:30:00',
      duration: 'PT1H30M',
      recurrenceRule: { frequency: 'weekly', byDay: ['tu'] },
    })
  })

  it('counts both the first and the last day of an all-day event', () => {
    const form = { ...eventToForm(plain), allDay: true, date: '2026-08-10', endDate: '2026-08-12' }
    expect(formToEvent(form, plain)).toMatchObject({
      start: '2026-08-10T00:00:00',
      duration: 'P3D',
    })
    expect(eventTimes({ ...form, endDate: '2026-08-10' }).duration).toBe('P1D')
    expect(eventTimes({ ...form, endDate: '2026-08-09' }).duration).toBeNull()
  })

  it('does not count the day a slot only touches at midnight, and finds its way back', () => {
    const form = { ...eventToForm(plain), time: '22:00', endDate: '2026-08-04', endTime: '00:00' }
    const allDay = { ...form, ...toggleAllDay(form, true) }
    expect(eventTimes(allDay).duration).toBe('P1D')
    expect({ ...allDay, ...toggleAllDay(allDay, false) }).toEqual(form)
  })

  it('gives an all-day event an hour on its day when it gets a time', () => {
    const event = { ...plain, start: '2026-08-03T00:00:00', duration: 'P1D', showWithoutTime: true }
    const form = eventToForm(event)
    expect(eventTimes({ ...form, ...toggleAllDay(form, false) })).toEqual({
      start: '2026-08-03T10:00:00',
      duration: 'PT1H',
    })
  })

  it.each([{ endDate: '' }, { endTime: '' }, { endDate: '', allDay: true }])(
    'has no duration while a field is empty (%o)',
    (cleared) => {
      expect(eventTimes({ ...eventToForm(plain), ...cleared }).duration).toBeNull()
    },
  )

  it('makes a same-day slot one whole day when switching to all-day', () => {
    const form = eventToForm(plain)
    expect(formToEvent({ ...form, ...toggleAllDay(form, true) }, plain)).toMatchObject({
      showWithoutTime: true,
      start: '2026-08-03T00:00:00',
      duration: 'P1D',
    })
  })

  it('rejects empty titles, nonpositive durations and invalid repeats', () => {
    const form = eventToForm(plain)
    expect(formToEvent({ ...form, title: ' ' }, plain)).toBeNull()
    expect(formToEvent({ ...form, endTime: form.time }, plain)).toBeNull()
    expect(
      formToEvent({ ...form, repeat: { ...form.repeat, frequency: 'daily', interval: 0 } }, plain),
    ).toBeNull()
  })
})

import { currentLocale } from '../../lib/i18n'

/** The zone the calendar is drawn in, and the one new and moved events get. */
export const VIEWER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/** "Mon, 14 Dec": the agenda's day headings and the sidebar's upcoming rows. */
export const agendaFmt = new Intl.DateTimeFormat(currentLocale, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
})

/** An event's start time in the grids, the agenda and the upcoming list. */
export const timeFmt = new Intl.DateTimeFormat(currentLocale, {
  hour: 'numeric',
  minute: '2-digit',
})

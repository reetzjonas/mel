export type WhenPreset = 'laterToday' | 'tomorrow' | 'nextWeek'

const MORNING = 8
const EVENING = 18

function atHour(base: Date, daysAhead: number, hour: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + daysAhead, hour)
}

/**
 * The usual answers to "when?", in local time: this evening while that is
 * still an hour off, tomorrow morning, and Monday morning unless tomorrow is
 * that Monday already.
 */
export function whenPresets(now: Date): Array<{ preset: WhenPreset; at: Date }> {
  const evening = atHour(now, 0, EVENING)
  const toMonday = (8 - now.getDay()) % 7 || 7
  return [
    ...(evening.getTime() - now.getTime() >= 3_600_000
      ? [{ preset: 'laterToday' as const, at: evening }]
      : []),
    { preset: 'tomorrow', at: atHour(now, 1, MORNING) },
    ...(toMonday > 1 ? [{ preset: 'nextWeek' as const, at: atHour(now, toMonday, MORNING) }] : []),
  ]
}

/** A `datetime-local` value: local wall time without zone or seconds. */
export function toLocalInput(d: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`
}

/** A day and time for a sentence: "Mon, Dec 28, 8:00 AM". */
export function formatWhen(d: Date, locale?: string): string {
  return d.toLocaleString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

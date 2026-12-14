import { describe, expect, it } from 'vitest'
import { dayKey } from '../../lib/dates'
import { monthGrid, weekGrid } from './calendarGrid'

const keys = (days: Date[]) => days.map(dayKey)

describe('monthGrid', () => {
  it('starts on the Monday on or before the 1st and spans 6 weeks', () => {
    // March 2026 begins on a Sunday, so the grid opens on Monday 23 February.
    const days = monthGrid(new Date(2026, 2, 15, 9, 30))
    expect(days).toHaveLength(42)
    expect(dayKey(days[0]!)).toBe('2026-02-23')
    expect(dayKey(days[41]!)).toBe('2026-04-05')
    expect(days.every((d, i) => (i % 7 === 0 ? d.getDay() === 1 : true))).toBe(true)
  })

  it('opens on the 1st itself when the month begins on a Monday', () => {
    expect(dayKey(monthGrid(new Date(2026, 5, 20))[0]!)).toBe('2026-06-01')
  })

  it('covers a month that needs all six rows', () => {
    // August 2026: Saturday the 1st through Monday the 31st.
    const days = keys(monthGrid(new Date(2026, 7, 1)))
    expect(days[0]).toBe('2026-07-27')
    expect(days).toContain('2026-08-01')
    expect(days).toContain('2026-08-31')
    expect(days[41]).toBe('2026-09-06')
  })
})

describe('weekGrid', () => {
  it('runs Monday to Sunday around the anchor', () => {
    expect(keys(weekGrid(new Date(2026, 11, 13, 18)))).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ])
  })

  it('treats a Monday anchor as the first day of its week', () => {
    expect(dayKey(weekGrid(new Date(2026, 11, 14))[0]!)).toBe('2026-12-14')
  })

  // Calendar-day steps, so a 23- or 25-hour day neither skips nor repeats a
  // date — whichever of these weeks holds the runner's own DST change.
  it.each([
    ['EU spring forward', new Date(2026, 2, 29, 12), '2026-03-23', '2026-03-29'],
    ['EU fall back', new Date(2026, 9, 25, 12), '2026-10-19', '2026-10-25'],
    ['US spring forward', new Date(2026, 2, 8, 12), '2026-03-02', '2026-03-08'],
  ])('keeps seven distinct days across %s', (_, anchor, first, last) => {
    const days = keys(weekGrid(anchor))
    expect(new Set(days).size).toBe(7)
    expect(days[0]).toBe(first)
    expect(days[6]).toBe(last)
  })
})

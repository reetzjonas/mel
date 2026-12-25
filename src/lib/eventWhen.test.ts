import { expect, it } from 'vitest'
import { formatEventWhen } from './eventWhen'

const at = (start: string, duration: string, showWithoutTime = false) =>
  formatEventWhen({ start, duration, showWithoutTime, timeZone: null })

it('names the last day of an all-day event, not the one it ends before', () => {
  expect(at('2026-12-30T00:00:00', 'P1D', true)).toMatch(/30/)
  const run = at('2026-12-30T00:00:00', 'P2D', true)
  expect(run).toMatch(/30.*31/)
  expect(run).not.toMatch(/January/)
})

it('gives an ordinary event its hours', () => {
  expect(at('2026-12-28T10:00:00', 'PT1H30M')).toMatch(/28.*10:00.*11:30/)
})

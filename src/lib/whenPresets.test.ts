import { describe, expect, it } from 'vitest'
import { toLocalInput, whenPresets } from './whenPresets'

const presets = (now: Date) => whenPresets(now).map((p) => [p.preset, toLocalInput(p.at)])

describe('whenPresets', () => {
  it('offers this evening, tomorrow morning and Monday morning', () => {
    // A Friday.
    expect(presets(new Date(2026, 11, 25, 10, 30))).toEqual([
      ['laterToday', '2026-12-25T18:00'],
      ['tomorrow', '2026-12-26T08:00'],
      ['nextWeek', '2026-12-28T08:00'],
    ])
  })

  it('drops this evening once it is less than an hour away', () => {
    expect(presets(new Date(2026, 11, 25, 17, 1))[0]![0]).toBe('tomorrow')
  })

  it('does not offer the same Monday twice on a Sunday, and means the next one on a Monday', () => {
    expect(presets(new Date(2026, 11, 27, 20))).toEqual([['tomorrow', '2026-12-28T08:00']])
    expect(presets(new Date(2026, 11, 28, 20)).at(-1)).toEqual(['nextWeek', '2027-01-04T08:00'])
  })
})

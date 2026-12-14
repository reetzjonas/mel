import { useMemo, useState } from 'react'
import { currentLocale } from '../../lib/i18n'
import { monthGrid, weekGrid } from './calendarGrid'

export type ViewMode = 'month' | 'week' | 'day'

const monthFmt = new Intl.DateTimeFormat(currentLocale, { month: 'long', year: 'numeric' })
const weekdayFmt = new Intl.DateTimeFormat(currentLocale, { weekday: 'short' })
const dayTitleFmt = new Intl.DateTimeFormat(currentLocale, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
const weekRangeFmt = new Intl.DateTimeFormat(currentLocale, { day: 'numeric', month: 'short' })

/**
 * Which stretch of time the calendar shows: the view mode, the day it is
 * anchored on, the days that puts on screen, and the heading naming them.
 */
export function useCalendarView() {
  const [anchor, setAnchor] = useState(() => new Date())
  const [view, setView] = useState<ViewMode>('month')

  const grid = useMemo(() => {
    if (view === 'month') return monthGrid(anchor)
    if (view === 'week') return weekGrid(anchor)
    return [anchor]
  }, [view, anchor])

  /** One month, week or day back or forward, by what is showing. */
  function step(dir: 1 | -1) {
    const d = new Date(anchor)
    if (view === 'month') d.setMonth(d.getMonth() + dir)
    else if (view === 'week') d.setDate(d.getDate() + dir * 7)
    else d.setDate(d.getDate() + dir)
    setAnchor(d)
  }

  const weekdays = monthGrid(anchor)
    .slice(0, 7)
    .map((d) => weekdayFmt.format(d))

  const heading =
    view === 'month'
      ? monthFmt.format(anchor)
      : view === 'day'
        ? dayTitleFmt.format(anchor)
        : `${weekRangeFmt.format(grid[0]!)} – ${weekRangeFmt.format(grid[6]!)}`

  return {
    view,
    setView,
    anchor,
    setAnchor,
    grid,
    step,
    goToday: () => setAnchor(new Date()),
    weekdays,
    heading,
  }
}

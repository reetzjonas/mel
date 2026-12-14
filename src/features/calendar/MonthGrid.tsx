import { useRef, useState } from 'react'
import type { CalendarEvent, Occurrence } from '../../domain/calendar'
import { dayKey } from '../../lib/dates'
import { timeFmt } from './calendarFormat'
import { instantAt } from './dragGeometry'
import { canMove } from './useEventMoves'

/** Marks an event in flight; a day cell answers "may I take this?" from it. */
const EVENT_DRAG_TYPE = 'application/x-mel-event'

/**
 * The desktop month view: six weeks of day cells, up to three events each,
 * with events draggable onto another day.
 */
export function MonthGrid({
  grid,
  anchor,
  weekdays,
  byDay,
  today,
  eventFor,
  eventColor,
  onDayClick,
  onEventClick,
  onEventDrop,
}: {
  grid: Date[]
  anchor: Date
  weekdays: string[]
  byDay: Map<string, Occurrence[]>
  today: string
  eventFor: (occ: Occurrence) => CalendarEvent | undefined
  eventColor: (e: CalendarEvent) => string | null
  onDayClick: (day: Date) => void
  onEventClick: (occ: Occurrence) => void
  onEventDrop: (occ: Occurrence, start: Date, end: Date) => void
}) {
  /* The occurrence in flight across the grid, and the cell under it. The
     payload cannot be read during a dragover, so the source keeps it here. */
  const dragged = useRef<Occurrence | null>(null)
  const [dropDay, setDropDay] = useState<string | null>(null)

  /**
   * Moving an event to another day.
   *
   * Keeps the time of day and the length, changes only which day it is on —
   * the month grid has no time axis, so that is the whole of what a drop here
   * can mean.
   */
  function dropOnDay(day: Date) {
    const occ = dragged.current
    dragged.current = null
    if (!occ || dayKey(occ.start) === dayKey(day)) return
    const minutes = occ.start.getHours() * 60 + occ.start.getMinutes()
    const start = instantAt(day, minutes)
    onEventDrop(occ, start, new Date(start.getTime() + (occ.end.getTime() - occ.start.getTime())))
  }

  return (
    <div className="hidden min-h-0 flex-1 flex-col sm:flex">
      <div className="grid grid-cols-7 border-b border-line text-center text-[11px] font-semibold tracking-wide text-ink-subtle uppercase">
        {weekdays.map((w) => (
          <div key={w} className="py-1">
            {w}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {grid.map((day) => {
          const key = dayKey(day)
          const occs = byDay.get(key) ?? []
          const inMonth = day.getMonth() === anchor.getMonth()
          return (
            <div
              key={key}
              onClick={() => onDayClick(day)}
              onDragOver={(e) => {
                // Only the *types* are readable before the drop, which is
                // exactly what "may I take this?" has to be answered from.
                if (!e.dataTransfer.types.includes(EVENT_DRAG_TYPE)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setDropDay(key)
              }}
              onDragLeave={() => setDropDay((d) => (d === key ? null : d))}
              onDrop={(e) => {
                e.preventDefault()
                setDropDay(null)
                dropOnDay(day)
              }}
              className={`min-h-0 cursor-pointer overflow-hidden border-r border-b border-line p-1 transition-colors hover:bg-surface-2/50 ${inMonth ? '' : 'bg-surface-2/30 text-ink-subtle'} ${dropDay === key ? 'bg-accent-wash ring-1 ring-accent ring-inset' : ''}`}
            >
              <span
                className={`mb-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${key === today ? 'bg-accent font-semibold text-accent-ink shadow-raised' : ''}`}
              >
                {day.getDate()}
              </span>
              {occs.slice(0, 3).map((o, i) => {
                const ev = eventFor(o)
                const color = ev ? eventColor(ev) : null
                const movable = Boolean(ev) && canMove(ev!)
                return (
                  <button
                    key={`${o.eventId}-${i}`}
                    type="button"
                    draggable={movable}
                    onDragStart={(e) => {
                      e.stopPropagation()
                      dragged.current = o
                      // The payload is a type more than a value: both ends
                      // are this component, and a day cell only ever needs
                      // to recognise the kind of thing in flight.
                      e.dataTransfer.setData(EVENT_DRAG_TYPE, o.eventId)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragEnd={() => {
                      dragged.current = null
                      setDropDay(null)
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      onEventClick(o)
                    }}
                    style={color ? { backgroundColor: `${color}26`, color } : undefined}
                    className={`mb-0.5 block w-full truncate rounded px-1 text-left text-[11px] leading-4 transition-opacity select-none hover:opacity-80 ${movable ? 'cursor-grab' : ''} ${!color ? 'bg-accent-wash text-accent' : ''}`}
                  >
                    {!o.allDay && <span className="tabular-nums">{timeFmt.format(o.start)} </span>}
                    {ev?.title || '—'}
                  </button>
                )
              })}
              {occs.length > 3 && (
                <span className="text-[10px] text-ink-muted">+{occs.length - 3}</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

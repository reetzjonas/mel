import { useState } from 'react'
import { useUi } from '../../app/store'
import type { CalendarEvent, Occurrence } from '../../domain/calendar'
import { t } from '../../lib/i18n'
import {
  occurrenceEvent,
  patchFor,
  seriesFromOccurrence,
  withOverride,
  withoutOccurrence,
} from '../../lib/occurrence'
import { rescheduleEvent } from '../../lib/recurrence'
import { deleteEvent, updateEvent } from '../../services/calendar'
import { isBirthdayEventId } from './birthdays'
import { VIEWER_ZONE } from './calendarFormat'

/**
 * An edit to one occurrence of a series, waiting for the user to say how far
 * it reaches.
 *
 * The edit is already worked out by the time this exists — the question is
 * only whether it is written as an override or applied to the series — so the
 * answer costs one call either way, and cancelling costs nothing.
 */
export interface ScopeQuestion {
  kind: 'edit' | 'delete'
  series: CalendarEvent
  recurrenceId: string
  /** The occurrence as edited; unused by a delete. */
  edited: CalendarEvent
}

/**
 * What a drag may pick up.
 *
 * Birthdays are not events on any server, and an invitation is somebody
 * else's event to move. A series may be dragged: where it lands is written
 * as an override for that one occurrence, or applied to the whole series,
 * depending on what the question after the drop is answered with.
 */
export function canMove(e: CalendarEvent): boolean {
  return !isBirthdayEventId(e.id) && e.isOrganizerCopy
}

/**
 * Moving and resizing events, and the "this one or all of them?" question a
 * series occurrence raises — for a drop or for a dialog edit alike — with the
 * undo every one of those writes offers.
 */
export function useEventMoves(
  accountId: string | undefined,
  eventById: ReadonlyMap<string, CalendarEvent>,
) {
  const { showSnackbar } = useUi()
  const [scope, setScope] = useState<ScopeQuestion | null>(null)

  /**
   * Apply an edit to one occurrence, or to the series it belongs to.
   *
   * Both are one write of the whole event, so both undo the same way: put back
   * the event as it was. The override path keeps the series untouched, and the
   * series path drops this occurrence's own patch — see seriesFromOccurrence.
   */
  function applyScope(q: ScopeQuestion, all: boolean) {
    const account = accountId!
    const before = q.series
    const next =
      q.kind === 'delete'
        ? withoutOccurrence(before, q.recurrenceId)
        : all
          ? seriesFromOccurrence(before, q.recurrenceId, q.edited)
          : withOverride(before, q.recurrenceId, patchFor(before, q.recurrenceId, q.edited))

    setScope(null)
    if (q.kind === 'delete' && all) {
      void deleteEvent(account, before.id).then(() => showSnackbar({ message: t('cal.deleted') }))
      return
    }
    void updateEvent(account, next).then(() =>
      showSnackbar({
        message: q.kind === 'delete' ? t('cal.deleted') : t('cal.moved'),
        actionLabel: t('mail.undo'),
        action: () => void updateEvent(account, before),
      }),
    )
  }

  /** An occurrence dropped (or resized) onto a new start and end. */
  function onEventDrop(occ: Occurrence, start: Date, end: Date) {
    const before = eventById.get(occ.eventId)
    if (!before || !canMove(before)) return
    const account = accountId!

    // One occurrence of a series has to be asked about before anything is
    // written: moving all of them and moving one of them are both reasonable
    // readings of the same gesture.
    if (before.recurrenceRule && occ.recurrenceId) {
      const moved = rescheduleEvent(
        occurrenceEvent(before, occ.recurrenceId),
        start,
        end,
        VIEWER_ZONE,
      )
      setScope({ kind: 'edit', series: before, recurrenceId: occ.recurrenceId, edited: moved })
      return
    }

    void updateEvent(account, rescheduleEvent(before, start, end, VIEWER_ZONE)).then(() =>
      // The event as it was is the whole undo: a drag rewrites two fields and
      // nothing else, so putting the old one back is exact rather than an
      // inverse someone has to keep correct.
      showSnackbar({
        message: t('cal.moved'),
        actionLabel: t('mail.undo'),
        action: () => void updateEvent(account, before),
      }),
    )
  }

  return {
    /** The question on screen, if any. */
    scope,
    /** Put a question to the user. */
    ask: setScope,
    dismiss: () => setScope(null),
    applyScope,
    onEventDrop,
  }
}

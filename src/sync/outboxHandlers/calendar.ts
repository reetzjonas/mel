import { db } from '../../storage/db'
import type { Handlers } from '../outbox'

export const calendarHandlers = {
  async 'event.create'({ accountId, conn, need, failureError, latest, enqueue }, action) {
    // Deleted again while an earlier try was under way.
    if (action.late === 'deleted') return
    const r = await need(conn.calendars, 'calendar').createEvent(action.event)
    if (r.failure) throw failureError(r.failure)
    await db.events.delete([accountId, action.tempId])
    const { late, event } = await latest()
    const id = r.id!
    if (late === 'edited')
      await enqueue(accountId, { kind: 'event.update', event: { ...event, id } })
    if (late === 'deleted') await enqueue(accountId, { kind: 'event.destroy', ids: [id] })
  },
  async 'event.update'({ conn, need, failureError }, action) {
    const failure = await need(conn.calendars, 'calendar').updateEvent(action.event)
    if (failure) throw failureError(failure)
  },
  async 'event.rsvp'({ conn, need, failureError }, action) {
    const cal = need(conn.calendars, 'calendar')
    const failure = await cal.rsvp(action.eventId, action.participantId, action.status)
    if (failure) throw failureError(failure)
  },
  async 'event.destroy'({ conn, need, failureError }, action) {
    const failure = await need(conn.calendars, 'calendar').destroyEvents(action.ids)
    if (failure && failure.type !== 'notFound') throw failureError(failure)
  },
} satisfies Partial<Handlers>

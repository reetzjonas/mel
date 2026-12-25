import type { ImportableEvent } from '../domain/calendar'
import { db } from '../storage/db'
import { openEnvelope } from '../storage/envelope'
import { connectionFor } from '../sync/connections'
import { syncAccount } from '../sync/engine'

/** Events per CalendarEvent/set; well under any server's maxObjectsInSet. */
const IMPORT_CHUNK = 50

/** The events of an .ics file, on disk or already on the server; null when it is not one. */
export async function readEvents(
  accountId: string,
  source: File | string,
): Promise<ImportableEvent[] | null> {
  const conn = await connectionFor(accountId)
  if (!conn.mail || !conn.calendars) throw new Error('no calendar provider')
  const blobId =
    typeof source === 'string'
      ? source
      : (await conn.mail.uploadBlob(await source.arrayBuffer(), 'text/calendar')).blobId
  return conn.calendars.parseEvents(blobId)
}

export interface EventImportOutcome {
  created: number
  /** Left out because an event with the same uid is in a calendar already. */
  known: number
  refused: Array<{ title: string; reason: string }>
}

/**
 * Puts events into a calendar. Server-first and in batches, like contacts: a
 * year of appointments is no pile of work for the outbox.
 */
export async function importEvents(
  accountId: string,
  items: readonly ImportableEvent[],
  calendarId: string,
): Promise<EventImportOutcome> {
  const { calendars } = await connectionFor(accountId)
  if (!calendars) throw new Error('no calendar provider')
  const rows = await db.events.where('accountId').equals(accountId).toArray()
  const uids = new Set(rows.map((r) => openEnvelope(r.payload).uid))
  const fresh = items.filter((i) => !i.event.uid || !uids.has(i.event.uid))
  const outcome: EventImportOutcome = {
    created: 0,
    known: items.length - fresh.length,
    refused: [],
  }
  for (let i = 0; i < fresh.length; i += IMPORT_CHUNK) {
    const chunk = fresh.slice(i, i + IMPORT_CHUNK)
    const failures = await calendars.importEvents(chunk, calendarId)
    failures.forEach((failure, j) => {
      if (failure)
        outcome.refused.push({
          title: chunk[j]!.event.title,
          reason: failure.description ?? failure.type,
        })
      else outcome.created += 1
    })
  }
  void syncAccount(accountId).catch(() => {})
  return outcome
}

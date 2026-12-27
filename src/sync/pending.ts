/*
 * What the outbox still has to say, for a sync that would otherwise talk over it.
 *
 * An edit is written locally at once and reaches the server later: seconds
 * later as a rule, hours later offline. A sync in between knows only the
 * server's side and used to put it back over the edit.
 */

import { db } from '../storage/db'
import { openEnvelope } from '../storage/envelope'
import type { OutboxAction } from './outbox'

/** The collections whose rows an action changes before the server has. */
type Collection = 'Email' | 'ContactCard' | 'CalendarEvent'

const COLLECTION: Partial<Record<OutboxAction['kind'], Collection>> = {
  'email.update': 'Email',
  'email.destroy': 'Email',
  'contact.create': 'ContactCard',
  'contact.update': 'ContactCard',
  'contact.destroy': 'ContactCard',
  'event.create': 'CalendarEvent',
  'event.update': 'CalendarEvent',
  'event.destroy': 'CalendarEvent',
  'event.rsvp': 'CalendarEvent',
}

/** The local rows an action has already changed. */
function touchedIds(action: OutboxAction): string[] {
  switch (action.kind) {
    case 'email.update':
      return Object.keys(action.updates)
    case 'email.destroy':
    case 'contact.destroy':
    case 'event.destroy':
      return action.ids
    case 'contact.create':
    case 'event.create':
      return [action.tempId]
    case 'contact.update':
      return [action.contact.id]
    case 'event.update':
      return [action.event.id]
    case 'event.rsvp':
      return [action.eventId]
    default:
      return []
  }
}

/** Rows of a collection with a change that is waiting or on its way. */
export async function pendingIds(accountId: string, collection: string): Promise<Set<string>> {
  const rows = await db.outbox.where('accountId').equals(accountId).toArray()
  return new Set(
    rows
      .filter((r) => r.status !== 'failed')
      .filter((r) => COLLECTION[r.kind as OutboxAction['kind']] === collection)
      .flatMap((r) => touchedIds(openEnvelope(r.payload) as OutboxAction)),
  )
}

/**
 * Notes a sync must not touch: by id those with text of their own to save, by
 * folder those being deleted.
 *
 * A save that failed counts too. The queue holds only the note's id, so the
 * row is the one place its text exists.
 */
export async function pendingNotes(
  accountId: string,
): Promise<{ saving: Set<string>; deleting: Set<string> }> {
  const rows = await db.outbox.where('accountId').equals(accountId).toArray()
  const saving = new Set<string>()
  const deleting = new Set<string>()
  for (const row of rows) {
    if (row.kind !== 'note.save' && row.kind !== 'note.destroy') continue
    const action = openEnvelope(row.payload) as OutboxAction
    if (action.kind === 'note.save') saving.add(action.noteId)
    if (action.kind === 'note.destroy' && row.status !== 'failed') deleting.add(action.folderId)
  }
  return { saving, deleting }
}

/*
 * Rows to ask the server for by id, beside the collection's cursor.
 *
 * The cursor cannot bring them back: it has moved past a change that was
 * skipped, and the server never reports a row again that only changed here.
 */
const refetchKey = (accountId: string, collection: string): [string, string] => [
  accountId,
  `${collection}/refetch`,
]

export async function idsToRefetch(accountId: string, collection: string): Promise<string[]> {
  return (await db.syncState.get(refetchKey(accountId, collection)))?.ids ?? []
}

async function setIdsToRefetch(accountId: string, collection: string, ids: string[]) {
  const key = refetchKey(accountId, collection)
  if (!ids.length) return db.syncState.delete(key)
  await db.syncState.put({
    accountId,
    collection: key[1],
    state: '',
    ids,
    updatedAt: Date.now(),
  })
}

export function refetchLater(accountId: string, collection: string, ids: string[]) {
  return db.transaction('rw', db.syncState, async () => {
    const marked = await idsToRefetch(accountId, collection)
    await setIdsToRefetch(accountId, collection, [...new Set([...marked, ...ids])])
  })
}

export function refetched(accountId: string, collection: string, ids: string[]) {
  return db.transaction('rw', db.syncState, async () => {
    const done = new Set(ids)
    const marked = await idsToRefetch(accountId, collection)
    const left = marked.filter((id) => !done.has(id))
    await setIdsToRefetch(accountId, collection, left)
  })
}

/** Have the next sync undo what an action did locally, since it will not happen. */
export async function letServerWin(accountId: string, action: OutboxAction): Promise<void> {
  const collection = COLLECTION[action.kind]
  if (collection) await refetchLater(accountId, collection, touchedIds(action))
}

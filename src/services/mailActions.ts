import type { EmailHeader } from '../domain/email'
import { snoozeKeyword, snoozeKeywords, snoozedUntil } from '../domain/snooze'
import { db, type EmailRow } from '../storage/db'
import { roleMailbox } from '../storage/mailboxes'
import { openEnvelope } from '../storage/envelope'
import { toEmailRow } from '../storage/emailRow'
import { enqueue } from '../sync/outbox'

/** Apply a header mutation locally (optimistic) and mirror the index fields. */
async function patchLocal(
  accountId: string,
  emailId: string,
  mutate: (h: EmailHeader) => void,
): Promise<void> {
  await db.transaction('rw', db.emails, async () => {
    const row = await db.emails.get([accountId, emailId])
    if (!row) return
    const h = openEnvelope(row.payload)
    mutate(h)
    await db.emails.put(toEmailRow(accountId, h))
  })
}

/** Batched sibling of patchLocal: one transaction, one bulkPut. */
async function patchLocalMany(
  accountId: string,
  emailIds: string[],
  mutate: (h: EmailHeader) => void,
): Promise<void> {
  await db.transaction('rw', db.emails, async () => {
    const rows = await db.emails.bulkGet(emailIds.map((id) => [accountId, id]))
    const next: EmailRow[] = []
    for (const row of rows) {
      if (!row) continue
      const h = openEnvelope(row.payload)
      mutate(h)
      next.push(toEmailRow(accountId, h))
    }
    await db.emails.bulkPut(next)
  })
}

export async function setKeyword(
  accountId: string,
  emailId: string,
  keyword: string,
  on: boolean,
): Promise<void> {
  await patchLocal(accountId, emailId, (h) => {
    if (on) h.keywords[keyword] = true
    else delete h.keywords[keyword]
  })
  await enqueue(accountId, {
    kind: 'email.update',
    updates: { [emailId]: { [`keywords/${keyword}`]: on ? true : null } },
  })
}

export const markRead = (a: string, id: string, read = true) => setKeyword(a, id, '$seen', read)
export const setFlagged = (a: string, id: string, on: boolean) => setKeyword(a, id, '$flagged', on)

/** Move to another mailbox (replaces all current mailboxes). Returns an undo. */
export const moveEmail = (accountId: string, emailId: string, toMailboxId: string) =>
  bulkMove(accountId, [emailId], toMailboxId)

/**
 * Stalwart provisions neither an Archive nor a Snoozed mailbox, so the first
 * action that needs one has to create it.
 *
 * Use the id Mailbox/set hands straight back rather than syncing the whole
 * account to look it up afterwards: that sync is by far the slowest thing in
 * this path, and the move needs nothing else from it.
 */
export async function ensureRoleMailbox(
  accountId: string,
  role: 'archive' | 'snoozed',
  name: string,
): Promise<string | null> {
  const existing = await roleMailbox(accountId, role)
  if (existing) return existing.id

  const { connectionFor } = await import('../sync/connections')
  const { syncAccount } = await import('../sync/engine')
  const conn = await connectionFor(accountId)
  const created = await conn.mail?.editMailbox({
    create: { name, parentId: null, role },
  })
  if (created?.id) {
    // Let the sidebar catch up in the background; do not block the move on it.
    void syncAccount(accountId)
    return created.id
  }
  // Another client may have created it concurrently — resync and look again.
  await syncAccount(accountId)
  return (await roleMailbox(accountId, role))?.id ?? null
}

export async function archiveEmail(accountId: string, emailId: string) {
  const archiveId = await ensureRoleMailbox(accountId, 'archive', 'Archive')
  return archiveId ? moveEmail(accountId, emailId, archiveId) : null
}

/** Move to trash, or destroy permanently when already in trash. */
export async function deleteEmail(accountId: string, emailId: string) {
  const trash = await roleMailbox(accountId, 'trash')
  const row = await db.emails.get([accountId, emailId])
  const inTrash = trash && row && openEnvelope(row.payload).mailboxIds[trash.id]
  if (!trash || inTrash) {
    await db.emails.delete([accountId, emailId])
    await db.bodyCache.delete([accountId, emailId])
    await enqueue(accountId, { kind: 'email.destroy', ids: [emailId] })
    return null
  }
  return moveEmail(accountId, emailId, trash.id)
}

/*
 * Bulk variants. Each queues a *single* outbox action carrying every id, so a
 * thousand-message move is one request rather than a thousand — the provider
 * splits it again to respect maxObjectsInSet.
 */

export async function bulkSetKeyword(
  accountId: string,
  emailIds: string[],
  keyword: string,
  on: boolean,
): Promise<void> {
  if (!emailIds.length) return
  await patchLocalMany(accountId, emailIds, (h) => {
    if (on) h.keywords[keyword] = true
    else delete h.keywords[keyword]
  })
  const updates: Record<string, Record<string, unknown>> = {}
  for (const id of emailIds) updates[id] = { [`keywords/${keyword}`]: on ? true : null }
  await enqueue(accountId, { kind: 'email.update', updates })
}

type EmailPatch = Record<string, unknown>

/**
 * Applies a JMAP patch per message, here at once and on the server through the
 * queue. Understands what mel changes: the whole of `mailboxIds`, and single
 * `keywords/…`.
 */
export async function patchEmails(
  accountId: string,
  patches: Record<string, EmailPatch>,
): Promise<void> {
  await patchLocalMany(accountId, Object.keys(patches), (h) => {
    for (const [path, value] of Object.entries(patches[h.id]!)) {
      if (path === 'mailboxIds') h.mailboxIds = value as Record<string, true>
      else if (value) h.keywords[path.slice('keywords/'.length)] = true
      else delete h.keywords[path.slice('keywords/'.length)]
    }
  })
  await enqueue(accountId, { kind: 'email.update', updates: patches })
}

/**
 * Move many messages, replacing their mailboxes. Returns an undo.
 *
 * With `snoozeUntil` they are to come back at that time. Without it, a time
 * still ahead is dropped: taken out of Snoozed by hand, a message has nothing
 * left to come back from, and would be listed under a day in the future.
 */
export async function bulkMove(
  accountId: string,
  emailIds: string[],
  toMailboxId: string,
  snoozeUntil?: number,
): Promise<() => Promise<void>> {
  const patches: Record<string, EmailPatch> = {}
  for (const id of emailIds) patches[id] = { mailboxIds: { [toMailboxId]: true } }
  const undo: Record<string, EmailPatch> = {}
  const now = Date.now()
  for (const row of await db.emails.bulkGet(emailIds.map((id) => [accountId, id]))) {
    if (!row) continue
    const { keywords, mailboxIds } = openEnvelope(row.payload)
    const patch = patches[row.id]!
    if (snoozeUntil !== undefined || (snoozedUntil(keywords) ?? 0) > now)
      for (const k of snoozeKeywords(keywords)) patch[`keywords/${k}`] = null
    if (snoozeUntil !== undefined) patch[`keywords/${snoozeKeyword(snoozeUntil)}`] = true
    undo[row.id] = { mailboxIds }
    for (const path of Object.keys(patch))
      if (path !== 'mailboxIds')
        undo[row.id]![path] = keywords[path.slice('keywords/'.length)] ?? null
  }
  await patchEmails(accountId, patches)
  return () => patchEmails(accountId, undo)
}

export async function bulkArchive(accountId: string, emailIds: string[]) {
  if (!emailIds.length) return null
  const archiveId = await ensureRoleMailbox(accountId, 'archive', 'Archive')
  return archiveId ? bulkMove(accountId, emailIds, archiveId) : null
}

/**
 * Trash in one step, or destroy for good when a message already sits in trash —
 * same rule as the single-message delete, applied per id.
 */
export async function bulkDelete(accountId: string, emailIds: string[]) {
  if (!emailIds.length) return null
  const trash = await roleMailbox(accountId, 'trash')
  const rows = await db.emails.bulkGet(emailIds.map((id) => [accountId, id]))

  const destroy: string[] = []
  const move: string[] = []
  for (const row of rows) {
    if (!row) continue
    const inTrash = trash && openEnvelope(row.payload).mailboxIds[trash.id]
    if (!trash || inTrash) destroy.push(row.id)
    else move.push(row.id)
  }

  if (destroy.length) {
    await db.transaction('rw', [db.emails, db.bodyCache], async () => {
      await db.emails.bulkDelete(destroy.map((id) => [accountId, id]))
      await db.bodyCache.bulkDelete(destroy.map((id) => [accountId, id]))
    })
    await enqueue(accountId, { kind: 'email.destroy', ids: destroy })
  }
  // Only the moved half is reversible; a destroy is gone on the server too.
  return move.length && trash ? bulkMove(accountId, move, trash.id) : null
}

/**
 * Move a message out of junk and back to the inbox.
 *
 * Only the move is done here. Whether the server also learns from it is up to
 * the server: JMAP has no "report as ham" method, and Stalwart's spam training
 * hangs off its own Sieve rules, so there is nothing standard to call.
 */
export async function markNotSpam(accountId: string, emailId: string) {
  const inbox = await roleMailbox(accountId, 'inbox')
  if (!inbox) return null
  return moveEmail(accountId, emailId, inbox.id)
}

/** Bulk sibling of markNotSpam: move a whole selection back to the inbox. */
export async function bulkNotSpam(accountId: string, emailIds: string[]) {
  if (!emailIds.length) return null
  const inbox = await roleMailbox(accountId, 'inbox')
  return inbox ? bulkMove(accountId, emailIds, inbox.id) : null
}

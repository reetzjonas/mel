import type { Table } from 'dexie'
import { contactSortKey, type AddressBook, type Contact } from '../domain/contact'
import type { EmailHeader } from '../domain/email'
import type { Mailbox } from '../domain/mailbox'
import { hasFailure } from '../domain/submission'
import {
  CannotCalculateChanges,
  type CalendarProvider,
  type ContactsProvider,
  type FilesProvider,
  type MailProvider,
  type SyncPage,
} from '../providers/types'
import {
  db,
  type AccountScopedKey,
  type AddressBookRow,
  type ContactRow,
  type MailboxRow,
} from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'
import { toEmailRow } from '../storage/emailRow'
import { connectionFor } from './connections'
import { announceDeliveryFailures } from './deliveryEvents'
import { reconcileNotes } from './notes'
import { idsToRefetch, pendingIds, refetched, refetchLater } from './pending'
import { setFullSyncProgress } from './progress'
import { reconcileSettings } from './settings'

function mailboxRow(accountId: string, m: Mailbox): MailboxRow {
  return {
    accountId,
    id: m.id,
    parentId: m.parentId,
    role: m.role,
    sortOrder: m.sortOrder,
    payload: sealPlain(m),
  }
}

/**
 * How much of each object this app knows how to store, as a number that goes
 * up whenever a mapper starts keeping a field it used to drop.
 *
 * Delta sync only ever rewrites a row the *server* reports as changed, so a
 * new field reaches rows already on disk — never. A card cached before mel
 * learned about birthdays keeps no birthday for as long as nobody edits it on
 * the server, and the calendar then shows none: exactly what happened between
 * one device that had been signed in for a while and a newer one, against the
 * same account, which looked for all the world like a rendering bug.
 *
 * Bumping the number here makes the next sync a full one for that collection,
 * once, and nothing else. Leave Email alone unless it is truly worth making
 * every device re-fetch a whole mailbox.
 */
const MODEL_VERSION: Record<string, number> = {
  // 2: birthday, photo, online services and tags (RFC 9553 fields added after
  // the first contacts release).
  ContactCard: 2,
  // 2: executable; 3: a symlink's target — both fields nothing asked the
  // server for until the release that added them.
  FileNode: 3,
  // 2: recurrenceOverrides, so cached series carry their per-occurrence edits.
  // 3: meeting link, free/busy, privacy, categories and links (attachments).
  // 4: which week, month and position a rule means ("the second Monday").
  CalendarEvent: 4,
}

function modelVersion(collection: string): number {
  return MODEL_VERSION[collection] ?? 1
}

/**
 * Where the last sync of this collection got to, or undefined to fetch it all.
 *
 * Undefined also when the cached rows predate a field this app now keeps —
 * there is no cursor that can bring a field nobody asked for at the time.
 */
/**
 * Exported for `sync/settings.ts`, which reuses this cursor rather than a
 * bespoke marker: settings' "last applied" state is `db.syncState` under
 * collection `'Settings'`, exactly like every other synced collection — so
 * `resyncAccount()`'s "fetch everything again" (which clears `db.syncState`
 * wholesale) forces a fresh settings pull the same way it does mail,
 * contacts and calendars, without needing its own case for it.
 */
export async function getState(accountId: string, collection: string): Promise<string | undefined> {
  const row = await db.syncState.get([accountId, collection])
  if (!row) return undefined
  return (row.modelVersion ?? 1) === modelVersion(collection) ? row.state : undefined
}

export function putState(accountId: string, collection: string, state: string) {
  return db.syncState.put({
    accountId,
    collection,
    state,
    modelVersion: modelVersion(collection),
    updatedAt: Date.now(),
  })
}

/** Made here and not sent yet, so nothing the server could be asked about. */
const isLocalId = (id: string) => id.startsWith('local-')

/**
 * Write one page and remember where it got to, leaving alone every row that
 * has a change of its own still to send (sync/pending.ts).
 *
 * `held` is what was waiting before the page was asked for, and the queue is
 * read again here. An action that went out in between is in the first only, and
 * the page may still show the row from before it. What is skipped is noted to
 * be asked for by id: the cursor stored here is past it.
 */
async function applyPage<T extends { id: string }, R extends SyncRow>(
  accountId: string,
  collection: string,
  table: Table<R, AccountScopedKey>,
  page: Pick<SyncPage<T>, 'created' | 'updated' | 'destroyedIds'> & { newState?: string },
  toRow: (v: T) => R,
  held: Set<string>,
) {
  await db.transaction('rw', [table, db.syncState, db.outbox], async () => {
    const pending = new Set([...held, ...(await pendingIds(accountId, collection))])
    const changed = [...page.created, ...page.updated]
    const rows = changed.filter((v) => !pending.has(v.id)).map(toRow)
    if (rows.length) await table.bulkPut(rows)
    const gone = page.destroyedIds.filter((id) => !pending.has(id))
    if (gone.length) await table.bulkDelete(gone.map((id) => [accountId, id]))
    const skipped = [...changed.map((v) => v.id), ...page.destroyedIds].filter(
      (id) => pending.has(id) && !isLocalId(id),
    )
    if (skipped.length) await refetchLater(accountId, collection, skipped)
    if (page.newState !== undefined) await putState(accountId, collection, page.newState)
  })
}

/** Ask for the rows noted by applyPage or by an action given up, once nothing holds them. */
async function refetch<T extends { id: string }, R extends SyncRow>(
  accountId: string,
  collection: string,
  table: Table<R, AccountScopedKey>,
  get: (ids: string[]) => Promise<T[]>,
  toRow: (v: T) => R,
) {
  const noted = await idsToRefetch(accountId, collection)
  if (!noted.length) return
  const held = await pendingIds(accountId, collection)
  const ids = noted.filter((id) => !held.has(id))
  if (!ids.length) return
  const onServer = ids.filter((id) => !isLocalId(id))
  const updated = onServer.length ? await get(onServer) : []
  const found = new Set(updated.map((v) => v.id))
  const destroyedIds = ids.filter((id) => !found.has(id))
  await db.transaction('rw', [table, db.syncState, db.outbox], async () => {
    await refetched(accountId, collection, ids)
    await applyPage(
      accountId,
      collection,
      table,
      { created: [], updated, destroyedIds },
      toRow,
      held,
    )
  })
}

const emailRow = (accountId: string) => (h: EmailHeader) => toEmailRow(accountId, h)

/**
 * Only email comes here directly; every other collection goes through
 * syncCollection below. Email is the exception because its first pass cannot be
 * a single fetch (see fullEmailSync), so the page comes from two places.
 */
const applyEmailPage = (
  accountId: string,
  page: Omit<SyncPage<EmailHeader>, 'hasMore'>,
  held: Set<string>,
) => applyPage(accountId, 'Email', db.emails, page, emailRow(accountId), held)

/**
 * Fetch every message header, page by page, newest first.
 *
 * This is the one sync that takes real time — a first login on a large
 * mailbox is tens of thousands of headers — so it reports its progress. Until
 * it did, the list sat on "No messages" for minutes, which is not a slow
 * answer but a wrong one.
 */
async function fullEmailSync(accountId: string, mail: MailProvider) {
  const seen = new Set<string>()
  let done = 0
  // Before the first request, not after it: that request is the longest wait
  // of the lot on a large mailbox, and it is exactly the stretch where the
  // list would otherwise still be calling itself empty.
  setFullSyncProgress(accountId, { done: 0, total: null })
  const held = await pendingIds(accountId, 'Email')
  try {
    const finalState = await mail.listAllEmailHeaders(async ({ headers, state, total }) => {
      for (const h of headers) seen.add(h.id)
      await applyEmailPage(
        accountId,
        { created: headers, updated: [], destroyedIds: [], newState: state },
        held,
      )
      // After the write, not before: what it reports is what is readable.
      done += headers.length
      setFullSyncProgress(accountId, { done, total })
    })
    // Remove local rows the server no longer has.
    const local = await db.emails.where('accountId').equals(accountId).primaryKeys()
    const stale = local.map(([, id]) => id).filter((id) => !seen.has(id))
    await applyEmailPage(
      accountId,
      { created: [], updated: [], destroyedIds: stale, newState: finalState },
      held,
    )
  } finally {
    // Including on the way out through an error: a progress line left standing
    // would claim a fetch is still running after it has given up.
    setFullSyncProgress(accountId, null)
  }
}

async function syncEmails(accountId: string, mail: MailProvider) {
  await syncEmailPages(accountId, mail)
  await refetch(
    accountId,
    'Email',
    db.emails,
    (ids) => mail.getEmailHeaders(ids),
    emailRow(accountId),
  )
}

async function syncEmailPages(accountId: string, mail: MailProvider) {
  const state = await getState(accountId, 'Email')
  if (!state) return fullEmailSync(accountId, mail)
  let since = state
  for (;;) {
    const held = await pendingIds(accountId, 'Email')
    let page: SyncPage<EmailHeader>
    try {
      page = await mail.syncEmailHeaders(since)
    } catch (e) {
      if (e instanceof CannotCalculateChanges) return fullEmailSync(accountId, mail)
      throw e
    }
    await applyEmailPage(accountId, page, held)
    if (!page.hasMore) return
    since = page.newState
  }
}

/** How far back sent mail is checked for what became of it. */
const SUBMISSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** How old a refusal that has been looked at may get before it is let go. */
const SEEN_FAILURE_KEPT_MS = 30 * 24 * 60 * 60 * 1000

const isoSeconds = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * What became of recently sent mail (issue #70), read again on every pass.
 *
 * Not a delta sync like the rest: Stalwart fills in a recipient's delivery
 * status without moving the collection's state, so `/changes` never reports a
 * refusal that came in after sending. The last week is read afresh instead.
 * Older rows stay as they last were if they carry a failure, which a message
 * sent a fortnight ago should go on showing, until it has been looked at
 * and is over a month old; the rest are dropped.
 *
 * A refusal not stored as one before is announced, except on the first pass
 * for the account: a new sign-in is no moment to report last week's. Those
 * start out seen, so the Sent folder does not point at them either.
 */
async function syncSubmissions(accountId: string, mail: MailProvider, now = Date.now()) {
  const after = isoSeconds(now - SUBMISSION_WINDOW_MS)
  const forgetSeen = isoSeconds(now - SEEN_FAILURE_KEPT_MS)
  const list = await mail.recentSubmissions(after)
  if (!list) return
  const firstPass = (await getState(accountId, 'EmailSubmission')) === undefined
  const fresh = new Set(list.map((s) => s.id))
  const announce: typeof list = []
  await db.transaction('rw', [db.submissions, db.syncState], async () => {
    const stored = new Map(
      (await db.submissions.where('accountId').equals(accountId).toArray()).map((row) => [
        row.id,
        { seen: row.seen ?? 0, sub: openEnvelope(row.payload) },
      ]),
    )
    const drop = [...stored].filter(([id, { seen, sub }]) => {
      if (fresh.has(id)) return false
      if (sub.sendAt >= after || !hasFailure(sub)) return true
      return seen === 1 && sub.sendAt < forgetSeen
    })
    if (drop.length) await db.submissions.bulkDelete(drop.map(([id]) => [accountId, id]))
    const rows = list.map((s) => {
      const before = stored.get(s.id)
      const isNew = hasFailure(s) && !(before && hasFailure(before.sub))
      if (isNew && !firstPass) announce.push(s)
      const seen: 0 | 1 = before?.seen ?? (isNew && firstPass ? 1 : 0)
      return { accountId, id: s.id, emailId: s.emailId, seen, payload: sealPlain(s) }
    })
    if (rows.length) await db.submissions.bulkPut(rows)
    // Only a marker that the first pass is done; the window is the cursor.
    await putState(accountId, 'EmailSubmission', 'window')
  })
  announceDeliveryFailures(accountId, announce)
}

/** What every synced row has; each table adds its own index columns to it. */
type SyncRow = { accountId: string; id: string; payload: unknown }

/**
 * Delta sync for one id-keyed collection: mailboxes, address books, contact
 * cards, calendars, events.
 *
 * A forgotten state is a full fetch over the rows already here, which the prune
 * below then clears of what the server no longer has. Emptying the table first
 * would take along what was made offline and is still waiting to be sent.
 *
 * Generic over the row as well as the object, so each caller passes its own
 * table unchanged; typing the parameter as `Table<SyncRow, …>` is what forced
 * four `as unknown as` casts at the call sites.
 */
async function syncCollection<T extends { id: string }, R extends SyncRow>(
  accountId: string,
  collection: string,
  table: Table<R, AccountScopedKey>,
  fetch: (sinceState?: string) => Promise<SyncPage<T>>,
  toRow: (v: T) => R,
  get?: (ids: string[]) => Promise<T[]>,
) {
  let state = await getState(accountId, collection)
  for (;;) {
    const held = await pendingIds(accountId, collection)
    let page: SyncPage<T>
    try {
      page = await fetch(state)
    } catch (e) {
      if (e instanceof CannotCalculateChanges) {
        state = undefined
        page = await fetch(undefined)
      } else throw e
    }
    if (state === undefined) {
      // Full fetch: drop local rows the server no longer has.
      const serverIds = new Set(page.created.map((v) => v.id))
      const local = await table.where('accountId').equals(accountId).toArray()
      page.destroyedIds = local.filter((r) => !serverIds.has(r.id)).map((r) => r.id)
    }
    await applyPage(accountId, collection, table, page, toRow, held)
    if (!page.hasMore) break
    state = page.newState
  }
  if (get) await refetch(accountId, collection, table, get, toRow)
}

function addressBookRow(accountId: string, b: AddressBook): AddressBookRow {
  return { accountId, id: b.id, payload: sealPlain(b) }
}

function contactRow(accountId: string, c: Contact): ContactRow {
  return {
    accountId,
    id: c.id,
    addressBookIds: Object.keys(c.addressBookIds),
    sortKey: contactSortKey(c),
    payload: sealPlain(c),
  }
}

function syncMailboxes(accountId: string, mail: MailProvider) {
  return syncCollection(
    accountId,
    'Mailbox',
    db.mailboxes,
    (s) => mail.syncMailboxes(s),
    (m) => mailboxRow(accountId, m),
  )
}

async function syncContacts(accountId: string, contacts: ContactsProvider) {
  await syncCollection(
    accountId,
    'AddressBook',
    db.addressBooks,
    (s) => contacts.syncAddressBooks(s),
    (b) => addressBookRow(accountId, b),
  )
  await syncCollection(
    accountId,
    'ContactCard',
    db.contacts,
    (s) => contacts.syncContacts(s),
    (c) => contactRow(accountId, c),
    (ids) => contacts.getContacts(ids),
  )
}

async function syncCalendarData(accountId: string, calendars: CalendarProvider) {
  await syncCollection(
    accountId,
    'Calendar',
    db.calendars,
    (s) => calendars.syncCalendars(s),
    (c) => ({ accountId, id: c.id, payload: sealPlain(c) }),
  )
  await syncCollection(
    accountId,
    'CalendarEvent',
    db.events,
    (s) => calendars.syncEvents(s),
    (e) => ({
      accountId,
      id: e.id,
      calendarIds: Object.keys(e.calendarIds),
      payload: sealPlain(e),
    }),
    (ids) => calendars.getEvents(ids),
  )
  await syncCollection(
    accountId,
    'CalendarEventNotification',
    db.eventNotifications,
    (s) => calendars.syncEventNotifications(s),
    (n) => ({ accountId, id: n.id, payload: sealPlain(n) }),
  )
}

/**
 * Bring the local file tree up to date on its own.
 *
 * File writes go straight to the server, and the local mirror has to catch up
 * afterwards. Running the whole account sync for that would drag every message
 * header along behind a folder rename, so this is the one collection with a
 * public entry point of its own.
 */
export async function syncFileTree(accountId: string): Promise<void> {
  const conn = await connectionFor(accountId)
  if (!conn.files) return
  await syncFiles(accountId, conn.files)
  // Notes are files, so the tree is the only place a change to one shows up.
  await reconcileNotes(accountId, conn.files)
  // Settings are a file too (.mel/settings.json) — same reasoning.
  await reconcileSettings(accountId, conn.files)
}

function syncFiles(accountId: string, files: FilesProvider) {
  return syncCollection(
    accountId,
    'FileNode',
    db.files,
    (s) => files.syncNodes(s),
    (n) => ({
      accountId,
      id: n.id,
      parentKey: n.parentId ?? '',
      nodeType: n.nodeType,
      payload: sealPlain(n),
    }),
  )
}

const running = new Map<string, Promise<void>>()
/** The one pass waiting behind the one running, shared by everyone who asked meanwhile. */
const followUp = new Map<string, Promise<void>>()

/** Resolves once any sync for this account, running or waiting, has stopped writing. */
export function syncSettled(accountId: string): Promise<void> {
  const pending = followUp.get(accountId) ?? running.get(accountId)
  return pending?.catch(() => {}) ?? Promise.resolve()
}

/**
 * Sync one account (mailboxes + email headers). Multi-tab safety via Web
 * Locks (only one tab syncs an account at a time).
 *
 * Concurrent calls are coalesced, but not onto the pass already running: that
 * pass has read some collections already, so a caller who is here because
 * something just changed — a folder it created, a push notification — would be
 * handed the state from before the change, and with polling off while pushing
 * nothing would ever fetch it. Everyone who asks while a pass runs shares
 * *one* pass that starts after it ends, so a burst is still two passes at
 * most, never one per caller.
 */
export function syncAccount(accountId: string): Promise<void> {
  // A follow-up that has not started yet starts after this call too.
  const waiting = followUp.get(accountId)
  if (waiting) return waiting
  const active = running.get(accountId)
  if (!active) return startSync(accountId)
  const next = active
    .catch(() => {})
    .then(() => {
      followUp.delete(accountId)
      return startSync(accountId)
    })
  followUp.set(accountId, next)
  return next
}

function startSync(accountId: string): Promise<void> {
  const run = (async () => {
    await navigator.locks.request(`mel-sync-${accountId}`, async () => {
      const conn = await connectionFor(accountId)
      if (conn.mail) {
        await syncMailboxes(accountId, conn.mail)
        await syncEmails(accountId, conn.mail)
        if (conn.capabilities.submission) await syncSubmissions(accountId, conn.mail)
      }
      if (conn.contacts) await syncContacts(accountId, conn.contacts)
      if (conn.calendars) await syncCalendarData(accountId, conn.calendars)
      if (conn.files) {
        await syncFiles(accountId, conn.files)
        await reconcileNotes(accountId, conn.files)
        await reconcileSettings(accountId, conn.files)
      }
    })
  })().finally(() => running.delete(accountId))
  running.set(accountId, run)
  return run
}

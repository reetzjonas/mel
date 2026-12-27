import Dexie from 'dexie'
import { matchesFilter, type EmailHeader, type MailFilter } from '../../domain/email'
import { listedAt } from '../../domain/snooze'
import { db, type AccountScopedKey, type EmailRow } from '../../storage/db'
import { mailboxDateRange } from '../../storage/emailRow'
import { openEnvelope } from '../../storage/envelope'
import { buildConversations, type Conversation } from './conversations'
import { readThreadMembers, readThreadWindow } from './listIndex'

/** How many messages are materialised at a time. */
const PAGE = 100

/**
 * The folders a conversation does not count: trash, junk and drafts.
 *
 * A message you deleted should not go on padding the row you deleted it from,
 * and an unsent draft is not part of the exchange yet — there is nothing in it
 * the other side has seen. Each is listed again in its own folder, where it is
 * the thing you came to look at, so the folder being listed is never excluded
 * from itself.
 */
export async function hiddenMailboxIds(
  accountId: string,
  mailboxId: string | undefined,
): Promise<Set<string>> {
  const roles = await Promise.all(
    (['trash', 'junk', 'drafts'] as const).map((role) =>
      db.mailboxes.where('[accountId+role]').equals([accountId, role]).primaryKeys(),
    ),
  )
  return new Set(
    roles
      .flat()
      .map((k) => k[1])
      .filter((id): id is string => Boolean(id) && id !== mailboxId),
  )
}

export interface MailboxSnapshot {
  /** Materialised headers, newest first — only the loaded window. Undefined
   *  while grouping is on; the list renders `conversations` instead. */
  emails: EmailHeader[] | undefined
  /** Conversation rows, newest first — only while grouping is on. */
  conversations: Conversation[] | undefined
  /*
   * Messages in the folder when listing messages — the real total, of which
   * only a window is materialised.
   *
   * Grouped, it is the conversations *found so far*, not the folder's total.
   * Counting the folder's distinct conversations would mean the account-wide
   * pass that the windowed read exists to avoid, and nothing renders this:
   * the virtual list runs on the rows it is given plus `loadMore`. It stays
   * because the message count is honest and free, and the tests read it.
   */
  total: number
}

type Subscriber = (snapshot: MailboxSnapshot) => void

/**
 * One open folder, newest first. Only the visible window needs payloads:
 * a mailboxDates prefix scan supplies message order, or a bounded key cursor
 * supplies the visible threads. Table hooks patch individual changes instead
 * of invalidating the whole result set as a live query would.
 */
export function openMailboxListing(
  account: string,
  mailbox: string,
  filter?: MailFilter,
  grouped = false,
) {
  const subscribers = new Set<Subscriber>()
  let latest: MailboxSnapshot | undefined

  function emit(snapshot: MailboxSnapshot) {
    latest = snapshot
    for (const subscriber of subscribers) subscriber(snapshot)
  }

  function subscribe(callback: Subscriber) {
    subscribers.add(callback)
    if (latest) callback(latest)
    return () => {
      subscribers.delete(callback)
    }
  }

  let cancelled = false
  let ready = false
  /** Rows changed during the first read, which may have been past them already. */
  const missed = new Set<string>()

  /** Ids of the mailbox, newest first. Cheap: strings, no payloads. */
  let order: string[] = []
  /** Thread ids of the mailbox, newest first — the row order when grouped. */
  let threadOrder: string[] = []
  /** threadId → every message of that thread, in any mailbox. */
  let members = new Map<string, string[]>()
  /** The threads currently rendered — what a changed row is checked against. */
  let visibleThreads = new Set<string>()
  /** Trash, junk and drafts, unless one of them is the mailbox being listed. */
  let excluded = new Set<string>()
  /** Headers fetched so far, by id. */
  const cache = new Map<string, EmailHeader>()
  let windowSize = PAGE
  /** Set once the folder has no further conversation to page in. */
  let exhausted = false

  /*
   * Ids matching the active flag filter, or null when nothing is filtered.
   *
   * An index scan rather than a predicate over the materialised window: a
   * folder can hold thousands of messages with a handful unread, and
   * filtering after paging would fill a page with almost nothing while the
   * rest of the folder never loads.
   */
  async function filterSet(): Promise<Set<string> | null> {
    if (!filter) return null
    const index = filter === 'unread' ? '[accountId+unread]' : '[accountId+flagged]'
    const keys = await db.emails.where(index).equals([account, 1]).primaryKeys()
    return new Set(keys.map((key) => key[1]))
  }

  /** Ordering straight from the indexes — no record bodies are read. */
  async function readOrder(): Promise<string[]> {
    // One prefix range over the derived `mailboxDates` index (emailRow.ts)
    // hands back this folder's ids already newest-first. It replaces reading
    // the account's whole date order and intersecting it with the folder —
    // work that scaled with the account, so an empty folder paid as much as
    // a 36k one, and paid it again on every sync write burst.
    const [from, to] = mailboxDateRange(mailbox)
    const [inMailbox, matches] = await Promise.all([
      db.emails.where('mailboxDates').between(from, to).primaryKeys(),
      filterSet(),
    ])
    const ids: string[] = []
    for (const key of inMailbox) {
      // The index key carries no account, and it is the primary key that
      // says which account a row belongs to. Mailbox ids are only unique
      // per account, so the check is what keeps a second account's folder
      // of the same id out of this one.
      if (key[0] !== account) continue
      const id = key[1]
      if (!matches || matches.has(id)) ids.push(id)
    }
    return ids
  }

  /** The ids the current window needs materialised. */
  function windowIds(): string[] {
    if (!grouped) return order.slice(0, windowSize)
    const ids: string[] = []
    for (const threadId of threadOrder.slice(0, windowSize)) {
      for (const id of members.get(threadId) ?? []) ids.push(id)
    }
    return ids
  }

  async function materialise() {
    const wanted = windowIds().filter((id) => !cache.has(id))
    if (wanted.length) {
      const rows = await db.emails.bulkGet(wanted.map((id) => [account, id] as AccountScopedKey))
      for (const row of rows) if (row) cache.set(row.id, openEnvelope(row.payload))
    }
  }

  function publish() {
    if (cancelled) return
    if (grouped) {
      const threadIds = threadOrder.slice(0, windowSize)
      visibleThreads = new Set(threadIds)
      emit({
        emails: undefined,
        conversations: buildConversations({
          threadIds,
          members,
          headers: cache,
          mailboxId: mailbox,
          filter,
          excludedMailboxIds: excluded,
        }),
        // Conversations loaded, not the folder's total — see MailboxSnapshot.
        total: threadOrder.length,
      })
      return
    }
    const emails: EmailHeader[] = []
    for (const id of order.slice(0, windowSize)) {
      const header = cache.get(id)
      // The header decides membership, not the index that produced `order`.
      // Rows are rendered from the header, so trusting the index here can
      // list a message that its own row says has moved away — it looks like
      // a move that did nothing, since everything about the row updates
      // except its presence.
      if (header && header.mailboxIds[mailbox] && matchesFilter(header, filter)) {
        emails.push(header)
      }
    }
    emit({ emails, conversations: undefined, total: order.length })
  }

  async function refresh() {
    if (grouped) {
      /*
       * Only the window is read: the conversations on screen, and then the
       * messages of those conversations. The folder's other 27,900 ids are
       * never touched, which is the whole difference to the account-wide
       * thread index this replaced.
       */
      const [matches, hidden] = await Promise.all([filterSet(), hiddenMailboxIds(account, mailbox)])
      excluded = hidden
      const window = await readThreadWindow(
        account,
        mailbox,
        windowSize,
        matches ? (id) => matches.has(id) : undefined,
      )
      threadOrder = window.threadOrder
      exhausted = window.exhausted
      members = await readThreadMembers(account, threadOrder)
      // Grouped rendering never reads it, and filling it would mean the
      // folder-wide scan this exists to avoid.
      order = []
    } else {
      order = await readOrder()
    }
    await materialise()
    ready = true
    publish()
    if (missed.size) {
      for (const id of missed) cache.delete(id)
      missed.clear()
      scheduleRefresh()
    }
  }

  /*
   * Table hooks fire *inside* the write transaction, where a fresh read
   * cannot see the row being written yet. Deferring to a macrotask puts the
   * re-read after the commit — and coalesces bursts, so a sync writing a
   * page of 200 messages costs one re-read rather than two hundred.
   */
  let refreshQueued = false
  function scheduleRefresh() {
    if (refreshQueued) return
    refreshQueued = true
    setTimeout(() => {
      refreshQueued = false
      if (!cancelled) void refresh()
    }, 0)
  }

  function loadMore() {
    if (cancelled || !ready) return
    // Grouped paging has to go back to the index: the next conversations are
    // not in memory, because reading them was exactly what was skipped.
    if (grouped) {
      if (exhausted) return
      windowSize += PAGE
      void refresh()
      return
    }
    if (windowSize >= order.length) return
    windowSize += PAGE
    void materialise().then(publish)
  }

  /*
   * Table hooks see a row as the storage layer hands it on, which while
   * encryption is being switched on can be a sealed envelope this path has
   * no key for. Throwing here would abort the caller's write transaction —
   * that is how enabling encryption failed whenever a mailbox list happened
   * to be mounted. The row is not lost: the deferred re-read goes through
   * the decrypting read path after the commit.
   */
  function headerOf(row: EmailRow): EmailHeader | null {
    try {
      return openEnvelope(row.payload)
    } catch {
      return null
    }
  }

  function applyRow(row: EmailRow) {
    if (row.accountId !== account) return
    if (!ready) {
      missed.add(row.id)
      return
    }
    const header = headerOf(row)
    if (!header) {
      cache.delete(row.id)
      scheduleRefresh()
      return
    }
    // A filtered list is left by changing the flag too, not just the folder:
    // marking a message read under "unread only" has to drop it from the list
    // exactly the way moving it away would.
    const matches =
      filter === 'unread' ? row.unread === 1 : filter === 'flagged' ? row.flagged === 1 : true
    const belongs = row.mailboxIds.includes(mailbox) && matches
    const known = cache.has(row.id)
    const cached = cache.get(row.id)
    const refiled = Boolean(cached && listedAt(cached) !== listedAt(header))

    if (grouped) {
      // A change outside the rendered threads only matters if it puts a
      // message into this mailbox — that is what can add or reorder a row.
      if (!visibleThreads.has(row.threadId)) {
        if (belongs) scheduleRefresh()
        return
      }
      const wasHere = cached
        ? Boolean(cached.mailboxIds[mailbox]) && matchesFilter(cached, filter)
        : false
      cache.set(row.id, header)
      // A message joining or leaving the thread, or the mailbox, changes
      // which rows exist and in what order; anything else (read, flagged) is
      // a repaint of a row that stays put.
      if (!known || wasHere !== belongs || refiled) scheduleRefresh()
      else publish()
      return
    }

    const position = order.indexOf(row.id)
    // Membership or arrival changes the ordering, so it has to be re-derived
    // — index-only, and the cache keeps already-fetched headers.
    if (belongs !== (position !== -1)) {
      if (belongs) cache.set(row.id, header)
      else cache.delete(row.id)
      scheduleRefresh()
      return
    }
    // Same position, changed contents (read, flagged …): patch in place.
    if (belongs && known) {
      cache.set(row.id, header)
      if (refiled) scheduleRefresh()
      else publish()
    }
  }

  const onCreating = (_key: AccountScopedKey, row: EmailRow) => applyRow(row)

  const onUpdating = (mods: object, _key: AccountScopedKey, row: EmailRow) => {
    // Dexie hands over a *deep* diff keyed by dotted paths
    // ("payload.plain.keywords.$seen"), not a shallow object to spread.
    const next = structuredClone(row)
    for (const [path, value] of Object.entries(mods)) Dexie.setByKeyPath(next, path, value)
    applyRow(next)
  }

  const onDeleting = (_key: AccountScopedKey, row: EmailRow) => {
    if (!row || row.accountId !== account) return
    if (!ready) {
      missed.add(row.id)
      return
    }
    cache.delete(row.id)
    const listed = grouped ? visibleThreads.has(row.threadId) : order.includes(row.id)
    if (listed) scheduleRefresh()
  }

  db.emails.hook('creating', onCreating)
  db.emails.hook('updating', onUpdating)
  db.emails.hook('deleting', onDeleting)

  void refresh()

  function dispose() {
    cancelled = true
    subscribers.clear()
    db.emails.hook('creating').unsubscribe(onCreating)
    db.emails.hook('updating').unsubscribe(onUpdating)
    db.emails.hook('deleting').unsubscribe(onDeleting)
  }

  return { subscribe, loadMore, dispose }
}

export type MailboxListing = ReturnType<typeof openMailboxListing>

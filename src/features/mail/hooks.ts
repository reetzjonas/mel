import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useUi } from '../../app/store'
import type { Account } from '../../domain/account'
import { storedContact } from '../../domain/contact'
import type { EmailHeader, MailFilter } from '../../domain/email'
import type { Mailbox } from '../../domain/mailbox'
import {
  deliveryProblems,
  hasFailure,
  isScheduled,
  type DeliveryProblems,
  type Submission,
} from '../../domain/submission'
import { db, type AccountScopedKey } from '../../storage/db'
import { openEnvelope } from '../../storage/envelope'
import { getFullSyncProgress, subscribeFullSync, type FullSyncProgress } from '../../sync/progress'
import { isHidden } from './conversations'
import { hiddenMailboxIds, openMailboxListing, type MailboxSnapshot } from './listing'

export { hiddenMailboxIds }

export function useAccounts() {
  const unlockVersion = useUi((s) => s.unlockVersion)
  return useLiveQuery(async () => {
    const rows = await db.accounts.toArray()
    const out: Account[] = []
    for (const r of rows) {
      try {
        out.push(openEnvelope(r.payload).account)
      } catch {
        // Sealed (locked) account — the UnlockGate handles it.
      }
    }
    return out
  }, [unlockVersion])
}

/**
 * How far the first full fetch has got, or null when none is running.
 *
 * What it is for: an account with tens of thousands of messages spends
 * minutes on that fetch, and an empty list during it has to say "still
 * fetching", not "no messages".
 */
export function useFullSyncProgress(accountId: string | undefined): FullSyncProgress | null {
  const read = () => (accountId ? getFullSyncProgress(accountId) : null)
  return useSyncExternalStore(subscribeFullSync, read, read)
}

/**
 * Whether this server takes messages for delivery, which is what every
 * "write a message" control hangs off.
 *
 * Defaults to false while the accounts query is still in flight: a control
 * that appears a moment late is a great deal better than one that appears,
 * gets pressed, and drops the message in the outbox for a server that was
 * never going to send it.
 */
export function useCanSend(): boolean {
  const accounts = useAccounts()
  return accounts?.[0]?.capabilities.submission ?? false
}

/** How long the server says it can hold a message back, in seconds; 0 when it cannot. */
export function useMaxSendDelay(): number {
  const accounts = useAccounts()
  return accounts?.[0]?.capabilities.maxSendDelay ?? 0
}

/** Whether the server sends read receipts, which is what asks the reader about one. */
export function useCanSendReceipts(): boolean {
  const accounts = useAccounts()
  return accounts?.[0]?.capabilities.readReceipts ?? false
}

/** Whether the server reads .ics files, which is what offers importing one. */
export function useCanImportEvents(): boolean {
  const accounts = useAccounts()
  return accounts?.[0]?.capabilities.eventImport ?? false
}

/** Whether the server takes filter rules, which is what offers them anywhere. */
export function useCanFilter(): boolean {
  const accounts = useAccounts()
  return accounts?.[0]?.capabilities.sieve ?? false
}

const ROLE_ORDER: Record<string, number> = {
  inbox: 0,
  snoozed: 1,
  drafts: 2,
  sent: 3,
  archive: 4,
  junk: 5,
  trash: 6,
}

export interface ContactByEmail {
  id: string
  /** '' when the card has no picture — an `Avatar` falls back to initials. */
  photo: string
}

/**
 * A sender's own contact, by address — what an `Avatar` shows instead of
 * initials once the sender is a known contact, and what a "view contact" link
 * next to a message points at.
 *
 * One query for the whole account rather than one per row: a mailbox list or
 * a thread renders many senders at once, and each is a lookup into this map,
 * not a query of its own.
 */
export function useContactsByEmail(
  accountId: string | undefined,
): Map<string, ContactByEmail> | undefined {
  return useLiveQuery(async () => {
    const out = new Map<string, ContactByEmail>()
    if (!accountId) return out
    const rows = await db.contacts.where('accountId').equals(accountId).toArray()
    for (const row of rows) {
      const c = storedContact(openEnvelope(row.payload))
      for (const e of c.emails) out.set(e.value.toLowerCase(), { id: c.id, photo: c.photo })
    }
    return out
  }, [accountId])
}

/** Recipients the message did not reach, per what the server reported after sending. */
export function useDeliveryProblems(
  accountId: string,
  emailId: string,
): DeliveryProblems | undefined {
  return useLiveQuery(async () => {
    const rows = await db.submissions.where({ accountId, emailId }).toArray()
    return deliveryProblems(rows.map((r) => openEnvelope(r.payload)))
  }, [accountId, emailId])
}

/** The submission the server is still holding for this message, if any (issue #122). */
export function useScheduled(accountId: string, emailId: string): Submission | undefined {
  return useLiveQuery(async () => {
    const rows = await db.submissions.where({ accountId, emailId }).toArray()
    return rows.map((r) => openEnvelope(r.payload)).find((s) => isScheduled(s))
  }, [accountId, emailId])
}

/**
 * Messages a recipient refused and messages still to go out, looked up once
 * for the whole list. Small: only mail sent in the last week is read back,
 * plus older refusals and what is scheduled.
 */
export function useSubmissionMarks(
  accountId: string | undefined,
): { undelivered: Set<string>; scheduled: Set<string> } | undefined {
  return useLiveQuery(async () => {
    const undelivered = new Set<string>()
    const scheduled = new Set<string>()
    if (!accountId) return { undelivered, scheduled }
    const rows = await db.submissions.where('accountId').equals(accountId).toArray()
    for (const row of rows) {
      const submission = openEnvelope(row.payload)
      if (hasFailure(submission)) undelivered.add(row.emailId)
      if (isScheduled(submission)) scheduled.add(row.emailId)
    }
    return { undelivered, scheduled }
  }, [accountId])
}

/**
 * Whether Sent holds a refused message nobody has opened since (issue #70).
 * Gone once it is opened, deleted or moved out of Sent.
 */
export function useSentNeedsAttention(
  accountId: string | undefined,
  sentId: string | undefined,
): boolean {
  return (
    useLiveQuery(async () => {
      if (!accountId || !sentId) return false
      const rows = await db.submissions.where('accountId').equals(accountId).toArray()
      const unseen = rows
        .filter((r) => r.seen !== 1 && hasFailure(openEnvelope(r.payload)))
        .map((r): AccountScopedKey => [accountId, r.emailId])
      if (!unseen.length) return false
      const emails = await db.emails.bulkGet(unseen)
      return emails.some((e) => e?.mailboxIds.includes(sentId))
    }, [accountId, sentId]) ?? false
  )
}

export function useMailboxes(accountId: string | undefined): Mailbox[] | undefined {
  return useLiveQuery(async () => {
    if (!accountId) return []
    const rows = await db.mailboxes.where('accountId').equals(accountId).toArray()
    return rows
      .map((r) => openEnvelope(r.payload))
      .sort(
        (a, b) =>
          (ROLE_ORDER[a.role ?? ''] ?? 9) - (ROLE_ORDER[b.role ?? ''] ?? 9) ||
          a.sortOrder - b.sortOrder ||
          a.name.localeCompare(b.name),
      )
  }, [accountId])
}

export interface MailboxList extends MailboxSnapshot {
  /** Materialise the next page; no-op once everything is loaded. */
  loadMore: () => void
}

/**
 * The messages of one mailbox, newest first, loaded a page at a time — either
 * one row per message or one per conversation (`grouped`).
 */
export function useMailboxEmails(
  accountId: string | undefined,
  mailboxId: string | undefined,
  filter?: MailFilter,
  grouped = false,
): MailboxList {
  /*
   * Tagged with the listing it belongs to, so a switch needs no reset.
   *
   * An effect that blanked this first spent an extra render — with the whole
   * virtualised list under it — showing the previous folder's rows while the
   * new folder's were still being read. Derived, the answer is "not loaded
   * yet" in the same render as the switch.
   */
  const listing = `${accountId ?? ''}|${mailboxId ?? ''}|${filter ?? ''}|${grouped}`
  const [loaded, setLoaded] = useState<(MailboxSnapshot & { listing: string }) | null>(null)
  /*
   * Two different kinds of nothing, and the list renders them differently:
   * with no account or folder there is nothing to show (an empty array), while
   * a folder whose rows have not been read yet is `undefined` — "we have not
   * looked", which is what keeps the skeleton up instead of claiming the
   * folder is empty.
   */
  const state =
    !accountId || !mailboxId
      ? { emails: grouped ? undefined : [], conversations: grouped ? [] : undefined, total: 0 }
      : loaded?.listing === listing
        ? loaded
        : { emails: undefined, conversations: undefined, total: 0 }
  const more = useRef<() => void>(() => {})

  useEffect(() => {
    if (!accountId || !mailboxId) return

    const current = openMailboxListing(accountId, mailboxId, filter, grouped)
    current.subscribe((snapshot) => setLoaded({ listing, ...snapshot }))
    more.current = current.loadMore
    return current.dispose
  }, [accountId, mailboxId, filter, grouped, listing])

  return {
    emails: state.emails,
    conversations: state.conversations,
    total: state.total,
    loadMore: () => more.current(),
  }
}

/**
 * Every message of one thread, oldest first — the reading pane's conversation.
 *
 * A `useLiveQuery` is fine here where it was not for the mailbox list: a thread
 * is a handful of rows, and the pane has to notice a reply arriving.
 */
export function useThread(
  accountId: string | undefined,
  threadId: string | undefined,
  mailboxId: string | undefined,
): EmailHeader[] | undefined {
  return useLiveQuery(async () => {
    if (!accountId || !threadId) return []
    const [rows, hidden] = await Promise.all([
      db.emails.where('[accountId+threadId]').equals([accountId, threadId]).toArray(),
      hiddenMailboxIds(accountId, mailboxId),
    ])
    // The same messages the list row counted, or the pane would say "10
    // messages" over a stack of twelve.
    return rows
      .map((r) => openEnvelope(r.payload))
      .filter((h) => !isHidden(h, hidden))
      .sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0))
  }, [accountId, threadId, mailboxId])
}

export function useEmail(
  accountId: string | undefined,
  emailId: string | undefined,
): EmailHeader | null | undefined {
  return useLiveQuery(async () => {
    if (!accountId || !emailId) return null
    const row = await db.emails.get([accountId, emailId])
    return row ? openEnvelope(row.payload) : null
  }, [accountId, emailId])
}

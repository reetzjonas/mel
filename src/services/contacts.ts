import {
  contactSortKey,
  displayName,
  emptyGroup,
  groupMembers,
  newContactUid,
  storedContact,
  type Contact,
} from '../domain/contact'
import { mergeContacts } from '../domain/contactDuplicates'
import type { ImportedCard } from '../domain/vcard'
import { db, type ContactRow } from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'
import { cancel, enqueue } from '../sync/outbox'

function toRow(accountId: string, c: Contact): ContactRow {
  return {
    accountId,
    id: c.id,
    addressBookIds: Object.keys(c.addressBookIds),
    sortKey: contactSortKey(c),
    payload: sealPlain(c),
  }
}

/**
 * Create server-first when online (so callers get the real id); fall back to
 * an optimistic temp row + outbox when offline or the request fails transiently.
 */
export async function createContact(
  accountId: string,
  draft: Omit<Contact, 'id'>,
): Promise<string> {
  // Given here, once: the server assigns none and refuses one added later,
  // and without it the card can never be a group member.
  const contact = { ...draft, uid: draft.uid || newContactUid() }
  if (navigator.onLine) {
    try {
      const { connectionFor } = await import('../sync/connections')
      const conn = await connectionFor(accountId)
      if (conn.contacts) {
        const [r] = await conn.contacts.createContacts([{ ...contact, id: '' }])
        if (r!.failure) throw new Error(r!.failure.description ?? r!.failure.type)
        const full: Contact = { ...contact, id: r!.id! }
        await db.contacts.put(toRow(accountId, full))
        return r!.id!
      }
    } catch (e) {
      // Permanent validation errors surface to the caller; network errors
      // fall through to the offline path.
      if (!(e instanceof Error && 'transient' in e && (e as { transient?: boolean }).transient))
        throw e
    }
  }
  const tempId = `local-${crypto.randomUUID()}`
  const full: Contact = { ...contact, id: tempId }
  await db.contacts.put(toRow(accountId, full))
  await enqueue(accountId, { kind: 'contact.create', contact: full, tempId })
  return tempId
}

export async function updateContact(accountId: string, contact: Contact): Promise<void> {
  await db.contacts.put(toRow(accountId, contact))
  await queueUpdate(accountId, contact)
}

export async function deleteContact(accountId: string, contactId: string): Promise<void> {
  await deleteContacts(accountId, [contactId])
}

/** One outbox action for the whole batch, the way `contact.destroy` already takes many ids. */
export async function deleteContacts(accountId: string, contactIds: string[]): Promise<void> {
  await db.contacts.bulkDelete(contactIds.map((id) => [accountId, id]))
  const synced = contactIds.filter((id) => !id.startsWith('local-'))
  if (synced.length) await enqueue(accountId, { kind: 'contact.destroy', ids: synced })
}

/** What an import did: how many cards arrived, and which the server refused. */
export interface ImportOutcome {
  created: number
  refused: Array<{ name: string; reason: string }>
}

/** Cards per ContactCard/set; well under any server's maxObjectsInSet. */
const IMPORT_CHUNK = 50

/**
 * Import parsed vCards into one address book.
 *
 * Server-first and in batches rather than through the outbox: an import is
 * hundreds of cards at once, and a queue of single creates would take as many
 * round trips and leave the list half-filled for minutes. Offline it refuses
 * up front (the caller says so) instead of queueing a pile of work.
 */
export async function importContacts(
  accountId: string,
  cards: readonly ImportedCard[],
  addressBookId: string,
): Promise<ImportOutcome> {
  const { connectionFor } = await import('../sync/connections')
  const { syncAccount } = await import('../sync/engine')
  const conn = await connectionFor(accountId)
  if (!conn.contacts) throw new Error('noProvider')
  const outcome: ImportOutcome = { created: 0, refused: [] }
  for (let i = 0; i < cards.length; i += IMPORT_CHUNK) {
    const chunk = cards
      .slice(i, i + IMPORT_CHUNK)
      .map((c): Contact => ({ ...c, id: '', addressBookIds: { [addressBookId]: true } }))
    const results = await conn.contacts.createContacts(chunk)
    const rows: ContactRow[] = []
    results.forEach((r, j) => {
      const card = chunk[j]!
      if (r.id) rows.push(toRow(accountId, { ...card, id: r.id }))
      else
        outcome.refused.push({
          name: displayName(card),
          reason: r.failure?.description ?? r.failure?.type ?? '',
        })
    })
    await db.contacts.bulkPut(rows)
    outcome.created += rows.length
  }
  void syncAccount(accountId)
  return outcome
}

/** Queue a card's update unless its creation is still queued (it carries no edits yet). */
async function queueUpdate(accountId: string, contact: Contact, delayMs = 0): Promise<number[]> {
  if (contact.id.startsWith('local-')) return []
  return [await enqueue(accountId, { kind: 'contact.update', contact }, { delayMs })]
}

export async function createGroup(
  accountId: string,
  addressBookId: string,
  name: string,
): Promise<string> {
  return createContact(accountId, emptyGroup(addressBookId, name))
}

/**
 * Put cards into a group. Returns how many could not join: a card without a
 * uid has nothing a group can point at (see `Contact.uid`).
 */
export async function addToGroup(
  accountId: string,
  group: Contact,
  contacts: readonly Contact[],
): Promise<number> {
  const uids = contacts.map((c) => c.uid).filter(Boolean)
  const memberUids = [...new Set([...group.memberUids, ...uids])]
  if (memberUids.length !== group.memberUids.length)
    await updateContact(accountId, { ...group, memberUids })
  return contacts.length - uids.length
}

export async function removeFromGroup(
  accountId: string,
  group: Contact,
  contacts: readonly Contact[],
): Promise<void> {
  const gone = new Set(contacts.map((c) => c.uid))
  await updateContact(accountId, {
    ...group,
    memberUids: group.memberUids.filter((uid) => !gone.has(uid)),
  })
}

/** How long a merge waits in the outbox, which is how long it can be undone. */
export const MERGE_UNDO_MS = 10_000

/**
 * Fold duplicate cards into the first one (see domain `mergeContacts`).
 *
 * Locally at once; on the server only after `MERGE_UNDO_MS`, so the returned
 * undo can still take the queued writes back and restore the rows exactly.
 * Groups that named a folded card are pointed at the kept one instead. Undo
 * resolves false once a write has already gone out.
 */
export async function mergeDuplicates(
  accountId: string,
  cards: readonly Contact[],
  groups: readonly Contact[],
): Promise<() => Promise<boolean>> {
  const merged = mergeContacts(cards)
  const folded = cards.slice(1)
  const foldedUids = new Set(folded.map((c) => c.uid).filter(Boolean))
  const touchedGroups = groups.filter((g) => g.memberUids.some((uid) => foldedUids.has(uid)))
  const repointed = touchedGroups.map((g) => ({
    ...g,
    memberUids: [
      ...new Set(g.memberUids.map((uid) => (foldedUids.has(uid) ? merged.uid : uid))),
    ].filter(Boolean),
  }))

  await db.contacts.bulkPut([merged, ...repointed].map((c) => toRow(accountId, c)))
  await db.contacts.bulkDelete(folded.map((c) => [accountId, c.id]))
  const seqs = [
    ...(await queueUpdate(accountId, merged, MERGE_UNDO_MS)),
    ...(await Promise.all(repointed.map((g) => queueUpdate(accountId, g, MERGE_UNDO_MS)))).flat(),
  ]
  const synced = folded.filter((c) => !c.id.startsWith('local-')).map((c) => c.id)
  if (synced.length)
    seqs.push(
      await enqueue(
        accountId,
        { kind: 'contact.destroy', ids: synced },
        { delayMs: MERGE_UNDO_MS },
      ),
    )

  return async () => {
    const cancelled = await Promise.all(seqs.map(cancel))
    if (cancelled.some((ok) => !ok)) return false
    await db.contacts.bulkPut([...cards, ...touchedGroups].map((c) => toRow(accountId, c)))
    return true
  }
}

export interface Suggestion {
  name: string
  /** One address, or for a group every member's, comma-separated as typed. */
  email: string
}

/** Prefix search over cached contacts for compose autocomplete. */
export async function suggestRecipients(accountId: string, input: string): Promise<Suggestion[]> {
  const needle = input.trim().toLowerCase()
  if (needle.length < 2) return []
  const rows = await db.contacts.where('accountId').equals(accountId).toArray()
  const contacts = rows.map((row) => storedContact(openEnvelope(row.payload)))
  const out: Suggestion[] = []
  for (const c of contacts) {
    if (c.kind === 'group') {
      // A group stands for its members: picking it writes all their addresses.
      if (!c.fullName.toLowerCase().includes(needle)) continue
      const emails = groupMembers(c, contacts)
        .map((m) => m.emails.find((e) => e.value.includes('@'))?.value)
        .filter(Boolean)
      if (emails.length) out.unshift({ name: c.fullName, email: emails.join(', ') })
      continue
    }
    const name = [c.given, c.surname].filter(Boolean).join(' ') || c.fullName
    const hay = `${name} ${c.nickname} ${c.emails.map((e) => e.value).join(' ')}`.toLowerCase()
    if (!hay.includes(needle)) continue
    for (const e of c.emails) {
      // A synced contact's "email" is occasionally something else entirely —
      // an Exchange legacyExchangeDN (`/o=.../ou=.../cn=...`), for one, seen
      // from a real CardDAV sync. parseAddresses() already drops anything
      // without an '@' at send time, so offering it as a suggestion could
      // only end in picking something that silently does nothing.
      if (!e.value.includes('@')) continue
      out.push({ name, email: e.value })
    }
  }
  return out.slice(0, 8)
}

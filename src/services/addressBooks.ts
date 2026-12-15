import type { AddressBook } from '../domain/contact'
import type { SetFailure } from '../providers/types'
import { db } from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'
import { connectionFor } from '../sync/connections'
import { syncAccount } from '../sync/engine'

/**
 * Managing the address book list — create, rename, delete.
 *
 * Server-first, the way calendars are (see services/calendars.ts) and for the
 * same reason: a card cannot be filed into a book the server has never heard
 * of, and a queued create would show a book that may yet be refused. Each call
 * reports the server's reason as text, or null on success; the local copy is
 * written straight away and a sync follows in the background.
 */

export interface AddressBookDeleteOutcome {
  ok: boolean
  /** The server refused because the book still holds cards. */
  hasContents?: boolean
  message?: string
}

const message = (f: SetFailure | null) => (f ? (f.description ?? f.type) : null)

export async function createAddressBook(accountId: string, name: string): Promise<string | null> {
  const conn = await connectionFor(accountId)
  if (!conn.contacts) return 'noProvider'
  const r = await conn.contacts.editAddressBook({ create: { name } })
  if (!r.failure && r.id) {
    const book: AddressBook = { id: r.id, name, isDefault: false, mayWrite: true, mayDelete: true }
    await db.addressBooks.put({ accountId, id: r.id, payload: sealPlain(book) })
  }
  void syncAccount(accountId)
  return message(r.failure)
}

export async function renameAddressBook(
  accountId: string,
  id: string,
  name: string,
): Promise<string | null> {
  const conn = await connectionFor(accountId)
  if (!conn.contacts) return 'noProvider'
  const r = await conn.contacts.editAddressBook({ update: { id, name } })
  if (!r.failure) {
    const row = await db.addressBooks.get([accountId, id])
    if (row)
      await db.addressBooks.put({
        ...row,
        payload: sealPlain({ ...openEnvelope(row.payload), name }),
      })
  }
  void syncAccount(accountId)
  return message(r.failure)
}

/**
 * Delete a book. The server refuses one that still holds cards
 * (`addressBookHasContents`); `withContents` deletes them along with it, which
 * the dialog asks about rather than doing silently.
 */
export async function deleteAddressBook(
  accountId: string,
  id: string,
  opts: { withContents?: boolean } = {},
): Promise<AddressBookDeleteOutcome> {
  const conn = await connectionFor(accountId)
  if (!conn.contacts) return { ok: false, message: 'noProvider' }
  const { failure } = await conn.contacts.editAddressBook({
    destroy: id,
    destroyWithContents: opts.withContents ?? false,
  })
  if (!failure) {
    await db.addressBooks.delete([accountId, id])
    if (opts.withContents)
      await db.contacts
        .where('addressBookIds')
        .equals(id)
        .filter((r) => r.accountId === accountId)
        .delete()
  }
  void syncAccount(accountId)
  if (!failure) return { ok: true }
  return {
    ok: false,
    hasContents: failure.type === 'addressBookHasContents',
    message: message(failure) ?? undefined,
  }
}

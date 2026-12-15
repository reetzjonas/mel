import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyContact, type AddressBook } from '../domain/contact'
import type { AddressBookEdit, SetFailure } from '../providers/types'
import { db } from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'

const edits: AddressBookEdit[] = []
let failWith: SetFailure | null = null
let hasProvider = true
const syncAccount = vi.fn(async () => {})

vi.mock('../sync/connections', () => ({
  connectionFor: () =>
    Promise.resolve({
      contacts: hasProvider
        ? {
            editAddressBook: (edit: AddressBookEdit) => {
              edits.push(edit)
              return Promise.resolve({ id: 'new', failure: failWith })
            },
          }
        : null,
    }),
}))
vi.mock('../sync/engine', () => ({ syncAccount: () => syncAccount() }))

const { createAddressBook, deleteAddressBook, renameAddressBook } = await import('./addressBooks')

const book: AddressBook = {
  id: 'b1',
  name: 'Old',
  isDefault: false,
  mayWrite: true,
  mayDelete: true,
}
const stored = async (id: string) => {
  const row = await db.addressBooks.get(['acc', id])
  return row ? openEnvelope(row.payload) : undefined
}

beforeEach(async () => {
  await db.addressBooks.clear()
  await db.contacts.clear()
  await db.addressBooks.put({ accountId: 'acc', id: 'b1', payload: sealPlain(book) })
  await db.contacts.put({
    accountId: 'acc',
    id: 'c1',
    addressBookIds: ['b1'],
    sortKey: 'x',
    payload: sealPlain({ ...emptyContact('b1'), id: 'c1' }),
  })
  edits.length = 0
  failWith = null
  hasProvider = true
  syncAccount.mockClear()
})

describe('address books', () => {
  it('shows a new book at once, without waiting for the sync', async () => {
    expect(await createAddressBook('acc', 'Work')).toBeNull()
    expect(edits).toEqual([{ create: { name: 'Work' } }])
    expect(await stored('new')).toMatchObject({ name: 'Work', isDefault: false })
    expect(syncAccount).toHaveBeenCalledTimes(1)
  })

  it('renames locally only once the server agreed, and passes on its reason otherwise', async () => {
    failWith = { type: 'forbidden', description: 'read-only', permanent: true }
    expect(await renameAddressBook('acc', 'b1', 'New')).toBe('read-only')
    expect(await stored('b1')).toMatchObject({ name: 'Old' })

    failWith = null
    expect(await renameAddressBook('acc', 'b1', 'New')).toBeNull()
    expect(await stored('b1')).toMatchObject({ name: 'New' })
  })

  it('turns "still holds cards" into a question rather than an error', async () => {
    failWith = { type: 'addressBookHasContents', permanent: true }
    expect(await deleteAddressBook('acc', 'b1')).toMatchObject({ ok: false, hasContents: true })
    expect(await stored('b1')).toBeDefined()
  })

  it('takes the cards along locally when deleted with its contents', async () => {
    expect(await deleteAddressBook('acc', 'b1', { withContents: true })).toEqual({ ok: true })
    expect(edits).toEqual([{ destroy: 'b1', destroyWithContents: true }])
    expect(await stored('b1')).toBeUndefined()
    expect(await db.contacts.get(['acc', 'c1'])).toBeUndefined()
  })
})

describe('when the server cannot do it', () => {
  it('says so for every action rather than writing anything', async () => {
    hasProvider = false
    expect(await createAddressBook('acc', 'Work')).toBe('noProvider')
    expect(await renameAddressBook('acc', 'b1', 'New')).toBe('noProvider')
    expect(await deleteAddressBook('acc', 'b1')).toEqual({ ok: false, message: 'noProvider' })
    expect(edits).toEqual([])
  })

  it('stores no new book when the create is refused, and names the refusal by type', async () => {
    failWith = { type: 'forbidden', permanent: true }
    expect(await createAddressBook('acc', 'Work')).toBe('forbidden')
    expect(await stored('new')).toBeUndefined()
  })

  it('reports a refused delete that is not about contents as an error, keeping the book', async () => {
    failWith = { type: 'forbidden', description: 'shared with you', permanent: true }
    expect(await deleteAddressBook('acc', 'b1')).toEqual({
      ok: false,
      hasContents: false,
      message: 'shared with you',
    })
    expect(await stored('b1')).toBeDefined()
    expect(await db.contacts.get(['acc', 'c1'])).toBeDefined()
  })
})

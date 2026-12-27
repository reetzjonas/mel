import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyContact, emptyGroup, type Contact } from '../domain/contact'
import { db } from '../storage/db'
import { openEnvelope } from '../storage/envelope'

const enqueued: Array<Record<string, unknown>> = []
/** Changes handed to a create still in the queue: the local id and what became of it. */
const amended: unknown[][] = []
vi.mock('../sync/outbox', () => ({
  amendCreate: (_accountId: string, ...change: unknown[]) => {
    amended.push(change)
    return Promise.resolve()
  },
  enqueue: (_accountId: string, action: Record<string, unknown>) => {
    enqueued.push(action)
    return Promise.resolve(enqueued.length)
  },
}))
vi.mock('../sync/engine', () => ({ syncAccount: () => Promise.resolve() }))

let createOnServer: () => { id: string | null; failure: unknown } = () => ({
  id: 'server-id',
  failure: null,
})
const createdOnServer: Contact[] = []
vi.mock('../sync/connections', () => ({
  connectionFor: () =>
    Promise.resolve({
      contacts: {
        createContacts: (cards: Contact[]) => {
          createdOnServer.push(...cards)
          return Promise.resolve(cards.map(() => createOnServer()))
        },
      },
    }),
}))

const {
  addToGroup,
  createContact,
  deleteContact,
  deleteContacts,
  importContacts,
  mergeDuplicates,
  updateContact,
} = await import('./contacts')

const ACC = 'acc'

const contact = (over: Partial<Contact> = {}): Omit<Contact, 'id'> =>
  ({
    fullName: 'Ada Lovelace',
    given: 'Ada',
    surname: 'Lovelace',
    organization: '',
    emails: [{ label: null, value: 'ada@example.test' }],
    phones: [],
    addresses: [],
    urls: [],
    note: '',
    memberUids: [],
    addressBookIds: { ab: true },
    ...over,
  }) as unknown as Omit<Contact, 'id'>

const online = (value: boolean) =>
  Object.defineProperty(navigator, 'onLine', { configurable: true, value })

beforeEach(async () => {
  enqueued.length = 0
  amended.length = 0
  createdOnServer.length = 0
  createOnServer = () => ({ id: 'server-id', failure: null })
  online(true)
  await db.contacts.where('accountId').equals(ACC).delete()
})

describe('creating a contact', () => {
  it('asks the server first, so the caller gets the real id to navigate to', async () => {
    // The new contact's screen is opened by id; a temporary one would be a
    // URL that stops existing the moment the sync lands.
    const id = await createContact(ACC, contact())

    expect(id).toBe('server-id')
    expect(enqueued).toEqual([])
    expect(await db.contacts.get([ACC, 'server-id'])).toBeDefined()
  })

  it('keeps the contact and queues it when offline', async () => {
    online(false)

    const id = await createContact(ACC, contact())

    expect(id).toMatch(/^local-/)
    expect(await db.contacts.get([ACC, id])).toBeDefined()
    expect(enqueued[0]).toMatchObject({ kind: 'contact.create', tempId: id })
  })

  it('falls back to the queue when the request fails in a way that may pass', async () => {
    // Losing what someone typed because the network blinked would be the
    // worst possible answer here.
    createOnServer = () => {
      throw Object.assign(new Error('offline'), { transient: true })
    }

    const id = await createContact(ACC, contact())

    expect(id).toMatch(/^local-/)
    expect(enqueued[0]).toMatchObject({ kind: 'contact.create' })
  })

  it('hands a refusal that will not change straight to the caller', async () => {
    // A card the server rejects outright must not sit in the queue being
    // retried for ever; the form has to say so instead.
    createOnServer = () => ({ id: null, failure: { type: 'invalidProperties', permanent: true } })

    await expect(createContact(ACC, contact())).rejects.toThrow('invalidProperties')
    expect(enqueued).toEqual([])
  })
})

describe('editing and removing a contact', () => {
  it('writes locally and queues the change', async () => {
    const full = { ...contact(), id: 'server-id' } as Contact

    await updateContact(ACC, { ...full, fullName: 'Ada L.' })

    const row = await db.contacts.get([ACC, 'server-id'])
    expect(openEnvelope(row!.payload).fullName).toBe('Ada L.')
    expect(enqueued[0]).toMatchObject({ kind: 'contact.update' })
  })

  it('keeps the sort key in step with the name, so the list stays ordered', async () => {
    // The list groups by first letter off this column, not off the payload.
    const full = { ...contact(), id: 'server-id' } as Contact
    await updateContact(ACC, { ...full, fullName: 'Zuse, Konrad' })

    expect((await db.contacts.get([ACC, 'server-id']))!.sortKey).toBe('zuse, konrad')
  })

  it('puts an edit to a contact the server has never seen into its queued creation', async () => {
    // An update alongside it would be an edit to an id that does not exist yet.
    const local = { ...contact(), id: 'local-abc' } as Contact

    await updateContact(ACC, local)

    expect(enqueued).toEqual([])
    expect(amended).toEqual([['local-abc', { contact: local }]])
    expect(await db.contacts.get([ACC, 'local-abc'])).toBeDefined()
  })

  it('removes a queued-only contact without telling the server about it', async () => {
    const local = { ...contact(), id: 'local-abc' } as Contact
    await updateContact(ACC, local)

    await deleteContact(ACC, 'local-abc')

    expect(await db.contacts.get([ACC, 'local-abc'])).toBeUndefined()
    expect(enqueued).toEqual([])
    expect(amended.at(-1)).toEqual(['local-abc', null])
  })

  it('queues the destroy for one the server does know', async () => {
    await deleteContact(ACC, 'server-id')
    expect(enqueued[0]).toMatchObject({ kind: 'contact.destroy', ids: ['server-id'] })
  })

  it('deletes a batch as one outbox action, leaving queued-only ids out of it', async () => {
    const full = { ...contact(), id: 'server-id' } as Contact
    await updateContact(ACC, full)
    const local = { ...contact(), id: 'local-abc' } as Contact
    await updateContact(ACC, local)

    await deleteContacts(ACC, ['server-id', 'local-abc'])

    expect(await db.contacts.get([ACC, 'server-id'])).toBeUndefined()
    expect(await db.contacts.get([ACC, 'local-abc'])).toBeUndefined()
    expect(enqueued.at(-1)).toMatchObject({ kind: 'contact.destroy', ids: ['server-id'] })
  })

  it('enqueues nothing when the whole batch is still queued-only', async () => {
    const local = { ...contact(), id: 'local-abc' } as Contact
    await updateContact(ACC, local)

    await deleteContacts(ACC, ['local-abc'])

    expect(enqueued).toEqual([])
  })
})

const stored = async (id: string) => {
  const row = await db.contacts.get([ACC, id])
  return row ? (openEnvelope(row.payload) as Contact) : undefined
}

const person = (id: string, over: Partial<Contact> = {}): Contact => ({
  ...emptyContact('ab'),
  id,
  uid: `urn:uuid:${id}`,
  ...over,
})

describe('giving a card its uid', () => {
  it('assigns one on create, since the server never will', async () => {
    await createContact(ACC, contact())
    expect(createdOnServer[0]!.uid).toMatch(/^urn:uuid:[0-9a-f-]{36}$/)
  })

  it('keeps one the card already carries, such as an imported vCard’s', async () => {
    await createContact(ACC, contact({ uid: 'urn:uuid:from-vcard' }))
    expect(createdOnServer[0]!.uid).toBe('urn:uuid:from-vcard')
  })
})

describe('importing', () => {
  it('creates in batches into the chosen book and reports each refusal by name', async () => {
    let n = 0
    createOnServer = () =>
      ++n === 2
        ? { id: null, failure: { type: 'invalidProperties', description: 'no name' } }
        : { id: `id-${n}`, failure: null }
    const cards = Array.from({ length: 51 }, (_, i) => ({
      ...person('', { fullName: `Person ${i}` }),
    }))

    const outcome = await importContacts(ACC, cards, 'other-book')

    expect(outcome.created).toBe(50)
    expect(outcome.refused).toEqual([{ name: 'Person 1', reason: 'no name' }])
    expect(createdOnServer.every((c) => c.addressBookIds['other-book'])).toBe(true)
    expect((await stored('id-51'))?.fullName).toBe('Person 50')
    // Server-first: nothing went through the outbox.
    expect(enqueued).toEqual([])
  })
})

describe('importing, when the server says little', () => {
  it('names a refusal by its type when it carries no description', async () => {
    createOnServer = () => ({ id: null, failure: { type: 'overQuota' } })
    const outcome = await importContacts(ACC, [person('', { fullName: 'Grace' })], 'ab')
    expect(outcome).toEqual({ created: 0, refused: [{ name: 'Grace', reason: 'overQuota' }] })
  })
})

describe('groups', () => {
  it('adds only cards that have a uid, and says how many could not join', async () => {
    const group = { ...emptyGroup('ab', 'Team'), id: 'g', uid: 'urn:uuid:g' }
    const left = await addToGroup(ACC, group, [person('a'), person('b', { uid: '' })])

    expect(left).toBe(1)
    expect(enqueued).toMatchObject([
      { kind: 'contact.update', contact: { id: 'g', memberUids: ['urn:uuid:a'] } },
    ])
  })
})

describe('merging duplicates', () => {
  const setUp = async () => {
    const keep = person('keep', { given: 'Ada', emails: [{ value: 'a@x.org', label: null }] })
    const fold = person('fold', { given: 'Ada', phones: [{ value: '0301234567', label: null }] })
    const group = {
      ...emptyGroup('ab', 'Team'),
      id: 'g',
      uid: 'urn:uuid:g',
      memberUids: ['urn:uuid:fold'],
    }
    for (const c of [keep, fold, group]) await updateContact(ACC, c)
    enqueued.length = 0
    const undo = await mergeDuplicates(ACC, [keep, fold], [group])
    return { keep, fold, group, undo }
  }

  it('writes the merge through at once, groups pointed at the card that stays', async () => {
    // Held back, the old cards stayed on the server, and the next sync put the
    // folded one straight back into the list.
    await setUp()

    expect((await stored('keep'))?.phones).toEqual([{ value: '0301234567', label: null }])
    expect(await stored('fold')).toBeUndefined()
    expect((await stored('g'))?.memberUids).toEqual(['urn:uuid:keep'])
    expect(enqueued).toMatchObject([
      { kind: 'contact.update', contact: { id: 'keep' } },
      { kind: 'contact.update', contact: { id: 'g', memberUids: ['urn:uuid:keep'] } },
      { kind: 'contact.destroy', ids: ['fold'] },
    ])
  })

  it('undoes by writing the old state back, the folded card again under its own uid', async () => {
    const { keep, group, undo } = await setUp()
    enqueued.length = 0

    await undo()

    expect(await stored('keep')).toEqual(keep)
    expect(await stored('g')).toEqual(group)
    expect(createdOnServer).toMatchObject([{ uid: 'urn:uuid:fold', given: 'Ada' }])
    // The group names the uid again, and the re-created card carries it.
    expect((await stored('server-id'))?.uid).toBe('urn:uuid:fold')
  })
})

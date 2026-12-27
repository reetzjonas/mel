import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Contact } from '../domain/contact'
import type { EmailHeader } from '../domain/email'
import type { Mailbox } from '../domain/mailbox'
import type { Submission } from '../domain/submission'
import {
  CannotCalculateChanges,
  type CalendarProvider,
  type ContactsProvider,
  type MailProvider,
  type SyncPage,
} from '../providers/types'
import { db } from '../storage/db'
import { openEnvelope } from '../storage/envelope'

const ACCOUNT = 'account-1'

const header = (id: string, over: Partial<EmailHeader> = {}): EmailHeader =>
  ({
    id,
    threadId: `t-${id}`,
    mailboxIds: { inbox: true },
    keywords: {},
    from: [],
    to: [],
    cc: [],
    bcc: [],
    subject: id,
    preview: '',
    receivedAt: '2026-09-09T10:00:00Z',
    hasAttachment: false,
    attachments: [],
    ...over,
  }) as unknown as EmailHeader

const mailbox = (id: string, name = id): Mailbox =>
  ({
    id,
    name,
    role: null,
    parentId: null,
    sortOrder: 0,
    totalEmails: 0,
    unreadEmails: 0,
    mayAddItems: true,
    mayRename: true,
    mayDelete: true,
    mayCreateChild: true,
  }) as unknown as Mailbox

const page = <T>(over: Partial<SyncPage<T>> = {}): SyncPage<T> => ({
  created: [],
  updated: [],
  destroyedIds: [],
  newState: 'state-1',
  hasMore: false,
  ...over,
})

/** The providers the engine talks to; each test supplies the parts it needs. */
let mail: Partial<MailProvider> | null
let contacts: Partial<ContactsProvider> | null
let calendars: Partial<CalendarProvider> | null
let capabilities: { submission: boolean } = { submission: false }

vi.mock('./connections', () => ({
  connectionFor: () => Promise.resolve({ mail, contacts, calendars, capabilities }),
}))

const storedState = async (collection: string) =>
  (await db.syncState.get([ACCOUNT, collection]))?.state

const storedEmailIds = async () =>
  (await db.emails.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id).sort()

describe('delta sync', () => {
  beforeAll(() => {
    // syncAccount takes a Web Lock so two tabs cannot sync at once; jsdom has
    // no navigator.locks, so the body runs directly.
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: (_name: string, fn: () => Promise<void>) => fn() },
    })
  })

  beforeEach(async () => {
    contacts = null
    calendars = null
    await db.emails.where('accountId').equals(ACCOUNT).delete()
    await db.mailboxes.where('accountId').equals(ACCOUNT).delete()
    await db.syncState.where('accountId').equals(ACCOUNT).delete()
  })

  it('applies a page of changes and remembers where it got to', async () => {
    // The stored state is what makes the next sync a delta rather than a
    // whole mailbox: losing it costs a full refetch of every message.
    await db.syncState.put({ accountId: ACCOUNT, collection: 'Email', state: 'old', updatedAt: 0 })
    await db.emails.bulkPut([
      {
        accountId: ACCOUNT,
        id: 'gone',
        threadId: 't',
        receivedAt: 0,
        mailboxIds: ['inbox'],
        mailboxDates: [],
        unread: 0,
        flagged: 0,
        payload: { plain: header('gone') },
      },
    ] as never)
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>({ newState: 'm1' })),
      syncEmailHeaders: () =>
        Promise.resolve(
          page<EmailHeader>({ created: [header('new')], destroyedIds: ['gone'], newState: 'e2' }),
        ),
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(await storedEmailIds()).toEqual(['new'])
    expect(await storedState('Email')).toBe('e2')
  })

  it('keeps asking while the server says there is more', async () => {
    const pages = [
      page<EmailHeader>({ created: [header('a')], newState: 'e1', hasMore: true }),
      page<EmailHeader>({ created: [header('b')], newState: 'e2', hasMore: false }),
    ]
    const seen: string[] = []
    await db.syncState.put({ accountId: ACCOUNT, collection: 'Email', state: 'old', updatedAt: 0 })
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>({ newState: 'm1' })),
      syncEmailHeaders: (since) => {
        seen.push(since)
        return Promise.resolve(pages.shift()!)
      },
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    // The second request carries the state the first one returned, or the
    // same page would come back for ever.
    expect(seen).toEqual(['old', 'e1'])
    expect(await storedEmailIds()).toEqual(['a', 'b'])
  })

  it('refetches everything when the server has forgotten the state', async () => {
    /*
     * A server may drop the state it once handed out (Stalwart does after a
     * while). A delta sync cannot recover from that — the server never
     * "changed" the rows we are missing — so the only correct answer is to
     * fetch the whole mailbox again and prune what is no longer there.
     */
    await db.syncState.put({
      accountId: ACCOUNT,
      collection: 'Email',
      state: 'stale',
      updatedAt: 0,
    })
    await db.emails.bulkPut([
      {
        accountId: ACCOUNT,
        id: 'ancient',
        threadId: 't',
        receivedAt: 0,
        mailboxIds: ['inbox'],
        mailboxDates: [],
        unread: 0,
        flagged: 0,
        payload: { plain: header('ancient') },
      },
    ] as never)
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>({ newState: 'm1' })),
      syncEmailHeaders: () => Promise.reject(new CannotCalculateChanges()),
      listAllEmailHeaders: async (onPage) => {
        await onPage({ headers: [header('fresh')], state: 'e9', total: 1 })
        return 'e9'
      },
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    // The row the server no longer has is gone, not left behind for ever.
    expect(await storedEmailIds()).toEqual(['fresh'])
    expect(await storedState('Email')).toBe('e9')
  })

  it('drops mailboxes the server no longer has on a full fetch', async () => {
    // Only a full fetch can tell: a delta names what changed, so a folder
    // deleted while we were away is never mentioned again.
    await db.mailboxes.bulkPut([
      {
        accountId: ACCOUNT,
        id: 'deleted-elsewhere',
        parentId: null,
        role: null,
        sortOrder: 0,
        payload: { plain: mailbox('deleted-elsewhere') },
      },
    ] as never)
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>({ created: [mailbox('inbox')] })),
      syncEmailHeaders: () => Promise.resolve(page<EmailHeader>()),
      listAllEmailHeaders: async () => 'e1',
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    const ids = (await db.mailboxes.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id)
    expect(ids).toEqual(['inbox'])
  })

  it('stores what it fetched, not merely that it fetched', async () => {
    mail = {
      syncMailboxes: () =>
        Promise.resolve(page<Mailbox>({ created: [mailbox('box-1', 'Rechnungen')] })),
      syncEmailHeaders: () => Promise.resolve(page<EmailHeader>()),
      listAllEmailHeaders: async () => 'e1',
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    const row = await db.mailboxes.get([ACCOUNT, 'box-1'])
    expect(openEnvelope(row!.payload).name).toBe('Rechnungen')
  })

  it('announces the first full fetch before it asks, and clears it however it ends', async () => {
    /*
     * The first request is the longest wait of the lot on a large mailbox, and
     * it is exactly the stretch where the list would otherwise still say "No
     * messages" — a wrong answer, not a slow one. Reporting only after the
     * first page arrives leaves that window uncovered.
     */
    const { getFullSyncProgress } = await import('./progress')
    const seenBeforeFirstPage: unknown[] = []
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>()),
      listAllEmailHeaders: async (onPage) => {
        seenBeforeFirstPage.push(getFullSyncProgress(ACCOUNT))
        await onPage({ headers: [header('a')], state: 'e1', total: 10 })
        return 'e1'
      },
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(seenBeforeFirstPage).toEqual([{ done: 0, total: null }])
    // And nothing is left standing afterwards, or the bar claims a fetch is
    // still running.
    expect(getFullSyncProgress(ACCOUNT)).toBeNull()

    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>()),
      listAllEmailHeaders: () => Promise.reject(new Error('connection lost')),
    }
    await db.syncState.where('accountId').equals(ACCOUNT).delete()
    await expect(syncAccount(ACCOUNT)).rejects.toThrow('connection lost')
    expect(getFullSyncProgress(ACCOUNT)).toBeNull()
  })

  it('refetches the folder list too when the server forgot its state', async () => {
    // Same failure as for email, and the same answer — but the mailbox path
    // has its own copy of it, so it needs its own proof.
    await db.syncState.put({
      accountId: ACCOUNT,
      collection: 'Mailbox',
      state: 'stale',
      updatedAt: 0,
    })
    await db.mailboxes.put({
      accountId: ACCOUNT,
      id: 'ancient',
      parentId: null,
      role: null,
      sortOrder: 0,
      payload: { plain: mailbox('ancient') },
    } as never)
    let asked = 0
    mail = {
      syncMailboxes: (since) => {
        asked += 1
        return since
          ? Promise.reject(new CannotCalculateChanges())
          : Promise.resolve(page<Mailbox>({ created: [mailbox('fresh')], newState: 'm9' }))
      },
      syncEmailHeaders: () => Promise.resolve(page<EmailHeader>()),
      listAllEmailHeaders: async () => 'e1',
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(asked).toBe(2)
    const ids = (await db.mailboxes.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id)
    expect(ids).toEqual(['fresh'])
  })
})

/** A contact with only the fields the engine reads. */
const contact = (id: string, fullName: string, addressBookIds = { ab: true as const }) =>
  ({
    id,
    fullName,
    given: '',
    surname: '',
    organization: '',
    emails: [],
    addressBookIds,
  }) as never

describe('syncing contacts and calendars', () => {
  beforeEach(async () => {
    mail = null
    contacts = null
    calendars = null
    for (const table of [db.addressBooks, db.contacts, db.calendars, db.events, db.syncState]) {
      await table.where('accountId').equals(ACCOUNT).delete()
    }
  })

  it('refetches every card when the cached ones predate a field mel now keeps', async () => {
    /*
     * The bug this exists for: delta sync only rewrites a row the *server*
     * calls changed, so adding `birthday` to the mapper reached rows already
     * on disk — never. A device signed in before that release showed no
     * birthdays in the calendar while a newer one, on the same account,
     * showed them all, and the only cure anyone found was signing out.
     */
    await db.syncState.put({
      accountId: ACCOUNT,
      collection: 'ContactCard',
      state: 'cursor-from-an-older-mel',
      updatedAt: 0,
    })
    const asked: Array<string | undefined> = []
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts: (since?: string) => {
        asked.push(since)
        return Promise.resolve(page({ created: [contact('c1', 'Ada')], newState: 'card-2' }))
      },
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    // Asked for everything, not for what changed since a cursor that cannot
    // carry the missing field.
    expect(asked).toEqual([undefined])
    // And the new cursor records the shape, so this happens once and not on
    // every sync from here on.
    expect((await db.syncState.get([ACCOUNT, 'ContactCard']))!.modelVersion).toBe(2)
  })

  it('resumes from the cursor once the cached cards are the current shape', async () => {
    await db.syncState.put({
      accountId: ACCOUNT,
      collection: 'ContactCard',
      state: 'card-1',
      modelVersion: 2,
      updatedAt: 0,
    })
    const asked: Array<string | undefined> = []
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts: (since?: string) => {
        asked.push(since)
        return Promise.resolve(page({ newState: 'card-2' }))
      },
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(asked).toEqual(['card-1'])
  })

  it('gives each collection its own cursor', async () => {
    /*
     * Address books and cards are separate JMAP collections with separate
     * states. Storing them under one key would feed a card state back as a
     * book state, and the server would reject or, worse, answer it.
     */
    contacts = {
      syncAddressBooks: () =>
        Promise.resolve(
          page({ created: [{ id: 'ab', name: 'Personal' } as never], newState: 'ab-1' }),
        ),
      syncContacts: () =>
        Promise.resolve(page({ created: [contact('c1', 'Ada')], newState: 'card-1' })),
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(await storedState('AddressBook')).toBe('ab-1')
    expect(await storedState('ContactCard')).toBe('card-1')
  })

  it('derives the sort key the list orders by, rather than storing only the card', async () => {
    // The contacts list reads this index column; a card whose key never got
    // written sorts to the front of the list under an empty letter heading.
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts: () =>
        Promise.resolve(page({ created: [contact('c1', 'Ada Lovelace')], newState: 's' })),
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect((await db.contacts.get([ACCOUNT, 'c1']))!.sortKey).toBe('ada lovelace')
  })

  it('prunes cards the server no longer has on a full fetch', async () => {
    // A delta only names what changed, so a card deleted on another device
    // while this one was away is never mentioned again.
    await db.contacts.put({
      accountId: ACCOUNT,
      id: 'deleted-elsewhere',
      addressBookIds: ['ab'],
      sortKey: 'x',
      payload: { plain: contact('deleted-elsewhere', 'X') },
    } as never)
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts: () => Promise.resolve(page({ created: [contact('c1', 'Ada')], newState: 's' })),
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    const ids = (await db.contacts.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id)
    expect(ids).toEqual(['c1'])
  })

  it('wipes and refetches when the server has forgotten the contact state', async () => {
    /*
     * Keeping the local rows and refetching over them would leave anything
     * deleted in the meantime behind for ever: the full page that follows
     * cannot name what it does not know about.
     */
    await db.syncState.put({
      accountId: ACCOUNT,
      collection: 'ContactCard',
      state: 'stale',
      updatedAt: 0,
    })
    await db.contacts.put({
      accountId: ACCOUNT,
      id: 'ancient',
      addressBookIds: ['ab'],
      sortKey: 'x',
      payload: { plain: contact('ancient', 'X') },
    } as never)
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts: (since) =>
        since
          ? Promise.reject(new CannotCalculateChanges())
          : Promise.resolve(page({ created: [contact('c1', 'Ada')], newState: 'fresh' })),
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    const ids = (await db.contacts.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id)
    expect(ids).toEqual(['c1'])
    expect(await storedState('ContactCard')).toBe('fresh')
  })

  it('keeps asking a collection while the server says there is more', async () => {
    const pages = [
      page({ created: [contact('a', 'A')], newState: 's1', hasMore: true }),
      page({ created: [contact('b', 'B')], newState: 's2', hasMore: false }),
    ]
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts: () => Promise.resolve(pages.shift()!),
    }

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    const ids = (await db.contacts.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id)
    expect(ids.sort()).toEqual(['a', 'b'])
  })

  it('keeps an event’s calendars as an index column, not only inside the payload', async () => {
    // The month view queries by calendar to honour the visibility toggles; it
    // never opens a payload to decide what to draw.
    calendars = {
      syncCalendars: () => Promise.resolve(page({ created: [{ id: 'cal' }], newState: 'c1' })),
      syncEvents: () =>
        Promise.resolve(
          page({ created: [{ id: 'e1', calendarIds: { cal: true } }], newState: 'e1' }),
        ),
      syncEventNotifications: () => Promise.resolve(page()),
    } as never

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect((await db.events.get([ACCOUNT, 'e1']))!.calendarIds).toEqual(['cal'])
  })

  it('mirrors event notifications into their own table, with a cursor of their own', async () => {
    calendars = {
      syncCalendars: () => Promise.resolve(page({ newState: 'c1' })),
      syncEvents: () => Promise.resolve(page({ newState: 'e1' })),
      syncEventNotifications: () =>
        Promise.resolve(page({ created: [{ id: 'n1', kind: 'accepted' }], newState: 'n1' })),
    } as never

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(
      (await db.eventNotifications.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id),
    ).toEqual(['n1'])
    expect(await storedState('CalendarEventNotification')).toBe('n1')
  })

  it('skips a collection the server does not offer', async () => {
    // A server without contacts must not fail the whole sync — mail still has
    // to arrive.
    const { syncAccount } = await import('./engine')

    await expect(syncAccount(ACCOUNT)).resolves.toBeUndefined()
    expect(await db.syncState.where('accountId').equals(ACCOUNT).count()).toBe(0)
  })
})

describe('a change that is still waiting to be sent', () => {
  const MINE = contact('c1', 'Mine')
  const THEIRS = contact('c1', 'Theirs')
  let asked: string[][]
  let onServer: Contact[]

  const store = (c: Contact) =>
    db.contacts.put({
      accountId: ACCOUNT,
      id: c.id,
      addressBookIds: ['ab'],
      sortKey: 'x',
      payload: { plain: c },
    })
  const queue = (action: object, status: 'pending' | 'inflight' | 'failed' = 'pending') =>
    db.outbox.add({
      accountId: ACCOUNT,
      kind: (action as { kind: string }).kind,
      status,
      attempts: 0,
      notBefore: 0,
      payload: { plain: action },
    })
  const names = async () =>
    (await db.contacts.where('accountId').equals(ACCOUNT).toArray()).map(
      (r) => openEnvelope(r.payload).fullName,
    )
  const delta = (over: Partial<SyncPage<Contact>>) => () => Promise.resolve(page<Contact>(over))
  const sync = async (syncContacts: ContactsProvider['syncContacts']) => {
    contacts = {
      syncAddressBooks: () => Promise.resolve(page()),
      syncContacts,
      getContacts: (ids) => {
        asked.push(ids)
        return Promise.resolve(onServer.filter((c) => ids.includes(c.id)))
      },
    }
    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)
  }

  beforeEach(async () => {
    mail = null
    calendars = null
    asked = []
    onServer = [THEIRS]
    for (const table of [db.contacts, db.emails, db.syncState, db.outbox])
      await table.where('accountId').equals(ACCOUNT).delete()
    await db.syncState.put({
      accountId: ACCOUNT,
      collection: 'ContactCard',
      state: 'old',
      modelVersion: 2,
      updatedAt: 0,
    })
  })

  it.each(['pending', 'inflight'] as const)(
    'is not overwritten while %s, and the skipped version is fetched afterwards',
    async (status) => {
      await store(MINE)
      const seq = await queue({ kind: 'contact.update', contact: MINE }, status)

      await sync(delta({ updated: [THEIRS], newState: 'new' }))
      expect(await names()).toEqual(['Mine'])
      expect(await storedState('ContactCard')).toBe('new')
      expect(asked).toEqual([])

      // The cursor is past the change by now, so the delta has nothing to say.
      await db.outbox.delete(seq)
      await sync(delta({ newState: 'new' }))
      expect(asked).toEqual([['c1']])
      expect(await names()).toEqual(['Theirs'])

      await sync(delta({ newState: 'new' }))
      expect(asked).toHaveLength(1)
    },
  )

  it('does not bring back a deleted row', async () => {
    const seq = await queue({ kind: 'contact.destroy', ids: ['c1'] })

    await sync(delta({ updated: [THEIRS] }))
    expect(await names()).toEqual([])

    await db.outbox.delete(seq)
    onServer = []
    await sync(delta({ destroyedIds: ['c1'] }))
    expect(await names()).toEqual([])
  })

  it('does not lose an edited row the server has deleted until the edit is through', async () => {
    await store(MINE)
    const seq = await queue({ kind: 'contact.update', contact: MINE })
    onServer = []

    await sync(delta({ destroyedIds: ['c1'] }))
    expect(await names()).toEqual(['Mine'])

    await db.outbox.delete(seq)
    await sync(delta({}))
    expect(await names()).toEqual([])
  })

  it('distrusts an answer that was on its way while the change went out', async () => {
    await store(MINE)
    const seq = await queue({ kind: 'contact.update', contact: MINE })
    onServer = [MINE]

    await sync(async () => {
      await db.outbox.delete(seq)
      return page({ updated: [THEIRS] })
    })

    expect(await names()).toEqual(['Mine'])
    expect(asked).toEqual([['c1']])
  })

  it('no longer counts once it was given up on', async () => {
    await store(MINE)
    await queue({ kind: 'contact.update', contact: MINE }, 'failed')

    await sync(delta({ updated: [THEIRS] }))

    expect(await names()).toEqual(['Theirs'])
  })

  it('survives a full fetch, a card made offline included', async () => {
    const offline = contact('local-1', 'Offline')
    await store(MINE)
    await store(offline)
    await queue({ kind: 'contact.update', contact: MINE })
    await queue({ kind: 'contact.create', contact: offline, tempId: 'local-1' })

    await sync((since) =>
      since
        ? Promise.reject(new CannotCalculateChanges())
        : Promise.resolve(page({ created: [THEIRS, contact('c2', 'Other')] })),
    )

    expect((await names()).sort()).toEqual(['Mine', 'Offline', 'Other'])
  })

  it('holds back a message the same way', async () => {
    const { toEmailRow } = await import('../storage/emailRow')
    await db.emails.put(toEmailRow(ACCOUNT, header('m1', { subject: 'mine' })))
    const seq = await queue({ kind: 'email.update', updates: { m1: { 'keywords/$seen': true } } })
    const subject = async () =>
      openEnvelope((await db.emails.get([ACCOUNT, 'm1']))!.payload).subject
    await db.syncState.put({ accountId: ACCOUNT, collection: 'Email', state: 'e', updatedAt: 0 })
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>()),
      syncEmailHeaders: () => Promise.resolve(page({ updated: [header('m1')] })),
      getEmailHeaders: () => Promise.resolve([header('m1', { subject: 'fresh' })]),
    }

    await sync(delta({}))
    expect(await subject()).toBe('mine')

    await db.outbox.delete(seq)
    mail.syncEmailHeaders = () => Promise.resolve(page())
    await sync(delta({}))
    expect(await subject()).toBe('fresh')
  })
})

describe('one sync at a time', () => {
  beforeEach(async () => {
    mail = null
    contacts = null
    calendars = null
    await db.syncState.where('accountId').equals(ACCOUNT).delete()
  })

  it('gives callers who arrive during a pass one shared pass after it', async () => {
    /*
     * Push, the poll timer and a manual refresh can all fire at once. A pass
     * per caller would duplicate every request and race each other's writes,
     * which is what the request storm on first login was — so a burst is two
     * passes at most. Two, not one: the pass already running has read some
     * collections before whatever the latecomers are here for, and would hand
     * them the state from before it.
     */
    let started = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    contacts = {
      syncAddressBooks: async () => {
        started += 1
        if (started === 1) await gate
        return page()
      },
      syncContacts: () => Promise.resolve(page()),
    }

    const { syncAccount, syncSettled } = await import('./engine')
    const first = syncAccount(ACCOUNT)
    const second = syncAccount(ACCOUNT)
    const third = syncAccount(ACCOUNT)

    expect(second).not.toBe(first)
    expect(third).toBe(second)
    release()
    await Promise.all([first, second, third])
    expect(started).toBe(2)

    // And once it is over, there is nothing left to wait for.
    await expect(syncSettled(ACCOUNT)).resolves.toBeUndefined()
  })

  it('lets sign-out wait for the follow-up pass as well as the running one', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    let started = 0
    contacts = {
      syncAddressBooks: async () => {
        started += 1
        if (started === 1) await gate
        return page()
      },
      syncContacts: () => Promise.resolve(page()),
    }

    const { syncAccount, syncSettled } = await import('./engine')
    void syncAccount(ACCOUNT)
    void syncAccount(ACCOUNT)
    let settled = false
    void syncSettled(ACCOUNT).then(() => (settled = true))
    release()
    await vi.waitFor(() => expect(settled).toBe(true))

    // Not while the second pass was still to come.
    expect(started).toBe(2)
  })

  it('lets a caller wait out a pass that fails, rather than adopting its error', async () => {
    /*
     * Sign-out awaits this before wiping the tables. If a failing sync threw
     * here, the wipe would be skipped and the previous user's mail would stay
     * on the device.
     */
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    contacts = {
      syncAddressBooks: async () => {
        await gate
        throw new Error('connection lost')
      },
      syncContacts: () => Promise.resolve(page()),
    }

    const { syncAccount, syncSettled } = await import('./engine')
    const running = syncAccount(ACCOUNT)
    running.catch(() => {})
    const settled = syncSettled(ACCOUNT)
    release()

    await expect(settled).resolves.toBeUndefined()
    await expect(running).rejects.toThrow('connection lost')
  })
})

describe('what became of sent mail', () => {
  const DAY = 24 * 60 * 60 * 1000
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const submission = (
    id: string,
    delivered: Submission['recipients'][number]['delivered'],
    sendAt: string,
  ) =>
    ({
      id,
      emailId: `e-${id}`,
      sendAt,
      undoStatus: 'final',
      recipients: [{ email: 'bob@example.com', delivered, smtpReply: '' }],
    }) satisfies Submission
  const storedIds = async () =>
    (await db.submissions.where('accountId').equals(ACCOUNT).toArray()).map((r) => r.id).sort()

  beforeEach(async () => {
    contacts = null
    calendars = null
    capabilities = { submission: true }
    await db.submissions.where('accountId').equals(ACCOUNT).delete()
    await db.syncState.delete([ACCOUNT, 'EmailSubmission'])
    await db.syncState.put({ accountId: ACCOUNT, collection: 'Mailbox', state: 'm', updatedAt: 0 })
    await db.syncState.put({ accountId: ACCOUNT, collection: 'Email', state: 'e', updatedAt: 0 })
  })

  const withSubmissions = (list: Submission[] | null) => {
    const asked: string[] = []
    mail = {
      syncMailboxes: () => Promise.resolve(page<Mailbox>()),
      syncEmailHeaders: () => Promise.resolve(page<EmailHeader>()),
      recentSubmissions: (after) => {
        asked.push(after)
        return Promise.resolve(list)
      },
    }
    return asked
  }

  it('reads the last week again on every pass and keeps it by message', async () => {
    const asked = withSubmissions([submission('s1', 'no', iso(Date.now()))])
    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    const row = await db.submissions.get([ACCOUNT, 's1'])
    expect(row?.emailId).toBe('e-s1')
    expect(openEnvelope(row!.payload).recipients[0]?.delivered).toBe('no')
    // A week back, in the form Stalwart compares against.
    expect(Date.now() - Date.parse(asked[0]!)).toBeGreaterThan(7 * DAY - 60_000)
    expect(asked[0]).toMatch(/:\d\dZ$/)
  })

  it('keeps an old failure but lets an old success and a vanished recent one go', async () => {
    const old = iso(Date.now() - 30 * DAY)
    for (const s of [
      submission('old-failed', 'no', old),
      submission('old-fine', 'unknown', old),
      submission('recent-gone', 'no', iso(Date.now() - DAY)),
    ])
      await db.submissions.put({
        accountId: ACCOUNT,
        id: s.id,
        emailId: s.emailId,
        payload: { plain: s },
      })
    withSubmissions([submission('new', 'unknown', iso(Date.now()))])

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(await storedIds()).toEqual(['new', 'old-failed'])
  })

  it('leaves what it has when the server cannot say', async () => {
    const s = submission('kept', 'no', iso(Date.now()))
    await db.submissions.put({
      accountId: ACCOUNT,
      id: s.id,
      emailId: s.emailId,
      payload: { plain: s },
    })
    withSubmissions(null)

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(await storedIds()).toEqual(['kept'])
  })

  const announced = async (run: () => Promise<void>) => {
    const { onNewDeliveryFailures } = await import('./deliveryEvents')
    const heard: string[][] = []
    const stop = onNewDeliveryFailures((_, subs) => heard.push(subs.map((s) => s.id)))
    try {
      await run()
    } finally {
      stop()
    }
    return heard
  }
  const seenOf = async (id: string) => (await db.submissions.get([ACCOUNT, id]))?.seen

  it('announces a refusal it had not stored as one, once', async () => {
    const { syncAccount } = await import('./engine')
    const now = iso(Date.now())
    withSubmissions([submission('queued', 'unknown', now)])
    // The first pass only sets the baseline.
    expect(await announced(() => syncAccount(ACCOUNT))).toEqual([])

    withSubmissions([submission('queued', 'no', now), submission('refused', 'no', now)])
    expect(await announced(() => syncAccount(ACCOUNT))).toEqual([['queued', 'refused']])
    expect(await seenOf('refused')).toBe(0)

    // Still refused on the next pass: already said.
    expect(await announced(() => syncAccount(ACCOUNT))).toEqual([])
  })

  it('starts last week’s refusals out as seen on a first pass, without a word', async () => {
    withSubmissions([submission('old', 'no', iso(Date.now() - 2 * DAY))])
    const { syncAccount } = await import('./engine')
    expect(await announced(() => syncAccount(ACCOUNT))).toEqual([])
    expect(await seenOf('old')).toBe(1)
  })

  it('keeps a refusal marked as seen when the next pass rewrites it', async () => {
    const s = submission('s', 'no', iso(Date.now()))
    withSubmissions([s])
    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)
    await db.submissions.update([ACCOUNT, 's'], { seen: 0 })
    await syncAccount(ACCOUNT)
    expect(await seenOf('s')).toBe(0)
    await db.submissions.update([ACCOUNT, 's'], { seen: 1 })
    await syncAccount(ACCOUNT)
    expect(await seenOf('s')).toBe(1)
  })

  it('lets a refusal go once it was looked at and is over a month old', async () => {
    const put = (s: Submission, seen: 0 | 1) =>
      db.submissions.put({
        accountId: ACCOUNT,
        id: s.id,
        emailId: s.emailId,
        seen,
        payload: { plain: s },
      })
    await put(submission('seen-long-ago', 'no', iso(Date.now() - 40 * DAY)), 1)
    await put(submission('seen-lately', 'no', iso(Date.now() - 20 * DAY)), 1)
    await put(submission('never-seen', 'no', iso(Date.now() - 40 * DAY)), 0)
    withSubmissions([])

    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)

    expect(await storedIds()).toEqual(['never-seen', 'seen-lately'])
  })

  it('does not ask a server that cannot send', async () => {
    capabilities = { submission: false }
    const asked = withSubmissions([])
    const { syncAccount } = await import('./engine')
    await syncAccount(ACCOUNT)
    expect(asked).toEqual([])
  })
})

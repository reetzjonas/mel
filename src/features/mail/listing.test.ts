import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EmailHeader, MailFilter } from '../../domain/email'
import { db } from '../../storage/db'
import { toEmailRow } from '../../storage/emailRow'
import { sealPlain } from '../../storage/envelope'
import { openMailboxListing, type MailboxListing, type MailboxSnapshot } from './listing'

function row(n: number, overrides: Partial<EmailHeader> = {}, account = 'a') {
  return toEmailRow(account, {
    id: `m${n}`,
    threadId: `t${n}`,
    mailboxIds: { inbox: true },
    keywords: { $seen: true },
    from: [],
    to: [],
    cc: [],
    subject: '',
    receivedAt: new Date(n * 1000).toISOString(),
    sentAt: null,
    preview: '',
    hasAttachment: false,
    size: 0,
    ...overrides,
  })
}

beforeEach(async () => {
  await db.emails.clear()
  await db.mailboxes.clear()
})

const listings: MailboxListing[] = []
afterEach(() => {
  for (const listing of listings) listing.dispose()
  listings.length = 0
})

function open(mailbox = 'inbox', filter?: MailFilter, grouped = false) {
  const listing = openMailboxListing('a', mailbox, filter, grouped)
  listings.push(listing)
  return listing
}

function snapshot(listing: MailboxListing, after?: MailboxSnapshot): Promise<MailboxSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No listing update')), 2000)
    listing.subscribe((value) => {
      if (value === after) return
      clearTimeout(timer)
      resolve(value)
    })
  })
}

it('grows a 100-message window in date order without changing the mailbox total', async () => {
  await db.emails.bulkPut(Array.from({ length: 105 }, (_, i) => row(i)))
  const listing = open()
  const first = await snapshot(listing)
  expect(first.total).toBe(105)
  expect(first.emails).toHaveLength(100)
  expect(first.emails?.[0]?.id).toBe('m104')
  const next = snapshot(listing, first)
  listing.loadMore()
  const second = await next
  expect(second.total).toBe(105)
  expect(second.emails).toHaveLength(105)
  expect(second.emails?.[104]?.id).toBe('m0')
})

it('filters before paging even when all matches are beyond the first page', async () => {
  await db.emails.bulkPut([
    row(0, { keywords: {} }),
    row(1, { keywords: { $seen: true, $flagged: true } }),
    ...Array.from({ length: 100 }, (_, i) => row(i + 2)),
  ])
  const unread = await snapshot(open('inbox', 'unread'))
  const flagged = await snapshot(open('inbox', 'flagged'))
  expect(unread.emails?.map((m) => m.id)).toEqual(['m0'])
  expect(flagged.emails?.map((m) => m.id)).toEqual(['m1'])
})

it('orders conversations by the newest in-folder message, not a later sent reply', async () => {
  await db.emails.bulkPut([
    row(1),
    row(2),
    row(3, { threadId: 't1' }),
    row(4, { threadId: 't2', mailboxIds: { sent: true } }),
  ])
  const { conversations, total } = await snapshot(open('inbox', undefined, true))
  expect(total).toBe(2)
  expect(conversations?.map((c) => c.latest.id)).toEqual(['m3', 'm2'])
  expect(conversations?.[0]?.ids).toEqual(['m1', 'm3'])
  expect(conversations?.[1]?.messages.map((m) => m.id)).toEqual(['m2', 'm4'])
  expect(conversations?.[1]?.ids).toEqual(['m2'])
})

it('excludes trash and junk from conversations except in their own folder', async () => {
  for (const role of ['trash', 'junk'] as const) {
    const folder = { id: `mb-${role}`, role, parentId: null, sortOrder: 0 }
    await db.mailboxes.put({
      ...folder,
      accountId: 'a',
      payload: sealPlain({
        ...folder,
        name: role,
        totalEmails: 1,
        unreadEmails: 0,
        totalThreads: 1,
        unreadThreads: 0,
        mayRename: true,
        mayDelete: true,
        mayCreateChild: true,
        mayAddItems: true,
        mayRemoveItems: true,
        mayReadItems: true,
      }),
    })
  }
  await db.emails.bulkPut([
    row(1),
    row(2, { threadId: 't1', mailboxIds: { 'mb-trash': true } }),
    row(3, { threadId: 't1', mailboxIds: { 'mb-junk': true } }),
  ])
  async function messages(folder: string) {
    const { conversations } = await snapshot(open(folder, undefined, true))
    return conversations?.[0]?.messages.map((m) => m.id)
  }
  expect(await messages('inbox')).toEqual(['m1'])
  expect(await messages('mb-trash')).toEqual(['m1', 'm2'])
  expect(await messages('mb-junk')).toEqual(['m1', 'm3'])
})

it('keeps another account with the same mailbox id out of both orders', async () => {
  await db.emails.bulkPut([row(1), row(2, {}, 'b')])
  const flat = await snapshot(open())
  const grouped = await snapshot(open('inbox', undefined, true))
  // Even if materialisation skips the missing header, the index total must be right.
  expect(flat.total).toBe(1)
  expect(grouped.total).toBe(1)
  expect(flat.emails?.map((m) => m.id)).toEqual(['m1'])
  expect(grouped.conversations?.map((c) => c.threadId)).toEqual(['t1'])
})

it('notifies subscribers of a changed header and a deletion', async () => {
  await db.emails.put(row(1))
  const listing = open()
  const first = await snapshot(listing)
  expect(first.emails?.[0]?.keywords['$seen']).toBe(true)
  const changed = snapshot(listing, first)
  await db.emails.put(row(1, { keywords: {} }))
  const second = await changed
  expect(second.emails?.[0]?.keywords).toEqual({})
  const removed = snapshot(listing, second)
  await db.emails.delete(['a', 'm1'])
  expect((await removed).emails).toEqual([])
})

/** Have something happen once the first read has its ids and rows, before it is shown. */
function duringFirstRead(change: () => Promise<unknown>) {
  const read = db.emails.bulkGet.bind(db.emails)
  vi.spyOn(db.emails, 'bulkGet').mockImplementationOnce((async (keys: [string, string][]) => {
    const rows = await read(keys)
    await change()
    return rows
  }) as never)
}

const idsIn = (value: MailboxSnapshot) =>
  value.emails?.map((e) => e.id) ?? value.conversations?.map((c) => c.latest.id)

it.each([
  ['arriving', false, () => db.emails.put(row(3)), ['m3', 'm2', 'm1']],
  ['arriving', true, () => db.emails.put(row(3)), ['m3', 'm2', 'm1']],
  ['moved away', false, () => db.emails.put(row(2, { mailboxIds: { archive: true } })), ['m1']],
  ['moved away', true, () => db.emails.put(row(2, { mailboxIds: { archive: true } })), ['m1']],
  ['deleted', false, () => db.emails.delete(['a', 'm2']), ['m1']],
  ['deleted', true, () => db.emails.delete(['a', 'm2']), ['m1']],
])(
  'notices a message %s while the folder is first read (grouped: %s)',
  async (_, grouped, change, ids) => {
    await db.emails.bulkPut([row(1), row(2)])
    duringFirstRead(change)
    const listing = open('inbox', undefined, grouped)
    const first = await snapshot(listing)
    expect(idsIn(await snapshot(listing, first))).toEqual(ids)
  },
)

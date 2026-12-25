import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmailHeader } from '../domain/email'
import { snoozeKeyword, snoozedUntil } from '../domain/snooze'
import { db } from '../storage/db'
import { toEmailRow } from '../storage/emailRow'
import { openEnvelope, sealPlain } from '../storage/envelope'

const enqueued: Array<{ updates: Record<string, Record<string, unknown>> }> = []
vi.mock('../sync/outbox', () => ({
  enqueue: (_a: string, action: { updates: Record<string, Record<string, unknown>> }) => {
    enqueued.push(action)
    return Promise.resolve(1)
  },
}))
let created: { id: string } | null = { id: 'snoozed' }
const editMailbox = vi.fn(async (_e: unknown) => created)
vi.mock('../sync/connections', () => ({
  connectionFor: () => Promise.resolve({ mail: { editMailbox } }),
}))
vi.mock('../sync/engine', () => ({ syncAccount: () => Promise.resolve() }))

const { bulkMove } = await import('./mailActions')
const { snooze, unsnooze, wakeSnoozed } = await import('./snooze')

const ACC = 'acc'
const HOUR = 3_600_000
const NOW = Date.now()

const message = async (id: string, box: string, keywords: string[] = ['$seen']) =>
  db.emails.put(
    toEmailRow(ACC, {
      id,
      threadId: `t-${id}`,
      mailboxIds: { [box]: true },
      keywords: Object.fromEntries(keywords.map((k) => [k, true])),
      from: [],
      to: [],
      cc: [],
      subject: id,
      preview: '',
      receivedAt: '2026-01-01T00:00:00Z',
      sentAt: null,
      hasAttachment: false,
      size: 0,
    } as EmailHeader),
  )
const stored = async (id: string) => openEnvelope((await db.emails.get([ACC, id]))!.payload)
const folder = (id: string, role: string) =>
  db.mailboxes.put({
    accountId: ACC,
    id,
    role: role as never,
    parentId: null,
    sortOrder: 0,
    payload: sealPlain({ id, name: id, role, parentId: null } as never),
  })

beforeEach(async () => {
  enqueued.length = 0
  created = { id: 'snoozed' }
  editMailbox.mockClear()
  await db.emails.clear()
  await db.mailboxes.clear()
  await folder('inbox', 'inbox')
})

describe('snoozing', () => {
  it('moves the message to a folder made for it and notes the time, undone as a whole', async () => {
    await message('m', 'inbox')
    const undo = await snooze(ACC, ['m'], new Date(NOW + HOUR))

    expect(editMailbox).toHaveBeenCalledWith({
      create: { name: 'Snoozed', parentId: null, role: 'snoozed' },
    })
    const key = snoozeKeyword(NOW + HOUR)
    expect(enqueued[0]!.updates).toEqual({
      m: { mailboxIds: { snoozed: true }, [`keywords/${key}`]: true },
    })
    expect((await stored('m')).keywords).toEqual({ $seen: true, [key]: true })

    await undo!()
    expect(await stored('m')).toMatchObject({
      mailboxIds: { inbox: true },
      keywords: { $seen: true },
    })
    expect(snoozedUntil((await stored('m')).keywords)).toBeNull()
  })

  it('replaces the time of a message snoozed again', async () => {
    await message('m', 'snoozed', [snoozeKeyword(NOW + HOUR)])
    await folder('snoozed', 'snoozed')
    await snooze(ACC, ['m'], new Date(NOW + 2 * HOUR))
    expect(Object.keys((await stored('m')).keywords)).toEqual([snoozeKeyword(NOW + 2 * HOUR)])
  })

  it('says so when the server has no folder for it', async () => {
    created = null
    await message('m', 'inbox')
    await expect(snooze(ACC, ['m'], new Date(NOW + HOUR))).resolves.toBeNull()
    expect(enqueued).toEqual([])
  })
})

describe('taking a message out of Snoozed by hand', () => {
  it('drops the time ahead, and an undo brings it back so the message still wakes', async () => {
    const key = snoozeKeyword(NOW + HOUR)
    await message('m', 'snoozed', [key])
    const undo = await bulkMove(ACC, ['m'], 'archive')
    expect((await stored('m')).keywords).toEqual({})

    await undo()
    expect(await stored('m')).toMatchObject({
      mailboxIds: { snoozed: true },
      keywords: { [key]: true },
    })
  })

  it('keeps the time of one that has already come back', async () => {
    const key = snoozeKeyword(NOW - HOUR)
    await message('m', 'inbox', [key])
    await bulkMove(ACC, ['m'], 'archive')
    expect((await stored('m')).keywords).toEqual({ [key]: true })
  })

  it('files one brought back early under now', async () => {
    await message('m', 'snoozed', [snoozeKeyword(NOW + HOUR)])
    await unsnooze(ACC, ['m'])
    const { mailboxIds, keywords } = await stored('m')
    expect(mailboxIds).toEqual({ inbox: true })
    expect(snoozedUntil(keywords)! - NOW).toBeLessThan(HOUR)
  })
})

describe('waking', () => {
  beforeEach(() => folder('snoozed', 'snoozed'))

  it('brings back what is due as unread, on top, and names the next time', async () => {
    await message('due', 'snoozed', ['$seen', snoozeKeyword(NOW - HOUR)])
    await message('later', 'snoozed', [snoozeKeyword(NOW + 2 * HOUR)])
    await message('soon', 'snoozed', [snoozeKeyword(NOW + HOUR)])
    await message('by-hand', 'snoozed', ['$seen'])

    const next = await wakeSnoozed(ACC, NOW)

    expect(next).toBe(Math.floor((NOW + HOUR) / 1000) * 1000)
    expect(enqueued).toHaveLength(1)
    expect(enqueued[0]!.updates).toEqual({
      due: { mailboxIds: { inbox: true }, 'keywords/$seen': null },
    })
    const row = await db.emails.get([ACC, 'due'])
    expect(row).toMatchObject({ unread: 1, mailboxIds: ['inbox'] })
    // Filed under the time it came back, not the January it arrived in.
    expect(row!.receivedAt).toBe(Math.floor((NOW - HOUR) / 1000) * 1000)
  })

  it('has nothing to do without the folder', async () => {
    await db.mailboxes.clear()
    await expect(wakeSnoozed(ACC, NOW)).resolves.toBeNull()
  })
})

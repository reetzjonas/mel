import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportableEvent } from '../domain/calendar'
import { db } from '../storage/db'
import { sealPlain } from '../storage/envelope'

const uploadBlob = vi.fn(async (..._a: unknown[]) => ({ blobId: 'uploaded', size: 1 }))
const calendars = {
  parseEvents: vi.fn(async (_blobId: string) => [] as ImportableEvent[] | null),
  importEvents: vi.fn(async (items: ImportableEvent[], _calendarId: string) =>
    items.map(() => null as unknown),
  ),
}
let connection: unknown
vi.mock('../sync/connections', () => ({ connectionFor: () => Promise.resolve(connection) }))
vi.mock('../sync/engine', () => ({ syncAccount: () => Promise.resolve() }))

const { importEvents, readEvents } = await import('./eventImport')

const item = (uid: string) =>
  ({ event: { uid, title: uid }, raw: {} }) as unknown as ImportableEvent

beforeEach(async () => {
  vi.clearAllMocks()
  connection = { mail: { uploadBlob }, calendars }
  await db.events.clear()
})

describe('reading an .ics file', () => {
  it('uploads one from disk, and reads an attachment where it already is', async () => {
    await readEvents('acc', new File(['x'], 'a.ics'))
    expect(calendars.parseEvents).toHaveBeenLastCalledWith('uploaded')
    await readEvents('acc', 'attached')
    expect(calendars.parseEvents).toHaveBeenLastCalledWith('attached')
    expect(uploadBlob).toHaveBeenCalledTimes(1)
  })

  it('needs a server with calendars', async () => {
    connection = { mail: { uploadBlob }, calendars: null }
    await expect(readEvents('acc', 'b')).rejects.toThrow()
    await expect(importEvents('acc', [item('a')], 'cal')).rejects.toThrow()
  })
})

describe('importing the events', () => {
  it('leaves out what is in a calendar already, of this account only', async () => {
    const stored = (accountId: string, uid: string) =>
      db.events.put({ accountId, id: uid, calendarIds: [], payload: sealPlain({ uid } as never) })
    await stored('acc', 'known')
    await stored('other', 'new')

    const outcome = await importEvents('acc', [item('known'), item('new'), item('')], 'cal')

    expect(outcome).toEqual({ created: 2, known: 1, refused: [] })
    expect(calendars.importEvents.mock.calls[0]![0].map((i) => i.event.uid)).toEqual(['new', ''])
  })

  it('goes in batches and says which events the server refused', async () => {
    calendars.importEvents.mockImplementation(async (items) =>
      items.map((i) => (i.event.uid === 'e60' ? { type: 'overQuota', permanent: true } : null)),
    )
    const items = Array.from({ length: 70 }, (_, i) => item(`e${i}`))
    const outcome = await importEvents('acc', items, 'cal')
    expect(calendars.importEvents.mock.calls.map(([chunk]) => chunk.length)).toEqual([50, 20])
    expect(outcome).toEqual({
      created: 69,
      known: 0,
      refused: [{ title: 'e60', reason: 'overQuota' }],
    })
  })
})

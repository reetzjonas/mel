import { describe, expect, it } from 'vitest'
import { createJmapSharing, levelOf, rightsFor } from './sharing'
import type { Transport } from './client/transport'
import type { Invocation, JmapRequest } from './client/types/core'

type Answer = (args: Record<string, unknown>) => [string, Record<string, unknown>]

function serverAnswering(answers: Record<string, Answer>) {
  const sent: Invocation[] = []
  const transport = {
    request: (req: JmapRequest) => {
      sent.push(...req.methodCalls)
      const responses: Invocation[] = req.methodCalls.map(([name, args, callId]) => {
        const [replyName, reply] = answers[name]!(args)
        return [replyName, reply, callId]
      })
      return Promise.resolve({ methodResponses: responses, sessionState: 's' })
    },
  } as unknown as Transport
  return { provider: createJmapSharing(transport, 'acc', 'me'), sent }
}

const principals: Answer = (args) => [
  'Principal/get',
  {
    list: (args['ids'] as string[])
      .filter((id) => id === 'bob')
      .map((id) => ({ id, name: 'Bob', email: 'bob@example.test' })),
    notFound: [],
  },
]

describe('finding someone to share with', () => {
  it('looks the address up exactly and returns the person', async () => {
    const { provider, sent } = serverAnswering({
      'Principal/query': () => ['Principal/query', { ids: ['bob'] }],
      'Principal/get': principals,
    })
    expect(await provider.findPrincipal(' bob@example.test ')).toEqual({
      id: 'bob',
      name: 'Bob',
      email: 'bob@example.test',
    })
    expect(sent[0]![1]).toMatchObject({ filter: { email: 'bob@example.test' } })
  })

  it('says nobody has the address when the server finds no one', async () => {
    const { provider } = serverAnswering({
      'Principal/query': () => ['Principal/query', { ids: [] }],
    })
    expect(await provider.findPrincipal('nobody@example.test')).toBe('nobody')
  })

  it('recognises the account’s own address', async () => {
    const { provider } = serverAnswering({
      'Principal/query': () => ['Principal/query', { ids: ['me'] }],
    })
    expect(await provider.findPrincipal('me@example.test')).toBe('self')
  })

  // Stalwart's default answer until the admin allows directory queries.
  it('reports a closed directory rather than failing', async () => {
    const { provider } = serverAnswering({
      'Principal/query': () => ['error', { type: 'forbidden' }],
    })
    expect(await provider.findPrincipal('bob@example.test')).toBe('closed')
  })
})

describe('reading who something is shared with', () => {
  it('names each person and reads their rights as a level', async () => {
    const { provider } = serverAnswering({
      'Calendar/get': () => [
        'Calendar/get',
        {
          list: [
            {
              id: 'cal',
              myRights: { mayShare: true },
              shareWith: {
                bob: { mayReadItems: true, mayWriteOwn: true },
                ghost: { mayReadItems: true },
              },
            },
          ],
        },
      ],
      'Principal/get': principals,
    })
    expect(await provider.shares({ kind: 'calendar', id: 'cal' })).toEqual({
      mayShare: true,
      shares: [
        { principal: { id: 'bob', name: 'Bob', email: 'bob@example.test' }, level: 'write' },
        { principal: { id: 'ghost', name: '', email: '' }, level: 'read' },
      ],
    })
  })

  it('reads a collection nobody shares as an empty list', async () => {
    const { provider, sent } = serverAnswering({
      'AddressBook/get': () => [
        'AddressBook/get',
        { list: [{ id: 'book', shareWith: null, myRights: { mayShare: false } }] },
      ],
    })
    expect(await provider.shares({ kind: 'addressBook', id: 'book' })).toEqual({
      mayShare: false,
      shares: [],
    })
    expect(sent.map(([name]) => name)).toEqual(['AddressBook/get'])
  })

  it('returns null for a target that is gone', async () => {
    const { provider } = serverAnswering({
      'FileNode/get': () => ['FileNode/get', { list: [] }],
    })
    expect(await provider.shares({ kind: 'fileNode', id: 'x' })).toBeNull()
  })
})

describe('changing a share', () => {
  it('writes one person’s rights whole, leaving the others alone', async () => {
    const { provider, sent } = serverAnswering({
      'FileNode/set': () => ['FileNode/set', { updated: { dir: null } }],
    })
    expect(await provider.setShare({ kind: 'fileNode', id: 'dir' }, 'bob', 'write')).toBeNull()
    expect(sent[0]![1]).toEqual({
      accountId: 'acc',
      update: {
        dir: {
          'shareWith/bob': {
            mayRead: true,
            mayAddChildren: true,
            mayRename: true,
            mayModifyContent: true,
            mayDelete: true,
            mayShare: false,
          },
        },
      },
    })
  })

  it('takes access away with null', async () => {
    const { provider, sent } = serverAnswering({
      'Calendar/set': () => ['Calendar/set', { updated: { cal: null } }],
    })
    await provider.setShare({ kind: 'calendar', id: 'cal' }, 'bob', null)
    expect(sent[0]![1]).toMatchObject({ update: { cal: { 'shareWith/bob': null } } })
  })

  it('passes a refusal on', async () => {
    const { provider } = serverAnswering({
      'AddressBook/set': () => [
        'AddressBook/set',
        { notUpdated: { book: { type: 'forbidden', description: 'no' } } },
      ],
    })
    expect(
      await provider.setShare({ kind: 'addressBook', id: 'book' }, 'bob', 'read'),
    ).toMatchObject({ type: 'forbidden', description: 'no', permanent: true })
  })
})

describe('levels and rights', () => {
  it('grants every right of the levels up to the one chosen', () => {
    expect(rightsFor('addressBook', 'manage')).toEqual({
      mayRead: true,
      mayWrite: true,
      mayShare: true,
      mayDelete: true,
    })
    expect(rightsFor('calendar', 'read')).toMatchObject({
      mayReadItems: true,
      mayWriteAll: false,
      mayShare: false,
    })
  })

  // Another client's share rarely matches a level; showing a writer as a
  // reader would understate what they can do.
  it('reads partial rights as the higher level', () => {
    expect(levelOf('fileNode', { mayRead: true, mayRename: true })).toBe('write')
    expect(levelOf('calendar', { mayReadItems: true, mayShare: true })).toBe('manage')
    expect(levelOf('addressBook', { mayRead: true })).toBe('read')
  })

  it('round-trips every level', () => {
    for (const kind of ['calendar', 'addressBook', 'fileNode'] as const)
      for (const level of ['read', 'write', 'manage'] as const)
        expect(levelOf(kind, rightsFor(kind, level))).toBe(level)
  })
})

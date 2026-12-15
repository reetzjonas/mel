import { describe, expect, it } from 'vitest'
import type { Transport } from './client/transport'
import type { Invocation, JmapRequest } from './client/types/core'
import { createJmapServerEncryption } from './serverEncryption'

type Answer = (name: string, args: Record<string, unknown>) => Record<string, unknown>

function server(answer: Answer) {
  const calls: [string, Record<string, unknown>][] = []
  const transport = {
    request: (req: JmapRequest) => {
      const methodResponses: Invocation[] = req.methodCalls.map(([name, args, callId]) => {
        calls.push([name, args as Record<string, unknown>])
        return [
          name,
          { accountId: 'acc', ...answer(name, args as Record<string, unknown>) },
          callId,
        ] as Invocation
      })
      return Promise.resolve({ methodResponses, sessionState: 's' })
    },
  } as unknown as Transport
  return { provider: createJmapServerEncryption(transport, 'acc'), calls }
}

const settings = (encryptionAtRest: Record<string, unknown>) => ({
  list: [{ id: 'singleton', encryptionAtRest }],
  notFound: [],
})

describe('server-side encryption at rest', () => {
  it('reports off, and on with the key the server encrypts to', async () => {
    expect(await server(() => settings({ '@type': 'Disabled' })).provider.status()).toEqual({
      enabled: false,
    })

    const on = server((name) =>
      name === 'x:AccountSettings/get'
        ? settings({ '@type': 'Aes256', publicKey: 'k1' })
        : { list: [{ id: 'k1', key: 'ARMOR' }], notFound: [] },
    )
    expect(await on.provider.status()).toEqual({ enabled: true, publicKey: 'ARMOR' })
    expect(on.calls[1]).toEqual(['x:PublicKey/get', expect.objectContaining({ ids: ['k1'] })])
  })

  it('uploads the key and points the settings at it in one request, dropping the old key', async () => {
    const { provider, calls } = server((name) =>
      name === 'x:AccountSettings/get'
        ? settings({ '@type': 'Aes256', publicKey: 'old' })
        : name === 'x:PublicKey/set' && calls.some(([, a]) => 'create' in a)
          ? { created: { k: { id: 'new' } }, destroyed: ['old'] }
          : { updated: { singleton: null } },
    )
    await provider.enable('ARMOR', ['a@example.org'])
    const [, create, update, destroy] = calls
    expect(create).toEqual([
      'x:PublicKey/set',
      expect.objectContaining({
        create: {
          k: expect.objectContaining({ key: 'ARMOR', emailAddresses: { 'a@example.org': true } }),
        },
      }),
    ])
    expect(update![1]).toMatchObject({
      update: {
        singleton: {
          encryptionAtRest: { '@type': 'Aes256', publicKey: '#k', encryptOnAppend: false },
        },
      },
    })
    expect(destroy).toEqual(['x:PublicKey/set', expect.objectContaining({ destroy: ['old'] })])
  })

  it('throws when the server refuses the key', async () => {
    const { provider } = server((name) =>
      name === 'x:AccountSettings/get'
        ? settings({ '@type': 'Disabled' })
        : name === 'x:PublicKey/set'
          ? { notCreated: { k: { type: 'invalidProperties', description: 'bad key' } } }
          : { updated: { singleton: null } },
    )
    await expect(provider.enable('junk', [])).rejects.toThrow(/invalidProperties/)
  })

  it('enables encryption when Stalwart derives key addresses and requires Enabled', async () => {
    let active = false
    const { provider } = server((name, args) => {
      switch (name) {
        case 'x:AccountSettings/get':
          return settings(
            active ? { '@type': 'Enabled', publicKey: 'key' } : { '@type': 'Disabled' },
          )
        case 'x:PublicKey/get':
          return { list: [{ id: 'key', key: 'ARMOR' }], notFound: [] }
        case 'x:PublicKey/set': {
          const create = args['create'] as { k: Record<string, unknown> }
          return 'emailAddresses' in create.k
            ? { notCreated: { k: { type: 'invalidPatch', properties: ['emailAddresses'] } } }
            : { created: { k: { id: 'key' } } }
        }
        case 'x:AccountSettings/set': {
          const update = args['update'] as {
            singleton: { encryptionAtRest: Record<string, unknown> }
          }
          const config = update.singleton.encryptionAtRest
          if (config['@type'] !== 'Enabled' || config['publicKey'] !== '#k') {
            return { notUpdated: { singleton: { type: 'invalidPatch' } } }
          }
          active = true
          return { updated: { singleton: null } }
        }
        default:
          throw new Error(`Unexpected method: ${name}`)
      }
    })

    await provider.enable('ARMOR', ['a@example.org'])
    expect(await provider.status()).toEqual({ enabled: true, publicKey: 'ARMOR' })
  })

  it('unlinks the key before destroying it when turned off', async () => {
    const { provider, calls } = server((name) =>
      name === 'x:AccountSettings/get'
        ? settings({ '@type': 'Aes256', publicKey: 'k1' })
        : name === 'x:PublicKey/set'
          ? { destroyed: ['k1'] }
          : { updated: { singleton: null } },
    )
    await provider.disable()
    expect(calls.slice(1).map(([name, args]) => [name, args['update'] ?? args['destroy']])).toEqual(
      [
        ['x:AccountSettings/set', { singleton: { encryptionAtRest: { '@type': 'Disabled' } } }],
        ['x:PublicKey/set', ['k1']],
      ],
    )
  })
})

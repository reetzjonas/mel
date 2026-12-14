import type { ServerEncryptionProvider, ServerEncryptionStatus } from '../types'
import { Batch } from './client/request'
import { JmapError, type Transport } from './client/transport'
import { Cap, type GetResponse, type SetError, type SetResponse } from './client/types/core'

/*
 * Stalwart's encryption at rest, through its JMAP management objects (0.16):
 * an `x:PublicKey` the account may create itself, and the
 * `encryptionAtRest` field of the `x:AccountSettings` singleton pointing at
 * it. Checked against the server: incoming mail is then stored as PGP/MIME
 * `multipart/encrypted`, a key still referenced by the settings cannot be
 * destroyed (`objectIsLinked`), so turning it off unlinks before it destroys.
 */

const USING = [Cap.core, Cap.stalwart]

interface AccountSettings {
  id: string
  encryptionAtRest?: { '@type': string; publicKey?: string | null } | null
}

function check(response: SetResponse<unknown>, what: string) {
  const failed: SetError | undefined =
    Object.values(response.notCreated ?? {})[0] ??
    Object.values(response.notUpdated ?? {})[0] ??
    Object.values(response.notDestroyed ?? {})[0]
  if (failed) {
    throw new JmapError(
      `${what}: ${failed.type}${failed.description ? ` (${failed.description})` : ''}`,
      'protocol',
    )
  }
}

export function createJmapServerEncryption(
  transport: Transport,
  accountId: string,
): ServerEncryptionProvider {
  async function settings(): Promise<AccountSettings['encryptionAtRest']> {
    const b = new Batch(transport, USING)
    const g = b.call<GetResponse<AccountSettings>>('x:AccountSettings/get', {
      accountId,
      ids: ['singleton'],
      properties: ['encryptionAtRest'],
    })
    await b.send()
    return g.result.list[0]?.encryptionAtRest ?? null
  }

  const keyInUse = (s: AccountSettings['encryptionAtRest']) =>
    s && s['@type'] !== 'Disabled' ? (s.publicKey ?? null) : null

  return {
    async status(): Promise<ServerEncryptionStatus> {
      const current = await settings()
      if (!current || current['@type'] === 'Disabled') return { enabled: false }
      const keyId = current.publicKey
      if (!keyId) return { enabled: true, publicKey: null }
      const b = new Batch(transport, USING)
      const g = b.call<GetResponse<{ id: string; key?: string }>>('x:PublicKey/get', {
        accountId,
        ids: [keyId],
        properties: ['key'],
      })
      await b.send()
      return { enabled: true, publicKey: g.result.list[0]?.key ?? null }
    },

    async enable(publicKey, emailAddresses) {
      const previous = keyInUse(await settings())
      const b = new Batch(transport, USING)
      const create = b.call<SetResponse<{ id: string }>>('x:PublicKey/set', {
        accountId,
        create: {
          k: {
            key: publicKey,
            description: 'mel',
            emailAddresses: Object.fromEntries(emailAddresses.map((e) => [e, true])),
          },
        },
      })
      // AES-256 is the OpenPGP choice; the two AEAD variants are S/MIME only.
      // Not on append: mel imports its own Sent copies and drafts, and those
      // would come back encrypted.
      const update = b.call<SetResponse<unknown>>('x:AccountSettings/set', {
        accountId,
        update: {
          singleton: {
            encryptionAtRest: {
              '@type': 'Aes256',
              publicKey: '#k',
              encryptOnAppend: false,
              allowSpamTraining: false,
            },
          },
        },
      })
      // The old key is only tidied away, so its result goes unchecked:
      // failing to remove it is no reason to report that turning it on failed.
      if (previous) b.call('x:PublicKey/set', { accountId, destroy: [previous] })
      await b.send()
      check(create.result, 'x:PublicKey/set')
      check(update.result, 'x:AccountSettings/set')
    },

    async disable() {
      const previous = keyInUse(await settings())
      const b = new Batch(transport, USING)
      const update = b.call<SetResponse<unknown>>('x:AccountSettings/set', {
        accountId,
        update: { singleton: { encryptionAtRest: { '@type': 'Disabled' } } },
      })
      if (previous) b.call('x:PublicKey/set', { accountId, destroy: [previous] })
      await b.send()
      check(update.result, 'x:AccountSettings/set')
    },
  }
}

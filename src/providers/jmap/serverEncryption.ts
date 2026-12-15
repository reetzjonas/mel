import type { ServerEncryptionProvider, ServerEncryptionStatus } from '../types'
import { Batch } from './client/request'
import { JmapError, type Transport } from './client/transport'
import { Cap, type GetResponse, type SetError, type SetResponse } from './client/types/core'

/*
 * Stalwart's encryption at rest, through its JMAP management objects:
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

  async function enableWith(
    publicKey: string,
    previous: string | null,
    legacyAddresses?: Record<string, boolean>,
  ): Promise<'enabled' | 'server-set-addresses'> {
    const b = new Batch(transport, USING)
    const create = b.call<SetResponse<{ id: string }>>('x:PublicKey/set', {
      accountId,
      create: {
        k: {
          key: publicKey,
          description: 'mel',
          ...(legacyAddresses && { emailAddresses: legacyAddresses }),
        },
      },
    })
    const update = b.call<SetResponse<unknown>>('x:AccountSettings/set', {
      accountId,
      update: {
        singleton: {
          encryptionAtRest: {
            '@type': legacyAddresses ? 'Aes256' : 'Enabled',
            publicKey: '#k',
            // Sent copies and drafts imported by mel should stay readable.
            encryptOnAppend: false,
            allowSpamTraining: false,
          },
        },
      },
    })
    // The server refuses to destroy the old key while it is still linked.
    // Failure to tidy it up after a successful update is not an enable error.
    if (previous) b.call('x:PublicKey/set', { accountId, destroy: [previous] })
    await b.send()
    const failure = create.result.notCreated?.['k']
    if (
      legacyAddresses &&
      failure?.type === 'invalidPatch' &&
      failure.properties?.length === 1 &&
      failure.properties[0] === 'emailAddresses'
    ) {
      return 'server-set-addresses'
    }
    check(create.result, 'x:PublicKey/set')
    check(update.result, 'x:AccountSettings/set')
    return 'enabled'
  }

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
      const current = await settings()
      const previous = keyInUse(current)
      const addresses = Object.fromEntries(emailAddresses.map((e) => [e, true]))
      // 0.16 took the addresses from the client. 1.2.4 derives them from the
      // key and rejects the whole create; it also renamed Aes256 to Enabled.
      const legacyAddresses = current?.['@type'] === 'Enabled' ? undefined : addresses
      if ((await enableWith(publicKey, previous, legacyAddresses)) === 'server-set-addresses') {
        await enableWith(publicKey, previous)
      }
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

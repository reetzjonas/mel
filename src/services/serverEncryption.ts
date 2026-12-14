import { needsBackup, type KeyInfo } from '../domain/pgp'
import { connectionFor } from '../sync/connections'
import { describeKey, loadOpenpgp, ownKeys } from './pgpKeys'

/*
 * The server encrypting incoming mail to the user's OpenPGP key before it
 * stores it (issue #103). mel then reads that mail like any other PGP/MIME
 * message (pgpRead.ts), so all this does is set it up and say whether it is
 * on, and with which key.
 */

export type ServerEncryption =
  | { enabled: false }
  | {
      enabled: true
      /** The key the server encrypts to; null when it could not be read. */
      info: KeyInfo | null
      /** Whether that key's secret half is stored in mel, so this device can read the mail. */
      held: boolean
    }

export async function serverEncryption(accountId: string): Promise<ServerEncryption> {
  const { serverEncryption: provider } = await connectionFor(accountId)
  if (!provider) return { enabled: false }
  const status = await provider.status()
  if (!status.enabled) return { enabled: false }
  const info = status.publicKey ? await describeKey(status.publicKey) : null
  const held = info
    ? (await ownKeys(accountId)).some((k) => k.fingerprint === info.fingerprint)
    : false
  return { enabled: true, info, held }
}

export class KeyNotBackedUp extends Error {
  constructor() {
    super('The key has never been exported')
    this.name = 'KeyNotBackedUp'
  }
}

/**
 * Have the server encrypt incoming mail to one of the user's own keys.
 *
 * Refused for a key that exists only in this browser: from then on every
 * message would depend on a copy that one cleared profile destroys.
 */
export async function enableServerEncryption(
  accountId: string,
  fingerprint: string,
): Promise<void> {
  const own = (await ownKeys(accountId)).find((k) => k.fingerprint === fingerprint)
  if (!own) throw new Error('No such key')
  if (needsBackup(own)) throw new KeyNotBackedUp()
  const { serverEncryption: provider } = await connectionFor(accountId)
  if (!provider) throw new Error('The server cannot encrypt mail at rest')
  const openpgp = await loadOpenpgp()
  const key = (await openpgp.readPrivateKey({ armoredKey: own.armored })).toPublic()
  // Throws for a key that cannot be encrypted to (expired, revoked, no subkey).
  await key.getEncryptionKey()
  const emails = [...new Set(key.users.map((u) => u.userID?.email).filter((e) => !!e))]
  await provider.enable(key.armor(), emails as string[])
}

export async function disableServerEncryption(accountId: string): Promise<void> {
  const { serverEncryption: provider } = await connectionFor(accountId)
  if (!provider) return
  await provider.disable()
}

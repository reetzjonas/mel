import type { Key } from 'openpgp'
import { parseAutocrypt } from '../domain/autocrypt'
import type { EmailAddress } from '../domain/email'
import { offerKey, type KeyOffer } from './keyOffer'
import { loadOpenpgp, ownKeys } from './pgpKeys'

/*
 * Autocrypt (issue #101): the user's public key goes out in a header of every
 * message, and a correspondent's key can be picked up from theirs. Header
 * only — gossip and the setup message are out of scope.
 */

const norm = (email: string) => email.trim().toLowerCase()

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/**
 * The smallest form of a key that is still usable for this address, as the
 * spec asks: the primary key, the one user id naming the address, and the
 * encryption subkey, each with its self-signatures. Photos, other user ids,
 * signing subkeys and third-party certifications stay behind — they would
 * put a few kilobytes more into every message.
 */
async function minimalKey(key: Key, addr: string): Promise<Uint8Array | null> {
  const openpgp = await loadOpenpgp()
  const copy = await openpgp.readKey({ binaryKey: key.toPublic().write() })
  const user = copy.users.find((u) => u.userID && norm(u.userID.email) === addr)
  if (!user) return null
  let encryption
  try {
    encryption = await copy.getEncryptionKey(undefined, undefined, { email: addr })
  } catch {
    return null // expired, revoked, or no key that can encrypt
  }
  user.otherCertifications = []
  copy.users = [user]
  const id = encryption.getKeyID()
  copy.subkeys = copy.subkeys.filter((s) => s.getKeyID().equals(id))
  return copy.write()
}

const minimal = new Map<string, Promise<string | null>>()

/**
 * The `keydata` for mail from `email`, or null when the user has no key for
 * that address that could be encrypted to. Needs no unlocking: the public
 * half of a stored secret key is readable as it is.
 */
export async function ownAutocryptKeydata(
  accountId: string,
  email: string,
): Promise<string | null> {
  const addr = norm(email)
  const keys = await ownKeys(accountId)
  if (!keys.length || !addr) return null
  const cacheKey = `${accountId}\n${addr}\n${keys.map((k) => k.fingerprint).join(',')}`
  let found = minimal.get(cacheKey)
  if (!found) {
    found = (async () => {
      const openpgp = await loadOpenpgp()
      for (const own of keys) {
        try {
          const key = await openpgp.readPrivateKey({ armoredKey: own.armored })
          const bytes = await minimalKey(key, addr)
          if (bytes) return base64(bytes)
        } catch {
          // A stored key that no longer reads offers nothing to send.
        }
      }
      return null
    })()
    minimal.set(cacheKey, found)
  }
  return found
}

/**
 * Whether the message's Autocrypt header has anything worth saying: the key
 * in it, offered for the sender's card (see keyOffer.ts).
 */
export async function autocryptOffer(
  accountId: string,
  values: string[] | null | undefined,
  sender: EmailAddress,
): Promise<KeyOffer | null> {
  const header = parseAutocrypt(values, sender.email)
  if (!header) return null
  const openpgp = await loadOpenpgp()
  let key: Key
  try {
    key = await openpgp.readKey({
      binaryKey: Uint8Array.from(atob(header.keydata), (c) => c.charCodeAt(0)),
    })
  } catch {
    return null
  }
  return offerKey(accountId, key, { name: sender.name, email: header.addr })
}

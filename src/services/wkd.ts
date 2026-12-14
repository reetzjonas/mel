import type { Key } from 'openpgp'
import type { EmailAddress } from '../domain/email'
import { wkdAddress, wkdUrls, zbase32 } from '../domain/wkd'
import { offerKey, type KeyOffer } from './keyOffer'
import { loadOpenpgp } from './pgpKeys'

/*
 * Looking up a correspondent's key in their domain's Web Key Directory
 * (issue #102). The draft asks servers to answer with
 * `Access-Control-Allow-Origin: *`, which is what lets a backend-less page
 * ask at all. What is found is only ever offered for the contact card
 * (keyOffer.ts); compose never encrypts to a looked-up key directly.
 */

export type WkdResult =
  | { kind: 'offer'; offer: KeyOffer }
  /** Nothing new: no key published, none usable, or the contacts hold it already. */
  | { kind: 'nothing' }
  /** The lookup could not be made: offline, or the domain did not answer. */
  | { kind: 'unreachable' }

const TIMEOUT_MS = 10_000

/** Bytes for a 200, null for any other status; throws when nothing answered. */
async function fetchKey(url: string): Promise<Uint8Array | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' })
  if (!res.ok) return null
  return new Uint8Array(await res.arrayBuffer())
}

async function published(email: string): Promise<Uint8Array | null | 'unreachable'> {
  const address = wkdAddress(email)
  if (!address) return null
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(address.hashInput))
  const urls = wkdUrls(address, zbase32(new Uint8Array(digest)))
  try {
    return await fetchKey(urls.advanced)
  } catch {
    // The advanced host does not exist (or would not let us read it): the
    // draft's cue for the direct method.
  }
  try {
    return await fetchKey(urls.direct)
  } catch {
    return 'unreachable'
  }
}

/**
 * The key `recipient`'s domain publishes for them, as an offer for their
 * contact card. Only keys with a user id naming the address count: a
 * directory may hand back more than was asked for.
 */
export async function lookupWkd(accountId: string, recipient: EmailAddress): Promise<WkdResult> {
  const bytes = await published(recipient.email)
  if (bytes === 'unreachable') return { kind: 'unreachable' }
  if (!bytes?.length) return { kind: 'nothing' }
  const openpgp = await loadOpenpgp()
  let keys: Key[]
  try {
    keys = await openpgp.readKeys({ binaryKeys: bytes })
  } catch {
    return { kind: 'nothing' }
  }
  const addr = recipient.email.trim().toLowerCase()
  for (const key of keys) {
    const named = key.users.some((u) => u.userID?.email.toLowerCase() === addr)
    if (!named) continue
    const offer = await offerKey(accountId, key, recipient)
    if (offer) return { kind: 'offer', offer }
  }
  return { kind: 'nothing' }
}

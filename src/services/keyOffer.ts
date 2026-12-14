import type { Key } from 'openpgp'
import { emptyContact, storedContact } from '../domain/contact'
import { keyFromText, keyKind, keyText, type ContactKey } from '../domain/contactKey'
import type { EmailAddress } from '../domain/email'
import type { KeyInfo } from '../domain/pgp'
import { db } from '../storage/db'
import { openEnvelope } from '../storage/envelope'
import { createContact, updateContact } from './contacts'
import { describeKey, loadOpenpgp } from './pgpKeys'

/*
 * A correspondent's public key that mel came across: in a message's
 * Autocrypt header (#101) or through a Web Key Directory lookup (#102). It
 * is offered for their contact card, never stored silently: a key decides
 * who can read what the user writes, so saving one is the user's call, with
 * the fingerprint in front of them.
 */

const norm = (email: string) => email.trim().toLowerCase()

export type KeyOffer =
  /** The sender has no key in the contacts yet: offer to save this one. */
  | {
      kind: 'add'
      sender: EmailAddress
      info: KeyInfo
      key: ContactKey
      /** The contact to add it to; null means a new contact is made for the sender. */
      contactId: string | null
    }
  /**
   * The contacts hold a different key for the sender. Said as a warning and
   * never acted on: it may be a new key, or someone who is not the sender.
   */
  | { kind: 'differs'; sender: EmailAddress; info: KeyInfo }

/**
 * What to offer for `key` as the key of `sender`.
 *
 * Null when the key cannot be encrypted to (expired, revoked, no encryption
 * subkey), or when the contacts already hold that very key. Comparing by
 * fingerprint: a key that comes back with a new expiry date is still the key
 * the user already has.
 */
export async function offerKey(
  accountId: string,
  key: Key,
  sender: EmailAddress,
): Promise<KeyOffer | null> {
  try {
    await key.getEncryptionKey()
  } catch {
    return null
  }
  const armored = key.armor()
  const info = await describeKey(armored)
  const contactKey = keyFromText(armored)
  if (!info || !contactKey) return null

  const addr = norm(sender.email)
  const openpgp = await loadOpenpgp()
  const rows = await db.contacts.where('accountId').equals(accountId).toArray()
  const cards = rows
    .map((r) => storedContact(openEnvelope(r.payload)))
    .filter((c) => c.emails.some((e) => norm(e.value) === addr))
  const stored: string[] = []
  for (const card of cards) {
    for (const k of card.cryptoKeys) {
      const text = keyKind(k) === 'pgp' ? keyText(k) : null
      if (!text) continue
      try {
        for (const s of await openpgp.readKeys({ armoredKeys: text }))
          stored.push(s.getFingerprint())
      } catch {
        // A damaged key on the card is no key to compare against.
      }
    }
  }
  if (stored.includes(info.fingerprint)) return null
  const who = { name: sender.name, email: addr }
  if (stored.length) return { kind: 'differs', sender: who, info }
  return { kind: 'add', sender: who, info, key: contactKey, contactId: cards[0]?.id ?? null }
}

/** Save the offered key: onto the sender's card, or onto a new one for them. */
export async function saveOfferedKey(
  accountId: string,
  offer: Extract<KeyOffer, { kind: 'add' }>,
): Promise<void> {
  if (offer.contactId) {
    const row = await db.contacts.get([accountId, offer.contactId])
    if (!row) throw new Error('contact gone')
    const contact = storedContact(openEnvelope(row.payload))
    await updateContact(accountId, { ...contact, cryptoKeys: [...contact.cryptoKeys, offer.key] })
    return
  }
  const books = (await db.addressBooks.where('accountId').equals(accountId).toArray()).map((r) =>
    openEnvelope(r.payload),
  )
  const book = books.find((b) => b.isDefault) ?? books[0]
  if (!book) throw new Error('no address book')
  const { id: _id, ...blank } = emptyContact(book.id)
  await createContact(accountId, {
    ...blank,
    fullName: offer.sender.name?.trim() ?? '',
    emails: [{ value: offer.sender.email, label: null }],
    cryptoKeys: [offer.key],
  })
}

// @vitest-environment node
// pkijs and WebCrypto check `instanceof ArrayBuffer`; see smimeKeys.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyContact, type Contact } from '../domain/contact'
import { SMIME_MEDIA_TYPE } from '../domain/contactKey'
import type { OutgoingEmail } from '../domain/identity'
import { smimeEncryptedEntity } from '../lib/mimeBuild'
import { db } from '../storage/db'
import { sealPlain } from '../storage/envelope'
import {
  aliceP12,
  bobAltered,
  bobDer,
  bobOpaque,
  bobSigned,
  caDer,
  carolDer,
  carolSigned,
  toAlice,
} from '../test/smime'
import { saveOfferedCertificate } from './keyOffer'
import { contactCertsFor, importPkcs12, lockOwnCertificates, toBase64 } from './smimeKeys'
import { openSmime, type SmimeInput } from './smimeRead'
import { buildSmimeMessage, recipientsWithoutCertificate } from './smimeWrite'

/*
 * The bundled roots stand in for Mozilla's here: the test CA that issued
 * Alice and Bob is the only one trusted. Carol's self-signed certificate
 * also asserts that it is a CA, which is not an end-entity mail identity.
 */
vi.mock('../lib/smimeRoots', () => ({ smimeRoots: [['mel test CA', toBase64(caDer)]] }))

let raw: Uint8Array | null = null
const conn = {
  mail: {
    getEmailMetadata: vi.fn(async () => ({ headers: [], blobId: 'raw' })),
    downloadBlob: vi.fn(async () => {
      if (!raw) throw new Error('offline')
      return new Blob([new Uint8Array(raw)])
    }),
  },
}
vi.mock('../sync/connections', () => ({ connectionFor: async () => conn }))

const ACC = 'acc-smime-read'

const input = (over: Partial<SmimeInput>): SmimeInput => ({
  emailId: 'e1',
  kind: 'smimeSigned',
  sender: 'bob@example.com',
  fromSelf: false,
  ...over,
})

async function cardFor(email: string, der?: Uint8Array) {
  const card: Contact = {
    ...emptyContact('ab1'),
    id: `local-${email}`,
    emails: [{ label: null, value: email }],
    cryptoKeys: der
      ? [{ uri: `data:${SMIME_MEDIA_TYPE};base64,${toBase64(der)}`, mediaType: SMIME_MEDIA_TYPE }]
      : [],
  }
  await db.contacts.put({
    accountId: ACC,
    id: card.id,
    addressBookIds: ['ab1'],
    sortKey: email,
    payload: sealPlain(card),
  })
}

beforeEach(async () => {
  await db.smimeKeys.clear()
  await db.contacts.clear()
  lockOwnCertificates()
  raw = null
})

describe('openSmime: signed', () => {
  it('trusts a signature whose certificate chains to a trusted root', async () => {
    raw = bobSigned
    expect(await openSmime(ACC, input({}))).toMatchObject({
      state: 'open',
      encrypted: false,
      signature: { state: 'valid', signer: 'Bob <bob@example.com>', via: 'ca', own: false },
    })
  })

  it('calls content changed after signing invalid', async () => {
    raw = bobAltered
    expect(await openSmime(ACC, input({}))).toMatchObject({ signature: { state: 'invalid' } })
  })

  it('does not vouch for a certificate made out to someone other than the sender', async () => {
    raw = bobSigned
    expect(await openSmime(ACC, input({ sender: 'mallory@example.com' }))).toMatchObject({
      signature: { state: 'unknownKey' },
    })
  })

  it('does not attribute a signature to an ambiguous From header', async () => {
    raw = bobSigned
    expect(await openSmime(ACC, input({ sender: null, fromSelf: true }))).toMatchObject({
      signature: { state: 'unknownKey' },
    })
  })

  it('does not trust or offer a CA certificate as an end-entity identity', async () => {
    raw = carolSigned
    const first = await openSmime(ACC, input({ sender: 'carol@example.com' }))
    expect(first).toMatchObject({ signature: { state: 'unknownKey' } })
    expect(first?.state === 'open' && first.signature).not.toHaveProperty('certificate')
    await cardFor('carol@example.com', carolDer)
    expect(await openSmime(ACC, input({ sender: 'carol@example.com' }))).toMatchObject({
      signature: { state: 'unknownKey' },
    })
  })

  it('reads an opaque signed message, content and all', async () => {
    raw = bobOpaque
    const view = await openSmime(ACC, input({ kind: 'smimeMime' }))
    expect(view).toMatchObject({ state: 'open', signature: { state: 'valid', via: 'ca' } })
    expect(view?.state === 'open' && view.content?.text).toContain('Ich stimme zu.')
  })

  it('says unavailable when the message cannot be fetched', async () => {
    expect(await openSmime(ACC, input({}))).toEqual({ state: 'unavailable' })
  })

  it('keeps a known key apart from the CA: the card vouches even without a chain', async () => {
    await cardFor('bob@example.com', bobDer)
    raw = bobSigned
    expect(await openSmime(ACC, input({}))).toMatchObject({
      signature: { state: 'valid', via: 'card' },
    })
  })

  it('does not treat a CMS-looking attachment as the outer message', async () => {
    raw = new TextEncoder().encode('Content-Type: text/plain\r\n\r\nA separate message.')
    await expect(openSmime(ACC, input({ kind: 'smimeMime' }))).resolves.toBeNull()
  })
})

describe('pinning a certificate to an existing contact', () => {
  const sender = { name: 'Bob', email: 'bob@example.com' }

  it('pins once and makes a repeat save idempotent', async () => {
    await cardFor(sender.email)
    await expect(saveOfferedCertificate(ACC, sender, toBase64(bobDer))).resolves.toBe('saved')
    await expect(saveOfferedCertificate(ACC, sender, toBase64(bobDer))).resolves.toBe('saved')
    expect(await contactCertsFor(ACC, sender.email)).toHaveLength(1)
  })

  it('does not attach a certificate for someone else to the contact', async () => {
    await cardFor(sender.email)
    await expect(saveOfferedCertificate(ACC, sender, toBase64(carolDer))).rejects.toThrow(
      'Certificate does not match contact',
    )
    expect(await contactCertsFor(ACC, sender.email)).toEqual([])
  })
})

describe('openSmime: encrypted', () => {
  const encrypted = () => input({ kind: 'smimeMime' })

  it('asks for a certificate, then for the passphrase, then decrypts', async () => {
    raw = toAlice
    expect(await openSmime(ACC, encrypted())).toEqual({ state: 'noKey' })

    await importPkcs12(ACC, aliceP12, 'secret')
    lockOwnCertificates(ACC)
    expect(await openSmime(ACC, encrypted())).toEqual({ state: 'locked' })

    await importPkcs12(ACC, aliceP12, 'secret')
    const view = await openSmime(ACC, encrypted())
    expect(view).toMatchObject({ state: 'open', encrypted: true, signature: null })
    expect(view?.state === 'open' && view.content?.text).toContain('Ich stimme zu.')
  })

  it('rejects malformed CMS before asking for a private key', async () => {
    const malformed = new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x00])
    raw = new TextEncoder().encode(smimeEncryptedEntity(malformed))
    expect(await openSmime(ACC, encrypted())).toEqual({ state: 'undecryptable' })
  })
})

describe('buildSmimeMessage', () => {
  const mail: OutgoingEmail = {
    identityId: 'i1',
    from: { name: 'Alice', email: 'alice@example.com' },
    to: [{ name: 'Bob', email: 'bob@example.com' }],
    cc: [],
    bcc: [],
    subject: 'Protected message',
    text: 'Der Kuchen ist im Schrank.',
    html: '',
    attachments: [],
    inReplyTo: null,
    references: null,
  }
  const now = new Date('2027-01-01T00:00:00Z')

  it('signs the exact MIME entity as a detached CMS signature', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')
    raw = new TextEncoder().encode(
      await buildSmimeMessage(ACC, mail, [], { sign: true, encrypt: false }, now),
    )
    expect(await openSmime(ACC, input({ sender: mail.from.email, fromSelf: true }))).toMatchObject({
      state: 'open',
      encrypted: false,
      signature: { state: 'valid', own: true },
    })
  })

  it('keeps the signed content inside the envelope and opens the sender’s copy', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')
    await cardFor('bob@example.com', bobDer)

    const message = await buildSmimeMessage(ACC, mail, [], { sign: true, encrypt: true }, now)
    expect(message).not.toContain(btoa(mail.text))
    raw = new TextEncoder().encode(message)
    const result = await openSmime(
      ACC,
      input({
        kind: 'smimeMime',
        sender: mail.from.email,
        fromSelf: true,
      }),
    )
    expect(result).toMatchObject({
      state: 'open',
      encrypted: true,
      signature: { state: 'valid', own: true },
    })
    expect(result?.state === 'open' && result.content?.text).toContain(mail.text)
  })

  it('refuses to encrypt to an address whose pinned certificate names someone else', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')
    await cardFor('bob@example.com', bobDer)
    await cardFor('other@example.com', carolDer)

    await expect(
      buildSmimeMessage(
        ACC,
        { ...mail, cc: [{ name: null, email: 'other@example.com' }] },
        [],
        { sign: false, encrypt: true },
        now,
      ),
    ).rejects.toMatchObject({ problem: { kind: 'missingKeys', addresses: ['other@example.com'] } })
  })

  it('does not expose a blind recipient through the shared CMS envelope', async () => {
    await expect(
      buildSmimeMessage(ACC, { ...mail, bcc: mail.to }, [], { sign: false, encrypt: true }, now),
    ).rejects.toMatchObject({ problem: { kind: 'blindCopy' } })
  })

  it('names missing recipient certificates once, without changing the address book', async () => {
    await cardFor('bob@example.com', bobDer)
    await expect(
      recipientsWithoutCertificate(ACC, [
        'Bob@example.com',
        'other@example.com',
        'OTHER@example.com',
      ]),
    ).resolves.toEqual(['other@example.com'])
  })

  it('refuses to sign with an unlocked certificate for a different From address', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')
    await expect(
      buildSmimeMessage(
        ACC,
        { ...mail, from: { name: null, email: 'alias@example.com' } },
        [],
        { sign: true, encrypt: false },
        now,
      ),
    ).rejects.toMatchObject({ problem: { kind: 'noOwnKey' } })
  })

  it('requires the private key for signing, but not for encryption alone', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')
    lockOwnCertificates(ACC)
    const self = { ...mail, to: [mail.from] }
    await expect(
      buildSmimeMessage(ACC, self, [], { sign: true, encrypt: false }, now),
    ).rejects.toMatchObject({ problem: { kind: 'locked' } })
    raw = new TextEncoder().encode(
      await buildSmimeMessage(ACC, self, [], { sign: false, encrypt: true }, now),
    )
    expect(await openSmime(ACC, input({ kind: 'smimeMime' }))).toEqual({ state: 'locked' })
  })
})

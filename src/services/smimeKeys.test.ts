// @vitest-environment node
// pkijs and WebCrypto check `instanceof ArrayBuffer`, and jsdom hands out
// buffers from another realm; see pgp.test.ts.
import { beforeEach, describe, expect, it } from 'vitest'
import { emptyContact, type Contact } from '../domain/contact'
import { SMIME_MEDIA_TYPE } from '../domain/contactKey'
import { db } from '../storage/db'
import { sealPlain } from '../storage/envelope'
import { aliceP12, aliceP12NoPassword, bobDer } from '../test/smime'
import {
  certInfo,
  contactCertificateKey,
  contactCertsFor,
  importPkcs12,
  isCertUnlocked,
  lockOwnCertificates,
  onSmimeChanged,
  ownCertificates,
  readCertificate,
  removeOwnCertificate,
  smimeVersion,
  toBase64,
  unlockedKey,
  unlockOwnCertificates,
} from './smimeKeys'

const ACC = 'acc-smime'

beforeEach(async () => {
  await db.smimeKeys.clear()
  await db.contacts.clear()
  lockOwnCertificates()
})

describe('importing a PKCS#12 file', () => {
  it('stores the certificate, seals the key, and keeps it open for this session', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'wrong')).toBe('wrongPassword')
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')

    const [own] = await ownCertificates(ACC)
    expect(own).toMatchObject({
      subject: 'Alice',
      emails: ['alice@example.com'],
      issuer: 'mel test CA',
    })
    // The CA came along in the file; it is kept as the chain, not as the identity.
    expect(own!.chain).toHaveLength(1)
    expect(JSON.stringify(own)).not.toContain('PRIVATE')
    expect(isCertUnlocked(ACC, own!.fingerprint)).toBe(true)
  })

  it('opens the sealed key only with the passphrase, and forgets it when locked', async () => {
    await importPkcs12(ACC, aliceP12, 'secret')
    const [own] = await ownCertificates(ACC)
    const seen: number[] = []
    const off = onSmimeChanged(() => seen.push(smimeVersion()))

    lockOwnCertificates(ACC)
    expect(unlockedKey(ACC, own!.fingerprint)).toBeNull()
    expect(await unlockOwnCertificates(ACC, 'nope')).toBe(0)
    expect(await unlockOwnCertificates(ACC, 'secret')).toBe(1)
    expect(unlockedKey(ACC, own!.fingerprint)?.length).toBeGreaterThan(100)
    expect(seen).toHaveLength(2)
    off()

    await removeOwnCertificate(ACC, own!.fingerprint)
    expect(await ownCertificates(ACC)).toEqual([])
    expect(unlockedKey(ACC, own!.fingerprint)).toBeNull()
  })

  it('makes a file without a password take a passphrase before storing it', async () => {
    expect(await importPkcs12(ACC, aliceP12NoPassword, '')).toBe('needsPassphrase')
    expect(await ownCertificates(ACC)).toEqual([])
    expect(await importPkcs12(ACC, aliceP12NoPassword, '', 'chosen')).toBe('ok')
    lockOwnCertificates(ACC)
    expect(await unlockOwnCertificates(ACC, 'chosen')).toBe(1)
  })

  it('does not reopen a private key if the account locks during unlock', async () => {
    expect(await importPkcs12(ACC, aliceP12, 'secret')).toBe('ok')
    const [own] = await ownCertificates(ACC)
    if (!own) throw new Error('Test certificate is missing')
    lockOwnCertificates(ACC)
    const attempt = unlockOwnCertificates(ACC, 'secret')
    lockOwnCertificates(ACC)
    expect(await attempt).toBe(0)
    expect(isCertUnlocked(ACC, own.fingerprint)).toBe(false)
  })

  it('refuses what is not a PKCS#12 file, or one without a key', async () => {
    expect(await importPkcs12(ACC, new Uint8Array([1, 2, 3]), 'x')).toBe('invalid')
    expect(await importPkcs12(ACC, bobDer, 'x')).toBe('invalid')
  })
})

describe('certificates on contact cards', () => {
  it('stores the same public certificate from either a PEM or DER file', async () => {
    const encoded = toBase64(bobDer)
    const pem = new TextEncoder().encode(
      `-----BEGIN CERTIFICATE-----\n${encoded}\n-----END CERTIFICATE-----`,
    )
    const expected = {
      uri: `data:${SMIME_MEDIA_TYPE};base64,${encoded}`,
      mediaType: SMIME_MEDIA_TYPE,
    }
    await expect(contactCertificateKey(bobDer)).resolves.toEqual(expected)
    await expect(contactCertificateKey(pem)).resolves.toEqual(expected)
    await expect(contactCertificateKey(aliceP12)).resolves.toBeNull()
  })

  it('finds them by exact address and describes them', async () => {
    const card: Contact = {
      ...emptyContact('ab1'),
      id: 'c1',
      emails: [{ label: null, value: 'Bob@Example.com' }],
      cryptoKeys: [
        { uri: `data:${SMIME_MEDIA_TYPE};base64,${toBase64(bobDer)}`, mediaType: SMIME_MEDIA_TYPE },
      ],
    }
    await db.contacts.put({
      accountId: ACC,
      id: 'c1',
      addressBookIds: ['ab1'],
      sortKey: 'bob',
      payload: sealPlain(card),
    })
    const certs = await contactCertsFor(ACC, 'bob@example.com')
    expect(certs).toHaveLength(1)
    expect(await certInfo(certs[0]!)).toMatchObject({
      subject: 'Bob',
      emails: ['bob@example.com'],
    })
    expect(await contactCertsFor(ACC, 'bob@example.co')).toEqual([])
    expect(await readCertificate(new Uint8Array([0]))).toBeNull()
  })
})

import type { Certificate } from 'pkijs'
import { storedContact } from '../domain/contact'
import { keyBytes, keyKind, SMIME_MEDIA_TYPE, type ContactKey } from '../domain/contactKey'
import { normalAddress, type CertInfo, type OwnCertificate } from '../domain/smime'
import { db } from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'

/*
 * S/MIME certificates (issue #100): the user's own, imported from PKCS#12,
 * and the ones on contact cards. pkijs is loaded on first use, like
 * OpenPGP.js in pgpKeys.ts.
 */

let lib: Promise<[typeof import('pkijs'), typeof import('asn1js')]> | null = null
export const loadPkijs = () => (lib ??= Promise.all([import('pkijs'), import('asn1js')]))

const OID = {
  commonName: '2.5.4.3',
  emailAddress: '1.2.840.113549.1.9.1',
  subjectAltName: '2.5.29.17',
  keyBag: '1.2.840.113549.1.12.10.1.1',
  shroudedKeyBag: '1.2.840.113549.1.12.10.1.2',
  certBag: '1.2.840.113549.1.12.10.1.3',
  encryptedData: '1.2.840.113549.1.7.6',
}

const toHex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')

export function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** A fresh ArrayBuffer holding exactly these bytes, as pkijs and WebCrypto want. */
export const buffer = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer

function nameOf(name: Certificate['subject'], oid: string): string | null {
  const value = name.typesAndValues.find((t) => t.type === oid)?.value.valueBlock.value
  return typeof value === 'string' ? value : null
}

export async function certInfo(cert: Certificate): Promise<CertInfo> {
  const der = cert.toSchema().toBER()
  const emails = new Set<string>()
  const san = cert.extensions?.find((e) => e.extnID === OID.subjectAltName)
  const names = (san?.parsedValue as { altNames?: { type: number; value: unknown }[] } | undefined)
    ?.altNames
  for (const n of names ?? []) {
    // 1 is rfc822Name, an email address.
    if (n.type === 1 && typeof n.value === 'string') emails.add(normalAddress(n.value))
  }
  const inSubject = nameOf(cert.subject, OID.emailAddress)
  if (!emails.size && inSubject) emails.add(normalAddress(inSubject))
  return {
    fingerprint: toHex(await crypto.subtle.digest('SHA-256', der)),
    subject: nameOf(cert.subject, OID.commonName) ?? [...emails][0] ?? '',
    emails: [...emails],
    issuer: nameOf(cert.issuer, OID.commonName) ?? '',
    notBefore: cert.notBefore.value.toISOString(),
    notAfter: cert.notAfter.value.toISOString(),
  }
}

export async function readCertificate(bytes: Uint8Array): Promise<Certificate | null> {
  const [pkijs] = await loadPkijs()
  try {
    const pem =
      bytes[0] === 0x30
        ? null
        : /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(
            new TextDecoder().decode(bytes),
          )?.[1]
    const der = pem ? fromBase64(pem.replace(/\s+/g, '')) : bytes
    return pkijs.Certificate.fromBER(buffer(der))
  } catch {
    return null
  }
}

/** A public certificate accepted by the contact editor, normalised to DER. */
export async function contactCertificateKey(bytes: Uint8Array): Promise<ContactKey | null> {
  const certificate = await readCertificate(bytes)
  if (!certificate) return null
  const encoded = toBase64(certificate.toSchema().toBER())
  return { uri: `data:${SMIME_MEDIA_TYPE};base64,${encoded}`, mediaType: SMIME_MEDIA_TYPE }
}

/* Sealing the private key: PBKDF2 over the passphrase, then AES-GCM. */
const ITERATIONS = 600_000

async function wrappingKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: buffer(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function seal(pkcs8: Uint8Array, passphrase: string): Promise<OwnCertificate['sealed']> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await wrappingKey(passphrase, salt, ITERATIONS)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buffer(iv) }, key, buffer(pkcs8))
  return { salt: toBase64(salt), iv: toBase64(iv), iterations: ITERATIONS, data: toBase64(data) }
}

/** The PKCS#8 private key, or null for the wrong passphrase. */
async function unseal(
  sealed: OwnCertificate['sealed'],
  passphrase: string,
): Promise<Uint8Array | null> {
  const key = await wrappingKey(passphrase, fromBase64(sealed.salt), sealed.iterations)
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buffer(fromBase64(sealed.iv)) },
      key,
      buffer(fromBase64(sealed.data)),
    )
    return new Uint8Array(plain)
  } catch {
    return null
  }
}

type KeyAlgorithm = RsaHashedImportParams | EcKeyImportParams

const CURVES: Record<string, string> = {
  '1.2.840.10045.3.1.7': 'P-256',
  '1.3.132.0.34': 'P-384',
  '1.3.132.0.35': 'P-521',
}

function algorithmOf(cert: Certificate): KeyAlgorithm | null {
  const { algorithmId, algorithmParams } = cert.subjectPublicKeyInfo.algorithm
  if (algorithmId === '1.2.840.113549.1.1.1') return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  if (algorithmId === '1.2.840.10045.2.1') {
    const curve = CURVES[(algorithmParams as { getValue?: () => string })?.getValue?.() ?? '']
    return curve ? { name: 'ECDSA', namedCurve: curve } : null
  }
  return null
}

/** The key for signing with this certificate, imported for one use. */
export async function signingKey(pkcs8: Uint8Array, cert: Certificate): Promise<CryptoKey> {
  const algorithm = algorithmOf(cert)
  if (!algorithm) throw new Error('Unsupported key type')
  return crypto.subtle.importKey('pkcs8', buffer(pkcs8), algorithm, false, ['sign'])
}

const publicPoint = (jwk: JsonWebKey) => (jwk.n ? `${jwk.n}.${jwk.e}` : `${jwk.x}.${jwk.y}`)

/*
 * Whether a private key belongs to a certificate, by comparing the public
 * halves: a PKCS#12 often carries the whole chain, and taking "the one that
 * is not a CA" breaks on files holding several end-entity certificates.
 */
async function matches(pkcs8: Uint8Array, cert: Certificate): Promise<boolean> {
  const algorithm = algorithmOf(cert)
  if (!algorithm) return false
  try {
    const priv = await crypto.subtle.importKey('pkcs8', buffer(pkcs8), algorithm, true, ['sign'])
    const pub = await crypto.subtle.importKey(
      'spki',
      cert.subjectPublicKeyInfo.toSchema().toBER(),
      algorithm,
      true,
      ['verify'],
    )
    const [a, b] = await Promise.all([
      crypto.subtle.exportKey('jwk', priv),
      crypto.subtle.exportKey('jwk', pub),
    ])
    return publicPoint(a) === publicPoint(b)
  } catch {
    return false
  }
}

interface Pkcs12Contents {
  certs: Certificate[]
  keys: Uint8Array[]
}

/** Public at runtime and the only way to open the bag; the typings mark it protected. */
type OpenableBag = { parseInternalValues(p: { password: ArrayBuffer }): Promise<void> }

async function readPkcs12(bytes: Uint8Array, password: string): Promise<Pkcs12Contents | null> {
  const [pkijs] = await loadPkijs()
  const pass = buffer(new TextEncoder().encode(password))
  const pfx = pkijs.PFX.fromBER(buffer(bytes))
  // Throws for a wrong password: the integrity MAC does not match.
  await pfx.parseInternalValues({ password: pass, checkIntegrity: true })
  const safe = pfx.parsedValue?.authenticatedSafe
  if (!safe) return null
  await safe.parseInternalValues({
    safeContents: safe.safeContents.map((c) =>
      c.contentType === OID.encryptedData ? { password: pass } : {},
    ),
  })
  const out: Pkcs12Contents = { certs: [], keys: [] }
  for (const contents of safe.parsedValue?.safeContents ?? []) {
    for (const bag of contents.value.safeBags) {
      if (bag.bagId === OID.shroudedKeyBag) {
        const shrouded = bag.bagValue as InstanceType<typeof pkijs.PKCS8ShroudedKeyBag>
        await (shrouded as unknown as OpenableBag).parseInternalValues({ password: pass })
        if (shrouded.parsedValue) {
          out.keys.push(new Uint8Array(shrouded.parsedValue.toSchema().toBER()))
        }
      } else if (bag.bagId === OID.keyBag) {
        const info = bag.bagValue as InstanceType<typeof pkijs.PrivateKeyInfo>
        out.keys.push(new Uint8Array(info.toSchema().toBER()))
      } else if (bag.bagId === OID.certBag) {
        const parsed = (bag.bagValue as InstanceType<typeof pkijs.CertBag>).parsedValue
        if (parsed instanceof pkijs.Certificate) out.certs.push(parsed)
      }
    }
  }
  return out
}

export type CertImportResult =
  'ok' | 'invalid' | 'wrongPassword' | 'noKey' | 'needsPassphrase' | 'interrupted'

/**
 * Store the user's certificate and private key from a PKCS#12 file.
 *
 * The key is sealed with `passphrase`, which defaults to the file's own
 * password. A file with no password has to be given one: storing the key as
 * it came would be the "private key in readable IndexedDB" mel refuses for
 * OpenPGP keys too.
 */
export async function importPkcs12(
  accountId: string,
  bytes: Uint8Array,
  password: string,
  passphrase = password,
): Promise<CertImportResult> {
  if (!passphrase) return 'needsPassphrase'
  const operation = keySession(accountId)
  let contents: Pkcs12Contents | null
  try {
    contents = await readPkcs12(bytes, password)
  } catch (e) {
    return e instanceof Error && /integrity|password|mac/i.test(e.message)
      ? 'wrongPassword'
      : 'invalid'
  }
  if (!contents) return 'invalid'
  for (const pkcs8 of contents.keys) {
    for (const cert of contents.certs) {
      if (!(await matches(pkcs8, cert))) continue
      const info = await certInfo(cert)
      const own: OwnCertificate = {
        ...info,
        certificate: toBase64(cert.toSchema().toBER()),
        chain: contents.certs.filter((c) => c !== cert).map((c) => toBase64(c.toSchema().toBER())),
        sealed: await seal(pkcs8, passphrase),
      }
      if (!sessionCurrent(accountId, operation)) return 'interrupted'
      await db.smimeKeys.put({ accountId, fingerprint: info.fingerprint, payload: sealPlain(own) })
      if (sessionCurrent(accountId, operation)) remember(accountId, info.fingerprint, pkcs8)
      notifySmimeChanged()
      return 'ok'
    }
  }
  return 'noKey'
}

export async function ownCertificates(accountId: string): Promise<OwnCertificate[]> {
  const rows = await db.smimeKeys.where('accountId').equals(accountId).toArray()
  return rows.map((r) => openEnvelope(r.payload))
}

export async function removeOwnCertificate(accountId: string, fingerprint: string) {
  sessions.delete(accountId)
  unlocked.get(accountId)?.delete(fingerprint)
  await db.smimeKeys.delete([accountId, fingerprint])
  notifySmimeChanged()
}

/*
 * Unlocked private keys, per account and fingerprint, as PKCS#8 bytes: in
 * memory for this page only, like the OpenPGP keys. Bytes rather than a
 * CryptoKey because decrypting mail from other clients needs RSA PKCS#1 v1.5,
 * which WebCrypto does not offer (see smimeRead.ts).
 */
const unlocked = new Map<string, Map<string, Uint8Array>>()
const sessions = new Map<string, object>()
const listeners = new Set<() => void>()
let version = 0

export function notifySmimeChanged() {
  version++
  for (const fn of listeners) fn()
}

function keySession(accountId: string) {
  const existing = sessions.get(accountId)
  if (existing) return existing
  const session = {}
  sessions.set(accountId, session)
  return session
}

function sessionCurrent(accountId: string, session: object) {
  return sessions.get(accountId) === session
}

export function smimeVersion(): number {
  return version
}

export function onSmimeChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function remember(accountId: string, fingerprint: string, pkcs8: Uint8Array) {
  let keys = unlocked.get(accountId)
  if (!keys) unlocked.set(accountId, (keys = new Map()))
  keys.set(fingerprint, pkcs8)
}

/** Open every stored key this passphrase fits; returns how many it opened. */
export async function unlockOwnCertificates(accountId: string, passphrase: string) {
  const session = keySession(accountId)
  let opened = 0
  for (const own of await ownCertificates(accountId)) {
    const pkcs8 = await unseal(own.sealed, passphrase)
    if (!sessionCurrent(accountId, session)) return 0
    if (!pkcs8) continue
    remember(accountId, own.fingerprint, pkcs8)
    opened++
  }
  if (opened) notifySmimeChanged()
  return opened
}

export function unlockedKey(accountId: string, fingerprint: string): Uint8Array | null {
  return unlocked.get(accountId)?.get(fingerprint) ?? null
}

export function isCertUnlocked(accountId: string, fingerprint: string): boolean {
  return Boolean(unlocked.get(accountId)?.has(fingerprint))
}

/** Forget unlocked keys: one account's, or every account's. */
export function lockOwnCertificates(accountId?: string) {
  if (accountId === undefined) {
    unlocked.clear()
    sessions.clear()
  } else {
    unlocked.delete(accountId)
    sessions.delete(accountId)
  }
  notifySmimeChanged()
}

/**
 * The certificates on the cards of every contact with this address, exact
 * and case-insensitive (the same rule as contactKeysFor in pgpKeys.ts).
 */
export async function contactCertsFor(accountId: string, email: string): Promise<Certificate[]> {
  const needle = normalAddress(email)
  if (!needle) return []
  const rows = await db.contacts.where('accountId').equals(accountId).toArray()
  const out: Certificate[] = []
  for (const row of rows) {
    const c = storedContact(openEnvelope(row.payload))
    if (!c.emails.some((e) => normalAddress(e.value) === needle)) continue
    for (const k of c.cryptoKeys) {
      if (keyKind(k) !== 'smime') continue
      const der = keyBytes(k.uri)
      const cert = der ? await readCertificate(der) : null
      if (cert) out.push(cert)
    }
  }
  return out
}

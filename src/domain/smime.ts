import type { EmailBody, EmailBodyPart } from './email'
import { mimeHead, partBody, splitSignedEntity } from './pgp'

/**
 * Recognising S/MIME mail (RFC 8551, issue #100), before any cryptography.
 * Pure: pkijs is loaded only once one of these says there is something to
 * check.
 *
 * What Stalwart shows of it (checked against 0.16):
 * - Detached signature: `multipart/signed` with a `pkcs7-signature` part.
 *   The signed content is the body, the signature (`smime.p7s`) an
 *   attachment, as with PGP/MIME.
 * - Opaque signed and encrypted: one `pkcs7-mime` part (`smime.p7m`) and no
 *   body at all. Which of the two it is sits in a `smime-type` parameter the
 *   server does not hand out with the part, so it is read from the CMS
 *   content type once the part is downloaded.
 */
export type SmimeKind = 'smimeSigned' | 'smimeMime'

const SIGNATURE_TYPES = new Set(['application/pkcs7-signature', 'application/x-pkcs7-signature'])
const MIME_TYPES = new Set(['application/pkcs7-mime', 'application/x-pkcs7-mime'])

const typeOf = (p: EmailBodyPart) => p.type.toLowerCase().split(';')[0]!.trim()

export function smimeKind(body: EmailBody): SmimeKind | null {
  if (body.attachments.some((p) => SIGNATURE_TYPES.has(typeOf(p)))) return 'smimeSigned'
  // The whole message is the CMS object; a .p7m attached beside a body is a
  // file someone sent, not this message's protection.
  if (!body.text && !body.html && body.attachments.some((p) => MIME_TYPES.has(typeOf(p)))) {
    return 'smimeMime'
  }
  return null
}

/** The parts the band speaks for, hidden from the attachment list once it does. */
export function smimeMachinery(body: EmailBody, kind: SmimeKind): Set<EmailBodyPart> {
  const types = kind === 'smimeSigned' ? SIGNATURE_TYPES : MIME_TYPES
  return new Set(body.attachments.filter((p) => types.has(typeOf(p))))
}

function fromBase64(text: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

/**
 * The signed bytes and the DER signature of a top-level S/MIME
 * `multipart/signed` message, from its raw bytes (see `splitSignedEntity`
 * for why the raw message and why top-level only).
 */
export function splitSmimeSigned(
  raw: Uint8Array,
): { signed: Uint8Array; signature: Uint8Array } | null {
  const entity = splitSignedEntity(raw)
  if (!entity || !SIGNATURE_TYPES.has(entity.protocol)) return null
  const signature = fromBase64(partBody(entity.signaturePart))
  return signature?.length ? { signed: entity.signed, signature } : null
}

/** Only the outer entity is protection of the message, not an attached .p7m file. */
export function readOpaqueSmime(raw: Uint8Array): Uint8Array | null {
  const { type, transfer, bodyStart } = mimeHead(raw)
  if (!type || !MIME_TYPES.has(type)) return null
  const payload = raw.subarray(bodyStart)
  if (transfer === 'base64') return fromBase64(new TextDecoder().decode(payload))
  return payload.length ? payload : null
}

export const normalAddress = (email: string) => email.trim().toLowerCase()

/** What a certificate says about itself, for showing and for matching. */
export interface CertInfo {
  /** SHA-256 over the DER, hex, lower case. */
  fingerprint: string
  /** The subject's common name, or the first address when it has none. */
  subject: string
  /** Every address the certificate is for, lower case. */
  emails: string[]
  issuer: string
  /** ISO dates. */
  notBefore: string
  notAfter: string
}

/**
 * The user's own S/MIME identity: their certificate, the chain that came
 * with it, and the private key sealed by a passphrase (PBKDF2 -> AES-GCM).
 * Like the OpenPGP key, it is never stored unprotected (see
 * docs/notes/pgp-smime.md).
 */
export interface OwnCertificate extends CertInfo {
  /** Base64 DER. */
  certificate: string
  /** Base64 DER of the intermediates that came in the PKCS#12, leaf excluded. */
  chain: string[]
  sealed: { salt: string; iv: string; iterations: number; data: string }
}

/** Whether a certificate is usable today. */
export function certCurrent(info: CertInfo, now = new Date()): boolean {
  return new Date(info.notBefore) <= now && now <= new Date(info.notAfter)
}

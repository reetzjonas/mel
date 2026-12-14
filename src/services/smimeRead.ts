import type { Certificate, EnvelopedData, KeyTransRecipientInfo, SignedData } from 'pkijs'
import type { SignatureCheck } from '../domain/pgp'
import {
  certCurrent,
  normalAddress,
  readOpaqueSmime,
  splitSmimeSigned,
  type CertInfo,
  type SmimeKind,
} from '../domain/smime'
import { parseEntity, rawMessage, type SecureView } from './pgpRead'
import { permitsEmail, permitsEmailEku } from './smimeCertificate'
import {
  buffer,
  certInfo,
  contactCertsFor,
  fromBase64,
  loadPkijs,
  ownCertificates,
  readCertificate,
  toBase64,
  unlockedKey,
} from './smimeKeys'

/*
 * Reading S/MIME mail (issue #100): checking signatures and decrypting. The
 * result has the same shape as OpenPGP's (SecureView), so the reading pane
 * shows one band for both. Nothing opened here is written anywhere.
 *
 * Who is trusted for a signature: the certificate has to name the From
 * address, and then either chain to a root Mozilla trusts for email
 * (lib/smimeRoots.ts) or be the certificate on the sender's contact card.
 * Anything else is "cannot be checked", with the certificate offered for the
 * card: trust on first use, decided by the user with the fingerprint in front
 * of them.
 */

export interface SmimeInput {
  emailId: string
  kind: SmimeKind
  /** The From address; null for several, so nobody's card is asked. */
  sender: string | null
  fromSelf: boolean
}

const CONTENT = {
  signedData: '1.2.840.113549.1.7.2',
  envelopedData: '1.2.840.113549.1.7.3',
}

let anchors: Promise<Certificate[]> | null = null

/** The bundled roots, parsed once. */
function trustAnchors(): Promise<Certificate[]> {
  anchors ??= import('../lib/smimeRoots').then(async ({ smimeRoots }) => {
    const out: Certificate[] = []
    for (const [, der] of smimeRoots) {
      const cert = await readCertificate(fromBase64(der))
      if (cert) out.push(cert)
    }
    return out
  })
  return anchors
}

async function chainsToRoot(signer: Certificate, others: Certificate[]): Promise<boolean> {
  const [pkijs] = await loadPkijs()
  const fingerprint = (await certInfo(signer)).fingerprint
  const intermediates = []
  for (const cert of others) {
    if ((await certInfo(cert)).fingerprint !== fingerprint) intermediates.push(cert)
  }
  const engine = new pkijs.CertificateChainValidationEngine({
    trustedCerts: await trustAnchors(),
    // PKIjs validates the last certificate as the leaf.
    certs: [...intermediates, signer],
  })
  try {
    const result = await engine.verify()
    const path = result.certificatePath
    return Boolean(
      result.result &&
      path?.[0] === signer &&
      path.slice(1).every((cert) => permitsEmailEku(cert, pkijs.ExtKeyUsage)),
    )
  } catch {
    return false
  }
}

const signerLabel = (info: CertInfo, email: string) =>
  info.subject && normalAddress(info.subject) !== email
    ? `${info.subject} <${email}>`
    : `<${email}>`

interface Judge {
  accountId: string
  sender: string | null
  fromSelf: boolean
}

async function judge(
  sd: SignedData,
  data: ArrayBuffer | undefined,
  ctx: Judge,
): Promise<SignatureCheck> {
  // Detached signatures must cover the displayed part, not content inside CMS.
  if (data && sd.encapContentInfo.eContent) return { state: 'invalid' }
  const result = await sd
    .verify({ signer: 0, data, checkChain: false, extendedMode: true })
    .catch((e: { signatureVerified?: boolean | null; signerCertificate?: Certificate | null }) => e)
  const signer = result.signerCertificate
  // A signature that names no certificate in the message, or one that does
  // not match the content: either way, what was signed is not what arrived.
  if (!signer || !result.signatureVerified) return { state: 'invalid' }

  const info = await certInfo(signer)
  const sender = ctx.sender ? normalAddress(ctx.sender) : null
  if (
    !sender ||
    !info.emails.includes(sender) ||
    !certCurrent(info) ||
    !(await permitsEmail(signer, 'sign'))
  ) {
    return { state: 'unknownKey', keyId: info.fingerprint }
  }
  if (ctx.fromSelf) {
    const own = await ownCertificates(ctx.accountId)
    if (own.some((c) => c.fingerprint === info.fingerprint)) {
      return {
        state: 'valid',
        signer: signerLabel(info, sender),
        fingerprint: info.fingerprint,
        own: true,
      }
    }
  }
  const valid = (via: 'ca' | 'card'): SignatureCheck => ({
    state: 'valid',
    signer: signerLabel(info, sender),
    fingerprint: info.fingerprint,
    own: false,
    via,
  })
  const cards = await contactCertsFor(ctx.accountId, sender)
  let differentPin = false
  for (const card of cards) {
    const pinned = await certInfo(card)
    if (!pinned.emails.includes(sender)) continue
    if (pinned.fingerprint === info.fingerprint) return valid('card')
    differentPin = true
  }
  if (differentPin) return { state: 'unknownKey', keyId: info.fingerprint, differentPin: true }
  const others = (sd.certificates ?? []).filter((c): c is Certificate => 'subject' in c)
  if (await chainsToRoot(signer, others)) return valid('ca')
  return {
    state: 'unknownKey',
    keyId: info.fingerprint,
    certificate: toBase64(signer.toSchema().toBER()),
  }
}

async function signedDataOf(der: Uint8Array): Promise<SignedData | null> {
  const [pkijs] = await loadPkijs()
  try {
    const info = pkijs.ContentInfo.fromBER(buffer(der))
    return info.contentType === CONTENT.signedData
      ? new pkijs.SignedData({ schema: info.content })
      : null
  } catch {
    return null
  }
}

const RSA_PKCS1 = '1.2.840.113549.1.1.1'
const AES_LENGTH: Readonly<Record<string, number>> = {
  '2.16.840.1.101.3.4.1.2': 16,
  '2.16.840.1.101.3.4.1.22': 24,
  '2.16.840.1.101.3.4.1.42': 32,
}

/*
 * WebCrypto does not expose RSA PKCS#1 v1.5 key transport. Forge handles only
 * that unwrap; WebCrypto handles the message's AES content encryption.
 */
async function decryptPkcs1(
  env: EnvelopedData,
  recipient: KeyTransRecipientInfo,
  pkcs8: Uint8Array,
): Promise<Uint8Array | null> {
  const { default: forge } = await import('node-forge')
  const [, asn] = await loadPkijs()
  const key = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(atob(toBase64(pkcs8))))
  if (!('decrypt' in key)) return null
  const cek = key.decrypt(
    atob(toBase64(recipient.encryptedKey.valueBlock.valueHexView)),
    'RSAES-PKCS1-V1_5',
  )
  const content = env.encryptedContentInfo
  const { algorithmId, algorithmParams } = content.contentEncryptionAlgorithm
  if (
    AES_LENGTH[algorithmId] !== cek.length ||
    !(algorithmParams instanceof asn.OctetString) ||
    !content.encryptedContent
  )
    return null
  const aes = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(cek, (c) => c.charCodeAt(0)),
    'AES-CBC',
    false,
    ['decrypt'],
  )
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-CBC', iv: buffer(algorithmParams.valueBlock.valueHexView) },
      aes,
      content.getEncryptedContent(),
    ),
  )
}

/**
 * Decrypt with whichever stored certificate the message names, if its key
 * is unlocked. 'locked' when the right certificate is stored but locked.
 */
async function decrypt(
  accountId: string,
  env: EnvelopedData,
): Promise<Uint8Array | 'noKey' | 'locked' | 'undecryptable'> {
  const [pkijs] = await loadPkijs()
  const ownCerts = await ownCertificates(accountId)
  if (!ownCerts.length) return 'noKey'
  let locked = false
  for (const own of ownCerts) {
    const cert = await readCertificate(fromBase64(own.certificate))
    if (!cert) continue
    for (const [index, { value: recipient }] of env.recipientInfos.entries()) {
      if (!(recipient instanceof pkijs.KeyTransRecipientInfo)) continue
      if (!(recipient.rid instanceof pkijs.IssuerAndSerialNumber)) continue
      if (
        !recipient.rid.issuer.isEqual(cert.issuer) ||
        !recipient.rid.serialNumber.isEqual(cert.serialNumber)
      ) {
        continue
      }
      const pkcs8 = unlockedKey(accountId, own.fingerprint)
      if (!pkcs8) {
        locked = true
        break
      }
      const algorithm = recipient.keyEncryptionAlgorithm.algorithmId
      try {
        const plain =
          algorithm === RSA_PKCS1
            ? await decryptPkcs1(env, recipient, pkcs8)
            : new Uint8Array(
                await env.decrypt(index, {
                  recipientCertificate: cert,
                  recipientPrivateKey: buffer(pkcs8),
                }),
              )
        if (plain) return plain
      } catch {
        // Damaged, or a key that only looks like it fits: try the next one.
      }
    }
  }
  return locked ? 'locked' : 'undecryptable'
}

/** The inner entity's own signature, when it is an S/MIME `multipart/signed`. */
async function detachedSignature(
  split: NonNullable<ReturnType<typeof splitSmimeSigned>>,
  ctx: Judge,
): Promise<SignatureCheck> {
  const sd = await signedDataOf(split.signature)
  return sd ? judge(sd, buffer(split.signed), ctx) : { state: 'invalid' }
}

export async function openSmime(accountId: string, input: SmimeInput): Promise<SecureView | null> {
  const ctx: Judge = { accountId, sender: input.sender, fromSelf: input.fromSelf }
  const raw = await rawMessage(accountId, input.emailId)
  if (!raw) return { state: 'unavailable' }

  if (input.kind === 'smimeSigned') {
    const split = splitSmimeSigned(raw)
    // Signed below the top level: not this message's signature to report.
    if (!split) return null
    return {
      state: 'open',
      encrypted: false,
      signature: await detachedSignature(split, ctx),
      partial: false,
      content: await parseEntity(split.signed),
    }
  }

  const der = readOpaqueSmime(raw)
  if (!der) return null

  // Opaque signed: the content travels inside the signature.
  const [, asn] = await loadPkijs()
  const sd = await signedDataOf(der)
  if (sd) {
    const inner = sd.encapContentInfo.eContent
    if (!(inner instanceof asn.OctetString)) return { state: 'undecryptable' }
    try {
      return {
        state: 'open',
        encrypted: false,
        signature: await judge(sd, undefined, ctx),
        partial: false,
        content: await parseEntity(new Uint8Array(inner.getValue())),
      }
    } catch {
      return { state: 'undecryptable' }
    }
  }

  try {
    const [pkijs] = await loadPkijs()
    const cms = pkijs.ContentInfo.fromBER(buffer(der))
    if (cms.contentType !== CONTENT.envelopedData) return { state: 'undecryptable' }
    const plain = await decrypt(accountId, new pkijs.EnvelopedData({ schema: cms.content }))
    if (typeof plain === 'string') return { state: plain }
    const opaque = await signedDataOf(readOpaqueSmime(plain) ?? plain)
    const embedded = opaque?.encapContentInfo.eContent
    if (opaque && embedded instanceof asn.OctetString) {
      return {
        state: 'open',
        encrypted: true,
        signature: await judge(opaque, undefined, ctx),
        partial: false,
        content: await parseEntity(new Uint8Array(embedded.getValue())),
      }
    }
    const detached = splitSmimeSigned(plain)
    return {
      state: 'open',
      encrypted: true,
      signature: detached ? await detachedSignature(detached, ctx) : null,
      partial: false,
      content: await parseEntity(detached?.signed ?? plain),
    }
  } catch {
    return { state: 'undecryptable' }
  }
}

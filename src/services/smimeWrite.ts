import type { Certificate } from 'pkijs'
import type { OutgoingEmail } from '../domain/identity'
import type { SecureOptions } from '../domain/secureMail'
import { certCurrent, normalAddress, type OwnCertificate } from '../domain/smime'
import {
  bodyEntity,
  message,
  smimeEncryptedEntity,
  smimeSignedEntity,
  type MimeAttachment,
} from '../lib/mimeBuild'
import { SecureSendError } from './pgpWrite'
import { permitsEmail } from './smimeCertificate'
import {
  certInfo,
  contactCertsFor,
  fromBase64,
  loadPkijs,
  ownCertificates,
  readCertificate,
  signingKey,
  unlockedKey,
} from './smimeKeys'

export async function smimeSender(
  accountId: string,
  email: string,
  options: SecureOptions,
  now = new Date(),
): Promise<{ own: OwnCertificate; cert: Certificate } | null> {
  const address = normalAddress(email)
  const candidates = (await ownCertificates(accountId))
    .filter((own) => own.emails.includes(address) && certCurrent(own, now))
    .sort((a, b) => b.notAfter.localeCompare(a.notAfter))
  for (const own of candidates) {
    const cert = await readCertificate(fromBase64(own.certificate))
    if (!cert) continue
    if (options.sign && !(await permitsEmail(cert, 'sign'))) continue
    if (options.encrypt && !(await permitsEmail(cert, 'encrypt'))) continue
    return { own, cert }
  }
  return null
}

async function recipientCertificate(accountId: string, address: string, now: Date) {
  const candidates = new Map<string, Certificate>()
  for (const cert of await contactCertsFor(accountId, address)) {
    const info = await certInfo(cert)
    if (
      info.emails.includes(address) &&
      certCurrent(info, now) &&
      (await permitsEmail(cert, 'encrypt'))
    ) {
      candidates.set(info.fingerprint, cert)
    }
  }
  // Multiple currently usable pins are ambiguous; never encrypt to both.
  return candidates.size === 1 ? candidates.values().next().value : undefined
}

async function smimeRecipients(accountId: string, addresses: string[], now: Date) {
  const recipients = new Map<string, Certificate>()
  const missing: string[] = []
  for (const address of new Set(addresses.map(normalAddress).filter(Boolean))) {
    const cert = await recipientCertificate(accountId, address, now)
    if (cert) recipients.set(address, cert)
    else missing.push(address)
  }
  return { recipients, missing }
}

export async function recipientsWithoutCertificate(accountId: string, addresses: string[]) {
  return (await smimeRecipients(accountId, addresses, new Date())).missing
}

async function sign(entity: string, cert: Certificate, own: OwnCertificate, pkcs8: Uint8Array) {
  const [pki, asn] = await loadPkijs()
  const data = new TextEncoder().encode(entity)
  const contentType = pki.ContentInfo.DATA
  const chain: Certificate[] = []
  for (const der of own.chain) {
    const candidate = await readCertificate(fromBase64(der))
    if (candidate && !candidate.subject.isEqual(candidate.issuer)) chain.push(candidate)
  }
  const signed = new pki.SignedData({
    version: 1,
    encapContentInfo: new pki.EncapsulatedContentInfo({ eContentType: contentType }),
    certificates: [cert, ...chain],
    signerInfos: [
      new pki.SignerInfo({
        version: 1,
        sid: new pki.IssuerAndSerialNumber({
          issuer: cert.issuer,
          serialNumber: cert.serialNumber,
        }),
        signedAttrs: new pki.SignedAndUnsignedAttributes({
          type: 0,
          attributes: [
            new pki.Attribute({
              type: '1.2.840.113549.1.9.3', // contentType
              values: [new asn.ObjectIdentifier({ value: contentType })],
            }),
            new pki.Attribute({
              type: '1.2.840.113549.1.9.4', // messageDigest
              values: [
                new asn.OctetString({ valueHex: await crypto.subtle.digest('SHA-256', data) }),
              ],
            }),
          ],
        }),
      }),
    ],
  })
  await signed.sign(await signingKey(pkcs8, cert), 0, 'SHA-256', data.buffer)
  const cms = new pki.ContentInfo({
    contentType: pki.ContentInfo.SIGNED_DATA,
    content: signed.toSchema(),
  })
  return smimeSignedEntity(entity, new Uint8Array(cms.toSchema().toBER()))
}

async function encrypt(entity: string, certs: Iterable<Certificate>) {
  const [pki] = await loadPkijs()
  const enveloped = new pki.EnvelopedData()
  const seen: Certificate[] = []
  for (const cert of certs) {
    if (
      seen.some((c) => c.issuer.isEqual(cert.issuer) && c.serialNumber.isEqual(cert.serialNumber))
    ) {
      continue
    }
    enveloped.addRecipientByCertificate(cert, { oaepHashAlgorithm: 'SHA-256' })
    seen.push(cert)
  }
  const algorithm: AesKeyGenParams = { name: 'AES-CBC', length: 256 }
  await enveloped.encrypt(algorithm, new TextEncoder().encode(entity).buffer)
  const cms = new pki.ContentInfo({
    contentType: pki.ContentInfo.ENVELOPED_DATA,
    content: enveloped.toSchema(),
  })
  return smimeEncryptedEntity(new Uint8Array(cms.toSchema().toBER()))
}

/** Build the protected MIME before the raw-send action can enter the queue. */
export async function buildSmimeMessage(
  accountId: string,
  mail: OutgoingEmail,
  files: MimeAttachment[],
  options: SecureOptions,
  now = new Date(),
): Promise<string> {
  if (!options.encrypt && !options.sign) throw new Error('nothing to sign or encrypt')
  if (options.encrypt && mail.bcc.length) throw new SecureSendError({ kind: 'blindCopy' })
  const sender = await smimeSender(accountId, mail.from.email, options, now)
  if (!sender) throw new SecureSendError({ kind: 'noOwnKey' })

  let entity = bodyEntity({ text: mail.text, html: mail.html || null, attachments: files })
  if (options.sign) {
    const key = unlockedKey(accountId, sender.own.fingerprint)
    if (!key) throw new SecureSendError({ kind: 'locked' })
    entity = await sign(entity, sender.cert, sender.own, key)
  }
  if (options.encrypt) {
    const from = normalAddress(mail.from.email)
    const addresses = [...mail.to, ...mail.cc, ...mail.bcc].map((a) => a.email)
    const { recipients, missing } = await smimeRecipients(
      accountId,
      addresses.filter((address) => normalAddress(address) !== from),
      now,
    )
    if (missing.length) throw new SecureSendError({ kind: 'missingKeys', addresses: missing })
    recipients.set(from, sender.cert)
    entity = await encrypt(entity, recipients.values())
  }

  const domain = mail.from.email.split('@')[1] || 'localhost'
  return message(
    {
      from: mail.from,
      replyTo: mail.replyTo,
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject,
      date: now,
      messageId: `${crypto.randomUUID()}@${domain}`,
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      autocrypt: mail.autocrypt,
      requestReceipt: mail.requestReceipt,
    },
    entity,
  )
}

import type { ComposeInit } from '../domain/compose'
import type { EmailAddress, EmailBody, EmailHeader } from '../domain/email'
import type { Identity, OutgoingAttachment, OutgoingEmail } from '../domain/identity'
import { pgpKind } from '../domain/pgp'
import type { SecureOptions, SecureProtocol } from '../domain/secureMail'
import { smimeKind } from '../domain/smime'
import { sanitizeMailHtml } from '../lib/htmlSanitize'
import type { MimeAttachment } from '../lib/mimeBuild'
import { inlineAttachments, inlineParts, partCid } from '../lib/inlineImages'
import { undoSendSeconds } from '../lib/undoSend'
import { db } from '../storage/db'
import { roleMailboxId } from '../storage/mailboxes'
import { openEnvelope, sealPlain } from '../storage/envelope'
import { connectionFor } from '../sync/connections'
import { syncAccount } from '../sync/engine'
import { cancel, enqueue, performNow, type OutboxAction } from '../sync/outbox'
import { ownAutocryptKeydata } from './autocrypt'

/**
 * Store the file locally; upload happens at send time (works offline). With a
 * `cid` it is a picture drawn inside the text rather than a file beside it.
 */
export async function stageAttachment(
  accountId: string,
  file: File,
  cid?: string,
): Promise<OutgoingAttachment> {
  const localKey = crypto.randomUUID()
  const data = await file.arrayBuffer()
  await db.blobCache.put({
    accountId,
    blobId: localKey,
    size: data.byteLength,
    lastAccess: Date.now(),
    payload: sealPlain({ type: file.type || 'application/octet-stream', data }),
  })
  return {
    blobId: null,
    localKey,
    name: file.name,
    type: file.type || 'application/octet-stream',
    size: data.byteLength,
    ...(cid ? { cid } : {}),
  }
}

export interface SendResult {
  /** How long the message can still be taken back; 0 once the server has it. */
  undoSeconds: number
  /** Cancels the send while it is still in its undo window. */
  undo: () => Promise<boolean>
}

/*
 * A scheduled message is handed over at once, since it is the server that
 * waits. Not through the queue: the server may refuse the time (Stalwart's own
 * limit is shorter than the one it advertises), and that has to be said while
 * the composer is still open, not days later next to a message that never went.
 */
async function submit(
  accountId: string,
  action: Extract<OutboxAction, { kind: 'email.send' | 'email.sendRaw' }>,
): Promise<SendResult> {
  if (action.sendAt) {
    await performNow(accountId, action)
    return { undoSeconds: 0, undo: () => Promise.resolve(false) }
  }
  const undoSeconds = undoSendSeconds()
  const seq = await enqueue(accountId, action, { delayMs: undoSeconds * 1000 })
  return { undoSeconds, undo: () => cancel(seq) }
}

/** Calls off a scheduled message; it goes back to Drafts. Throws when it is already out. */
export async function cancelScheduled(accountId: string, submissionId: string): Promise<string> {
  const drafts = await roleMailboxId(accountId, 'drafts')
  const sent = await roleMailboxId(accountId, 'sent')
  const conn = await connectionFor(accountId)
  if (!drafts || !sent || !conn.mail) throw new Error('Drafts/Sent mailbox missing')
  const failure = await conn.mail.cancelSubmission(submissionId, { drafts, sent })
  await syncAccount(accountId).catch(() => {})
  if (failure) throw new Error(failure.description ?? failure.type)
  return drafts
}

export async function sendMail(
  accountId: string,
  identity: Identity,
  fields: {
    to: EmailAddress[]
    cc: EmailAddress[]
    bcc: EmailAddress[]
    subject: string
    html: string
    text: string
    attachments: OutgoingAttachment[]
    inReplyTo?: string[]
    references?: string[]
    requestReceipt?: boolean
    /** The saved draft this was written in; destroyed once the message is out. */
    draftId?: string | null
    /** Encrypt to every recipient, sign with the user's key, or both. */
    secure?: SecureOptions
    /** Have the server hold it until then instead of sending it after the undo window. */
    sendAt?: Date
  },
): Promise<SendResult> {
  const drafts = await roleMailboxId(accountId, 'drafts')
  const sent = await roleMailboxId(accountId, 'sent')
  if (!drafts || !sent) throw new Error('Drafts/Sent mailbox missing')

  const mail: OutgoingEmail = {
    identityId: identity.id,
    from: { name: identity.name || null, email: identity.email },
    replyTo: identity.replyTo,
    to: fields.to,
    cc: fields.cc,
    bcc: fields.bcc,
    subject: fields.subject,
    html: fields.html,
    text: fields.text,
    attachments: fields.attachments,
    inReplyTo: fields.inReplyTo ?? null,
    references: fields.references ?? null,
    requestReceipt: fields.requestReceipt,
    autocrypt: await ownAutocryptKeydata(accountId, identity.email).catch(() => null),
  }
  if (fields.secure?.encrypt || fields.secure?.sign) {
    return sendSecure(
      accountId,
      mail,
      fields.secure,
      { drafts, sent },
      fields.draftId ?? undefined,
      fields.sendAt,
    )
  }
  return submit(accountId, {
    kind: 'email.send',
    mail,
    mailboxIds: { drafts, sent },
    ...(fields.draftId ? { draftId: fields.draftId } : {}),
    ...(fields.sendAt ? { sendAt: fields.sendAt.toISOString() } : {}),
  })
}

/** The bytes of every attachment, from the local stage or from the server. */
async function attachmentBytes(
  accountId: string,
  attachments: OutgoingAttachment[],
): Promise<MimeAttachment[]> {
  const out: MimeAttachment[] = []
  for (const a of attachments) {
    let data: ArrayBuffer | null = null
    if (a.localKey) {
      const cached = await db.blobCache.get([accountId, a.localKey])
      if (cached) data = openEnvelope(cached.payload).data
    }
    if (!data && a.blobId) {
      // A file forwarded from a message, or already uploaded by a draft save.
      const conn = await connectionFor(accountId)
      data = await (await conn.mail!.downloadBlob(a.blobId, a.type, a.name)).arrayBuffer()
    }
    if (!data) throw new Error(`attachment lost: ${a.name}`)
    out.push({ name: a.name, type: a.type, data: new Uint8Array(data), cid: a.cid ?? null })
  }
  return out
}

/*
 * A protected message is finished before it is queued: the queue then holds
 * ciphertext rather than the plaintext, and the unlocked key does not have
 * to still be unlocked whenever the queue gets round to it (after a reload,
 * say, or back online tomorrow). The undo window is the same as ever.
 */
async function sendSecure(
  accountId: string,
  mail: OutgoingEmail,
  secure: SecureOptions,
  mailboxIds: { drafts: string; sent: string },
  draftId: string | undefined,
  sendAt: Date | undefined,
): Promise<SendResult> {
  const files = await attachmentBytes(accountId, mail.attachments)
  const build =
    secure.protocol === 'smime'
      ? (await import('./smimeWrite')).buildSmimeMessage
      : (await import('./pgpWrite')).buildSecureMessage
  const raw = await build(accountId, mail, files, secure, sendAt)
  const rcptTo = [
    ...new Set([...mail.to, ...mail.cc, ...mail.bcc].map((a) => a.email.trim())),
  ].filter(Boolean)
  return submit(accountId, {
    kind: 'email.sendRaw',
    raw,
    identityId: mail.identityId,
    envelope: { mailFrom: mail.from.email, rcptTo },
    mailboxIds,
    ...(draftId ? { draftId } : {}),
    localKeys: mail.attachments.flatMap((a) => (a.localKey ? [a.localKey] : [])),
    ...(sendAt ? { sendAt: sendAt.toISOString() } : {}),
  })
}

/**
 * What a save attempt did. The id alone cannot say: replacing an existing
 * draft answers with the id it was handed, so a failure and a success look
 * identical from outside. The autosave can ignore `ok` (it tries again on the
 * next change), the Save button cannot — it has to report rather than draw a
 * "saved" the server never agreed to.
 */
export interface DraftSaveResult {
  /** The draft's id afterwards: the new one, or the old one on failure. */
  id: string | null
  ok: boolean
}

/**
 * Saves a draft to the server; replaces the previous one in the same call.
 *
 * Attachments and inline pictures go into the draft too, so closing the
 * window or opening the draft elsewhere keeps them. One that is only staged
 * locally is uploaded first, once: its `blobId` is written onto the object the
 * composer holds, so the next autosave reuses it. The local copy stays until
 * the real send, which uploads it afresh (see `email.send` in the outbox).
 */
export async function saveDraft(
  accountId: string,
  identity: Identity,
  fields: {
    to: EmailAddress[]
    cc: EmailAddress[]
    bcc: EmailAddress[]
    subject: string
    html: string
    text: string
    attachments?: OutgoingAttachment[]
    inReplyTo?: string[]
    references?: string[]
    requestReceipt?: boolean
  },
  replaceId: string | null,
): Promise<DraftSaveResult> {
  const unsaved = { id: replaceId, ok: false }
  if (!navigator.onLine) return unsaved
  const drafts = await roleMailboxId(accountId, 'drafts')
  if (!drafts) return unsaved
  const conn = await connectionFor(accountId)
  if (!conn.mail) return unsaved
  const mail: OutgoingEmail = {
    identityId: identity.id,
    from: { name: identity.name || null, email: identity.email },
    replyTo: identity.replyTo,
    to: fields.to,
    cc: fields.cc,
    bcc: fields.bcc,
    subject: fields.subject,
    html: fields.html,
    text: fields.text,
    attachments: fields.attachments ?? [],
    inReplyTo: fields.inReplyTo ?? null,
    references: fields.references ?? null,
    requestReceipt: fields.requestReceipt,
  }
  try {
    for (const a of mail.attachments) {
      if (a.blobId || !a.localKey) continue
      const cached = await db.blobCache.get([accountId, a.localKey])
      if (!cached) return unsaved
      const { data, type } = openEnvelope(cached.payload)
      a.blobId = (await conn.mail.uploadBlob(data, type)).blobId
    }
    const id = await conn.mail.saveDraft(mail, drafts, replaceId)
    return id ? { id, ok: true } : unsaved
  } catch {
    return unsaved
  }
}

/** Remove an autosaved draft (after the real send is queued). */
export async function discardDraft(accountId: string, draftId: string): Promise<void> {
  await enqueue(accountId, { kind: 'email.destroy', ids: [draftId] })
  await db.emails.delete([accountId, draftId])
}

/**
 * What someone typed — or pasted — in a recipient field, as addresses.
 *
 * `Ada Lovelace <ada@example.com>` is the form every other mail client puts
 * on the clipboard, and it used to travel into the message whole: the display
 * name ended up inside the address. The server does not refuse that, it
 * writes it down — a message went out addressed to
 * `Ada Lovelace <ada@example.com` with the stray `>` as the name, and nothing
 * said so until it bounced.
 *
 * Separators inside quotes are left alone, so `"Lovelace, Ada" <ada@x>` stays
 * one recipient rather than becoming two broken ones.
 */
export function parseAddresses(input: string): EmailAddress[] {
  const parts = input.match(/(?:"[^"]*"|[^,;])+/g) ?? []
  const out: EmailAddress[] = []
  for (const part of parts) {
    const segment = part.trim()
    if (!segment.includes('@')) continue
    const angled = /^(.*)<([^<>]+)>$/.exec(segment)
    if (angled) {
      const email = angled[2]!.trim()
      if (!email.includes('@')) continue
      // Quotes are the header's own escaping, not part of the name.
      const name = angled[1]!
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .trim()
      out.push({ name: name || null, email })
    } else {
      out.push({ name: null, email: segment })
    }
  }
  return out
}

function quoteHeaderLine(h: EmailHeader): string {
  const from = h.from[0]
  const who = from ? (from.name ? `${from.name} <${from.email}>` : from.email) : '?'
  return `On ${new Date(h.receivedAt).toLocaleString()}, ${who} wrote:`
}

function bodyAsHtml(body: EmailBody | null): string {
  if (body?.html) return sanitizeMailHtml(body.html)
  const text = body?.text ?? ''
  return `<pre>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`
}

/**
 * A draft's stored body as editor content. Plain text becomes paragraphs and
 * line breaks rather than the `<pre>` a quoted body gets: this is text you are
 * about to go on writing, and the editor would turn a `<pre>` into a code
 * block.
 */
function draftBodyHtml(body: EmailBody | null): string {
  if (body?.html) return sanitizeMailHtml(body.html)
  const text = body?.text ?? ''
  if (!text.trim()) return ''
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

/**
 * Reopens an existing draft in the compose window.
 *
 * A draft is the one message in the app that is not finished: it has to come
 * back as editable fields rather than as a rendered body, or the only thing
 * you can do with it is look at it. The draft's own id travels with it, so
 * autosave replaces that message rather than leaving a second copy behind and
 * sending destroys it (see `sendMail` plus `discardDraft` in Compose).
 *
 * Attachments come back by blob id — they already live on the server, so
 * nothing is re-uploaded; `size` is what the part reports. Pictures the HTML
 * draws (`cid:`) come back as inline images rather than attachments: listing
 * them as files as well would send each one twice.
 */
export function buildDraftInit(header: EmailHeader, body: EmailBody | null): ComposeInit {
  return {
    from: header.from[0],
    to: header.to,
    cc: header.cc,
    // Bcc is not part of a delivered message and therefore not in the header;
    // the body fetch asks for it explicitly, and an older cached body has none.
    bcc: body?.bcc ?? [],
    subject: header.subject ?? '',
    bodyHtml: draftBodyHtml(body),
    draftId: header.id,
    inReplyTo: body?.inReplyTo ?? undefined,
    references: body?.references ?? undefined,
    attachments: fileAttachments(body),
    inlineImages: body ? inlineAttachments(body) : [],
    requestReceipt: Boolean(body?.receiptTo?.length),
  }
}

/** A message's attachments other than the pictures its HTML draws, ready to send again. */
export function fileAttachments(body: EmailBody | null): OutgoingAttachment[] {
  if (!body) return []
  const inline = inlineParts(body)
  return body.attachments
    .filter((a) => a.blobId && !inline.has(partCid(a) ?? ''))
    .map((a) => ({
      blobId: a.blobId,
      localKey: null,
      name: a.name ?? 'attachment',
      type: a.type,
      size: a.size,
    }))
}

/**
 * The quoted original, header line and all.
 *
 * Exported because it is built twice: here when the body is already cached,
 * and again by the composer when it had to fetch it (see `quoteSource`).
 */
export function quoteBlock(
  header: EmailHeader,
  body: EmailBody,
  mode: 'reply' | 'replyAll' | 'forward',
): string {
  const quoted = `<blockquote>${bodyAsHtml(body)}</blockquote>`
  return mode === 'forward'
    ? `<p>---------- Forwarded message ----------<br>${quoteHeaderLine(header)}</p>${quoted}`
    : `<p>${quoteHeaderLine(header)}</p>${quoted}`
}

/** An opaque S/MIME message is treated as encrypted until its CMS type is known. */
export function replyEncryption(body: EmailBody): SecureProtocol | undefined {
  const pgp = pgpKind(body)
  if (pgp === 'mimeEncrypted' || pgp === 'inlineEncrypted') return 'pgp'
  if (smimeKind(body) === 'smimeMime') return 'smime'
}

export function buildReply(
  accountId: string,
  header: EmailHeader,
  body: EmailBody | null,
  mode: 'reply' | 'replyAll' | 'forward',
  ownEmail: string,
): ComposeInit {
  const subjectPrefix = mode === 'forward' ? 'Fwd: ' : 'Re: '
  const baseSubject = header.subject?.replace(/^(re|fwd?):\s*/i, '') ?? ''
  /*
   * No body yet means the quote is not lost, only late: the composer opens
   * now and appends it when the fetch lands. Waiting here instead would stall
   * the window, and quoting nothing — which is what this used to do — silently
   * drops the message being answered.
   */
  const quotedHtml = body ? quoteBlock(header, body, mode) : undefined
  const quoteSource = body ? undefined : { accountId, header, mode }
  /*
   * The header first, because it is always in the local store; the body only
   * for messages whose header was cached before it carried these. Taking them
   * from the body alone meant that replying before the body had been fetched —
   * from the list by keyboard, or from a reading pane still showing its
   * skeleton — produced a message with no In-Reply-To and no References, which
   * the server has nothing to thread on.
   */
  const messageId = header.messageId ?? body?.messageId ?? null
  const references = [...(header.references ?? body?.references ?? []), ...(messageId ?? [])]

  // The quote's pictures travel with it; without them it is a page of broken images.
  const inlineImages = body ? inlineAttachments(body) : undefined

  if (mode === 'forward') {
    return {
      subject: subjectPrefix + baseSubject,
      quotedHtml,
      quoteSource,
      references: references.length ? references : undefined,
      // A forward passes the files on too — that is usually why it is sent.
      // Each stays removable in the composer like any other attachment.
      attachments: fileAttachments(body),
      inlineImages,
    }
  }

  const notMe = (a: EmailAddress) => a.email.toLowerCase() !== ownEmail.toLowerCase()
  const to = header.from.length ? header.from : header.to.filter(notMe)
  const cc =
    mode === 'replyAll'
      ? [...header.to, ...header.cc]
          .filter(notMe)
          .filter((a) => !to.some((t) => t.email === a.email))
      : []
  const encrypt = body && replyEncryption(body)
  return {
    to,
    cc,
    ...(encrypt ? { encrypt } : {}),
    subject: subjectPrefix + baseSubject,
    quotedHtml,
    quoteSource,
    inlineImages,
    inReplyTo: messageId ?? undefined,
    references: references.length ? references : undefined,
  }
}

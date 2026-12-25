/*
 * The compose window's fields as one typed value, and the pure steps between
 * them and what goes to the server. Nothing here touches React, the editor or
 * the network: the editor's HTML and text come in as plain strings.
 */
import type { EmailAddress } from '../../../domain/email'
import type { ComposeInit } from '../../../domain/compose'
import type { OutgoingAttachment } from '../../../domain/identity'
import { isInlineImageType, stillReferenced } from '../../../lib/inlineImages'
import type { SecureOptions, SecureProtocol } from '../../../domain/secureMail'
import { parseAddresses, type DraftSaveResult } from '../../../services/send'

export interface ComposeForm {
  identityId: string
  /** Recipient fields as typed: comma-separated, parsed only on the way out. */
  to: string
  cc: string
  bcc: string
  showCc: boolean
  showBcc: boolean
  subject: string
  /** What the user asked for, even when the needed key is unavailable. */
  secure: SecureOptions
  /** Ask the recipients for a read receipt. */
  requestReceipt: boolean
  /** Files beside the text. */
  attachments: OutgoingAttachment[]
  /*
   * Pictures drawn in the text. Kept apart from the attachment chips: they are
   * shown where they sit in the message, and one whose `<img>` is deleted is
   * simply left out when the message is saved or sent (`stillReferenced`).
   */
  inlineImages: OutgoingAttachment[]
}

export type ComposeField = 'identityId' | 'to' | 'cc' | 'bcc' | 'subject'

export type ComposeAction =
  | { type: 'set'; field: ComposeField; value: string }
  /** The first identity, unless one is chosen already. */
  | { type: 'defaultIdentity'; identityId: string }
  | { type: 'showCc' }
  | { type: 'showBcc' }
  | { type: 'secure'; value: SecureOptions }
  | { type: 'requestReceipt'; value: boolean }
  | { type: 'addAttachments'; attachments: OutgoingAttachment[] }
  | { type: 'removeAttachment'; index: number }
  | { type: 'addInlineImages'; images: OutgoingAttachment[] }

export function addressesToString(list: EmailAddress[] | undefined): string {
  return (list ?? []).map((a) => a.email).join(', ')
}

export function initialComposeForm(init: ComposeInit): ComposeForm {
  return {
    identityId: '',
    to: addressesToString(init.to),
    cc: addressesToString(init.cc),
    bcc: addressesToString(init.bcc),
    showCc: Boolean(init.cc?.length),
    showBcc: Boolean(init.bcc?.length),
    subject: init.subject ?? '',
    // A reply to an encrypted message starts out encrypted.
    secure: { protocol: init.encrypt, encrypt: Boolean(init.encrypt), sign: Boolean(init.encrypt) },
    requestReceipt: init.requestReceipt ?? false,
    attachments: init.attachments ?? [],
    inlineImages: init.inlineImages ?? [],
  }
}

export function composeFormReducer(form: ComposeForm, action: ComposeAction): ComposeForm {
  switch (action.type) {
    case 'set':
      return { ...form, [action.field]: action.value }
    case 'defaultIdentity':
      return form.identityId ? form : { ...form, identityId: action.identityId }
    case 'showCc':
      return { ...form, showCc: true }
    case 'showBcc':
      return { ...form, showBcc: true }
    case 'secure':
      return { ...form, secure: action.value }
    case 'requestReceipt':
      return { ...form, requestReceipt: action.value }
    case 'addAttachments':
      return { ...form, attachments: [...form.attachments, ...action.attachments] }
    case 'removeAttachment':
      return { ...form, attachments: form.attachments.filter((_, i) => i !== action.index) }
    case 'addInlineImages':
      return { ...form, inlineImages: [...form.inlineImages, ...action.images] }
  }
}

/** Resolve only the default: losing a key must never downgrade requested protection. */
export function effectiveSecure(
  form: ComposeForm,
  available: readonly SecureProtocol[],
): SecureOptions & { readonly protocol: SecureProtocol } {
  return { ...form.secure, protocol: form.secure.protocol ?? available[0] ?? 'pgp' }
}

/** Every recipient across To, Cc and Bcc — whose keys an encrypted message needs. */
export function allRecipients(form: ComposeForm): EmailAddress[] {
  return [...parseAddresses(form.to), ...parseAddresses(form.cc), ...parseAddresses(form.bcc)]
}

/** The editor's content at the moment of saving or sending. */
export interface ComposeContent {
  html: string
  text: string
}

/** What a draft save and a send both carry. */
export interface OutgoingFields {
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
}

/**
 * The message as the form describes it: files beside the text, plus only the
 * pictures the text still refers to, and the threading headers the window was
 * opened with.
 */
export function toOutgoingEmail(
  form: ComposeForm,
  content: ComposeContent,
  thread: Pick<ComposeInit, 'inReplyTo' | 'references'>,
): OutgoingFields {
  return {
    to: parseAddresses(form.to),
    cc: parseAddresses(form.cc),
    bcc: parseAddresses(form.bcc),
    subject: form.subject,
    html: content.html,
    text: content.text,
    attachments: [...form.attachments, ...stillReferenced(content.html, form.inlineImages)],
    inReplyTo: thread.inReplyTo,
    references: thread.references,
    requestReceipt: form.requestReceipt,
  }
}

/**
 * Where a draft save leaves the window. Saving replaces the message under a
 * new id, so the reading pane behind has to follow from the old one — but only
 * after a save that worked and actually moved it.
 */
export function afterDraftSave(
  previous: string | null,
  result: DraftSaveResult,
): { draftId: string | null; moved: { from: string; to: string } | null } {
  const moved =
    result.ok && result.id && previous && result.id !== previous
      ? { from: previous, to: result.id }
      : null
  return { draftId: result.id, moved }
}

/** Files from a paste or a drop, split into pictures for the text and files to attach. */
export function splitFiles(files: FileList | File[] | null | undefined): {
  images: File[]
  others: File[]
} {
  const list = Array.from(files ?? [])
  return {
    images: list.filter((f) => isInlineImageType(f.type)),
    others: list.filter((f) => !isInlineImageType(f.type)),
  }
}

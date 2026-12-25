import type { EmailAddress } from './email'

export interface Identity {
  id: string
  name: string
  email: string
  replyTo: EmailAddress[] | null
  /** Plain-text signature; empty when there is none. */
  textSignature: string
  /** The same signature as HTML; empty when only the plain text is set. */
  htmlSignature: string
  mayDelete: boolean
}

export interface IdentityEdit {
  /** Omitted to create a new identity. */
  id?: string
  name: string
  /** Fixed once created (RFC 8621 §6), so an update leaves it alone. */
  email: string
  replyTo: EmailAddress[] | null
  /** Omitted to leave the stored signature as it is. */
  signature?: { text: string; html: string }
}

export interface OutgoingAttachment {
  /** Server blob id once uploaded; local drafts may carry raw bytes instead. */
  blobId: string | null
  /** Key into blobCache while the attachment is only local. */
  localKey: string | null
  name: string
  type: string
  size: number
  /**
   * Set for a picture drawn inside the HTML (`<img src="cid:…">`) rather than
   * attached beside it: it goes out with `Content-Disposition: inline` and
   * this Content-ID. See lib/inlineImages.ts.
   */
  cid?: string | null
}

export interface OutgoingEmail {
  identityId: string
  from: EmailAddress
  replyTo?: EmailAddress[] | null
  to: EmailAddress[]
  cc: EmailAddress[]
  bcc: EmailAddress[]
  subject: string
  text: string
  html: string
  attachments: OutgoingAttachment[]
  inReplyTo: string[] | null
  references: string[] | null
  /**
   * The sender's public key for the Autocrypt header, as base64 `keydata`
   * (issue #101). Absent when the user has no key for the From address.
   */
  autocrypt?: string | null
  /** Ask the recipients' clients for a read receipt, sent to the From address. */
  requestReceipt?: boolean
}

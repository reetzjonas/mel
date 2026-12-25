import type { EmailAddress, EmailHeader } from './email'
import type { OutgoingAttachment } from './identity'
import type { SecureProtocol } from './secureMail'

/** What a compose window starts out with. */
export interface ComposeInit {
  /** Who a reopened draft was being sent as; without it the first identity is used. */
  from?: EmailAddress
  to?: EmailAddress[]
  cc?: EmailAddress[]
  bcc?: EmailAddress[]
  subject?: string
  /** Quoted original, appended below the cursor. */
  quotedHtml?: string
  /**
   * Set instead of `quotedHtml` when the message being answered had no body
   * cached yet. The composer opens at once and fetches it, then appends the
   * quote — replying to a message that has just arrived used to quote nothing
   * at all, because the body was still on its way.
   */
  quoteSource?: {
    accountId: string
    header: EmailHeader
    mode: 'reply' | 'replyAll' | 'forward'
  }
  /**
   * The editor's whole starting content — a draft being picked up again,
   * rather than a quote written underneath a fresh message. Kept apart from
   * `quotedHtml` because the two differ in where the cursor goes and in
   * whether an empty paragraph is prepended.
   */
  bodyHtml?: string
  /** A reopened draft that asks for a read receipt. */
  requestReceipt?: boolean
  /** Start out encrypted and signed: a reply to a message that was encrypted. */
  encrypt?: SecureProtocol
  /**
   * The existing draft this compose window continues. Autosave replaces that
   * message instead of creating a second one, and sending destroys it.
   */
  draftId?: string
  inReplyTo?: string[]
  references?: string[]
  attachments?: OutgoingAttachment[]
  /**
   * Pictures the starting content refers to by `cid:` — a reopened draft's
   * own, or the ones inside a quoted message. Already on the server, so they
   * travel by blob id; one the writer deletes from the text is left out.
   */
  inlineImages?: OutgoingAttachment[]
}

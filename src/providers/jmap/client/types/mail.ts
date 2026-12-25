// JMAP Mail types (RFC 8621), subset used by the provider.

export interface JmapMailbox {
  id: string
  name: string
  parentId: string | null
  role: string | null
  sortOrder: number
  totalEmails: number
  unreadEmails: number
  totalThreads: number
  unreadThreads: number
  myRights: {
    mayReadItems: boolean
    mayAddItems: boolean
    mayRemoveItems: boolean
    maySetSeen: boolean
    maySetKeywords: boolean
    mayCreateChild: boolean
    mayRename: boolean
    mayDelete: boolean
    maySubmit: boolean
  }
  isSubscribed: boolean
}

export interface JmapEmailAddress {
  name: string | null
  email: string
}

export interface JmapEmailBodyPart {
  partId: string | null
  blobId: string | null
  size: number
  name: string | null
  type: string
  charset?: string | null
  disposition: string | null
  cid: string | null
  subParts?: JmapEmailBodyPart[] | null
}

export interface JmapEmailBodyValue {
  value: string
  isEncodingProblem?: boolean
  isTruncated?: boolean
}

export interface JmapEmail {
  id: string
  blobId: string
  threadId: string
  messageId?: string[] | null
  references?: string[] | null
  inReplyTo?: string[] | null
  mailboxIds: Record<string, boolean>
  keywords: Record<string, boolean>
  size: number
  receivedAt: string
  sentAt?: string | null
  from?: JmapEmailAddress[] | null
  to?: JmapEmailAddress[] | null
  cc?: JmapEmailAddress[] | null
  bcc?: JmapEmailAddress[] | null
  replyTo?: JmapEmailAddress[] | null
  subject?: string | null
  preview?: string
  hasAttachment?: boolean
  bodyValues?: Record<string, JmapEmailBodyValue>
  textBody?: JmapEmailBodyPart[]
  htmlBody?: JmapEmailBodyPart[]
  attachments?: JmapEmailBodyPart[]
  /** Raw header list, only requested for the metadata view. */
  headers?: Array<{ name: string; value: string }> | null
  /*
   * Unsubscribe headers, in the server's own parsed forms (RFC 8621 §4.1.4):
   * asURLs hands over the <…> list already split, so nothing here has to
   * re-implement header grammar. Fetched with the body rather than in the
   * header set — only an opened message can offer the button, and the header
   * set is read for every message in the mailbox.
   */
  'header:List-Unsubscribe:asURLs'?: string[] | null
  'header:List-Unsubscribe-Post:asText'?: string | null
  /*
   * Autocrypt (issue #101), every one of them: the spec treats two valid
   * headers for the sender as none, so the last one alone would not do.
   */
  'header:Autocrypt:asText:all'?: string[] | null
  'header:Disposition-Notification-To:asAddresses'?: JmapEmailAddress[] | null
}

export interface JmapThread {
  id: string
  emailIds: string[]
}

/** Header-level properties fetched during sync; bodies are fetched on demand. */
/** RFC 8621 §7 EmailSubmission, the properties mel asks for. */
export interface JmapEmailSubmission {
  id: string
  emailId: string
  sendAt?: string
  undoStatus?: 'pending' | 'final' | 'canceled'
  /** Keyed by recipient address; null until the server knows anything. */
  deliveryStatus?: Record<
    string,
    { delivered?: string; smtpReply?: string; displayed?: string }
  > | null
}

export const SUBMISSION_PROPS = ['id', 'emailId', 'sendAt', 'undoStatus', 'deliveryStatus'] as const

export const EMAIL_HEADER_PROPS = [
  'id',
  'blobId',
  'threadId',
  'mailboxIds',
  'keywords',
  'size',
  'receivedAt',
  'sentAt',
  'from',
  'to',
  'cc',
  'subject',
  'preview',
  'hasAttachment',
  /*
   * Threading identifiers travel with the header, not just with the body: a
   * reply composed before the body has been fetched would otherwise go out
   * with no In-Reply-To at all and start its own thread. Two short arrays per
   * message, which is cheap next to `preview`.
   */
  'messageId',
  'references',
] as const

/**
 * Everything the metadata view needs: the raw headers, plus the blob id that
 * makes the original message downloadable. Kept apart from the header and body
 * property sets because a full header list is far too much to sync per message.
 */
export const EMAIL_METADATA_PROPS = ['id', 'blobId', 'headers'] as const

export const EMAIL_BODY_PROPS = [
  'id',
  // For reopening a draft: Bcc never travels with a delivered message, so it
  // is not in the header property set and can only be read back here.
  'bcc',
  'bodyValues',
  'textBody',
  'htmlBody',
  'attachments',
  'messageId',
  'references',
  // Threading for a draft picked up again: the reply it belongs to is only
  // recorded here, nowhere in the header the list is built from.
  'inReplyTo',
  'header:List-Unsubscribe:asURLs',
  'header:List-Unsubscribe-Post:asText',
  'header:Autocrypt:asText:all',
  'header:Disposition-Notification-To:asAddresses',
] as const

/** What Email/parse can say about a message that is not in the store: no ids, folders or keywords. */
export const EMAIL_PARSE_PROPS = [...new Set([...EMAIL_HEADER_PROPS, ...EMAIL_BODY_PROPS])].filter(
  (p) => !['id', 'threadId', 'mailboxIds', 'keywords', 'receivedAt'].includes(p),
)

export interface EmailFilterCondition {
  inMailbox?: string
  inMailboxOtherThan?: string[]
  text?: string
  from?: string
  to?: string
  subject?: string
  body?: string
  hasKeyword?: string
  notKeyword?: string
  hasAttachment?: boolean
  before?: string
  after?: string
}

export interface FilterOperator<C> {
  operator: 'AND' | 'OR' | 'NOT'
  conditions: Array<C | FilterOperator<C>>
}

export type EmailFilter = EmailFilterCondition | FilterOperator<EmailFilterCondition>

export interface Comparator {
  property: string
  isAscending?: boolean
  keyword?: string
}

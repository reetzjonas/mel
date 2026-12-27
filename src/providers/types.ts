import type { Account, AccountCapabilities, Credentials } from '../domain/account'
import type { AddressBook, Contact } from '../domain/contact'
import type { EmailBody, EmailHeader, MailFilter } from '../domain/email'
import type { MessageMetadata } from '../domain/messageMetadata'
import type { Identity, IdentityEdit, OutgoingEmail } from '../domain/identity'
import type { Mailbox } from '../domain/mailbox'
import type { Submission } from '../domain/submission'
import type { SearchQuery } from '../domain/search'
import type {
  Calendar,
  CalendarEvent,
  EventNotification,
  ImportableEvent,
  ParticipationStatus,
} from '../domain/calendar'
import type { FileNode } from '../domain/file'
import type { PrincipalLookup, ShareLevel, ShareList, ShareTarget } from '../domain/sharing'
import type { SieveScript } from '../domain/sieve'
import type { StorageQuota } from '../domain/quota'

/**
 * The portability contract: UI and sync engine depend only on these interfaces
 * and on src/domain types. providers/jmap implements them; future IMAP/Gmail
 * providers implement the same shapes and report their own capabilities.
 */

export interface SyncPage<T> {
  created: T[]
  updated: T[]
  destroyedIds: string[]
  newState: string
  hasMore: boolean
}

export class CannotCalculateChanges extends Error {
  constructor() {
    super('cannotCalculateChanges')
  }
}

export type ProviderErrorKind = 'auth' | 'network' | 'server' | 'protocol' | 'ratelimit'

/**
 * A request the server did not answer the way it should have, in the coarse
 * taxonomy the sync engine acts on. Providers throw it (or a subclass that
 * carries their protocol's own detail); everything above them reads only this.
 */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind
  readonly status?: number
  /** Retry-After in ms, when the server sent one. */
  readonly retryAfterMs?: number

  constructor(
    message: string,
    kind: ProviderErrorKind,
    detail: { status?: number; retryAfterMs?: number } = {},
  ) {
    super(message)
    this.name = 'ProviderError'
    this.kind = kind
    this.status = detail.status
    this.retryAfterMs = detail.retryAfterMs
  }

  get transient(): boolean {
    return this.kind === 'network' || this.kind === 'server' || this.kind === 'ratelimit'
  }
}

export interface SetFailure {
  type: string
  description?: string
  /** Permanent failures are surfaced to the user instead of retried. */
  permanent: boolean
}

export interface SetOutcome {
  updated: string[]
  destroyed: string[]
  failed: Record<string, SetFailure>
}

export interface MailboxEdit {
  create?: { name: string; parentId: string | null; role?: string }
  update?: { id: string; name?: string; parentId?: string | null }
  destroy?: string
  /**
   * JMAP onDestroyRemoveEmails. Without it a mailbox holding mail is refused
   * with mailboxHasEmail. Note it does not delete the mail outright: each
   * message merely loses this mailbox, and only messages that were *nowhere
   * else* cease to exist.
   */
  destroyWithEmails?: boolean
}

export interface QueryOptions {
  limit?: number
  /** Restrict to one mailbox; omit for account-wide search. */
  mailboxId?: string
}

export interface MailProvider {
  /** Full fetch when state is undefined, otherwise delta via changes. */
  syncMailboxes(sinceState?: string): Promise<SyncPage<Mailbox>>
  /** Throws CannotCalculateChanges when the server lost the state. */
  syncEmailHeaders(sinceState: string): Promise<SyncPage<EmailHeader>>
  /**
   * Paged full fetch of all email headers (initial sync / recovery).
   *
   * `total` is what the server says the account holds, so a first login on a
   * large mailbox can say how far along it is instead of showing an empty
   * list; null when the server declines to count.
   */
  listAllEmailHeaders(
    onPage: (page: {
      headers: EmailHeader[]
      state: string
      total: number | null
    }) => Promise<void>,
  ): Promise<string>
  getEmailHeaders(ids: string[]): Promise<EmailHeader[]>
  getEmailBody(id: string): Promise<EmailBody | null>
  /** The message in an uploaded or attached blob, read without storing it; null when it is none. */
  parseEmail(blobId: string): Promise<{ header: EmailHeader; body: EmailBody } | null>
  /** Store the message in a blob in a mailbox, as read. */
  importEmail(blobId: string, mailboxId: string): Promise<SetFailure | null>
  /** Raw headers plus the blob id of the whole message, fetched on demand. */
  getEmailMetadata(id: string): Promise<MessageMetadata | null>

  /** JSON-patch style updates ({"keywords/$seen": true}) and destroys. */
  setEmails(
    updates: Record<string, Record<string, unknown>>,
    destroy: string[],
  ): Promise<SetOutcome>
  /** Ids in a mailbox, newest first, plus the server's total for that mailbox. */
  queryMailboxIds(
    mailboxId: string,
    limit: number,
    view?: MailFilter,
  ): Promise<{ ids: string[]; total: number }>
  editMailbox(edit: MailboxEdit): Promise<{ id: string | null; failure: SetFailure | null }>
  identities(): Promise<Identity[]>
  saveIdentity(edit: IdentityEdit): Promise<SetFailure | null>
  destroyIdentity(id: string): Promise<SetFailure | null>
  uploadBlob(data: Blob | ArrayBuffer, type: string): Promise<{ blobId: string; size: number }>
  /**
   * Create the message and submit it in one request (moves it to Sent). With
   * `sendAt` (an ISO date) the server holds it back until then.
   */
  sendEmail(
    mail: OutgoingEmail,
    mailboxIds: { drafts: string; sent: string },
    sendAt?: string,
  ): Promise<void>
  /**
   * Send a message mel wrote itself as raw RFC 5322 (OpenPGP mail, whose bytes
   * the server must not rebuild). Same Drafts-then-Sent path as sendEmail.
   */
  sendRawEmail(
    raw: string,
    envelope: { mailFrom: string; rcptTo: string[] },
    identityId: string,
    mailboxIds: { drafts: string; sent: string },
    sendAt?: string,
  ): Promise<void>
  /** Send the read receipt a message asks for, and mark the message as answered. */
  sendReadReceipt(receipt: {
    emailId: string
    identityId: string
    subject: string
    text: string
  }): Promise<SetFailure | null>
  /** Call off a held message and put it back in Drafts; a failure when it is already out. */
  cancelSubmission(
    submissionId: string,
    mailboxIds: { drafts: string; sent: string },
  ): Promise<SetFailure | null>
  /**
   * What became of messages sent since `after` (an ISO date), newest first;
   * null when the server cannot say.
   */
  recentSubmissions(after: string): Promise<Submission[] | null>
  /** Persist a draft (replacing a previous autosave); returns the new draft id. */
  saveDraft(
    mail: OutgoingEmail,
    draftsMailboxId: string,
    replaceId: string | null,
  ): Promise<string | null>
  /** Server-side search; returns ids in relevance/date order plus snippets. */
  searchEmails(
    filter: SearchQuery,
    opts: QueryOptions,
  ): Promise<{
    ids: string[]
    snippets: Record<string, { subject: string | null; preview: string | null }>
  }>
  getVacation(): Promise<VacationSettings>
  setVacation(v: VacationSettings): Promise<void>
  downloadBlob(blobId: string, type: string, name: string): Promise<Blob>
}

export interface VacationSettings {
  enabled: boolean
  subject: string
  text: string
}

/** One change to the calendar list: exactly one of `create`, `update`, `destroy`. */
export interface CalendarEdit {
  create?: { name: string; color: string | null }
  update?: { id: string; name?: string; color?: string | null }
  destroy?: string
  /** Remove the calendar's events along with it; without this a non-empty one is refused. */
  destroyWithEvents?: boolean
}

export interface CalendarProvider {
  syncCalendars(sinceState?: string): Promise<SyncPage<Calendar>>
  syncEvents(sinceState?: string): Promise<SyncPage<CalendarEvent>>
  /** Those of the events that still exist. */
  getEvents(ids: string[]): Promise<CalendarEvent[]>
  createEvent(event: CalendarEvent): Promise<{ id: string | null; failure: SetFailure | null }>
  updateEvent(event: CalendarEvent): Promise<SetFailure | null>
  /** The events in an uploaded or attached .ics blob; null when it is not one. */
  parseEvents(blobId: string): Promise<ImportableEvent[] | null>
  /**
   * Store them in a calendar in one request, without their attendees and
   * without telling anyone. The results line up with the input.
   */
  importEvents(items: ImportableEvent[], calendarId: string): Promise<Array<SetFailure | null>>
  /** Answer an invitation and let the server notify the organizer. */
  rsvp(
    eventId: string,
    participantId: string,
    status: ParticipationStatus,
  ): Promise<SetFailure | null>
  destroyEvents(ids: string[]): Promise<SetFailure | null>
  /** Other people's changes to events we are part of, newest state first as the server keeps it. */
  syncEventNotifications(sinceState?: string): Promise<SyncPage<EventNotification>>
  /** Dismiss notifications — they are gone from the server for every client. */
  dismissEventNotifications(ids: string[]): Promise<SetFailure | null>
  editCalendar(edit: CalendarEdit): Promise<{ id: string | null; failure: SetFailure | null }>
}

export interface AddressBookEdit {
  create?: { name: string }
  update?: { id: string; name: string }
  destroy?: string
  /** Remove the book's cards along with it; without this a non-empty one is refused. */
  destroyWithContents?: boolean
}

export interface ContactsProvider {
  syncAddressBooks(sinceState?: string): Promise<SyncPage<AddressBook>>
  syncContacts(sinceState?: string): Promise<SyncPage<Contact>>
  /** Those of the cards that still exist. */
  getContacts(ids: string[]): Promise<Contact[]>
  /** One request for the lot; the results line up with the input. */
  createContacts(
    contacts: Contact[],
  ): Promise<Array<{ id: string | null; failure: SetFailure | null }>>
  editAddressBook(edit: AddressBookEdit): Promise<{ id: string | null; failure: SetFailure | null }>
  updateContact(contact: Contact): Promise<SetFailure | null>
  destroyContacts(ids: string[]): Promise<SetFailure | null>
}

export interface NewFile {
  name: string
  /** null creates at the top level of the account. */
  parentId: string | null
  data: Blob | ArrayBuffer
  type: string
}

/** Rename (`name`) and/or move (`parentId`). */
export interface NodeEdit {
  name?: string
  parentId?: string | null
  executable?: boolean
}

/**
 * File storage, where the server offers it (JMAP FileNode).
 *
 * Writes are server-first and have no outbox action: there is no local mirror
 * of the tree to write optimistically into, and the only caller so far wants
 * to know whether the write landed before it does anything else.
 */
export interface FilesProvider {
  /** Full fetch when state is undefined, otherwise delta via changes. */
  syncNodes(sinceState?: string): Promise<SyncPage<FileNode>>
  /** Direct children of a directory; null lists the top level. */
  listChildren(parentId: string | null): Promise<FileNode[]>
  createDirectory(
    name: string,
    parentId: string | null,
  ): Promise<{ id: string | null; failure: SetFailure | null }>
  /** Uploads the content, then creates the node pointing at it. */
  createFile(file: NewFile): Promise<{ id: string | null; failure: SetFailure | null }>
  /** Replace the content of an existing file. */
  writeFileContent(id: string, data: Blob | ArrayBuffer, type: string): Promise<SetFailure | null>
  editNode(id: string, edit: NodeEdit): Promise<SetFailure | null>
  /** Several edits at once; a name already taken at the destination gets a number added. */
  editNodes(edits: Record<string, NodeEdit>): Promise<SetFailure | null>
  /**
   * Copy nodes, parents listed before their children, without sending any content.
   *
   * A node whose parent is not among them lands in `parentId`, numbered if the
   * name is taken there.
   */
  copyNodes(nodes: FileNode[], parentId: string | null): Promise<SetFailure | null>
  /** Id of the Trash, created if need be; null where the server cannot keep one. */
  trash(): Promise<string | null>
  /** For good, and whatever is inside a folder goes with it. */
  destroyNodes(ids: string[]): Promise<SetFailure | null>
  /** null for a node that has no content (a directory). */
  readFile(node: FileNode): Promise<Blob | null>
  /** Content by blob id — for a link that outlived the node it was made from. */
  readBlob(blobId: string, type: string, name: string): Promise<Blob>
  /** The URL the node's content is served from, or null for a directory. */
  downloadHref(node: FileNode): string | null
}

/**
 * The failure types a SieveProvider reports for a script the server will not
 * parse and for deleting the script that is active — the RFC 9661 names,
 * whatever the server itself calls them.
 */
export const SIEVE_INVALID = 'invalidSieve'
export const SIEVE_IS_ACTIVE = 'sieveIsActive'

export interface SieveScriptEdit {
  /** Omitted to create a new script. */
  id?: string
  name: string
  content: string
  /** Make it the one script that runs, once the write succeeds. */
  activate?: boolean
}

/**
 * Server-side mail filtering (RFC 9661).
 *
 * Server-first like files and for the same reason: the script text has to
 * reach the server to mean anything, and the server is also the only thing
 * that can say whether it parses.
 */
export interface SieveProvider {
  listScripts(): Promise<SieveScript[]>
  /** The script text, fetched on demand. */
  readScript(script: SieveScript): Promise<string>
  /** null when it parses; otherwise the server's message, naming the line. */
  validate(content: string): Promise<string | null>
  saveScript(edit: SieveScriptEdit): Promise<{ id: string | null; failure: SetFailure | null }>
  /** null switches filtering off rather than choosing another script. */
  setActive(id: string | null): Promise<SetFailure | null>
  destroyScript(id: string): Promise<SetFailure | null>
}

/**
 * Who else may see a calendar, address book or file (RFC 9670 `shareWith`).
 *
 * Server-first like files: a share means nothing until the server has it, and
 * only the server can say whether the person exists.
 */
export interface SharingProvider {
  findPrincipal(email: string): Promise<PrincipalLookup>
  /** null when the target is gone. */
  shares(target: ShareTarget): Promise<ShareList | null>
  /** `null` takes the person's access away; the others' stay as they are. */
  setShare(
    target: ShareTarget,
    principalId: string,
    level: ShareLevel | null,
  ): Promise<SetFailure | null>
}

export interface QuotaProvider {
  /** null when the server tracks no limit for this account. */
  storage(): Promise<StorageQuota | null>
}

/** What the server encrypts incoming mail with before it stores it, if anything. */
export type ServerEncryptionStatus =
  | { enabled: false }
  /** `publicKey` is the armored key in use; null when the server would not hand it out. */
  | { enabled: true; publicKey: string | null }

/**
 * The server encrypting every incoming message to the account's public key
 * before storing it (Stalwart's "encryption at rest", issue #103). Throws
 * when the server refuses.
 */
export interface ServerEncryptionProvider {
  status(): Promise<ServerEncryptionStatus>
  /** Upload `publicKey` for these addresses and encrypt with it from now on, replacing any earlier key. */
  enable(publicKey: string, emailAddresses: string[]): Promise<void>
  /** Stop encrypting new mail. What is already encrypted stays so. */
  disable(): Promise<void>
}

export interface PushSubscriptionRow {
  id: string
  deviceClientId: string
}

export interface NewPushSubscription {
  deviceClientId: string
  types: string[]
  url: string
  keys: { p256dh: string; auth: string }
}

/**
 * Web Push sent by the server itself (RFC 8620 §7.2 PushSubscription, with the
 * VAPID key of RFC 9749) — no app backend involved.
 */
export interface WebPushProvider {
  /** The key the browser subscribes with; null when the server offers none. */
  applicationServerKey: string | null
  /** This account's subscriptions on every device. */
  list(): Promise<PushSubscriptionRow[]>
  /** Register one; the server then sends a verification through it. Throws when refused. */
  create(subscription: NewPushSubscription): Promise<void>
  /** Confirm one with the code its verification push carried. Throws when refused. */
  verify(id: string, code: string): Promise<void>
  update(ids: string[], change: { types: string[]; expires: string }): Promise<void>
  destroy(ids: string[]): Promise<void>
}

export interface PushInfo {
  eventSourceUrl: string
  /** fetch with the account's authorisation, renewed as needed — for the event stream. */
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}

export interface ProviderConnection {
  account: Account
  capabilities: AccountCapabilities
  mail: MailProvider | null
  contacts: ContactsProvider | null
  calendars: CalendarProvider | null
  files: FilesProvider | null
  sieve: SieveProvider | null
  sharing: SharingProvider | null
  quota: QuotaProvider | null
  serverEncryption: ServerEncryptionProvider | null
  push: PushInfo | null
  webPush: WebPushProvider | null
}

export interface OAuthLogin {
  /** A host name or the server's own address. */
  server: string
  username?: string
  clientId?: string
  signal?: AbortSignal
}

/**
 * Everywhere `server` is taken below, a bare host name and the address a
 * stored account remembers (`Account.sessionUrl`) both work.
 */
export interface Provider {
  kind: Account['provider']
  /** Validate credentials against a server and derive the account object. */
  connect(server: string, creds: Credentials, localId: string): Promise<ProviderConnection>
  /** Re-open a connection for a stored account. */
  open(account: Account, creds: Credentials): Promise<ProviderConnection>
  /** Where a server for this email address conventionally lives, most likely first. */
  discoveryCandidates(email: string): string[]
  /** The servers the address's domain names in DNS; asks a public resolver, so opt-in only. */
  dnsCandidates(email: string): Promise<string[]>
  /**
   * A password traded for a refresh token where the server offers a token
   * login; the credentials unchanged otherwise. Throws `TotpRequired` when the
   * server wants a one-time code as well.
   */
  preferTokens(server: string, creds: Credentials, totp?: string): Promise<Credentials>
  /** The account these credentials sign in to, or null when the server names none. */
  remoteAccountId(server: string, creds: Credentials): Promise<string | null>
  /** Sign in through the server's own page. Call it straight from the click: it opens a window. */
  oauthLogin(login: OAuthLogin): Promise<Credentials>
  /** Whether the server offers sign-in through its own page; false once `signal` aborts. */
  offersBrowserOAuth(server: string, signal: AbortSignal): Promise<boolean>
  /**
   * Called when a renewal comes with new credentials (a rotated refresh token),
   * so the stored ones can be replaced; `previous` is the secret they replace.
   */
  onCredentialsRotated(listener: (previous: string, creds: Credentials) => void): void
}

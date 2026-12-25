import { autocryptValue } from '../../domain/autocrypt'
import { Keyword, type EmailHeader } from '../../domain/email'
import type { Identity } from '../../domain/identity'
import type { Mailbox } from '../../domain/mailbox'
import { isGroup, type SearchQuery } from '../../domain/search'
import { type MailProvider, type SetOutcome } from '../types'
import { Batch, chunkIds } from './client/request'
import { PERMANENT_SET_ERRORS, toSetFailure } from './client/errors'
import type { Transport } from './client/transport'
import {
  Cap,
  type CoreCapability,
  type GetResponse,
  type QueryResponse,
  type SetError,
  type SetResponse,
} from './client/types/core'
import {
  EMAIL_BODY_PROPS,
  EMAIL_HEADER_PROPS,
  EMAIL_METADATA_PROPS,
  EMAIL_PARSE_PROPS,
  SUBMISSION_PROPS,
  type EmailFilter,
  type JmapEmail,
  type JmapEmailSubmission,
  type JmapMailbox,
} from './client/types/mail'
import { toEmailBody, toEmailHeader, toMailbox, toSubmission } from './mappers/mail'
import { fetchChanges, syncCollection } from './collectionSync'

const USING = [Cap.core, Cap.mail]
const USING_SUBMIT = [Cap.core, Cap.mail, Cap.submission]
/** The most submissions read back per sync; the newest win. */
const RECENT_SUBMISSIONS = 100
/** Page size when walking a whole mailbox for a bulk selection. */
const BULK_QUERY_PAGE = 1000

/** Set-error types that will not succeed on retry, beyond the common ones. */
const PERMANENT = new Set([
  ...PERMANENT_SET_ERRORS,
  'tooLarge',
  'singleton',
  /*
   * EmailSubmission/set's own (RFC 8621 §7.5): the addresses or the sender
   * are wrong, and sending the same message again changes neither. Not
   * `forbiddenToSend`, which the RFC words as "right now" and a server may
   * use for a rate limit.
   */
  'invalidEmail',
  'tooManyRecipients',
  'noRecipients',
  'invalidRecipients',
  'forbiddenMailFrom',
  'forbiddenFrom',
])

export function jmapSearchFilter(q: SearchQuery, mailboxId?: string): EmailFilter {
  const mapped = mapQuery(q)
  if (mailboxId) return { operator: 'AND', conditions: [{ inMailbox: mailboxId }, mapped] }
  return mapped
}

function mapQuery(q: SearchQuery): EmailFilter {
  if (isGroup(q)) {
    return { operator: q.op, conditions: q.children.map(mapQuery) }
  }
  const conds: EmailFilter[] = []
  if (q.text) conds.push({ text: q.text })
  if (q.from) conds.push({ from: q.from })
  if (q.to) conds.push({ to: q.to })
  if (q.subject) conds.push({ subject: q.subject })
  if (q.hasAttachment !== undefined) conds.push({ hasAttachment: q.hasAttachment })
  if (q.isUnread !== undefined)
    conds.push(q.isUnread ? { notKeyword: '$seen' } : { hasKeyword: '$seen' })
  if (q.isFlagged) conds.push({ hasKeyword: '$flagged' })
  if (q.before) conds.push({ before: `${q.before}T00:00:00Z` })
  if (q.after) conds.push({ after: `${q.after}T00:00:00Z` })
  if (conds.length === 0) return {}
  if (conds.length === 1) return conds[0]!
  return { operator: 'AND', conditions: conds }
}

type OutgoingAttachment = import('../../domain/identity').OutgoingAttachment

function filePart(a: OutgoingAttachment): Record<string, unknown> {
  return { blobId: a.blobId, type: a.type, name: a.name, disposition: 'attachment' }
}

/**
 * The body of an outgoing message, as Email/set properties.
 *
 * Without inline pictures the RFC 8621 shorthand (`textBody`, `htmlBody`,
 * `attachments`) is enough. With them the structure is spelled out, because
 * the shorthand leaves where they go to the server — and Stalwart puts them
 * loose into the multipart/mixed beside the files, where Apple Mail and
 * Outlook list them as attachments instead of drawing them. Spelled out:
 *
 *   multipart/mixed              (only when there are files)
 *   ├─ multipart/alternative
 *   │  ├─ text/plain
 *   │  └─ multipart/related
 *   │     ├─ text/html
 *   │     └─ image/* (inline, Content-ID) …
 *   └─ files …
 */
export function outgoingBody(mail: {
  text: string
  html: string
  attachments: OutgoingAttachment[]
}): Record<string, unknown> {
  const bodyValues = { t: { value: mail.text }, h: { value: mail.html } }
  const inline = mail.attachments.filter((a) => a.cid)
  const files = mail.attachments.filter((a) => !a.cid)
  if (!inline.length) {
    return {
      bodyValues,
      textBody: [{ partId: 't', type: 'text/plain' }],
      htmlBody: [{ partId: 'h', type: 'text/html' }],
      attachments: files.length ? files.map(filePart) : undefined,
    }
  }
  const related = {
    type: 'multipart/related',
    subParts: [
      { partId: 'h', type: 'text/html' },
      ...inline.map((a) => ({
        blobId: a.blobId,
        type: a.type,
        name: a.name,
        disposition: 'inline',
        cid: a.cid,
      })),
    ],
  }
  const alternative = {
    type: 'multipart/alternative',
    subParts: [{ partId: 't', type: 'text/plain' }, related],
  }
  return {
    bodyValues,
    bodyStructure: files.length
      ? { type: 'multipart/mixed', subParts: [alternative, ...files.map(filePart)] }
      : alternative,
  }
}

/** The move that turns a draft into sent mail, or back. */
function moveDraft(from: string, to: string, draft: true | null): Record<string, unknown> {
  return { [`mailboxIds/${from}`]: null, [`mailboxIds/${to}`]: true, 'keywords/$draft': draft }
}

/** RFC 8621 envelope; with `sendAt` the server holds the message until then (RFC 4865). */
function envelopeFor(mailFrom: string, rcptTo: string[], sendAt?: string) {
  return {
    mailFrom: {
      email: mailFrom,
      // Whole seconds: the parameter is an RFC 3339 time without a fraction.
      ...(sendAt ? { parameters: { HOLDUNTIL: sendAt.replace(/\.\d+Z$/, 'Z') } } : {}),
    },
    rcptTo: rcptTo.map((email) => ({ email })),
  }
}

/** JSON Email object for a new message, which starts out as a draft either way. */
function buildDraftObject(
  mail: import('../../domain/identity').OutgoingEmail,
  draftsMailboxId: string,
): Record<string, unknown> {
  return {
    mailboxIds: { [draftsMailboxId]: true },
    keywords: { $seen: true, $draft: true },
    from: [mail.from],
    replyTo: mail.replyTo?.length ? mail.replyTo : undefined,
    to: mail.to.length ? mail.to : undefined,
    cc: mail.cc.length ? mail.cc : undefined,
    bcc: mail.bcc.length ? mail.bcc : undefined,
    subject: mail.subject,
    inReplyTo: mail.inReplyTo ?? undefined,
    references: mail.references ?? undefined,
    ...(mail.requestReceipt
      ? { 'header:Disposition-Notification-To:asAddresses': [mail.from] }
      : {}),
    ...outgoingBody(mail),
  }
}

export function createJmapMail(
  transport: Transport,
  accountId: string,
  limits: CoreCapability,
  uploadUrl: string,
  downloadUrl: string,
): MailProvider {
  const batch = () => new Batch(transport, USING)

  /*
   * What follows a create-and-submit request, for both send paths. The
   * message half went through and the submission did not: the server keeps
   * the message in Drafts (onSuccessUpdateEmail never ran), and every retry
   * would add another. The draft the message was written in, if it was
   * autosaved, is a different one and stays for fixing it.
   */
  async function settleSubmission(created: string | undefined, notCreated: SetError | undefined) {
    if (!notCreated) return
    if (created) {
      const cleanup = new Batch(transport, USING)
      cleanup.call('Email/set', { accountId, destroy: [created] })
      // Best effort: the refusal is what the caller has to hear about.
      await cleanup.send().catch(() => {})
    }
    const f = toSetFailure(notCreated, PERMANENT)
    const err = new Error(`${f.type}${f.description ? `: ${f.description}` : ''}`)
    // `reason` is what the outbox records and the queue shows: the type
    // alone, since a description can quote the addresses.
    throw Object.assign(err, { permanent: f.permanent, reason: f.type })
  }

  return {
    syncMailboxes(sinceState) {
      return syncCollection<JmapMailbox, Mailbox>(
        batch,
        { type: 'Mailbox', accountId, map: toMailbox },
        sinceState,
      )
    },

    /*
     * Deltas only — never a full fetch. A mailbox holding tens of thousands of
     * messages cannot be asked for in one `Email/get`, so the engine falls back
     * to listAllEmailHeaders() instead, which pages.
     */
    syncEmailHeaders(sinceState) {
      return fetchChanges<JmapEmail, EmailHeader>(
        batch,
        {
          type: 'Email',
          accountId,
          // Headers only: letting these default to everything would pull every
          // body along with a delta of thousands of messages.
          properties: EMAIL_HEADER_PROPS,
          map: toEmailHeader,
        },
        sinceState,
      )
    },

    async listAllEmailHeaders(onPage) {
      // Page by the server's own Email/get ceiling rather than a fixed guess:
      // the ids this fetches immediately feed an Email/get for the same page,
      // so a page smaller than what the server allows only adds request
      // round-trips without saving anything. A hardcoded 200 here against a
      // server permitting far more (some report 1000+) was exactly the "many
      // small requests instead of few large ones" shape behind the reported
      // request storm on first login with a large mailbox.
      const pageSize = limits.maxObjectsInGet
      let position = 0
      let state = ''
      let total: number | null = null
      for (;;) {
        const b = batch()
        const q = b.call<QueryResponse>('Email/query', {
          accountId,
          sort: [{ property: 'receivedAt', isAscending: false }],
          position,
          limit: pageSize,
          // Only on the first page: counting the whole mailbox is real work
          // for the server, and asking again on every one of 70-odd pages
          // would repeat it for an answer that does not move.
          ...(position === 0 ? { calculateTotal: true } : {}),
        })
        const g = b.call<GetResponse<JmapEmail>>('Email/get', {
          accountId,
          '#ids': q.ref('/ids'),
          properties: EMAIL_HEADER_PROPS,
        })
        // Email state token for subsequent /changes (query state is separate).
        const st = b.call<GetResponse<JmapEmail>>('Email/get', { accountId, ids: [] })
        await b.send()
        state = st.result.state
        if (q.result.total !== undefined) total = q.result.total
        const headers = g.result.list.map(toEmailHeader)
        await onPage({ headers, state, total })
        if (q.result.ids.length < pageSize) return state
        // Must advance by exactly the page size that was requested above.
        position += pageSize
      }
    },

    async getEmailHeaders(ids) {
      const out: EmailHeader[] = []
      for (const chunk of chunkIds(ids, limits.maxObjectsInGet)) {
        const b = batch()
        const g = b.call<GetResponse<JmapEmail>>('Email/get', {
          accountId,
          ids: chunk,
          properties: EMAIL_HEADER_PROPS,
        })
        await b.send()
        out.push(...g.result.list.map(toEmailHeader))
      }
      return out
    },

    async getEmailBody(id) {
      const b = batch()
      const g = b.call<GetResponse<JmapEmail>>('Email/get', {
        accountId,
        ids: [id],
        properties: EMAIL_BODY_PROPS,
        fetchAllBodyValues: true,
      })
      await b.send()
      const e = g.result.list[0]
      return e ? toEmailBody(e) : null
    },

    async parseEmail(blobId) {
      const b = batch()
      const p = b.call<{ parsed?: Record<string, JmapEmail> | null }>('Email/parse', {
        accountId,
        blobIds: [blobId],
        properties: EMAIL_PARSE_PROPS,
        fetchAllBodyValues: true,
      })
      await b.send()
      const parsed = p.result.parsed?.[blobId]
      if (!parsed) return null
      const e: JmapEmail = {
        ...parsed,
        // What only a stored message has. The blob id stands in for its own.
        id: blobId,
        threadId: blobId,
        mailboxIds: {},
        keywords: { [Keyword.seen]: true },
        receivedAt: parsed.sentAt ?? '',
      }
      return { header: toEmailHeader(e), body: toEmailBody(e) }
    },

    async importEmail(blobId, mailboxId) {
      const b = batch()
      const s = b.call<{ notCreated?: Record<string, SetError> | null }>('Email/import', {
        accountId,
        emails: {
          m: { blobId, mailboxIds: { [mailboxId]: true }, keywords: { [Keyword.seen]: true } },
        },
      })
      await b.send()
      const err = s.result.notCreated?.['m']
      return err ? toSetFailure(err, PERMANENT) : null
    },

    async getEmailMetadata(id) {
      const b = batch()
      const g = b.call<GetResponse<JmapEmail>>('Email/get', {
        accountId,
        ids: [id],
        properties: EMAIL_METADATA_PROPS,
      })
      await b.send()
      const e = g.result.list[0]
      // A server may answer the request and still report no headers (they are
      // optional in RFC 8621); an empty list says so, null means no message.
      return e ? { headers: e.headers ?? [], blobId: e.blobId ?? null } : null
    },

    async setEmails(updates, destroy) {
      // Bulk actions can span a whole mailbox, which blows past
      // maxObjectsInSet (500 on Stalwart) in a single Email/set. Chunk both
      // sides and merge the outcomes.
      const ids = Object.keys(updates)
      const max = limits.maxObjectsInSet
      const updateChunks = ids.length ? chunkIds(ids, max) : []
      const destroyChunks = destroy.length ? chunkIds(destroy, max) : []
      const rounds = Math.max(updateChunks.length, destroyChunks.length, 1)

      const outcome: SetOutcome = { updated: [], destroyed: [], failed: {} }
      for (let i = 0; i < rounds; i++) {
        const chunk = updateChunks[i]
        const toDestroy = destroyChunks[i]
        if (!chunk && !toDestroy) break
        const patch: Record<string, Record<string, unknown>> = {}
        for (const id of chunk ?? []) patch[id] = updates[id]!
        const b = batch()
        const s = b.call<SetResponse<JmapEmail>>('Email/set', {
          accountId,
          update: chunk?.length ? patch : undefined,
          destroy: toDestroy?.length ? toDestroy : undefined,
        })
        await b.send()
        const r = s.result
        outcome.updated.push(...Object.keys(r.updated ?? {}))
        outcome.destroyed.push(...(r.destroyed ?? []))
        for (const [id, err] of Object.entries({ ...r.notUpdated, ...r.notDestroyed }))
          outcome.failed[id] = toSetFailure(err, PERMANENT)
      }
      // An id the server acknowledged in neither direction was not applied.
      // Calling that success loses the change silently while the UI shows it
      // worked; treating it as transient makes the outbox retry and surface it.
      for (const id of ids) {
        if (!outcome.updated.includes(id) && !outcome.failed[id]) {
          outcome.failed[id] = { type: 'notApplied', permanent: false }
        }
      }
      return outcome
    },

    /**
     * Every id in a mailbox, server-side — a bulk "select all" must not rely on
     * whatever happens to be cached locally. Pages until the mailbox is
     * exhausted or `limit` is reached, and reports the server's own total so
     * the caller can say when it stopped short instead of silently truncating.
     */
    async queryMailboxIds(mailboxId, limit, view) {
      // Server-side, so "everything in this folder" under a filter cannot
      // select messages the filtered list is not showing.
      const filter = {
        inMailbox: mailboxId,
        ...(view === 'unread' ? { notKeyword: Keyword.seen } : {}),
        ...(view === 'flagged' ? { hasKeyword: Keyword.flagged } : {}),
      }
      const sort = [{ property: 'receivedAt', isAscending: false }]
      const ids: string[] = []
      let total = 0
      for (let position = 0; position < limit; position += BULK_QUERY_PAGE) {
        const b = batch()
        const q = b.call<QueryResponse & { total?: number }>('Email/query', {
          accountId,
          filter,
          sort,
          position,
          limit: Math.min(BULK_QUERY_PAGE, limit - position),
          calculateTotal: true,
        })
        await b.send()
        const page = q.result
        if (page.total !== undefined) total = page.total
        ids.push(...page.ids)
        if (!page.ids.length || ids.length >= total) break
      }
      return { ids, total: total || ids.length }
    },

    async editMailbox(edit) {
      const b = batch()
      const s = b.call<SetResponse<JmapMailbox>>('Mailbox/set', {
        accountId,
        create: edit.create ? { m0: edit.create } : undefined,
        update: edit.update ? { [edit.update.id]: { ...edit.update, id: undefined } } : undefined,
        destroy: edit.destroy ? [edit.destroy] : undefined,
        onDestroyRemoveEmails: edit.destroyWithEmails ?? false,
      })
      await b.send()
      const r = s.result
      if (edit.create) {
        const created = r.created?.['m0']
        return created
          ? { id: created.id, failure: null }
          : { id: null, failure: toSetFailure(r.notCreated?.['m0'], PERMANENT) }
      }
      const key = edit.update?.id ?? edit.destroy ?? ''
      const err = r.notUpdated?.[key] ?? r.notDestroyed?.[key]
      return { id: key, failure: err ? toSetFailure(err, PERMANENT) : null }
    },

    async identities() {
      const b = new Batch(transport, USING_SUBMIT)
      const g = b.call<GetResponse<Partial<Identity> & Pick<Identity, 'id' | 'email'>>>(
        'Identity/get',
        { accountId, ids: null },
      )
      await b.send()
      return g.result.list.map((i) => ({
        id: i.id,
        name: i.name ?? '',
        email: i.email,
        replyTo: i.replyTo ?? null,
        textSignature: i.textSignature ?? '',
        htmlSignature: i.htmlSignature ?? '',
        mayDelete: i.mayDelete ?? true,
      }))
    },

    async saveIdentity({ id, name, email, replyTo, signature }) {
      const fields = {
        name,
        replyTo: replyTo?.length ? replyTo : null,
        ...(signature ? { textSignature: signature.text, htmlSignature: signature.html } : {}),
      }
      const b = new Batch(transport, USING_SUBMIT)
      const s = b.call<SetResponse<unknown>>('Identity/set', {
        accountId,
        ...(id ? { update: { [id]: fields } } : { create: { i0: { ...fields, email } } }),
      })
      await b.send()
      const r = s.result
      const err = id ? r.notUpdated?.[id] : r.notCreated?.['i0']
      return err ? toSetFailure(err, PERMANENT) : null
    },

    async destroyIdentity(id) {
      const b = new Batch(transport, USING_SUBMIT)
      const s = b.call<SetResponse<unknown>>('Identity/set', { accountId, destroy: [id] })
      await b.send()
      const err = s.result.notDestroyed?.[id]
      return err ? toSetFailure(err, PERMANENT) : null
    },

    async uploadBlob(data, type) {
      const url = uploadUrl.replace('{accountId}', encodeURIComponent(accountId))
      const res = await transport.fetchRaw(url, {
        method: 'POST',
        headers: { 'Content-Type': type || 'application/octet-stream' },
        body: data,
      })
      const j = (await res.json()) as { blobId: string; size: number }
      return { blobId: j.blobId, size: j.size }
    },

    async saveDraft(mail, draftsMailboxId, replaceId) {
      const b = new Batch(transport, USING)
      const s = b.call<SetResponse<{ id: string }>>('Email/set', {
        accountId,
        create: { draft: buildDraftObject(mail, draftsMailboxId) },
        destroy: replaceId ? [replaceId] : undefined,
      })
      await b.send()
      return s.result.created?.['draft']?.id ?? null
    },

    async sendEmail(mail, mailboxIds, sendAt) {
      const create: Record<string, unknown> = {
        ...buildDraftObject(mail, mailboxIds.drafts),
        // Dated when it goes out, not when it was written.
        ...(sendAt ? { sentAt: sendAt } : {}),
        /*
         * asRaw, with the key cut by spaces rather than line breaks: Stalwart
         * folds a long raw value at its spaces, but turns line breaks of our
         * own into empty continuation lines, and asText comes out as RFC 2047
         * encoded words no Autocrypt reader decodes (checked against 0.16).
         */
        ...(mail.autocrypt
          ? { 'header:Autocrypt:asRaw': autocryptValue(mail.from.email, mail.autocrypt, ' ') }
          : {}),
      }
      const b = new Batch(transport, USING_SUBMIT)
      const setCall = b.call<SetResponse<JmapEmail>>('Email/set', {
        accountId,
        create: { draft: create },
      })
      const submit = b.call<SetResponse<unknown>>('EmailSubmission/set', {
        accountId,
        create: {
          sub: {
            emailId: '#draft',
            identityId: mail.identityId,
            // Left to the server for an immediate send; holding needs it spelled out.
            ...(sendAt
              ? {
                  envelope: envelopeFor(
                    mail.from.email,
                    [...new Set([...mail.to, ...mail.cc, ...mail.bcc].map((a) => a.email))],
                    sendAt,
                  ),
                }
              : {}),
          },
        },
        onSuccessUpdateEmail: { '#sub': moveDraft(mailboxIds.drafts, mailboxIds.sent, null) },
      })
      await b.send()
      await settleSubmission(
        setCall.result.created?.['draft']?.id,
        setCall.result.notCreated?.['draft'] ?? submit.result.notCreated?.['sub'],
      )
    },

    /*
     * A message mel wrote itself, byte for byte (OpenPGP, issue #63): imported
     * into Drafts, then submitted in the same request, exactly like the
     * server-built path above. The envelope is spelled out because the
     * message has no Bcc header to take it from.
     */
    async sendRawEmail(raw, envelope, identityId, mailboxIds, sendAt) {
      const { blobId } = await this.uploadBlob(
        new TextEncoder().encode(raw).buffer as ArrayBuffer,
        'message/rfc822',
      )
      const b = new Batch(transport, USING_SUBMIT)
      const imported = b.call<{
        created?: Record<string, { id: string }>
        notCreated?: Record<string, SetError>
      }>('Email/import', {
        accountId,
        emails: {
          draft: {
            blobId,
            mailboxIds: { [mailboxIds.drafts]: true },
            keywords: { $seen: true, $draft: true },
          },
        },
      })
      const submit = b.call<SetResponse<unknown>>('EmailSubmission/set', {
        accountId,
        create: {
          sub: {
            emailId: '#draft',
            identityId,
            envelope: envelopeFor(envelope.mailFrom, envelope.rcptTo, sendAt),
          },
        },
        onSuccessUpdateEmail: { '#sub': moveDraft(mailboxIds.drafts, mailboxIds.sent, null) },
      })
      await b.send()
      await settleSubmission(
        imported.result.created?.['draft']?.id,
        imported.result.notCreated?.['draft'] ?? submit.result.notCreated?.['sub'],
      )
    },

    async sendReadReceipt({ emailId, identityId, subject, text }) {
      const b = new Batch(transport, [Cap.core, Cap.mail, Cap.mdn])
      const s = b.call<{ notSent?: Record<string, SetError> | null }>('MDN/send', {
        accountId,
        identityId,
        send: {
          m: {
            forEmailId: emailId,
            subject,
            textBody: text,
            disposition: {
              actionMode: 'manual-action',
              sendingMode: 'mdn-sent-manually',
              type: 'displayed',
            },
          },
        },
        onSuccessUpdateEmail: { '#m': { [`keywords/${Keyword.mdnSent}`]: true } },
      })
      await b.send()
      const err = s.result.notSent?.['m']
      // Another client was quicker; the sender has their answer.
      return err && err.type !== 'mdnAlreadySent' ? toSetFailure(err, PERMANENT) : null
    },

    async cancelSubmission(submissionId, mailboxIds) {
      const b = new Batch(transport, USING_SUBMIT)
      const s = b.call<SetResponse<unknown>>('EmailSubmission/set', {
        accountId,
        update: { [submissionId]: { undoStatus: 'canceled' } },
        onSuccessUpdateEmail: {
          [submissionId]: moveDraft(mailboxIds.sent, mailboxIds.drafts, true),
        },
      })
      await b.send()
      const err = s.result.notUpdated?.[submissionId]
      return err ? toSetFailure(err, PERMANENT) : null
    },

    /*
     * A query rather than /changes: Stalwart updates `deliveryStatus` as the
     * queue gets its answers without moving the collection's state, so a
     * recipient refused an hour after sending never shows up as a change.
     * Reading the recent window again is what finds it.
     */
    async recentSubmissions(after) {
      const b = new Batch(transport, USING_SUBMIT)
      const q = b.call<QueryResponse>('EmailSubmission/query', {
        accountId,
        filter: { after },
        sort: [{ property: 'sentAt', isAscending: false }],
        limit: RECENT_SUBMISSIONS,
      })
      const g = b.call<GetResponse<JmapEmailSubmission>>('EmailSubmission/get', {
        accountId,
        '#ids': q.ref('/ids'),
        properties: SUBMISSION_PROPS,
      })
      await b.send()
      // A server that sends but cannot list what it sent has nothing to say.
      if (q.error || g.error) return null
      return g.result.list.map(toSubmission)
    },

    async searchEmails(query, opts) {
      const filter = jmapSearchFilter(query, opts.mailboxId)
      const b = batch()
      const q = b.call<QueryResponse>('Email/query', {
        accountId,
        filter,
        sort: [{ property: 'receivedAt', isAscending: false }],
        limit: opts.limit ?? 50,
      })
      const sn = b.call<{
        list: Array<{ emailId: string; subject: string | null; preview: string | null }>
      }>('SearchSnippet/get', { accountId, filter, '#emailIds': q.ref('/ids') })
      await b.send()
      const snippets: Record<string, { subject: string | null; preview: string | null }> = {}
      if (!sn.error) {
        for (const s of sn.result.list)
          snippets[s.emailId] = { subject: s.subject, preview: s.preview }
      }
      return { ids: q.result.ids, snippets }
    },

    async getVacation() {
      const b = new Batch(transport, [Cap.core, Cap.mail, Cap.vacation])
      const g = b.call<
        GetResponse<{ isEnabled: boolean; subject: string | null; textBody: string | null }>
      >('VacationResponse/get', { accountId })
      await b.send()
      const v = g.result.list[0]
      return {
        enabled: v?.isEnabled ?? false,
        subject: v?.subject ?? '',
        text: v?.textBody ?? '',
      }
    },

    async downloadBlob(blobId, type, name) {
      const url = downloadUrl
        .replace('{accountId}', encodeURIComponent(accountId))
        .replace('{blobId}', encodeURIComponent(blobId))
        .replace('{type}', encodeURIComponent(type))
        .replace('{name}', encodeURIComponent(name))
      const res = await transport.fetchRaw(url)
      return res.blob()
    },

    async setVacation(v) {
      const b = new Batch(transport, [Cap.core, Cap.mail, Cap.vacation])
      const s = b.call<SetResponse<unknown>>('VacationResponse/set', {
        accountId,
        update: {
          singleton: {
            isEnabled: v.enabled,
            subject: v.subject || null,
            textBody: v.text || null,
          },
        },
      })
      await b.send()
      const err = s.result.notUpdated?.['singleton']
      if (err) throw new Error(err.description ?? err.type)
    },
  }
}

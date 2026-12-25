import { db } from '../../storage/db'
import { openEnvelope } from '../../storage/envelope'
import type { Handlers } from '../outbox'

export const mailHandlers = {
  async 'email.update'({ conn, need, throwIfAllPermanent }, action) {
    const r = await need(conn.mail, 'mail').setEmails(action.updates, [])
    throwIfAllPermanent(r.failed)
  },
  async 'email.destroy'({ conn, need, throwIfAllPermanent }, action) {
    const r = await need(conn.mail, 'mail').setEmails({}, action.ids)
    throwIfAllPermanent(r.failed)
  },
  async 'email.send'({ accountId, conn, need, localError }, action) {
    const mail = need(conn.mail, 'mail')
    /*
     * Upload any attachment still stored locally — again, even when a draft
     * save already uploaded it: a blob nothing refers to yet may be gone
     * from the server by now, and the local copy is what is known to exist.
     */
    for (const a of action.mail.attachments) {
      if (!a.localKey) continue
      const cached = await db.blobCache.get([accountId, a.localKey])
      if (!cached) throw localError('attachment lost', 'attachmentLost')
      const { data, type } = openEnvelope(cached.payload)
      const up = await mail.uploadBlob(data, type)
      a.blobId = up.blobId
    }
    await mail.sendEmail(action.mail, action.mailboxIds, action.sendAt)
    if (action.draftId) {
      // The message is out; failing here must not make the send run again.
      await mail.setEmails({}, [action.draftId]).catch(() => {})
      await db.emails.delete([accountId, action.draftId])
    }
    // Clean up local attachment blobs.
    for (const a of action.mail.attachments) {
      if (a.localKey) await db.blobCache.delete([accountId, a.localKey])
    }
  },
  async 'email.sendRaw'({ accountId, conn, need }, action) {
    const mail = need(conn.mail, 'mail')
    await mail.sendRawEmail(
      action.raw,
      action.envelope,
      action.identityId,
      action.mailboxIds,
      action.sendAt,
    )
    if (action.draftId) {
      await mail.setEmails({}, [action.draftId]).catch(() => {})
      await db.emails.delete([accountId, action.draftId])
    }
    for (const key of action.localKeys) await db.blobCache.delete([accountId, key])
  },
} satisfies Partial<Handlers>

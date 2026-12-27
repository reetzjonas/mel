import { db } from '../../storage/db'
import type { Handlers } from '../outbox'

export const contactHandlers = {
  async 'contact.create'({ accountId, conn, need, failureError, latest, enqueue }, action) {
    // Deleted again while an earlier try was under way.
    if (action.late === 'deleted') return
    const [r] = await need(conn.contacts, 'contacts').createContacts([action.contact])
    if (r!.failure) throw failureError(r!.failure)
    // The server row arrives via sync; drop the optimistic temp row.
    await db.contacts.delete([accountId, action.tempId])
    const { late, contact } = await latest()
    const id = r!.id!
    if (late === 'edited')
      await enqueue(accountId, { kind: 'contact.update', contact: { ...contact, id } })
    if (late === 'deleted') await enqueue(accountId, { kind: 'contact.destroy', ids: [id] })
  },
  async 'contact.update'({ conn, need, failureError }, action) {
    const failure = await need(conn.contacts, 'contacts').updateContact(action.contact)
    if (failure) throw failureError(failure)
  },
  async 'contact.destroy'({ conn, need, failureError }, action) {
    const failure = await need(conn.contacts, 'contacts').destroyContacts(action.ids)
    if (failure && failure.type !== 'notFound') throw failureError(failure)
  },
} satisfies Partial<Handlers>

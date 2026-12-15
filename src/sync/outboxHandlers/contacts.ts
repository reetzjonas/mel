import { db } from '../../storage/db'
import type { Handlers } from '../outbox'

export const contactHandlers = {
  async 'contact.create'({ accountId, conn, need, failureError }, action) {
    const [r] = await need(conn.contacts, 'contacts').createContacts([action.contact])
    if (r!.failure) throw failureError(r!.failure)
    // The server row arrives via sync; drop the optimistic temp row.
    await db.contacts.delete([accountId, action.tempId])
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

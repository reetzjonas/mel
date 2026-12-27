import type { AddressBook, Contact } from '../../domain/contact'
import { type AddressBookEdit, type ContactsProvider, type SetFailure } from '../types'
import { Batch } from './client/request'
import { toSetFailure } from './client/errors'
import type { Transport } from './client/transport'
import { Cap, type SetResponse } from './client/types/core'
import { fetchByIds, syncCollection } from './collectionSync'
import {
  fromContact,
  toAddressBook,
  toContact,
  type JmapAddressBook,
  type JmapContactCard,
} from './mappers/contacts'

const USING = [Cap.core, Cap.contacts]

export function createJmapContacts(
  transport: Transport,
  accountId: string,
  downloadUrl?: string,
  /** The server's maxObjectsInGet, for paging a full fetch. */
  pageSize?: number,
): ContactsProvider {
  const batch = () => new Batch(transport, USING)
  const cards = {
    type: 'ContactCard',
    accountId,
    map: (card: JmapContactCard) => card,
    pageSize,
  }

  async function resolvePhotos(cards: JmapContactCard[]): Promise<Contact[]> {
    const result: Contact[] = []
    for (const card of cards) {
      const contact = toContact(card)
      const photo = Object.values(card.media ?? {}).find(
        (item) => item.kind === 'photo' && item.blobId,
      )
      if (
        !contact.photo &&
        downloadUrl &&
        photo?.blobId &&
        photo.mediaType &&
        /^image\/(?:jpeg|png|gif|webp|avif)$/i.test(photo.mediaType)
      ) {
        const url = downloadUrl
          .replace('{accountId}', encodeURIComponent(accountId))
          .replace('{blobId}', encodeURIComponent(photo.blobId))
          .replace('{type}', encodeURIComponent(photo.mediaType))
          .replace('{name}', 'contact-photo')
        const response = await transport.fetchRaw(url)
        const bytes = new Uint8Array(await response.arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000)
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        contact.photo = `data:${photo.mediaType};base64,${btoa(binary)}`
      }
      result.push(contact)
    }
    return result
  }

  return {
    syncAddressBooks(sinceState) {
      return syncCollection<JmapAddressBook, AddressBook>(
        batch,
        { type: 'AddressBook', accountId, map: toAddressBook },
        sinceState,
      )
    },
    async syncContacts(sinceState) {
      const page = await syncCollection(batch, cards, sinceState)
      return {
        ...page,
        created: await resolvePhotos(page.created),
        updated: await resolvePhotos(page.updated),
      }
    },

    async getContacts(ids) {
      return resolvePhotos(await fetchByIds(batch, cards, ids))
    },

    async createContacts(
      contacts: Contact[],
    ): Promise<Array<{ id: string | null; failure: SetFailure | null }>> {
      const b = batch()
      const s = b.call<SetResponse<{ id: string }>>('ContactCard/set', {
        accountId,
        create: Object.fromEntries(contacts.map((c, i) => [`c${i}`, fromContact(c)])),
      })
      await b.send()
      return contacts.map((_, i) => {
        const created = s.result.created?.[`c${i}`]
        return created
          ? { id: created.id, failure: null }
          : { id: null, failure: toSetFailure(s.result.notCreated?.[`c${i}`]) }
      })
    },

    async editAddressBook(edit: AddressBookEdit) {
      const b = batch()
      const s = b.call<SetResponse<{ id: string }>>('AddressBook/set', {
        accountId,
        // Subscribed, the way Calendar/set needs it to show in the account's own list.
        create: edit.create ? { b0: { ...edit.create, isSubscribed: true } } : undefined,
        update: edit.update ? { [edit.update.id]: { name: edit.update.name } } : undefined,
        destroy: edit.destroy ? [edit.destroy] : undefined,
        onDestroyRemoveContents: edit.destroy ? (edit.destroyWithContents ?? false) : undefined,
      })
      await b.send()
      if (edit.create) {
        const created = s.result.created?.['b0']
        return created
          ? { id: created.id, failure: null }
          : { id: null, failure: toSetFailure(s.result.notCreated?.['b0']) }
      }
      const key = edit.update?.id ?? edit.destroy ?? ''
      const err = s.result.notUpdated?.[key] ?? s.result.notDestroyed?.[key]
      return { id: key, failure: err ? toSetFailure(err) : null }
    },

    async updateContact(contact: Contact): Promise<SetFailure | null> {
      const b = batch()
      const s = b.call<SetResponse<unknown>>('ContactCard/set', {
        accountId,
        update: { [contact.id]: fromContact(contact) },
      })
      await b.send()
      const err = s.result.notUpdated?.[contact.id]
      return err ? toSetFailure(err) : null
    },

    async destroyContacts(ids: string[]): Promise<SetFailure | null> {
      const b = batch()
      const s = b.call<SetResponse<unknown>>('ContactCard/set', { accountId, destroy: ids })
      await b.send()
      const errs = Object.values(s.result.notDestroyed ?? {})
      return errs.length ? toSetFailure(errs[0]) : null
    },
  }
}

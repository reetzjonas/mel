import type { AddressBook, Contact } from '../../domain/contact'
import { type ContactsProvider, type SetFailure } from '../types'
import { Batch } from './client/request'
import type { Transport } from './client/transport'
import { Cap, type SetError, type SetResponse } from './client/types/core'
import { syncCollection } from './collectionSync'
import {
  fromContact,
  toAddressBook,
  toContact,
  type JmapAddressBook,
  type JmapContactCard,
} from './mappers/contacts'

const USING = [Cap.core, Cap.contacts]

const PERMANENT = new Set([
  'invalidProperties',
  'invalidPatch',
  'notFound',
  'forbidden',
  'overQuota',
])

function toFailure(e: SetError | undefined): SetFailure {
  return {
    type: e?.type ?? 'serverFail',
    description: e?.description,
    permanent: e ? PERMANENT.has(e.type) : false,
  }
}

export function createJmapContacts(
  transport: Transport,
  accountId: string,
  downloadUrl?: string,
): ContactsProvider {
  const batch = () => new Batch(transport, USING)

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
      const page = await syncCollection<JmapContactCard, JmapContactCard>(
        batch,
        { type: 'ContactCard', accountId, map: (card) => card },
        sinceState,
      )
      return {
        ...page,
        created: await resolvePhotos(page.created),
        updated: await resolvePhotos(page.updated),
      }
    },

    async createContact(
      contact: Contact,
    ): Promise<{ id: string | null; failure: SetFailure | null }> {
      const b = batch()
      const s = b.call<SetResponse<{ id: string }>>('ContactCard/set', {
        accountId,
        create: { c0: fromContact(contact) },
      })
      await b.send()
      const created = s.result.created?.['c0']
      if (created) return { id: created.id, failure: null }
      return { id: null, failure: toFailure(s.result.notCreated?.['c0']) }
    },

    async updateContact(contact: Contact): Promise<SetFailure | null> {
      const b = batch()
      const s = b.call<SetResponse<unknown>>('ContactCard/set', {
        accountId,
        update: { [contact.id]: fromContact(contact) },
      })
      await b.send()
      const err = s.result.notUpdated?.[contact.id]
      return err ? toFailure(err) : null
    },

    async destroyContacts(ids: string[]): Promise<SetFailure | null> {
      const b = batch()
      const s = b.call<SetResponse<unknown>>('ContactCard/set', { accountId, destroy: ids })
      await b.send()
      const errs = Object.values(s.result.notDestroyed ?? {})
      return errs.length ? toFailure(errs[0]) : null
    },
  }
}

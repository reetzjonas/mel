import type { PushSubscriptionRow, WebPushProvider } from '../types'
import { Batch } from './client/request'
import type { Transport } from './client/transport'
import { Cap, type GetResponse, type SetResponse } from './client/types/core'

/** PushSubscription belongs to no account and needs nothing beyond core. */
const USING = [Cap.core]

export function createJmapWebPush(
  transport: Transport,
  applicationServerKey: string | null,
): WebPushProvider {
  async function set(args: Record<string, unknown>) {
    const b = new Batch(transport, USING)
    const s = b.call<SetResponse<{ id: string }>>('PushSubscription/set', args)
    await b.send()
    return s.result
  }

  return {
    applicationServerKey,
    async list() {
      const b = new Batch(transport, USING)
      const get = b.call<GetResponse<PushSubscriptionRow>>('PushSubscription/get', { ids: null })
      await b.send()
      return get.result.list
    },
    async create(subscription) {
      const r = await set({ create: { p0: subscription } })
      if (!r.created?.['p0']) {
        const err = r.notCreated?.['p0']
        throw new Error(err?.description ?? err?.type ?? 'PushSubscription rejected')
      }
    },
    async verify(id, code) {
      const r = await set({ update: { [id]: { verificationCode: code } } })
      const err = r.notUpdated?.[id]
      if (err) throw new Error(err.description ?? err.type)
    },
    async update(ids, change) {
      await set({ update: Object.fromEntries(ids.map((id) => [id, change])) })
    },
    async destroy(ids) {
      await set({ destroy: ids })
    },
  }
}

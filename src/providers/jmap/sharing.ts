import {
  SHARE_LEVELS,
  type Principal,
  type PrincipalLookup,
  type ShareLevel,
  type ShareTarget,
} from '../../domain/sharing'
import type { SharingProvider } from '../types'
import { toSetFailure } from './client/errors'
import { Batch } from './client/request'
import type { Transport } from './client/transport'
import { Cap, type GetResponse, type QueryResponse, type SetResponse } from './client/types/core'

type Rights = Record<string, boolean>

interface Shareable {
  type: string
  cap: string
  /** The rights each level adds to the one below it. */
  adds: Record<ShareLevel, string[]>
}

const SHAREABLE: Record<ShareTarget['kind'], Shareable> = {
  calendar: {
    type: 'Calendar',
    cap: Cap.calendars,
    adds: {
      read: ['mayReadFreeBusy', 'mayReadItems'],
      write: ['mayWriteAll', 'mayWriteOwn', 'mayUpdatePrivate', 'mayRSVP'],
      manage: ['mayShare', 'mayDelete'],
    },
  },
  addressBook: {
    type: 'AddressBook',
    cap: Cap.contacts,
    adds: { read: ['mayRead'], write: ['mayWrite'], manage: ['mayShare', 'mayDelete'] },
  },
  fileNode: {
    type: 'FileNode',
    cap: Cap.filenode,
    adds: {
      read: ['mayRead'],
      write: ['mayAddChildren', 'mayRename', 'mayModifyContent', 'mayDelete'],
      manage: ['mayShare'],
    },
  },
}

/**
 * Every right the target knows, each one set: a share written whole rather
 * than leaving the server to fill in the gaps, which it might fill differently.
 */
export function rightsFor(kind: ShareTarget['kind'], level: ShareLevel): Rights {
  const { adds } = SHAREABLE[kind]
  const upTo = SHARE_LEVELS.indexOf(level)
  return Object.fromEntries(
    SHARE_LEVELS.flatMap((l, i) => adds[l].map((right) => [right, i <= upTo])),
  )
}

/**
 * The highest level whose own rights are granted at least in part.
 *
 * A share set up by another client rarely matches a level exactly; reading it
 * as the nearest one below would show someone who may write as a reader.
 */
export function levelOf(kind: ShareTarget['kind'], rights: Rights): ShareLevel {
  const { adds } = SHAREABLE[kind]
  return (
    [...SHARE_LEVELS].reverse().find((l) => l !== 'read' && adds[l].some((r) => rights[r])) ??
    'read'
  )
}

interface JmapPrincipal {
  id: string
  name?: string | null
  email?: string | null
}

const toPrincipal = (p: JmapPrincipal): Principal => ({
  id: p.id,
  name: p.name ?? '',
  email: p.email ?? '',
})

export function createJmapSharing(
  transport: Transport,
  accountId: string,
  currentPrincipalId: string | null,
): SharingProvider {
  const batch = (cap?: string) =>
    new Batch(transport, [Cap.core, Cap.principals, ...(cap ? [cap] : [])])

  async function principals(ids: string[]): Promise<Map<string, Principal>> {
    if (!ids.length) return new Map()
    const b = batch()
    const g = b.call<GetResponse<JmapPrincipal>>('Principal/get', {
      accountId,
      ids,
      properties: ['id', 'name', 'email'],
    })
    await b.send()
    return new Map(g.result.list.map((p) => [p.id, toPrincipal(p)]))
  }

  return {
    async findPrincipal(email): Promise<PrincipalLookup> {
      const b = batch()
      const q = b.call<QueryResponse>('Principal/query', {
        accountId,
        filter: { email: email.trim() },
      })
      await b.send()
      // Stalwart's default: nobody may look anybody up until the admin allows it.
      if (q.error?.type === 'forbidden') return 'closed'
      const id = q.result.ids[0]
      if (!id) return 'nobody'
      if (id === currentPrincipalId) return 'self'
      return (await principals([id])).get(id) ?? 'nobody'
    },

    async shares(target) {
      const { type, cap } = SHAREABLE[target.kind]
      const b = batch(cap)
      const g = b.call<
        GetResponse<{ id: string; shareWith?: Record<string, Rights> | null; myRights?: Rights }>
      >(`${type}/get`, { accountId, ids: [target.id], properties: ['shareWith', 'myRights'] })
      await b.send()
      const found = g.result.list[0]
      if (!found) return null
      const grants = Object.entries(found.shareWith ?? {})
      // Unknown to us does not mean gone: a server that will not look people
      // up does not name them either, and the share is real all the same.
      const known = await principals(grants.map(([id]) => id))
      return {
        mayShare: found.myRights?.mayShare === true,
        shares: grants.map(([id, rights]) => ({
          principal: known.get(id) ?? { id, name: '', email: '' },
          level: levelOf(target.kind, rights),
        })),
      }
    },

    async setShare(target, principalId, level) {
      const { type, cap } = SHAREABLE[target.kind]
      const b = batch(cap)
      const s = b.call<SetResponse<unknown>>(`${type}/set`, {
        accountId,
        update: {
          [target.id]: {
            [`shareWith/${principalId}`]: level ? rightsFor(target.kind, level) : null,
          },
        },
      })
      await b.send()
      const err = s.result.notUpdated?.[target.id]
      return err ? toSetFailure(err) : null
    },
  }
}

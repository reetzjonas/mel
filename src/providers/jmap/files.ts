import type { FileNode } from '../../domain/file'
import type { FilesProvider, NewFile, NodeEdit, SetFailure } from '../types'
import { Batch, chunkIds } from './client/request'
import { PERMANENT_SET_ERRORS, toSetFailure } from './client/errors'
import type { Transport } from './client/transport'
import { Cap, type CoreCapability, type SetResponse } from './client/types/core'
import { fetchPaged, syncCollection } from './collectionSync'
import { toFileNode, type JmapFileNode } from './mappers/files'

const USING = [Cap.core, Cap.filenode]

const PERMANENT = new Set([...PERMANENT_SET_ERRORS, 'alreadyExists', 'nodeHasChildren'])

export function createJmapFiles(
  transport: Transport,
  accountId: string,
  uploadUrl: string,
  downloadUrl: string,
  limits: Pick<CoreCapability, 'maxObjectsInGet' | 'maxObjectsInSet'>,
  capability?: unknown,
): FilesProvider {
  const batch = () => new Batch(transport, USING)
  const nodes = { type: 'FileNode', accountId, map: toFileNode, pageSize: limits.maxObjectsInGet }
  // The draft kept the same URN; -20 advertises the new node type names.
  const modern =
    typeof capability === 'object' &&
    capability !== null &&
    'supportedNodeTypes' in capability &&
    Array.isArray(capability.supportedNodeTypes)
  const mime = (type: string) => (modern ? { mediaType: type } : { type })

  const contentOf = (node: FileNode) => {
    const type = modern
      ? { '@type': { file: 'File', directory: 'Directory', symlink: 'SymLink' }[node.nodeType] }
      : { nodeType: node.nodeType }
    if (node.nodeType === 'directory') return type
    if (node.nodeType === 'symlink') return { ...type, target: node.target }
    return {
      ...type,
      blobId: node.blobId,
      ...mime(node.type ?? 'application/octet-stream'),
      executable: node.executable,
      modified: node.modified,
    }
  }

  async function upload(data: Blob | ArrayBuffer, type: string): Promise<string> {
    const url = uploadUrl.replace('{accountId}', encodeURIComponent(accountId))
    const res = await transport.fetchRaw(url, {
      method: 'POST',
      headers: { 'Content-Type': type || 'application/octet-stream' },
      body: data,
    })
    const j = (await res.json()) as { blobId: string }
    return j.blobId
  }

  const urlFor = (blobId: string, type: string, name: string) =>
    downloadUrl
      .replace('{accountId}', encodeURIComponent(accountId))
      .replace('{blobId}', encodeURIComponent(blobId))
      .replace('{type}', encodeURIComponent(type))
      .replace('{name}', encodeURIComponent(name))

  const readBlob = async (blobId: string, type: string, name: string): Promise<Blob> => {
    const res = await transport.fetchRaw(urlFor(blobId, type, name))
    return res.blob()
  }

  return {
    syncNodes(sinceState) {
      return syncCollection<JmapFileNode, FileNode>(batch, nodes, sinceState)
    },

    async listChildren(parentId: string | null): Promise<FileNode[]> {
      // A top-level listing filters on isTopLevel; `parentId: null` is not the
      // same thing and the server does not accept it.
      const filter = parentId === null ? { isTopLevel: true } : { parentId }
      return (await fetchPaged(batch, nodes, limits.maxObjectsInGet, filter)).created
    },

    async createDirectory(name, parentId) {
      const b = batch()
      const s = b.call<SetResponse<{ id: string }>>('FileNode/set', {
        accountId,
        create: {
          d0: {
            name,
            parentId,
            ...(modern ? { '@type': 'Directory' } : { nodeType: 'directory' }),
          },
        },
      })
      await b.send()
      const created = s.result.created?.['d0']
      if (created) return { id: created.id, failure: null }
      return { id: null, failure: toSetFailure(s.result.notCreated?.['d0'], PERMANENT) }
    },

    async createFile(file: NewFile) {
      const blobId = await upload(file.data, file.type)
      const b = batch()
      const s = b.call<SetResponse<{ id: string }>>('FileNode/set', {
        accountId,
        create: {
          f0: {
            name: file.name,
            parentId: file.parentId,
            ...(modern ? { '@type': 'File' } : { nodeType: 'file' }),
            blobId,
            ...mime(file.type),
          },
        },
      })
      await b.send()
      const created = s.result.created?.['f0']
      if (created) return { id: created.id, failure: null }
      return { id: null, failure: toSetFailure(s.result.notCreated?.['f0'], PERMANENT) }
    },

    async writeFileContent(id, data, type) {
      const blobId = await upload(data, type)
      const b = batch()
      const s = b.call<SetResponse<unknown>>('FileNode/set', {
        accountId,
        update: { [id]: { blobId, ...mime(type) } },
      })
      await b.send()
      const err = s.result.notUpdated?.[id]
      return err ? toSetFailure(err, PERMANENT) : null
    },

    async editNode(id: string, edit: NodeEdit) {
      const b = batch()
      const s = b.call<SetResponse<unknown>>('FileNode/set', {
        accountId,
        update: { [id]: { ...edit } },
      })
      await b.send()
      const err = s.result.notUpdated?.[id]
      return err ? toSetFailure(err, PERMANENT) : null
    },

    async editNodes(edits: Record<string, NodeEdit>) {
      let failure: SetFailure | null = null
      for (const ids of chunkIds(Object.keys(edits), limits.maxObjectsInSet)) {
        const b = batch()
        const s = b.call<SetResponse<unknown>>('FileNode/set', {
          accountId,
          onExists: 'rename',
          update: Object.fromEntries(ids.map((id) => [id, edits[id]])),
        })
        await b.send()
        const [err] = Object.values(s.result.notUpdated ?? {})
        if (err) failure ??= toSetFailure(err, PERMANENT)
      }
      return failure
    },

    /**
     * Built from /set because Stalwart refuses `FileNode/copy` within one
     * account. The new nodes point at the content already stored.
     */
    async copyNodes(nodes: FileNode[], parentId: string | null) {
      let failure: SetFailure | null = null
      const copied = new Set(nodes.map((n) => n.id))
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const newIds = new Map<string, string>()
      for (const ids of chunkIds([...copied], limits.maxObjectsInSet)) {
        const create: Record<string, unknown> = {}
        for (const id of ids) {
          const node = byId.get(id)!
          const inside = node.parentId !== null && copied.has(node.parentId)
          const parent = inside ? newIds.get(node.parentId!) : parentId
          // Its folder was refused, which is already the failure reported.
          if (parent === undefined) continue
          newIds.set(id, `#${id}`)
          create[id] = { name: node.name, parentId: parent, ...contentOf(node) }
        }
        const b = batch()
        const s = b.call<SetResponse<{ id: string }>>('FileNode/set', {
          accountId,
          onExists: 'rename',
          create,
        })
        await b.send()
        for (const id of Object.keys(create)) {
          const made = s.result.created?.[id]
          if (made) newIds.set(id, made.id)
          else newIds.delete(id)
        }
        const [err] = Object.values(s.result.notCreated ?? {})
        if (err) failure ??= toSetFailure(err, PERMANENT)
      }
      return failure
    },

    async trash() {
      const existing = async () =>
        (await this.listChildren(null)).find((n) => n.role === 'trash')?.id ?? null
      const found = await existing()
      if (found || !modern) return found
      const b = batch()
      const s = b.call<SetResponse<{ id: string }>>('FileNode/set', {
        accountId,
        onExists: 'rename',
        create: { t0: { '@type': 'Directory', name: 'Trash', parentId: null, role: 'trash' } },
      })
      await b.send()
      const created = s.result.created?.['t0']
      // Read back rather than trusted: Stalwart 0.16 accepts a role and drops
      // it. Refused means another client made one in the meantime.
      const id = await existing()
      if (!id && created) await this.destroyNodes([created.id])
      return id
    },

    async destroyNodes(ids: string[]) {
      let failure: SetFailure | null = null
      for (const destroy of chunkIds(ids, limits.maxObjectsInSet)) {
        const b = batch()
        const s = b.call<SetResponse<unknown>>('FileNode/set', {
          accountId,
          onDestroyRemoveChildren: true,
          destroy,
        })
        await b.send()
        const [err] = Object.values(s.result.notDestroyed ?? {})
        if (err) failure ??= toSetFailure(err, PERMANENT)
      }
      return failure
    },

    async readFile(node: FileNode): Promise<Blob | null> {
      if (!node.blobId) return null
      return readBlob(node.blobId, node.type ?? 'application/octet-stream', node.name)
    },

    readBlob,

    downloadHref(node: FileNode): string | null {
      return node.blobId
        ? urlFor(node.blobId, node.type ?? 'application/octet-stream', node.name)
        : null
    },
  }
}

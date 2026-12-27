import { unzipSync } from 'fflate'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileNode } from '../domain/file'
import type { SetFailure } from '../providers/types'

const synced: string[] = []
vi.mock('../sync/engine', () => ({
  syncFileTree: (accountId: string) => {
    synced.push(accountId)
    return Promise.resolve()
  },
}))

/** Every destroy call the service made, in order. */
let destroyed: string[][] = []
let tree: FileNode[] = []
let destroyFailure: SetFailure | null = null
let created: Array<{ name: string; parentId: string | null; type: string }> = []
let hasProvider = true
let edited: Array<{ id: string; edit: Record<string, unknown> }> = []
let editFailure: SetFailure | null = null
let batches: Array<Record<string, unknown>> = []
let trashId: string | null = 'trash'
let copied: Array<{ ids: string[]; parentId: string | null }> = []

const files = {
  syncNodes: () =>
    Promise.resolve({
      created: tree,
      updated: [],
      destroyedIds: [],
      newState: 's',
      hasMore: false,
    }),
  destroyNodes: (ids: string[]) => {
    destroyed.push(ids)
    return Promise.resolve(destroyFailure)
  },
  createFile: (f: { name: string; parentId: string | null; type: string }) => {
    created.push(f)
    return Promise.resolve({ id: 'new', failure: null })
  },
  createDirectory: () => Promise.resolve({ id: 'dir', failure: null }),
  editNode: (id: string, edit: Record<string, unknown>) => {
    edited.push({ id, edit })
    return Promise.resolve(editFailure)
  },
  editNodes: (edits: Record<string, unknown>) => {
    batches.push(edits)
    return Promise.resolve(editFailure)
  },
  copyNodes: (nodes: FileNode[], parentId: string | null) => {
    copied.push({ ids: nodes.map((n) => n.id), parentId })
    return Promise.resolve(null)
  },
  trash: () => Promise.resolve(trashId),
  listChildren: (parentId: string | null) =>
    Promise.resolve(tree.filter((n) => n.parentId === parentId)),
  readFile: () => Promise.resolve(new Blob(['content'])),
}

vi.mock('../sync/connections', () => ({
  connectionFor: () => Promise.resolve({ files: hasProvider ? files : null }),
}))

const {
  copyNodes,
  createFolder,
  deleteNodes,
  downloadNode,
  emptyTrash,
  moveNodes,
  packArchive,
  restoreNodes,
  setExecutable,
  trashNodes,
  uploadFiles,
} = await import('./files')

const node = (id: string, parentId: string | null): FileNode => ({
  id,
  parentId,
  role: null,
  nodeType: parentId === null ? 'directory' : 'file',
  name: id,
  blobId: null,
  type: null,
  size: null,
  target: null,
  executable: false,
  created: '2026-01-01T00:00:00Z',
  modified: '2026-01-01T00:00:00Z',
})

beforeEach(() => {
  destroyed = []
  created = []
  synced.length = 0
  destroyFailure = null
  hasProvider = true
  tree = []
  edited = []
  editFailure = null
  batches = []
  trashId = 'trash'
  copied = []
})

describe('copying', () => {
  it('takes the whole subtree from the server, parents first', async () => {
    tree = [node('leaf', 'mid'), node('root', null), node('mid', 'root'), node('other', null)]

    expect(await copyNodes('acc', ['root'], 'dest')).toBeNull()

    expect(copied).toEqual([{ ids: ['root', 'mid', 'leaf'], parentId: 'dest' }])
    expect(synced).toEqual(['acc'])
  })
})

describe('moving to the Trash', () => {
  it('moves everything in one go and refreshes once', async () => {
    expect(await trashNodes('acc', ['document', 'folder'])).toEqual({ error: null })

    expect(batches).toEqual([{ document: { parentId: 'trash' }, folder: { parentId: 'trash' } }])
    expect(synced).toEqual(['acc'])
  })

  it('touches nothing where the server has no Trash, rather than deleting for good', async () => {
    trashId = null

    expect(await trashNodes('acc', ['document'])).toBeNull()

    expect(batches).toEqual([])
    expect(destroyed).toEqual([])
  })

  it('restores the folder and the name, which the Trash may have changed', async () => {
    await restoreNodes('acc', [{ ...node('n1', 'home'), name: 'a.txt' }])

    expect(batches).toEqual([{ n1: { parentId: 'home', name: 'a.txt' } }])
  })

  it('empties by destroying what is inside and keeping the Trash itself', async () => {
    tree = [node('old', 'trash'), node('elsewhere', 'home')]

    await emptyTrash('acc', 'trash')

    expect(destroyed).toEqual([['old']])
  })
})

describe('deleting for good', () => {
  it('reports the first refusal but still resyncs, so the tree is not left lying', async () => {
    destroyFailure = { type: 'forbidden', permanent: true }

    expect(await deleteNodes('acc', ['root'])).toBe('forbidden')
    expect(destroyed).toEqual([['root']])
    expect(synced).toEqual(['acc'])
  })
})

describe('uploading', () => {
  it('sends the files one after another into the folder', async () => {
    // The server's maxConcurrentUpload is commonly 2; firing a whole drop at
    // once earns a rate limit rather than a faster upload.
    await uploadFiles('acc', 'dir', [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.txt', { type: 'text/plain' }),
    ])

    expect(created.map((f) => f.name)).toEqual(['a.txt', 'b.txt'])
    expect(created.every((f) => f.parentId === 'dir')).toBe(true)
  })

  it('gives a type to a file the browser could not identify', async () => {
    await uploadFiles('acc', null, [new File(['x'], 'mystery')])

    expect(created[0]!.type).toBe('application/octet-stream')
  })

  it('refreshes the local tree once, after the whole batch', async () => {
    await uploadFiles('acc', null, [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')])

    expect(synced).toEqual(['acc'])
  })
})

describe('moving nodes', () => {
  it('re-parents each one and refreshes once', async () => {
    expect(await moveNodes('acc', ['a', 'b'], 'dest')).toBeNull()

    expect(edited).toEqual([
      { id: 'a', edit: { parentId: 'dest' } },
      { id: 'b', edit: { parentId: 'dest' } },
    ])
    expect(synced).toEqual(['acc'])
  })

  it('moves to the top level with a null parent', async () => {
    await moveNodes('acc', ['a'], null)

    expect(edited[0]!.edit).toEqual({ parentId: null })
  })

  it('keeps going after one is refused, so the rest are not stranded', async () => {
    // A name that collides in the destination should not hold up the others.
    editFailure = { type: 'alreadyExists', permanent: true }

    expect(await moveNodes('acc', ['a', 'b'], 'dest')).toBe('alreadyExists')
    expect(edited).toHaveLength(2)
  })
})

describe('reading a file', () => {
  it('hands back what the provider downloaded', async () => {
    const file = node('f', 'root')

    expect(await (await downloadNode('acc', file))!.text()).toBe('content')
  })

  it('has nothing to offer without a provider', async () => {
    hasProvider = false

    expect(await downloadNode('acc', node('f', 'root'))).toBeNull()
  })
})

describe('the executable bit', () => {
  it('is written as an edit to that one node, and the tree refreshed', async () => {
    expect(await setExecutable('acc', 'f', true)).toBeNull()

    expect(edited).toEqual([{ id: 'f', edit: { executable: true } }])
    expect(synced).toEqual(['acc'])
  })

  it('reports a refusal instead of leaving the pane claiming it took', async () => {
    editFailure = { type: 'forbidden', description: 'Read only', permanent: true }

    expect(await setExecutable('acc', 'f', true)).toBe('Read only')
  })
})

describe('packing an archive', () => {
  /** A file the server has content for; one without is left out of the zip. */
  const file = (id: string, parentId: string): FileNode => ({
    ...node(id, parentId),
    blobId: `blob-${id}`,
  })

  it('walks a selected folder and reads every file under it', async () => {
    tree = [node('root', null), file('a.txt', 'root'), file('b.txt', 'root')]

    const { blob, error } = await packArchive('acc', ['root'])

    expect(error).toBeNull()
    // A real zip, checked by unpacking it rather than by its length.
    const unpacked = unzipSync(new Uint8Array(await blob!.arrayBuffer()))
    expect(Object.keys(unpacked).sort()).toEqual(['root/a.txt', 'root/b.txt'])
  })

  it('reads the tree from the server, not from what the caller had', async () => {
    // A stale local copy misses exactly the child that was just added, and the
    // archive would quietly be short a file.
    tree = [node('root', null), file('late.txt', 'root')]

    const { blob } = await packArchive('acc', ['root'])

    expect(Object.keys(unzipSync(new Uint8Array(await blob!.arrayBuffer())))).toContain(
      'root/late.txt',
    )
  })

  it('says there is nothing to pack rather than handing back an empty zip', async () => {
    tree = [node('root', null)]

    expect(await packArchive('acc', [])).toEqual({ blob: null, error: null })
  })

  it('has nothing to offer without a provider', async () => {
    hasProvider = false

    expect(await packArchive('acc', ['root'])).toEqual({ blob: null, error: 'noProvider' })
  })
})

describe('a server without file storage', () => {
  it('says so rather than pretending the write happened', async () => {
    hasProvider = false

    expect(await createFolder('acc', null, 'x')).toBe('noProvider')
    expect(synced).toEqual([])
  })
})

import type { FileNode, FileNodeRole, FileNodeType } from '../../../domain/file'

// FileNode objects as served by draft-ietf-jmap-filenode. Only what we use;
// the spec also carries accessed, isSubscribed, myRights and shareWith — see
// filenode.md for why the first two stay out.

export interface JmapFileNode {
  id: string
  parentId?: string | null
  role?: string | null
  nodeType?: string | null
  '@type'?: string | null
  name?: string | null
  blobId?: string | null
  type?: string | null
  mediaType?: string | null
  target?: string[] | null
  size?: number | null
  executable?: boolean | null
  created?: string | null
  modified?: string | null
}

const NODE_TYPES: readonly string[] = ['file', 'directory', 'symlink']
const ROLES: readonly string[] = [
  'root',
  'home',
  'temp',
  'trash',
  'documents',
  'downloads',
  'music',
  'pictures',
  'videos',
]

/**
 * An unknown nodeType becomes 'file' rather than being dropped.
 *
 * The list is open to registration, so a node type we have never heard of is
 * not a protocol error — and a node missing from the tree would be worse than
 * one shown with the wrong icon.
 */
function toNodeType(v: string | null | undefined): FileNodeType {
  return NODE_TYPES.includes(v ?? '') ? (v as FileNodeType) : 'file'
}

/** Unknown roles are not actionable, so keep them as ordinary folders. */
function toRole(v: string | null | undefined): FileNodeRole {
  return ROLES.includes(v ?? '') ? (v as FileNodeRole) : null
}

/**
 * A symlink's path, or null.
 *
 * Checked element by element because it is what a link *shows*: the draft says
 * a symlink's target must be non-null and everything else's must be null, but a
 * server that gets that wrong should leave the row looking like a link to
 * nowhere rather than putting `[object Object]` on the screen.
 */
function toTarget(raw: string[] | null | undefined): string[] | null {
  if (!Array.isArray(raw) || !raw.every((part) => typeof part === 'string')) return null
  return raw
}

export function toFileNode(n: JmapFileNode): FileNode {
  const created = n.created ?? ''
  return {
    id: n.id,
    parentId: n.parentId ?? null,
    role: toRole(n.role),
    nodeType: toNodeType(n['@type']?.toLowerCase() ?? n.nodeType),
    name: n.name ?? '',
    blobId: n.blobId ?? null,
    type: n.mediaType ?? n.type ?? null,
    size: typeof n.size === 'number' ? n.size : null,
    target: toTarget(n.target),
    executable: n.executable === true,
    created,
    // The spec lets a client leave modified unset; fall back to created so
    // sorting by it never has to deal with a hole.
    modified: n.modified ?? created,
  }
}

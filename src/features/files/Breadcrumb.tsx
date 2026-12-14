import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { FileNode } from '../../domain/file'
import { dragKind } from '../../lib/dragAndDrop'
import { t } from '../../lib/i18n'
import { nodeLabel } from './nodePresentation'

export function Breadcrumb({
  trail,
  onDropNodes,
  dragging,
}: {
  trail: FileNode[] | undefined
  onDropNodes: (parentId: string | null) => void
  dragging: { current: string[] }
}) {
  const [over, setOver] = useState<string | null>(null)
  /*
   * The trail doubles as a drop target so a node can be moved *up* the tree,
   * which the listing alone cannot offer: a folder that is not a child of the
   * one being viewed has no row to aim at. Each crumb is always there rather
   * than appearing mid-drag — a target that shows up under way is hard to hit
   * and impossible to hand a drag to in a test.
   */
  const crumbProps = (id: string | null, key: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (dragKind(e) !== 'filenode' || dragging.current.includes(id ?? '')) return
      e.preventDefault()
      setOver(key)
    },
    onDragLeave: () => setOver((at) => (at === key ? null : at)),
    onDrop: (e: React.DragEvent) => {
      if (dragKind(e) !== 'filenode') return
      e.preventDefault()
      setOver(null)
      onDropNodes(id)
    },
    'data-over': over === key || undefined,
  })

  return (
    <nav className="flex min-w-0 items-center gap-1 text-sm">
      <Link
        to="/files"
        search={(previous) => ({ ...previous, preview: undefined })}
        {...crumbProps(null, 'root')}
        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control px-1.5 py-1 font-medium text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink data-over:bg-accent-wash data-over:text-ink sm:min-h-0 sm:min-w-0"
      >
        {t('files.root')}
      </Link>
      {(trail ?? []).map((node, i, all) => (
        <span key={node.id} className="flex min-w-0 items-center gap-1">
          <span className="text-ink-subtle">/</span>
          {i === all.length - 1 ? (
            <span className="truncate px-1.5 py-1 font-medium text-ink">{nodeLabel(node)}</span>
          ) : (
            <Link
              to="/files/$folderId"
              params={{ folderId: node.id }}
              search={(previous) => ({ ...previous, preview: undefined })}
              {...crumbProps(node.id, node.id)}
              className="flex min-h-11 min-w-11 items-center justify-center truncate rounded-control px-1.5 py-1 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink data-over:bg-accent-wash data-over:text-ink sm:min-h-0 sm:min-w-0"
            >
              {nodeLabel(node)}
            </Link>
          )}
        </span>
      ))}
    </nav>
  )
}

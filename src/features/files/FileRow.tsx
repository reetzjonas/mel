import { useState } from 'react'
import type { FileNode } from '../../domain/file'
import { formatBytes } from '../../lib/bytes'
import { draggableTouchClass, suppressContextMenu } from '../../lib/dragAndDrop'
import { t } from '../../lib/i18n'
import { Icon } from '../../ui/Icon'
import { Tooltip } from '../../ui/Tooltip'
import { nodeIcon, nodeLabel } from './nodePresentation'
import { symlinkPath } from './symlink'

export function FileRow({
  node,
  checked,
  selecting,
  previewed,
  isDropTarget,
  busy,
  onToggle,
  onOpen,
  onRename,
  onShare,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOverFolder,
  onDragLeaveFolder,
  onDropOnFolder,
}: {
  node: FileNode
  checked: boolean
  selecting: boolean
  previewed: boolean
  isDropTarget: boolean
  busy: boolean
  onToggle: (extend: boolean) => void
  onOpen: () => void
  onRename: () => void
  /** Absent where it cannot be shared (no server support, or in the Trash). */
  onShare?: () => void
  onDelete: () => void
  onDragStart: (e: React.DragEvent) => void
  onDragEnd: () => void
  onDragOverFolder: (e: React.DragEvent) => void
  onDragLeaveFolder: () => void
  onDropOnFolder: (e: React.DragEvent) => void
}) {
  const isDir = node.nodeType === 'directory'
  /*
   * A draggable element swallows clicks on the controls inside it: pressing
   * the checkbox and moving a pixel starts a drag instead, which is why
   * ticking a row was all but impossible with a mouse. Dragging is therefore
   * switched off while the pointer is over a control, and the row is dragged
   * by its name instead.
   */
  const [dragOff, setDragOff] = useState(false)
  return (
    <li
      draggable={!dragOff}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onContextMenu={suppressContextMenu}
      {...(isDir
        ? {
            onDragOver: onDragOverFolder,
            onDragLeave: onDragLeaveFolder,
            onDrop: onDropOnFolder,
          }
        : {})}
      data-checked={checked || undefined}
      data-selected={previewed || undefined}
      data-over={isDropTarget || undefined}
      className={`group flex items-center gap-1 rounded-control pr-1 transition-colors hover:bg-surface-2 data-checked:bg-accent-wash data-selected:bg-accent-wash data-over:ring-2 data-over:ring-accent ${draggableTouchClass}`}
    >
      <span
        className="shrink-0 sm:py-2 sm:pl-2"
        onMouseEnter={() => setDragOff(true)}
        onMouseLeave={() => setDragOff(false)}
      >
        {/* The icon doubles as the checkbox, the way the avatar does in the
            mail list — and, as there, it reacts to the pointer being on the
            icon itself rather than anywhere in the row, which otherwise reads
            as the folder icon vanishing as the mouse passes by. Touch has no
            hover at all, so there the checkbox appears only once selecting has
            been turned on. On a phone the box sits in a 44px target, so ticking
            a row is not a matter of hitting 17px. */}
        <span className="relative flex size-11 items-center justify-center sm:block sm:size-[17px]">
          <Icon
            name={nodeIcon(node)}
            size={17}
            className={`${checked ? 'invisible' : ''} ${isDir ? 'text-accent' : 'text-ink-subtle'}`}
          />
          <button
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={`${t('files.select')} ${node.name}`}
            onClick={(e) => {
              e.stopPropagation()
              onToggle(e.shiftKey)
            }}
            className={`absolute inset-0 flex items-center justify-center transition-opacity ${
              checked || selecting ? 'opacity-100' : 'opacity-0 hover:opacity-100'
            }`}
          >
            <span
              className={`flex size-[17px] items-center justify-center rounded-[4px] ${
                checked
                  ? 'bg-accent text-accent-ink'
                  : 'bg-surface-2 text-ink-muted ring-1 ring-line ring-inset'
              }`}
            >
              <Icon name="check" size={13} />
            </span>
          </button>
        </span>
      </span>
      <button
        type="button"
        // Labelled by the name alone: the visible text also carries the size
        // or "Folder", and the row's other two buttons carry the name too, so
        // without this there is no way to address just this row.
        aria-label={nodeLabel(node)}
        // While selecting, the whole row is a target for the selection rather
        // than a way into the folder — otherwise ticking things on a phone
        // means hitting a 17px box.
        onClick={(e) => (selecting ? onToggle(e.shiftKey) : onOpen())}
        className="flex min-w-0 flex-1 items-center py-2 pl-2 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{nodeLabel(node)}</span>
          <span className="block truncate text-xs text-ink-subtle">
            {isDir
              ? t('files.folder')
              : node.nodeType === 'symlink'
                ? `${t('files.symlink')} → ${symlinkPath(node)}`
                : formatBytes(node.size ?? 0)}
          </span>
        </span>
      </button>
      {/* Kept mounted rather than conditionally rendered: a row whose buttons
          appear on hover would change height as the pointer crosses it. */}
      <span
        onMouseEnter={() => setDragOff(true)}
        onMouseLeave={() => setDragOff(false)}
        className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-lg:opacity-100"
      >
        {onShare && (
          <Tooltip label={t('sharing.action')}>
            <button
              type="button"
              aria-label={`${t('sharing.action')}: ${node.name}`}
              disabled={busy}
              onClick={onShare}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-control p-1.5 text-ink-muted transition-colors hover:bg-surface hover:text-ink lg:min-h-0 lg:min-w-0"
            >
              <Icon name="users" size={14} />
            </button>
          </Tooltip>
        )}
        <Tooltip label={t('files.rename')}>
          <button
            type="button"
            aria-label={`${t('files.rename')} ${node.name}`}
            disabled={busy}
            onClick={onRename}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-control p-1.5 text-ink-muted transition-colors hover:bg-surface hover:text-ink lg:min-h-0 lg:min-w-0"
          >
            <Icon name="compose" size={14} />
          </button>
        </Tooltip>
        <Tooltip label={t('files.delete')}>
          <button
            type="button"
            aria-label={`${t('files.delete')} ${node.name}`}
            disabled={busy}
            onClick={onDelete}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-control p-1.5 text-ink-muted transition-colors hover:bg-surface hover:text-danger lg:min-h-0 lg:min-w-0"
          >
            <Icon name="trash" size={14} />
          </button>
        </Tooltip>
      </span>
    </li>
  )
}

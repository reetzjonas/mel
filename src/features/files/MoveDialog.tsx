import { useRef } from 'react'
import type { FileNode } from '../../domain/file'
import { ancestorsIn } from '../../lib/fileTree'
import { t } from '../../lib/i18n'
import { Icon } from '../../ui/Icon'
import { modalPanelClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { useMobileLayout, usePopover, usePopoverPosition } from '../../ui/usePopover'
import { nodeLabel } from './nodePresentation'

const fullPath = (o: { name: string; path: string }) => (o.path ? `${o.path} / ${o.name}` : o.name)

export function MoveDialog({
  title,
  all,
  targets,
  atTopLevel,
  anchor,
  onPick,
  onClose,
}: {
  title: string
  all: FileNode[]
  targets: FileNode[]
  atTopLevel: boolean
  anchor: HTMLElement | null
  onPick: (parentId: string | null) => void
  onClose: () => void
}) {
  // Moving to the top level is only an option when it is not where they are.
  const above = ancestorsIn(all)
  const options: Array<{ id: string | null; name: string; path?: string }> = [
    ...(atTopLevel ? [] : [{ id: null, name: t('files.move.top') }]),
    ...targets
      .map((n) => ({ id: n.id, name: nodeLabel(n), path: above(n).map(nodeLabel).join(' / ') }))
      // Each folder right behind the one it is in.
      .sort((a, b) => fullPath(a).localeCompare(fullPath(b))),
  ]
  const panel = useRef<HTMLDivElement>(null)
  const mobile = useMobileLayout()
  const mobileViewport = useMobileViewport()
  const position = usePopoverPosition(anchor)
  useModal({ panel, onClose, enabled: mobile })
  usePopover({ panel, anchor, onClose })
  const contents = (
    <>
      <header className="shrink-0 border-b border-line px-4 py-3 sm:px-5">
        <h2 className="text-center text-sm font-semibold">{title}</h2>
      </header>
      <div className="min-h-0 flex-1 p-4">
        {options.length === 0 ? (
          <p className="text-xs text-ink-subtle">{t('files.move.nowhere')}</p>
        ) : (
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
            {options.map((o) => (
              <li key={o.id ?? 'top'}>
                <button
                  type="button"
                  onClick={() => onPick(o.id)}
                  className="flex w-full items-center gap-2 rounded-control px-2 py-2 text-left text-sm transition-colors hover:bg-surface-2"
                >
                  <Icon name="folder" size={15} className="shrink-0 text-accent" />
                  <span className="min-w-0">
                    <span className="block truncate">{o.name}</span>
                    {o.path && (
                      <span className="block truncate text-xs text-ink-subtle">{o.path}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
  if (!mobile) {
    return (
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label={title}
        className="animate-rise fixed z-50 flex max-h-[70vh] w-80 flex-col overflow-hidden rounded-control bg-raised shadow-overlay ring-1 ring-line"
        style={position ?? undefined}
      >
        {contents}
      </div>
    )
  }
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-6"
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={title}
        className={`${modalPanelClass} max-h-[70vh] max-w-md max-sm:max-h-[92dvh] max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
      >
        {contents}
      </div>
    </div>
  )
}

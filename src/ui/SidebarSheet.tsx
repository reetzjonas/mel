import { useRef } from 'react'
import { DialogHeader } from './DialogHeader'
import { modalPanelClass, modalScrimClass } from './styles'
import { useModal } from './useModal'

/** The sidebar as a bottom sheet, below `lg` where there is no room for it. */
export function SidebarSheet({
  title,
  closeLabel,
  children,
  onClose,
}: {
  title: string
  closeLabel: string
  children: React.ReactNode
  onClose: () => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useModal({ panel: panelRef, initialFocus: closeRef, onClose })

  return (
    <div className={`${modalScrimClass} lg:hidden`}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`${modalPanelClass} max-h-[85dvh] rounded-t-panel`}
      >
        <DialogHeader title={title} closeLabel={closeLabel} closeRef={closeRef} onClose={onClose} />
        <div className="min-h-0 overflow-y-auto px-3 pb-4">{children}</div>
      </div>
    </div>
  )
}

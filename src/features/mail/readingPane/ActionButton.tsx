import { useRef, useState } from 'react'
import { Icon, type IconName } from '../../../ui/Icon'
import { Tooltip } from '../../../ui/Tooltip'
import { usePopover } from '../../../ui/usePopover'

/**
 * `labelled` spells the action out next to its icon once the toolbar is wide
 * enough for it — a container query, not a viewport one: the pane's width comes
 * from the three-column layout around it, so a wide window can still leave it
 * narrow. Below that threshold, and for the toggles that stay bare (see the
 * call sites), the tooltip and `aria-label` carry the name exactly as before.
 */
export function ActionButton({
  icon,
  label,
  onClick,
  active,
  labelled,
  disabled,
}: {
  icon: IconName
  label: string
  onClick: () => void
  active?: boolean
  labelled?: boolean
  /** Visibly disabled rather than a handler that quietly returns early. */
  disabled?: boolean
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
        className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md p-2 transition-colors hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-40 sm:min-h-0 sm:min-w-0 ${active ? 'text-honey' : 'text-ink-muted hover:text-ink'}`}
      >
        <Icon name={icon} size={16} className="shrink-0" />
        {labelled && (
          <span className="hidden pr-0.5 text-[13px] leading-none font-medium @3xl:inline">
            {label}
          </span>
        )}
      </button>
    </Tooltip>
  )
}

/**
 * Archive and delete while the pane is showing a conversation.
 *
 * The button itself takes the **one message** you are reading; the caret next
 * to it offers the whole conversation. Which one is the default matters more
 * here than anywhere else in the toolbar: the two differ by every other
 * message in the thread, and telling them apart afterwards means noticing the
 * snackbar in time.
 */
export function SplitAction({
  icon,
  label,
  threadLabel,
  optionsLabel,
  onMessage,
  onThread,
}: {
  icon: IconName
  label: string
  threadLabel: string
  optionsLabel: string
  onMessage: () => void
  onThread: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  usePopover({ panel: ref, onClose: () => setOpen(false), enabled: open })

  return (
    <span ref={ref} className="relative flex items-center">
      <ActionButton icon={icon} label={label} labelled onClick={onMessage} />
      <Tooltip label={optionsLabel}>
        <button
          type="button"
          aria-label={optionsLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="-ml-1.5 flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md p-2 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink sm:min-h-0 sm:min-w-0"
        >
          <Icon name="chevronDown" size={12} />
        </button>
      </Tooltip>
      {open && (
        <span
          role="menu"
          className="animate-rise absolute top-full left-0 z-20 mt-1 w-56 overflow-hidden rounded-control bg-raised py-1 shadow-overlay ring-1 ring-line"
        >
          {[[label, onMessage] as const, [threadLabel, onThread] as const].map(([text, run]) => (
            <button
              key={text}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                run()
              }}
              className="block min-h-11 w-full px-3 py-1.5 text-left text-sm transition-colors hover:bg-surface-2 sm:min-h-0"
            >
              {text}
            </button>
          ))}
        </span>
      )}
    </span>
  )
}

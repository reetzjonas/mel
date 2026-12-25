import { useRef, useState } from 'react'
import { currentLocale, t, type MsgKey } from '../lib/i18n'
import { formatWhen, toLocalInput, whenPresets, type WhenPreset } from '../lib/whenPresets'
import { DialogHeader } from './DialogHeader'
import { inputClass, modalPanelClass, modalScrimClass } from './styles'
import { useMobileViewport, useModal } from './useModal'

const LABEL: Record<WhenPreset, MsgKey> = {
  laterToday: 'when.laterToday',
  tomorrow: 'when.tomorrow',
  nextWeek: 'when.nextWeek',
}

/** Picks a moment in the future: one tap for the usual ones, a field for any other. */
export function WhenDialog({
  title,
  confirmLabel,
  latest,
  onPick,
  onClose,
}: {
  title: string
  confirmLabel: string
  /** Nothing after this moment can be chosen. */
  latest?: Date
  onPick: (at: Date) => void
  onClose: () => void
}) {
  const [now] = useState(() => new Date())
  const presets = whenPresets(now).filter((p) => !latest || p.at <= latest)
  const [value, setValue] = useState(() => toLocalInput(presets[0]?.at ?? now))
  const [error, setError] = useState<string | null>(null)
  const panel = useRef<HTMLFormElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: first, onClose })

  return (
    <div
      className={modalScrimClass}
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      <form
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        noValidate
        className={`${modalPanelClass} max-w-sm max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
        onSubmit={(e) => {
          e.preventDefault()
          const at = new Date(value)
          if (!(at.getTime() > Date.now())) setError(t('when.past'))
          else if (latest && at > latest)
            setError(`${t('when.tooLate')} ${formatWhen(latest, currentLocale)}`)
          else onPick(at)
        }}
      >
        <DialogHeader
          title={title}
          closeLabel={t('when.cancel')}
          onClose={onClose}
          action={
            <button
              type="submit"
              className="text-sm font-semibold text-ink-muted hover:text-accent"
            >
              {confirmLabel}
            </button>
          }
        />
        <div className="space-y-3 overflow-y-auto p-4">
          <div className="space-y-px">
            {presets.map(({ preset, at }, i) => (
              <button
                key={preset}
                ref={i === 0 ? first : undefined}
                type="button"
                onClick={() => onPick(at)}
                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-control px-2 py-1.5 text-left text-sm hover:bg-surface-2"
              >
                <span>{t(LABEL[preset])}</span>
                <span className="text-xs text-ink-muted">{formatWhen(at, currentLocale)}</span>
              </button>
            ))}
          </div>
          <label className="block space-y-1 border-t border-line pt-3">
            <span className="text-xs text-ink-muted">{t('when.custom')}</span>
            <input
              type="datetime-local"
              className={inputClass}
              min={toLocalInput(now)}
              max={latest && toLocalInput(latest)}
              value={value}
              onChange={(e) => {
                setError(null)
                setValue(e.target.value)
              }}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </form>
    </div>
  )
}

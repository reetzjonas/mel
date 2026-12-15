import { useRef, useState } from 'react'
import { t } from '../../lib/i18n'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { DialogHeader } from '../../ui/DialogHeader'
import { inputClass, modalPanelClass, modalScrimClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'

/** What deleting asks, and what it does once confirmed. */
export interface NameDialogDelete {
  label: string
  /** Shown instead of the button when the thing cannot be deleted. */
  blockedReason?: string
  message: string
  /**
   * Resolves to null when done, to a follow-up question when the server wants
   * one more confirmation (a non-empty book), or to an error to show.
   */
  run: (confirmedFollowUp: boolean) => Promise<null | { followUp: string } | { error: string }>
}

/**
 * Name something — an address book, a group — or rename or delete it.
 *
 * The same shape as the calendar dialog minus the colour: writes go straight
 * to the server, so the dialog stays open and says why when it refuses.
 */
export function NameDialog({
  title,
  initialName,
  onSave,
  remove,
  onClose,
}: {
  title: string
  initialName: string
  /** Resolves to an error to show, or null when saved. */
  onSave: (name: string) => Promise<string | null>
  remove?: NameDialogDelete
  onClose: () => void
}) {
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<{ message: string; followUp: boolean } | null>(null)
  const panel = useRef<HTMLFormElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: input, onClose, enabled: asking === null })

  const trimmed = name.trim()
  const changed = trimmed !== initialName

  async function save() {
    if (!trimmed || busy || !changed) return
    setBusy(true)
    setError(null)
    const failure = await onSave(trimmed)
    setBusy(false)
    if (failure) setError(failure)
    else onClose()
  }

  async function runDelete(followUp: boolean) {
    if (!remove) return
    setAsking(null)
    setBusy(true)
    setError(null)
    const r = await remove.run(followUp)
    setBusy(false)
    if (!r) return onClose()
    if ('followUp' in r) return setAsking({ message: r.followUp, followUp: true })
    setError(r.error)
  }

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
        className={`${modalPanelClass} max-w-sm max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <DialogHeader
          title={title}
          closeLabel={t('contacts.cancel')}
          onClose={onClose}
          action={
            <button
              type="submit"
              disabled={!trimmed || busy || !changed}
              className="text-sm font-semibold text-ink-muted hover:text-accent disabled:text-ink-subtle"
            >
              {t('contacts.save')}
            </button>
          }
        />
        <div className="space-y-4 overflow-y-auto p-4 sm:p-5">
          <label className="block space-y-1">
            <span className="text-xs text-ink-muted">{t('contacts.name')}</span>
            <input
              ref={input}
              className={inputClass}
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {error && <p className="text-xs text-danger">{error}</p>}
          {remove && (
            <div className="space-y-1">
              <button
                type="button"
                disabled={busy || Boolean(remove.blockedReason)}
                onClick={() => setAsking({ message: remove.message, followUp: false })}
                className="inline-flex min-h-11 items-center text-sm text-danger hover:underline disabled:text-ink-subtle disabled:no-underline sm:min-h-0"
              >
                {remove.label}
              </button>
              {remove.blockedReason && (
                <p className="text-xs text-ink-subtle">{remove.blockedReason}</p>
              )}
            </div>
          )}
        </div>
      </form>
      {asking && remove && (
        <ConfirmDialog
          title={remove.label}
          message={asking.message}
          cancelLabel={t('contacts.cancel')}
          confirmLabel={remove.label}
          onConfirm={() => void runDelete(asking.followUp)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  )
}

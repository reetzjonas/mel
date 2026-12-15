import { useMemo, useRef } from 'react'
import { useUi } from '../../app/store'
import { displayName, type Contact } from '../../domain/contact'
import { findDuplicates } from '../../domain/contactDuplicates'
import { t } from '../../lib/i18n'
import { MERGE_UNDO_MS, mergeDuplicates } from '../../services/contacts'
import { Avatar } from '../../ui/Avatar'
import { DialogHeader } from '../../ui/DialogHeader'
import { modalPanelClass, modalScrimClass, primaryButtonClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'

/**
 * Cards that look like the same person, a set at a time, each mergeable into
 * its first card. Reads the live contact list, so a merged set drops out by
 * itself and an undone one comes back.
 */
export function DuplicatesDialog({
  accountId,
  contacts,
  onClose,
}: {
  accountId: string
  contacts: Contact[]
  onClose: () => void
}) {
  const { showSnackbar } = useUi()
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: close, onClose })
  const sets = useMemo(() => findDuplicates(contacts), [contacts])
  const groups = useMemo(() => contacts.filter((c) => c.kind === 'group'), [contacts])

  async function merge(set: Contact[]) {
    const undo = await mergeDuplicates(accountId, set, groups)
    showSnackbar(
      {
        message: t('contacts.duplicates.merged'),
        actionLabel: t('mail.undo'),
        action: () =>
          void undo().then((ok) => {
            if (!ok) showSnackbar({ message: t('contacts.duplicates.undoFailed') })
          }),
      },
      MERGE_UNDO_MS,
    )
  }

  return (
    <div
      className={modalScrimClass}
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('contacts.duplicates.title')}
        className={`${modalPanelClass} max-w-lg max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
      >
        <DialogHeader
          title={t('contacts.duplicates.title')}
          closeLabel={t('contacts.duplicates.close')}
          closeRef={close}
          onClose={onClose}
        />
        <div className="space-y-3 overflow-y-auto p-4 sm:p-5">
          {sets.length === 0 && (
            <p className="text-sm text-ink-muted">{t('contacts.duplicates.none')}</p>
          )}
          {sets.map((set) => (
            <section
              key={set.map((c) => c.id).join()}
              aria-label={displayName(set[0]!)}
              className="space-y-2 rounded-panel bg-surface-2/50 p-3"
            >
              <ul className="space-y-1.5">
                {set.map((c, i) => (
                  <li key={c.id} className="flex items-center gap-2.5">
                    <Avatar
                      name={displayName(c)}
                      email={c.emails[0]?.value ?? displayName(c)}
                      size={28}
                      src={c.photo}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {displayName(c)}
                        {i === 0 && (
                          <span className="ml-2 text-xs text-ink-muted">
                            ({t('contacts.duplicates.kept')})
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-ink-subtle">
                        {[...c.emails.map((e) => e.value), ...c.phones.map((p) => p.value)].join(
                          ' · ',
                        )}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <button type="button" className={primaryButtonClass} onClick={() => void merge(set)}>
                {t('contacts.duplicates.merge')}
              </button>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

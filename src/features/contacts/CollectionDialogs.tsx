import { useRef } from 'react'
import type { AddressBook, Contact } from '../../domain/contact'
import { t } from '../../lib/i18n'
import { DialogHeader } from '../../ui/DialogHeader'
import { Icon } from '../../ui/Icon'
import { modalPanelClass, modalScrimClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'
import {
  createAddressBook,
  deleteAddressBook,
  renameAddressBook,
} from '../../services/addressBooks'
import { createGroup, deleteContact, updateContact } from '../../services/contacts'
import { NameDialog } from './NameDialog'

export function AddressBookDialog({
  accountId,
  book,
  onClose,
}: {
  accountId: string
  /** null → a new book. */
  book: AddressBook | null
  onClose: () => void
}) {
  return (
    <NameDialog
      title={book ? t('contacts.book.edit') : t('contacts.book.new')}
      initialName={book?.name ?? ''}
      onSave={(name) =>
        book ? renameAddressBook(accountId, book.id, name) : createAddressBook(accountId, name)
      }
      {...(book && book.mayDelete
        ? {
            remove: {
              label: t('contacts.book.delete'),
              // New cards go to the default book; without one there is nowhere to put them.
              ...(book.isDefault ? { blockedReason: t('contacts.book.deleteDefault') } : {}),
              message: t('contacts.book.deleteMessage'),
              run: async (withContents) => {
                const r = await deleteAddressBook(accountId, book.id, { withContents })
                if (r.ok) return null
                // Not empty: that is a question, not an error.
                if (r.hasContents) return { followUp: t('contacts.book.deleteWithContents') }
                return { error: r.message ?? t('contacts.book.deleteFailed') }
              },
            },
          }
        : {})}
      onClose={onClose}
    />
  )
}

/** Which group the selected cards should join. */
export function GroupPickerDialog({
  groups,
  onPick,
  onClose,
}: {
  groups: Contact[]
  onPick: (group: Contact) => void
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: close, onClose })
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
        aria-label={t('contacts.group.add')}
        className={`${modalPanelClass} max-w-sm max-sm:rounded-t-panel`}
      >
        <DialogHeader
          title={t('contacts.group.add')}
          closeLabel={t('contacts.cancel')}
          closeRef={close}
          onClose={onClose}
        />
        <div className="overflow-y-auto p-2">
          {groups.length === 0 && (
            <p className="p-2 text-sm text-ink-muted">{t('contacts.group.none')}</p>
          )}
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => onPick(g)}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-sm hover:bg-surface-2"
            >
              <Icon name="users" size={14} className="text-ink-muted" />
              <span className="truncate">{g.fullName || '—'}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * Create a group, or rename or delete one.
 *
 * A group is a card of its own (JSContact `kind: group`), so unlike a book it
 * goes through the usual contact writes and works offline; deleting it leaves
 * its members alone.
 */
export function GroupDialog({
  accountId,
  addressBookId,
  group,
  onClose,
  onDeleted,
}: {
  accountId: string
  /** Where a new group is filed. */
  addressBookId: string
  /** null → a new group. */
  group: Contact | null
  onClose: () => void
  onDeleted: () => void
}) {
  return (
    <NameDialog
      title={group ? t('contacts.group.edit') : t('contacts.group.new')}
      initialName={group?.fullName ?? ''}
      onSave={async (name) => {
        if (group) await updateContact(accountId, { ...group, fullName: name })
        else await createGroup(accountId, addressBookId, name)
        return null
      }}
      {...(group
        ? {
            remove: {
              label: t('contacts.group.delete'),
              message: t('contacts.group.deleteMessage'),
              run: async () => {
                await deleteContact(accountId, group.id)
                onDeleted()
                return null
              },
            },
          }
        : {})}
      onClose={onClose}
    />
  )
}

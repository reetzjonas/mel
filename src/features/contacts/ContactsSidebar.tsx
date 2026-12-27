import type { AddressBook, Contact } from '../../domain/contact'
import { t } from '../../lib/i18n'
import { Icon, type IconName } from '../../ui/Icon'

/** What the contact list is showing. */
export type ContactsView =
  { type: 'all' } | { type: 'book'; id: string } | { type: 'group'; id: string }

const sectionClass =
  'mt-3 mb-1.5 flex items-center justify-between pr-1.5 pl-2.5 text-[11px] font-semibold tracking-[0.06em] text-ink-subtle uppercase'
// A fixed box that only fades in, so a hovered row is no taller than the rest.
const rowActionClass =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-muted transition-opacity hover:text-ink lg:h-5 lg:w-5 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100'
const addButtonClass =
  'flex h-11 w-11 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink lg:h-5 lg:w-5'

function ViewRow({
  icon,
  name,
  active,
  onSelect,
  onEdit,
  onShare,
}: {
  icon: IconName
  name: string
  active: boolean
  onSelect: () => void
  onEdit?: () => void
  onShare?: () => void
}) {
  return (
    <div
      data-active={active || undefined}
      className="group flex items-center rounded-control pr-1.5 transition-colors hover:bg-surface-2 data-active:bg-accent-wash"
    >
      <button
        type="button"
        aria-current={active || undefined}
        onClick={onSelect}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 py-[7px] pl-2.5 text-left text-[13px] lg:min-h-0"
      >
        <Icon name={icon} size={14} className="shrink-0 text-ink-muted" />
        <span className="truncate">{name}</span>
      </button>
      {onShare && (
        <button
          type="button"
          aria-label={`${t('sharing.action')}: ${name}`}
          onClick={onShare}
          className={rowActionClass}
        >
          <Icon name="users" size={12} />
        </button>
      )}
      {onEdit && (
        <button
          type="button"
          aria-label={`${t('contacts.editLabel')}: ${name}`}
          onClick={onEdit}
          className={rowActionClass}
        >
          <Icon name="draft" size={12} />
        </button>
      )}
    </div>
  )
}

/**
 * The address books and groups, as views onto the contact list. Rendered in
 * the desktop aside and in the mobile sheet alike, like the calendar's.
 */
export function ContactsSidebar({
  books,
  groups,
  view,
  onView,
  onEditBook,
  onShareBook,
  onEditGroup,
}: {
  books: AddressBook[]
  groups: Contact[]
  view: ContactsView
  onView: (view: ContactsView) => void
  /** A book to edit, or 'new'. */
  onEditBook: (book: AddressBook | 'new') => void
  /** Absent where the server cannot share. */
  onShareBook?: (book: AddressBook) => void
  /** A group to edit, or 'new'. */
  onEditGroup: (group: Contact | 'new') => void
}) {
  return (
    <nav aria-label={t('contacts.sidebar')}>
      <ViewRow
        icon="contact"
        name={t('contacts.all')}
        active={view.type === 'all'}
        onSelect={() => onView({ type: 'all' })}
      />
      <div className={sectionClass}>
        <span>{t('contacts.books')}</span>
        <button
          type="button"
          aria-label={t('contacts.book.new')}
          onClick={() => onEditBook('new')}
          className={addButtonClass}
        >
          <Icon name="plus" size={13} />
        </button>
      </div>
      {books.map((b) => (
        <ViewRow
          key={b.id}
          icon="folder"
          name={b.name}
          active={view.type === 'book' && view.id === b.id}
          onSelect={() => onView({ type: 'book', id: b.id })}
          {...(b.mayWrite ? { onEdit: () => onEditBook(b) } : {})}
          {...(onShareBook ? { onShare: () => onShareBook(b) } : {})}
        />
      ))}
      <div className={sectionClass}>
        <span>{t('contacts.groups')}</span>
        <button
          type="button"
          aria-label={t('contacts.group.new')}
          onClick={() => onEditGroup('new')}
          className={addButtonClass}
        >
          <Icon name="plus" size={13} />
        </button>
      </div>
      {groups.map((g) => (
        <ViewRow
          key={g.id}
          icon="users"
          name={g.fullName || '—'}
          active={view.type === 'group' && view.id === g.id}
          onSelect={() => onView({ type: 'group', id: g.id })}
          onEdit={() => onEditGroup(g)}
        />
      ))}
    </nav>
  )
}

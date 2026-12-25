import { Link } from '@tanstack/react-router'
import type { EmailHeader } from '../../../domain/email'
import { formatFullDate } from '../../../lib/dates'
import { Icon } from '../../../ui/Icon'
import type { ContactByEmail } from '../hooks'
import { Tag } from './ConversationRows'
import { t } from '../../../lib/i18n'
import { Avatar } from '../../../ui/Avatar'
import { Tooltip } from '../../../ui/Tooltip'

function AddressLine({ label, list }: { label: string; list: EmailHeader['to'] }) {
  if (!list.length) return null
  return (
    <div className="truncate text-xs text-ink-muted">
      <span className="font-medium">{label}:</span>{' '}
      {list.map((a, i) => (
        <Tooltip key={i} label={a.email}>
          <span>
            {a.name || a.email}
            {i < list.length - 1 ? ', ' : ''}
          </span>
        </Tooltip>
      ))}
    </div>
  )
}

export function ConversationHeader({
  expanded,
  messages,
}: {
  expanded: EmailHeader
  messages: EmailHeader[]
}) {
  const isThread = messages.length > 1
  // Senders, oldest first, each named once: the same shape the list row uses.
  const participants = [
    ...new Map(
      messages.flatMap((m) => m.from.map((a) => [a.email.toLowerCase(), a.name || a.email])),
    ).values(),
  ].join(', ')
  return (
    <header className="px-4 pt-1 pb-3 lg:px-6">
      <h2 className="text-xl leading-snug font-semibold">
        {expanded.subject || t('mail.noSubject')}
      </h2>
      {isThread && (
        <p className="truncate text-xs text-ink-subtle">
          {`${messages.length} ${t('mail.messagesCount')} · ${participants}`}
        </p>
      )}
    </header>
  )
}

export function MessageHeader({
  expanded,
  contacts,
}: {
  expanded: EmailHeader
  contacts: Map<string, ContactByEmail> | undefined
}) {
  const sender = expanded.from[0]
  const senderContact = sender?.email ? contacts?.get(sender.email.toLowerCase()) : undefined
  return (
    <div className="flex shrink-0 items-center gap-3 px-4 py-3 lg:px-6">
      {sender && (
        <Avatar
          name={sender.name ?? sender.email}
          email={sender.email}
          src={senderContact?.photo}
          size={40}
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-semibold">
              {sender?.name || sender?.email || t('mail.unknownSender')}
            </span>
            {senderContact && (
              <Tooltip label={t('mail.viewContact')}>
                <Link
                  to="/contacts/$contactId"
                  params={{ contactId: senderContact.id }}
                  aria-label={t('mail.viewContact')}
                  className="shrink-0 text-ink-subtle transition-colors hover:text-accent"
                >
                  <Icon name="contact" size={13} />
                </Link>
              </Tooltip>
            )}
          </span>
          {/* Opened from the Drafts folder: it is yours and unsent, and
                  nothing else about the pane says so. */}
          {expanded.keywords['$draft'] && <Tag label={t('mail.draft')} tone="honey" />}
          <span className="shrink-0 text-xs text-ink-subtle">
            {expanded.receivedAt && formatFullDate(expanded.receivedAt)}
          </span>
        </div>
        {/* Always visible, not just on hover: a spoofed display name is a
                common phishing trick, and the address underneath it is the
                one detail that gives it away. */}
        {sender?.name && sender.email && (
          <p className="truncate text-xs text-ink-muted">
            <span className="font-medium">{t('mail.from')}:</span> {sender.email}
          </p>
        )}
        <AddressLine label={t('mail.to')} list={expanded.to} />
        <AddressLine label={t('mail.cc')} list={expanded.cc} />
      </div>
    </div>
  )
}

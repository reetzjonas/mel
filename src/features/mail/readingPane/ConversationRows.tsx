import { useEffect, useRef } from 'react'
import type { EmailHeader } from '../../../domain/email'
import { formatListDate } from '../../../lib/dates'
import type { ContactByEmail } from '../hooks'
import { cleanPreview } from '../../../lib/preview'
import { t } from '../../../lib/i18n'
import { Avatar } from '../../../ui/Avatar'

/** A small caption on a message row: draft, or just arrived. */
export function Tag({ label, tone }: { label: string; tone: 'accent' | 'honey' }) {
  return (
    <span
      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${
        tone === 'accent' ? 'bg-accent text-accent-ink' : 'bg-honey/15 text-honey'
      }`}
    >
      {label}
    </span>
  )
}

/** One message of a conversation, folded away: enough to recognise it by. */
export function CollapsedMessage({
  message,
  arrived,
  photos,
  onOpen,
}: {
  message: EmailHeader
  /** Turned up while this conversation was open, rather than being part of it
   *  when you got here — worth pointing at, since nothing else moved. */
  arrived: boolean
  /** Sender email → contact, looked up once for the whole thread. */
  photos: Map<string, ContactByEmail> | undefined
  onOpen: () => void
}) {
  const sender = message.from[0]
  const unread = !message.keywords['$seen']
  const draft = Boolean(message.keywords['$draft'])
  const ref = useRef<HTMLButtonElement>(null)

  // A message arriving under a pane you are reading is easy to miss entirely:
  // bring it into view once, without yanking the message you are reading away.
  useEffect(() => {
    if (arrived) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [arrived])

  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      aria-label={`${t('mail.showMessage')}: ${sender?.name || sender?.email || t('mail.unknownSender')}`}
      className={`flex w-full shrink-0 items-center gap-3 border-b px-4 py-2 text-left transition-colors lg:px-6 ${
        arrived
          ? 'animate-rise border-accent bg-accent-wash hover:bg-accent-wash'
          : 'border-line hover:bg-surface-2'
      }`}
    >
      <Avatar
        name={sender?.name ?? sender?.email ?? '?'}
        email={sender?.email ?? '?'}
        src={sender?.email ? photos?.get(sender.email.toLowerCase())?.photo : undefined}
        size={24}
      />
      <span
        className={`shrink-0 truncate text-[13px] ${unread ? 'font-semibold text-ink' : 'text-ink'}`}
      >
        {sender?.name || sender?.email || t('mail.unknownSender')}
      </span>
      {draft && <Tag label={t('mail.draft')} tone="honey" />}
      {arrived && <Tag label={t('mail.arrived')} tone="accent" />}
      <span className="min-w-0 flex-1 truncate text-xs text-ink-subtle">
        {cleanPreview(message.preview)}
      </span>
      <span className="shrink-0 text-[11px] text-ink-subtle">
        {formatListDate(message.receivedAt)}
      </span>
    </button>
  )
}

/** The messages between the ends of a long thread, folded into one band. */
export function FoldedBand({ count, onExpand }: { count: number; onExpand: () => void }) {
  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={`${t('mail.expandFolded')}: ${count} ${t('mail.messagesCount')}`}
      className="flex w-full shrink-0 items-center gap-3 border-b border-line px-4 py-2 transition-colors hover:bg-surface-2 lg:px-6"
    >
      <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-surface-2 px-2 text-[11px] font-semibold text-ink-muted">
        {count}
      </span>
      <span className="h-px flex-1 bg-line-strong" />
    </button>
  )
}

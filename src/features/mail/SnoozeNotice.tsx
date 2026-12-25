import { useNavigate } from '@tanstack/react-router'
import { useUi } from '../../app/store'
import type { EmailHeader } from '../../domain/email'
import { snoozedUntil } from '../../domain/snooze'
import { currentLocale, t, tf } from '../../lib/i18n'
import { formatWhen } from '../../lib/whenPresets'
import { unsnooze } from '../../services/snooze'
import { Icon } from '../../ui/Icon'

/** On a message lying in Snoozed: when it comes back, and the way to have it now (issue #123). */
export function SnoozeNotice({
  accountId,
  email,
  mailboxId,
}: {
  accountId: string
  email: EmailHeader
  mailboxId: string
}) {
  const showSnackbar = useUi((s) => s.showSnackbar)
  const navigate = useNavigate()
  const until = snoozedUntil(email.keywords)
  if (until === null) return null

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 border-t border-line bg-accent-wash px-4 py-2 text-sm lg:px-6"
    >
      <Icon name="snooze" size={14} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-[1_1_12rem]">
        <p className="font-medium">
          {tf('mail.snoozedUntil', { when: formatWhen(new Date(until), currentLocale) })}
        </p>
        <p className="text-xs text-ink-muted">{t('mail.snoozedHint')}</p>
      </div>
      <button
        type="button"
        onClick={() =>
          void unsnooze(accountId, [email.id]).then((undo) => {
            void navigate({ to: '/mail/$mailboxId', params: { mailboxId } })
            showSnackbar(
              undo
                ? {
                    message: t('mail.movedToInbox'),
                    actionLabel: t('mail.undo'),
                    action: () => void undo(),
                  }
                : { message: t('mail.notSpamFailed') },
            )
          })
        }
        className="min-h-11 shrink-0 font-medium text-accent hover:underline sm:min-h-0"
      >
        {t('mail.unsnooze')}
      </button>
    </div>
  )
}

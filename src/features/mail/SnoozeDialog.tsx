import { useUi } from '../../app/store'
import { currentLocale, t, tf } from '../../lib/i18n'
import { formatWhen } from '../../lib/whenPresets'
import { snooze } from '../../services/snooze'
import { WhenDialog } from '../../ui/WhenDialog'

/** Asks until when, and hides the messages until then. */
export function SnoozeDialog({
  accountId,
  ids,
  onDone,
  onClose,
}: {
  accountId: string
  ids: string[]
  /** The messages have left the folder. */
  onDone?: () => void
  onClose: () => void
}) {
  const showSnackbar = useUi((s) => s.showSnackbar)
  return (
    <WhenDialog
      title={t('mail.snooze')}
      confirmLabel={t('mail.snooze')}
      onClose={onClose}
      onPick={(until) => {
        onClose()
        void snooze(accountId, ids, until).then((undo) => {
          if (undo) onDone?.()
          showSnackbar(
            undo
              ? {
                  message: tf('mail.snoozedUntil', { when: formatWhen(until, currentLocale) }),
                  actionLabel: t('mail.undo'),
                  action: () => void undo(),
                }
              : { message: t('mail.snoozeFailed') },
          )
        })
      }}
    />
  )
}

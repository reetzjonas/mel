import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useUi } from '../../app/store'
import { currentLocale, t, tf } from '../../lib/i18n'
import { formatWhen } from '../../lib/whenPresets'
import { cancelScheduled } from '../../services/send'
import { Icon } from '../../ui/Icon'
import { useScheduled } from './hooks'

/** On a message the server is holding: when it goes out, and the way to stop it (issue #122). */
export function ScheduledNotice({ accountId, emailId }: { accountId: string; emailId: string }) {
  const scheduled = useScheduled(accountId, emailId)
  const showSnackbar = useUi((s) => s.showSnackbar)
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  if (!scheduled) return null

  async function cancel(submissionId: string) {
    setBusy(true)
    try {
      const drafts = await cancelScheduled(accountId, submissionId)
      await navigate({
        to: '/mail/$mailboxId/$emailId',
        params: { mailboxId: drafts, emailId },
        replace: true,
      })
      showSnackbar({ message: t('mail.scheduledCancelled') }, 4000)
    } catch {
      showSnackbar({ message: t('mail.scheduledCancelFailed') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 border-t border-line bg-accent-wash px-4 py-2 text-sm lg:px-6"
    >
      <Icon name="clock" size={14} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-[1_1_12rem]">
        <p className="font-medium">
          {tf('mail.scheduledFor', {
            when: formatWhen(new Date(scheduled.sendAt), currentLocale),
          })}
        </p>
        <p className="text-xs text-ink-muted">{t('mail.scheduledHint')}</p>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => void cancel(scheduled.id)}
        className="min-h-11 shrink-0 font-medium text-accent hover:underline disabled:opacity-50 sm:min-h-0"
      >
        {t('mail.scheduledCancel')}
      </button>
    </div>
  )
}

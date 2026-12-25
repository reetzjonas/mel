import { useState } from 'react'
import { useUi } from '../../app/store'
import { Keyword, type EmailBody, type EmailHeader } from '../../domain/email'
import { t, tf } from '../../lib/i18n'
import { declineReadReceipt, sendReadReceipt } from '../../services/readReceipts'
import { useCanSendReceipts } from './hooks'
import { Band } from './SecureNotice'

/**
 * The sender would like to know that this was opened (issue #69). Asked for
 * each message and never answered on its own: a receipt confirms the address
 * and the moment of reading to whoever wrote.
 */
export function ReceiptNotice({
  accountId,
  email,
  body,
  ownEmail,
}: {
  accountId: string
  email: EmailHeader
  body: EmailBody
  ownEmail: string
}) {
  const canSend = useCanSendReceipts()
  const showSnackbar = useUi((s) => s.showSnackbar)
  const [busy, setBusy] = useState(false)
  const [answered, setAnswered] = useState<string | null>(null)
  const askedBy = body.receiptTo ?? []
  const own = email.from.some((a) => a.email.toLowerCase() === ownEmail.toLowerCase())
  if (
    !canSend ||
    !askedBy.length ||
    own ||
    answered === email.id ||
    email.keywords[Keyword.mdnSent] ||
    email.keywords[Keyword.draft]
  )
    return null

  const send = () => {
    setBusy(true)
    sendReadReceipt(accountId, email)
      .then(
        () => {
          setAnswered(email.id)
          showSnackbar({ message: t('receipt.sent') }, 4000)
        },
        () => showSnackbar({ message: t('receipt.failed') }),
      )
      .finally(() => setBusy(false))
  }

  return (
    <Band tone="neutral" icon="receipt">
      <p className="font-medium text-ink">
        {/* The address it goes to, which need not be the one in From. */}
        {tf('receipt.asked', { address: askedBy.map((a) => a.email).join(', ') })}
      </p>
      <p className="text-xs">{t('receipt.hint')}</p>
      <div className="mt-1 flex flex-wrap gap-x-4 text-xs font-medium">
        <button
          type="button"
          disabled={busy}
          onClick={send}
          className="min-h-11 text-accent hover:underline disabled:opacity-50 sm:min-h-0"
        >
          {t('receipt.send')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void declineReadReceipt(accountId, email.id)}
          className="min-h-11 text-ink-muted hover:text-ink hover:underline disabled:opacity-50 sm:min-h-0"
        >
          {t('receipt.decline')}
        </button>
      </div>
    </Band>
  )
}

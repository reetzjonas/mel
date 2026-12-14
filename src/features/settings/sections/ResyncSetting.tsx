import { useState } from 'react'
import { useUi } from '../../../app/store'
import { t } from '../../../lib/i18n'
import { resyncAccount } from '../../../services/accounts'
import { secondaryButtonClass } from '../../../ui/styles'

export function ResyncSetting({ accountId }: { accountId: string }) {
  const [busy, setBusy] = useState(false)
  const { showSnackbar } = useUi()
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={busy}
        className={secondaryButtonClass}
        onClick={() => {
          setBusy(true)
          void resyncAccount(accountId)
            .then(() => showSnackbar({ message: t('settings.resync.done') }))
            .finally(() => setBusy(false))
        }}
      >
        {busy ? t('settings.resync.running') : t('settings.resync')}
      </button>
      <p className="text-xs text-ink-subtle">{t('settings.resync.hint')}</p>
    </div>
  )
}

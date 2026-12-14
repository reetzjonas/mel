import { useNavigate } from '@tanstack/react-router'
import { t } from '../../../lib/i18n'
import { signOut } from '../../../services/accounts'
import { type Account } from '../../../domain/account'
import { ResyncSetting } from './ResyncSetting'

/**
 * Signing out closes the dialog by navigating away: the account it describes
 * stops existing, so leaving the panel standing would show empty tabs.
 */
export function AccountSetting({ account, onDone }: { account: Account; onDone: () => void }) {
  const navigate = useNavigate()
  return (
    <>
      <p className="text-sm text-ink-muted">{account.label}</p>
      <ResyncSetting accountId={account.id} />
      <button
        type="button"
        className="min-h-11 rounded-control border border-danger px-3 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger-wash sm:min-h-0"
        onClick={() => {
          void signOut(account.id).then(() => {
            onDone()
            void navigate({ to: '/mail' })
          })
        }}
      >
        {t('settings.signOut')}
      </button>
    </>
  )
}

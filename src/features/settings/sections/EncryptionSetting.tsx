import { useState } from 'react'
import { useUi } from '../../../app/store'
import { t } from '../../../lib/i18n'
import {
  disableEncryption,
  enableEncryption,
  isAccountEncrypted,
  lock,
} from '../../../services/encryption'
import { lockOwnKeys } from '../../../services/pgpKeys'
import { lockOwnCertificates } from '../../../services/smimeKeys'
import { NameDialog } from '../../../ui/NameDialog'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../../ui/styles'

export function EncryptionSetting({ accountId }: { accountId: string }) {
  const [enabled, setEnabled] = useState(() => isAccountEncrypted(accountId))
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [disabling, setDisabling] = useState(false)
  const bumpUnlock = useUi((s) => s.bumpUnlock)

  if (enabled) {
    return (
      <>
        <div className="space-y-3">
          <p className="text-sm text-ink-muted">{t('crypto.enabled')}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => {
                lock(accountId)
                // Locking mel is the "walking away" button: an OpenPGP key or S/MIME
                // certificate left open behind it would read mail the lock just hid.
                lockOwnKeys(accountId)
                lockOwnCertificates(accountId)
                bumpUnlock()
              }}
            >
              {t('crypto.lockNow')}
            </button>
            <button
              type="button"
              className="rounded-control border border-danger px-3 py-2 text-sm text-danger transition-colors hover:bg-danger-wash"
              onClick={() => setDisabling(true)}
              disabled={busy}
            >
              {t('crypto.disable')}
            </button>
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        {disabling && (
          <NameDialog
            title={t('crypto.disable')}
            inputType="password"
            trimValue={false}
            confirmLabel={t('crypto.disable')}
            cancelLabel={t('folder.cancel')}
            onClose={() => setDisabling(false)}
            onConfirm={(p) => {
              setBusy(true)
              void disableEncryption(accountId, p)
                .then((ok) => {
                  if (ok) setEnabled(false)
                  else setError(t('crypto.wrongPassphrase'))
                })
                .finally(() => {
                  setBusy(false)
                  setDisabling(false)
                })
            }}
          />
        )}
      </>
    )
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (pass.length < 8 || pass !== confirm) {
          setError(pass !== confirm ? t('crypto.mismatch') : t('crypto.wrongPassphrase'))
          return
        }
        setBusy(true)
        void enableEncryption(accountId, pass)
          .then(() => setEnabled(true))
          .catch((err) => setError(err instanceof Error ? err.message : String(err)))
          .finally(() => setBusy(false))
      }}
    >
      <p className="text-sm text-ink-muted">{t('crypto.enableHint')}</p>
      <input
        className={inputClass}
        type="password"
        placeholder={t('crypto.passphrase')}
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        autoComplete="new-password"
      />
      <input
        className={inputClass}
        type="password"
        placeholder={t('crypto.confirm')}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        autoComplete="new-password"
      />
      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy || !pass} className={primaryButtonClass}>
        {busy ? t('crypto.working') : t('crypto.enable')}
      </button>
    </form>
  )
}

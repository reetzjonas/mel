import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useState } from 'react'
import { needsBackup } from '../../domain/pgp'
import { t } from '../../lib/i18n'
import { ownKeys } from '../../services/pgpKeys'
import {
  disableServerEncryption,
  enableServerEncryption,
  KeyNotBackedUp,
  serverEncryption,
  type ServerEncryption,
} from '../../services/serverEncryption'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Skeleton } from '../../ui/Skeleton'
import { primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { KeyFacts } from '../pgp/KeyFacts'

/**
 * Settings → Security: the server encrypting incoming mail to the user's
 * OpenPGP key (issue #103). Read from the server each time the section opens,
 * since another client may have changed it.
 */
export function ServerEncryptionSetting({ accountId }: { accountId: string }) {
  const keys = useLiveQuery(() => ownKeys(accountId), [accountId])
  const [status, setStatus] = useState<ServerEncryption | 'failed' | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<'on' | 'off' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    () =>
      serverEncryption(accountId).then(
        (s) => setStatus(s),
        () => setStatus('failed'),
      ),
    [accountId],
  )
  useEffect(() => {
    void load()
  }, [load])

  if (status === null || keys === undefined) return <Skeleton className="h-4 w-56" />
  if (status === 'failed') return <p className="text-sm text-ink-muted">{t('ear.failed')}</p>

  const run = (action: () => Promise<void>) => {
    setConfirming(null)
    setBusy(true)
    setError(null)
    void action()
      .then(load, (e: unknown) =>
        setError(e instanceof KeyNotBackedUp ? t('ear.backupFirst') : t('ear.refused')),
      )
      .finally(() => setBusy(false))
  }

  if (status.enabled) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">{t('ear.on')}</p>
        {status.info && <KeyFacts info={status.info} />}
        {!status.held && <p className="text-sm text-danger">{t('ear.notHeld')}</p>}
        <p className="text-xs text-ink-subtle">{t('ear.offHint')}</p>
        {error && <p className="text-sm text-danger">{error}</p>}
        <button
          type="button"
          disabled={busy}
          className={secondaryButtonClass}
          onClick={() => setConfirming('off')}
        >
          {t('ear.turnOff')}
        </button>
        {confirming === 'off' && (
          <ConfirmDialog
            title={t('ear.turnOffTitle')}
            message={t('ear.offHint')}
            cancelLabel={t('pgp.cancel')}
            confirmLabel={t('ear.turnOff')}
            onClose={() => setConfirming(null)}
            onConfirm={() => run(() => disableServerEncryption(accountId))}
          />
        )}
      </div>
    )
  }

  const usable = keys.filter((k) => !k.revoked)
  const key = usable.find((k) => k.fingerprint === chosen) ?? usable[0]
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink-muted">{t('ear.hint')}</p>
      {!key ? (
        <p className="text-sm text-ink-muted">{t('ear.noKey')}</p>
      ) : (
        <>
          {usable.length > 1 && (
            <select
              aria-label={t('ear.key')}
              className="rounded-control border border-line bg-canvas px-2 py-1 text-sm"
              value={key.fingerprint}
              onChange={(e) => setChosen(e.target.value)}
            >
              {usable.map((k) => (
                <option key={k.fingerprint} value={k.fingerprint}>
                  {k.userIds[0] ?? k.fingerprint.slice(-16)}
                </option>
              ))}
            </select>
          )}
          {needsBackup(key) && <p className="text-sm text-danger">{t('ear.backupFirst')}</p>}
          {error && <p className="text-sm text-danger">{error}</p>}
          <button
            type="button"
            disabled={busy || needsBackup(key)}
            className={primaryButtonClass}
            onClick={() => setConfirming('on')}
          >
            {t('ear.turnOn')}
          </button>
        </>
      )}
      {confirming === 'on' && key && (
        <ConfirmDialog
          title={t('ear.turnOnTitle')}
          message={t('ear.cost')}
          cancelLabel={t('pgp.cancel')}
          confirmLabel={t('ear.turnOn')}
          onClose={() => setConfirming(null)}
          onConfirm={() => run(() => enableServerEncryption(accountId, key.fingerprint))}
        />
      )}
    </div>
  )
}

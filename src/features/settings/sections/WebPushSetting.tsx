import { useEffect, useState } from 'react'
import { t } from '../../../lib/i18n'
import { isAccountEncrypted } from '../../../services/encryption'
import {
  disableWebPush,
  enableWebPush,
  isSubscribed,
  pushDetailsEnabled,
  setPushDetails,
  webPushSupported,
} from '../../../services/webPush'
import { requestNotificationPermission } from '../../../services/notifications'
import { primaryButtonClass, secondaryButtonClass } from '../../../ui/styles'

/**
 * Whether a push may name the sender and subject.
 *
 * Disabled rather than hidden for an encrypted account: the reason it cannot
 * be had is worth reading, and a control that quietly vanishes when another
 * tab is touched reads like a bug. Encryption is asked synchronously because
 * the two settings sit on different tabs — turning it on over in Security and
 * coming back here mounts this afresh, with the flag already cleared by
 * enableEncryption().
 */
function PushDetailsSetting({ accountId }: { accountId: string }) {
  const encrypted = isAccountEncrypted(accountId)
  const [on, setOn] = useState<boolean | null>(null)

  useEffect(() => {
    void pushDetailsEnabled(accountId).then(setOn)
  }, [accountId])

  if (on === null) return null
  return (
    <div className="space-y-1.5 border-t border-line pt-3">
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
        <input
          type="checkbox"
          checked={on}
          disabled={encrypted}
          onChange={(e) => {
            const next = e.target.checked
            setOn(next)
            void setPushDetails(accountId, next)
          }}
        />
        {t('push.details')}
      </label>
      <p className="text-sm text-ink-muted">
        {encrypted
          ? t('push.details.encrypted')
          : on
            ? t('push.details.on')
            : t('push.details.off')}
      </p>
      {!encrypted && !on && <p className="text-xs text-ink-subtle">{t('push.details.hint')}</p>}
    </div>
  )
}

export function WebPushSetting({ accountId }: { accountId: string }) {
  const [state, setState] = useState<'loading' | 'unsupported' | 'off' | 'on' | 'busy'>('loading')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      if (!(await webPushSupported(accountId))) return setState('unsupported')
      setState((await isSubscribed()) ? 'on' : 'off')
    })()
  }, [accountId])

  if (state === 'loading') return null
  if (state === 'unsupported')
    return <p className="text-sm text-ink-muted">{t('push.unsupported')}</p>

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">
        {state === 'on' ? t('push.enabled') : t('push.hint')}
      </p>
      <button
        type="button"
        disabled={state === 'busy'}
        className={state === 'on' ? secondaryButtonClass : primaryButtonClass}
        onClick={() => {
          const wasOn = state === 'on'
          setState('busy')
          setError(null)
          void (async () => {
            if (wasOn) {
              await disableWebPush(accountId)
              setState('off')
            } else {
              if (!(await requestNotificationPermission()))
                throw new Error(t('settings.notifications.denied'))
              await enableWebPush(accountId)
              setState('on')
            }
          })().catch((e) => {
            setError(e instanceof Error ? e.message : String(e))
            setState(wasOn ? 'on' : 'off')
          })
        }}
      >
        {state === 'busy'
          ? t('push.working')
          : state === 'on'
            ? t('push.disable')
            : t('push.enable')}
      </button>
      <PushDetailsSetting accountId={accountId} />
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  )
}

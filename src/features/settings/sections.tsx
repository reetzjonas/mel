/*
 * The individual settings controls. Each one owns its own state and talks to
 * its service directly; the dialog only decides which tab a control sits on.
 */
import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTheme, type ThemePreference } from '../../app/theme'
import { useUi } from '../../app/store'
import { t } from '../../lib/i18n'
import { useImagePolicy, setImagePolicy, type ImagePolicy } from '../../lib/imagePolicy'
import { useImageSenders } from '../mail/useImageSenders'
import { setImageSender } from '../../services/imageSenders'
import { resyncAccount, signOut } from '../../services/accounts'
import {
  disableEncryption,
  enableEncryption,
  isAccountEncrypted,
  lock,
} from '../../services/encryption'
import {
  disableWebPush,
  enableWebPush,
  isSubscribed,
  pushDetailsEnabled,
  setPushDetails,
  webPushSupported,
} from '../../services/webPush'
import { requestNotificationPermission } from '../../services/notifications'
import { lockOwnKeys } from '../../services/pgpKeys'
import { hasStoredWidths, resetPanelWidths } from '../../lib/panelWidths'
import { connectionFor } from '../../sync/connections'
import { scheduleSettingsSync } from '../../services/settings'
import type { Account } from '../../domain/account'
import type { VacationSettings } from '../../providers/types'
import { Select } from '../../ui/Select'
import { NameDialog } from '../../ui/NameDialog'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { anchorId, type SettingsAnchor } from './tabs'

export function Section({
  title,
  anchor,
  children,
}: {
  title: string
  /** Set so a link from elsewhere can open settings on this section. */
  anchor?: SettingsAnchor
  children: React.ReactNode
}) {
  return (
    <section
      {...(anchor ? { id: anchorId(anchor) } : {})}
      className="space-y-3 rounded-panel bg-surface p-5 shadow-panel"
    >
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export function LanguageSetting({ accountId }: { accountId?: string }) {
  const stored = localStorage.getItem('mel:lang') ?? 'system'
  return (
    <Select
      className="sm:max-w-sm"
      aria-label={t('settings.language')}
      defaultValue={stored}
      onChange={(e) => {
        if (e.target.value === 'system') localStorage.removeItem('mel:lang')
        else localStorage.setItem('mel:lang', e.target.value)
        if (accountId) void scheduleSettingsSync(accountId, ['lang'])
        location.reload()
      }}
    >
      <option value="system">{t('settings.language.system')}</option>
      <option value="en">English</option>
      <option value="de">Deutsch</option>
    </Select>
  )
}

/**
 * Whether — and why not — the settings above follow this account to another
 * browser. Capability-gated like every other sync feature in mel: there is
 * no separate toggle to turn it on, only this line saying what happened.
 */
export function SyncSetting({ hasFiles }: { hasFiles: boolean }) {
  return (
    <div className="space-y-1">
      <p className="text-sm text-ink-muted">
        {hasFiles ? t('settings.sync.active') : t('settings.sync.unavailable')}
      </p>
      {hasFiles && <p className="text-xs text-ink-subtle">{t('settings.sync.privacy')}</p>}
    </div>
  )
}

export function ThemeSetting({ accountId }: { accountId?: string }) {
  const { preference, setPreference } = useTheme()
  return (
    <Select
      className="sm:max-w-sm"
      aria-label={t('settings.theme')}
      value={preference}
      onChange={(e) => {
        setPreference(e.target.value as ThemePreference)
        if (accountId) void scheduleSettingsSync(accountId, ['theme'])
      }}
    >
      <option value="system">{t('settings.theme.system')}</option>
      <option value="light">{t('settings.theme.light')}</option>
      <option value="dark">{t('settings.theme.dark')}</option>
    </Select>
  )
}

/**
 * Back to the widths the two draggable panels shipped with.
 *
 * Disabled while there is nothing stored, rather than doing nothing when
 * pressed: a handler that returns early belongs behind a visible `disabled`
 * (see docs/notes/e2e-stability.md — a dead button is dead for people and
 * tests alike).
 *
 * The panels are mounted behind this dialog, so the reset reaches them
 * directly; nothing here needs a reload.
 */
export function PanelWidthSetting() {
  const [stored, setStored] = useState(() => hasStoredWidths())
  const { showSnackbar } = useUi()
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={!stored}
        className={secondaryButtonClass}
        onClick={() => {
          resetPanelWidths()
          setStored(false)
          showSnackbar({ message: t('settings.layout.done') })
        }}
      >
        {t('settings.layout.reset')}
      </button>
      <p className="text-xs text-ink-subtle">{t('settings.layout.hint')}</p>
    </div>
  )
}

export function NotificationSetting() {
  const [status, setStatus] = useState(
    'Notification' in window ? Notification.permission : 'denied',
  )
  if (status === 'granted')
    return <p className="text-sm text-ink-muted">{t('settings.notifications.enabled')}</p>
  if (status === 'denied' && Notification.permission === 'denied')
    return <p className="text-sm text-ink-muted">{t('settings.notifications.denied')}</p>
  return (
    <button
      type="button"
      className={primaryButtonClass}
      onClick={() =>
        void requestNotificationPermission().then((ok) => setStatus(ok ? 'granted' : 'denied'))
      }
    >
      {t('settings.notifications.enable')}
    </button>
  )
}

export function VacationSetting({ accountId }: { accountId: string }) {
  const [v, setV] = useState<VacationSettings | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void connectionFor(accountId).then((c) => c.mail?.getVacation().then(setV))
  }, [accountId])

  if (!v) return <p className="text-sm text-ink-muted">{t('mail.loading')}</p>
  return (
    <div className="space-y-3">
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
        <input
          type="checkbox"
          checked={v.enabled}
          onChange={(e) => setV({ ...v, enabled: e.target.checked })}
        />
        {t('settings.vacation.enabled')}
      </label>
      <p className="text-xs text-ink-subtle">{t('settings.vacation.filterHint')}</p>
      <input
        className={inputClass}
        placeholder={t('settings.vacation.subject')}
        value={v.subject}
        onChange={(e) => setV({ ...v, subject: e.target.value })}
      />
      <textarea
        className={`${inputClass} min-h-24`}
        placeholder={t('settings.vacation.body')}
        value={v.text}
        onChange={(e) => setV({ ...v, text: e.target.value })}
      />
      <button
        type="button"
        className={primaryButtonClass}
        onClick={() =>
          void connectionFor(accountId).then((c) =>
            c.mail?.setVacation(v).then(() => {
              setSaved(true)
              setTimeout(() => setSaved(false), 2000)
            }),
          )
        }
      >
        {saved ? t('settings.vacation.saved') : t('settings.vacation.save')}
      </button>
    </div>
  )
}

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
                // Locking mel is the "walking away" button: an OpenPGP key
                // left open behind it would read mail the lock just hid.
                lockOwnKeys(accountId)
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

export function ConversationSetting({ accountId }: { accountId?: string }) {
  const { conversationView, setConversationView } = useUi()
  return (
    <div className="space-y-1">
      <Select
        className="sm:max-w-sm"
        aria-label={t('settings.conversations')}
        value={conversationView ? 'on' : 'off'}
        onChange={(e) => {
          setConversationView(e.target.value === 'on')
          if (accountId) void scheduleSettingsSync(accountId, ['conversationView'])
        }}
      >
        <option value="on">{t('settings.conversations.on')}</option>
        <option value="off">{t('settings.conversations.off')}</option>
      </Select>
      <p className="text-xs text-ink-subtle">{t('settings.conversations.hint')}</p>
    </div>
  )
}

export function ImageSetting({ accountId }: { accountId?: string }) {
  const policy = useImagePolicy()
  const senders = useImageSenders(accountId)
  const [removing, setRemoving] = useState<string | null>(null)
  const { showSnackbar } = useUi()
  return (
    <div className="space-y-1">
      <Select
        className="sm:max-w-sm"
        aria-label={t('settings.images.ask')}
        value={policy}
        onChange={(e) => {
          const next = e.target.value as ImagePolicy
          setImagePolicy(next)
        }}
      >
        <option value="ask">{t('settings.images.ask')}</option>
        <option value="always">{t('settings.images.always')}</option>
      </Select>
      <p className="text-xs text-ink-subtle">{t('settings.images.hint')}</p>
      {accountId && senders !== undefined && (
        <div className="space-y-2 pt-3">
          <h3 className="text-sm font-medium">{t('settings.images.senders')}</h3>
          <p className="text-xs text-ink-subtle">{t('settings.images.sendersHint')}</p>
          {senders.length === 0 ? (
            <p className="text-xs text-ink-muted">{t('settings.images.noSenders')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {senders.map((email) => (
                <li key={email} className="flex items-center gap-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-all">{email}</span>
                  <button
                    type="button"
                    className="shrink-0 text-accent hover:underline disabled:opacity-50"
                    aria-label={t('settings.images.removeSender').replace('{email}', email)}
                    disabled={removing !== null}
                    onClick={async () => {
                      setRemoving(email)
                      try {
                        await setImageSender(accountId, email, false)
                      } catch {
                        showSnackbar({ message: t('mail.imageSenderFailed') })
                      } finally {
                        setRemoving(null)
                      }
                    }}
                  >
                    {t('settings.images.remove')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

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

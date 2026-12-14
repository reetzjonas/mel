import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { t } from '../../lib/i18n'
import type { EmailAddress } from '../../domain/email'
import { keysVersion, onKeysChanged, unlockedKeys, unlockOwnKeys } from '../../services/pgpKeys'
import type { SecureOptions, SecureProtocol } from '../../domain/secureMail'
import { normalAddress } from '../../domain/smime'
import {
  isCertUnlocked,
  onSmimeChanged,
  smimeVersion,
  unlockOwnCertificates,
} from '../../services/smimeKeys'
import { Icon, type IconName } from '../../ui/Icon'
import { Tooltip } from '../../ui/Tooltip'
import { WkdLookup } from '../pgp/WkdLookup'
import { secureProblemText } from './secureSend'

type SelectedSecurity = SecureOptions & { readonly protocol: SecureProtocol }

/**
 * The recipients an encrypted message could not reach, looked up as the
 * fields change — so "cannot encrypt to Carol" is said while typing, not
 * discovered at Send.
 */
function useMissingKeys(
  accountId: string,
  value: SelectedSecurity,
  key: string,
  /** Moves when a key was saved from here, so the list is looked up again. */
  saved: number,
): string[] {
  const [result, setResult] = useState<{ key: string; missing: string[] } | null>(null)
  const { encrypt, protocol } = value
  useEffect(() => {
    if (!encrypt || !key) return
    let alive = true
    const timer = setTimeout(() => {
      const lookup =
        protocol === 'smime'
          ? import('../../services/smimeWrite').then((m) =>
              m.recipientsWithoutCertificate(accountId, key.split(',')),
            )
          : import('../../services/pgpWrite').then((m) =>
              m.recipientsWithoutKey(accountId, key.split(',')),
            )
      void lookup
        .then((missing) => alive && setResult({ key, missing }))
        .catch(() => alive && setResult(null))
    }, 300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [accountId, encrypt, key, protocol, saved])
  return encrypt && result?.key === key ? result.missing : []
}

function Toggle({
  icon,
  label,
  pressed,
  onToggle,
}: {
  icon: IconName
  label: string
  pressed: boolean
  onToggle: () => void
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onToggle}
        className={`flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-control p-2 text-xs transition-colors sm:min-h-0 sm:min-w-0 ${
          pressed
            ? 'bg-accent-wash text-accent'
            : 'text-ink-muted hover:bg-surface-2 hover:text-ink'
        }`}
      >
        <Icon name={icon} size={16} />
        <span className="hidden font-medium sm:inline">{label}</span>
      </button>
    </Tooltip>
  )
}

/** The two switches, for the composer's footer. */
export function SecurityToggles({
  value,
  protocols,
  onChange,
}: {
  value: SelectedSecurity
  protocols: SecureProtocol[]
  onChange: (next: SecureOptions) => void
}) {
  return (
    <>
      {protocols.length > 1 ? (
        <select
          aria-label={t('compose.securityProtocol')}
          value={value.protocol}
          onChange={(e) =>
            onChange({ ...value, protocol: e.target.value === 'smime' ? 'smime' : 'pgp' })
          }
          className="min-h-11 rounded-control bg-surface px-1 text-xs text-ink-muted sm:min-h-8"
        >
          {protocols.map((protocol) => (
            <option key={protocol} value={protocol}>
              {t(protocol === 'smime' ? 'compose.smime' : 'compose.openPgp')}
            </option>
          ))}
        </select>
      ) : (
        value.protocol === 'smime' && (
          <span className="text-xs text-ink-muted">{t('compose.smime')}</span>
        )
      )}
      <Toggle
        icon="lock"
        label={t('compose.encrypt')}
        pressed={value.encrypt}
        // Encrypting turns signing on with it, the way other clients pair
        // them: an encrypted message nobody can attribute is the odd case.
        onToggle={() =>
          onChange({ ...value, encrypt: !value.encrypt, sign: value.encrypt ? value.sign : true })
        }
      />
      <Toggle
        icon="check"
        label={t('compose.sign')}
        pressed={value.sign}
        onToggle={() => onChange({ ...value, sign: !value.sign })}
      />
    </>
  )
}

/**
 * What the switches mean for this message right now: who has no key, whether
 * the key needs unlocking first, and the two things worth knowing before
 * sending — the subject stays readable, and nothing is saved as a draft.
 */
export function SecurityNotices({
  accountId,
  from,
  value,
  available,
  blindCopy,
  recipients,
}: {
  accountId: string
  from: string | undefined
  value: SelectedSecurity
  available: boolean | undefined
  blindCopy: boolean
  recipients: EmailAddress[]
}) {
  useSyncExternalStore(onKeysChanged, keysVersion)
  useSyncExternalStore(onSmimeChanged, smimeVersion)
  const { protocol, sign, encrypt } = value
  const smime = protocol === 'smime'
  const sender = useLiveQuery(async () => {
    if (!smime || !from || (!encrypt && !sign)) return undefined
    const { smimeSender } = await import('../../services/smimeWrite')
    return smimeSender(accountId, from, { sign, encrypt })
  }, [accountId, from, smime, encrypt, sign])
  const [saved, setSaved] = useState(0)
  const addresses = recipients
    .map((r) => normalAddress(r.email))
    .filter((email) => !smime || email !== normalAddress(from ?? ''))
  const missing = useMissingKeys(accountId, value, addresses.join(','), saved)
  const missingOwn = smime ? sender === null : available === false
  const locked =
    sign &&
    (smime
      ? sender && !isCertUnlocked(accountId, sender.own.fingerprint)
      : available && unlockedKeys(accountId).length === 0)
  const [pass, setPass] = useState('')
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!value.encrypt && !value.sign) return null
  return (
    <div role="status" className="space-y-1 border-t border-line px-4 py-2 text-xs text-ink-muted">
      {missingOwn && (
        <p className="text-danger">{secureProblemText({ kind: 'noOwnKey' }, protocol)}</p>
      )}
      {smime && encrypt && blindCopy && <p className="text-danger">{t('smime.blindCopy')}</p>}
      {missing.length > 0 && (
        <div className="space-y-1">
          <p className="text-danger">
            {secureProblemText({ kind: 'missingKeys', addresses: missing }, protocol)}
          </p>
          {!smime && (
            <WkdLookup
              key={missing.join(',')}
              accountId={accountId}
              addresses={missing.map(
                (email) =>
                  recipients.find((r) => r.email.toLowerCase() === email) ?? { name: null, email },
              )}
              onSaved={() => setSaved((n) => n + 1)}
            />
          )}
        </div>
      )}
      {locked && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!pass) return
            setBusy(true)
            setWrong(false)
            const unlock = smime ? unlockOwnCertificates : unlockOwnKeys
            void unlock(accountId, pass)
              .then((n) => {
                if (n && (!sender || isCertUnlocked(accountId, sender.own.fingerprint))) setPass('')
                else setWrong(true)
              })
              .catch(() => setWrong(true))
              .finally(() => setBusy(false))
          }}
        >
          <span>{secureProblemText({ kind: 'locked' }, protocol)}</span>
          <input
            type="password"
            aria-label={t('pgp.passphrase')}
            placeholder={t('pgp.passphrase')}
            autoComplete="current-password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            className="min-w-0 flex-1 rounded-control border border-line bg-surface px-2 py-1 text-sm text-ink"
          />
          <button
            type="submit"
            disabled={busy || !pass}
            className="font-medium text-accent hover:underline disabled:opacity-50"
          >
            {busy ? t('pgp.unlocking') : t('pgp.unlock')}
          </button>
          {wrong && <span className="text-danger">{t('pgp.wrongPassphrase')}</span>}
        </form>
      )}
      {value.encrypt && <p>{t('compose.encryptNotes')}</p>}
    </div>
  )
}

import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { needsBackup, type KeyInfo, type OwnKey } from '../../domain/pgp'
import { KeyFacts } from '../pgp/KeyFacts'
import { t } from '../../lib/i18n'
import { saveBlob } from '../../lib/saveBlob'
import {
  generateOwnKey,
  importOwnKey,
  inspectSecretKey,
  isUnlocked,
  keysVersion,
  lockOwnKeys,
  markExported,
  onKeysChanged,
  ownKeys,
  publicArmor,
  removeOwnKey,
  type SecretKeyCheck,
} from '../../services/pgpKeys'
import { getIdentities } from '../../services/identities'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Icon } from '../../ui/Icon'
import { Tooltip } from '../../ui/Tooltip'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { useSettingsRoute } from './navigation'

const fileBase = (own: OwnKey) => own.fingerprint.slice(-16).toUpperCase()

/*
 * The stored form is still sealed by its own passphrase, so this hands out
 * exactly what was imported or generated: nothing mel can open alone.
 */
function exportSecret(accountId: string, own: OwnKey) {
  saveBlob(new Blob([own.armored], { type: 'application/pgp-keys' }), `${fileBase(own)}.secret.asc`)
  void markExported(accountId, own.fingerprint)
}

/*
 * Its own file, never appended to the secret key's: importing a file that
 * holds both would revoke the key on the spot.
 */
function exportRevocation(own: OwnKey, revocation: string) {
  saveBlob(
    new Blob([revocation], { type: 'application/pgp-keys' }),
    `${fileBase(own)}.revocation.asc`,
  )
}

/**
 * The backup step of a generated key (issue #104). Not a step of the form
 * that made it but part of the key's card, so closing the dialog does not
 * skip it: it stays until the secret key has been exported.
 */
function BackupBand({ accountId, own }: { accountId: string; own: OwnKey }) {
  const revocation = own.revocation
  return (
    <div role="alert" className="space-y-2 rounded-control bg-danger-wash p-3 text-sm text-danger">
      <p className="font-medium">{t('pgp.backupNeeded')}</p>
      <p>{t('pgp.backupHint')}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryButtonClass}
          onClick={() => exportSecret(accountId, own)}
        >
          {t('pgp.exportSecret')}
        </button>
        {revocation && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => exportRevocation(own, revocation)}
          >
            {t('pgp.exportRevocation')}
          </button>
        )}
      </div>
      {revocation && <p className="text-xs">{t('pgp.revocationHint')}</p>}
    </div>
  )
}

function KeyCard({ accountId, own }: { accountId: string; own: OwnKey }) {
  useSyncExternalStore(onKeysChanged, keysVersion)
  const open = isUnlocked(accountId, own.fingerprint)
  const [removing, setRemoving] = useState(false)
  const name = own.userIds[0] ?? own.fingerprint.slice(-16)
  const unsaved = needsBackup(own)
  const revocation = own.revocation
  return (
    <li className="space-y-2 rounded-control border border-line p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="min-w-0 text-sm font-medium break-words">
          {own.userIds.join(', ') || name}
        </span>
        <span className={`text-xs ${open ? 'text-accent' : 'text-ink-muted'}`}>
          {open ? t('pgp.unlocked') : t('pgp.locked')}
        </span>
      </div>
      <KeyFacts info={own} />
      {unsaved && <BackupBand accountId={accountId} own={own} />}
      <div className="flex flex-wrap gap-2">
        {open && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => lockOwnKeys(accountId)}
          >
            {t('pgp.lock')}
          </button>
        )}
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() =>
            void publicArmor(own).then((armor) =>
              saveBlob(
                new Blob([armor], { type: 'application/pgp-keys' }),
                `${fileBase(own)}.pub.asc`,
              ),
            )
          }
        >
          {t('pgp.exportPublic')}
        </button>
        {!unsaved && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => exportSecret(accountId, own)}
          >
            {t('pgp.exportSecret')}
          </button>
        )}
        {!unsaved && revocation && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => exportRevocation(own, revocation)}
          >
            {t('pgp.exportRevocation')}
          </button>
        )}
        <button
          type="button"
          className="rounded-control border border-danger px-3 py-2 text-sm text-danger transition-colors hover:bg-danger-wash"
          onClick={() => setRemoving(true)}
        >
          {t('pgp.remove')}
        </button>
      </div>
      {removing && (
        <ConfirmDialog
          title={t('pgp.removeTitle')}
          message={unsaved ? t('pgp.removeUnsaved') : t('pgp.removeBody')}
          cancelLabel={t('pgp.cancel')}
          confirmLabel={t('pgp.remove')}
          onClose={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false)
            void removeOwnKey(accountId, own.fingerprint)
          }}
        />
      )}
    </li>
  )
}

/**
 * Importing a key: paste or pick a file, see what it is, then give the
 * passphrase. Two steps because the second depends on the first — a
 * protected key needs its own passphrase checked, an unprotected one needs a
 * new one chosen (mel does not store it otherwise), and a public key needs
 * telling apart before anyone types a passphrase for it.
 */
function ImportForm({ accountId, onDone }: { accountId: string; onDone: () => void }) {
  const [text, setText] = useState('')
  const [binary, setBinary] = useState<Uint8Array | null>(null)
  const [check, setCheck] = useState<Extract<SecretKeyCheck, { info: KeyInfo }> | null>(null)
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const input = () => binary ?? text.trim()

  const inspect = async (value: string | Uint8Array) => {
    setError(null)
    setBusy(true)
    const result = await inspectSecretKey(value).finally(() => setBusy(false))
    if (result.kind === 'invalid') setError(t('pgp.invalid'))
    else if (result.kind === 'public') setError(t('pgp.isPublic'))
    else setCheck(result)
  }

  if (!check) {
    return (
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          void inspect(input())
        }}
      >
        <label className="block text-xs text-ink-muted" htmlFor="pgp-import">
          {t('pgp.importPaste')}
        </label>
        <textarea
          id="pgp-import"
          className={`${inputClass} h-28 font-mono text-xs`}
          value={text}
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value)
            setBinary(null)
          }}
          placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----"
        />
        <input
          ref={file}
          type="file"
          accept=".asc,.gpg,.pgp,.key,application/pgp-keys"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            void f.arrayBuffer().then((buf) => {
              const bytes = new Uint8Array(buf)
              const asText = new TextDecoder().decode(bytes)
              // An armored file is text; a GnuPG export without --armor is not.
              if (asText.includes('-----BEGIN PGP')) {
                setText(asText)
                setBinary(null)
                void inspect(asText.trim())
              } else {
                setText('')
                setBinary(bytes)
                void inspect(bytes)
              }
            })
          }}
        />
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy || !text.trim()} className={primaryButtonClass}>
            {t('pgp.check')}
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => file.current?.click()}
          >
            {t('pgp.chooseFile')}
          </button>
          <button type="button" className={secondaryButtonClass} onClick={onDone}>
            {t('pgp.cancel')}
          </button>
        </div>
      </form>
    )
  }

  const unprotected = check.kind === 'unprotected'
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (unprotected && pass !== confirm) {
          setError(t('pgp.mismatch'))
          return
        }
        setBusy(true)
        void importOwnKey(accountId, input(), pass)
          .then((r) => {
            if (r === 'ok') onDone()
            else setError(r === 'wrongPassphrase' ? t('pgp.wrongPassphrase') : t('pgp.invalid'))
          })
          .finally(() => setBusy(false))
      }}
    >
      <KeyFacts info={check.info} />
      <p className="text-sm text-ink-muted">
        {unprotected ? t('pgp.unprotectedAsk') : t('pgp.protectedAsk')}
      </p>
      <input
        type="password"
        className={inputClass}
        aria-label={t('pgp.passphrase')}
        placeholder={t('pgp.passphrase')}
        autoComplete={unprotected ? 'new-password' : 'current-password'}
        value={pass}
        onChange={(e) => setPass(e.target.value)}
      />
      {unprotected && (
        <input
          type="password"
          className={inputClass}
          aria-label={t('pgp.confirm')}
          placeholder={t('pgp.confirm')}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !pass} className={primaryButtonClass}>
          {busy ? t('pgp.importing') : t('pgp.import')}
        </button>
        <button type="button" className={secondaryButtonClass} onClick={onDone}>
          {t('pgp.cancel')}
        </button>
      </div>
    </form>
  )
}

/**
 * Making a new key (issue #104): who it is for and its passphrase. The
 * backup step follows on the key's card (`BackupBand`): until then mel holds
 * the only copy of something that cannot be re-created, in a browser profile
 * one "clear site data" away from losing it.
 */
function GenerateForm({ accountId, onDone }: { accountId: string; onDone: () => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    void getIdentities(accountId).then(
      ([first]) => {
        if (cancelled || !first) return
        setName((v) => v || first.name)
        setEmail((v) => v || first.email)
      },
      // Offline: the fields stay empty for the user to fill in.
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [accountId])

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (pass !== confirm) {
          setError(t('pgp.mismatch'))
          return
        }
        setBusy(true)
        void generateOwnKey(accountId, { name, email }, pass).then(onDone, () => {
          setError(t('pgp.generateFailed'))
          setBusy(false)
        })
      }}
    >
      <p className="text-sm text-ink-muted">{t('pgp.generateHint')}</p>
      <input
        className={inputClass}
        aria-label={t('pgp.name')}
        placeholder={t('pgp.name')}
        autoComplete="name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        type="email"
        required
        className={inputClass}
        aria-label={t('pgp.email')}
        placeholder={t('pgp.email')}
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        type="password"
        className={inputClass}
        aria-label={t('pgp.passphrase')}
        placeholder={t('pgp.passphrase')}
        autoComplete="new-password"
        value={pass}
        onChange={(e) => setPass(e.target.value)}
      />
      <input
        type="password"
        className={inputClass}
        aria-label={t('pgp.confirm')}
        placeholder={t('pgp.confirm')}
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
      />
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || !pass || !email.trim()}
          className={primaryButtonClass}
        >
          {busy ? t('pgp.generating') : t('pgp.generate')}
        </button>
        <button type="button" className={secondaryButtonClass} onClick={onDone}>
          {t('pgp.cancel')}
        </button>
      </div>
    </form>
  )
}

/**
 * Shell header: a key that exists only in this browser profile. Stays until
 * the secret key is exported, like the storage warning stays until there is
 * room again.
 */
export function PgpBackupWarning({ accountId }: { accountId: string }) {
  const unsaved = useLiveQuery(
    async () => (await ownKeys(accountId)).some(needsBackup),
    [accountId],
  )
  const { open } = useSettingsRoute()
  if (!unsaved) return null
  const label = t('pgp.backupNeeded')
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={() => open('security', 'pgp')}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-control bg-danger-wash px-2 py-1.5 text-danger transition-colors hover:bg-danger hover:text-canvas sm:min-h-0 sm:min-w-0"
      >
        <Icon name="key" size={15} />
      </button>
    </Tooltip>
  )
}

/** Settings → Security: the user's own OpenPGP key (issues #63, #104). */
export function PgpKeySetting({ accountId }: { accountId: string }) {
  const keys = useLiveQuery(() => ownKeys(accountId), [accountId])
  const [mode, setMode] = useState<'import' | 'generate' | null>(null)
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">{t('pgp.hint')}</p>
      {keys && keys.length > 0 ? (
        <ul className="space-y-2">
          {keys.map((k) => (
            <KeyCard key={k.fingerprint} accountId={accountId} own={k} />
          ))}
        </ul>
      ) : (
        keys && !mode && <p className="text-sm text-ink-muted">{t('pgp.none')}</p>
      )}
      {mode === 'import' && <ImportForm accountId={accountId} onDone={() => setMode(null)} />}
      {mode === 'generate' && <GenerateForm accountId={accountId} onDone={() => setMode(null)} />}
      {!mode && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} onClick={() => setMode('import')}>
            {t('pgp.import')}
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => setMode('generate')}
          >
            {t('pgp.generate')}
          </button>
        </div>
      )}
    </div>
  )
}

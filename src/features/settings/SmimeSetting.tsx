import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState, useSyncExternalStore } from 'react'
import { formatFingerprint } from '../../domain/pgp'
import { certCurrent, type OwnCertificate } from '../../domain/smime'
import { t, type MsgKey } from '../../lib/i18n'
import { saveBlob } from '../../lib/saveBlob'
import {
  fromBase64,
  importPkcs12,
  isCertUnlocked,
  lockOwnCertificates,
  onSmimeChanged,
  ownCertificates,
  removeOwnCertificate,
  smimeVersion,
  type CertImportResult,
} from '../../services/smimeKeys'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../ui/styles'

const day = (iso: string) => new Date(iso).toLocaleDateString()

function CertCard({ accountId, own }: { accountId: string; own: OwnCertificate }) {
  useSyncExternalStore(onSmimeChanged, smimeVersion)
  const open = isCertUnlocked(accountId, own.fingerprint)
  const [removing, setRemoving] = useState(false)
  const current = certCurrent(own)
  return (
    <li className="space-y-2 rounded-control border border-line p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="min-w-0 text-sm font-medium break-words">
          {own.subject} {own.emails.length > 0 && `<${own.emails.join(', ')}>`}
        </span>
        <span className={`text-xs ${open ? 'text-accent' : 'text-ink-muted'}`}>
          {open ? t('pgp.unlocked') : t('pgp.locked')}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-ink-muted">{t('pgp.fingerprint')}</dt>
        <dd className="font-mono break-all">{formatFingerprint(own.fingerprint)}</dd>
        <dt className="text-ink-muted">{t('smime.issuer')}</dt>
        <dd>{own.issuer}</dd>
        <dt className="text-ink-muted">{t('smime.validUntil')}</dt>
        <dd className={current ? '' : 'text-danger'}>
          {day(own.notAfter)}
          {!current && ` · ${t('pgp.expired')}`}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        {open && (
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => lockOwnCertificates(accountId)}
          >
            {t('pgp.lock')}
          </button>
        )}
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() =>
            saveBlob(
              new Blob([fromBase64(own.certificate) as BlobPart], {
                type: 'application/pkix-cert',
              }),
              `${own.fingerprint.slice(-16).toUpperCase()}.cer`,
            )
          }
        >
          {t('smime.exportCert')}
        </button>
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
          title={t('smime.removeTitle')}
          message={t('smime.removeBody')}
          cancelLabel={t('pgp.cancel')}
          confirmLabel={t('pgp.remove')}
          onClose={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false)
            void removeOwnCertificate(accountId, own.fingerprint)
          }}
        />
      )}
    </li>
  )
}

const failure: Record<Exclude<CertImportResult, 'ok' | 'needsPassphrase'>, MsgKey> = {
  wrongPassword: 'smime.wrongPassword',
  invalid: 'smime.invalid',
  noKey: 'smime.noKey',
  interrupted: 'smime.importFailed',
}

/**
 * Importing a PKCS#12 file: pick it, give its password. A file that has none
 * comes back asking for a passphrase first, the same rule as an unprotected
 * OpenPGP key.
 */
function ImportForm({ accountId, onDone }: { accountId: string; onDone: () => void }) {
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null)
  const [password, setPassword] = useState('')
  const [needsPassphrase, setNeedsPassphrase] = useState(false)
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!file || busy) return
        setError(null)
        if (needsPassphrase && pass !== confirm) {
          setError(t('pgp.mismatch'))
          return
        }
        setBusy(true)
        void importPkcs12(accountId, file.bytes, password, needsPassphrase ? pass : password)
          .then((result) => {
            if (result === 'ok') onDone()
            else if (result === 'needsPassphrase') setNeedsPassphrase(true)
            else setError(t(failure[result]))
          })
          .catch(() => setError(t('smime.importFailed')))
          .finally(() => setBusy(false))
      }}
    >
      <input
        ref={picker}
        type="file"
        accept=".p12,.pfx,application/x-pkcs12"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          setError(null)
          setNeedsPassphrase(false)
          setFile(null)
          void f
            .arrayBuffer()
            .then((buf) => setFile({ name: f.name, bytes: new Uint8Array(buf) }))
            .catch(() => setError(t('smime.importFailed')))
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          className={secondaryButtonClass}
          onClick={() => picker.current?.click()}
        >
          {t('smime.chooseFile')}
        </button>
        {file && <span className="text-sm text-ink-muted">{file.name}</span>}
      </div>
      {file && (
        <input
          type="password"
          className={inputClass}
          aria-label={t('smime.password')}
          placeholder={t('smime.password')}
          autoComplete="off"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      )}
      {needsPassphrase && (
        <>
          <p className="text-sm text-ink-muted">{t('smime.needsPassphrase')}</p>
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
        </>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || !file || (needsPassphrase && !pass)}
          className={primaryButtonClass}
        >
          {busy ? t('pgp.importing') : t('smime.import')}
        </button>
        <button type="button" disabled={busy} className={secondaryButtonClass} onClick={onDone}>
          {t('pgp.cancel')}
        </button>
      </div>
    </form>
  )
}

/** Settings → Security: the user's own S/MIME certificate (issue #100). */
export function SmimeSetting({ accountId }: { accountId: string }) {
  const certs = useLiveQuery(() => ownCertificates(accountId), [accountId])
  const [importing, setImporting] = useState(false)
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">{t('smime.hint')}</p>
      {certs && certs.length > 0 ? (
        <ul className="space-y-2">
          {certs.map((c) => (
            <CertCard key={c.fingerprint} accountId={accountId} own={c} />
          ))}
        </ul>
      ) : (
        certs && !importing && <p className="text-sm text-ink-muted">{t('smime.none')}</p>
      )}
      {importing ? (
        <ImportForm accountId={accountId} onDone={() => setImporting(false)} />
      ) : (
        <button type="button" className={secondaryButtonClass} onClick={() => setImporting(true)}>
          {t('smime.import')}
        </button>
      )}
    </div>
  )
}

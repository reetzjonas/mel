import { useState, type ReactNode } from 'react'
import { useUi } from '../../app/store'
import type { EmailAddress } from '../../domain/email'
import { formatFingerprint, type SignatureCheck } from '../../domain/pgp'
import { t, tf } from '../../lib/i18n'
import { unlockOwnKeys } from '../../services/pgpKeys'
import type { SecureView } from '../../services/pgpRead'
import { unlockOwnCertificates } from '../../services/smimeKeys'
import { Icon, type IconName } from '../../ui/Icon'
import { inputClass, primaryButtonClass } from '../../ui/styles'
import { useSettingsRoute } from '../settings/navigation'

type Tone = 'ok' | 'neutral' | 'danger'

const toneClass: Record<Tone, string> = {
  ok: 'bg-accent-wash text-ink',
  neutral: 'bg-surface-2 text-ink-muted',
  danger: 'bg-danger-wash text-danger',
}

export function Band({
  tone,
  icon,
  children,
}: {
  tone: Tone
  icon: IconName
  children: ReactNode
}) {
  return (
    <div
      role="status"
      className={`flex gap-2 border-t border-line px-4 py-2 text-sm lg:px-6 ${toneClass[tone]}`}
    >
      <Icon
        name={icon}
        size={14}
        className={`mt-0.5 shrink-0 ${tone === 'ok' ? 'text-accent' : ''}`}
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function signatureLine(sig: SignatureCheck | null, encrypted: boolean, smime: boolean): ReactNode {
  if (!sig) return encrypted ? <p className="text-xs opacity-80">{t('pgp.notSigned')}</p> : null
  if (sig.state === 'valid') {
    return (
      <>
        <p
          className="font-medium"
          title={`${t('pgp.fingerprint')}: ${formatFingerprint(sig.fingerprint)}`}
        >
          {sig.own ? t('pgp.signedByYou') : tf('pgp.signedBy', { signer: sig.signer })}
        </p>
        {sig.via === 'ca' && <p className="text-xs opacity-80">{t('smime.viaCa')}</p>}
      </>
    )
  }
  if (sig.state === 'unknownKey') {
    const smimeMessage = sig.differentPin
      ? 'smime.differentCert'
      : sig.certificate
        ? 'smime.unknownCert'
        : 'smime.unconfirmedCert'
    return <p className="text-xs opacity-80">{t(smime ? smimeMessage : 'pgp.unknownKey')}</p>
  }
  return null
}

/*
 * Trust on first use for S/MIME: a signature by a certificate nothing vouches
 * for, offered for the sender's card with its fingerprint, never saved
 * silently. Once on the card, the next message from them reads as signed.
 */
function SaveCertificate({
  accountId,
  sender,
  certificate,
  fingerprint,
}: {
  accountId: string
  sender: EmailAddress
  certificate: string
  fingerprint: string
}) {
  const { showSnackbar } = useUi()
  const [busy, setBusy] = useState(false)
  const who = sender.name?.trim() || sender.email
  return (
    <>
      <p className="mt-1 font-mono text-xs break-all">
        {t('pgp.fingerprint')}: {formatFingerprint(fingerprint)}
      </p>
      <button
        type="button"
        disabled={busy}
        className="mt-1 text-xs font-medium text-accent hover:underline disabled:opacity-50"
        onClick={() => {
          setBusy(true)
          void import('../../services/keyOffer')
            .then(({ saveOfferedCertificate }) =>
              saveOfferedCertificate(accountId, sender, certificate),
            )
            .then(
              (outcome) =>
                showSnackbar({
                  message:
                    outcome === 'saved'
                      ? tf('smime.certSaved', { sender: who })
                      : t('smime.differentCert'),
                }),
              () => showSnackbar({ message: t('autocrypt.addFailed') }),
            )
            .finally(() => setBusy(false))
        }}
      >
        {busy ? t('autocrypt.adding') : t('smime.saveCert')}
      </button>
    </>
  )
}

/**
 * What OpenPGP says about the open message (issue #63): encrypted or not, who
 * signed it and whether that holds, or what is missing to find out.
 *
 * A signature that does not match gets a band of its own in the danger tone.
 * Everything else shares one band, since "encrypted, signed by Bob" is one
 * fact to the reader, not two.
 */
export function SecureNotice({
  accountId,
  view,
  smime,
  sender,
}: {
  accountId: string
  view: SecureView | 'pending'
  /** S/MIME rather than OpenPGP: changes what the user is told to import. */
  smime: boolean
  /** The single From address, for saving a signer's certificate to their card. */
  sender: EmailAddress | null
}) {
  const { open: openSettings } = useSettingsRoute()
  if (view === 'pending') return null

  if (view.state === 'locked') return <UnlockBand accountId={accountId} smime={smime} />
  if (view.state === 'noKey') {
    return (
      <Band tone="neutral" icon="lock">
        <p className="font-medium text-ink">{t('pgp.lockedBand')}</p>
        <p className="text-xs">{smime ? t('smime.noCertHint') : t('pgp.noKeyHint')}</p>
        <button
          type="button"
          onClick={() => openSettings('security', smime ? 'smime' : 'pgp')}
          className="mt-1 text-xs font-medium text-accent hover:underline"
        >
          {t('pgp.openSettings')}
        </button>
      </Band>
    )
  }
  if (view.state === 'undecryptable') {
    return (
      <Band tone="neutral" icon="lock">
        <p>{t(smime ? 'smime.unreadable' : 'pgp.undecryptable')}</p>
      </Band>
    )
  }
  if (view.state === 'unavailable') {
    return (
      <Band tone="neutral" icon="offline">
        <p>{t('pgp.unavailable')}</p>
      </Band>
    )
  }

  const { encrypted, signature, partial } = view
  if (signature?.state === 'invalid') {
    return (
      <>
        <Band tone="danger" icon="warning">
          <p className="font-medium">{t('pgp.invalidSignature')}</p>
          <p className="text-xs opacity-80">{t('pgp.invalidSignatureHint')}</p>
        </Band>
        {encrypted && (
          <Band tone="neutral" icon="lock">
            <p>{t('pgp.encrypted')}</p>
          </Band>
        )}
      </>
    )
  }
  return (
    <Band
      tone={encrypted || signature?.state === 'valid' ? 'ok' : 'neutral'}
      icon={encrypted ? 'lock' : 'check'}
    >
      {encrypted && <p className="font-medium">{t('pgp.encrypted')}</p>}
      {signatureLine(signature, encrypted, smime)}
      {signature?.state === 'unknownKey' && signature.certificate && sender && (
        <SaveCertificate
          accountId={accountId}
          sender={sender}
          certificate={signature.certificate}
          fingerprint={signature.keyId}
        />
      )}
      {partial && <p className="text-xs opacity-80">{t('pgp.partial')}</p>}
      {encrypted && <p className="text-xs opacity-80">{t('pgp.subjectClear')}</p>}
    </Band>
  )
}

function UnlockBand({ accountId, smime }: { accountId: string; smime: boolean }) {
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)
  return (
    <Band tone="neutral" icon="lock">
      <p className="font-medium text-ink">{t('pgp.lockedBand')}</p>
      <p className="text-xs">{t('pgp.lockedHint')}</p>
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!pass) return
          setBusy(true)
          setWrong(false)
          const unlock = smime ? unlockOwnCertificates : unlockOwnKeys
          void unlock(accountId, pass)
            .then((n) => {
              if (!n) setWrong(true)
              else setPass('')
            })
            .catch(() => setWrong(true))
            .finally(() => setBusy(false))
        }}
      >
        <input
          type="password"
          aria-label={t('pgp.passphrase')}
          placeholder={t('pgp.passphrase')}
          autoComplete="current-password"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          className={`${inputClass} max-w-64 flex-1`}
        />
        <button type="submit" disabled={busy || !pass} className={primaryButtonClass}>
          {busy ? t('pgp.unlocking') : t('pgp.unlock')}
        </button>
      </form>
      {wrong && <p className="mt-1 text-xs text-danger">{t('pgp.wrongPassphrase')}</p>}
    </Band>
  )
}

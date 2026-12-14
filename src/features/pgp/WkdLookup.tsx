import { useState } from 'react'
import { useUi } from '../../app/store'
import type { EmailAddress } from '../../domain/email'
import { formatFingerprint } from '../../domain/pgp'
import { t, tf } from '../../lib/i18n'
import type { WkdResult } from '../../services/wkd'

type Found = { address: EmailAddress; result: WkdResult }

/**
 * Asking the recipients' domains for their keys (issue #102), from compose
 * and from a contact card. A found key is shown with its fingerprint and is
 * only used once the user has saved it to the card: compose keeps reading
 * keys from the contacts alone.
 *
 * `contactId` pins where a key goes (the card the lookup was started from);
 * without it a key goes onto the first card with the address, or a new one.
 */
export function WkdLookup({
  accountId,
  addresses,
  contactId,
  onSaved,
}: {
  accountId: string
  addresses: EmailAddress[]
  contactId?: string
  onSaved?: () => void
}) {
  const { showSnackbar } = useUi()
  const [found, setFound] = useState<Found[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)

  const lookUp = () => {
    setBusy(true)
    void import('../../services/wkd')
      .then(({ lookupWkd }) =>
        Promise.all(
          addresses.map(async (address) => ({
            address,
            result: await lookupWkd(accountId, address).catch((): WkdResult => ({
              kind: 'unreachable',
            })),
          })),
        ),
      )
      .then(setFound)
      .finally(() => setBusy(false))
  }

  const save = (item: Found) => {
    if (item.result.kind !== 'offer' || item.result.offer.kind !== 'add') return
    const offer = contactId ? { ...item.result.offer, contactId } : item.result.offer
    const who = offer.sender.name?.trim() || offer.sender.email
    setSaving(item.address.email)
    void import('../../services/keyOffer')
      .then(({ saveOfferedKey }) => saveOfferedKey(accountId, offer))
      .then(
        () => {
          setFound((list) => list?.filter((f) => f !== item) ?? null)
          showSnackbar({ message: tf('autocrypt.added', { sender: who }) })
          onSaved?.()
        },
        () => showSnackbar({ message: t('autocrypt.addFailed') }),
      )
      .finally(() => setSaving(null))
  }

  if (!found) {
    return (
      <button
        type="button"
        disabled={busy || addresses.length === 0}
        onClick={lookUp}
        className="text-xs font-medium text-accent hover:underline disabled:opacity-50"
      >
        {busy ? t('wkd.looking') : t('wkd.lookUp')}
      </button>
    )
  }

  return (
    <ul className="space-y-1 text-xs">
      {found.map((item) => {
        const email = item.address.email
        const { result } = item
        if (result.kind === 'unreachable')
          return <li key={email}>{tf('wkd.unreachable', { address: email })}</li>
        if (result.kind === 'nothing')
          return <li key={email}>{tf('wkd.nothing', { address: email })}</li>
        const fingerprint = (
          <span className="block font-mono break-all">
            {t('pgp.fingerprint')}: {formatFingerprint(result.offer.info.fingerprint)}
          </span>
        )
        if (result.offer.kind === 'differs')
          return (
            <li key={email} className="text-danger">
              {tf('wkd.differs', { address: email })}
              {fingerprint}
            </li>
          )
        return (
          <li key={email}>
            {tf('wkd.found', { address: email })}
            {fingerprint}
            <button
              type="button"
              disabled={saving === email}
              onClick={() => save(item)}
              className="font-medium text-accent hover:underline disabled:opacity-50"
            >
              {saving === email ? t('autocrypt.adding') : t('autocrypt.add')}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

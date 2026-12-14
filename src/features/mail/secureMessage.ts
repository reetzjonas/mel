import { useEffect, useState, useSyncExternalStore } from 'react'
import type { EmailBody, EmailHeader } from '../../domain/email'
import { pgpKind, type PgpKind } from '../../domain/pgp'
import { smimeKind, type SmimeKind } from '../../domain/smime'
import { keysVersion, onKeysChanged } from '../../services/pgpKeys'
import type { SecureView } from '../../services/pgpRead'
import { onSmimeChanged, smimeVersion } from '../../services/smimeKeys'

export type SecureKind = PgpKind | SmimeKind

export const isSmimeKind = (kind: SecureKind): kind is SmimeKind => kind.startsWith('smime')

export interface SecureState {
  kind: SecureKind | null
  /** 'pending' while the check runs; null when there is nothing to say. */
  view: SecureView | null | 'pending'
}

/**
 * What OpenPGP (issue #63) or S/MIME (issue #100) has to say about the open
 * message.
 *
 * Re-run whenever a key is unlocked, imported or removed, so typing the
 * passphrase into the band opens the message in place. The library is only
 * fetched for a message that turns out to need it.
 */
export function useSecureMessage(
  accountId: string,
  email: EmailHeader,
  body: EmailBody | null | 'loading',
  ownEmail: string,
): SecureState {
  const pgp = useSyncExternalStore(onKeysChanged, keysVersion)
  const smime = useSyncExternalStore(onSmimeChanged, smimeVersion)
  const ready = body !== 'loading' && body !== null ? body : null
  const kind: SecureKind | null = ready ? (pgpKind(ready) ?? smimeKind(ready)) : null
  const key = `${accountId}:${email.id}:${pgp}:${smime}`
  const [done, setDone] = useState<{ key: string; view: SecureView | null } | null>(null)
  const sender = email.from.length === 1 ? email.from[0]!.email : null

  useEffect(() => {
    if (!ready || !kind) return
    let alive = true
    const base = {
      emailId: email.id,
      body: ready,
      // Several From addresses: whose card would the key come from?
      // Better unchecked than checked against the wrong person.
      sender,
      fromSelf: Boolean(sender && sender.toLowerCase() === ownEmail.toLowerCase()),
    }
    const view = isSmimeKind(kind)
      ? import('../../services/smimeRead').then(({ openSmime }) =>
          openSmime(accountId, { ...base, kind }),
        )
      : import('../../services/pgpRead').then(({ openSecure }) =>
          openSecure(accountId, { ...base, kind }),
        )
    void view
      .catch((): SecureView => ({ state: 'unavailable' }))
      .then((v) => alive && setDone({ key, view: v }))
    return () => {
      alive = false
    }
    // `ready` changes identity with every fetch of the same body; the key and
    // kind are what decide whether there is anything new to check.
    // oxlint-disable-next-line exhaustive-deps
  }, [key, kind])

  if (!kind) return { kind: null, view: null }
  return { kind, view: done?.key === key ? done.view : 'pending' }
}

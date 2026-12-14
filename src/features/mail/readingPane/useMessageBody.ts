import { useEffect, useState } from 'react'
import type { EmailBody, EmailHeader } from '../../../domain/email'
import { getEmailBody } from '../../../services/mail'
import { useSecureMessage } from '../secureMessage'
import { markRead } from '../../../services/mailActions'

export function useMessageBody(accountId: string, expanded: EmailHeader, ownEmail: string) {
  /*
   * The body, tagged with the message it belongs to.
   *
   * Derived rather than reset: an effect that cleared this to 'loading' on
   * every switch spent an extra render showing the *previous* message's body
   * under the new message's header. Keyed like this, the answer is 'loading'
   * until this message's own body lands, in the same render as the switch.
   */
  const [fetched, setFetched] = useState<{ id: string; body: EmailBody | null } | null>(null)
  const body: EmailBody | null | 'loading' =
    fetched && fetched.id === expanded.id ? fetched.body : 'loading'
  /*
   * OpenPGP (issue #63). `shown` is what the frame draws: the server's reading
   * of the body, or what came out of the encryption. `body` stays the server's
   * — replying and forwarding quote from it, so a decrypted message is never
   * quoted in the clear into a reply that goes out unencrypted.
   */
  const secure = useSecureMessage(accountId, expanded, body, ownEmail)
  // An opaque S/MIME message is encrypted or only signed, which shows once it
  // is opened; until then it is treated as the stricter of the two.
  const encryptedMail =
    secure.kind === 'mimeEncrypted' ||
    secure.kind === 'inlineEncrypted' ||
    (secure.kind === 'smimeMime' &&
      secure.view !== null &&
      !(
        secure.view &&
        secure.view !== 'pending' &&
        secure.view.state === 'open' &&
        !secure.view.encrypted
      ))

  // Fetching the body is keyed on the message identity alone: a keyword
  // change elsewhere (flag, read state) must not reset this to 'loading' and
  // re-fetch, or the reading pane flickers every time the row updates.
  useEffect(() => {
    let alive = true
    const id = expanded.id
    getEmailBody(accountId, id)
      .then((b) => alive && setFetched({ id, body: b }))
      .catch(() => alive && setFetched({ id, body: null }))
    return () => {
      alive = false
    }
  }, [accountId, expanded.id])

  // Separate from the body fetch above so that a keyword change alone (e.g.
  // another tab marking it read first) can be picked up without refetching.
  useEffect(() => {
    if (!expanded.keywords['$seen']) void markRead(accountId, expanded.id)
  }, [accountId, expanded.id, expanded.keywords])
  return { body, secure, encryptedMail }
}

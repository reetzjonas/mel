import type { EmailHeader } from '../domain/email'
import { Keyword } from '../domain/email'
import { t, tf } from '../lib/i18n'
import { connectionFor } from '../sync/connections'
import { syncAccount } from '../sync/engine'
import { getIdentities } from './identities'
import { setKeyword } from './mailActions'

/**
 * Tells the sender their message was opened (RFC 9007). Only ever on the
 * reader's own click. Throws when it did not go out.
 */
export async function sendReadReceipt(accountId: string, email: EmailHeader): Promise<void> {
  const conn = await connectionFor(accountId)
  const identities = await getIdentities(accountId)
  // As the address the message was written to, not one the sender may not know.
  const addressed = new Set([...email.to, ...email.cc].map((a) => a.email.toLowerCase()))
  const identity = identities.find((i) => addressed.has(i.email.toLowerCase())) ?? identities[0]
  if (!conn.mail || !identity) throw new Error('nothing to send a receipt with')
  const subject = email.subject ?? ''
  const failure = await conn.mail.sendReadReceipt({
    emailId: email.id,
    identityId: identity.id,
    subject: tf('receipt.subject', { subject }),
    text: tf('receipt.text', { subject: subject || t('mail.noSubject') }),
  })
  if (failure) throw new Error(failure.description ?? failure.type)
  void syncAccount(accountId).catch(() => {})
}

/**
 * Settles the request without answering it. `$mdnsent` is what RFC 3503 sets in
 * this case too: it keeps every other client from asking again.
 */
export function declineReadReceipt(accountId: string, emailId: string): Promise<void> {
  return setKeyword(accountId, emailId, Keyword.mdnSent, true)
}

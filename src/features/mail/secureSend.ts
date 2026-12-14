import { useLiveQuery } from 'dexie-react-hooks'
import { t, tf } from '../../lib/i18n'
import { ownKeys } from '../../services/pgpKeys'
import type { SecureProblem } from '../../services/pgpWrite'
import type { SecureProtocol } from '../../domain/secureMail'
import { certCurrent, normalAddress } from '../../domain/smime'
import { ownCertificates } from '../../services/smimeKeys'

export function useSecureProtocols(accountId: string, from: string | undefined) {
  return useLiveQuery(async () => {
    const [keys, certs] = await Promise.all([ownKeys(accountId), ownCertificates(accountId)])
    const protocols: SecureProtocol[] = []
    if (keys.length) protocols.push('pgp')
    if (from && certs.some((c) => c.emails.includes(normalAddress(from)) && certCurrent(c))) {
      protocols.push('smime')
    }
    return protocols
  }, [accountId, from])
}

/** What a failed secure send was about, in words. */
export function secureProblemText(
  problem: SecureProblem,
  protocol: SecureProtocol = 'pgp',
): string {
  const smime = protocol === 'smime'
  if (problem.kind === 'missingKeys')
    return tf(smime ? 'smime.noCertFor' : 'compose.noKeyFor', {
      recipients: problem.addresses.join(', '),
    })
  if (problem.kind === 'locked') return t(smime ? 'smime.certLocked' : 'compose.keyLocked')
  if (problem.kind === 'blindCopy') return t('smime.blindCopy')
  return t(smime ? 'smime.noSenderCert' : 'compose.noOwnKey')
}

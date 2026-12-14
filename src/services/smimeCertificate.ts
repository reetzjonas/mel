import type { Certificate } from 'pkijs'
import { loadPkijs } from './smimeKeys'

const RSA = '1.2.840.113549.1.1.1'
const KEY_USAGE = '2.5.29.15'
const EXTENDED_KEY_USAGE = '2.5.29.37'
const BASIC_CONSTRAINTS = '2.5.29.19'
const EMAIL_PROTECTION = '1.3.6.1.5.5.7.3.4'

export async function permitsEmail(cert: Certificate, use: 'sign' | 'encrypt'): Promise<boolean> {
  const [pki, asn] = await loadPkijs()
  const basic = cert.extensions?.find((e) => e.extnID === BASIC_CONSTRAINTS)
  if (basic && (!(basic.parsedValue instanceof pki.BasicConstraints) || basic.parsedValue.cA)) {
    return false
  }
  if (!permitsEmailEku(cert, pki.ExtKeyUsage)) return false
  if (use === 'encrypt' && cert.subjectPublicKeyInfo.algorithm.algorithmId !== RSA) return false
  const usage = cert.extensions?.find((e) => e.extnID === KEY_USAGE)
  const mask = use === 'sign' ? 0xc0 : 0x20
  return (
    !usage ||
    (usage.parsedValue instanceof asn.BitString &&
      ((usage.parsedValue.valueBlock.valueHexView[0] ?? 0) & mask) !== 0)
  )
}

export function permitsEmailEku(
  cert: Certificate,
  ExtKeyUsage: typeof import('pkijs').ExtKeyUsage,
) {
  const eku = cert.extensions?.find((e) => e.extnID === EXTENDED_KEY_USAGE)
  return (
    !eku ||
    (eku.parsedValue instanceof ExtKeyUsage &&
      eku.parsedValue.keyPurposes.includes(EMAIL_PROTECTION))
  )
}

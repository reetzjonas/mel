/*
 * Web Key Directory (draft-koch-openpgp-webkey-service, issue #102): where a
 * domain publishes the OpenPGP key for one of its addresses. Pure: the SHA-1
 * of the local part is computed by the caller.
 */

const ZBASE32 = 'ybndrfg8ejkmcpqxot1uwisza345h769'

/** z-base-32, most significant bits first, as the draft uses for the hash. */
export function zbase32(bytes: Uint8Array): string {
  let out = ''
  let buffer = 0
  let bits = 0
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ZBASE32[(buffer >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ZBASE32[(buffer << (5 - bits)) & 31]
  return out
}

export interface WkdAddress {
  /** The local part as written: it travels in the `l` parameter. */
  local: string
  /** What is hashed: upper-case ASCII mapped to lower case, nothing else. */
  hashInput: string
  domain: string
}

export function wkdAddress(email: string): WkdAddress | null {
  const at = email.trim().lastIndexOf('@')
  if (at <= 0) return null
  const local = email.trim().slice(0, at)
  const domain = email
    .trim()
    .slice(at + 1)
    .toLowerCase()
  if (!domain || domain.includes('/')) return null
  return { local, hashInput: local.replace(/[A-Z]/g, (c) => c.toLowerCase()), domain }
}

/**
 * Both URLs for an address, advanced method first: the draft has clients try
 * `openpgpkey.<domain>` and fall back to the domain itself only when that
 * host does not exist.
 */
export function wkdUrls(address: WkdAddress, hash: string): { advanced: string; direct: string } {
  const l = encodeURIComponent(address.local)
  return {
    advanced: `https://openpgpkey.${address.domain}/.well-known/openpgpkey/${address.domain}/hu/${hash}?l=${l}`,
    direct: `https://${address.domain}/.well-known/openpgpkey/hu/${hash}?l=${l}`,
  }
}

export type SecureProtocol = 'pgp' | 'smime'

export interface SecureOptions {
  readonly protocol?: SecureProtocol
  readonly encrypt: boolean
  readonly sign: boolean
}

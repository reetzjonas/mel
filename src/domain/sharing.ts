// Sharing a collection with other people on the same server (the JMAP
// sharing model of RFC 9670). Provider-agnostic: what each level grants in
// the protocol's own rights is the provider's business.

export interface Principal {
  id: string
  /** Empty when the server would not say. */
  name: string
  email: string
}

/**
 * How much a person may do with what is shared with them.
 *
 * Three steps rather than the protocol's dozen flags: `read` sees it, `write`
 * also changes what is in it, `manage` also shares it on and may delete it.
 */
export type ShareLevel = 'read' | 'write' | 'manage'

export const SHARE_LEVELS: readonly ShareLevel[] = ['read', 'write', 'manage']

export interface ShareTarget {
  kind: 'calendar' | 'addressBook' | 'fileNode'
  id: string
}

export interface Share {
  principal: Principal
  level: ShareLevel
}

export interface ShareList {
  /** Whether this account may change who it is shared with. */
  mayShare: boolean
  shares: Share[]
}

/**
 * Who an address belongs to: the person, nobody, the account itself, or
 * `closed` when the server does not let anyone look people up.
 */
export type PrincipalLookup = Principal | 'nobody' | 'self' | 'closed'

import type { PrincipalLookup, ShareLevel, ShareList, ShareTarget } from '../domain/sharing'
import type { SharingProvider } from '../providers/types'
import { connectionFor } from '../sync/connections'

/*
 * Who a calendar, address book, folder or note is shared with — server-first
 * and never queued, like Sieve scripts. Granting access to someone the server
 * may not know is not a write that can wait for a better moment.
 */

async function provider(accountId: string): Promise<SharingProvider | null> {
  return (await connectionFor(accountId)).sharing
}

export async function findPrincipal(accountId: string, email: string): Promise<PrincipalLookup> {
  const sharing = await provider(accountId)
  return sharing ? sharing.findPrincipal(email) : 'closed'
}

export async function listShares(
  accountId: string,
  target: ShareTarget,
): Promise<ShareList | null> {
  const sharing = await provider(accountId)
  return sharing ? sharing.shares(target) : null
}

/** The server's reason when it refuses, null once the share is in place (or gone, for `null`). */
export async function setShare(
  accountId: string,
  target: ShareTarget,
  principalId: string,
  level: ShareLevel | null,
): Promise<string | null> {
  const sharing = await provider(accountId)
  if (!sharing) return 'noProvider'
  const failure = await sharing.setShare(target, principalId, level)
  return failure ? (failure.description ?? failure.type) : null
}

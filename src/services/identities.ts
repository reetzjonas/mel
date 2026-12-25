import type { Identity, IdentityEdit } from '../domain/identity'
import type { MailProvider, SetFailure } from '../providers/types'
import { connectionFor } from '../sync/connections'

/*
 * The addresses mail can be sent as (JMAP Identity). Read once per session and
 * kept in memory: the composer needs them the moment it opens, and only mel's
 * own settings change them in practice.
 */
const identityCache = new Map<string, Identity[]>()

export async function getIdentities(accountId: string): Promise<Identity[]> {
  const cached = identityCache.get(accountId)
  if (cached) return cached
  const conn = await connectionFor(accountId)
  const list = conn.mail ? await conn.mail.identities() : []
  identityCache.set(accountId, list)
  return list
}

/*
 * Server-first, like filter rules: only the server knows which addresses the
 * account may send as, so the form has to hear its answer. Throws with the
 * server's own words when it refuses.
 */
async function change(
  accountId: string,
  run: (mail: MailProvider) => Promise<SetFailure | null>,
): Promise<Identity[]> {
  const conn = await connectionFor(accountId)
  if (!conn.mail) throw new Error('no mail provider')
  const failure = await run(conn.mail)
  if (failure) throw new Error(failure.description ?? failure.type)
  identityCache.delete(accountId)
  return getIdentities(accountId)
}

/** Creates or updates an identity; returns the list as it now stands. */
export function saveIdentity(accountId: string, edit: IdentityEdit): Promise<Identity[]> {
  return change(accountId, (mail) => mail.saveIdentity(edit))
}

export function deleteIdentity(accountId: string, id: string): Promise<Identity[]> {
  return change(accountId, (mail) => mail.destroyIdentity(id))
}

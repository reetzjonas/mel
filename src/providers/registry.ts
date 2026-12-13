import type { Account, Credentials } from '../domain/account'
import { jmapProvider } from './jmap'
import type { Provider } from './types'

const providers: Record<Account['provider'], Provider> = {
  jmap: jmapProvider,
}

export function providerFor(kind: Account['provider']): Provider {
  const p = providers[kind]
  if (!p) throw new Error(`Unknown provider: ${kind}`)
  return p
}

/** Credential renewals from every provider, for whatever stores the credentials. */
export function onCredentialsRotated(
  listener: (previous: string, creds: Credentials) => void,
): void {
  for (const provider of Object.values(providers)) provider.onCredentialsRotated(listener)
}

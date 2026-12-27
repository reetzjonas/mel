import type { Account, Credentials } from '../../domain/account'
import { t } from '../../lib/i18n'
import type { Provider, ProviderConnection } from '../types'
import { authorizedFetch, onRefreshTokenRotated, tokenLogin } from './client/auth'
import { oauthRedirectLogin, offersBrowserOAuth } from './client/oauthRedirect'
import { createTransport } from './client/transport'
import {
  capabilitiesFor,
  coreLimits,
  discoveryCandidates,
  fetchSession,
  primaryMailAccount,
  sessionUrlFor,
  srvCandidates,
} from './client/session'
import { createJmapCalendars } from './calendars'
import { createJmapContacts } from './contacts'
import { createJmapFiles } from './files'
import { createJmapSharing } from './sharing'
import { createJmapSieve } from './sieve'
import { createJmapMail } from './mail'
import { createJmapQuota } from './quota'
import { createJmapServerEncryption } from './serverEncryption'
import { createJmapWebPush } from './webPush'
import { Cap, type JmapSession } from './client/types/core'

function currentPrincipalId(session: JmapSession, accountId: string): string | null {
  const principals = session.accounts[accountId]?.accountCapabilities[Cap.principals] as
    { currentUserPrincipalId?: string | null } | undefined
  return principals?.currentUserPrincipalId ?? null
}

function vapidKey(session: JmapSession): string | null {
  const vapid = session.capabilities[Cap.webpushVapid] as
    { applicationServerKey: string } | undefined
  return vapid?.applicationServerKey ?? null
}

async function buildConnection(
  sessionUrl: string,
  creds: Credentials,
  localId: string,
): Promise<ProviderConnection> {
  const resolved = await fetchSession(sessionUrl, creds)
  const remoteAccountId = primaryMailAccount(resolved.session)
  if (!remoteAccountId) throw new Error(t('login.noMailAccount'))
  const capabilities = capabilitiesFor(resolved.session, remoteAccountId)
  const transport = createTransport(resolved.apiUrl, creds)
  const limits = coreLimits(resolved.session)
  const account: Account = {
    id: localId,
    provider: 'jmap',
    label: resolved.session.username || creds.username || remoteAccountId,
    remoteAccountId,
    sessionUrl: resolved.sessionUrl,
    capabilities,
    encrypted: false,
  }
  return {
    account,
    capabilities,
    mail: capabilities.mail
      ? createJmapMail(transport, remoteAccountId, limits, resolved.uploadUrl, resolved.downloadUrl)
      : null,
    contacts: capabilities.contacts
      ? createJmapContacts(transport, remoteAccountId, resolved.downloadUrl, limits.maxObjectsInGet)
      : null,
    calendars: capabilities.calendars
      ? createJmapCalendars(transport, remoteAccountId, limits.maxObjectsInGet)
      : null,
    files: capabilities.files
      ? createJmapFiles(
          transport,
          remoteAccountId,
          resolved.uploadUrl,
          resolved.downloadUrl,
          limits,
          resolved.session.accounts[remoteAccountId]?.accountCapabilities[Cap.filenode],
        )
      : null,
    sieve: capabilities.sieve
      ? createJmapSieve(transport, remoteAccountId, resolved.uploadUrl, resolved.downloadUrl)
      : null,
    sharing: capabilities.sharing
      ? createJmapSharing(
          transport,
          remoteAccountId,
          currentPrincipalId(resolved.session, remoteAccountId),
        )
      : null,
    quota: capabilities.quota ? createJmapQuota(transport, remoteAccountId) : null,
    serverEncryption: capabilities.serverEncryption
      ? createJmapServerEncryption(transport, remoteAccountId)
      : null,
    push: {
      eventSourceUrl: resolved.eventSourceUrl,
      // Through the account's own fetch rather than a fixed header, so a token
      // that expires is renewed on the reconnect instead of failing it.
      fetch: (input, init) => authorizedFetch(creds, input, init),
    },
    webPush: createJmapWebPush(transport, vapidKey(resolved.session)),
  }
}

export const jmapProvider: Provider = {
  kind: 'jmap',
  connect(server, creds, localId) {
    return buildConnection(sessionUrlFor(server), creds, localId)
  },
  open(account, creds) {
    return buildConnection(account.sessionUrl, creds, account.id)
  },
  discoveryCandidates,
  dnsCandidates: (email) => srvCandidates(email),
  async preferTokens(server, creds, totp) {
    if (creds.method !== 'basic' || !creds.username) return creds
    const tokens = await tokenLogin({
      sessionUrl: sessionUrlFor(server),
      username: creds.username,
      password: creds.secret,
      totp,
    })
    return tokens ?? creds
  },
  async remoteAccountId(server, creds) {
    return primaryMailAccount((await fetchSession(sessionUrlFor(server), creds)).session)
  },
  oauthLogin({ server, ...rest }) {
    return oauthRedirectLogin({ sessionUrl: sessionUrlFor(server), ...rest })
  },
  offersBrowserOAuth,
  onCredentialsRotated: onRefreshTokenRotated,
}

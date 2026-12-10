import type { Account, Credentials } from '../../domain/account'
import { t } from '../../lib/i18n'
import type { Provider, ProviderConnection } from '../types'
import { createTransport } from './client/transport'
import {
  capabilitiesFor,
  coreLimits,
  fetchSession,
  primaryMailAccount,
  sessionUrlFor,
} from './client/session'
import { createJmapCalendars } from './calendars'
import { createJmapContacts } from './contacts'
import { createJmapFiles } from './files'
import { createJmapSieve } from './sieve'
import { createJmapMail } from './mail'
import { createJmapQuota } from './quota'
import { Cap } from './client/types/core'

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
      ? createJmapContacts(transport, remoteAccountId, resolved.downloadUrl)
      : null,
    calendars: capabilities.calendars ? createJmapCalendars(transport, remoteAccountId) : null,
    files: capabilities.files
      ? createJmapFiles(
          transport,
          remoteAccountId,
          resolved.uploadUrl,
          resolved.downloadUrl,
          resolved.session.accounts[remoteAccountId]?.accountCapabilities[Cap.filenode],
        )
      : null,
    sieve: capabilities.sieve
      ? createJmapSieve(transport, remoteAccountId, resolved.uploadUrl, resolved.downloadUrl)
      : null,
    quota: capabilities.quota ? createJmapQuota(transport, remoteAccountId) : null,
    push: {
      eventSourceUrl: resolved.eventSourceUrl,
      credentials: creds,
    },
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
}

import type { AccountCapabilities, Credentials } from '../../../domain/account'
import { t } from '../../../lib/i18n'
import { authorizedFetch } from './auth'
import { JmapError, toError } from './errors'
import { Cap, type CoreCapability, type JmapSession } from './types/core'

/**
 * Resolve an explicit server value (a full session URL, or a bare host) to a
 * session URL. Email addresses go through discoveryCandidates instead.
 */
export function sessionUrlFor(input: string): string {
  const trimmed = input.trim()
  if (/^https?:\/\//.test(trimmed)) {
    const url = URL.parse(trimmed)
    if (!url || /\/(?:jmap|\.well-known)(?:\/|$)/.test(url.pathname)) return trimmed
    url.pathname = `${url.pathname.replace(/\/$/, '')}/.well-known/jmap`
    return url.href
  }
  return `https://${trimmed}/.well-known/jmap`
}

/** Local dev servers speak plain HTTP and live on a port. */
function isLocal(domain: string): boolean {
  return domain === 'localhost' || domain.endsWith('.localhost') || domain === '127.0.0.1'
}

/**
 * Ordered guesses for the session URL of an email address.
 *
 * RFC 8620 says to resolve the `_jmap._tcp` SRV record, but a browser has no
 * DNS API and this app has no backend, so we probe the conventional hosts
 * instead. `mail.` comes first because it is by far the most common, and
 * because the apex often has no A record at all on mail-only domains.
 * srvCandidates() covers what this misses, but only when the user asks for it.
 */
export function discoveryCandidates(email: string): string[] {
  const domain = email.trim().split('@')[1]?.trim().toLowerCase()
  if (!domain) return []
  if (isLocal(domain)) {
    // The dev Stalwart; https and the bare host are hopeless here.
    return ['http://localhost:8080/.well-known/jmap', `http://${domain}/.well-known/jmap`]
  }
  return [
    `https://mail.${domain}/.well-known/jmap`,
    `https://${domain}/.well-known/jmap`,
    `https://jmap.${domain}/.well-known/jmap`,
    `https://imap.${domain}/.well-known/jmap`,
  ]
}

interface DohAnswer {
  type: number
  data: string
}

/**
 * Resolve the `_jmap._tcp` SRV record over DNS-over-HTTPS.
 *
 * This is the spec's discovery mechanism and the only way to reach servers
 * whose hostname isn't guessable — but it hands the mail domain to a third
 * party, so it is never called on its own: the UI offers it only after every
 * guess in discoveryCandidates() has failed, and only on an explicit click.
 */
export async function srvCandidates(email: string, resolver = DOH_RESOLVER): Promise<string[]> {
  const domain = email.trim().split('@')[1]?.trim().toLowerCase()
  if (!domain || isLocal(domain)) return []
  const url = `${resolver}?name=${encodeURIComponent(`_jmap._tcp.${domain}`)}&type=SRV`
  let body: { Answer?: DohAnswer[] }
  try {
    const res = await fetch(url, { headers: { Accept: 'application/dns-json' } })
    if (!res.ok) throw new JmapError(`HTTP ${res.status}`, 'network')
    body = (await res.json()) as { Answer?: DohAnswer[] }
  } catch (e) {
    throw new JmapError(e instanceof Error ? e.message : 'DNS lookup failed', 'network')
  }
  const out: string[] = []
  for (const answer of body.Answer ?? []) {
    if (answer.type !== SRV_TYPE) continue
    // "priority weight port target." — target carries a trailing dot.
    const [, , port, target] = answer.data.trim().split(/\s+/)
    if (!target || !port) continue
    const host = target.replace(/\.$/, '')
    if (!host || host === '.') continue
    out.push(
      port === '443'
        ? `https://${host}/.well-known/jmap`
        : `https://${host}:${port}/.well-known/jmap`,
    )
  }
  return out
}

const DOH_RESOLVER = 'https://cloudflare-dns.com/dns-query'
const SRV_TYPE = 33

export interface ResolvedSession {
  session: JmapSession
  /** Session URL after following the well-known redirect. */
  sessionUrl: string
  /** Absolute URLs resolved against the session URL. */
  apiUrl: string
  downloadUrl: string
  uploadUrl: string
  eventSourceUrl: string
}

export async function fetchSession(
  sessionUrl: string,
  creds: Credentials,
): Promise<ResolvedSession> {
  let res: Response
  try {
    res = await authorizedFetch(creds, sessionUrl)
  } catch (e) {
    if (e instanceof JmapError) throw e
    throw new JmapError(e instanceof Error ? e.message : 'network error', 'network')
  }
  if (res.status === 401 || res.status === 403)
    throw new JmapError(t('login.failed'), 'auth', undefined, res.status)
  /*
   * Stalwart's answer to Basic auth for an account with a second factor. The
   * password was right; the code has to go through the token login, and
   * reaching here means that was not available — typically a reverse proxy
   * that forwards /jmap but not /api/auth. An auth error, so the login stops
   * looking at other hosts, and one that says what is actually wrong.
   */
  if (res.status === 402) throw new JmapError(t('login.totpUnavailable'), 'auth', undefined, 402)
  // Everything else through the shared taxonomy, so a 429 here means the same
  // as a 429 anywhere else — transient, with the server's own Retry-After.
  if (!res.ok) throw await toError(res)
  const session = (await res.json()) as JmapSession
  const base = res.url || sessionUrl
  // new URL() percent-encodes the {placeholders} of RFC 6570 URL templates
  // in the path — restore them so template substitution keeps working.
  const abs = (u: string) => new URL(u, base).toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}')
  return {
    session,
    sessionUrl: base,
    apiUrl: abs(session.apiUrl),
    downloadUrl: abs(session.downloadUrl),
    uploadUrl: abs(session.uploadUrl),
    eventSourceUrl: abs(session.eventSourceUrl),
  }
}

/**
 * Server limits, with a default per field.
 *
 * Deliberately not `core ?? defaults`: a server that sends the core capability
 * but omits one number then leaves it `undefined`, and an undefined chunk size
 * silently produced an *empty* chunk — the request went out carrying nothing
 * and reported success, so every mutation was quietly dropped. Merging per
 * field means one missing number cannot take the rest down with it.
 */
export function coreLimits(session: JmapSession): CoreCapability {
  const core = (session.capabilities[Cap.core] ?? {}) as Partial<CoreCapability>
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback
  return {
    maxSizeUpload: num(core.maxSizeUpload, 50_000_000),
    maxConcurrentUpload: num(core.maxConcurrentUpload, 2),
    maxSizeRequest: num(core.maxSizeRequest, 10_000_000),
    maxConcurrentRequests: num(core.maxConcurrentRequests, 2),
    maxCallsInRequest: num(core.maxCallsInRequest, 16),
    maxObjectsInGet: num(core.maxObjectsInGet, 500),
    maxObjectsInSet: num(core.maxObjectsInSet, 500),
  }
}

/** Holding mail takes both the SMTP extension (RFC 4865) and a delay the server allows. */
function maxSendDelay(submission: unknown): number {
  const cap = submission as
    { maxDelayedSend?: number; submissionExtensions?: Record<string, unknown> } | undefined
  return cap?.submissionExtensions && 'FUTURERELEASE' in cap.submissionExtensions
    ? (cap.maxDelayedSend ?? 0)
    : 0
}

/** Map JMAP account capabilities to the provider-agnostic feature flags. */
export function capabilitiesFor(
  session: JmapSession,
  remoteAccountId: string,
): AccountCapabilities {
  const acc = session.accounts[remoteAccountId]
  const has = (urn: string) => acc != null && urn in acc.accountCapabilities
  return {
    mail: has(Cap.mail),
    submission: has(Cap.submission),
    maxSendDelay: maxSendDelay(acc?.accountCapabilities[Cap.submission]),
    readReceipts: has(Cap.mdn),
    contacts: has(Cap.contacts),
    calendars: has(Cap.calendars),
    // Only an explicit false forbids it: a server that omits the flag is asked, and refuses if it must.
    calendarCreate:
      has(Cap.calendars) &&
      (acc?.accountCapabilities[Cap.calendars] as { mayCreateCalendar?: boolean } | undefined)
        ?.mayCreateCalendar !== false,
    eventImport: has(Cap.calendars) && has(Cap.calendarsParse),
    sieve: has(Cap.sieve),
    vacation: has(Cap.vacation),
    files: has(Cap.filenode),
    sharing: has(Cap.principals),
    quota: has(Cap.quota),
    serverEncryption: has(Cap.stalwart),
    push: session.eventSourceUrl ? 'sse' : 'poll',
    webPush: Cap.webpushVapid in session.capabilities,
  }
}

/** Primary mail account id within the session, if any. */
export function primaryMailAccount(session: JmapSession): string | null {
  return (
    session.primaryAccounts?.[Cap.mail] ??
    Object.keys(session.accounts).find((id) =>
      Object.keys(session.accounts[id]?.accountCapabilities ?? {}).includes(Cap.mail),
    ) ??
    null
  )
}

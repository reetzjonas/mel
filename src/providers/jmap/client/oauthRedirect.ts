import type { Credentials } from '../../../domain/account'
import { holdAccessToken, pkce, randomOAuthValue } from './auth'

export const OAUTH_CALLBACK_PATH = '/oauth/callback'
const CLIENT_ID = 'mel-web'
const TIMEOUT_MS = 5 * 60_000
const SCOPES = [
  'offline_access',
  'urn:ietf:params:oauth:scope:mail',
  'urn:ietf:params:oauth:scope:contacts',
  'urn:ietf:params:oauth:scope:calendars',
  'urn:ietf:params:oauth:scope:files',
]
const channelFor = (state: string) => new BroadcastChannel(`mel:oauth:${state}`)

type ErrorKind =
  'popup' | 'unavailable' | 'callback' | 'denied' | 'token' | 'timeout' | 'cancelled' | 'network'

export class OAuthRedirectError extends Error {
  readonly kind: ErrorKind

  constructor(kind: ErrorKind) {
    super(`OAuth sign-in: ${kind}`)
    this.name = 'OAuthRedirectError'
    this.kind = kind
  }
}

function trustedUrl(value: unknown): URL {
  const url = typeof value === 'string' ? URL.parse(value) : null
  const loopback =
    url?.hostname === 'localhost' || url?.hostname === '127.0.0.1' || url?.hostname === '[::1]'
  if (
    !url ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password
  ) {
    throw new OAuthRedirectError('unavailable')
  }
  return url
}

export async function offersBrowserOAuth(origin: string, signal: AbortSignal): Promise<boolean> {
  try {
    await discover(trustedUrl(origin).origin, signal)
    return true
  } catch (error) {
    if (error instanceof OAuthRedirectError || signal.aborted) return false
    throw error
  }
}

async function oauthRequest(
  url: string,
  failure: 'unavailable' | 'token',
  signal: AbortSignal,
  init?: RequestInit,
): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal, redirect: 'error', credentials: 'omit' })
  } catch {
    signal.throwIfAborted()
    // A redirect looks like a network error, but must never forward the request body.
    throw new OAuthRedirectError('network')
  }
  if (!response.ok) throw new OAuthRedirectError(failure)
  const json: unknown = await response.json().catch(() => null)
  signal.throwIfAborted()
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new OAuthRedirectError(failure)
  }
  return json as Record<string, unknown>
}

async function discover(origin: string, signal: AbortSignal) {
  const metadata = await oauthRequest(
    `${origin}/.well-known/oauth-authorization-server`,
    'unavailable',
    signal,
  )
  const { issuer, authorization_endpoint, token_endpoint, scopes_supported } = metadata
  const authorizationEndpoint = trustedUrl(authorization_endpoint)
  const tokenEndpoint = trustedUrl(token_endpoint)
  // This flow trusts the selected JMAP origin only, not a separate OAuth host
  // chosen by metadata. Supporting that requires a separately trusted issuer.
  if (
    (issuer !== origin && issuer !== `${origin}/`) ||
    [authorizationEndpoint, tokenEndpoint].some(
      (endpoint) => endpoint.origin !== origin || endpoint.href.includes('#'),
    ) ||
    !Array.isArray(metadata.code_challenge_methods_supported) ||
    !metadata.code_challenge_methods_supported.includes('S256')
  ) {
    throw new OAuthRedirectError('unavailable')
  }
  return {
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    requireIssuer: metadata.authorization_response_iss_parameter_supported === true,
    scope: Array.isArray(scopes_supported)
      ? SCOPES.filter((scope) => scopes_supported.includes(scope)).join(' ')
      : '',
  }
}

function isCallback(url: URL, expected: URL): boolean {
  return (
    url.origin === expected.origin &&
    url.pathname === expected.pathname &&
    !url.username &&
    !url.password &&
    !url.href.includes('#')
  )
}

/** Call on the callback route before scrubbing its URL; no account UI is needed here. */
export function relayOAuthCallback(href = window.location.href): boolean {
  const url = URL.parse(href)
  if (!url || !isCallback(url, new URL(OAUTH_CALLBACK_PATH, window.location.origin))) return false
  const states = url.searchParams.getAll('state')
  const [state] = states
  if (states.length !== 1 || !state || !/^[A-Za-z0-9_-]{43}$/.test(state)) return false
  try {
    const channel = channelFor(state)
    try {
      channel.postMessage(url.href)
    } finally {
      channel.close()
    }
    return true
  } catch {
    return false
  }
}

function callbackCode(
  data: unknown,
  redirectUri: URL,
  state: string,
  issuer: string,
  requireIssuer: boolean,
): string {
  const url = typeof data === 'string' ? URL.parse(data) : null
  if (!url || !isCallback(url, redirectUri)) throw new OAuthRedirectError('callback')
  const params = url.searchParams
  const keys = [...params.keys()]
  const iss = params.get('iss')
  const code = params.get('code')
  const error = params.get('error')
  if (
    keys.length !== new Set(keys).size ||
    params.get('state') !== state ||
    ((requireIssuer || iss !== null) && iss !== issuer) ||
    (error !== null && (!error.trim() || code !== null))
  ) {
    throw new OAuthRedirectError('callback')
  }
  if (error !== null) throw new OAuthRedirectError('denied')
  if (!code?.trim()) throw new OAuthRedirectError('callback')
  return code
}

async function receiveCode(
  popup: Window,
  authorizationUrl: URL,
  redirectUri: URL,
  state: string,
  { issuer, requireIssuer }: Awaited<ReturnType<typeof discover>>,
  signal: AbortSignal,
): Promise<string> {
  let channel: BroadcastChannel
  try {
    channel = channelFor(state)
  } catch {
    throw new OAuthRedirectError('unavailable')
  }
  let abort: (() => void) | undefined
  try {
    return await new Promise<string>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      channel.onmessage = ({ data, origin }: MessageEvent<unknown>) => {
        // A state-scoped channel accepts just one response, even if it is invalid.
        channel.onmessage = null
        try {
          if (origin !== redirectUri.origin) throw new OAuthRedirectError('callback')
          resolve(callbackCode(data, redirectUri, state, issuer, requireIssuer))
        } catch (error) {
          reject(error)
        }
      }
      try {
        popup.location.replace(authorizationUrl.href)
      } catch {
        reject(new OAuthRedirectError('popup'))
      }
    })
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
    channel.close()
  }
}

/** Start inside a click handler, before awaiting anything that loses user activation. */
export async function oauthRedirectLogin({
  sessionUrl,
  username,
  clientId = CLIENT_ID,
  signal,
}: {
  sessionUrl: string
  username?: string
  clientId?: string
  signal?: AbortSignal
}): Promise<Credentials> {
  if (signal?.aborted) throw new OAuthRedirectError('cancelled')
  const { origin } = trustedUrl(sessionUrl)
  const redirectUri = new URL(OAUTH_CALLBACK_PATH, trustedUrl(window.location.origin).origin)
  let popup: Window | null = null
  try {
    popup = window.open('about:blank', '_blank', 'popup,width=560,height=720')
    if (!popup) throw new OAuthRedirectError('popup')
    // `noopener` on open would also give up the handle needed for navigation.
    popup.opener = null
  } catch {
    popup?.close()
    throw new OAuthRedirectError('popup')
  }

  const controller = new AbortController()
  const cancel = () => controller.abort(new OAuthRedirectError('cancelled'))
  signal?.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(() => controller.abort(new OAuthRedirectError('timeout')), TIMEOUT_MS)
  try {
    const state = randomOAuthValue()
    const [{ verifier, challenge }, server] = await Promise.all([
      pkce(),
      discover(origin, controller.signal),
    ])
    controller.signal.throwIfAborted()
    const { authorizationEndpoint, tokenEndpoint, scope } = server
    const params = authorizationEndpoint.searchParams
    params.set('response_type', 'code')
    params.set('client_id', clientId)
    params.set('redirect_uri', redirectUri.href)
    params.set('state', state)
    params.set('code_challenge', challenge)
    params.set('code_challenge_method', 'S256')
    if (scope) params.set('scope', scope)
    else params.delete('scope')
    if (username) params.set('login_hint', username)
    else params.delete('login_hint')

    // COOP can make the popup handle appear closed even though it can still
    // send the callback. Use the deadline/abort signal instead of polling it.
    const code = await receiveCode(
      popup,
      authorizationEndpoint,
      redirectUri,
      state,
      server,
      controller.signal,
    )
    controller.signal.throwIfAborted()
    const { access_token, refresh_token, token_type, expires_in } = await oauthRequest(
      tokenEndpoint.href,
      'token',
      controller.signal,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          redirect_uri: redirectUri.href,
          code,
          code_verifier: verifier,
        }),
      },
    )
    if (
      typeof token_type !== 'string' ||
      token_type.toLowerCase() !== 'bearer' ||
      typeof access_token !== 'string' ||
      !/^[A-Za-z0-9._~+/-]+=*$/.test(access_token) ||
      typeof refresh_token !== 'string' ||
      !refresh_token.trim() ||
      (expires_in !== undefined &&
        (typeof expires_in !== 'number' || !Number.isFinite(expires_in) || expires_in <= 0))
    ) {
      throw new OAuthRedirectError('token')
    }
    holdAccessToken(refresh_token, { access_token, expires_in })
    return {
      method: 'oauth',
      username,
      secret: refresh_token,
      tokenEndpoint: tokenEndpoint.href,
      clientId,
    }
  } finally {
    controller.abort()
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
    popup.close()
  }
}

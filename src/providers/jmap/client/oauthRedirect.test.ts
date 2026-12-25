// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authorization, forgetAccessTokens } from './auth'
import {
  OAUTH_CALLBACK_PATH,
  oauthRedirectLogin,
  offersBrowserOAuth,
  relayOAuthCallback,
} from './oauthRedirect'

const issuer = 'http://localhost:18080'
const discovery = `${issuer}/.well-known/oauth-authorization-server`
const tokenEndpoint = `${issuer}/auth/token`
const metadata = {
  issuer,
  authorization_endpoint: `${issuer}/login?keep=1`,
  token_endpoint: tokenEndpoint,
  authorization_response_iss_parameter_supported: true,
  code_challenge_methods_supported: ['S256'],
  scopes_supported: ['offline_access', 'urn:ietf:params:oauth:scope:mail', 'openid'],
}
const tokens = {
  access_token: 'access',
  refresh_token: 'refresh',
  token_type: 'Bearer',
  expires_in: 3600,
}

class TestChannel {
  static channels: TestChannel[] = []
  readonly name: string
  onmessage: ((message: MessageEvent<unknown>) => void) | null = null
  constructor(name: string) {
    this.name = name
    TestChannel.channels.push(this)
  }
  postMessage(data: unknown) {
    for (const channel of TestChannel.channels) {
      if (channel !== this && channel.name === this.name) {
        channel.deliver(data)
      }
    }
  }
  deliver(data: unknown, origin = window.location.origin) {
    this.onmessage?.(new MessageEvent('message', { data, origin }))
  }
  close = vi.fn(() => {
    this.onmessage = null
  })
}

const navigate = vi.fn<(url: string) => void>()
const popup = { opener: null as object | null, location: { replace: navigate }, close: vi.fn() }
const fetchMock = vi.fn<typeof fetch>()

function login(signal?: AbortSignal) {
  return oauthRedirectLogin({ sessionUrl: `${issuer}/.well-known/jmap`, username: 'alice', signal })
}

function callback(authorizationUrl: string) {
  const { searchParams } = new URL(authorizationUrl)
  const url = new URL(searchParams.get('redirect_uri')!)
  url.searchParams.set('state', searchParams.get('state')!)
  url.searchParams.set('code', 'one-use')
  url.searchParams.set('iss', issuer)
  return url
}

function answer(edit?: (url: URL) => void, messageOrigin?: string) {
  navigate.mockImplementation((authorizationUrl) => {
    const url = callback(authorizationUrl)
    edit?.(url)
    TestChannel.channels[0]!.deliver(url.href, messageOrigin)
  })
}

beforeEach(() => {
  popup.opener = {}
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  vi.stubGlobal('BroadcastChannel', TestChannel)
  vi.stubGlobal('fetch', fetchMock)
  fetchMock
    .mockResolvedValueOnce(Response.json(metadata))
    .mockResolvedValueOnce(Response.json(tokens))
})

afterEach(() => {
  forgetAccessTokens()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  navigate.mockReset()
  popup.close.mockClear()
  fetchMock.mockReset()
  TestChannel.channels = []
})

describe('oauthRedirectLogin', () => {
  it('opens synchronously, relays one callback, binds the exchange with PKCE and holds the token', async () => {
    navigate.mockImplementation((url) => {
      expect(popup.opener).toBeNull()
      expect(relayOAuthCallback(callback(url).href)).toBe(true)
      expect(relayOAuthCallback(callback(url).href)).toBe(true)
    })
    const pending = login()
    expect(window.open).toHaveBeenCalledWith(
      'about:blank',
      '_blank',
      expect.stringContaining('popup'),
    )
    expect(navigate).not.toHaveBeenCalled()
    const credentials = await pending
    const authorize = new URL(navigate.mock.calls[0]![0])
    expect(authorize.pathname).toBe('/login')
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
      keep: '1',
      response_type: 'code',
      client_id: 'mel-web',
      redirect_uri: window.location.origin + OAUTH_CALLBACK_PATH,
      login_hint: 'alice',
      code_challenge_method: 'S256',
      scope: 'offline_access urn:ietf:params:oauth:scope:mail',
    })
    expect(authorize.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      discovery,
      expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      tokenEndpoint,
      expect.objectContaining({ method: 'POST', redirect: 'error', credentials: 'omit' }),
    )
    const body = fetchMock.mock.calls[1]?.[1]?.body as URLSearchParams
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'one-use',
      client_id: 'mel-web',
      redirect_uri: window.location.origin + OAUTH_CALLBACK_PATH,
      code_verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    })
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(body.get('code_verifier')!),
    )
    expect(authorize.searchParams.get('code_challenge')).toBe(
      btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, ''),
    )
    expect(credentials).toEqual({
      method: 'oauth',
      username: 'alice',
      secret: 'refresh',
      tokenEndpoint,
      clientId: 'mel-web',
    })
    expect(await authorization(credentials)).toBe('Bearer access')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(popup.close).toHaveBeenCalledOnce()
    expect(TestChannel.channels.every((channel) => channel.close.mock.calls.length === 1)).toBe(
      true,
    )
  })

  it.each([
    ['wrong state', (url: URL) => url.searchParams.set('state', 'other')],
    ['missing state', (url: URL) => url.searchParams.delete('state')],
    ['duplicate state', (url: URL) => url.searchParams.append('state', 'other')],
    ['missing issuer', (url: URL) => url.searchParams.delete('iss')],
    ['wrong issuer', (url: URL) => url.searchParams.set('iss', `${issuer}/`)],
    ['duplicate issuer', (url: URL) => url.searchParams.append('iss', issuer)],
    [
      'extra duplicate param',
      (url: URL) => {
        url.searchParams.append('extra', '1')
        url.searchParams.append('extra', '2')
      },
    ],
    ['missing code', (url: URL) => url.searchParams.delete('code')],
    ['blank code', (url: URL) => url.searchParams.set('code', ' ')],
    ['duplicate code', (url: URL) => url.searchParams.append('code', 'two')],
    ['code and error', (url: URL) => url.searchParams.set('error', 'access_denied')],
    [
      'wrong callback path',
      (url: URL) => {
        url.pathname = '/other'
      },
    ],
    [
      'wrong callback origin',
      (url: URL) => {
        url.host = 'other.example'
      },
    ],
    [
      'callback fragment',
      (url: URL) => {
        url.hash = 'stuff'
      },
    ],
  ])('does not exchange an invalid callback: %s', async (_label, edit) => {
    answer(edit)
    await expect(login()).rejects.toMatchObject({ kind: 'callback' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(popup.close).toHaveBeenCalledOnce()
    expect(TestChannel.channels[0]?.close).toHaveBeenCalledOnce()
  })

  it('rejects a message from another origin', async () => {
    answer(undefined, 'https://other.example')
    await expect(login()).rejects.toMatchObject({ kind: 'callback' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports a server refusal only after checking the response', async () => {
    answer((url) => {
      url.searchParams.delete('code')
      url.searchParams.set('error', 'access_denied')
    })
    await expect(login()).rejects.toMatchObject({ kind: 'denied' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    [() => Promise.reject(new TypeError('network')), 'network'],
    [() => Promise.resolve(new Response(null, { status: 404 })), 'unavailable'],
    [() => Promise.resolve(new Response('<html>')), 'unavailable'],
  ])('does not navigate on failed discovery (%s)', async (result, kind) => {
    fetchMock.mockReset().mockImplementationOnce(result)
    await expect(login()).rejects.toMatchObject({ kind })
    expect(navigate).not.toHaveBeenCalled()
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it('omits optional hints when no scopes or login hint were provided', async () => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(Response.json({ ...metadata, scopes_supported: undefined }))
      .mockResolvedValueOnce(Response.json(tokens))
    answer()
    await expect(oauthRedirectLogin({ sessionUrl: issuer })).resolves.toMatchObject({
      secret: 'refresh',
    })
    const url = new URL(navigate.mock.calls[0]![0])
    expect(url.searchParams.has('scope')).toBe(false)
    expect(url.searchParams.has('login_hint')).toBe(false)
  })

  it('accepts a missing issuer only when the server does not advertise it', async () => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(
        Response.json({
          ...metadata,
          authorization_response_iss_parameter_supported: false,
        }),
      )
      .mockResolvedValueOnce(Response.json(tokens))
    answer((url) => url.searchParams.delete('iss'))
    await expect(login()).resolves.toMatchObject({ secret: 'refresh' })
  })

  it.each([
    { issuer: 'https://other.example' },
    { token_endpoint: 'https://other.example/auth/token' },
    { authorization_endpoint: 'https://other.example/login' },
    { token_endpoint: `${issuer}/auth/token#fragment` },
    { token_endpoint: '/auth/token' },
    { code_challenge_methods_supported: ['plain'] },
  ])('refuses untrusted or incompatible metadata: %j', async (change) => {
    fetchMock.mockReset().mockResolvedValueOnce(Response.json({ ...metadata, ...change }))
    await expect(login()).rejects.toMatchObject({ kind: 'unavailable' })
    expect(navigate).not.toHaveBeenCalled()
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it('refuses non-loopback HTTP before opening a popup and reports blocked popups', async () => {
    await expect(
      oauthRedirectLogin({ sessionUrl: 'http://example.test/jmap' }),
    ).rejects.toMatchObject({ kind: 'unavailable' })
    expect(window.open).not.toHaveBeenCalled()
    vi.mocked(window.open).mockReturnValueOnce(null)
    await expect(login()).rejects.toMatchObject({ kind: 'popup' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    {},
    { ...tokens, refresh_token: '' },
    { ...tokens, token_type: 'DPoP' },
    { ...tokens, access_token: 'invalid\r\nheader' },
    { ...tokens, expires_in: '3600' },
  ])('refuses invalid token responses: %j', async (tokenResponse) => {
    fetchMock
      .mockReset()
      .mockResolvedValueOnce(Response.json(metadata))
      .mockResolvedValueOnce(Response.json(tokenResponse))
    answer()
    await expect(login()).rejects.toMatchObject({ kind: 'token' })
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it('times out and cleans up without exchanging a code', async () => {
    vi.useFakeTimers()
    const pending = expect(login()).rejects.toMatchObject({ kind: 'timeout' })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await pending
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it('cancels while waiting for the callback and closes its channel', async () => {
    const cancelled = new AbortController()
    navigate.mockImplementation(() => cancelled.abort())
    await expect(login(cancelled.signal)).rejects.toMatchObject({ kind: 'cancelled' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(popup.close).toHaveBeenCalledOnce()
    expect(TestChannel.channels[0]?.close).toHaveBeenCalledOnce()
  })
})

describe('offersBrowserOAuth', () => {
  const signal = () => new AbortController().signal

  it('offers OAuth when the origin publishes usable metadata', async () => {
    await expect(offersBrowserOAuth(issuer, signal())).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0]![0]).toBe(discovery)
  })

  it('declines an untrusted origin without asking it', async () => {
    await expect(offersBrowserOAuth('http://example.test', signal())).resolves.toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('declines when the server has no usable metadata', async () => {
    fetchMock.mockReset().mockResolvedValueOnce(new Response(null, { status: 404 }))
    await expect(offersBrowserOAuth(issuer, signal())).resolves.toBe(false)
  })

  it('declines quietly once the probe was aborted', async () => {
    const aborted = new AbortController()
    aborted.abort()
    fetchMock.mockReset().mockRejectedValueOnce(aborted.signal.reason)
    await expect(offersBrowserOAuth(issuer, aborted.signal)).resolves.toBe(false)
  })

  it('passes on an unexpected failure instead of hiding it', async () => {
    fetchMock.mockReset().mockResolvedValueOnce(undefined as unknown as Response)
    await expect(offersBrowserOAuth(issuer, signal())).rejects.toBeInstanceOf(TypeError)
  })
})

describe('relayOAuthCallback', () => {
  it('does not relay from another path or a URL without one well-formed state', () => {
    const state = 'a'.repeat(43)
    const origin = window.location.origin
    expect(relayOAuthCallback(`${origin}/other?state=${state}`)).toBe(false)
    expect(relayOAuthCallback(`${origin}${OAUTH_CALLBACK_PATH}?state=short`)).toBe(false)
    expect(
      relayOAuthCallback(`${origin}${OAUTH_CALLBACK_PATH}?state=${state}&state=${state}`),
    ).toBe(false)
    expect(relayOAuthCallback(`${origin}${OAUTH_CALLBACK_PATH}?code=code`)).toBe(false)
    expect(TestChannel.channels).toEqual([])
  })
})

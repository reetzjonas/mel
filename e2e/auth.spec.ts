import { createHmac } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

// Desktop-only (state-mutating, see playwright.config.ts).
const PASSWORD = 'korrekt-pferd-batterie-alice'

test('same-origin OAuth is the default, with password sign-in available separately', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin
  await context.route('**/.well-known/oauth-authorization-server', (route) =>
    route.fulfill({
      json: {
        issuer: origin,
        authorization_endpoint: `${origin}/server-login`,
        token_endpoint: `${origin}/auth/token`,
        code_challenge_methods_supported: ['S256'],
      },
    }),
  )
  await context.route('**/server-login?*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Server sign-in</h1>' }),
  )
  await page.goto('/mail')
  const signIn = page.getByRole('button', { name: 'Continue to sign-in page', exact: true })
  await expect(signIn).toBeVisible()
  await expect(page.getByLabel('Email address')).toBeHidden()
  await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
  await expect(page.getByLabel('Server address')).toBeHidden()
  await expect(page.getByLabel('OAuth client ID')).toBeHidden()

  await page.getByRole('button', { name: 'Use a password or API token' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Server address')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Look up via DNS' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible()
  await signIn.click()
  await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
  const popupPromise = context.waitForEvent('page')
  await signIn.click()
  const popup = await popupPromise
  await expect(popup.getByRole('heading', { name: 'Server sign-in' })).toBeVisible()
  const { searchParams } = new URL(popup.url())
  expect(searchParams.get('client_id')).toBe('mel-web')
  expect(searchParams.get('redirect_uri')).toBe(`${origin}/oauth/callback`)
  expect(searchParams.get('code_challenge_method')).toBe('S256')
})

test('without usable same-origin OAuth the password and manual OAuth paths remain available', async ({
  page,
}) => {
  await page.route('**/.well-known/oauth-authorization-server', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  )
  await page.goto('/mail')
  await page.getByLabel('Email address').fill('alice@localhost')
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Continue to sign-in page', exact: true }),
  ).toBeHidden()
  await page.getByRole('button', { name: 'Enter server address manually (OAuth)' }).click()
  await expect(page.getByLabel('Server address')).toBeVisible()
  await expect(page.getByLabel('OAuth client ID')).toBeVisible()
  await expect(page.getByLabel('Password', { exact: true })).toBeHidden()
  await page.getByLabel('Server address').fill('mail.example.com')
  await page.getByRole('button', { name: 'Use a password or API token' }).click()
  await expect(page.getByLabel('Email address')).toHaveValue('alice@localhost')
  await expect(page.getByLabel('Server address')).toBeHidden()
})

test('DNS lookup is offered after mail server discovery fails', async ({ page }) => {
  await page.route('https://missing.example/.well-known/jmap', (route) =>
    route.fulfill({ status: 404 }),
  )
  await page.route('https://*.missing.example/.well-known/jmap', (route) =>
    route.fulfill({ status: 404 }),
  )
  await page.goto('/mail')
  const dns = page.getByRole('button', { name: 'Look up via DNS' })
  await page.getByLabel('Email address').fill('user@missing.example')
  await page.getByLabel('Password', { exact: true }).fill('test password')
  await expect(dns).toBeHidden()
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(dns).toBeVisible()
})

async function login(page: Page) {
  await page.goto('/mail')
  await openServerLogin(page, 'alice@localhost', PASSWORD)
  await expect(page.getByText('Willkommen bei mel')).toBeVisible({ timeout: 15_000 })
}

async function openServerLogin(page: Page, user: string, password: string, secret?: string) {
  await page.getByRole('button', { name: 'Enter server address manually (OAuth)' }).click()
  await page.getByPlaceholder('mail.example.com').fill('http://localhost:8080')
  await signInInPopup(page, 'Open server sign-in', user, password, secret)
}

async function signInInPopup(
  page: Page,
  button: string,
  user: string,
  password: string,
  secret?: string,
) {
  const popupPromise = page.context().waitForEvent('page')
  await page.getByRole('button', { name: button, exact: true }).click()
  const popup = await popupPromise
  await popup.locator('#username').fill(user)
  await popup.locator('#password').fill(password)
  await popup.locator('#submit-btn').click()
  if (secret) {
    const code = popup.locator('#otp')
    await expect(code).toBeVisible()
    await code.fill(totpCode(secret))
  }
  // Consent is skipped when the user has already approved the requested scopes.
  const consent = popup.locator('#allow-btn')
  const ready = await Promise.race([
    consent.waitFor({ state: 'visible' }).then(() => true),
    popup.waitForURL('**/oauth/callback**').then(() => false),
    popup.waitForEvent('close').then(() => false),
  ])
  if (ready) await consent.click()
}

interface StoredCredentials {
  method: string
  secret: string
  tokenEndpoint?: string
}

/** The account row's credentials as they sit in IndexedDB (unencrypted). */
function storedCredentials(page: Page): Promise<{ credentials: StoredCredentials; raw: string }> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('mel')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const req = open.result.transaction('accounts').objectStore('accounts').getAll()
          req.onsuccess = () => {
            const row = (req.result as Array<{ payload: { plain: { credentials: unknown } } }>)[0]!
            open.result.close()
            resolve({
              credentials: row.payload.plain.credentials as StoredCredentials,
              raw: JSON.stringify(row),
            })
          }
        }
      }),
  )
}

/** Replaces the stored refresh token, as a server-side revocation would leave it. */
function spoilRefreshToken(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('mel')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('accounts', 'readwrite')
          const store = tx.objectStore('accounts')
          const req = store.getAll()
          req.onsuccess = () => {
            const row = (
              req.result as Array<{ payload: { plain: { credentials: { secret: string } } } }>
            )[0]!
            row.payload.plain.credentials.secret = 'sw1.revoked'
            store.put(row)
          }
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      }),
  )
}

test('stores a refresh token from Stalwart, never the password', async ({ page }) => {
  await login(page)
  const { credentials, raw } = await storedCredentials(page)
  expect(credentials.method).toBe('oauth')
  expect(credentials.secret).toBeTruthy()
  expect(credentials.tokenEndpoint).toBe('http://localhost:8080/auth/token')
  expect(raw).not.toContain(PASSWORD)
})

test('a refused token asks to sign in again, and keeps the mail meanwhile', async ({ page }) => {
  await login(page)
  await spoilRefreshToken(page)
  // The access token lived in memory only; after a reload the spoilt refresh
  // token is all there is.
  await page.reload()

  const band = page.getByRole('status').filter({ hasText: 'Your sign-in has expired' })
  await expect(band).toBeVisible({ timeout: 15_000 })
  // What was synced before stays readable.
  await expect(page.getByText('Willkommen bei mel')).toBeVisible()

  await band.getByRole('button', { name: 'Sign in again' }).click()
  const dialog = page.getByRole('dialog', { name: 'Sign in again' })
  await dialog.getByLabel(/Password/).fill('not the password')
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(dialog.getByText('Sign-in failed')).toBeVisible()

  await signInInPopup(page, 'Sign in with the server', 'alice@localhost', PASSWORD)
  await expect(dialog).toBeHidden()
  await expect(band).toBeHidden({ timeout: 15_000 })

  const { credentials } = await storedCredentials(page)
  expect(credentials.secret).not.toBe('sw1.revoked')
  expect(credentials.method).toBe('oauth')
})

/** RFC 6238 code for a base32 secret, as an authenticator app would show it. */
function totpCode(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of secret) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const mac = createHmac('sha1', key).update(counter).digest()
  const offset = mac[mac.length - 1]! & 15
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

test('an account with TOTP is asked for its code, then signed in', async ({ page }) => {
  // carol is provisioned by seed.sh with this fixed secret.
  await page.goto('/mail')
  await openServerLogin(
    page,
    'carol@localhost',
    'korrekt-pferd-batterie-carol',
    'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  )
  await expect(page.getByRole('link', { name: 'Inbox' })).toBeVisible({ timeout: 15_000 })

  const { credentials } = await storedCredentials(page)
  expect(credentials.method).toBe('oauth')
})

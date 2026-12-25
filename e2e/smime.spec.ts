import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, test, type APIRequestContext } from '@playwright/test'
import PostalMime from 'postal-mime'

const BASE = 'http://localhost:8080'
const CORE = 'urn:ietf:params:jmap:core'
const MAIL = 'urn:ietf:params:jmap:mail'
const CONTACTS = 'urn:ietf:params:jmap:contacts'
const PASS = 'local-smime-test'
type Person = 'alice' | 'bob'
type Call = [string, Record<string, unknown>, string]

function credentials(who: Person) {
  const email = `${who}@localhost`
  const password = `korrekt-pferd-batterie-${who}`
  return { email, password, headers: { Authorization: `Basic ${btoa(`${email}:${password}`)}` } }
}

async function connect(request: APIRequestContext, who: Person) {
  const { headers } = credentials(who)
  const response = await request.get(`${BASE}/jmap/session`, { headers })
  expect(response.ok()).toBe(true)
  const session: {
    primaryAccounts: Record<string, string>
    uploadUrl: string
    downloadUrl: string
  } = await response.json()
  const accountId = session.primaryAccounts[MAIL]
  const contactsId = session.primaryAccounts[CONTACTS]
  if (!accountId || !contactsId) throw new Error('Missing Stalwart test account')
  const call = async (methodCalls: Call[]) => {
    const res = await request.post(`${BASE}/jmap`, {
      headers,
      data: { using: [CORE, MAIL, CONTACTS], methodCalls },
    })
    expect(res.ok()).toBe(true)
    const result: { methodResponses: Call[] } = await res.json()
    expect(result.methodResponses.map(([name]) => name)).toEqual(methodCalls.map(([name]) => name))
    return result.methodResponses
  }
  return { ...session, headers, accountId, contactsId, call }
}

function identity(who: Person, prefix: string) {
  const { email } = credentials(who)
  const cert = `${prefix}.pem`
  const key = `${prefix}.key`
  execFileSync(
    'openssl',
    [
      'req',
      '-new',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      `/CN=${who}/emailAddress=${email}`,
      '-addext',
      `subjectAltName=email:${email}`,
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'extendedKeyUsage=emailProtection',
      '-addext',
      'keyUsage=critical,digitalSignature,keyEncipherment',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'pipe' },
  )
  return { email, cert, key }
}

async function deliveredCopy(
  request: APIRequestContext,
  target: Awaited<ReturnType<typeof connect>>,
  subject: string,
) {
  const { accountId, call } = target
  let delivered: { id: string; blobId: string } | undefined
  await expect
    .poll(
      async () => {
        const result = await call([
          ['Email/query', { accountId, filter: { subject } }, 'q'],
          [
            'Email/get',
            {
              accountId,
              '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
              properties: ['id', 'blobId'],
            },
            'g',
          ],
        ])
        const list = result[1]?.[1]['list'] as { id: string; blobId: string }[]
        delivered = list[0]
        return Boolean(delivered)
      },
      { timeout: 60_000 },
    )
    .toBe(true)
  if (!delivered) throw new Error(`Not delivered: ${subject}`)
  const response = await request.get(
    target.downloadUrl
      .replace('{accountId}', accountId)
      .replace('{blobId}', delivered.blobId)
      .replace('{type}', 'message/rfc822')
      .replace('{name}', 'message.eml'),
    { headers: target.headers },
  )
  expect(response.ok()).toBe(true)
  return { id: delivered.id, raw: await response.body() }
}

test('opens, pins and replies to an OpenSSL S/MIME message through Stalwart', async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000)
  mkdirSync(testInfo.outputDir, { recursive: true })
  const alice = identity('alice', testInfo.outputPath('alice'))
  const bob = identity('bob', testInfo.outputPath('bob'))
  const p12 = testInfo.outputPath('alice.p12')
  execFileSync('openssl', [
    'pkcs12',
    '-export',
    '-in',
    alice.cert,
    '-inkey',
    alice.key,
    '-out',
    p12,
    '-passout',
    `pass:${PASS}`,
  ])
  const subject = `e2e-smime-${Date.now()}`
  const received = 'Geheime Nachricht von Bob.'
  const answer = 'Geheime Antwort von Alice.'
  const signed = execFileSync(
    'openssl',
    ['cms', '-sign', '-crlfeol', '-signer', bob.cert, '-inkey', bob.key],
    { input: `Content-Type: text/plain; charset=utf-8\r\n\r\n${received}\r\n` },
  )
  const encrypted = execFileSync(
    'openssl',
    [
      'cms',
      '-encrypt',
      '-binary',
      '-aes256',
      '-crlfeol',
      '-from',
      bob.email,
      '-to',
      alice.email,
      '-subject',
      subject,
      alice.cert,
    ],
    { input: signed },
  )

  const a = await connect(request, 'alice')
  const b = await connect(request, 'bob')
  const inboxResult = await a.call([
    ['Mailbox/query', { accountId: a.accountId, filter: { role: 'inbox' } }, 'm'],
  ])
  const inbox = (inboxResult[0]?.[1]['ids'] as string[] | undefined)?.[0]
  if (!inbox) throw new Error('No inbox')
  const upload = await request.post(a.uploadUrl.replace('{accountId}', a.accountId), {
    headers: { ...a.headers, 'Content-Type': 'message/rfc822' },
    data: encrypted,
  })
  expect(upload.ok()).toBe(true)
  const { blobId } = (await upload.json()) as { blobId: string }
  const imported = await a.call([
    [
      'Email/import',
      {
        accountId: a.accountId,
        emails: { incoming: { blobId, mailboxIds: { [inbox]: true }, keywords: {} } },
      },
      'i',
    ],
  ])
  const inputId = (imported[0]?.[1]['created'] as { incoming?: { id: string } } | undefined)
    ?.incoming?.id
  if (!inputId) throw new Error('Stalwart did not import the S/MIME message')
  let deliveryId: string | undefined
  try {
    await page.goto('/mail')
    await page.getByPlaceholder('you@example.com').fill(alice.email)
    await page.getByRole('textbox', { name: 'Password' }).fill(credentials('alice').password)
    await page.getByRole('button', { name: 'Connect' }).click()
    await page
      .getByRole('button', { name: new RegExp(subject) })
      .first()
      .click({ timeout: 20_000 })
    await expect(page.getByText('To read it here, import your S/MIME certificate.')).toBeVisible()
    await page.getByRole('button', { name: 'Open settings' }).click()
    await page.getByRole('button', { name: 'Import certificate', exact: true }).click()
    await page.locator('input[accept*=".p12"]').setInputFiles({
      name: 'alice.p12',
      mimeType: 'application/x-pkcs12',
      buffer: readFileSync(p12),
    })
    await page.getByLabel('File password').fill('incorrect')
    await page.getByRole('button', { name: 'Import certificate', exact: true }).click()
    await expect(page.getByText('Wrong password for this file')).toBeVisible()
    await page.getByLabel('File password').fill(PASS)
    await page.getByRole('button', { name: 'Import certificate', exact: true }).click()
    await expect(page.getByText('Unlocked for this session')).toBeVisible()
    await page.getByRole('button', { name: 'Close settings' }).click()

    const message = page.frameLocator('iframe[title="Message content"]')
    await expect(message.getByText(received)).toBeVisible()
    await page.getByRole('button', { name: 'Save certificate to contact' }).click()
    await expect(page.getByText('Signed by bob <bob@localhost>', { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('Enter your key passphrase to read it.')).toBeVisible()
    await page.getByLabel('Key passphrase').fill(PASS)
    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await expect(message.getByText(received)).toBeVisible()
    await expect(page.getByText('Signed by bob <bob@localhost>', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Encrypt', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled()
    await page.locator('.ProseMirror').fill(answer)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByText(/^Sending in \d+ s$/)).toBeVisible()

    // Stalwart's subject index does not include the reply prefix.
    const delivery = await deliveredCopy(request, b, subject)
    deliveryId = delivery.id
    expect(delivery.raw.toString('utf8')).not.toContain(answer)
    const decrypted = execFileSync(
      'openssl',
      ['cms', '-decrypt', '-recip', bob.cert, '-inkey', bob.key],
      { input: delivery.raw },
    )
    const verified = execFileSync(
      'openssl',
      ['cms', '-verify', '-nointern', '-certfile', alice.cert, '-noverify'],
      { input: decrypted, stdio: ['pipe', 'pipe', 'pipe'] },
    )
    expect((await PostalMime.parse(verified)).text?.trim()).toBe(answer)

    await page.getByRole('link', { name: /^Sent Items/ }).click()
    await page
      .getByRole('button', { name: new RegExp(subject) })
      .first()
      .click()
    await expect(message.getByText(answer)).toBeVisible()
    await expect(page.getByText('Signed by you', { exact: true })).toBeVisible()
  } finally {
    await a.call([['Email/set', { accountId: a.accountId, destroy: [inputId] }, 'd']])
    const contacts = await a.call([
      [
        'ContactCard/query',
        {
          accountId: a.contactsId,
          filter: { email: bob.email },
        },
        'q',
      ],
    ])
    const ids = contacts[0]?.[1]['ids'] as string[]
    if (ids.length)
      await a.call([['ContactCard/set', { accountId: a.contactsId, destroy: ids }, 'd']])
    if (deliveryId)
      await b.call([['Email/set', { accountId: b.accountId, destroy: [deliveryId] }, 'd']])
  }
})

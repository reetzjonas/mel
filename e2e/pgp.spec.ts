import { readFileSync } from 'node:fs'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import * as openpgp from 'openpgp'
import PostalMime from 'postal-mime'

// Desktop-only (see testIgnore in playwright.config.ts): it adds a contact
// and mail to the shared account.

const ALICE = ['alice@localhost', 'korrekt-pferd-batterie-alice'] as const
const PASS = 'pgp-e2e-passphrase'
const headers = { Authorization: `Basic ${btoa(ALICE.join(':'))}` }
const USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:mail',
  'urn:ietf:params:jmap:contacts',
]

async function jmap(request: APIRequestContext, calls: unknown[]) {
  const res = await request.post('http://localhost:8080/jmap', {
    headers,
    data: { using: USING, methodCalls: calls },
  })
  return ((await res.json()) as { methodResponses: [string, Record<string, unknown>][] })
    .methodResponses
}

async function accountIds(request: APIRequestContext) {
  const session = (await (
    await request.get('http://localhost:8080/jmap/session', { headers })
  ).json()) as { primaryAccounts: Record<string, string>; uploadUrl: string }
  return {
    mail: session.primaryAccounts['urn:ietf:params:jmap:mail']!,
    contacts: session.primaryAccounts['urn:ietf:params:jmap:contacts']!,
    uploadUrl: session.uploadUrl,
  }
}

/** A message delivered straight into Alice's inbox, as the raw bytes given. */
async function importMail(request: APIRequestContext, raw: string): Promise<string> {
  const ids = await accountIds(request)
  const upload = (await (
    await request.post(ids.uploadUrl.replace('{accountId}', ids.mail), {
      headers: { ...headers, 'Content-Type': 'message/rfc822' },
      data: Buffer.from(raw),
    })
  ).json()) as { blobId: string }
  const [[, inbox]] = (await jmap(request, [
    ['Mailbox/query', { accountId: ids.mail, filter: { role: 'inbox' } }, 'm'],
  ])) as [[string, { ids: string[] }]]
  const [[, imported]] = (await jmap(request, [
    [
      'Email/import',
      {
        accountId: ids.mail,
        emails: {
          x: { blobId: upload.blobId, mailboxIds: { [inbox.ids[0]!]: true }, keywords: {} },
        },
      },
      'i',
    ],
  ])) as [[string, { created: { x: { id: string } } }]]
  return imported.created.x.id
}

/** A contact card for `email` carrying the public half of `key`, which is where mel looks for it. */
async function addContactWithKey(
  request: APIRequestContext,
  email: string,
  key: openpgp.PrivateKey,
) {
  const ids = await accountIds(request)
  const [[, books]] = (await jmap(request, [
    ['AddressBook/get', { accountId: ids.contacts, ids: null }, 'a'],
  ])) as [[string, { list: { id: string }[] }]]
  const keyUri = `data:application/pgp-keys;base64,${Buffer.from(key.toPublic().armor()).toString('base64')}`
  await jmap(request, [
    [
      'ContactCard/set',
      {
        accountId: ids.contacts,
        create: {
          c: {
            '@type': 'Card',
            version: '1.0',
            addressBookIds: { [books.list[0]!.id]: true },
            name: { full: 'Bob PGP' },
            emails: { e: { address: email } },
            cryptoKeys: {
              k: { '@type': 'CryptoKey', uri: keyUri, mediaType: 'application/pgp-keys' },
            },
          },
        },
      },
      'c',
    ],
  ])
}

async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill(ALICE[0])
  await page.getByRole('textbox', { name: 'Password' }).fill(ALICE[1])
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('link', { name: /^Inbox( \d+)?$/ })).toBeVisible({ timeout: 15_000 })
}

/*
 * The whole reading round trip: an encrypted, signed message arrives; mel
 * says it needs the key; the key is imported in Settings; the message opens
 * with the sender's signature checked against the key on their contact card;
 * and after a reload — the unlocked key lived in memory only — the band asks
 * for the passphrase and opens the message again.
 */
test('an encrypted, signed message opens once the key is imported, and asks again after a reload', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const subject = `e2e-pgp-${stamp}`
  const sender = `pgp-bob-${stamp}@example.com`

  const gen = async (email: string) =>
    (await openpgp.generateKey({ userIDs: [{ email }], format: 'object' })).privateKey
  const [alice, bob] = await Promise.all([gen(ALICE[0]), gen(sender)])
  const aliceArmored = (await openpgp.encryptKey({ privateKey: alice, passphrase: PASS })).armor()

  const ids = await accountIds(request)
  await addContactWithKey(request, sender, bob)

  const entity =
    'Content-Type: text/plain; charset=utf-8\r\n\r\nStreng geheim: der Kuchen ist im Schrank.\r\n'
  const cipher = await openpgp.encrypt({
    message: await openpgp.createMessage({ text: entity }),
    encryptionKeys: alice.toPublic(),
    signingKeys: bob,
  })
  const B = `b${stamp}`
  const emailId = await importMail(
    request,
    [
      `From: Bob PGP <${sender}>`,
      `To: ${ALICE[0]}`,
      `Subject: ${subject}`,
      `Message-ID: <${subject}@example.com>`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"; boundary="${B}"`,
      '',
      `--${B}`,
      'Content-Type: application/pgp-encrypted',
      '',
      'Version: 1',
      '',
      `--${B}`,
      'Content-Type: application/octet-stream; name="encrypted.asc"',
      '',
      cipher.replace(/\r?\n/g, '\r\n'),
      `--${B}--`,
      '',
    ].join('\r\n'),
  )

  try {
    await login(page)
    await page
      .getByRole('button', { name: new RegExp(subject) })
      .first()
      .click()
    await expect(page.getByText('This message is encrypted')).toBeVisible({ timeout: 15_000 })
    // The ciphertext is not offered as a file while the band speaks for it.
    await expect(page.getByRole('button', { name: /encrypted\.asc/ })).toHaveCount(0)

    await page.getByRole('button', { name: 'Open settings' }).click()
    await page.getByRole('button', { name: 'Import key' }).click()
    await page.getByLabel(/Paste your secret key/).fill(aliceArmored)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByText('Enter the passphrase this key is protected with.')).toBeVisible()
    await page.getByRole('textbox', { name: 'Key passphrase' }).fill('not it')
    await page.getByRole('button', { name: 'Import key' }).click()
    await expect(page.getByText('Wrong passphrase for this key')).toBeVisible()
    await page.getByRole('textbox', { name: 'Key passphrase' }).fill(PASS)
    await page.getByRole('button', { name: 'Import key' }).click()
    await expect(page.getByText('Unlocked for this session')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Close settings' }).click()

    const frame = page.frameLocator('iframe[title="Message content"]')
    await expect(frame.getByText('Streng geheim: der Kuchen ist im Schrank.')).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByText(`Signed by <${sender}>`)).toBeVisible()
    await expect(page.getByText('The subject line was not encrypted.')).toBeVisible()

    // The unlocked key lived in this page's memory only.
    await page.reload()
    await expect(page.getByText('Enter your key passphrase to read it.')).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('textbox', { name: 'Key passphrase' }).fill(PASS)
    await page.getByRole('button', { name: 'Unlock' }).click()
    await expect(frame.getByText('Streng geheim: der Kuchen ist im Schrank.')).toBeVisible({
      timeout: 15_000,
    })
  } finally {
    await jmap(request, [['Email/set', { accountId: ids.mail, destroy: [emailId] }, 'd']])
  }
})

/*
 * A signed message is checked against its raw bytes, fetched from the server
 * (the parts it lists have their headers stripped). One message as signed,
 * one altered after signing: the first names the signer, the second warns.
 */
test('a signed message names its signer, and an altered one says it does not match', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  const stamp = Date.now()
  const sender = `pgp-signer-${stamp}@example.com`
  const bob = (await openpgp.generateKey({ userIDs: [{ email: sender }], format: 'object' }))
    .privateKey
  await addContactWithKey(request, sender, bob)
  const ids = await accountIds(request)

  const part = 'Content-Type: text/plain; charset=utf-8\r\n\r\nIch stimme zu.\r\n'
  const signature = await openpgp.sign({
    message: await openpgp.createMessage({ binary: Buffer.from(part) }),
    signingKeys: bob,
    detached: true,
  })
  const signed = (subject: string, content: string) =>
    [
      `From: ${sender}`,
      `To: ${ALICE[0]}`,
      `Subject: ${subject}`,
      `Message-ID: <${subject}@example.com>`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: multipart/signed; micalg=pgp-sha512; protocol="application/pgp-signature"; boundary="S"',
      '',
      '--S',
      content,
      '--S',
      'Content-Type: application/pgp-signature; name="signature.asc"',
      '',
      signature.replace(/\r?\n/g, '\r\n'),
      '--S--',
      '',
    ].join('\r\n')
  const good = `e2e-pgp-signed-${stamp}`
  const bad = `e2e-pgp-altered-${stamp}`
  const created = [
    await importMail(request, signed(good, part)),
    await importMail(request, signed(bad, part.replace('zu.', 'nicht zu.'))),
  ]

  try {
    await login(page)
    await page
      .getByRole('button', { name: new RegExp(good) })
      .first()
      .click()
    await expect(page.getByText(`Signed by <${sender}>`)).toBeVisible({ timeout: 15_000 })
    // The signature itself is not offered as a file.
    await expect(page.getByRole('button', { name: /signature\.asc/ })).toHaveCount(0)

    await page
      .getByRole('button', { name: new RegExp(bad) })
      .first()
      .click()
    await expect(page.getByText('The signature does not match')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/^Signed by/)).toHaveCount(0)
  } finally {
    await jmap(request, [['Email/set', { accountId: ids.mail, destroy: created }, 'd']])
  }
})

/** Import the user's key through Settings → Security, as someone would. */
async function importInSettings(page: Page, key: openpgp.PrivateKey) {
  await page.goto('/mail?settings=security')
  await page.getByRole('button', { name: 'Import key' }).click()
  await page
    .getByLabel(/Paste your secret key/)
    .fill((await openpgp.encryptKey({ privateKey: key, passphrase: PASS })).armor())
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('textbox', { name: 'Key passphrase' }).fill(PASS)
  await page.getByRole('button', { name: 'Import key' }).click()
  await expect(page.getByText('Unlocked for this session')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Close settings' }).click()
}

/*
 * Writing: Alice sends Bob an encrypted, signed message. What reaches Bob is
 * checked outside mel, with Bob's key and OpenPGP.js, so the test does not
 * just prove mel agrees with itself; Alice's own copy in Sent must open in
 * mel again, since it was encrypted to her too.
 */
test('an encrypted, signed message reaches the recipient readable only with their key', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const subject = `e2e-pgp-send-${stamp}`
  const BOB = ['bob@localhost', 'korrekt-pferd-batterie-bob'] as const
  const bobHeaders = { Authorization: `Basic ${btoa(BOB.join(':'))}` }
  const gen = async (email: string) =>
    (await openpgp.generateKey({ userIDs: [{ email }], format: 'object' })).privateKey
  const [alice, bob] = await Promise.all([gen(ALICE[0]), gen(BOB[0])])
  await addContactWithKey(request, BOB[0], bob)

  const bobCall = async (calls: unknown[]) => {
    const session = (await (
      await request.get('http://localhost:8080/jmap/session', { headers: bobHeaders })
    ).json()) as { primaryAccounts: Record<string, string>; downloadUrl: string }
    const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail']!
    const res = await request.post('http://localhost:8080/jmap', {
      headers: bobHeaders,
      data: {
        using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
        methodCalls: (calls as [string, Record<string, unknown>, string][]).map(([m, args, id]) => [
          m,
          { accountId, ...args },
          id,
        ]),
      },
    })
    const body = (await res.json()) as { methodResponses: [string, Record<string, unknown>][] }
    return { responses: body.methodResponses, accountId, downloadUrl: session.downloadUrl }
  }

  await login(page)
  await importInSettings(page, alice)

  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByPlaceholder('To', { exact: true }).fill(`${BOB[0]}, carol-${stamp}@example.com`)
  await page.getByPlaceholder('Subject', { exact: true }).fill(subject)
  await page.locator('.ProseMirror').click()
  await page.keyboard.type('Nur für Bob lesbar.')
  await page.getByRole('button', { name: 'Encrypt', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sign', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // A recipient without a key is named while typing, and the send refused.
  await expect(page.getByText(`No OpenPGP key for carol-${stamp}@example.com`)).toBeVisible({
    timeout: 10_000,
  })
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText(/^Sending in \d+ s$/)).toHaveCount(0)
  await page.getByPlaceholder('To', { exact: true }).fill(BOB[0])
  await expect(page.getByText(/^No OpenPGP key for/)).toHaveCount(0, { timeout: 10_000 })
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText(/^Sending in \d+ s$/)).toBeVisible()

  // Bob's side, read with Bob's key outside mel.
  let emailId = ''
  await expect
    .poll(
      async () => {
        const { responses } = await bobCall([['Email/query', { filter: { subject } }, 'q']])
        emailId = (responses[0]![1] as { ids: string[] }).ids[0] ?? ''
        return emailId
      },
      { timeout: 60_000 },
    )
    .not.toBe('')
  const { responses, accountId, downloadUrl } = await bobCall([
    ['Email/get', { ids: [emailId], properties: ['attachments', 'textBody', 'preview'] }, 'g'],
  ])
  const got = (
    responses[0]![1] as {
      list: { attachments: { type: string; blobId: string }[]; preview: string }[]
    }
  ).list[0]!
  expect(got.attachments.map((a) => a.type)).toEqual([
    'application/pgp-encrypted',
    'application/octet-stream',
  ])
  expect(got.preview ?? '').not.toContain('Bob lesbar')
  const cipher = got.attachments[1]!.blobId
  const armored = await (
    await request.get(
      downloadUrl
        .replace('{accountId}', accountId)
        .replace('{blobId}', cipher)
        .replace('{type}', 'application/octet-stream')
        .replace('{name}', 'encrypted.asc'),
      { headers: bobHeaders },
    )
  ).text()
  const decrypted = await openpgp.decrypt({
    message: await openpgp.readMessage({ armoredMessage: armored }),
    decryptionKeys: bob,
    verificationKeys: alice.toPublic(),
  })
  expect((await PostalMime.parse(decrypted.data)).text?.trim()).toBe('Nur für Bob lesbar.')
  await expect(decrypted.signatures[0]!.verified).resolves.toBe(true)

  // Alice's copy in Sent opens in mel: it was encrypted to her as well.
  await page.getByRole('link', { name: /^Sent Items/ }).click()
  await page
    .getByRole('button', { name: new RegExp(subject) })
    .first()
    .click()
  await expect(
    page.frameLocator('iframe[title="Message content"]').getByText('Nur für Bob lesbar.'),
  ).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Signed by you')).toBeVisible()

  await bobCall([['Email/set', { destroy: [emailId] }, 'd']])
})

/*
 * A signed message is only worth sending if the bytes it signed arrive as
 * they were: the server imports and delivers the message mel wrote, and any
 * re-encoding on the way would break the signature. Checked on the
 * recipient's copy, fetched raw, outside mel.
 */
test('a signed message arrives with its signature intact', async ({ page, request }) => {
  test.setTimeout(120_000)
  const stamp = Date.now()
  const subject = `e2e-pgp-signed-send-${stamp}`
  const BOB = ['bob@localhost', 'korrekt-pferd-batterie-bob'] as const
  const bobHeaders = { Authorization: `Basic ${btoa(BOB.join(':'))}` }
  const alice = (await openpgp.generateKey({ userIDs: [{ email: ALICE[0] }], format: 'object' }))
    .privateKey

  await login(page)
  await importInSettings(page, alice)
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByPlaceholder('To', { exact: true }).fill(BOB[0])
  await page.getByPlaceholder('Subject', { exact: true }).fill(subject)
  await page.locator('.ProseMirror').click()
  await page.keyboard.type('Unterschrieben, nicht verschlüsselt: Grüße!')
  await page.getByRole('button', { name: 'Sign', exact: true }).click()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText(/^Sending in \d+ s$/)).toBeVisible()

  const session = (await (
    await request.get('http://localhost:8080/jmap/session', { headers: bobHeaders })
  ).json()) as { primaryAccounts: Record<string, string>; downloadUrl: string }
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail']!
  const call = async (calls: unknown[]) =>
    (
      (await (
        await request.post('http://localhost:8080/jmap', {
          headers: bobHeaders,
          data: {
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: calls,
          },
        })
      ).json()) as { methodResponses: [string, Record<string, unknown>][] }
    ).methodResponses
  let found: { id: string; blobId: string } | undefined
  await expect
    .poll(
      async () => {
        const r = await call([
          ['Email/query', { accountId, filter: { subject } }, 'q'],
          [
            'Email/get',
            {
              accountId,
              '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
              properties: ['blobId'],
            },
            'g',
          ],
        ])
        found = (r[1]![1] as { list: { id: string; blobId: string }[] }).list[0]
        return Boolean(found)
      },
      { timeout: 60_000 },
    )
    .toBe(true)
  const raw = await (
    await request.get(
      session.downloadUrl
        .replace('{accountId}', accountId)
        .replace('{blobId}', found!.blobId)
        .replace('{type}', 'message/rfc822')
        .replace('{name}', 'm.eml'),
      { headers: bobHeaders },
    )
  ).body()

  // Cut out the signed part the way RFC 3156 defines it: between the first
  // two delimiters, without the line break that belongs to the second.
  const text = raw.toString('latin1')
  const boundary = /boundary="([^"]+)"/.exec(text)![1]!
  const first = text.indexOf(`--${boundary}\r\n`) + `--${boundary}\r\n`.length
  const second = text.indexOf(`\r\n--${boundary}\r\n`, first)
  const signed = raw.subarray(first, second)
  const sig = /-----BEGIN PGP SIGNATURE-----[\s\S]+?-----END PGP SIGNATURE-----/.exec(text)![0]
  const verified = await openpgp.verify({
    message: await openpgp.createMessage({ binary: new Uint8Array(signed) }),
    signature: await openpgp.readSignature({ armoredSignature: sig }),
    verificationKeys: alice.toPublic(),
    format: 'binary',
  })
  await expect(verified.signatures[0]!.verified).resolves.toBe(true)
  expect((await PostalMime.parse(raw)).text?.trim()).toBe(
    'Unterschrieben, nicht verschlüsselt: Grüße!',
  )
  // The message mel wrote itself carries Alice's key for Autocrypt too.
  expect(await autocryptFingerprint(raw)).toBe(alice.getFingerprint())

  await call([['Email/set', { accountId, destroy: [found!.id] }, 'd']])
})

/** The key in a raw message's Autocrypt header, by fingerprint, read outside mel. */
async function autocryptFingerprint(raw: Buffer): Promise<string | null> {
  const header = (await PostalMime.parse(raw)).headers.find((h) => h.key === 'autocrypt')
  const keydata = /keydata=([\s\S]*)$/.exec(header?.value ?? '')?.[1]?.replace(/\s+/g, '')
  if (!keydata) return null
  const key = await openpgp.readKey({ binaryKey: Buffer.from(keydata, 'base64') })
  return key.getFingerprint()
}

/** The raw copy of a message in Bob's account, polled for until it arrives. */
async function rawAtBob(request: APIRequestContext, subject: string) {
  const bobHeaders = { Authorization: `Basic ${btoa('bob@localhost:korrekt-pferd-batterie-bob')}` }
  const session = (await (
    await request.get('http://localhost:8080/jmap/session', { headers: bobHeaders })
  ).json()) as { primaryAccounts: Record<string, string>; downloadUrl: string }
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail']!
  const call = async (calls: unknown[]) =>
    (
      (await (
        await request.post('http://localhost:8080/jmap', {
          headers: bobHeaders,
          data: {
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: calls,
          },
        })
      ).json()) as { methodResponses: [string, Record<string, unknown>][] }
    ).methodResponses
  let found: { id: string; blobId: string } | undefined
  await expect
    .poll(
      async () => {
        const r = await call([
          ['Email/query', { accountId, filter: { subject } }, 'q'],
          [
            'Email/get',
            {
              accountId,
              '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
              properties: ['blobId'],
            },
            'g',
          ],
        ])
        found = (r[1]![1] as { list: { id: string; blobId: string }[] }).list[0]
        return Boolean(found)
      },
      { timeout: 60_000 },
    )
    .toBe(true)
  const raw = await (
    await request.get(
      session.downloadUrl
        .replace('{accountId}', accountId)
        .replace('{blobId}', found!.blobId)
        .replace('{type}', 'message/rfc822')
        .replace('{name}', 'm.eml'),
      { headers: bobHeaders },
    )
  ).body()
  return {
    raw,
    destroy: () => call([['Email/set', { accountId, destroy: [found!.id] }, 'd']]),
  }
}

/*
 * Autocrypt (issue #101), sending: once a key is stored, an ordinary message
 * — built by the server, not by mel — carries the public key in a header,
 * folded so every line stays within bounds, minimal (one user id).
 */
test('an ordinary message carries the key in an Autocrypt header', async ({ page, request }) => {
  test.setTimeout(120_000)
  const subject = `e2e-autocrypt-send-${Date.now()}`
  const alice = (
    await openpgp.generateKey({
      userIDs: [{ email: ALICE[0] }, { email: 'alice-other@example.com' }],
      format: 'object',
    })
  ).privateKey

  await login(page)
  await importInSettings(page, alice)
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByPlaceholder('To', { exact: true }).fill('bob@localhost')
  await page.getByPlaceholder('Subject', { exact: true }).fill(subject)
  await page.locator('.ProseMirror').click()
  await page.keyboard.type('Ganz normal.')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText(/^Sending in \d+ s$/)).toBeVisible()

  const { raw, destroy } = await rawAtBob(request, subject)
  try {
    expect(await autocryptFingerprint(raw)).toBe(alice.getFingerprint())
    const text = raw.toString('latin1')
    const head = text.slice(0, text.indexOf('\r\n\r\n'))
    for (const line of head.split('\r\n')) expect(line.length).toBeLessThanOrEqual(998)
    const header = (await PostalMime.parse(raw)).headers.find((h) => h.key === 'autocrypt')!
    expect(header.value).toMatch(/^addr=alice@localhost; keydata=/)
    const keydata = header.value.replace(/^.*keydata=/, '').replace(/\s+/g, '')
    const key = await openpgp.readKey({ binaryKey: Buffer.from(keydata, 'base64') })
    expect(key.getUserIDs()).toEqual(['<alice@localhost>'])
  } finally {
    await destroy()
  }
})

/*
 * Autocrypt, receiving: a message whose header carries the sender's key
 * offers to save it, with the fingerprint, and saving it makes the card.
 */
test("a key in an Autocrypt header can be added to the sender's contact", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  const stamp = Date.now()
  const subject = `e2e-autocrypt-read-${stamp}`
  const sender = `autocrypt-${stamp}@example.com`
  const key = (await openpgp.generateKey({ userIDs: [{ email: sender }], format: 'object' }))
    .privateKey
  const keydata = Buffer.from(key.toPublic().write()).toString('base64')
  const ids = await accountIds(request)
  const emailId = await importMail(
    request,
    [
      `From: Carla Crypt <${sender}>`,
      `To: ${ALICE[0]}`,
      `Subject: ${subject}`,
      `Message-ID: <${subject}@example.com>`,
      `Date: ${new Date().toUTCString()}`,
      `Autocrypt: addr=${sender}; prefer-encrypt=mutual; keydata=`,
      ...keydata.match(/.{1,76}/g)!.map((l) => ` ${l}`),
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Hallo, hier ist mein Schlüssel.',
      '',
    ].join('\r\n'),
  )

  const cardsFor = async () => {
    const [[, q], [, got]] = (await jmap(request, [
      ['ContactCard/query', { accountId: ids.contacts, filter: { email: sender } }, 'q'],
      [
        'ContactCard/get',
        {
          accountId: ids.contacts,
          '#ids': { resultOf: 'q', name: 'ContactCard/query', path: '/ids' },
          properties: ['id', 'name', 'cryptoKeys'],
        },
        'g',
      ],
    ])) as [
      [string, { ids: string[] }],
      [string, { list: { id: string; cryptoKeys?: Record<string, { uri: string }> }[] }],
    ]
    return { ids: q.ids, list: got.list }
  }

  try {
    await login(page)
    await page
      .getByRole('button', { name: new RegExp(subject) })
      .first()
      .click()
    await expect(
      page.getByText('Carla Crypt sent their public key along with this message.'),
    ).toBeVisible({
      timeout: 15_000,
    })
    const spaced = key.getFingerprint().toUpperCase().match(/.{4}/g)!.join(' ')
    await expect(page.getByText(spaced)).toBeVisible()
    await page.getByRole('button', { name: 'Add key to contact' }).click()
    await expect(page.getByText('Key saved to Carla Crypt’s contact')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add key to contact' })).toHaveCount(0)

    await expect.poll(async () => (await cardsFor()).list.length, { timeout: 15_000 }).toBe(1)
    const [card] = (await cardsFor()).list
    const uri = Object.values(card!.cryptoKeys ?? {})[0]!.uri
    const armored = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64').toString()
    expect((await openpgp.readKey({ armoredKey: armored })).getFingerprint()).toBe(
      key.getFingerprint(),
    )
  } finally {
    const { ids: cards } = await cardsFor()
    await jmap(request, [
      ['Email/set', { accountId: ids.mail, destroy: [emailId] }, 'd'],
      ['ContactCard/set', { accountId: ids.contacts, destroy: cards }, 'c'],
    ])
  }
})

/*
 * Generating a key (#104): it is protected by the passphrase from the start,
 * and until its secret half has been exported the key's card and the header
 * keep saying this browser holds the only copy. The files are checked outside
 * mel: the secret key opens only with the passphrase, and the revocation
 * certificate revokes that very key.
 */
test('a generated key asks to be backed up until its secret key is exported', async ({ page }) => {
  await login(page)
  await page.goto('/mail?settings=security')
  await page.getByRole('button', { name: 'Generate key' }).click()
  // Filled in from the account's sending identity.
  await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveValue(ALICE[0], {
    timeout: 15_000,
  })
  await page.getByRole('textbox', { name: 'Key passphrase', exact: true }).fill(PASS)
  await page.getByRole('textbox', { name: 'Repeat key passphrase' }).fill('typo')
  await page.getByRole('button', { name: 'Generate key' }).click()
  await expect(page.getByText('Passphrases do not match')).toBeVisible()
  await page.getByRole('textbox', { name: 'Repeat key passphrase' }).fill(PASS)
  await page.getByRole('button', { name: 'Generate key' }).click()

  const band = page.getByRole('alert').filter({ hasText: 'has not been backed up' })
  await expect(band).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Unlocked for this session')).toBeVisible()

  // Closing the dialog does not skip the backup: the header keeps asking.
  await page.getByRole('button', { name: 'Close settings' }).click()
  const warning = page.getByRole('button', { name: 'Your OpenPGP key has not been backed up' })
  await expect(warning).toBeVisible()
  await warning.click()
  await expect(band).toBeVisible()

  const revocationFile = page.waitForEvent('download')
  await band.getByRole('button', { name: 'Save revocation certificate' }).click()
  const revocation = readFileSync(await (await revocationFile).path(), 'utf8')
  const secretFile = page.waitForEvent('download')
  await band.getByRole('button', { name: 'Export secret key' }).click()
  const secret = readFileSync(await (await secretFile).path(), 'utf8')

  await expect(band).toHaveCount(0)
  await page.getByRole('button', { name: 'Close settings' }).click()
  await expect(warning).toHaveCount(0)

  const key = await openpgp.readPrivateKey({ armoredKey: secret })
  expect(key.getUserIDs().join()).toContain(ALICE[0])
  expect(key.isDecrypted()).toBe(false)
  await openpgp.decryptKey({ privateKey: key, passphrase: PASS })
  const { publicKey } = await openpgp.revokeKey({
    key: key.toPublic(),
    revocationCertificate: revocation,
    format: 'object',
  })
  expect(await publicKey.isRevoked()).toBe(true)
})

/** Bob sends Alice a plain message through the server, so it is delivered rather than imported. */
async function sendAsBob(request: APIRequestContext, subject: string, text: string) {
  const bob = { Authorization: `Basic ${btoa('bob@localhost:korrekt-pferd-batterie-bob')}` }
  const session = (await (
    await request.get('http://localhost:8080/jmap/session', { headers: bob })
  ).json()) as { primaryAccounts: Record<string, string> }
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail']!
  const call = async (methodCalls: unknown[]) =>
    (
      (await (
        await request.post('http://localhost:8080/jmap', {
          headers: bob,
          data: {
            using: [
              'urn:ietf:params:jmap:core',
              'urn:ietf:params:jmap:mail',
              'urn:ietf:params:jmap:submission',
            ],
            methodCalls,
          },
        })
      ).json()) as { methodResponses: [string, Record<string, unknown>][] }
    ).methodResponses
  const [[, drafts], [, identities]] = await call([
    ['Mailbox/query', { accountId, filter: { role: 'drafts' } }, 'm'],
    ['Identity/get', { accountId }, 'i'],
  ])
  const mailboxId = (drafts!['ids'] as string[])[0]!
  const identityId = (identities!['list'] as { id: string }[])[0]!.id
  await call([
    [
      'Email/set',
      {
        accountId,
        create: {
          e: {
            mailboxIds: { [mailboxId]: true },
            from: [{ email: 'bob@localhost' }],
            to: [{ email: ALICE[0] }],
            subject,
            bodyValues: { b: { value: text } },
            textBody: [{ partId: 'b', type: 'text/plain' }],
          },
        },
      },
      'e',
    ],
    [
      'EmailSubmission/set',
      { accountId, create: { s: { identityId, emailId: '#e' } }, onSuccessDestroyEmail: ['#s'] },
      's',
    ],
  ])
}

/** Stalwart's own objects, as Alice: what the settings say and which keys she has uploaded. */
async function atRest(request: APIRequestContext, methodCalls: unknown[]) {
  const res = await request.post('http://localhost:8080/jmap', {
    headers,
    data: { using: ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'], methodCalls },
  })
  return ((await res.json()) as { methodResponses: [string, Record<string, unknown>][] })
    .methodResponses
}

/*
 * The server encrypting incoming mail (#103): turned on in Settings with the
 * imported key, a message Bob sends is stored as PGP/MIME on the server, and
 * mel reads it with the key; turned off again, the server says Disabled.
 */
test('mail encrypted by the server on arrival opens in mel, and it can be turned off', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000)
  const ids = await accountIds(request)
  const subject = `e2e-at-rest-${Date.now()}`
  const alice = (await openpgp.generateKey({ userIDs: [{ email: ALICE[0] }], format: 'object' }))
    .privateKey
  let emailId: string | undefined
  try {
    await login(page)
    await importInSettings(page, alice)
    await page.goto('/mail?settings=security')
    await page.getByRole('button', { name: 'Encrypt incoming mail' }).click()
    await expect(page.getByText('cannot search the text of new messages')).toBeVisible()
    await page
      .getByRole('dialog')
      .last()
      .getByRole('button', { name: 'Encrypt incoming mail' })
      .click()
    await expect(page.getByText('Incoming mail is encrypted to this key')).toBeVisible({
      timeout: 15_000,
    })
    // The key's own card and the server section both name the same key, and
    // mel holds it, so there is no warning that new mail is unreadable here.
    await expect(page.getByText(alice.getFingerprint().slice(-4).toUpperCase())).toHaveCount(2)
    await expect(page.getByText('mel does not hold this key')).toHaveCount(0)
    await page.getByRole('button', { name: 'Close settings' }).click()

    await sendAsBob(request, subject, 'Nur mit dem Schlüssel lesbar.')
    await expect
      .poll(
        async () => {
          const [[, q]] = await jmap(request, [
            ['Email/query', { accountId: ids.mail, filter: { subject } }, 'q'],
          ])
          emailId = (q!['ids'] as string[])[0]
          return emailId
        },
        { timeout: 20_000 },
      )
      .toBeTruthy()
    const [[, got]] = await jmap(request, [
      ['Email/get', { accountId: ids.mail, ids: [emailId], properties: ['bodyStructure'] }, 'g'],
    ])
    const stored = (got!['list'] as { bodyStructure: { type: string } }[])[0]!
    expect(stored.bodyStructure.type).toBe('multipart/encrypted')

    await page
      .getByRole('button', { name: new RegExp(subject) })
      .first()
      .click()
    // Opening settings by URL reloaded the page, and the unlocked key with it.
    await expect(page.getByText('This message is encrypted')).toBeVisible({ timeout: 15_000 })
    await page.getByRole('textbox', { name: 'Key passphrase' }).fill(PASS)
    await page.getByRole('button', { name: 'Unlock' }).click()
    const frame = page.frameLocator('iframe[title="Message content"]')
    await expect(frame.getByText('Nur mit dem Schlüssel lesbar.')).toBeVisible({ timeout: 15_000 })

    await page.goto('/mail?settings=security')
    await page.getByRole('button', { name: 'Stop encrypting' }).click()
    await page.getByRole('dialog').last().getByRole('button', { name: 'Stop encrypting' }).click()
    await expect(page.getByRole('button', { name: 'Encrypt incoming mail' })).toBeVisible({
      timeout: 15_000,
    })
    const [[, settings], [, keys]] = await atRest(request, [
      ['x:AccountSettings/get', { ids: ['singleton'], properties: ['encryptionAtRest'] }, 'g'],
      ['x:PublicKey/query', {}, 'q'],
    ])
    expect(settings!['list']).toEqual([
      expect.objectContaining({ encryptionAtRest: { '@type': 'Disabled' } }),
    ])
    expect(keys!['ids']).toEqual([])
  } finally {
    const [, [, keys]] = await atRest(request, [
      [
        'x:AccountSettings/set',
        { update: { singleton: { encryptionAtRest: { '@type': 'Disabled' } } } },
        'u',
      ],
      ['x:PublicKey/query', {}, 'q'],
    ])
    await atRest(request, [['x:PublicKey/set', { destroy: keys!['ids'] }, 'd']])
    if (emailId) {
      await jmap(request, [['Email/set', { accountId: ids.mail, destroy: [emailId] }, 'd']])
    }
  }
})

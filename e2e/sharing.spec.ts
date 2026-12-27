import { expect, test, type Page } from '@playwright/test'

// Desktop-only (state-mutating, see playwright.config.ts).

const BASE = 'http://localhost:8080'
const ALICE = { user: 'alice@localhost', pass: 'korrekt-pferd-batterie-alice' }
const BOB = { user: 'bob@localhost', pass: 'korrekt-pferd-batterie-bob' }
const USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:principals',
  'urn:ietf:params:jmap:calendars',
  'urn:ietf:params:jmap:contacts',
  'urn:ietf:params:jmap:filenode',
]

type Who = typeof ALICE
const auth = (who: Who) => 'Basic ' + Buffer.from(`${who.user}:${who.pass}`).toString('base64')

async function session(who: Who) {
  return (await fetch(`${BASE}/jmap/session`, { headers: { Authorization: auth(who) } })).json()
}

/** Method calls against the server itself, bypassing mel; accountId defaults to the caller's own. */
async function onServer(who: Who, calls: Array<[string, object]>, accountId?: string) {
  const s = await session(who)
  const account = accountId ?? (s.primaryAccounts['urn:ietf:params:jmap:mail'] as string)
  const response = await fetch(s.apiUrl as string, {
    method: 'POST',
    headers: { Authorization: auth(who), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      using: USING,
      methodCalls: calls.map(([name, args], i) => [name, { accountId: account, ...args }, `c${i}`]),
    }),
  })
  return ((await response.json()).methodResponses as Array<[string, any, string]>).map((r) => r[1])
}

async function aliceAccount(): Promise<string> {
  return (await session(ALICE)).primaryAccounts['urn:ietf:params:jmap:mail']
}

async function bobPrincipal(): Promise<string> {
  const s = await session(BOB)
  const own = s.primaryAccounts['urn:ietf:params:jmap:mail'] as string
  return s.accounts[own].accountCapabilities['urn:ietf:params:jmap:principals']
    .currentUserPrincipalId
}

/** The default collection of a type, with whatever it is shared with cleared. */
async function freshDefault(type: 'Calendar' | 'AddressBook') {
  const [got] = await onServer(ALICE, [[`${type}/get`, { properties: ['name', 'isDefault'] }]])
  const target = (got.list as Array<{ id: string; name: string; isDefault: boolean }>).find(
    (c) => c.isDefault,
  )!
  await onServer(ALICE, [[`${type}/set`, { update: { [target.id]: { shareWith: null } } }]])
  return target
}

async function rightsOnServer(type: string, id: string) {
  const [got] = await onServer(ALICE, [[`${type}/get`, { ids: [id], properties: ['shareWith'] }]])
  return got.list[0].shareWith?.[await bobPrincipal()] ?? null
}

async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill(ALICE.user)
  await page.getByRole('textbox', { name: 'Password' }).fill(ALICE.pass)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('link', { name: /^Inbox( \d+)?$/ })).toBeVisible({
    timeout: 15_000,
  })
}

async function shareWithBob(page: Page, opener: string) {
  await page.getByRole('button', { name: `Share with people: ${opener}` }).click()
  const dialog = page.getByRole('dialog', { name: `Share “${opener}”` })
  await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Email address' }).fill(BOB.user)
  await dialog.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: `Access: ${BOB.user}` })).toHaveValue('read')
  return dialog
}

test.describe('sharing', () => {
  test('an address book: share, raise the access, take it away', async ({ page }) => {
    const book = await freshDefault('AddressBook')
    await login(page)
    await page.goto('/contacts')

    const dialog = await shareWithBob(page, book.name)
    await expect
      .poll(() => rightsOnServer('AddressBook', book.id))
      .toMatchObject({
        mayRead: true,
        mayWrite: false,
      })

    await dialog.getByRole('combobox', { name: `Access: ${BOB.user}` }).selectOption('write')
    await expect
      .poll(() => rightsOnServer('AddressBook', book.id))
      .toMatchObject({
        mayRead: true,
        mayWrite: true,
        mayShare: false,
      })

    await dialog.getByRole('button', { name: `Remove access: ${BOB.user}` }).click()
    await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
    expect(await rightsOnServer('AddressBook', book.id)).toBeNull()
  })

  test('a calendar reaches the other person, read-only', async ({ page }) => {
    const calendar = await freshDefault('Calendar')
    await login(page)
    await page.goto('/calendar')

    const dialog = await shareWithBob(page, calendar.name)

    // What bob's own session says, not what mel wrote: alice's account is now
    // one of his, and her calendar in it is his to read but not to change.
    const alice = await aliceAccount()
    const [seen] = await onServer(BOB, [['Calendar/get', { ids: [calendar.id] }]], alice)
    expect(seen.list[0].myRights).toMatchObject({ mayReadItems: true, mayWriteAll: false })

    await dialog.getByRole('button', { name: `Remove access: ${BOB.user}` }).click()
    await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
  })

  test('a folder, with what is inside it', async ({ page }) => {
    const name = `Shared ${Date.now()}`
    const [made] = await onServer(ALICE, [
      ['FileNode/set', { create: { f: { '@type': 'Directory', name, parentId: null } } }],
    ])
    const folderId = made.created.f.id as string
    try {
      await login(page)
      await page.goto('/files')
      const dialog = await shareWithBob(page, name)
      await expect(dialog.getByText('Everything inside is shared as well.')).toBeVisible()

      const [seen] = await onServer(
        BOB,
        [['FileNode/get', { ids: [folderId] }]],
        await aliceAccount(),
      )
      expect(seen.list[0].myRights).toMatchObject({ mayRead: true, mayAddChildren: false })
    } finally {
      await onServer(ALICE, [
        ['FileNode/set', { destroy: [folderId], onDestroyRemoveChildren: true }],
      ])
    }
  })

  test('an address nobody on the server has is refused with a reason', async ({ page }) => {
    const book = await freshDefault('AddressBook')
    await login(page)
    await page.goto('/contacts')

    await page.getByRole('button', { name: `Share with people: ${book.name}` }).click()
    const dialog = page.getByRole('dialog', { name: `Share “${book.name}”` })
    await dialog.getByRole('textbox', { name: 'Email address' }).fill('nobody@localhost')
    await dialog.getByRole('button', { name: 'Share', exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText('Nobody on this server has that address.')
    await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
  })
})

import { expect, test, type Page } from '@playwright/test'

// Requires the seeded local Stalwart (npm run stalwart:seed).
const AUTH =
  'Basic ' + Buffer.from('alice@localhost:korrekt-pferd-batterie-alice').toString('base64')
const BASE = 'http://localhost:8080'

async function jmap(accountId: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${BASE}/jmap/`, {
    method: 'POST',
    headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
      methodCalls: [[name, { accountId, ...args }, '0']],
    }),
  })
  return ((await res.json()) as { methodResponses: [string, Record<string, unknown>][] })
    .methodResponses[0]![1]
}

/** Moves the message's wake-up time into the past, on the server, as if time had gone by. */
async function letTimePass(subject: string) {
  const session = (await (
    await fetch(`${BASE}/jmap/session`, { headers: { Authorization: AUTH } })
  ).json()) as { primaryAccounts: Record<string, string> }
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail']!
  const { ids } = (await jmap(accountId, 'Email/query', { filter: { subject } })) as {
    ids: string[]
  }
  const { list } = (await jmap(accountId, 'Email/get', { ids, properties: ['keywords'] })) as {
    list: Array<{ id: string; keywords: Record<string, true> }>
  }
  const { id, keywords } = list.find((m) => Object.keys(m.keywords).some(isSnooze))!
  const past = `mel-snoozed-until-${Math.floor(Date.now() / 1000) - 5}`
  await jmap(accountId, 'Email/set', {
    update: {
      [id]: {
        [`keywords/${Object.keys(keywords).find(isSnooze)}`]: null,
        [`keywords/${past}`]: true,
      },
    },
  })
}
const isSnooze = (keyword: string) => keyword.startsWith('mel-snoozed-until-')

async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill('alice@localhost')
  await page.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-alice')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText('Willkommen bei mel')).toBeVisible({ timeout: 15_000 })
}

test('a snoozed message leaves the inbox and comes back on top, unread', async ({ page }) => {
  const subject = 'HTML-Test'
  await login(page)
  const row = page.getByRole('button').filter({ hasText: subject })
  const when = page.getByRole('dialog', { name: 'Snooze' })

  // Brought back by hand, from the message itself.
  await row.click()
  // The pane's own button: the row under the pointer has one as well.
  await page.getByRole('article').getByRole('button', { name: 'Snooze' }).click()
  await when.getByRole('button', { name: /Tomorrow morning/ }).click()
  await expect(page.getByText(/^Snoozed until /)).toBeVisible()
  await expect(row).toBeHidden()
  await page.getByRole('link', { name: /^Snoozed/ }).click()
  await expect(page.getByRole('heading', { name: 'Upcoming' })).toBeVisible()
  await row.click()
  await page.getByRole('button', { name: 'Bring back now' }).click()
  await expect(row).toBeHidden()
  await page.getByRole('link', { name: /^Inbox/ }).click()
  await expect(page.getByTestId('thread-subject').first()).toHaveText(subject)

  // From the row this time; then its time comes.
  await row.hover()
  await row.getByRole('button', { name: 'Snooze' }).click()
  await when.getByRole('button', { name: /Tomorrow morning/ }).click()
  await expect(row).toBeHidden()
  await expect
    .poll(
      async () => {
        await letTimePass(subject).catch(() => {})
        return row.count()
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0)
  await expect(page.getByTestId('thread-subject').first()).toHaveText(subject)
  await row.hover()
  await expect(row.getByRole('button', { name: 'Mark read' })).toBeVisible()
})

import { expect, test, type Page } from '@playwright/test'

// Requires the seeded local Stalwart (npm run stalwart:seed).
async function login(page: Page, user: 'alice' | 'bob') {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill(`${user}@localhost`)
  await page.getByRole('textbox', { name: 'Password' }).fill(`korrekt-pferd-batterie-${user}`)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('link', { name: /^Inbox/ })).toBeVisible({ timeout: 15_000 })
}

async function sendAskingForReceipt(page: Page, subject: string) {
  await page.getByRole('button', { name: 'New message' }).click()
  const compose = page.getByRole('dialog', { name: 'New message' })
  await compose.getByPlaceholder('To', { exact: true }).fill('bob@localhost')
  await compose.getByPlaceholder('Subject', { exact: true }).fill(subject)
  const ask = compose.getByRole('button', { name: 'Request a read receipt' })
  await ask.click()
  await expect(ask).toHaveAttribute('aria-pressed', 'true')
  await compose.getByRole('button', { name: 'Send', exact: true }).click()
}

test('a read receipt is sent only when the reader says so', async ({ page, browser }) => {
  test.setTimeout(90_000)
  const stamp = Date.now()
  const yes = `e2e-receipt-yes-${stamp}`
  const no = `e2e-receipt-no-${stamp}`
  await login(page, 'alice')
  await sendAskingForReceipt(page, yes)
  await sendAskingForReceipt(page, no)

  const bobContext = await browser.newContext()
  const bob = await bobContext.newPage()
  await login(bob, 'bob')
  const asked = bob.getByText('alice@localhost would like a read receipt')

  await bob.getByText(no).click({ timeout: 40_000 })
  await expect(asked).toBeVisible()
  await bob.getByRole('button', { name: 'Do not send' }).click()
  await expect(asked).toBeHidden()

  await bob.getByText(yes).click()
  await expect(asked).toBeVisible()
  await bob.getByRole('button', { name: 'Send receipt' }).click()
  await expect(bob.getByText('Read receipt sent')).toBeVisible()
  await expect(asked).toBeHidden()

  // Settled for good, in either case.
  await bob.reload()
  await expect(bob.getByTitle('Message content')).toBeVisible()
  await expect(asked).toBeHidden()
  await bobContext.close()

  await expect(page.getByText(`Read: ${yes}`)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(`Read: ${no}`)).toBeHidden()
})

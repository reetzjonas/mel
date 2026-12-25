import { expect, test, type Page } from '@playwright/test'

// Requires the seeded local Stalwart (npm run stalwart:seed).
async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill('alice@localhost')
  await page.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-alice')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText('Willkommen bei mel')).toBeVisible({ timeout: 15_000 })
}

test('a message scheduled for later waits in Sent and can be called off', async ({ page }) => {
  const subject = `e2e-later-${Date.now()}`
  await login(page)

  await page.getByRole('button', { name: 'New message' }).click()
  const compose = page.getByRole('dialog', { name: 'New message' })
  await compose.getByPlaceholder('To', { exact: true }).fill('bob@localhost')
  await compose.getByPlaceholder('Subject', { exact: true }).fill(subject)

  // Within the 30 days Stalwart advertises, beyond the 7 its SMTP side holds:
  // the refusal has to arrive while the message is still on screen.
  await compose.getByRole('button', { name: 'Send later' }).click()
  const when = page.getByRole('dialog', { name: 'Send later' })
  const inTwentyDays = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 16)
  await when.getByLabel('Another time').fill(inTwentyDays)
  await when.getByRole('button', { name: 'Schedule' }).click()
  await expect(compose.getByText(/An earlier one may work/)).toBeVisible()

  // Escape closes the picker, not the message behind it.
  await compose.getByRole('button', { name: 'Send later' }).click()
  await expect(when).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(when).toBeHidden()
  await expect(compose.getByPlaceholder('Subject', { exact: true })).toHaveValue(subject)

  await compose.getByRole('button', { name: 'Send later' }).click()
  await when.getByRole('button', { name: /Tomorrow morning/ }).click()
  await expect(compose).toBeHidden()
  await expect(page.getByText(/^Goes out /)).toBeVisible()

  await page.getByRole('link', { name: /^Sent/ }).click()
  const row = page.getByRole('button').filter({ hasText: subject })
  await expect(row.getByRole('img', { name: 'Scheduled' })).toBeVisible({ timeout: 15_000 })
  await row.click()
  await page.getByRole('button', { name: 'Cancel sending' }).click()

  await expect(page.getByText('Not sent. The message is back in Drafts.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit draft' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel sending' })).toBeHidden()
})

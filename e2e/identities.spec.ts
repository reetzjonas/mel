import { expect, test, type Page } from '@playwright/test'

// Requires the seeded local Stalwart (npm run stalwart:seed). global-setup
// leaves only the account's own identity, unsigned.
async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill('alice@localhost')
  await page.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-alice')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText('Willkommen bei mel')).toBeVisible({ timeout: 15_000 })
}

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const compose = (page: Page) => page.getByRole('dialog', { name: 'New message' })

test('an identity made in settings signs new mail and replies, and is swapped with From', async ({
  page,
}) => {
  const name = `Support ${Date.now()}`
  await login(page)
  await page.goto('/mail?settings=mail')

  await settings(page).getByRole('button', { name: 'Edit Alice (dev)' }).click()
  await settings(page).getByRole('textbox', { name: 'Signature' }).fill('Alice, privately')
  await settings(page).getByRole('button', { name: 'Save identity' }).click()
  await expect(settings(page).getByText('with signature')).toHaveCount(1)

  // An address the account does not own: the server's refusal is shown, the form stays.
  await settings(page).getByRole('button', { name: 'Add identity' }).click()
  await settings(page).getByLabel('Name', { exact: true }).fill(name)
  await settings(page).getByLabel('Email address').fill('someone@example.org')
  await settings(page).getByRole('button', { name: 'Save identity' }).click()
  await expect(settings(page).getByRole('alert')).toContainText('not configured')

  await settings(page).getByLabel('Email address').fill('alice@localhost')
  await settings(page).getByLabel('Replies go to').fill('team@example.org')
  await settings(page).getByRole('textbox', { name: 'Signature' }).fill('The support team')
  await settings(page).getByRole('button', { name: 'Save identity' }).click()
  await expect(settings(page).getByText(name)).toBeVisible()
  await settings(page).getByRole('button', { name: 'Close settings' }).click()

  await page.getByRole('button', { name: 'New message' }).click()
  const body = compose(page).locator('.ProseMirror')
  await expect(body).toContainText('Alice, privately')
  await compose(page)
    .getByRole('combobox', { name: 'From' })
    .selectOption({ label: `${name} <alice@localhost>` })
  await expect(body).toContainText('The support team')
  await expect(body).not.toContainText('Alice, privately')

  // The draft reopens as the identity it was written as, with one signature.
  const subject = `e2e-identity-${Date.now()}`
  await compose(page).getByPlaceholder('Subject', { exact: true }).fill(subject)
  await compose(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(compose(page).getByText('Draft saved')).toBeVisible()
  await compose(page).getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('link', { name: /^Drafts/ }).click()
  await page.getByText(subject).click()
  await page.getByRole('button', { name: 'Edit draft' }).click()
  const draft = page.getByRole('dialog', { name: 'Edit draft' })
  await expect(draft.getByRole('combobox', { name: 'From' }).locator('option:checked')).toHaveText(
    `${name} <alice@localhost>`,
  )
  await expect(draft.locator('[data-mel-signature]')).toHaveText('The support team')
  await draft.getByRole('button', { name: 'Discard' }).click()

  // In a reply the signature stands between the answer and the quote.
  await page.getByRole('link', { name: /^Inbox/ }).click()
  await page.getByText('Projektstand', { exact: true }).click()
  await page.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(compose(page).locator('.ProseMirror')).toHaveText(
    /Alice, privately.*wrote:.*Kurzes Update/,
  )
  await compose(page).getByRole('button', { name: 'Discard' }).click()

  await page.goto('/mail?settings=mail')
  await settings(page)
    .getByRole('button', { name: `Delete ${name}` })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete identity' })
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect(settings(page).getByText(name)).toBeHidden()

  // Or it would sign what every later spec writes.
  await settings(page).getByRole('button', { name: 'Edit Alice (dev)' }).click()
  await settings(page).getByRole('textbox', { name: 'Signature' }).fill('')
  await settings(page).getByRole('button', { name: 'Save identity' }).click()
  await expect(settings(page).getByText('no signature')).toBeVisible()
})

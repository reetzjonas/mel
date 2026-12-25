import { expect, test, type Page } from '@playwright/test'

// Requires the seeded local Stalwart (npm run stalwart:seed).
async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill('alice@localhost')
  await page.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-alice')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText('Willkommen bei mel')).toBeVisible({ timeout: 15_000 })
}

const lines = (...l: string[]) => l.join('\r\n')
const inner = (subject: string) =>
  lines(
    'From: Carl Sender <carl@example.org>',
    'To: someone@example.org',
    `Subject: ${subject}`,
    'Date: Tue, 01 Dec 2026 08:59:00 +0000',
    `Message-ID: <${subject}@example.org>`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>The <b>inner</b> message.</p><img src="https://example.org/pixel.png">',
    '',
  )
const outer = (subject: string, attached: string) =>
  lines(
    'From: Bob <bob@localhost>',
    'To: alice@localhost',
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b"',
    '',
    '--b',
    'Content-Type: text/plain',
    '',
    'See attached.',
    '--b',
    'Content-Type: message/rfc822; name="offer.eml"',
    'Content-Disposition: attachment; filename="offer.eml"',
    '',
    inner(attached),
    '--b--',
    '',
  )
const file = (name: string, content: string) => ({
  name,
  mimeType: 'message/rfc822',
  buffer: Buffer.from(content),
})

test('messages are imported from files, and an attached one reads like a message', async ({
  page,
}) => {
  const stamp = Date.now()
  const forwarded = `e2e-forwarded-${stamp}`
  const attached = `e2e-attached-${stamp}`
  const dropped = `e2e-dropped-${stamp}`
  await login(page)

  const inbox = page.getByRole('link', { name: /^Inbox/ })
  await inbox.hover()
  await inbox.getByRole('button', { name: 'Folder actions' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Import messages…' }).click()
  await (
    await chooser
  ).setFiles([
    file('fwd.eml', outer(forwarded, attached)),
    file('photo.eml', '\u0000\u0001 no mail'),
  ])
  await expect(
    page.getByText('Imported into Inbox: 1. Not a readable message: photo.eml'),
  ).toBeVisible()

  // The attached message, in the app rather than as a download.
  await page.getByText(forwarded).click()
  await page.getByRole('button', { name: /offer\.eml/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Email message' })
  await expect(dialog.getByRole('heading', { name: attached })).toBeVisible()
  await expect(dialog.getByText('carl@example.org')).toBeVisible()
  await expect(dialog.getByText('Remote images blocked')).toBeVisible()
  await expect(dialog.frameLocator('iframe').getByText('The inner message.')).toBeVisible()
  await dialog.getByRole('combobox', { name: 'Folder' }).selectOption('Junk Mail')
  await dialog.getByRole('button', { name: 'Save to folder' }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('link', { name: /^Junk Mail/ }).click()
  await expect(page.getByText(attached)).toBeVisible({ timeout: 10_000 })

  // Dropped onto the list, into the folder being shown.
  const data = await page.evaluateHandle(
    ([name, content]) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([content!], name!, { type: 'message/rfc822' }))
      return transfer
    },
    ['dropped.eml', inner(dropped)],
  )
  const list = page.getByTestId('mail-list')
  await list.dispatchEvent('dragover', { dataTransfer: data })
  await expect(page.getByText('Drop .eml files to import them here')).toBeVisible()
  await list.dispatchEvent('drop', { dataTransfer: data })
  await expect(page.getByText(dropped)).toBeVisible({ timeout: 10_000 })
})

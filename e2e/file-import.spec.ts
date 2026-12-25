import { expect, test, type Page } from '@playwright/test'

// Requires the seeded local Stalwart (npm run stalwart:seed).
async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill('alice@localhost')
  await page.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-alice')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText('Willkommen bei mel')).toBeVisible({ timeout: 15_000 })
}

const pad = (n: number) => String(n).padStart(2, '0')
/** Today at an hour, as an iCalendar local time, so the event is on screen. */
const today = (hour: number) => {
  const d = new Date()
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(hour)}0000`
}
const event = (uid: string, title: string, ...extra: string[]) => [
  'BEGIN:VEVENT',
  `UID:${uid}`,
  'DTSTAMP:20261225T100000Z',
  `DTSTART:${today(10)}`,
  `DTEND:${today(11)}`,
  `SUMMARY:${title}`,
  ...extra,
  'END:VEVENT',
]
const calendar = (...events: string[][]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//t//t//EN',
    ...events.flat(),
    'END:VCALENDAR',
    '',
  ].join('\r\n')

test('an .ics file goes into the calendar, once, without writing to its attendees', async ({
  page,
}) => {
  const stamp = Date.now()
  const plain = `e2e-ics-plain-${stamp}`
  const meeting = `e2e-ics-meeting-${stamp}`
  const later = `e2e-ics-later-${stamp}`
  const first = calendar(
    event(`${plain}@x`, plain),
    event(
      `${meeting}@x`,
      meeting,
      'ORGANIZER:mailto:alice@localhost',
      'ATTENDEE:mailto:alice@localhost',
      'ATTENDEE:mailto:bob@localhost',
    ),
  )
  await login(page)
  await page.goto('/calendar')

  await page.getByRole('button', { name: 'Import .ics…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import events' })
  // Set on the wire, whatever the server would make of the attendees.
  const sent = page.waitForRequest((r) =>
    Boolean(r.postData()?.includes('CalendarEvent/set') && r.postData()?.includes(meeting)),
  )
  await dialog
    .getByLabel('Choose an .ics file')
    .setInputFiles({ name: 'a.ics', mimeType: 'text/calendar', buffer: Buffer.from(first) })
  await expect(dialog.getByText('Events found: 2')).toBeVisible()
  await expect(dialog.getByText('Attendees are left out')).toBeVisible()
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  const body = (await sent).postData()!
  expect(body).toContain('"sendSchedulingMessages":false')
  expect(body).not.toContain('bob@localhost')
  await expect(dialog.getByText('Events imported: 2')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).last().click()
  // The month shows three events a day, and other specs leave theirs on today.
  await page.getByRole('button', { name: 'Day', exact: true }).click()
  await expect(page.getByRole('button', { name: new RegExp(plain) }).first()).toBeVisible({
    timeout: 10_000,
  })

  // The same calendar again with one more event, dropped onto the grid.
  const data = await page.evaluateHandle(
    (content) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([content], 'b.ics', { type: 'text/calendar' }))
      return transfer
    },
    first.replace('END:VCALENDAR', `${event(`${later}@x`, later).join('\r\n')}\r\nEND:VCALENDAR`),
  )
  const app = page.getByTestId('calendar-app')
  await app.dispatchEvent('dragover', { dataTransfer: data })
  await app.dispatchEvent('drop', { dataTransfer: data })
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(dialog.getByText('Events imported: 1')).toBeVisible()
  await expect(dialog.getByText('Already in a calendar: 2')).toBeVisible()
})

test('files opened from the system reach the dialog of their app', async ({ page }) => {
  // The installed app's launch queue; the one a browser tab has never fires.
  await page.addInitScript(() => {
    type Consumer = (params: { files: unknown[] }) => void
    const host = window as unknown as { launch: Consumer }
    Object.defineProperty(window, 'launchQueue', {
      value: { setConsumer: (consumer: Consumer) => (host.launch = consumer) },
    })
  })
  await login(page)
  const stamp = Date.now()
  await page.evaluate(
    (files) => {
      const handles = files.map(([name, content]) => ({
        kind: 'file',
        getFile: () => Promise.resolve(new File([content!], name!)),
      }))
      ;(window as unknown as { launch: (p: unknown) => void }).launch({ files: handles })
    },
    [
      ['mail.eml', `From: Carl <carl@example.org>\r\nSubject: Launched ${stamp}\r\n\r\nHello\r\n`],
      ['dates.ics', calendar(event(`${stamp}@x`, `Launched event ${stamp}`))],
      ['card.vcf', 'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Ada Launched\r\nEND:VCARD\r\n'],
      ['photo.png', 'x'],
    ],
  )

  await expect(page.getByText('mel cannot open this file')).toBeVisible()
  const message = page.getByRole('dialog', { name: 'Email message' })
  await expect(message.getByRole('heading', { name: `Launched ${stamp}` })).toBeVisible()
  await message.getByRole('button', { name: 'Close' }).click()
  const events = page.getByRole('dialog', { name: 'Import events' })
  await expect(events.getByText(`Launched event ${stamp}`)).toBeVisible()
  await events.getByRole('button', { name: 'Close' }).click()
  const contacts = page.getByRole('dialog', { name: 'Import contacts' })
  await expect(contacts.getByText('Contacts found: 1')).toBeVisible()
  await contacts.getByRole('button', { name: 'Close' }).click()
  await expect(contacts).toBeHidden()
})

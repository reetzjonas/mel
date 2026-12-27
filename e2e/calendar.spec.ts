import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Desktop-only (state-mutating, see playwright.config.ts).
async function login(page: Page) {
  await page.goto('/mail')
  await page.getByPlaceholder('you@example.com').fill('alice@localhost')
  await page.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-alice')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('link', { name: /^Inbox( \d+)?$/ })).toBeVisible({
    timeout: 15_000,
  })
}

function randomNextMonthDate(maxDay: number): string {
  const d = new Date()
  d.setMonth(d.getMonth() + 1, 1 + Math.floor(Math.random() * maxDay))
  return d.toISOString().slice(0, 10)
}

/** One JMAP call straight to the server, behind the app's back. */
async function serverCall(name: string, args: Record<string, unknown>) {
  const base = 'http://localhost:8080'
  const auth =
    'Basic ' + Buffer.from('alice@localhost:korrekt-pferd-batterie-alice').toString('base64')
  const session = await (
    await fetch(`${base}/.well-known/jmap`, { headers: { Authorization: auth } })
  ).json()
  const accountId = Object.keys(session.accounts)[0]!
  const res = await fetch(`${base}/jmap/`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:calendars'],
      methodCalls: [[name, { accountId, ...args }, 'c']],
    }),
  })
  return (await res.json()).methodResponses[0][1] as Record<string, unknown>
}

/** What the server itself holds for an event. */
async function serverEvent(title: string) {
  const got = await serverCall('CalendarEvent/get', { ids: null })
  return (got['list'] as Array<Record<string, unknown>>).find((e) => e['title'] === title)
}

/** What the server itself holds for a calendar. */
async function serverCalendar(name: string) {
  const got = await serverCall('Calendar/get', { ids: null })
  return (got['list'] as Array<Record<string, unknown>>).find((c) => c['name'] === name)
}

test('a meeting link and a map link are actionable, and clearing them reaches the server', async ({
  page,
}) => {
  const title = `Link-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'next' }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(20))
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByPlaceholder('Location').fill('Alexanderplatz 1, Berlin')
  await page.getByLabel('Video call link').fill('meet.example.org/room-42')
  await expect(page.getByRole('link', { name: 'Join' })).toHaveAttribute(
    'href',
    'https://meet.example.org/room-42',
  )
  await expect(page.getByRole('link', { name: 'Open in maps' })).toHaveAttribute(
    'href',
    /openstreetmap\.org\/search\?query=Alexanderplatz/,
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  await expect
    .poll(
      async () => {
        const e = await serverEvent(title)
        return JSON.stringify([e?.['locations'], e?.['virtualLocations']])
      },
      { timeout: 15_000 },
    )
    .toContain('room-42')

  // Emptying both fields has to clear them on the server as well, not just here.
  const chip = () =>
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) })
  await chip().first().click()
  await page.getByPlaceholder('Location').fill('')
  await page.getByLabel('Video call link').fill('')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(
      async () => {
        const e = await serverEvent(title)
        return [Boolean(e?.['locations']), Boolean(e?.['virtualLocations'])]
      },
      { timeout: 15_000 },
    )
    .toEqual([false, false])

  await chip().first().click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(chip()).toHaveCount(0, { timeout: 10_000 })
})

test('free/busy, visibility and categories reach the server and read back', async ({ page }) => {
  const title = `Fields-${Date.now() % 100000}`
  const chip = () =>
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) })

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'next' }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(20))
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('combobox', { name: 'Show as' }).selectOption('free')
  await page.getByRole('combobox', { name: 'Visibility' }).selectOption('private')
  await page.getByLabel('Categories, separated by commas').fill('Work, Family')
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  await expect
    .poll(
      async () => {
        const e = await serverEvent(title)
        return JSON.stringify([e?.['freeBusyStatus'], e?.['privacy'], e?.['categories']])
      },
      { timeout: 15_000 },
    )
    .toBe(JSON.stringify(['free', 'private', { Work: true, Family: true }]))

  // Back to the defaults has to reach the server too.
  await chip().first().click()
  await expect(page.getByRole('combobox', { name: 'Show as' })).toHaveValue('free')
  await page.getByRole('combobox', { name: 'Show as' }).selectOption('busy')
  await page.getByRole('combobox', { name: 'Visibility' }).selectOption('public')
  await page.getByLabel('Categories, separated by commas').fill('')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(
      async () => {
        const e = await serverEvent(title)
        return [e?.['freeBusyStatus'] ?? 'busy', e?.['privacy'] ?? 'public', !!e?.['categories']]
      },
      { timeout: 15_000 },
    )
    .toEqual(['busy', 'public', false])

  await chip().first().click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(chip()).toHaveCount(0, { timeout: 10_000 })
})

test('a small file from the device is embedded in the event and can be downloaded again', async ({
  page,
}) => {
  const title = `Attach-${Date.now() % 100000}`
  const chip = () =>
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) })

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'next' }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(20))
  await page.getByRole('button', { name: 'More details' }).click()

  // Over the limit: refused with a hint, and nothing is attached.
  const input = page.getByTestId('event-attachment-input')
  await input.setInputFiles({
    name: 'big.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(1_200_000),
  })
  await expect(page.getByText(/over 1 MB/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'big.bin' })).toHaveCount(0)

  await input.setInputFiles({
    name: 'agenda.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Punkt 1: Begrüßung'),
  })
  await expect(page.getByRole('button', { name: 'agenda.txt', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  await expect
    .poll(
      async () => {
        const e = await serverEvent(title)
        const links = Object.values((e?.['links'] ?? {}) as Record<string, Record<string, string>>)
        return links.map((l) => [
          l['rel'],
          l['title'],
          Boolean(l['blobId'] || l['href']?.startsWith('data:text/plain')),
        ])
      },
      { timeout: 15_000 },
    )
    .toEqual([['enclosure', 'agenda.txt', true]])

  await chip().first().click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'agenda.txt', exact: true }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('agenda.txt')
  expect(readFileSync(await file.path(), 'utf8')).toBe('Punkt 1: Begrüßung')

  // Removing it reaches the server too.
  await page.getByRole('button', { name: 'Remove attachment: agenda.txt' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => Boolean((await serverEvent(title))?.['links']), { timeout: 15_000 })
    .toBe(false)

  await chip().first().click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(chip()).toHaveCount(0, { timeout: 10_000 })
})

test('a file from Files is attached by reference and opens from the event', async ({ page }) => {
  const title = `FromFiles-${Date.now() % 100000}`
  const name = `plan-${Date.now() % 100000}.txt`
  const chip = () =>
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) })

  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from('Grundriss'),
  })
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 15_000 })

  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'next' }).click()
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(20))
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('button', { name: 'From Files' }).click()
  await page.getByRole('dialog', { name: 'Choose a file' }).getByRole('button', { name }).click()
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  // A reference: a blob id, optionally with a download URL on older servers.
  await expect
    .poll(
      async () => {
        const e = await serverEvent(title)
        const links = Object.values((e?.['links'] ?? {}) as Record<string, Record<string, string>>)
        return links.map((l) => [l['title'], Boolean(l['blobId'])])
      },
      { timeout: 15_000 },
    )
    .toEqual([[name, true]])

  await chip().first().click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name, exact: true }).click()
  expect(readFileSync(await (await download).path(), 'utf8')).toBe('Grundriss')

  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(chip()).toHaveCount(0, { timeout: 10_000 })

  await page.getByRole('link', { name: 'Files' }).first().click()
  await page.getByRole('checkbox', { name: `Select ${name}` }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0, { timeout: 15_000 })
})

test('create, rename and delete a calendar from the sidebar', async ({ page }) => {
  const name = `Cal-${Date.now() % 100000}`
  const renamed = `${name}-renamed`
  const title = `InCal-${Date.now() % 100000}`
  const sidebar = page.getByTestId('calendar-sidebar')

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  await page.getByRole('button', { name: 'New calendar' }).click()
  const dialog = page.getByRole('dialog', { name: 'New calendar' })
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
  // The swatch is the visible part of a label around a visually hidden radio.
  await dialog.locator('label:has(input[value="#0e9488"])').click()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(sidebar.getByText(name, { exact: true })).toBeVisible({ timeout: 15_000 })
  expect(await serverCalendar(name)).toMatchObject({ color: '#0e9488' })

  // An event filed into it, so that deleting the calendar has something to ask about.
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByRole('combobox', { name: 'Calendar' }).selectOption({ label: name })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => (await serverEvent(title))?.['title'], { timeout: 15_000 })
    .toBe(title)

  await sidebar.getByRole('button', { name: `Edit calendar: ${name}` }).click({ force: true })
  const edit = page.getByRole('dialog', { name: 'Edit calendar' })
  await edit.getByRole('textbox', { name: 'Name' }).fill(renamed)
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(sidebar.getByText(renamed, { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => Boolean(await serverCalendar(renamed))).toBe(true)

  // Not empty: the server refuses, and the person is asked before the events go too.
  await sidebar.getByRole('button', { name: `Edit calendar: ${renamed}` }).click({ force: true })
  await page
    .getByRole('dialog', { name: 'Edit calendar' })
    .getByRole('button', { name: 'Delete calendar' })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete calendar' })
    .getByRole('button', { name: 'Delete calendar' })
    .click()
  const second = page.getByRole('dialog', { name: 'Delete calendar' })
  await expect(second).toContainText('still has events')
  await second.getByRole('button', { name: 'Delete calendar' }).click()

  await expect(sidebar.getByText(renamed, { exact: true })).toHaveCount(0, { timeout: 15_000 })
  expect(await serverCalendar(renamed)).toBeUndefined()
  expect(await serverEvent(title)).toBeUndefined()
})

test('the default calendar cannot be deleted', async ({ page }) => {
  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  const sidebar = page.getByTestId('calendar-sidebar')
  await sidebar
    .getByRole('button', { name: /^Edit calendar: / })
    .first()
    .click({ force: true })
  const edit = page.getByRole('dialog', { name: 'Edit calendar' })
  await expect(edit.getByRole('button', { name: 'Delete calendar' })).toBeDisabled()
  await expect(edit.getByText('default calendar cannot be deleted')).toBeVisible()
})

test('a custom recurrence (every 2 days, 3 times) shows exactly three occurrences', async ({
  page,
}) => {
  const title = `Every2-${Date.now() % 100000}`
  const chips = () =>
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) })

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'next' }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  // Days 1-7 of next month: every second day, three times, stays inside it.
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(7))
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('combobox', { name: 'Repeat' }).selectOption('daily')
  await page.getByLabel('Every', { exact: true }).fill('2')
  await page.getByRole('combobox', { name: 'Ends' }).selectOption('count')
  await page.getByLabel('times', { exact: true }).fill('3')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(chips()).toHaveCount(3, { timeout: 10_000 })

  // The controls read back what was written.
  await chips().first().click()
  await expect(page.getByLabel('Every', { exact: true })).toHaveValue('2')
  await expect(page.getByLabel('times', { exact: true })).toHaveValue('3')

  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'All events' }).click()
  await expect(chips()).toHaveCount(0, { timeout: 10_000 })
})

test('create a single and a weekly recurring event in the month view', async ({ page }) => {
  const title = `Standup-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  // Random future days keep the target cells under the 3-chip display cap.
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(20))
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'next' }).click()
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(title) })
      .first(),
  ).toBeVisible({
    timeout: 10_000,
  })

  // Weekly recurring event shows up more than once in the grid.
  const weekly = `${title}-weekly`
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(weekly)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(7))
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('combobox', { name: 'Repeat' }).selectOption('weekly')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(
      async () =>
        page
          .locator('[data-testid="calendar-grid"]')
          .getByRole('button', { name: new RegExp(weekly) })
          .count(),
      {
        timeout: 10_000,
      },
    )
    .toBeGreaterThan(1)

  // Clean up so repeated runs don't fill the day cells past the chip cap. The
  // weekly one is a series, so deleting it asks how far that reaches.
  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'All events' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(weekly) }),
  ).toHaveCount(0, {
    timeout: 10_000,
  })

  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) }),
  ).toHaveCount(0, {
    timeout: 10_000,
  })
})

test('week view: click a time slot creates an event, editing opens the same event', async ({
  page,
}) => {
  const title = `Slot-${Date.now() % 100000}`
  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'Week', exact: true }).click()

  // Click the 3 AM slot of today's column — well away from the 10:00 default
  // that "New event" and other tests use, so a leftover event there (from a
  // previous run that didn't clean up) can't visually cover this empty slot
  // (event chips are absolutely positioned and paint over the plain slot
  // divs beneath them). dayKey uses local date parts, same as the app —
  // not toISOString, which is UTC and can disagree.
  const now = new Date()
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  await page.getByTestId(`slot-${todayKey}-3`).click()

  await expect(page.getByRole('heading', { name: 'New event' })).toBeVisible()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  const chip = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(chip).toBeVisible({ timeout: 10_000 })
  await chip.click()
  await expect(page.getByPlaceholder('Title')).toHaveValue(title)
  // Accidental taps on the dimmed calendar must not discard an in-progress edit.
  await page.mouse.click(4, 4)
  await expect(page.getByPlaceholder('Title')).toHaveValue(title)

  // Clean up.
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(page.getByText('Event deleted')).toBeVisible()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) }),
  ).toHaveCount(0, {
    timeout: 10_000,
  })
})

test('day view shows the same event as week/month, and calendar visibility toggle hides it', async ({
  page,
}) => {
  const title = `DayView-${Date.now() % 100000}`
  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  // Switch to Day view first so the created event doesn't have to compete
  // with whatever else is on today's month-grid cell (3-chip display cap).
  await page.getByRole('button', { name: 'Day', exact: true }).click()
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(title) })
      .first(),
  ).toBeVisible({
    timeout: 10_000,
  })

  // Hide the (only/default) calendar via the sidebar checkbox -> event disappears.
  const firstCalendar = page.locator('aside label').first()
  await firstCalendar.click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) }),
  ).toHaveCount(0)
  await firstCalendar.click() // restore for other tests
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(title) })
      .first(),
  ).toBeVisible()

  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) }),
  ).toHaveCount(0, {
    timeout: 10_000,
  })
})

test('edit and delete an event', async ({ page }) => {
  const title = `Edit-${Date.now() % 100000}`
  // Random day next month — keeps the target day cell under the 3-chip cap.
  const dateValue = randomNextMonthDate(20)

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(dateValue)
  await page.getByLabel('Start', { exact: true }).fill('09:30')
  await page.getByLabel('End', { exact: true }).fill('11:15')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'next' }).click()

  const chip = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(chip).toBeVisible({ timeout: 10_000 })
  await chip.click()
  await expect(page.getByLabel('Start', { exact: true })).toHaveValue('09:30')
  await expect(page.getByLabel('End', { exact: true })).toHaveValue('11:15')
  await page.getByPlaceholder('Title').fill(`${title}-2`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(`${title}-2`) })
      .first(),
  ).toBeVisible({
    timeout: 10_000,
  })

  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(`${title}-2`) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(page.getByText('Event deleted')).toBeVisible()
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(`${title}-2`) }),
  ).toHaveCount(0)
})

test('invite the other account, accept there, and see the reply on the organizer side', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000)
  const title = `Invite-${Date.now() % 100000}`
  // A random day next month keeps both accounts' month cells under the
  // 3-chip display cap when runs pile up.
  const day = randomNextMonthDate(20)

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(day)
  // Typing the full address avoids depending on contact autocomplete here.
  await page.getByLabel('Add attendee…').fill('bob@localhost')
  await page.getByLabel('Add attendee…').press('Enter')
  // The organizer is pinned in alongside the first attendee — without a
  // participant carrying the owner role Stalwart sends no invitation at all.
  // exact: the sidebar's "Stalwart Calendar (alice@localhost)" matches too.
  await expect(page.getByText('alice@localhost', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save and invite' }).click()

  await page.getByRole('button', { name: 'next' }).click()
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(title) })
      .first(),
  ).toBeVisible({
    timeout: 10_000,
  })

  // Bob receives the invitation as a real event, not just an iMIP mail.
  const bobCtx = await browser.newContext()
  const bobPage = await bobCtx.newPage()
  await bobPage.goto('/mail')
  await bobPage.getByPlaceholder('you@example.com').fill('bob@localhost')
  await bobPage.getByRole('textbox', { name: 'Password' }).fill('korrekt-pferd-batterie-bob')
  await bobPage.getByRole('button', { name: 'Connect' }).click()
  await expect(bobPage.getByRole('link', { name: /^Inbox( \d+)?$/ })).toBeVisible({
    timeout: 15_000,
  })
  // The iMIP mail itself carries the event as a text/calendar part, and the
  // reading pane offers it for a calendar — here it is already filed, because
  // the invitation was addressed to this account.
  const inviteMail = bobPage.getByText(new RegExp(`Invitation: ${title}`)).first()
  await expect(inviteMail).toBeVisible({ timeout: 30_000 })
  await inviteMail.click()
  await expect(bobPage.getByRole('heading', { name: 'Event in this message' })).toBeVisible({
    timeout: 15_000,
  })

  await bobPage.getByRole('link', { name: 'Calendar' }).first().click()
  await bobPage.getByRole('button', { name: 'next' }).click()

  const bobChip = bobPage
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(bobChip).toBeVisible({ timeout: 30_000 })
  await bobChip.click()
  // Bob is an attendee, so he gets the RSVP view rather than the editor.
  await expect(bobPage.getByRole('heading', { name: 'Invitation' })).toBeVisible()
  await bobPage.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(bobPage.getByText('Reply sent')).toBeVisible()

  // The iTIP reply travels by mail, so give it a moment to land.
  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
    .click()
  await expect
    .poll(
      async () => {
        await page.getByRole('button', { name: 'Cancel' }).click()
        await page
          .locator('[data-testid="calendar-grid"]')
          .getByRole('button', { name: new RegExp(title) })
          .first()
          .click()
        return page.getByText('Accepted').count()
      },
      { timeout: 45_000, intervals: [3_000] },
    )
    .toBeGreaterThan(0)

  // The same reply also shows up as an update: who accepted what. Dismissing
  // it reaches the server, and it does not come back.
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: /^Updates/ }).click()
  const updates = page.getByRole('dialog', { name: 'Updates' })
  await expect(updates.getByText(new RegExp(`accepted “${title}”`))).toBeVisible({
    timeout: 30_000,
  })
  await updates.getByRole('button', { name: new RegExp(`^Dismiss: .*accepted “${title}”`) }).click()
  await expect(updates.getByText(new RegExp(`accepted “${title}”`))).toHaveCount(0, {
    timeout: 10_000,
  })
  await updates.getByRole('button', { name: 'Close' }).click()
  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
    .click()

  // Clean up on both sides (deleting sends bob a cancellation).
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(title) }),
  ).toHaveCount(0, {
    timeout: 10_000,
  })
  await bobCtx.close()
})

test('birthdays are a calendar of their own, and can be switched off', async ({ page }) => {
  /*
   * They belong to no collection on the server, so they used to be the one
   * thing in the calendar nobody could turn off. The sidebar row is offered
   * only when there is a birthday to show.
   */
  const surname = `Vcal${Date.now() % 100000}`
  const now = new Date()
  const day = Math.min(28, Math.max(1, now.getDate() + 2))
  const iso = `1985-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Geburtstag')
  await page.getByLabel('Last name').fill(surname)
  await page.getByLabel('Birthday').fill(iso)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Geburtstag ${surname}` })).toBeVisible()

  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await expect(page.getByText(new RegExp(surname)).first()).toBeVisible({ timeout: 15_000 })

  const row = page.locator('aside label').filter({ hasText: 'Birthdays' })
  await row.click()
  await expect(page.getByText(new RegExp(surname))).toHaveCount(0)

  // Kept across a reload, the way the real calendars' visibility is.
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'Birthdays' })).not.toBeChecked({
    timeout: 15_000,
  })

  await page.locator('aside label').filter({ hasText: 'Birthdays' }).click()
  await expect(page.getByText(new RegExp(surname)).first()).toBeVisible()

  // Clean up, or every run leaves another birthday in the calendar.
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('link', { name: `Geburtstag ${surname}` }).click()
  await page.getByRole('button', { name: 'Delete contact' }).click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
})

/**
 * The Monday of the current week, as the date input spells it. The week grid
 * starts on Monday, so an event placed there always has a column to its right —
 * by default a new event lands on today, and on a Sunday there is nowhere to
 * drag it sideways to.
 */
function mondayThisWeek(): string {
  const d = new Date()
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The day after an ISO date, as the date input spells it. */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Seven days on, as the date input spells it. */
function weekLater(iso: string): string {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + 7)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** An hour later, as the time input spells it. */
function oneHourOn(hhmm: string): string {
  const [h, m] = hhmm.split(':')
  return `${String((Number(h) + 1) % 24).padStart(2, '0')}:${m}`
}

/** Drags from the middle of a block by the given pixels. */
async function dragBy(page: Page, block: ReturnType<Page['locator']>, dx: number, dy: number) {
  const box = (await block.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  // Several steps: one jump would clear the threshold and the move in a single
  // event, which is not how a hand does it.
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(
      box.x + box.width / 2 + (dx * i) / 6,
      box.y + box.height / 2 + (dy * i) / 6,
    )
  }
  await page.mouse.up()
}

async function dayColumnWidth(page: Page, date: string) {
  const slot = page.getByTestId(`slot-${date}-10`)
  const box = await slot.boundingBox()
  if (!box) throw new Error(`Missing week-grid slot on ${date}`)
  return box.width
}

test('drag an event to another time and day, then resize it', async ({ page }) => {
  test.setTimeout(120_000)
  const title = `Drag-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'Week', exact: true }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(mondayThisWeek())
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  const block = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(block).toBeVisible({ timeout: 15_000 })
  await block.click()
  const startedOn = await page.getByLabel('Date', { exact: true }).inputValue()
  const startedAt = await page.getByLabel('Start', { exact: true }).inputValue()
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Overlaps narrow the event block, not the day column.
  await dragBy(page, block, await dayColumnWidth(page, startedOn), 48)
  await expect
    .poll(async () => (await serverEvent(title))?.['start'])
    .toBe(`${nextDay(startedOn)}T${oneHourOn(startedAt)}:00`)

  // Survives a reload: it went to the server, not just to the screen.
  await page.reload()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  const reloaded = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(reloaded).toBeVisible({ timeout: 20_000 })
  await reloaded.click()
  expect(await page.getByLabel('Date', { exact: true }).inputValue()).toBe(nextDay(startedOn))
  expect(await page.getByLabel('Start', { exact: true }).inputValue()).toBe(oneHourOn(startedAt))
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Resize from the bottom edge: an hour longer, same start.
  const box = (await reloaded.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 2)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 2 + (48 * i) / 6)
  }
  await page.mouse.up()
  // Loosely: the block under the pointer is drawn at hover scale, a percent
  // taller than what is stored.
  await expect
    .poll(async () => {
      const resized = await reloaded.boundingBox()
      return resized
        ? Math.max(Math.abs(resized.height - box.height - 48), Math.abs(resized.y - box.y))
        : Number.POSITIVE_INFINITY
    })
    .toBeLessThan(3)

  await reloaded.click()
  await expect(page.getByLabel('Start', { exact: true })).toHaveValue(oneHourOn(startedAt))
  await page.getByRole('button', { name: 'Delete event' }).click()
})

test('a birthday stays put', async ({ page }) => {
  test.setTimeout(120_000)
  const surname = `Bday${Date.now() % 100000}`

  await login(page)

  // A contact with a birthday inside the week on screen.
  const now = new Date()
  const iso = `1985-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    Math.min(28, now.getDate()),
  ).padStart(2, '0')}`
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Geburtstag')
  await page.getByLabel('Last name').fill(surname)
  await page.getByLabel('Birthday').fill(iso)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Geburtstag ${surname}` })).toBeVisible()

  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'Week', exact: true }).click()

  // Nothing on any server holds it, so there is nowhere for a move to go.
  const birthday = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(surname) })
    .first()
  await expect(birthday).toBeVisible({ timeout: 15_000 })
  const bdayBefore = (await birthday.boundingBox())!
  await dragBy(page, birthday, 0, 96)
  await page.waitForTimeout(1200)
  const bdayAfter = (await birthday.boundingBox())!
  expect(Math.abs(bdayAfter.y - bdayBefore.y)).toBeLessThan(3)

  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('link', { name: `Geburtstag ${surname}` }).click()
  await page.getByRole('button', { name: 'Delete contact' }).click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
})

test('move one occurrence of a series and leave the rest where they were', async ({ page }) => {
  test.setTimeout(120_000)
  const weekly = `Once-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'Week', exact: true }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(weekly)
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('combobox', { name: 'Repeat' }).selectOption('weekly')
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  const block = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
  await expect(block).toBeVisible({ timeout: 15_000 })
  await block.click()
  const startedAt = await page.getByLabel('Start', { exact: true }).inputValue()
  await page.getByRole('button', { name: 'Cancel' }).click()

  // An hour down, and then the question that only a series raises.
  await dragBy(page, block, 0, 48)
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'This event' }).click()
  await page.waitForTimeout(1500)

  // Reloaded, so this is what the server kept rather than what the screen did.
  await page.reload()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  const moved = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
  await expect(moved).toBeVisible({ timeout: 20_000 })
  await moved.click()
  expect(await page.getByLabel('Start', { exact: true }).inputValue()).toBe(oneHourOn(startedAt))
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Next week's occurrence is the point of the exercise: it did not move.
  await page.getByRole('button', { name: 'next' }).click()
  const untouched = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
  await expect(untouched).toBeVisible({ timeout: 10_000 })
  await untouched.click()
  expect(await page.getByLabel('Start', { exact: true }).inputValue()).toBe(startedAt)
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Delete that one occurrence only: the following week keeps its own.
  await untouched.click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'This event' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(weekly) }),
  ).toHaveCount(0, {
    timeout: 15_000,
  })
  await page.getByRole('button', { name: 'next' }).click()
  await expect(
    page
      .locator('[data-testid="calendar-grid"]')
      .getByRole('button', { name: new RegExp(weekly) })
      .first(),
  ).toBeVisible({
    timeout: 10_000,
  })

  // And the series, which takes the moved occurrence with it.
  await page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
    .click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'All events' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(weekly) }),
  ).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('drag a whole series onto another weekday', async ({ page }) => {
  test.setTimeout(120_000)
  const weekly = `Series-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'Week', exact: true }).click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(weekly)
  await page.getByLabel('Date', { exact: true }).fill(mondayThisWeek())
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('combobox', { name: 'Repeat' }).selectOption('weekly')
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  const block = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
  await expect(block).toBeVisible({ timeout: 15_000 })
  await block.click()
  const startedOn = await page.getByLabel('Date', { exact: true }).inputValue()
  await page.getByRole('button', { name: 'Cancel' }).click()

  // One column to the right, for every occurrence. The rule names the weekday
  // it repeats on, so "all events" has to rewrite that too — otherwise the
  // series goes on producing the old day and the drag appears to do nothing.
  await dragBy(page, block, await dayColumnWidth(page, startedOn), 0)
  await page.getByRole('dialog').getByRole('button', { name: 'All events' }).click()
  await expect
    .poll(async () => String((await serverEvent(weekly))?.['start']))
    .toMatch(new RegExp(`^${nextDay(startedOn)}T`))

  await page.reload()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await page.getByRole('button', { name: 'next' }).click()
  const nextWeek = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(weekly) })
    .first()
  await expect(nextWeek).toBeVisible({ timeout: 20_000 })
  await nextWeek.click()
  expect(await page.getByLabel('Date', { exact: true }).inputValue()).toBe(
    nextDay(weekLater(startedOn)),
  )
  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'All events' }).click()
  await expect(
    page.locator('[data-testid="calendar-grid"]').getByRole('button', { name: new RegExp(weekly) }),
  ).toHaveCount(0, {
    timeout: 15_000,
  })
})

/** The days of the month grid an event is drawn over, as ISO dates. */
async function daysOf(item: Locator): Promise<string[]> {
  return item.evaluate((el) => {
    const { left, right } = el.getBoundingClientRect()
    const days = el
      .closest('[data-testid="month-week"]')!
      .querySelectorAll('[data-testid^="month-day-"]')
    return [...days]
      .filter((day) => {
        const box = day.getBoundingClientRect()
        const middle = box.left + box.width / 2
        return left <= middle && middle <= right
      })
      .map((day) => day.getAttribute('data-testid')!.slice('month-day-'.length))
  })
}

/** Drop an event on a day of the month grid, on the free space under its events. */
async function dropOnDay(page: Page, item: Locator, iso: string, sourceX?: number) {
  const target = page.getByTestId(`month-day-${iso}`)
  const { width, height } = (await target.boundingBox())!
  await item.dragTo(target, {
    ...(sourceX === undefined ? {} : { sourcePosition: { x: sourceX, y: 8 } }),
    targetPosition: { x: width / 2, y: height - 4 },
  })
}

test('drag an event to another day in the month grid, then undo', async ({ page }) => {
  test.setTimeout(120_000)
  const title = `Month-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  // Pick two days with room for an event: the month grid shows at most three
  // per day, including birthdays and events left by preceding tests.
  const now = new Date()
  const isoFor = (day: number) =>
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  await expect(page.getByTestId(/^month-day-/)).toHaveCount(42)
  const shown = await Promise.all(
    (await page.getByTestId('month-week').getByRole('button').all()).map(daysOf),
  )
  const countOn = (day: number) => shown.filter((days) => days.includes(isoFor(day))).length
  let day = 8
  while (day <= 20 && (countOn(day) >= 3 || countOn(day + 2) >= 3)) day++
  expect(day, 'two month cells with room for a new event').toBeLessThanOrEqual(20)
  const iso = isoFor(day)
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(iso)
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  const chip = page.getByTestId('month-week').getByRole('button', { name: new RegExp(title) })
  await expect(chip).toBeVisible({ timeout: 15_000 })
  await dropOnDay(page, chip, isoFor(day + 2))
  await expect.poll(() => daysOf(chip)).toEqual([isoFor(day + 2)])
  await chip.click()
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue(isoFor(day + 2))
  await page.getByRole('button', { name: 'Cancel' }).click()

  // Undo puts it back.
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => daysOf(chip)).toEqual([iso])
  await chip.click()
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue(iso)

  await page.getByRole('button', { name: 'Delete event' }).click()
})

test('an event over several days is shown on each of them, and moves as a whole', async ({
  page,
}) => {
  test.setTimeout(60_000)
  const title = `Trip-${Date.now() % 100000}`
  // The first Monday of next month, so the whole trip stays in one week row.
  const monday = new Date()
  monday.setMonth(monday.getMonth() + 1, 1)
  monday.setDate(1 + ((8 - monday.getDay()) % 7))
  const isoFor = (days: number) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + days)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('All day').check()
  await page.getByLabel('Date', { exact: true }).fill(isoFor(0))
  // The dialog's end of an all-day event is the day after its last.
  await page.getByLabel('End date').fill(isoFor(3))
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  const bar = page.getByTestId('month-week').getByRole('button', { name: title })
  await expect(bar).toBeVisible({ timeout: 15_000 })
  expect(await daysOf(bar)).toEqual([isoFor(0), isoFor(1), isoFor(2)])

  // Picked up by its last day and let go two days on: all of it moves by two.
  const { width } = (await bar.boundingBox())!
  await dropOnDay(page, bar, isoFor(4), width - 10)
  await expect.poll(() => daysOf(bar)).toEqual([isoFor(2), isoFor(3), isoFor(4)])
  await expect
    .poll(async () => {
      const event = await serverEvent(title)
      return [event?.['start'], event?.['duration']]
    })
    .toEqual([`${isoFor(2)}T00:00:00`, 'P3D'])

  // The phone's agenda lists it under each of its days.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByTestId('calendar-grid').getByRole('button', { name: title })).toHaveCount(
    3,
  )

  await page.getByRole('button', { name: title }).first().click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await expect.poll(() => serverEvent(title)).toBeUndefined()
})

test('the sidebar search narrows the upcoming list, and clicking a hit jumps the grid to it', async ({
  page,
}) => {
  const title = `CalSearch-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(randomNextMonthDate(20))
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  // The upcoming list looks ahead regardless of the grid's own month, so the
  // new event shows there without navigating the grid at all. Scoped to the
  // sidebar: the created date can fall inside the grid's own visible month
  // too, and its chip there matches the same name. Found through the search
  // box, because the list stops at eight rows and events other specs have left
  // behind can fill them before this one's date comes up.
  const search = page.getByPlaceholder('Search upcoming events')
  const hit = page
    .locator('[data-testid="calendar-sidebar"]')
    .getByRole('button', { name: new RegExp(title) })
  await search.fill(title)
  await expect(hit).toBeVisible({ timeout: 10_000 })

  await search.fill('nothing-matches-this')
  await expect(hit).toHaveCount(0)
  await expect(page.getByText('No matches')).toBeVisible()

  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(search).toHaveValue('')
  await search.fill(title)
  await expect(hit).toBeVisible()

  await hit.click()
  const chip = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(chip).toBeVisible({ timeout: 10_000 })

  await chip.click()
  await page.getByRole('button', { name: 'Delete event' }).click()
})

test('the sidebar can be resized, and the width survives a reload', async ({ page }) => {
  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  const sidebar = page.locator('[data-testid="calendar-sidebar"]')
  const handle = page.getByRole('separator', { name: 'Calendar list width' })
  await expect(handle).toBeVisible()

  const before = (await sidebar.boundingBox())!
  const grip = (await handle.boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + 80, grip.y + grip.height / 2, { steps: 10 })
  await page.mouse.up()

  const after = (await sidebar.boundingBox())!
  expect(after.width).toBeGreaterThan(before.width + 40)

  await page.reload()
  await expect(page.getByRole('link', { name: 'Calendar' }).first()).toBeVisible()
  const reloaded = (await sidebar.boundingBox())!
  expect(Math.abs(reloaded.width - after.width)).toBeLessThan(4)

  // Shared with every other app's panel, so leave it as it was found.
  await handle.dblclick()
})

test('a reminder is stored on the event, survives a reload, and is shown when it falls due', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const title = `Reminder-${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Calendar' }).first().click()

  /*
   * Starting in a few minutes with the reminder set to five before, so the
   * alert is already due the moment the event exists. Headless Chromium
   * refuses the notification permission, so the page must fall back to telling
   * the person in the page itself.
   */
  const soon = new Date(Date.now() + 3 * 60_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}`
  const time = `${pad(soon.getHours())}:${pad(soon.getMinutes())}`

  await page.getByRole('button', { name: 'New event' }).click()
  await page.getByPlaceholder('Title').fill(title)
  await page.getByLabel('Date', { exact: true }).fill(date)
  await page.getByLabel('Start', { exact: true }).fill(time)
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('combobox', { name: 'Reminder' }).selectOption({ label: '5 minutes before' })
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(page.getByRole('status')).toContainText(`${title} — in `, { timeout: 20_000 })

  // A fresh load reads it back from the local copy; that the server keeps it
  // is the provider test's business (and was checked against Stalwart by hand).
  await page.reload()
  // The week view rather than the month: a day cell there stops at three chips,
  // and leftovers from other specs today would hide this one.
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  const chip = page
    .locator('[data-testid="calendar-grid"]')
    .getByRole('button', { name: new RegExp(title) })
    .first()
  await expect(chip).toBeVisible({ timeout: 20_000 })
  await chip.click()
  await expect(page.getByRole('combobox', { name: 'Reminder' })).toHaveValue('5')

  // Changing it to none clears it on the server too.
  await page.getByRole('combobox', { name: 'Reminder' }).selectOption('none')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForTimeout(1500)
  await page.reload()
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await expect(chip).toBeVisible({ timeout: 20_000 })
  await chip.click()
  await page.getByRole('button', { name: 'More details' }).click()
  await expect(page.getByRole('combobox', { name: 'Reminder' })).toHaveValue('none')

  await page.getByRole('button', { name: 'Delete event' }).click()
})

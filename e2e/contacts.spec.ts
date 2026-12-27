import { expect, test, type Page } from '@playwright/test'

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

const AUTH =
  'Basic ' + Buffer.from('alice@localhost:korrekt-pferd-batterie-alice').toString('base64')

/** Method calls on the contacts against the server itself, bypassing mel. */
async function onServer(calls: Array<[string, object]>) {
  const session = await (
    await fetch('http://localhost:8080/.well-known/jmap', { headers: { Authorization: AUTH } })
  ).json()
  const accountId = Object.keys(session.accounts)[0]!
  const response = await fetch(session.apiUrl as string, {
    method: 'POST',
    headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:contacts'],
      methodCalls: calls.map(([name, args], i) => [name, { accountId, ...args }, `c${i}`]),
    }),
  })
  return ((await response.json()).methodResponses as Array<[string, any, string]>).map((r) => r[1])
}

async function contactsOnServer(filter: Record<string, string> = {}) {
  const [, got] = await onServer([
    ['ContactCard/query', { filter }],
    [
      'ContactCard/get',
      {
        '#ids': { resultOf: 'c0', name: 'ContactCard/query', path: '/ids' },
        properties: ['name'],
      },
    ],
  ])
  return (
    got.list as Array<{ name?: { full?: string; components?: Array<{ value: string }> } }>
  ).map((c) => c.name?.full || (c.name?.components ?? []).map((part) => part.value).join(' '))
}

/*
 * A delete only queues a `contact.destroy`, and the test ending right after
 * closes the context with its IndexedDB and the queued action — so the card
 * stayed on the server whenever the flush lost that race, and cards piled up
 * over a run until the virtualized list stopped rendering late rows (#151).
 * Watching the outbox is no better: the action is queued a moment after the
 * click, so a first look can find it empty. The server is what has to agree.
 */
async function expectGoneFromServer(names: string[]) {
  await expect
    .poll(async () => (await contactsOnServer()).filter((n) => names.includes(n)), {
      timeout: 20_000,
      message: `${names.join(', ')} deleted on the server`,
    })
    .toEqual([])
}

/** Have the server too busy to write contacts, until the function returned is called. */
async function refuseWrites(page: Page) {
  let busy = true
  await page.route('http://localhost:8080/jmap/', (route) =>
    busy && route.request().postData()?.includes('ContactCard/set')
      ? route.fulfill({ status: 503, body: '{}' })
      : route.continue(),
  )
  return () => {
    busy = false
  }
}

async function deleteOpenContact(page: Page) {
  const name = (await page.getByRole('heading', { level: 1 }).textContent()) ?? ''
  await page.getByRole('button', { name: 'Delete contact' }).click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await expectGoneFromServer([name])
}

test('create a contact, see details, use it in compose autocomplete', async ({ page }) => {
  const surname = `Testling${Date.now() % 100000}`
  const email = `erika.${surname.toLowerCase()}@example.org`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()

  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page.locator('input[type="email"]').first().fill(email)
  await page.getByRole('button', { name: 'Save' }).click()

  // Detail view shows the new contact.
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  await expect(page.getByRole('article').getByText(email)).toBeVisible()

  // Autocomplete in compose finds it.
  await page.getByRole('link', { name: 'Mail' }).first().click()
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByPlaceholder('To', { exact: true }).fill('erika')
  await expect(page.getByRole('button', { name: new RegExp(email) })).toBeVisible({
    timeout: 5000,
  })
  await page.getByRole('button', { name: new RegExp(email) }).click()
  await expect(page.getByPlaceholder('To', { exact: true })).toHaveValue(`${email}, `)

  // Clean up — otherwise every run leaves another contact behind, and
  // suggestRecipients caps at 8 results, so old ones eventually crowd out
  // the one this test just created and looks for.
  await page.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.setViewportSize({ width: 320, height: 800 })
  const listScroller = page.locator('[data-testid="virtuoso-scroller"]')
  await expect(listScroller).toBeVisible()
  expect(await listScroller.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
    await listScroller.evaluate((element) => element.clientWidth),
  )
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await expect(page.getByRole('link', { name: 'Back', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL(/\/contacts$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/contacts$/)
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await page.getByRole('button', { name: 'More contact actions' }).click()
  await page
    .getByRole('menu', { name: 'More contact actions' })
    .getByRole('menuitem', { name: 'Delete contact' })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toHaveCount(0)
  await expectGoneFromServer([`Erika ${surname}`])
})

test('contact "send email" opens compose prefilled', async ({ page }) => {
  const surname = `SendMailTest${Date.now() % 100000}`
  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page
    .locator('input[type="email"]')
    .first()
    .fill(`erika.${surname.toLowerCase()}@example.org`)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()

  await page.getByRole('button', { name: 'Send email' }).click()
  await expect(page.getByPlaceholder('To', { exact: true })).not.toHaveValue('')

  // Clean up.
  await page.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await deleteOpenContact(page)
})

test('email, phone and address on a contact are each actionable', async ({ page }) => {
  const surname = `Clickable${Date.now() % 100000}`
  const email = `erika.${surname.toLowerCase()}@example.org`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page.locator('input[type="email"]').first().fill(email)
  // A new card starts without a phone line.
  await page.getByRole('button', { name: 'Add: Phone' }).click()
  await page.locator('input[type="tel"]').first().fill('(030) 12 34-56')
  await page.getByLabel('Address', { exact: true }).fill('Hauptstr. 1, 10115 Berlin')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()

  // The separators that make a number readable are not part of the URI.
  await expect(page.getByRole('link', { name: `Call (030) 12 34-56` })).toHaveAttribute(
    'href',
    'tel:030123456',
  )
  await expect(
    page.getByRole('link', { name: /^Show on map Hauptstr\. 1, 10115 Berlin$/ }),
  ).toHaveAttribute('href', /openstreetmap\.org\/search\?query=Hauptstr/)

  // The address entry composes in mel rather than handing off to a mailto:
  // handler, so the reply stays in the app the contact lives in.
  await page.getByRole('button', { name: `Write to ${email}` }).click()
  await expect(page.getByPlaceholder('To', { exact: true })).toHaveValue(new RegExp(email))

  // Clean up.
  await page.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await deleteOpenContact(page)
})

test('handles, tags, and removing a field the server already stored', async ({ page }) => {
  const surname = `Fields${Date.now() % 100000}`
  const email = `erika.${surname.toLowerCase()}@example.org`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page.locator('input[type="email"]').first().fill(email)
  await page.getByRole('button', { name: 'Add: Online' }).click()
  await page.getByLabel('Service').fill('Mastodon')
  await page.getByLabel('Handle').fill('@erika@chaos.social')
  await page.getByLabel('Tags').fill('friend, ski-club')
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  await expect(page.getByText('@erika@chaos.social')).toBeVisible()
  await expect(page.getByText('ski-club')).toBeVisible()

  /*
   * The clearing case, which is why this runs against a real server: an update
   * is a JMAP patch, so a property mel leaves out is one the server keeps. This
   * used to "save" and leave the address exactly where it was.
   */
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('input[type="email"]').first().fill('')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  await page.reload()
  await expect(page.getByText(email)).toHaveCount(0)

  // Clean up.
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await deleteOpenContact(page)
})

// A 1x1 PNG, so the picker has a real image to decode without a fixture file.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('a contact photo is scaled, stored and shown', async ({ page }) => {
  const surname = `Photo${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page
    .getByLabel('Photo')
    .setInputFiles({ name: 'erika.png', mimeType: 'image/png', buffer: TINY_PNG })

  // The card holds the picture itself, so what is stored must be the scaled
  // JPEG mel made rather than the file that was picked.
  const preview = page.locator('form img')
  await expect(preview).toHaveAttribute('src', /^data:image\/jpeg;base64,/)

  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()

  // Survives a reload, which is what proves it reached the server.
  await page.reload()
  await expect(page.getByRole('article').locator('img')).toHaveAttribute(
    'src',
    /^data:image\/jpeg;base64,/,
  )

  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Remove' }).click()
  const updated = page.waitForResponse(
    (response) =>
      /\/jmap\/?$/.test(response.url()) &&
      response.request().postData()?.includes('ContactCard/set') === true,
  )
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  const contactId = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1) ?? '')
  expect(contactId).not.toBe('')
  const result = await (await updated).json()
  expect(result.methodResponses).toContainEqual([
    'ContactCard/set',
    expect.objectContaining({ updated: expect.objectContaining({ [contactId]: null }) }),
    expect.any(String),
  ])
  await page.reload()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  await expect(page.getByRole('article').locator('img')).toHaveCount(0)

  // Clean up.
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await deleteOpenContact(page)
})

test('a birthday reaches the card and shows up in the calendar', async ({ page }) => {
  const surname = `Bday${Date.now() % 100000}`
  // A date this month, so the calendar opens on it without navigating.
  const now = new Date()
  const day = new Date(now.getFullYear(), now.getMonth(), 15)
  const iso = `1985-${String(day.getMonth() + 1).padStart(2, '0')}-15`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page.getByLabel('Birthday').fill(iso)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  await expect(page.getByRole('article').getByText(/1985/)).toBeVisible()

  /*
   * The point of the field: it is derived into the calendar rather than stored
   * there, so it appears without anything having been written to a calendar.
   */
  await page.getByRole('link', { name: 'Calendar' }).first().click()
  const entry = page
    .getByTestId('calendar-grid')
    .getByRole('button', { name: `Erika ${surname} · Birthday`, exact: true })
  await expect(entry).toBeVisible()

  // It has no event behind it, so it leads back to the card instead of an editor.
  await entry.click()
  await expect(page).toHaveURL(/\/contacts\//)
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()

  // Clean up.
  await deleteOpenContact(page)
})

/*
 * A real PGP key block would be no more informative here than a fake one —
 * nothing in this slice reads the key, it only has to survive the round trip
 * through the server and come back recognizable.
 */
const PGP_KEY = `-----BEGIN PGP PUBLIC KEY BLOCK-----

mDMEZfakeBYJKwYBBAHaRw8BAQdAfakefakefakefakefakefakefakefakefake=
=abcd
-----END PGP PUBLIC KEY BLOCK-----
`

test('a public key on a contact survives the server and comes back out', async ({ page }) => {
  const surname = `Keyed${Date.now() % 100000}`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page
    .locator('input[type="email"]')
    .first()
    .fill(`erika.${surname.toLowerCase()}@example.org`)

  await page.getByRole('button', { name: 'Add: Public keys' }).click()
  // Text that is not a key is refused rather than stored under a heading that
  // promises one.
  await page.getByLabel('Paste the key').fill('my key is on my website')
  await page.getByRole('button', { name: 'Add key', exact: true }).click()
  await expect(page.getByText(/not a public key/)).toBeVisible()

  await page.getByLabel('Paste the key').fill(PGP_KEY)
  await page.getByRole('button', { name: 'Add key', exact: true }).click()
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  await expect(page.getByText('PGP public key')).toBeVisible()

  /*
   * The point of the reload: JSContact cryptoKeys is what the *server* stores,
   * so a key that only ever lived in the local row would pass every unit test
   * and still be gone on the next device.
   */
  await page.reload()
  await expect(page.getByText('PGP public key')).toBeVisible()

  // Saving it hands back exactly the armor that went in.
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download: PGP public key/ }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`Erika-${surname}.asc`)

  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('button', { name: 'Remove key: PGP public key' }).click()
  // Saving enqueues the update. A reload before the server acknowledges it
  // can race the outbox and bring the old key back into the local mirror.
  const updated = page.waitForResponse(
    (response) =>
      /\/jmap\/?$/.test(response.url()) &&
      response.request().postData()?.includes('ContactCard/set') === true,
  )
  await page.getByRole('button', { name: 'Save' }).click()
  const result = await (await updated).json()
  const contactId = new URL(page.url()).pathname.split('/').at(-1)!
  expect(result.methodResponses).toContainEqual([
    'ContactCard/set',
    expect.objectContaining({ updated: expect.objectContaining({ [contactId]: null }) }),
    expect.any(String),
  ])
  await page.reload()
  await expect(page.getByText('PGP public key')).toHaveCount(0)

  await deleteOpenContact(page)
})

test('select several contacts and delete them together', async ({ page }) => {
  const tag = Date.now() % 100000
  const nameA = `BulkAlpha${tag}`
  const nameB = `BulkBeta${tag}`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()

  for (const surname of [nameA, nameB]) {
    await page.getByRole('button', { name: 'New contact' }).click()
    await page.getByLabel('First name').fill('Erika')
    await page.getByLabel('Last name').fill(surname)
    await page
      .locator('input[type="email"]')
      .first()
      .fill(`erika.${surname.toLowerCase()}@example.org`)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()
  }

  // Tick both, and the row toolbar turns into the selection one.
  await page.getByRole('checkbox', { name: `Select Erika ${nameA}` }).click()
  await page.getByRole('checkbox', { name: `Select Erika ${nameB}` }).click()
  await expect(page.getByText('2 selected')).toBeVisible()

  await page
    .getByTestId('selection-toolbar')
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await expect(page.getByRole('link', { name: `Erika ${nameA}` })).toHaveCount(0)
  await expect(page.getByRole('link', { name: `Erika ${nameB}` })).toHaveCount(0)
  await expectGoneFromServer([`Erika ${nameA}`, `Erika ${nameB}`])
})

test('the list panel can be resized, and the width survives a reload', async ({ page }) => {
  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()

  const list = page.locator('section:has(input[placeholder="Search contacts"])')
  const handle = page.getByRole('separator', { name: 'Contact list width' })
  await expect(handle).toBeVisible()

  const before = (await list.boundingBox())!
  const grip = (await handle.boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + 100, grip.y + grip.height / 2, { steps: 10 })
  await page.mouse.up()

  const after = (await list.boundingBox())!
  expect(after.width).toBeGreaterThan(before.width + 60)

  await page.reload()
  await expect(page.getByRole('link', { name: 'Contacts' }).first()).toBeVisible()
  const reloaded = (await list.boundingBox())!
  expect(Math.abs(reloaded.width - after.width)).toBeLessThan(4)

  // Shared with every other app's panel, so leave it as it was found.
  await handle.dblclick()
})

async function createContact(page: Page, given: string, surname: string, email: string) {
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill(given)
  await page.getByLabel('Last name').fill(surname)
  await page.locator('input[type="email"]').first().fill(email)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `${given} ${surname}` })).toBeVisible()
}

/** Delete what is already ticked, then check those rows are gone. */
async function deleteSelected(page: Page, names: string[]) {
  await page
    .getByTestId('selection-toolbar')
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
  for (const name of names) await expect(page.getByRole('link', { name })).toHaveCount(0)
  await expectGoneFromServer(names)
}

async function deleteContactsNamed(page: Page, names: string[]) {
  for (const name of names) await page.getByRole('checkbox', { name: `Select ${name}` }).click()
  await deleteSelected(page, names)
}

test('address books: create one, file a contact into it, rename it, delete it with its contents', async ({
  page,
}) => {
  const tag = Date.now() % 100000
  const book = `Verein ${tag}`
  const surname = `Booked${tag}`
  const sidebar = page.getByTestId('contacts-sidebar')

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()

  await sidebar.getByRole('button', { name: 'New address book' }).click()
  const create = page.getByRole('dialog', { name: 'New address book' })
  await create.getByLabel('Name').fill(book)
  await create.getByRole('button', { name: 'Save' }).click()
  await expect(sidebar.getByRole('button', { name: book, exact: true })).toBeVisible()

  // With two books to choose from, the editor offers the choice.
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('Address book', { exact: true }).selectOption({ label: book })
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: `Erika ${surname}` })).toBeVisible()

  // The book's own view lists it; another contact in the default book is not there.
  await sidebar.getByRole('button', { name: book, exact: true }).click()
  await expect(page.getByRole('link', { name: `Erika ${surname}` })).toBeVisible()
  await sidebar.getByRole('button', { name: 'All contacts' }).click()

  await sidebar.getByRole('button', { name: `Edit: ${book}` }).click()
  const edit = page.getByRole('dialog', { name: 'Edit address book' })
  await edit.getByLabel('Name').fill(`${book} e.V.`)
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(sidebar.getByRole('button', { name: `${book} e.V.`, exact: true })).toBeVisible()

  // Not empty: the server refuses, and mel asks before taking the contact along.
  await sidebar.getByRole('button', { name: `Edit: ${book} e.V.` }).click()
  await page
    .getByRole('dialog', { name: 'Edit address book' })
    .getByRole('button', { name: 'Delete address book' })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete address book' })
    .getByRole('button', { name: 'Delete address book' })
    .click()
  const second = page.getByRole('dialog', { name: 'Delete address book' })
  await expect(second.getByText('still holds contacts')).toBeVisible()
  await second.getByRole('button', { name: 'Delete address book' }).click()

  await expect(sidebar.getByRole('button', { name: `${book} e.V.`, exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: `Erika ${surname}` })).toHaveCount(0)
})

test('groups: create one, add contacts to it, write to all of them, remove one', async ({
  page,
}) => {
  const tag = Date.now() % 100000
  const group = `Chor ${tag}`
  const [a, b] = [`Alto${tag}`, `Bass${tag}`]
  const emails = [a, b].map((n) => `${n.toLowerCase()}@example.org`)
  const sidebar = page.getByTestId('contacts-sidebar')

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await createContact(page, 'Erika', a, emails[0]!)
  await createContact(page, 'Erika', b, emails[1]!)

  await sidebar.getByRole('button', { name: 'New group' }).click()
  const create = page.getByRole('dialog', { name: 'New group' })
  await create.getByLabel('Name').fill(group)
  await create.getByRole('button', { name: 'Save' }).click()
  await expect(sidebar.getByRole('button', { name: group, exact: true })).toBeVisible()

  // The list is virtualized; narrowing it keeps both rows rendered.
  await page.getByPlaceholder('Search contacts').fill(String(tag))
  await page.getByRole('checkbox', { name: `Select Erika ${a}` }).click()
  await page.getByRole('checkbox', { name: `Select Erika ${b}` }).click()
  await page.getByTestId('selection-toolbar').getByRole('button', { name: 'Add to group' }).click()
  await page
    .getByRole('dialog', { name: 'Add to group' })
    .getByRole('button', { name: group })
    .click()
  await expect(page.getByText(`Added to ${group}`)).toBeVisible()

  // The group's view lists exactly its members, and the card names the group.
  await sidebar.getByRole('button', { name: group, exact: true }).click()
  await expect(page.getByRole('link', { name: `Erika ${a}` })).toBeVisible()
  await expect(page.getByRole('link', { name: `Erika ${b}` })).toBeVisible()
  await page.getByRole('link', { name: `Erika ${a}` }).click()
  await expect(page.getByRole('article').getByText(group)).toBeVisible()

  // Picking the group in compose writes every member's address.
  await page.getByRole('link', { name: 'Mail' }).first().click()
  await page.getByRole('button', { name: 'New message' }).click()
  await page.getByPlaceholder('To', { exact: true }).fill(`chor ${tag}`)
  const suggestion = page.getByRole('button', { name: new RegExp(group) })
  await expect(suggestion).toBeVisible({ timeout: 5000 })
  await suggestion.click()
  await expect(page.getByPlaceholder('To', { exact: true })).toHaveValue(`${emails.join(', ')}, `)
  await page.getByRole('button', { name: 'Discard' }).click()

  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await sidebar.getByRole('button', { name: group, exact: true }).click()
  await page.getByRole('checkbox', { name: `Select Erika ${b}` }).click()
  await page
    .getByTestId('selection-toolbar')
    .getByRole('button', { name: 'Remove from group' })
    .click()
  await expect(page.getByRole('link', { name: `Erika ${b}` })).toHaveCount(0)
  await expect(page.getByRole('link', { name: `Erika ${a}` })).toBeVisible()

  // Deleting the group leaves its members alone.
  await sidebar.getByRole('button', { name: `Edit: ${group}` }).click()
  await page
    .getByRole('dialog', { name: 'Edit group' })
    .getByRole('button', { name: 'Delete group' })
    .click()
  await page
    .getByRole('dialog', { name: 'Delete group' })
    .getByRole('button', { name: 'Delete group' })
    .click()
  await expect(sidebar.getByRole('button', { name: group, exact: true })).toHaveCount(0)
  await deleteContactsNamed(page, [`Erika ${a}`, `Erika ${b}`])
})

test('a vCard file comes in, names what it skipped, and goes back out', async ({ page }) => {
  const tag = Date.now() % 100000
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:Importa${tag};Carla;;;`,
    `FN:Carla Importa${tag}`,
    `EMAIL;TYPE=WORK:carla.${tag}@example.org`,
    'CATEGORIES:imported',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:4.0',
    `FN:Ben Importb${tag}`,
    'TEL;TYPE=home:+49 30 1234567',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:4.0',
    'NOTE:nothing to call this one by',
    'END:VCARD',
  ].join('\r\n')

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByRole('button', { name: 'More list actions' }).click()
  await page.getByRole('menuitem', { name: 'Import vCard…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import contacts' })
  await dialog.getByLabel('Choose a .vcf file').setInputFiles({
    name: 'contacts.vcf',
    mimeType: 'text/vcard',
    buffer: Buffer.from(vcf),
  })
  await expect(dialog.getByText('Contacts found: 2')).toBeVisible()
  await expect(dialog.getByText('Card 3')).toBeVisible()
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(dialog.getByText('Contacts imported: 2')).toBeVisible({ timeout: 10_000 })
  await dialog.getByRole('button', { name: 'Close' }).last().click()

  await page.getByPlaceholder('Search contacts').fill(String(tag))
  await page.getByRole('link', { name: `Carla Importa${tag}` }).click()
  await expect(page.getByRole('article').getByText(`carla.${tag}@example.org`)).toBeVisible()
  await expect(page.getByRole('article').getByText('imported')).toBeVisible()

  await page.getByRole('checkbox', { name: `Select Carla Importa${tag}` }).click()
  await page.getByRole('checkbox', { name: `Select Ben Importb${tag}` }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('selection-toolbar').getByRole('button', { name: 'Export' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('All contacts.vcf')
  const exported = await (await download.createReadStream()).toArray()
  const text = Buffer.concat(exported as Buffer[]).toString('utf8')
  expect(text.match(/BEGIN:VCARD/g)).toHaveLength(2)
  expect(text).toContain(`EMAIL;TYPE=work:carla.${tag}@example.org`)
  expect(text).toContain(`FN:Ben Importb${tag}`)

  // Still ticked from the export.
  await deleteSelected(page, [`Carla Importa${tag}`, `Ben Importb${tag}`])
})

test('duplicates are found, merged into one card, and the merge can be undone', async ({
  page,
}) => {
  const tag = Date.now() % 100000
  const surname = `Twin${tag}`
  const email = `twin.${tag}@example.org`

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await createContact(page, 'Erika', surname, email)
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('First name').fill('Erika')
  await page.getByLabel('Last name').fill(surname)
  await page.getByLabel('Company').fill('Duplikat GmbH')
  await page.locator('input[type="email"]').first().fill(email.toUpperCase())
  await page.getByRole('button', { name: 'Save' }).click()
  // Only these two in the list: it is virtualized, so with the shared account's
  // other cards a row sorting late is not rendered and cannot be counted.
  await page.getByPlaceholder('Search contacts').fill(surname)
  await expect(page.getByRole('link', { name: `Erika ${surname}` })).toHaveCount(2)

  const findAndMerge = async () => {
    await page.getByRole('button', { name: 'More list actions' }).click()
    await page.getByRole('menuitem', { name: 'Find duplicates' }).click()
    const dialog = page.getByRole('dialog', { name: 'Possible duplicates' })
    await dialog
      .getByRole('region', { name: `Erika ${surname}` })
      .getByRole('button', { name: 'Merge' })
      .click()
    await expect(dialog.getByRole('region', { name: `Erika ${surname}` })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Close' }).click()
  }

  await findAndMerge()
  await expect(page.getByRole('link', { name: `Erika ${surname}` })).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('link', { name: `Erika ${surname}` })).toHaveCount(2)

  await findAndMerge()
  await expect(page.getByRole('link', { name: `Erika ${surname}` })).toHaveCount(1)
  // The kept card is the fuller one, and it held on to the company.
  await page.getByRole('link', { name: `Erika ${surname}` }).click()
  await expect(page.getByRole('article').getByText('Duplikat GmbH')).toBeVisible()
  // Once the undo window has passed, the server holds one card for the address.
  await expect
    .poll(() => contactsOnServer({ email }).then((names) => names.length), {
      timeout: 30_000,
      message: `cards for ${email}`,
    })
    .toBe(1)
  await deleteContactsNamed(page, [`Erika ${surname}`])
})

test('a deleted contact stays gone when a sync arrives before the delete does', async ({
  page,
}) => {
  const tag = Date.now() % 100000
  const [doomed, other, renamed] = [`Doomed ${tag}`, `Other ${tag}`, `Renamed ${tag}`]
  const [books] = await onServer([['AddressBook/get', { ids: null }]])
  const addressBookIds = { [books.list[0].id]: true }
  const card = (full: string) => ({
    '@type': 'Card',
    version: '1.0',
    kind: 'individual',
    name: { full },
    addressBookIds,
  })
  const [{ created }] = await onServer([
    ['ContactCard/set', { create: { a: card(doomed), b: card(other) } }],
  ])

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  await page.getByPlaceholder('Search contacts').fill(String(tag))
  await page.getByRole('link', { name: doomed }).click()

  // The delete is turned away and waits for its next try.
  const accept = await refuseWrites(page)
  const refused = page.waitForResponse((r) => r.status() === 503)
  await page.getByRole('button', { name: 'Delete contact' }).click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await refused

  // Someone else changes both cards. The other one's new name on screen says
  // that the sync bringing them has been written.
  await onServer([
    [
      'ContactCard/set',
      {
        update: {
          [created.a.id]: { name: { full: `${doomed} again` } },
          [created.b.id]: { name: { full: renamed } },
        },
      },
    ],
  ])
  await expect(page.getByRole('link', { name: renamed })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('link', { name: doomed })).toHaveCount(0)

  accept()
  await expectGoneFromServer([doomed, `${doomed} again`])
  await expect(page.getByRole('link', { name: doomed })).toHaveCount(0)

  await onServer([['ContactCard/set', { destroy: [created.b.id] }]])
})

test('a contact edited or deleted before the server has it arrives that way', async ({ page }) => {
  test.setTimeout(60_000)
  const tag = Date.now() % 100000
  const heading = (surname: string) => page.getByRole('heading', { name: `Erika ${surname}${tag}` })
  const create = async (surname: string) => {
    await page.getByRole('button', { name: 'New contact' }).click()
    await page.getByLabel('First name').fill('Erika')
    await page.getByLabel('Last name').fill(`${surname}${tag}`)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(heading(surname)).toBeVisible()
  }

  await login(page)
  await page.getByRole('link', { name: 'Contacts' }).first().click()
  const accept = await refuseWrites(page)

  await create('Unwanted')
  await page.getByRole('button', { name: 'Delete contact' }).click()
  await page
    .getByRole('dialog', { name: 'Delete contact' })
    .getByRole('button', { name: 'Delete contact' })
    .click()
  await expect(heading('Unwanted')).toHaveCount(0)

  await create('Draft')
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Last name').fill(`Final${tag}`)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(heading('Final')).toBeVisible()

  accept()
  const mine = async () => (await contactsOnServer()).filter((n) => n.includes(String(tag)))
  await expect.poll(mine, { timeout: 25_000 }).toEqual([`Erika Final${tag}`])

  await page.goto('/contacts')
  await page.getByRole('link', { name: `Erika Final${tag}` }).click()
  await deleteOpenContact(page)
})

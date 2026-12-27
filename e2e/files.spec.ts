import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'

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

const row = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/*
 * Mail has a "New folder" button of its own, and it is still on screen for a
 * moment after the Files link is clicked: a click on "New folder" right away
 * could land on mail's and open its dialog, which the route change then tore
 * down. Wait until the file listing's own toolbar is there.
 */
async function openFiles(page: Page) {
  await page.getByRole('link', { name: 'Files' }).first().click()
  await expect(page.getByRole('textbox', { name: 'Search this folder' })).toBeVisible()
}

async function emptyTrash(page: Page) {
  await page.getByRole('link', { name: 'Files' }).first().click()
  await row(page, 'Trash').click()
  await page.getByRole('button', { name: 'Empty Trash' }).click()
  await page
    .getByRole('dialog', { name: 'Empty Trash' })
    .getByRole('button', { name: 'Empty Trash' })
    .click()
  await expect(page.getByText('This folder is empty')).toBeVisible({ timeout: 15_000 })
}

/** Put a folder of `count` files on the server directly; uploading them one by one takes minutes. */
async function seedFolder(name: string, count: number) {
  const auth = `Basic ${Buffer.from('alice@localhost:korrekt-pferd-batterie-alice').toString('base64')}`
  const FILENODE = 'urn:ietf:params:jmap:filenode'
  const session = (await (
    await fetch('http://localhost:8080/jmap/session', { headers: { Authorization: auth } })
  ).json()) as { primaryAccounts: Record<string, string>; uploadUrl: string }
  const accountId = session.primaryAccounts[FILENODE]!
  const { blobId } = (await (
    await fetch(session.uploadUrl.replace('{accountId}', accountId), {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'text/plain' },
      body: 'x',
    })
  ).json()) as { blobId: string }
  const create = async (nodes: Record<string, unknown>) => {
    const res = await fetch('http://localhost:8080/jmap/', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        using: ['urn:ietf:params:jmap:core', FILENODE],
        methodCalls: [['FileNode/set', { accountId, create: nodes }, 'c0']],
      }),
    })
    const { created } = ((await res.json()) as { methodResponses: [[string, SetResult]] })
      .methodResponses[0][1]
    expect(Object.keys(created ?? {})).toHaveLength(Object.keys(nodes).length)
    return created!
  }
  const { dir } = await create({ dir: { '@type': 'Directory', name, parentId: null } })
  for (let from = 0; from < count; from += 400) {
    const numbers = Array.from({ length: Math.min(400, count - from) }, (_, i) => from + i)
    await create(
      Object.fromEntries(
        numbers.map((n) => [
          `f${n}`,
          { '@type': 'File', name: `${n}.txt`, parentId: dir!.id, blobId, mediaType: 'text/plain' },
        ]),
      ),
    )
  }
}

type SetResult = { created?: Record<string, { id: string }> }

test('a folder larger than the server lists at once is shown whole and can be deleted', async ({
  page,
}) => {
  // One past Stalwart's maxObjectsInGet and maxObjectsInSet, both 500.
  const count = 501
  const folder = `many-${Date.now() % 100000}`
  await seedFolder(folder, count)

  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()
  await page.getByRole('button', { name: folder, exact: true }).click({ timeout: 15_000 })
  await expect(page.getByRole('checkbox', { name: /^Select \d+\.txt$/ })).toHaveCount(count)

  await page.getByRole('link', { name: 'Files' }).first().click()
  await page.getByRole('button', { name: `Delete ${folder}`, exact: true }).click()
  await expect(page.getByRole('button', { name: folder, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
  await emptyTrash(page)
})

test('deleting moves to the Trash, undo brings it back, and only emptying is final', async ({
  page,
}) => {
  const name = `bin-${Date.now() % 100000}.txt`
  const upload = async (text: string) => {
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    await expect(row(page, name)).toBeVisible({ timeout: 15_000 })
  }
  const remove = async () => {
    await page.getByRole('button', { name: `Delete ${name}`, exact: true }).click()
    await expect(row(page, name)).toHaveCount(0, { timeout: 15_000 })
  }

  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()
  await upload('first')
  await remove()
  await upload('second')
  // The Trash holds one of this name by now, so this one is numbered there.
  await remove()

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, name)).toBeVisible({ timeout: 15_000 })
  await remove()

  await row(page, 'Trash').click()
  await expect(row(page, name)).toBeVisible()
  await expect(row(page, name.replace('.txt', ' (2).txt'))).toBeVisible()
  await emptyTrash(page)
  await page.reload()
  await expect(page.getByText('This folder is empty')).toBeVisible({ timeout: 15_000 })
})

test('duplicate a folder with its contents, and copy it into another one', async ({ page }) => {
  const tag = Date.now() % 100000
  const [source, target] = [`source-${tag}`, `target-${tag}`]
  const newFolder = async (name: string) => {
    await page.getByRole('button', { name: 'New folder' }).click()
    await page.locator('form').getByRole('textbox').fill(name)
    await page.getByRole('button', { name: 'New folder' }).last().click()
    await expect(row(page, name)).toBeVisible({ timeout: 10_000 })
  }
  const files = page.getByRole('link', { name: 'Files' }).first()
  const holdsTheFile = async () => {
    await row(page, 'inside.txt').click()
    await expect(page.getByText('the content')).toBeVisible({ timeout: 10_000 })
  }

  await login(page)
  await openFiles(page)
  await newFolder(target)
  await newFolder(source)
  await row(page, source).click()
  await expect(page.getByText('This folder is empty')).toBeVisible({ timeout: 15_000 })
  await page.locator('input[type="file"]').setInputFiles({
    name: 'inside.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('the content'),
  })
  await expect(row(page, 'inside.txt')).toBeVisible({ timeout: 15_000 })

  await files.click()
  await page.getByRole('checkbox', { name: `Select ${source}`, exact: true }).click()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await row(page, `${source} (2)`).click({ timeout: 15_000 })
  await holdsTheFile()

  await files.click()
  await page.getByRole('checkbox', { name: `Select ${source}`, exact: true }).click()
  await page.getByRole('button', { name: 'Copy to…' }).click()
  await page.getByRole('dialog', { name: 'Copy to…' }).getByRole('button', { name: target }).click()
  await expect(page.getByText('Copied', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(row(page, source)).toBeVisible()

  // Two folders of the same name by now, told apart by where they are.
  await page.getByRole('checkbox', { name: `Select ${source} (2)`, exact: true }).click()
  await page.getByRole('button', { name: 'Move to…' }).click()
  const targets = page.getByRole('dialog', { name: 'Move to…' })
  await expect(targets.getByRole('button', { name: source, exact: true })).toBeVisible()
  await expect(
    targets.getByRole('button', { name: `${source} ${target}`, exact: true }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Clear selection' }).click()

  await row(page, target).click()
  await expect(row(page, target)).toHaveCount(0)
  await row(page, source).click()
  await holdsTheFile()
})

test('select several items, move them into a folder, then delete them together', async ({
  page,
}) => {
  const box = `box-${Date.now() % 100000}`
  page.on('dialog', (d) => void d.accept())

  await login(page)
  await openFiles(page)

  await page.getByRole('button', { name: 'New folder' }).click()
  await page.locator('form').getByRole('textbox').fill(box)
  await page.getByRole('button', { name: 'New folder' }).last().click()
  await expect(page.getByRole('button', { name: box, exact: true })).toBeVisible({
    timeout: 10_000,
  })

  // Two files at the top level, beside the folder.
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'one.txt', mimeType: 'text/plain', buffer: Buffer.from('1') },
    { name: 'two.txt', mimeType: 'text/plain', buffer: Buffer.from('2') },
  ])
  await expect(page.getByRole('button', { name: 'two.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })

  // Tick both, and the toolbar turns into the selection one.
  await page.getByRole('checkbox', { name: 'Select one.txt' }).click()
  await page.getByRole('checkbox', { name: 'Select two.txt' }).click()
  await expect(page.getByText('2 selected')).toBeVisible()

  await page.getByRole('button', { name: 'Move to…' }).click()
  const picker = page.getByRole('dialog', { name: 'Move to…' })
  await expect(picker).toBeVisible()
  await expect(picker).not.toHaveAttribute('aria-modal')
  await page.mouse.click(0, 0)
  await expect(picker).toHaveCount(0)
  await page.getByRole('button', { name: 'Move to…' }).click()
  // Scoped to the dialog: the row behind it carries the same name.
  await page.getByRole('dialog').getByRole('button', { name: box, exact: true }).click()

  // Gone from the top level, both inside the folder.
  await expect(page.getByRole('button', { name: 'one.txt', exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
  await page.getByRole('button', { name: box, exact: true }).click()
  await expect(page.getByRole('button', { name: 'one.txt', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'two.txt', exact: true })).toBeVisible()

  // Delete both in one go from the selection toolbar.
  await page.getByRole('checkbox', { name: 'Select one.txt' }).click()
  await page.getByRole('checkbox', { name: 'Select two.txt' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('This folder is empty')).toBeVisible({ timeout: 15_000 })

  // Clean up the folder itself.
  await page.getByRole('link', { name: 'Files' }).last().click()
  await page
    .getByRole('listitem')
    .filter({ hasText: box })
    .getByRole('button', { name: /^Delete / })
    .click()
  await expect(page.getByRole('button', { name: box, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('download a folder and a file beside it as one zip', async ({ page }) => {
  const box = `zip-${Date.now() % 100000}`
  page.on('dialog', (d) => void d.accept())

  await login(page)
  await openFiles(page)

  await page.getByRole('button', { name: 'New folder' }).click()
  await page.locator('form').getByRole('textbox').fill(box)
  await page.getByRole('button', { name: 'New folder' }).last().click()
  await page.getByRole('button', { name: box, exact: true }).click()
  // Wait for the folder's own listing: an upload started before the route has
  // moved is an upload into whatever folder is still open, which is the top
  // level — and the file then lands beside the folder rather than inside it.
  await expect(page.getByText('This folder is empty')).toBeVisible({ timeout: 10_000 })
  await page.locator('input[type="file"]').setInputFiles({
    name: 'inside.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('in the folder'),
  })
  await expect(page.getByRole('button', { name: 'inside.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })

  await page.getByRole('link', { name: 'Files' }).last().click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'beside.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('next to it'),
  })
  await expect(page.getByRole('button', { name: 'beside.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })

  // A folder and a file together: the folder has to be walked, and a browser
  // can neither download one nor take two files in a single save.
  await page.getByRole('checkbox', { name: `Select ${box}` }).click()
  await page.getByRole('checkbox', { name: 'Select beside.txt' }).click()
  const started = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  const download = await started

  expect(download.suggestedFilename()).toBe('Files.zip')
  const zip = unzipSync(readFileSync((await download.path())!))
  expect(Object.keys(zip).sort()).toEqual([`${box}/inside.txt`, 'beside.txt'].sort())
  expect(strFromU8(zip[`${box}/inside.txt`]!)).toBe('in the folder')

  await page
    .getByRole('listitem')
    .filter({ hasText: 'beside.txt' })
    .getByRole('button', { name: /^Delete / })
    .click()
  await page
    .getByRole('listitem')
    .filter({ hasText: box })
    .getByRole('button', { name: /^Delete / })
    .click()
  await expect(page.getByRole('button', { name: box, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('a narrow window shows icons, not checkboxes, until selecting is turned on', async ({
  page,
}) => {
  page.on('dialog', (d) => void d.accept())
  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()

  await page.locator('input[type="file"]').setInputFiles({
    name: 'narrow.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  })
  const box = page.getByRole('checkbox', { name: 'Select narrow.txt' })
  await expect(page.getByRole('button', { name: 'narrow.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })

  // Narrow enough that no hover-revealed control may show itself. The checkbox
  // is an overlay on the file icon, so an opaque one here hides the icon and
  // the row looks permanently ticked.
  await page.setViewportSize({ width: 500, height: 800 })
  await expect(box).toHaveCSS('opacity', '0')

  // On a phone the button sits further left than the menu is wide.
  await page.setViewportSize({ width: 375, height: 800 })
  await page.getByRole('button', { name: 'More file actions' }).click()
  const menu = page.getByRole('menu', { name: 'More file actions' })
  expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(0)
  await menu.getByRole('menuitemcheckbox', { name: 'Select' }).click()
  await expect(box).toHaveCSS('opacity', '1')

  await page.setViewportSize({ width: 1280, height: 720 })
  await page
    .getByRole('listitem')
    .filter({ hasText: 'narrow.txt' })
    .getByRole('button', { name: /^Delete / })
    .click()
  await expect(page.getByRole('button', { name: 'narrow.txt', exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('the row stops being draggable while the pointer is on its checkbox', async ({ page }) => {
  /*
   * A draggable element swallows clicks on the controls inside it: pressing
   * the checkbox and moving a pixel starts a drag instead of ticking the row,
   * which made selecting with a mouse all but impossible. Chromium raises no
   * drag events for a synthetic mouse, so the gesture itself cannot be
   * reproduced here — the attribute that fixes it can.
   */
  page.on('dialog', (d) => void d.accept())
  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()

  await page.locator('input[type="file"]').setInputFiles({
    name: 'handle.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  })
  const row = page.getByRole('listitem').filter({ hasText: 'handle.txt' })
  await expect(row).toBeVisible({ timeout: 15_000 })

  await row.getByRole('button', { name: 'handle.txt', exact: true }).hover()
  await expect(row).toHaveAttribute('draggable', 'true')

  await row.getByRole('checkbox', { name: 'Select handle.txt' }).hover()
  await expect(row).toHaveAttribute('draggable', 'false')

  await row.getByRole('button', { name: /^Delete / }).click()
  await expect(page.getByRole('button', { name: 'handle.txt', exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('shift-click takes the whole run between two rows', async ({ page }) => {
  page.on('dialog', (d) => void d.accept())
  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()

  await page.locator('input[type="file"]').setInputFiles([
    { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') },
    { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('b') },
    { name: 'c.txt', mimeType: 'text/plain', buffer: Buffer.from('c') },
  ])
  await expect(page.getByRole('button', { name: 'c.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })

  await page.getByRole('checkbox', { name: 'Select a.txt' }).click()
  await page.getByRole('checkbox', { name: 'Select c.txt' }).click({ modifiers: ['Shift'] })
  await expect(page.getByText('3 selected')).toBeVisible()

  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name: 'b.txt', exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('drag a file onto a folder to move it, and onto the breadcrumb to bring it back', async ({
  page,
}) => {
  const box = `drag-${Date.now() % 100000}`
  page.on('dialog', (d) => void d.accept())

  await login(page)
  await openFiles(page)

  await page.getByRole('button', { name: 'New folder' }).click()
  await page.locator('form').getByRole('textbox').fill(box)
  await page.getByRole('button', { name: 'New folder' }).last().click()
  await expect(page.getByRole('button', { name: box, exact: true })).toBeVisible({
    timeout: 10_000,
  })

  await page.locator('input[type="file"]').setInputFiles({
    name: 'dragged.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('x'),
  })
  await expect(page.getByRole('button', { name: 'dragged.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })

  // Driving the mouse by hand raises no HTML5 drag events in Chromium, so the
  // drag has to go through dragTo (docs/notes/gotchas-testing.md).
  await page
    .getByRole('listitem')
    .filter({ hasText: 'dragged.txt' })
    .dragTo(page.getByRole('listitem').filter({ hasText: box }))
  await expect(page.getByRole('button', { name: 'dragged.txt', exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })

  await page.getByRole('button', { name: box, exact: true }).click()
  await expect(page.getByRole('button', { name: 'dragged.txt', exact: true })).toBeVisible()

  // Back out to the top level by dropping on the root crumb — the listing has
  // no row for a folder above the one being viewed.
  await page
    .getByRole('listitem')
    .filter({ hasText: 'dragged.txt' })
    .dragTo(page.getByRole('link', { name: 'Files' }).last())
  await expect(page.getByText('This folder is empty')).toBeVisible({ timeout: 15_000 })

  await page.getByRole('link', { name: 'Files' }).last().click()
  await expect(page.getByRole('button', { name: 'dragged.txt', exact: true })).toBeVisible({
    timeout: 10_000,
  })

  // Clean up both.
  await page
    .getByRole('listitem')
    .filter({ hasText: 'dragged.txt' })
    .getByRole('button', { name: /^Delete / })
    .click()
  await page
    .getByRole('listitem')
    .filter({ hasText: box })
    .getByRole('button', { name: /^Delete / })
    .click()
  await expect(page.getByRole('button', { name: box, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('create a folder, upload into it, preview, rename and delete', async ({ page }) => {
  const folder = `probe-${Date.now() % 100000}`
  // Deleting a folder asks first, and an unhandled dialog blocks the click.
  page.on('dialog', (d) => void d.accept())

  await login(page)
  await openFiles(page)

  await page.getByRole('button', { name: 'New folder' }).click()
  await page.locator('form').getByRole('textbox').fill(folder)
  await page.getByRole('button', { name: 'New folder' }).last().click()
  await expect(page.getByRole('button', { name: folder, exact: true })).toBeVisible({
    timeout: 10_000,
  })

  // Into the folder: the breadcrumb names it and the listing starts empty.
  await page.getByRole('button', { name: folder, exact: true }).click()
  await expect(page.getByText('This folder is empty')).toBeVisible()

  await page.locator('input[type="file"]').setInputFiles({
    name: 'note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello from mel'),
  })
  await expect(page.getByRole('button', { name: 'note.txt', exact: true })).toBeVisible({
    timeout: 15_000,
  })
  // The size comes from the server, so a row showing it proves the node was
  // stored with its content rather than created empty.
  await expect(page.getByRole('button', { name: 'note.txt', exact: true })).toContainText('14 B')

  // Preview reads the blob back off the server.
  await page.getByRole('button', { name: 'note.txt', exact: true }).click()
  await expect(page).toHaveURL(/[?&]preview=/)
  await expect(page.getByText('hello from mel')).toBeVisible({ timeout: 10_000 })

  // Browser Back and the visible Back control mean the same thing on compact
  // master/detail layouts: return to this folder, not leave Files entirely.
  await page.goBack()
  await expect(page).not.toHaveURL(/[?&]preview=/)
  await expect(page.getByText('hello from mel')).toHaveCount(0)
  await page.getByRole('button', { name: 'note.txt', exact: true }).click()
  await expect(page).toHaveURL(/[?&]preview=/)

  // Full view is the same content over the whole window — a PDF is unreadable
  // at panel width. Escape closes it and leaves the pane behind, rather than
  // closing the preview along with it.
  await page.getByRole('button', { name: 'Full view' }).click()
  const full = page.getByRole('button', { name: 'Close full view' })
  await expect(full).toBeVisible()
  await expect(page.getByText('hello from mel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(full).toHaveCount(0)
  await expect(page.getByText('hello from mel')).toBeVisible()

  // The executable bit is nothing a browser can act on, so the only proof it
  // took is finding it again after a reload: the tick flips optimistically, and
  // a fresh page has nothing to go on but what the server hands back.
  const exec = page.getByRole('checkbox', { name: 'Executable' })
  await expect(exec).not.toBeChecked()
  await exec.check()
  await page.reload()
  // The URL is enough to restore the open detail after a reload.
  await expect(page).toHaveURL(/[?&]preview=/)
  await expect(page.getByRole('checkbox', { name: 'Executable' })).toBeChecked({ timeout: 15_000 })

  // Below lg the preview replaces the listing, so the row actions are only
  // reachable again once it is closed.
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page).not.toHaveURL(/[?&]preview=/)

  await page
    .getByRole('button', { name: /^Rename / })
    .first()
    .click()
  await page.locator('form').getByRole('textbox').fill('renamed.txt')
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(page.getByRole('button', { name: 'renamed.txt', exact: true })).toBeVisible({
    timeout: 10_000,
  })

  // Back to the root and delete the folder whole — the service has to take the
  // file out from under it first, or the server refuses the parent.
  await page.getByRole('link', { name: 'Files' }).last().click()
  await expect(page.getByRole('button', { name: folder, exact: true })).toBeVisible()
  await page
    .getByRole('listitem')
    .filter({ hasText: folder })
    .getByRole('button', { name: /^Delete / })
    .click()
  await expect(page.getByRole('button', { name: folder, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('the search box narrows the folder to matching names, and the clear button resets it', async ({
  page,
}) => {
  const tag = Date.now() % 100000
  page.on('dialog', (d) => void d.accept())

  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()

  await page.locator('input[type="file"]').setInputFiles([
    { name: `apple-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from('1') },
    { name: `banana-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from('2') },
  ])
  await expect(page.getByRole('button', { name: `banana-${tag}.txt`, exact: true })).toBeVisible({
    timeout: 15_000,
  })

  await page.getByPlaceholder('Search this folder').fill('apple')
  await expect(page.getByRole('button', { name: `apple-${tag}.txt`, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: `banana-${tag}.txt`, exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByPlaceholder('Search this folder')).toHaveValue('')
  await expect(page.getByRole('button', { name: `apple-${tag}.txt`, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: `banana-${tag}.txt`, exact: true })).toBeVisible()

  // Cleanup.
  await page.getByRole('checkbox', { name: `Select apple-${tag}.txt` }).click()
  await page.getByRole('checkbox', { name: `Select banana-${tag}.txt` }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name: `apple-${tag}.txt`, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

test('the preview panel can be resized, and the width survives a reload', async ({ page }) => {
  const tag = Date.now() % 100000
  const name = `resize-${tag}.txt`
  page.on('dialog', (d) => void d.accept())

  await login(page)
  await page.getByRole('link', { name: 'Files' }).first().click()

  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  })
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name, exact: true }).click()
  await expect(page.getByText('hello')).toBeVisible({ timeout: 10_000 })

  const preview = page.locator('aside:has-text("hello")')
  const handle = page.getByRole('separator', { name: 'Preview width' })
  await expect(handle).toBeVisible()

  const before = (await preview.boundingBox())!
  const grip = (await handle.boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  // Dragging left widens the preview: it sits on the right, unlike every
  // other app's boundary, which widens its panel by dragging right.
  await page.mouse.move(grip.x - 100, grip.y + grip.height / 2, { steps: 10 })
  await page.mouse.up()

  const after = (await preview.boundingBox())!
  expect(after.width).toBeGreaterThan(before.width + 60)

  await page.reload()
  // Both the selected file and the panel width survive the reload.
  await expect(page).toHaveURL(/[?&]preview=/)
  await expect(page.getByText('hello')).toBeVisible({ timeout: 10_000 })
  const reloaded = (await preview.boundingBox())!
  expect(Math.abs(reloaded.width - after.width)).toBeLessThan(4)

  // Shared with every other app's panel, so leave it as it was found.
  await handle.dblclick()

  // Cleanup.
  await page.getByRole('checkbox', { name: `Select ${name}` }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0, {
    timeout: 15_000,
  })
})

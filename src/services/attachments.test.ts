// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  base64,
  canPreviewAttachment,
  downloadAttachment,
  openAttachment,
  openOpened,
} from './attachments'
import type { OpenedAttachment } from './pgpRead'

/** The account's mail provider, or null where the account has no mail. */
let mail: { downloadBlob: ReturnType<typeof vi.fn> } | null

vi.mock('../sync/connections', () => ({
  connectionFor: () => Promise.resolve({ mail }),
}))

/** Every blob handed to the browser, with the URL it got. */
let created: { blob: Blob; url: string }[]
let revoked: string[]
/** Every anchor clicked to save a file. */
let saved: { href: string; download: string }[]
let open: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.useFakeTimers()
  mail = { downloadBlob: vi.fn(() => Promise.resolve(new Blob(['%PDF']))) }
  created = []
  revoked = []
  saved = []
  // jsdom has no object URLs at all.
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:${created.length}`
    created.push({ blob, url })
    return url
  }
  URL.revokeObjectURL = (url: string) => void revoked.push(url)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ href: this.getAttribute('href') ?? '', download: this.download })
  })
  open = vi.spyOn(window, 'open').mockReturnValue(null)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('openAttachment', () => {
  it('opens a previewable file in a new tab under its declared type, and frees it later', async () => {
    await openAttachment('acc', 'blob1', 'application/pdf', 'invoice.pdf')

    expect(mail?.downloadBlob).toHaveBeenCalledWith('blob1', 'application/pdf', 'invoice.pdf')
    expect(created[0]?.blob.type).toBe('application/pdf')
    expect(open).toHaveBeenCalledWith('blob:0', '_blank', 'noopener')
    expect(saved).toEqual([])
    expect(revoked).toEqual([])
    vi.advanceTimersByTime(60_000)
    expect(revoked).toEqual(['blob:0'])
  })

  it('saves a file the browser cannot show under its own name', async () => {
    await openAttachment('acc', 'blob1', 'application/zip', 'photos.zip')

    expect(open).not.toHaveBeenCalled()
    expect(saved).toEqual([{ href: 'blob:0', download: 'photos.zip' }])
  })

  it('does nothing for an account without mail', async () => {
    mail = null
    await openAttachment('acc', 'blob1', 'application/pdf', 'invoice.pdf')

    expect(created).toEqual([])
    expect(open).not.toHaveBeenCalled()
  })
})

describe('downloadAttachment', () => {
  it('saves even a file the browser could show, and frees it later', async () => {
    await downloadAttachment('acc', 'blob1', 'application/pdf', 'invoice.pdf')

    expect(open).not.toHaveBeenCalled()
    expect(saved).toEqual([{ href: 'blob:0', download: 'invoice.pdf' }])
    vi.advanceTimersByTime(60_000)
    expect(revoked).toEqual(['blob:0'])
  })

  it('does nothing for an account without mail', async () => {
    mail = null
    await downloadAttachment('acc', 'blob1', 'application/pdf', 'invoice.pdf')

    expect(saved).toEqual([])
  })
})

describe('openOpened', () => {
  const decrypted = (type: string): OpenedAttachment => ({
    name: 'secret.' + type.split('/')[1],
    type,
    cid: null,
    disposition: 'attachment',
    data: new Uint8Array([1, 2, 3]),
  })

  it('shows a previewable decrypted file in a new tab', () => {
    openOpened(decrypted('image/png'), false)

    expect(created[0]?.blob.type).toBe('image/png')
    expect(open).toHaveBeenCalledWith('blob:0', '_blank', 'noopener')
    vi.advanceTimersByTime(60_000)
    expect(revoked).toEqual(['blob:0'])
  })

  it('saves a decrypted file when asked to, or when it cannot be shown', () => {
    openOpened(decrypted('image/png'), true)
    openOpened(decrypted('application/zip'), false)

    expect(open).not.toHaveBeenCalled()
    expect(saved).toEqual([
      { href: 'blob:0', download: 'secret.png' },
      { href: 'blob:1', download: 'secret.zip' },
    ])
  })
})

it('previews media, PDFs and text, but downloads other attachments', () => {
  for (const type of ['image/png', 'application/pdf', 'text/plain', 'audio/mpeg', 'video/mp4']) {
    expect(canPreviewAttachment(type)).toBe(true)
  }
  for (const type of [
    'application/octet-stream',
    'application/zip',
    'application/text/plain',
    '',
  ]) {
    expect(canPreviewAttachment(type)).toBe(false)
  }
})

it('preserves binary inline images across base64 chunk boundaries', () => {
  const bytes = new Uint8Array(0x8001)
  bytes.set([255, 128, 1], 0x7ffe)
  expect(atob(base64(bytes))).toBe('\x00'.repeat(0x7ffe) + '\xff\x80\x01')
})

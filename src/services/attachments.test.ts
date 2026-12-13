import { expect, it } from 'vitest'
import { base64, canPreviewAttachment } from './attachments'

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

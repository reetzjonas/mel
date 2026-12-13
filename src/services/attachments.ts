import { saveBlob } from '../lib/saveBlob'
import { connectionFor } from '../sync/connections'
import type { OpenedAttachment } from './pgpRead'

/** Types the browser can render directly — opened in a new tab instead of saved. */
const PREVIEWABLE = /^(image\/|application\/pdf|text\/|audio\/|video\/)/

export function canPreviewAttachment(type: string): boolean {
  return PREVIEWABLE.test(type)
}

async function fetchAttachment(accountId: string, blobId: string, type: string, name: string) {
  const conn = await connectionFor(accountId)
  if (!conn.mail) return null
  const blob = await conn.mail.downloadBlob(blobId, type, name)
  // Re-wrap with the declared type so the browser previews instead of saving.
  return URL.createObjectURL(new Blob([blob], { type }))
}

export async function openAttachment(
  accountId: string,
  blobId: string,
  type: string,
  name: string,
) {
  const url = await fetchAttachment(accountId, blobId, type, name)
  if (!url) return
  if (canPreviewAttachment(type)) {
    window.open(url, '_blank', 'noopener')
  } else {
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function downloadAttachment(
  accountId: string,
  blobId: string,
  type: string,
  name: string,
) {
  const url = await fetchAttachment(accountId, blobId, type, name)
  if (!url) return
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

/*
 * A file that came out of an encrypted message. It exists only in this page's
 * memory, so it is handed to the browser directly rather than fetched.
 */
export function openOpened(a: OpenedAttachment, download: boolean) {
  const blob = new Blob([a.data as BlobPart], { type: a.type })
  if (download || !canPreviewAttachment(a.type)) {
    saveBlob(blob, a.name)
    return
  }
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

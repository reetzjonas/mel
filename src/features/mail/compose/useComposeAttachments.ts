import type { Editor } from '@tiptap/react'
import { useEffect, useRef, type Dispatch } from 'react'
import type { OutgoingAttachment } from '../../../domain/identity'
import { newCid } from '../../../lib/inlineImages'
import { stageAttachment } from '../../../services/send'
import { connectionFor } from '../../../sync/connections'
import { inlineImageStorage, setInlineImageUrl } from '../composeImage'
import type { ComposeAction } from './composeForm'

/**
 * Files attached beside the text and pictures drawn in it. Both are staged
 * locally first, so this works offline too; the pictures get object URLs for
 * the editor, revoked when the window closes.
 */
export function useComposeAttachments({
  accountId,
  editor,
  inlineImages,
  dispatch,
  markDirty,
}: {
  accountId: string
  editor: Editor | null
  inlineImages: OutgoingAttachment[]
  dispatch: Dispatch<ComposeAction>
  markDirty: () => void
}) {
  /** Object URLs made for the editor's pictures, revoked when the window closes. */
  const objectUrls = useRef<string[]>([])

  /*
   * Display URLs for pictures that arrived with the window — a reopened
   * draft's, a quote's. They are on the server already; the ones added here
   * got their URL when they were staged.
   */
  useEffect(() => {
    if (!editor) return
    const storage = inlineImageStorage(editor)
    const missing = inlineImages.filter((a) => a.cid && a.blobId && !storage.urls.has(a.cid))
    if (!missing.length) return
    let alive = true
    void (async () => {
      const conn = await connectionFor(accountId).catch(() => null)
      if (!conn?.mail) return
      for (const a of missing) {
        try {
          const blob = await conn.mail.downloadBlob(a.blobId!, a.type, a.name)
          if (!alive || editor.isDestroyed) return
          const url = URL.createObjectURL(new Blob([blob], { type: a.type }))
          objectUrls.current.push(url)
          setInlineImageUrl(storage, a.cid!, url)
        } catch {
          // Offline or gone: the picture stays a placeholder, and still goes out.
        }
      }
    })()
    return () => {
      alive = false
    }
  }, [editor, inlineImages, accountId])

  useEffect(
    () => () => {
      for (const url of objectUrls.current) URL.revokeObjectURL(url)
    },
    [],
  )

  async function attach(files: FileList | File[] | null) {
    if (!files) return
    for (const file of Array.from(files)) {
      const a = await stageAttachment(accountId, file)
      markDirty()
      dispatch({ type: 'addAttachments', attachments: [a] })
    }
  }

  function removeAttachment(index: number) {
    markDirty()
    dispatch({ type: 'removeAttachment', index })
  }

  /**
   * Puts pictures into the text: staged locally like an attachment (so this
   * works offline too), drawn from an object URL, referenced by a fresh cid.
   */
  async function insertImages(files: File[], at?: number) {
    if (!editor) return
    const storage = inlineImageStorage(editor)
    let pos = at
    for (const file of files) {
      const cid = newCid()
      const staged = await stageAttachment(accountId, file, cid)
      const url = URL.createObjectURL(file)
      objectUrls.current.push(url)
      setInlineImageUrl(storage, cid, url)
      dispatch({ type: 'addInlineImages', images: [staged] })
      const node = { type: 'inlineImage', attrs: { src: `cid:${cid}`, alt: file.name } }
      if (pos === undefined) editor.chain().focus().insertContent(node).run()
      else {
        editor.chain().focus().insertContentAt(pos, node).run()
        pos += 1
      }
    }
  }

  return { attach, removeAttachment, insertImages }
}

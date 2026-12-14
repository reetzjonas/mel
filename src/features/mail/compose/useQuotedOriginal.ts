import type { Editor } from '@tiptap/react'
import { useEffect, useState, type Dispatch } from 'react'
import type { ComposeInit } from '../../../domain/compose'
import { inlineAttachments } from '../../../lib/inlineImages'
import { getEmailBody } from '../../../services/mail'
import { fileAttachments, quoteBlock, replyEncryption } from '../../../services/send'
import type { ComposeAction } from './composeForm'

/*
 * The quote, when the message being answered had no body cached yet.
 *
 * Appended at the end of the document with the selection left alone, so it
 * arrives *below* whatever has been typed in the meantime and does not move
 * the cursor out from under the writer. Without this, replying to a message
 * that had just arrived quoted nothing at all — the composer read a body
 * that was still on its way and got null.
 */
export function useQuotedOriginal(
  editor: Editor | null,
  source: ComposeInit['quoteSource'],
  dispatch: Dispatch<ComposeAction>,
) {
  const key = source && JSON.stringify([source.accountId, source.header.id, source.mode])
  const [checked, setChecked] = useState<string>()
  useEffect(() => {
    if (!source || !editor || !key) return
    let alive = true
    void getEmailBody(source.accountId, source.header.id)
      .then((body) => {
        if (!alive || !body || editor.isDestroyed) return
        dispatch({ type: 'addInlineImages', images: inlineAttachments(body) })
        if (source.mode === 'forward') {
          dispatch({ type: 'addAttachments', attachments: fileAttachments(body) })
        } else {
          const protocol = replyEncryption(body)
          if (protocol) {
            dispatch({ type: 'secure', value: { protocol, sign: true, encrypt: true } })
          }
        }
        editor.commands.insertContentAt(
          editor.state.doc.content.size,
          quoteBlock(source.header, body, source.mode),
          { updateSelection: false },
        )
      })
      .catch(() => {
        // Offline, or the server no longer has it: the reply still goes out,
        // just without the quote. Saying so would be noise in a window the
        // user is already writing in.
      })
      .finally(() => {
        if (alive) setChecked(key)
      })
    return () => {
      alive = false
    }
  }, [editor, source, key, dispatch])
  return Boolean(source && source.mode !== 'forward' && key !== checked)
}

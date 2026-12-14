import type { Editor } from '@tiptap/react'
import { useEffect, type Dispatch } from 'react'
import type { ComposeInit } from '../../../domain/compose'
import { inlineAttachments } from '../../../lib/inlineImages'
import { getEmailBody } from '../../../services/mail'
import { fileAttachments, quoteBlock } from '../../../services/send'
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
): void {
  useEffect(() => {
    if (!source || !editor) return
    let alive = true
    void getEmailBody(source.accountId, source.header.id)
      .then((body) => {
        if (!alive || !body || editor.isDestroyed) return
        dispatch({ type: 'addInlineImages', images: inlineAttachments(body) })
        if (source.mode === 'forward') {
          dispatch({ type: 'addAttachments', attachments: fileAttachments(body) })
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
    return () => {
      alive = false
    }
  }, [editor, source, dispatch])
}

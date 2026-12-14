import type { Editor } from '@tiptap/react'
import { useState } from 'react'
import { useUi } from '../../../app/store'
import type { ComposeInit } from '../../../domain/compose'
import type { Identity } from '../../../domain/identity'
import { t } from '../../../lib/i18n'
import type { SecureOptions } from '../../../domain/secureMail'
import { SecureSendError } from '../../../services/pgpWrite'
import { parseAddresses, sendMail } from '../../../services/send'
import { secureProblemText } from '../secureSend'
import { toOutgoingEmail, type ComposeForm } from './composeForm'

/** Sends the form, closes the window and offers the 10 s undo. */
export function useComposeSend({
  accountId,
  init,
  editor,
  form,
  identity,
  secure,
  checkingOriginal,
  settledDraftId,
  onError,
  onClose,
}: {
  accountId: string
  init: ComposeInit
  editor: Editor | null
  form: ComposeForm
  identity: Identity | undefined
  secure: SecureOptions
  checkingOriginal: boolean
  /** The draft to destroy once the message is out, after any save in flight. */
  settledDraftId: () => Promise<string | null>
  onError: (message: string | null) => void
  onClose: () => void
}) {
  const { showSnackbar } = useUi()
  const [busy, setBusy] = useState(false)

  async function send() {
    if (checkingOriginal) return
    if (!parseAddresses(form.to).length) {
      onError(t('compose.missingRecipient'))
      return
    }
    if (!identity || !editor || busy) return
    setBusy(true)
    onError(null)
    try {
      // A save still in flight would replace the draft after the send named
      // it, and the replacement would be left behind in Drafts.
      const draftId = await settledDraftId()
      const result = await sendMail(accountId, identity, {
        ...toOutgoingEmail(form, { html: editor.getHTML(), text: editor.getText() }, init),
        // Destroyed by the send once it is out, so an undo leaves it in place.
        draftId,
        secure,
      })
      onClose()
      showSnackbar({
        message: t('mail.sending'),
        actionLabel: t('mail.undo'),
        action: () => {
          void result.undo().then((ok) => {
            if (ok) showSnackbar({ message: t('mail.sendCancelled') }, 4000)
          })
        },
      })
    } catch (e) {
      const problem = e instanceof SecureSendError ? e.problem : null
      // A missing key or a locked one is already said, live, by the notice
      // above the footer, which goes away once fixed; a copy of it here would
      // stay standing after the recipient was corrected.
      if (
        problem?.kind === 'missingKeys' ||
        problem?.kind === 'locked' ||
        problem?.kind === 'blindCopy'
      )
        return
      onError(
        problem
          ? secureProblemText(problem, secure.protocol)
          : e instanceof Error
            ? e.message
            : String(e),
      )
    } finally {
      setBusy(false)
    }
  }

  return { send, busy }
}

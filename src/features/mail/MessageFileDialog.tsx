import { useEffect, useRef, useState } from 'react'
import { useUi } from '../../app/store'
import type { EmailBody, EmailHeader } from '../../domain/email'
import { t, tf } from '../../lib/i18n'
import { importMessageBlob, readMessageBlob, uploadMessageFile } from '../../services/messageFiles'
import { DialogHeader } from '../../ui/DialogHeader'
import { Select } from '../../ui/Select'
import { Skeleton } from '../../ui/Skeleton'
import { modalPanelClass, modalScrimClass, primaryButtonClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { useContactsByEmail, useMailboxes } from './hooks'
import { MessageContent } from './readingPane/MessageContent'
import { ConversationHeader, MessageHeader } from './readingPane/MessageHeader'

const UNSECURED = { kind: null, view: null }

/** A message that is a file (issue #72): readable as one, and kept in a folder if wanted. */
export function MessageFileDialog({
  accountId,
  source,
  onClose,
}: {
  accountId: string
  /** The blob id of an attachment, or a file from the user's disk. */
  source: string | File
  onClose: () => void
}) {
  const [message, setMessage] = useState<
    { header: EmailHeader; body: EmailBody } | 'loading' | 'unreadable'
  >('loading')
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const showSnackbar = useUi((s) => s.showSnackbar)
  const contacts = useContactsByEmail(accountId)
  const mailboxes = useMailboxes(accountId)?.filter((m) => m.mayAddItems)
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: close, onClose })

  useEffect(() => {
    let alive = true
    Promise.resolve(typeof source === 'string' ? source : uploadMessageFile(accountId, source))
      .then((blobId) => readMessageBlob(accountId, blobId))
      .catch(() => null)
      .then((m) => alive && setMessage(m ?? 'unreadable'))
    return () => {
      alive = false
    }
  }, [accountId, source])

  const folder = mailboxes?.find((m) => m.id === picked) ?? mailboxes?.[0]

  async function keep() {
    if (!folder || typeof message === 'string') return
    setBusy(true)
    try {
      await importMessageBlob(accountId, message.body.emailId, folder.id)
      onClose()
      showSnackbar({ message: tf('eml.kept', { folder: folder.name }) })
    } catch (e) {
      showSnackbar({
        message: tf('eml.keepFailed', { reason: e instanceof Error ? e.message : String(e) }),
      })
      setBusy(false)
    }
  }

  return (
    <div
      className={modalScrimClass}
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('eml.title')}
        className={`${modalPanelClass} h-full sm:h-[min(48rem,88vh)] sm:max-w-3xl`}
        style={mobileViewport ? { height: `${mobileViewport.height}px` } : undefined}
      >
        <DialogHeader
          title={t('eml.title')}
          closeLabel={t('eml.close')}
          closeRef={close}
          onClose={onClose}
        />
        {message === 'loading' ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-4 w-3/5" />
            <Skeleton className="h-3 w-full" />
          </div>
        ) : message === 'unreadable' ? (
          <p role="alert" className="p-5 text-sm text-danger">
            {t('eml.unreadable')}
          </p>
        ) : (
          <>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-3">
              <ConversationHeader messages={[message.header]} expanded={message.header} />
              <MessageHeader expanded={message.header} contacts={contacts} />
              <MessageContent
                accountId={accountId}
                expanded={message.header}
                body={message.body}
                secure={UNSECURED}
                encryptedMail={false}
                // Nothing vouches for who wrote a file, so a sender allowed to
                // load pictures is not believed here either.
                inJunk
                mailboxesKnown
              />
            </div>
            {folder && (
              <footer className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
                <Select
                  className="w-auto max-w-56"
                  aria-label={t('eml.folder')}
                  value={folder.id}
                  onChange={(e) => setPicked(e.target.value)}
                >
                  {mailboxes?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  disabled={busy}
                  className={primaryButtonClass}
                  onClick={() => void keep()}
                >
                  {t('eml.keep')}
                </button>
              </footer>
            )}
          </>
        )}
      </div>
    </div>
  )
}

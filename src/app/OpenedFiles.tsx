import { useEffect, useState } from 'react'
import type { Account } from '../domain/account'
import { ImportEventsDialog } from '../features/calendar/ImportEventsDialog'
import { useAddressBooks } from '../features/contacts/hooks'
import { ImportDialog } from '../features/contacts/ImportDialog'
import { MessageFileDialog } from '../features/mail/MessageFileDialog'
import { onFilesOpened, openedFileKind } from '../lib/fileLaunch'
import { t } from '../lib/i18n'
import { useUi } from './store'

/**
 * Files double-clicked in the system's file manager (issue #80), shown one
 * after the other in the dialog each app has for them. The manifest's
 * `file_handlers` name the types; `docs/notes/pwa-integration.md` has the rest.
 */
export function OpenedFiles({ account }: { account: Account }) {
  const [files, setFiles] = useState<File[]>([])
  const books = useAddressBooks(account.id)
  const showSnackbar = useUi((s) => s.showSnackbar)

  useEffect(() => {
    onFilesOpened((opened) => {
      const readable = opened.filter((f) => {
        const kind = openedFileKind(f.name)
        return (
          (kind === 'message' && account.capabilities.mail) ||
          (kind === 'events' && account.capabilities.eventImport) ||
          (kind === 'contacts' && account.capabilities.contacts)
        )
      })
      if (readable.length < opened.length) showSnackbar({ message: t('app.cannotOpenFile') })
      setFiles((waiting) => [...waiting, ...readable])
    })
  }, [account.capabilities, showSnackbar])

  const [file] = files
  if (!file) return null
  const next = () => setFiles((waiting) => waiting.slice(1))
  // Keyed on what is left, so the next file gets a dialog of its own.
  const key = files.length
  switch (openedFileKind(file.name)) {
    case 'message':
      return <MessageFileDialog key={key} accountId={account.id} source={file} onClose={next} />
    case 'events':
      return <ImportEventsDialog key={key} accountId={account.id} source={file} onClose={next} />
    case 'contacts': {
      const book = books?.find((b) => b.isDefault) ?? books?.[0]
      return book ? (
        <ImportDialog
          key={key}
          accountId={account.id}
          books={books ?? []}
          initialBookId={book.id}
          initialFile={file}
          onClose={next}
        />
      ) : null
    }
    default:
      return null
  }
}

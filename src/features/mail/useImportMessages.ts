import { useUi } from '../../app/store'
import { t, tf } from '../../lib/i18n'
import { importMessageFiles } from '../../services/messageFiles'

/** Files .eml files into a folder and says what became of them. */
export function useImportMessages(accountId: string | undefined) {
  const showSnackbar = useUi((s) => s.showSnackbar)
  return async (files: File[], mailbox: { id: string; name: string }) => {
    if (!accountId || !files.length) return
    showSnackbar({ message: t('eml.importing') })
    const { imported, refused } = await importMessageFiles(accountId, files, mailbox.id)
    const done = tf('eml.imported', { n: String(imported), folder: mailbox.name })
    const failed = tf('eml.refused', { names: refused.join(', ') })
    showSnackbar({
      message: !refused.length ? done : imported ? `${done}. ${failed}` : failed,
    })
  }
}

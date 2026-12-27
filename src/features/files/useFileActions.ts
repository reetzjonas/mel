import { useState } from 'react'
import { useUi } from '../../app/store'
import type { FileNode } from '../../domain/file'
import { archiveName } from '../../lib/archive'
import { isInFolder } from '../../lib/fileTree'
import { t } from '../../lib/i18n'
import { saveBlob } from '../../lib/saveBlob'
import type { Selection } from '../../lib/selection'
import {
  copyNodes,
  createFolder,
  deleteNodes,
  emptyTrash,
  moveNodes,
  packArchive,
  renameNode,
  restoreNodes,
  trashNodes,
  uploadFiles,
} from '../../services/files'

export function useFileActions(
  accountId: string,
  folderId: string | null,
  allNodes: FileNode[] | undefined,
  visibleChildren: FileNode[] | undefined,
  trail: FileNode[] | undefined,
  { selected: checked, clear }: Selection,
) {
  const { showSnackbar } = useUi()
  const [busy, setBusy] = useState(false)
  const trash = allNodes?.find((node) => node.role === 'trash' && node.nodeType === 'directory')

  const report = (err: string | null) => {
    if (err) showSnackbar({ message: err })
  }

  const run = async (op: () => Promise<string | null>) => {
    setBusy(true)
    try {
      report(await op())
    } finally {
      setBusy(false)
    }
  }

  const upload = (list: FileList | null) => {
    const picked = [...(list ?? [])]
    if (picked.length) void run(() => uploadFiles(accountId, folderId, picked))
  }

  /**
   * Download the selection as one zip.
   *
   * Always an archive, even for a single file: what is selected can be a
   * folder, and six files would otherwise be six separate downloads and six
   * prompts. Single-file download stays where it belongs, in the preview pane.
   */
  const downloadChecked = async () => {
    const ids = [...checked]
    const picked = (visibleChildren ?? []).filter((n) => checked.has(n.id))
    setBusy(true)
    try {
      const { blob, error } = await packArchive(accountId, ids)
      if (error) report(error)
      else if (!blob) report(t('files.download.nothing'))
      else saveBlob(blob, archiveName(picked, trail?.at(-1)?.name ?? t('files.root')))
    } finally {
      setBusy(false)
    }
    clear()
  }

  /** False, with nothing touched, where the server has no Trash to offer. */
  const moveToTrash = async (ids: string[]): Promise<boolean> => {
    const before = (allNodes ?? []).filter((n) => ids.includes(n.id))
    setBusy(true)
    try {
      const result = await trashNodes(accountId, ids)
      if (!result) return false
      if (result.error) report(result.error)
      else {
        showSnackbar({
          message: t('files.movedToTrash'),
          actionLabel: t('mail.undo'),
          action: () => void run(() => restoreNodes(accountId, before)),
        })
      }
      return true
    } finally {
      setBusy(false)
    }
  }

  return {
    busy,
    upload,
    downloadChecked,
    trashId: trash?.id,
    atTrash: trash !== undefined && folderId === trash.id,
    inTrash: trash !== undefined && isInFolder(allNodes ?? [], folderId, trash.id),
    moveToTrash,
    remove: (ids: string[]) => run(() => deleteNodes(accountId, ids)),
    emptyTrash: () => run(async () => (trash ? emptyTrash(accountId, trash.id) : null)),
    newFolder: (name: string) => run(() => createFolder(accountId, folderId, name)),
    rename: (id: string, name: string) => run(() => renameNode(accountId, id, name)),
    copy: async (ids: string[], parentId: string | null) => {
      await run(async () => {
        const error = await copyNodes(accountId, ids, parentId)
        if (!error) showSnackbar({ message: t('files.copied') })
        return error
      })
    },
    move: async (ids: string[], parentId: string | null) => {
      if (parentId !== null && parentId === trash?.id) await moveToTrash(ids)
      else await run(() => moveNodes(accountId, ids, parentId))
    },
  }
}

import { useState } from 'react'
import { useUi } from '../../app/store'
import type { FileNode } from '../../domain/file'
import { archiveName } from '../../lib/archive'
import { isInFolder } from '../../lib/fileTree'
import { t } from '../../lib/i18n'
import { saveBlob } from '../../lib/saveBlob'
import type { Selection } from '../../lib/selection'
import {
  createFolder,
  deleteNodes,
  moveNodes,
  packArchive,
  renameNode,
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

  const movesToTrash = (ids: string[]) =>
    Boolean(
      trash &&
      !ids.includes(trash.id) &&
      !ids.some((id) => isInFolder(allNodes ?? [], id, trash.id)),
    )

  const remove = async (ids: string[]) => {
    const moved = movesToTrash(ids)
    setBusy(true)
    try {
      const error = await deleteNodes(accountId, ids)
      if (error) report(error)
      else if (moved) {
        showSnackbar({
          message: t('files.movedToTrash'),
          actionLabel: t('mail.undo'),
          action: () => void run(() => moveNodes(accountId, ids, folderId)),
        })
      }
    } finally {
      setBusy(false)
    }
  }

  return {
    busy,
    upload,
    downloadChecked,
    movesToTrash,
    remove,
    canTrash: () => Boolean(trash && !isInFolder(allNodes ?? [], folderId, trash.id)),
    newFolder: (name: string) => run(() => createFolder(accountId, folderId, name)),
    rename: (id: string, name: string) => run(() => renameNode(accountId, id, name)),
    move: (ids: string[], parentId: string | null) =>
      run(() => moveNodes(accountId, ids, parentId)),
  }
}

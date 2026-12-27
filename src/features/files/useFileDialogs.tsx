import { useRef, useState } from 'react'
import type { FileNode } from '../../domain/file'
import { copyTargets, moveTargets } from '../../lib/fileTree'
import { t } from '../../lib/i18n'
import type { Selection } from '../../lib/selection'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { NameDialog } from '../../ui/NameDialog'
import { ShareDialog } from '../sharing/ShareDialog'
import { MoveDialog } from './MoveDialog'
import type { useFileActions } from './useFileActions'

type Dialog =
  | { kind: 'newFolder' }
  | { kind: 'rename' | 'share'; node: FileNode }
  | { kind: 'move' | 'copy'; anchor: HTMLElement | null }
  | { kind: 'delete'; title: string; message: string; confirmLabel: string; onConfirm: () => void }

export function useFileDialogs({
  accountId,
  folderId,
  allNodes,
  selection: { selected: checked, clear },
  actions,
  move,
  previewId,
  closePreview,
}: {
  accountId: string
  folderId: string | null
  allNodes: FileNode[] | undefined
  selection: Selection
  actions: ReturnType<typeof useFileActions>
  move: (ids: string[], parentId: string | null) => void
  previewId: string | undefined
  closePreview: () => void
}) {
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const movePicker = useRef<HTMLSpanElement>(null)
  const copyPicker = useRef<HTMLSpanElement>(null)

  const confirmDelete = (message: string, onConfirm: () => void, title = t('files.delete')) =>
    setDialog({ kind: 'delete', title, message, confirmLabel: title, onConfirm })

  const confirmEmptyTrash = () =>
    confirmDelete(
      t('files.emptyTrash.confirm'),
      () => void actions.emptyTrash(),
      t('files.emptyTrash'),
    )

  /** Into the Trash without asking, since that can be undone; anything final asks first. */
  const removeNodes = async (ids: string[], question: string) => {
    const done = () => {
      clear()
      if (previewId && ids.includes(previewId)) closePreview()
    }
    // The Trash cannot go into itself; deleting it means emptying it.
    const movable = ids.filter((id) => id !== actions.trashId)
    if (!movable.length) return confirmEmptyTrash()
    if (!actions.inTrash && (await actions.moveToTrash(movable))) return done()
    confirmDelete(question, () => {
      done()
      void actions.remove(movable)
    })
  }

  const copyChecked = (parentId: string | null) => {
    clear()
    void actions.copy([...checked], parentId)
  }

  const removeChecked = () => void removeNodes([...checked], t('files.delete.selection'))

  const removeOne = (node: FileNode) =>
    void removeNodes(
      [node.id],
      node.nodeType === 'directory' ? t('files.deleteFolder.confirm') : t('files.delete.confirm'),
    )

  const content = (
    <>
      {dialog?.kind === 'newFolder' && (
        <NameDialog
          title={t('files.newFolder')}
          confirmLabel={t('files.newFolder')}
          cancelLabel={t('contacts.cancel')}
          onClose={() => setDialog(null)}
          onConfirm={(name) => {
            setDialog(null)
            void actions.newFolder(name)
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog
          title={t('files.rename')}
          initial={dialog.node.name}
          confirmLabel={t('files.rename')}
          cancelLabel={t('contacts.cancel')}
          onClose={() => setDialog(null)}
          onConfirm={(name) => {
            const id = dialog.node.id
            setDialog(null)
            void actions.rename(id, name)
          }}
        />
      )}
      {dialog?.kind === 'share' && (
        <ShareDialog
          accountId={accountId}
          target={{ kind: 'fileNode', id: dialog.node.id }}
          name={dialog.node.name}
          {...(dialog.node.nodeType === 'directory' ? { hint: t('sharing.folderHint') } : {})}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveDialog
          title={t('files.move')}
          all={allNodes ?? []}
          targets={moveTargets(allNodes ?? [], [...checked], folderId)}
          atTopLevel={folderId === null}
          anchor={dialog.anchor}
          onClose={() => setDialog(null)}
          onPick={(parentId) => {
            setDialog(null)
            move([...checked], parentId)
          }}
        />
      )}
      {dialog?.kind === 'copy' && (
        <MoveDialog
          title={t('files.copy')}
          all={allNodes ?? []}
          targets={copyTargets(allNodes ?? [], [...checked])}
          atTopLevel={false}
          anchor={dialog.anchor}
          onClose={() => setDialog(null)}
          onPick={(parentId) => {
            setDialog(null)
            copyChecked(parentId)
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={dialog.title}
          message={dialog.message}
          cancelLabel={t('contacts.cancel')}
          confirmLabel={dialog.confirmLabel}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            const { onConfirm } = dialog
            setDialog(null)
            onConfirm()
          }}
        />
      )}
    </>
  )

  return {
    content,
    isOpen: dialog !== null,
    movePicker,
    confirmEmptyTrash,
    copyPicker,
    duplicateChecked: () => copyChecked(folderId),
    openCopy: () => setDialog({ kind: 'copy', anchor: copyPicker.current }),
    openMove: () => setDialog({ kind: 'move', anchor: movePicker.current }),
    openNewFolder: () => setDialog({ kind: 'newFolder' }),
    openRename: (node: FileNode) => setDialog({ kind: 'rename', node }),
    openShare: (node: FileNode) => setDialog({ kind: 'share', node }),
    removeChecked,
    removeOne,
  }
}

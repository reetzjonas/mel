import { useRef, useState } from 'react'
import type { FileNode } from '../../domain/file'
import { moveTargets } from '../../lib/fileTree'
import { t } from '../../lib/i18n'
import type { Selection } from '../../lib/selection'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { NameDialog } from '../../ui/NameDialog'
import { MoveDialog } from './MoveDialog'
import type { useFileActions } from './useFileActions'

type Dialog =
  | { kind: 'newFolder' }
  | { kind: 'rename'; node: FileNode }
  | { kind: 'move'; anchor: HTMLElement | null }
  | { kind: 'delete'; title: string; message: string; confirmLabel: string; onConfirm: () => void }

export function useFileDialogs({
  folderId,
  allNodes,
  selection: { selected: checked, clear },
  actions,
  move,
  previewId,
  closePreview,
}: {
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
  const { movesToTrash, remove } = actions

  const removeChecked = () => {
    const ids = [...checked]
    const moved = movesToTrash(ids)
    setDialog({
      kind: 'delete',
      title: moved ? t('files.moveToTrash') : t('files.delete'),
      message: moved ? t('files.moveToTrash.confirm') : t('files.delete.selection'),
      confirmLabel: moved ? t('files.moveToTrash') : t('files.delete'),
      onConfirm: () => {
        clear()
        if (previewId && ids.includes(previewId)) closePreview()
        void remove(ids)
      },
    })
  }

  const removeOne = (node: FileNode) => {
    const moved = movesToTrash([node.id])
    setDialog({
      kind: 'delete',
      title: moved ? t('files.moveToTrash') : t('files.delete'),
      message: moved
        ? t('files.moveToTrash.confirm')
        : node.nodeType === 'directory'
          ? t('files.deleteFolder.confirm')
          : t('files.delete.confirm'),
      confirmLabel: moved ? t('files.moveToTrash') : t('files.delete'),
      onConfirm: () => {
        if (previewId === node.id) closePreview()
        void remove([node.id])
      },
    })
  }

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
      {dialog?.kind === 'move' && (
        <MoveDialog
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
    openMove: () => setDialog({ kind: 'move', anchor: movePicker.current }),
    openNewFolder: () => setDialog({ kind: 'newFolder' }),
    openRename: (node: FileNode) => setDialog({ kind: 'rename', node }),
    removeChecked,
    removeOne,
  }
}

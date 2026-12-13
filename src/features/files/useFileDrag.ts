import { useRef, useState } from 'react'
import type { FileNode } from '../../domain/file'
import { clearDragState, dragKind, readFileNodeDrag, setFileNodeDrag } from '../../lib/dragAndDrop'
import { t } from '../../lib/i18n'
import type { Selection } from '../../lib/selection'
import type { useFileActions } from './useFileActions'

export function useFileDrag(
  { selected: checked, clear }: Selection,
  { upload, move: moveNodes }: ReturnType<typeof useFileActions>,
) {
  const [dropping, setDropping] = useState(false)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  /*
   * What is in flight, as a ref rather than state. A touch-started drag can
   * fire dragenter on the first element under the finger before any render
   * commits, so a useState value would still read as empty for the whole
   * gesture and nothing would ever highlight — the trap written up in
   * docs/notes/drag-and-drop.md.
   */
  const draggingRef = useRef<string[]>([])

  /** A dragged row that is itself checked stands in for the whole selection. */
  const dragPayload = (node: FileNode) => (checked.has(node.id) ? [...checked] : [node.id])

  const move = (ids: string[], parentId: string | null) => {
    clear()
    setDropTarget(null)
    void moveNodes(ids, parentId)
  }

  /** Accept a node drop onto a folder, unless it is one of the nodes in flight. */
  const folderTakesDrop = (id: string) => !draggingRef.current.includes(id)

  const uploadProps = {
    onDragOver: (e: React.DragEvent) => {
      // Files from outside the browser; a node dragged within the app is
      // a move and is handled by the rows themselves.
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDropping(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
      setDropping(false)
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDropping(false)
      upload(e.dataTransfer.files)
    },
  }

  const rowProps = (node: FileNode) => ({
    isDropTarget: dropTarget === node.id,
    onDragStart: (e: React.DragEvent) => {
      const ids = dragPayload(node)
      draggingRef.current = ids
      setFileNodeDrag(e, ids, ids.length > 1 ? `${ids.length} ${t('bulk.selected')}` : node.name)
    },
    onDragEnd: () => {
      draggingRef.current = []
      setDropTarget(null)
      clearDragState()
    },
    onDragOverFolder: (e: React.DragEvent) => {
      if (dragKind(e) !== 'filenode' || !folderTakesDrop(node.id)) return
      e.preventDefault()
      setDropTarget(node.id)
    },
    onDragLeaveFolder: () => setDropTarget((at) => (at === node.id ? null : at)),
    onDropOnFolder: (e: React.DragEvent) => {
      if (dragKind(e) !== 'filenode' || !folderTakesDrop(node.id)) return
      e.preventDefault()
      // Read before anything clears the module state the touch
      // fallback keeps the payload in.
      const ids = readFileNodeDrag(e) ?? draggingRef.current
      move(ids, node.id)
    },
  })

  const onDropNodes = (parentId: string | null) => move(draggingRef.current, parentId)
  return { dropping, uploadProps, rowProps, draggingRef, onDropNodes, move }
}

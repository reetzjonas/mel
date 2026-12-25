import { useState, type DragEvent } from 'react'

/**
 * A region that takes files dragged in from the desktop. Spread `handlers` on
 * it; `dropping` says when to show that it would. Null switches it off.
 */
export function useFileDrop(onFiles: ((files: File[]) => void) | null) {
  const [dropping, setDropping] = useState(false)
  if (!onFiles) return { dropping: false, handlers: {} }
  return {
    dropping,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      },
      onDragLeave: (e: DragEvent) => {
        // Leaving for a child is not leaving the region.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      },
      onDrop: (e: DragEvent) => {
        setDropping(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        onFiles([...e.dataTransfer.files])
      },
    },
  }
}

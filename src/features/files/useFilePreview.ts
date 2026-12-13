import { useNavigate, useSearch } from '@tanstack/react-router'
import type { FileNode } from '../../domain/file'

export function useFilePreview(children: FileNode[] | undefined, folderId: string | null) {
  const navigate = useNavigate()
  const { preview: previewId } = useSearch({ from: '/files' })
  /*
   * The previewed node as the listing currently has it, not as it was when it
   * was clicked. The pane can change the node itself — the executable bit —
   * and a snapshot taken on click would go on showing the old value after the
   * write came back.
   */
  const preview = previewId ? children?.find((node) => node.id === previewId) : undefined

  const openPreview = (node: FileNode) => {
    const search = (previous: { preview?: string }) => ({ ...previous, preview: node.id })
    if (folderId) void navigate({ to: '/files/$folderId', params: { folderId }, search })
    else void navigate({ to: '/files', search })
  }

  // Replace rather than push: opening a preview creates the history entry, so
  // browser Back and this visible Back control both return to the same list
  // without making a second Back reopen the file that was just closed.
  const closePreview = () => {
    const search = (previous: { preview?: string }) => ({ ...previous, preview: undefined })
    if (folderId)
      void navigate({ to: '/files/$folderId', params: { folderId }, search, replace: true })
    else void navigate({ to: '/files', search, replace: true })
  }

  const open = (node: FileNode) => {
    if (node.nodeType === 'directory')
      void navigate({
        to: '/files/$folderId',
        params: { folderId: node.id },
        search: (previous) => ({ ...previous, preview: undefined }),
      })
    else openPreview(node)
  }

  return { preview, previewId, open, closePreview }
}

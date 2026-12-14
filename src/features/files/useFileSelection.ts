import { PREF, readPref, writePref } from '../../lib/preferences'
import { useMemo, useState } from 'react'
import type { FileNode } from '../../domain/file'
import { isHidden } from '../../lib/fileTree'
import { useSelection } from '../../lib/selection'

export function useFileSelection(children: FileNode[] | undefined, folderId: string | null) {
  /**
   * Off by default so mel's own internal files (`.mel/`) stay out of the
   * way. Persisted per device (localStorage), like the conversation-view
   * toggle and the remote-image policy — a look-and-feel choice about this
   * browser, not an account preference, so it is not part of settings sync.
   */
  const [showHidden, setShowHidden] = useState(() => readPref(PREF.showHiddenFiles) === '1')
  const [filter, setFilter] = useState('')
  /*
   * Scoped to "this folder", so it must not silently carry over and hide
   * everything the moment the folder underneath it changes — the same
   * render-time reset the mailbox search box uses for its own query.
   */
  const [shownFolderId, setShownFolderId] = useState(folderId)
  if (shownFolderId !== folderId) {
    setShownFolderId(folderId)
    setFilter('')
  }
  /*
   * The one array everything below reads instead of `children` — not just
   * the row `.map()`. Shift-click range selection also indexes into it
   * (`toggle`), and filtering only at render time would let a range or a
   * bulk action reach a file that was never drawn on screen.
   */
  const shownChildren = showHidden ? children : children?.filter((n) => !isHidden(n))
  const needle = filter.trim().toLowerCase()
  const visibleChildren = needle
    ? shownChildren?.filter((n) => n.name.toLowerCase().includes(needle))
    : shownChildren
  /*
   * Each row is its own id, both for the anchor/range math and for what
   * actually gets selected — unlike Mail, where one row can be a whole
   * conversation.
   */
  const selectionRows = useMemo(
    () => (visibleChildren ?? []).map((n) => ({ key: n.id, ids: [n.id] })),
    [visibleChildren],
  )
  const selection = useSelection(selectionRows)

  const toggleHidden = () =>
    setShowHidden((on) => {
      const next = !on
      writePref(PREF.showHiddenFiles, next ? '1' : '0')
      return next
    })

  return { visibleChildren, filter, setFilter, showHidden, toggleHidden, selection }
}

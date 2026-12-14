import { create } from 'zustand'

/** UI state the mail screens share across routes that are siblings, not parent and child. */
interface MailUiState {
  /*
   * Mobile folder drawer. The trigger sits in the mailbox route while the
   * drawer itself is rendered by the mail layout above it.
   */
  folderDrawerOpen: boolean
  setFolderDrawerOpen: (open: boolean) => void
  /*
   * The message metadata dialog. Kept in a store so the keyboard shortcuts can
   * see it: they are single keys, and `e` archiving the message *behind* an
   * open dialog is not something anyone means to do.
   */
  messageDetailsOpen: boolean
  setMessageDetailsOpen: (open: boolean) => void
  /*
   * Mail's bulk selection itself lives in `useSelection` (`lib/selection.ts`),
   * local to `mail.$mailboxId.tsx` where the row list it indexes into is
   * known. This is only the one signal that has to cross a boundary that
   * hook can't reach on its own: `MailboxSidebar` renders in the *parent*
   * route (`mail.tsx`), a sibling of the route holding the selection, not a
   * descendant of it, so dropping a dragged selection onto a folder there
   * can't call into the hook directly. Bumping this counter is what tells
   * that selection to clear itself, the way the local mailboxId/filter
   * change already does internally.
   */
  mailSelectionClearSignal: number
  clearMailSelection: () => void
}

export const useMailUi = create<MailUiState>((set) => ({
  folderDrawerOpen: false,
  setFolderDrawerOpen: (folderDrawerOpen) => set({ folderDrawerOpen }),
  messageDetailsOpen: false,
  setMessageDetailsOpen: (messageDetailsOpen) => set({ messageDetailsOpen }),
  mailSelectionClearSignal: 0,
  clearMailSelection: () =>
    set((s) => ({ mailSelectionClearSignal: s.mailSelectionClearSignal + 1 })),
}))

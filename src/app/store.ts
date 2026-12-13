import { create } from 'zustand'
import type { ComposeInit } from '../domain/compose'
import {
  conversationView,
  onConversationViewChange,
  setConversationView,
} from '../lib/conversationView'
import { onNotice, type Notice } from '../services/notices'

/**
 * A message handed from the reading pane to the filter rules form.
 *
 * Kept here rather than in the URL for the same reason the composer's init is:
 * it is a one-shot handover between two screens, not an address anyone should
 * be able to bookmark or reload into.
 */
export interface FilterSeed {
  /** The sender the new rule should match. */
  from: string
}

interface UiState {
  compose: ComposeInit | null
  openCompose: (init?: ComposeInit) => void
  closeCompose: () => void
  filterSeed: FilterSeed | null
  /** Set on the way into settings; the form clears it once it has read it. */
  setFilterSeed: (seed: FilterSeed | null) => void
  snackbar: Notice | null
  showSnackbar: (s: Notice, timeoutMs?: number) => void
  hideSnackbar: () => void
  helpOpen: boolean
  setHelpOpen: (open: boolean) => void
  /*
   * Mobile folder drawer. It lives here because the trigger sits in the
   * mailbox route while the drawer itself is rendered by the mail layout
   * above it — the two are siblings, not parent and child.
   */
  folderDrawerOpen: boolean
  setFolderDrawerOpen: (open: boolean) => void
  /*
   * The message metadata dialog. It lives here so the keyboard shortcuts can
   * see it: they are single keys, and `e` archiving the message *behind* an
   * open dialog is not something anyone means to do.
   */
  messageDetailsOpen: boolean
  setMessageDetailsOpen: (open: boolean) => void
  /*
   * Whether the mail list groups messages into conversations. Persisted in
   * localStorage, but mirrored here so flipping it in settings reaches the
   * mounted mail list — the two are in different routes.
   */
  conversationView: boolean
  setConversationView: (on: boolean) => void
  /** Bumped after unlocking encrypted accounts so live queries re-read. */
  unlockVersion: number
  bumpUnlock: () => void

  /*
   * Mail's bulk selection itself lives in `useSelection` (`lib/selection.ts`),
   * local to `mail.$mailboxId.tsx` where the row list it indexes into is
   * known. This is only the one signal that has to cross a boundary that
   * hook can't reach on its own: `MailboxSidebar` renders in the *parent*
   * route (`mail.tsx`), a sibling of the route holding the selection, not a
   * descendant of it, so dropping a dragged selection onto a folder there
   * can't call into the hook directly. Bumping this (the same shape as
   * `unlockVersion` above) is what tells that selection to clear itself,
   * the way the local mailboxId/filter change already does internally.
   */
  mailSelectionClearSignal: number
  clearMailSelection: () => void
}

let snackbarTimer: ReturnType<typeof setTimeout> | null = null

export const useUi = create<UiState>((set) => ({
  compose: null,
  openCompose: (init = {}) => set({ compose: init }),
  closeCompose: () => set({ compose: null }),
  filterSeed: null,
  setFilterSeed: (filterSeed) => set({ filterSeed }),
  snackbar: null,
  showSnackbar: (snackbar, timeoutMs = 10_000) => {
    if (snackbarTimer) clearTimeout(snackbarTimer)
    snackbarTimer = setTimeout(() => set({ snackbar: null }), timeoutMs)
    set({ snackbar })
  },
  hideSnackbar: () => {
    if (snackbarTimer) clearTimeout(snackbarTimer)
    set({ snackbar: null })
  },
  helpOpen: false,
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  folderDrawerOpen: false,
  setFolderDrawerOpen: (folderDrawerOpen) => set({ folderDrawerOpen }),
  messageDetailsOpen: false,
  setMessageDetailsOpen: (messageDetailsOpen) => set({ messageDetailsOpen }),
  conversationView: conversationView(),
  // The state follows through the listener below, wherever the change came from.
  setConversationView: (on) => setConversationView(on),
  unlockVersion: 0,
  bumpUnlock: () => set((s) => ({ unlockVersion: s.unlockVersion + 1 })),

  mailSelectionClearSignal: 0,
  clearMailSelection: () =>
    set((s) => ({ mailSelectionClearSignal: s.mailSelectionClearSignal + 1 })),
}))

// Services raise notices without knowing about this store; here is where they surface.
onNotice((notice) => useUi.getState().showSnackbar(notice))
// A pulled settings change sets the preference below the UI; mirror it for the mail list.
onConversationViewChange((on) => useUi.setState({ conversationView: on }))

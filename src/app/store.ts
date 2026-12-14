import { create } from 'zustand'
import type { ComposeInit } from '../domain/compose'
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
  /** Bumped after unlocking encrypted accounts so live queries re-read. */
  unlockVersion: number
  bumpUnlock: () => void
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
  unlockVersion: 0,
  bumpUnlock: () => set((s) => ({ unlockVersion: s.unlockVersion + 1 })),
}))

// Services raise notices without knowing about this store; here is where they surface.
onNotice((notice) => useUi.getState().showSnackbar(notice))

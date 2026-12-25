/**
 * Everything mel keeps in localStorage, and the only module that touches it.
 *
 * Each preference keeps its own accessor (theme.ts, conversationView.ts,
 * hiddenCalendars.ts, ...) with its parsing and its change events. What lives
 * here is the key each one is stored under, so two modules can never disagree
 * about it, and the storage access itself: localStorage throws in some
 * private windows and when it is full, and a preference that cannot be read
 * or kept must never take a screen down with it. A failed read is "nothing
 * stored"; a failed write is simply not kept.
 */

export const PREF = {
  theme: 'mel:theme',
  themeTuning: 'mel:theme-tuning',
  lang: 'mel:lang',
  conversations: 'mel:conversations',
  images: 'mel:images',
  undoSend: 'mel:undo-send',
  showHiddenFiles: 'mel:files:showHidden',
  pushDeviceId: 'mel:pushDeviceId',
} as const

const PANEL_WIDTH_PREFIX = 'mel:panel:'

/** Keys made per panel or per account. */
export const prefKey = {
  panelWidth: (panelId: string) => `${PANEL_WIDTH_PREFIX}${panelId}` as const,
  hiddenCalendars: (accountId: string) => `mel:cal:hidden:${accountId}` as const,
  /** When new-mail notifications last looked at the inbox. */
  notified: (accountId: string) => `mel:notified:${accountId}` as const,
  /** Which calendar reminders were already shown. */
  reminded: (accountId: string) => `mel:reminded:${accountId}` as const,
}

export type PrefKey =
  (typeof PREF)[keyof typeof PREF] | ReturnType<(typeof prefKey)[keyof typeof prefKey]>

export function readPref(key: PrefKey): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Store a value; null forgets the key. */
export function writePref(key: PrefKey, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* private window, or the quota is full: the preference does not last */
  }
}

/** Whether any panel has a width stored on this device. */
export function hasPanelWidths(): boolean {
  return panelWidthKeys().length > 0
}

/**
 * Forget every stored panel width, including panels not mounted right now —
 * there is no list of panel ids to walk, so the prefix is what finds them.
 */
export function forgetPanelWidths(): void {
  for (const key of panelWidthKeys()) writePref(key, null)
}

function panelWidthKeys(): Array<ReturnType<typeof prefKey.panelWidth>> {
  try {
    const keys: Array<ReturnType<typeof prefKey.panelWidth>> = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(PANEL_WIDTH_PREFIX))
        keys.push(prefKey.panelWidth(key.slice(PANEL_WIDTH_PREFIX.length)))
    }
    return keys
  } catch {
    return []
  }
}

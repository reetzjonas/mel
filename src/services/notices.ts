/**
 * Short messages for the person, raised by services that run outside React.
 *
 * Services sit below the UI and must not reach into its store, so they hand a
 * notice to whoever listens; the app shell's store shows it as a snackbar.
 */
export interface Notice {
  message: string
  actionLabel?: string
  action?: () => void
}

const listeners = new Set<(notice: Notice) => void>()

export function onNotice(listener: (notice: Notice) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function notify(notice: Notice): void {
  for (const listener of listeners) listener(notice)
}

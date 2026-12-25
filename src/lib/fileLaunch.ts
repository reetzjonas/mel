/*
 * Files the operating system hands to the installed app (File Handling API,
 * Chromium on the desktop only). Elsewhere `launchQueue` is absent and nothing
 * here does anything.
 */

interface LaunchQueue {
  setConsumer(consumer: (params: { files?: readonly FileSystemHandle[] }) => void): void
}

export type OpenedFileKind = 'message' | 'events' | 'contacts'

/** By extension: a file manager's idea of the type is empty more often than not. */
export function openedFileKind(name: string): OpenedFileKind | null {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase()
  if (extension === 'eml') return 'message'
  if (extension === 'ics') return 'events'
  if (extension === 'vcf' || extension === 'vcard') return 'contacts'
  return null
}

/**
 * Calls back with the files each launch brings, including one that came
 * before this was called: the browser holds launches until someone listens.
 */
export function onFilesOpened(listener: (files: File[]) => void): void {
  const queue = (window as { launchQueue?: LaunchQueue }).launchQueue
  queue?.setConsumer(({ files }) => {
    const handles = (files ?? []).filter((h): h is FileSystemFileHandle => h.kind === 'file')
    // An ordinary launch arrives here too, without any.
    if (!handles.length) return
    void Promise.allSettled(handles.map((h) => h.getFile())).then((results) =>
      listener(results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))),
    )
  })
}

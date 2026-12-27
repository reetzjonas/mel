/*
 * Keeping the notes read model in step with the files the notes actually are.
 *
 * FileNode carries no room for a note's own fields — a node has a name, a
 * size, a type and two timestamps — so the list cannot be drawn from the tree
 * alone. Every note's text is read once into `db.notes`, and read again only
 * when the file node's blob or metadata changes. That is the same delta the file
 * tree already syncs, so nothing here asks the server anything the Files app
 * was not going to ask anyway.
 */

import type { FileNode } from '../domain/file'
import type { Note } from '../domain/note'
import { parseNote } from '../lib/noteFile'
import type { FilesProvider } from '../providers/types'
import { db, type NoteRow } from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'
import { pendingNotes } from './pending'

/** The folder notes live in, at the top level of the account. */
export const NOTES_FOLDER = 'Notes'
/** The one file that makes a folder a note. */
export const NOTE_FILE = 'note.md'
/** What a note file is written as; a plain text type, readable anywhere. */
export const NOTE_TYPE = 'text/markdown'

export function noteRow(accountId: string, note: Note): NoteRow {
  return {
    accountId,
    id: note.id,
    pinned: note.pinned ? 1 : 0,
    modified: note.modified,
    payload: sealPlain(note),
  }
}

/** Every file node of the account, decoded. */
export async function fileTree(accountId: string): Promise<FileNode[]> {
  const rows = await db.files.where('accountId').equals(accountId).toArray()
  return rows.map((r) => openEnvelope(r.payload))
}

/** The Notes folder, if the account has one yet. */
export function notesRoot(nodes: FileNode[]): FileNode | undefined {
  return nodes.find(
    (n) => n.parentId === null && n.nodeType === 'directory' && n.name === NOTES_FOLDER,
  )
}

/**
 * A note's folder and its `note.md`, for every note under the root.
 *
 * A folder without a `note.md` is not a note: the Notes folder is an ordinary
 * folder that any client can write to, and something else that ends up in
 * there should be left alone rather than shown as an empty note.
 */
export function noteFolders(
  nodes: FileNode[],
  rootId: string,
): Array<{ folder: FileNode; file: FileNode }> {
  const out: Array<{ folder: FileNode; file: FileNode }> = []
  for (const folder of nodes) {
    if (folder.parentId !== rootId || folder.nodeType !== 'directory') continue
    const file = nodes.find(
      (n) => n.parentId === folder.id && n.nodeType === 'file' && n.name === NOTE_FILE,
    )
    if (file) out.push({ folder, file })
  }
  // Oldest first, so that of two notes carrying the same id the original is
  // the one that keeps it, on every device.
  return out.sort((a, b) => a.folder.created.localeCompare(b.folder.created))
}

/** Files sitting beside a note, which is where its images are. */
export function noteAttachments(nodes: FileNode[], folderId: string): FileNode[] {
  return nodes.filter(
    (n) => n.parentId === folderId && n.nodeType === 'file' && n.name !== NOTE_FILE,
  )
}

/**
 * Read the notes folder into `db.notes`.
 *
 * Called after the file tree has synced — on its own it would work from a
 * stale tree and miss exactly the note that just changed.
 */
export async function reconcileNotes(accountId: string, files: FilesProvider): Promise<void> {
  await readNotes(accountId, await fileTree(accountId), files)
}

export async function readNotes(
  accountId: string,
  nodes: FileNode[],
  files: FilesProvider,
): Promise<void> {
  const rows = await db.notes.where('accountId').equals(accountId).toArray()
  const known = new Map(rows.map((r) => [r.id, openEnvelope(r.payload)]))

  const root = notesRoot(nodes)
  const found = root ? noteFolders(nodes, root.id) : []
  const seen = new Set<string>()
  const { saving, deleting } = await pendingNotes(accountId)

  for (const { folder, file } of found) {
    if (deleting.has(folder.id)) continue
    const unsaved = [...known.values()].find((n) => n.folderId === folder.id && saving.has(n.id))
    if (unsaved) {
      seen.add(unsaved.id)
      continue
    }
    // Stalwart can replace the blob without bumping `modified`. Older cached
    // notes have no blob marker and are read once to pick it up.
    const unchanged = [...known.values()].find(
      (n) =>
        n.folderId === folder.id &&
        n.fileId === file.id &&
        n.fileBlobId === file.blobId &&
        n.modified === file.modified,
    )
    if (unchanged) {
      seen.add(unchanged.id)
      continue
    }
    const blob = await files.readFile(file)
    if (!blob) {
      /*
       * A blob that will not come right now — offline mid-sync, a server
       * hiccup — is not a deleted note. Without counting it as seen, the pass
       * below would take the last text that *was* read away as well, and the
       * note would vanish from the list while its folder sits on the server.
       */
      const existing = [...known.values()].find((n) => n.folderId === folder.id)
      if (existing) seen.add(existing.id)
      continue
    }
    const parsed = parseNote(await blob.text(), {
      folderId: folder.id,
      fileId: file.id,
      folderName: folder.name,
      modified: file.modified,
    })
    // A copied note folder carries the original's id. Shown under its own, it
    // is written into the file with the copy's next save.
    const note = seen.has(parsed.id) ? { ...parsed, id: folder.id } : parsed
    seen.add(note.id)
    // Its first save is under way and has not told the row about the folder yet.
    if (saving.has(note.id)) continue
    await db.notes.put(noteRow(accountId, { ...note, fileBlobId: file.blobId }))
  }

  /*
   * Rows whose folder is gone go too — but never a note that has not been
   * written yet. One jotted down offline has no folder on the server, and its
   * outbox action is what will create it; deleting it here would throw away
   * what somebody just wrote.
   */
  for (const row of rows) {
    const note = known.get(row.id)
    if (seen.has(row.id) || saving.has(row.id) || !note?.folderId) continue
    await db.notes.delete([accountId, row.id])
  }
}

/**
 * Give up a note's unsaved text for what the server has.
 *
 * Without its blob id the next pass reads the file again. A note that never
 * reached the server has nothing to go back to.
 */
export async function forgetUnsavedText(accountId: string, noteId: string): Promise<void> {
  const row = await db.notes.get([accountId, noteId])
  if (!row) return
  const note: Note = openEnvelope(row.payload)
  if (note.folderId) await db.notes.put(noteRow(accountId, { ...note, fileBlobId: undefined }))
  else await db.notes.delete([accountId, noteId])
}

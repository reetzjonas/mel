import { saveNoteFile } from '../noteWriter'
import type { Handlers } from '../outbox'

export const noteHandlers = {
  async 'note.save'({ accountId, conn, need }, action) {
    await saveNoteFile(accountId, need(conn.files, 'files'), action.noteId)
  },
  async 'note.destroy'({ conn, need, failureError }, action) {
    const files = need(conn.files, 'files')
    // Deepest first: the server refuses a folder that still has children,
    // and a note's folder holds its text and its images.
    const children = await files.listChildren(action.folderId)
    if (children.length) {
      const failure = await files.destroyNodes(children.map((c) => c.id))
      if (failure && failure.type !== 'notFound') throw failureError(failure)
    }
    const failure = await files.destroyNodes([action.folderId])
    if (failure && failure.type !== 'notFound') throw failureError(failure)
  },
} satisfies Partial<Handlers>

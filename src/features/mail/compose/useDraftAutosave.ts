import type { Editor } from '@tiptap/react'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useUi } from '../../../app/store'
import type { ComposeInit } from '../../../domain/compose'
import type { Identity } from '../../../domain/identity'
import { t } from '../../../lib/i18n'
import { discardDraft, saveDraft } from '../../../services/send'
import { syncAccount } from '../../../sync/engine'
import { afterDraftSave, toOutgoingEmail, type ComposeForm } from './composeForm'

/**
 * The draft this window owns: whether it has unsaved edits, the 2.5 s
 * autosave, the Save button and the delete button. See docs/notes/drafts.md.
 */
export function useDraftAutosave({
  accountId,
  init,
  editor,
  form,
  identity,
  encrypt,
  editRevision,
  onError,
  onClose,
}: {
  accountId: string
  init: ComposeInit
  editor: Editor | null
  form: ComposeForm
  identity: Identity | undefined
  /** An encrypted message is meant not to be readable on the server, so it is not stored. */
  encrypt: boolean
  /** Bumped on every edit of the text, so the timer is re-armed by typing. */
  editRevision: number
  onError: (message: string | null) => void
  onClose: () => void
}) {
  const { showSnackbar } = useUi()
  const navigate = useNavigate()
  // Whatever the app is showing behind this window; `strict: false` because
  // compose is mounted by the shell and knows nothing about the route.
  const routeParams = useParams({ strict: false }) as { mailboxId?: string; emailId?: string }
  const routeRef = useRef(routeParams)
  // Latest ref, during render on purpose — see shortcuts.ts for the reasoning.
  // Compose is mounted by the shell and outlives any one route.
  // oxlint-disable-next-line refs
  routeRef.current = routeParams

  const [draftSaved, setDraftSaved] = useState(false)
  /*
   * Anything the window was opened with is *not* a change: reopening a draft
   * and closing it again must not rewrite it (every autosave replaces the
   * message, so an idle reopen would churn through draft ids for nothing).
   */
  const [dirty, setDirty] = useState(false)
  /** Counts the edits, so a save cannot clear `dirty` for a keystroke that
   *  happened while it was in flight. */
  const changeSeq = useRef(0)
  const markDirty = () => {
    changeSeq.current += 1
    setDirty(true)
  }
  /** The draft this window owns: reopened, or created by the first save. */
  const draftId = useRef<string | null>(init.draftId ?? null)
  /** The same fact, as state: a ref cannot make the delete button appear. */
  const [hasDraft, setHasDraft] = useState(Boolean(init.draftId))
  const [saving, setSaving] = useState(false)
  /*
   * Saves run one after another. Each one *replaces* the draft (create plus
   * destroy in one Email/set), so two overlapping calls would each replace the
   * other's message and leave a copy behind — and an explicit save that
   * happened to land on an autosave would otherwise have to report a failure
   * that never occurred.
   */
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  /**
   * Keeps the reading pane on the draft after a save.
   *
   * Saving a draft is create-plus-destroy, not an update: RFC 8621 Emails are
   * immutable apart from `mailboxIds` and `keywords`, so the message gets a
   * **new id** every time. The pane behind this window is routed to the old
   * one, which the next sync deletes — so it emptied out mid-edit instead of
   * following along.
   *
   * The sync is awaited first: routing to an id no row carries yet renders
   * "message not found" until the push-driven sync happens to catch up.
   * `replace`, because the message the previous entry names no longer exists.
   */
  async function followDraft(oldId: string, newId: string) {
    const { mailboxId, emailId } = routeRef.current
    if (!mailboxId || emailId !== oldId) return
    await syncAccount(accountId).catch(() => {})
    await navigate({
      to: '/mail/$mailboxId/$emailId',
      params: { mailboxId, emailId: newId },
      replace: true,
    })
  }

  /**
   * Writes the current fields into the draft this window owns — the one thing
   * the 2.5 s autosave writes, so every automatic save captures the same
   * fields.
   *
   * Attachments and pictures included: one staged only locally is uploaded
   * on the first save that carries it (see `saveDraft`).
   */
  const storeDraft = (): Promise<boolean> => {
    const run = async () => {
      if (!identity || !editor) return false
      const seq = changeSeq.current
      const fields = toOutgoingEmail(form, { html: editor.getHTML(), text: editor.getText() }, init)
      const result = await saveDraft(accountId, identity, fields, draftId.current)
      const { draftId: id, moved } = afterDraftSave(draftId.current, result)
      draftId.current = id
      if (result.ok) {
        if (moved) await followDraft(moved.from, moved.to)
        setHasDraft(true)
        setDraftSaved(true)
        // Anything typed while this was in flight is still unsaved, and the
        // next autosave has to pick it up.
        if (changeSeq.current === seq) setDirty(false)
      }
      return result.ok
    }
    const next = queue.current.then(run, run)
    queue.current = next
    return next
  }
  // The autosave timer is armed by its deps and not re-armed per render, so
  // it must not close over a stale copy of this function.
  const storeDraftRef = useRef(storeDraft)
  // oxlint-disable-next-line refs
  storeDraftRef.current = storeDraft

  // Draft autosave: 2.5 s after the last change. Not while encrypting: a draft
  // is stored on the server as it is, and this one is meant not to be readable
  // there.
  useEffect(() => {
    if (!dirty || encrypt) return
    const timer = setTimeout(() => void storeDraftRef.current(), 2500)
    return () => clearTimeout(timer)
  }, [
    dirty,
    encrypt,
    form.to,
    form.cc,
    form.bcc,
    form.subject,
    editRevision,
    form.identityId,
    form.requestReceipt,
    identity,
    accountId,
    editor,
    init.inReplyTo,
    init.references,
  ])

  /**
   * Save on demand. The autosave only fires 2.5 s after the last change, which
   * is invisible from outside — closing the window inside that window dropped
   * the edit with nothing to show for it, and there was no way to make sure.
   */
  async function saveNow() {
    if (!navigator.onLine) {
      onError(t('compose.saveOffline'))
      return
    }
    setSaving(true)
    onError(null)
    const ok = await storeDraft()
    setSaving(false)
    if (!ok) onError(t('compose.saveFailed'))
  }

  /** Throws the stored draft away and closes — the counterpart to sending it. */
  async function deleteDraft() {
    const id = draftId.current
    if (!id) return
    draftId.current = null
    setHasDraft(false)
    await discardDraft(accountId, id)
    onClose()
    showSnackbar({ message: t('compose.draftDeleted') }, 4000)
  }

  /** Waits for a save still in flight, then names the draft a send should destroy. */
  async function settledDraftId(): Promise<string | null> {
    await queue.current.catch(() => {})
    return draftId.current
  }

  return {
    dirty,
    draftSaved,
    hasDraft,
    saving,
    markDirty,
    saveNow,
    deleteDraft,
    settledDraftId,
  }
}

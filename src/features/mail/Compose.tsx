import Placeholder from '@tiptap/extension-placeholder'
import { EditorContent, Extension, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useRef, useState } from 'react'
import type { ComposeInit } from '../../domain/compose'
import { t } from '../../lib/i18n'
import { DialogHeader } from '../../ui/DialogHeader'
import { Icon } from '../../ui/Icon'
import { Tooltip } from '../../ui/Tooltip'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { WhenDialog } from '../../ui/WhenDialog'
import { ComposeToolbar } from './ComposeToolbar'
import { SecurityNotices, SecurityToggles } from './ComposeSecurity'
import { useSecureProtocols } from './secureSend'
import { InlineImage } from './composeImage'
import { useCanSend, useMaxSendDelay } from './hooks'
import { AttachmentList } from './compose/AttachmentList'
import {
  allRecipients,
  effectiveSecure,
  splitFiles,
  type ComposeField,
} from './compose/composeForm'
import { fieldRowClass } from './compose/fieldRow'
import { Signature } from './compose/signature'
import { RecipientRow } from './compose/RecipientRow'
import { useComposeAttachments } from './compose/useComposeAttachments'
import { useComposeForm } from './compose/useComposeForm'
import { useComposeSend } from './compose/useComposeSend'
import { useDraftAutosave } from './compose/useDraftAutosave'
import { useQuotedOriginal } from './compose/useQuotedOriginal'
import { useSignature } from './compose/useSignature'

export function Compose({
  accountId,
  init,
  onClose,
}: {
  accountId: string
  init: ComposeInit
  onClose: () => void
}) {
  const canSend = useCanSend()
  const maxSendDelay = useMaxSendDelay()
  /** The latest moment that can be picked, fixed when the picker is opened. */
  const [scheduleUntil, setScheduleUntil] = useState<Date | null>(null)
  const { form, dispatch, identities, identity } = useComposeForm(accountId, init)
  const protocols = useSecureProtocols(accountId, identity?.email)
  const secure = effectiveSecure(form, protocols ?? [])
  const showSecurity = Boolean(protocols?.length || secure.encrypt || secure.sign)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const initialFocus = useRef<HTMLElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus, onClose })
  const [editRevision, setEditRevision] = useState(0)

  /*
   * What the editor's paste, drop, keyboard and update handlers call. The
   * editor is built once, so they reach the current functions through this
   * ref rather than closing over the first render's copies.
   */
  const handlers = useRef({
    insertImages: (_files: File[], _at?: number) => {},
    attach: (_files: File[]) => {},
    send: () => {},
    edited: () => {},
  })

  const editor = useEditor({
    extensions: [
      // Link lives in StarterKit itself (v3) — a second, separately imported
      // Link extension registered under the same name and Tiptap warned about
      // it on every mount. Configuring the bundled one is the fix, not a
      // second import.
      StarterKit.configure({ link: { openOnClick: false } }),
      Placeholder.configure({ placeholder: t('compose.placeholder') }),
      InlineImage,
      Signature,
      // Ahead of StarterKit's hard break, which claims Mod-Enter as well.
      Extension.create({
        name: 'sendShortcut',
        priority: 1000,
        addKeyboardShortcuts: () => ({
          'Mod-Enter': () => {
            handlers.current.send()
            return true
          },
        }),
      }),
    ],
    editorProps: {
      handlePaste: (_view, event) => {
        const { images, others } = splitFiles(event.clipboardData?.files)
        if (!images.length && !others.length) return false
        if (images.length) handlers.current.insertImages(images)
        if (others.length) handlers.current.attach(others)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const { images, others } = splitFiles(event.dataTransfer?.files)
        if (!images.length && !others.length) return false
        event.preventDefault()
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        if (images.length) handlers.current.insertImages(images, at)
        if (others.length) handlers.current.attach(others)
        setDragging(false)
        return true
      },
    },
    // A reopened draft is its own whole content; a reply gets an empty
    // paragraph above the quote for the answer to go in.
    content: init.bodyHtml ?? (init.quotedHtml ? `<p></p>${init.quotedHtml}` : ''),
    autofocus: init.draftId ? 'end' : init.to?.length ? 'start' : false,
    // The toolbar's pressed state (bold/italic/…) depends on where the cursor
    // is, not just on what was typed — moving into already-bold text has to
    // flip the button with no content change at all.
    onUpdate: () => {
      handlers.current.edited()
      setEditRevision((r) => r + 1)
    },
    onSelectionUpdate: () => setEditRevision((r) => r + 1),
  })

  useSignature(editor, identity, init)
  const checkingOriginal = useQuotedOriginal(editor, init.quoteSource, dispatch)
  const draft = useDraftAutosave({
    accountId,
    init,
    editor,
    form,
    identity,
    encrypt: secure.encrypt || checkingOriginal,
    editRevision,
    onError: setError,
    onClose,
  })
  const { attach, removeAttachment, insertImages } = useComposeAttachments({
    accountId,
    editor,
    inlineImages: form.inlineImages,
    dispatch,
    markDirty: draft.markDirty,
  })
  const { send, busy } = useComposeSend({
    accountId,
    init,
    editor,
    form,
    identity,
    secure,
    checkingOriginal,
    settledDraftId: draft.settledDraftId,
    onError: setError,
    onClose,
  })

  // oxlint-disable-next-line refs
  handlers.current = {
    insertImages: (files, at) => void insertImages(files, at),
    attach: (files) => void attach(files),
    send: () => void send(),
    edited: draft.markDirty,
  }

  /** A user's edit of one of the form's text fields: marks the draft unsaved. */
  const change = (field: ComposeField) => (value: string) => {
    draft.markDirty()
    dispatch({ type: 'set', field, value })
  }

  function dropOnPanel(event: React.DragEvent) {
    // The editor takes its own drops (pictures go where they are dropped);
    // anywhere else in the window, a dropped file is an attachment.
    setDragging(false)
    // Already taken by the editor, which prevents the default of what it handles.
    if (event.nativeEvent.defaultPrevented || !event.dataTransfer.files.length) return
    event.preventDefault()
    void attach(event.dataTransfer.files)
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-6"
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      {/*
       * `sm:h-auto` used to size the panel to its content, so a short message
       * left the editor at little more than one line and a lot of visibly
       * empty space below it before the footer — the body never got to use
       * the room the panel already had. A real height instead of `auto` makes
       * the editor's `flex-1` below unambiguous: it fills exactly what's left
       * after the fixed header fields, in every browser, not just when there
       * happens to be enough content to reach the max-height on its own.
       */}
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={init.draftId ? t('compose.editDraft') : t('compose.new')}
        className="animate-rise relative flex h-full w-full flex-col bg-raised sm:h-[min(640px,75vh)] sm:max-w-2xl sm:rounded-panel sm:shadow-overlay sm:ring-1 sm:ring-line"
        style={mobileViewport ? { height: `${mobileViewport.height}px` } : undefined}
        onKeyDown={(e) => {
          // The editor handles its own (see `sendShortcut`); this covers the fields.
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) {
            e.preventDefault()
            void send()
          }
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          // Leaving for a child is not leaving the window.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={dropOnPanel}
      >
        {dragging && (
          <div
            className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-panel border-2 border-dashed border-accent bg-accent-wash/70 text-sm font-medium text-accent"
            aria-hidden
          >
            {t('compose.dropFiles')}
          </div>
        )}
        <DialogHeader
          title={init.draftId ? t('compose.editDraft') : t('compose.new')}
          closeLabel={t('compose.discard')}
          onClose={onClose}
          action={
            <button
              type="button"
              onClick={() => void send()}
              disabled={busy || !canSend || checkingOriginal}
              title={canSend ? undefined : t('caps.unsupported.submission')}
              className="text-sm font-semibold text-ink-muted hover:text-accent disabled:text-ink-subtle"
            >
              {t('compose.send')}
            </button>
          }
        />

        {/*
         * Recipient/subject/toolbar are fixed chrome, not part of the scroll
         * region: they used to share the editor's `overflow-y-auto` box, which
         * clipped the To field's focus ring against the box's own top edge —
         * an outline needs a few pixels of room around the element, and a
         * scroll container clips anything past its own bounds, ring included.
         * Only the message body scrolls now, and it fills whatever height is
         * left instead of stopping at a fixed min-height.
         *
         * No extra top padding needed here for the header's border above: the
         * first field row's own `py-1` (see `fieldRowClass`) already covers
         * it, on top of the header's own py-2.5.
         */}
        <div
          ref={(element) => {
            initialFocus.current = element?.querySelector('input') ?? null
          }}
          className="shrink-0 px-4"
        >
          {identities.length > 1 && (
            <div className={fieldRowClass}>
              <span className="w-10 shrink-0 text-xs text-ink-subtle" aria-hidden>
                {t('compose.from')}
              </span>
              <select
                aria-label={t('compose.from')}
                value={form.identityId}
                onChange={(e) => change('identityId')(e.target.value)}
                className="min-h-11 min-w-0 flex-1 border-0 bg-transparent px-0 py-2 text-sm outline-none sm:min-h-0"
              >
                {identities.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name ? `${i.name} <${i.email}>` : i.email}
                  </option>
                ))}
              </select>
            </div>
          )}

          <RecipientRow
            accountId={accountId}
            label={t('compose.to')}
            placeholder={t('compose.to')}
            value={form.to}
            onChange={change('to')}
            autoFocus={!init.to?.length}
            trailing={
              <span className="flex shrink-0 gap-2 text-xs text-ink-muted">
                {!form.showCc && (
                  <button
                    type="button"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-ink"
                    onClick={() => dispatch({ type: 'showCc' })}
                  >
                    {t('compose.cc')}
                  </button>
                )}
                {!form.showBcc && (
                  <button
                    type="button"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-ink"
                    onClick={() => dispatch({ type: 'showBcc' })}
                  >
                    {t('compose.bcc')}
                  </button>
                )}
              </span>
            }
          />
          {form.showCc && (
            <RecipientRow
              accountId={accountId}
              label={t('compose.cc')}
              placeholder={t('compose.cc')}
              value={form.cc}
              onChange={change('cc')}
            />
          )}
          {form.showBcc && (
            <RecipientRow
              accountId={accountId}
              label={t('compose.bcc')}
              placeholder={t('compose.bcc')}
              value={form.bcc}
              onChange={change('bcc')}
            />
          )}
          <div className={fieldRowClass}>
            <input
              className="min-h-11 w-full border-0 bg-transparent px-0 py-2 text-sm font-medium outline-none placeholder:text-ink-muted/60 sm:min-h-0"
              placeholder={t('compose.subject')}
              value={form.subject}
              onChange={(e) => change('subject')(e.target.value)}
            />
          </div>

          <ComposeToolbar editor={editor} onInsertImage={() => imageInput.current?.click()} />
          <input
            ref={imageInput}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            hidden
            onChange={(e) => {
              const { images, others } = splitFiles(e.target.files)
              if (images.length) void insertImages(images)
              if (others.length) void attach(others)
              e.target.value = ''
            }}
          />
        </div>

        {/*
         * Not `prose`/`prose-sm`: @tailwindcss/typography isn't installed, so
         * those classes were dead weight doing nothing. List, blockquote and
         * link styling for this editor lives in the global `.ProseMirror`
         * rules in index.css instead — Preflight resets ul/ol list-style
         * app-wide, which otherwise left the toolbar's own list buttons
         * inserting bullets and numbers that don't render as either.
         */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          <EditorContent editor={editor} className="flex h-full flex-col py-3 text-sm" />
          <AttachmentList attachments={form.attachments} onRemove={removeAttachment} />
        </div>

        {showSecurity && (
          <SecurityNotices
            key={secure.protocol}
            accountId={accountId}
            from={identity?.email}
            value={secure}
            available={protocols?.includes(secure.protocol)}
            blindCopy={Boolean(form.bcc.trim())}
            recipients={allRecipients(form)}
          />
        )}
        {error && <p className="px-4 py-1 text-sm text-danger">{error}</p>}

        <footer className="flex items-center gap-2 border-t border-line px-4 py-2.5">
          {!canSend && (
            <span className="text-xs text-ink-muted">{t('caps.unsupported.submission')}</span>
          )}
          <Tooltip label={t('compose.attach')}>
            <button
              type="button"
              aria-label={t('compose.attach')}
              onClick={() => fileInput.current?.click()}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-control p-2 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink sm:min-h-0 sm:min-w-0"
            >
              <Icon name="paperclip" size={16} />
            </button>
          </Tooltip>
          {canSend && maxSendDelay > 0 && (
            <Tooltip label={t('compose.sendLater')}>
              <button
                type="button"
                aria-label={t('compose.sendLater')}
                disabled={busy || checkingOriginal}
                onClick={() => setScheduleUntil(new Date(Date.now() + maxSendDelay * 1000))}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-control p-2 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-50 sm:min-h-0 sm:min-w-0"
              >
                <Icon name="clock" size={16} />
              </button>
            </Tooltip>
          )}
          <Tooltip label={t('receipt.request')}>
            <button
              type="button"
              aria-label={t('receipt.request')}
              aria-pressed={form.requestReceipt}
              onClick={() => {
                draft.markDirty()
                dispatch({ type: 'requestReceipt', value: !form.requestReceipt })
              }}
              className={`flex min-h-11 min-w-11 items-center justify-center rounded-control p-2 transition-colors sm:min-h-0 sm:min-w-0 ${
                form.requestReceipt
                  ? 'bg-accent-wash text-accent'
                  : 'text-ink-muted hover:bg-surface-2 hover:text-ink'
              }`}
            >
              <Icon name="receipt" size={16} />
            </button>
          </Tooltip>
          {showSecurity && (
            <SecurityToggles
              value={secure}
              protocols={[...new Set([...(protocols ?? []), secure.protocol])]}
              onChange={(value) => {
                setError(null)
                dispatch({ type: 'secure', value })
              }}
            />
          )}
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void attach(e.target.files)
              // Picking the same file again after removing it should still attach it.
              e.target.value = ''
            }}
          />
          {/* Only once the draft exists: throwing away a message that was
              never stored is what the close button already does. */}
          {draft.hasDraft && (
            <Tooltip label={t('compose.deleteDraft')}>
              <button
                type="button"
                aria-label={t('compose.deleteDraft')}
                onClick={() => void draft.deleteDraft()}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-control p-2 text-ink-muted transition-colors hover:bg-surface-2 hover:text-danger sm:min-h-0 sm:min-w-0"
              >
                <Icon name="trash" size={16} />
              </button>
            </Tooltip>
          )}
          {/* Says which of the two it is. "Draft saved" left standing over
              unsaved edits is exactly what made the autosave look broken. */}
          {(draft.dirty || draft.draftSaved) && (
            <span className="ml-auto text-xs text-ink-muted">
              {draft.dirty ? t('compose.unsavedChanges') : t('compose.draftSaved')}
            </span>
          )}
          <Tooltip label={t('compose.saveDraft')}>
            <button
              type="button"
              aria-label={t('compose.saveDraft')}
              onClick={() => void draft.saveNow()}
              // An encrypted message is not stored as a draft (see the autosave).
              disabled={draft.saving || busy || secure.encrypt || checkingOriginal}
              className={`${draft.dirty || draft.draftSaved ? '' : 'ml-auto '}flex min-h-11 min-w-11 items-center justify-center rounded-control p-2 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-50 sm:min-h-0 sm:min-w-0`}
            >
              <Icon name="save" size={16} />
            </button>
          </Tooltip>
        </footer>
      </div>
      {/* Beside the window, not in it: Ctrl+Enter there sends at once. */}
      {scheduleUntil && (
        <WhenDialog
          title={t('compose.sendLater')}
          confirmLabel={t('compose.schedule')}
          latest={scheduleUntil}
          onClose={() => setScheduleUntil(null)}
          onPick={(at) => {
            setScheduleUntil(null)
            void send(at)
          }}
        />
      )}
    </div>
  )
}

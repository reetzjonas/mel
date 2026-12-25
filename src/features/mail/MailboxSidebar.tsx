import { useMailUi } from './store'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { useUi } from '../../app/store'
import type { Account } from '../../domain/account'
import type { Mailbox } from '../../domain/mailbox'
import { t } from '../../lib/i18n'
import {
  createMailbox,
  deleteMailbox,
  mailboxDeleteCost,
  moveMailbox,
  renameMailbox,
} from '../../services/mailboxes'
import { bulkMove } from '../../services/mailActions'
import { syncAccount } from '../../sync/engine'
import { Icon, type IconName } from '../../ui/Icon'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { DialogHeader } from '../../ui/DialogHeader'
import { NameDialog } from '../../ui/NameDialog'
import { Tooltip } from '../../ui/Tooltip'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { useMobileLayout, usePopover, usePopoverPosition } from '../../ui/usePopover'
import { modalPanelClass, primaryButtonClass } from '../../ui/styles'
import {
  clearDragState,
  dragKind,
  draggableTouchClass,
  readMailDrag,
  setFolderDrag,
  suppressContextMenu,
} from '../../lib/dragAndDrop'
import { mailboxTree, moveTargets } from '../../lib/mailboxTree'
import { SyncStatus } from './SyncStatus'
import { useSentNeedsAttention } from './hooks'
import { useImportMessages } from './useImportMessages'

/** Stands for "no parent" in `dropTarget`, which otherwise holds folder ids. */
const TOP_DROP = '__top__'

const ROLE_ICONS: Record<string, IconName> = {
  inbox: 'inbox',
  drafts: 'draft',
  sent: 'send',
  archive: 'archive',
  junk: 'junk',
  trash: 'trash',
  snoozed: 'snooze',
}

type FolderAction = 'import' | 'rename' | 'newSub' | 'move' | 'delete'

type Dialog =
  | { kind: 'create'; parentId: string | null }
  | { kind: 'rename'; mailbox: Mailbox }
  | { kind: 'move'; mailbox: Mailbox; anchor: HTMLElement | null }
  | { kind: 'delete'; mailbox: Mailbox; children: number; mails: number }
  | null

function FolderMenu({
  mailbox,
  onAction,
}: {
  mailbox: Mailbox
  onAction: (a: FolderAction, anchor: HTMLElement | null) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  usePopover({ panel: ref, onClose: () => setOpen(false), enabled: open })

  const custom = mailbox.role === null
  const items: Array<[FolderAction, string, boolean]> = [
    ['import', t('eml.import'), mailbox.mayAddItems],
    ['rename', t('folder.rename'), custom && mailbox.mayRename],
    // Not under Inbox, Trash and friends: those carry meaning for the server
    // and other clients, and nesting user folders in them invites filters that
    // quietly misfire.
    ['newSub', t('folder.newSub'), custom && mailbox.mayCreateChild],
    // Re-parenting goes through the same Mailbox/set update as renaming, so it
    // is gated on the same right.
    ['move', t('folder.move'), custom && mailbox.mayRename],
    ['delete', t('folder.delete'), custom && mailbox.mayDelete],
  ]
  if (!items.some(([, , enabled]) => enabled)) return null

  return (
    <span ref={ref} className="relative">
      <Tooltip label={t('folder.menu')}>
        <button
          type="button"
          aria-label={t('folder.menu')}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setOpen((o) => !o)
          }}
          // `invisible`, not `hidden`: the button keeps its space in the row at
          // all times, so revealing it on hover cannot shove the unread count
          // or the folder name around. visibility:hidden also keeps it
          // unclickable and out of the accessibility tree until it is shown.
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-2 hover:text-ink lg:invisible lg:h-5 lg:w-5 lg:group-hover:visible lg:focus-visible:visible"
        >
          <Icon name="more" size={13} />
        </button>
      </Tooltip>
      {open && (
        <span className="animate-rise absolute top-full right-0 z-20 mt-1 w-40 overflow-hidden rounded-control bg-raised py-1 shadow-overlay ring-1 ring-line">
          {items
            .filter(([, , enabled]) => enabled)
            .map(([action, label]) => (
              <button
                key={action}
                type="button"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setOpen(false)
                  onAction(action, ref.current)
                }}
                className={`block min-h-11 w-full px-3 py-1.5 text-left text-sm transition-colors hover:bg-surface-2 lg:min-h-0 ${action === 'delete' ? 'text-danger' : ''}`}
              >
                {label}
              </button>
            ))}
        </span>
      )}
    </span>
  )
}

/** Target picker for moving a folder. Depth is shown so nesting stays readable. */
function MoveFolderDialog({
  mailbox,
  mailboxes,
  anchor,
  onPick,
  onClose,
}: {
  mailbox: Mailbox
  mailboxes: Mailbox[]
  anchor: HTMLElement | null
  onPick: (parentId: string | null) => void
  onClose: () => void
}) {
  const targets = moveTargets(mailboxes, mailbox)
  const panel = useRef<HTMLDivElement>(null)
  const mobile = useMobileLayout()
  const mobileViewport = useMobileViewport()
  const position = usePopoverPosition(anchor)
  useModal({ panel, onClose, enabled: mobile })
  usePopover({ panel, anchor, onClose })
  const depthOf = (m: Mailbox) =>
    mailboxTree(mailboxes).find((n) => n.mailbox.id === m.id)?.depth ?? 0
  const contents = (
    <>
      {mobile ? (
        <DialogHeader
          title={t('folder.moveTitle')}
          closeLabel={t('folder.cancel')}
          onClose={onClose}
        />
      ) : (
        <header className="shrink-0 border-b border-line px-4 py-3 sm:px-5">
          <h2 className="text-center text-sm font-semibold">{t('folder.moveTitle')}</h2>
        </header>
      )}
      <div className="max-h-72 space-y-px overflow-y-auto p-4">
        <p className="mb-2 truncate text-sm font-medium">{mailbox.name}</p>
        {mailbox.parentId !== null && (
          <button
            type="button"
            onClick={() => onPick(null)}
            className="block min-h-11 w-full truncate rounded-control px-2 py-1.5 text-left text-sm hover:bg-surface-2 lg:min-h-0"
          >
            {t('folder.moveTop')}
          </button>
        )}
        {targets.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onPick(m.id)}
            className="block min-h-11 w-full truncate rounded-control px-2 py-1.5 text-left text-sm hover:bg-surface-2 lg:min-h-0"
            style={{ paddingLeft: `${0.5 + depthOf(m) * 0.85}rem` }}
          >
            {m.name}
          </button>
        ))}
        {targets.length === 0 && mailbox.parentId === null && (
          <p className="text-xs text-ink-subtle">{t('folder.moveNowhere')}</p>
        )}
      </div>
    </>
  )

  if (!mobile) {
    return (
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label={`${t('folder.moveTitle')} ${mailbox.name}`}
        className="animate-rise fixed z-50 flex w-80 flex-col overflow-hidden rounded-control bg-raised shadow-overlay ring-1 ring-line"
        style={position ?? undefined}
      >
        {contents}
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-6"
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label={`${t('folder.moveTitle')} ${mailbox.name}`}
        className={`${modalPanelClass} max-w-md max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
      >
        {contents}
      </div>
    </div>
  )
}

export function MailboxSidebar({ account, mailboxes }: { account: Account; mailboxes: Mailbox[] }) {
  const accountId = account.id
  const navigate = useNavigate()
  // Not `Route.useParams()`: this sidebar renders next to any mail route,
  // including ones with no mailboxId (the empty state), so the read has to
  // tolerate not matching at all rather than assume the mailbox route.
  const { mailboxId: activeMailboxId } = useParams({ strict: false }) as { mailboxId?: string }
  const [refreshing, setRefreshing] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const sentNeedsAttention = useSentNeedsAttention(
    accountId,
    mailboxes.find((m) => m.role === 'sent')?.id,
  )
  /*
   * The folder being dragged. A ref, not state: a touch-started drag can fire
   * dragover on a target before React has re-rendered from the setState in
   * onDragStart, so a closure reading state here can be stuck seeing null for
   * the whole drag. A ref's `.current` is visible to every closure the moment
   * it is written, render or no render — this is state that only decisions
   * inside event handlers need, nothing here is ever rendered from it.
   */
  const draggingRef = useRef<Mailbox | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const { openCompose, showSnackbar } = useUi()
  const importMessages = useImportMessages(accountId)
  const importInput = useRef<HTMLInputElement>(null)
  /** The folder whose menu opened the file picker. */
  const importInto = useRef<Mailbox | null>(null)
  const clearMailSelection = useMailUi((s) => s.clearMailSelection)

  // Where the folder in flight may land — the same rule the move dialog
  // offers, so the two paths cannot disagree about what is allowed.
  const folderTargetsFor = (dragged: Mailbox) =>
    new Set(moveTargets(mailboxes, dragged).map((m) => m.id))

  const endDrag = () => {
    draggingRef.current = null
    setDropTarget(null)
    clearDragState()
  }

  /** Whether this row would take what is currently being dragged over it. */
  const takes = (e: React.DragEvent, m: Mailbox) => {
    const kind = dragKind(e)
    if (kind === 'folder') {
      const dragged = draggingRef.current
      return Boolean(dragged && folderTargetsFor(dragged).has(m.id))
    }
    return kind === 'mail' && m.mayAddItems
  }

  const onDropOn = (e: React.DragEvent, m: Mailbox) => {
    e.preventDefault()
    const kind = dragKind(e)
    // Read before endDrag(): both the mail payload (dragAndDrop's module
    // state, see readMailDrag) and `dragging` are cleared synchronously by
    // endDrag, unlike a plain setState which only takes effect next render.
    const payload = kind === 'mail' ? readMailDrag(e) : null
    const folder = draggingRef.current
    endDrag()
    if (kind === 'folder') {
      if (folder && folderTargetsFor(folder).has(m.id))
        void moveMailbox(accountId, folder.id, m.id).then(report)
      return
    }
    // Dropping mail back where it came from is a gesture, not a move: the
    // source folder is only readable now, so this is the first chance to say
    // so, and the quietest answer is to do nothing.
    if (!payload || payload.mailboxId === m.id) return
    clearMailSelection()
    void bulkMove(accountId, payload.ids, m.id).then((undo) =>
      showSnackbar(
        undo
          ? { message: t('bulk.moved'), actionLabel: t('mail.undo'), action: () => void undo() }
          : { message: t('bulk.moved') },
      ),
    )
  }

  const refresh = () => {
    setRefreshing(true)
    void syncAccount(accountId)
      .catch(() => {})
      .finally(() => setRefreshing(false))
  }

  const report = (err: string | null) => {
    if (err) showSnackbar({ message: err })
  }

  const onMenuAction = async (
    mailbox: Mailbox,
    action: FolderAction,
    anchor: HTMLElement | null,
  ) => {
    if (action === 'import') {
      importInto.current = mailbox
      return importInput.current?.click()
    }
    if (action === 'rename') return setDialog({ kind: 'rename', mailbox })
    if (action === 'newSub') return setDialog({ kind: 'create', parentId: mailbox.id })
    if (action === 'move') return setDialog({ kind: 'move', mailbox, anchor })

    // Counted on the server, not from our own list: subfolders it knows about
    // and we do not are exactly what makes the delete fail, and totalEmails is
    // right even for mail that was never fetched here.
    const { children, mails } = await mailboxDeleteCost(accountId, mailbox.id)

    const lines = [t('folder.deleteConfirm')]
    if (children) lines.push(`${t('folder.deleteChildren')} (${children})`)
    if (mails) lines.push(`${t('folder.deleteEmails')} (${mails})`)
    setDialog({ kind: 'delete', mailbox, children, mails })
  }

  return (
    <nav className="flex h-full flex-col">
      <input
        ref={importInput}
        type="file"
        accept=".eml,message/rfc822"
        multiple
        hidden
        aria-label={t('eml.import')}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (importInto.current) void importMessages(files, importInto.current)
        }}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3 sm:px-0">
        {account.capabilities.submission && (
          <button
            type="button"
            onClick={() => openCompose({})}
            className={`mb-4 hidden items-center justify-center gap-2 !py-2.5 lg:flex ${primaryButtonClass}`}
          >
            <Icon name="compose" size={15} />
            {t('compose.new')}
          </button>
        )}
        {/*
         * The account row doubles as "top level" while a folder is in flight.
         * Every other destination is a folder, so without it a folder could be
         * dragged in and never out — and a target that only appears mid-drag
         * is both hard to aim at and impossible to hand a drag to, which is
         * how this version was found. The row is always here; only its
         * appearance changes.
         */}
        <div
          onDragOver={(e) => {
            const dragged = draggingRef.current
            if (dragKind(e) !== 'folder' || !dragged || dragged.parentId === null) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            setDropTarget(TOP_DROP)
          }}
          // dragleave bubbles like dragenter, so moving onto a child (the
          // label, the icon buttons) fires it too — relatedTarget says
          // whether the pointer actually left the row or just crossed a
          // child inside it, so the highlight does not flicker off mid-hover.
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setDropTarget((id) => (id === TOP_DROP ? null : id))
          }}
          onDrop={(e) => {
            e.preventDefault()
            const folder = draggingRef.current
            endDrag()
            if (folder) void moveMailbox(accountId, folder.id, null).then(report)
          }}
          className={`mb-1.5 flex min-h-11 items-center justify-between rounded-control pr-1 pl-2.5 lg:min-h-[34px] ${
            dropTarget === TOP_DROP ? 'bg-accent-wash ring-2 ring-accent ring-inset' : ''
          }`}
        >
          <Tooltip label={account.label}>
            <span className="truncate text-[11px] font-semibold tracking-[0.06em] text-ink-subtle uppercase">
              {account.label}
            </span>
          </Tooltip>
          <span className="flex items-center">
            <Tooltip label={t('folder.new')}>
              <button
                type="button"
                aria-label={t('folder.new')}
                onClick={() => setDialog({ kind: 'create', parentId: null })}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-ink-subtle transition-colors hover:bg-surface-2 hover:text-ink lg:min-h-0 lg:min-w-0 lg:p-1.5"
              >
                <Icon name="folderPlus" size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('mail.refresh')}>
              <button
                type="button"
                aria-label={t('mail.refresh')}
                onClick={refresh}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-ink-subtle transition-colors hover:bg-surface-2 hover:text-ink lg:min-h-0 lg:min-w-0 lg:p-1.5"
              >
                <Icon
                  name="refresh"
                  size={14}
                  className={refreshing ? 'animate-spin' : undefined}
                />
              </button>
            </Tooltip>
          </span>
        </div>
        <div className="space-y-px">
          {mailboxTree(mailboxes).map(({ mailbox: m, depth }) => {
            // Only what the menu would also offer to move. Setting it false
            // elsewhere also stops the browser dragging the link's URL,
            // which is never what someone reaching for a folder meant.
            const canDrag = m.role === null && m.mayRename
            const isActive = m.id === activeMailboxId
            /*
             * Spelled out rather than computed from the contents: the row
             * holds an action button, and a labelled button folds its own
             * name into the link's. The link would then be called something
             * different while the pointer is over it, since that button only
             * appears on hover.
             */
            const attention = m.role === 'sent' && sentNeedsAttention
            const ariaLabel = [
              m.unreadEmails > 0 ? `${m.name} ${m.unreadEmails}` : m.name,
              attention ? t('mail.sentNeedsAttention') : '',
            ]
              .filter(Boolean)
              .join(', ')
            const className = `group flex min-h-11 items-center gap-2.5 rounded-control px-2.5 text-[13px] leading-5 text-ink-muted transition-colors duration-100 hover:bg-surface-2 hover:text-ink focus-visible:!outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent lg:min-h-[34px] ${
              isActive ? 'bg-accent-wash font-medium text-accent' : ''
            } ${dropTarget === m.id ? 'bg-accent-wash ring-2 ring-accent ring-inset' : ''} ${
              canDrag ? draggableTouchClass : ''
            }`
            const style = depth ? { paddingLeft: `${0.625 + depth * 0.85}rem` } : undefined
            const content = (
              <>
                <Icon name={ROLE_ICONS[m.role ?? ''] ?? 'folder'} size={15} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                {attention && (
                  <span title={t('mail.sentNeedsAttention')} className="shrink-0 text-danger">
                    <Icon name="warning" size={13} />
                  </span>
                )}
                {m.unreadEmails > 0 && (
                  <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-surface-2 px-1.5 text-[11px] font-semibold text-ink-muted">
                    {m.unreadEmails}
                  </span>
                )}
                <FolderMenu mailbox={m} onAction={(a, anchor) => void onMenuAction(m, a, anchor)} />
              </>
            )
            const dragHandlers = {
              onDragOver: (e: React.DragEvent) => {
                if (!takes(e, m)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move' as const
                setDropTarget(m.id)
              },
              onDragLeave: (e: React.DragEvent) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                setDropTarget((id) => (id === m.id ? null : id))
              },
              onDrop: (e: React.DragEvent) => onDropOn(e, m),
            }

            /*
             * A draggable folder cannot stay an <a>: WebKit's own long-press
             * handling of links and images runs outside the page's drag
             * events entirely, so a drag started from one never raises
             * `dragover` on *any* other element, `-webkit-user-drag` or not —
             * confirmed on tablet by dropping onto plain divs too. Rendering
             * it as a div instead, with its own click/keyboard navigation,
             * sidesteps that whole native path rather than fighting it.
             */
            if (canDrag) {
              const go = () =>
                void navigate({ to: '/mail/$mailboxId', params: { mailboxId: m.id } })
              return (
                <div
                  key={m.id}
                  role="link"
                  tabIndex={0}
                  onClick={go}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return
                    e.preventDefault()
                    go()
                  }}
                  draggable
                  // A long press to start the drag on touch is also the
                  // gesture for the browser's own context menu, so it needs
                  // suppressing or the two show up on top of each other.
                  onContextMenu={suppressContextMenu}
                  onDragStart={(e) => {
                    setFolderDrag(e, m.id, m.name)
                    draggingRef.current = m
                  }}
                  onDragEnd={endDrag}
                  {...dragHandlers}
                  aria-label={ariaLabel}
                  className={`cursor-pointer ${className}`}
                  style={style}
                >
                  {content}
                </div>
              )
            }
            return (
              <Link
                key={m.id}
                to="/mail/$mailboxId"
                params={{ mailboxId: m.id }}
                {...dragHandlers}
                aria-label={ariaLabel}
                className={className}
                style={style}
              >
                {content}
              </Link>
            )
          })}
        </div>
      </div>

      <SyncStatus account={account} />

      {dialog?.kind === 'create' && (
        <NameDialog
          title={dialog.parentId ? t('folder.newSub') : t('folder.new')}
          confirmLabel={t('folder.create')}
          cancelLabel={t('folder.cancel')}
          onClose={() => setDialog(null)}
          onConfirm={(name) => {
            setDialog(null)
            void createMailbox(accountId, name, dialog.parentId).then(report)
          }}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveFolderDialog
          mailbox={dialog.mailbox}
          mailboxes={mailboxes}
          anchor={dialog.anchor}
          onClose={() => setDialog(null)}
          onPick={(parentId) => {
            setDialog(null)
            void moveMailbox(accountId, dialog.mailbox.id, parentId).then(report)
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog
          title={t('folder.rename')}
          initial={dialog.mailbox.name}
          confirmLabel={t('folder.save')}
          cancelLabel={t('folder.cancel')}
          onClose={() => setDialog(null)}
          onConfirm={(name) => {
            setDialog(null)
            void renameMailbox(accountId, dialog.mailbox.id, name).then(report)
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={t('folder.delete')}
          message={[
            t('folder.deleteConfirm'),
            ...(dialog.children ? [`${t('folder.deleteChildren')} (${dialog.children})`] : []),
            ...(dialog.mails ? [t('folder.deleteEmails')] : []),
          ].join(' ')}
          cancelLabel={t('folder.cancel')}
          confirmLabel={t('folder.delete')}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null)
            void deleteMailbox(accountId, dialog.mailbox.id, {
              recursive: dialog.children > 0,
              withEmails: dialog.mails > 0,
            }).then((r) => report(r.ok ? null : (r.message ?? t('folder.deleteFailed'))))
          }}
        />
      )}
    </nav>
  )
}

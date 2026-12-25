import { useMailUi } from '../../features/mail/store'
import { useConversationView } from '../../lib/conversationView'
import { Outlet, createFileRoute, useNavigate, useParams } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { matchesFilter, type MailFilter } from '../../domain/email'
import { InitialSync } from '../../features/mail/InitialSync'
import { SelectionToolbar } from '../../features/mail/SelectionToolbar'
import { ThreadList } from '../../features/mail/ThreadList'
import { useImportMessages } from '../../features/mail/useImportMessages'
import { conversationItem, messageItem } from '../../features/mail/rowItem'
import {
  useAccounts,
  useFullSyncProgress,
  useMailboxEmails,
  useMailboxes,
} from '../../features/mail/hooks'
import { t } from '../../lib/i18n'
import { PANEL_WIDTH_VAR, usePanelWidth, type PanelLimits } from '../../lib/panelWidths'
import { useSelection } from '../../lib/selection'
import { searchEmails, type SearchResult } from '../../services/search'
import { syncAccount } from '../../sync/engine'
import { EmptyState } from '../../ui/EmptyState'
import { FileDropHint } from '../../ui/FileDropHint'
import { Icon, type IconName } from '../../ui/Icon'
import { OverflowMenu } from '../../ui/OverflowMenu'
import { ResizeHandle } from '../../ui/ResizeHandle'
import { SearchInput } from '../../ui/SearchInput'
import { Tooltip } from '../../ui/Tooltip'
import { ListSkeleton } from '../../ui/Skeleton'
import { useFileDrop } from '../../ui/useFileDrop'

const LIST_LIMITS: PanelLimits = { min: 280, max: 720, initial: 384 }

export const Route = createFileRoute('/mail/$mailboxId')({
  component: MailboxView,
  validateSearch: (s: Record<string, unknown>): { q?: string; filter?: MailFilter } => ({
    q: typeof s['q'] === 'string' && s['q'] ? s['q'] : undefined,
    filter: s['filter'] === 'unread' || s['filter'] === 'flagged' ? s['filter'] : undefined,
  }),
})

function FilterToggle({
  icon,
  label,
  active,
  onClick,
}: {
  icon: IconName
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <Tooltip label={active ? t('mail.filter.showAll') : label}>
      <button
        type="button"
        aria-pressed={active}
        aria-label={label}
        onClick={onClick}
        /*
         * Filled rather than washed when on: this is a persistent mode that
         * changes what the whole list contains, and a tinted chip beside a grey
         * one is far too close a call to read at this size. Same treatment the
         * active app-switcher item uses.
         */
        className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-control p-2 transition-colors sm:min-h-0 sm:min-w-0 ${
          active
            ? 'bg-accent text-accent-ink hover:bg-accent-hover'
            : 'bg-surface-2 text-ink-subtle hover:text-ink'
        }`}
      >
        <Icon name={icon} size={14} />
      </button>
    </Tooltip>
  )
}

function MailboxView() {
  const { mailboxId } = Route.useParams()
  const { q, filter } = Route.useSearch()
  const params = useParams({ strict: false }) as { emailId?: string }
  const navigate = useNavigate()
  const accounts = useAccounts()
  const account = accounts?.[0]
  const accountId = account?.id
  const grouped = useConversationView()
  const mailbox = useMailboxEmails(accountId, mailboxId, filter, grouped)
  const fullSync = useFullSyncProgress(accountId)
  /*
   * Search results tagged with the query they answer, so a new query needs no
   * reset: until its own results land, this is null and the folder's own list
   * shows — rather than the previous query's hits sitting under the new one
   * for a render.
   */
  const [found, setFound] = useState<{ q: string; result: SearchResult } | null>(null)
  const results = q && found?.q === q ? found.result : null
  const [input, setInput] = useState(q ?? '')
  /*
   * The box follows the URL, adjusted during render rather than in an effect —
   * React's own pattern for "reset state when a prop changes", and the same
   * one ReadingPane uses for switching messages. An effect would paint the old
   * query for a frame after a back button.
   */
  const [shownQuery, setShownQuery] = useState(q ?? '')
  if (shownQuery !== (q ?? '')) {
    setShownQuery(q ?? '')
    setInput(q ?? '')
  }
  const [refreshing, setRefreshing] = useState(false)
  const mailboxes = useMailboxes(accountId)
  const setFolderDrawerOpen = useMailUi((s) => s.setFolderDrawerOpen)
  const listPanel = usePanelWidth('mail-list', LIST_LIMITS)
  const listRef = useRef<HTMLElement | null>(null)

  // Depends only on the id, not the account object: only switching accounts
  // (or the query) should re-run the search.
  useEffect(() => {
    if (!q || !accountId) return
    let alive = true
    void searchEmails(accountId, q).then((r) => {
      if (alive) setFound({ q, result: r ?? { headers: [], snippets: {} } })
    })
    return () => {
      alive = false
    }
  }, [q, accountId])

  // Pull-to-refresh (touch): drag down while the list is scrolled to the top.
  const pull = useRef<{ y: number; scroller: HTMLElement | null } | null>(null)
  const onTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0]
    const scroller = (e.target as HTMLElement).closest('[data-testid="virtuoso-scroller"]')
    pull.current = touch ? { y: touch.clientY, scroller: scroller as HTMLElement | null } : null
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = pull.current
    pull.current = null
    if (!start || !account || refreshing) return
    const dy = (e.changedTouches[0]?.clientY ?? start.y) - start.y
    const atTop = !start.scroller || start.scroller.scrollTop === 0
    if (dy > 90 && atTop) {
      setRefreshing(true)
      void syncAccount(account.id)
        .catch(() => {})
        .finally(() => setRefreshing(false))
    }
  }

  // Both live in the URL, so each has to carry the other through: searching
  // must not silently drop the filter, nor filtering the search.
  const submitSearch = (value: string) =>
    void navigate({
      to: '/mail/$mailboxId',
      params: { mailboxId },
      search: { ...(value ? { q: value } : {}), ...(filter ? { filter } : {}) },
    })

  const toggleFilter = (next: MailFilter) =>
    void navigate({
      to: '/mail/$mailboxId',
      params: { mailboxId },
      search: { ...(q ? { q } : {}), ...(filter === next ? {} : { filter: next }) },
    })

  const inDetail = Boolean(params.emailId)
  const openMailbox = mailboxes?.find((m) => m.id === mailboxId)
  const mailboxName = openMailbox?.name ?? t('folder.list')
  const importMessages = useImportMessages(accountId)
  const drop = useFileDrop(
    openMailbox?.mayAddItems ? (files) => void importMessages(files, openMailbox) : null,
  )
  // Search results are a complete answer from the server; the mailbox list is
  // a window that grows as you scroll. The mailbox list is filtered at the
  // index, so only search results need narrowing here.
  const list = useMemo(
    () =>
      results
        ? results.headers.filter((h) => matchesFilter(h, filter))
        : (mailbox.conversations ?? mailbox.emails),
    [results, filter, mailbox.conversations, mailbox.emails],
  )
  const loadMore = results ? undefined : mailbox.loadMore
  // Search answers with messages, so its results are never grouped — the hits
  // are what matched, not the threads they happen to sit in.
  const searchResults = results ? results.headers.filter((h) => matchesFilter(h, filter)) : null

  /*
   * Owned here rather than inside ThreadList, since the sibling
   * SelectionToolbar below needs it too — same `emails`/`conversations`
   * branching ThreadList itself renders from, so the row `useSelection`
   * indexes into never disagrees with what's actually on screen.
   */
  const selectionRows = useMemo(
    () =>
      searchResults
        ? searchResults.map(messageItem)
        : grouped
          ? (mailbox.conversations ?? []).map(conversationItem)
          : (mailbox.emails ?? []).map(messageItem),
    [searchResults, grouped, mailbox.conversations, mailbox.emails],
  )
  const selection = useSelection(selectionRows.map((r) => ({ key: r.email.id, ids: r.ids })))
  const hasSelection = selection.selected.size > 0
  const clearMailSelectionSignal = useMailUi((s) => s.mailSelectionClearSignal)

  // A selection belongs to one folder *and* one filter; leaving either drops
  // it rather than silently carrying ids into a list where they aren't
  // visible. Also cleared on the cross-route signal MailboxSidebar bumps
  // after moving a dragged selection away from this folder (see store.ts).
  useEffect(() => {
    selection.clear()
    // selection.clear is a fresh function every render (useSelection has no
    // memoization to lean on) and must not be a dependency, or this would
    // fire on every render instead of only when one of these three changes.
    // oxlint-disable-next-line exhaustive-deps
  }, [mailboxId, filter, clearMailSelectionSignal])

  return (
    <div className="flex h-full gap-0 sm:gap-3">
      <section
        ref={listRef}
        data-testid="mail-list"
        {...drop.handlers}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        // Only from lg up, where the list and the message are side by side.
        // Below that they take turns and w-full wins, so a width dragged on a
        // desktop cannot reach the phone layout.
        style={{ [PANEL_WIDTH_VAR]: `${listPanel.width}px` } as React.CSSProperties}
        className={`panel relative flex h-full w-full min-w-0 flex-col overflow-hidden max-sm:rounded-none max-sm:shadow-none lg:flex lg:w-[var(--mel-panel-w)] lg:shrink-0 ${inDetail ? 'hidden' : ''}`}
      >
        {drop.dropping && <FileDropHint label={t('eml.drop')} />}
        {hasSelection && account ? (
          <SelectionToolbar
            accountId={account.id}
            mailboxId={mailboxId}
            mailboxes={mailboxes ?? []}
            filter={filter}
            selection={selection}
          />
        ) : (
          <div className="flex items-center gap-2 px-2.5 pt-2.5 pb-1.5">
            <SearchInput
              id="mail-search"
              value={input}
              onChange={setInput}
              placeholder={t('mail.searchPlaceholder')}
              onSubmit={submitSearch}
              clearLabel={t('search.clear')}
            />
            {/*
             * Mobile entry point to the folder list, which is off-screen here.
             * It doubles as the only place that names the current folder on a
             * phone — the sidebar that would otherwise show it is hidden.
             */}
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={`${mailboxName} — ${t('folder.switch')}`}
              onClick={() => setFolderDrawerOpen(true)}
              className="flex min-h-11 max-w-[40%] shrink-0 items-center gap-1.5 rounded-control bg-surface-2 py-2 pr-1.5 pl-2.5 text-[13px] text-ink-muted transition-colors hover:text-ink sm:min-h-0 lg:hidden"
            >
              <Icon name="folder" size={14} className="shrink-0" />
              <span className="truncate">{mailboxName}</span>
              <Icon name="chevronDown" size={13} className="shrink-0" />
            </button>
            <span className="sm:hidden">
              <OverflowMenu
                label={t('mail.filter.actions')}
                actions={[
                  {
                    icon: 'mailUnread',
                    label: t('mail.filter.unread'),
                    pressed: filter === 'unread',
                    onSelect: () => toggleFilter('unread'),
                  },
                  {
                    icon: 'flag',
                    label: t('mail.filter.flagged'),
                    pressed: filter === 'flagged',
                    onSelect: () => toggleFilter('flagged'),
                  },
                ]}
              />
            </span>
            <span className="hidden sm:inline-flex">
              <FilterToggle
                icon="mailUnread"
                label={t('mail.filter.unread')}
                active={filter === 'unread'}
                onClick={() => toggleFilter('unread')}
              />
            </span>
            <span className="hidden sm:inline-flex">
              <FilterToggle
                icon="flag"
                label={t('mail.filter.flagged')}
                active={filter === 'flagged'}
                onClick={() => toggleFilter('flagged')}
              />
            </span>
          </div>
        )}
        {refreshing && (
          <div className="animate-fade py-1 text-center text-[11px] text-ink-subtle">
            {t('mail.syncing')}
          </div>
        )}
        <div className="min-h-0 flex-1">
          {list === undefined || (q && results === null) ? (
            <ListSkeleton avatar="circle" lines={2} meta />
          ) : list.length === 0 && q ? (
            <EmptyState icon="search" title={t('mail.searchNoResults')} />
          ) : list.length === 0 && filter ? (
            // Distinct from "No messages": the folder is not empty, the filter
            // is. Saying otherwise sends people looking for missing mail.
            <EmptyState
              icon={filter === 'unread' ? 'mailUnread' : 'flag'}
              title={filter === 'unread' ? t('mail.filter.noUnread') : t('mail.filter.noFlagged')}
              hint={
                filter === 'unread' ? t('mail.filter.noUnreadHint') : t('mail.filter.noFlaggedHint')
              }
            />
          ) : list.length === 0 && fullSync ? (
            // The folder is not empty, we simply have not fetched it yet —
            // saying "No messages" here was wrong, not merely unhelpful.
            <InitialSync progress={fullSync} />
          ) : (
            account && (
              <ThreadList
                accountId={account.id}
                {...(searchResults
                  ? { emails: searchResults }
                  : grouped
                    ? { conversations: mailbox.conversations ?? [] }
                    : { emails: mailbox.emails ?? [] })}
                snippets={results?.snippets}
                mailboxId={mailboxId}
                selectedId={params.emailId}
                selection={selection}
                onEndReached={loadMore}
              />
            )
          )}
        </div>
      </section>
      <ResizeHandle
        limits={LIST_LIMITS}
        label={t('mail.resizeList')}
        width={listPanel.width}
        targetRef={listRef}
        onCommit={listPanel.commit}
        onReset={listPanel.reset}
      />
      <div className={`h-full min-w-0 flex-1 lg:block ${inDetail ? '' : 'hidden'}`}>
        <div className="panel h-full overflow-hidden max-sm:rounded-none max-sm:shadow-none">
          <Outlet />
        </div>
      </div>
    </div>
  )
}

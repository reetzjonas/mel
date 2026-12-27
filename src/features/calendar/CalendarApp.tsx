import { useNavigate } from '@tanstack/react-router'
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useUi } from '../../app/store'
import type {
  Calendar,
  CalendarEvent,
  Occurrence,
  ParticipationStatus,
} from '../../domain/calendar'
import { dayKey } from '../../lib/dates'
import { useHiddenCalendars } from '../../lib/hiddenCalendars'
import { t } from '../../lib/i18n'
import { occurrenceEvent } from '../../lib/occurrence'
import { PANEL_WIDTH_VAR, usePanelWidth, type PanelLimits } from '../../lib/panelWidths'
import { expandAll } from '../../lib/recurrence'
import { createEvent, deleteEvent, rsvpEvent, updateEvent } from '../../services/calendar'
import { scheduleSettingsSync } from '../../services/settings'
import { Icon } from '../../ui/Icon'
import { MobileFab } from '../../ui/MobileFab'
import { OverflowMenu } from '../../ui/OverflowMenu'
import { ResizeHandle } from '../../ui/ResizeHandle'
import { Tooltip } from '../../ui/Tooltip'
import {
  primaryButtonClass,
  secondaryButtonClass,
  secondaryIconButtonClass,
  segmentedControlClass,
  segmentedOptionClass,
} from '../../ui/styles'
import { useContacts } from '../contacts/hooks'
import { useAccounts } from '../mail/hooks'
import { CapabilityNotice } from '../settings/ServerCapabilities'
import {
  BIRTHDAY_CALENDAR_ID,
  birthdayEvents,
  contactIdOfBirthday,
  isBirthdayEventId,
} from './birthdays'
import { CALENDAR_SWATCHES, colorFor } from './calendarColors'
import { agendaFmt, timeFmt, VIEWER_ZONE } from './calendarFormat'
import { ShareDialog } from '../sharing/ShareDialog'
import { CalendarDialog } from './CalendarDialog'
import { SidebarSheet } from '../../ui/SidebarSheet'
import { CalendarSidebar } from './CalendarSidebar'
import { EventDialog } from './EventDialog'
import { ImportEventsDialog } from './ImportEventsDialog'
import { FileDropHint } from '../../ui/FileDropHint'
import { useFileDrop } from '../../ui/useFileDrop'
import { useCalendars, useEventNotifications, useEvents, useSelfIdentity } from './hooks'
import { MonthGrid } from './MonthGrid'
import { segmentsByDay } from './multiDay'
import { NotificationsDialog } from './NotificationsDialog'
import { ScopeDialog } from './ScopeDialog'
import { TimeGrid } from './TimeGrid'
import { useCalendarView } from './useCalendarView'
import { canMove, useEventMoves, type ScopeQuestion } from './useEventMoves'

// Narrower than Mail's sidebar: a colour dot and a calendar name need less
// room than a folder list's icons and unread counts do.
const SIDEBAR_LIMITS: PanelLimits = { min: 160, max: 360, initial: 208 }

/** How far ahead the sidebar's "Upcoming" list looks. */
const UPCOMING_WINDOW_DAYS = 180
/** Rows shown at once — a sidebar list, not a full search results page. */
const UPCOMING_LIMIT = 8

interface DialogState {
  event: CalendarEvent
  isNew: boolean
  /** Set when the dialog is showing one occurrence of a series. */
  recurrenceId: string | null
}

export function CalendarApp() {
  const accounts = useAccounts()
  const account = accounts?.[0]
  const calendars = useCalendars(account?.id)
  const contacts = useContacts(account?.id)
  const events = useEvents(account?.id)
  const { showSnackbar } = useUi()
  const navigate = useNavigate()
  const { view, setView, anchor, setAnchor, grid, step, goToday, weekdays, heading } =
    useCalendarView()
  const [calSearch, setCalSearch] = useState('')
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const notifications = useEventNotifications(account?.id)
  const [showNotifications, setShowNotifications] = useState(false)
  const [showSidebar, setShowSidebar] = useState(false)
  /** The calendar-list dialog: a calendar to edit, 'new' for a fresh one. */
  const [calendarDialog, setCalendarDialog] = useState<Calendar | 'new' | null>(null)
  const [sharing, setSharing] = useState<Calendar | null>(null)
  /** The import dialog: with a dropped file, or 'choose' to ask for one. */
  const [importing, setImporting] = useState<File | 'choose' | null>(null)
  const canImport = account?.capabilities.eventImport ?? false
  const drop = useFileDrop(canImport ? ([file]) => setImporting(file ?? null) : null)
  const sidebarPanel = usePanelWidth('calendar-sidebar', SIDEBAR_LIMITS)
  const sidebarRef = useRef<HTMLElement | null>(null)
  const { hidden, toggle: toggleHiddenCalendar } = useHiddenCalendars(account?.id)
  // Mirrors the toggle to the server, where the account offers file storage —
  // see services/settings.ts. Kept at the UI call site rather than inside the
  // toggle itself, so the toggle stays a plain localStorage helper other
  // callers (a remote-applied value) can use without also pushing.
  const toggleCalendar = (calendarId: string) => {
    toggleHiddenCalendar(calendarId)
    if (account?.id) void scheduleSettingsSync(account.id, ['hiddenCalendars'])
  }
  const self = useSelfIdentity(account)

  const visibleEvents = useMemo(
    () => (events ?? []).filter((e) => !Object.keys(e.calendarIds).every((id) => hidden.has(id))),
    [events, hidden],
  )

  /*
   * Birthdays are not events on any server: they are derived from the contact
   * cards for the window on screen and expanded by the same machinery as the
   * real ones, so a yearly series behaves identically. Nothing is stored, and
   * clicking one leads to the card rather than to an editor.
   */
  const birthdays = useMemo(
    () => (grid.length ? birthdayEvents(contacts ?? [], grid[0]!) : []),
    [contacts, grid],
  )
  // Built either way, so the sidebar can still offer the switch that is
  // currently hiding them — asking the contacts again is what builds them.
  const shownBirthdays = useMemo(
    () => (hidden.has(BIRTHDAY_CALENDAR_ID) ? [] : birthdays),
    [birthdays, hidden],
  )

  /** Every occurrence on any of the days on screen, in start order. */
  const occurrences = useMemo(() => {
    const all = [...visibleEvents, ...shownBirthdays]
    if (!all.length || !grid.length) return []
    // Normalize to midnight: `anchor` (and thus week/day grids derived from
    // it) carries the real current time-of-day, which would otherwise shift
    // this window away from a clean day boundary and drop early events.
    const first = grid[0]!
    const last = grid[grid.length - 1]!
    const from = new Date(first.getFullYear(), first.getMonth(), first.getDate())
    const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)
    return expandAll(all, from, to, VIEWER_ZONE)
  }, [visibleEvents, shownBirthdays, grid])
  /** The agenda's days: an event on several is listed under each. */
  const byDay = useMemo(() => segmentsByDay(occurrences, grid), [occurrences, grid])

  /*
   * The sidebar's "Upcoming" list — independent of `grid`/`anchor`, so
   * navigating the visible month doesn't change what search finds. Birthdays'
   * ids are stable regardless of which month seeded `birthdayEvents`'
   * anchor year, so `shownBirthdays` (already respecting the hide toggle)
   * is a correct source here too, not just for the grid's own window.
   *
   * Deferred: expanding every series out to 180 days is real work, and this
   * list is a sidebar nicety, not the interaction someone is waiting on. Every
   * write — including the one a grid drag makes mid-gesture, to ask "this one
   * or all of them?" — otherwise recomputes it synchronously in the same
   * render as that urgent dialog, which measurably delayed the dialog under
   * load (see the e2e bisection in the #93 phase 2 commit).
   */
  const deferredEvents = useDeferredValue(visibleEvents)
  const deferredBirthdays = useDeferredValue(shownBirthdays)
  const upcoming = useMemo(() => {
    const from = new Date()
    const to = new Date(from.getTime() + UPCOMING_WINDOW_DAYS * 86_400_000)
    return expandAll([...deferredEvents, ...deferredBirthdays], from, to, VIEWER_ZONE)
  }, [deferredEvents, deferredBirthdays])

  const eventById = useMemo(
    () => new Map([...(events ?? []), ...birthdays].map((e) => [e.id, e])),
    [events, birthdays],
  )

  const moves = useEventMoves(account?.id, eventById)
  const scope = moves.scope

  /*
   * Resolved once, off the deferred `upcoming` list — title, color and the
   * formatted labels — rather than in the row's JSX. A grid drag re-renders
   * this component on every pointermove to preview the placement, and
   * re-running `Intl.DateTimeFormat.format()` for up to `UPCOMING_LIMIT` rows
   * on every one of those is exactly the synchronous cost `useDeferredValue`
   * above doesn't cover by itself — `UpcomingList` still has to be skipped by
   * `memo`, and it can only do that if this array is a stable reference
   * (unchanged) across those renders, not fresh objects every time.
   */
  const upcomingRows = useMemo(
    () =>
      upcoming.flatMap((occ) => {
        const base = eventById.get(occ.eventId)
        if (!base) return []
        const ev = occ.recurrenceId ? occurrenceEvent(base, occ.recurrenceId) : base
        return [
          {
            key: `${occ.eventId}-${occ.recurrenceId ?? ''}-${occ.start.toISOString()}`,
            title: ev.title,
            start: occ.start,
            color: colorFor(calendars ?? [], Object.keys(ev.calendarIds)[0]),
            dateLabel: agendaFmt.format(occ.start),
            timeLabel: occ.allDay ? '' : timeFmt.format(occ.start),
          },
        ]
      }),
    [upcoming, eventById, calendars],
  )

  if (!account?.capabilities.calendars)
    return <CapabilityNotice reason="caps.unsupported.calendar" />

  const eventColor = (e: CalendarEvent) => colorFor(calendars ?? [], Object.keys(e.calendarIds)[0])
  const defaultCalendarId = calendars?.find((c) => c.isDefault)?.id ?? calendars?.[0]?.id ?? null

  function openNew(day: Date, minutes?: number) {
    if (!defaultCalendarId) return
    const start = new Date(day)
    if (minutes !== undefined) start.setHours(0, minutes, 0, 0)
    setDialog({
      isNew: true,
      recurrenceId: null,
      event: {
        id: '',
        calendarIds: { [defaultCalendarId]: true },
        uid: crypto.randomUUID(),
        title: '',
        description: '',
        location: '',
        start:
          minutes === undefined
            ? `${dayKey(day)}T10:00:00`
            : `${dayKey(start)}T${start.toTimeString().slice(0, 8)}`,
        timeZone: VIEWER_ZONE,
        duration: 'PT1H',
        showWithoutTime: false,
        status: 'confirmed',
        recurrenceRule: null,
        recurrenceOverrides: {},
        participants: [],
        isOrganizerCopy: true,
      },
    })
  }

  /**
   * The event as one occurrence of it stands.
   *
   * A series occurrence may carry its own title, time or place, so every
   * screen asks for the occurrence rather than reading the series: showing
   * "Standup" on the one that was renamed to "Standup (with Ana)" would be the
   * override quietly not being there.
   */
  function eventFor(occ: Occurrence): CalendarEvent | undefined {
    const base = eventById.get(occ.eventId)
    if (!base) return undefined
    return occ.recurrenceId ? occurrenceEvent(base, occ.recurrenceId) : base
  }

  const upcomingNeedle = calSearch.trim().toLowerCase()
  const upcomingMatches = upcomingNeedle
    ? upcomingRows.filter((r) => r.title.toLowerCase().includes(upcomingNeedle))
    : upcomingRows
  const shownUpcoming = upcomingMatches.slice(0, UPCOMING_LIMIT)

  function openEdit(occ: Occurrence) {
    // A birthday has no event behind it to edit; the card it came from is the
    // only thing there is to open.
    if (isBirthdayEventId(occ.eventId)) {
      void navigate({
        to: '/contacts/$contactId',
        params: { contactId: contactIdOfBirthday(occ.eventId) },
      })
      return
    }
    const base = eventById.get(occ.eventId)
    if (!base) return
    // Only a real series gets an occurrence id in the dialog: an event with no
    // rule has nothing to scope an edit against, and asking "this one or all?"
    // about a single event is a question with one answer.
    const recurrenceId = base.recurrenceRule ? occ.recurrenceId : null
    setDialog({
      isNew: false,
      recurrenceId,
      event: recurrenceId ? occurrenceEvent(base, recurrenceId) : base,
    })
  }

  function onDialogSave(e: CalendarEvent) {
    const open = dialog
    setDialog(null)
    if (!open) return
    if (open.isNew) {
      const { id: _id, ...rest } = e
      void createEvent(account!.id, rest)
      return
    }
    const series = open.recurrenceId ? eventById.get(e.id) : undefined
    if (open.recurrenceId && series) {
      /*
       * The repeat picker and the calendar picker are series-wide: neither can
       * be said about one occurrence, so changing one is an edit to the series
       * whatever the answer would have been. Asking anyway would be offering a
       * choice that only has one answer.
       */
      const seriesWide =
        (e.recurrenceRule?.frequency ?? null) !== (series.recurrenceRule?.frequency ?? null) ||
        Object.keys(e.calendarIds).join() !== Object.keys(series.calendarIds).join()
      const question: ScopeQuestion = {
        kind: 'edit',
        series,
        recurrenceId: open.recurrenceId,
        edited: e,
      }
      if (seriesWide) moves.applyScope(question, true)
      else moves.ask(question)
      return
    }
    void updateEvent(account!.id, e)
  }

  function onDialogRsvp(status: ParticipationStatus) {
    if (!dialog) return
    setDialog(null)
    void rsvpEvent(account!.id, dialog.event, self.email, status).then(() =>
      showSnackbar({ message: t('cal.rsvpSent') }),
    )
  }

  const today = dayKey(new Date())

  const sidebarContents = () => (
    <CalendarSidebar
      calendars={calendars ?? []}
      hidden={hidden}
      canCreate={account.capabilities.calendarCreate !== false}
      showBirthdays={birthdays.length > 0}
      onToggle={toggleCalendar}
      onEditCalendar={setCalendarDialog}
      onShareCalendar={account.capabilities.sharing ? setSharing : undefined}
      search={calSearch}
      onSearch={setCalSearch}
      upcoming={shownUpcoming}
      onPickUpcoming={(start) => {
        setAnchor(start)
        setShowSidebar(false)
      }}
      onImport={
        canImport
          ? () => {
              setShowSidebar(false)
              setImporting('choose')
            }
          : undefined
      }
    />
  )

  return (
    <div
      data-testid="calendar-app"
      {...drop.handlers}
      className="relative flex h-full gap-0 bg-canvas sm:gap-3 sm:p-3"
    >
      {drop.dropping && <FileDropHint label={t('cal.import.drop')} />}
      <aside
        ref={sidebarRef}
        data-testid="calendar-sidebar"
        style={{ [PANEL_WIDTH_VAR]: `${sidebarPanel.width}px` } as React.CSSProperties}
        className="hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto py-3 lg:flex lg:w-[var(--mel-panel-w)]"
      >
        {sidebarContents()}
      </aside>

      {showSidebar && (
        <SidebarSheet
          title={t('cal.calendars')}
          closeLabel={t('cal.calendars.close')}
          onClose={() => setShowSidebar(false)}
        >
          {sidebarContents()}
        </SidebarSheet>
      )}

      <ResizeHandle
        limits={SIDEBAR_LIMITS}
        label={t('cal.resizeSidebar')}
        width={sidebarPanel.width}
        targetRef={sidebarRef}
        onCommit={sidebarPanel.commit}
        onReset={sidebarPanel.reset}
      />

      <div
        data-testid="calendar-grid"
        className="panel flex min-w-0 flex-1 flex-col overflow-hidden max-sm:rounded-none max-sm:shadow-none"
      >
        <header className="border-b border-line px-3 py-2">
          {/* Compact/medium: the date is the primary navigation. The less
              frequent collection and update actions share one menu so the
              heading never has to compete with a row of trailing icons. */}
          <div className="space-y-2 lg:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <Tooltip label={t('cal.previous')}>
                <button
                  type="button"
                  aria-label={t('cal.previous')}
                  onClick={() => step(-1)}
                  className={`!min-h-11 !min-w-11 !p-1.5 ${secondaryIconButtonClass}`}
                >
                  <Icon name="chevronLeft" size={15} />
                </button>
              </Tooltip>
              <h1 className="min-w-0 flex-1 truncate text-center text-base font-semibold capitalize">
                {heading}
              </h1>
              <Tooltip label={t('cal.next')}>
                <button
                  type="button"
                  aria-label={t('cal.next')}
                  onClick={() => step(1)}
                  className={`!min-h-11 !min-w-11 !p-1.5 ${secondaryIconButtonClass}`}
                >
                  <Icon name="chevronRight" size={15} />
                </button>
              </Tooltip>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <div className={`flex min-w-0 flex-1 ${segmentedControlClass}`}>
                {(['month', 'week', 'day'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setView(v)}
                    className={`!min-h-11 min-w-0 flex-1 ${segmentedOptionClass(view === v)}`}
                  >
                    {t(`cal.view.${v}`)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={goToday}
                className={`!min-h-11 !px-3 !py-1.5 ${secondaryButtonClass}`}
              >
                {t('cal.today')}
              </button>
              <OverflowMenu
                label={t('cal.moreActions')}
                actions={[
                  {
                    icon: 'calendar',
                    label: t('cal.calendars'),
                    onSelect: () => setShowSidebar(true),
                  },
                  {
                    icon: 'bell',
                    label: `${t('cal.notif.button')}${
                      notifications?.length ? ` (${notifications.length})` : ''
                    }`,
                    onSelect: () => setShowNotifications(true),
                  },
                ]}
              />
            </div>
          </div>

          {/* Expanded: keep every action directly visible. */}
          <div className="hidden flex-wrap items-center gap-2 lg:flex">
            <button
              type="button"
              onClick={goToday}
              className={`!px-3 !py-1.5 ${secondaryButtonClass}`}
            >
              {t('cal.today')}
            </button>
            <Tooltip label={t('cal.previous')}>
              <button
                type="button"
                aria-label={t('cal.previous')}
                onClick={() => step(-1)}
                className={`!p-1.5 ${secondaryIconButtonClass}`}
              >
                <Icon name="chevronLeft" size={15} />
              </button>
            </Tooltip>
            <Tooltip label={t('cal.next')}>
              <button
                type="button"
                aria-label={t('cal.next')}
                onClick={() => step(1)}
                className={`!p-1.5 ${secondaryIconButtonClass}`}
              >
                <Icon name="chevronRight" size={15} />
              </button>
            </Tooltip>
            <h1 className="min-w-0 truncate text-base font-semibold capitalize">{heading}</h1>

            <div className={`ml-2 flex ${segmentedControlClass}`}>
              {(['month', 'week', 'day'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={segmentedOptionClass(view === v)}
                >
                  {t(`cal.view.${v}`)}
                </button>
              ))}
            </div>

            <Tooltip label={t('cal.notif.button')}>
              <button
                type="button"
                aria-label={`${t('cal.notif.button')}${
                  notifications?.length ? ` (${notifications.length})` : ''
                }`}
                onClick={() => setShowNotifications(true)}
                className={`relative ml-auto !p-1.5 ${secondaryIconButtonClass}`}
              >
                <Icon name="bell" size={15} />
                {notifications && notifications.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] leading-none font-semibold text-accent-ink">
                    {notifications.length > 99 ? '99+' : notifications.length}
                  </span>
                )}
              </button>
            </Tooltip>

            {/* Without a calendar there is nothing to create an event in, and
              openNew() would return silently — a button that does nothing when
              pressed. Disabled until the calendar list has actually arrived. */}
            {/* Stays a native title rather than <Tooltip>: a disabled control
              fires no mouse events, so nothing would ever open the bubble. */}
            <button
              type="button"
              disabled={!defaultCalendarId}
              title={defaultCalendarId ? undefined : t('cal.loading')}
              onClick={() => openNew(view === 'month' ? new Date() : anchor)}
              className={`flex items-center gap-2 !py-1.5 ${primaryButtonClass}`}
            >
              <Icon name="compose" size={14} />
              <span>{t('cal.newEvent')}</span>
            </button>
          </div>
        </header>

        {/* Desktop: month grid */}
        {view === 'month' && (
          <MonthGrid
            grid={grid}
            anchor={anchor}
            weekdays={weekdays}
            occurrences={occurrences}
            today={today}
            eventFor={eventFor}
            eventColor={eventColor}
            onDayClick={(day) => openNew(day)}
            onEventClick={openEdit}
            onEventDrop={moves.onEventDrop}
          />
        )}

        {/* Desktop: week/day time grid */}
        {view !== 'month' && (
          <div className="hidden min-h-0 flex-1 sm:flex">
            <TimeGrid
              days={grid}
              occurrences={occurrences}
              eventFor={eventFor}
              calendarColor={eventColor}
              onSlotClick={openNew}
              onEventClick={openEdit}
              onEventDrop={moves.onEventDrop}
              canMove={canMove}
              today={today}
            />
          </div>
        )}

        {/* Mobile: agenda list for the visible range */}
        <div className="min-h-0 flex-1 overflow-y-auto sm:hidden">
          {[...byDay.entries()].map(([key, segments]) => {
            const past = key < today
            return (
              <div key={key}>
                {/* Only the text dims: the heading needs its opaque
                      background to stay readable while it sticks. */}
                <div
                  className={`sticky top-0 z-10 bg-surface/90 px-4 py-1 text-[11px] font-semibold tracking-[0.06em] uppercase backdrop-blur-sm ${key === today ? 'text-accent' : past ? 'text-ink-subtle/55' : 'text-ink-subtle'}`}
                >
                  {agendaFmt.format(new Date(`${key}T12:00:00`))}
                </div>
                {segments.map((seg, i) => {
                  const o = seg.occ
                  const ev = eventFor(o)
                  const color = ev ? eventColor(ev) : null
                  return (
                    <button
                      key={`${o.eventId}-${i}`}
                      type="button"
                      onClick={() => openEdit(o)}
                      className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-2 ${past ? 'opacity-55' : ''}`}
                    >
                      <span
                        className="h-8 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: color ?? 'var(--mel-accent)' }}
                      />
                      <span className="w-14 shrink-0 text-xs text-ink-subtle tabular-nums">
                        {/* A day it carries on from: when it ends, if it
                              ends that day; a dash for a day it fills. */}
                        {o.allDay || (seg.continuesBefore && seg.continuesAfter)
                          ? '—'
                          : seg.continuesBefore
                            ? `– ${timeFmt.format(o.end)}`
                            : timeFmt.format(o.start)}
                      </span>
                      <span className="truncate text-sm">{ev?.title}</span>
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      {defaultCalendarId && !dialog && !calendarDialog && !scope && !showNotifications && (
        <MobileFab
          icon="compose"
          label={t('cal.newEvent')}
          onClick={() => openNew(view === 'month' ? new Date() : anchor)}
        />
      )}

      {showNotifications && (
        <NotificationsDialog
          accountId={account.id}
          notifications={notifications ?? []}
          eventById={eventById}
          onClose={() => setShowNotifications(false)}
          onOpen={(event) => {
            setShowNotifications(false)
            setDialog({ isNew: false, recurrenceId: null, event })
          }}
        />
      )}

      {importing && (
        <ImportEventsDialog
          accountId={account.id}
          source={importing === 'choose' ? null : importing}
          onClose={() => setImporting(null)}
        />
      )}

      {calendarDialog && (
        <CalendarDialog
          accountId={account.id}
          calendar={calendarDialog === 'new' ? null : calendarDialog}
          defaultColor={CALENDAR_SWATCHES[(calendars?.length ?? 0) % CALENDAR_SWATCHES.length]!}
          onClose={() => setCalendarDialog(null)}
        />
      )}

      {sharing && (
        <ShareDialog
          accountId={account.id}
          target={{ kind: 'calendar', id: sharing.id }}
          name={sharing.name}
          onClose={() => setSharing(null)}
        />
      )}

      {dialog && (
        <EventDialog
          initial={dialog.event}
          calendars={calendars ?? []}
          accountId={account.id}
          canUseFiles={Boolean(account.capabilities.files)}
          self={self}
          occurrence={dialog.recurrenceId !== null}
          onClose={() => setDialog(null)}
          onSave={onDialogSave}
          onRsvp={onDialogRsvp}
          onDelete={
            dialog.isNew
              ? null
              : () => {
                  const { event, recurrenceId } = dialog
                  const series = recurrenceId ? eventById.get(event.id) : undefined
                  setDialog(null)
                  if (recurrenceId && series) {
                    moves.ask({ kind: 'delete', series, recurrenceId, edited: event })
                    return
                  }
                  void deleteEvent(account.id, event.id).then(() =>
                    showSnackbar({ message: t('cal.deleted') }),
                  )
                }
          }
        />
      )}

      {scope && (
        <ScopeDialog
          kind={scope.kind}
          onChoose={(all) => moves.applyScope(scope, all)}
          onClose={moves.dismiss}
        />
      )}
    </div>
  )
}

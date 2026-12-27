import { memo } from 'react'
import type { Calendar } from '../../domain/calendar'
import { t } from '../../lib/i18n'
import { Icon } from '../../ui/Icon'
import { SearchInput } from '../../ui/SearchInput'
import { BIRTHDAY_CALENDAR_ID, BIRTHDAY_COLOR } from './birthdays'
import { FALLBACK_COLORS } from './calendarColors'

// A fixed box that only fades in, so a hovered row is no taller than the rest.
const rowActionClass =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-ink-muted transition-opacity hover:text-ink lg:h-5 lg:w-5 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100'

/** One row of the calendar list: a colour, a name, and whether it is showing. */
function CalendarToggle({
  name,
  color,
  hidden,
  onToggle,
  onEdit,
  onShare,
}: {
  name: string
  color: string
  hidden: boolean
  onToggle: () => void
  /** Absent for a calendar that cannot be edited (the derived birthdays one). */
  onEdit?: () => void
  onShare?: () => void
}) {
  return (
    <div className="group flex items-center rounded-control pr-1.5 transition-colors hover:bg-surface-2">
      <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-[7px] pl-2.5 text-[13px] lg:min-h-0">
        <input type="checkbox" checked={!hidden} onChange={onToggle} className="sr-only" />
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color, opacity: hidden ? 0.25 : 1 }}
        />
        <span className={`truncate ${hidden ? 'text-ink-muted line-through' : ''}`}>{name}</span>
      </label>
      {onShare && (
        <button
          type="button"
          aria-label={`${t('sharing.action')}: ${name}`}
          onClick={onShare}
          className={rowActionClass}
        >
          <Icon name="users" size={12} />
        </button>
      )}
      {onEdit && (
        <button
          type="button"
          aria-label={`${t('cal.calendar.editLabel')}: ${name}`}
          onClick={onEdit}
          className={rowActionClass}
        >
          <Icon name="draft" size={12} />
        </button>
      )}
    </div>
  )
}

export interface UpcomingRow {
  key: string
  title: string
  start: Date
  color: string | null
  dateLabel: string
  /** Empty for an all-day occurrence — nothing follows the date then. */
  timeLabel: string
}

/**
 * The sidebar's "Upcoming" section, `memo`'d so a grid drag's per-pointermove
 * re-renders of `CalendarApp` skip it entirely rather than re-reconciling up
 * to `UPCOMING_LIMIT` rows on every frame of the gesture — see the comment on
 * `upcomingRows` in CalendarApp for why that mattered in practice, not just in
 * theory.
 */
const UpcomingList = memo(function UpcomingList({
  rows,
  emptyLabel,
  onPick,
}: {
  rows: UpcomingRow[]
  emptyLabel: string
  onPick: (start: Date) => void
}) {
  if (rows.length === 0) return <p className="text-xs text-ink-subtle">{emptyLabel}</p>
  return (
    <div className="-mx-1.5 flex flex-col gap-0.5">
      {rows.map((row) => (
        <button
          key={row.key}
          type="button"
          onClick={() => onPick(row.start)}
          className="flex items-center gap-2 rounded-control px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2"
        >
          <span
            className="h-6 w-1 shrink-0 rounded-full"
            style={{ backgroundColor: row.color ?? 'var(--mel-accent)' }}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-ink">{row.title}</span>
            <span className="block text-[11px] text-ink-subtle">
              {row.dateLabel}
              {row.timeLabel && ` · ${row.timeLabel}`}
            </span>
          </span>
        </button>
      ))}
    </div>
  )
})

/**
 * The sidebar's contents — calendar list and upcoming events — rendered in the
 * desktop aside and in the mobile sheet alike.
 */
export function CalendarSidebar({
  calendars,
  hidden,
  canCreate,
  showBirthdays,
  onToggle,
  onEditCalendar,
  onShareCalendar,
  search,
  onSearch,
  upcoming,
  onPickUpcoming,
  onImport,
}: {
  calendars: Calendar[]
  hidden: ReadonlySet<string>
  canCreate: boolean
  /** Whether any contact has a birthday, so the derived calendar exists. */
  showBirthdays: boolean
  onToggle: (calendarId: string) => void
  /** A calendar to edit, or 'new' for a fresh one. */
  onEditCalendar: (calendar: Calendar | 'new') => void
  /** Absent where the server cannot share. */
  onShareCalendar?: (calendar: Calendar) => void
  search: string
  onSearch: (value: string) => void
  upcoming: UpcomingRow[]
  onPickUpcoming: (start: Date) => void
  /** Absent where the server cannot read .ics files. */
  onImport?: () => void
}) {
  return (
    <>
      <div className="mb-1.5 flex items-center justify-between pr-1.5 pl-2.5">
        <span className="text-[11px] font-semibold tracking-[0.06em] text-ink-subtle uppercase">
          {t('cal.calendars')}
        </span>
        {canCreate && (
          <button
            type="button"
            aria-label={t('cal.calendar.new')}
            onClick={() => onEditCalendar('new')}
            className="flex h-11 w-11 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink lg:h-5 lg:w-5"
          >
            <Icon name="plus" size={13} />
          </button>
        )}
      </div>
      {calendars.map((c, i) => (
        <CalendarToggle
          key={c.id}
          name={c.name}
          color={c.color ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length]!}
          hidden={hidden.has(c.id)}
          onToggle={() => onToggle(c.id)}
          onEdit={c.mayWrite ? () => onEditCalendar(c) : undefined}
          onShare={onShareCalendar && (() => onShareCalendar(c))}
        />
      ))}
      {showBirthdays && (
        <CalendarToggle
          name={t('cal.birthdays')}
          color={BIRTHDAY_COLOR}
          hidden={hidden.has(BIRTHDAY_CALENDAR_ID)}
          onToggle={() => onToggle(BIRTHDAY_CALENDAR_ID)}
        />
      )}

      {onImport && (
        <button
          type="button"
          onClick={onImport}
          className="flex min-h-11 items-center gap-2 rounded-control px-2.5 text-left text-[13px] text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink lg:min-h-[34px]"
        >
          <Icon name="upload" size={13} />
          {t('cal.import')}
        </button>
      )}

      <div className="mt-3 flex flex-col gap-2 border-t border-line px-2.5 pt-3">
        <SearchInput
          value={search}
          onChange={onSearch}
          placeholder={t('cal.searchPlaceholder')}
          clearLabel={t('search.clear')}
        />
        <span className="text-[11px] font-semibold tracking-[0.06em] text-ink-subtle uppercase">
          {t('cal.upcoming')}
        </span>
        <UpcomingList
          rows={upcoming}
          emptyLabel={search ? t('cal.searchNoResults') : t('cal.upcomingEmpty')}
          onPick={onPickUpcoming}
        />
      </div>
    </>
  )
}

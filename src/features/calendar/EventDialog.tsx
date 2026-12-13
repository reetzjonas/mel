import { useRef, useState, type ReactNode } from 'react'
import type {
  Calendar,
  CalendarEvent,
  EventPrivacy,
  FreeBusyStatus,
  ParticipationStatus,
} from '../../domain/calendar'
import { reminderOf } from '../../lib/alerts'
import { attachmentsOf } from '../../lib/attachments'
import { t, type MsgKey } from '../../lib/i18n'
import { mapHref, webHref } from '../../lib/links'
import { repeatError } from '../../lib/recurrenceForm'
import { DialogHeader } from '../../ui/DialogHeader'
import { Select } from '../../ui/Select'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { EventAttachments } from './EventAttachments'
import { eventToForm, formToEvent, eventTimes, type EventForm } from './eventForm'
import { EventTimeField } from './EventTimeField'
import { ParticipantsField, ParticipantStatusBadge } from './ParticipantsField'
import { RecurrenceField } from './RecurrenceField'
import { ReminderField } from './ReminderField'

const RSVP_CHOICES = [
  ['accepted', 'cal.rsvp.accept'],
  ['tentative', 'cal.rsvp.maybe'],
  ['declined', 'cal.rsvp.decline'],
] as const satisfies ReadonlyArray<readonly [ParticipationStatus, MsgKey]>

/** An outbound link the person chooses to follow; nothing here is fetched by mel. */
function ExternalLink({
  href,
  join = false,
  children,
}: {
  href: string | null
  join?: boolean
  children: ReactNode
}) {
  if (!href) return null
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={
        join ? `${primaryButtonClass} inline-block` : 'ml-2 text-sm text-accent hover:underline'
      }
    >
      {children}
    </a>
  )
}

export function EventDialog({
  initial,
  calendars,
  accountId,
  canUseFiles = false,
  self,
  occurrence = false,
  onSave,
  onDelete,
  onRsvp,
  onClose,
}: {
  initial: CalendarEvent
  /** Omit or pass a single-item list to hide the calendar picker. */
  calendars?: Calendar[]
  accountId: string
  /** Whether the account has Files, to attach from. */
  canUseFiles?: boolean
  /** The address we invite people as, and the one we RSVP with. */
  self: { name: string; email: string }
  /** True when this is one occurrence of a series rather than the series. */
  occurrence?: boolean
  onSave: (e: CalendarEvent) => void
  onDelete: (() => void) | null
  onRsvp: (status: ParticipationStatus) => void
  onClose: () => void
}) {
  const [form, setForm] = useState(() => eventToForm(initial, calendars?.[0]?.id))
  function update(fields: Partial<EventForm>) {
    setForm((current) => ({ ...current, ...fields }))
  }
  const {
    title,
    calendarId,
    date,
    location,
    meetingUrl,
    freeBusy,
    privacy,
    categories,
    links,
    description,
    repeat,
    participants,
    reminder,
  } = form
  const [picking, setPicking] = useState(false)
  const initialReminder = reminderOf(initial.alerts ?? {})?.minutes ?? null
  const [showDetails, setShowDetails] = useState(
    Boolean(
      initial.location ||
      initial.meetingUrl ||
      initial.freeBusyStatus === 'free' ||
      (initial.privacy && initial.privacy !== 'public') ||
      initial.categories?.length ||
      attachmentsOf(initial.links).length ||
      initial.description ||
      initial.recurrenceRule ||
      initialReminder !== null,
    ),
  )
  const panel = useRef<HTMLDivElement>(null)
  const mobileViewport = useMobileViewport()
  // The file picker is a modal of its own; while it is open Escape and Tab belong to it.
  useModal({ panel, onClose, enabled: !picking })

  // On an invitation the organizer owns the event; we may only answer it.
  const me = initial.participants.find(
    (p) => !p.isOrganizer && p.email.toLowerCase() === self.email.trim().toLowerCase(),
  )

  function save() {
    const event = formToEvent(form, initial)
    if (event) onSave(event)
  }

  const invalidEnd = !eventTimes(form).duration
  const invalidRepeat = repeatError(repeat, date) !== null

  const shell = (children: ReactNode) => (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-6"
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={initial.id ? t('cal.editEvent') : t('cal.newEvent')}
        className="animate-rise flex h-full max-h-full w-full flex-col overflow-hidden bg-raised sm:h-auto sm:max-h-[92dvh] sm:max-w-lg sm:rounded-panel sm:shadow-overlay sm:ring-1 sm:ring-line"
        style={
          mobileViewport
            ? { height: `${mobileViewport.height}px`, maxHeight: `${mobileViewport.height}px` }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  )

  // On an invitation we may only answer, never edit.
  if (me && !initial.isOrganizerCopy) {
    const organizer = initial.participants.find((p) => p.isOrganizer)
    const when = initial.showWithoutTime
      ? initial.start.slice(0, 10)
      : `${initial.start.slice(0, 10)} ${initial.start.slice(11, 16)}`
    return shell(
      <>
        <DialogHeader title={t('cal.invitation')} closeLabel={t('cal.close')} onClose={onClose} />
        <div className="space-y-3 overflow-y-auto p-5">
          <p className="text-lg font-medium">{initial.title}</p>
          <dl className="space-y-1 text-sm">
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 text-ink-muted">{t('cal.when')}</dt>
              <dd>{when}</dd>
            </div>
            {initial.location && (
              <div className="flex gap-2">
                <dt className="w-20 shrink-0 text-ink-muted">{t('cal.location')}</dt>
                <dd className="min-w-0">
                  <span className="break-words">{initial.location}</span>
                  <ExternalLink href={mapHref(initial.location)}>
                    {t('cal.openInMaps')}
                  </ExternalLink>
                </dd>
              </div>
            )}
            {webHref(initial.meetingUrl ?? '') && (
              <div className="flex gap-2">
                <dt className="w-20 shrink-0 text-ink-muted">{t('cal.meetingLink')}</dt>
                <dd className="min-w-0">
                  <ExternalLink href={webHref(initial.meetingUrl ?? '')} join>
                    {t('cal.join')}
                  </ExternalLink>
                </dd>
              </div>
            )}
            {organizer && (
              <div className="flex gap-2">
                <dt className="w-20 shrink-0 text-ink-muted">{t('cal.organizer')}</dt>
                <dd>{organizer.name || organizer.email}</dd>
              </div>
            )}
          </dl>
          {initial.description && (
            <p className="text-sm whitespace-pre-wrap text-ink-muted">{initial.description}</p>
          )}
          <EventAttachments
            links={initial.links}
            accountId={accountId}
            canUseFiles={false}
            readOnly
          />
          <div className="space-y-1">
            <span className="text-xs text-ink-muted">{t('cal.attendees')}</span>
            <ul className="space-y-0.5">
              {initial.participants
                .filter((p) => !p.isOrganizer)
                .map((p) => (
                  <li key={p.id} className="flex items-center gap-2 px-2 py-1 text-sm">
                    <span className="min-w-0 flex-1 truncate">{p.name || p.email}</span>
                    <ParticipantStatusBadge status={p.status} />
                  </li>
                ))}
            </ul>
          </div>
          <div>
            <span className="text-xs text-ink-muted">{t('cal.yourReply')}</span>
            <div className="mt-1 flex flex-wrap gap-2">
              {RSVP_CHOICES.map(([status, label]) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={me.status === status}
                  onClick={() => onRsvp(status)}
                  className={me.status === status ? primaryButtonClass : secondaryButtonClass}
                >
                  {t(label)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </>,
    )
  }

  return shell(
    <>
      <DialogHeader
        title={initial.id ? t('cal.editEvent') : t('cal.newEvent')}
        closeLabel={t('cal.cancel')}
        onClose={onClose}
        action={
          <button
            type="button"
            onClick={save}
            disabled={!title.trim() || invalidEnd || invalidRepeat}
            className="text-sm font-semibold text-ink-muted hover:text-accent disabled:text-ink-subtle"
          >
            {participants.length > 0 ? t('cal.saveAndInvite') : t('cal.save')}
          </button>
        }
      />
      <div className="space-y-5 overflow-y-auto px-4 py-5 sm:px-5">
        <div className="space-y-2">
          <input
            className="min-h-11 w-full bg-transparent text-xl font-semibold outline-none placeholder:text-ink-subtle sm:min-h-0"
            placeholder={t('cal.title')}
            value={title}
            onChange={(e) => update({ title: e.target.value })}
            autoFocus
          />
          {calendars && calendars.length > 1 && (
            <Select
              aria-label={t('cal.calendar')}
              value={calendarId}
              onChange={(e) => update({ calendarId: e.target.value })}
              controlClassName="border-0 bg-transparent px-0 py-1.5 text-ink-muted focus:ring-0"
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          )}
        </div>

        <EventTimeField form={form} invalidEnd={invalidEnd} update={update} />

        <section className="space-y-2">
          <h3 className="text-sm font-medium">{t('cal.attendees')}</h3>
          <ParticipantsField
            value={participants}
            onChange={(participants) => update({ participants })}
            accountId={accountId}
            self={self}
          />
        </section>

        <section className="space-y-3">
          <button
            type="button"
            onClick={() => setShowDetails((shown) => !shown)}
            aria-expanded={showDetails}
            className="inline-flex min-h-11 items-center text-sm font-medium text-ink-muted hover:text-ink sm:min-h-0"
          >
            {showDetails ? t('cal.hideDetails') : t('cal.moreDetails')}
          </button>
          {showDetails && (
            <div className="space-y-4">
              <RecurrenceField
                value={repeat}
                startDate={date}
                onChange={(repeat) => update({ repeat })}
              />
              {!occurrence && (
                <ReminderField
                  reminder={reminder}
                  initialReminder={initialReminder}
                  onChange={(reminder) => update({ reminder })}
                />
              )}
              {occurrence && <p className="text-xs text-ink-muted">{t('cal.scope.hint')}</p>}
              <div className="space-y-3 pt-3">
                <input
                  className={inputClass}
                  placeholder={t('cal.location')}
                  value={location}
                  onChange={(e) => update({ location: e.target.value })}
                />
                {location.trim() && (
                  <ExternalLink href={mapHref(location)}>{t('cal.openInMaps')}</ExternalLink>
                )}
                <input
                  className={inputClass}
                  type="url"
                  inputMode="url"
                  placeholder={t('cal.meetingLink')}
                  aria-label={t('cal.meetingLink')}
                  value={meetingUrl}
                  onChange={(e) => update({ meetingUrl: e.target.value })}
                />
                {webHref(meetingUrl) && (
                  <ExternalLink href={webHref(meetingUrl)} join>
                    {t('cal.join')}
                  </ExternalLink>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-xs text-ink-muted">{t('cal.showAs')}</span>
                    <Select
                      value={freeBusy}
                      onChange={(e) => update({ freeBusy: e.target.value as FreeBusyStatus })}
                    >
                      <option value="busy">{t('cal.busy')}</option>
                      <option value="free">{t('cal.free')}</option>
                    </Select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-ink-muted">{t('cal.privacy')}</span>
                    <Select
                      value={privacy}
                      onChange={(e) => update({ privacy: e.target.value as EventPrivacy })}
                    >
                      <option value="public">{t('cal.privacy.public')}</option>
                      <option value="private">{t('cal.privacy.private')}</option>
                      <option value="secret">{t('cal.privacy.secret')}</option>
                    </Select>
                  </label>
                </div>
                <input
                  className={inputClass}
                  placeholder={t('cal.categories')}
                  aria-label={t('cal.categories')}
                  value={categories}
                  onChange={(e) => update({ categories: e.target.value })}
                />
                <textarea
                  className={`${inputClass} min-h-20`}
                  placeholder={t('cal.descriptionField')}
                  value={description}
                  onChange={(e) => update({ description: e.target.value })}
                />
                {!occurrence && (
                  <div className="space-y-1">
                    <span className="text-xs text-ink-muted">{t('cal.attachments')}</span>
                    <EventAttachments
                      links={links}
                      accountId={accountId}
                      canUseFiles={canUseFiles}
                      onChange={(links) => update({ links })}
                      onPicking={setPicking}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {onDelete && (
          <button type="button" onClick={onDelete} className="text-sm text-danger hover:underline">
            {t('cal.delete')}
          </button>
        )}
      </div>
    </>,
  )
}

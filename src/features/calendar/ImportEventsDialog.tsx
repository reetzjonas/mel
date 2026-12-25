import { useEffect, useRef, useState } from 'react'
import type { ImportableEvent } from '../../domain/calendar'
import { formatEventWhen } from '../../lib/eventWhen'
import { t, tf } from '../../lib/i18n'
import { importEvents, readEvents, type EventImportOutcome } from '../../services/eventImport'
import { DialogHeader } from '../../ui/DialogHeader'
import { Select } from '../../ui/Select'
import {
  modalPanelClass,
  modalScrimClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { useCalendars } from './hooks'

type Stage =
  | { step: 'choose' }
  | { step: 'busy' }
  | { step: 'review'; items: ImportableEvent[] }
  | { step: 'done'; outcome: EventImportOutcome }
  | { step: 'failed'; message: string }

/** How many events the review spells out. */
const PREVIEW = 100

/**
 * Importing an .ics file (issue #124): read it, show what is in it, then put
 * the events into the chosen calendar. Attendees are left out, so importing
 * a meeting never writes to the people in it.
 */
export function ImportEventsDialog({
  accountId,
  source,
  onClose,
}: {
  accountId: string
  /** A file, or the blob id of an attachment; without one the dialog asks for a file. */
  source: File | string | null
  onClose: () => void
}) {
  const [stage, setStage] = useState<Stage>({ step: source ? 'busy' : 'choose' })
  const [picked, setPicked] = useState<string | null>(null)
  const calendars = useCalendars(accountId)?.filter((c) => c.mayWrite)
  const calendar =
    calendars?.find((c) => c.id === picked) ?? calendars?.find((c) => c.isDefault) ?? calendars?.[0]
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: close, onClose })

  const load = (from: File | string) =>
    readEvents(accountId, from).then(
      (items): Stage =>
        items?.length
          ? { step: 'review', items }
          : { step: 'failed', message: t('cal.import.nothing') },
      (e: unknown): Stage => failed(e),
    )

  useEffect(() => {
    if (!source) return
    let alive = true
    void load(source).then((next) => alive && setStage(next))
    return () => {
      alive = false
    }
    // The dialog is mounted anew for every file.
    // oxlint-disable-next-line exhaustive-deps
  }, [accountId, source])

  async function run(items: ImportableEvent[]) {
    if (!calendar) return
    setStage({ step: 'busy' })
    try {
      setStage({ step: 'done', outcome: await importEvents(accountId, items, calendar.id) })
    } catch (e) {
      setStage(failed(e))
    }
  }

  return (
    <div
      className={modalScrimClass}
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('cal.import.title')}
        className={`${modalPanelClass} max-w-md max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
      >
        <DialogHeader
          title={t('cal.import.title')}
          closeLabel={t('cal.import.close')}
          closeRef={close}
          onClose={onClose}
        />
        <div className="space-y-4 overflow-y-auto p-4 sm:p-5">
          {stage.step === 'choose' && (
            <label className="block space-y-1">
              <span className="text-xs text-ink-muted">{t('cal.import.choose')}</span>
              <input
                type="file"
                accept=".ics,text/calendar"
                className="block w-full text-sm"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  setStage({ step: 'busy' })
                  void load(file).then(setStage)
                }}
              />
            </label>
          )}

          {stage.step === 'busy' && (
            <p role="status" className="text-sm text-ink-muted">
              {t('cal.import.busy')}
            </p>
          )}

          {stage.step === 'review' && (
            <>
              <p className="text-sm">{tf('cal.import.found', { n: String(stage.items.length) })}</p>
              <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-control border border-line text-sm">
                {stage.items.slice(0, PREVIEW).map(({ event }, i) => (
                  <li key={i} className="px-3 py-2">
                    <span className="block break-words font-medium">
                      {event.title || t('mail.invite.untitled')}
                    </span>
                    <span className="block text-xs text-ink-muted">
                      {formatEventWhen(event)}
                      {event.recurrenceRule && ` · ${t('cal.import.repeats')}`}
                    </span>
                  </li>
                ))}
              </ul>
              {stage.items.length > PREVIEW && (
                <p className="text-xs text-ink-muted">
                  {tf('cal.import.more', { n: String(stage.items.length - PREVIEW) })}
                </p>
              )}
              {stage.items.some(({ event }) => event.participants.length > 0) && (
                <p className="text-xs text-ink-muted">{t('cal.import.attendees')}</p>
              )}
              {!calendar ? (
                <p className="text-sm text-danger">{t('mail.invite.noCalendar')}</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {(calendars?.length ?? 0) > 1 && (
                    <Select
                      className="w-auto max-w-56"
                      aria-label={t('cal.calendar')}
                      value={calendar.id}
                      onChange={(e) => setPicked(e.target.value)}
                    >
                      {calendars?.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  )}
                  <button
                    type="button"
                    className={primaryButtonClass}
                    onClick={() => void run(stage.items)}
                  >
                    {t('cal.import.start')}
                  </button>
                </div>
              )}
            </>
          )}

          {stage.step === 'done' && (
            <>
              <div role="status" className="space-y-1 text-sm">
                <p>{tf('cal.import.done', { n: String(stage.outcome.created) })}</p>
                {stage.outcome.known > 0 && (
                  <p className="text-ink-muted">
                    {tf('cal.import.known', { n: String(stage.outcome.known) })}
                  </p>
                )}
              </div>
              {stage.outcome.refused.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-ink-muted">{t('cal.import.refused')}</p>
                  <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-sm">
                    {stage.outcome.refused.map((r, i) => (
                      <li key={i}>
                        {r.title || t('mail.invite.untitled')}
                        <span className="ml-2 text-xs text-ink-muted">{r.reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button type="button" className={primaryButtonClass} onClick={onClose}>
                {t('cal.import.close')}
              </button>
            </>
          )}

          {stage.step === 'failed' && (
            <>
              <p role="alert" className="text-sm text-danger">
                {stage.message}
              </p>
              <button type="button" className={secondaryButtonClass} onClick={onClose}>
                {t('cal.import.close')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function failed(e: unknown): Stage {
  const reason = e instanceof Error ? e.message : String(e)
  return { step: 'failed', message: tf('cal.import.failed', { reason }) }
}

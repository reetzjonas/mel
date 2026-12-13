import { t } from '../../lib/i18n'
import { inputClass } from '../../ui/styles'
import { changeStartDate, changeStartTime, toggleAllDay, type EventForm } from './eventForm'

export function EventTimeField({
  form,
  invalidEnd,
  update,
}: {
  form: EventForm
  invalidEnd: boolean
  update: (fields: Partial<EventForm>) => void
}) {
  const { date, time, endDate, endTime, allDay } = form
  return (
    <section className="space-y-3 rounded-panel bg-surface-2 p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{t('cal.when')}</h3>
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink-muted sm:min-h-0">
          <input
            type="checkbox"
            checked={allDay}
            onChange={(e) => update(toggleAllDay(form, e.target.checked))}
          />
          {t('cal.allDay')}
        </label>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
        <label className="space-y-1">
          <span className="text-xs text-ink-muted">{t('cal.startDate')}</span>
          <input
            className={inputClass}
            type="date"
            value={date}
            onChange={(e) => update(changeStartDate(form, e.target.value))}
          />
        </label>
        {!allDay && (
          <label className="space-y-1">
            <span className="text-xs text-ink-muted">{t('cal.startTime')}</span>
            <input
              className={inputClass}
              type="time"
              value={time}
              onChange={(e) => update(changeStartTime(form, e.target.value))}
            />
          </label>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
        <label className="space-y-1">
          <span className="text-xs text-ink-muted">{t('cal.endDate')}</span>
          <input
            className={inputClass}
            type="date"
            value={endDate}
            onChange={(e) => update({ endDate: e.target.value })}
          />
        </label>
        {!allDay && (
          <label className="space-y-1">
            <span className="text-xs text-ink-muted">{t('cal.endTime')}</span>
            <input
              className={inputClass}
              type="time"
              value={endTime}
              onChange={(e) => update({ endTime: e.target.value })}
            />
          </label>
        )}
      </div>
      {invalidEnd && <p className="text-xs text-danger">{t('cal.invalidEnd')}</p>}
    </section>
  )
}

import { REMINDER_PRESETS } from '../../lib/alerts'
import { t, type MsgKey } from '../../lib/i18n'
import { requestNotificationPermission } from '../../services/notifications'
import { Select } from '../../ui/Select'

const REMINDER_LABELS: Record<number, MsgKey> = {
  0: 'cal.reminder.m0',
  5: 'cal.reminder.m5',
  10: 'cal.reminder.m10',
  15: 'cal.reminder.m15',
  30: 'cal.reminder.m30',
  60: 'cal.reminder.m60',
  120: 'cal.reminder.m120',
  1440: 'cal.reminder.m1440',
  2880: 'cal.reminder.m2880',
}

/** The presets, plus the event's own value when another client set one that is not among them. */
function reminderChoices(current: number | null): Array<[number, string]> {
  const minutes =
    current !== null && !(current in REMINDER_LABELS)
      ? [...REMINDER_PRESETS, current]
      : REMINDER_PRESETS
  return [...minutes]
    .sort((a, b) => a - b)
    .map((m) => [
      m,
      REMINDER_LABELS[m]
        ? t(REMINDER_LABELS[m])
        : `${t('cal.reminder.custom')}: ${m} ${t('cal.min')}`,
    ])
}

export function ReminderField({
  reminder,
  initialReminder,
  onChange,
}: {
  reminder: number | null
  initialReminder: number | null
  onChange: (next: number | null) => void
}) {
  return (
    <label className="space-y-1">
      <span className="text-xs text-ink-muted">{t('cal.reminder')}</span>
      <Select
        value={reminder === null ? 'none' : String(reminder)}
        onChange={(e) => {
          const next = e.target.value === 'none' ? null : Number(e.target.value)
          onChange(next)
          if (next !== null && 'Notification' in window && Notification.permission === 'default')
            void requestNotificationPermission()
        }}
      >
        <option value="none">{t('cal.reminder.none')}</option>
        {reminderChoices(initialReminder).map(([m, label]) => (
          <option key={m} value={m}>
            {label}
          </option>
        ))}
      </Select>
    </label>
  )
}

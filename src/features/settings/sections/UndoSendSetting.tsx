import { useState } from 'react'
import { t, tf } from '../../../lib/i18n'
import { setUndoSendSeconds, UNDO_SEND_CHOICES, undoSendSeconds } from '../../../lib/undoSend'
import { Select } from '../../../ui/Select'

export function UndoSendSetting() {
  const [seconds, setSeconds] = useState(undoSendSeconds)
  // A stored value that is not on offer is still the one in force, so it is listed.
  const choices = [...new Set([...UNDO_SEND_CHOICES, seconds])].sort((a, b) => a - b)
  return (
    <div className="space-y-1">
      <Select
        className="sm:max-w-sm"
        aria-label={t('settings.undoSend')}
        value={seconds}
        onChange={(e) => {
          const picked = Number(e.target.value)
          setUndoSendSeconds(picked)
          setSeconds(picked)
        }}
      >
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {tf('settings.undoSend.seconds', { seconds: String(choice) })}
          </option>
        ))}
      </Select>
      <p className="text-xs text-ink-subtle">{t('settings.undoSend.hint')}</p>
    </div>
  )
}

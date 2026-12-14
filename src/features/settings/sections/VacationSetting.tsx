import { useEffect, useState } from 'react'
import { t } from '../../../lib/i18n'
import { connectionFor } from '../../../sync/connections'
import { type VacationSettings } from '../../../providers/types'
import { inputClass, primaryButtonClass } from '../../../ui/styles'

export function VacationSetting({ accountId }: { accountId: string }) {
  const [v, setV] = useState<VacationSettings | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void connectionFor(accountId).then((c) => c.mail?.getVacation().then(setV))
  }, [accountId])

  if (!v) return <p className="text-sm text-ink-muted">{t('mail.loading')}</p>
  return (
    <div className="space-y-3">
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
        <input
          type="checkbox"
          checked={v.enabled}
          onChange={(e) => setV({ ...v, enabled: e.target.checked })}
        />
        {t('settings.vacation.enabled')}
      </label>
      <p className="text-xs text-ink-subtle">{t('settings.vacation.filterHint')}</p>
      <input
        className={inputClass}
        placeholder={t('settings.vacation.subject')}
        value={v.subject}
        onChange={(e) => setV({ ...v, subject: e.target.value })}
      />
      <textarea
        className={`${inputClass} min-h-24`}
        placeholder={t('settings.vacation.body')}
        value={v.text}
        onChange={(e) => setV({ ...v, text: e.target.value })}
      />
      <button
        type="button"
        className={primaryButtonClass}
        onClick={() =>
          void connectionFor(accountId).then((c) =>
            c.mail?.setVacation(v).then(() => {
              setSaved(true)
              setTimeout(() => setSaved(false), 2000)
            }),
          )
        }
      >
        {saved ? t('settings.vacation.saved') : t('settings.vacation.save')}
      </button>
    </div>
  )
}

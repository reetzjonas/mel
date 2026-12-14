import { t } from '../../../lib/i18n'
import { scheduleSettingsSync } from '../../../services/settings'
import { Select } from '../../../ui/Select'

export function LanguageSetting({ accountId }: { accountId?: string }) {
  const stored = localStorage.getItem('mel:lang') ?? 'system'
  return (
    <Select
      className="sm:max-w-sm"
      aria-label={t('settings.language')}
      defaultValue={stored}
      onChange={(e) => {
        if (e.target.value === 'system') localStorage.removeItem('mel:lang')
        else localStorage.setItem('mel:lang', e.target.value)
        if (accountId) void scheduleSettingsSync(accountId, ['lang'])
        location.reload()
      }}
    >
      <option value="system">{t('settings.language.system')}</option>
      <option value="en">English</option>
      <option value="de">Deutsch</option>
    </Select>
  )
}

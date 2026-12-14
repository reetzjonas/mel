import { languagePreference, setLanguagePreference, t } from '../../../lib/i18n'
import { scheduleSettingsSync } from '../../../services/settings'
import { Select } from '../../../ui/Select'

export function LanguageSetting({ accountId }: { accountId?: string }) {
  return (
    <Select
      className="sm:max-w-sm"
      aria-label={t('settings.language')}
      defaultValue={languagePreference()}
      onChange={(e) => {
        const lang = e.target.value
        setLanguagePreference(lang === 'en' || lang === 'de' ? lang : 'system')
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

import { useTheme, type ThemePreference } from '../../../lib/theme'
import { t } from '../../../lib/i18n'
import { scheduleSettingsSync } from '../../../services/settings'
import { Select } from '../../../ui/Select'

export function ThemeSetting({ accountId }: { accountId?: string }) {
  const { preference, setPreference } = useTheme()
  return (
    <Select
      className="sm:max-w-sm"
      aria-label={t('settings.theme')}
      value={preference}
      onChange={(e) => {
        setPreference(e.target.value as ThemePreference)
        if (accountId) void scheduleSettingsSync(accountId, ['theme'])
      }}
    >
      <option value="system">{t('settings.theme.system')}</option>
      <option value="light">{t('settings.theme.light')}</option>
      <option value="dark">{t('settings.theme.dark')}</option>
    </Select>
  )
}

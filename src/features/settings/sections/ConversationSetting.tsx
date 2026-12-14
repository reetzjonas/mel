import { setConversationView, useConversationView } from '../../../lib/conversationView'
import { t } from '../../../lib/i18n'
import { scheduleSettingsSync } from '../../../services/settings'
import { Select } from '../../../ui/Select'

export function ConversationSetting({ accountId }: { accountId?: string }) {
  const conversationView = useConversationView()
  return (
    <div className="space-y-1">
      <Select
        className="sm:max-w-sm"
        aria-label={t('settings.conversations')}
        value={conversationView ? 'on' : 'off'}
        onChange={(e) => {
          setConversationView(e.target.value === 'on')
          if (accountId) void scheduleSettingsSync(accountId, ['conversationView'])
        }}
      >
        <option value="on">{t('settings.conversations.on')}</option>
        <option value="off">{t('settings.conversations.off')}</option>
      </Select>
      <p className="text-xs text-ink-subtle">{t('settings.conversations.hint')}</p>
    </div>
  )
}

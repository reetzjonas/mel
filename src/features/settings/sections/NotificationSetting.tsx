import { useState } from 'react'
import { t } from '../../../lib/i18n'
import { requestNotificationPermission } from '../../../services/notifications'
import { primaryButtonClass } from '../../../ui/styles'

export function NotificationSetting() {
  const [status, setStatus] = useState(
    'Notification' in window ? Notification.permission : 'denied',
  )
  if (status === 'granted')
    return <p className="text-sm text-ink-muted">{t('settings.notifications.enabled')}</p>
  if (status === 'denied' && Notification.permission === 'denied')
    return <p className="text-sm text-ink-muted">{t('settings.notifications.denied')}</p>
  return (
    <button
      type="button"
      className={primaryButtonClass}
      onClick={() =>
        void requestNotificationPermission().then((ok) => setStatus(ok ? 'granted' : 'denied'))
      }
    >
      {t('settings.notifications.enable')}
    </button>
  )
}

import { t } from '../../../lib/i18n'

/**
 * Whether — and why not — the settings above follow this account to another
 * browser. Capability-gated like every other sync feature in mel: there is
 * no separate toggle to turn it on, only this line saying what happened.
 */
export function SyncSetting({ hasFiles }: { hasFiles: boolean }) {
  return (
    <div className="space-y-1">
      <p className="text-sm text-ink-muted">
        {hasFiles ? t('settings.sync.active') : t('settings.sync.unavailable')}
      </p>
      {hasFiles && <p className="text-xs text-ink-subtle">{t('settings.sync.privacy')}</p>}
    </div>
  )
}

import type { Handlers } from '../outbox'
import { saveSettingsFile } from '../settingsWriter'

export const settingsHandlers = {
  async 'settings.save'({ accountId, conn, need }, action) {
    await saveSettingsFile(accountId, need(conn.files, 'files'), action.fields)
  },
} satisfies Partial<Handlers>

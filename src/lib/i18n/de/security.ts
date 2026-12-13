import type { security as english } from '../en/security'

export const security: Record<keyof typeof english, string> = {
  'crypto.unlockTitle': 'mel entsperren',
  'crypto.unlock': 'Entsperren',
  'crypto.passphrase': 'Passphrase',
  'crypto.wrongPassphrase': 'Falsche Passphrase',
  'crypto.section': 'Verschlüsselung lokaler Daten',
  'crypto.enabled': 'Lokale Daten sind verschlüsselt',
  'crypto.enable': 'Lokale Daten verschlüsseln',
  'crypto.enableHint':
    'Mails, Kontakte und Termine in diesem Browser werden mit einer Passphrase verschlüsselt. Ohne sie sind die lokalen Daten nicht lesbar.',
  'crypto.confirm': 'Passphrase wiederholen',
  'crypto.mismatch': 'Passphrasen stimmen nicht überein',
  'crypto.working': 'Verschlüssele…',
  'crypto.disable': 'Verschlüsselung deaktivieren',
  'crypto.lockNow': 'Jetzt sperren',
  'crypto.changePassphrase': 'Passphrase ändern',
  'crypto.currentPassphrase': 'Aktuelle Passphrase',
  'crypto.newPassphrase': 'Neue Passphrase',
  'crypto.changed': 'Passphrase geändert',
}

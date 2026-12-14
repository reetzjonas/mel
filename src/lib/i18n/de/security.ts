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
  'ear.section': 'Verschlüsselung auf dem Server',
  'ear.hint':
    'Der Server kann jede eingehende Nachricht an deinen OpenPGP-Schlüssel verschlüsseln, bevor er sie speichert. Mails auf dem Server sind dann nur mit deinem geheimen Schlüssel lesbar.',
  'ear.noKey': 'Erzeuge oder importiere zuerst oben einen OpenPGP-Schlüssel.',
  'ear.key': 'Schlüssel, an den verschlüsselt wird',
  'ear.backupFirst':
    'Exportiere diesen Schlüssel zuerst. Mit der einzigen Kopie wären an ihn verschlüsselte Mails für immer verloren.',
  'ear.turnOn': 'Eingehende Mails verschlüsseln',
  'ear.turnOnTitle': 'Eingehende Mails auf dem Server verschlüsseln?',
  'ear.cost':
    'Ab jetzt kann der Server den Text neuer Nachrichten nicht mehr durchsuchen, ihre Vorschau bleibt leer, und lesbar sind sie nur auf Geräten mit deinem geheimen Schlüssel. Mails, die schon auf dem Server liegen, bleiben unverändert.',
  'ear.on': 'Eingehende Mails werden an diesen Schlüssel verschlüsselt',
  'ear.notHeld':
    'mel hat diesen Schlüssel nicht, neue Mails sind hier also nicht lesbar. Importiere oben den geheimen Schlüssel.',
  'ear.offHint':
    'Ausschalten betrifft nur Mails, die ab jetzt ankommen. Bereits verschlüsselte Nachrichten bleiben verschlüsselt.',
  'ear.turnOff': 'Nicht mehr verschlüsseln',
  'ear.turnOffTitle': 'Eingehende Mails nicht mehr verschlüsseln?',
  'ear.failed': 'Diese Einstellung ließ sich nicht vom Server lesen.',
  'ear.refused': 'Der Server hat die Änderung nicht angenommen.',
}

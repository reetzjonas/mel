import type { notifications as english } from '../en/notifications'

export const notifications: Record<keyof typeof english, string> = {
  'push.section': 'Push-Benachrichtigungen (App geschlossen)',
  'push.hint':
    'Der Mailserver stellt Benachrichtigungen über den Push-Dienst deines Browsers zu — auch wenn mel geschlossen ist.',
  'push.enable': 'Push-Benachrichtigungen aktivieren',
  'push.disable': 'Push-Benachrichtigungen deaktivieren',
  'push.enabled': 'Push-Benachrichtigungen sind aktiv',
  'push.unsupported': 'Von diesem Server oder Browser nicht unterstützt',
  'push.working': 'Richte ein…',
  'push.newMail': 'Neue Nachricht',
  'push.details': 'Absender und Betreff nennen',
  'push.details.hint':
    'Eine Push-Nachricht enthält keinen Inhalt, mel muss den Server also erst nach der Nachricht fragen — das kostet bei jeder Benachrichtigung eine Anfrage und etwas Akku.',
  'push.details.on': 'Benachrichtigungen nennen Absender und Betreff',
  'push.details.off': 'Benachrichtigungen melden nur, dass Post da ist',
  'push.details.encrypted':
    'Nicht möglich, solange dieses Konto verschlüsselt ist: Benachrichtigungen entstehen ohne laufende App, und der Schlüssel zu deiner Post existiert nur, solange du angemeldet bist.',
  'app.updateAvailable': 'Update verfügbar',
  'app.reload': 'Neu laden',
}

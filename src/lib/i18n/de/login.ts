import type { login as english } from '../en/login'

export const login: Record<keyof typeof english, string> = {
  'login.title': 'Konto hinzufügen',
  'login.subtitle': 'Deine Mail bleibt auf diesem Gerät',
  'login.email': 'E-Mail-Adresse',
  'login.server': 'Serveradresse',
  'login.serverPlaceholder': 'mail.example.com',
  'login.noServer': 'Zu dieser Adresse wurde kein Mailserver gefunden.',
  'login.unreachable':
    'Keine Antwort von diesen Servern. Falls einer davon deiner ist, fehlen ihm vermutlich die CORS-Header — den echten Grund nennt die Browser-Konsole. Versucht:',
  'login.notFoundHelp':
    'Auf den üblichen Hostnamen war kein Server zu finden. Du kannst den DNS-Eintrag deiner Domain abfragen lassen oder die Serveradresse selbst eintragen.',
  'login.tryDns': 'Per DNS suchen',
  'login.tryDns.privacy':
    'Sendet deine E-Mail-Domain (nicht Adresse oder Passwort) an den öffentlichen DNS-Resolver von Cloudflare.',
  'login.noSrvRecord': 'Diese Domain veröffentlicht auch keinen JMAP-DNS-Eintrag.',
  'login.auth': 'Anmeldung',
  'login.auth.basic': 'Benutzername + Passwort',
  'login.auth.bearer': 'API-Token',
  'login.username': 'Benutzername',
  'login.password': 'Passwort',
  'login.apiToken': 'API-Token',
  'login.connect': 'Verbinden',
  'login.oauth': 'Über den Server anmelden',
  'login.oauthDirect': 'Weiter zur Anmeldeseite',
  'login.oauthDirectHelp':
    'Passwort und ggf. Einmalcode gibst du auf der Anmeldeseite deines Mailanbieters ein, nicht in mel.',
  'login.oauthManual': 'Serveradresse manuell eingeben (OAuth)',
  'login.oauthContinue': 'Server-Anmeldung öffnen',
  'login.oauthClientId': 'OAuth-Client-ID',
  'login.oauthWrongAccount': 'Der Server hat ein anderes E-Mail-Konto angemeldet.',
  'login.oauthReturn': 'Kehre zum mel-Tab zurück, um die Anmeldung abzuschließen.',
  'login.oauthInvalidReturn':
    'Keine passende mel-Anmeldung. Schließe diesen Tab und versuche es erneut.',
  'login.usePassword': 'Passwort oder API-Token verwenden',
  'login.connecting': 'Verbinde…',
  'login.failed': 'Anmeldung fehlgeschlagen',
  'login.totp': 'Bestätigungscode',
  'login.totpUnavailable':
    'Dieses Konto verlangt einen Einmalcode, aber der Token-Login des Servers (/api/auth) war nicht erreichbar — steht ein Reverse-Proxy davor, muss er auch /api/auth und /auth/ weiterleiten. Ein App-Passwort funktioniert solange.',
  'login.totpHint':
    'Dein Konto verlangt zusätzlich einen Einmalcode — gib den aus deiner Authenticator-App ein.',
  'auth.expired': 'Deine Anmeldung ist abgelaufen. Die Mails auf diesem Gerät bleiben erhalten.',
  'reauth.action': 'Erneut anmelden',
  'reauth.title': 'Erneut anmelden',
  'reauth.hint':
    'Der Server nimmt die Anmeldung dieses Geräts nicht mehr an — sie ist abgelaufen, wurde widerrufen oder das Passwort hat sich geändert. Hier gespeichert bleibt alles erhalten.',
  'reauth.submit': 'Anmelden',
  'login.noMailAccount': 'Server meldet keinen Mail-Account',
}

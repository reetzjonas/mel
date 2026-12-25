import type { app as english } from '../en/app'

export const app: Record<keyof typeof english, string> = {
  'app.cannotOpenFile': 'mel kann diese Datei nicht öffnen',
  'app.mail': 'Mail',
  'app.calendar': 'Kalender',
  'app.contacts': 'Kontakte',
  'app.files': 'Dateien',
  'app.notes': 'Notizen',
  'app.navigation': 'Anwendungen',
  'app.comingSoon.calendar': 'Kalender — kommt in einer späteren Phase',
  'app.comingSoon.contacts': 'Kontakte — kommen in einer späteren Phase',
  'theme.title': 'Design',
}

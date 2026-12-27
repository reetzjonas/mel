import type { sharing as english } from '../en/sharing'

export const sharing: Record<keyof typeof english, string> = {
  'sharing.action': 'Mit Personen teilen',
  'sharing.title': '„{name}“ teilen',
  'sharing.close': 'Schließen',
  'sharing.loading': 'Wird geladen …',
  'sharing.loadFailed': 'Es ließ sich nicht lesen, mit wem das geteilt ist.',
  'sharing.cannotShare': 'Du darfst nicht ändern, mit wem das geteilt ist.',
  'sharing.people': 'Personen mit Zugriff',
  'sharing.none': 'Noch mit niemandem geteilt.',
  'sharing.add': 'E-Mail-Adresse',
  'sharing.addButton': 'Teilen',
  'sharing.level': 'Zugriff',
  'sharing.level.read': 'Darf ansehen',
  'sharing.level.write': 'Darf bearbeiten',
  'sharing.level.manage': 'Vollzugriff',
  'sharing.remove': 'Zugriff entziehen',
  'sharing.unknown': 'Unbekannte Person',
  'sharing.nobody': 'Niemand auf diesem Server hat diese Adresse.',
  'sharing.self': 'Das ist deine eigene Adresse.',
  'sharing.closed':
    'Dieser Server lässt Apps nicht nach Personen suchen, deshalb lässt sich hier nichts teilen. Die Administration kann das erlauben.',
  'sharing.failed': 'Der Server hat abgelehnt: {reason}',
  'sharing.folderHint': 'Alles darin wird mitgeteilt.',
}

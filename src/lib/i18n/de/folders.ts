import type { folders as english } from '../en/folders'

export const folders: Record<keyof typeof english, string> = {
  'folder.new': 'Neuer Ordner',
  'folder.newSub': 'Neuer Unterordner',
  'folder.rename': 'Umbenennen',
  'folder.move': 'Verschieben nach…',
  'folder.moveTitle': 'Verschieben:',
  'folder.moveTop': 'Oberste Ebene',
  'folder.moveNowhere': 'Es gibt keinen anderen Platz für diesen Ordner.',
  'folder.delete': 'Ordner löschen',
  'folder.deleteConfirm': 'Diesen Ordner löschen?',
  'folder.deleteChildren': 'Die Unterordner werden mitgelöscht',
  'folder.deleteEmails':
    'Er enthält noch Mails. Mails, die es nur hier gibt, werden endgültig gelöscht; Mails, die auch woanders liegen, verlieren nur diesen Ordner',
  'folder.deleteFailed': 'Ordner konnte nicht gelöscht werden',
  'folder.menu': 'Ordner-Aktionen',
  'folder.list': 'Ordner',
  'folder.switch': 'Ordner wechseln',
  'folder.closeList': 'Ordnerliste schließen',
  'folder.create': 'Anlegen',
  'folder.save': 'Speichern',
  'folder.cancel': 'Abbrechen',
}

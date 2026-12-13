import type { appearance as english } from '../en/appearance'

export const appearance: Record<keyof typeof english, string> = {
  'settings.colors': 'Farben',
  'theme.accentHue': 'Akzent-Farbton',
  'theme.accentChroma': 'Akzent-Intensität',
  'theme.surfaceHue': 'Flächen-Farbton',
  'theme.surfaceTint': 'Flächen-Färbung',
  'theme.reset': 'Zurück zur Standardpalette',
  'theme.hint':
    'Die Helligkeit bleibt unangetastet — das hält den Text lesbar. Warn-, Fehler- und Ungelesen-Farben behalten ihren Farbton, denn dort ist die Farbe die Bedeutung. Nur dieses Gerät merkt sich die Einstellung.',
  'theme.contrast.body': 'Fließtext auf der Seite',
  'theme.contrast.muted': 'Sekundärtext auf einer Fläche',
  'theme.contrast.subtle': 'Blasser Text auf einer Fläche',
  'theme.contrast.accent': 'Beschriftung auf Akzent-Knopf',
  'settings.layout': 'Bereichsbreiten',
  'settings.layout.reset': 'Auf Standardbreiten zurücksetzen',
  'settings.layout.hint':
    'Ordnerliste und Nachrichtenliste lassen sich auf großen Bildschirmen breiter ziehen. Die Breiten merkt sich nur dieses Gerät.',
  'settings.layout.done': 'Bereichsbreiten zurückgesetzt',
}

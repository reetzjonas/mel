// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as german from './i18n/de'
import * as english from './i18n/en'

/** Load i18n afresh: the locale is resolved once, at module load. */
async function loadWith(language: string, stored?: string) {
  vi.resetModules()
  localStorage.clear()
  if (stored) localStorage.setItem('mel:lang', stored)
  vi.stubGlobal('navigator', { ...navigator, language })
  return import('./i18n')
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('picking a language', () => {
  it('follows the browser', async () => {
    expect((await loadWith('de-DE')).currentLocale).toBe('de')
    expect((await loadWith('en-GB')).currentLocale).toBe('en')
  })

  it('matches on the language, not on the region', async () => {
    // de-AT and de-CH are the same strings as far as this app is concerned.
    expect((await loadWith('de-AT')).currentLocale).toBe('de')
  })

  it('falls back to English for a language nothing is translated into', async () => {
    // Rendering nothing at all would be the alternative.
    expect((await loadWith('fr-FR')).currentLocale).toBe('en')
    expect((await loadWith('')).currentLocale).toBe('en')
  })

  it('lets a stored choice override the browser', async () => {
    expect((await loadWith('en-GB', 'de')).currentLocale).toBe('de')
    expect((await loadWith('de-DE', 'en')).currentLocale).toBe('en')
  })
})

describe('looking a string up', () => {
  it('answers in the chosen language', async () => {
    const { t } = await loadWith('de-DE')
    expect(t('mail.reply')).toBe('Antworten')
  })

  it('uses English directly when that is the language', async () => {
    const { t } = await loadWith('en-GB')
    expect(t('mail.reply')).toBe('Reply')
  })
})

describe('the translation tables themselves', () => {
  it('has exactly the same keys in German and English', () => {
    const keys = (areas: Record<string, object>) => Object.values(areas).flatMap(Object.keys).sort()
    expect(keys(german)).toEqual(keys(english))
  })

  it('translates the strings a German speaker meets first', async () => {
    const { t } = await loadWith('de-DE')
    for (const [key, english] of [
      ['login.connect', 'Connect'],
      ['mail.archive', 'Archive'],
      ['compose.send', 'Send'],
    ] as const) {
      expect(t(key), `${key} is still English`).not.toBe(english)
    }
  })
})

describe('tf', () => {
  it('fills placeholders, and leaves one it was given no value for', async () => {
    const { tf } = await loadWith('en-US')
    expect(tf('cal.notif.accepted', { name: 'Bob', title: 'Plan' })).toBe('Bob accepted “Plan”')
    expect(tf('cal.notif.accepted', { name: 'Bob' })).toBe('Bob accepted “{title}”')
  })

  it('reorders the sentence per language rather than gluing words together', async () => {
    const { tf } = await loadWith('de-DE')
    expect(tf('cal.notif.accepted', { name: 'Bob', title: 'Plan' })).toBe(
      'Bob hat „Plan“ angenommen',
    )
  })
})

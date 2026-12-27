// English is the source of truth. German must cover every key in each area.
// Resolve the locale once at startup from navigator.language, unless the
// user has stored an override (languagePreference below).
import { PREF, readPref, writePref } from '../preferences'
import * as german from './de'
import * as english from './en'

const en = {
  ...english.app,
  ...english.login,
  ...english.mail,
  ...english.appearance,
  ...english.mailList,
  ...english.folders,
  ...english.compose,
  ...english.shortcuts,
  ...english.sync,
  ...english.settings,
  ...english.filters,
  ...english.files,
  ...english.notes,
  ...english.contacts,
  ...english.calendar,
  ...english.security,
  ...english.pgp,
  ...english.notifications,
  ...english.sharing,
}

export type MsgKey = keyof typeof en

const de: Record<MsgKey, string> = {
  ...german.app,
  ...german.login,
  ...german.mail,
  ...german.appearance,
  ...german.mailList,
  ...german.folders,
  ...german.compose,
  ...german.shortcuts,
  ...german.sync,
  ...german.settings,
  ...german.filters,
  ...german.files,
  ...german.notes,
  ...german.contacts,
  ...german.calendar,
  ...german.security,
  ...german.pgp,
  ...german.notifications,
  ...german.sharing,
}

const locales: Record<string, Record<MsgKey, string>> = { de }

export type LanguagePreference = 'system' | 'en' | 'de'

/** The language chosen in settings, or 'system' to follow the browser. */
export function languagePreference(): LanguagePreference {
  const stored = readPref(PREF.lang)
  return stored === 'en' || stored === 'de' ? stored : 'system'
}

/** Takes effect on the next load: strings are resolved once, at startup. */
export function setLanguagePreference(lang: LanguagePreference): void {
  writePref(PREF.lang, lang === 'system' ? null : lang)
}

function resolveLocale(): string {
  const stored = readPref(PREF.lang)
  const raw = stored ?? (typeof navigator !== 'undefined' ? navigator.language : 'en')
  const short = raw.slice(0, 2).toLowerCase()
  return short in locales ? short : 'en'
}

export const currentLocale = resolveLocale()

/** `t` with `{name}`-style placeholders filled in, for a sentence whose word order differs by language. */
export function tf(key: MsgKey, vars: Record<string, string>): string {
  return t(key).replace(/\{(\w+)\}/g, (whole, name: string) => vars[name] ?? whole)
}

export function t(key: MsgKey): string {
  if (currentLocale !== 'en') {
    const v = locales[currentLocale]?.[key]
    if (v !== undefined) return v
  }
  return en[key]
}

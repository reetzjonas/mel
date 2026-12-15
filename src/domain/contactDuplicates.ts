// Finding cards that describe the same person, and folding them into one.

import type { Contact } from './contact'

const emailKey = (email: string) => {
  const e = email.trim().toLowerCase()
  return e.includes('@') ? `e:${e}` : null
}

/*
 * The last eight digits, because the same number is written "+49 30 123456"
 * on one card and "030 123456" on the next: the country code and trunk
 * prefix differ, the subscriber part does not. Eight is long enough that two
 * different people sharing it is rare, and short numbers are ignored outright.
 */
const phoneKey = (phone: string) => {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 8 ? `p:${digits.slice(-8)}` : null
}

/** Folded, accent-free, word order ignored: "Müller, Hans" and "hans muller" agree. */
export function normalizedName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(' ')
}

/*
 * Only a name the card actually carries: displayName() falls back to the
 * organization and then to the address, and two people at the same company
 * are not the same person.
 */
const nameKey = (c: Contact) => {
  const name = normalizedName([c.given, c.surname].filter(Boolean).join(' ') || c.fullName)
  return name.length >= 3 ? `n:${name}` : null
}

function keysOf(c: Contact): string[] {
  return [
    ...c.emails.map((e) => emailKey(e.value)),
    ...c.phones.map((p) => phoneKey(p.value)),
    nameKey(c),
  ].filter((k): k is string => k !== null)
}

/** How much a card holds; the fuller one survives a merge. */
function weight(c: Contact): number {
  return (
    [
      c.fullName,
      c.given,
      c.surname,
      c.nickname,
      c.organization,
      c.jobTitle,
      c.photo,
      c.birthday,
      c.note,
    ].filter(Boolean).length +
    c.emails.length +
    c.phones.length +
    c.addresses.length +
    c.urls.length +
    c.onlineServices.length +
    c.cryptoKeys.length
  )
}

/**
 * Sets of cards that look like the same person: sharing an email address, a
 * phone number, or a name. Linked transitively, so a card matching one by
 * address and another by phone pulls all three together.
 *
 * Each set leads with the card to keep: one with a uid first, since groups can
 * only point at a card that has one, then the fullest. Groups themselves are
 * never offered — two groups with the same name are usually on purpose.
 */
export function findDuplicates(contacts: readonly Contact[]): Contact[][] {
  const cards = contacts.filter((c) => c.kind !== 'group')
  const parent = cards.map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!
    return i
  }
  const owner = new Map<string, number>()
  cards.forEach((c, i) => {
    for (const key of keysOf(c)) {
      const seen = owner.get(key)
      if (seen === undefined) owner.set(key, i)
      else parent[root(i)] = root(seen)
    }
  })
  const sets = new Map<number, Contact[]>()
  cards.forEach((c, i) => {
    const r = root(i)
    sets.set(r, [...(sets.get(r) ?? []), c])
  })
  return [...sets.values()]
    .filter((set) => set.length > 1)
    .map((set) => [...set].sort((a, b) => Number(!a.uid) - Number(!b.uid) || weight(b) - weight(a)))
}

function union<T>(lists: T[][], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of lists.flat()) {
    const k = key(item)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(item)
  }
  return out
}

const first = (values: string[]) => values.find((v) => v.trim()) ?? ''

/**
 * One card holding everything the given ones did. The first is the one kept —
 * its id, uid and address books — and fills each single field where it has a
 * value; the others only fill gaps. Lists are joined without repeats, and
 * differing notes are all kept rather than any being picked over the others.
 */
export function mergeContacts(cards: readonly Contact[]): Contact {
  const [keep, ...rest] = cards
  if (!keep) throw new Error('mergeContacts needs at least one card')
  const all = [keep, ...rest]
  const pick = (
    field: keyof Pick<
      Contact,
      'fullName' | 'given' | 'surname' | 'nickname' | 'organization' | 'jobTitle' | 'photo'
    >,
  ) => first(all.map((c) => c[field]))
  return {
    ...keep,
    fullName: pick('fullName'),
    given: pick('given'),
    surname: pick('surname'),
    nickname: pick('nickname'),
    organization: pick('organization'),
    jobTitle: pick('jobTitle'),
    photo: pick('photo'),
    // A birthday with its year says more than one without.
    birthday:
      all.find((c) => /^\d{4}-/.test(c.birthday))?.birthday ?? first(all.map((c) => c.birthday)),
    emails: union(
      all.map((c) => c.emails),
      (e) => e.value.trim().toLowerCase(),
    ),
    phones: union(
      all.map((c) => c.phones),
      (p) => p.value.replace(/\D/g, '') || p.value,
    ),
    addresses: union(
      all.map((c) => c.addresses),
      (a) => a.full.trim().toLowerCase(),
    ),
    urls: union(
      all.map((c) => c.urls),
      (u) => u.value.trim().toLowerCase(),
    ),
    onlineServices: union(
      all.map((c) => c.onlineServices),
      (o) => `${o.user}|${o.uri}`.toLowerCase(),
    ),
    keywords: union(
      all.map((c) => c.keywords),
      (k) => k.toLowerCase(),
    ),
    relatedTo: union(
      all.map((c) => c.relatedTo),
      (r) => r.key,
    ),
    cryptoKeys: union(
      all.map((c) => c.cryptoKeys),
      (k) => k.uri,
    ),
    note: union(
      all.map((c) => (c.note.trim() ? [c.note.trim()] : [])),
      (n) => n,
    ).join('\n\n'),
  }
}

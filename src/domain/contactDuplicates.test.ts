import { describe, expect, it } from 'vitest'
import { emptyContact, emptyGroup, groupMembers, type Contact } from './contact'
import { findDuplicates, mergeContacts, normalizedName } from './contactDuplicates'

const card = (id: string, over: Partial<Contact> = {}): Contact => ({
  ...emptyContact('b'),
  emails: [],
  id,
  uid: `urn:uuid:${id}`,
  ...over,
})

const ids = (sets: Contact[][]) => sets.map((set) => set.map((c) => c.id))

describe('finding duplicates', () => {
  it('pairs cards sharing an address, whatever its case', () => {
    const sets = findDuplicates([
      card('a', { given: 'Ada', emails: [{ value: 'Ada@Example.org', label: null }] }),
      card('b', { given: 'Lovelace', emails: [{ value: 'ada@example.org ', label: 'work' }] }),
      card('c', { given: 'Grace', emails: [{ value: 'grace@example.org', label: null }] }),
    ])
    expect(ids(sets)).toEqual([['a', 'b']])
  })

  it('reads the same number through a country code and a trunk zero', () => {
    const sets = findDuplicates([
      card('a', { phones: [{ value: '+49 30 1234 5678', label: null }] }),
      card('b', { phones: [{ value: '030 / 12345678', label: null }] }),
      // Too short to mean anything on its own.
      card('c', { phones: [{ value: '112', label: null }] }),
      card('d', { phones: [{ value: '112', label: null }] }),
    ])
    expect(ids(sets)).toEqual([['a', 'b']])
  })

  it('matches names regardless of accents, case and order, but never on a company', () => {
    expect(normalizedName('Müller, Hans')).toBe(normalizedName('hans muller'))
    const sets = findDuplicates([
      card('a', { given: 'Hans', surname: 'Müller' }),
      card('b', { fullName: 'Muller Hans' }),
      card('c', { organization: 'ACME' }),
      card('d', { organization: 'ACME' }),
    ])
    expect(ids(sets)).toEqual([['a', 'b']])
  })

  it('links transitively, and never offers groups', () => {
    const sets = findDuplicates([
      card('a', { emails: [{ value: 'x@example.org', label: null }] }),
      card('b', {
        emails: [{ value: 'x@example.org', label: null }],
        phones: [{ value: '0171 2345678', label: null }],
      }),
      card('c', { phones: [{ value: '+49 171 2345678', label: null }] }),
      emptyGroup('b', 'Team'),
      { ...emptyGroup('b', 'Team'), id: 'g2' },
    ])
    expect(ids(sets).map((s) => [...s].sort())).toEqual([['a', 'b', 'c']])
  })

  it('leads with a card that has a uid, then the fullest', () => {
    const [set] = findDuplicates([
      card('bare', { uid: '', given: 'Ada', surname: 'Lovelace', note: 'lots', jobTitle: 'x' }),
      card('thin', { given: 'Ada', surname: 'Lovelace' }),
      card('full', { given: 'Ada', surname: 'Lovelace', organization: 'Analytical' }),
    ])
    expect(set!.map((c) => c.id)).toEqual(['full', 'thin', 'bare'])
  })
})

describe('merging', () => {
  it('keeps the first card’s identity and fills its gaps from the rest', () => {
    const merged = mergeContacts([
      card('keep', {
        given: 'Ada',
        emails: [{ value: 'ada@example.org', label: 'work' }],
        birthday: '--12-10',
        note: 'met at the RI',
      }),
      card('other', {
        addressBookIds: { other: true },
        given: 'Augusta',
        surname: 'Lovelace',
        emails: [
          { value: 'ADA@example.org', label: null },
          { value: 'ada@home.example', label: 'home' },
        ],
        birthday: '1815-12-10',
        keywords: ['math'],
        note: 'met at the RI',
      }),
      card('third', { note: 'wrote the first program', keywords: ['Math', 'history'] }),
    ])
    expect(merged.id).toBe('keep')
    expect(merged.uid).toBe('urn:uuid:keep')
    expect(merged.addressBookIds).toEqual({ b: true })
    expect(merged.given).toBe('Ada')
    expect(merged.surname).toBe('Lovelace')
    expect(merged.emails).toEqual([
      { value: 'ada@example.org', label: 'work' },
      { value: 'ada@home.example', label: 'home' },
    ])
    // The one with a year says more.
    expect(merged.birthday).toBe('1815-12-10')
    expect(merged.keywords).toEqual(['math', 'history'])
    expect(merged.note).toBe('met at the RI\n\nwrote the first program')
  })
})

describe('merging lists', () => {
  it('joins every list without repeats, comparing each the way it is written differently', () => {
    const merged = mergeContacts([
      card('keep', {
        urls: [{ value: 'https://ada.example', label: null }],
        addresses: [{ full: 'St James’s Square 12, London', label: 'home' }],
        onlineServices: [{ service: 'Mastodon', user: '@ada@x.social', uri: '' }],
        relatedTo: [{ key: 'urn:uuid:byron', relation: 'parent' }],
        cryptoKeys: [{ uri: 'data:application/pgp-keys;base64,AAAA', mediaType: '' }],
      }),
      card('other', {
        urls: [
          { value: 'HTTPS://ADA.EXAMPLE', label: 'work' },
          { value: 'https://engine.example', label: null },
        ],
        addresses: [{ full: 'st james’s square 12, london', label: null }],
        onlineServices: [
          { service: 'Mastodon', user: '@Ada@x.social', uri: '' },
          { service: 'Matrix', user: '@ada:m.org', uri: 'matrix:u/ada:m.org' },
        ],
        relatedTo: [
          { key: 'urn:uuid:byron', relation: '' },
          { key: 'Charles Babbage', relation: 'colleague' },
        ],
        cryptoKeys: [
          { uri: 'data:application/pgp-keys;base64,AAAA', mediaType: 'application/pgp-keys' },
        ],
      }),
    ])
    expect(merged.urls.map((u) => u.value)).toEqual([
      'https://ada.example',
      'https://engine.example',
    ])
    expect(merged.addresses).toHaveLength(1)
    expect(merged.onlineServices.map((o) => o.service)).toEqual(['Mastodon', 'Matrix'])
    expect(merged.relatedTo).toEqual([
      { key: 'urn:uuid:byron', relation: 'parent' },
      { key: 'Charles Babbage', relation: 'colleague' },
    ])
    expect(merged.cryptoKeys).toHaveLength(1)
  })

  it('refuses to merge nothing', () => {
    expect(() => mergeContacts([])).toThrow()
  })
})

describe('group members', () => {
  it('resolves uids to cards in the group’s order, skipping ones nobody carries', () => {
    const a = card('a')
    const b = card('b')
    const group = { ...emptyGroup('b', 'Team'), memberUids: [b.uid, 'urn:uuid:gone', a.uid] }
    expect(groupMembers(group, [a, b]).map((c) => c.id)).toEqual(['b', 'a'])
  })
})

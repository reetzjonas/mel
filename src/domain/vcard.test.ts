import { describe, expect, it } from 'vitest'
import { emptyContact, type Contact } from './contact'
import { parseVCards, toVCard } from './vcard'

function one(...lines: string[]) {
  const { cards, problems } = parseVCards(['BEGIN:VCARD', ...lines, 'END:VCARD'].join('\r\n'))
  expect(problems).toEqual([])
  expect(cards).toHaveLength(1)
  return cards[0]!
}

describe('parseVCards', () => {
  it('reads 2.1 bare types, UTF-8 bytes split by a soft break and unindented base64', () => {
    const c = one(
      'VERSION:2.1',
      'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:J=C3=',
      '=B6rg=20M=C3=BCller',
      'TEL;WORK;VOICE:555',
      'TEL;CELL:123',
      'PHOTO;PNG;BASE64:',
      'YWJj',
      'ZA==',
    )
    expect(c.fullName).toBe('Jörg Müller')
    expect(c.uid).toMatch(/^urn:uuid:/)
    expect(c.emails).toEqual([])
    expect(c.phones).toEqual([
      { value: '555', label: 'work' },
      { value: '123', label: null },
    ])
    expect(c.photo).toBe('data:image/png;base64,YWJjZA==')
  })

  it('uses 3.0 labels only where no address components survived', () => {
    const c = one(
      'VERSION:3.0',
      'item1.email;type=internet;TYPE="HOME":ada@example.org',
      'LABEL;TYPE=HOME:Redundant',
      'ADR;TYPE=home:box;suite;123 A\\;B;London;;NW1;UK',
      'ADR;TYPE=WORK:;;;;;;',
      'LABEL;TYPE=work:Office\\NSecond floor',
      'PHOTO;ENCODING=b;TYPE=JPEG:YWJj',
      '\tZA==',
      'KEY;ENCODING=b;TYPE=PGP:YWJj',
    )
    expect(c.emails).toEqual([{ value: 'ada@example.org', label: 'home' }])
    expect(c.addresses).toEqual([
      { full: '123 A;B, London, NW1, UK', label: 'home' },
      { full: 'Office\nSecond floor', label: 'work' },
    ])
    expect(c.photo).toBe('data:image/jpeg;base64,YWJjZA==')
    expect(c.cryptoKeys).toEqual([
      { uri: 'data:application/pgp-keys;base64,YWJj', mediaType: 'application/pgp-keys' },
    ])
  })

  it('distinguishes escaped separators, quoted parameters and lists in 4.0', () => {
    const c = one(
      'VERSION:4.0',
      'KIND:org',
      'ORG:One\\;Two;Department',
      'NICKNAME:One\\,Two,Other',
      'CATEGORIES:a\\,b,c\\\\,d',
      'CATEGORIES:d,e',
      'ADR;TYPE=pref,work;LABEL="Office: 42; B\\nNY":;;;;;;',
      'RELATED;TYPE=friend,colleague:urn:uuid:abc',
      'RELATED;VALUE=text:Somebody',
      'IMPP:xmpp:me@example.com',
      'X-SOCIALPROFILE;TYPE=Mastodon;X-USER=@ada:https://social.example/@ada',
      'PHOTO:https://example.org/photo.jpg',
      'KEY:data:application/pgp-keys;base64,QQ==',
      'X-UNKNOWN:ignored',
    )
    expect(c.kind).toBe('org')
    expect(c.organization).toBe('One;Two')
    expect(c.nickname).toBe('One,Two')
    expect(c.keywords).toEqual(['a,b', 'c\\', 'd', 'e'])
    expect(c.addresses).toEqual([{ full: 'Office: 42; B\nNY', label: 'work' }])
    expect(c.relatedTo).toEqual([
      { key: 'urn:uuid:abc', relation: 'friend' },
      { key: 'Somebody', relation: '' },
    ])
    expect(c.onlineServices).toEqual([
      { service: 'xmpp', user: 'me@example.com', uri: 'xmpp:me@example.com' },
      { service: 'Mastodon', user: '@ada', uri: 'https://social.example/@ada' },
    ])
    expect(c.photo).toBe('https://example.org/photo.jpg')
    expect(c.cryptoKeys[0]?.mediaType).toBe('application/pgp-keys')
  })

  it('recognises older Apple groups and keeps the original member identifiers', () => {
    const c = one(
      'FN:Friends',
      'X-ADDRESSBOOKSERVER-KIND:group',
      'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:1',
      'MEMBER:mailto:a@example.com',
    )
    expect(c.kind).toBe('group')
    expect(c.memberUids).toEqual(['urn:uuid:1', 'mailto:a@example.com'])
  })

  it('keeps positions across valid, truncated, empty and unreadable cards', () => {
    const result = parseVCards(
      [
        'preamble',
        'begin:vcard',
        'TEL:555',
        'end:vcard',
        'BEGIN:VCARD',
        'N:Lee;Ann;;;',
        'BEGIN:VCARD',
        'NOTE:nothing else',
        'END:VCARD',
        'BEGIN:VCARD',
        'broken',
        'FN:Ben',
        'END:VCARD',
        'junk',
        'BEGIN:VCARD',
        'FN:Cat',
        'END:VCARD',
        'BEGIN:VCARD',
        'FN:Dan',
      ].join('\n'),
    )
    expect(result.cards.map((c) => c.fullName)).toEqual(['', 'Cat'])
    expect(result.problems).toEqual([
      { index: 2, name: 'Ann Lee', reason: 'malformed' },
      { index: 3, name: '', reason: 'empty' },
      { index: 4, name: 'Ben', reason: 'malformed' },
      { index: 6, name: 'Dan', reason: 'malformed' },
    ])
  })

  it('normalises dates and ignores impossible or incomplete birthdays', () => {
    const dates = [
      '20010203',
      '2001-02-03T00:00:00Z',
      '--0229',
      '--02-03',
      '20010229',
      '2001',
      '---0203',
    ]
    expect(dates.map((date) => one('FN:A', `BDAY:${date}`).birthday)).toEqual([
      '2001-02-03',
      '2001-02-03',
      '--02-29',
      '--02-03',
      '',
      '',
      '',
    ])
  })
})

describe('toVCard', () => {
  it('round-trips the whole card except the server and address book ids', () => {
    const c: Contact = {
      ...emptyContact('contacts'),
      id: 'local',
      uid: 'urn:uuid:org',
      kind: 'group',
      fullName: 'Smith, Jo',
      given: 'Jo',
      surname: 'Smith; Jr.',
      nickname: 'J, J',
      organization: 'Smith; Partners',
      jobTitle: 'Partner',
      emails: [{ value: 'jo@example.org', label: 'work' }],
      phones: [{ value: '+1 555', label: null }],
      urls: [{ value: 'https://example.org/a,b', label: 'home' }],
      addresses: [{ full: '12 South St, Unit 1\nLondon', label: 'home' }],
      onlineServices: [
        { service: 'Matrix', user: '@jo:example.org', uri: 'matrix:u/jo:example.org' },
        { service: 'Chat', user: '@jo', uri: '' },
      ],
      keywords: ['Friends', 'One, Two'],
      relatedTo: [
        { key: 'Alex, Jr.', relation: 'spouse' },
        { key: 'urn:uuid:1', relation: '' },
      ],
      cryptoKeys: [{ uri: 'https://example.org/key', mediaType: 'application/pgp-keys' }],
      photo: 'data:image/gif;base64,YWJj',
      birthday: '--12-31',
      note: 'Line one\nLine two: \\, ; \\n',
      memberUids: ['urn:uuid:1', 'urn:uuid:2'],
    }
    const text = toVCard([c])
    expect(text).toContain('BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Smith\\, Jo\r\n')
    expect(text).toContain('BDAY:--1231\r\n')
    expect(text).toContain('RELATED;TYPE=spouse;VALUE=text:Alex\\, Jr.\r\n')
    const { id: _id, addressBookIds: _books, ...expected } = c
    expect(parseVCards(text)).toEqual({ cards: [expected], problems: [] })
  })

  it('folds at 75 UTF-8 bytes including the continuation space, never inside a character', () => {
    const fullName = 'a'.repeat(71) + '🌍あö'.repeat(30)
    const text = toVCard([{ ...emptyContact('a'), fullName }])
    expect(text).toContain('a\r\n 🌍')
    const encoder = new TextEncoder()
    for (const line of text.split('\r\n'))
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    expect(parseVCards(text).cards[0]?.fullName).toBe(fullName)
  })

  it('writes one FN per card even when only a uid is available', () => {
    const base = { ...emptyContact('a'), uid: 'urn:uuid:a', birthday: '2000-01-02' }
    const text = toVCard([
      { ...base, given: 'Ann', surname: 'Lee' },
      { ...base, organization: 'Office' },
      { ...base, emails: [{ value: 'a@example.org', label: null }] },
      base,
    ])
    expect(text).toContain('BDAY:20000102\r\n')
    expect(parseVCards(text).cards.map((c) => c.fullName)).toEqual([
      'Ann Lee',
      'Office',
      'a@example.org',
      'urn:uuid:a',
    ])
    expect(toVCard([])).toBe('')
  })
})

describe('parameter values', () => {
  it('reads caret escapes (RFC 6868) in a quoted parameter', () => {
    const { cards } = parseVCards(
      [
        'BEGIN:VCARD',
        'VERSION:4.0',
        'FN:Ada',
        `IMPP;X-SERVICE-TYPE="Say ^'hi^' ^^ there":xmpp:ada@example.org`,
        'END:VCARD',
      ].join('\r\n'),
    )
    expect(cards[0]!.onlineServices[0]!.service).toBe('Say "hi" ^ there')
  })
})

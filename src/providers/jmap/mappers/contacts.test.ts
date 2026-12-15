import { describe, expect, it } from 'vitest'
import { fromContact, toContact, type JmapContactCard } from './contacts'

const card: JmapContactCard = {
  id: 'c1',
  addressBookIds: { b: true },
  '@type': 'Card',
  version: '1.0',
  kind: 'individual',
  name: {
    full: 'Carla Muster',
    components: [
      { kind: 'given', value: 'Carla' },
      { kind: 'surname', value: 'Muster' },
    ],
  },
  organizations: { o0: { name: 'ACME GmbH' } },
  emails: { e0: { address: 'carla@example.com', contexts: { work: true } } },
  phones: { p0: { number: '+49 30 123456' } },
  addresses: { a0: { full: 'Musterstr. 1, 10115 Berlin' } },
  notes: { n0: { note: 'VIP' } },
}

describe('JSContact mapper', () => {
  it('maps a ContactCard to the domain contact', () => {
    const c = toContact(card)
    expect(c.id).toBe('c1')
    expect(c.given).toBe('Carla')
    expect(c.surname).toBe('Muster')
    expect(c.fullName).toBe('Carla Muster')
    expect(c.organization).toBe('ACME GmbH')
    expect(c.emails).toEqual([{ value: 'carla@example.com', label: 'work' }])
    expect(c.phones).toEqual([{ value: '+49 30 123456', label: null }])
    expect(c.addresses).toEqual([{ full: 'Musterstr. 1, 10115 Berlin', label: null }])
    expect(c.note).toBe('VIP')
  })

  it('round-trips through fromContact with the essential fields intact', () => {
    const c = toContact(card)
    const out = fromContact(c) as Record<string, any>
    expect(out['@type']).toBe('Card')
    expect(out['name'].components).toEqual([
      { kind: 'given', value: 'Carla' },
      { kind: 'surname', value: 'Muster' },
    ])
    expect(Object.values(out['emails'])[0]).toEqual({
      address: 'carla@example.com',
      contexts: { work: true },
    })
    expect(Object.values(out['organizations'])[0]).toEqual({ name: 'ACME GmbH' })
    expect(out['addressBookIds']).toEqual({ b: true })
  })

  it('handles cards with only an email address', () => {
    const c = toContact({
      id: 'c2',
      addressBookIds: { b: true },
      emails: { e0: { address: 'x@y.z' } },
    })
    expect(c.given).toBe('')
    expect(c.emails[0]?.value).toBe('x@y.z')
    const out = fromContact(c) as Record<string, unknown>
    // null, not undefined: see the clearing tests below.
    expect(out['name']).toBeNull()
  })
})

describe('clearing a field the card already has', () => {
  /*
   * ContactCard/set takes an update as a patch, so a property left out is one
   * the server keeps untouched. Emitting undefined for an emptied list meant
   * deleting a contact's last email saved without complaint and changed
   * nothing — the address was still there after the next sync.
   */
  it('says null for every field the contact no longer has', () => {
    const empty = toContact({ id: 'c3', addressBookIds: { b: true } })
    const out = fromContact(empty) as Record<string, unknown>
    for (const field of [
      'name',
      'nicknames',
      'organizations',
      'titles',
      'emails',
      'phones',
      'addresses',
      'links',
      'onlineServices',
      'keywords',
      'cryptoKeys',
      'notes',
    ])
      expect(out[field], field).toBeNull()
  })

  it('still sends the values a contact does have', () => {
    const c = toContact(card)
    const out = fromContact(c) as Record<string, unknown>
    expect(out['emails']).not.toBeNull()
    expect(out['phones']).not.toBeNull()
  })
})

describe('handles on other services', () => {
  const withService: JmapContactCard = {
    id: 'c4',
    addressBookIds: { b: true },
    onlineServices: {
      s0: { service: 'Mastodon', user: '@carla@chaos.social', uri: 'https://chaos.social/@carla' },
      s1: { service: 'Matrix', user: '@carla:example.org' },
      s2: { uri: 'https://signal.me/#p/x' },
      s3: { service: 'Ghost' },
    },
  }

  it('keeps the service, the handle and the link apart', () => {
    const c = toContact(withService)
    expect(c.onlineServices[0]).toEqual({
      service: 'Mastodon',
      user: '@carla@chaos.social',
      uri: 'https://chaos.social/@carla',
    })
    expect(c.onlineServices[1]).toEqual({ service: 'Matrix', user: '@carla:example.org', uri: '' })
    expect(c.onlineServices[2]).toEqual({ service: '', user: '', uri: 'https://signal.me/#p/x' })
  })

  // An entry naming a service and nothing else says nothing at all.
  it('drops an entry with neither handle nor link', () => {
    expect(toContact(withService).onlineServices).toHaveLength(3)
  })

  it('writes back the link it was given rather than losing it', () => {
    const out = fromContact(toContact(withService)) as Record<string, unknown>
    const services = Object.values(out['onlineServices'] as Record<string, unknown>)
    expect(services[0]).toEqual({
      '@type': 'OnlineService',
      service: 'Mastodon',
      user: '@carla@chaos.social',
      uri: 'https://chaos.social/@carla',
    })
  })

  /*
   * Stalwart stores no OnlineService without a uri and says nothing about it —
   * the card saves, reports success, and comes back a field short. A handle
   * with no link therefore travels as its own uri.
   */
  it('never writes an entry without a uri', () => {
    const out = fromContact(toContact(withService)) as Record<string, unknown>
    const services = Object.values(out['onlineServices'] as Record<string, Record<string, unknown>>)
    for (const s of services) expect(s['uri']).toBeTruthy()
    expect(services[1]).toEqual({
      '@type': 'OnlineService',
      service: 'Matrix',
      user: '@carla:example.org',
      uri: '@carla:example.org',
    })
  })
})

describe('tags on a card', () => {
  it('reads the set as a list, ignoring the ones switched off', () => {
    const c = toContact({
      id: 'c5',
      addressBookIds: { b: true },
      keywords: { friend: true, 'ski-club': true, former: false },
    })
    expect(c.keywords).toEqual(['friend', 'ski-club'])
  })

  it('writes the list back as a set', () => {
    const c = toContact({ id: 'c6', addressBookIds: { b: true } })
    const out = fromContact({ ...c, keywords: ['friend', 'ski-club'] }) as Record<string, unknown>
    expect(out['keywords']).toEqual({ friend: true, 'ski-club': true })
  })
})

describe('the picture on a card', () => {
  const uri = 'data:image/jpeg;base64,/9j/4AAQ'

  it('reads the photo out of the media map', () => {
    const c = toContact({
      id: 'c7',
      addressBookIds: { b: true },
      media: {
        m0: { '@type': 'Media', kind: 'logo', uri: 'https://x/logo.png' },
        m1: { '@type': 'Media', kind: 'photo', uri },
      },
    })
    expect(c.photo).toBe(uri)
  })

  it('has no photo when the card carries only other media', () => {
    const c = toContact({
      id: 'c8',
      addressBookIds: { b: true },
      media: { m0: { '@type': 'Media', kind: 'sound', uri: 'https://x/hi.mp3' } },
    })
    expect(c.photo).toBe('')
  })

  it('writes it back as a photo, and clears the map when removed', () => {
    const c = toContact({ id: 'c9', addressBookIds: { b: true } })
    const withPhoto = fromContact({ ...c, photo: uri }) as Record<string, unknown>
    expect(withPhoto['media']).toEqual({ m0: { '@type': 'Media', kind: 'photo', uri } })
    expect((fromContact(c) as Record<string, unknown>)['media']).toBeNull()
  })
})

describe('the birth anniversary', () => {
  const anniversary = (date: Record<string, unknown>, kind = 'birth') => ({
    id: 'c10',
    addressBookIds: { b: true },
    anniversaries: { a0: { '@type': 'Anniversary', kind, date } },
  })

  it('reads a full PartialDate', () => {
    expect(
      toContact(anniversary({ '@type': 'PartialDate', year: 1985, month: 4, day: 20 })).birthday,
    ).toBe('1985-04-20')
  })

  // The year is optional in a PartialDate and left out rather than invented.
  it('reads one with no year as one with no year', () => {
    expect(toContact(anniversary({ '@type': 'PartialDate', month: 4, day: 20 })).birthday).toBe(
      '--04-20',
    )
  })

  it('reads a Timestamp, which is the other shape a card may use', () => {
    expect(
      toContact(anniversary({ '@type': 'Timestamp', utc: '1985-04-20T00:00:00Z' })).birthday,
    ).toBe('1985-04-20')
  })

  it('ignores anniversaries that are not birthdays', () => {
    expect(
      toContact(anniversary({ '@type': 'PartialDate', year: 2010, month: 6, day: 5 }, 'wedding'))
        .birthday,
    ).toBe('')
  })

  it('writes a full date back as a PartialDate', () => {
    const c = toContact({ id: 'c11', addressBookIds: { b: true } })
    const out = fromContact({ ...c, birthday: '1985-04-20' }) as Record<string, unknown>
    expect(out['anniversaries']).toEqual({
      a0: {
        '@type': 'Anniversary',
        kind: 'birth',
        date: { '@type': 'PartialDate', year: 1985, month: 4, day: 20 },
      },
    })
  })

  it('writes one with no year without inventing one', () => {
    const c = toContact({ id: 'c12', addressBookIds: { b: true } })
    const out = fromContact({ ...c, birthday: '--04-20' }) as Record<string, unknown>
    const date = (out['anniversaries'] as Record<string, { date: Record<string, unknown> }>)['a0']!
      .date
    expect(date).toEqual({ '@type': 'PartialDate', month: 4, day: 20 })
  })

  it('clears the map when the birthday is removed', () => {
    const c = toContact({ id: 'c13', addressBookIds: { b: true } })
    expect((fromContact(c) as Record<string, unknown>)['anniversaries']).toBeNull()
  })
})

describe('public keys on a card', () => {
  const armored =
    'data:application/pgp-keys;base64,' +
    btoa('-----BEGIN PGP PUBLIC KEY BLOCK-----\nx\n-----END PGP PUBLIC KEY BLOCK-----\n')
  const withKeys: JmapContactCard = {
    id: 'c14',
    addressBookIds: { b: true },
    cryptoKeys: {
      k0: { '@type': 'CryptoKey', uri: armored, mediaType: 'application/pgp-keys' },
      // A card may say nothing about the type, and may point somewhere else
      // rather than carry the key — both are read as they are.
      k1: { '@type': 'CryptoKey', uri: 'https://example.com/erika.crt' },
      k2: { '@type': 'CryptoKey' },
    },
  }

  it('reads the key and whatever the card says it is', () => {
    const c = toContact(withKeys)
    expect(c.cryptoKeys).toEqual([
      { uri: armored, mediaType: 'application/pgp-keys' },
      { uri: 'https://example.com/erika.crt', mediaType: '' },
    ])
  })

  it('writes the type back only when there is one', () => {
    const out = fromContact(toContact(withKeys)) as Record<string, unknown>
    expect(Object.values(out['cryptoKeys'] as Record<string, unknown>)).toEqual([
      { '@type': 'CryptoKey', uri: armored, mediaType: 'application/pgp-keys' },
      { '@type': 'CryptoKey', uri: 'https://example.com/erika.crt' },
    ])
  })

  it('carries a key it cannot read rather than dropping it', () => {
    // Nothing here parses the key; a DER certificate from another client
    // survives an edit in mel unchanged, which is the whole job.
    const der = {
      uri: 'data:application/pkix-cert;base64,MIIB',
      mediaType: 'application/pkix-cert',
    }
    const c = { ...toContact(withKeys), cryptoKeys: [der] }
    const out = fromContact(c) as Record<string, unknown>
    expect(Object.values(out['cryptoKeys'] as Record<string, unknown>)).toEqual([
      { '@type': 'CryptoKey', ...der },
    ])
  })
})

describe('uids, relations and group members', () => {
  it('reads a card’s uid and who it is related to, keeping a key mel has no card for', () => {
    const c = toContact({
      ...card,
      uid: 'urn:uuid:carla',
      relatedTo: {
        'urn:uuid:ben': { '@type': 'Relation', relation: { spouse: true } },
        'Oma Ilse': { '@type': 'Relation', relation: {} },
      },
    })
    expect(c.uid).toBe('urn:uuid:carla')
    expect(c.relatedTo).toEqual([
      { key: 'urn:uuid:ben', relation: 'spouse' },
      { key: 'Oma Ilse', relation: '' },
    ])
  })

  it('writes the uid back unchanged, and leaves it out when the card has none', () => {
    // Stalwart takes the same uid in an update but refuses any change to it,
    // so an empty one must not go out as "".
    expect(fromContact(toContact({ ...card, uid: 'urn:uuid:carla' }))['uid']).toBe('urn:uuid:carla')
    expect(fromContact(toContact(card))['uid']).toBeUndefined()
  })

  it('writes relations as RFC 9553 Relation objects, and null once none are left', () => {
    const c = toContact(card)
    const out = fromContact({
      ...c,
      relatedTo: [
        { key: 'urn:uuid:ben', relation: 'spouse' },
        { key: ' ', relation: '' },
      ],
    })
    expect(out['relatedTo']).toEqual({
      'urn:uuid:ben': { '@type': 'Relation', relation: { spouse: true } },
    })
    expect(fromContact({ ...c, relatedTo: [] })['relatedTo']).toBeNull()
  })

  it('writes members only on a group, so editing a person never touches the key', () => {
    const group = toContact({ ...card, kind: 'group', members: { 'urn:uuid:a': true } })
    expect(group.memberUids).toEqual(['urn:uuid:a'])
    expect(fromContact(group)['members']).toEqual({ 'urn:uuid:a': true })
    expect(fromContact({ ...group, memberUids: [] })['members']).toBeNull()
    expect(fromContact(toContact(card))['members']).toBeUndefined()
  })
})

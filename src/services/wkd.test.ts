// @vitest-environment node
// OpenPGP.js checks `instanceof Uint8Array`; see pgp.test.ts.
import * as openpgp from 'openpgp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyContact, type Contact } from '../domain/contact'
import { keyFromText } from '../domain/contactKey'
import { db } from '../storage/db'
import { sealPlain } from '../storage/envelope'
import { lookupWkd } from './wkd'

const ACC = 'acc-wkd'
const carol = { name: 'Carol', email: 'Carol@Example.org' }

let carolKey: openpgp.PrivateKey
let otherKey: openpgp.PrivateKey

beforeAll(async () => {
  const gen = async (email: string) =>
    (await openpgp.generateKey({ userIDs: [{ email }], format: 'object' })).privateKey
  ;[carolKey, otherKey] = await Promise.all([gen('carol@example.org'), gen('dave@example.org')])
})

const fetchMock = vi.fn<typeof fetch>()
beforeEach(async () => {
  await db.contacts.clear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const keyResponse = (...keys: openpgp.Key[]) => {
  const parts = keys.map((k) => k.toPublic().write())
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    bytes.set(p, at)
    at += p.length
  }
  return new Response(bytes, { status: 200 })
}
const calledUrls = () => fetchMock.mock.calls.map(([url]) => String(url))

describe('lookupWkd', () => {
  it('asks the advanced host first and offers the key for a new card', async () => {
    fetchMock.mockResolvedValueOnce(keyResponse(carolKey))
    const result = await lookupWkd(ACC, carol)
    expect(calledUrls()).toEqual([
      expect.stringMatching(
        /^https:\/\/openpgpkey\.example\.org\/\.well-known\/openpgpkey\/example\.org\/hu\/\w{32}\?l=Carol$/,
      ),
    ])
    expect(result).toMatchObject({
      kind: 'offer',
      offer: { kind: 'add', contactId: null, info: { fingerprint: carolKey.getFingerprint() } },
    })
  })

  it('falls back to the direct method only when the advanced host does not answer', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(keyResponse(carolKey))
    expect((await lookupWkd(ACC, carol)).kind).toBe('offer')
    expect(calledUrls()[1]).toMatch(/^https:\/\/example\.org\/\.well-known\/openpgpkey\/hu\//)

    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect(await lookupWkd(ACC, carol)).toEqual({ kind: 'nothing' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('says unreachable when neither host answers', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await lookupWkd(ACC, carol)).toEqual({ kind: 'unreachable' })
  })

  it('ignores keys that do not name the address, and garbage', async () => {
    fetchMock.mockResolvedValueOnce(keyResponse(otherKey))
    expect(await lookupWkd(ACC, carol)).toEqual({ kind: 'nothing' })
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    expect(await lookupWkd(ACC, carol)).toEqual({ kind: 'nothing' })
    // A directory answering with two keys still yields the one for the address.
    fetchMock.mockResolvedValueOnce(keyResponse(otherKey, carolKey))
    expect((await lookupWkd(ACC, carol)).kind).toBe('offer')
  })

  it('compares with the contacts: nothing for the held key, a warning for another', async () => {
    const card: Contact = {
      ...emptyContact('ab1'),
      id: 'c1',
      emails: [{ label: null, value: 'carol@example.org' }],
      cryptoKeys: [keyFromText(carolKey.toPublic().armor())!],
    }
    await db.contacts.put({
      accountId: ACC,
      id: 'c1',
      addressBookIds: ['ab1'],
      sortKey: 'carol',
      payload: sealPlain(card),
    })
    fetchMock.mockResolvedValueOnce(keyResponse(carolKey))
    expect(await lookupWkd(ACC, carol)).toEqual({ kind: 'nothing' })

    const replaced = await openpgp.generateKey({
      userIDs: [{ email: 'carol@example.org' }],
      format: 'object',
    })
    fetchMock.mockResolvedValueOnce(keyResponse(replaced.privateKey))
    expect(await lookupWkd(ACC, carol)).toMatchObject({
      kind: 'offer',
      offer: { kind: 'differs' },
    })
  })
})

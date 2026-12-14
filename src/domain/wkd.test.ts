import { describe, expect, it } from 'vitest'
import { wkdAddress, wkdUrls, zbase32 } from './wkd'

const sha1 = async (s: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)))

describe('wkd', () => {
  // The example from draft-koch-openpgp-webkey-service, section 3.1.
  it('derives the draft’s example URLs for Joe.Doe@Example.ORG', async () => {
    const address = wkdAddress('Joe.Doe@Example.ORG')!
    expect(address).toEqual({ local: 'Joe.Doe', hashInput: 'joe.doe', domain: 'example.org' })
    const hash = zbase32(await sha1(address.hashInput))
    expect(hash).toBe('iy9q119eutrkn8s1mk4r39qejnbu3n5q')
    expect(wkdUrls(address, hash)).toEqual({
      advanced:
        'https://openpgpkey.example.org/.well-known/openpgpkey/example.org/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe',
      direct:
        'https://example.org/.well-known/openpgpkey/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe',
    })
  })

  it('lowers ASCII only, and escapes the local part in the query', () => {
    expect(wkdAddress('ÄRGER+Tag@x.example')).toMatchObject({
      local: 'ÄRGER+Tag',
      hashInput: 'Ärger+tag',
    })
    const urls = wkdUrls(wkdAddress('a+b&c@x.example')!, 'h')
    expect(urls.direct).toBe('https://x.example/.well-known/openpgpkey/hu/h?l=a%2Bb%26c')
  })

  it('refuses what is not an address', () => {
    expect(wkdAddress('nobody')).toBeNull()
    expect(wkdAddress('@example.org')).toBeNull()
    expect(wkdAddress('a@')).toBeNull()
    expect(wkdAddress('a@evil.example/path')).toBeNull()
  })

  it('encodes partial groups at the end', () => {
    expect(zbase32(new Uint8Array([]))).toBe('')
    expect(zbase32(new Uint8Array([0xff]))).toBe('9h')
  })
})

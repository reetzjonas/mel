// @vitest-environment node
// OpenPGP.js checks `instanceof Uint8Array`; see pgp.test.ts.
import * as openpgp from 'openpgp'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerEncryptionProvider } from '../providers/types'
import { db } from '../storage/db'
import { generateOwnKey, importOwnKey, lockOwnKeys, markExported } from './pgpKeys'
import {
  disableServerEncryption,
  enableServerEncryption,
  KeyNotBackedUp,
  serverEncryption,
} from './serverEncryption'

const provider = {
  status: vi.fn<ServerEncryptionProvider['status']>(),
  enable: vi.fn<ServerEncryptionProvider['enable']>(),
  disable: vi.fn<ServerEncryptionProvider['disable']>(),
}
let offered: ServerEncryptionProvider | null = provider
vi.mock('../sync/connections', () => ({
  connectionFor: async () => ({ serverEncryption: offered }),
}))

const ACC = 'acc-ear'
const PASS = 'correct horse'
let alice: openpgp.PrivateKey

beforeAll(async () => {
  alice = (
    await openpgp.generateKey({
      userIDs: [{ name: 'Alice', email: 'alice@example.org' }, { email: 'a@work.example' }],
      format: 'object',
    })
  ).privateKey
})

beforeEach(async () => {
  await db.pgpKeys.clear()
  lockOwnKeys()
  offered = provider
  provider.status.mockReset()
  provider.enable.mockReset().mockResolvedValue()
  provider.disable.mockReset().mockResolvedValue()
})

const imported = async () => {
  const sealed = (await openpgp.encryptKey({ privateKey: alice, passphrase: PASS })).armor()
  await importOwnKey(ACC, sealed, PASS)
}

describe('serverEncryption', () => {
  it('is off without the capability or when the server says so', async () => {
    offered = null
    expect(await serverEncryption(ACC)).toEqual({ enabled: false })
    offered = provider
    provider.status.mockResolvedValue({ enabled: false })
    expect(await serverEncryption(ACC)).toEqual({ enabled: false })
  })

  it('names the key in use, and whether mel holds it', async () => {
    provider.status.mockResolvedValue({ enabled: true, publicKey: alice.toPublic().armor() })
    expect(await serverEncryption(ACC)).toMatchObject({
      enabled: true,
      held: false,
      info: { fingerprint: alice.getFingerprint() },
    })
    await imported()
    expect(await serverEncryption(ACC)).toMatchObject({ enabled: true, held: true })

    provider.status.mockResolvedValue({ enabled: true, publicKey: null })
    expect(await serverEncryption(ACC)).toEqual({ enabled: true, info: null, held: false })
  })
})

describe('enableServerEncryption', () => {
  it('uploads only the public half, for every address on the key', async () => {
    await imported()
    await enableServerEncryption(ACC, alice.getFingerprint())
    const [armored, emails] = provider.enable.mock.calls[0]!
    const uploaded = await openpgp.readKey({ armoredKey: armored })
    expect(uploaded.isPrivate()).toBe(false)
    expect(uploaded.getFingerprint()).toBe(alice.getFingerprint())
    expect(emails).toEqual(['alice@example.org', 'a@work.example'])
  })

  it('refuses a key whose only copy is in this browser, until it is exported', async () => {
    const own = await generateOwnKey(ACC, { name: '', email: 'alice@example.org' }, PASS)
    await expect(enableServerEncryption(ACC, own.fingerprint)).rejects.toBeInstanceOf(
      KeyNotBackedUp,
    )
    expect(provider.enable).not.toHaveBeenCalled()
    await markExported(ACC, own.fingerprint)
    await enableServerEncryption(ACC, own.fingerprint)
    expect(provider.enable).toHaveBeenCalledOnce()
  })

  it('refuses an unknown key, or a server without the capability', async () => {
    await expect(enableServerEncryption(ACC, 'nope')).rejects.toThrow()
    await imported()
    offered = null
    await expect(enableServerEncryption(ACC, alice.getFingerprint())).rejects.toThrow()
  })
})

describe('disableServerEncryption', () => {
  it('turns it off where the server offers it, and is a no-op elsewhere', async () => {
    await disableServerEncryption(ACC)
    expect(provider.disable).toHaveBeenCalledOnce()
    offered = null
    await disableServerEncryption(ACC)
    expect(provider.disable).toHaveBeenCalledOnce()
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Identity } from '../domain/identity'

const stored: Identity = {
  id: 'i1',
  name: 'Alice',
  email: 'alice@example.test',
  replyTo: null,
  textSignature: '',
  htmlSignature: '',
  mayDelete: true,
}

const mail = {
  identities: vi.fn(async () => [stored]),
  saveIdentity: vi.fn(async (_e: unknown) => null as unknown),
  destroyIdentity: vi.fn(async (_id: string) => null as unknown),
}
let mailProvider: typeof mail | null = mail
vi.mock('../sync/connections', () => ({
  connectionFor: () => Promise.resolve({ mail: mailProvider }),
}))

const { deleteIdentity, getIdentities, saveIdentity } = await import('./identities')

beforeEach(() => {
  vi.clearAllMocks()
  mailProvider = mail
})

describe('the addresses this account may send from', () => {
  it('asks the server once per account', async () => {
    // The compose form opens often and these do not change within a session;
    // a round trip each time delays the form for nothing.
    await getIdentities('cache-me')
    await getIdentities('cache-me')

    expect(mail.identities).toHaveBeenCalledTimes(1)
  })

  it('is an empty list, not a failure, without a mail provider', async () => {
    // A contacts-only server: compose is hidden, and nothing here should throw
    // on the way to finding that out.
    mailProvider = null

    await expect(getIdentities('no-mail')).resolves.toEqual([])
  })
})

describe('changing them', () => {
  it('hands the composer the new list after a save and after a delete', async () => {
    await getIdentities('acc')
    const renamed = { ...stored, name: 'Alice B.' }
    mail.identities.mockResolvedValueOnce([renamed])

    await expect(saveIdentity('acc', renamed)).resolves.toEqual([renamed])
    await expect(getIdentities('acc')).resolves.toEqual([renamed])

    mail.identities.mockResolvedValueOnce([])
    await expect(deleteIdentity('acc', 'i1')).resolves.toEqual([])
  })

  it('passes on why the server refused, and keeps the list it had', async () => {
    await getIdentities('refused')
    mail.saveIdentity.mockResolvedValueOnce({
      type: 'invalidProperties',
      description: 'E-mail address not configured for this account.',
      permanent: true,
    })

    await expect(saveIdentity('refused', stored)).rejects.toThrow('not configured')
    await getIdentities('refused')
    expect(mail.identities).toHaveBeenCalledTimes(1)
  })
})

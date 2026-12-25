import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmailHeader } from '../domain/email'
import type { Identity } from '../domain/identity'

const send = vi.fn(async (_r: unknown) => null as unknown)
vi.mock('../sync/connections', () => ({
  connectionFor: () => Promise.resolve({ mail: { sendReadReceipt: send } }),
}))
vi.mock('../sync/engine', () => ({ syncAccount: () => Promise.resolve() }))
let identities: Partial<Identity>[] = []
vi.mock('./identities', () => ({ getIdentities: () => Promise.resolve(identities) }))
const setKeyword = vi.fn(async (..._a: unknown[]) => {})
vi.mock('./mailActions', () => ({ setKeyword: (...a: unknown[]) => setKeyword(...a) }))

const { declineReadReceipt, sendReadReceipt } = await import('./readReceipts')

const email = {
  id: 'e1',
  subject: 'Offer',
  to: [{ name: null, email: 'Sales@example.test' }],
  cc: [],
} as unknown as EmailHeader

beforeEach(() => {
  vi.clearAllMocks()
  identities = [
    { id: 'main', email: 'alice@example.test' },
    { id: 'sales', email: 'sales@example.test' },
  ]
})

describe('sending a read receipt', () => {
  it('answers as the address the message was written to', async () => {
    await sendReadReceipt('acc', email)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ emailId: 'e1', identityId: 'sales' }),
    )
  })

  it('answers as the first identity when none was addressed, as with a blind copy', async () => {
    await sendReadReceipt('acc', { ...email, to: [] })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ identityId: 'main' }))
  })

  it('says so when nothing went out', async () => {
    send.mockResolvedValueOnce({ type: 'forbidden', permanent: true })
    await expect(sendReadReceipt('acc', email)).rejects.toThrow('forbidden')
    identities = []
    await expect(sendReadReceipt('acc', email)).rejects.toThrow()
  })
})

it('declining marks the message as settled for every client', async () => {
  await declineReadReceipt('acc', 'e1')
  expect(setKeyword).toHaveBeenCalledWith('acc', 'e1', '$mdnsent', true)
  expect(send).not.toHaveBeenCalled()
})

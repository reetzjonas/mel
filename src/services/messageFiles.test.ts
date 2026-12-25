import { beforeEach, describe, expect, it, vi } from 'vitest'

const mail = {
  uploadBlob: vi.fn(async (data: ArrayBuffer, _type: string) => ({
    blobId: `blob-${data.byteLength}`,
    size: data.byteLength,
  })),
  importEmail: vi.fn(async (_blobId: string, _mailboxId: string) => null as unknown),
  parseEmail: vi.fn(async (_blobId: string) => null),
}
let provider: typeof mail | null = mail
vi.mock('../sync/connections', () => ({
  connectionFor: () => Promise.resolve({ mail: provider }),
}))
const syncAccount = vi.fn(() => Promise.resolve())
vi.mock('../sync/engine', () => ({ syncAccount: () => syncAccount() }))

const { importMessageBlob, importMessageFiles, readMessageBlob } = await import('./messageFiles')

const file = (name: string, size: number) => new File([new Uint8Array(size)], name)

beforeEach(() => {
  vi.clearAllMocks()
  provider = mail
})

describe('importing message files', () => {
  it('carries on past one that is not a message, and names it', async () => {
    mail.importEmail.mockImplementation(async (blobId) =>
      blobId === 'blob-2' ? { type: 'invalidEmail', permanent: true } : null,
    )
    mail.uploadBlob.mockRejectedValueOnce(new Error('too large'))

    const outcome = await importMessageFiles(
      'acc',
      [file('huge.eml', 9), file('good.eml', 1), file('photo.eml', 2), file('fine.eml', 3)],
      'inbox',
    )

    expect(outcome).toEqual({ imported: 2, refused: ['huge.eml', 'photo.eml'] })
    expect(mail.importEmail).toHaveBeenCalledWith('blob-1', 'inbox')
    expect(syncAccount).toHaveBeenCalledTimes(1)
  })

  it('reports why a single one was refused', async () => {
    mail.importEmail.mockResolvedValueOnce({ type: 'overQuota', permanent: true })
    await expect(importMessageBlob('acc', 'b', 'inbox')).rejects.toThrow('overQuota')
    expect(syncAccount).not.toHaveBeenCalled()
  })
})

it('needs a server that has mail', async () => {
  provider = null
  await expect(readMessageBlob('acc', 'b')).rejects.toThrow()
})

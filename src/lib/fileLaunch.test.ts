// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onFilesOpened, openedFileKind } from './fileLaunch'

afterEach(() => vi.unstubAllGlobals())

it('goes by the extension, in any case', () => {
  expect(openedFileKind('Offer.v2.EML')).toBe('message')
  expect(openedFileKind('holidays.ics')).toBe('events')
  expect(openedFileKind('ada.vcf')).toBe('contacts')
  expect(openedFileKind('ada.vcard')).toBe('contacts')
  expect(openedFileKind('eml')).toBeNull()
  expect(openedFileKind('photo.png')).toBeNull()
})

describe('files handed over by the system', () => {
  type Consumer = (params: { files?: unknown[] }) => void
  const listen = () => {
    const setConsumer = vi.fn<(c: Consumer) => void>()
    vi.stubGlobal('launchQueue', { setConsumer })
    const listener = vi.fn()
    onFilesOpened(listener)
    return { launch: setConsumer.mock.calls[0]![0], listener }
  }

  it('passes on the readable ones of a launch', async () => {
    const { launch, listener } = listen()
    const file = new File(['x'], 'a.eml')
    launch({
      files: [
        { kind: 'file', getFile: () => Promise.resolve(file) },
        { kind: 'file', getFile: () => Promise.reject(new Error('gone')) },
        { kind: 'directory' },
      ],
    })
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith([file]))
  })

  it('stays quiet for a launch without files, and without the API', () => {
    const { launch, listener } = listen()
    launch({ files: [] })
    launch({})
    expect(listener).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
    expect(() => onFilesOpened(listener)).not.toThrow()
  })
})

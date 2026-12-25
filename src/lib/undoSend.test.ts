// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { setUndoSendSeconds, undoSendSeconds } from './undoSend'

describe('the undo-send window', () => {
  beforeEach(() => localStorage.clear())

  it('is ten seconds until somebody picks another', () => {
    expect(undoSendSeconds()).toBe(10)
    setUndoSendSeconds(30)
    expect(undoSendSeconds()).toBe(30)
  })

  // Read as 0 it would send at once, and as NaN the queue would never be due.
  it.each(['', 'nonsense', '0', '-5', '2.5', '600'])('falls back to ten for %j', (stored) => {
    localStorage.setItem('mel:undo-send', stored)
    expect(undoSendSeconds()).toBe(10)
  })
})

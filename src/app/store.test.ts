import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUi } from './store'

const ui = () => useUi.getState()

beforeEach(() => {
  useUi.setState({ snackbar: null, compose: null })
})

describe('the snackbar', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('goes away on its own', () => {
    ui().showSnackbar({ message: 'Archived' }, 5_000)
    expect(ui().snackbar).not.toBeNull()

    vi.advanceTimersByTime(5_000)
    expect(ui().snackbar).toBeNull()
  })

  it('gives a second message the full time, not the remainder of the first', () => {
    // Undo lives in here. Inheriting the previous message's countdown would
    // take the undo away early, and the action would stand.
    ui().showSnackbar({ message: 'first' }, 5_000)
    vi.advanceTimersByTime(4_000)
    ui().showSnackbar({ message: 'second' }, 5_000)

    vi.advanceTimersByTime(2_000)
    expect(ui().snackbar).toMatchObject({ message: 'second' })

    vi.advanceTimersByTime(3_500)
    expect(ui().snackbar).toBeNull()
  })

  it('stays gone when dismissed by hand', () => {
    // The timer of a dismissed message must not fire later and clear a newer
    // one that is still wanted.
    ui().showSnackbar({ message: 'first' }, 5_000)
    ui().hideSnackbar()
    ui().showSnackbar({ message: 'second' }, 10_000)

    vi.advanceTimersByTime(6_000)
    expect(ui().snackbar).toMatchObject({ message: 'second' })
  })
})

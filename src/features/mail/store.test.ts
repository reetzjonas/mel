import { beforeEach, describe, expect, it } from 'vitest'
import { useMailUi } from './store'

const ui = () => useMailUi.getState()

beforeEach(() => {
  useMailUi.setState({ mailSelectionClearSignal: 0 })
})

describe('the mail selection clear signal', () => {
  it('bumps on every call, so a listening effect always sees a fresh value', () => {
    // The actual selection lives in lib/selection.ts's useSelection, local to
    // mail.$mailboxId.tsx; this is only the cross-route nudge MailboxSidebar
    // (a sibling route, not a descendant) uses to say "that one is now
    // stale" after moving a dragged selection elsewhere. A boolean would
    // miss a second clear while the first hadn't been observed yet — a
    // counter, not a flag.
    ui().clearMailSelection()
    expect(ui().mailSelectionClearSignal).toBe(1)
    ui().clearMailSelection()
    expect(ui().mailSelectionClearSignal).toBe(2)
  })
})

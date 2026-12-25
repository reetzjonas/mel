// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useModal } from './useModal'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Modal({ onClose }: { onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useModal({ panel, onClose })
  return <div ref={panel} tabIndex={-1} />
}

it('closes only the topmost of two open modals on Escape', () => {
  const closeOuter = vi.fn()
  function Nested() {
    const [inner, setInner] = useState(false)
    return (
      <>
        <Modal onClose={closeOuter} />
        <button onClick={() => setInner(true)}>Open inner</button>
        {inner && <Modal onClose={() => setInner(false)} />}
      </>
    )
  }
  render(<Nested />)
  fireEvent.click(screen.getByText('Open inner'))

  fireEvent.keyDown(document, { key: 'Escape' })
  expect(closeOuter).not.toHaveBeenCalled()

  fireEvent.keyDown(document, { key: 'Escape' })
  expect(closeOuter).toHaveBeenCalledOnce()
})

it('leaves the focus alone when it is already in the panel by the next frame', () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run))
  function Dialog() {
    const panel = useRef<HTMLDivElement>(null)
    useModal({ panel, onClose: () => {} })
    return (
      <div ref={panel} tabIndex={-1} data-testid="panel">
        <input />
      </div>
    )
  }
  render(<Dialog />)
  screen.getByRole('textbox').focus()
  for (const run of frames) run(0)
  expect(document.activeElement).toBe(screen.getByRole('textbox'))
})

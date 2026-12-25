// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { expect, it, vi } from 'vitest'
import { useModal } from './useModal'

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

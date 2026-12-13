import { useEffect, useState } from 'react'

/**
 * Resolved surface/ink colors for the message iframe. The iframe can't see the
 * parent's custom properties, so the values are read out and inlined — and
 * re-read when the theme attribute flips.
 */
export function useFrameTheme() {
  const read = () => {
    const s = getComputedStyle(document.documentElement)
    return {
      fg: s.getPropertyValue('--mel-ink').trim() || '#000',
      bg: s.getPropertyValue('--mel-surface').trim() || '#fff',
    }
  }
  const [colors, setColors] = useState(read)
  useEffect(() => {
    const observer = new MutationObserver(() => setColors(read()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [])
  return colors
}

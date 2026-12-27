import { useEffect, useRef, useState } from 'react'
import { suggestRecipients, type Suggestion } from '../../services/contacts'
import { inputClass } from '../../ui/styles'
import { usePopover } from '../../ui/usePopover'

/**
 * A box for one email address that suggests contacts as it is typed.
 *
 * Enter or a comma picks: the top suggestion while what is typed is not an
 * address yet, otherwise exactly what is typed. Clearing the box after a pick
 * is the caller's call, since only it knows whether the pick was taken.
 */
export function AddressInput({
  accountId,
  value,
  onChange,
  onPick,
  exclude,
  label,
}: {
  accountId: string
  value: string
  onChange: (value: string) => void
  onPick: (email: string, name: string) => void
  exclude: string[]
  label: string
}) {
  const [found, setFound] = useState<Suggestion[]>([])
  const excluded = exclude.map((e) => e.toLowerCase()).join('\n')
  const panel = useRef<HTMLDivElement>(null)
  // Too short to search on shows nothing, whatever a longer input turned up a
  // keystroke ago — a condition, not state that has to be cleared.
  const suggestions = value.trim().length < 2 ? [] : found
  usePopover({ panel, onClose: () => setFound([]), enabled: suggestions.length > 0 })

  useEffect(() => {
    if (value.trim().length < 2) return
    let cancelled = false
    void suggestRecipients(accountId, value).then((s) => {
      const skip = new Set(excluded.split('\n'))
      if (!cancelled) setFound(s.filter((x) => !skip.has(x.email.toLowerCase())))
    })
    return () => {
      cancelled = true
    }
  }, [value, accountId, excluded])

  const pick = (email: string, name: string) => {
    setFound([])
    onPick(email, name)
  }

  return (
    <div ref={panel} className="relative">
      <input
        className={inputClass}
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            const top = suggestions[0]
            if (top && !value.includes('@')) pick(top.email, top.name)
            else pick(value, '')
          } else if (e.key === 'Escape' && suggestions.length > 0) {
            e.stopPropagation()
            setFound([])
          }
        }}
      />
      {suggestions.length > 0 && (
        <ul className="animate-rise absolute top-full right-0 left-0 z-10 mt-1 overflow-hidden rounded-control bg-raised shadow-overlay ring-1 ring-line">
          {suggestions.map((s) => (
            <li key={`${s.email}-${s.name}`}>
              <button
                type="button"
                className="flex min-h-11 w-full items-baseline gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2 sm:min-h-0"
                onClick={() => pick(s.email, s.name)}
              >
                {s.name} <span className="text-ink-muted">{s.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

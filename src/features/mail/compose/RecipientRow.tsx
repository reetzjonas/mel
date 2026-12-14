import type { ReactNode } from 'react'
import { RecipientInput } from '../RecipientInput'
import { fieldRowClass } from './fieldRow'

/** One recipient row: a fixed-width label plus the input, matching the subject row below it. */
export function RecipientRow({
  accountId,
  label,
  placeholder,
  value,
  onChange,
  autoFocus,
  trailing,
}: {
  accountId: string
  label: string
  placeholder: string
  value: string
  onChange: (v: string) => void
  autoFocus?: boolean
  trailing?: ReactNode
}) {
  return (
    <div className={fieldRowClass}>
      <span className="w-10 shrink-0 text-xs text-ink-subtle" aria-hidden>
        {label}
      </span>
      <div className="min-w-0 flex-1">
        <RecipientInput
          accountId={accountId}
          className="min-h-11 w-full border-0 bg-transparent px-0 py-2 text-sm outline-none placeholder:text-ink-muted/60 sm:min-h-0"
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          autoFocus={autoFocus}
        />
      </div>
      {trailing}
    </div>
  )
}

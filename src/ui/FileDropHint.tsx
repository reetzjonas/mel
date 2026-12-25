/** Covers a region that would take the files being dragged over it. Its parent is `relative`. */
export function FileDropHint({ label }: { label: string }) {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-panel border-2 border-dashed border-accent bg-accent-wash/70 p-4 text-center text-sm font-medium text-accent"
      aria-hidden
    >
      <span className="rounded-control bg-raised px-3 py-2 shadow-raised">{label}</span>
    </div>
  )
}

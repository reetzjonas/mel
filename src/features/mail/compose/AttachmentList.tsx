import type { OutgoingAttachment } from '../../../domain/identity'
import { t } from '../../../lib/i18n'
import { Icon } from '../../../ui/Icon'
import { Tooltip } from '../../../ui/Tooltip'

/*
 * "12 KB", "3.4 MB": enough to tell a screenshot from a video. Not
 * `formatBytes` from lib/bytes: that one says "500 B", "1.5 KB" and "12 MB"
 * where this says "1 KB", "2 KB" and "12.0 MB", and the chips keep their own.
 */
function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** The files attached beside the text, each with its size and a remove button. */
export function AttachmentList({
  attachments,
  onRemove,
}: {
  attachments: OutgoingAttachment[]
  onRemove: (index: number) => void
}) {
  if (!attachments.length) return null
  return (
    <div className="flex flex-wrap gap-2 pb-3">
      {attachments.map((a, i) => (
        <span
          key={i}
          className="flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-xs"
        >
          <Icon name="paperclip" size={11} />
          {a.name}
          <span className="text-ink-muted">({formatSize(a.size)})</span>
          <Tooltip label={t('compose.removeAttachment')}>
            <button
              type="button"
              aria-label={`${t('compose.removeAttachment')}: ${a.name}`}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-muted hover:bg-danger-wash hover:text-danger sm:min-h-0 sm:min-w-0"
              onClick={() => onRemove(i)}
            >
              <Icon name="close" size={11} />
            </button>
          </Tooltip>
        </span>
      ))}
    </div>
  )
}

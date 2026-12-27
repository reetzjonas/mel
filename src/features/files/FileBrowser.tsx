import { useRef } from 'react'
import { t } from '../../lib/i18n'
import { PANEL_WIDTH_VAR, usePanelWidth, type PanelLimits } from '../../lib/panelWidths'
import { EmptyState } from '../../ui/EmptyState'
import { MobileFab } from '../../ui/MobileFab'
import { ResizeHandle } from '../../ui/ResizeHandle'
import { ListSkeleton } from '../../ui/Skeleton'
import { FilePreview } from './FilePreview'
import { FileRow } from './FileRow'
import { FileToolbar } from './FileToolbar'
import { useAllNodes, useFilePath, useFolderChildren } from './hooks'
import { useFileActions } from './useFileActions'
import { useFileDialogs } from './useFileDialogs'
import { useFileDrag } from './useFileDrag'
import { useFilePreview } from './useFilePreview'
import { useFileSelection } from './useFileSelection'

const PREVIEW_LIMITS: PanelLimits = { min: 280, max: 640, initial: 384 }

export function FileBrowser({
  accountId,
  folderId,
  canShare,
}: {
  accountId: string
  folderId: string | null
  canShare: boolean
}) {
  const children = useFolderChildren(accountId, folderId)
  const trail = useFilePath(accountId, folderId)
  const allNodes = useAllNodes(accountId)
  const listing = useFileSelection(children, folderId)
  const { visibleChildren, filter, selection } = listing
  const { selected: checked, selecting, toggle } = selection
  const actions = useFileActions(accountId, folderId, allNodes, visibleChildren, trail, selection)
  const { busy } = actions
  const drag = useFileDrag(selection, actions)
  const { preview, previewId, open, closePreview } = useFilePreview(children, folderId)
  const dialogs = useFileDialogs({
    accountId,
    folderId,
    allNodes,
    selection,
    actions,
    move: drag.move,
    previewId,
    closePreview,
  })
  const picker = useRef<HTMLInputElement>(null)
  const previewPanel = usePanelWidth('files-preview', PREVIEW_LIMITS)
  const previewRef = useRef<HTMLElement | null>(null)

  return (
    <div className="flex h-full gap-0 bg-canvas sm:gap-3 sm:p-3">
      <section
        // Below lg the preview takes the whole width, so the listing steps
        // aside instead of being squeezed next to it — the same swap the
        // contact list does, and the preview's close button comes back here.
        className={`panel h-full min-w-0 flex-1 flex-col overflow-hidden max-sm:rounded-none max-sm:shadow-none lg:flex ${
          preview ? 'hidden lg:flex' : 'flex'
        }`}
        {...drag.uploadProps}
      >
        <FileToolbar
          trail={trail}
          listing={listing}
          actions={actions}
          dialogs={dialogs}
          drag={drag}
          picker={picker}
        />

        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {drag.dropping && (
            <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-panel border-2 border-dashed border-accent bg-accent-wash/80 text-sm font-medium text-ink">
              {t('files.dropHere')}
            </div>
          )}
          {visibleChildren === undefined ? (
            <ListSkeleton avatar="square" lines={1} />
          ) : visibleChildren.length === 0 && filter ? (
            <EmptyState icon="search" title={t('files.noResults')} />
          ) : visibleChildren.length === 0 ? (
            <EmptyState icon="folder" title={t('files.empty')} hint={t('files.emptyHint')} />
          ) : (
            <ul className="p-1.5">
              {visibleChildren.map((node) => (
                <FileRow
                  key={node.id}
                  node={node}
                  checked={checked.has(node.id)}
                  selecting={selecting || checked.size > 0}
                  previewed={preview?.id === node.id}
                  busy={busy}
                  onToggle={(extend) => toggle(node.id, extend)}
                  onOpen={() => open(node)}
                  onRename={() => dialogs.openRename(node)}
                  {...(canShare && !actions.inTrash && node.id !== actions.trashId
                    ? { onShare: () => dialogs.openShare(node) }
                    : {})}
                  onDelete={() => dialogs.removeOne(node)}
                  {...drag.rowProps(node)}
                />
              ))}
            </ul>
          )}
        </div>
      </section>

      {!preview && !dialogs.isOpen && !selecting && checked.size === 0 && (
        <MobileFab
          icon="upload"
          label={t('files.upload')}
          disabled={busy}
          onClick={() => picker.current?.click()}
        />
      )}

      {preview && (
        <>
          <ResizeHandle
            limits={PREVIEW_LIMITS}
            label={t('files.resizePreview')}
            width={previewPanel.width}
            targetRef={previewRef}
            onCommit={previewPanel.commit}
            onReset={previewPanel.reset}
            grows="left"
          />
          <aside
            ref={previewRef}
            style={{ [PANEL_WIDTH_VAR]: `${previewPanel.width}px` } as React.CSSProperties}
            className="panel flex h-full w-full shrink-0 overflow-hidden max-sm:rounded-none max-sm:shadow-none lg:w-[var(--mel-panel-w)]"
          >
            <FilePreview
              key={preview.id}
              accountId={accountId}
              node={preview}
              onClose={closePreview}
            />
          </aside>
        </>
      )}

      {dialogs.content}
    </div>
  )
}

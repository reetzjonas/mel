import type { FileNode } from '../../domain/file'
import { t } from '../../lib/i18n'
import { OverflowMenu } from '../../ui/OverflowMenu'
import { SearchInput } from '../../ui/SearchInput'
import { SelectionActionButton, SelectionToolbar } from '../../ui/SelectionToolbar'
import { primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { Breadcrumb } from './Breadcrumb'
import type { useFileActions } from './useFileActions'
import type { useFileDialogs } from './useFileDialogs'
import type { useFileDrag } from './useFileDrag'
import type { useFileSelection } from './useFileSelection'

export function FileToolbar({
  trail,
  listing,
  actions: { busy, upload, downloadChecked, atTrash },
  dialogs: {
    movePicker,
    copyPicker,
    openMove,
    openCopy,
    duplicateChecked,
    openNewFolder,
    removeChecked,
    confirmEmptyTrash,
  },
  drag: { draggingRef, onDropNodes },
  picker,
}: {
  trail: FileNode[] | undefined
  listing: ReturnType<typeof useFileSelection>
  actions: ReturnType<typeof useFileActions>
  dialogs: ReturnType<typeof useFileDialogs>
  drag: ReturnType<typeof useFileDrag>
  picker: React.RefObject<HTMLInputElement | null>
}) {
  const { visibleChildren, filter, setFilter, showHidden, toggleHidden, selection } = listing
  const { selected: checked, clear, selecting, setSelecting } = selection
  return checked.size > 0 ? (
    <SelectionToolbar count={checked.size} onClear={clear}>
      <SelectionActionButton
        icon="download"
        label={t('files.download')}
        disabled={busy}
        onClick={() => void downloadChecked()}
      />
      <SelectionActionButton
        icon="filePlus"
        label={t('files.duplicate')}
        disabled={busy}
        onClick={duplicateChecked}
      />
      <span ref={copyPicker}>
        <SelectionActionButton
          icon="copy"
          label={t('files.copy')}
          disabled={busy}
          onClick={openCopy}
        />
      </span>
      <span ref={movePicker}>
        <SelectionActionButton
          icon="folder"
          label={t('files.move')}
          disabled={busy}
          onClick={openMove}
        />
      </span>
      <SelectionActionButton
        icon="trash"
        label={t('files.delete')}
        disabled={busy}
        onClick={removeChecked}
      />
    </SelectionToolbar>
  ) : (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-2.5 py-2 sm:flex-nowrap">
      <div className="min-w-0 flex-1">
        <Breadcrumb trail={trail} onDropNodes={onDropNodes} dragging={draggingRef} />
      </div>
      <SearchInput
        value={filter}
        onChange={setFilter}
        placeholder={t('files.search')}
        clearLabel={t('search.clear')}
        className="order-3 w-full sm:order-none sm:max-w-[140px] sm:shrink-0"
      />
      <div className="order-2 ml-auto flex items-center gap-1.5 sm:hidden">
        <OverflowMenu
          label={t('files.moreActions')}
          actions={[
            {
              label: showHidden ? t('files.hideHidden') : t('files.showHidden'),
              onSelect: toggleHidden,
              pressed: showHidden,
            },
            {
              label: t('files.select'),
              icon: 'check',
              onSelect: () => setSelecting(!selecting),
              pressed: selecting,
            },
            atTrash
              ? {
                  label: t('files.emptyTrash'),
                  icon: 'trash',
                  disabled: busy || !visibleChildren?.length,
                  danger: true,
                  onSelect: confirmEmptyTrash,
                }
              : {
                  label: t('files.newFolder'),
                  icon: 'folderPlus',
                  disabled: busy,
                  onSelect: openNewFolder,
                },
          ]}
        />
      </div>
      <div className="order-4 hidden items-center gap-1.5 sm:order-none sm:ml-auto sm:flex">
        <button
          type="button"
          aria-pressed={showHidden}
          onClick={toggleHidden}
          className={`${secondaryButtonClass} ${showHidden ? 'bg-surface-2 text-ink' : ''}`}
        >
          {showHidden ? t('files.hideHidden') : t('files.showHidden')}
        </button>
        <button
          type="button"
          aria-pressed={selecting}
          onClick={() => setSelecting(!selecting)}
          className={`${secondaryButtonClass} ${selecting ? 'bg-surface-2 text-ink' : ''}`}
        >
          {t('files.select')}
        </button>
        <button
          type="button"
          disabled={busy || (atTrash && !visibleChildren?.length)}
          onClick={atTrash ? confirmEmptyTrash : openNewFolder}
          className={secondaryButtonClass}
        >
          {atTrash ? t('files.emptyTrash') : t('files.newFolder')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => picker.current?.click()}
          className={primaryButtonClass}
        >
          {busy ? t('files.uploading') : t('files.upload')}
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        multiple
        className="hidden"
        aria-label={t('files.upload')}
        onChange={(e) => {
          upload(e.target.files)
          // Same file twice in a row still has to fire a change event.
          e.target.value = ''
        }}
      />
    </div>
  )
}

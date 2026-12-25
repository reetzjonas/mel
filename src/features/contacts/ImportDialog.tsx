import { useEffect, useRef, useState } from 'react'
import type { AddressBook } from '../../domain/contact'
import { parseVCards, type ImportedCard, type VCardProblem } from '../../domain/vcard'
import { t, tf } from '../../lib/i18n'
import { importContacts, type ImportOutcome } from '../../services/contacts'
import { DialogHeader } from '../../ui/DialogHeader'
import {
  inputClass,
  modalPanelClass,
  modalScrimClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'

type Stage =
  | { step: 'choose' }
  | { step: 'review'; cards: ImportedCard[]; problems: VCardProblem[] }
  | { step: 'importing' }
  | { step: 'done'; outcome: ImportOutcome; problems: VCardProblem[] }
  | { step: 'failed'; message: string }

/** The cards that were left out, and why, so a skipped one is never silent. */
function ProblemList({ problems }: { problems: VCardProblem[] }) {
  if (!problems.length) return null
  return (
    <div>
      <div className="text-xs font-medium text-ink-muted">{t('contacts.import.skipped')}</div>
      <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-sm">
        {problems.map((p) => (
          <li key={p.index}>
            {p.name || tf('contacts.import.card', { n: String(p.index) })}
            <span className="ml-2 text-xs text-ink-muted">
              {p.reason === 'malformed'
                ? t('contacts.import.reason.malformed')
                : t('contacts.import.reason.empty')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Importing a .vcf file: read it, show what was found and what will be
 * skipped, then create the cards in the chosen book.
 *
 * Parsing happens here rather than on the server so the review step can name
 * every card that will not make it before anything is written.
 */
export function ImportDialog({
  accountId,
  books,
  initialBookId,
  initialFile,
  onClose,
}: {
  accountId: string
  books: AddressBook[]
  initialBookId: string
  /** A file already chosen, by opening it with mel. */
  initialFile?: File
  onClose: () => void
}) {
  const [stage, setStage] = useState<Stage>({ step: 'choose' })
  const [bookId, setBookId] = useState(initialBookId)
  const panel = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: file, onClose })
  const writable = books.filter((b) => b.mayWrite)

  async function read(f: File): Promise<Stage> {
    return { step: 'review', ...parseVCards(await f.text()) }
  }

  useEffect(() => {
    if (initialFile) void read(initialFile).then(setStage)
  }, [initialFile])

  async function run(cards: ImportedCard[], problems: VCardProblem[]) {
    if (!navigator.onLine)
      return setStage({ step: 'failed', message: t('contacts.import.offline') })
    setStage({ step: 'importing' })
    try {
      const outcome = await importContacts(accountId, cards, bookId)
      setStage({ step: 'done', outcome, problems })
    } catch (e) {
      setStage({
        step: 'failed',
        message: tf('contacts.import.failed', {
          reason: e instanceof Error ? e.message : String(e),
        }),
      })
    }
  }

  return (
    <div
      className={modalScrimClass}
      style={mobileViewport ? { bottom: mobileViewport.inset } : undefined}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('contacts.import.title')}
        className={`${modalPanelClass} max-w-md max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
      >
        <DialogHeader
          title={t('contacts.import.title')}
          closeLabel={t('contacts.import.close')}
          onClose={onClose}
        />
        <div className="space-y-4 overflow-y-auto p-4 sm:p-5">
          {stage.step === 'choose' && (
            <label className="block space-y-1">
              <span className="text-xs text-ink-muted">{t('contacts.import.choose')}</span>
              <input
                ref={file}
                type="file"
                accept=".vcf,.vcard,text/vcard,text/x-vcard"
                className="block w-full text-sm"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) void read(f).then(setStage)
                }}
              />
            </label>
          )}

          {stage.step === 'review' && (
            <>
              {stage.cards.length ? (
                <p className="text-sm">
                  {tf('contacts.import.found', { n: String(stage.cards.length) })}
                </p>
              ) : (
                <p className="text-sm text-danger">{t('contacts.import.nothing')}</p>
              )}
              <ProblemList problems={stage.problems} />
              {writable.length > 1 && stage.cards.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-xs text-ink-muted">{t('contacts.import.into')}</span>
                  <select
                    className={inputClass}
                    aria-label={t('contacts.import.into')}
                    value={bookId}
                    onChange={(e) => setBookId(e.target.value)}
                  >
                    {writable.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {stage.cards.length > 0 && (
                  <button
                    type="button"
                    className={primaryButtonClass}
                    onClick={() => void run(stage.cards, stage.problems)}
                  >
                    {t('contacts.import.start')}
                  </button>
                )}
                <button type="button" className={secondaryButtonClass} onClick={onClose}>
                  {t('contacts.cancel')}
                </button>
              </div>
            </>
          )}

          {stage.step === 'importing' && (
            <p className="text-sm text-ink-muted" role="status">
              {t('contacts.import.busy')}
            </p>
          )}

          {stage.step === 'done' && (
            <>
              <p className="text-sm" role="status">
                {tf('contacts.import.done', { n: String(stage.outcome.created) })}
              </p>
              {stage.outcome.refused.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-ink-muted">
                    {t('contacts.import.refused')}
                  </div>
                  <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-sm">
                    {stage.outcome.refused.map((r, i) => (
                      <li key={i}>
                        {r.name}
                        <span className="ml-2 text-xs text-ink-muted">{r.reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ProblemList problems={stage.problems} />
              <button type="button" className={primaryButtonClass} onClick={onClose}>
                {t('contacts.import.close')}
              </button>
            </>
          )}

          {stage.step === 'failed' && (
            <>
              <p className="text-sm text-danger" role="alert">
                {stage.message}
              </p>
              <button type="button" className={secondaryButtonClass} onClick={onClose}>
                {t('contacts.import.close')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

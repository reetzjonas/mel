import { useEffect, useRef, useState } from 'react'
import {
  SHARE_LEVELS,
  type Share,
  type ShareLevel,
  type ShareList,
  type ShareTarget,
} from '../../domain/sharing'
import { t, tf, type MsgKey } from '../../lib/i18n'
import { findPrincipal, listShares, setShare } from '../../services/sharing'
import { DialogHeader } from '../../ui/DialogHeader'
import { Icon } from '../../ui/Icon'
import { Select } from '../../ui/Select'
import { modalPanelClass, modalScrimClass, primaryButtonClass } from '../../ui/styles'
import { useMobileViewport, useModal } from '../../ui/useModal'
import { AddressInput } from '../contacts/AddressInput'

const LEVEL_LABEL: Record<ShareLevel, MsgKey> = {
  read: 'sharing.level.read',
  write: 'sharing.level.write',
  manage: 'sharing.level.manage',
}

const LOOKUP_ERROR: Record<'nobody' | 'self' | 'closed', MsgKey> = {
  nobody: 'sharing.nobody',
  self: 'sharing.self',
  closed: 'sharing.closed',
}

function LevelSelect({
  value,
  label,
  disabled,
  onChange,
}: {
  value: ShareLevel
  label: string
  disabled: boolean
  onChange: (level: ShareLevel) => void
}) {
  return (
    <Select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as ShareLevel)}
      className="!w-auto shrink-0"
      controlClassName="sm:!py-1 sm:text-xs"
    >
      {SHARE_LEVELS.map((l) => (
        <option key={l} value={l}>
          {t(LEVEL_LABEL[l])}
        </option>
      ))}
    </Select>
  )
}

const who = (share: Share) => share.principal.name || share.principal.email || t('sharing.unknown')

/**
 * Who a calendar, address book, folder or note is shared with, and with how
 * much access — read from the server when it opens and written straight back,
 * so what it shows is what the server holds.
 */
export function ShareDialog({
  accountId,
  target,
  name,
  hint,
  onClose,
}: {
  accountId: string
  target: ShareTarget
  name: string
  hint?: string
  onClose: () => void
}) {
  const [list, setList] = useState<ShareList | 'loading' | 'failed'>('loading')
  const [input, setInput] = useState('')
  const [level, setLevel] = useState<ShareLevel>('read')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const mobileViewport = useMobileViewport()
  useModal({ panel, initialFocus: close, onClose })

  const [version, setVersion] = useState(0)
  const { kind, id } = target

  useEffect(() => {
    let cancelled = false
    listShares(accountId, { kind, id }).then(
      (r) => !cancelled && setList(r ?? 'failed'),
      () => !cancelled && setList('failed'),
    )
    return () => {
      cancelled = true
    }
  }, [accountId, kind, id, version])

  async function write(run: () => Promise<string | null>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const failure = await run()
      if (failure) setError(failure)
      setVersion((v) => v + 1)
      return !failure
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function share(principalId: string, next: ShareLevel | null): Promise<string | null> {
    const refused = await setShare(accountId, target, principalId, next)
    return refused && tf('sharing.failed', { reason: refused })
  }

  async function add(email: string) {
    const address = email.trim()
    if (!address.includes('@') || busy) return
    const shared = await write(async () => {
      const found = await findPrincipal(accountId, address)
      if (typeof found === 'string') return t(LOOKUP_ERROR[found])
      return share(found.id, level)
    })
    if (shared) setInput('')
  }

  const ready = typeof list === 'object'
  const mayShare = ready && list.mayShare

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
        aria-label={tf('sharing.title', { name })}
        className={`${modalPanelClass} max-w-md max-sm:rounded-t-panel`}
        style={mobileViewport ? { maxHeight: `${mobileViewport.height - 32}px` } : undefined}
      >
        <DialogHeader
          title={tf('sharing.title', { name })}
          closeLabel={t('sharing.close')}
          closeRef={close}
          onClose={onClose}
        />
        <div className="space-y-4 overflow-y-auto p-4 sm:p-5">
          {list === 'loading' && <p className="text-sm text-ink-muted">{t('sharing.loading')}</p>}
          {list === 'failed' && <p className="text-sm text-danger">{t('sharing.loadFailed')}</p>}

          {ready && !mayShare && (
            <p className="text-sm text-ink-muted">{t('sharing.cannotShare')}</p>
          )}

          {mayShare && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault()
                void add(input)
              }}
            >
              <AddressInput
                accountId={accountId}
                value={input}
                onChange={setInput}
                onPick={(email) => void add(email)}
                exclude={list.shares.map((s) => s.principal.email)}
                label={t('sharing.add')}
              />
              <div className="flex items-center justify-end gap-2">
                <LevelSelect
                  value={level}
                  label={t('sharing.level')}
                  disabled={busy}
                  onChange={setLevel}
                />
                <button
                  type="submit"
                  disabled={busy || !input.includes('@')}
                  className={primaryButtonClass}
                >
                  {t('sharing.addButton')}
                </button>
              </div>
              {hint && <p className="text-xs text-ink-subtle">{hint}</p>}
            </form>
          )}

          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}

          {ready && (
            <section className="space-y-1">
              <h3 className="text-xs text-ink-muted">{t('sharing.people')}</h3>
              {list.shares.length === 0 ? (
                <p className="text-sm text-ink-subtle">{t('sharing.none')}</p>
              ) : (
                <ul className="space-y-0.5">
                  {list.shares.map((entry) => (
                    <li
                      key={entry.principal.id}
                      className="flex items-center gap-2 rounded-control px-2 py-1.5 text-sm"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {who(entry)}
                        {entry.principal.email && entry.principal.email !== who(entry) && (
                          <span className="text-ink-muted"> {entry.principal.email}</span>
                        )}
                      </span>
                      <LevelSelect
                        value={entry.level}
                        label={`${t('sharing.level')}: ${who(entry)}`}
                        disabled={busy || !mayShare}
                        onChange={(next) => void write(() => share(entry.principal.id, next))}
                      />
                      {mayShare && (
                        <button
                          type="button"
                          aria-label={`${t('sharing.remove')}: ${who(entry)}`}
                          disabled={busy}
                          onClick={() => void write(() => share(entry.principal.id, null))}
                          className="flex min-h-11 min-w-11 items-center justify-center rounded-control text-ink-muted hover:text-danger sm:min-h-0 sm:min-w-0 sm:p-1"
                        >
                          <Icon name="close" className="size-4" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

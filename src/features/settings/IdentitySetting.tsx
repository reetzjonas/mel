import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useState } from 'react'
import type { Identity } from '../../domain/identity'
import { t, tf } from '../../lib/i18n'
import { deleteIdentity, getIdentities, saveIdentity } from '../../services/identities'
import { parseAddresses } from '../../services/send'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { addressesToString } from '../mail/compose/composeForm'
import { signatureHtml } from '../mail/compose/signature'
import { ComposeToolbar } from '../mail/ComposeToolbar'

const labelClass = 'text-xs text-ink-muted'

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

function IdentityForm({
  accountId,
  identity,
  suggestedEmail,
  onSaved,
  onCancel,
}: {
  accountId: string
  /** Undefined while adding a new one. */
  identity: Identity | undefined
  suggestedEmail: string
  onSaved: (list: Identity[]) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(identity?.name ?? '')
  const [email, setEmail] = useState(identity?.email ?? suggestedEmail)
  const [replyTo, setReplyTo] = useState(addressesToString(identity?.replyTo ?? undefined))
  const [signatureEdited, setSignatureEdited] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The toolbar's pressed state follows the cursor, so a moved cursor has to re-render.
  const [, setRevision] = useState(0)
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } })],
    content: identity ? signatureHtml(identity) : '',
    editorProps: {
      attributes: { 'aria-label': t('identity.signature'), role: 'textbox' },
    },
    onUpdate: () => setSignatureEdited(true),
    onTransaction: () => setRevision((r) => r + 1),
  })

  async function save() {
    const replies = parseAddresses(replyTo)
    if (replyTo.trim() && !replies.length) {
      setError(t('identity.badReplyTo'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const signature = editor.isEmpty
        ? { text: '', html: '' }
        : { text: editor.getText({ blockSeparator: '\n' }), html: editor.getHTML() }
      onSaved(
        await saveIdentity(accountId, {
          id: identity?.id,
          name: name.trim(),
          email: email.trim(),
          replyTo: replies,
          // Another client's signature may use markup this editor drops; one
          // nobody touched here is left as it is.
          ...(signatureEdited ? { signature } : {}),
        }),
      )
    } catch (e) {
      setError(messageOf(e))
      setBusy(false)
    }
  }

  return (
    <form
      className="space-y-3 rounded-control border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) void save()
      }}
    >
      <label className="block space-y-1">
        <span className={labelClass}>{t('identity.name')}</span>
        <input
          className={inputClass}
          value={name}
          autoComplete="name"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="block space-y-1">
        <span className={labelClass}>{t('identity.email')}</span>
        <input
          className={`${inputClass} disabled:opacity-60`}
          type="email"
          required
          // The server fixes an identity's address once it exists.
          disabled={Boolean(identity)}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="block space-y-1">
        <span className={labelClass}>{t('identity.replyTo')}</span>
        <input
          className={inputClass}
          placeholder={t('identity.replyToHint')}
          value={replyTo}
          onChange={(e) => setReplyTo(e.target.value)}
        />
      </label>
      <div className="space-y-1">
        <span className={labelClass}>{t('identity.signature')}</span>
        <div className="rounded-control border border-line bg-canvas px-3 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
          <ComposeToolbar editor={editor} />
          <EditorContent editor={editor} className="flex min-h-24 flex-col py-2 text-sm" />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {t('identity.save')}
        </button>
        <button type="button" disabled={busy} className={secondaryButtonClass} onClick={onCancel}>
          {t('identity.cancel')}
        </button>
      </div>
    </form>
  )
}

/** Settings → Mail: the addresses mail goes out as, each with its signature (issue #71). */
export function IdentitySetting({ accountId }: { accountId: string }) {
  const [identities, setIdentities] = useState<Identity[] | null>(null)
  /** An identity's id, or 'new'. */
  const [editing, setEditing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Identity | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getIdentities(accountId).then(
      (list) => alive && setIdentities(list),
      (e: unknown) => alive && setError(messageOf(e)),
    )
    return () => {
      alive = false
    }
  }, [accountId])

  const form = (identity: Identity | undefined) => (
    <IdentityForm
      accountId={accountId}
      identity={identity}
      suggestedEmail={identities?.[0]?.email ?? ''}
      onCancel={() => setEditing(null)}
      onSaved={(list) => {
        setIdentities(list)
        setEditing(null)
      }}
    />
  )

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-muted">{t('identity.hint')}</p>
      {!identities && !error && <p className="text-sm text-ink-muted">{t('mail.loading')}</p>}
      <ul className="space-y-2">
        {identities?.map((i) => (
          <li key={i.id}>
            {editing === i.id ? (
              form(i)
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-control border border-line p-3">
                <div className="min-w-0 flex-[1_1_12rem] text-sm">
                  <p className="font-medium break-words">{i.name || i.email}</p>
                  <p className="text-xs break-words text-ink-muted">
                    {i.email}
                    {' · '}
                    {i.textSignature || i.htmlSignature
                      ? t('identity.hasSignature')
                      : t('identity.noSignature')}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={tf('identity.editNamed', { name: i.name || i.email })}
                  className={secondaryButtonClass}
                  onClick={() => setEditing(i.id)}
                >
                  {t('identity.edit')}
                </button>
                {/* Without any identity nothing can be sent, so the last one stays. */}
                {i.mayDelete && identities.length > 1 && (
                  <button
                    type="button"
                    aria-label={tf('identity.deleteNamed', { name: i.name || i.email })}
                    className="min-h-11 rounded-control border border-danger px-3 py-2 text-sm text-danger transition-colors hover:bg-danger-wash sm:min-h-0"
                    onClick={() => setRemoving(i)}
                  >
                    {t('identity.delete')}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {editing === 'new'
        ? form(undefined)
        : identities && (
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => setEditing('new')}
            >
              {t('identity.add')}
            </button>
          )}
      {removing && (
        <ConfirmDialog
          title={t('identity.deleteTitle')}
          message={tf('identity.deleteBody', { name: removing.name || removing.email })}
          cancelLabel={t('identity.cancel')}
          confirmLabel={t('identity.delete')}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            const { id } = removing
            setRemoving(null)
            setError(null)
            deleteIdentity(accountId, id).then(setIdentities, (e: unknown) =>
              setError(messageOf(e)),
            )
          }}
        />
      )}
    </div>
  )
}

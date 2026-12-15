import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useUi } from '../../app/store'
import { displayName, type Contact, type LabeledValue } from '../../domain/contact'
import {
  keyBytes,
  keyFileName,
  keyKind,
  keySize,
  keyText,
  type ContactKey,
} from '../../domain/contactKey'
import { ArmoredKeyFacts } from '../pgp/KeyFacts'
import { WkdLookup } from '../pgp/WkdLookup'
import { ContactEditor } from './ContactEditor'
import { useAddressBooks, useContact, useContacts } from './hooks'
import { relationLabel } from './relation'
import { birthdayLabel } from './birthday'
import { mapHref, profileHref, telHref, webHref } from '../../lib/links'
import { useAccounts, useCanSend } from '../mail/hooks'
import { formatBytes } from '../../lib/bytes'
import { t } from '../../lib/i18n'
import { saveBlob } from '../../lib/saveBlob'
import { deleteContact, updateContact } from '../../services/contacts'
import { Avatar } from '../../ui/Avatar'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Icon } from '../../ui/Icon'
import { OverflowMenu } from '../../ui/OverflowMenu'
import { primaryButtonClass } from '../../ui/styles'

const actionClass = 'rounded-sm text-sm text-accent hover:underline'

/** What to call a key, by what it turned out to be. */
function keyLabel(key: ContactKey): string {
  const kind = keyKind(key)
  return kind === 'pgp'
    ? t('contacts.key.pgp')
    : kind === 'smime'
      ? t('contacts.key.smime')
      : t('contacts.key.unknown')
}

/**
 * The public keys on a card: which kind each is, a way to hand it back out
 * (a key that reached mel from another client is not trapped in it), and for
 * a PGP key the fingerprint — the one thing that lets someone check, with the
 * owner, that it is the right key.
 */
function KeyList({ contact }: { contact: { cryptoKeys: ContactKey[]; name: string } }) {
  if (contact.cryptoKeys.length === 0) return null
  return (
    <div>
      <div className="text-xs font-medium text-ink-muted">{t('contacts.keys')}</div>
      <ul className="mt-1 space-y-1">
        {contact.cryptoKeys.map((key, i) => {
          const bytes = keyBytes(key.uri)
          const armored = keyKind(key) === 'pgp' ? keyText(key) : null
          return (
            <li key={i} className="text-sm">
              <div className="flex items-center gap-2">
                <Icon name="lock" size={13} className="shrink-0 text-ink-muted" />
                <span className="min-w-0 flex-1 truncate">
                  {keyLabel(key)}
                  <span className="ml-2 text-xs text-ink-muted">
                    {bytes ? formatBytes(keySize(key)) : key.uri}
                  </span>
                </span>
                {/* A key the card only points at is a link, not a download: mel
                  would have to fetch it from a third party to save it, and
                  opening a message must not reach out to one. */}
                {bytes ? (
                  <button
                    type="button"
                    className={`${actionClass} shrink-0`}
                    aria-label={`${t('contacts.key.download')}: ${keyLabel(key)}`}
                    onClick={() =>
                      saveBlob(
                        new Blob([bytes as BlobPart], {
                          type: key.mediaType || 'application/octet-stream',
                        }),
                        keyFileName(key, contact.name),
                      )
                    }
                  >
                    {t('contacts.key.download')}
                  </button>
                ) : (
                  <a
                    href={key.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${actionClass} shrink-0`}
                  >
                    {t('contacts.key.open')}
                  </a>
                )}
              </div>
              {armored && (
                <div className="mt-1 ml-5">
                  <ArmoredKeyFacts armored={armored} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * One entry of a contact field, actionable where there is something to do.
 *
 * `href` hands the value to whatever the system opens for it; `onSelect` keeps
 * it inside mel. A value with neither — or one no href could be built from,
 * like a phone field holding "ask Ines" — stays plain text rather than becoming
 * a link that goes nowhere.
 */
function FieldValue({
  value,
  action,
  children,
}: {
  value: string
  action?: { href?: string | null; onSelect?: () => void; describe: string }
  children: React.ReactNode
}) {
  if (action?.onSelect) {
    return (
      <button
        type="button"
        onClick={action.onSelect}
        aria-label={`${action.describe} ${value}`}
        className={`block text-left ${actionClass}`}
      >
        {children}
      </button>
    )
  }
  if (action?.href) {
    return (
      <a
        href={action.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${action.describe} ${value}`}
        className={`block ${actionClass}`}
      >
        {children}
      </a>
    )
  }
  return <div className="text-sm">{children}</div>
}

function FieldList({
  label,
  values,
  action,
}: {
  label: string
  values: LabeledValue[]
  /** Built per entry, so one contact's five numbers each dial their own. */
  action?: (value: string) => { href?: string | null; onSelect?: () => void; describe: string }
}) {
  if (!values.length) return null
  return (
    <div>
      <div className="text-xs font-medium text-ink-muted">{label}</div>
      {values.map((v, i) => (
        <FieldValue key={i} value={v.value} {...(action ? { action: action(v.value) } : {})}>
          {v.value}
          {v.label && <span className="ml-2 text-xs text-ink-muted">({v.label})</span>}
        </FieldValue>
      ))}
    </div>
  )
}

/**
 * Who this card is related to, linked to their own card where one matches —
 * by uid, which is what a key written by mel or a careful client is, or else
 * by the name as written, which is what a phone puts there.
 */
function RelatedList({ contact, contacts }: { contact: Contact; contacts: Contact[] }) {
  if (!contact.relatedTo.length) return null
  const find = (key: string) =>
    contacts.find((c) => c.uid && c.uid === key) ??
    contacts.find((c) => displayName(c).toLowerCase() === key.trim().toLowerCase())
  return (
    <div>
      <div className="text-xs font-medium text-ink-muted">{t('contacts.related')}</div>
      {contact.relatedTo.map((r) => {
        const other = find(r.key)
        const kind = r.relation && (
          <span className="ml-2 text-xs text-ink-muted">({relationLabel(r.relation)})</span>
        )
        return other ? (
          <Link
            key={r.key}
            to="/contacts/$contactId"
            params={{ contactId: other.id }}
            className={`block ${actionClass}`}
          >
            {displayName(other)}
            {kind}
          </Link>
        ) : (
          <div key={r.key} className="text-sm">
            {r.key}
            {kind}
          </div>
        )
      })}
    </div>
  )
}

/** One contact card: its fields, actions on them, and the editor in place. */
export function ContactDetail({ contactId }: { contactId: string }) {
  const accounts = useAccounts()
  const account = accounts?.[0]
  const contact = useContact(account?.id, contactId)
  const contacts = useContacts(account?.id)
  const books = useAddressBooks(account?.id)
  const navigate = useNavigate()
  const { openCompose, showSnackbar } = useUi()
  const canSend = useCanSend()
  const [editing, setEditing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  if (!account || contact === undefined) return null
  if (contact === null) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-ink-muted">
        {t('contacts.notFound')}
      </div>
    )
  }

  if (editing) {
    return (
      <ContactEditor
        initial={contact}
        books={books ?? []}
        onCancel={() => setEditing(false)}
        onSave={(c) => {
          const cleaned = { ...c, emails: c.emails.filter((e) => e.value.trim()) }
          void updateContact(account.id, cleaned).then(() => setEditing(false))
        }}
      />
    )
  }

  const name = displayName(contact)
  const memberOf = (contacts ?? []).filter(
    (g) => g.kind === 'group' && contact.uid && g.memberUids.includes(contact.uid),
  )
  const remove = () => {
    setConfirmingDelete(false)
    void deleteContact(account.id, contact.id).then(() => {
      showSnackbar({ message: t('contacts.deleted') })
      void navigate({ to: '/contacts', replace: true })
    })
  }

  return (
    <article className="mx-auto max-w-lg space-y-4 p-4">
      <div className="sticky top-0 z-10 -mx-4 -mt-4 mb-1 flex items-center border-b border-line bg-surface/90 px-2 py-1 backdrop-blur-sm lg:hidden">
        <Link
          to="/contacts"
          replace
          className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-sm text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <Icon name="back" size={15} />
          {t('mail.back')}
        </Link>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="ml-auto min-h-11 rounded-control px-3 text-sm text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          {t('contacts.edit')}
        </button>
        <OverflowMenu
          label={t('contacts.moreActions')}
          actions={[
            {
              icon: 'trash',
              label: t('contacts.delete'),
              danger: true,
              onSelect: () => setConfirmingDelete(true),
            },
          ]}
        />
      </div>
      <header className="flex items-center gap-4">
        <Avatar
          name={name}
          email={contact.emails[0]?.value ?? name}
          size={56}
          src={contact.photo}
        />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{name}</h1>
          {(contact.jobTitle || contact.organization) && (
            <p className="truncate text-sm text-ink-muted">
              {[contact.jobTitle, contact.organization].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="hidden rounded-control border border-line px-3 py-1.5 text-sm transition-colors hover:bg-surface-2 lg:block"
        >
          {t('contacts.edit')}
        </button>
      </header>

      {canSend && contact.emails.length > 0 && (
        <button
          type="button"
          className={`flex items-center gap-2 ${primaryButtonClass}`}
          onClick={() =>
            openCompose({
              to: contact.emails.slice(0, 1).map((e) => ({ name, email: e.value })),
            })
          }
        >
          <Icon name="send" size={14} />
          {t('contacts.sendMail')}
        </button>
      )}

      <div className="space-y-3 rounded-panel bg-surface-2/50 p-4">
        <FieldList
          label={t('contacts.email')}
          values={contact.emails}
          // Compose inside mel rather than a mailto: handoff — mel is the mail
          // client here. Without a server that can send, it stays plain text.
          {...(canSend
            ? {
                action: (email: string) => ({
                  onSelect: () => openCompose({ to: [{ name, email }] }),
                  describe: t('contacts.writeTo'),
                }),
              }
            : {})}
        />
        <FieldList
          label={t('contacts.phone')}
          values={contact.phones}
          action={(phone) => ({ href: telHref(phone), describe: t('contacts.call') })}
        />
        <FieldList
          label={t('contacts.url')}
          values={contact.urls}
          action={(url) => ({ href: webHref(url), describe: t('contacts.openLink') })}
        />
        {contact.onlineServices.length > 0 && (
          <div>
            <div className="text-xs font-medium text-ink-muted">{t('contacts.onlineServices')}</div>
            {contact.onlineServices.map((o, i) => {
              // Only a handle that came with a real link is one: mel does not
              // guess a profile URL from "@erika@chaos.social".
              const href = profileHref(o.uri)
              return (
                <FieldValue
                  key={i}
                  value={o.user || o.uri}
                  {...(href ? { action: { href, describe: t('contacts.openProfile') } } : {})}
                >
                  {o.user || o.uri}
                  {o.service && <span className="ml-2 text-xs text-ink-muted">({o.service})</span>}
                </FieldValue>
              )
            })}
          </div>
        )}
        {contact.addresses.length > 0 && (
          <div>
            <div className="text-xs font-medium text-ink-muted">{t('contacts.address')}</div>
            {contact.addresses.map((a, i) => {
              const href = mapHref(a.full)
              return href ? (
                <a
                  key={i}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${t('contacts.showOnMap')} ${a.full}`}
                  className={`block whitespace-pre-line ${actionClass}`}
                >
                  {a.full}
                </a>
              ) : (
                <div key={i} className="text-sm whitespace-pre-line">
                  {a.full}
                </div>
              )
            })}
          </div>
        )}
        {birthdayLabel(contact.birthday) && (
          <div>
            <div className="text-xs font-medium text-ink-muted">{t('contacts.birthday')}</div>
            <div className="text-sm">{birthdayLabel(contact.birthday)}</div>
          </div>
        )}
        {contact.keywords.length > 0 && (
          <div>
            <div className="text-xs font-medium text-ink-muted">{t('contacts.keywords')}</div>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {contact.keywords.map((k) => (
                <li key={k} className="rounded-full bg-surface px-2 py-0.5 text-xs text-ink-muted">
                  {k}
                </li>
              ))}
            </ul>
          </div>
        )}
        <RelatedList contact={contact} contacts={contacts ?? []} />
        {memberOf.length > 0 && (
          <div>
            <div className="text-xs font-medium text-ink-muted">{t('contacts.memberOf')}</div>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {memberOf.map((g) => (
                <li
                  key={g.id}
                  className="rounded-full bg-surface px-2 py-0.5 text-xs text-ink-muted"
                >
                  {g.fullName}
                </li>
              ))}
            </ul>
          </div>
        )}
        <KeyList contact={{ cryptoKeys: contact.cryptoKeys, name }} />
        {!contact.cryptoKeys.some((k) => keyKind(k) === 'pgp') &&
          contact.emails.some((e) => e.value.trim()) && (
            <WkdLookup
              key={contact.id}
              accountId={account.id}
              contactId={contact.id}
              addresses={contact.emails
                .filter((e) => e.value.trim())
                .map((e) => ({ name, email: e.value.trim() }))}
            />
          )}
        {contact.note && (
          <div>
            <div className="text-xs font-medium text-ink-muted">{t('contacts.note')}</div>
            <p className="text-sm whitespace-pre-line">{contact.note}</p>
          </div>
        )}
      </div>

      <button
        type="button"
        className="hidden rounded-control px-2 text-sm text-danger hover:bg-danger-wash hover:underline lg:block"
        onClick={() => setConfirmingDelete(true)}
      >
        {t('contacts.delete')}
      </button>
      {confirmingDelete && (
        <ConfirmDialog
          title={t('contacts.delete')}
          message={t('contacts.delete.confirm')}
          cancelLabel={t('contacts.cancel')}
          confirmLabel={t('contacts.delete')}
          onClose={() => setConfirmingDelete(false)}
          onConfirm={remove}
        />
      )}
    </article>
  )
}

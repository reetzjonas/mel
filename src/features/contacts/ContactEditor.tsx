import { useRef, useState } from 'react'
import {
  RELATION_TYPES,
  type AddressBook,
  type Contact,
  type LabeledValue,
  type OnlineService,
  type Relation,
} from '../../domain/contact'
import { keyFromText, keyKind, keySize, type ContactKey } from '../../domain/contactKey'
import { formatBytes } from '../../lib/bytes'
import { t } from '../../lib/i18n'
import { Avatar } from '../../ui/Avatar'
import { Icon } from '../../ui/Icon'
import { inputClass, primaryButtonClass, secondaryButtonClass } from '../../ui/styles'
import { birthdayLabel } from './birthday'
import { toPhotoUri } from './photo'
import { isKnownRelation, relationLabel } from './relation'

/*
 * Every field here describes *someone else*, which is why nothing in this form
 * carries a standard autocomplete token. `given-name`, `tel`, `street-address`
 * and friends tell the browser "this is the person filling the form", and it
 * answers by offering the signed-in user's own saved profile — so the one tap
 * that looks helpful writes the user's own address into somebody else's card.
 * `off` plus the absence of any `name` attribute leaves Chrome's heuristics
 * nothing to match on either.
 */
const NO_AUTOFILL = 'off'

function ListField({
  label,
  values,
  onChange,
  type = 'text',
  inputMode,
}: {
  label: string
  values: LabeledValue[]
  onChange: (v: LabeledValue[]) => void
  type?: string
  inputMode?: 'url' | 'tel' | 'email' | 'text'
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-muted">{label}</span>
        {/* Three of these sit on the form and the visible text is the same on
            each, so the field it adds has to be in the name. */}
        <button
          type="button"
          aria-label={`${t('contacts.addField')}: ${label}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-end text-xs text-accent sm:min-h-0 sm:min-w-0"
          onClick={() => onChange([...values, { value: '', label: null }])}
        >
          + {t('contacts.addField')}
        </button>
      </div>
      {values.map((v, i) => (
        <div key={i} className="flex min-w-0 gap-1.5">
          <input
            className={`${inputClass} min-w-0`}
            type={type}
            {...(inputMode ? { inputMode } : {})}
            autoComplete={NO_AUTOFILL}
            value={v.value}
            onChange={(e) =>
              onChange(values.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))
            }
          />
          <button
            type="button"
            aria-label={`${t('contacts.removeField')}: ${label}`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center text-ink-muted hover:text-danger sm:min-h-0 sm:min-w-0"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
    </div>
  )
}

/**
 * Handles on other services, as a service name beside the handle itself.
 *
 * The card's `uri` is not edited here but travels with the entry, so a handle
 * that arrived with a link keeps it instead of losing it to the first edit.
 */
function ServiceField({
  values,
  onChange,
}: {
  values: OnlineService[]
  onChange: (v: OnlineService[]) => void
}) {
  const patch = (i: number, part: Partial<OnlineService>) =>
    onChange(values.map((x, j) => (j === i ? { ...x, ...part } : x)))
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.onlineServices')}</span>
        <button
          type="button"
          aria-label={`${t('contacts.addField')}: ${t('contacts.onlineServices')}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-end text-xs text-accent sm:min-h-0 sm:min-w-0"
          onClick={() => onChange([...values, { service: '', user: '', uri: '' }])}
        >
          + {t('contacts.addField')}
        </button>
      </div>
      {values.map((v, i) => (
        <div key={i} className="flex min-w-0 gap-1.5">
          <input
            className={`${inputClass} min-w-0 !w-1/3`}
            autoComplete={NO_AUTOFILL}
            aria-label={t('contacts.service')}
            placeholder={t('contacts.servicePlaceholder')}
            value={v.service}
            onChange={(e) => patch(i, { service: e.target.value })}
          />
          <input
            className={`${inputClass} min-w-0 flex-1`}
            autoComplete={NO_AUTOFILL}
            aria-label={t('contacts.handle')}
            value={v.user}
            onChange={(e) => patch(i, { user: e.target.value })}
          />
          <button
            type="button"
            aria-label={`${t('contacts.removeField')}: ${t('contacts.onlineServices')}`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center text-ink-muted hover:text-danger sm:min-h-0 sm:min-w-0"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
    </div>
  )
}

/** People this one is related to: a name (or another card's uid) and how. */
function RelatedField({
  values,
  onChange,
}: {
  values: Relation[]
  onChange: (v: Relation[]) => void
}) {
  const patch = (i: number, part: Partial<Relation>) =>
    onChange(values.map((x, j) => (j === i ? { ...x, ...part } : x)))
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.related')}</span>
        <button
          type="button"
          aria-label={`${t('contacts.addField')}: ${t('contacts.related')}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-end text-xs text-accent sm:min-h-0 sm:min-w-0"
          onClick={() => onChange([...values, { key: '', relation: '' }])}
        >
          + {t('contacts.addField')}
        </button>
      </div>
      {values.map((v, i) => (
        <div key={i} className="flex min-w-0 gap-1.5">
          <input
            className={`${inputClass} min-w-0 flex-1`}
            autoComplete={NO_AUTOFILL}
            aria-label={t('contacts.related.name')}
            value={v.key}
            onChange={(e) => patch(i, { key: e.target.value })}
          />
          <select
            className={`${inputClass} min-w-0 !w-2/5`}
            aria-label={t('contacts.related.type')}
            value={v.relation}
            onChange={(e) => patch(i, { relation: e.target.value })}
          >
            <option value="">{t('contacts.related.unspecified')}</option>
            {/* One the card already carries stays choosable even when mel has no word for it. */}
            {[
              ...RELATION_TYPES,
              ...(v.relation && !isKnownRelation(v.relation) ? [v.relation] : []),
            ].map((r) => (
              <option key={r} value={r}>
                {relationLabel(r)}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label={`${t('contacts.removeField')}: ${t('contacts.related')}`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center text-ink-muted hover:text-danger sm:min-h-0 sm:min-w-0"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
    </div>
  )
}

/**
 * The public keys someone can be written to with.
 *
 * Pasting is the first-class way in, because that is how a key arrives: in the
 * body of a mail, or off a web page. A file picker sits beside it for the
 * export another client wrote. Either way the text has to *be* a key — mel
 * refuses to store something it cannot name as one, since a field that says
 * "public key" and holds a stray paragraph is worse than an empty field.
 */
function KeyField({
  values,
  onChange,
}: {
  values: ContactKey[]
  onChange: (v: ContactKey[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)

  const take = async (bytes: Uint8Array) => {
    const textKey = keyFromText(new TextDecoder().decode(bytes))
    if (!textKey && bytes[0] !== 0x30) {
      setFailed(true)
      return
    }
    const key =
      textKey && keyKind(textKey) === 'pgp'
        ? textKey
        : await import('../../services/smimeKeys').then((m) => m.contactCertificateKey(bytes))
    if (!key) {
      setFailed(true)
      return
    }
    onChange([...values, key])
    setAdding(false)
    setText('')
    setFailed(false)
  }

  const label = (key: ContactKey) => {
    const kind = keyKind(key)
    return kind === 'pgp'
      ? t('contacts.key.pgp')
      : kind === 'smime'
        ? t('contacts.key.smime')
        : t('contacts.key.unknown')
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.keys')}</span>
        <button
          type="button"
          aria-label={`${t('contacts.addField')}: ${t('contacts.keys')}`}
          className="inline-flex min-h-11 min-w-11 items-center justify-end text-xs text-accent sm:min-h-0 sm:min-w-0"
          onClick={() => {
            setAdding(true)
            setFailed(false)
          }}
        >
          + {t('contacts.addField')}
        </button>
      </div>
      {values.map((key, i) => (
        <div key={i} className="flex items-center gap-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate rounded-control bg-surface-2 px-2.5 py-1.5">
            {label(key)}
            <span className="ml-2 text-xs text-ink-muted">
              {keySize(key) ? formatBytes(keySize(key)) : key.uri}
            </span>
          </span>
          <button
            type="button"
            aria-label={`${t('contacts.key.remove')}: ${label(key)}`}
            className="inline-flex min-h-11 min-w-11 items-center justify-center text-ink-muted hover:text-danger sm:min-h-0 sm:min-w-0"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
      {adding && (
        <div className="space-y-1.5">
          <textarea
            className={`${inputClass} h-24 font-mono text-xs`}
            autoComplete={NO_AUTOFILL}
            aria-label={t('contacts.key.paste')}
            placeholder={t('contacts.key.placeholder')}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setFailed(false)
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              // secondaryButtonClass has no disabled state of its own, and a
              // button that ignores the click while looking clickable reads as
              // a broken one.
              className={`${secondaryButtonClass} disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ink-muted`}
              disabled={!text.trim()}
              onClick={() => void take(new TextEncoder().encode(text)).catch(() => setFailed(true))}
            >
              {t('contacts.key.add')}
            </button>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => input.current?.click()}
            >
              {t('contacts.key.fromFile')}
            </button>
            <button
              type="button"
              className="text-sm text-ink-muted hover:underline"
              onClick={() => {
                setAdding(false)
                setText('')
                setFailed(false)
              }}
            >
              {t('contacts.key.cancel')}
            </button>
          </div>
          {failed && <p className="text-xs text-danger">{t('contacts.key.failed')}</p>}
          <input
            ref={input}
            type="file"
            accept=".asc,.pgp,.gpg,.pem,.crt,.cer,text/plain"
            aria-label={t('contacts.key.fromFile')}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              void file
                .arrayBuffer()
                .then((bytes) => take(new Uint8Array(bytes)))
                .catch(() => setFailed(true))
            }}
          />
        </div>
      )}
    </div>
  )
}

/**
 * Picking a picture for the card.
 *
 * The scaling happens before anything is stored, because the card carries the
 * image itself rather than a reference to one — see photo.ts. A file the
 * browser cannot decode leaves the current picture alone rather than clearing
 * it; a failed pick is not a request to remove.
 */
function PhotoField({
  name,
  photo,
  onChange,
}: {
  name: string
  photo: string
  onChange: (photo: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={name} email={name} size={56} src={photo} />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => input.current?.click()}
          >
            {photo ? t('contacts.photo.replace') : t('contacts.photo.add')}
          </button>
          {photo && (
            <button
              type="button"
              className="text-sm text-danger hover:underline"
              onClick={() => onChange('')}
            >
              {t('contacts.photo.remove')}
            </button>
          )}
        </div>
        {failed && <p className="text-xs text-danger">{t('contacts.photo.failed')}</p>}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label={t('contacts.photo')}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setFailed(false)
          void toPhotoUri(file).then(onChange, () => setFailed(true))
        }}
      />
    </div>
  )
}

export function ContactEditor({
  initial,
  books = [],
  onSave,
  onCancel,
}: {
  initial: Contact
  /** The account's books; a choice is offered only when more than one can be written. */
  books?: AddressBook[]
  onSave: (c: Contact) => void
  onCancel: () => void
}) {
  const writable = books.filter((b) => b.mayWrite)
  const [c, setC] = useState<Contact>(initial)
  const set = (patch: Partial<Contact>) => setC((cur) => ({ ...cur, ...patch }))

  return (
    <form
      className="mx-auto min-w-0 max-w-lg space-y-4 p-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSave(c)
      }}
    >
      <PhotoField
        name={[c.given, c.surname].filter(Boolean).join(' ') || c.fullName}
        photo={c.photo}
        onChange={(photo) => set({ photo })}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-ink-muted">{t('contacts.given')}</span>
          <input
            className={inputClass}
            autoComplete={NO_AUTOFILL}
            value={c.given}
            onChange={(e) => set({ given: e.target.value })}
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-ink-muted">{t('contacts.surname')}</span>
          <input
            className={inputClass}
            autoComplete={NO_AUTOFILL}
            value={c.surname}
            onChange={(e) => set({ surname: e.target.value })}
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-ink-muted">{t('contacts.organization')}</span>
          <input
            className={inputClass}
            autoComplete={NO_AUTOFILL}
            value={c.organization}
            onChange={(e) => set({ organization: e.target.value })}
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-ink-muted">{t('contacts.jobTitle')}</span>
          <input
            className={inputClass}
            autoComplete={NO_AUTOFILL}
            value={c.jobTitle}
            onChange={(e) => set({ jobTitle: e.target.value })}
          />
        </label>
      </div>

      {writable.length > 1 && (
        <label className="block space-y-1">
          <span className="text-xs font-medium text-ink-muted">{t('contacts.book')}</span>
          {/* One book per card: that is how every client but the server's own
              CardDAV view treats them, and moving is choosing another. */}
          <select
            className={inputClass}
            aria-label={t('contacts.book')}
            value={Object.keys(c.addressBookIds)[0] ?? ''}
            onChange={(e) => set({ addressBookIds: { [e.target.value]: true } })}
          >
            {writable.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <ListField
        label={t('contacts.email')}
        type="email"
        values={c.emails}
        onChange={(emails) => set({ emails })}
      />
      <ListField
        label={t('contacts.phone')}
        type="tel"
        values={c.phones}
        onChange={(phones) => set({ phones })}
      />
      {/* inputMode, not type="url": the URL keyboard is the point, while
          type="url" would also demand a scheme, and a card whose website reads
          "example.com" would refuse to save at all. */}
      <ListField
        label={t('contacts.url')}
        inputMode="url"
        values={c.urls}
        onChange={(urls) => set({ urls })}
      />

      <ServiceField
        values={c.onlineServices}
        onChange={(onlineServices) => set({ onlineServices })}
      />

      <RelatedField values={c.relatedTo} onChange={(relatedTo) => set({ relatedTo })} />

      <KeyField values={c.cryptoKeys} onChange={(cryptoKeys) => set({ cryptoKeys })} />

      <label className="block space-y-1">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.address')}</span>
        <input
          className={inputClass}
          autoComplete={NO_AUTOFILL}
          value={c.addresses[0]?.full ?? ''}
          onChange={(e) =>
            set({ addresses: e.target.value ? [{ full: e.target.value, label: null }] : [] })
          }
        />
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.birthday')}</span>
        {/* A date input cannot hold a birthday with no year, which is how many
            cards store one. Rather than showing an empty box over a date that
            is really there, the stored value is named beside it and only
            replaced if a full date is picked. */}
        <input
          className={inputClass}
          type="date"
          autoComplete={NO_AUTOFILL}
          value={/^\d{4}-/.test(c.birthday) ? c.birthday : ''}
          onChange={(e) => set({ birthday: e.target.value })}
        />
        {c.birthday && !/^\d{4}-/.test(c.birthday) && (
          <span className="text-xs text-ink-muted">
            {birthdayLabel(c.birthday)} · {t('contacts.birthday.noYear')}
          </span>
        )}
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.keywords')}</span>
        {/* One comma-separated line rather than chips: tags are typed far more
            often than they are picked, and the card stores an unordered set. */}
        <input
          className={inputClass}
          autoComplete={NO_AUTOFILL}
          placeholder={t('contacts.keywordsPlaceholder')}
          value={c.keywords.join(', ')}
          onChange={(e) =>
            set({
              keywords: e.target.value
                .split(',')
                .map((k) => k.trim())
                .filter(Boolean),
            })
          }
        />
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-ink-muted">{t('contacts.note')}</span>
        <textarea
          className={`${inputClass} min-h-20`}
          autoComplete={NO_AUTOFILL}
          value={c.note}
          onChange={(e) => set({ note: e.target.value })}
        />
      </label>

      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButtonClass}>
          {t('contacts.save')}
        </button>
        <button type="button" onClick={onCancel} className={secondaryButtonClass}>
          {t('contacts.cancel')}
        </button>
      </div>
    </form>
  )
}

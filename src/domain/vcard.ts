import { emptyContact, newContactUid, type Contact, type PostalAddress } from './contact'
import { PGP_MEDIA_TYPE, SMIME_MEDIA_TYPE } from './contactKey'

export type ImportedCard = Omit<Contact, 'id' | 'addressBookIds'>
export type VCardProblemReason = 'malformed' | 'empty'
export interface VCardProblem {
  /** 1-based position of the card in the file. */
  index: number
  /** Best name found, '' if none. */
  name: string
  reason: VCardProblemReason
}

// Old address books wrap quoted-printable at '=' without a folding space,
// and sometimes put base64 on lines of its own. Neither convention should
// swallow the next card when the preceding one was cut short.
function* lines(text: string) {
  let line = ''
  let qp = false
  let binary = false
  for (const part of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const folded = /^[ \t]/.test(part)
    if (qp && line.endsWith('=') && !/^(?:BEGIN|END):VCARD$/i.test(part)) {
      line = line.slice(0, -1) + (folded ? part.slice(1) : part)
    } else if (folded) {
      line += part.slice(1)
    } else if (binary && /^[a-z0-9+/]+=*$/i.test(part)) {
      line += part
    } else {
      if (line) yield line
      line = part
      qp = /^[^:]*;(?:ENCODING=)?"?QUOTED-PRINTABLE\b/i.test(part)
      binary = /^[^:]*;(?:ENCODING=)?"?(?:BASE64|B)\b/i.test(part)
    }
  }
  if (line) yield line
}

function decodeQP(raw: string): string {
  const decoder = new TextDecoder()
  return raw.replace(/(?:=[\da-f]{2})+/gi, (run) =>
    decoder.decode(Uint8Array.from(run.slice(1).split('='), (hex) => parseInt(hex, 16))),
  )
}

function unescapeText(raw: string): string {
  return raw.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

// Splitting after unescaping would give "Smith\, Jr." a second nickname.
// Count an escaped backslash as a pair too: the next delimiter is real.
function split(raw: string, separator: string): string[] {
  const parts: string[] = []
  let start = 0
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\') i++
    else if (raw[i] === separator) {
      parts.push(unescapeText(raw.slice(start, i)))
      start = i + 1
    }
  }
  return [...parts, unescapeText(raw.slice(start))]
}

function property(line: string) {
  // An ADR's quoted LABEL can itself contain colons and semicolons.
  const fields: string[] = []
  let quoted = false
  let start = 0
  let i = 0
  for (; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted
    if (quoted) continue
    if (line[i] === ':') break
    if (line[i] === ';') {
      fields.push(line.slice(start, i))
      start = i + 1
    }
  }
  if (i === line.length) return null
  fields.push(line.slice(start, i))
  const name = fields.shift()?.split('.').pop()?.toUpperCase()
  if (!name || !/^[A-Z0-9-]+$/.test(name)) return null
  const params = new Map<string, string>()
  const types: string[] = []
  for (const field of fields) {
    const eq = field.indexOf('=')
    const key =
      eq >= 0
        ? field.slice(0, eq).toUpperCase()
        : /^(BASE64|QUOTED-PRINTABLE)$/i.test(field)
          ? 'ENCODING'
          : 'TYPE'
    const param = field
      .slice(eq + 1)
      .replace(/^"|"$/g, '')
      .replace(/\^(['n^])/g, (_, c: string) => (c === "'" ? '"' : c === 'n' ? '\n' : '^'))
    if (key === 'TYPE') types.push(...param.split(',').map((t) => t.replace(/"/g, '').trim()))
    else params.set(key, param)
  }
  const encoding = params.get('ENCODING')?.toUpperCase()
  const value = line.slice(i + 1)
  const raw = encoding === 'QUOTED-PRINTABLE' ? decodeQP(value) : value
  const lower = types.map((type) => type.toLowerCase())
  const label = lower.find((type) => type === 'home' || type === 'work') ?? null
  return {
    name,
    raw,
    params,
    types,
    lower,
    label,
    binary: encoding === 'BASE64' || encoding === 'B',
  }
}

function birthday(value: string): string {
  const date = value.replace(/T\d{2}(?::?\d{2}){0,2}(?:Z|[+-]\d{2}:?\d{2})?$/i, '')
  const match = /^(?:(\d{4})(-?)|--)(\d{2})(-?)(\d{2})$/.exec(date)
  if (!match || (match[1] && match[2] !== match[4])) return ''
  const [, year, , month, , day] = match
  // Keep leap day on a yearless birthday, but not on a known non-leap year.
  const d = new Date(`${year || '2000'}-${month}-${day}T00:00:00Z`)
  return d.getUTCDate() === Number(day) ? `${year || '-'}-${month}-${day}` : ''
}

function nameOf(c: ImportedCard): string {
  return (
    c.fullName ||
    [c.given, c.surname].filter(Boolean).join(' ') ||
    c.organization ||
    c.emails[0]?.value ||
    ''
  )
}

const scheme = /^([a-z][a-z0-9+.-]*):/i

function readCard(content: string[]) {
  const { id: _id, addressBookIds: _books, ...card } = emptyContact('')
  card.emails = []
  let malformed = false
  const labels: PostalAddress[] = []
  const keywords = new Set<string>()
  for (const line of content) {
    const p = property(line)
    if (!p) {
      malformed = true
      continue
    }
    const { name, params, types, lower, raw, label, binary } = p
    if (!raw.trim() && name !== 'ADR') continue
    const value = unescapeText(raw)
    switch (name) {
      case 'UID':
        card.uid = value
        break
      case 'KIND':
      case 'X-ADDRESSBOOKSERVER-KIND': {
        const kind = value.toLowerCase()
        card.kind = kind === 'group' || kind === 'org' || kind === 'individual' ? kind : 'other'
        break
      }
      case 'FN':
        card.fullName = value
        break
      case 'N': {
        const [surname = '', given = ''] = split(raw, ';')
        card.surname = surname
        card.given = given
        break
      }
      case 'NICKNAME':
        card.nickname = split(raw, ',')[0] ?? ''
        break
      case 'ORG':
        card.organization = split(raw, ';')[0] ?? ''
        break
      case 'TITLE':
        card.jobTitle = value
        break
      case 'EMAIL':
        card.emails.push({ value, label })
        break
      case 'TEL':
        card.phones.push({ value, label })
        break
      case 'URL':
        card.urls.push({ value, label })
        break
      case 'ADR': {
        const full =
          split(raw, ';').slice(2, 7).filter(Boolean).join(', ') ||
          unescapeText(params.get('LABEL') ?? '')
        if (full) card.addresses.push({ full, label })
        break
      }
      case 'LABEL':
        labels.push({ full: value, label })
        break
      case 'IMPP':
      case 'X-SOCIALPROFILE': {
        const protocol = scheme.exec(value)?.[1]
        const service =
          params.get('X-SERVICE-TYPE') ?? (name === 'X-SOCIALPROFILE' ? types[0] : protocol) ?? ''
        const uri = protocol && params.get('VALUE') !== 'text' ? value : ''
        const user = params.get('X-USER') ?? (name === 'IMPP' ? value.replace(scheme, '') : value)
        card.onlineServices.push({ service, user, uri })
        break
      }
      case 'CATEGORIES':
        for (const tag of split(raw, ',')) if (tag) keywords.add(tag)
        break
      case 'RELATED':
        card.relatedTo.push({ key: value, relation: lower[0] ?? '' })
        break
      case 'KEY': {
        const mediaType =
          params.get('MEDIATYPE') ??
          /^data:([^;,]+)/i.exec(value)?.[1] ??
          (lower.includes('pgp') ? PGP_MEDIA_TYPE : lower.includes('x509') ? SMIME_MEDIA_TYPE : '')
        const uri = binary ? `data:${mediaType};base64,${value.replace(/\s/g, '')}` : value
        card.cryptoKeys.push({ uri, mediaType })
        break
      }
      case 'PHOTO': {
        const format = lower.find((t) => ['jpeg', 'jpg', 'png', 'gif'].includes(t)) ?? 'jpeg'
        card.photo = binary
          ? `data:image/${format === 'jpg' ? 'jpeg' : format};base64,${value.replace(/\s/g, '')}`
          : value
        break
      }
      case 'BDAY':
        card.birthday = birthday(value)
        break
      case 'NOTE':
        card.note = value
        break
      case 'MEMBER':
      case 'X-ADDRESSBOOKSERVER-MEMBER':
        card.memberUids.push(value)
        break
    }
  }
  // A v3 LABEL may precede the ADR it duplicates, so decide only now.
  const structured = new Set(card.addresses.map((address) => address.label))
  for (const address of labels) if (!structured.has(address.label)) card.addresses.push(address)
  card.keywords = [...keywords]
  return { card, malformed }
}

export function parseVCards(text: string): { cards: ImportedCard[]; problems: VCardProblem[] } {
  const cards: ImportedCard[] = []
  const problems: VCardProblem[] = []
  let content: string[] | undefined
  let index = 0
  function finish(closed: boolean) {
    if (!content) return
    const { card, malformed } = readCard(content)
    content = undefined
    const name = nameOf(card) || card.phones[0]?.value || ''
    if (!closed || malformed || !name.trim()) {
      problems.push({ index, name, reason: !closed || malformed ? 'malformed' : 'empty' })
    } else {
      card.uid ||= newContactUid()
      cards.push(card)
    }
  }
  for (const line of lines(text)) {
    if (/^BEGIN:VCARD$/i.test(line)) {
      finish(false)
      index++
      content = []
    } else if (/^END:VCARD$/i.test(line)) finish(true)
    else content?.push(line)
  }
  finish(false)
  return { cards, problems }
}

function escapeText(value: string): string {
  return value.replace(/[\\,;]/g, '\\$&').replace(/\r\n?|\n/g, '\\n')
}

function parameter(name: string, value: string): string {
  // Parameters use caret escaping rather than the backslashes in text.
  const encoded = value
    .replace(/\^/g, '^^')
    .replace(/"/g, "^'")
    .replace(/\r\n?|\n/g, '^n')
  return `;${name}=${/[;:,\s]/.test(encoded) ? `"${encoded}"` : encoded}`
}

function type(label: string | null): string {
  return label === 'work' || label === 'home' ? `;TYPE=${label}` : ''
}

function fold(line: string): string {
  // Count code points, not UTF-16 halves. The leading space on each
  // continuation also spends one of its 75 bytes.
  let bytes = 0
  let start = 0
  let result = ''
  for (let i = 0; i < line.length;) {
    const cp = line.codePointAt(i) ?? 0
    const width = cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
    if (bytes + width > 75) {
      result += line.slice(start, i) + '\r\n '
      start = i
      bytes = 1
    }
    bytes += width
    i += width === 4 ? 2 : 1
  }
  return result + line.slice(start) + '\r\n'
}

export function toVCard(contacts: readonly Contact[]): string {
  const output: string[] = []
  for (const c of contacts) {
    const lines = ['BEGIN:VCARD', 'VERSION:4.0', `FN:${escapeText(nameOf(c) || c.uid)}`]
    if (c.uid) lines.push(`UID:${c.uid}`)
    if (c.kind !== 'individual') lines.push(`KIND:${c.kind}`)
    if (c.given || c.surname) lines.push(`N:${escapeText(c.surname)};${escapeText(c.given)};;;`)
    if (c.nickname) lines.push(`NICKNAME:${escapeText(c.nickname)}`)
    if (c.organization) lines.push(`ORG:${escapeText(c.organization)}`)
    if (c.jobTitle) lines.push(`TITLE:${escapeText(c.jobTitle)}`)
    for (const { value, label } of c.emails) {
      if (value) lines.push(`EMAIL${type(label)}:${escapeText(value)}`)
    }
    for (const { value, label } of c.phones) lines.push(`TEL${type(label)}:${escapeText(value)}`)
    for (const { value, label } of c.urls) lines.push(`URL${type(label)}:${value}`)
    for (const { full, label } of c.addresses)
      lines.push(`ADR${type(label)}:;;${escapeText(full)};;;;`)
    for (const { service, user, uri } of c.onlineServices) {
      let params = service ? parameter('X-SERVICE-TYPE', service) : ''
      // The URI may open a profile whose handle is nothing like its URL.
      if (user !== (uri || user).replace(scheme, '')) params += parameter('X-USER', user)
      if (!uri && scheme.test(user)) params += ';VALUE=text'
      lines.push(`IMPP${params}:${uri || escapeText(user)}`)
    }
    if (c.keywords.length) lines.push(`CATEGORIES:${c.keywords.map(escapeText).join(',')}`)
    for (const { key, relation } of c.relatedTo) {
      const params = relation ? parameter('TYPE', relation) : ''
      lines.push(
        `RELATED${params}${scheme.test(key) ? `:${key}` : `;VALUE=text:${escapeText(key)}`}`,
      )
    }
    for (const { uri, mediaType } of c.cryptoKeys) {
      lines.push(`KEY${mediaType ? parameter('MEDIATYPE', mediaType) : ''}:${uri}`)
    }
    if (c.photo) lines.push(`PHOTO:${c.photo}`)
    if (c.birthday) lines.push(`BDAY:${c.birthday.replace(/(\d)-/g, '$1')}`)
    if (c.note) lines.push(`NOTE:${escapeText(c.note)}`)
    for (const uid of c.memberUids) lines.push(`MEMBER:${uid}`)
    lines.push('END:VCARD')
    // URI properties are not text-escaped, but must never inject another line.
    for (const line of lines) output.push(fold(line.replace(/[\r\n]/g, '')))
  }
  return output.join('')
}

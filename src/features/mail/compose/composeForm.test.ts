import { describe, expect, it } from 'vitest'
import type { ComposeInit } from '../../../domain/compose'
import type { OutgoingAttachment } from '../../../domain/identity'
import {
  addressesToString,
  afterDraftSave,
  allRecipients,
  composeFormReducer,
  effectiveSecure,
  initialComposeForm,
  splitFiles,
  toOutgoingEmail,
} from './composeForm'

function file(name: string, cid?: string): OutgoingAttachment {
  return { blobId: `blob-${name}`, localKey: null, name, type: 'image/png', size: 10, cid }
}

const empty = { html: '<p></p>', text: '' }

describe('initialComposeForm', () => {
  it('starts from what the window was opened with', () => {
    const init: ComposeInit = {
      to: [
        { name: 'Ada', email: 'ada@example.com' },
        { name: null, email: 'bob@example.com' },
      ],
      bcc: [{ name: null, email: 'eve@example.com' }],
      subject: 'Re: Plans',
      encrypt: 'smime',
      attachments: [file('a.pdf')],
    }
    const form = initialComposeForm(init)
    expect(form.to).toBe('ada@example.com, bob@example.com')
    expect(form.cc).toBe('')
    expect(form.showCc).toBe(false)
    expect(form.showBcc).toBe(true)
    expect(form.subject).toBe('Re: Plans')
    expect(form.secure).toEqual({ protocol: 'smime', encrypt: true, sign: true })
    expect(form.attachments).toEqual([file('a.pdf')])
    expect(form.inlineImages).toEqual([])
    expect(form.identityId).toBe('')
  })

  it('renders no addresses as an empty field', () => {
    expect(addressesToString(undefined)).toBe('')
  })
})

describe('composeFormReducer', () => {
  const form = initialComposeForm({})

  it('keeps a chosen identity when the list arrives', () => {
    const chosen = composeFormReducer(form, { type: 'set', field: 'identityId', value: 'b' })
    expect(
      composeFormReducer(chosen, { type: 'defaultIdentity', identityId: 'a' }).identityId,
    ).toBe('b')
    expect(composeFormReducer(form, { type: 'defaultIdentity', identityId: 'a' }).identityId).toBe(
      'a',
    )
  })

  it('appends and removes attachments by position', () => {
    let next = composeFormReducer(form, {
      type: 'addAttachments',
      attachments: [file('a'), file('b')],
    })
    next = composeFormReducer(next, { type: 'addAttachments', attachments: [file('c')] })
    next = composeFormReducer(next, { type: 'removeAttachment', index: 1 })
    expect(next.attachments.map((a) => a.name)).toEqual(['a', 'c'])
  })

  it('reveals Cc and Bcc separately', () => {
    const cc = composeFormReducer(form, { type: 'showCc' })
    expect([cc.showCc, cc.showBcc]).toEqual([true, false])
    const bcc = composeFormReducer(form, { type: 'showBcc' })
    expect([bcc.showCc, bcc.showBcc]).toEqual([false, true])
  })
})

describe('effectiveSecure', () => {
  it('keeps an encrypted reply protected when its key is missing', () => {
    const form = initialComposeForm({ encrypt: 'smime' })
    expect(effectiveSecure(form, ['pgp'])).toEqual({ protocol: 'smime', encrypt: true, sign: true })
    expect(effectiveSecure(form, [])).toEqual({ protocol: 'smime', encrypt: true, sign: true })
  })
})

describe('toOutgoingEmail', () => {
  it('parses every recipient field, names included', () => {
    const form = {
      ...initialComposeForm({}),
      to: 'Ada Lovelace <ada@example.com>, bob@example.com',
      cc: '"Lovelace, Ada" <ada2@example.com>',
      bcc: 'not an address; eve@example.com',
      subject: 'Hello',
    }
    const out = toOutgoingEmail(form, { html: '<p>Hi</p>', text: 'Hi' }, {})
    expect(out.to).toEqual([
      { name: 'Ada Lovelace', email: 'ada@example.com' },
      { name: null, email: 'bob@example.com' },
    ])
    expect(out.cc).toEqual([{ name: 'Lovelace, Ada', email: 'ada2@example.com' }])
    expect(out.bcc).toEqual([{ name: null, email: 'eve@example.com' }])
    expect(out.subject).toBe('Hello')
    expect(out.html).toBe('<p>Hi</p>')
    expect(out.text).toBe('Hi')
    expect(allRecipients(form).map((a) => a.email)).toEqual([
      'ada@example.com',
      'bob@example.com',
      'ada2@example.com',
      'eve@example.com',
    ])
  })

  it('carries the threading headers the window was opened with', () => {
    const out = toOutgoingEmail(initialComposeForm({}), empty, {
      inReplyTo: ['<a@x>'],
      references: ['<root@x>', '<a@x>'],
    })
    expect(out.inReplyTo).toEqual(['<a@x>'])
    expect(out.references).toEqual(['<root@x>', '<a@x>'])
    const fresh = toOutgoingEmail(initialComposeForm({}), empty, {})
    expect(fresh.inReplyTo).toBeUndefined()
    expect(fresh.references).toBeUndefined()
  })

  it('keeps files and only the pictures the text still shows', () => {
    const form = {
      ...initialComposeForm({}),
      attachments: [file('report.pdf')],
      inlineImages: [file('kept.png', 'kept@mel'), file('gone.png', 'gone@mel')],
    }
    const out = toOutgoingEmail(form, { html: '<p><img src="cid:kept@mel"></p>', text: '' }, {})
    expect(out.attachments.map((a) => a.name)).toEqual(['report.pdf', 'kept.png'])
    const none = toOutgoingEmail(form, empty, {})
    expect(none.attachments.map((a) => a.name)).toEqual(['report.pdf'])
  })

  it('hands the staged objects through, so a save can write the blob id onto them', () => {
    const staged = file('report.pdf')
    const form = { ...initialComposeForm({}), attachments: [staged] }
    expect(toOutgoingEmail(form, empty, {}).attachments[0]).toBe(staged)
  })
})

describe('afterDraftSave', () => {
  it('follows a replaced draft to its new id', () => {
    expect(afterDraftSave('old', { id: 'new', ok: true })).toEqual({
      draftId: 'new',
      moved: { from: 'old', to: 'new' },
    })
  })

  it('takes the first id without anything to follow', () => {
    expect(afterDraftSave(null, { id: 'new', ok: true })).toEqual({ draftId: 'new', moved: null })
  })

  it('keeps the old id after a failed save', () => {
    expect(afterDraftSave('old', { id: 'old', ok: false })).toEqual({
      draftId: 'old',
      moved: null,
    })
    expect(afterDraftSave(null, { id: null, ok: false })).toEqual({ draftId: null, moved: null })
  })
})

describe('splitFiles', () => {
  it('sends pictures into the text and everything else to the attachments', () => {
    const png = new File(['x'], 'a.png', { type: 'image/png' })
    const pdf = new File(['x'], 'b.pdf', { type: 'application/pdf' })
    const { images, others } = splitFiles([png, pdf])
    expect(images).toEqual([png])
    expect(others).toEqual([pdf])
    expect(splitFiles(null)).toEqual({ images: [], others: [] })
  })
})

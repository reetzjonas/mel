// @vitest-environment jsdom
import { Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Identity } from '../../../domain/identity'
import { applySignature, Signature } from './signature'

const identity = (id: string, over: Partial<Identity> = {}): Identity => ({
  id,
  name: id,
  email: 'alice@example.test',
  replyTo: null,
  textSignature: '',
  htmlSignature: '',
  mayDelete: true,
  ...over,
})
const work = identity('work', { htmlSignature: '<p>Alice, <strong>ACME</strong></p>' })
const home = identity('home', { textSignature: 'Alice <3' })
const none = identity('none')

const WORK = '<div data-mel-signature=""><p>Alice, <strong>ACME</strong></p></div>'
const HOME = '<div data-mel-signature=""><p>Alice &lt;3</p></div>'

let editor: Editor
const open = (content = '', onUpdate = () => {}) => {
  editor = new Editor({ extensions: [StarterKit, Signature], content, onUpdate })
  return editor
}
afterEach(() => editor.destroy())

/** Without the empty paragraph StarterKit keeps at the end for typing on. */
const html = () => editor.getHTML().replace(/<p><\/p>$/, '')

describe('the signature in a new message', () => {
  it('goes below the text without counting as an edit', () => {
    const edited = vi.fn()
    open('', edited)
    applySignature(editor, work, undefined, false)
    expect(html()).toBe(`<p></p>${WORK}`)
    expect(edited).not.toHaveBeenCalled()
  })

  it('goes above the quoted original, whatever was typed meanwhile', () => {
    open('<p>Hi</p><p>there</p><p>On Monday, Bob wrote:</p><blockquote><p>q</p></blockquote>')
    applySignature(editor, work, undefined, true)
    expect(html()).toBe(
      `<p>Hi</p><p>there</p>${WORK}<p>On Monday, Bob wrote:</p><blockquote><p>q</p></blockquote>`,
    )
  })

  it('adds nothing for an identity without one', () => {
    open('<p>Hi</p>')
    applySignature(editor, none, undefined, false)
    expect(editor.getHTML()).toBe('<p>Hi</p>')
  })
})

describe('switching the From identity', () => {
  it('swaps the signature, including one that came back with a draft', () => {
    open(`<p>Hi</p>${WORK}`)
    applySignature(editor, home, work, false)
    expect(html()).toBe(`<p>Hi</p>${HOME}`)
    applySignature(editor, none, home, false)
    expect(html()).toBe('<p>Hi</p>')
    applySignature(editor, work, none, false)
    expect(editor.getText()).toContain('Alice, ACME')
  })

  it('leaves an edited signature alone and does not bring back a deleted one', () => {
    const edited = '<p>Hi</p><div data-mel-signature=""><p>Alice, on holiday</p></div>'
    open(edited)
    applySignature(editor, home, work, false)
    expect(html()).toBe(edited)
    editor.commands.setContent('<p>Hi</p>')
    applySignature(editor, home, work, false)
    expect(editor.getHTML()).toBe('<p>Hi</p>')
  })
})

import { createNodeFromContent, Node, type Editor } from '@tiptap/react'
import type { Identity } from '../../../domain/identity'
import { sanitizeMailHtml } from '../../../lib/htmlSanitize'
import { textToHtml } from '../../../lib/mailto'

/*
 * The signature inside the message (issue #121): ordinary, editable text in a
 * block of its own. The block is what lets another From address find the old
 * signature again, including in a draft that was closed and reopened.
 */
export const Signature = Node.create({
  name: 'signature',
  group: 'block',
  content: 'block+',
  defining: true,
  parseHTML: () => [{ tag: 'div[data-mel-signature]' }],
  renderHTML: () => ['div', { 'data-mel-signature': '' }, 0],
})

/** An identity's signature as HTML, or '' when it has none. */
export function signatureHtml(identity: Identity): string {
  return identity.htmlSignature
    ? sanitizeMailHtml(identity.htmlSignature)
    : textToHtml(identity.textSignature)
}

function signatureNode(editor: Editor, identity: Identity) {
  const html = signatureHtml(identity)
  if (!html) return null
  const content = createNodeFromContent(html, editor.schema)
  const node = editor.schema.nodes['signature']!.createAndFill(null, content)
  return node?.textContent.trim() ? node : null
}

/** Above the quoted original, whose last two blocks are its header line and the quote. */
function insertPosition(editor: Editor, quoted: boolean): number {
  const { doc } = editor.state
  if (!quoted) return doc.content.size
  let position = doc.content.size
  doc.forEach((node, offset, index) => {
    if (node.type.name === 'blockquote')
      position = offset - (index > 0 ? doc.child(index - 1).nodeSize : 0)
  })
  return position
}

/**
 * Puts `identity`'s signature into the message, in place of `previous`'s.
 *
 * Only a signature still exactly as it was inserted is replaced: one the
 * writer changed is theirs, and one they deleted stays deleted.
 */
export function applySignature(
  editor: Editor,
  identity: Identity,
  previous: Identity | undefined,
  quoted: boolean,
): void {
  const next = signatureNode(editor, identity)
  const before = previous ? signatureNode(editor, previous) : null
  // Not an edit: opening a window must not save a draft, nor undo take it back.
  const tr = editor.state.tr.setMeta('preventUpdate', true).setMeta('addToHistory', false)
  if (before) {
    editor.state.doc.forEach((node, offset) => {
      if (!node.eq(before)) return
      if (next) tr.replaceWith(offset, offset + node.nodeSize, next)
      else tr.delete(offset, offset + node.nodeSize)
    })
  } else if (next) {
    tr.insert(insertPosition(editor, quoted), next)
  }
  if (tr.docChanged) editor.view.dispatch(tr)
}

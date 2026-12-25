import type { Editor } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import type { ComposeInit } from '../../../domain/compose'
import type { Identity } from '../../../domain/identity'
import { applySignature } from './signature'

/** Keeps the message's signature in step with the chosen From identity. */
export function useSignature(
  editor: Editor | null,
  identity: Identity | undefined,
  init: ComposeInit,
) {
  const applied = useRef<Identity | undefined>(undefined)
  const reopened = Boolean(init.draftId)
  const quoted = Boolean(init.quotedHtml || init.quoteSource)
  useEffect(() => {
    if (!editor || !identity) return
    const previous = applied.current
    if (previous?.id === identity.id) return
    applied.current = identity
    // A reopened draft already says what it is going to say.
    if (!previous && reopened) return
    applySignature(editor, identity, previous, quoted)
  }, [editor, identity, reopened, quoted])
}

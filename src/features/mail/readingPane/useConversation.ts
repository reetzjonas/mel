import { useConversationView } from '../../../lib/conversationView'
import { useState } from 'react'
import type { EmailHeader } from '../../../domain/email'
import { foldThread, threadForMessage } from '../conversations'
import { useThread } from '../hooks'

export function useConversation(accountId: string, focused: EmailHeader, mailboxId: string) {
  const grouped = useConversationView()
  // Only asked for while grouping is on, so the ungrouped pane costs no extra
  // query at all.
  const thread = useThread(accountId, grouped ? focused.threadId : undefined, mailboxId)
  /*
   * The whole conversation, oldest first — falling back to the routed message
   * alone while the thread query is still in flight, so the pane never blanks
   * out between messages. "In flight" includes the render in which the query
   * still answers with the *previous* conversation (see threadForMessage).
   */
  const loaded = threadForMessage(thread, focused.id)
  const messages = grouped && loaded?.length ? loaded : [focused]
  /*
   * Exactly one message is open at a time.
   *
   * Not a design preference: a message body renders in a sandboxed iframe
   * *without* allow-same-origin (mail scripts must not reach our origin), and
   * that means its content height cannot be measured from here. Stacked bodies
   * would each need a guessed height. One expanded message can simply take the
   * space that is left.
   */
  const [expandedId, setExpandedId] = useState(focused.id)
  const [showAll, setShowAll] = useState(false)
  /**
   * Which messages were already here when this conversation was opened.
   * Seeded once the thread has actually loaded — seeding from the routed
   * message alone would make the rest of the thread look like it just arrived.
   */
  const [knownIds, setKnownIds] = useState<Set<string> | null>(null)
  // Adjusted during render rather than in an effect: opening another message
  // from the list must not paint the previous one's body first.
  const [routed, setRouted] = useState(focused.id)
  if (routed !== focused.id) {
    setRouted(focused.id)
    setExpandedId(focused.id)
    setShowAll(false)
    setKnownIds(null)
  } else if (knownIds === null && (!grouped || loaded !== undefined)) {
    // Seed before paint so the initial rows never flash as newly arrived.
    setKnownIds(new Set(messages.map((m) => m.id)))
  }
  const arrived = (id: string) => knownIds !== null && !knownIds.has(id)
  const expanded = messages.find((m) => m.id === expandedId) ?? focused
  /** What a conversation-wide action applies to: this folder's messages. */
  const threadIds = messages.filter((m) => m.mailboxIds[mailboxId]).map((m) => m.id)

  /*
   * A long thread is folded in the middle (see foldThread); the open message
   * is always a slot of its own, so the list splits there into what goes above
   * the body and what goes below.
   */
  const expandedIndex = messages.indexOf(expanded)
  const slots = foldThread({
    count: messages.length,
    expandedIndex,
    arrived: new Set(messages.flatMap((m, i) => (arrived(m.id) ? [i] : []))),
    showAll,
  })
  const splitAt = slots.findIndex((slot) => 'index' in slot && slot.index === expandedIndex)
  return { messages, expanded, threadIds, arrived, slots, splitAt, setExpandedId, setShowAll }
}

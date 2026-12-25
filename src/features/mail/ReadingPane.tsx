import { useMailUi } from './store'
import { lazy, Suspense, useEffect } from 'react'
import type { EmailHeader } from '../../domain/email'
import { useContactsByEmail, useMailboxes } from './hooks'
import type { ThreadSlot } from './conversations'
import { MessageDetails } from './MessageDetails'
import { ActionBar } from './readingPane/ActionBar'
import { CollapsedMessage, FoldedBand } from './readingPane/ConversationRows'
import { ConversationHeader, MessageHeader } from './readingPane/MessageHeader'
import { MessageContent } from './readingPane/MessageContent'
import { useConversation } from './readingPane/useConversation'
import { useMessageBody } from './readingPane/useMessageBody'
import { AutocryptNotice } from './AutocryptNotice'
import { DeliveryNotice } from './DeliveryNotice'
import { ReceiptNotice } from './ReceiptNotice'
import { ScheduledNotice } from './ScheduledNotice'
import { SecureNotice } from './SecureNotice'
import { SnoozeNotice } from './SnoozeNotice'
import { isSmimeKind } from './secureMessage'

/*
 * Loaded only once a message actually carries an event: reading the .ics costs
 * a calendar reader and a timezone library, and every other message in the
 * mailbox would be paying for it at startup.
 */
const InviteCard = lazy(() => import('./InviteCard').then((m) => ({ default: m.InviteCard })))

export function ReadingPane({
  accountId,
  email: focused,
  mailboxId,
  ownEmail,
}: {
  accountId: string
  /** The message the URL names — the one that starts out expanded. */
  email: EmailHeader
  mailboxId: string
  ownEmail: string
}) {
  const { messages, expanded, threadIds, arrived, slots, splitAt, setExpandedId, setShowAll } =
    useConversation(accountId, focused, mailboxId)
  const contacts = useContactsByEmail(accountId)
  const { body, secure, encryptedMail } = useMessageBody(accountId, expanded, ownEmail)
  const secureView = secure.view
  const { messageDetailsOpen, setMessageDetailsOpen } = useMailUi()
  const mailboxes = useMailboxes(accountId)
  const junkId = mailboxes?.find((m) => m.role === 'junk')?.id
  const inJunk = Boolean(junkId && expanded.mailboxIds[junkId])
  const snoozedId = mailboxes?.find((m) => m.role === 'snoozed')?.id

  // The details dialog is store state (the shortcuts have to see it), so it
  // has to be closed by hand: opening another message would otherwise leave it
  // standing over a message that is no longer the one it describes, and
  // leaving the pane entirely would leave the shortcuts disabled.
  useEffect(() => {
    return () => setMessageDetailsOpen(false)
  }, [expanded.id, setMessageDetailsOpen])

  const renderSlots = (entries: ThreadSlot[]) =>
    entries.map((entry) =>
      'folded' in entry ? (
        <FoldedBand
          key={`fold-${entry.folded[0]}`}
          count={entry.folded.length}
          onExpand={() => setShowAll(true)}
        />
      ) : (
        <CollapsedMessage
          key={messages[entry.index]!.id}
          message={messages[entry.index]!}
          arrived={arrived(messages[entry.index]!.id)}
          photos={contacts}
          onOpen={() => setExpandedId(messages[entry.index]!.id)}
        />
      ),
    )

  /*
   * An event travelling with the message. Senders label it inconsistently
   * (application/ics, or text/calendar with no name at all), so the file
   * extension counts as well — the card itself says so if the part turns out
   * not to be readable.
   */
  const invitePart =
    body !== 'loading' && body
      ? body.attachments.find(
          (a) =>
            a.blobId &&
            (a.type.toLowerCase().startsWith('text/calendar') ||
              (a.name ?? '').toLowerCase().endsWith('.ics')),
        )
      : undefined

  return (
    <article className="flex h-full min-w-0 flex-col bg-surface">
      <ActionBar
        accountId={accountId}
        expanded={expanded}
        mailboxId={mailboxId}
        ownEmail={ownEmail}
        threadIds={threadIds}
        body={body}
        opaqueSigned={secure.kind === 'smimeMime' && !encryptedMail}
        inJunk={inJunk}
      />
      <ConversationHeader messages={messages} expanded={expanded} />
      {/*
       * The conversation in order, with the open message taking whatever space
       * the folded ones leave. Ordered oldest first, so the reply you are
       * reading sits below what it answers.
       */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-line">
        {renderSlots(slots.slice(0, splitAt))}
        <MessageHeader expanded={expanded} contacts={contacts} />
        <DeliveryNotice accountId={accountId} emailId={expanded.id} />
        <ScheduledNotice accountId={accountId} emailId={expanded.id} />
        {snoozedId && expanded.mailboxIds[snoozedId] && (
          <SnoozeNotice accountId={accountId} email={expanded} mailboxId={mailboxId} />
        )}
        {secureView && secure.kind && (
          <SecureNotice
            accountId={accountId}
            view={secureView}
            smime={isSmimeKind(secure.kind)}
            sender={expanded.from.length === 1 ? expanded.from[0]! : null}
          />
        )}
        {body !== 'loading' && body?.autocrypt && (
          <AutocryptNotice accountId={accountId} email={expanded} body={body} ownEmail={ownEmail} />
        )}
        {body !== 'loading' && body && !inJunk && (
          <ReceiptNotice accountId={accountId} email={expanded} body={body} ownEmail={ownEmail} />
        )}
        {invitePart && (
          // No fallback: the card appears when it has something to say, rather
          // than reserving a band above the message first.
          <Suspense fallback={null}>
            <InviteCard accountId={accountId} part={invitePart} />
          </Suspense>
        )}
        <MessageContent
          accountId={accountId}
          expanded={expanded}
          body={body}
          secure={secure}
          encryptedMail={encryptedMail}
          inJunk={inJunk}
          mailboxesKnown={mailboxes !== undefined}
        />
        {renderSlots(slots.slice(splitAt + 1))}
      </div>
      {messageDetailsOpen && (
        <MessageDetails
          accountId={accountId}
          email={expanded}
          mailboxes={mailboxes}
          onClose={() => setMessageDetailsOpen(false)}
        />
      )}
    </article>
  )
}

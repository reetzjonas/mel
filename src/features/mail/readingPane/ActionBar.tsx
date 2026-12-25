import { useMailUi } from '../store'
import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useUi } from '../../../app/store'
import type { EmailBody, EmailHeader } from '../../../domain/email'
import { t } from '../../../lib/i18n'
import {
  bulkArchive,
  bulkDelete,
  markNotSpam,
  markRead,
  setFlagged,
} from '../../../services/mailActions'
import { buildDraftInit, buildReply } from '../../../services/send'
import { OverflowMenu, type OverflowAction } from '../../../ui/OverflowMenu'
import { Tooltip } from '../../../ui/Tooltip'
import { useSettingsRoute } from '../../settings/navigation'
import { Icon } from '../../../ui/Icon'
import { useCanFilter, useCanSend } from '../hooks'
import { SnoozeDialog } from '../SnoozeDialog'
import { ActionButton, SplitAction } from './ActionButton'

export function ActionBar({
  accountId,
  mailboxId,
  expanded,
  threadIds,
  ownEmail,
  body,
  opaqueSigned,
  inJunk,
}: {
  accountId: string
  mailboxId: string
  expanded: EmailHeader
  threadIds: string[]
  ownEmail: string
  body: EmailBody | null | 'loading'
  opaqueSigned: boolean
  inJunk: boolean
}) {
  const { openCompose, showSnackbar, setFilterSeed } = useUi()
  const setMessageDetailsOpen = useMailUi((s) => s.setMessageDetailsOpen)
  const canSend = useCanSend()
  const [snoozing, setSnoozing] = useState(false)
  const navigate = useNavigate()
  const canFilter = useCanFilter()
  const { open: openSettings } = useSettingsRoute()
  /*
   * Whether archive and delete have two meanings here at all. Not the thread length:
   * a conversation spans folders, so a four-message thread can still have a
   * single message *in this one*, and then "the conversation" and "this
   * message" are the same act. A caret offering the same thing twice is worse
   * than no caret.
   */
  const splitScope = threadIds.length > 1
  const backToList = () =>
    void navigate({ to: '/mail/$mailboxId', params: { mailboxId }, search: (prev) => prev })

  // Archive and delete default to the **one message** that is open, like
  // every other action in this toolbar; taking the whole conversation is a
  // deliberate second choice behind the caret (see SplitAction). Reaching
  // across the rest of a thread is the one action here that cannot be judged
  // from what the pane is showing.
  async function onArchive(thread = false) {
    const undo = await bulkArchive(accountId, thread ? threadIds : [expanded.id])
    backToList()
    // null means no Archive mailbox could be created. Staying silent here is
    // indistinguishable from success and leaves the message where it was.
    showSnackbar(
      undo
        ? { message: t('mail.archived'), actionLabel: t('mail.undo'), action: () => void undo() }
        : { message: t('mail.archiveFailed') },
    )
  }

  async function onDelete(thread = false) {
    const undo = await bulkDelete(accountId, thread ? threadIds : [expanded.id])
    backToList()
    showSnackbar(
      undo
        ? { message: t('mail.deleted'), actionLabel: t('mail.undo'), action: () => void undo() }
        : { message: t('mail.deleted') },
    )
  }

  const reply = (mode: 'reply' | 'replyAll' | 'forward') => {
    // A body still on its way is handed over as null on purpose: buildReply
    // turns that into a quote the composer fetches, rather than a quote of
    // nothing.
    const b = body === 'loading' ? null : body
    // An answer to an encrypted message starts out encrypted. It still quotes
    // the server's body, not the plaintext: turning encryption off must not
    // send the quote out in the clear.
    openCompose({
      ...buildReply(accountId, expanded, b, mode, ownEmail),
      // Unlike the keyboard shortcut, the pane can tell a signed .p7m from
      // an encrypted one once the CMS object has been read.
      ...(opaqueSigned ? { encrypt: undefined } : {}),
    })
  }

  // Your own unsent message: replying to it makes no sense, picking it back up
  // is the only thing to do with it.
  const isDraft = Boolean(expanded.keywords['$draft'])
  const flagged = Boolean(expanded.keywords['$flagged'])
  const markAsNotSpam = () => {
    void markNotSpam(accountId, expanded.id).then((undo) => {
      backToList()
      showSnackbar(
        undo
          ? {
              message: t('mail.movedToInbox'),
              actionLabel: t('mail.undo'),
              action: () => void undo(),
            }
          : { message: t('mail.notSpamFailed') },
      )
    })
  }

  const markUnread = () => {
    void markRead(accountId, expanded.id, false)
    backToList()
  }

  // The whole conversation, unlike archive: a thread half of which stays in the
  // inbox has not been put off. The label says so.
  const snoozeLabel = splitScope ? t('mail.snoozeThread') : t('mail.snooze')
  const startSnooze = () => setSnoozing(true)

  const startFilter = () => {
    const from = expanded.from[0]?.email
    if (!from) return
    setFilterSeed({ from })
    openSettings('mail', 'sieve')
  }

  const compactActions: OverflowAction[] = [
    ...(splitScope
      ? [
          {
            icon: 'archive' as const,
            label: t('mail.archiveThread'),
            onSelect: () => void onArchive(true),
          },
          {
            icon: 'trash' as const,
            label: t('mail.deleteThread'),
            onSelect: () => void onDelete(true),
            danger: true,
          },
        ]
      : []),
    {
      icon: 'flag',
      label: flagged ? t('mail.unflag') : t('mail.flag'),
      pressed: flagged,
      onSelect: () => void setFlagged(accountId, expanded.id, !flagged),
    },
    { icon: 'mailUnread', label: t('mail.markUnread'), onSelect: markUnread },
    ...(isDraft ? [] : [{ icon: 'snooze' as const, label: snoozeLabel, onSelect: startSnooze }]),
    ...(canFilter && expanded.from[0]?.email
      ? [{ icon: 'filter' as const, label: t('mail.filterLikeThis'), onSelect: startFilter }]
      : []),
    ...(!isDraft && canSend
      ? [
          {
            icon: 'replyAll' as const,
            label: t('mail.replyAll'),
            onSelect: () => reply('replyAll'),
          },
          { icon: 'forward' as const, label: t('mail.forward'), onSelect: () => reply('forward') },
        ]
      : []),
    { icon: 'info', label: t('mail.details'), onSelect: () => setMessageDetailsOpen(true) },
  ]

  return (
    <>
      {snoozing && (
        <SnoozeDialog
          accountId={accountId}
          ids={threadIds}
          onDone={backToList}
          onClose={() => setSnoozing(false)}
        />
      )}
      <div className="flex shrink-0 items-center gap-1 px-2 py-1.5 lg:hidden">
        <Tooltip label={t('mail.back')}>
          <Link
            to="/mail/$mailboxId"
            params={{ mailboxId }}
            replace
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md p-2 text-ink-muted transition-colors hover:bg-surface-2 lg:hidden"
            aria-label={t('mail.back')}
          >
            <Icon name="back" size={16} />
          </Link>
        </Tooltip>
        <span className="flex items-center rounded-control bg-surface-2/60 p-0.5">
          <ActionButton
            icon={inJunk ? 'inbox' : 'archive'}
            label={inJunk ? t('mail.notSpam') : t('mail.archive')}
            onClick={inJunk ? markAsNotSpam : () => void onArchive()}
          />
          <ActionButton icon="trash" label={t('mail.delete')} onClick={() => void onDelete()} />
          {isDraft ? (
            <ActionButton
              icon="compose"
              label={t('mail.editDraft')}
              disabled={body === 'loading'}
              onClick={() =>
                openCompose(buildDraftInit(expanded, body === 'loading' ? null : body))
              }
            />
          ) : (
            canSend && (
              <ActionButton icon="reply" label={t('mail.reply')} onClick={() => reply('reply')} />
            )
          )}
        </span>
        <span className="ml-auto">
          <OverflowMenu label={t('mail.moreActions')} actions={compactActions} />
        </span>
      </div>

      <div className="@container hidden shrink-0 items-center gap-1 overflow-x-auto px-2 py-1.5 lg:flex">
        <span className="flex shrink-0 items-center rounded-control bg-surface-2/60 p-0.5">
          {inJunk && (
            <ActionButton icon="inbox" label={t('mail.notSpam')} labelled onClick={markAsNotSpam} />
          )}
          {splitScope ? (
            <SplitAction
              icon="archive"
              label={t('mail.archive')}
              threadLabel={t('mail.archiveThread')}
              optionsLabel={t('mail.archiveOptions')}
              onMessage={() => void onArchive()}
              onThread={() => void onArchive(true)}
            />
          ) : (
            <ActionButton
              icon="archive"
              label={t('mail.archive')}
              labelled
              onClick={() => void onArchive()}
            />
          )}
          {splitScope ? (
            <SplitAction
              icon="trash"
              label={t('mail.delete')}
              threadLabel={t('mail.deleteThread')}
              optionsLabel={t('mail.deleteOptions')}
              onMessage={() => void onDelete()}
              onThread={() => void onDelete(true)}
            />
          ) : (
            <ActionButton
              icon="trash"
              label={t('mail.delete')}
              labelled
              onClick={() => void onDelete()}
            />
          )}
          {/*
           * Flag and mark-unread stay icon-only at every width: they are
           * toggles whose state the icon already carries (the flag fills), and
           * spelling both out is what tips the row into overflowing.
           */}
          <ActionButton
            icon="flag"
            label={flagged ? t('mail.unflag') : t('mail.flag')}
            active={flagged}
            onClick={() => void setFlagged(accountId, expanded.id, !flagged)}
          />
          <ActionButton icon="mailUnread" label={t('mail.markUnread')} onClick={markUnread} />
          {!isDraft && <ActionButton icon="snooze" label={snoozeLabel} onClick={startSnooze} />}
          {/* Turning "not this again" into a rule, from the message that
              prompted it. Icon-only like the two toggles above: it is a
              sentence long spelled out, and this row is already the thing
              that overflows first. */}
          {canFilter && expanded.from[0]?.email && (
            <ActionButton icon="filter" label={t('mail.filterLikeThis')} onClick={startFilter} />
          )}
        </span>
        {/*
         * Answering is gated on the server taking mail for delivery; picking
         * a draft back up is not, because that is an edit of a message that
         * already exists here and the composer gates its own Send anyway.
         * Rendered as nothing rather than an empty pill when neither applies.
         */}
        {(isDraft || canSend) && (
          <span className="flex shrink-0 items-center rounded-control bg-surface-2/60 p-0.5">
            {isDraft ? (
              // Disabled rather than silently doing nothing while the body is
              // still loading: opening the editor without it would drop the
              // text the draft already holds on the next autosave.
              <ActionButton
                icon="compose"
                label={t('mail.editDraft')}
                labelled
                disabled={body === 'loading'}
                onClick={() =>
                  openCompose(buildDraftInit(expanded, body === 'loading' ? null : body))
                }
              />
            ) : (
              <>
                <ActionButton
                  icon="reply"
                  label={t('mail.reply')}
                  labelled
                  onClick={() => reply('reply')}
                />
                <ActionButton
                  icon="replyAll"
                  label={t('mail.replyAll')}
                  labelled
                  onClick={() => reply('replyAll')}
                />
                <ActionButton
                  icon="forward"
                  label={t('mail.forward')}
                  labelled
                  onClick={() => reply('forward')}
                />
              </>
            )}
          </span>
        )}
        {/* On its own, pushed right: it opens a panel rather than acting on the
            message, and it is the one control here that never changes it. */}
        <span className="ml-auto flex items-center rounded-control bg-surface-2/60 p-0.5">
          <ActionButton
            icon="info"
            label={t('mail.details')}
            onClick={() => setMessageDetailsOpen(true)}
          />
        </span>
      </div>
    </>
  )
}

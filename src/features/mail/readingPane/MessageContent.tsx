import { lazy, Suspense, useMemo, useState } from 'react'
import { useUi } from '../../../app/store'
import {
  isCalendarFile,
  isMessageFile,
  type EmailBody,
  type EmailHeader,
} from '../../../domain/email'
import { hasRemoteContent, mailFrameDoc, textFrameDoc } from '../../../lib/htmlSanitize'
import {
  inlineParts,
  isInlineImageType,
  partCid,
  referencedCids,
  resolveCids,
} from '../../../lib/inlineImages'
import { pgpMachinery } from '../../../domain/pgp'
import { smimeMachinery } from '../../../domain/smime'
import { isSmimeKind } from '../secureMessage'
import { useImagePolicy } from '../../../lib/imagePolicy'
import { normalizeImageSender, setImageSender } from '../../../services/imageSenders'
import { useCanImportEvents } from '../hooks'
import { useImageSenders } from '../useImageSenders'
import { useInlineImageUrls } from '../inlineImageUrls'
import { UnsubscribeBar } from '../UnsubscribeBar'
import { t } from '../../../lib/i18n'
import { Tooltip } from '../../../ui/Tooltip'
import { Skeleton } from '../../../ui/Skeleton'
import { Icon } from '../../../ui/Icon'
import {
  base64,
  downloadAttachment,
  openAttachment,
  openOpened,
} from '../../../services/attachments'
import type { SecureState } from '../secureMessage'
import { useFrameTheme } from './useFrameTheme'

const ImportEventsDialog = lazy(() =>
  import('../../calendar/ImportEventsDialog').then((m) => ({ default: m.ImportEventsDialog })),
)
// Lazy, since it renders a MessageContent itself.
const MessageFileDialog = lazy(() =>
  import('../MessageFileDialog').then((m) => ({ default: m.MessageFileDialog })),
)

export function MessageContent({
  accountId,
  expanded,
  body,
  secure,
  encryptedMail,
  inJunk,
  mailboxesKnown,
}: {
  accountId: string
  expanded: EmailHeader
  body: EmailBody | null | 'loading'
  secure: SecureState
  encryptedMail: boolean
  inJunk: boolean
  mailboxesKnown: boolean
}) {
  const showSnackbar = useUi((s) => s.showSnackbar)
  const [messageFile, setMessageFile] = useState<string | null>(null)
  const [eventFile, setEventFile] = useState<string | null>(null)
  const canImportEvents = useCanImportEvents()
  const secureView = secure.view
  const opened =
    secureView !== 'pending' && secureView?.state === 'open' ? secureView.content : null
  const shown: EmailBody | null | 'loading' =
    body === 'loading' || body === null
      ? body
      : opened
        ? { ...body, html: opened.html, text: opened.text, attachments: [] }
        : encryptedMail && secureView === 'pending'
          ? 'loading'
          : body
  // Pictures inside an encrypted message are part of it, already in memory.
  const openedUrls = useMemo(
    () =>
      opened
        ? Object.fromEntries(
            opened.attachments
              .filter((a) => a.cid && isInlineImageType(a.type))
              .map((a) => [a.cid!, `data:${a.type};base64,${base64(a.data)}`]),
          )
        : null,
    [opened],
  )
  // The one-time release stays separate from persistent sender permission.
  const [release, setRelease] = useState({ accountId, id: expanded.id, allowed: false })
  const sameMessage = release.accountId === accountId && release.id === expanded.id
  const released = sameMessage && release.allowed
  if (!sameMessage) setRelease({ accountId, id: expanded.id, allowed: false })
  // Junk keeps blocking even when the account is set to always load: a message
  // the server already thinks is spam is the last one to hand a confirmed
  // address to. Only an explicit per-message release opens it.
  const policy = useImagePolicy()
  const allowedSenders = useImageSenders(accountId)
  // Multiple From addresses are ambiguous; never silently trust the first.
  const imageSender =
    expanded.from.length === 1 ? normalizeImageSender(expanded.from[0]!.email) : ''
  // Both queries decide whether a request may leave the machine, so neither
  // "still loading" answer may count as a permission.
  const imagesKnown = mailboxesKnown && allowedSenders !== undefined
  const allowRemote =
    released ||
    (imagesKnown &&
      !inJunk &&
      // A remote picture in an encrypted message tells its sender the moment
      // it was decrypted and read; like Junk, only a per-message release.
      !encryptedMail &&
      (policy === 'always' || Boolean(imageSender && allowedSenders.includes(imageSender))))
  const [savingSender, setSavingSender] = useState(false)
  const frameTheme = useFrameTheme()
  const isHtmlMail = shown !== 'loading' && shown !== null && Boolean(shown.html)
  /*
   * An HTML body whose image permission has not been read yet keeps the
   * skeleton up. Rendering it blocked and replacing the document once the
   * permission lands is a second navigation of the same frame for the same
   * message — a race whose loser is the document the user ends up looking at.
   * Plain text never asks the network for anything, so it does not wait.
   */
  const fetchedUrls = useInlineImageUrls(accountId, shown)
  const inlineUrls = openedUrls ?? fetchedUrls
  /*
   * Inline pictures (`cid:`) are fetched before the frame is drawn, for the
   * same reason: drawing it once without them and again with them is a
   * second navigation of the frame for the same message.
   */
  const framePending =
    shown !== 'loading' && Boolean(shown?.html) && (!imagesKnown || inlineUrls === null)
  const doc =
    shown !== 'loading' && shown && !framePending
      ? shown.html
        ? mailFrameDoc(resolveCids(shown.html, inlineUrls ?? {}), allowRemote)
        : textFrameDoc(shown.text ?? '', frameTheme)
      : null
  // A picture drawn in the body is not also offered as a file below it.
  const shownInline = shown !== 'loading' && shown ? inlineParts(shown) : null
  /*
   * The PGP parts themselves (version, ciphertext, signature) are left out
   * while the band speaks for them. Only where mel cannot open the message at
   * all — it is for someone else's key, or could not be fetched — do they
   * stay, so the file can still be taken to a program that can.
   */
  const machinery =
    secure.kind &&
    body !== 'loading' &&
    body &&
    secureView !== null &&
    !(
      secureView !== 'pending' &&
      (secureView?.state === 'undecryptable' || secureView?.state === 'unavailable')
    )
      ? isSmimeKind(secure.kind)
        ? smimeMachinery(body, secure.kind)
        : pgpMachinery(body, secure.kind)
      : null
  const listedAttachments =
    shown !== 'loading' && shown
      ? shown.attachments.filter((a) => !shownInline?.has(partCid(a) ?? '') && !machinery?.has(a))
      : []
  const drawnCids = opened?.html ? referencedCids(opened.html) : null
  const openedFiles = opened
    ? opened.attachments.filter((a) => !(a.cid && openedUrls?.[a.cid] && drawnCids?.has(a.cid)))
    : []
  const blocked =
    !allowRemote && !framePending && shown !== 'loading' && shown?.html
      ? hasRemoteContent(shown.html)
      : false
  return (
    <>
      {/* A floor under the open message: a long conversation is a stack of
            folded rows, and without one they would squeeze the body it belongs
            to down to nothing instead of letting the column scroll. */}
      <div className="min-h-96 flex-1 border-t border-line">
        {(shown === 'loading' || framePending) && (
          <div className="animate-fade space-y-3 p-5">
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-3/5" />
          </div>
        )}
        {body === null && (
          <div className="flex h-full items-center justify-center text-sm text-danger">
            {t('mail.loadError')}
          </div>
        )}
        {/* Above the blocked-images notice: unsubscribing is about the
              message as a whole, not about how it renders. */}
        {body !== 'loading' && body?.unsubscribe && (
          <UnsubscribeBar unsubscribe={body.unsubscribe} />
        )}
        {blocked && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-xs text-ink-muted">
            <Icon name="offline" size={13} className="shrink-0" />
            {/* A real basis, not flex-1's zero: with zero the buttons kept
                  their width and squeezed the text to a word per line
                  instead of wrapping below it. */}
            <span className="min-w-0 flex-[1_1_12rem]" title={t('mail.imagesBlockedWhy')}>
              {t('mail.imagesBlocked')}
            </span>
            {/* The actions wrap as one group: on their own, the second one
                  dropped to a line by itself with its divider dangling. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <button
                type="button"
                onClick={() => setRelease({ accountId, id: expanded.id, allowed: true })}
                className="shrink-0 font-medium text-accent hover:underline"
              >
                {t('mail.loadImages')}
              </button>
              {!inJunk && imageSender && (
                <button
                  type="button"
                  disabled={savingSender}
                  title={imageSender}
                  onClick={async () => {
                    setSavingSender(true)
                    try {
                      await setImageSender(accountId, imageSender, true)
                    } catch {
                      showSnackbar({ message: t('mail.imageSenderFailed') })
                    } finally {
                      setSavingSender(false)
                    }
                  }}
                  className="text-left font-medium text-accent hover:underline disabled:opacity-50"
                >
                  {t('mail.alwaysLoadImages')}
                </button>
              )}
            </div>
          </div>
        )}
        {doc && (
          <iframe
            // Keyed on the permission as well as the message: a frame that
            // has to change its Content-Security-Policy is replaced rather
            // than re-pointed, so the new document cannot lose a race with
            // the one it supersedes.
            key={`${expanded.id}:${String(allowRemote)}`}
            title={t('mail.messageFrame')}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            srcDoc={doc}
            className={`h-full w-full border-0 ${isHtmlMail ? 'bg-white' : 'bg-surface'}`}
          />
        )}
      </div>
      {listedAttachments.length > 0 && (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          {listedAttachments.map((a, i) =>
            a.blobId ? (
              <span
                key={i}
                className="flex items-center overflow-hidden rounded-full bg-surface-2 text-xs transition-shadow hover:shadow-raised"
              >
                {/* No aria-label: the file name is the button's own text, and
                    a label would replace it with the generic verb. */}
                <Tooltip label={t('mail.openAttachment')}>
                  <button
                    type="button"
                    onClick={() =>
                      isMessageFile(a)
                        ? setMessageFile(a.blobId)
                        : canImportEvents && isCalendarFile(a)
                          ? setEventFile(a.blobId)
                          : void openAttachment(
                              accountId,
                              a.blobId!,
                              a.type,
                              a.name ?? 'attachment',
                            )
                    }
                    className="flex items-center gap-1.5 py-1.5 pr-1.5 pl-3 transition-colors hover:text-accent"
                  >
                    <Icon name="paperclip" size={11} />
                    {a.name ?? (isMessageFile(a) ? t('eml.title') : 'attachment')}
                    <span className="text-ink-muted">
                      ({Math.max(1, Math.round(a.size / 1024))} KB)
                    </span>
                  </button>
                </Tooltip>
                <Tooltip label={t('mail.downloadAttachment')}>
                  <button
                    type="button"
                    aria-label={t('mail.downloadAttachment')}
                    onClick={() =>
                      void downloadAttachment(accountId, a.blobId!, a.type, a.name ?? 'attachment')
                    }
                    className="border-l border-line px-2 py-1 text-ink-muted hover:text-accent"
                  >
                    <Icon name="download" size={12} />
                  </button>
                </Tooltip>
              </span>
            ) : null,
          )}
        </footer>
      )}
      {eventFile && (
        <Suspense fallback={null}>
          <ImportEventsDialog
            accountId={accountId}
            source={eventFile}
            onClose={() => setEventFile(null)}
          />
        </Suspense>
      )}
      {messageFile && (
        <Suspense fallback={null}>
          <MessageFileDialog
            accountId={accountId}
            source={messageFile}
            onClose={() => setMessageFile(null)}
          />
        </Suspense>
      )}
      {openedFiles.length > 0 && (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          {openedFiles.map((a, i) => (
            <span
              key={i}
              className="flex items-center overflow-hidden rounded-full bg-surface-2 text-xs transition-shadow hover:shadow-raised"
            >
              <Tooltip label={t('mail.openAttachment')}>
                <button
                  type="button"
                  onClick={() => openOpened(a, false)}
                  className="flex items-center gap-1.5 py-1.5 pr-1.5 pl-3 transition-colors hover:text-accent"
                >
                  <Icon name="lock" size={11} />
                  {a.name}
                  <span className="text-ink-muted">
                    ({Math.max(1, Math.round(a.data.length / 1024))} KB)
                  </span>
                </button>
              </Tooltip>
              <Tooltip label={t('mail.downloadAttachment')}>
                <button
                  type="button"
                  aria-label={t('mail.downloadAttachment')}
                  onClick={() => openOpened(a, true)}
                  className="border-l border-line px-2 py-1 text-ink-muted hover:text-accent"
                >
                  <Icon name="download" size={12} />
                </button>
              </Tooltip>
            </span>
          ))}
        </footer>
      )}
    </>
  )
}

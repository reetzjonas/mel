import type { CalendarEvent, ParticipationStatus } from '../domain/calendar'
import type { Contact } from '../domain/contact'
import type { OutgoingEmail } from '../domain/identity'
import { ProviderError, type ProviderConnection } from '../providers/types'
import type { SyncedField } from '../services/settings'
import { db } from '../storage/db'
import { openEnvelope, sealPlain } from '../storage/envelope'
import { connectionFor } from './connections'
import { syncAccount } from './engine'
import { forgetUnsavedText } from './notes'
import { calendarHandlers } from './outboxHandlers/calendar'
import { contactHandlers } from './outboxHandlers/contacts'
import { mailHandlers } from './outboxHandlers/mail'
import { noteHandlers } from './outboxHandlers/notes'
import { settingsHandlers } from './outboxHandlers/settings'
import { letServerWin } from './pending'

/** What happened to something new while its create was already on its way. */
type LateChange = 'edited' | 'deleted'

export type OutboxAction =
  | { kind: 'email.update'; updates: Record<string, Record<string, unknown>> }
  | { kind: 'email.destroy'; ids: string[] }
  | {
      kind: 'email.send'
      mail: OutgoingEmail
      mailboxIds: { drafts: string; sent: string }
      /**
       * The saved draft this message was written in, destroyed once it has
       * gone out — not before: the draft's own parts may be what the message
       * attaches, and an undone send should leave the draft where it was.
       */
      draftId?: string
      /** ISO date the server is to hold the message until. */
      sendAt?: string
    }
  | {
      /**
       * A message mel wrote itself (OpenPGP, issue #63): finished and, when
       * encrypted, already ciphertext — so neither the plaintext nor the
       * unlocked key has to wait in the queue for it.
       */
      kind: 'email.sendRaw'
      raw: string
      identityId: string
      envelope: { mailFrom: string; rcptTo: string[] }
      mailboxIds: { drafts: string; sent: string }
      draftId?: string
      /** Staged attachments the message was built from, dropped once it is out. */
      localKeys: string[]
      sendAt?: string
    }
  | { kind: 'contact.create'; contact: Contact; tempId: string; late?: LateChange }
  | { kind: 'contact.update'; contact: Contact }
  | { kind: 'contact.destroy'; ids: string[] }
  | { kind: 'event.create'; event: CalendarEvent; tempId: string; late?: LateChange }
  | { kind: 'event.update'; event: CalendarEvent }
  | { kind: 'event.destroy'; ids: string[] }
  | {
      kind: 'event.rsvp'
      eventId: string
      participantId: string
      status: ParticipationStatus
    }
  /**
   * Write a note's file, creating its folder the first time.
   *
   * Carries the id, not the note: see `services/notes.ts` for why an editor
   * that saves on every pause must not queue a snapshot per pause.
   */
  | { kind: 'note.save'; noteId: string }
  | { kind: 'note.destroy'; folderId: string }
  /**
   * Push the given fields to `.mel/settings.json`.
   *
   * Carries which fields, not their values — see `services/settings.ts`:
   * the outbox re-reads fresh local state (via `collectLocalSettings`) when
   * it finally runs, the same reason `note.save` carries an id rather than
   * a snapshot. Scoped to specific fields, not "everything", so this push
   * only overwrites what this device actually changed — a field a *different*
   * device changed concurrently is read-merge-written through untouched
   * rather than stomped by whatever this device's local copy of it happens
   * to be.
   */
  | { kind: 'settings.save'; fields: SyncedField[] }

/**
 * Actions that can be replayed without duplicating anything: they set a value
 * rather than adding one, so running them twice lands in the same place.
 * Creates and sends are missing on purpose — replaying those risks a second
 * message or a duplicate contact.
 */
const REPLAYABLE = new Set([
  'email.update',
  'email.destroy',
  'contact.update',
  'contact.destroy',
  'event.update',
  'event.destroy',
  'event.rsvp',
  // Both find their target before writing it — the note's folder by name, the
  // file by the folder it is in — so a second run lands in the same place.
  'note.save',
  'note.destroy',
  // Read-merge-write against whatever is already there; see settingsWriter.ts.
  'settings.save',
])

const BASE_BACKOFF_MS = 5_000
const MAX_BACKOFF_MS = 5 * 60_000

export async function enqueue(
  accountId: string,
  action: OutboxAction,
  opts?: { delayMs?: number },
): Promise<number> {
  const seq = await db.outbox.add({
    accountId,
    kind: action.kind,
    status: 'pending',
    attempts: 0,
    notBefore: Date.now() + (opts?.delayMs ?? 0),
    payload: sealPlain(action),
  })
  scheduleFlush(accountId, opts?.delayMs ?? 0)
  return seq
}

/**
 * Have a queued create carry a later edit, or drop it for something deleted
 * again (`null`).
 *
 * The server does not know a `local-` id, so neither can be an action of its
 * own yet. A create already on its way has sent the old version; the change is
 * left on it for the handler to pass on once it knows the real id.
 */
export function amendCreate(
  accountId: string,
  tempId: string,
  change: { contact: Contact } | { event: CalendarEvent } | null,
): Promise<void> {
  return db.transaction('rw', db.outbox, async () => {
    const rows = await db.outbox.where('accountId').equals(accountId).toArray()
    for (const row of rows) {
      if (row.kind !== 'contact.create' && row.kind !== 'event.create') continue
      const action = openEnvelope(row.payload) as ActionByKind['contact.create' | 'event.create']
      if (action.tempId !== tempId) continue
      const inflight = row.status === 'inflight'
      if (!change && !inflight) await db.outbox.delete(row.seq!)
      else {
        const late: LateChange | undefined = change ? 'edited' : 'deleted'
        const amended = { ...action, ...change, ...(inflight ? { late } : {}) }
        await db.outbox.update(row.seq!, { payload: sealPlain(amended) })
      }
    }
  })
}

/**
 * Run an action now instead of queueing it, for the few whose refusal has to
 * reach the person who asked while they are still there. Throws what the
 * server said; nothing is retried.
 */
export async function performNow(accountId: string, action: OutboxAction): Promise<void> {
  await execute(accountId, action)
  void syncAccount(accountId).catch(() => {})
}

/** Cancel a queued action (undo-send during its delay window). */
export async function cancel(seq: number): Promise<boolean> {
  const row = await db.outbox.get(seq)
  if (!row || row.status === 'inflight') return false
  await db.outbox.delete(seq)
  return true
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

function scheduleFlush(accountId: string, delayMs: number) {
  const existing = timers.get(accountId)
  if (existing) clearTimeout(existing)
  timers.set(
    accountId,
    setTimeout(() => {
      timers.delete(accountId)
      void flush(accountId)
    }, delayMs + 10),
  )
}

/** The run in progress per account, so a second caller can wait for it. */
const flushing = new Map<string, Promise<void>>()

/**
 * Put actions left `inflight` by a dead run back in the queue.
 *
 * An action is marked inflight while it executes. Close or reload the tab at
 * that moment and nothing ever resets it: flush only picks up `pending`, so the
 * row is stranded — never retried, never failed, silent — while the optimistic
 * local change gets reverted by the next sync. That is a move that appears to
 * work and then undoes itself.
 *
 * Reaching here means we hold the outbox lock and none of our own executes are
 * running, so anything still inflight belongs to a run that is gone.
 */
async function recoverStranded(accountId: string): Promise<void> {
  const rows = await db.outbox.where('accountId').equals(accountId).toArray()
  for (const row of rows) {
    if (row.status !== 'inflight') continue
    if (REPLAYABLE.has(row.kind)) {
      await db.outbox.update(row.seq!, { status: 'pending', notBefore: 0 })
    } else {
      console.warn(
        `[mel] outbox action "${row.kind}" was interrupted mid-flight and cannot be` +
          ' replayed without risking a duplicate, so it is marked failed.',
      )
      await db.outbox.update(row.seq!, {
        status: 'failed',
        reason: 'interrupted',
        failedAt: Date.now(),
      })
    }
  }
}

/**
 * Replay pending actions in order. Transient failures back off; permanent ones are marked failed.
 *
 * Resolves once everything pending at the time of the call has been tried. A
 * call that finds a run in progress waits for it and then looks again: that
 * run may already have passed the action the caller just queued, and
 * returning at once used to let `await flush()` resolve before the work it
 * asked for had happened.
 */
export function flush(accountId: string): Promise<void> {
  if (!navigator.onLine) return Promise.resolve()
  const running = flushing.get(accountId)
  if (running) return running.then(() => flush(accountId))
  const run = drain(accountId).finally(() => flushing.delete(accountId))
  flushing.set(accountId, run)
  return run
}

async function drain(accountId: string): Promise<void> {
  await navigator.locks.request(`mel-outbox-${accountId}`, async () => {
    await recoverStranded(accountId)
    for (;;) {
      const now = Date.now()
      // toArray (query path) instead of .filter().first() — cursor reads
      // would bypass the crypto middleware's decryption.
      const rows = await db.outbox.where('accountId').equals(accountId).toArray()
      const row = rows
        .filter((r) => r.status === 'pending' && r.notBefore <= now)
        .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))[0]
      if (!row) break
      await db.outbox.update(row.seq!, { status: 'inflight' })
      // Read again once claimed: until then an edit may still have changed it.
      const latest = async () =>
        openEnvelope((await db.outbox.get(row.seq!))!.payload) as OutboxAction
      try {
        await execute(accountId, await latest(), latest)
        await db.outbox.delete(row.seq!)
      } catch (e) {
        const transient = e instanceof ProviderError ? e.transient : !isPermanent(e)
        if (transient) {
          const attempts = row.attempts + 1
          const backoff = Math.min(BASE_BACKOFF_MS * 2 ** attempts, MAX_BACKOFF_MS)
          await db.outbox.update(row.seq!, {
            status: 'pending',
            attempts,
            notBefore: Date.now() + backoff,
            // Recorded while it is still retrying too: an action that keeps
            // backing off is the other way to be stuck, and the queue view
            // has nothing else to explain it with.
            reason: reasonOf(e),
          })
          scheduleFlush(accountId, backoff)
          break // keep ordering: don't run later actions past a stuck one
        }
        // A permanently failed action never reaches the server, while the
        // optimistic local change already happened — so the next sync quietly
        // undoes what the user asked for. Say so loudly enough to diagnose:
        // the count surfaces in the sync bar, the reason here. Something new
        // stays: the server has no version of it to go back to.
        const action = openEnvelope(row.payload) as OutboxAction
        if (action.kind !== 'contact.create' && action.kind !== 'event.create')
          await letServerWin(accountId, action)
        console.warn(`[mel] outbox action "${row.kind}" failed permanently and was dropped:`, e)
        await db.outbox.update(row.seq!, {
          status: 'failed',
          reason: reasonOf(e),
          failedAt: Date.now(),
        })
      }
    }
  })
  // Reconcile local optimistic state with the server's view.
  void syncAccount(accountId).catch(() => {})
}

function isPermanent(e: unknown): boolean {
  return Boolean((e as { permanent?: boolean } | null)?.permanent)
}

/**
 * How a failure is recorded on the row: a token, never a sentence.
 *
 * The reason is stored in a plain column (the encrypted payload holds the
 * action), so it has to stay a classification — a server's `description` can
 * quote what was submitted. Everything thrown from `execute` carries a
 * `reason` for exactly that purpose; the readable error keeps going to the
 * console.
 */
function reasonOf(e: unknown): string {
  const tagged = (e as { reason?: string } | null)?.reason
  if (tagged) return tagged
  if (e instanceof ProviderError) return e.status ? `${e.kind} ${e.status}` : e.kind
  return 'error'
}

/** An error carrying the failure's own type as its reason token. */
function failureError(failure: {
  type: string
  description?: string | null
  permanent: boolean
}): Error {
  const err = new Error(failure.description ?? failure.type)
  return Object.assign(err, { permanent: failure.permanent, reason: failure.type })
}

/** Our own refusals, which never reach the server at all. */
function localError(message: string, reason: string): Error {
  return Object.assign(new Error(message), { permanent: true, reason })
}

/**
 * Put a failed action back in the queue, as if it had just been enqueued.
 *
 * Kept deliberately blunt: attempts go back to zero and the backoff is
 * dropped, because a retry is a person saying "the thing that was in the way
 * is gone now" — a server that was refusing at attempt six does not deserve
 * six more seconds of waiting once the mailbox it was missing exists.
 */
export async function retryAction(seq: number): Promise<void> {
  const row = await db.outbox.get(seq)
  if (!row || row.status === 'inflight') return
  await db.outbox.update(seq, {
    status: 'pending',
    attempts: 0,
    notBefore: 0,
    reason: undefined,
    failedAt: undefined,
  })
  scheduleFlush(row.accountId, 0)
}

/**
 * Throw a queued action away.
 *
 * Discarding means "never mind, the server's version wins". The sync started
 * here makes that true, by asking for the rows the action had changed: the
 * server would not report them by itself, as nothing changed there.
 */
export async function discardAction(seq: number): Promise<void> {
  const row = await db.outbox.get(seq)
  if (!row || row.status === 'inflight') return
  // Sealed on a locked account, where the entry can still be thrown away.
  const action = row.payload.plain as OutboxAction | undefined
  if (action) await letServerWin(row.accountId, action)
  await db.outbox.delete(seq)
  if (action?.kind === 'note.save') await forgetUnsavedText(row.accountId, action.noteId)
  void syncAccount(row.accountId).catch(() => {})
}

/**
 * The provider an action needs, or a refusal naming what is missing.
 *
 * Each handler asks for its own. There used to be a guard on `conn.mail` ahead of
 * dispatch, which meant a server offering contacts but no mail failed
 * every contact write as "noProvider" while the contacts provider sat right
 * there — and the queue view could only say that something was missing, not
 * that it was the wrong something.
 */
function need<T>(provider: T | null, what: string): T {
  if (!provider) throw localError(`no ${what} provider`, 'noProvider')
  return provider
}

type ActionByKind = { [A in OutboxAction as A['kind']]: A }
const helpers = { need, failureError, localError, throwIfAllPermanent, enqueue }
type HandlerContext<A> = {
  accountId: string
  conn: ProviderConnection
  /** The action as it stands in the queue now; see amendCreate. */
  latest: () => Promise<A>
} & typeof helpers

export type Handlers = {
  [K in keyof ActionByKind]: (
    ctx: HandlerContext<ActionByKind[K]>,
    action: ActionByKind[K],
  ) => Promise<void>
}

const handlers: Handlers = {
  ...mailHandlers,
  ...contactHandlers,
  ...calendarHandlers,
  ...noteHandlers,
  ...settingsHandlers,
}

async function execute<K extends keyof ActionByKind>(
  accountId: string,
  action: ActionByKind[K] & { kind: K },
  latest: () => Promise<OutboxAction> = () => Promise.resolve(action),
): Promise<void> {
  const conn = await connectionFor(accountId)
  const kind: K = action.kind
  const ctx = { accountId, conn, latest: latest as () => Promise<ActionByKind[K]>, ...helpers }
  await handlers[kind](ctx, action)
}

function throwIfAllPermanent(failed: Record<string, { type: string; permanent: boolean }>) {
  const entries = Object.values(failed)
  if (!entries.length) return
  // The set-error types are tokens already, so they double as the reason.
  const types = [...new Set(entries.map((f) => f.type))].join(', ')
  throw Object.assign(new Error(types), {
    permanent: entries.every((f) => f.permanent),
    reason: types,
  })
}

export function useOutboxAutoFlush() {
  // Called once from the app shell: replay when we come back online.
  window.addEventListener('online', () => {
    void db.accounts
      .toCollection()
      .primaryKeys()
      .then((ids) => {
        for (const id of ids) void flush(String(id))
      })
  })
}

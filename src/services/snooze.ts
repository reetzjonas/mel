import { snoozedUntil } from '../domain/snooze'
import { mailboxDateRange } from '../storage/emailRow'
import { openEnvelope } from '../storage/envelope'
import { db } from '../storage/db'
import { roleMailboxId } from '../storage/mailboxes'
import { bulkMove, ensureRoleMailbox, patchEmails } from './mailActions'

/** Hides messages until `until`; returns an undo, or null when there is no folder for them. */
export async function snooze(accountId: string, emailIds: string[], until: Date) {
  if (!emailIds.length) return null
  const folder = await ensureRoleMailbox(accountId, 'snoozed', 'Snoozed')
  return folder ? bulkMove(accountId, emailIds, folder, until.getTime()) : null
}

/** Puts snoozed messages back at the top of the inbox before their time. */
export async function unsnooze(accountId: string, emailIds: string[]) {
  const inbox = await roleMailboxId(accountId, 'inbox')
  return inbox ? bulkMove(accountId, emailIds, inbox, Date.now()) : null
}

/**
 * Brings back every message whose time has come, as unread, and says when the
 * next one is due (null for none).
 *
 * No server does this for us, so it happens while mel runs, or as soon as it
 * next does. Every device may do it: they all write the same thing. Call it
 * after a sync: a message another device has dealt with is not to come back.
 */
export async function wakeSnoozed(accountId: string, now = Date.now()): Promise<number | null> {
  const folder = await roleMailboxId(accountId, 'snoozed')
  const inbox = await roleMailboxId(accountId, 'inbox')
  if (!folder || !inbox) return null
  const rows = await db.emails
    .where('mailboxDates')
    .between(...mailboxDateRange(folder))
    .toArray()
  const due: string[] = []
  let next: number | null = null
  for (const row of rows) {
    if (row.accountId !== accountId) continue
    // Without a time it was put there by hand, and stays like in any folder.
    const until = snoozedUntil(openEnvelope(row.payload).keywords)
    if (until === null) continue
    if (until <= now) due.push(row.id)
    else next = Math.min(next ?? until, until)
  }
  const back = { mailboxIds: { [inbox]: true }, 'keywords/$seen': null }
  if (due.length) await patchEmails(accountId, Object.fromEntries(due.map((id) => [id, back])))
  return next
}

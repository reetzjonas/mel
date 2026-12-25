# Snooze

Issue #123. JMAP has no snooze. mel builds one from a folder with the role
`snoozed` (created on first use, like Archive) and a keyword that carries the
time in its name: `mel-snoozed-until-<epoch seconds>` (`domain/snooze.ts`).
Both live on the server, so every mel sees the same state, and another client
simply sees a folder.

## Who wakes it

mel does (`wakeSnoozed()` in `services/snooze.ts`), from the scheduler's tick,
after the sync and before the notification check. **With no mel running, nothing
happens until the next start**; Sieve only acts on delivery, and Stalwart has no
timer to offer. The band on a snoozed message says so.

- **After the sync, not before**: a message another device has already brought
  back, or moved on, must not be judged by a stale copy.
- **The tick needs a timer of its own.** While the server pushes, nothing polls,
  so the scheduler arms one for the next message due (`scheduleWake`), capped at
  what `setTimeout` can hold.
- **Several devices may wake the same message.** They all write the same patch.
- A message dragged into the folder has no time and just stays there.

## Where it comes back

`receivedAt` cannot be changed, so a message snoozed for a week would return to
its old place, a week down the list. The keyword therefore **stays** after waking
and `listedAt()` files the message under it. It feeds the derived `receivedAt`
and `mailboxDates` columns (`storage/emailRow.ts`), the date groups and the row's
date. In Snoozed itself the same rule shows when each message is due, under
"Upcoming".

Consequences worth knowing:

- `EmailRow.receivedAt` can lie in the future. `inboxUnreadSince` stops at now,
  or every tick would announce what is still snoozed. In return, a message that
  comes back is announced like new mail, with no code of its own.
- The reading pane orders a conversation by the real `receivedAt`: that is the
  order it was written in.
- Other clients, and search, still show the original date.
- **Moving a message drops a time still ahead** (`bulkMove`), and undo restores
  it. Otherwise an archived message would sit on top of Archive, dated next week.

In the reading pane, snooze takes the whole conversation (its messages in this
folder), unlike archive: a thread half of which stays in the inbox has not been
put off.

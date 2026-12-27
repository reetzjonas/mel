# The outbox queue is visible and manageable

Settings → "Queued changes" (`features/settings/OutboxQueue.tsx`) lists what is
waiting, what is retrying and what was given up on, each with **Retry** and
**Discard**. Before this, a failed action was a number in the sync bar and a
line in the browser console: the change never reached the server, the next sync
undid it locally, and there was nothing to click.

- **The failure reason is persisted as a token, never a sentence**
  (`OutboxRow.reason`, e.g. `notFound`, `forbidden`, `protocol 400`). That
  column sits _outside_ the encrypted payload, so it must stay a
  classification — a server's `description` can quote what was submitted.
  Everything thrown inside `execute()` therefore carries a `reason`
  (`failureError()`/`localError()`), and the readable error keeps going to the
  console. A **pending** row records it too: an action that keeps backing off
  is the other way to be stuck, and the list would otherwise look idle while
  nothing gets through.
- **What the entry says it does comes from the action, not the method name.**
  `describeAction()` (`features/settings/queue.ts`, pure and tested) reads the
  patch: `email.update` is used for moving, flagging _and_ marking read, so
  "Move messages · 12" is the only version of that line anyone can act on. The
  description is built from the payload, which is the encrypted half of the
  row — it exists in the app, never in a column. A sealed payload (locked
  account) falls back to the raw `kind`, so the entry stays manageable.
- **Retry drops the backoff and the attempt count**: a person clicking retry is
  saying the obstacle is gone, and making them wait out the backoff of the
  attempt that failed answers a different question.
- **Discard asks first**, and the change is then gone: the sync that follows
  asks for the rows it had touched and puts the server's version back, which is
  the point. It has to ask by id. `/changes` never reports a row that only
  changed here, so for a long time a discarded edit simply stayed on screen.
- **Neither touches an `inflight` row.** The flush owns it — retrying would run
  it twice and deleting it would lose the outcome of a call already on its way.

## A sync keeps off what is still queued (`sync/pending.ts`)

An edit is on screen at once and on the server later, much later if the server
is refusing or the device is offline. A sync in between used to write the
server's older version over it: deleted contacts came back, moved events jumped
(issue #152).

- **Rows with a pending or inflight action are skipped**, puts and deletes both.
  The queue is read before the page is asked for _and_ in the transaction that
  writes it: an action that goes out in between is gone from the second reading
  while the page still shows the row from before it.
- **What was skipped is noted and fetched by id later.** The cursor moves past
  it, so no later delta brings it. The ids sit in `db.syncState` under
  `<collection>/refetch`, and the same list takes the rows of actions that were
  discarded or given up on.
- **A failed action holds nothing back**: the server's version returns, and
  Retry still has the whole change in its payload. Two exceptions. A failed
  _create_ stays, as the server has no version of it. A note's save queues only
  the note's id, so its text exists in the row alone and is kept until the save
  is through or discarded.
- **A full fetch no longer empties the table first.** It took cards and events
  made offline along with it. The prune afterwards does the same job and
  respects the queue.

- **Something new has no id the server knows**, so an edit or a delete before
  it is sent cannot be an action of its own. `amendCreate` puts it into the
  queued create instead: the edit replaces what will be sent, a delete removes
  the action. If the create is on its way at that moment, the change is left on
  it as `late` and passed on under the real id afterwards.

Pushes do not show the problem while an action is merely slow, because a tick
flushes the queue before it syncs. The e2e test answers the delete with a 503
instead, which leaves the action waiting for its next try.

Two things learned while testing this:

- The unit test for the inflight case needs **its own accountId**: `retryAction`
  schedules a flush, and a flush reaching that row recovers it as stranded
  (correctly — that is what `recoverStranded` is for) and completes it out from
  under the assertions.
- In e2e, **wait for the sync bar to report the failure before navigating to
  settings**. Going straight there reloads the app mid-flush, which strands the
  row and leaves it to the recovery path; the entry then appears whenever that
  gets round to it. The bar only exists on `/mail`, so the final "it is clean
  again" assertion has to go back there.

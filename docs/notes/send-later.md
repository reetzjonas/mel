# Send later

Issue #122. The clock in the composer's footer picks a time; the server holds
the message until then and sends it with mel closed. JMAP does this with the
SMTP FUTURERELEASE extension (RFC 4865): the submission's envelope carries
`mailFrom.parameters.HOLDUNTIL`.

- **Gate:** `AccountCapabilities.maxSendDelay`, which needs both `FUTURERELEASE`
  in `submissionExtensions` and a `maxDelayedSend` above zero.
- **Stalwart 1.2.4 advertises 30 days and holds 7.** The SMTP side refuses the
  rest with `forbiddenMailFrom` ("Requested release time exceeds maximum").
  The picker can only go by the advertised number.
- **So it does not go through the outbox.** `performNow()` runs the same
  `email.send` action at once, and a refusal shows in the composer with the
  message still in it. Queued, it would surface as a failed action the user
  finds days later. The price is that scheduling needs a connection.
- **The envelope is spelled out**, Bcc included. Stalwart still strips the Bcc
  header from what it delivers.
- **`sentAt` is the chosen time**, also inside an encrypted message, so
  recipients do not see a mail dated two days ago.

## Where a waiting message is

In Sent, from the moment it is scheduled: nothing on the server would move it
there later. `recentSubmissions()` already reads its submission back
(`undoStatus: pending`, `sendAt` ahead, see `isScheduled()`), which puts a
clock on the list row and a band with **Cancel sending** in the reading pane
(`ScheduledNotice.tsx`). Cancelling sets `undoStatus: canceled` and moves the
message to Drafts in the same request. When it is already out, the server says
`cannotUnsend` and nothing moves.

**Deleting the message does not stop it.** The submission is an object of its
own, and the band says so.

The time picker (`ui/WhenDialog.tsx`, `lib/whenPresets.ts`) is shared with
snooze.

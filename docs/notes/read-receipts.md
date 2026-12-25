# Read receipts

Issue #69: MDN (RFC 8098) over JMAP (RFC 9007).

## Being asked

`Disposition-Notification-To` is fetched with the body (`EmailBody.receiptTo`).
`ReceiptNotice.tsx` then asks above the message, **once per message and never on
its own**: a receipt confirms the address and the moment of reading to whoever
wrote. The band names the address the receipt goes to, which need not be the one
in From.

- **Send** calls `MDN/send` directly (`services/readReceipts.ts`), as the
  identity the message was addressed to. The same request sets `$mdnsent`.
- **Do not send** sets `$mdnsent` as well, which is what RFC 3503 asks of a
  client whose user declines. It keeps every other client from asking again.
- Stalwart refuses a second receipt with `mdnAlreadySent`. mel treats that as
  done: another client was quicker.
- Nothing is shown for one's own mail, drafts and Junk, nor without the `mdn`
  capability.
- A body cached before this existed has no `receiptTo`, so the band is missing
  there until the body is fetched again.

## Asking

The double tick in the composer's footer sets the header to the From address. It
needs nothing from the server, so it is always there. A draft keeps it, being
read back from the draft's own header, and OpenPGP and S/MIME mail carries it
too (`lib/mimeBuild.ts`), outside the encryption like every header.

The answer arrives as an ordinary message ("Read: …") in the inbox. mel does not
match it to the sent one; Stalwart leaves `mdnBlobIds` and `displayed` on the
submission empty (see `delivery-status.md`).

# Sender identities and signatures

Settings → Mail → Sender identities (issues #71, #121). `services/identities.ts`
reads, saves and deletes them; `features/settings/IdentitySetting.tsx` is the
form; `features/mail/compose/signature.ts` puts the signature into a message.

- **Server-first, not through the outbox.** Only the server knows which
  addresses the account may send as. Stalwart answers a foreign one with
  `invalidProperties` ("E-mail address not configured for this account."), and
  that has to show in the form while it is still open.
- **The address is fixed after creation** (RFC 8621 §6), so an update never
  sends it and the field is disabled.
- **The last identity cannot be deleted**: without one, nothing can be sent.
- **An untouched signature is not written back.** The editor knows a subset of
  HTML; another client's signature with a table or a logo would be flattened
  merely by renaming the identity.
- **`replyTo` is applied by mel**, on both send paths. The server does not add
  it: an identity's reply address is only a default for the client.

## The signature in the message

It is ordinary editable text in a Tiptap node that renders as
`<div data-mel-signature>`. The marker survives in a saved draft, which is how
switching From in a reopened draft still finds the signature to swap.

- **Only an unchanged signature is swapped.** The node is compared with what
  the previous identity's signature would produce: an edited one is the
  writer's own text, and a deleted one stays deleted.
- **Inserting is not an edit** (`preventUpdate`, no undo step). Otherwise
  opening a compose window would arm the draft autosave and leave a draft
  behind for a message nobody wrote.
- **It goes above the quote**, found as the last top-level blockquote plus the
  header line before it. The quote can arrive late (`quoteSource`), and so can
  the identities; the position works in either order.
- **A reopened draft gets no new signature**, and is preselected with the
  identity it was written as (`ComposeInit.from`, matched by address and name,
  since two identities may share an address).

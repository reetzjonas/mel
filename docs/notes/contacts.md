# Contacts: address books, groups, vCard, duplicates

Milestone 2 (#7, #8, #62, #125, #126). The contact list grew a sidebar — "All
contacts", the address books, the groups — shaped like the calendar's, and the
bottom sheet it opens in on small screens moved to `ui/SidebarSheet.tsx` so
both apps share it.

## The uid trap (read this before touching groups)

A JSContact group (`kind: group`) names its members by **uid**, not by the
server id. Stalwart 1.2.4:

- assigns **no** uid to a card created without one, and
- refuses to add or change one later (`invalidProperties`, "You cannot change
  the UID of a contact") — even on a card that has none,
- but accepts the _same_ uid sent back in an update.

So `createContact` gives every new card a `urn:uuid:` before it leaves, the
mapper writes `uid` only when it is set, and an imported vCard keeps its own
UID. Cards created by mel before this release have no uid and **cannot join a
group**; `addToGroup` skips them and the UI says how many. Giving them one
would mean recreating the card (new server id), which is deliberately not done
behind the user's back.

`members` is written only for a group card; on a person `fromContact` leaves
the key out, so an edit never touches it.

## Address books are server-first, groups are not

`services/addressBooks.ts` mirrors `services/calendars.ts`: create, rename and
delete go straight to `AddressBook/set`, the local row is written on success,
and a sync follows. Deleting a book that still holds cards is refused with
`addressBookHasContents`; the dialog then asks and retries with
`onDestroyRemoveContents: true`. The default book cannot be deleted from the UI.

A group is just a card, so it goes through the usual contact writes (optimistic
plus outbox) and works offline. Deleting a group leaves its members alone.

## vCard import and export

`domain/vcard.ts` parses vCard 2.1/3.0/4.0 and writes 4.0, client-side, although
Stalwart offers `ContactCard/parse`: export needs a writer anyway, parsing
locally lets the review step name every card that will be skipped (`malformed`,
`empty`) _before_ anything is written, and it keeps the provider out of it.

Import is server-first in batches of 50 cards per `ContactCard/set`
(`createContacts`), not through the outbox — a queue of hundreds of single
creates would take as many round trips. Offline it refuses up front. Refusals
are reported per card by name.

Export writes the visible view (or the selection); a group's view exports the
group card too, so importing the file rebuilds the group.

## Duplicates and merging

`domain/contactDuplicates.ts` links cards that share an email (case-folded), a
phone (last eight digits, so `+49 30 …` and `030 …` agree) or a name
(accent-free, case- and order-insensitive — never the organization). Linking
is transitive. Each set leads with the card to keep: one with a uid first (only
it can stay a group member), then the fullest.

`mergeDuplicates` writes through at once — update of the kept card, groups
repointed, destroy of the rest — like any other edit, and its undo is the
inverse: the kept card and the groups as they were, and the folded cards
created again under **their own uids** (Stalwart accepts a uid again once its
card is gone), so group memberships survive. An earlier version held the writes
in the outbox for a 10 s undo window instead; the sync engine does not know
about pending actions, so the first sync in that window (the push after
creating one of the cards, say) put the folded card straight back.

## relatedTo

One relation type per entry (the editor offers one; a card's second type is
dropped on save). The key is kept verbatim — a uid, a URI or a plain name — and
the detail view links it to a card by uid, or else by an exact display-name
match.

# Sharing (milestone 5, part A)

Calendars, address books, files and folders, and notes can be shared with other
people on the same server: pick someone by email address, give them one of
three levels of access, change it or take it away. This is the owner's side
only. Seeing what other people share _with you_ is part B, and needs mel to
handle more than one JMAP account per login (see "What part B needs" below).

## Where it is

- Calendars: the people icon on a calendar's row in the sidebar.
- Address books: the people icon on a book's row in the contacts sidebar.
- Files: the people icon on a file or folder row (not in the Trash).
- Notes: the people icon in the note's header, once the note has a folder on
  the server. A note is a folder (`notes-app.md`), so sharing it is sharing
  that folder, pictures included.

Every entry point opens `features/sharing/ShareDialog.tsx`, which reads the
current shares when it opens and writes each change straight back. It is
server-first like Files and Sieve, with no outbox and no Dexie table: a share
means nothing until the server has it, and only the server can say whether
the person exists. It is gated on `capabilities.sharing`, which is the JMAP
principals capability (`urn:ietf:params:jmap:principals`).

## Levels, not flags

RFC 9670 gives each collection type its own set of rights (`mayReadItems`,
`mayWriteOwn`, `mayRSVP`, `mayModifyContent`, ...). mel offers three levels
instead, and `providers/jmap/sharing.ts` maps each one to every right of that
type:

| Level       | Calendar                                              | Address book          | File / folder                                            |
| ----------- | ----------------------------------------------------- | --------------------- | -------------------------------------------------------- |
| Can view    | mayReadFreeBusy, mayReadItems                         | mayRead               | mayRead                                                  |
| Can edit    | + mayWriteAll, mayWriteOwn, mayUpdatePrivate, mayRSVP | + mayWrite            | + mayAddChildren, mayRename, mayModifyContent, mayDelete |
| Full access | + mayShare, mayDelete                                 | + mayShare, mayDelete | + mayShare                                               |

A share is always written whole, with every right set to true or false, so
the server has no gaps to fill in its own way. Reading goes the other way and
rounds **up**: a share another client made with only some of the "edit"
rights shows as "Can edit", because showing someone who can write as a
reader would understate what they can do.

Each change is a JMAP patch on one person (`shareWith/<principalId>`), so the
other people's shares stay as they are, even if they changed in the meantime.
The patch also works on a collection whose `shareWith` is still `null`.

## Stalwart 1.2.4, measured 2026-12-27

- `shareWith` on Calendar, AddressBook, FileNode and Mailbox is accepted **and
  enforced**: a reader trying to write gets `forbidden`. Subfolders of a
  shared folder are shared too.
- **Directory queries are off by default.** Every `Principal/query` answers
  `forbidden` ("The administrator has disabled directory queries") until the
  admin sets `x:Sharing.allowDirectoryQueries` and restarts the server. With
  it off, `Principal/get` does not even name someone the account already
  shares with. So without it a client cannot set up sharing at all: the dialog
  says so (`sharing.closed`), and shares made elsewhere show as "Unknown
  person". `seed.sh` turns it on for development.
- With it on, the `email` filter matches exactly, and `text` found nothing
  for a partial name. That is why the dialog takes an exact address and
  suggests from the user's own contacts, not from the server directory.
- `shareWith` keys must be principal ids; an email address is refused with
  "Invalid account id".
- `x:Sharing.maxShares` defaults to 10.

## What part B needs

Once something is shared, the recipient's session lists the owner's account
as an extra account (`isPersonal: false`), with mail, contacts, calendars and
filenode. Shared collections arrive with `isSubscribed: false`, the recipient
gets a `ShareNotification`, and a recipient renaming a shared calendar
changes only their own name for it. mel today follows one JMAP account per
login (`primaryMailAccount`), with the account id doubling as the key for the
credentials, so reading those accounts needs a login and its JMAP accounts
split apart first (issue #39, and the direction of PR #110).
`Principal/getAvailability` (#127) only answers for people who have shared a
calendar with `mayReadFreeBusy`, so it depends on that part as well.
`myRights` matter in B too: in the account's own collections they are always
complete, so part A reads only `mayShare`.

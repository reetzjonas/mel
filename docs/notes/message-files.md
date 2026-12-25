# Messages as files (.eml)

Issue #72. Two cases, one path: a message attached to another one, and a file on
the user's disk. `services/messageFiles.ts`; the server reads both
(`Email/parse`, `Email/import`), so a file is uploaded first.

- **An attached message opens in the app** (`MessageFileDialog.tsx`) instead of
  downloading. It renders the reading pane's own header and body with a stand-in
  header: a parsed message has no id, folder, keywords or `receivedAt`, and
  asking for them is an error, so `EMAIL_PARSE_PROPS` leaves them out. The blob
  id serves as the id. Recognised by type or by the `.eml` ending, since some
  senders label it `application/octet-stream`.
- **Remote images are always blocked first**, even for a sender allowed to load
  them. Nothing vouches for who wrote a file, so the dialog passes `inJunk`.
- **Save to folder** imports from the same blob, with no second upload.
- **Importing from disk**: "Import messages…" in every folder's menu, or a drop
  onto the message list, into the folder being shown. Files go one at a time
  (Stalwart limits parallel uploads), and one that is not a message is named
  without stopping the rest.
- **Imported mail is marked as read** and keeps its own date: Stalwart takes
  `receivedAt` from the newest `Received` header.
- **Importing twice makes two copies.** Stalwart does not refuse a message it
  already has, and mel does not look for one.

Built on `ui/useFileDrop.ts` and `ui/FileDropHint.tsx`, which any region taking
files from the desktop can use.

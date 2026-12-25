<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/logo-dark.png">
    <img src="docs/media/logo-light.png" alt="mel" width="420">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/reetzjonas/mel/actions/workflows/ci.yml"><img
    src="https://github.com/reetzjonas/mel/actions/workflows/ci.yml/badge.svg?branch=main"
    alt="CI status"></a>
  <a href="LICENSE"><img
    src="https://img.shields.io/badge/license-MIT-blue.svg"
    alt="MIT licensed"></a>
</p>

A JMAP webmail client — mail, calendar, contacts, files and notes — that runs
entirely in the browser. There is no backend of its own: the app talks to your
JMAP server directly and keeps everything in IndexedDB on the device,
optionally encrypted behind a passphrase. Installable as a PWA and usable
offline.

React 19 + TypeScript + Vite, Tailwind, TanStack Router, Dexie.

<p align="center">
  <a href="docs/media/screenshot-mail-light.png">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-mail-dark.png">
      <img src="docs/media/screenshot-mail-light.png" alt="mel's mail view, showing a conversation open next to the inbox list" width="800">
    </picture>
  </a>
</p>

## What it does

**Mail**

- Conversations, Fastmail-style search, folders, bulk and swipe actions,
  keyboard shortcuts (`?` lists them)
- Compose with attachments, inline images, autosaved drafts and ten seconds to
  undo a send. Send later is held by the server, so mel can be closed
- Several sender identities, each with its own signature and reply address
- Snooze (mel has to be running to bring a message back), read receipts (always
  asked, never automatic), and a warning on sent mail the server refused
- Filter rules that run on the server (Sieve), with a form or as a script, and
  a vacation response
- `.eml` files open as messages and import into any folder

**Calendar**

- Month, week and day views; drag to move or resize, with undo
- Recurring events, editable as a whole or one occurrence at a time
- Invitations and replies over iTIP, attachments, video call links, reminders
  while mel is running
- `.ics` import, several calendars, and birthdays as a calendar of their own

**Contacts**

- Address books, groups, photos, birthdays and encryption keys on the card
- vCard import and export, and a search for duplicates to merge

**Files and notes**

- Browse, upload, preview, move and share out files; a folder or selection
  downloads as one zip
- Notes in a live Markdown editor with checklists and pictures. A note is a
  plain `.md` file, readable in any other client

**Privacy and security**

- OpenPGP and S/MIME: read, sign and encrypt, with key lookup (WKD) and
  Autocrypt
- Everything stored on the device can be encrypted behind a passphrase
  (Argon2id, AES-GCM)
- Remote images are blocked until you allow a sender, and nothing is requested
  from a third party unless you ask for it

**As an app**

- Works offline: changes are queued and sent once there is a connection, and
  the queue can be looked at. Only changes in Files need one right away
- Web Push without a backend (RFC 9749), unread count on the icon, `mailto:`
  links, the system's share menu, and `.eml`, `.ics` and `.vcf` files opened
  from the file manager. What of this is available depends on the browser
- English and German, light and dark, colours to your taste. These settings
  follow you to other devices through your own server

<table>
  <tr>
    <td width="50%">
      <a href="docs/media/screenshot-compose-light.png">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-compose-dark.png">
          <img src="docs/media/screenshot-compose-light.png" alt="A new message with a list and the sender's signature" width="100%">
        </picture>
      </a>
    </td>
    <td width="50%">
      <a href="docs/media/screenshot-invitation-light.png">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-invitation-dark.png">
          <img src="docs/media/screenshot-invitation-light.png" alt="An invitation in the reading pane, offering to add the event to a calendar" width="100%">
        </picture>
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="docs/media/screenshot-calendar-light.png">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-calendar-dark.png">
          <img src="docs/media/screenshot-calendar-light.png" alt="The week view, with events laid out across a time grid" width="100%">
        </picture>
      </a>
    </td>
    <td width="50%">
      <a href="docs/media/screenshot-contacts-light.png">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-contacts-dark.png">
          <img src="docs/media/screenshot-contacts-light.png" alt="A contact card open beside the contact list, with address books and groups in the sidebar" width="100%">
        </picture>
      </a>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="docs/media/screenshot-files-light.png">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-files-dark.png">
          <img src="docs/media/screenshot-files-light.png" alt="The files browser with a text file previewing in place" width="100%">
        </picture>
      </a>
    </td>
    <td width="50%">
      <a href="docs/media/screenshot-notes-light.png">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/media/screenshot-notes-dark.png">
          <img src="docs/media/screenshot-notes-light.png" alt="A note open in the live Markdown editor, with a checklist rendered inline" width="100%">
        </picture>
      </a>
    </td>
  </tr>
</table>

## Which servers it works with

mel is developed and tested against [Stalwart](https://stalw.art) 1.2.4, where
everything above is available. It asks any server what it offers and hides the
rest; **Settings → Account** lists what yours supports and what is missing
because of it. Mail also works with Fastmail and an API token. Calendars do not,
as Fastmail offers none over JMAP.

## Deploying it

The app is a static bundle, so serving it is the whole job:

```sh
docker run -p 8081:8080 ghcr.io/reetzjonas/mel:latest
```

`compose.yaml` and `deploy/k8s/` hold worked examples. The image runs as a
non-root user on port 8080 and needs no writable volumes beyond scratch space
for nginx.

Three requirements are easy to miss:

1. **Serve it over HTTPS.** Service workers, notifications and Web Crypto are
   only available in a secure context.
2. **Mind the origin.** The browser calls the JMAP server straight from this
   page, so it is that server — not mel — which decides whether the call is
   allowed. Two ways to satisfy that:

   - **Different origin** (the usual case, e.g. mel on `mel.example.com`
     against `mail.example.com`): the mail server has to send CORS headers
     permitting mel's origin. Note that a different subdomain, port or scheme
     is already a different origin. Without those headers every request fails
     as an opaque `TypeError`, which JavaScript cannot tell apart from a DNS
     failure or a refused connection — so mel can only report that the server
     is unreachable, not why.
   - **Same origin**: serve mel and JMAP from one host and CORS never enters
     into it. Then the proxy in front has to route the mail server's paths —
     `/jmap`, `/.well-known`, the two sign-in paths below, and `/dav` if you use
     CalDAV — to the mail server _before_ they reach mel, because mel's SPA
     fallback answers any unknown path with `index.html` and would otherwise
     shadow them:

     ```nginx
     location /jmap        { proxy_pass https://mail.example.com; }
     location /.well-known { proxy_pass https://mail.example.com; }
     location = /api/auth  { proxy_pass https://mail.example.com; }
     location /auth/       { proxy_pass https://mail.example.com; }
     ```

3. **Forward the sign-in paths** if a proxy sits in front of Stalwart, on the
   same origin or not: `/api/auth`, `/auth/` and
   `/.well-known/oauth-authorization-server`. Without them mel falls back to
   sending the password, and accounts with a one-time code cannot sign in.
   Forward `/api/auth` exactly, since the management API is under `/api/` too.

### Signing in

Signing in takes an email address and a password, plus the one-time code if the
account has one. Where the server offers it, as Stalwart does, mel trades the
password for a token and stores only that. An API token works as well, and so
does the server's own sign-in page (OAuth), once mel is registered there as a
client; [the token login note](docs/notes/token-login.md) has the details.

mel derives the server from the address by trying the conventional hosts
(`mail.`, the apex, `jmap.`, `imap.`). If none answer, it offers a
DNS-over-HTTPS lookup of the `_jmap._tcp` SRV record, and a field to type the
server in by hand. The DNS lookup is never performed on its own, because it
discloses your mail domain to a third-party resolver.

## Development

Use Node.js 24 (at least 24.15.0) for local development, CI and Docker builds.
CI reads `.nvmrc`; keep the Dockerfile's build image on the same version.
With nvm installed:

```sh
nvm install
nvm use
npm ci
npm run stalwart:seed   # starts and provisions a local Stalwart (Docker)
npm run dev             # app on http://localhost:5173
```

Development accounts on the local Stalwart (`http://localhost:8080`):

| Who      | Login                                                 |
| -------- | ----------------------------------------------------- |
| alice    | `alice@localhost` / `korrekt-pferd-batterie-alice`    |
| bob      | `bob@localhost` / `korrekt-pferd-batterie-bob`        |
| carol    | with a one-time code; see the seed script's output    |
| Admin UI | `admin@localhost` / see `docker/stalwart/.admin-pass` |

Inject a test message:

```sh
curl "smtp://localhost:1025/seed.mel.dev" \
  --mail-from bob@localhost --mail-rcpt alice@localhost -T mail.eml
```

The EHLO name in the URL path has to contain a dot, or Stalwart answers 550.

## Tests

```sh
npm test                # Vitest (unit)
npm run lint            # oxlint, including the layer boundaries
npm run test:e2e        # Playwright (desktop + mobile, expects Stalwart running)
npm run build           # vite build + tsc typecheck
```

The end-to-end suite can also be pointed at a deployed instance, which is how
CI tests the container image it is about to publish:

```sh
MEL_E2E_BASE_URL=http://localhost:8081 npm run test:e2e
```

The screenshots above, and those in the install dialog, are taken by a script
that creates its own demo data and removes it again. Run it after a visible
change, with Stalwart on port 8080 and the app running:

```sh
npm run screenshot:readme
```

## Resetting Stalwart

```sh
npm run stalwart:down
docker volume rm stalwart_stalwart-data
rm -rf docker/stalwart/etc docker/stalwart/.admin-pass
npm run stalwart:seed
```

The dev and CI fixture is pinned to Stalwart 1.2.4. The reset above deletes the
local test data. Do not start 1.x on a 0.16 data volume you want to keep; it
requires migration. For a separate local fixture, set `COMPOSE_PROJECT_NAME`,
`MEL_STALWART_STATE_DIR` (absolute directory), `MEL_STALWART_HTTP_PORT`,
`MEL_STALWART_SMTP_PORT`, and `MEL_STALWART_SUBMISSION_PORT` to unused values.

Stalwart is provisioned through its JMAP management API
(capability `urn:stalwart:jmap`, objects `x:Bootstrap`, `x:Http`, `x:Account`,
…) — `docker/stalwart/seed.sh` documents the details.

## Developing against a server without CORS

```sh
MEL_PROXY_TARGET=https://mail.example.com npm run dev
```

Requests then go through `http://localhost:5173/jmap-proxy/*`. This is a
development convenience only; a deployed instance needs the real thing.

## Architecture

- `src/domain/` — provider-agnostic models (never imports from `providers/`)
- `src/providers/jmap/` — JMAP client, mappers, push; the seam where an
  IMAP or Gmail provider would slot in
- `src/sync/` — delta sync (`Foo/changes`), outbox, scheduler
- `src/storage/` — Dexie schema; every row carries its contents in a
  `plain`/`enc` envelope, so index columns stay readable while payloads can be
  encrypted
- `src/services/` — what the UI calls to read and change things
- `src/features/` — mail, calendar, contacts, files, notes and settings UI

`docs/notes/` explains the reasoning behind each feature, and what was learned
about the servers along the way.

## License

MIT — see [LICENSE](LICENSE).

# e2e stability (the earlier "flakes" had real causes)

The suite was long regarded as sporadically flaky (~40% red full runs) and that was
put down to CPU load. That was **wrong** — there were real causes, all fixed:

0. **Accumulated inbox.** `global-setup` cleaned drafts/sent/folders but left the
   **inbox** untouched. With the RSVP test, real iMIP mail arrives every run
   ("Accepted: …" for alice, "Invitation: …" for bob) — after a few runs those sat
   above the seeded mail and the virtualised list stopped rendering
   `Willkommen bei mel`/`HTML-Test` at all. Symptom: several mail specs cannot find
   "their" message. Bob had accumulated **70** stale mails this way. `global-setup`
   now trims the inbox back to the seeded subjects (`SEEDED_INBOX`).

0a. **Stalwart provisions no Archive mailbox.** Its defaults are Inbox, Drafts,
Sent Items, Deleted Items and Junk Mail, so the _first_ archive action has to
create one — which only shows up on a freshly seeded server, i.e. in CI and
never locally once a run has created it. Two consequences: the assertion on
the "Archived" snackbar gets a longer timeout, and `ensureArchiveId()` uses
the id `Mailbox/set` returns instead of syncing the whole account to look it
up (measured at 143ms vs 166ms locally — a real simplification, but _not_
what made CI fail; do not credit it with that).
The actual cause was the third instance of the same pattern as 0b:
`archiveEmail` returns null when no Archive mailbox could be created and
every call site did `if (undo) showSnackbar(...)`, so a failure was
**indistinguishable from success** — nothing happened at all. All three call
sites now report it.

0b. **Buttons that silently do nothing.** "New event" began with
`if (!defaultCalendarId) return` — before the calendars had synced, clicking did
nothing and the test ran into its timeout. Under load (2 workers) it hit that
window roughly every third run. The button is `disabled` now, which makes
Playwright wait on its own. **Rule: a handler that returns early belongs behind a
visible `disabled`** — otherwise it is a dead button for people and tests alike.

1. **Accumulated test data.** Every run left drafts/sent mail/contacts/events behind
   (the draft-autosave test _must_ leave a draft; failing tests skip their cleanup).
   After ~50 mails the initial sync got slow enough that 15s waits expired. →
   `e2e/global-setup.ts` resets both accounts to the seeded state before every run.
   Per-test cleanup alone is not enough in principle.
2. **A real app bug** (see `mail.tsx`): the inbox auto-redirect did not check whether
   you were still on `/mail`. Clicking Calendar/Contacts during the first sync yanked
   you back. Regression: `e2e/navigation.spec.ts`.
3. **Stalwart rate limit**: 25 mails per hour per sender/recipient pair. The send test
   goes alice→bob every run; after ~25 runs it produced `452 4.4.5 Rate limit
exceeded` — visible only as "the mail never arrives". Switched off for dev in
   `seed.sh` (`x:MtaInboundThrottle`, `enable:false`).

4. **`maxConcurrentRequests: 4`, per account.** Found while adding the storage
   quota display, which put one more request into the app. The suite drives the
   single alice from two workers, each holding an SSE stream and a sync, which
   sits right on that budget — so one extra request anywhere in the app pushed a
   worker over and whichever spec lost the race died on a timeout, in a
   _different file each run_. That moving target is exactly what makes it read as
   flakiness rather than as a limit, and it is why a bisect is worth more than a
   guess here: two full runs with the change (red, red) against two with it
   stashed (green, green) is what named the cause. Raised in `seed.sh` for dev
   (`x:Jmap/set`, `maxConcurrentRequests: 64`), self-healing so an existing
   database picks it up, and it needs a restart to reach the session object. The
   app still honours whatever a real server advertises.

Also: `workers: 1` — every spec drives the same account, so serial execution prevents
parallel files from archiving each other's mail or changing the same calendar layout.
The projects run in the order they are listed and have no `dependencies`: `--shard`
runs a dependency in full in every shard. CI splits the suite over two runners that way,
each with a Stalwart of its own, so a spec must not rely on what a file before it left
behind — it may have run on the other machine. **If something flickers again, check these classes first
(account state, shared state, server limits) rather than assuming system load.**

## The reply-threading flake was a real bug (2026-09-11, fixed)

`threads.spec.ts` → "a reply joins the same conversation row" failed roughly one
run in two, and **this one was not account state**: it reproduced identically on
the tree before the settings-modal work (measured 1/3 green there, 1/2 green with
it), so neither branch caused it.

What a red run showed was two conversation rows, each reading "2 messages": the
original grouped with its own copy in Sent, and the reply grouped with its copy
in Sent. The server never joined them, because the reply went out with no
`In-Reply-To` and no `References` — the test clicks a row and hits Reply at once,
and `buildReply` took both from the **body cache**, which had not arrived yet.

`messageId` lived on `EmailBody` only. It now travels on `EmailHeader` too
(`messageId`/`references` added to `EMAIL_HEADER_PROPS`, mapped in
`providers/jmap/mappers/mail.ts`), and `buildReply` reads the header first and
falls back to the body only for headers cached before the fields existed — so a
reply composed from the list by keyboard, or from a reading pane still showing
its skeleton, is threaded the same as any other. Four consecutive green runs
afterwards, against 1/3 and 1/2 before. Covered by unit tests in
`services/send.test.ts`, which is the cheaper place to pin it than a 30s e2e run.

The moral for the next flake: this one looked exactly like environment noise and
was not. Two runs on a stashed tree settled it in four minutes — measure before
attributing.

One _other_ race in the same test was fixed alongside: it waited for
`[aria-label$="messages"]` across the whole list, which any conversation left
over from another spec satisfies immediately, leaving the real wait to a 5s
default timeout. The badge is now scoped to the row under test.

## The inbox redirect had one window left (2026-09-12)

CI went red on `navigation.spec.ts` → "switching apps during the first sync is not
undone by the inbox redirect", with the URL sitting on `/mail/a` after the click on
Calendar — i.e. the exact symptom of bug 2 above, which the `pathname` guard was
supposed to have closed.

It looked like a regression from the commit it landed on (the previous run was
green). It was not: **re-running the same job on the same commit came back green**,
and the full suite against the built image passes locally. So it is intermittent,
and the moral from the threading flake applies again — measure before attributing.

What the measuring did show is a real window, and it is not the one you would
guess. Clicking a link updates the URL _synchronously_ (instrumented: the URL is
already `/calendar` while that route's chunk is still held in flight), so a pending
navigation is not the problem. The problem is that the guard read `pathname` from
`useRouterState`, i.e. **this render's snapshot**. The mailboxes arriving and the
navigation leaving are two independent updates with no ordering between them, so a
render carrying the new mailboxes can commit while still closing over the old
pathname — and the effect then redirects after the user has already left.

`mail.tsx` now reads `router.latestLocation.pathname` inside the effect instead, so
the decision is made on the live location at the moment it runs rather than on
whatever this render happened to capture. `pathname` stays in the deps so arriving
back on `/mail` still re-runs it.

Honest limit: the interleaving could not be forced from outside the app — holding
the `Mailbox/get` response and the calendar route chunk in every combination did
not reproduce it. So the fix is reasoned from the mechanism, not demonstrated by a
red-then-green test. The e2e test remains the guard; if it flickers again, it is
worth instrumenting _which_ of the two updates committed first rather than
widening a timeout.

## The 429 that read as "server unreachable" (2026-09-12)

CI went red on `mail-actions.spec.ts` → "hovering a row leaves the sender avatar
alone", with the shell rendered, `alice@localhost` in the sidebar, no folder list,
and **"Server unreachable — Network, TLS or CORS"** where the sync status goes.
Re-running the same job on the same commit came back green, so it is intermittent
— but this time the trace named the cause outright.

The trace holds 112 responses with status 200 and **two with 429**, both on
`GET /jmap/session`:

```
ratelimit: "requests";r=0;t=2
ratelimit-policy: "requests";q=1000
retry-after: 2
```

That is Stalwart's `x:Http.rateLimitAuthenticated`, which defaults to
`{count: 1000, period: 60000}`. A full run — two workers, a fresh login and full
sync per spec, plus the pollers and SSE reconnects — reaches a thousand requests a
minute during a burst. Class 3 of the list above (server limits), the same shape as
the SMTP throttle, in a limiter nobody had turned off. `seed.sh` now raises both
HTTP limiters alongside the CORS settings.

Three app bugs came out of reading it, and each is worse than the flake:

1. **`fetchSession` had its own, shorter error taxonomy.** It mapped anything
   non-OK that was not 401/403 to `protocol` — so a 429 was **permanent**, never
   retried, and a 500 with it. It now goes through the transport's `toError`, the
   same one every other response uses, so a rate limit is `ratelimit` carrying the
   server's `Retry-After` and a server error is `server`. Both transient.
2. **The sidebar called it unreachable.** `SyncStatus` rendered everything that was
   not `auth` as "Server unreachable", which is the opposite of what happened: the
   server answered every request and said when to come back. `ConnectionErrorKind`
   has a `ratelimit` member now, with its own label and without the offline icon —
   someone reading "unreachable" goes looking at DNS and certificates instead of at
   their request rate.
3. **Nothing honoured `Retry-After`.** The next attempt was whenever the poll came
   round: thirty seconds after a server asked for two, which is long enough for the
   list to look broken rather than busy. The scheduler now polls at the wait the
   server named (floored at 1s, held until a tick succeeds, so a server that keeps
   refusing keeps being obeyed).

Worth stressing for the next one: the green re-run would have been enough to file
this under "intermittent, moving on", and the trace was sitting in the CI artefacts
either way. **Download it.** Two 429s among 112 responses is not something load
produces.

## One more cause to rule out: the dev server is still recompiling

A run started seconds after editing anything under `src/` races Vite's HMR.
The page can take a full reload in the middle of a test, and the tests that
notice are the ones holding state across a step: a drag, or a step that
asserts on a dialog that was open before the reload. Twice in one session the
symptom was a dialog that had reopened empty, and three calendar drag tests
failing in a full run that passed, unchanged, both alone and in the next full
run.

So before reading anything into a red run: **did the last edit land before the
run started?** Wait for the dev server to settle, then re-run. That is not the
same as "it was load" — the run is repeatable and the cause is on this machine,
not in the number of workers.

## A fresh event can hide behind a day cell's three-chip cap

`navigation.spec.ts` "the calendar keeps syncing without anyone visiting Mail"
failed in CI and in every full local run that day, and passed alone. It created
an event _today_ and looked for it in the month grid; other specs leave events
on today's cell (`calendar.spec.ts` cleans up only at the next run's start),
and a contact's birthday that happens to fall on the same day is a chip too. A
cell shows three, so the fourth event was simply not rendered — the sync worked.
It now creates the event three days ahead and finds it through the sidebar's
search, which has no such cap. The same limit is why calendar specs use random
future days; see the last bullet of `gotchas-calendar.md`.

`global-setup.ts` also removes calendars a test created and did not get to
delete (a failed run stops before its own cleanup), keeping the default one.

## Calendar drag tests need day geometry, not event geometry

The December 14 CI traces showed the week drag moving about 70 px: the
event's width under overlap, not the day column's width. The timed event
reached the server one hour later on the same day; the series drag with no
vertical movement did not change anything and never opened the scope dialog.
Both tests now measure an hour slot and wait for the persisted move.

The month test did not reach the drag at all. The trace showed the created
event in `CalendarEvent/changes`, but the source day already had three visible
chips. The test now chooses source and destination cells with room and checks
the exact destination and the source after undo.

## The undo window is two seconds in here

Sent mail waits on the device before it goes out, ten seconds unless Settings →
Mail → Undo send says otherwise. `playwright.config.ts` stores a two-second wait
in every context, so a spec that sends does not spend most of its time on it.
Match the notice as `/^Sending in \d+ s$/` rather than by its number. The default
is pinned in `services/send.test.ts` and `lib/undoSend.test.ts`.

## The location that would not clear was a focus bug (2026-12-25, fixed)

`calendar.spec.ts` "a meeting link and a map link are actionable" failed about one
run in ten: the emptied location was saved with its old text. `useModal` focused
the panel a frame after the dialog opened, even when a field already had the
focus, so the Delete key Playwright pressed landed on the panel. The same frame
took the focus from the title of a new event, which asks for it with `autoFocus`.
`useModal` now leaves the focus where it is once it is inside the panel.

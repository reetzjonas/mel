# Importing .ics files

Issue #124. The calendar's sidebar has "Import .ics…", the calendar takes a file
dropped onto it, an `.ics` attachment opens the same dialog, and so does a file
opened with the installed app (`pwa-integration.md`).
`features/calendar/ImportEventsDialog.tsx`, `services/eventImport.ts`.

- **The server parses** (`CalendarEvent/parse`), gated on its own capability
  (`calendars:parse`, `AccountCapabilities.eventImport`). `lib/icalendar.ts`
  remains the small reader behind the invitation card, which shows the one event
  a message is about.
- **What the server parsed is what gets stored** (`ImportableEvent.raw`), not
  mel's `CalendarEvent`. That model has a field only for what mel shows, and a
  round trip through it would quietly drop the rest of the file. `event` is for
  the review and for spotting duplicates.
- **Attendees and organizer are dropped, and `sendSchedulingMessages` is false.**
  `createEvent` sends invitations whenever an event has participants; importing an
  old meeting must not write to everyone who was in it. The dialog says so.
- **Stalwart also returns the file's to-dos** (`@type: Task`) and would store
  them as events without a date. They are filtered out.
- **Importing again adds only what is new.** Events whose uid is in a calendar
  already are counted as such. Stalwart refuses a second one anyway, account-wide,
  so the same file cannot go into two calendars.
- Batches of 50, server-first, like the vCard import.

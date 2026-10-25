# Task R5b-3 report: after booking (confirmations, cancel and reschedule, one-time links, embed, the default booking link)

Lane 1, `feat/automation-engine` from 008157ff (origin feat 2bbb67f6 + the ledger commit). One migration, `20261025001057_booking_after.sql`
(made with `npx supabase migration new booking_after </dev/null`). Not pushed.

## Commits

| Commit | What |
|---|---|
| 63afeed3 | feat(db): the migration, pgTAP `booking_after.test.sql` (95), `booking_page.test.sql` follows the new `booking_page_book` signature and view keys, generated types |
| 119cf038 | feat(booking): the booked step's Add to calendar and change links, `/b/reschedule/`, `/b/cancel/`, `/b/t/`, the shared expired page, the change-link placeholders, `{{business.booking_link}}` resolution, the embed headers, `redact.ts`, the actions for one-time links and the policy; unit and integration tests |
| 5e502804 | feat(calendars): Settings → Calendars: "Changes by the customer" in the booking rules step, Preferences' Default booking page, Copy embed code, Copy one-time link, and the Book dialog's "Send a one-time link" |
| 783182a5 | test(booking): the confirmation by text waits through the booker's quiet hours (never by email instead), then goes |
| a5b92fbe | fix(booking): the cancel link's form leaves its method to React (`method="post"` with a function action made a hydration mismatch in dev: server "POST", client "post"; seen in the e2e's server log) |
| bf918563 | test(booking): `tests/e2e/booking-after.spec.ts` (6 tests), reviewed and fixed on resume (below) |
| fff03144 | fix(db): `clients_calendar_default_idx` (partial, `(calendar_default_id, id) where calendar_default_id is not null`) for the default calendar's foreign key; the gate's first test:db failed schema.test.sql 28 without it. Migration 20261025001057 edited in place (unpushed) |

The first four commits are the first implementer's (its session ended mid-gate); the last three are the resumed finisher's.

## What was built

### Database (`20261025001057_booking_after.sql`; pgTAP `supabase/tests/booking_after.test.sql`, 95)

- **Kept link parts:** `cancel` and `reschedule` join `t` and `confirm` (`clients_booking_slug_check` re-made; `private.client_booking_slug`
  re-created from its newest body, 20261024223817). A client already named so would get `-<id>` (none exists).
- **The change policy (D18, "two switches and one number"):** `calendars.allow_cancel`, `allow_reschedule` (on [A]), `change_hours` (24 [A],
  0 to 720), `change_message` (≤ 500, optional). `calendar_save` re-created from 20261024223817 with them; the calendars audit trigger lists
  them; `booking_page_view` re-created from 20261024223817 adds the three the booked step needs.
- **The default booking page:** `clients.calendar_default_id` with a composite foreign key `(id, calendar_default_id) → calendars (client_id,
  id) on delete set null (calendar_default_id)`, so it is always the client's own calendar and deleting the calendar clears it (pgTAP: a
  client with a default calendar is still deleted). **`public.client_booking_path(p_client_id)`** (definer, authenticated and service role;
  a member reads only clients they reach, null otherwise): `/b/<client>/<calendar>` of the chosen calendar when `booking_page_open`, else the
  oldest calendar that is, else null.
- **Change links:** `private.booking_changes (appointment_id pk, client_id, token_hash unique)`. Service role only, one signature each:
  `booking_change_issue(client, appointment, hash)` (keeps the server's token hash; another client's appointment is BK006);
  `booking_change_view(hash)` (`cancel` and `reschedule` each `open | closed | expired`, the calendar's message and hours, the business and
  phone, the booking's times and the booker's zone, the link parts; null for a hash nobody holds or a client in Deleted);
  `booking_change_slots(hash, from, to, tz)` (the person's free starts for the appointment's own length, its own time not taken; none unless
  a reschedule is open); `booking_change_take(hash, 'cancel' | 'reschedule', ip)` (counts the try per IP, kind `change`, 10 an hour [A], and
  only when the action is open); `booking_change_cancel(hash)` → `appointment_cancel(id, 'Cancelled by the customer')`;
  `booking_change_move(hash, starts_at)` → `appointment_move` (BK001 taken, BK007 the person left). The state is one helper,
  `private.booking_change_state`: expired when not booked or confirmed or its start has come; closed with no calendar (Calendly, Google,
  records made before calendars), past `change_hours` before the start, the switch off, or (reschedule) a calendar the page no longer books.
- **One-time links:** `private.booking_once (token_hash pk, client, calendar, contact, created_by, expires_at, used_at, appointment)`.
  `booking_once_make(client, calendar, hash, contact)` (authenticated: owners and admins, or someone on the calendar, CR007 otherwise; the
  calendar must be one the page books, BK002; 7 days [A]); `booking_once_view(hash)` (service role). `booking_page_book` re-created from
  20261024223817 with `p_once_hash bytea default null` (the old signature dropped first: one signature): the link must be this calendar's,
  unused and in date (BK025), locked `for update`, and spent in the booking's own transaction.
- **Confirm new bookers waits:** `booking_page_book` decides "new booker" before `appointment_book` (the same match rule) and books under
  `trifecta.booking_hold`; `private.engine_appointment_events` (re-created from 20261024031503) emits no `appointment.booked` for it, and no
  `appointment.changed` while `booking_confirms.held`; once the booking turns confirmed (the link, or the team's status) it emits
  `appointment.booked` once, then `appointment.confirmed`. The person's in-app alert still comes at once.
- **Counters:** `booking_hits.kind` gains `change`; `private.booking_take` re-created (10 an hour for book and change, 20 for leads [A]).
- **Redaction:** `private.redact_text` re-created from 20261024223817 with `/b/reschedule/<token>` → "[reschedule link]" and
  `/b/cancel/<token>` → "[cancel link]", scheme and bare forms, after the others; a calendar's own `/b/<client>/<calendar>` stays.

### Server and pages

- `src/lib/booking/links.ts` (server-only): `changeToken(client, appointment)` = HMAC-SHA256 under `LINK_TOKEN_SECRET` of
  `b.<client>.<appointment>` (43 characters; the invoice link's pattern, so the booking page and every message give the same link);
  `issueChangeToken` / `changeLinks` through `booking_change_issue` (scopedDb); `eventUid(token)` (sha256 of `uid|<token>`, never the token;
  never throws); `bookingLink(path, saved)`.
- `src/lib/booking/server.ts`: `BookingView` carries the policy; `bookOnPage` takes `once` (the view is then the link's calendar, whatever
  link parts are posted) and answers `change` (the token, or null when it could not be kept) and `uid`; a filled honeypot gets a random token
  (links that read expired), so its answer keeps the same shape. `onceView`, `changeView`, `moveOnPage` (same origin, zod, the view, then
  `booking_change_take` → `busyBeforeBooking` → `booking_change_move`; BK001 answers the next free times of the move), `cancelOnPage`
  (`booking_change_take` → `booking_change_cancel`), `serviceOf`. Every service-role use is pinned in `admin-client-guard.test.ts`, with the
  move's and the cancel's order.
- `src/lib/booking/words.ts`: the new words, `hoursWords`, `CALENDAR_APPS` ("Google Calendar", "Apple, Outlook or another calendar (.ics)"),
  `changePaths`, `icsText` (RFC 5545: CRLF, TEXT escaping, 75-octet folding on characters, UTC `DTSTART`/`DTEND`, `UID`, `DTSTAMP`),
  `googleCalendarUrl`, `bookingEvent` (summary "<service> with <business>", the place, "Booked with <business>. To change it, call <phone>.").
- `booking-flow.tsx`: the booked step's **Add to calendar** (Google Calendar's link in a new tab; the calendar file as a `data:` download,
  made in the browser from the step's own facts) and **Changes** ("You can reschedule or cancel online until 24 hours before.", Reschedule,
  Cancel booking, as the calendar allows); with `change` the same three steps move a booking (pick in the booker's zone with "Your booking
  now", "Check the new time" with one button "Move my booking to …", "Your booking is moved" with Add to calendar again).
- Pages: `/b/t/[token]` (the booking flow on the link's calendar), `/b/reschedule/[token]`, `/b/cancel/[token]` (`CancelForm`, a form post
  through `useActionState`; "Your booking is cancelled" takes focus), and `/b/confirm/[token]` now uses the shared `LinkExpired`.
  `link-state.tsx`: `LinkExpired` (one page for every link that can do nothing; Call only when the link is the business's) and
  `ChangeClosed` (the calendar's message or "To change or cancel it now, contact the business.", then Call; Pick a new time instead / Cancel
  instead when the other one is still open).
- `next.config.ts`: `/b/:client((?!(?:t|confirm|cancel|reschedule)/)[^/]+)/:calendar` gets `frame-ancestors *` (only BOOKING_PAGES' policy
  changes); `/b/:kind(t|confirm|cancel|reschedule)/:token` gets `X-Robots-Tag: noindex, nofollow` and keeps `frame-ancestors 'none'`. Unit:
  Next's own path-to-regexp proves which paths each rule takes.
- `src/lib/automation/redact.ts`: the TypeScript twin of the two new patterns.
- Placeholders `{{appointment.reschedule_link}}` and `{{appointment.cancel_link}}` ("Reschedule link", "Cancel link"): the engine makes them
  only when a text asks for them (`placeholderContext`, through `changeLinks`), with the same link failure rule as the other links.
- `{{business.booking_link}}`: `clientFacts` (load.ts), `readRecipient` (one-off.ts) and `readClient` (run.ts) read `client_booking_path`
  beside the client and resolve it with `bookingLink`, so every template, the Needs gap and every send use the same link.
- Actions (`src/lib/actions/calendars.ts`): the policy's four fields; `defaultCalendarId` in the preferences (23503 → "Choose one of this
  business's calendars"); `makeOnceLink` and `sendOnceLink` (the server makes the token; `oneOffAction` through the send gate, content class
  appointment, the link masked "[booking link]").

### Settings

- Booking rules step: "Changes by the customer": Customers can reschedule online, Customers can cancel online, "Online changes allowed until"
  (It starts, 1, 2, 4, 12 hours, 1, 2, 3 days, 1 week [A]), and the optional message when it is too late.
- Preferences: "Default booking page" (The first calendar that takes bookings, or one of the personal calendars; "(off)" marked).
- The calendar row: Copy embed code copies `<iframe src="<link>" title="Book <calendar>" loading="lazy" style="width:100%;min-height:760px;border:0"></iframe>`;
  ⋮ Copy one-time link makes and copies one.
- The Book dialog on a contact, deal or thread: "Send a one-time link" By text / By email (one request id per channel while open).

## TDD and mutation evidence

- The migration was written before its pgTAP file (said plainly, as R5b-2 did); the file then found three test faults (an audit column's
  name, a temp table's grant, a `between` that called the function twice) and no SQL fault. SQL mutants, each applied to the local database
  and restored: M1 no window (killed: 4 tests), M2 the one-time link not spent (3), M3 no hold (4), M4 the booking path for anyone (1), M5 cancel
  ignoring its switch (survived first; a test was added, then killed: 6).
- `next-config.test.ts` and `redact.test.ts` were changed first and seen failing (2 and 2), then passed. The placeholder and action tests were
  written with the code. Integration mutants (each restored): the once hash not passed (killed), the move without the origin check (killed),
  `bookingLink` ignoring the page (killed), the engine's reschedule link left out (killed).

## Runs

The resumed finisher's gate, lock `Worktrees\e2e.lock` (holder "lane 1 R5b-3 gate (resumed)") 2026-10-25 03:14:59 to 04:50:48: the
focused spec and screenshot runs first, then the gate from 03:31:25 on bf918563 (fff03144 from the second db reset on). Stack 553xx, app
3100. Docker Desktop was not running at resume (`docker ps`: no engine); it was started and the stack's containers came back on their own
(Engine db, auth, rest, kong, storage, realtime healthy; `vector` restarting, as before; edge_runtime exited 12 days ago, as before).

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (348 migrations; 14 packs seeded; demo seeded) |
| test:db (first) | **FAIL** 7894/7895: `schema.test.sql` 28 "every foreign key is covered by an index" (have 1, want 0): `clients_calendar_default_fkey (id, calendar_default_id)` from this task's migration had no index led by its columns. Fixed in fff03144 (migration edited in place, unpushed) |
| db reset, seed:packs, demo:seed (again, for the edited migration) | ok; the foreign-key query then returned 0 |
| test:db | 162 files, **7895/7895** pass (03:37–03:40) |
| unit | 292 files, **6270/6270** pass (32 s) |
| int | 88 files, **914/914** pass (03:41–04:03, 1357 s); verbose log `LEDGER\task-r5b-3-int.log` |
| typecheck | pass |
| lint | 0 errors, 2 warnings (both in `LEDGER\design\mock-src\*.mjs`, not the app: unused `fee`, unused `CSS`; as before) |
| build | pass |
| gen:types | no diff |
| e2e (whole suite, one run) | **474/474** pass first run, 43.3 min (04:06–04:50); CPU sampled each minute: 20% to 100%, median 62% (Roblox Studio, Chrome and Discord open) |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | ok |

Watch rows, named and not chased: C197 (`calls-dialer.spec.ts:169` axe contrast) passed; C180, C183 and C184 (reply-suggest after midnight;
this run was 04:06 to 04:50 local) did not show. The e2e server log has 6 React hydration-mismatch warnings, none during the booking specs
(after `design.spec.ts` tests: 3; after `partners.spec.ts` tests: 3, two of them `method="post"` vs `"POST"` on the partner portal's
forms, the pattern a5b92fbe removed from the cancel form). Not R5b-3's code.

## The e2e spec, reviewed on resume (`tests/e2e/booking-after.spec.ts`, 6 tests)

Against the brief's e2e list: the booked step's links (Google Calendar's link: dates, text, place; the .ics: DTSTART in UTC, SUMMARY,
LOCATION escaped, a 32-hex UID, no booker data); cancel inside the window (status and "Cancelled by the customer" in the database) and
outside it (`change_hours` 720: the calendar's message, Call, no Cancel button, for both links); reschedule keyboard-only at 375; the expired
page the same for `t`, `confirm`, `cancel`, `reschedule` and a short token (no Call for a link nobody holds; Call for the business's own
cancelled booking; `X-Robots-Tag` and `frame-ancestors 'none'` on every token page); a one-time link sent by email from a contact's Book
dialog (the stored message masked "[booking link]", one `booking_once` row) and one copied from Settings that books once, then reads expired;
the embed snippet, `frame-ancestors *` on the calendar's page only, and a booking made inside another site's frame with no cookie. axe at 1440
and 375 on every page.

Changed on resume:
1. **The reschedule now opens from a browser in another zone** (`America/Los_Angeles`; the booking was made in New York): before, the
   visitor's zone and the booker's were the same, so "keeps the booker's zone" was not proven. It also checks that the moved start, read in
   Eastern, is the time picked, and runs axe at 1440 before the 375 keyboard path.
2. **Two pages made with `browser.newPage()` then run axe**, which `@axe-core/playwright` refuses ("Please use browser.newContext()"): the
   reschedule (new) and the one-time link's visitor (as found). Both now come from `browser.newContext()`.
3. **The embed test could not pass on this machine:** Chromium 156's Local Network Access checks blocked the frame
   (`net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`, logged by a temporary `requestfailed` listener) because a public site framed the app
   on localhost. The stand-in site is now `https://embed.example.test` (a secure context) with the `local-network-access` permission. A live
   app is on a public host, where these checks do not apply. Not an app fault.

Run alone before the gate: 6/6 (1.9 min), with no hydration warning in the server log once a5b92fbe was in.

## Screenshots (LEDGER `design/built/r5b-3/`)

27 files, from the temporary `zz-r5b3-shots.spec.ts` (deleted, never committed; its embed step needed the same https and Local Network
Access change): `booked` (1440, 375), `reschedule-pick`, `reschedule-check`, `reschedule-moved`, `cancel`, `cancelled`, `expired`, `closed`
(each 1440 and 375), `once` (1440, 375), `settings-row-menu-1440`, `settings-list-390`, `settings-changes` (1440, 390),
`settings-preferences` (1440, 375), `book-dialog-once` (1440, 390), `embed-1280`. In `embed-1280` the stand-in site's own header shows
"Â·" for "·" (its HTML had no charset); the framed booking page is right. The first screenshot run stopped in the warm-up (Next dev:
`EPERM` renaming `.next/dev/server/server-reference-manifest.json`, CPU 66% with Roblox Studio and Chrome open); the second ran 2/2.

## Deviations (with reasons)

1. **The confirmation is the pack's existing "Appointment reminders" template** (its first step: the text with the reminders box, else its
   email; quiet hours hold the text). No template gains the change links: that would change every pack's shared template and bump all 14
   packs (EN64), med-spa (lane 2's audit pack) among them. Instead the links are on the booked step and the new placeholders
   `{{appointment.reschedule_link}}` / `{{appointment.cancel_link}}` let any workflow carry them (pinned by integration). Proposal below.
2. **Confirm new bookers now holds the booking's events** (appointment.booked and .changed) until it is confirmed, so the template's
   confirmation and reminders go only then (the brief's "send their confirmation only once confirmed"); R5b-2's deviation 9 said reminders
   still went. A booking never confirmed gets no reminders; its person was told at once.
3. **One token per appointment for both links** (`/b/reschedule/` and `/b/cancel/` take the same token), an HMAC of the ids as the invoice
   link, not a random one: messages made later (the engine) must give the same link, and the database keeps only the hash. Each page still
   checks its own action against the calendar's policy.
4. **Appointments with no calendar** (Calendly, Google, made before calendars) read "can no longer be changed online" with Call: changing
   them here would not change them where they came from.
5. **X-Frame-Options: DENY stays** on the embeddable page (the APP rule sends it for every path and next.config cannot remove a header);
   browsers that know CSP `frame-ancestors` ignore X-Frame-Options when it is present (CSP 3), which the e2e proves in Chromium. A browser
   without frame-ancestors shows the page on its own, never framed.
6. **"Google Calendar" is named** on the booked step (`CALENDAR_APPS`, outside `BOOKING_WORDS`, whose test bans tool names): it is the
   customer's own calendar, not a tool of ours. The Google link carries no token (only the event's facts).
7. **The cancel page's success is the action's answer** (useActionState), not a page state: the view keeps "cancelled" and "expired" the
   same for anyone who opens the link later.
8. **A reschedule's .ics keeps "At your address"** for a visit at the customer's address (the change view does not return the stored address).

## Concerns for later tasks

- Staff alerts by email or text per person's setting (EN368 amendment 3) are not built anywhere yet; book, move and cancel alert in the app
  only (the existing `appointment_alerts` trigger), as before.
- A booking whose confirmation link is never used keeps no reminders (deviation 2); the team sees it unconfirmed on the Calendar.
- Changing a calendar's `booking_slug`-based link parts breaks earlier embed snippets (no redirect), as with Copy link.
- The embed has a fixed `min-height: 760px` (no resize message to the host page).
- Counting a change try locks the appointment row for the try's short transaction (`booking_change_of ... for update`).
- **A hint that is not true today** (found on resume, not changed: wording is the controller's call): the booking rules step's "Customers
  can reschedule online" reads "Their confirmation and reminders link to a page with this calendar's open times."
  (`src/lib/calendars/words.ts:24`, `allowRescheduleHint`), but by deviation 1 no pack template carries the change links; only the booked
  step does, and any workflow that adds `{{appointment.reschedule_link}}`. It becomes true with the first proposal below; until then
  something like "The booking page's last step links to a page with this calendar's open times, and messages can too (Reschedule link)."
- The R5b-2 confirm page (`/b/confirm/[token]`) still has `method="post"` on a server-action form, the pattern a5b92fbe removed from the
  cancel form; no hydration warning came from it in the full e2e run's server log, so it was left alone. The partner portal's forms do
  show that warning (see Runs); a candidate for a small clean-up task.
- The e2e's embed test relies on Playwright's `local-network-access` permission (Chromium 156). If a Playwright upgrade renames it, the
  test fails with `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`, not because of the app.

## Proposals (unnumbered)

- Add the change links to the pack's "Appointment reminders" confirmation step (email: both links; text: the reschedule link), with the
  pack bump, once lane 2 is not changing packs.
- Let the Default booking page choose "the booking link in Settings, Connections" explicitly, for a client that books through Calendly but
  also has calendars here (today any bookable calendar wins).
- A short "Waiting for the customer to confirm" chip on the Calendar's appointment panel (R5b-2's proposal, more useful now that reminders wait).

## Status

DONE_WITH_CONCERNS. Seven commits on `feat/automation-engine` (63afeed3 … fff03144), not pushed. Full gate green after one fix
(fff03144) found by the gate's first test:db; e2e 474/474 on its one run. Concerns above, the first new one (the reschedule hint) for the
controller's ruling.

# Fix round 1

Review `LEDGER\task-r5b-3-review.md` (Needs fixes: R1, I1, m1–m7). Rulings EN408 (R1), EN409 (m4), EN410 (m5). Migration 20261025001057
edited in place (unpushed). Not pushed.

## Commits

| Commit | Item |
|---|---|
| 26654e52 | R1 (EN408): the reschedule and cancel switches' hints say what is true today |
| 8df23be7 | I1: the booked step's Reschedule and Cancel links open in a new tab; e2e step inside the embed |
| 8d51e747 | m7: SEQUENCE in the calendar file |
| a432d047 | m1, m5 (SQL), m6, m2: the migration, pgTAP 95 → 117, the two int tests |
| f4b61a30 | m5 (EN410): Preferences' "Your saved link (<site>)"; e2e |

## What changed

- **R1 (EN408):** `allowRescheduleHint` reads "After booking, the customer's confirmation page links to a page with this calendar's open
  times. Add the Reschedule link to a workflow's message to send it too."; `allowCancelHint` the same shape ("… links to a page to cancel
  it; the person on the booking is told, and its reminders stop. Add the Cancel link …"). No pack touched (C200 carries the templates).
- **I1:** `AfterBooking`'s two change links get `target="_blank" rel="noopener"`; the token pages keep `frame-ancestors 'none'` and DENY.
  The embed e2e clicks Reschedule inside the cross-origin frame and gets a new page at `/b/reschedule/<token>` with "Pick a new day and
  time". The links open a new tab on the calendar's own page too, not only in the embed (one rule for both).
- **m1:** `engine_appointment_events`: while `held`, no `appointment.*` event at all (cancelled, no_show, completed, changed, booked
  again); the timeline lines are still written. A team's "confirmed" from any other status releases the hold (`appointment.booked` once,
  then `appointment.confirmed`; the "booked again" event is not added on top). On any move, an unused confirmation link's `expires_at`
  becomes `least(new start, created_at + 14 days)` (the rule it was made with), for staff moves as well as the link's.
- **m2:** pgTAP for S04 (`cal` turned off under a live link: reschedule closed, cancel open, a move changes nothing), S06 (a Deleted
  client's booking still to come: its cancel and reschedule links answer expired, the booking stays booked at its time) and S08 (client D's
  appointment through client A: BK006).
- **m5 (EN410):** `client_booking_path` only considers calendars when `clients.booking_url` is null, or the picked calendar: a saved
  Connections link stays `{{business.booking_link}}` (null path, `bookingLink` falls back to it) until the owner picks a calendar, then the
  picked one while its page takes bookings, and the saved link again if it stops (never another calendar). Preferences: with a saved link,
  the empty choice reads "Your saved link (calendly.com)" (the site, made on the server) and is preselected while nothing is picked; "The
  first calendar that takes bookings" is then not offered, because it and the saved link would be stored the same way (no calendar
  picked). The hint says a saved link stays until a calendar is picked.
- **m6:** `booking_page_book` marks a booker it did not match before `appointment_book` (`v_new`), then writes the booker's zone on that
  new contact only when it is a zone name the contacts check takes (`pg_timezone_names`, not 'Factory'; an offset such as '+05' is left out
  and the booking still goes) and the contact has none. A matched contact's zone is never written (EN368).
- **m7:** the calendar file has `SEQUENCE:0` when booked; a move's answer carries `sequence = moveSequence()` (seconds from
  2026-01-01 UTC, at least 1, inside a 32-bit integer until 2094), so a moved file with the same UID replaces the first in apps that follow
  RFC 5546. `BookAnswer.booked` gains `sequence` (the int shapes follow).
- **Carried, no change:** m3 to C200 (an email confirmation as well as the text when the box is ticked); m4 by EN409 to C201 (staff alerts
  by email or text, R5c).

## TDD and mutation evidence

- pgTAP first: the 22 new tests ran against the unchanged migration and 6 failed (m5: 21, 23; m1: 100, 102, 103; m6: 106). The m2 tests
  passed there, as tests for existing guards should. After the change: 117/117, `booking_page` 99/99.
- SQL mutants, each applied to the lane 1 database with `create or replace` and restored from `pg_get_functiondef`, the file run between:
  S04 killed (1 test), S06 killed (2), S08 killed (1), M5 (the saved-link condition removed) killed (2), M1a (the held guard on status
  events removed) killed (2), M1b (the expiry move removed) killed (1), M1c ("booked again" also after a release) killed (1), M6a (the
  new-contact check removed) killed (1), M6b (the `timezone is null` guard removed) **survived**: with `v_new` the contact was made by this
  booking's own `appointment_book`, so the guard can only matter in a same-instant race; kept as the no-overwrite guard. After the mutants
  the file passed again (117/117).
- Int: the two tests were changed after the SQL (whose behaviour pgTAP proved failing first, above). Their first run failed 2: the
  `{{business.booking_link}}` test still asserted the old rule, and the quiet-hours test's "then goes in her morning" half (an engine tick
  with a later `now` still held her text: the quiet-hours check does not follow the engine's injected clock). Both rewritten (below), then
  `booking-after.test.ts` 6/6 and `booking-page.test.ts` 10/10.
- Unit: the SEQUENCE test is new (moveSequence, the UID kept across moves); `tests/unit/booking`, `tests/unit/calendars` and
  `tests/unit/actions/calendars.test.ts` 69/69.
- The int quiet-hours test no longer sets a zone: Mara books in a zone where it is night and Lee in one where it is day; both contacts
  carry their booked zones; Lee's text goes at once, nothing goes by email, and Mara's run waits until 9 AM (noon on a Sunday) in her
  stored zone. The quiet-hours check does not follow the engine's injected clock, so "then goes in her morning" is proven by that time,
  not by a second send.

## Runs (fix round 1)

Lock `Worktrees\e2e.lock` (holder "lane 1 R5b-3 fix round 1 gate") 06:34:39 to 07:07:59 on f4b61a30, after waiting for lane 2's
Merge Audit D gate (it held the lock 05:24:57 to about 06:34; its processes were live on 3200). Stack 553xx, app 3100. Each step once.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok |
| test:db | 162 files, **7917/7917** pass (7895 + the 22 new) |
| unit | 292 files, **6271/6271** pass |
| int (verbose: `LEDGER\task-r5b-3-fix-1-int.log`) | **913/914**: `connectors-ghl-sms.test.ts` "the poll reads every page up to its bound and goes on from where it stopped" stored 900 of 1,000 in one tick (`expected 900 to be 1000`, line 306; 26.5 s). Not R5b-3's code (no connector file changed). CPU 41% right after; Roblox Studio and Chrome open. Alone once: **19/19**, that test 19.3 s. A load finding: the tick's time budget ended before the tenth page |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the ledger's mock files, as before) |
| build | pass |
| gen:types | no diff |
| e2e `booking-after`, `booking-page`, `calendar-settings` | **16/16** first run (3.0 min); no hydration warning in the server log |
| demo:reset | ok (and once more after the GHL file ran alone) |

## Concerns (fix round 1)

- A contact that the page's own lead capture made minutes before the booking ("Started a booking") counts as matched, so it gets no zone.
- Two moves of one booking in the same second would share a SEQUENCE (their DTSTAMP still differs).
- The new tab for Reschedule and Cancel applies on the calendar's own page as well as in the embed.

## Status (fix round 1)

DONE_WITH_CONCERNS. Five fix round 1 commits (26654e52, 8df23be7, 8d51e747, a432d047, f4b61a30) on top of fff03144, not pushed. Gate:
test:db 7917, unit 6271, int 913/914 (one load-timed GHL poll test, 19/19 alone), typecheck, lint, build, gen:types, e2e 16/16. m3 (C200)
and m4 (EN409, C201) carried with no change.

# Fix round 2

Re-review 1 (end of `task-r5b-3-review.md`): n1 and n2. Ruling EN413: accepted without a further re-review if both pins fail first.

| Commit (before the merge rebase) | Item |
|---|---|
| a648164c (rebased: d3e0ca93) | n1, n2: migration 20261025001057 edited in place (unpushed then), pgTAP 117 → 121, the int quiet-hours test |

- **n1:** `booking_page_book`: `v_new := v_contact is null or private.booking_lead_made(c.client_id, v_contact)`, so a contact the page's own
  lead capture made (still marked "Started a booking") takes the booker's zone, as it takes the name and email it lacked; the
  `timezone is null` guard stays. pgTAP: a lead saved through `booking_page_lead`, then a booking made in `Pacific/Honolulu`: the contact
  has `Pacific/Honolulu`. **Failed first** on the round-1 migration (have NULL). The int quiet-hours test now saves both bookers as leads
  through `leadOnPage` (both contacts read "Started a booking") before `bookOnPage`; with the round-1 line put back in the database it
  **failed** (`[null, null]`), with the change 6/6.
- **n2:** one pgTAP line: a waiting booking (ap8) cancelled, then set back to booked by the team, emits no `appointment.booked`. It passes on
  the right code; with the reviewer's F06 mutant (the `not v_held` dropped from "booked again") it **failed** (test 106), then the function
  was restored.
- `booking_after` 121/121, `booking_page` 99/99.

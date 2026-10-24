# Task R5b-2 report: the public booking page /b/<client>/<calendar>

Lane 1, `feat/automation-engine` from 86175a56 (origin feat 805c3368 + the ledger commit). Migrations `20261024174755_booking_page.sql` and
`20261024182452_booking_confirm_done.sql` (each made with `npx supabase migration new … </dev/null`). Built to the approved mockup
`design/mocks/r5/booking-page.html`. Not pushed.

## Commits

| Commit | What |
|---|---|
| c745b4e4 | feat(db): the migration (client link part, calendar switches and questions, counters, page view, partial lead, booking, confirm link, Booking spike), pgTAP `booking_page.test.sql`, generated types |
| 084c9654 | feat(booking): the page, the not-available page, the confirmation link page, `src/lib/booking/{server,actions,words}.ts`, headers, proxy exclusion, the service-role guard's pins, unit and integration tests |
| 2552da06 | feat(calendars): the booking rules step's three switches and questions; Copy link copies the real `/b/` link |
| 27347097 | fix(booking): a step's heading takes focus only when the step changes (StrictMode ran the effect twice on load); a price of $1,000 or more read "$1" on the booked step; a partial lead needs a genuine stamp but not the 3 s (typing is not a submit) |
| b5df668e | fix(db): a confirmation link whose booking the team confirmed first read "expired"; it reads confirmed (`20261024182452`, `booking_confirm_view` re-created from its only body, grants restated; a new migration rather than an edit of the committed one, as dispatch-common says) |
| a78c45e4 | fix(calendars): a question whose field was deleted since is dropped on save and on Duplicate (the database refuses it, and the step never showed it to untick); docs/demo.md names Northside's two booking links |
| 07271f74 | test(e2e): `booking-page.spec.ts` (5); a time found taken is no longer offered on the page, and the next times read short |

The fixes were found in self-review or by the task's own e2e and screenshots, before the gate.

## What was built

### Database (`20261024174755_booking_page.sql`, `20261024182452_booking_confirm_done.sql`; pgTAP `supabase/tests/booking_page.test.sql`, 73)

- **`clients.booking_slug`** (the client's part of the link): made from the name by a BEFORE INSERT trigger (`private.client_booking_slug`,
  security definer: a member making a client through row-level security must see every client's slug to pick a free one; it reads slugs
  only). Lower case, dashes, at most 50 characters from the name; a taken one or a reserved one gets `-<id>`. `t` and `confirm` are kept
  for `/b/t/` (R5b-3) and `/b/confirm/`. Unique; checked `^[a-z0-9]+(-[a-z0-9]+)*$`, ≤ 60. Existing clients were given theirs, oldest
  first keeping the plain name, with the clients audit trigger off for that one update (nobody changed a setting). Default `''`, so the
  generated Insert type stays optional and every existing insert keeps working. Demo: `northside-heating-air-demo` and so on.
- **`calendars`**: `search_listed` (off [A]), `confirm_new_bookers` (off [A]), `started_leads` (on [A]), `questions text[]` (≤ 5, keys of
  the client's own contact fields, 22023 otherwise). `calendar_save` re-created from its newest body (20261022200537), grants restated; the
  calendars audit trigger now lists the four columns.
- **Counters (EN368 #2), shared by every server:** `private.booking_hits` (client, calendar, kind `book` | `lead`, a **sha256 of the IP**,
  time). 10 booking tries and 20 partial leads an hour per IP [A]; 50 bookings (`appointments.booked_via = 'booking_page'`, cancelled ones
  too) and 50 partial leads a day (the last 24 hours) per calendar [A]. A refused try is not counted. Index `appointments_page_idx
  (calendar_id, created_at) where booked_via = 'booking_page'` for the cap and the spike. `ponytail:` counted without a lock, so tries at
  the same instant can pass a limit by a few.
- **`private.booking_page_open(calendar)`**: a personal calendar that is on, has its person, its service on (if any), and a client not in
  Deleted. Round robin, class and service menu wait for R5c, as the brief says.
- Service role only (revoked from public, anon, authenticated; definer; `search_path ''`; one signature each, pinned):
  - **`booking_page_view(client, calendar)`**: what the page shows (business name, logo from payment settings when https, the first
    location's phone, the calendar's name, description, length, price, place, max days ahead, the three switches, the questions with their
    labels, type and options, whether the client is status-only) or **null for everything else** (unknown client or calendar, off, a type
    not bookable yet, nobody on it, another client's link, a client in Deleted: the same null).
  - **`booking_page_take(calendar, ip)`**: null when the booking try may go on (and counts it), else `ip` or `calendar`.
  - **`booking_page_lead(calendar, {name, phone, email}, ip)`**: answers nothing. Switch off: nothing. Over a limit: nothing. Match by phone or
    email **inside the client**: never changed, never marked; it gets a timeline line and a task. No match: a contact (source `booking`, tag
    "Started a booking", no consent) whose **contact.created waits** (the insert is marked with `trifecta.booking_lead`, as the partner's own
    contact is; `engine_contact_created`'s WHEN clause re-created with both marks), so no workflow can message it. One lead a day per contact
    and calendar (`private.booking_leads`); a second post that day gives the lead's own contact only what it lacked (an email typed after
    the phone). Task: "Started a booking on <calendar>: follow up if they do not book", due in 1 hour [A], for the calendar's person.
  - **`booking_page_book(calendar, starts_at, booker, zone, evidence, confirm_hash)`**: the page asks for name, phone (E.164), email and, for
    a visit at the customer's address, the address (BK005 otherwise); the calendar's cap again (BK024); a contact a partial lead made and
    still marked gets what it lacked, loses the mark and gets its contact.created now; then **`appointment_book`** (booked_via
    `booking_page`; it re-checks the slot under the person's lock and matches the booker inside the client, never changing a match, and
    writes "Booked with details that differ: …"); the visitor's address into the appointment's `location_text`; the lead's tasks for that
    calendar done; **a new consents row per ticked box** (reminders: sms transactional; offers: sms and email marketing, **email only for a
    status-only client**, so funding never texts offers) with evidence `{appointment_id, calendar_id, ip, user_agent, at, wording_sha256}`;
    and, when Confirm new bookers is on and the contact has **no other appointment and no message**, the confirmation token's hash
    (`private.booking_confirms`, until the visit or 14 days [A]) and the channel (sms with the reminders box, else email). It answers
    `{appointment_id, contact_id, confirm}`; the page shows none of it.
  - **`booking_confirm_view(hash)`** (open | done | expired, the business, its phone, the title and times; null for a hash nobody holds) and
    **`booking_confirm_use(hash)`** (confirms a booked appointment once, before its time; true when confirmed, now or before).
- **Health "Booking spike"** (`private.health_check` re-created from its newest body, 20261024120147_google_busy.sql): a calendar's page
  bookings plus partial leads in the last day, at least 10 [A] and more than 5 times the daily average of the 7 days before [A]; a client in
  Deleted never counts. Key `booking_spike:<calendar>`, words name the calendar and the client, the fix says check the new bookings and
  leads, turn the calendar off or turn on Confirm new bookers. It clears by itself. The check also drops counters older than 8 days.

### The server side (`src/lib/booking/server.ts`, the one service-role file; `actions.ts` thin server actions; `words.ts` pure)

- `bookingView` (React `cache`), `freeTimes` (`calendar_slots_service`, ≤ 62 days), `pageMonth` (the asked month, else this one, or the
  next when this one has nothing left; from now to the calendar's last day; the arrows' months).
- **The load stamp:** `<load time>.<HMAC>` under `LINK_TOKEN_SECRET` with its own label (`booking-load|<calendar>|<time>`); a booking needs a
  genuine stamp of this calendar at least **3 s [A]** and at most 12 h [A] old; without a secret the page takes no booking (fail closed).
- **A booking (`bookOnPage`), in this order (pinned in `tests/unit/admin-client-guard.test.ts`):** the post's Origin must be the app's;
  zod (name, phone normalised to E.164, email, zone, the questions' answers checked against their options and types, notes ≤ 1,000);
  the view; a **filled honeypot gets the booked answer and nothing is stored or counted**; the stamp; **`booking_page_take` (counted
  per IP in the database)**; then **`busyBeforeBooking`** (R5b-1's one Google request, which asks nothing when the business turned busy
  times off: `engine_busy_people` is empty); then **`booking_page_book`**. BK001 answers "That time was just taken; here are the next
  ones." with the next 6 free starts within 14 days; BK024 "This page cannot take more bookings today"; CR020 (a card or SSN in the notes)
  asks to leave them out; anything else is one plain sentence and the code in the log. **The answer is the same whoever the booker is:**
  the time they chose, its end, their zone and how reminders come (their own tick). The confirmation link goes in `after()`, so no
  booker waits on it or can time it.
- **The confirmation link** (`sendConfirm`): `readRecipient` + `sendOneOff` through `scopedDb` (message_begin's send gate, quiet hours,
  closed days hold it), by text with the reminders box (content class appointment), else by email; a text the gate refuses goes by email.
  The link is `{{event.link}}` with the stored copy masked as "[confirmation link]" (EN14).
- **The partial lead (`leadOnPage`)**: same origin, honeypot, a genuine stamp, a valid phone or email; answers nothing.
- The caller's IP is the platform's first `x-forwarded-for` entry; it goes only to the counters (hashed in SQL) and the consent evidence.
  Nothing logs an address, a name, an IP or a token.

### Screens

- **`/b/<client>/<calendar>`** (`src/app/(public)/b/[client]/[calendar]/page.tsx`, `src/components/booking/booking-flow.tsx`,
  `business-bar.tsx`), one step at a time in a 32 rem card, as the mockup's narrow layout (its 1440 frame shows the three steps side by
  side only for review):
  - the business bar (logo or its first letter, name, Call with the number when its first location has a phone); the service's name (h1),
    length, price ("$89, nothing to pay now", "Free", none), place ("At your address", "By phone", "Video call", the in-person address),
    description;
  - **the month**: a WAI-ARIA date grid, one tab stop (roving), arrows by day and week, Home and End to the week's ends, Enter picks; days
    with times shaded; each day named in full ("Friday, October 23, open", "…, fully booked", "Today, …"); the previous and next month;
  - **the zone**: "Times shown in Eastern Time · change": the visitor's zone is detected in the browser and the page moves to `?tz=`; change
    opens a select of every zone ("Chicago (Central)");
  - **the times** grouped Morning, Afternoon, Evening (3 a row, 2 under 360 px), toggle buttons; Continue with the time;
  - **the details**: the chosen time with Change; full name, mobile phone, email, address for a visit at the customer's; the calendar's
    questions (multi-select as checkboxes, dropdown and yes/no as selects, number, date, text); "Anything we should know? (optional)"; the
    hidden honeypot; **two separate unticked boxes** under "Texts and emails (neither is needed to book)" with the note that reminders come
    by email without the first; Book this time;
  - **You're booked**: when (their zone), what, where, reminders (by text and email / by email), "If we send you a link to confirm this
    booking, use it so your time is kept." when the calendar confirms new bookers (shown to everyone, so it says nothing about the booker),
    Call. No links (R5b-3).
  - A taken time: back to step 1 with the next times as buttons; the details typed stay; the taken time is no longer offered.
  - Each step's heading takes focus when the step changes; a polite status line says what changed; one h1.
- **The not-available page** (`not-found.tsx`): the same 404 for every link that books nothing.
- **`/b/confirm/<token>`**: opening changes nothing (a link scanner GETs it); "Confirm my booking" posts (a server action, then the page
  again). Confirmed: "Your booking is confirmed" with the time. Unknown, expired, used up on a cancelled booking: "This link has expired",
  with Call when the link is the business's.
- **Settings → Calendars**: a personal calendar's line under its name is its link (`<app>/b/<client>/<calendar>`), which **Copy link copies**;
  round robin, class and service menu still say "Booking page coming soon"; Copy embed says "embed code coming soon" (R5b-3). The booking
  rules step has "The booking page": Let search engines list this page, Confirm new bookers, Save people who start a booking as leads (each
  with a hint), and "Questions the booking page asks" (the client's contact fields, at most 5).

### Headers, proxy, guards

- `next.config.ts`: `/b/:path*` gets PRIVATE_LINK minus `X-Robots-Tag` (the page's own robots meta: noindex unless the calendar lets search
  engines list it) and with `Referrer-Policy: same-origin` (as the partner pages: a native form post keeps its Origin; never tells another
  site the address); `/b/confirm/:token` keeps `noindex, nofollow`. Cache-Control `private, no-store`, CSP `frame-ancestors 'none'`,
  `X-Frame-Options: DENY` stay (R5b-3 changes the embed).
- `src/proxy.ts`: `/b/` skips the proxy (`b(?:/|$)`); `tests/unit/proxy-matcher.test.ts` lists `/b/…`, `/b/confirm/tok`, `/b`, and `/bx`,
  `/billing` still through it.
- `tests/unit/admin-client-guard.test.ts`: `src/lib/booking/server.ts` is the one new service-role file; its uses are pinned
  (`BOOKING_DIRECT_CALLS`: the six booking definers, `calendar_slots_service`, handed to `readRecipient` and `sendConfirm`), the order
  take → busyBeforeBooking → book is asserted, and the pages, components, actions and words never hold the service role.

## TDD and mutation evidence

- The migration was written before its pgTAP file (said plainly); the file then ran green after test fixes (a reserved word as a column
  alias, a `proconfig` literal, grants on the fixture table), and one real bug in the SQL: a CASE inside plpgsql's IF condition read its
  THEN as the IF's (parenthesised). SQL mutations, each applied to the local database and restored after:

  | Mutation | Killed by |
  |---|---|
  | M1 no per-IP limit (`booking_take`) | tests 13, 16, 39 |
  | M2 lead matched across clients | the file dies (the activity's FK to another client's contact) |
  | M3 a status-only client's offers by text too | test 71 (funding: email only) |
  | M4 service menu calendars on the page | test 8 (the null answers) |
  | M5 Confirm new bookers for anyone | tests 58, 63 |
  | M6 a lead fills a matched contact's empty fields | survived at first; a test was added (a contact the lead did not make, matched twice), then killed (test 35) |
  | the confirm view's state (b5df668e) | its new test failed before the migration, passed after |

- Unit (`tests/unit/booking/words.test.ts`, 8; calendar list, wizard and actions tests) and integration (`tests/integration/booking-page.test.ts`,
  7) were written after the code; their mutation: `busyBeforeBooking` moved before the IP count failed "the try is counted per IP before Google
  is asked" (a freeBusy request was made), restored. The unit pins for headers, proxy and guard were seen failing before the code.
- Integration covers: the booking end to end with consent rows and their evidence, and the engine's `appointment.booked` answering with
  the HVAC reminders template unchanged (Bo, no box: the email; Mara, the box: her text or, at night, nothing by email); the race for the last
  slot (two posts at once: one booked, one "just taken" with the next times, one appointment); known and new bookers' identical answers
  and the known contact unchanged with "Booked with details that differ: …" and a new consent row; the partial lead (marked contact, task, no
  event, no message, no consent; its booking closes it and emits contact.created once; the switch off saves nothing); honeypot, a stamp
  1 s old, a forged stamp and another site's post (nothing stored, nothing counted); the per-IP count before Google (no freeBusy request)
  and busy times off (no request); Confirm new bookers (the masked email, the GET changes nothing, the button confirms, a known booker gets
  none).
- e2e `tests/e2e/booking-page.spec.ts` (5, under the lock): the page at 1440 and 375 with axe at each step and no sideways scroll at 375, a New
  York visitor's times in Eastern Time and a change to Central, a keyboard-only booking (Tab to the month, an arrow, Enter, Tab to a time,
  Enter, Continue, the details typed, the reminders box with Space, Book), the taken-time recovery, a partial lead the owner sees with its
  tag, task and timeline line, Settings' Copy link (clipboard) and the search engines switch turning the robots line to "index, follow",
  and four links that book nothing reading the same 404 page. Every word on screen passes claimProblems. Its first runs found test faults
  only (the pack already holds "Diagnostic visit", so its service is priced instead of added; today may have no morning; "Email" also
  matched the offers box's words) and one page fact: after the move to the visitor's zone the browser keeps two identical robots lines (the
  server sends one; checked with curl as a browser and as Googlebot, listed and not).

## Gate (lock holder "lane 1 Task R5b-2", taken 14:54 when lane 2 released it)

Focused e2e and the screenshots first, then the full gate.

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (14 packs; demo workspace as before) |
| test:db | **PASS, 159 files, 7,742 tests** |
| unit | **6,172 / 6,172 (282 files)** |
| int | **894 / 894 (85 files)**, 15:09–15:29 |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones) |
| build | OK (Next 16.4.2; `/b/[client]/[calendar]` and `/b/confirm/[token]` dynamic) |
| gen:types | no diff |
| FULL e2e | **463 / 463 passed, 42.1 min**, first run (15:30–16:12; the warm-up built 97 of 97 pages, `/b/0/0` and `/b/confirm/0` among them) |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | done; `private.health_check()` then left no problem open; lock removed 16:13 |

## Screenshots (LEDGER `design/built/r5b-2/`)

pick, details, booked, taken, unavailable, confirm, confirm-expired (each 1440 and 375), settings-list and settings-booking-rules (1440 and
390): 18 files, an HVAC client named as the mockup's with its owner's calendar (Mon–Sat 8 to 5:30 Chicago, every 90 minutes, $89, at the
customer's address, asking Equipment type). Made by a temporary spec (deleted, never committed). The "N" circle is Next's development badge.
The steps match the mockup's cards one at a time (its narrow layout); differences below.

## Deviations (with reasons)

1. **The consent wording is per kind of client in code (`consentWords`)**, not a new pack field: packs have no consent wording today, and a
   pack field would bump every pack's version (and lane 2's). Status-only clients (funding, credit repair) get "Email me news and updates …
   by email" and their offers box writes the email row only (funding: no booking texts about offers). Each box's exact words are hashed
   into its evidence.
2. **Calendar-specific questions are the calendar's choice of the client's contact fields** (the pack's fields once applied), at most 5, all
   optional; the answers go into the appointment's notes ("Equipment type: AC"), never into a contact's fields (a match is never changed;
   a new contact's fields could come later: proposal).
3. **The page asks for name, phone and email** (the approved mockup marks all three required); the database's own booking still takes a phone
   or an email for staff.
4. **`Referrer-Policy: same-origin`** on `/b/` instead of no-referrer (as the partner pages): with no-referrer a native form post sends
   "Origin: null", which Next's server action check refuses. The address is still never sent to another site.
5. **One step at a time** at every width (the mockup's 1440 frame shows the three side by side for review only, its mockbar says so).
6. **The client's link part** (`booking_slug`) is new: clients had no slug (R5a-2's note). It is made from the name; editing it in Settings
   is not built (proposal).
7. **A partial lead's contact.created waits for its booking** (then it is emitted once): "no messages" means no workflow may start for a
   person who only typed a phone. A matched contact is never tagged (a tag would start workflows on someone else's record).
8. **The per-calendar cap counts the page's bookings, cancelled ones too, over the last 24 hours** (not attempts, so failed tries cannot
   block a business's real customers); the per-IP limit counts attempts.
9. **"Confirm new bookers"**: the appointment stays `booked` (unconfirmed) until the link's button sets it `confirmed`; nothing else changes
   (reminders still go). "No other history" = no other appointment of any status and no message.
10. **The not-available page is a 404** for every variant; Next adds `noindex` to it.

## Concerns for later tasks

- **Consent on someone else's behalf:** as the spec says, ticked boxes always write new rows, even for a matched contact, so a visitor who
  types a known customer's phone and email can grant marketing consent in their name (evidence keeps IP and user agent). Confirm new bookers
  does not cover a known contact. Lawyer packet item, with the IP recording.
- The two counters' limits are approximate under exactly simultaneous tries (no lock; `ponytail:` note).
- R5b-3: the booked step has no links yet; `/b/t/` and `confirm` are reserved slugs; frame-ancestors for the embed must change only `/b/`
  (next.config's BOOKING_PAGES); the redaction patterns (redact.ts and private.redact_text) do not know `/b/confirm/<token>` yet (the stored
  message masks it; a copy pasted elsewhere would not be).
- After the move to the visitor's zone (a client navigation) the browser holds two identical robots meta lines; the server sends one.
- The booking page reads the business phone from the first location (as `{{business.phone}}`), not payment settings' business phone.
- Health problems stay visible across agencies (C191), Booking spike included.

## Proposals (unnumbered)

- Let owners edit the client's link part in Settings (and keep the old one redirecting).
- Write a new booker's answers into their contact's fields too (never a matched contact's).
- A per-IP lock or a token bucket if the limits must be exact.
- Show "Waiting for the customer to confirm" on the Calendar's appointment panel for a booking with a pending confirmation link.

## Status

**DONE_WITH_CONCERNS** (concerns above; none blocks a review). 7 commits on 86175a56, unpushed: c745b4e4, 084c9654, 2552da06, 27347097, b5df668e, a78c45e4, 07271f74. Screenshots in `design/built/r5b-2/` are left uncommitted for the controller. `progress.md` shows as modified in the worktree; this task did not touch it.

## Fix round 1 (task-r5b-2-review.md; Ruling EN399)

`20261024174755_booking_page.sql` was edited in place (unpushed, on no shared database; EN399 allows it). Functions were re-created from
their newest bodies with grants restated, and `private.redact_text` came from 20261017014903. The migration was re-applied with
`db reset --local`, `seed:packs` and `demo:seed`. m1, m5 and m9 are left as ruled.

### Commits

| Commit | Fix | What, and the test that failed first |
|---|---|---|
| 3531cc1b | R1, I1, m2, m3, m4, m6, m7 (SQL) | Every SQL change is in one file, so this is one commit. **R1:** `private.redact_text` masks `/b/confirm/<token>` ("[confirmation link]") and `/b/t/<token>` ("[booking link]", reserved for R5b-3). Both the scheme and the bare forms are masked (`/` or `%(25)*2f`), they come after the other kinds, and they use the same 255 cap. A calendar's public `/b/<client>/<calendar>` link stays as it is. **I1:** a card or SSN shape (`private.mask_sensitive(x) <> x`) in name, email, address or notes is **CR020 at the top of `booking_page_book`, before any matching**. `booking_page_lead` keeps nothing for one. **m3:** `booking_confirms.sent_via`, `send_code`, and `public.booking_confirm_sent(p_client_id, p_appointment_id, p_channel, p_code)` (service role, through `scopedDb`). A link that did not go writes one timeline line: "The link to confirm the booking "…" could not be sent. Confirm it with the customer." **m4:** this is the referral rule. A ticked box on a channel whose newest row (any purpose) is revoked writes `revoked`, with `{"asked": "granted", "kept": "an earlier opt-out stands"}` in its evidence. **m6:** the trigger makes the link part itself. On insert it takes `pg_advisory_xact_lock` per name and ignores a member's own value; on update it keeps the old value for a member. **m7:** booking clears the mark and the lead tasks of every lead of that calendar the booker matches by phone or email. `private.health_check` clears a lead older than 30 days [A] (mark, task, row). pgTAP `booking_page` went from 73 to **94**. On the round-0 database: R1 ×3 and I1 ×3 failed, and m3 died because its function did not exist. Mutants, each killed: MA (no "no message"), MB (no `booking_lead_made` on the booking path), MC (no `status = 'booked'` in `booking_confirm_use`), MD (no floor of 10), m4 (always granted), m6 (member update kept), m7 on booking (mark kept) and m7 at 30 days (rows kept), I1 (no check). |
| 191ff875 | R1 (TS) | The `redact.ts` twin, in the same order. Unit: the same cases as the SQL test, and the 255-cap table gains `b/confirm` and `b/t`. Both failed before the change. |
| 03ed15eb | I1 (TS) | `holdsSensitive` (`findSensitive(fold(text))`, as `redact.ts`) checks name, email, address, notes and every answer. It runs before the stamp, the count and the match, and returns `BOOKING_WORDS.sensitive`. `leadOnPage` drops such a lead. Int: a known and a new booker with a card-shaped name, and an SSN in the notes, get the same refusal; there is no contact, no appointment and **no counted try**. With the TS check removed the test fails (3 tries counted). |
| 446c737c | m3 (TS) | `sendConfirm` falls back to email only when `emailInstead` (the gate's offer), and records the outcome through `booking_confirm_sent`. Int (demo agency; the contact's zone set to one where it is 1 to 7 PM): **by text** with the reminders box; **the offered email** when texting is not approved (A2P submitted); and an address that bounced for good, which records `EMAIL_BOUNCED` plus one timeline line. On the old behaviour (fallback on any failure, no record) the test fails. |
| 836b39d3 | I2, m8 | One commit, because both change `booking-flow.tsx`. **I2:** a new month or zone no longer re-mounts the page (state is reset from the props). The zone select only chooses; **Show times** or Enter applies it. Focus returns to "change" after a zone change, and after a month change to the arrow used (or the other one, or the month's title, when that one is now off). **m8:** the honeypot is `bk-leave-empty` ("Leave this field empty"), with `autocomplete="off"` and `data-1p-ignore`/`data-lpignore`. It stays `aria-hidden` and at `tabindex -1`, and the request's key is `trap`. e2e: a keyboard-only step: Tab to change, Enter, ArrowDown twice (the address does not move, focus stays on the select), Tab to Show times, Enter. The zone is the new one and focus is on change. Then Next month and Previous month keep focus on an arrow. The honeypot's attributes are checked. On the round-0 component the spec fails (no Show times). |
| 0c5a8bec | m6 (test) | Int: two clients of one name made at the same moment. One is held open in its own session (CLI, `pg_sleep`), the other goes through the API. Both are made, the second's link part has its id. Without the lock the second fails with 23505. |

### Runs (lane 1 stack, after `db reset --local`, `seed:packs`, `demo:seed`)

| Check | Result |
|---|---|
| pgTAP, focused | booking_page (94), send_gate (the redaction twin's file), rls, schema, access, calendars, calendar_settings, calendar_page, appointment_book, apply_pack, client_trash, google_busy, agency_hq_summary, release_safety, email_and_alerts, signing, invoices_run, team_alerts: **18 files, 1,218 tests, PASS** |
| unit (whole, under the lock) | **6,173 / 6,173 (282 files)** |
| int, focused | booking-page (now 10), calendars, google-busy, partner-referrals: **37 / 37** |
| typecheck | clean |
| lint | 0 errors, 2 old warnings |
| gen:types | no diff after the commit (`booking_confirm_sent` added in 3531cc1b) |
| e2e (under the lock, 16:46 to 17:01) | booking-page.spec **5 / 5**, calendar-settings.spec **5 / 5**; then `demo:reset`; lock removed |

The whole int and e2e were not re-run in this round; the merge gate is the check of record.

### Screenshots

New: `zone-open-1440.png` and `zone-open-375.png` (the zone select with Show times), left uncommitted. The other 18 do not change visibly:
the honeypot is off screen, and the zone control looks the same until it is opened.

### Notes

- Fix round 1 needed two SQL-side changes in one migration file, so per-fix commits are SQL in one commit and TS per fix.
- m4 writes a `revoked` row for a ticked box on an opted-out channel. Its evidence says what was asked, so the request is kept, and the
  newest row stays revoked. It follows the referral rule, which reads the channel's newest row of any purpose.
- m6: a member's update of `booking_slug` is silently kept as it was. A rename tool, if one is wanted, would run as the service role.
- I1's SQL check covers name, email, address and notes. Each answer to a question is a line of the notes, so it is covered. The phone is
  checked as E.164 only: a 15-digit number is a phone number there.

Status: **DONE**. 6 commits on 07271f74, unpushed: 3531cc1b, 191ff875, 03ed15eb, 446c737c, 836b39d3, 0c5a8bec.

## Fix round 2 (task-r5b-2-re-review-1.md; Ruling EN401)

The booking migration was edited in place again (unpushed). Each function was re-applied locally while building. At the merge it was
re-stamped as `20261024223817_booking_page.sql` (see merge-r5b-2-report.md) and applied by the merge gate's `db reset`. Hashes are after the
rebase onto origin feat a4755f3f.

| Commit | Fix | What, and the test that failed first |
|---|---|---|
| a71e23d5 | RI1 | The m7 clean-ups run under `engine.bulk`, which `engine_emit` honours; the earlier value is saved and restored. One clean-up runs at booking time: other lead contacts lose the mark, their tasks close and their rows go. The other is health_check's 30-day clear. So no `contact.tag_removed` or `task.completed` starts a workflow for someone who only typed a phone or an email. pgTAP: neither lead has any `automation_events` row (4 before the fix). |
| be8147ff | n1 | Each ticked box is judged against its own purpose's newest row. A marketing-only revoke never turns appointment texts off; a STOP revokes both sms purposes, so the m4 test now stores both, as a real STOP does. pgTAP: a marketing-only revoke, then the reminders box gives `granted` (`revoked` before). |
| 2ea31dd3 | n2 | One lock covers every new link part (`ponytail:` it serialises client inserts, a few ms each). The fallback is checked too: `<name>-<id>`, then `-<n>`, with the name part cut to 30 characters so it fits 60. pgTAP: a client already holding the next id's fallback; the third client of the name died with 23505 before. |
| f0616cf2 | n4 | SEND_UNKNOWN reads "may not have been sent" on the timeline and in the log. pgTAP: the line read "could not be sent" before. |
| f6847ed2 | n3 | "change" takes focus as soon as the zone panel closes (`requestAnimationFrame`), before the new times arrive; the effect focuses it again after. booking-page.spec holds the RSC request 3 s and expects focus on "change" within 1 s. On the commit before (component of f0616cf2) it failed at that line; on f6847ed2 the spec passed 5 / 5. That run happened under the merge lock, before the rebase. |

Runs: pgTAP booking_page **99 / 99**. The whole gate (merge-r5b-2-report.md) covers everything else: test:db 7,800, unit 6,257, int 908,
typecheck, lint, build, gen:types, the whole e2e and audit.

Status: **DONE** (see merge-r5b-2-report.md for the push).

# Task R5b-1 report: Google busy times block booking slots

Lane 1, `feat/automation-engine` from c6db351b + e8e38886 (the brief commit). Migration `supabase/migrations/20261024120147_google_busy.sql`
(made with `npx supabase migration new google_busy </dev/null`). Not pushed.

## What exists (mapped first, as the brief asks)

| Question | Answer, from the code |
|---|---|
| Google per client or per person? | **Per client.** `connections` has `unique (client_id, provider)`; one Google row per client, connected by an owner or admin (`connected_by`) or through an invite link; `account_ref` holds the Google account's verified address (EN96). There is no per-person Google connection. |
| Does an in-app booking write an event to Google? | **No.** The spec's "bookings already write to the primary calendar" is not true today. Only the workflow step "Create a calendar event" (`calendar.create_event`, Task 22, `executors.ts` `createEvent`) adds an event, with the id `trc<client>a<appointment>` (EN105) and the private property `trifecta`. No pack template uses that step. |
| Tokens | The refresh token lives only in Vault (`conn_google_<client id>`), read through `connection_secret_read` for one call; an access token lives in memory for one tick (`googleAccessToken`, a WeakMap per `ScopedDb`). |
| The poll | pg_cron `engine-tick` → `POST /api/engine` → `runEngine` claims due connections (`engine_claim_polls`, 120 s lease). `googlePoll` (`polls.ts`) runs every 5 minutes plus up to 1 minute of jitter: the Calendar part (`events.list` on `primary` with a sync token, `calendar.events` scope) and the Business Profile part. An auth answer marks the connection (`connectionFailed`; carry 8b takes one permission away for a scope failure). |

Consequence for the design: "a person's Google" is the client's one Google connection seen per person. That connection asks Google about
each person by their address in the app (their primary calendar's id). Google shows the connected account's own calendar and the calendars
shared with it (in a Google Workspace, colleagues' free/busy by default); for anyone else Google answers `notFound` and that person reads
"Google busy times: not connected" (in-app hours only). A per-person connection (GHL's model) would be its own task (proposal below).

## Commits

| Commit | What |
|---|---|
| f271317e | feat(db): the migration, pgTAP `google_busy.test.sql` (58), rls/schema/access matrices list `calendar_busy`, generated types |
| b04f8ed1 | feat(engine): the busy scope, `busy.ts`, the poll's part, the fresh read before Book and Move, BK023, the daily email, describe words, the Calendar mock's freeBusy and windowed events.list, unit and integration tests, pins for the new scope (unit, int, e2e connections.spec) |
| 19032571 | feat(calendars): Settings → Calendars and My availability words, banners and per-person status; `GoogleConnect` label; go-live doc; unit words test; e2e `google-busy.spec.ts` (2) |
| a1945698 | fix(engine): any 403 on busy times takes only the busy permission away (carry 8b), never the whole connection (found in self-review) |
| 5e2b4229 | fix(engine): the service-role client stays in the action (`busyBeforeBooking` takes a scopedDb); `actions/calendars.ts` and `engine_busy_alerts_due` added to the admin-client guard's reviewed lists (found by the full unit run) |

Status: **DONE**. 5 commits on e8e38886, 37 files, +2,130 / −35 (code, tests and docs). Not pushed.

## What was built

### Scope [R]

- `https://www.googleapis.com/auth/calendar.events.freebusy`, "See the availability on Google calendars you have access to"
  (developers.google.com/workspace/calendar/api/auth, read 2026-10-24). `freeBusy.query` accepts it
  (developers.google.com/workspace/calendar/api/v3/reference/freebusy/query, read 2026-10-24: POST `/calendar/v3/freeBusy`, body
  `timeMin`, `timeMax`, `items[].id`; answer `calendars.<id>.busy[]` start/end or `errors[]` with reasons `notFound`, `internalError`, …;
  at most 50 calendars; no documented range limit).
- Why not `calendar.freebusy` (the brief's first choice): Google describes it as "View your availability in **your** calendars", so it
  could block only the person whose Google account is connected, never a colleague whose calendar the account sees. Why not
  `calendar.readonly`: it reads every event's details. Both freebusy scopes are availability only.
- `GOOGLE_SCOPES.busy`; Connect Google (the card and invite links) now asks for Gmail, Calendar and busy times. The card's Allowed line adds
  "keep busy times in Google Calendar out of booking times"; a connection made before reads "Not allowed: keep busy times … Connect Google
  again to allow it." The card's text adds "Times that are busy in Google Calendar are left out of booking times; only busy or free is read,
  never what an event is."

### Database (`20261024120147_google_busy.sql`; pgTAP `supabase/tests/google_busy.test.sql`, 58)

- **`public.calendar_busy`** (client_id, user_id, `busy tstzmultirange`, `seen`, `fetched_at`; PK (client_id, user_id)). Busy ranges only:
  no title, guest or description. RLS: members SELECT their client's (`accessible_client_ids`, so aal2); authenticated SELECT only; the
  service role writes. Listed in rls.test, schema.test (grant matrix) and access.test fixtures.
- **`private.google_busy_on(client)`**: the Google connection is `connected` with the busy scope. Busy ranges count only then, so a revoked
  token (status `invalid`) or a connection without the scope leaves booking times on in-app availability only.
- **`private.calendar_slots_for`** re-created from its newest body (20261022200537): a candidate start is also blocked when the person's busy
  multirange overlaps `(start − before − after, start + length + after + before)`, exactly the appointment test. New reason "Busy in Google
  Calendar" when every start left that day (asked, not too soon or late, the day not at its cap) is busy; members (role authenticated) read
  it, anyone else (the booking page, superuser) reads "Fully booked".
- **`public.appointment_book`** re-created from its newest body (20261024031503), same signature, grants restated: the first pass goes through
  the engine (so the service role gets BK001); in a member's second pass (EN373) a person busy in Google is skipped like one with an
  appointment, and when that is all that stands in the way the answer is **BK023** "That time is busy in Google Calendar. Pick another time."
  (never booked anyway). `appointment_move` is unchanged: it re-checks through the engine (BK001).
- **`public.engine_busy_people(client, calendar?)`**: who to ask about (people on calendars that are on, plus anyone with hours of their own
  for My availability; one calendar's people for a booking), their address in lower case, and the window in days (the longest
  `max_days_ahead` of the client's calendars that are on, 1 to 62). Nobody while busy times do not count.
- **`public.engine_busy_save(client, from, to, people jsonb)`**: replaces each person's ranges inside the window with Google's answer (clipped),
  keeps those outside (a booking's one-day read keeps the rest), clears the window for a calendar Google did not show, drops ranges that
  ended over a day ago, skips anyone who is not one of the client's people. 22023 for a window over 63 days or empty.
- **`private.google_busy_broken()`**: Google stopped a connection that had the busy scope, for a client not in Deleted, not a demo agency's,
  with a calendar that is on and has people.
- **`private.health_check`** re-created from its newest body (20261024010300_business_audit_worker.sql): problem `google_busy:<client>`
  "Google busy times for <client> stopped: its Google connection needs to be connected again." with the fix in words; it clears itself.
- **`private.busy_alerts`**, **`public.engine_busy_alerts_due()`**, **`public.engine_busy_alert_sent(client)`**: one email a day [A] (the
  client's zone) to the agency's owners, claimed before it goes.
- Every new or re-created function: security definer, `search_path = ''`, revoked from public/anon/authenticated (and service_role where it
  is private), one signature each (pinned).

### Engine and connector

- **`src/lib/connectors/google/busy.ts`** (new):
  - `readFreeBusy`: freeBusy's answer per id, or null for a calendar Google answered with errors (not seen).
  - `eventBusy`: the connected account's own events as free/busy would count them (not cancelled, not "transparent", not declined by the
    account; all-day events in the calendar's zone, across clock changes), **leaving out the events this app added for the client's
    appointments** (`ownEvent`: the EN105 id `trc<client>a<appointment>`), so an appointment never blocks twice and one moved or cancelled
    here never keeps blocking its old hour.
  - `fetchBusy`: everyone through freeBusy (50 calendars a request); the connected account's own calendar (the person whose address is
    `account_ref`, when the connection also has `calendar.events`) event by event through `events.list` with `fields` limited to id, status,
    transparency, start, end and the account's own response, never titles or guests.
  - `refreshBusy`: the poll's part, from now for the window.
  - `busyBeforeBooking`: the day around a booking (±24 h) for the calendar's people, read again just before the booking; Google down or
    slower than 4 s [A]: books on the saved busy times, the booker is told nothing, the log says `google busy: booked on the busy times
    already saved` with a code and ids.
  - Errors: `BUSY_SCOPE_MISSING` (403 insufficientPermissions), any other 403 or a 401 → carry 8b takes only the busy scope away (Gmail and
    calendar events keep working); rate limits are 429s.
- `polls.ts` `googlePoll`: a third part after Calendar and reviews, with the reviews part's rules (a database failure is logged, anything
  else is the poll's).
- `run.ts` `busyAlerts`: after the "Workflow failing" alerts, the same channel (the agency's alert client's email account), subject "Google
  Calendar needs connecting again for <client>", a link to the client's Connections page. "Through the send gate": the house path for team
  emails is this alert channel (the contact send gate is for contacts' messages); no staff, no contact data.
- `actions/calendars.ts`: `bookAppointment` and `moveAppointment` call `busyBeforeBooking` first (the calendar is read through the
  member's own session, so the service role is used only for a client the member reaches). `CODE_MESSAGES.BK023`.
- `describe.ts`: words for BUSY_SCOPE_MISSING and BUSY_ANSWER_INVALID.

### Screens

- **Settings → Calendars** (every tab, owners and admins) and **My availability** (everyone) show the client's Google busy times state
  (`src/components/calendars/google-busy.tsx`, words in `src/lib/calendars/busy.ts`):
  - no Google: "Booking times come from each person's hours in the app only. Connect Google to keep busy times in Google Calendar out of
    them." (+ a Connections link for owners and admins);
  - connected before busy times: a banner "Reconnect Google to block busy times. Until then, booking times come from each person's hours in
    the app only." with a **Reconnect Google** button (`GoogleConnect` with a `label`);
  - Google stopped the connection: a "Fix this" banner "Google stopped the connection, so busy times in Google Calendar no longer stay out
    of booking times. Until it is fixed, booking times come from each person's hours in the app only." with **Fix this** (to Connections);
  - on: "Busy times in Google Calendar stay out of booking times. They are read through <account>, which sees its own calendar and those
    shared with it (such as colleagues' in the same Google Workspace). Someone it cannot see shows "not connected" and is offered on their
    hours in the app only."
  - Staff get the words and "Ask an owner or admin to …", never a button.
- **Each person** on a calendar's people step (every team member in "Who takes bookings", and the chosen person of a personal calendar) and
  the signed-in person on My availability: "Google busy times: on" / "not connected" / "needs reconnect" (on only once Google has shown
  their calendar through the connection).

### Docs

`docs/go-live.md`: the scope on the OAuth consent screen (sections 9 and 11 (d)), and the one release step: add the scope before the
deploy, then press Reconnect Google on each connected client (a release step, not now; Google Cloud settings not touched).

## TDD and mutation evidence

- pgTAP: the migration was written before `google_busy.test.sql` (said plainly); the file then passed 58/58 and these mutations, each applied
  to the local database and restored, were killed: (M1) the old slot engine without busy: 12 tests; (M2) the old appointment_book without
  the BK023 check: tests 31, 32, 34, 35, 37; (M3) busy without the buffers: test 14; (M4) the reason named to every role: tests 22, 24, 30.
- Unit (`tests/unit/connectors/google-busy.test.ts`, `tests/unit/calendars/busy.test.ts`): mutation "the app's own events are not left out"
  failed the unit test and the integration test "own calendar".
- Integration (`tests/integration/google-busy.test.ts`, 6): mutation "bookAppointment without the fresh read" failed "a booking reads the
  day again" (it booked the time Google had just made busy).

## EXPLAIN bound (R5a-1's 50k seed plus busy ranges)

R5a-1's shape in a rolled-back transaction: one client, 3 people (Mon–Sat 8–5), a service-menu calendar 60 min every 30, notice 120, cap
40, max 8; 50,000 appointments (49,400 past, 600 ahead, 10 % on no calendar, 1 in 12 cancelled); a connection with the busy scope and each
person busy 2 hours of every 9 over 62 days (166 ranges each). `private.calendar_slots_for(menu, now(), now() + 30 days, 'America/Chicago')`:

| | Starts | Timed calls |
|---|---|---|
| busy times on | 659 starts, 6 reason days | 42.3 / 38.1 / 40.8 ms |
| busy times off (connection stopped) | 923 starts | 25.8 / 34.2 ms |

The busy probe is one primary-key row per candidate and a multirange overlap; the R5a-1 bound (38 ms) holds within a few ms.

## Gate

Under `Worktrees\e2e.lock` (lane 1, R5b-1) from 08:57 to 10:10 EDT, after lane 2's C172 gate released it (07:48 to 08:57). Focused e2e and
the screenshots first, then the full gate.

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (14 packs; demo workspace as before) |
| test:db | **PASS, 158 files, 7,642 tests** |
| unit | first run 6,147 / 6,149: `admin-client-guard.test.ts` (2) named `busy.ts` (the service-role client in a connector) and `engine_busy_alerts_due` (a new cross-client call): this task's, fixed in 5e2b4229; then **6,149 / 6,149 (280 files)** |
| int | **881 / 881 (84 files)** |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones) |
| build | OK (Next 16.4.2) |
| gen:types | no diff |
| FULL e2e | **453 / 453 passed, 41.8 min**, first run |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | done; no Health problem left open; lock removed |

Focused runs while building: pgTAP google_busy 58/58, then rls, schema, access, calendar_slots, appointment_book, calendar_page, calendars
(432 together) and agency_hq_summary, authorize_net_health, business_audit_worker, hq_scale, release_safety, vault_removals_watch,
webhook_failure_alerts, worker, connection_disconnect, appointments, lead_scoring (374 together); unit connectors, actions, calendars,
automation 2,469; int google-busy 6/6 and connectors-calendar, connectors-google, connect-invites, connectors-gmail, calendars,
connectors-gbp; e2e google-busy.spec 2/2 under the lock.

### Screenshots (LEDGER `design/built/r5b-1/`, an HVAC client as its owner and its staff see it)

calendars-none, calendars-reconnect, calendars-on, people-step-on, calendars-fix-this, my-availability-owner-fix-this,
my-availability-staff-fix-this, each at 1440 and 390 (14 files). Made by a temporary spec (never committed, deleted before the gate)
that wrote the connection states directly. The "N" circle is Next's development badge.

## Deviations (with reasons)

1. Scope `calendar.events.freebusy`, not `calendar.freebusy` (see Scope).
2. Google is per client, so "per person" is the client's connection asked per person (see the map). A person Google cannot see reads
   "not connected" and is offered on in-app hours only, as amendment 1 says.
3. The connected account's own calendar is read event by event (`calendar.events`, already granted), because free/busy cannot tell the
   app's own events apart; without that it would block the account's owner with every appointment a workflow copied into their calendar,
   and keep cancelled or moved ones blocking.
4. BK023 for members (a reason, never "Book anyway"): Google busy is the person's own commitment, not one of the calendar's rules EN373
   lets staff override. The booking page gets BK001 (no oracle).
5. The email goes through the agency's alert channel (as "Workflow failing"), to the agency's owners; the send gate proper is for contacts.
6. Busy times do not block a cancelled appointment set on again (`appointment_status_set`): the brief names book and move only.

## Concerns for later tasks

- R5b-2 (the public page) calls `busyBeforeBooking` before its `appointment_book` (service role) and should rate-limit bookings before it:
  each booking attempt costs one Google request.
- `private.health_check` is re-created here from lane 2's newest body; a lane 2 task that re-creates it again must start from this one.
- A calendar person whose app address differs from their Google calendar's address reads "not connected" (no per-person Google address).
- events.list reads at most 2,500 events of the account's own calendar in the window (`ponytail:` note in busy.ts).

## Proposals (unnumbered)

- Per-person Google connections (GHL's model: each person connects their own Google), so busy times work for people outside the
  connected account's Workspace.
- Write appointments to Google on booking (and update or delete on move and cancel), which the spec assumed exists; today only the
  "Create a calendar event" workflow step adds them.
- Staff "Book anyway" over a Google busy time, if Renan wants EN373 to cover it.

## Fix round 1 (task-r5b-1-review.md; Ruling EN393)

`20261024120147_google_busy.sql` was edited in place (unpushed, on no shared database). Functions are re-created from their newest bodies,
with grants restated. The migration was re-applied with `db reset --local`, `seed:packs` and `demo:seed`. m8 is not touched (carry C191).

### Commits

Each fix's test was seen failing without the fix: the fix was reverted on disk or in the database, the test was run, then restored.

| Commit | Fix | What, and the test that failed first |
|---|---|---|
| 94e09fde | I1 | `readFreeBusy`: a person is "not seen" only when every error is `notFound`. Any other per-calendar error, or no readable entry, leaves that person **out of the answers**, so their saved row stands. A freeBusy body with no `calendars` object is `BUSY_ANSWER_INVALID`. The new `readEventsPage` gives the same refusal for an events.list page that is not an object with an array `items`. Unit tests: `internalError` and mixed errors are kept out; null, HTML, `[]`, `{}` and a bad `calendars` all throw; the bad events pages throw (3 failed on the old code). Int: Google answers 200 with `internalError` for the owner, and the saved busy hour still refuses the booking (BK023). It still refuses after an unreadable 200 (logged `BUSY_ANSWER_INVALID`), and the poll keeps it too. On the old code the booking went through (`{ ok: true }`). |
| 082c69ec | m1 | `busyError`: 403 `dailyLimitExceeded`, `quotaExceeded`, `rateLimitExceeded` and `userRateLimitExceeded` become `CALENDAR_RATE_LIMIT`, which the engine treats as a 429 (transient). A 429 and a 5xx were already transient. Only a real refusal (403 `insufficientPermissions`, any other 401 or 403) takes the busy scope away. `private.google_busy_broken` now also counts a connection that is still connected, has lost the busy scope, and has busy times saved; so a real refusal raises the Health problem and the daily email. A connection never given the scope has no saved rows, and m4 deletes rows on a disconnect or another account, so neither raises it. pgTAP: the problem opens and the email is due (2 failed on the old body); no problem without saved rows. Int: each usage-limit answer, a 429 and a 503 keep the scope and the saved hour (failed on the old mapping: `dailyLimitExceeded` stripped the scope); the existing permission test now also checks the Health problem. |
| d9ad442e | m2 | `engine_busy_people` window = the longest `max_days_ahead` of the client's calendars that are on, plus 1 day (2 to 366; it was capped at 62). `refreshBusy` asks for it in requests of at most 62 days [A]. **[R]** freeBusy.query's reference states no range limit ("no range limit stated"; developers.google.com/workspace/calendar/api/v3/reference/freebusy/query, last updated 2026-05-12, read 2026-10-24). A search found no documented limit either, so the 62-day requests keep an unwritten limit from ever refusing a calendar that books up to a year ahead. The slot engine's 62-day bound per call stays. pgTAP: days 366 and 31 (3 failed on the old body). Int: 100 days ahead is read to day 101 in two back-to-back requests (62 + 39 days), and a busy hour on day 80 blocks (failed on the old code: one request, and day 80 was free). |
| 43227ea0 | m3 | events.list asks for `orderBy=startTime` (allowed with `singleEvents=true`). A calendar past the 2,500-event cap therefore keeps its soonest events, and the log says `BUSY_EVENTS_CAPPED` (codes and ids only; listed in describe.test's NOT_REASONS). The Calendar mock now orders by start and refuses `orderBy` without `singleEvents`, as Google does. Int: 11 events added furthest first, with a 10-page cap (page size 1): the soonest blocks, the furthest is past the cap, one log line (failed on the old code: the soonest was dropped). |
| ffd0600f | m4 | Definer triggers, each with `search_path ''` and revoked from every role. `google_busy_forget_connection`, after a delete, or an update of `account_ref`, on `connections` where the provider is google: deletes the client's rows. `google_busy_forget_person`, after a delete on `client_assignments` or `agency_members`: deletes that person's rows for that client, or for the agency's clients. pgTAP, 7 tests: a status change of the same account keeps the rows; a person taken off the client, a person who leaves the agency, another account and a disconnect each delete them (the first failed before the triggers existed); and the triggers' hygiene. The early test "connected again" now saves fresh busy times, since a disconnect forgets them. |
| b072c850 | m5 | `appointment_move` re-created from its newest body (20261022200537), same signature, grants restated. A member whose only obstacle is Google's busy time gets **BK023**: no appointment overlaps and no calendar rule is broken. Anything else is still BK001, and the service role still gets BK001. pgTAP: the member's BK023 (failed on the old body) and the service role's BK001. The hygiene and no-overload pins now include `appointment_move`. |
| 1a918f1e | (typecheck) | The m2 int test's windows are typed as pairs. |
| ba96bd35 | m6 | Before any Google read, `freshBusy` checks, with the member's own session, that the member may book this calendar: an owner or admin of the client (`client_powers`), or a person on the calendar (`calendar_members`), which is `appointment_book`'s own check. Anyone else gets the database's refusal and Google is not asked. Int: staff not on the owner's calendar get CR007 and no freeBusy request; on their own calendar the day is read first (failed on the old code: a freeBusy request was made). |
| acd60708 | m7 | On the people step each checkbox has `aria-describedby` pointing at its person's "Google busy times: …" line. A personal calendar's line is now the "Whose calendar" select's own hint (`cal-owner-hint`, so `aria-describedby` too). Unit render test (failed on the old markup). |

### Runs (lane 1 stack, after `db reset --local`, `seed:packs`, `demo:seed`)

| Check | Result |
|---|---|
| pgTAP, focused | `google_busy` (now 69) plus rls, schema, access, calendars, calendar_slots, appointment_book, calendar_page, calendar_settings, appointments, connection_disconnect, client_trash, agency_hq_summary, webhook_failure_alerts, release_safety, worker and owners: **17 files, 919 tests, PASS** |
| unit (whole) | **6,151 / 6,151 (280 files)** |
| int, focused | google-busy (now 11), calendars, connectors-calendar, connectors-gmail, connect-invites, connectors-google: **57 / 57 (6 files)** |
| typecheck | clean |
| lint | 0 errors, 2 old warnings |
| gen:types | no diff |
| e2e (under the lock) | under the lock (taken 11:26 after lane 2's merge C172 released it, released 11:31): google-busy.spec + calendar-settings.spec **7 / 7**, calendar.spec **9 / 9**; then `demo:reset`. The whole e2e and the full int were not re-run (the merge gate is the check of record) |

### Notes

- m1: the stripped-permission state shows on Settings as "Reconnect Google to block busy times", with its Reconnect button, as before. Health and the email now say Google busy times stopped.
- m1: the shared `calendarError` is unchanged. The review's suggestion to map `dailyLimitExceeded` there would change the existing "Create a calendar event" step and the Calendar poll; that was kept out of this round.
- m2: a calendar booking 365 days ahead costs 6 freeBusy requests (and 6 events.list reads for the connected account) every 5 minutes.

## Fix round 2 (task-r5b-1-re-review-1.md; Ruling EN394)

`20261024120147_google_busy.sql` was edited in place again, with functions re-created from their newest bodies and grants restated. It was
re-applied locally (in pieces while building, then by the merge gate's `db reset --local`, `seed:packs` and `demo:seed`). Hashes below are
after the rebase onto origin feat c0763c79 (see merge-r5b-1-report.md); before the rebase they were 36d92384 and 6e436d95.

| Commit | Fix | What, and the test that failed first |
|---|---|---|
| d5c0b15d | R1 | `engine_busy_people` and the `engine_busy_save` guard both require `p_client_id in (select private.client_ids_of(<person>))`, so someone who no longer reaches the client is neither asked about nor saved, and the next poll cannot bring back what m4's trigger deleted. pgTAP, 4 tests: a person taken off the client (their own hours left there on purpose) drops out of `engine_busy_people`, an answer for them saves 0, and nothing of theirs is kept. The last 3 failed on the round-1 bodies. |
| 53ae7c7c | R2 | (a) `private.google_busy_broken` keeps the problem open when things get worse: an invalid connection counts when it has the busy scope **or** has busy times saved, so a permission taken away and then a revoked token stay one open problem (pgTAP; failed on the round-1 body). (b) `clients.calendar_google_busy` (default on), shown as the **"Block busy times from Google"** checkbox in Settings → Calendars → Preferences, with a hint. When off: `google_busy_on` is false (busy times count for nothing), `engine_busy_people` is empty (no reads), and `google_busy_broken` raises nothing (no Health problem, no email). Settings says "Busy times from Google are off for this business, so booking times come from each person's hours in the app only." with a link to Preferences for owners and admins, and each person reads "Google busy times: off". A reconnect where busy times were asked for but not granted turns the switch off (`storeGoogleConnection` calls the new service-role `engine_busy_switch_off`). pgTAP: 12 more (the switch off and its once, slots, people, Health, email, an owner turns it on, the problem returns, grants). Unit: words and `busyOf` (failed on the old code) and the action writing `calendar_google_busy` only when sent (failed). Int: the same account reconnecting without busy times turns the switch off; then no freeBusy request and no Health problem (failed on the old callback). e2e: the owner unticks and saves, Settings and the people step say off, and ticks again. |

Runs: pgTAP `google_busy` **85/85**, with rls, schema, access, calendar_settings and client_trash green. Unit busy and actions **22/22**. Int
google-busy **12/12**. typecheck and lint clean. The whole gate is in merge-r5b-1-report.md. That gate's first whole e2e found that this
task's e2e setup ("connected before busy times") now turns the switch off; the spec was fixed in 805c3368 (test-only), then the file passed
3/3 and the whole e2e 458/458. Pushed: feat 805c3368.

Carries (EN394): C192, the Google polling cost; C193, staff unassigned from a client still on its calendars (R5a).

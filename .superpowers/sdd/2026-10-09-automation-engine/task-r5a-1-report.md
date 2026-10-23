# Task R5a-1 report: calendars data, services, the slot engine and booking

Lane 1, `feat/automation-engine` from 4e4a4b16. Migration `supabase/migrations/20261022200537_calendars.sql` (made with
`npx supabase migration new calendars </dev/null`; edited in place once after its commit, unpushed: the speed-up below).

## Commits

| Commit | What |
|---|---|
| f008164e | feat(db): the migration (tables, appointments columns, indexes, RLS, write functions, slot engine, book/move/cancel, staff alerts, calendar core, apply_pack services), pgTAP (3 new files, 5 updated), generated types, calendar core in TS and its unit tests |
| 93ff167e | feat(packs): services in the pack schema and merge, 8 packs bumped, unit tests |
| 5341d689 | feat(calendars): `src/lib/actions/calendars.ts`, BK messages, unit and integration tests (reminders, race) |
| 803a14f2 | feat(demo): Northside's calendars (demo-data, seed-demo, docs/demo.md, unit test) |
| ead511af | perf(db): the slot engine counts day totals once (290 ms to 38 ms on 50k appointments), migration edited in place |
| 4cf049a8 | test(db): in-client matching test that kills the mutation that drops the client from the match |
| e009e207 | test(engine): BK codes and SLOT_TAKEN are not engine run reasons (describe.test's source scan) |
| 14bc2ace | test(e2e): HVAC v16 and funding v15 pins; the offer tests use Courses as the plan module (calendar is core) |

Status: DONE_WITH_CONCERNS. 8 commits, 46 files, +3,425 / −129. Not pushed.

## Gate (lane 1 stack, 553xx / 3100)

Release 7 held `Worktrees\e2e.lock` from 16:04; the full suites below ran under this task's lock from 17:30 to 18:45 (lock removed after).

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (13 packs seeded; Northside "3 calendars (and Book a visit, off), 3 people, 12 visits") |
| test:db | **PASS, 151 files, 7,330 tests** (3 m 21 s) |
| unit | first run 5,868 / 5,869: `describe.test.ts` "every code the engine's source can write has words" listed the new BK codes (a finding of this task, deterministic). Fixed (e009e207), the file alone 30 / 30, then the full unit **5,869 / 5,869 (259 files)** |
| int | **856 / 857 (82 files)**. The one failure is not this task's: `payments-subscriptions.test.ts` "failed payment: tag, …" asserts the dunning email body has no `/\$\|49/`, and the body's sign-off carried the random client stamp "Dunning gym 6c6749". CPU sampled at 34%. The file alone: 22 / 22. A pre-existing random-stamp flake (about 1 run in 20); worth a carry (fixed stamp or a tighter pattern) |
| typecheck | clean |
| lint | 0 errors, 2 warnings (both in `.superpowers/.../mock-src/partners.mjs`, not this task's) |
| build | OK (Next 16.4.2) |
| gen:types | no diff |
| FULL e2e | **394 passed, 3 failed, 34 did not run (431), 35.7 min.** All three failures were this task's pins: design.spec "HVAC pack v15" (now v16), settings.spec `/packs/hvac/15` (now 16), plans.spec unticking "Calendar and booking" from Starter (the calendar is core now; the tests use Courses). The 34 not run were the serial specs after them in those files. After the fixes (14bc2ace), each file alone once: design.spec 41 / 41; plans.spec + settings.spec: 35 passed, 1 failed (settings.spec's `/packs/funding/14`, now 15), 2 not run; settings.spec again 11 / 11. The full suite was not run a second time (it holds the lock 36 min); the controller may want one before the merge |
| demo:reset | done (deleted and rebuilt; the three calendar people are removed and made again) |

Focused runs during the build: calendar_slots 44 / 44, appointment_book 43 / 43, calendars 51 / 51, apply_pack 68 / 68, rls, schema, access,
plans_entitlements, query_speed, usage and 8 related files green; unit (calendars actions 11, packs 419, plans/proposals/shell 969); int
calendars 2 / 2.

## What was built

### Tables (all with client_id, created_at, updated_at and set_updated_at; RLS on; members SELECT through `accessible_client_ids`; authenticated SELECT only, service_role full; listed in rls.test.sql, schema.test.sql and access.test.sql fixtures and grant/policy lists)

- `services`: name (1–80, trimmed, unique per client), description, duration_min 5–720, price_cents (null = no price; 0–100,000,000,000), deposit_percent_bp (R5d; needs a price), active, sort.
- `availability_schedules`: owner_user_id (null = the business's), name, timezone (checked against pg_timezone_names on save).
- `availability_rules`: weekday 0–6, opens, closes (`24:00` allowed), closes > opens; FK (client_id, schedule_id).
- `availability_overrides`: starts_on..ends_on (≤ 3,660 days), optional weekday, every_2_weeks (anchor = starts_on, then every 14 days), closed or opens/closes (checks hold the shape).
- `calendars`: name, slug (unique per client, `^[a-z0-9]+(-[a-z0-9]+)*$`), type personal | round_robin | class | service_menu, owner_user_id, description, service_id (the one service it offers; a service menu offers every active service), duration_min, slot_interval_min, buffer_before_min, buffer_after_min, min_notice_min (default 120 [A]), max_days_ahead (default 60 [A]), daily_cap, location_kind, location_text, active, color.
- `calendar_members`: user_id, schedule_id (theirs or the business's), priority, daily_max.
- `appointments` gains calendar_id, assigned_user_id, service_id, location_text, notes (sensitive guard), timezone, booked_via (staff | booking_page | ai | the providers), cancel_reason. Backfill: assigned_user_id null; booked_via = source except manual (staff). A later provider row takes booked_via from source (`appointment_booked_via` trigger). Statuses unchanged.
- `owner_guard` (Task 86) on calendars.owner_user_id, availability_schedules.owner_user_id, calendar_members.user_id and appointments.assigned_user_id (CR038).

Indexes: `appointments_member_busy_idx (client_id, assigned_user_id, starts_at) where status <> 'cancelled'` (as briefed);
`appointments_calendar_idx (client_id, calendar_id, starts_at)`; `availability_rules_schedule_idx (client_id, schedule_id, weekday)`;
plus one per foreign key (schema.test's FK-coverage check passes). Deviation: the brief's `(calendar_id, starts_at)` and
`(schedule_id, weekday)` are led by client_id, because every foreign key here is composite (client_id, x) as the house keeps tenants
apart; one index then serves the key and the lookup (the EXPLAIN below shows both used).

### Functions and their security

| Function | Mode | Who | Refusals |
|---|---|---|---|
| `calendar_save(p_client_id, p_id, p_calendar jsonb)` | definer, search_path '' | authenticated | 42501 unreachable client; BK002 another client's id; CR007 staff on anything but their own personal calendar; BK007 personal without its person; BK008 unknown service; 23505 slug taken |
| `calendar_archive(p_id, p_archived)` | definer | authenticated | BK002 / CR007 |
| `calendar_members_set(p_calendar, p_members jsonb)` | definer | authenticated | BK002 / CR007 / BK007 (personal: its person only) / BK012 (schedule not theirs or the business's) / CR038 |
| `service_save`, `service_delete` | definer | authenticated (owners, admins) | CR007 staff; BK010 not found (no oracle) |
| `schedule_save`, `schedule_delete` | definer | authenticated | CR007 (staff: own only); BK009 overlap, closing before opening, > 3 a day; 22023 bad zone; BK011 in use |
| `override_save`, `override_delete` | definer | authenticated | as schedules; table checks for shape (23514) |
| `private.calendar_slots_for(p_calendar, p_from, p_to, p_tz, p_member, p_service, p_ignore)` | definer, stable, search_path '' | granted to authenticated and service_role, but members cannot reach schema private (42501, pinned) | BK004 > 62 days; 22023 unknown zone; BK002 missing, off, or (role authenticated) a client not reached; BK008 service not offered |
| `public.calendar_slots(...)` | **invoker**, SQL-standard body (`begin atomic`, names bound at creation, so members need no usage on private) | authenticated | the engine's BK002 for an unreached client |
| `public.calendar_slots_service(...)` | invoker, begin atomic | service_role only | BK002 for an off calendar |
| `appointment_book(p_calendar, p_starts_at, p_contact, p_new, p_service, p_member, p_booked_via, p_notes, p_deal, p_timezone)` | definer | authenticated (booked_via staff only) and service_role (booking_page, ai) | BK002, 22023, BK003 round robin/class, BK005 contact, BK007, BK008, BK001 'SLOT_TAKEN' |
| `appointment_move(p_id, p_starts_at)`, `appointment_cancel(p_id, p_reason)` | definer | authenticated, service_role | BK006 (missing, another client's, or not booked/confirmed: no oracle), BK001 |
| `public.apply_pack_services(p_client_id, p_pack_key, p_pack_version)` | definer | authenticated (owners, admins) | CR007; adds nothing unless the pack is the client's |
| private helpers `calendar_may_edit`, `booking_locks`, `appointment_for_change`, triggers `appointment_alerts`, `appointment_booked_via` | definer where they touch private | none | |

Every public function revokes from public and anon (rls.test's anon allow-list passes). The role checks read
`current_setting('role')` (as owner_guard does), so a member's session is recognised inside a definer function whatever its JWT claims carry.

### The slot engine (`private.calendar_slots_for`)

- Hours: each member's schedule in its own zone; a date with a closing override has none; dates with custom-hours overrides use those ranges instead of the weekly rules (range, weekday-in-range, every 2 weeks from the anchor). A range starting on a client closed day (client zone, `private.closed_until`, the send gate's reader) is dropped.
- Steps from each range's start by slot_interval; a start fits when `[start − buffer_before, start + length + buffer_after]` is inside the range.
- Conflicts: the member's non-cancelled appointments of the client (any calendar or none), widened by the calendar's buffers on both sides.
- Limits: start ≥ now + min_notice, ≤ now + max_days_ahead days; fewer than daily_cap of the calendar's appointments that day (client zone) and fewer than the member's daily_max (else daily_cap) of their appointments on this calendar that day (schedule zone).
- Output: `(day, starts_at, member, null)` per free start in UTC, plus `(day, null, null, reason)` for each day of p_tz with none: "Past the booking window", "Closed", "Off this day", "Too soon to book", "Past the booking window" (every start too late), else "Fully booked". The asked zone only groups days (pinned: Tokyo vs Chicago give the same instants).
- Length: the service's (a single-service calendar always uses its service; a service menu uses the asked service, else its own length). `p_service` and `p_ignore` (a move leaves its own appointment out) are additions to the brief's signature.
- Ceiling (`ponytail:` in the code): an appointment blocks only starts within 2 days after its own start (keeps the conflict probe an index range); booking never makes one longer than 12 hours.
- DST: pinned on the next America/Chicago change day computed from today (spring: 5 starts in a 0–6 AM window, no 2 AM; autumn: 7, 1 AM twice; 9–5 keeps 8 starts at 9:00 local); America/Phoenix is unmoved (9:00 = 16:00 UTC).

### Booking

- `booking_locks` takes, in one global order (sorted keys), the advisory locks of each candidate member's local days that the buffered block touches, and the calendar's day (client zone) when it has a daily cap; then the slot is checked again with the same engine inside the locks; nothing is written before.
- Personal and service-menu calendars book the named member or the first free one by priority; round robin and class refuse with BK003 (R5c).
- Fills in ends_at (service or calendar length), assigned_user_id, title (service name, else calendar name), calendar_id, service_id, location_text (the calendar's), notes, timezone (the booker's), booked_via, opportunity_id (p_deal, the client's by FK).
- Contact matching (EN368 #4): p_new {name, phone E.164, email} matches the oldest contact of the same client by phone or email_key; a match is never changed; a `system` timeline line "Booked with details that differ: name …, phone …, email …" lists what differs; no match makes a contact (first word first name, rest last name, source `booking`), which fires contact.created through the contacts trigger (the intake carry). The answer is the appointment id either way.
- Events: the existing appointments triggers emit appointment.booked / changed / cancelled (late flag) unchanged; moves update starts_at, so the engine's record waits move (integration proves the reminders run's wait moves).
- Staff alerts (EN368 #3): `appointment_alerts` (after insert or update of starts_at, status, assigned_user_id) calls `notification_add` for the assigned person on a booking (or reassignment), a move and a cancellation, link to the contact's page, never when they made the change themselves. The seam for R5a-3's email and text alerts is this one function (comment in place).

### Calendar module core (EN368 #5, as EN260)

DB: `client_plans_addons_check`, `private.default_setup`, `private.client_setup`, `private.client_has_module`, `public.client_entitlements`,
`public.client_plan_set` re-created from their newest bodies (20261017031624_inbox_core.sql) with 'calendar' core and out of the plans'
includes. TS: `CORE_MODULE_KEYS` adds calendar, `DEFAULT_SETUP` drops it from the plans, `BECAME_CORE` lets a saved offer that lists it still
read. Tests that used calendar as the example plan module now use courses or communities.

### Packs

Schema: optional `services: [{name 1–80, duration_min 5–720}]` (≤ 10, names once, no price key). Merge: an overlay's list replaces its
base's; an overlay without one has none (so credit repair, a consult overlay, books nothing). apply_pack (re-created from its newest body)
calls `apply_pack_services` once the client is on the pack: services once per name with no price, in pack order, and one service-menu
calendar "Book a visit" (slug book-a-visit, no members yet). Values [A]:

| Pack | Services | Version |
|---|---|---|
| hvac | Diagnostic visit 60, Maintenance tune-up 90, Install estimate 45 | 15 → 16 |
| plumbing | Service call 60, Maintenance inspection 60, Install estimate 45 | 15 → 16 |
| roofing | Roof inspection 60, Estimate 45 | 16 → 17 |
| law-firm | Free consultation 30 | 14 → 15 |
| funding | Funding consultation 30 | 14 → 15 |
| appointment | Appointment 60 | 15 → 16 |
| consult | Consultation 30 | 14 → 15 |
| visit | Visit 30 | 15 → 16 |
| credit-repair, job-estimate, membership, b2b, ai-agency | none | unchanged |

Every name passes claimProblems (template-quality test); content.test's version pin counts the bump.

### Server actions (`src/lib/actions/calendars.ts`)

saveCalendar, archiveCalendar, setCalendarMembers, listCalendars; saveService (dollars typed, cents stored), deleteService; saveSchedule,
deleteSchedule; saveOverride, deleteOverride; calendarSlots (≤ 62 days, rows split into slots and reasons); bookAppointment (new booker's
phone normalised to E.164), moveAppointment, cancelAppointment. zod first; codes in words (`CODE_MESSAGES` BK001–BK012; 23505 for a slug or
a service name in words).

### Demo seed

Northside Heating & Air: Marcus Bell, Dana Reyes, Luis Ortega (staff assigned to Northside, no sign-in, removed on reset) with weeks
(weekdays 8–5 Chicago; Marcus and Luis also Saturday 9–1); the HVAC services priced as the mockups ($89, $129, free; the pack ships none);
calendars Diagnostic visit (round robin, Marcus and Luis), Install estimate (Dana), Maintenance (Luis), each through the owner's functions;
the pack's Book a visit staffed and turned off (the mockups' "Book a service", off); 12 visits over the next two weeks' weekdays (first
four confirmed). docs/demo.md has a Calendars section.

## EXPLAIN: 30 days on a 50,000-appointment client

Seed (in a rolled-back transaction, triggers off for the seed rows): one client, 3 members on 3 schedules (Mon–Sat 8–5), a service-menu
calendar 60 min every 30, notice 120 min, daily_cap 40, daily_max 8; 50,000 appointments (49,400 over the two years before now, 600 over
the next 60 days; 10% on no calendar; 8% cancelled). The call `private.calendar_slots_for(cal, now(), now() + 30 days, 'America/Chicago')`
returns 926 free starts and 5 reason days.

- First version: 290 ms a call. The planner inlined the two day-count CTEs into per-start subplans (1,320 loops of an index scan and an
  aggregate each).
- Fixed (`as materialized`, ead511af): **38 ms a call** (three timed calls 37.4 / 39.0 / 38.7 ms), same answers. Key lines:

```
 Sort (actual time=30.855..30.893 rows=931 loops=1)
   CTE member_days
     ->  Index Scan using appointments_member_busy_idx on appointments a (actual time=0.005..0.028 rows=118 loops=3)
   CTE calendar_days
     ->  Index Scan using appointments_calendar_idx on appointments a_1 (actual time=0.011..0.100 rows=354 loops=1)
   CTE flagged
     SubPlan 6  (the conflict probe, per start)
       ->  Index Scan using appointments_member_busy_idx on appointments a_2 (actual time=0.003..0.003 rows=0 loops=1320)
     SubPlan 7  ->  CTE Scan on member_days d (actual time=0.006..0.010 rows=1 loops=1320)
     SubPlan 8  ->  CTE Scan on calendar_days d_1 (actual time=0.003..0.007 rows=1 loops=1320)
 Planning Time: 0.757 ms
 Execution Time: 31.044 ms
```

(auto_explain is not allowed in the local image, so the plan is of the function's query with its values filled in.)

## The race (two real sessions)

`tests/integration/calendars.test.ts`, "two bookings of the day's only time at once": a personal calendar whose only start that day is
10:00. Session 1 (superuser, through the CLI, in the background) runs `appointment_book` for it and stays asleep 6 s inside its
transaction. Session 2 (the owner's own Supabase session, through `bookAppointment`) starts once session 1 is seen asleep in
pg_stat_activity. Asserted: session 2 began before session 1's hold could end, waited more than 1 s (for the member's day lock), and got
`That time was just taken. Pick another time.` (BK001 SLOT_TAKEN); exactly one appointment exists, booked. Mutation proof: with
`booking_locks` made a no-op on the local database, the same test fails (session 2 got `{ ok: true, data: { id: 43 } }`, a double booking);
restored, it passes.

## TDD and mutation evidence

The SQL was written before its pgTAP files in this task (order noted honestly); the first runs failed on a real bug (schedule_save's loop
variable `e` was ambiguous with the rules query's alias, fixed) and on test expectations; every pgTAP file then ran green. Mutations on the
local database, each re-created from the migration and restored after:

| Mutation | Result |
|---|---|
| slot engine: drop `start − buffer_before ≥ window start` | killed (buffers test) |
| slot engine: cancelled appointments block | killed (3 tests) |
| slot engine: every-2-weeks ignores the 14-day step | killed (2 tests) |
| slot engine: "Too soon to book" reads "Fully booked" | killed |
| appointment_book: contact match without the client | survived at first; new test added (4cf049a8), then killed |
| appointment_alerts: tell the person of their own booking | killed |
| appointment_book: round robin allowed | killed |
| booking_locks: no lock | killed (integration race test) |

## Deviations (with reasons)

1. Ids are bigint (contacts, services, calendars and deals are bigint here); only p_member is a uuid (a user). The brief wrote uuid.
2. `calendar_slots_for` has `p_service` (a service menu's length depends on it; booking re-checks with it) and `p_ignore` (a move must not conflict with itself). `appointment_book` has `p_deal` (R5a-3 books from a deal) and `p_timezone` (appointments.timezone, the booker's).
3. Indexes led by client_id (composite keys), see above.
4. calendars has no `group_id` yet: a column with no table to reference cannot carry its key; R5c adds both.
5. Calendars offer services through `calendars.service_id` (one service) or, for a service menu, every active service of the client: what the mockups show, without a seventh table.
6. The `calendar` module is core but stays `status: "planned"` in `src/lib/proposals/modules.ts`: proposals would count it as live and replaced while there is no Calendar page; flipping it (with evidence) belongs with R5a-3. Lane 2's EN366 Task 0 edits the same object for other modules.
7. The pack's default calendar is a service menu "Book a visit" with no members (a pack cannot know the people); it shows no times until Settings adds people (R5a-2).
8. Alerts skip the person who made the change (they know). Reassignment tells the new person as a booking.
9. An inactive (archived) calendar refuses slots, bookings and moves (BK002); cancelling still works.

## Concerns for later tasks

- R5a-2: client_business_hours is not an input of the engine (the spec makes member availability the source); Settings could prefill a business schedule from it.
- R5a-2/R5a-3: calendars, services and schedules are not in the Audit log (no `audit_settings` trigger; would need audit labels). Staff booking obeys min notice like the public page; decide whether staff may override.
- R5b: `calendar_slots_service` and `appointment_book` (booking_page) do not yet apply the anti-spam caps or the per-calendar daily booking cap of EN368 #2; `location_text` for customer_address calendars is the calendar's until the booking page sends the visitor's address.
- Lane 2 bumps hvac, plumbing, roofing, law-firm and ai-agency too: whichever lands second re-bumps (hvac 16, plumbing 16, roofing 17, law-firm 15 here; ai-agency untouched).
- Release 7 held the e2e lock when this gate began; the gate's full suites ran after it was released (see Gate).
- The full e2e suite was green only file by file after the pin fixes (see Gate); one more full run before the merge would confirm.
- Carry suggestion (not this task's code): `tests/integration/payments-subscriptions.test.ts` can fail when the random client stamp holds "49".
- No new e2e or UI in this task, as briefed; the Calendar page, Settings → Calendars and Book from the record are R5a-2 / R5a-3.

## Fix round 1 (task-r5a-1-review.md: 2 Important, 4 Minor, 5 Nits; all fixed)

The migration was edited in place (unpushed). The database was reset from scratch, then seed:packs, demo:seed and, after the engine
ticks of the int file, demo:reset.

| Commit | Finding | What changed | Proof |
|---|---|---|---|
| 3c211ce9 | I1 | `calendar_slots_for` takes `p_len interval default null`, which overrides any service lookup. `appointment_move` passes `ends_at − starts_at`; `appointment_book` passes the length it books. | pgTAP: the service is shortened to 30 minutes, then a 60-minute appointment moved to 11:30 next to 12:00 is BK001 SLOT_TAKEN; after the calendar's service is switched, a move still works (no BK008) and keeps its hour. The old move (check by today's service) fails both. |
| 39d43fee | I2 | `booking_locks` takes one advisory key per person, whatever the calendar, the schedule's zone or the days the span touches, plus the capped calendar's client-zone day, all in one sorted order. A person's bookings, moves and cancels are serialized (`ponytail:` note: one lock per person, each booking a few ms). | int: one person on two calendars whose schedules are in Chicago and Tokyo; the same instant is booked on both at once. The second waits more than 1 s and gets SLOT_TAKEN; 1 appointment. With the old schedule-zone day key, the same test fails (double booking). |
| c93a19a6 | m1 | Four new two-session races in `tests/integration/calendars.test.ts`, with a shared `race()` helper that asserts the second call began before the first could commit. | Each one fails with its mutant on the database, then passes once restored: **M15** a move without its lock (move vs booking: double), **M16** a cancel without its lock (cancel vs booking: SLOT_TAKEN instead of the freed time), **M17** no calendar-day lock (two people on a calendar capped at 1 a day: two bookings), **M18** a per-UTC-day person key (bookings either side of midnight UTC: overlap). |
| 4eb28edf | m2 | (a) Phoenix's first start is exactly 16:00 UTC (on the clock-change day and on a Monday), and it differs from a Chicago member's 9:00. (b) An email-only booker matched by email books on `ka`, and the client still has 1 contact. | M11 (weekly hours read in the client's zone): killed, 2 tests. M20 (match by phone only): killed, 2 tests. |
| db5bb54a | m3 | Starts are found for the whole asked days (`v_days_from`..`v_days_to` in p_tz). Only starts inside [p_from, p_to) are returned. For reasons, a start before p_from counts as too soon, and one at or after p_to counts as too far. A day that is over reads "Past" (first in the order). | pgTAP: Monday asked from 18:00 reads "Too soon to book" (it used to read "Off this day"); asked from noon, it has the 9 starts from 12:00 and no reason; yesterday reads "Past". Reverting the candidate filter to p_from fails the first one. |
| 6fdca4a0 | m4 | `revoke insert, update on appointments from authenticated`. Members get insert on (client_id, contact_id, opportunity_id, title, starts_at, ends_at) and update on (status) only. schema.test's matrix puts appointments in the column-grant group. | pgTAP: a member setting the person, the calendar, booked_via, or inserting with a calendar gets 42501; the form's insert and a status change still work; notes keep CR020. appointments.test's outsider update now changes the status (still none touched). |
| 8ab3b469 | nits | n1: the range may be 62 days and an hour (62 local days across an autumn change), in the engine and in the action's zod. n2: the repeated autumn hour is documented in the engine's header. n3: Northside's own "Emergency call" (60 min, $149) added by the owner's `service_save` in the demo (the pack names stay). n4: pins for a closed override beside custom hours on one date, the calendar's cap on client-zone days (a 7 PM Chicago visit), and the member's max on schedule-zone days (an 11 PM Phoenix visit). n5: a move whose person left the calendar is BK007. | M3, M7 and M13 killed (M7 needed the pin's visit to be another person's, so the member max, which defaults to the cap, cannot mask it). The n5 check removed fails its pin. The unit test asks October 25 to December 26 in Chicago, which zod accepted; one second more is refused. |

Tests (focused; lane 2 held the e2e lock, so no full suites and no Playwright):
- pgTAP: calendars 55, appointment_book 49, calendar_slots 52, schema 35, rls 77, access, appointments and apply_pack 68. **8 files, 421 tests, PASS**, after a clean db reset.
- int: `calendars.test.ts`, **7 / 7** (setup, book, move, cancel and reminders; the book race; the I2 zones race; the 4 m1 races).
- unit: actions, packs, plans, proposals, scripts, describe and shell. **70 files, 2,002 / 2,002**.
- typecheck clean; lint 0 errors (2 old warnings in `.superpowers` mock source); gen:types no diff.

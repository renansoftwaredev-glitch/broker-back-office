# Task R5a-1 review: calendars data, services, the slot engine and booking

Reviewer: task reviewer, 2026-10-22. Lane 1, `feat/automation-engine` 4e4a4b16..14bc2ace (8 commits, unpushed). Read: the spec (with the EN368
amendments), the brief, the report, the package, the R5 mockups, and every changed file. Probes and mutations ran on the lane 1 database
(553xx). No Playwright (lane 2 holds the e2e lock). Nothing committed or staged.

## Verdicts

- **Spec: compliant.** Every item in the brief is built: six tables, the appointments columns, the indexes, RLS, the definers, the slot
  engine and its three entries, book/move/cancel with locks, contact matching, staff alerts, the calendar module made core, pack services,
  the server actions and the demo. The deviations are the accepted ones, plus reasonable small ones (report deviations 5, 7, 8, 9).
- **Quality: Needs fixes.** Two Important findings: double booking through a move, and through the lock when one person's calendars use
  schedules in different time zones. I reproduced both on the database.

Counts: Critical 0, Important 2, Minor 4, Nit 5.

## Incident during this review (my error, repaired)

My first probe script had a broken psql line. Because of it, `begin;` was swallowed into a syntax error, and the script ran in autocommit.
Its first statement was the fixture reset `delete from public.agencies`, so it **deleted every agency on the lane 1 database** (the demo
workspace) and committed the probe fixtures.

Repair:
- I deleted the probe rows: agencies agency-1 and agency-2, and the 4 fixture users.
- I ran `npm run demo:reset` in the lane 1 worktree. It finished: 6 demo clients, and Northside with "3 calendars (and Book a visit, off),
  3 people, 12 visits".
- The database now holds one agency, "Trifecta Demo", and 5 users, as before the incident.

Consequences:
- Demo ids changed.
- The reset rewrote `.demo/login.md`. I did not read it.
- Any other lane 1 tenant data was lost. The user list suggests only the demo existed.

Every later probe ran inside a guarded transaction, or with committed fixtures that I removed after. I checked after each run that only
"Trifecta Demo" remained.

## Findings

### Important

**I1. A move re-checks the slot with the service's current length, not the appointment's own length, so a move can double-book.**

`supabase/migrations/20261022200537_calendars.sql:907-910` (with the length rule at :556-566).

`appointment_move` passes the service's id when that service is still active, so `calendar_slots_for` takes the length from today's
service, or from the calendar. Then `:914` keeps the appointment's old length.

Reproduced (probe P-A): a personal calendar with a 60-minute service, bookings at 9:00 and 11:00.
1. The owner shortens the service to 30 minutes with `service_save`.
2. `appointment_move(9:00 → 10:30)` succeeds.
3. The appointment is now 10:30–11:30 and overlaps 11:00. Overlapping pairs for that person: 1.

Probe P-B: a service menu, a 90-minute booking at 9:00 and a 30-minute one at 11:00.
1. The 90-minute service is turned off.
2. The move to 10:00 is checked with the calendar's 30 minutes.
3. The appointment is now 10:00–11:30 and overlaps 11:00.

The same root cause refuses a valid move with BK008 ("Choose a service this calendar offers") after a personal calendar's service is
switched.

The brief says no double booking through move.

Fix:
- Let the engine take an explicit length, for example `p_len interval default null`, which overrides the service lookup when set.
- Have `appointment_move` pass `v.ends_at - v.starts_at`.
- Pin it in pgTAP: shorten the service, then move next to another appointment, and expect BK001.

**I2. The member's day lock is keyed on the date in that membership's schedule zone. One person on two calendars whose schedules are in
different zones takes different keys for the same instant.**

`20261022200537_calendars.sql:709-714`.

`booking_locks` hashes `'booking:' || client || ':' || user || ':' || <local date in s.timezone>`. The conflict check itself is
instant-based and covers every calendar. The lock is not.

Reproduced with two real sessions (`race.sh`, committed fixtures, removed after):
1. Person U is on calendar A (U's schedule in America/Chicago) and calendar B (U's schedule in Asia/Tokyo).
2. Session 1 books A at Monday 10:00 Chicago (Tuesday in Tokyo) and holds its transaction 5 s.
3. Session 2 books B at the same instant 1.5 s later. Its re-check passes because session 1's row is uncommitted. It then waited 3.6 s on a
   row lock from session 1's insert, and inserted anyway.
4. Result: **2 appointments for U at the same instant.**

Control: with both schedules in Chicago, session 2 waited on the advisory lock and got `SLOT_TAKEN` (1 appointment).

When it happens:
- A remote team member whose own schedule is in their zone, also on a calendar that uses the business's schedule, or two people's
  schedules in far-apart zones.
- For Chicago and Manila, or Chicago and Tokyo, the dates differ during Chicago business hours.

Fix:
- Also lock, in the same sorted pass, the UTC days (or the client zone's days) that the buffered block touches. Any one shared zone works,
  because overlapping blocks share an instant.
- Keep the schedule-zone key for the start's day, which the daily max counts.
- Add this two-session case to `tests/integration/calendars.test.ts`.

### Minor

**m1. No test covers the move lock, the cancel lock, the daily-cap calendar lock, or the multi-day lock.**

`tests/integration/calendars.test.ts:152-173` races only two bookings on one calendar, within one day, with no cap.

These mutants all survive test:db:
- M15: move takes no lock.
- M16: cancel takes no lock.
- M17: no calendar-day lock.
- M18: only the start's day is locked.

They also survive the int file, by reading: its move and cancel run uncontended.

I ran a real move-against-book race (`race_move.sh`):
- Unmutated: the move waited 3.6 s and got `SLOT_TAKEN`.
- With M15: both rows exist.

So the lock is load-bearing and unpinned. Fix: add a move-against-book race next to the booking race. A daily-cap race is cheap to add too.

**m2. Two pins are too weak to catch the mutants that matter.**

(a) `supabase/tests/calendar_slots.test.sql:192-195`.
- "America/Phoenix … 9:00 is 16:00 UTC" only checks that a 16:00Z start exists, and that there are 8 starts.
- Reading the weekly hours in the client's zone instead of the schedule's zone (M11) still passes, because 10:00 Chicago is also 16:00Z.
- Fix: assert that the first start is 16:00Z, or compare against a Chicago member on the same day.

(b) `supabase/tests/appointment_book.test.sql:144-149`.
- "a known email, any case … matched" is a `lives_ok`. With email matching removed (M20), the booker becomes a new contact and every test
  still passes.
- Fix: assert that the appointment's `contact_id` is `ka` and that no contact was added.

**m3. The reasons are wrong for days already under way or past.**

`20261022200537_calendars.sql:613, 663-664`. Candidates are cut at `p_from` before the reasons are counted:
- A work day asked from after its hours reads "Off this day". Probe P-C: Monday 9–5, asked from 18:00, gives "Off this day".
- Past days in a month range read "Too soon to book".
- R5a-3 and R5b will call it with "from now" and with month ranges.

Fix: generate the reason candidates from the start of the asked day. Then a started day reads "Too soon to book", and a past day can be
skipped or given a "past" reason.

**m4. Members' direct table writes skip the engine.**

`authenticated` keeps table INSERT and UPDATE on `appointments` (RLS: any member of the client), and the new columns are covered:
`calendar_id`, `assigned_user_id`, `service_id`, `booked_via`, `timezone` and `cancel_reason`
(`20261022200537_calendars.sql:174-187`). Probe P-K: a member's direct
`update appointments set calendar_id = …, assigned_user_id = …, booked_via = 'booking_page'` is accepted.

Risks:
- A PostgREST call can write a calendar booking on a taken time, without the lock or the re-check.
- It can label a staff booking `booking_page`, which R5b's per-calendar caps and reports will count.

EN373's "Book anyway" is meant as an explicit path.

Today's writers (`src/lib/actions/appointments.ts:26,39`) need only:
- insert: client_id, contact_id, opportunity_id, title, starts_at, ends_at;
- update: status.

Fix: replace the table grants with those column grants, and update schema.test's matrix.

### Nit

- **n1.** 62 local days across the autumn change are refused.
  - Where: `:548` and `src/lib/actions/calendars.ts:271`.
  - October 25 to December 26 at local midnight is `62 days 01:00` and gets BK004 (probe P-D).
  - A two-month range in November hits it.
  - Fix: compare local dates in `p_tz`, or allow 62 days plus 1 hour.
- **n2.** Autumn change day: a window that opens at 01:00 starts at 01:00 CST (07:00Z), because PostgreSQL resolves the ambiguous hour to
  standard time. 01:00–04:00 gives 3 starts for 4 real hours (probe P-E). Rare; document or pin it.
- **n3.** The demo has 3 services. `scripts/demo-data.ts:1749` prices Diagnostic visit $89, Maintenance tune-up $129 and Install estimate
  free. The mockup (`settings-calendars.html:452-454`) also shows "Emergency call 60 min $149" and names the tune-up "AC tune-up". The
  brief's pack names rightly win; Emergency call could be a client-made service in the seed.
- **n4.** These mutants also survive, and are cheap pins:
  - M3: a closed override beside a custom-hours override on the same day;
  - M7: the calendar cap counted on UTC days;
  - M13: the member's max counted on client-zone days.

  All fixtures use Chicago, with times far from midnight.
- **n5.** A move whose person has left the calendar answers BK001, "That time was just taken" (`:907`). BK007 says what happened.

## Checked and holding

**Slot engine**

DST, America/Chicago (P-E, plus the pgTAP pins):

| Case | Starts |
|---|---|
| Spring 2027-03-14, 01:00–04:00, 60 every 60 | 01:00, 03:00 (no 2 AM) |
| Same day, 30 every 30, 15-minute buffers | 01:30, 03:00 |
| Autumn 2026-11-01, 30/30, buffers | 01:30, 02:00, 02:30, 03:00 (in 3 real hours) |

The pgTAP 0–6 AM window has 7 starts in autumn and 5 in spring. Phoenix does not move.

Other rules:
- Overrides: closed, custom, every 2 weeks from the anchor, and seasons on one weekday. Client closed days give "Closed".
- Buffers apply on both sides of both appointments, so the gap is before plus after.
- Min notice, max days ahead, the calendar's daily cap and the member's daily max all hold.
- Starts step from each window's start, and a start fits with its buffers inside the window.
- The 62-day bound refuses more (BK004).

The `as materialized` change (ead511af) only adds MATERIALIZED to two CTEs of a stable query, so it cannot change results. I also checked it:
a `pg_temp` copy with `as not materialized` against the live function gave 0 differing rows over 4,165 rows. That covered 3 calendars ×
3 zones, with 300 random appointments (15% cancelled, a quarter on no calendar) and both caps on.

**Booking**

- The book race holds (the int test passes, 2/2).
- Move and cancel take the same locks. Within one zone, a move against a booking serialises (`race_move.sh`).
- A buffered block across midnight locks both local days (P-G: 2 advisory locks).
- Not locking a move's old day is safe: a booking there waits on nothing, and sees the old row until commit, so it can only refuse.

**Security**

- Every function has `search_path ''`. The definers check membership (`require_client_access` / `calendar_may_edit` /
  `require_client_admin`).
- Grants are exact: anon reaches nothing (P-K: 42501 on the slots, the service entry, booking, `apply_pack_services` and the tables).
  `calendar_slots_service` is the service role's only (42501 for members too).
- No oracle (P-J): another agency's calendar, schedule, override, service and appointment give the same BK002 / BK010 / BK006 as a missing
  id.
- Staff (P-I) get CR007 when they edit another person's schedule or override, make a schedule for someone else, take over a personal
  calendar, or make a service menu.
- Contact matching stays inside the client and never overwrites. A phone of contact 1 with an email of contact 2 matches the older one,
  with the note "email …" (P-M). The answer is the id either way.
- Contacts have no check (length, format, sensitive guard) that only the new-contact path would trip, so no oracle comes through
  validation.
- RLS is on all six tables (members SELECT). rls, schema and access list all six.

**apply_pack and the module**

- `apply_pack` equals its newest body (20261017065032) plus the services call.
- `default_setup`, `client_setup`, `client_has_module`, `client_entitlements` and `client_plan_set` equal the bodies in 20261017031624, with
  only 'calendar' added. Grants are restated.
- Staff could never apply a pack (the clients update policy is admin-only), so `apply_pack_services`' admin check takes nothing away.
- The services pass claimProblems. Bumps are one past base: hvac 16, plumbing 16, roofing 17, law-firm 15, funding 15, appointment 16,
  consult 15, visit 16. content.test pins them.
- Note the merge risk the report names: lane 2 bumps some of the same packs.

**Engine**

booked, changed and cancelled (with late) come from the existing triggers (pgTAP). The reminders run's wait moves with a move (int).

**Actions**

- zod runs first. BK001–BK012 have words, and 23505 is in words for the slug and the service name. No AI or tool names in any
  client-facing text.
- Focused unit: 6 files, 315/315 (calendars actions, packs merge/schema/template-quality, demo-data, describe).
- Int: calendars 2/2.
- pgTAP: calendar_slots 44/44, appointment_book 43/43, calendars 51/51, run unmutated before and after the mutations.

## Not findings (for the controller)

- EN368 #3's "New booking alert" pack template (switched off) is in the spec but not in this brief. It needs a home, likely R5a-3.
- `calendar_slots_service` returns the people's user ids. R5b's route must not pass them to visitors.
- The report says the full e2e suite went green only file by file after the pin fixes. One full run before the merge is still owed.

## Mutations (each on the lane 1 database, then restored)

After the run, the restored bodies' checksum matched a backup taken first (8c673de2…), and the grants were intact.

| # | Mutation | Result |
|---|---|---|
| M1 | conflict probe without the existing appointment's end | killed (calendar_slots 12 fail; appointment_book aborts) |
| M2 | fit rule without buffer_after | killed |
| M3 | closed override no longer beats custom hours on the same day | **survived** (n4) |
| M4 | client closed days ignored | killed |
| M5 | no client-access check for members | killed |
| M6 | member daily max counts every calendar | killed |
| M7 | calendar cap on UTC days | **survived** (n4) |
| M8 | max days ahead ignored per start | killed |
| M9 | min notice ignored | killed |
| M10 | every-2-weeks step ignored | killed |
| M11 | weekly hours read in the client's zone | **survived** (m2a) |
| M12 | conflict look-back 1 hour instead of 2 days | killed |
| M13 | member max on client-zone days | **survived** (n4) |
| M14 | a weekday override applies to every day of its range | killed |
| M15 | move takes no lock | **survived** test:db and int; double-books under `race_move.sh` (m1) |
| M16 | cancel takes no lock | **survived** (m1) |
| M17 | no calendar-day lock for the daily cap | **survived** (m1) |
| M18 | only the start's day locked | **survived** (m1) |
| M19 | move does not leave itself out | killed |
| M20 | match by phone only | **survived** (m2b) |
| M21 | a member may book as the booking page | killed |
| M22 | a match overwrites the contact's email | killed |
| M23 | staff may edit what is not theirs | killed |
| M24 | a cancelled appointment can be moved or cancelled again | killed |
| M25 | overlapping ranges on one day accepted | killed |

Probe scripts are in the reviewer's scratchpad: `probe1.sql` (P-A to P-M, in one rolled-back transaction), `race.sh`, `race_move.sh`,
`mutate.py`, `mutations.json` and `backup_functions.sql`.

---

# Re-review 1 (fix round 1: 14bc2ace..8ab3b469, 7 commits)

Scope: the package `task-r5a-1-fix-1-package.diff`, the report's "Fix round 1" section, and every changed file. Every probe that wrote ran
inside `begin; … rollback;`, opened by a guard that refuses to run outside a transaction, and the probes deleted nothing. Two-session
evidence comes only from the project's own int file. After each run, the database still held only "Trifecta Demo".

## Verdict

**Approved.** All of I1, I2 and m1–m4 are fixed, and every nit is handled. One new Minor (a member can revive a cancelled appointment
through the status column, which m4 left open) and three Nits are carries; none of them blocks the merge.

Counts: Critical 0, Important 0, Minor 1, Nit 3.

## The coordinator's question: the lock

**Is the key one per person per day across every calendar and zone? Does every day a span touches get locked?**

It is stronger than per day. `booking_locks` (`20261022200537_calendars.sql:738`) takes
`hashtextextended('booking:' || <user uuid>, 0)`: **one key per person, with no day, zone, calendar or client in it.** So any two bookings,
moves or cancellations of one person run one after the other, whatever days their spans touch.

- The member's daily max is counted under that person key.
- The calendar's daily cap has its own key, the capped calendar's day of the start in the client's zone. That is exactly the day it counts.
- A move takes only the new start's calendar-day key. Its old day can only get freer, so a booking there at worst sees the old row and
  refuses.
- `appointment_book` locks every candidate member (`:845`), and all keys are taken in sorted order.

Evidence:
- P-F (in a transaction): the Tokyo-schedule calendar adds no key beyond the Chicago-schedule calendar's for the same person.
- The int races pass: same instant on Chicago and Tokyo, either side of midnight UTC, move against booking, cancel against booking, two
  people on a capped calendar.
- Mutants of the key per calendar (R11) and per UTC day (R12) each fail their race.

The cost is one lock per person (the `ponytail:` note).

## Findings, re-checked

| Finding | Status | Evidence |
|---|---|---|
| I1 | fixed | `p_len` overrides the service lookup; a move passes its own length; a booking passes the length it books. Probes P-A and P-B now give SLOT_TAKEN with 0 overlaps. pgTAP pins the shortened service and the switched service. R1 and R2 killed. |
| I2 | fixed | See the lock section above. R11 and R12 killed by the int races. |
| m1 | fixed | Four new two-session races, plus the zones race. M15, M16, M17 and M18 re-done as R14, R15, R13 and R12: each killed by its race. |
| m2 | fixed | Phoenix's first start is pinned to 16:00Z and differs from Chicago's 9:00. M11' killed (2 tests). The email-only match is pinned to `ka` with no new contact. M20' killed (2 tests). |
| m3 | fixed | Monday asked from 18:00 reads "Too soon to book" (P-C). Asked from noon, it returns only the noon-on starts. A finished day reads "Past". R3, R4, R5, R6 and R8 killed. One wording gap is new: N2. |
| m4 | mostly fixed | Members have table SELECT and DELETE only, insert on the form's 6 columns, and update on status. A direct write of calendar_id, the person or booked_via gives 42501 (pgTAP and P-K). The status column still lets a member revive a cancelled appointment: N1. |
| n1 | fixed | 62 local days across the autumn change are accepted (P-D: 692 rows). R9 killed. |
| n2 | fixed | Documented in the engine's header. |
| n3 | fixed | Northside's own Emergency call ($149) is added through `service_save`. |
| n4 | fixed | M3' and M7' killed. For M13, the grouping side and both sides are killed; the one-sided lookup mutant survives (N3). |
| n5 | fixed | BK007. R10 killed. |

Re-run after the fixes (lane 1):
- pgTAP: calendar_slots 52, appointment_book 49, calendars 55, schema 35, rls 77, access 38, appointments 47, apply_pack 68. **421/421.**
- int: calendars **7/7** before the mutations, and again after each restore.
- unit: calendars actions, demo-data and appointments actions, **127/127**.
- P-L, materialized against not materialized: 0 differing rows over 4,191 rows.
- P-E (DST) and P-I, P-J, P-K, P-M (security, no oracle, matching): unchanged.
- Every mutated body was restored: checksum 7f3c9d22... matches the backup taken first.

## New findings

### Minor

**N1. A member can put a cancelled calendar appointment back on a time that has since been rebooked.**

`20261022200537_calendars.sql:195` grants members `update (status)` with RLS on any row of the client. The forward-only rule lives in the
app (`src/lib/actions/appointments.ts:41`), not the database.

Reproduced in a transaction (probe3):
1. Book S at 9:00.
2. `appointment_cancel` it.
3. Book 9:00 again.
4. A member's direct `update appointments set status = 'booked' where id = <the cancelled one>` succeeds.
5. Overlapping pairs for S: 1.

The call skips the lock and the re-check, which m4 meant to close.

Fix: a `before update of status` trigger that refuses, for `authenticated`, any change out of cancelled, no_show or completed, and a pgTAP
pin. The forward moves markAppointment makes keep working.

### Nit

- **N2.** A last day cut short by `p_to` before its hours reads "Past the booking window".
  - Where: `:677` and `:692`. It is new with m3's "a start at or after p_to counts as too far", and unpinned (mutant R7 survives).
  - Probe: Monday asked from 00:00 to 08:00, on a calendar with `max_days_ahead` 365 and hours 9 to 5, reads "Past the booking window".
  - A "from now, 7 days" ask made in the morning gets this on its last day.
  - Fix: leave a clipped last day without a reason row (the caller did not ask for those hours), and pin it.
- **N3.** Two mutants survive:
  - R16: `appointment_book` locks only its first candidate member. Every race names its member (`p_member`), so an unnamed booking on a
    two-person service menu is unpinned.
  - M13 lookup side only: the member max is looked up on the client's day while appointments are still grouped on the schedule's day. A
    pin needs a start near midnight.

## Mutations (re-review 1; each restored, checksum matches the backup)

| # | Mutation | Result |
|---|---|---|
| R1 | move passes no length (back to the service's) | killed (appointment_book) |
| R2 | the engine ignores `p_len` | killed (appointment_book) |
| R3 | starts found from `p_from`, not the asked day's start | killed |
| R4 | starts outside [p_from, p_to) returned | killed |
| R5 | a day's free count includes starts outside the range | killed |
| R6 | a start before `p_from` not counted as too soon | killed |
| R7 | a start at or after `p_to` not counted as too far | **survived** (N2) |
| R8 | no "Past" reason | killed |
| R9 | back to 62 days flat | killed |
| R10 | no BK007 when the person left | killed |
| R11 | person key per calendar | killed (int: Chicago/Tokyo race) |
| R12 | person key per UTC start day | killed (int: midnight-UTC race) |
| R13 | no calendar-day lock | killed (int: capped calendar race) |
| R14 | move takes no lock | killed (int: move against booking) |
| R15 | cancel takes no lock | killed (int: cancel against booking) |
| R16 | book locks only the first candidate member | **survived** (N3) |
| M3', M7', M11', M20' | the first review's survivors | killed |
| M13' (lookup side) / M13g (grouping side) / both sides | member max zone | survived / killed / killed |

Scripts are in the reviewer's scratchpad: `probe2.sql`, `probe3.sql`, `mutate2.py`, `mutations2.json` to `mutations4.json`, and
`backup2_functions.sql`.

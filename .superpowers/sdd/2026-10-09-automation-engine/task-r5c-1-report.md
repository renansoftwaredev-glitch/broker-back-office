# Task R5c-1 report: round robin, groups and C193

Lane 1, `feat/automation-engine`. Built on BASE 8d3e7e77, then rebased onto origin feat 1e3c27b7 (lane 2's R6a-1) before the gate: one
conflict, schema.test.sql's grant-matrix description (both lanes added tables; resolved by keeping both). The controller's local ledger
commit 8d3e7e77 is now 36c396e4 (same content, on top of 1e3c27b7). Migration `supabase/migrations/20261025213333_round_robin_groups.sql`
(made with `npx supabase migration new round_robin_groups </dev/null`) sorts after lane 2's `20261025192817_outbound_core.sql`: no re-stamp.
It was edited in place once after its commit (cf9cce29, unpushed, on no shared database). Not pushed.

Status: **DONE_WITH_CONCERNS** (concerns at the end; none blocks a review).

## Commits

| Commit | What |
|---|---|
| 4e3dc3e6 | feat(db): the migration, pgTAP `round_robin.test.sql`, the pins in access, appointment_book, booking_page, rls and schema tests, generated types |
| 70b166cb | feat(calendars): Settings (round robin people, modes, next up, Groups tab), the Calendar's flag and Reassign, actions, audit labels, unit tests |
| 07505b1f | feat(booking): the round robin booking page (union of times, "With" on the booked step), the group page, embed headers, guard pins, unit tests |
| c07cf655 | test(int): `round-robin.test.ts` (public booking, Google's event per person, reassign moves it) and two round robin races in `calendars.test.ts` |
| e85d0beb | feat(demo): Northside's people named, its three calendars in a group; docs/demo.md |
| 6a21f834 | test(e2e): `round-robin.spec.ts` (3); calendar-settings.spec's round robin no longer "opens soon" |
| f89b38da | fix(calendars): self-review (a daily max out of range reads on the step; Reassign's choices reset with the person; the group's On switch label) |
| d6a34497 | test(int): the round robin races moved to days no other test of the file books (found by the full int run) |
| cf9cce29 | fix(db): people put on in one save are added in the list's order (found by round-robin.spec); migration edited in place; pgTAP 78 |
| 8d0f9886 | fix(booking): e2e findings: the zone arriving after a time was chosen goes back to the times; a group's name is a 24 px target; the spec waits for the zone move |

10 commits on 1e3c27b7 (after 36c396e4), unpushed.

## What was built

### Database (`20261025213333_round_robin_groups.sql`; pgTAP `supabase/tests/round_robin.test.sql`, 78)

- **`calendar_groups`** (client_id, name, slug unique per client, description, active, sort, created_at, updated_at; `unique (client_id, id)`
  leads with client_id, so it serves the client key): RLS on, members SELECT through `accessible_client_ids`, authenticated SELECT only,
  service_role full; the `audit_settings` trigger ("Added a calendar group"). Owners and admins manage it through
  **`calendar_group_save(p_client_id, p_id, p_group jsonb, p_calendars bigint[])`** (creates or replaces; the group's calendars become exactly
  `p_calendars`; CR007 staff, BK010 unknown group, BK002 a calendar not the client's, 23505 a link part used) and
  **`calendar_group_delete(p_id)`** (its calendars stay, in no group).
- **`calendars.group_id`** (FK `(client_id, group_id)` → `calendar_groups (client_id, id)` on delete set null; index `calendars_group_idx`) and
  **`calendars.rr_mode`** (`availability` | `equal`, default `availability`). The calendars audit trigger lists both.
- **`calendar_members.joined_count_base int not null default 0`** and **`appointments.cancelled_by_staff boolean not null default false`**
  (set by the BEFORE UPDATE OF status trigger `appointment_cancel_mark`: a cancel made while the session's role is `authenticated`, which
  holds inside the definer functions too, is the team's; the customer's link, a text reply, Google and Calendly are not; on again clears it).
- **`private.round_robin_counts(c)`** and **`private.round_robin_order(c)`** (definer, `search_path ''`, nobody's to call). The mode rules as
  built:
  - **Availability (by priority):** `priority` ascending (1 is the highest; the screens write 1 High, 2 Medium, 3 Low), then the fewest
    bookings on this calendar made in the last 30 days (`created_at`), then the one added first (`calendar_members.created_at`, then id).
  - **Equal:** the lowest count, then the one added first. Count = `joined_count_base` + the member's appointments on this calendar that are
    not cancelled, or that the team cancelled [A]. The 30-day count uses the same rule.
  - A member who joins (`calendar_members_set`) starts at the lowest count of the members who stay: `joined_count_base` = that lowest count −
    their own count on the calendar. With nobody staying, 0.
- **`appointment_book`** (newest body 20261024120147_google_busy.sql, same signature, grants restated): BK003 for class only. Without
  `p_member`, a round robin calendar's members are locked (`booking_locks`, as before), then put in the calendar's order under the locks (a
  member added after the locks were taken is left out of that booking), and the first one the slot engine offers that start takes it. The
  slot engine is unchanged, so availability, overrides, closed days, appointments on any calendar, Google busy times, buffers, `daily_max`
  and the calendar's cap all count. A member's own booking keeps EN373's second pass (BK014–BK018 "Book anyway", BK023, BK001); the
  service role (the booking page) gets BK001 only, so the page never books someone over their `daily_max`.
- **`calendar_members_set`** (newest body 20261024010036_calendar_settings_fix.sql): members already on keep their rows (their place in line
  and their count); schedule, priority and daily max change in place; those left out are deleted; someone new is inserted with their base,
  in the list's order (`with ordinality`, so "the one added first" is the first in the list; cf9cce29). A list item with no `user_id` is
  22023.
- **`calendar_next_up(p_calendar)`** (members of a client they reach; BK002 otherwise): the order, for Settings' preview line.
- **`appointment_reassign(p_id, p_member)`** (authenticated): `appointment_for_change` (BK006/BK022), CR007 unless owner or admin, 22023 the
  same person, CR038 someone who does not reach the client, BK020 a time past. A calendar that is on gives it only to someone on it (BK007).
  Under both people's locks: inside the calendar's booking window (now + notice to now + days ahead) the slot engine for that person, the
  appointment itself not counted; nearer or further than the window, or on a calendar that is off or none (a flagged one), no other
  appointment overlapping (with the buffers) and no Google busy time. Not free: **BK026**. Then `assigned_user_id` changes: the existing
  triggers tell the new person ("New booking: …", `appointment_alerts`) and queue Task R5b-4's write-back job (gen + 1), which patches the
  event to the new person. The time does not change, so no `appointment.changed`.
- **`private.booking_page_open`** (newest body 20261024223817_booking_page.sql): `type in ('personal', 'round_robin')`. That opens round robin
  calendars to `booking_page_view`, `_take`, `_book`, one-time links, change links and `client_booking_path`.
- **`booking_page_book`** (newest body 20261025001057_booking_after.sql, same signature): the answer adds `with`, the first name of whoever
  took the booking (`private.first_name_of`: the first word of `full_name`, never the sign-in address; null without a name).
- **`booking_group_view(p_client, p_group)`** (service role only): the business, the group's name and description, and its calendars the
  page books (name, link part, length, price, a personal calendar's person's first name); null for an unknown business or group, a group
  turned off, one with nothing to book, another business's group or a business in Deleted.
- **C193:** `private.calendar_person_left(p_user)`: for each calendar of a client the person no longer reaches (not an owner or admin of its
  agency, not assigned; a client in Deleted counts as reached, as its assignments stay), their membership of round robin, service menu and
  class calendars ends, and their active personal calendar there is turned off (its person stays). Each change is audited
  (`settings.calendar_members.update`, `calendar.turned_off`). Appointments are not touched. Triggers: AFTER DELETE on `client_assignments`
  (an unassign, or a removed member's cascade) and a deferred constraint trigger AFTER UPDATE OF role OR DELETE on `agency_members`
  (an admin made staff: at commit, after `set_member_role` gave the new assignments). Existing data is put right once at the end of the
  migration. Purging a client and deleting an agency were run by hand with assignments and calendars in place (rolled back): no error.

### Screens and server

- **Settings → Calendars** (`calendar-wizard.tsx`, `calendar-list.tsx`, `groups.tsx`, `page.tsx`, `src/lib/data/calendars.ts`):
  - a round robin calendar's people step: each person's priority (High, Medium, Low) and "Most a day" (daily max, with the hint "Leave
    empty for the calendar's own limit."), the mode switch ("By priority" / "Equal turns", one sentence each), "Who gets the next booking:
    …" (from `calendar_next_up`, for a saved calendar), and "The booking page never names who will take a booking; the confirmation says
    who." Priorities and daily max are now kept as saved for every type (before, every save reset priority to 1).
  - a round robin calendar's link and embed copy (class and service menu still say "Booking page coming soon").
  - the **Groups** tab: list (name and link, calendars, status, a warning when none of its calendars takes bookings), New group, Edit (name,
    link name, description, its calendars, On), Copy link, Copy embed, ⋮ Turn off or on, Delete. Group links go through `appUrl`
    (`groupBase`).
- **The Calendar** (`calendar-board.ts`, `appointment-panel.tsx`, `book-dialog.tsx`, `board.ts`): round robin calendars book from the
  Calendar and the Book dialog (the database picks the person; the dialog says "The next free person in line takes it."). An appointment
  whose person no longer reaches the client is **flagged** "Assigned to someone who left this account" in the panel and in its accessible
  name. Owners and admins get **Reassign** ("Give it to", the calendar's people while it is on, else anyone on the client) on a flagged
  booking ahead and on any round robin booking ahead.
- **The booking page** (`src/lib/booking/server.ts`, `words.ts`, `booking-flow.tsx`): a round robin calendar's times are the members' union,
  each start once (`timesOf`); nothing names a person before booking; the booked step adds "With <first name>".
- **The group page** `/b/<client>/g/<group>` (`src/app/(public)/b/[client]/g/[group]/page.tsx`, `not-found.tsx`): the business bar, the
  group's name and description, and a link per calendar (length, price, "With <first name>" for a personal one) to its own page (the
  visitor's `?tz=` kept). No form: the booking, its per-IP count, honeypot and stamp are the calendar page's. Every group link that books
  nothing reads the calendar links' 404 page. Headers: the `/b/` rule (booking headers) plus an embed rule for `/b/<client>/g/<group>` as for a
  calendar's page (never a token page). `booking_group_view` is pinned in `tests/unit/admin-client-guard.test.ts`.
- Actions: `saveCalendarGroup`, `deleteCalendarGroup`, `reassignAppointment`; `rrMode` in `saveCalendar`; BK026 in words; BK003 now "Class
  calendars cannot take bookings yet."; audit labels for `settings.calendar_groups.*`.
- Demo: Northside's three booking people get their names (`user_metadata.full_name`), so "Diagnostic visit" (round robin) confirms "With
  Marcus"; a group "Book with Northside" (`/b/northside-heating-air-demo/g/book`) of its three calendars; docs/demo.md says so.

## TDD and mutation evidence

- pgTAP `round_robin.test.sql` was written first and run on BASE: it stopped at `column "rr_mode" of relation "calendars" does not exist`;
  after the migration, 3 of 75 failed (two expectations corrected: a member's booking over a daily max is EN373's BK018 "Book anyway",
  the page's is BK001, so both are pinned; one fixture read another client's calendar through RLS), then 76/76. The e2e then found that
  people put on in one save were inserted in another order (an anti-join's); two tests were added first and failed (`have: Sam, Tia`,
  `want: Tia, Sam`), then the fix (cf9cce29): 78/78.
- Mutations, each applied inside a copy of the test file's own transaction (rolled back) and each killed (test numbers of the 76-test file, before cf9cce29 added two):

  | Mutation | Failed tests |
  |---|---|
  | M1 the order ignores the 30-day count | 6, 7, 8, 11, 12 |
  | M2 equal mode ignores `joined_count_base` | 27, 30, 33 |
  | M3 `calendar_members_set` replaces every row (the old way) | 24 |
  | M5 no C193 trigger on `client_assignments` | 65, 66, 69 |
  | M6 a team cancel is not marked | 29 |
  | M7 a group that is off still shows | 58 |
  | M8 reassign without the slot check | 39, 40, 43 |
  | M9 the page opens personal calendars only | 56, 59 |
  | int: `booking_locks` a no-op (applied to the local database, restored from its migration body) | the round robin race (both bookings on one person) |

- Unit tests for words, the wizard, the list, the board, the actions, the booking helpers (`timesOf`, `parseGroupView`), the headers and the
  guard were written before their code and seen failing (e.g. `TypeError: timesOf is not a function`; the wizard's radio not found).
- Integration `tests/integration/round-robin.test.ts` (2) and the two round robin races in `calendars.test.ts` were written with the code
  in place on the database (they could not fail on BASE: BK003 refused every round robin booking); the race's red is the mutation above.

## Gate

Lock `Worktrees\e2e.lock` held by "lane 1 Task R5c-1 gate" from 18:31 (lane 2 released it then, after pushing R6a-1) to 19:47.

| Step | Result |
|---|---|
| rebase onto origin feat 1e3c27b7 | done (one test-file conflict, see the top); no `package.json` change, so no `npm ci` |
| db reset, seed:packs, demo:seed | done (14 packs; Northside "3 calendars (and Book a visit, off) in a group, 3 people, 12 visits"); done again after cf9cce29 |
| test:db | **PASS, 167 files, 8,211 tests**; after cf9cce29 **PASS, 167 files, 8,213 tests** |
| unit | **6,441 / 6,441 (302 files)**; again after the last fix: **6,441 / 6,441** |
| int (verbose: LEDGER `task-r5c-1-int.log`) | **932 / 933 (90 files)**, 1,314 s. The one failure was this task's new race test: it booked day 5 at 10:00, which the zones race of the same file already books for the staff member, so the second booking was SLOT_TAKEN. Moved to days 12 and 13 (d6a34497): `calendars.test.ts` alone 12 / 12. After cf9cce29: calendars, round-robin, booking-page, booking-after, google-write-back and google-busy **54 / 54 (6 files)**. The whole int was not run again |
| typecheck | clean (again after the last fix) |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones) (again after the last fix) |
| build | OK (Next 16.4.2; `/b/[client]/g/[group]` dynamic). Not run again after 8d0f9886 (a one-line state reset and a class), which typecheck, lint and the e2e run's dev server compiled |
| gen:types | no diff (twice) |
| e2e booking-page, booking-after, calendar-settings, calendar, round-robin | first run 25 passed, 1 failed, 2 not run: round-robin.spec's Settings test found the members' order (cf9cce29). round-robin.spec alone then found axe target-size on a group's name in the Groups list (20 px), that the group page has nothing to hydrate (the spec waited for React), and an empty details step when the visitor's zone arrives after a time was chosen (8d0f9886). Final run of the five: **28 / 28** (5 + 6 + 5 + 9 + 3), 4.5 min |
| demo:reset | done |

## Screenshots (LEDGER `design/built/r5c-1/`)

16 files, 1440 and 390 each, made by a temporary spec (deleted, never committed) on a client named as the mockups' Northside, its people
Marcus Bell (who leaves the client), Luis Ortega and Dana Reyes: `settings-round-robin` (the people step: priorities, "Most a day", the two
modes, who gets the next booking), `settings-groups`, `settings-group-edit`, `calendar-flagged` (the flag and Reassign in the panel),
`group-page`, `group-unavailable`, `round-robin-page` (nobody named), `booked-with` ("With Luis" at 1440; "With Dana" at 390, Luis being
booked then). Left uncommitted for the controller. The "N" circle is Next's development badge.

## Deviations (with reasons)

1. **No "assigned" engine event.** The engine has none for appointments, and `appointment.changed` means "the time changed" (its trigger
   picker says "An appointment moves"); emitting it on a reassign would send "your visit moved" messages for a time that did not move. A
   reassign fires what an assignee change already fires: the new person's in-app alert and the Google write-back job. pgTAP and int pin
   "no appointment.changed".
2. **Google busy stays per person, as R5b-1 built it** (each member's `calendar_busy` row, read through the client's one connection, which
   sees the connected account's calendar and any colleague's calendar it may read). Under EN392 that is the connected account in practice;
   nothing was narrowed to it, so a colleague whose calendar the account can see also counts.
3. **"Cancelled by staff" needs a column** (`appointments.cancelled_by_staff`): no existing column says who cancelled (a text reply's cancel
   has no reason).
4. **C193 covers every unassign path, not only `set_client_assignments`:** triggers rather than a re-created `replace_assignments`, so a
   removed member (the cascade) and an admin made staff (deferred to commit) are covered too. Service menu and class memberships end as round
   robin ones do (they also keep a person bookable).
5. **Reassign outside the booking window** (nearer than the notice, or a calendar that is off) checks overlap and Google busy only, not the
   person's hours: the slot engine applies the notice, which would refuse handing on a booking an hour away. The rule is in the function's
   header.
6. **The group page has no form**, so the rate limit and honeypot are the calendar page's that it links to (the brief's list applies to
   posts). Its headers and no-oracle answers are the `/b/` ones.
7. **Priority values 1/2/3** for High/Medium/Low (the column allows 1–10, 1 the highest as R5a-1 ordered it); a person with 4–10 reads Low.
   New people start High (the column's default), so a legacy member (1) and a new one are level.
8. **The preview line** shows the saved order (it counts bookings); a calendar not saved yet shows none.

## Concerns for later tasks

1. **The whole int was not re-run after the last two fixes** (cf9cce29's insert order, 8d0f9886's booking-flow reset); the six calendar and
   booking int files were (54 / 54), and the build was not re-run after 8d0f9886. The merge gate is the check of record.
2. **No engine event for a reassign** (deviation 1). If workflows should react to it, an `appointment.assigned` trigger is a small task.
3. **A round robin booking's reschedule link** reads its own person's times (`booking_change_slots`, R5b-3). If that person left the
   client (C193), the link shows no times until the team reassigns it. Proposal: a reschedule of a round robin booking follows the
   calendar's order.
4. **8d0f9886 touches R5b-2's booking flow**: the dead end (the details step with no time when the visitor's zone arrives late) was
   pre-existing; the fix sends the visitor back to the times. No automated test drives that exact timing (the spec now waits for the move).
5. Equal mode counts every appointment of the calendar at each booking (`ponytail:` note in `round_robin_counts`); a counter column if a
   calendar ever holds hundreds of thousands.
6. The audit row of `calendar_members_set` lists people only (R5a-2's shape), so a change of priority or daily max alone is not in the
   audit log.
7. C193 does not restore anything when a person is assigned again: their personal calendar stays off and their round robin places are gone
   until an owner adds them back (on purpose: nothing is turned on behind the owner's back).
8. The group page is always noindex (no per-group "Let search engines list this page" switch).
9. The booked step now says "With <first name>" for personal calendars too (the same answer for every calendar); people with no name in
   their account show no "With" line.

## Fix round 1 (task-r5c-1-review.md; Ruling EN436: every finding)

`20261025213333_round_robin_groups.sql` was edited in place (unpushed until the merge, on no shared database) and applied by `db reset`.

### Commits

| Commit | Fixes |
|---|---|
| 47cc56ec | fix(db): I1, I2, m1, m2, m4, m8, m9, m11 (SQL and pgTAP; `round_robin.test.sql` 78 → 104) |
| ecea3a0e | fix(calendars): m1 (the panel's Assign anyway), m3, m5, m7, m9 (words), m10, m12; unit tests |
| 934e35f6 | test(e2e): m6, m7 and m1 in `round-robin.spec.ts` |
| aff4bc5e | chore(types): generated types (`appointment_reassign` takes `p_anyway` and `p_reason`) |
| 5d077f74 | fix(calendars): the reason sent as the generated type asks (`?? undefined`; found by typecheck after gen:types) |

### What changed

- **I1** (pgTAP section 11): Sam's Friday visits after he left, one on his personal calendar (now off) and one on no calendar. Given to Mia: refused (BK026) while she has a visit then, refused while she is busy in Google, then given once she is free. The window's other entry is pinned in section 6: with `rr`'s notice at 30 days, Tia's daily max and Mia's hours still refuse, and someone free takes it.
- **I2** (section 9): Sam taken off client B only keeps every place on A, and A's personal calendar stays on. Tia made an admin keeps her places. Tia made staff again, assigned to A, keeps them too, with the deferred trigger firing at the end of the change. That third case kills mutant C after m11 (see the table). Sam's service menu membership ends with the rest (`k.type <> 'personal'`).
- **m1** `appointment_reassign(p_id, p_member, p_anyway default false, p_reason default null)`. The old two-argument signature is gone, so there is no overload.
  - The free check covers every calendar: an overlapping appointment of the new person, or a Google busy time, refuses with BK026, and Assign anyway never goes past either.
  - On a calendar that is on, `private.calendar_rule_broken(..., p_reassign => true)` also checks the person's hours (BK014), a closed day (BK015) and the person's daily max (BK018). It is re-created from its newest body (20261024031503) with the new parameter; the old signature is dropped and its callers pass four arguments. Only the notice, the booking window and the calendar's own day cap (which already counts this appointment) are waived.
  - A broken rule is raised by its code. `p_anyway` needs a reason of 1 to 300 characters (22023 otherwise) and goes past the rule.
  - Every reassign writes `appointment.reassigned` to the audit log. Before: the title and the person. After: the title, the person, and for Assign anyway the rule (`outside`) and the reason, masked by `private.mask_sensitive`.
  - The action returns `anyway: <code>` for BK014, BK015 and BK018. The panel then shows "<why> Assign anyway?" with a required reason box (focused), "Assign anyway" and "Choose someone else", following the Book dialog's pattern. The audit label reads "Reassigned an appointment".
- **m2** A booking with no calendar reads the new person's `calendar_busy` directly, with no buffers, while the client's busy times count.
- **m3** The honeypot's `with: null` is the accepted difference, now explained in the comment where it is made. Naming the next person would read the calendar's order for every bot.
- **m4** A round robin calendar with nobody on it (`nobody`) is in group `visits` and is absent from `booking_group_view`.
- **m5** "Priority" and "Most a day" are visible labels above their controls. The accessible names keep whose they are, and the placeholder is gone.
- **m6** `round-robin.spec.ts` runs axe and checks for sideways scroll at 375 and 390 px on the round robin people step and on the panel after Reassign.
- **m7** `moveAllowed` (board.ts): Move is off when the appointment's person left. The e2e confirms Move is disabled on the flagged booking.
- **m8** After a reassign, the person who had the booking gets an in-app note "<title>, <when>: given to <name>" in their own schedule's zone. No note when they reassigned it themselves or have left the client.
- **m9** `calendar_archive` (newest body 20261023021619, grants restated) and `calendar_save` refuse with **BK027** to turn on a personal calendar whose person no longer reaches the client: "Its person no longer works on this client. Give the calendar to someone who does, then turn it on." Saving it while it is off still works, and giving it to another person is `owner_guard`'s CR038 as before.
- **m10** `cellPreset`: a free cell of one person of its calendar opens Book with that person. `memberFor`: a round robin booking then pins that person while the cell's time is chosen; any other time lets the calendar's order choose. The dialog says "With <email>" when pinned.
- **m11** `calendar_person_left(p_user, p_client default null)`: a `client_assignments` delete looks at that client's calendars only (`to_jsonb(old) ->> 'client_id'`). An `agency_members` role change or removal still looks at every client.
- **m12** Each mode is one sentence. A group's calendar that books nothing says why: "Off", "Booking page coming soon" or `noPeople` (`groupCalendarNote`).

### Tests first (EN413): the failing output on the code before the fixes

- **pgTAP** (`round_robin.test.sql`, 102 then, on the round-0 migration):
  ```
  # Failed test 42: "nor Tia: free then, but at her daily max (fix round 1, m1 ...)"   caught: BK026  wanted: BK018
  # Failed test 46: "Assign anyway needs a reason"   caught: 42883: function appointment_reassign(bigint, unknown, p_anyway => boolean) does not exist
  # Failed tests 47-51 (Assign anyway, the audit row, m8's note): the same 42883, then have 0 want 1
  # Failed test 58: "inside the notice, Tia's daily max still counts"   caught: no exception  wanted: BK018
  # Failed test 59: "and Mia's hours do (Tuesday 13:00 ...)"            caught: no exception  wanted: BK014
  # Failed test 94: "fix round 1 (m2): a booking with no calendar reads her Google busy times too"   caught: no exception  wanted: BK026
  # Failed tests 97, 98: "Sam's personal calendar cannot be turned on again" / "nor by saving it as on"   caught: no exception  wanted: BK027
  # Looks like you failed 13 tests of 102
  ```
  The I1, I2 and m4 rows guard behaviour the code already had, so the review's mutants and new ones were run on the fixed migration. Each ran inside a copy of the file's transaction and was rolled back:

  | Mutant | Result |
  |---|---|
  | A (the review's): reassign without its free check | killed (41, 45, 47, 50, 51, 94–98) |
  | C: C193 ignores `client_assignments` | survived the first version: m11's scoping makes the B-only case unable to touch A. Killed by the added role-change case (test 82) |
  | D: C193 ignores the owner and admin role | killed (80, 82) |
  | G: the group page lists every calendar that is on | killed (68) |
  | m1: reassign skips the rules | killed (42, 45, 50, 58, 59) |
  | m1b: the rules read without the waiver | killed (58, 59, 60, 72) |
  | m2: no calendar, busy not read | killed (96, 98) |
  | m8: the old person not told | killed (51) |
  | m9: archive without the check | killed (99) |

- **Unit**, on the round-0 code: 11 failed of 75 (calendars, actions, audit labels), for example:
  `TypeError: cellPreset is not a function`; `TypeError: moveAllowed is not a function`; `TypeError: reassignQuestion is not a function`;
  `expected 'Another change' to be 'Reassigned an appointment'`; the reassign action `expected { ok: false, …(1) } to deeply equal { ok: false, …(2) }` (no `anyway`);
  `expected '<dialog …' to contain '<label for="cal-priority-…'`; `expected 'The person with the highest priority …' to be 'The free person …'`.
- **e2e** (m6, m7, the m1 panel) were written into `round-robin.spec.ts` and run in the merge gate's whole suite. They were not run on the old code: that needed a Playwright run under the lock before the fixes.

### Runs

pgTAP `round_robin` 104/104 after a clean `db reset`. Focused int (`round-robin.test.ts`, `calendars.test.ts`) 14/14. Unit (calendars, actions, audit labels) 75/75. Everything else is the merge gate (`merge-r5c-1-report.md`).

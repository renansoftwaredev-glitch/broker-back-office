# Task R5c-1 review: round robin, groups, reassign, C193

Reviewed: `feat/automation-engine` 4e3dc3e6..8d0f9886 (10 commits on 36c396e4, unpushed), against `task-r5c-1-brief.md`, `task-r5c-1-report.md`,
`task-r5c-1-package.diff` and `r5-calendars-spec.md` (R5c, Amendments, Rules). Nothing was committed, staged or pushed.

## What I checked, and how

- **Function bodies.** I diffed each re-created function against its newest earlier body. `appointment_book` (20261024120147) changes only
  the BK003 line and the reorder under the locks. `calendar_save` (20261025001057) adds only `rr_mode`. `calendar_members_set` (20261024010036)
  changes only as described. `private.booking_page_open` (20261024223817) adds only `round_robin`. `booking_page_book` (20261025001057) adds
  only `with`. No later migration (lane 2's `outbound_core`) re-creates any of them. Grants are restated. The calendars audit trigger keeps
  every column and adds `rr_mode` and `group_id`.
- **Live database (lane 1, 55322).**
  - Column privileges: authenticated has select only on `calendars.group_id`, `calendars.rr_mode`, `calendar_members.joined_count_base` and
    `appointments.cancelled_by_staff`; anon has none.
  - `calendar_groups`: RLS is on, with one select policy for authenticated.
  - Every new or re-created definer has `search_path=""`. The ACLs are as the report says: `booking_group_view` is service role only, and the
    private helpers are nobody's to call.
- **pgTAP.** `round_robin.test.sql` passes 78/78 on its own. Then I ran the mutants below. Each mutant ran inside a copy of the file's own
  transaction and was rolled back.
- **C193 probes.** These were ad-hoc and rolled back. Staff on clients A and B, unassigned from B only, keep A's 4 memberships and A's
  personal calendar stays on. Staff promoted to admin (`set_member_role`, then `set constraints all immediate`) keep all 4. So the code is
  right on both paths, but no test pins either one (I2).
- **Unit.** 7 files (calendar-wizard, board, calendars words, booking words, next-config, admin-client-guard, actions/calendars): 86/86.
- **Screens at 390.** I read all 8 of the 390 px screenshots. I read the e2e spec for its axe and `narrow` coverage. Per the rules I ran no
  Playwright and no full suite.

| Mutant (single pgTAP file) | Result |
|---|---|
| A. `appointment_reassign`: the other branch (calendar off or none, or outside the window) sets `v_free := true` | **survives** (78/78) |
| C. `calendar_person_left` ignores `client_assignments` | **survives** (78/78) |
| D. `calendar_person_left` ignores the owner and admin role | **survives** (78/78) |
| E. equal mode stops counting the team's cancels | killed (tests 21, 22, 27, 30, 33) |
| G. `booking_group_view` lists every calendar that is on (`k.active`), not what `booking_page_open` opens | **survives** (78/78) |

## Findings

### Critical

None.

### Important

**I1. Reassign's other branch has no test. A flagged booking on a personal calendar always takes that branch.**
- **Where:**
  - `supabase/migrations/20261025213333_round_robin_groups.sql:499-503`;
  - `supabase/tests/round_robin.test.sql:263-302`.
- **What happens.** Every reassign test runs inside the window. That holds for pgTAP (calendar `rr`: notice 0, 365 days), for int
  (`round-robin.test.ts`: notice 0) and for e2e ("Team visits", a weekday ahead, active calendar). So mutant A passes the whole pgTAP file. Int
  and e2e cannot catch it either: they only reassign to someone free.
- **Failure scenario.** Sam leaves client A, and C193 turns his personal calendar off. His visit tomorrow at 10:00 is flagged. A later change
  breaks the overlap or Google busy check in this branch. An owner then gives the visit to Mia, who already has a 10:00. The database accepts
  it, and Mia is double-booked. No test goes red.
- **Fix.** Add pgTAP cases after section 9, on Sam's flagged booking on `pers` (now off):
  1. To Mia when she has an overlapping appointment: BK026.
  2. To Mia when she is busy in Google (`calendar_busy` row): BK026.
  3. To Mia when she is free: lives.
  4. One case on an active calendar inside its notice: give `rr` a `min_notice_min` and reassign a booking starting sooner. This pins the
     branch's other entry.

**I2. Nothing pins who stays after C193.**
- **Where:**
  - `supabase/migrations/20261025213333_round_robin_groups.sql:805-807`;
  - `supabase/tests/round_robin.test.sql:360-391`.
- **What happens.** The trigger runs on every `client_assignments` delete in the app and on every role change. Mutants C and D pass 78/78. The
  only C193 cases are people who reach nothing afterwards, so a check that removes "everyone not an owner or admin", or "everyone with no
  assignment", still passes. My probes show the current code is right, but the invariant is unprotected.
- **Failure scenario.** A later edit drops the `client_assignments` check. Then taking Sam off client B alone strips him from every round robin,
  service menu and class calendar of client A, and turns A's personal calendar off. The same happens to every staff member whose access is
  narrowed anywhere. Nobody is told, and it is undone only by hand.
- **Fix.** Add the two probes I ran as tests:
  1. Staff on A and B, unassigned from B: A's memberships and A's personal calendar are untouched.
  2. Staff promoted to admin (`set_member_role` then `set constraints all immediate`): memberships kept.

  Also assert that a service menu membership ends. Sam could be put on a service menu calendar in the fixture. Only round robin is checked at
  line 368.

### Minor

**m1. A reassign inside the notice, on an active calendar, skips the person's hours, time off, closed days and daily max** (concern 7).
- **Where:** `20261025213333_round_robin_groups.sql:496-503`.
- **Failure scenario.** The default notice is 120 minutes. An owner hands a visit 90 minutes away to Bo, whose day is closed by an override or
  who is at his daily max. It succeeds, and Bo gets "New booking". The brief's words are "who is free then (the slot re-check runs for that
  member)".
- **Fix.** On an active calendar, outside the window, also refuse when `private.calendar_rule_broken(c, p_member, …)` returns anything but
  BK016 or BK017. For BK018, count only the person's own cap: a reassign adds nothing to the calendar's cap, and that count includes this
  appointment. Keep overlap and Google busy only for a calendar that is off or none, where the new person has no hours on it.

**m2. A booking with no calendar is reassigned without the Google busy check.**
- **Where:** `20261025213333_round_robin_groups.sql:502` (`c.id is not null and …`). The header at line 463 says otherwise.
- **Failure scenario.** A flagged manual booking with no calendar goes to someone busy in Google then.
- **Fix.** For a booking with no calendar, read `calendar_busy` for `p_member` directly, with no buffers. Or correct the header.

**m3. The honeypot's answer differs from a real one.**
- **Where:** `src/lib/booking/server.ts:282`.
- **What happens.** The trap returns `with: null`, while a real booking on a named personal or round robin calendar returns a first name. A bot
  that fills the hidden field can tell it was caught. The rule is that the trap "gets the booked answer".
- **Fix.** Give the trap a plausible `with`, such as the first in line from a service-role read or the personal calendar's person. Or record
  the accepted difference in the comment.

**m4. The group page's "only calendars it books" filter is untested** (mutant G survives).
- **Where:** `20261025213333_round_robin_groups.sql:621`; `round_robin.test.sql:336-339`.
- **Failure scenario.** A later change lists class, service menu or peopleless calendars on the public group page, and each of their links
  404s.
- **Fix.** Put a class calendar, or a round robin calendar with no members, in group `visits` and assert it is absent.

**m5. "Most a day" has no visible label once filled, and the priority select has no visible label at all.**
- **Where:** `src/components/calendars/calendar-wizard.tsx:344` (priority select, aria-label only) and `:359` (input, placeholder as its only
  visible label).
- **What happens.** In `settings-round-robin-390.png` the filled box reads only "4". Accessible names exist, so axe passes, but WCAG 3.3.2
  wants a persistent visible label.
- **Fix.** Show small visible labels ("Priority", "Most a day") above both controls.

**m6. The new staff screens are not checked at 375 or 390.**
- **Where:** `tests/e2e/round-robin.spec.ts:77-143` and `:195-232`.
- **What happens.** The round robin people step and the Calendar panel's flag and Reassign run axe at 1440 only. `narrow()` runs for the
  Groups tab (390) and the group page (375) only. The brief asks for WCAG at 375 and 390 for the new screens. The 390 screenshots show no
  sideways scroll.
- **Fix.** Add `narrow(page, 375, …)` and `narrow(page, 390, …)` for the people step and for the panel after Reassign.

**m7. Move is offered on a flagged booking and then refused.**
- **Where:** `src/lib/data/calendar-board.ts:196`.
- **What happens.** On a flagged booking on an active calendar, `canMove` is true; `calendar-flagged-390.png` shows Move enabled.
  `appointment_move` then raises BK007, because the person is no longer on the calendar.
- **Fix.** `canMove: … && !left`. Reassign comes first.

**m8. The person a booking is taken from is not told.**
- **Where:** `private.appointment_alerts` (20261024031503) tells only `new.assigned_user_id`.
- **What happens.** Spec Amendment 3 alerts the assigned person on every change. After a reassign, the old person still has "New booking: …"
  in their alerts and nothing saying it went away.
- **Fix.** In `appointment_reassign`, call `notification_add` for the old person when they still reach the client: "<title>, <when>: given
  to <name>".

**m9. An owner can turn a departed person's personal calendar back on.**
- **Where:** `calendar_save` and `calendar_archive`. `owner_guard` fires only when `owner_user_id` changes, not when `active` does.
- **Failure scenario.** An owner turns it back on, and the public page books someone who left the client. That undoes C193.
- **Fix.** Refuse turning on a personal calendar whose person does not reach the client (CR038), in both functions.

**m10. Staff can book a round robin time from one person's cell and get someone else.**
- **Where:** `src/lib/data/calendar-board.ts:214-222`; `src/lib/calendars/board.ts` `freeName`.
- **What happens.** The Calendar's free cells for a round robin calendar still carry one option per member, with "with <email>" in their
  names. The person filter also shows a member's own times. Staff filtering to Luis and picking his 10:00 get Marcus when Marcus is first in
  line. The dialog does say "The next free person in line takes it."
- **Fix.** One option per start for round robin, with no "with" in the cell's name.

**m11. C193 reads more calendars than it needs.**
- **Where:** `20261025213333_round_robin_groups.sql:800-809`.
- **What happens.** `calendar_person_left` scans every calendar of every client once for each deleted assignment row. That is fine at today's
  size.
- **Fix.** Pass `old.client_id` from the `client_assignments` trigger to scope the scan, and keep the all-clients form for the
  `agency_members` trigger and the one-time fix.

**m12. Small wording slips.**
- `src/lib/calendars/words.ts:136-138`: each mode has two sentences, where the brief asks for "one plain sentence on each mode".
- `src/components/calendars/groups.tsx:230`: an active personal or round robin calendar with no people reads "Booking page coming soon". It
  should read `CALENDAR_WORDS.noPeople`.

## The implementer's concerns

1. **The full int was not re-run after cf9cce29 and 8d0f9886, and build not after 8d0f9886. Accepted.**
   - All six int files that touch `calendar_members` or `setCalendarMembers` were re-run: calendars, round-robin, booking-page,
     booking-after, google-busy and google-write-back, 54/54. No int file touches `booking-flow.tsx`.
   - 8d0f9886 is one `setStep` line, a class and the spec. Typecheck and lint are clean.
   - The merge gate must still run build and the whole int before the push.
2. **No engine event on a reassign. Accepted; record it for Renan.**
   - The trigger catalog has no appointment assigned event. `appointment.changed` is "An appointment's time changes"
     (`src/lib/automation/catalog.ts:682`), so emitting it would send "your visit moved" for a visit that did not move.
   - pgTAP and int pin that it is not emitted.
   - If workflows should react, `appointment.assigned` is a small follow-up task.
3. **Google busy is still per person. Accepted.**
   - For a union of members this is the right meaning: each member's busy times block only that member.
   - The EN392 limit (only the connected account's calendar is read) is R5b-1's, and the people step says "Google busy times: not connected"
     for each person.
4. **Extras. All accepted.**
   - `cancelled_by_staff` is needed: the brief's equal-mode rule needs to know who cancelled, and no column said so.
   - Triggers for C193 are better than re-creating `replace_assignments`: they cover the cascade of a removed member and a demotion. They
     need the tests in I2.
   - Ending service menu and class memberships is inside the brief's "takes them off that client's calendars". It is not tested (I2).
5. **8d0f9886's fix to R5b-2's booking flow, with no test of that timing. Accepted.**
   - The reset is correct and minimal, and never leaves the booked step. Focus goes to the pick step's heading through the existing step
     effect.
   - A unit test of the state reset would be cheap, but there is no BookingFlow unit test to extend. Not required.
6. **A round robin reschedule link shows no times once its person has left. Accepted for now (Minor).**
   - The customer sees "Off this day" on every day, and the cancel link still works.
   - Proposed follow-up: when the booking's person is no longer on the calendar, `booking_change_slots` and `_move` follow the calendar's
     order.
7. **A reassign nearer than the notice, or on an inactive calendar, checks only overlap and Google busy. Partly accepted.**
   - Skipping the notice is right, and a calendar that is off gives the new person no hours to check.
   - Skipping hours, time off and daily max on an active calendar is not needed for a hand-off. See m1 for the fix and m2 for the missed
     Google check.

## Spec compliance

Everything in the brief's "Do", "Data" and "Tests" is built:
- round robin union slots, with the day's reason in words;
- both modes with their tie-breaks, chosen inside `appointment_book` under the same locks;
- reassign with its slot re-check and the write-back;
- `calendar_groups` with RLS, the group page and the Groups tab;
- C193 with the flag text "Assigned to someone who left this account" and Reassign, and no appointment deleted;
- Settings round robin: priorities, daily max, the modes and the preview line;
- nobody named before booking, and "With <first name>" after.

The deviations are reasoned and accepted:
- no assigned event (concern 2);
- no rate limit or honeypot on a page that has no form, where the calendar page it links to keeps them;
- C193 through triggers.

The migration follows the rules: newest bodies, grants restated, no overloads, definers with `search_path=''` and membership with aal2
through `accessible_client_ids`. The edit in place (cf9cce29) is acceptable: unpushed, on no shared database. No message bypasses the send
gate. The group links go through `appUrl`. The client-facing words name no AI or tool. `booking_group_view` is pinned in the admin-client
guard.

Spec: ✅
Quality: changes needed (I1 and I2 are tests only; m1 to m12 are small)

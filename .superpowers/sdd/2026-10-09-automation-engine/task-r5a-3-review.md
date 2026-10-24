# Task R5a-3 review: the Calendar page and Book from a record (c164272c..89252531, 7 commits, unpushed)

Reviewer: opus, 2026-10-24. Read: review-common, dispatch-common, the brief, the report, the package diff, r5-calendars-spec (R5a screens, EN368),
the mockup `design/mocks/r5/calendar-week.html`, the 16 built screenshots, rulings EN372, EN373, EN386. Outside the diff, each for a named risk:
the newest bodies of `appointment_book`, `appointment_for_change`, `appointment_move`, `appointment_cancel`, `booking_locks`,
`calendar_slots_for` (20261022200537) and `engine_appointment_events` (20261012224119 / 20261018184727); `connectors/booking.ts` and
`sms-inbound.ts answerReminder` (the C181 writers); the live grants, policies, triggers and `pg_proc` rows on 553xx.

**Runs (lane 1, 553xx only):** pgTAP `calendar_page`, `appointments`, `calendars`: **144/144**. Unit `calendars/board`, `actions/appointments`,
`actions/calendars`, `nav`, `proposals/modules`: **137/137**. Int `calendars.test.ts`: **10/10** (67 s). Grant, policy, trigger and definer
queries (selects). One probe script: a single `do` block that ends in `raise exception`, so it could not commit (checked after: no probe agency,
no probe rows; one agency left, the demo's). No server, no Playwright, no reset.

**Probe results** (owner aal2 unless named): P1 aal1 owner `appointment_status_set` → BK006. P2 service_role and anon → 42501 (no grant).
P3 staff on no calendar: `appointment_cancel` of another person's appointment → CR007, but a **direct `delete from appointments`** of the same
row → 1 row deleted. P4 the same staff member's direct INSERT over a booked time → 1 row (EN386 item 4). P5 Book anyway at a time the person
holds on **another** calendar → BK001 (correct). P6 a cancelled appointment set on again to booked → automation events before 2, after 2
(no event: EN386 item 2). P7 the calendar deleted (its appointments keep their person, calendar null): reviving X over Y → BK019 (correct).

---

## 1. Spec Compliance: ✅

Every brief item is built: Day/Week/Month/List and the 390 agenda in the client's zone from the saved week start; calendar and person filters;
a free time opens Book preset; the panel (status, move, cancel with reason, notes, contact and deal links); Month empty-day reasons from the slot
engine; one Book dialog on the Calendar, contact, deal and thread pages, replacing the free-time form (no `createAppointment` or form left in
src or tests); a deal booking links the deal; EN373 Book anyway named, explicit, never for a taken or past time, never for the service role;
C181 (UPDATE grant gone, one checked definer, every writer traced); `calendar` live in proposals; nav in its own commit.

**Required fixes from Ruling EN386** (made after the build; not findings against the implementer):
1. **Record a past visit** for staff: status completed, no reminders, no slot checks, audit-logged. Note for the fix: an INSERT fires
   `engine_appointment_booked`, which emits `appointment.booked` whatever the status or time (20261012224119:63-65), so a past visit inserted
   as completed would start the reminder workflows unless the trigger (or the definer) skips it; the audit row goes through a postgres-owned
   definer; staff only for themselves or their calendars (the `appointment_may_change` rule).
2. **Revival emits the engine event:** today `engine_appointment_events` skips `new.status = 'booked'` (line 70), so cancelled → booked emits
   nothing and writes no timeline line (P6), and `appointment_alerts` sends the person nothing. Emit `appointment.booked` (or a new kind the
   reminder templates also start on) for cancelled → booked/confirmed, and add a pgTAP count like test 21.
3. **Hide Mark/status buttons the viewer cannot use:** the contact and deal pages read only `id, title, starts_at, ends_at, status`
   (contacts/[contactId]/page.tsx:106, (deal)/page.tsx:138), so staff see Mark buttons that answer CR007. Read `calendar_id, assigned_user_id`
   and compute `canChange` with the same rule as `getCalendarBoard` (one shared helper so the page, the board and the database cannot drift).
4. **Revoke the members' INSERT grant** (live: `client_id, contact_id, ends_at, opportunity_id, starts_at, title`). A table-level
   `revoke insert on public.appointments from authenticated` also removes the column grants. Flip `calendars.test.sql:171` ("the form's insert
   still works") and `appointments.test.sql:95` (staff book by insert) to 42501, and drop `appointments_insert`.

⚠️ Could not verify:
- The gate (full e2e 431/2/12 then each failed file alone) and `calendar.spec` (9) were not re-run: Playwright and full suites are out of scope.
- The screenshots match the mockup's week, panel and agenda; Day, Month and List have no mockup. Screen-reader announcements and the tint
  contrast (~7:1 claimed) were read in code, not measured.
- C184 (reply-suggest at night) and the int 864/865 pre-gate run: not this task's code, not re-checked.

## 2. Strengths

- **C181 is closed at the root:** members hold no UPDATE privilege on `appointments` at all (pgTAP 1-2, 22); `appointment_status_set` takes the
  person's booking lock and uses the slot engine's own taken test, cross-calendar, buffers included; it holds when the calendar was deleted (P7).
  Every writer traced and correct: SMS C only booked → confirmed (`.eq("status","booked")`), R writes no status, Calendly only → cancelled from
  OPEN and its upsert ignores duplicates, the Google poll only → cancelled from booked/confirmed with `on conflict do nothing`.
- **Definers are clean:** `search_path ''`, aal2 through `has_client_access`/`is_client_admin`, one signature each (old 10-arg
  `appointment_book` dropped, verified in `pg_proc`), private helpers executable by postgres only, `appointment_book` copied from its newest body
  with only the additions. Lock order cannot deadlock against booking (row → advisory vs advisory only).
- **EN373 is done right:** `calendar_rule_broken` mirrors the slot engine's rules (zones of each cap, overrides, closed days, notice, window);
  off-grid times inside the hours book without a question; the second pass runs under the same locks; taken (cross-calendar, P5) and past
  are never overridable; the service role is refused `p_anyway` and gets no reasons (no oracle for R5b). The dialog's Book anyway is its own
  button, Book is disabled while asking, and focus goes to the confirm.
- **Staff gating is consistent** between `getCalendarBoard`, the panel's `canChange` and `appointment_may_change`; the board's PostgREST `or`
  filter is built only from server-known calendar ids and the session's user id.
- Address-held state (`view/date/cal/who`), a one-tab-stop roving grid with arrow keys, full accessible names, native modal dialogs, the view
  change announced, the house pinned-bar scroll padding at 390. Tests are real: pgTAP refusals check that nothing was written (test 13); the
  int test proves the deal link, BK014 → anyway, and BK019 with the time held once; the e2e covers each listed scenario with axe.

## 3. Issues

### Critical
None.

### Important

**I1. Staff can still DELETE any appointment of the client directly, which bypasses the new staff gate and appointment_cancel.**
`supabase/migrations/20261012224119_appointments.sql:51` (policy `appointments_delete`: any accessible client) plus the members' table DELETE
grant (live). Probe P3: a staff member on no calendar gets CR007 from `appointment_cancel` on another person's appointment but deletes the same
row with one direct `delete` (1 row). The delete skips the booking locks, emits no `appointment.cancelled` (the reminder waits lose their
subject), sends the person no alert, and leaves no audit. This task's own rule ("staff change only their calendars' and their own
appointments", deviation 1; C181's "no direct member writes that skip the checks") is not true while it stands. No app path deletes
appointments (grep of src: none), and FK cascades from contacts run as the table owner, so nothing legitimate needs it.
**Fix:** in the EN386 migration, `revoke delete on public.appointments from authenticated` and drop `appointments_delete`; pgTAP: a member's
delete is 42501 (replace the `is_empty(delete …)` lines in `appointments.test.sql`).

### Minor

- **M1. The Book dialog never names the time zone.** `src/components/calendars/book-dialog.tsx:222-238` ("Time", the free-time legend, the Book
  button). The removed form said `Starts (<zone> time)`; on the contact, deal and thread pages nothing else shows the zone, so a team member in
  another zone types their own hour into Another time. Fix: "Time (Central Time)" and the zone in the legend, as the board's filter bar does.
- **M2. Label in Name (WCAG 2.5.3, level A).** `calendar-grid.tsx:38,200`: a free time shows "Book 2:00" but is named "Book Friday, October 23
  at 2:00 PM: …"; an appointment shows "Tasha P." but is named "Tasha Pemberton, …" (both as the mockup). Speech users saying the visible words
  can miss. Fix: start the names with the visible words ("Book 2:00 PM, Friday, October 23: …"; for blocks, keep the full name but show it, or
  start the name with the shown short name).
- **M3. Focus is lost after Cancel.** `appointment-panel.tsx:197` and `calendar-board.tsx:53`: the grid drops cancelled appointments, so after
  the refresh `open` is null, the panel unmounts and focus falls to `body` (the status line still announces). Fix: on cancel, call `closePanel`
  (focus back to the opener's day/time or the next appointment) or keep the panel on the cancelled appointment.
- **M4. Targets and the report's "24 px" claim.** Free cells and 30-minute blocks are 22 px tall (`(30/60)*48 - 2`, `calendar-grid.tsx:155,203`);
  they pass 2.5.8 only by the spacing exception (centres 24 px apart). A 15-minute appointment is a 10 px button
  (`src/lib/data/calendar-board.ts:152`, the `start.min + 15` floor), which fails 2.5.8 next to another target. Fix: floor a block at 24 px (overlap the next
  slot visually) and correct the report.
- **M5. Grid reads cap silently and can outgrow the URL.** `src/lib/data/calendar-board.ts:27,103,125-126`: Day/Week/Month stop at 1,000
  appointments with no "narrow" note (the List has one), and contacts and deals are read with `.in("id", …)` of up to 1,000 ids (about 7-8 KB
  of query string; the gateway's request-line limit is in that range). Fix: embed `contacts(...)` and `opportunities(...)` in the appointments
  select (composite FKs exist) and say when the grid hit its cap.
- **M6. CR007's words are wrong for this gate.** `appointment_for_member` raises CR007 "Only owners and admins can do this." but people on the
  calendar and the appointment's person may change it. After EN386 item 3 it shows only from a stale page; give it its own BK code and words
  ("Only its person, people on its calendar, and owners and admins can change this appointment.").
- **M7. Two guards have no test.** pgTAP covers "taken" only on the same calendar: a mutation scoping `private.appointment_taken` to one calendar
  survives the suite (the behaviour is right today, P5). No aal1 case for `appointment_status_set`/`appointment_notes_set` (P1 gives BK006
  through `accessible_client_ids`). Add both to `calendar_page.test.sql`.
- **M8. `moveOnly(open!)` can throw.** `calendar-board.tsx:185`: for a round-robin or class appointment, a refresh that drops the opened
  appointment while the Move dialog is still mounted dereferences null. Guard (`open && …`) or capture the target in `book.move`.
- **M9. Staff read scope is the page's, not the database's.** RLS still lets staff read every appointment of the client (notes included), and the
  contact page lists them all; only the Calendar narrows. Deviation 1 says so and the brief allowed "check R5a-1's RLS"; Renan should know the
  narrowing is presentation, not a boundary (staff already read the client's contacts and timelines).

Mutation coverage of the key guards (named tests; each assertion is a direct `throws_ok`/`is` on the guarded case, verified by reading and by
the 144 green runs): BK019 removed → `calendar_page` 27-29 and int "no revival"; the UPDATE revoke undone → 1-2, 22, `appointments`
"an outsider changes none"; staff calendar check removed → 18; `p_anyway` accepted for the service role → 16; taken check in the second pass
removed → 4-5; BK020 removed → 9; `appointment_may_change` opened → 34-36, 41-42. Not caught: cross-calendar taken and aal1 (M7).

## 4. Assessment

**Task quality:** Needs fixes

**Reasoning:** The build meets the brief and C181 is closed properly with clean definers and real tests, but I1 (a direct DELETE that defeats
the new staff gate and the cancel path) must go with the four EN386 required fixes in the fix round; the Minors are small and can ride along.

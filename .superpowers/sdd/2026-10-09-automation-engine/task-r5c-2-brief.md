### Task R5c-2: Class booking (LANE 1; spec `r5-calendars-spec.md` R5c, GHL row D3; carry C210)

**Why.** Renan asked for class booking (D3): many people in one slot, as a gym class, a group consult or a workshop. The `class` calendar type exists since R5a, but booking it is not built.

**Builds on:**
- R5a-1..3: calendars, availability, `calendar_slots`, `appointment_book` / `_move` / `_cancel`, the Calendar page and the Book dialog.
- R5b-1..4: the public page, one-time links, change links, Google busy and write-back.
- R5c-1: round robin, groups (a class calendar can sit in a group), C193, Assign anyway, `appointments.cancelled_by_staff`.
- Read `task-r5c-1-report.md` and `task-r5b-4-report.md`. Re-check every function's NEWEST body at dispatch: feat is 5d077f74, plus lane 2's R6a-2 if it lands first.

**Do:**
1. **Sessions.** A class calendar has a person (its owner, or a member chosen as for a personal calendar) and `seats_per_slot` (1–500).
   - A session is one start time of that calendar: a `class_sessions` row (client_id, calendar_id, starts_at, ends_at, assigned_user_id, seats, status `open` | `cancelled`), unique on (calendar_id, starts_at), created by the first booking.
   - Each attendee is their own `appointments` row with `class_session_id`. Their reminders, change links, consent and contact matching all work as for any booking.
2. **Slots.** For a class calendar, `calendar_slots` returns a start while seats are left. Its answer carries `seats_left`, and the page shows "4 seats left" (and "1 seat left"). A full session gives no start and says why ("This class is full").
   - The person's other appointments still block a new session's start. Attendees of the same session do not block each other.
3. **Booking.** `appointment_book` for a class locks the session row (creating it under the existing advisory lock if needed), counts non-cancelled attendees, and refuses with "That class just filled up; here are the next ones" when full. Two people racing for the last seat get one seat and one refusal.
4. **Cancel and move.**
   - An attendee's cancel frees their seat only.
   - An attendee's reschedule moves them to another session with a seat (the same rules).
   - Staff can cancel the whole session: every attendee's appointment is cancelled with `cancelled_by_staff`, each gets the calendar's cancel message through the send gate, and the session becomes `cancelled`.
5. **Calendar page.**
   - A session shows once, with "6 of 10 booked".
   - Opening it lists attendees (name, status, a link to each contact), with Cancel for one person and Cancel the class for all.
   - At 390 it is one card per session in the agenda.
6. **Google write-back.** A class session writes **one** event per session, not per attendee, under id `trs<client>s<session>`. Its title is "<calendar name> (6 booked)" and it carries no attendee names (privacy). It is updated when the count changes, and deleted when the session is cancelled. Reuse R5b-4's job, tombstones and failure rules. Attendees are never Google guests.
7. **Settings → Calendars, class:** seats per slot with a plain hint. The type's step offers it.
8. **C210.** Fix `tests/e2e/booking-after.spec.ts`'s reschedule test so it never picks the booking's own start time, which the reschedule list may offer. It failed once in a full run.

**Data:** one migration (`npx supabase migration new class_booking </dev/null`):
- `calendars.seats_per_slot int`, checked between 1 and 500 for class calendars and null otherwise;
- `class_sessions` with RLS (members of the client read; writes only through definers), indexed for its foreign keys and (calendar_id, starts_at);
- `appointments.class_session_id` with an index;
- re-create `calendar_slots`, `appointment_book`, `_move`, `_cancel` and the write-back enqueue from their NEWEST bodies, grants restated, no overloads.

**Rules:**
- Definers use `search_path=''`, membership then aal2; the public entry is service role only.
- Every message goes through the send gate and quiet hours. No AI or tool names in client-facing words. Every address through `appUrl`.
- The public page gives no oracle: the seat count shows only on an open session of an active public calendar.
- WCAG 2.2 AA at 375 and 390, keyboard only, no sideways scroll.
- The admin-client guard pins any new service-role use.
- EN292: every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
- Never `git add -A`. Never stage `.superpowers/`, `client-audits/` or `supabase/config.toml`. Never read `.env.local` or `.demo/login.md`.

**Tests:**
- pgTAP:
  - seats left;
  - full session refusal;
  - two bookers racing for the last seat;
  - attendees not blocking each other, but the person's other appointment blocking the start;
  - attendee cancel and reschedule;
  - cancel the class (every attendee cancelled, `cancelled_by_staff` set, session cancelled);
  - RLS on `class_sessions`;
  - one write-back job per session.
- Integration:
  - book three people through the public route: three `appointment.booked` events and one Google insert;
  - cancel one: one patch with the new count;
  - cancel the class: three cancel messages and one Google delete.
- e2e:
  - Settings: a class calendar with 3 seats;
  - the public page shows "2 seats left", then "This class is full" at 375, keyboard-only, with axe;
  - the Calendar session card and Cancel the class at 1440 and 390;
  - the fixed reschedule test.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (verbose to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for booking-page, booking-after, calendar-settings, calendar and round-robin, plus a new class spec
- demo:reset

**Report:** LEDGER\task-r5c-2-report.md, with the commits, the counts, and screenshots at 1440 and 390 in LEDGER\design\built\r5c-2\.

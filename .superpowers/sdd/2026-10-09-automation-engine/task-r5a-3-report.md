# Task R5a-3 report: the Calendar page and Book from a record (carry C181, EN373)

Lane 1, `feat/automation-engine` from c164272c (5cdb1d39 + the brief commit). Migration `supabase/migrations/20261024031503_calendar_page.sql`
(made with `npx supabase migration new calendar_page </dev/null`). Built to the approved mockup `design/mocks/r5/calendar-week.html`.
Not pushed.

## Commits

| Commit | What |
|---|---|
| bdefb869 | feat(db): the migration (C181 grant + `appointment_status_set`, `appointment_notes_set`; staff calendars; `appointment_book` with `p_anyway` and the reasons BK014–BK020), pgTAP `calendar_page.test.sql` (42), `appointments` and `calendars` pgTAP moved to the function, generated types |
| 348802ee | feat(nav): Calendar in the client menu, under Customers before Conversations (nav.ts + nav.test.ts only) |
| fa6fb5d4 | feat(calendars): the shared Book dialog on the contact, deal and Conversations pages (replaces the free-time form); `bookAppointment` `anyway`; `markAppointment` through the functions; `saveAppointmentNotes`; `src/lib/calendars/board.ts` (pure helpers and words) and its unit test; `src/lib/data/calendar-board.ts` (server reads); int test |
| f9e5a83d | feat(calendars): the Calendar page (Day, Week, Month, List, the 390 agenda, the appointment's panel, loading state); calendar module live in proposals; calendar.spec; navigation, design and loading pins |
| c68732b3 | fix(calendars): Book anyway only from its own button (never the form's Enter); focus back to the opener when the panel closes; plain spaces in times |
| 67632e24 | test(e2e): calendar.spec green (9 tests); the panel's Notes heading is its field's label |
| 89252531 | test(e2e): design.spec counts 5 Customers links; the keyboard test waits for Book to open before Escape (both found by the full e2e) |

34 files, about +3,130 / −165. Status: **DONE_WITH_CONCERNS** (concerns below; none blocks the merge gate).

## Gate (lane 1 stack 553xx / app 3100)

Lane 2's merge gate held `Worktrees\e2e.lock` from 23:12; this task waited, took the lock at 00:36 (focused e2e and screenshots first,
then the full gate) and released it at 02:04.

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (14 packs; Northside "3 calendars (and Book a visit, off), 3 people, 12 visits") |
| test:db | **PASS, 154 files, 7,448 tests** |
| unit | **6,070 / 6,070 (274 files)** |
| int | **865 / 865 (82 files)**, run alone (19 min). An earlier run before the gate (same code, 00:02) had 864/865: `reply-suggest.test.ts` "editing a suggestion sent later", C184 (quiet hours after midnight), not this task's |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old `.superpowers/.../mock-src` ones) |
| build | OK (Next 16.4.2; `/clients/[clientId]/calendar` dynamic) |
| gen:types | no diff |
| FULL e2e | **431 passed, 2 failed, 12 did not run (445), 36.6 min.** Both failures this task's: (1) design.spec:433 counts the Customers links (4, now 5 with Calendar): a pin, fixed; the 12 not run are design.spec's serial tests after it. (2) calendar.spec:313 keyboard test: Escape was pressed before the free time's Book dialog had opened (the dialog then opened, the header button behind the modal could not take focus, and Enter closed the dialog): a test race, fixed by waiting for the dialog (and checking focus comes back to the free time). CPU sampled at 54%. Each file alone once after the fixes: **design.spec 41 / 41, calendar.spec 9 / 9**. The full suite was not run a second time (36 min under the lock); the merge gate is the check of record |
| npm audit --omit=dev | 1 high: zod 4.6.5 GHSA-mrhx-c7xc-m3w5, the known advisory; the bump to 4.6.7 is Merge Audit B's first commit (EN384), not this task's |
| demo:reset | done |

Focused runs while building: pgTAP calendar_page 42/42, then appointments, calendars, appointment_book, calendar_slots,
calendar_settings, rls, schema, access, engine_gaps (all green); unit actions/calendars + appointments 21, calendars/board 10, nav 84,
proposals 317; int calendars 10/10; build OK.

## What was built

### Database (`20261024031503_calendar_page.sql`; pgTAP `supabase/tests/calendar_page.test.sql`, 42)

- **C181 (the carry):** `revoke update (status) on public.appointments from authenticated`. Members now hold no UPDATE privilege on
  `appointments` at all (R5a-1 left them only `status`). Every member status change goes through
  **`public.appointment_status_set(p_id bigint, p_status text)`**: security definer, `search_path = ''`, aal2 through
  `private.has_client_access`, revoked from public/anon/authenticated/service_role then granted to authenticated only, one signature.
  - Statuses booked, confirmed, completed, no_show (22023 otherwise; cancelling stays `appointment_cancel`'s, which takes a reason and the
    locks). The same status changes nothing.
  - A **cancelled** appointment set to any of them takes its person's time again: it is checked under that person's booking lock
    (`private.booking_locks`, the same key as booking, moving and cancelling), and another non-cancelled appointment of the person that
    overlaps it now (with the calendar's buffers: the slot engine's own "taken" test) is **BK019** ("That time was booked again after this
    appointment was cancelled. Book a new time instead."), nothing changes. Set on again, its cancel reason is cleared.
  - **`public.appointment_notes_set(p_id, p_notes)`** for the panel's notes (same checks; the CR020 sensitive-number trigger still applies).
- **Staff (not owners or admins):**
  - `appointment_book` refuses a calendar they are not on (**CR007**).
  - `private.appointment_may_change(v)`: an owner or admin, the appointment's person, someone on its calendar, or anyone on the client for
    an appointment with no calendar and no person (made before calendars: Google, Calendly, the old form). The service role always.
  - Used by the new `private.appointment_for_member(p_id)` (row lock, BK006 for missing or another client's, CR007 for staff who may not)
    and by `private.appointment_for_change` (re-created from its newest body, 20261022200537_calendars.sql, same signature; still BK006
    unless booked or confirmed), so status, notes, move and cancel share one gate.
- **EN373 "Book anyway":** `appointment_book` is re-created from its newest body (20261022200537) with `p_anyway boolean default false`
  at the end. The old signature is **dropped first** (no overload); grants restated (authenticated, service_role).
  - Unchanged first pass: the slot engine, inside the locks, for each candidate member.
  - New second pass, **members only** (role authenticated): a time that has passed is **BK020** (never booked, not even anyway). Each member
    in turn with no overlapping appointment (`private.appointment_taken`, the engine's taken test) is booked when nothing in the calendar's
    rules is broken (a time inside their hours between the calendar's start times books as it is: nothing to confirm); otherwise the first
    one's reason is raised, from `private.calendar_rule_broken`: **BK015** a client closed day, **BK016** sooner than the notice, **BK017**
    further ahead than the calendar books, **BK018** the calendar's or the person's day at its cap, **BK014** outside the person's hours (their
    schedule's weekly hours or a special date's, with the buffers). With `p_anyway` the member is booked all the same.
  - Nobody free (everyone overlaps): **BK001 SLOT_TAKEN**, with or without `p_anyway`; nothing written.
  - The service role (the booking page in R5b, the AI) never books anyway (22023 if it asks) and never gets a reason: free starts only,
    BK001, as before.
- **Mutation proofs** (on the local database, re-created from the migration and restored after; the pgTAP file run each time):
  | Mutation | Killed by |
  |---|---|
  | `appointment_status_set` without its BK019 check | tests 27–29 (revival over the rebooked time) |
  | `appointment_book` without the staff calendar check | test 18 |
  | `p_anyway` ignored | tests 4, 13–15 |
  | the second pass without its taken check | tests 5, 6, 14, 31, 32 |
  | `appointment_may_change` lets anyone change anything | tests 34–36, 41, 42 |

### Every writer of appointment status (C181)

| Writer | Path now |
|---|---|
| Contact and deal pages (Mark no-show, Mark completed) and the Calendar's Status | `markAppointment` → `appointment_status_set` (cancelled → `appointment_cancel`) |
| Calendar panel Cancel, Move | `appointment_cancel`, `appointment_move` (unchanged functions; staff gated through `appointment_for_change`) |
| SMS reply C (`sms-inbound.ts` `answerReminder`) | service role, direct `booked → confirmed` (`.eq("status", "booked")`): kept, it never revives |
| SMS reply R | writes no status (an engine event and a task): unchanged |
| Calendly / Cal.com webhook (`connectors/booking.ts`) | service role, direct `→ cancelled` only from booked/confirmed: kept |
| Google poll (`engine_appointments_sync`) | service-role definer, `→ cancelled` only from booked/confirmed: kept |
| The engine | writes no appointment status (it reads them; `calendar.add_event` only reads) |
| Demo seed, tests | service role / superuser |

The service-role writes never move an appointment out of cancelled, so none can make C181's revival; they keep their direct writes.

### Server actions

- `bookAppointment` (`src/lib/actions/calendars.ts`): `anyway?: boolean` sends `p_anyway`; BK014–BK018 come back as
  `{ ok: false, error: <words>, anyway: <code> }` (`ActionResult` gained the optional `anyway`); BK001 and BK020 come back in words only.
- `saveAppointmentNotes({ id, notes })` (trimmed, ≤ 2,000; empty clears).
- `markAppointment` (`src/lib/actions/appointments.ts`): booked, confirmed, no_show, completed through `appointment_status_set`; cancelled
  through `appointment_cancel`; `refresh()`. **`createAppointment` is removed**: the free-time form it served is gone (nothing else called it).
- `CODE_MESSAGES` BK014–BK020.

### Screens

- **Calendar** (`/clients/[id]/calendar`; `page.tsx`, `loading.tsx` in Task 99's style; `src/components/calendars/calendar-board.tsx`,
  `calendar-grid.tsx`, `appointment-panel.tsx`; reads in `src/lib/data/calendar-board.ts`; pure helpers and words in `src/lib/calendars/board.ts`):
  - In the client menu under Customers, before Conversations (module `calendar`, core).
  - The address holds every choice (`?view=day|week|month|list&date=&cal=&who=`; List: `status`, `from`, `to`), so links, back and forward
    keep them; the filters ride along between weeks and views.
  - **Week and Day:** the client's zone; the week from the client's saved week start (`clients.calendar_week_start`, R5a-2 Preferences);
    7 AM to 7 PM, wider when an appointment, a free time or the business hours fall outside; the business's closed hours shaded (a day it
    does not open says "Closed"); appointments in their calendar's colour (coming up filled, done white, no-show dashed red, confirmed with
    a tick), side by side where they overlap; today's "now" line. A free time shows "Book 2:00" where the pointer or focus is (one cell per
    half hour that holds a free start of a shown calendar that takes bookings here; none under an appointment) and opens Book with that
    calendar and time chosen. Legend as the mockup.
  - **Month:** whole weeks; each day opens the Day view; up to three appointments and "N more"; a day from today on with no free time on
    any shown calendar says why, from the slot engine ("Closed", "Off this day", "Fully booked", "Too soon to book", or "Install estimate:
    off this day. Maintenance: fully booked" when they differ).
  - **List:** every status, filtered by status, calendar, person and dates (a GET `FilterForm`, the house pattern; default today to 30
    days; at most 500 rows, then it says to narrow the dates).
  - **Filters:** calendars (their colour) and people as chips, plus "No calendar" for owners and admins; the zone on the right. On a phone,
    two choices (Calendar, Person).
  - **390 px:** an agenda (each day with its appointments, "Now · 2:40 PM" today, days before today folded under "Earlier this week"),
    nothing sideways; an appointment takes the screen with "Back to the calendar"; Book appointment pinned at the bottom.
  - **The appointment's panel** (from 1280 px its own column; under the board below that): calendar, name, when (and length, zone), with
    whom, where; Status with Save status; Move (the Book dialog on its calendar and person, free times only, `appointment_move`); Cancel
    (a dialog with an optional reason, `appointment_cancel`); phone, email, service and price; the deal link; notes (Save note); how and
    when it was booked; the contact page link. Staff see read-only words on appointments they may not change.
  - **People show as their email** (C185), as the brief says.
- **Book** (`src/components/calendars/book-dialog.tsx`), one native modal dialog for the Calendar (header button and free times), the
  contact page, the deal page and the Conversations thread's contact pane:
  - A calendar (the ones this member may book on: owners and admins every personal and service-menu calendar that is on and has people;
    staff their own) and its service on a service menu; a day (with day before/after); its free times from the slot engine as radio chips
    (several people: "9:00 AM with dana@…"); "Another time" with a time field; the contact (fixed on a record, else the house
    `ContactPicker` with A new contact); notes.
  - It **replaces** the free-time "Book an appointment" form on the contact and deal pages. A booking from a deal sends `dealId` (the
    appointment links the deal); from a thread, that contact.
  - **EN373:** Another time outside what the calendar offers shows "That time is outside Install estimate's booking hours. Book anyway?"
    (or the closed day, "sooner than Install estimate's 2 hours of notice", "more than 60 days ahead…", "fully booked that day") with
    Book anyway and Choose another time; the Book button is off meanwhile, and Book anyway is a button of its own (never the form's Enter).
    A taken time says "That time was just taken. Pick another time." and the free times are read again (the next ones among them); it is
    never offered anyway.
- **Proposals:** `calendar` is `live`, delivered by Trifecta, evidence the Calendar page (`src/lib/proposals/modules.ts`).

### Accessibility (WCAG 2.2 AA)

- One h1; the range is an h2; the view links are a `nav` named View with `aria-current`.
- The Day/Week grid and the Month are each one tab stop (roving tabindex): arrow keys move between times (up, down, Home, End) and days
  (left, right, to the nearest time); Month: left, right a day, up, down a week. Enter opens or books (native buttons). A hidden line says so.
- Every appointment is named in full ("Ana Staffcal, Install estimate, Thursday, October 22, 10:00 to 11:00 AM, with dana@…, booked");
  every free time too ("Book Friday, October 23 at 2:00 PM: Install estimate with dana@…, Diagnostic visit with marcus@…"); each day
  column is a region named by its date ("…, today", ": closed").
- Dialogs are native modals (focus stays inside, Escape closes, focus returns); the panel takes focus on its name and gives it back to
  what opened it on close; Book anyway takes focus when asked.
- A view or range change is announced (a status line that stays and changes its words); booking, moving, cancelling, status and notes
  are announced in the board's status line.
- Free-time cells are 24 px tall (half an hour at 48 px an hour); calendar colours are mixed from the swatch with the theme's card and
  text, so they read in both themes.

## TDD evidence

- pgTAP `calendar_page.test.sql` written first: run before the migration it failed (wanted BK014… got BK001; `p_anyway` did not exist;
  the grant test failed); after it, 42 / 42. Mutations above.
- Unit (`tests/unit/calendars/board.test.ts` 10, the actions' new tests): written with the code, run red on the missing module before green.
  The appointments unit file was rewritten for the function (the old form's tests went with `createAppointment`).
- Int (`tests/integration/calendars.test.ts`, 10): a new test books from a deal (deal linked), gets BK014 with `anyway`, books anyway,
  saves a note, cancels, rebooks the time and is refused the revival (BK019) with the time held once. The R5a-1 cap race now expects
  BK018 with `anyway` (the second person is free; the day is at its cap): the lock still serializes them, one booking.
- e2e `tests/e2e/calendar.spec.ts` (9): written before running; its first runs found test-locator faults only (the "Day" and "Calendar"
  labels match the day buttons' and other names by substring; "2:00 PM" matched "12:00 PM"; a contact id for a conversation id; the
  picker's first list answered before the search), each fixed in the spec; no product fault. Then 9 / 9. The full run found a race in
  the keyboard test (above), fixed. It covers: Week at 1440 from the saved Monday week start with full names, the calendar and person
  chips; a free time opening Book with its time; Book anyway (a taken time refused, outside the hours asked and named, Book disabled,
  Book anyway focused, booked once); the panel (status, note, move, cancel with a reason); Day, Month (the closed day's reason, a day
  opening the Day view, the view change announced) and List (status filter) with axe and claimProblems on each; the 390 agenda (no
  sideways scroll, the panel and back, the phone filter); Book from a contact, a deal (the deal linked and shown on the panel) and a
  thread; a staff member seeing and booking only their own calendar; arrow keys in the grid and a keyboard-only booking.
- Pins updated: navigation.spec (Customers list), design.spec (route words, nav names, Customers count), loading.spec (Calendar's
  loading state), proposals unit tests (calendar live; the figures helper now makes only the named modules live).

## Screenshots (LEDGER `design/built/r5a-3/`, the demo's Northside as an owner sees it)

week-1440/390, appointment-1440/390 (the panel), day-1440/390, month-1440/390, list-1440/390, book-1440/390, book-anyway-1440/390,
contact-appointments-1440/390 (16 files). Made by a temporary spec (never committed, removed before the gate) that gave a throwaway owner
the demo agency and removed it after. The week, the panel and the 390 agenda match the mockup; Day, Month and List were not mocked and
follow the same parts. The "N" circle is Next's development badge. Northside has no business hours, so no closed shading shows there
(calendar.spec covers the shading's client).

## Deviations and decisions (with reasons)

1. **Staff writes are gated too**, not only reads: staff book only on their calendars (CR007) and change (status, notes, move, cancel) only
   their calendars' and their own appointments, plus unowned old ones (no calendar, no person), so a staff member's Calendar and the
   database agree. On a contact page staff still see every appointment of the contact (row-level security unchanged) and its Mark buttons;
   one of another person's calendar answers CR007's words.
2. **Off-grid times inside the hours book without a question** (staff choosing 9:15 on a 30-minute calendar): EN373 asks for availability,
   notice and caps; start-time steps are how the booking page presents times.
3. **A time that has passed is never booked** (BK020), not even anyway: a past booking would start reminders for something over. Staff who
   need a record of a past visit have no path now (the old form allowed it): proposal below.
4. **Buffers count as taken** (the engine's own test), so a time inside another appointment's buffer is never booked anyway.
5. **Round robin and class calendars** show their appointments (and move to their person's free times) but are not offered in Book until
   R5c (BK003): the demo's Diagnostic visit is round robin, so its free times do not show on Northside's grid.
6. **Month reasons are per calendar**, not per person ("Ana is off Tuesdays" in the spec): one calendar per person reads the same; a
   calendar's reason is what the slot engine gives without a person.
7. **The status select has a Save status button** (the mockup changes on select): a closed select's arrow keys fire `change` in Chrome on
   Windows, which would save every status passed through.
8. **The panel's call and text icon buttons are left out** (phone and email show as text with the contact page link): calling belongs to
   the Call button and texting to the thread; and the mockup's consent line ("agreed to appointment texts…") needs the consent reads.
9. **On a phone the filters are two labelled choices**, not the mockup's two menu buttons (same effect, native controls).
10. **The members' INSERT column grant on appointments stays** (only `status` was named by C181); nothing in the app inserts as a member now.

## Concerns

- A cancelled appointment set on again to **booked** emits no workflow event (the appointments trigger emits only non-booked statuses), so
  its reminders do not start again; set to confirmed, appointment.confirmed fires.
- C184 (reply-suggest at night) failed once in a pre-gate int run, not in the gate's run; not this task's code.
- The full e2e did not pass in one run (two failures of this task, fixed, each file then green alone); the merge gate's full run is the check.
- `ContactPicker` (house component): choosing a contact from the first list and then typing a search that drops it leaves nothing chosen
  (the dialog then says "Choose a contact"). Seen while writing the keyboard test; not changed here.

## Proposals (unnumbered)

- Revoke the members' INSERT column grant on `appointments` now that no member path inserts directly (the Book dialog goes through
  `appointment_book`).
- A "Record a past visit" path for staff (a completed appointment in the past, no reminders), if Renan wants the old form's ability back.
- Emit `appointment.booked` (or a new `appointment.restored`) when a cancelled appointment is set on again, so reminders follow.
- People's names (C185) would make the grid's "8:00 · Marcus" as the mockup shows; today the blocks show the email, cut short.

## Fix round 1 (task-r5a-3-review.md; Rulings EN386, EN387)

Lane 1, on 9aaac9ae. `20261024031503_calendar_page.sql` edited in place (unpushed, on no shared database; EN387), every function
re-created from its newest body with grants restated; re-applied with `db reset --local`, `seed:packs`, `demo:seed`. Not pushed.

### Commits

| Commit | Fix | What |
|---|---|---|
| 55592634 | I1 | `revoke delete on appointments from authenticated`, `drop policy appointments_delete`. pgTAP: owner, staff and outsider deletes are 42501; rls and schema matrices move appointments |
| 8aec203b | EN386 (4) | `revoke insert` (takes the column grants with it), `drop policy appointments_insert` and the now unused `appointments_update`: members only read appointments. `calendars.test.sql` (the form's insert) and `appointments.test.sql` (staff book by insert) flip to 42501 |
| 694bf9f7 | EN386 (2) | `private.engine_appointment_events` (from 20261018184727) and `private.appointment_alerts` (from 20261022200537) re-created: a cancelled appointment set on again (booked or confirmed) emits `appointment.booked` again (reminders follow), writes "Appointment "<title>" booked again" on the timeline and tells its person ("Appointment booked again: …") |
| 0b60c04d | M6 | `appointment_for_member` raises **BK022** "Only its person, people on its calendar, and owners and admins can change this appointment." (booking a calendar one is not on stays CR007) |
| 56976114 | M7 | pgTAP: a time the person holds on **another** calendar is never booked anyway (BK001); an owner without MFA changes no status or note (BK006) |
| d4d4b693 | EN386 (1) | **Record a past visit**: `public.appointment_record(p_client_id, p_contact, p_title, p_starts_at, p_minutes, p_deal, p_notes)` (definer, `search_path ''`, aal2 via `require_client_access`, authenticated only): completed, the recorder's own (`assigned_user_id = auth.uid()`, so staff record only for themselves), no calendar, no slot checks, booked_via staff; a time from now on is **BK021**; 5–720 minutes. `engine_appointment_events` now emits nothing for an appointment **inserted** already over (completed, no-show, cancelled), so a recorded visit starts no reminders. Timeline "Visit recorded: "<title>", Fri Oct 23, 10:00 AM"; audit row `appointment.recorded` ("Recorded a past visit") through `private.calendar_audit` (postgres-owned definer). `recordVisit` action; a "Record a past visit" dialog beside Book appointment on the contact and deal pages (when, in the client's zone, before now; length; notes) |
| 3f85bfa0 | EN386 (3) | `mayChange(appointment, viewer)` in `board.ts` mirrors `private.appointment_may_change`; `getCalendarBoard` and the contact and deal pages (which now read each appointment's `calendar_id`, `assigned_user_id` and the viewer's calendars through `getAppointmentViewer`) show Mark and status buttons by it, so no visible button answers BK022 |
| 16bede4b | M1 | The Book dialog says the zone: "Free times on Monday, October 26 (Central Time)", "Time (Central Time)" |
| 1b5679f4 | M2, M3, M4, M5, M8 | These share files, so one commit. **M2** a free time is named "Book 2:00 PM, Friday, October 23: …" and shows "Book 2:00 PM"; a block shows the contact's whole name (cut by CSS) and is named from it; an agenda row's name starts with its time ("1:00 PM, Otto Ownercal, …"). **M3** after Cancel the panel stays on the cancelled appointment (its status reads Cancelled, so it can be set on again) with focus on its name; closing falls back to the grid's tab stop when the opener is gone. **M4** free-time cells are 24 px, blocks at least 24 px (a short one grows past its end). **M5** every view reads one past its cap and says "The first 1,000 appointments: narrow the calendars or people to see the rest" (List: dates); contacts and deals read in chunks of 200 ids. **M8** Move's calendars are fixed when it opens (`moveCalendars`), no `open!` |
| 8ae51cf6 | tests | calendar.spec: Record a past visit (completed, on the timeline, 0 engine events), the revival from the panel (2 × appointment.booked), staff Mark buttons on a contact page (theirs only), the zone, focus after Cancel, every grid target ≥ 24 px |

M9 accepted (EN387): not changed.

### Tests, each seen failing before its fix

| Fix | Failing first | Then |
|---|---|---|
| I1 | pgTAP 3, 22 with the DELETE grant and policy put back | pass |
| EN386 (4) | pgTAP 4, 24 with the INSERT column grant and policy put back | pass |
| EN386 (2) | pgTAP 37–39 (second appointment.booked, the line, the alert) before the trigger change | pass |
| M6 | pgTAP 41–43, 49 expecting BK022 got CR007; unit (BK022's words) | pass |
| M7 | the cross-calendar test killed by a mutant that checks taken on the booked calendar only (tests 9, 38–40 failed) | pass |
| EN386 (1) | pgTAP: `appointment_record` did not exist; the no-workflow test killed by the mutant that emits booked on every insert; unit `recordVisit` not a function | pass |
| EN386 (3) | unit `mayChange` missing | pass |
| M2, M5, M8 | unit `freeName`/`agendaName`/`chunk`/`countWords`/`moveCalendars` missing | pass |
| M1, M3, M4 | e2e: the "Time (Central Time)" label, the focused heading after Cancel, the 24 px heights | pass (9 / 9) |

### Runs (lane 1 stack, after `db reset --local`, `seed:packs`, `demo:seed`)

| Check | Result |
|---|---|
| test:db | **PASS, 154 files, 7,468 tests** (calendar_page 62) |
| unit | 6,078 / 6,079. The one failure: `proposals/draft.test.ts` "prefillDraft keeps a free price of 0" timed out at 5 s with the machine at 100% CPU (sampled); the file alone 16 / 16. The load timeout EN385 accepted, not this code |
| int calendars | first run 8 / 10 at 100% CPU: the I2 zones race and the m1 move race took 14–16 s (the member's call past authenticated's 8 s statement timeout while the held session waits); the file again at 25% CPU: **10 / 10** |
| int (full) | **not completed**: started 03:10 while lane 2 held the lock for C172 probes and the machine sat at 100% CPU (sampled 3 times, Roblox Studio and lane 2's Playwright loops), it hit my 40-minute command limit; six payment and deadline files failed on 30 s timeouts before the cut (payments-subscriptions 5, payments-authorizenet 4, connectors-stripe-connect 5, payments-estimates 3, payments-schedules 2, deadlines 1). No cron job was left behind (checked). Then, alone: **those six 114 / 114**; the files near this fix (calendars, connectors-calendar, connectors-calendly, templates-101, templates-e2, templates-sms, pack-templates, demo) **77 / 77**; engine, engine-branches, engine-other-workflows, scoring **63 / 63**. The other int files were not re-run in this round; the merge gate's full int is the check |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old mock-src ones) |
| gen:types | no diff |
| e2e (under the lock, 02:37–03:05) | calendar.spec **9 / 9**; workflows, conversations, pipelines-tasks, clients-contacts (the contact, deal and thread pages) **83 / 83**; design, loading **43 / 43** |

### Screenshots

Retaken (`design/built/r5a-3/`): all 16, plus `record-visit-1440/390`. Changed: week and day (whole names in blocks), book and
book-anyway (the zone), contact-appointments (Record a past visit), list (count line), the rest the same.

### Notes

- The report's earlier "24 px" claim for free cells was wrong (they were 22 px); they are now 24 px, and blocks at least 24 px.
- Members can no longer write `appointments` at all: the policies left are `appointments_select` only.
- A recorded visit is the recorder's own; an owner who records one for a colleague records it as theirs (the UI offers no person).

## Fix round 2 (task-r5a-3-re-review-1.md; Ruling EN388)

`20261024031503_calendar_page.sql` edited in place again (unpushed; EN388); functions re-created from their newest bodies, grants restated;
re-applied with `db reset --local`, `seed:packs`, `demo:seed`. Hashes are after the rebase onto origin feat bab3d9d2 (merge-r5a-3-report.md).

| Commit | Fix | What, and the test that failed first |
|---|---|---|
| 628b2120 | m1, m4 | **m1:** `appointment_record` and `recordVisit`'s zod refuse a visit whose start plus length is after now (BK021, new words "That visit has not ended yet. Record it once it is over, or book a time ahead."). pgTAP: started 10 minutes ago, 720 minutes → BK021 (failed first); unit: the zod error for a visit still going on (failed first). **m4:** the revival's `appointment.booked` carries `match.again = true` (triggers with no params still match); `private.apply_scoring`, re-created from 20261015084337 with one check added, scores nothing for it; set on again as confirmed writes one line, "Appointment "<title>" booked again and confirmed". pgTAP: the event is marked (failed first, 0), lead scoring counts the booking once (failed first, 2), one line for that change (failed first: two lines). Both live in the same migration and test file, so one commit |
| d531403c | m2 | `drawn()` gives a short block the end it is drawn to (33 minutes: its 24 px and the 2 px gap); `lanes()` in the grid and `freeCells()` in the loader use it. Unit: two back-to-back 15-minute blocks sit in two lanes, and the free cell at 9:30 under a 9:00 15-minute block is dropped (failed first: `drawn` missing) |
| 98fd1a2a, 97ecfdfe | m3 | Closing the panel focuses the first visible of: the opener (not when the panel was on a cancelled appointment, whose row is leaving), the grid's tab stop, the range's heading (`id="calendar-range"`, `tabIndex -1`). calendar.spec at 390: open Kim's 7 PM, Cancel, focus on its name, Back, focus on the range heading. With the round-1 fallback it failed (focus on nothing); with only the first change it failed too (the cancelled row was still on screen until the page was read again, so focus went there); passes with both |
| 97ecfdfe | found while testing | The keyboard test once saw Book appointment not open when pressed right after Escape closed a Book dialog: the closed dialog component was reused (it opens itself as it mounts) because the new opening came before the old dialog's close event. The board now keys each opening (`opened`), and a dialog's close clears only itself. calendar.spec then 9 / 9 |

Runs: pgTAP calendar_page 68 / 68 and lead_scoring, appointments, calendars, appointment_book green; unit appointments 5 / 5, board 16 / 16;
calendar.spec 9 / 9 (under the merge lock); the full gate is in merge-r5a-3-report.md.

Screenshots: retaken after the rebase (appointment-1440, book-anyway-1440, record-visit-1440 and week-1440 changed), left uncommitted for the
controller, as asked. The merge gate (all green, pushed at 97ecfdfe) is in merge-r5a-3-report.md.

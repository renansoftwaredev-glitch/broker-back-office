### Task R5a-3: the Calendar page and Book from a record (LANE 1; spec R5a; Rulings EN368, EN372, EN373)

**Spec:** LEDGER\r5-calendars-spec.md, R5a "In-app screens": **Calendar** and **Booking from the record (D13)**. Build to the APPROVED mockup LEDGER\design\mocks\r5\calendar-week.html (Renan 2026-10-22: "I like it"), at 1440 and 390.

**Builds on:** R5a-1 (tables, `src/lib/actions/calendars.ts`, the slot engine, `appointment_book` / move / cancel, the BK codes, staff alerts) and R5a-2 (Settings → Calendars, schedules, client calendar preferences incl. week start, BK013). Read LEDGER\task-r5a-1-report.md (with its fix round), task-r5a-2-report.md and task-r5a-2-fix-1-report.md for exact names. BASE = feat/automation-engine 5cdb1d39.

**Screens** (Next 16 conventions — read node_modules/next/dist/docs before writing; a `loading.tsx` in Task 99's style):
1. **Calendar** in the client menu, under Customers, before Conversations (keep the nav.ts edit small and in its own commit; lane 2 edits nav.ts too).
   - Day, Week and Month views, plus a List view with filters (status, calendar, person, date range), in the client's time zone. The week starts on the client's saved week start (R5a-2 Preferences).
   - Filter by calendar and by person. People show as their email until C185 (members have no stored names) — do not build names here.
   - Clicking a free time opens Book with that calendar/time preselected. Clicking an appointment opens its panel: status, move, cancel (with reason), notes, the contact and deal links.
   - At 390 px it is an agenda list (no sideways scroll).
   - Empty-day reasons from the slot engine ("Ana is off Tuesdays", "Fully booked") under the day in Month view, as the mockup shows.
2. **Book** (one shared dialog): pick a calendar (and service where the calendar has services), then a day and its free slots from the slot engine, then confirm. Used from the Calendar page, the contact page, the deal page and the Conversations thread. It **replaces** the free-time "Book an appointment" form on contact and deal pages. A booking from a deal links the appointment to the deal; from a thread, to that contact.
   - **EN373 "Book anyway":** staff may book outside availability, notice or caps only after an explicit "Book anyway" confirm that names the reason (the EN312 pattern). A taken slot (SLOT_TAKEN / the race) is never overridable; show the next free times.
3. The `calendar` module is live in proposals (it says "planned" until this task).

**Carry C181 (required):** a member's direct status update can set a cancelled appointment back to booked over a rebooked time. Route every status change through a checked definer (security definer, `search_path=''`, aal2, explicit grants, no overloads; refuses reviving a cancelled appointment whose time is now taken, with a BK code and plain words) and drop `status` from the members' UPDATE column grant on `appointments`. Find every writer of appointment status (contact/deal pages, SMS replies C and R, Calendly webhook, Google poll, engine) and keep each working (service-role paths may keep direct writes if they already re-check; say which in the report). Migration only via `npx supabase migration new <name> </dev/null`; re-create any function from its NEWEST body with grants restated.

**Rules:**
- Owners and admins see and book on every calendar of the client; staff see only clients they are assigned to and their own calendars' appointments plus any appointment assigned to them (check R5a-1's RLS; gate on the server too).
- Move and cancel go through `appointment_move` / `appointment_cancel` (locks, re-checks). Messages only through the send gate and quiet hours; reminders keep working through the engine events.
- No AI or tool names; every string passes claimProblems; no GHL wording.
- WCAG 2.2 AA: the grid is keyboard navigable (arrow keys between times/days, Enter books/opens), each slot and appointment has a full accessible name (time, calendar, person, contact), dialogs trap focus, view changes are announced.
- Do not touch the audit tool's files (lane 2).

**Tests:**
- pgTAP for the C181 definer and the grant change (a revival over a rebooked time refused; a normal status change works; members cannot UPDATE status directly).
- int/unit for new actions (book from record with deal link, Book anyway reasons, status changes).
- e2e: Day/Week/Month/List at 1440 and the agenda at 390; filters; click a free time and book; open an appointment, move it, cancel it; Book from a contact, a deal (deal link shown) and a thread; Book anyway shown and required outside hours; a staff member sees only their own; axe on each view; keyboard-only booking.
- Screenshots after the build at 1440 and 390 in LEDGER\design\built\r5a-3\.

**Gate:** the full gate under the lock C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock (wait if lane 2 holds it): db reset, seed:packs, demo:seed; test:db; unit; int; typecheck; lint; build; gen:types; FULL e2e; npm audit --omit=dev; demo:reset. A failure is a finding: sample the CPU, run the failed file alone once, record it; never silently rerun. Any worktree moving onto feat needs `npm ci` (parse5).

**Report:** LEDGER\task-r5a-3-report.md, with the screenshots. Commit on feat/automation-engine in lane 1 by path (never git add -A; never stage client-audits/, docs/design/slogan-options.png, docs/screenshots/, scripts/walkthrough/, .superpowers/). Do not push; the controller pushes after review. Leave proposals unnumbered; the controller numbers rulings.

# Task R5a-2 report: Settings → Calendars (Calendars, Services, Availability, Preferences) and My availability

Lane 1, `feat/automation-engine` from 8ab3b469. Migration `supabase/migrations/20261023021619_calendar_settings.sql` (made with
`npx supabase migration new calendar_settings </dev/null`). Built to the approved mockup `design/mocks/r5/settings-calendars.html`.

## Commits

| Commit | What |
|---|---|
| 966ce01c | feat(db): the migration (preferences on clients, `calendar_delete`, the audit log of calendars, services, schedules, special dates and a calendar's people; `calendar_archive`, `calendar_members_set`, `schedule_save`, `schedule_delete` re-created from their newest bodies), pgTAP `calendar_settings.test.sql` (39), generated types, audit labels and About names |
| af06eab4 | feat(calendars): actions `deleteCalendar`, `saveCalendarPreferences`, unit tests |
| fc362c80 | feat(calendars): the Settings → Calendars page (4 tabs), My availability, `reorderServices`, `src/lib/calendars/words.ts` and its unit test, the shared week grid (`WeekRanges`), `getCalendarSettings` |
| 41f6d457 | feat(nav): Calendars and My availability in `SETTINGS_GROUPS` (nav.ts and nav.test.ts only, as asked) |
| b72548c1 | test(e2e): `calendar-settings.spec.ts` (5 tests) and navigation.spec's routes; the fixes the e2e and the screenshot review found |
| fe31c180 | test(e2e): agency-os.spec pin (staff see 15 Settings pages) |

Status: DONE_WITH_CONCERNS. 6 commits on 8ab3b469, 27 files, about +2,840 / −105. Not pushed.

## Gate

Under `Worktrees\e2e.lock` (lane 1, Task R5a-2) from 23:20 to 00:49 EDT, after lane 2's merge gate released it (focused e2e and the
screenshots first, then the full gate).

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | done (13 packs; Northside "3 calendars (and Book a visit, off), 3 people, 12 visits") |
| test:db | **PASS, 152 files, 7,387 tests** |
| unit | **5,882 / 5,882 (260 files)** |
| int | **861 / 862 (82 files)**. The one failure is not this task's code: `reply-suggest.test.ts` "editing a suggestion sent later…" (R4c-2 review m6). It fails alone too (6 / 7), deterministic at this hour: `scheduled_message_edit` returns `{quiet_until}` and changes nothing when the new send time is in the contact's quiet hours, and the test's new time is now + 2 hours (about 2 AM, run after midnight), so the mark stays "suggested". A time-of-day test bug (fix: a fixed daytime send time); proposal under Concerns. Also: my first int run was cut by my own 10-minute command limit (the suite takes 19.5 min); it left `release-safety.test.ts`'s cron job `it-health-73d92e0f` behind (its afterAll never ran). The e2e found it (below); I removed it as that afterAll does. The int numbers above are the second, whole run |
| typecheck | clean |
| lint | 0 errors, 2 warnings (both in `.superpowers/.../mock-src`, not this task's) |
| build | OK (Next 16.4.2; `/clients/[clientId]/settings/calendars` and `/my-availability` dynamic) |
| gen:types | no diff |
| FULL e2e | **427 passed, 2 failed, 7 did not run (436), 38.3 min.** (1) agency-os.spec:144: staff's Settings menu has 15 links now (My availability): this task's pin, fixed (fe31c180). (2) hq.spec:81 "System health: 1 problem found" read 2: the leftover `it-health` job above. The 7 not run are the serial tests after them. Each file alone once after the fix and the clean-up: **agency-os + hq 21 / 21**. calendar-settings.spec 5 / 5 and navigation.spec passed inside the full run |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | done |

Focused runs during the build: pgTAP calendar_settings 39 / 39, then rls, schema, access, calendars, appointment_book, calendar_slots,
apply_pack, audit_team, client_trash (577 together); unit actions/calendars 15, calendars/words 5, audit/labels 6, nav 82, design and source
scans 509; calendar-settings.spec 5 / 5 (three rounds, see Fixes).

## What was built

### Database (`20261023021619_calendar_settings.sql`; pgTAP `supabase/tests/calendar_settings.test.sql`, 39 tests)

- **Preferences on clients:** `calendar_timezone` (null: the client's own zone; new schedules start in it), `calendar_week_start`
  (0 Sunday or 1 Monday, default 0) and `calendar_slot_interval_min` (5–720, default 30). Written through clients' existing update policy
  (owners and admins only; staff update no row, pinned); the clients audit trigger logs the change ("Changed a client", field by field).
- **`calendar_delete(p_id)`** (definer, search_path '', authenticated): BK002 for a missing or another client's calendar (no oracle),
  CR007 for staff on anything but their own personal calendar (as `calendar_save`). The calendar's people go with it (cascade); its
  appointments stay, on no calendar (`appointments_calendar_fkey` sets null), and keep blocking their person's time.
- **The audit log (R5a-1 carry):** `private.audit_settings` on `services`, `availability_overrides` and `calendars` (on calendars only for
  insert, delete and an update that lists the settings columns, so `calendar_archive`, which sets `active` alone, is not logged twice).
  `calendar_archive` writes `calendar.turned_off` / `calendar.turned_on` with the calendar's name. A schedule's hours and a calendar's
  people are replaced whole on each save, so `schedule_save`, `schedule_delete` and `calendar_members_set` (re-created from their newest
  bodies in 20261022200537_calendars.sql, grants restated) write one row each through the new `private.calendar_audit`, with the hours in
  words ("Mon 08:00-12:00, Sun 10:00-14:00", Monday first) or the people by email plus the calendar's name; nothing when nothing changed,
  and nothing for a client made in the same transaction (the pack's services and "Book a visit" at client creation), as `audit_settings`.
- **Labels** (`src/lib/audit/labels.ts`): Added/Changed/Deleted a calendar, a service, a schedule, a special date; "Changed who takes a
  calendar's bookings"; "Turned a calendar off/on". The Audit log's About column now names these records from the row itself
  ("Calendar: Diagnostic visit", "Schedule: Dana Reyes's week", "Special date: Inventory") and links to the tab (`aboutWords`).

### Actions (`src/lib/actions/calendars.ts`)

`deleteCalendar`, `saveCalendarPreferences` (zod: a real zone or none, Sunday or Monday, 5–720; no row updated reads as CR007's words),
`reorderServices` (saves each service whose place changed, with all its fields; an id the client lacks is BK010). Unit tests for each.

### Screens

- **Settings → Business → Calendars** (owners and admins; `admin: true` in `SETTINGS_GROUPS`, its own commit): tabs Calendars, Services,
  Availability, Preferences as WAI-ARIA tabs that are links (`?tab=`), arrow keys, Home and End.
  - **Calendars:** search, Status, Type and Owner filters; each row has the colour, name (the row opens Edit), "Booking page coming soon"
    in place of the link (R5b), type and its people, length ("Varies" for a service menu, the service's own for a single-service
    calendar), Active/Off, updated date ("Today"), Edit, Copy link, Copy embed (both say "<name>: booking page coming soon." instead of
    copying a dead link) and ⋮ (Duplicate, Turn off/on, Delete with a question). A calendar with no people shows "Add people so customers
    can book this calendar", which opens it on its People and hours step. Footer: "N calendars · M active" and the status line.
  - **New calendar:** step 1 the 4 types with one plain line each (round robin and class say "Booking for this type opens soon"), then
    the details (name, link name made from the name, description, service or length, where it happens and its details, colour), people
    and hours (personal: whose calendar and their hours; others: who takes bookings, each on their own or the business's hours, or "their
    own hours, new, from the business hours", EN372), booking rules (times start every, notice, free time before and after, days ahead,
    most bookings a day). Edit opens on the details (3 steps, Save on every step). A refusal opens the step its field is on.
  - **Services:** list in menu order (name, length, price or "Free", which calendars offer it, Active/Archived), New service and Edit
    (name, length, price in dollars kept in cents, description; the deposit field disabled with "Comes with paid bookings"), ⋮ Move up,
    Move down, Archive / Offer again, Delete with a question.
  - **Availability:** each schedule as a card (whose, zone, the week in words, which calendars book on it), Edit hours (name, whose,
    zone, the week grid: the Business hours grid, now shared as `WeekRanges`), special dates (one date or a range, every 2 weeks from the
    first date, or one weekday of a season; closed or other hours), Delete schedule (a schedule a calendar books on is refused in the
    dialog, BK011). A new schedule starts from the business hours (EN372), Monday to Friday 9 to 5 when there are none.
  - **Preferences:** time zone for new schedules (the business's own by default), weeks start on, new calendars' step.
- **Settings → Business → My availability** (everyone): the same cards for the signed-in person's own schedules only, always theirs
  ("Set your hours" when there are none).
- Staff on the Calendars address see "Only owners and admins manage calendars, services and the business's hours. Your own hours: My
  availability" (no tabs); every write is refused by the database anyway (CR007, clients' update policy).
- Dialogs are native modals (focus stays inside, Escape closes, focus returns to the opener); deletes ask first. `loading.tsx` for both
  pages (Task 99's SettingsTabLoading). Every string is in `src/lib/calendars/words.ts` or the components and passes claimProblems
  (unit test over the words; e2e over each rendered tab's text).

### Fixes the e2e and the screenshot review found (before the gate)

- A server page cannot read a constant exported by a "use client" module (`TABS.find is not a function`): the tabs list moved to `words.ts`.
- A React key warning when the server page passed JSX (`head`, `tabs`) into the client list: the list now draws the head and tabs from data.
- At 390 px the filters read "Status: al": they now show their label ("Status", "Type", "Owner"), as the mockup does.
- "Booking page coming soon" wrapped in the name column: kept on one line. Dialogs narrowed to 36rem; a modal opens once (an effect run
  twice in development). Type icons added to step 1, as in the mockup.
- Archiving said "Calendars no longer offer it": only service menus stop (a calendar's own service stays its length), so it says that.

### TDD and mutation evidence

pgTAP was written first and failed on the missing columns; the migration then made 39 / 39 pass. Mutations on the local database, each
restored after: (M1) the calendars audit trigger on every update: killed ("Turned a calendar off" logged twice); (M2) `calendar_delete`
without its staff check: killed; (M3) `calendar_audit` without its no-change skip: killed. Unit tests for the three actions, the labels and
the words were written first and seen failing. The UI was written before its e2e (the e2e is the test of record for it); it found the
defects above. The impeccable detector over the changed UI: no findings.

### Screenshots (LEDGER `design/built/r5a-2/`, the demo's Northside as an owner sees it)

calendars-1440/390, new-calendar-step1…4-1440/390, services-1440/390, availability-1440/390, schedule-dialog-1440/390,
preferences-1440/390, my-availability-1440/390 (20 files). Made by a temporary spec (deleted, never committed) that added a throwaway
owner to the demo agency and removed it after. The mockup's list, rows, phone stacking, step 1 and the Services table match; the
Availability and Preferences tabs were not in the mockup and follow the house cards and forms. The "N" circle in the phone shots is
Next's development badge.

### Deviations and decisions (with reasons)

1. People are shown by email, not by name ("marcus.bell@trifecta.test", not "Marcus Bell"): the app stores no name for a member (the Team
   page, owners and assignees all use the email). A name for members would be its own task.
2. The ⋮ menu has Duplicate, Turn off/on and Delete. The mockup's "Open booking page" and "Make it the main link" need the booking page
   (R5b) and are left out; the list footer has no "main link" line for the same reason. A duplicate starts Off.
3. Copy link and Copy embed stay as buttons and say "<calendar>: booking page coming soon." in the status line; nothing is copied. The
   line under each name says "Booking page coming soon" instead of a `/b/…` path: clients have no slug yet, so the R5b path is unknown.
4. "Week start" is saved but nothing reads it yet (the Calendar page, R5a-3, will); the week grid stays Monday first, as Business hours.
5. "Default time zone" is a calendar-only zone (null = the business's own) for new schedules, not the client's own zone, which business
   hours, closed days and quiet hours read; changing that is a bigger decision than a calendar preference.
6. Services sort with Move up / Move down in the row's ⋮ (the house `useReorder` pattern), one save per moved service (ponytail note:
   not one transaction; a failure halfway leaves the order part-way and the next move fixes it). Editing a service keeps its place.
7. The audit rows for schedules and a calendar's people are written by the functions (one row a save) rather than by triggers on
   `availability_rules` / `calendar_members`, which are replaced whole on each save (a trigger would log every range and person twice).
   They read "Changed a schedule" with "hours: Mon 08:00-17:00 … → …" under Show changes; About names the record. The brief's examples
   ("Added the calendar 'Diagnostic visit'") read as "Added a calendar · Calendar: Diagnostic visit" in the existing pattern.
8. A schedule made in the New calendar steps for a person ("their own hours, new") is named "<email>'s hours", in the preference zone
   (else the business's), from the business hours (EN372; Monday to Friday 9 to 5 when none are set).
9. Staff reaching the Calendars address see a note and a link to My availability (no 404), as other Settings pages show staff a
   read-only state. The Settings layout's general staff line ("Only owners and admins can change them") also shows on My availability,
   where staff can change their own hours (an existing layout line, also true of My calls).

## Concerns

- `tests/integration/reply-suggest.test.ts` "editing a suggestion sent later" fails at night (quiet hours), described under Gate; not this
  task's code. Proposal (unnumbered): give that test a fixed daytime send time in the contact's zone, as C175 did for engine-waits.
- The int suite runs 19.5 min; a 10-minute command limit cut my first run and left a cron job that broke hq.spec in the full e2e (cleaned;
  both files then 21 / 21). Whoever runs a gate should run int in the background.
- The full e2e was not run a second time after the pin fix (38 min under the lock); the two failed files passed whole alone.
- Members have no names (deviation 1); the mockup's "Marcus Bell" reads as an email.
- R5a-3: read `calendar_week_start` on the Calendar page. R5b: the booking link, "Open booking page", "Make it the main link" and the
  embed code replace the "coming soon" words in one place (`CALENDAR_WORDS.bookingSoon`).
- Lane 2's Batch B edits nav.ts: my nav change is 41f6d457 alone (nav.ts + nav.test.ts). agency-os.spec's staff count (15) and
  navigation.spec's list need the same care if Batch B adds Settings pages.

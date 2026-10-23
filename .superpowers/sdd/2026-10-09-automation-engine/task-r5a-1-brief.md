### Task R5a-1: Calendars data, services, the slot engine and booking (LANE 1; Rulings EN359, EN368)

**Spec:** LEDGER\r5-calendars-spec.md, accepted by Renan 2026-10-22 ("i accept the calendar design"). Read all of it, including "Amendments after self-review". This task is the data and logic half of R5a. The screens are R5a-2 (Settings → Calendars) and R5a-3 (the Calendar page and booking from a record).

**Builds on:** feat after Merge R7, with Auto-pilot's `client_business_hours` and closed days. The code map is in the spec's "Today's code".

**1. Data** (one migration, made with `npx supabase migration new calendars </dev/null`), with the columns as the spec lists:
- **New tables:** `calendars`, `calendar_members`, `availability_schedules`, `availability_rules`, `availability_overrides` (every-2-weeks and season ranges) and `services`.
- **`appointments` gains** calendar_id, assigned_user_id, service_id, location_text, notes, timezone and booked_via. Keep the existing columns and statuses. Backfill existing rows: assigned_user_id null, booked_via from source.
- **Indexes (EN368 #5):**
  - `appointments (client_id, assigned_user_id, starts_at) where status <> 'cancelled'`;
  - `appointments (calendar_id, starts_at)`;
  - `availability_rules (schedule_id, weekday)`;
  - plus one index per foreign key.
- **RLS:** members read. Owners and admins manage calendars, services and client schedules. Staff manage their own personal calendar, schedule and overrides. Writes go through functions that check membership, with no oracle. Every table follows the schema rules: created_at, updated_at and its trigger, service-role writes where needed, in the catalog tests' fixtures and grant lists.
- **Module:** the `calendar` module becomes live and core, as `inbox` did in EN260. Update the module tests.
- **Packs:** the pack schema gains an optional `services` array, seeded by `apply_pack` (re-create it from its NEWEST body). Each base pack that books visits gets 2–4 services with [A] durations and NO prices (prices are null, so the owner sets them), plus one default calendar "Book a visit" using them:
  - HVAC: Diagnostic visit 60, Maintenance tune-up 90, Install estimate 45;
  - plumbing similar;
  - roofing: Roof inspection 60, Estimate 45;
  - law: Free consultation 30;
  - appointment / consult / visit packs: a generic 30- or 60-minute visit;
  - funding: "Funding consultation 30";
  - credit-repair stays on hold, so add nothing there.

  Bump each changed pack one past feat's version. Every string passes claimProblems and Task 100's lint.

**2. The slot engine:** `private.calendar_slots_for(p_calendar, p_from timestamptz, p_to timestamptz, p_tz text, p_member uuid default null)`. It is security definer with `search_path ''`, and returns rows of (starts_at, member) plus a per-day reason row. It has three entry points:
- a public invoker wrapper `calendar_slots(...)` for members, checking access;
- a service-role-only entry for the public page (R5b);
- `p_to - p_from` ≤ 62 days, otherwise it refuses.

Rules, all pinned in pgTAP:
- **Hours:** the member's schedule rules in the schedule's time zone, minus overrides (closed, or custom hours; every 2 weeks from an anchor date; season ranges), minus client closed days.
- **Conflicts:** minus that member's non-cancelled appointments (any calendar) with buffer_before and buffer_after around both.
- **Limits:** start ≥ now + min_notice; start ≤ now + max_days_ahead; at most daily_cap per member per day and per calendar per day.
- **Steps:** by slot_interval from each window's start; a slot fits only if start + duration + buffers fits inside the window.
- **Output:** returned in UTC with the asked zone used only for day boundaries and reasons.
- **Reasons per empty day,** in plain words: "Off this day", "Fully booked", "Closed", "Too soon to book", "Past the booking window".
- **Correct on DST change days** in America/Chicago, and in America/Phoenix (no DST).
- **Round robin and class** calendars return their members' union, but booking them ships in R5c. In R5a, `appointment_book` refuses those types with a clear code.

**3. Booking:** `appointment_book(p_calendar, p_starts_at, p_contact uuid null, p_new jsonb null (name, phone, email), p_service uuid null, p_member uuid null, p_booked_via text, p_notes text null)`.
- **Lock and re-check:** take an advisory lock on (member, local date), re-check the slot inside the lock with the same function, then insert.
- **The race:** two calls for the last slot give one booked and one `SLOT_TAKEN` with no row. This needs a concurrency test with two real sessions (the R4c-2/92-9 pattern; hold long enough and prove the race ran).
- **Fills in:** ends_at, assigned_user_id, title from the service or calendar name, and booked_via.
- **Events:** emits `appointment.booked` through the existing `private.engine_appointment_events`, so the reminders templates fire unchanged. Prove it with an integration test.
- **Contact matching (EN368 #4):** p_new matches an existing contact in the client by normalised phone or email. A match never overwrites name, phone or email; it adds a timeline note "Booked with details that differ: …" when they differ. No match creates a contact with source `booking`. Same return shape either way.
- **Changes:** `appointment_move` and `appointment_cancel` use the same lock and re-check, emit changed or cancelled (with late), and keep the existing waits moving.
- **Staff alerts (EN368 #3):** booked, moved and cancelled notify the assigned person through `notification_add`. Email and text alerts per person come in R5a-3 with the settings, so leave a clear seam.

**4. Server actions** (`src/lib/actions/calendars.ts`): thin zod-validated wrappers for the screens to come (list, create, update, archive calendars; services CRUD; schedules and overrides CRUD; slots; book, move, cancel). They are unit and integration tested; there is no UI in this task.

**Rules:**
- Never read .env.local or .demo/login.md.
- Never run `git add -A`.
- Never stage .superpowers/ or client-audits/.
- Re-create functions from their NEWEST bodies, with grants restated.
- No AI or tool names.
- **The lock (EN268/EN292):** one full suite at a time; focused tests otherwise. A failure is a finding: sample the CPU, run the failed file alone once, report it; never silently rerun.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed (the demo client "Northside Heating & Air" gets 3 calendars, 3 members, schedules and about 12 appointments over the next 2 weeks, matching the mockups in LEDGER\design\mocks\r5\)
- test:db
- unit
- int
- typecheck
- lint
- build
- gen:types (no diff)
- the FULL e2e suite (existing specs must stay green; there is no new UI yet)
- demo:reset

**Report:** LEDGER\task-r5a-1-report.md, with the tables, the functions and their security, EXPLAIN of `calendar_slots_for` for 30 days on a 50k-appointment seed, the race-test proof, the pack bumps, the counts, the [A] numbers, and any concerns.

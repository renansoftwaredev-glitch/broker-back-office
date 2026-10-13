# Task 22 report: appointments and Google Calendar

Status: DONE_WITH_CONCERNS (the brief, verify rows and carries 1–16 + 8b are built and green; the concerns are hand-offs and product calls, below)
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 9bf5f92. Commits (staged by path, one trailer, not pushed):
- f602ffb feat(calendar): appointments with status events and the calendar sync functions (SQL)
- 871c9de feat(calendar): appointments with status events, Google Calendar events and incremental sync (the brief's subject)
- d6e588a feat(calendar): Appointments on the contact and deal pages, with Mark no-show and Mark completed
- e2d420e test(calendar): book and mark appointments by hand
- 09d1646 test(engine): a Gmail 401 keeps the connection on (carry 8b); the invoice record wait is the one not built

## Gate (one run each, after 09d1646, in this checkout)

| Step | Result |
|---|---|
| `npx supabase db reset` (to prove the committed migration applies from scratch) | 0; then `npm run seed:packs` (13 packs) and `npm run demo:seed`, both 0 |
| `npm run test:db` | 64 files, 3736 tests, PASS |
| `npm test` | 160 files, 4224 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 26 files, 217 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff after the fresh reset (types committed in f602ffb) |
| `npm run build` | success |
| whole e2e (`npx playwright test`; whole suite because tests/e2e/users.ts gained a helper) | 260 passed (14.6 m) |
| `npm run demo:reset` | 0 |

The dev-server line "The destination stream errored while writing data" showed twice in the e2e run. It has appeared since Task 13; no test failed. Nothing of mine is left running.

## Built, file by file

### SQL: `supabase/migrations/20261012224119_appointments.sql` (made with `npx supabase migration new appointments`)
- `public.appointments`: client conventions, with the brief's exact columns and checks.
  - contact FK `(client_id, contact_id)` on delete cascade; deal FK `(client_id, opportunity_id)` on delete set null.
  - `title` is 1–200 characters; `ends_at > starts_at`.
  - `status` is one of the five values, default `booked`; `source` is one of the eight values, default `manual`.
  - `external_id` is 1–1024 characters; `unique (client_id, id)` and `unique (client_id, source, external_id)`.
  - Indexes: `(client_id, contact_id, starts_at)` and `(client_id, opportunity_id)`.
  - Triggers: `set_updated_at`, plus `reject_sensitive('title')` (CR020, as tasks have).
  - Grants and RLS: RLS on; all four verbs for authenticated and service_role; policies on `accessible_client_ids()` for every verb, as tasks have.
- `private.engine_appointment_events()` (definer, no API role):
  - Insert emits `appointment.booked`.
  - A move of `starts_at` emits `appointment.changed`.
  - A status change to confirmed, no_show, completed or cancelled emits `appointment.<status>`.
  - Every event has subject `appointment` and the contact, and goes through `engine_emit`, so nothing is emitted while `engine.bulk` is on.
  - A status change also writes one `system` activity, `Appointment "<title>" marked <confirmed|no-show|completed|cancelled>`, on the contact and the deal, with the member as actor. This is the "timeline shows it at once" part.
- `public.engine_calendar_contacts(p_client_id, p_emails)`: service role only. It returns the client's contacts by `lower(email)`, oldest first when two share an address.
- `public.engine_appointments_sync(p_client_id, p_events jsonb, p_quiet)`: service role only, security invoker (public tables only).
  - It records one page of mapped events and returns how many rows it wrote.
  - An event this app made updates its own appointment by id, scoped to the client. Any other event finds its row by (google, external_id), or is inserted when it names a contact.
  - A cancellation cancels only a booked or confirmed appointment; one never seen is ignored (carry 12).
  - Google's own statuses never set the CRM status (EN107).
  - `p_quiet` turns `engine.bulk` on for the call and restores it afterwards.
- `private.client_restored_polls()` + trigger on `clients` (deleted_at from set to null): clears the client's Google `poll_cursor` (EN104 / carry 4). See Deviation 2.
- Carry 2 backfill: connected Google connections with the calendar scope and `next_poll_at is null` get `next_poll_at = now()`.

### TypeScript
- `src/lib/connectors/calendar.ts`: `AppointmentUpsert`, and `CalendarProvider` with `createEvent(...)` (the brief's input) and `poll({ clientId, cursor, deadline })`.
- `src/lib/connectors/google/calendar.ts` (`server-only`):
  - `eventId(c, a)` = `trc<c>a<a>` (EN105).
  - `readCursor`: the cursor is JSON `{s: syncToken, p: pageToken}`.
  - `mapCalendarEvent(event, contactsByEmail)`:
    - Personal events → null (no `extendedProperties.private.trifecta` mark with our id, and no guest who is a contact; `self` guests are ignored).
    - A cancelled event → `{external_id, (client_id, appointment_id when our id), cancelled: true}`.
    - All-day events and events whose end is not after their start → null.
    - Titles go through `stripSensitive`, are cut to 200 characters, and fall back to "Appointment".
  - `calendarError`:
    - 410 `fullSyncRequired` → CALENDAR_SYNC_RESET (a 410 `deleted` is not a reset).
    - 429, or 403 rate/userRate → CALENDAR_RATE_LIMIT (re-thrown as 429).
    - 403 quotaExceeded → CALENDAR_QUOTA_EXCEEDED.
    - 409 → CALENDAR_EXISTS.
  - `googleCalendar(db)`:
    - Before any call it checks the connection and the calendar scope (GOOGLE_NOT_CONNECTED / CALENDAR_SCOPE_MISSING, 401), then gets `googleAccessToken(db)`.
    - `createEvent`: POST `.../calendars/primary/events?sendUpdates=none` (EN106) with our id, summary, start, end, the contact as attendee and `extendedProperties.private.trifecta = "<c>.<a>"`. A 409 means the event is already there: it is read back with GET and counts as created.
    - `poll`:
      - Lists with `singleEvents=true&showDeleted=true&maxResults=250`, plus `syncToken`/`pageToken` only; nothing forbidden is sent with a token (rows 4, 16).
      - Stops at the tick's deadline or after 40 pages and keeps the page token it reached (carry 3).
      - A 410 reset restarts a full sync inside the same poll.
      - Any page without a sync token yet is a quiet full sync.
  - `googleCalendarPoll`: the PollSpec, every 5 minutes [A] plus up to 60 s of jitter (carry 15). It skips a connection without the calendar scope.
- `src/lib/automation/polls.ts`:
  - `PollContext.deadline` and `PollSpec.jitterMs` added.
  - `POLLS = [googleCalendarPoll]`.
  - `pollSpec` uses `findLast`, so a test's own spec wins.
- `run.ts`: passes the tick deadline to polls; adds jitter to `next_poll_at`; `Providers.calendar`; a poll's auth failure goes through `connectionFailed`.
- `step.ts`:
  - `connectionFailed(db, provider, code, only?)` (carry 8b, see Deviation 3).
  - The record wait on `appointment.starts_at` (`runRecordWait`, EF18):
    - The time is start + offset. The wait stores `{node, event: "appointment.changed", timeout_at}`, so the existing matcher wakes it on a move.
    - A woken wait (`fired`) works the time out again from the new start as a new visit.
    - Past → `if_passed`; beyond `max_days` → WAIT_MAX; no appointment → exited NO_APPOINTMENT.
    - `invoice.due_on` stays NOT_BUILT (Task 24).
  - `{{appointment.when}}` now reads the run's appointment, only when a text uses an `appointment.` key.
- `conditions.ts`:
  - `CONDITION_FIELDS` += `appointment.status` (choice, the five statuses), `appointment.starts_at` (date), `appointment.title` (text), with choice words.
  - `loadAppointment(db, run, now)`: the run's subject appointment, else the contact's soonest booked or confirmed appointment from now on [A].
  - `loadFacts` fills `appointment`.
- `executors.ts`: `calendar.create_event`.
  - It sets `step.connection = "google"`, so a failure holds the step for the Google connection.
  - No appointment → NO_APPOINTMENT (400, permanent).
  - The guest is the contact's email.
- `catalog.ts`: triggers "Appointment booked", "Appointment changed", "Appointment no-show" and "Appointment completed" (core; subjects appointment and contact).
- `google/spec.ts`:
  - Action `calendar.create_event` "Create a calendar event" (connector google, group Calendar, at_most_once, needs `calendar_provider`, on_fail stop).
  - `SCOPE_FAILURES`; `notAllowedLine`; INVALID_WORDS for the two calendar codes; the card's text now covers Calendar.
- `definition.ts` `GOAL_EVENTS` += `appointment.confirmed`, `appointment.cancelled` (carry 1). Event words added in step-card.tsx, test-run.ts (×2) and gallery.ts.
- `errors.ts` PERMANENT_CODES += CALENDAR_QUOTA_EXCEEDED, CALENDAR_HTTP_403. `describe.ts` REASON_TEXT for every new code.
- `load.ts` `status.calendar` = Google connected with the calendar scope (the Workflows list's "Connect a calendar").
- `providers.ts`: comment only.
- UI:
  - `src/lib/actions/appointments.ts` (`"use server"`, the member's own session): `createAppointment` (zod; end after start) and `markAppointment({id, status})`, which changes only a booked or confirmed appointment.
  - `src/components/contact-appointments.tsx`: Upcoming, then Past. Each open appointment has one-click "Mark no-show" and "Mark completed" buttons whose labels name the visit and time. A live-region notice confirms the change, then `router.refresh()` shows the timeline line. A "Book an appointment" collapsible has a `method="post"` form: title, start in the client's zone, length.
  - `contact-sections.tsx` `appointmentRows`.
  - Contact page "Appointments" lists the contact's appointments; the deal page's lists only `opportunity_id` = the deal (GHL row B21).

### Tests
- pgTAP:
  - New `appointments.test.sql` (47): checks; RLS for owner, staff (assigned / not assigned), outsider and aal1; each change emits once (six events for six changes); timeline lines; `engine.bulk` silence; the sync functions' grants, quiet vs not, never backwards, Trifecta id, other client untouched; a restore clears the cursor.
  - Fixture rows added to `rls.test.sql` and `access.test.sql`.
  - `sensitive_guard.test.sql` table list + appointments.
- Unit:
  - New `google-calendar.test.ts` (11) and `actions/appointments.test.ts` (4).
  - `step.test.ts` +4 (record wait).
  - Updated: registry, gallery, describe, errors, polls, definition, google-oauth.
- Integration:
  - New `connectors-calendar.test.ts` (5): the brief's three tests by name, plus "a poll stops at its deadline…" (carry 3) and "a Calendar permission failure leaves the connection and Gmail on" (8b).
  - New `mocks/calendar.ts`: Google's paths and params; 410 / 409 / forbidden-param 400; a lost answer.
  - `engine-branches.test.ts` +1: the brief's test.
  - Updated: connectors-gmail (8b), connectors-google (`next_poll_at` now set), demo (executor sample), engine.test (8b; the not-built record wait is now `invoice.due_on`).
- E2E (`workflows.spec.ts`): the brief's two tests by name, plus `users.ts` `seedAppointments`. `connections.spec.ts` card text.

## TDD evidence
- RED (tests first):
  - pgTAP: plan 47, ran 1 (no table).
  - Unit `google-calendar.test.ts`: import failed (no module).
  - Integration: `connectors-calendar.test.ts` import failed; the branch test failed with PGRST205 (no table).
- GREEN:
  - pgTAP 47/47. First test 42 failed: the quiet sync left `engine.bulk` on for the rest of a one-transaction file. Fixed by restoring it, before commit.
  - Unit 10/10, then 11.
  - Integration 5/5 and 7/7. One fixture fix: a bulk insert sends null for a column one row leaves out.
- Order honesty: the step.ts record-wait unit tests, the actions unit test and the two e2e tests were written after their code, and each passed on its first run.

## Deviations (and why)
1. **`calendar.create_event` is connector `google`, not core.** The registry's invariant (registry.test) is that core actions that send nothing change only our own data (internal). The calendar event is outside data, so it is Google's step: `googleActions`, on_fail stop (the rule for non-send steps). It still `needs: "calendar_provider"`.
   - Effect: with Google not connected, the Workflows list shows both "Connect a calendar" and "Connect Google for this client first".
   - Effect: publish records `google` as the version's connection (via the connector), so `connectionProviders` and `apply_pack`'s SQL twin stay unchanged.
2. **EN104 by a trigger, not a new `client_restore` body.** `client_restored_polls` fires when `clients.deleted_at` goes from set to null. It clears the Google `poll_cursor`, whichever path restores the client, and no delete-client function is re-created (carry 5 had nothing to copy). `engine_claim_polls` already skips Deleted clients (checked: 20261012170749).
3. **Carry 8b: scope-level failures.**
   - `SCOPE_FAILURES` maps GMAIL_SCOPE_MISSING, GMAIL_HTTP_401 and GOOGLE_EMAIL_MISSING to the Gmail scope, and CALENDAR_SCOPE_MISSING and CALENDAR_HTTP_401 to the Calendar scope.
   - Such a failure removes that scope from `connections.scopes`, sets `last_error_code`, and leaves the connection connected. The step still holds with CONNECTION_INVALID for the `google` connection, so a reconnect wakes it.
   - Any other auth failure marks the connection invalid, but never overwrites the code of a connection already invalid. This is new: the calendar poll now meets a revoked token first, and the step's later GOOGLE_NOT_CONNECTED kept overwriting GOOGLE_AUTH_REVOKED.
   - The Google card now shows "Not allowed: … Connect Google again to allow it." for a connected Google missing a scope of ours.
   - One function (`connectionFailed` in step.ts) serves the step and the poll, as carry 8 asks; there is no second error mapping.
4. **Every full sync is quiet**: the first poll after connecting, a 410, and the first poll after a restore. Existing bookings come in without "Appointment booked" workflows; only changes after the full sync start workflows. This is the simplest reading that keeps carries 4 and 14 consistent.
5. **The cursor is JSON `{s, p}`**, so a poll can stop between pages of a full or incremental sync and the next one goes on (carry 3). `PollContext` gained `deadline` (the tick's wall-clock deadline). There is also a hard bound of 40 pages per poll.
6. **`mapCalendarEvent` returns snake_case rows** (`AppointmentUpsert`) that go straight to `engine_appointments_sync`. An event that says it is another client's (our id with another client part) is dropped by the poll, and the SQL is scoped to `p_client_id` anyway.
7. **All-day events, and events whose end is not after their start, are skipped.** `appointments.ends_at > starts_at` needs real times. Recurring events come as instances (`singleEvents=true`, EN107).
8. **The status change writes a timeline activity in the database trigger**, so marking from any path shows on the timeline in the same transaction.
9. **`markAppointment` changes only a booked or confirmed appointment** (confirmed only from booked), so a closed one is never re-marked by a double click.
10. **`appointment.confirmed` is emitted on confirm.** The brief lists only no_show, completed and cancelled for status events, but GOAL_EVENTS gains confirmed, so the event must exist.
11. **Files beyond the brief's list:**
    - src: `connectors/google/spec.ts`, `errors.ts`, `describe.ts`, `definition.ts`, `test-run.ts`, `gallery.ts`, `load.ts`, `run.ts`, `step-card.tsx`, `connections-panel.tsx`, `contact-sections.tsx`.
    - tests: `mocks/calendar.ts`, `engine.test.ts`, `connectors-gmail`/`connectors-google`/`demo` integration tests, `sensitive_guard.test.sql`, the unit tests named above, `users.ts`, `connections.spec.ts`.

## Official facts relied on (task-22-verify.md)
- Rows 1–6: sync token on the last page; deleted events are returned; the forbidden list with `syncToken`; 410 `fullSyncRequired` means a full sync.
- Row 3b/32: a cancelled event carries only its id. The match uses our own id (`trc<c>a<a>`) or `external_id`.
- Rows 8, 8b, 17: one private key, `trifecta` (8 characters).
- Rows 12–13: `sendUpdates=none` is always sent (EN106).
- Rows 20–22: rate-limit codes, quotaExceeded never retried, jittered polls.
- Rows 29–30: a client-chosen base32hex id, and 409 means it already exists (EN105).

## Concerns for later tasks / for Renan
- **Task 23**:
  - `appointment_reminders` should use subject appointment with goal `appointment.cancelled` → exit. A record wait does not check status at fire time, so a cancelled appointment in a contact workflow without that goal still reaches its time.
  - A move while the run is being stepped at the wait (lease live) can lose the wake, because the matcher marks `late` only for goals, stops and condition waits. Event waits had the same gap before this task.
- **Gmail scope missing while connected** (8b): `emailReady` still counts a connected Google as ready for Gmail. The Workflows list does not say "allow sending email"; the card does.
- **First full sync**: it reads the whole primary calendar, past events included (Google allows no timeMin with a sync token). Past bookings with contact guests come in quietly, 40 pages a poll.
- **Page tokens**: a page token Google stops taking (400) would fail each poll until the cursor is cleared. No page says whether page tokens expire.
- **Gmail-only tests**: every Google connection now polls Calendar every 5 minutes. In tests without the Calendar mock, the poll fails with CALENDAR_HTTP_404 and logs the code (harmless).
- **Renan**: `calendar.events` is treated as sensitive (carry 16). Plan for Google app verification before clients connect; it is already on your list.

## Fix round 1 (review I1, I2, M2, M3)

Status: DONE. No SQL change: no new migration, gen:types gave no diff. Commits (staged by path, not pushed):
- 87a45d7 fix(calendar): a record wait reads its appointment again at its time; the calendar step skips calendar bookings and closed appointments (review I1, I2)
- ee13b69 fix(calendar): email is ready only with Gmail's permission; a full sync leaves out past events (review M2, M3)

### Per finding
- **I1 (record wait re-checks):**
  - Change: `step.ts` `runRecordWait` now reads the appointment (`loadAppointment`) on every visit, the time's own included.
    - None → exited NO_APPOINTMENT.
    - Not booked or confirmed → exited APPOINTMENT_CLOSED (new words: "the appointment was cancelled or is already over"). This also applies on arrival.
    - Claimed at its time with start + offset later than the stored time → re-armed at the new time, with a waiting line. This catches moves a quiet full sync recorded, or that were matched while the run was leased.
    - Otherwise (unchanged, or moved earlier) → the next step.
    - Woken early → re-armed at the time the appointment gives now.
    - "Moved later" is judged against the stored time, never the app clock (M7).
  - `conditions.ts`: `loadAppointment` reads `source` and `external_id` too; new `appointmentOpen`.
  - Tests:
    - step.test.ts +4: gone; cancelled / no_show / completed, at its time and on arrival; moved later; unchanged and moved earlier.
    - Integration "a move a quiet full sync records still moves the reminder (review I1)":
      1. Booking from an incremental poll; the run waits until start − 24 h.
      2. Moved in Google while the sync token expired: the 410 full sync records the move with no `appointment.changed`, and the run is not woken.
      3. At the old time the run re-arms at the new start − 24 h.
      4. Moved quietly again to now + 1 day − 1 min: at its time it goes on, and the run completes.
- **I2 (no duplicate events):**
  - Change in `executors.ts` `calendar.create_event`:
    - Status not booked or confirmed → `ProviderError("APPOINTMENT_CLOSED", 400)`, permanent.
    - `source !== 'manual'` → done with no Google call, `provider_ref` = the event's external id, and the code ALREADY_IN_CALENDAR on the step. The run log reads "Skipped: the appointment came from the calendar, so it is there already". `Executor` results may carry a `code`, which `runExecutor` passes to `engine_finish` (a done step with a reason code; engine_finish already allows it).
  - Tests:
    - Integration "Create a calendar event leaves Google's own bookings alone and refuses a closed appointment (review I2)": a Google booking runs the step with `calendar.inserts` empty and step `{done, "fromgoogle", ALREADY_IN_CALENDAR}`; a no-show appointment's step fails the run with APPOINTMENT_CLOSED and adds nothing.
    - describe.test +1 (both lines in words).
- **M2 (email ready needs Gmail's permission):**
  - Change: `needs.ts` `emailReady(sending, connected, gmailAllowed = true)` is false when Gmail is the sender and the scope is gone. `load.ts` passes whether the Google connection still has `gmail.send`; the Workflows list then says "Connect Google to send email".
  - Tests: needs.test +1 line; load.test (+ case: connected with Calendar only → not ready). The load and workflows unit fixtures now give the Google row its Gmail scope.
- **M3 (no past events in a full sync):**
  - Change: `calendar.ts` adds exported `syncRows(items, contacts, clientId, quiet, now)`, which `record` uses. During a quiet full sync it drops events that have already ended; cancellations are kept. An incremental sync keeps everything.
  - Test: google-calendar.test "a quiet full sync leaves out events that have already ended; a change after it does not" (also: another client's id is dropped).

### RED (tests first, before any code change)
- `npx vitest run tests/unit/automation/step.test.ts tests/unit/automation/needs.test.ts tests/unit/connectors/google-calendar.test.ts`: 5 failed / 107 passed (gone, closed, moved later, M2, M3).
  - "unchanged goes on" passed already; it pins the old behaviour.
- `npx vitest run --config vitest.integration.config.ts tests/integration/connectors-calendar.test.ts` (4 GB cap): 2 failed / 5 passed.
  - I1: the run went on at the old time instead of re-arming at the new one.
  - I2: `calendar.inserts` had the duplicate.

### GREEN and gate (after ee13b69)
| Step | Result |
|---|---|
| unit, the three files | all pass; then `npm test` 160 files, 4230 passed |
| connectors-calendar.test.ts | 7/7. One test fix: the I1 case's last leg first used a stored time in the future, which reads as "woken early". It now moves the appointment so its time has truly come. |
| `npm run test:db` | 64 files, 3736 tests, PASS |
| `npm run test:int` (capped) | 26 files, 219 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff |
| `npx playwright test tests/e2e/workflows.spec.ts -g "no-show from the contact page\|only that deal"` | 2 passed |
| `npm run demo:reset` | 0 |

Not changed (review M1, M5, M7: not ruled into this round). M5 (a Trifecta-made event's move updating a closed appointment) is harmless now: I1 exits a closed appointment's wait before anything is sent.

## Fix round 2 (re-review N1, N2, N3)

Status: DONE. No SQL change, so no new migration; gen:types gave no diff. Commit: c29cae2 fix(calendar): a record wait keeps its own appointment and a wait after the visit outlives it; past-due early claims follow if_passed; only Google bookings skip the calendar step (re-review N1, N2, N3). Staged by path, not pushed.

### Per finding
- **N1 (positive-offset record waits):**
  - Change in `step.ts` `runRecordWait`:
    - Arming stores the appointment's id in the wait (`wait.appointment`). Each later visit (its time, an early wake, a move's re-entry) reads that row by id with the new `conditions.ts` `loadAppointmentById`, never "the contact's next appointment".
    - Closed rule: `cancelled` always closes the wait. `no_show` and `completed` close it only when `offset_minutes < 0` (a reminder before the visit).
  - Tests (step.test.ts):
    - "a wait after the visit goes on at its time when the visit is completed or a no-show; a cancellation still ends it" (+120).
    - "a contact's wait after the visit keeps its own appointment when the contact books a later one" (stored id 9; the contact's next visit is id 12).
    - The arming test now expects `appointment: 9` in the wait.
    - The −1440 cases with no_show, completed and cancelled still exit APPOINTMENT_CLOSED (the existing round-1 test).
- **N2 (early claim with its time past):** `step.ts`, a run claimed early whose new time has already passed now follows `passed()` (if_passed), as on arrival. Test: "claimed early with its time already past, it follows if_passed" (if_passed exit → exited WAIT_PASSED).
- **N3 (only Google bookings skip):** `executors.ts` skips the call only when `source === "google"`. Test: the I2 integration case adds a `source: 'jobber'` booking, which still gets its event `trc<c>a<id>`.

### RED (tests first)
- `npx vitest run tests/unit/automation/step.test.ts`: 4 failed / 88 passed (the arming id, the +120 completed/no-show case, the contact's own appointment, N2).
- `npx vitest run --config vitest.integration.config.ts tests/integration/connectors-calendar.test.ts` (4 GB cap): 1 failed / 6 passed (`expected [] to deeply equal ['trc1779a116']`, N3).

### GREEN and gate (after c29cae2)
| Step | Result |
|---|---|
| step.test.ts | 92 passed |
| connectors-calendar.test.ts | 7 passed |
| `npm test` | 160 files, 4233 passed |
| `npm run test:int` (capped) | 26 files, 219 passed |
| `npm run test:db` | 64 files, 3736 tests, PASS |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff |
| `npx playwright test tests/e2e/workflows.spec.ts -g "no-show from the contact page\|only that deal"` | 2 passed |
| `npm run demo:reset` | 0 |

### Left as it is (for later)
- On arrival, a contact-subject run still reads the contact's next booked or confirmed appointment from now on. A contact workflow started by "Appointment completed" with a wait after the visit finds no upcoming appointment and exits NO_APPOINTMENT. Such a workflow should use subject appointment (the run's own visit); the Task 23 templates do. Reading the triggering event's appointment on arrival would need the event's subject on the run.

## Fix round 3 (EN110, N2 edge)

Status: DONE. No SQL change. Commit: 09dbb12 fix(workflows): all-appointment triggers make the workflow run for appointments (EN110); a reminder whose own time just came still goes (fix round 3). Staged by path, not pushed.

### Per finding
- **EN110 (who it runs for):**
  - Change: `fitSubject` moved from `workflow-builder.tsx` to `src/lib/automation/definition.ts` (exported, so it can be unit-tested) and now takes the previous definition. When the triggers become all appointment triggers (every kind `appointment.*`) and were not all appointment triggers before, a `contact` subject switches to `appointment`. Otherwise the old rule applies: the subject follows the triggers' shared subjects.
  - The builder has no "picked by hand" signal. The switch therefore happens only on that change of the trigger list, so a person's own pick of Contact afterwards sticks through later trigger edits. The builder calls `fitSubject(next, current)` on every trigger change. The definition's own default stays `contact`.
  - Tests (definition.test.ts `fitSubject`):
    - "a new workflow started by Appointment completed runs for appointments": no triggers → `appointment.completed` gives appointment; `contact.created` → booked + no_show also gives appointment.
    - "mixed triggers leave it as it is": schedule still gives client.
    - "a person's own pick of Contact survives a later trigger change".
  - The "saves with subject appointment" check is the unit test above. The builder saves `def` as `fitSubject` returns it, through the unchanged auto-save.
- **N2 edge:**
  - Change in `step.ts`: a run claimed early (by the database's clock) whose time has passed by ours goes on when the time is the appointment's own (`until == set`), and follows `passed()` only when the appointment moved earlier (`until < set`).
  - Test (step.test.ts): "claimed early by the database's clock but after its time by ours, an unchanged appointment goes on, whatever if_passed says" (if_passed exit → the next step, no stop).

### RED (tests first)
- `npx vitest run tests/unit/automation/definition.test.ts tests/unit/automation/step.test.ts`: 4 failed / 162 passed.
  - fitSubject ×3: "fitSubject is not a function".
  - N2 edge ×1: no apply; it stopped with WAIT_PASSED.

### GREEN and gate (after 09dbb12)
| Step | Result |
|---|---|
| the two files | 166 passed |
| `npm test` | 160 files, 4237 passed |
| `npm run test:int` (capped) | 26 files, 219 passed |
| `npm run typecheck` / `npm run lint` | clean / clean (after adding the test's `type WorkflowDefinition` import) |
| `npx playwright test tests/e2e/workflows.spec.ts` (the whole spec, the two appointments tests included) | 37 passed (2.7 m) |
| `npm run demo:reset` | 0 |

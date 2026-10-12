# Task 22 re-review 2 (fix round ee13b69..c29cae2)

I read the fix diff (`task-22-fix2-ee13b69..c29cae2.diff`, 332 lines) once, and the "Fix round 2" report section. The report names the covering tests. It shows RED (step.test 4 failed / 88 passed; connectors-calendar 1 failed / 6 passed, the N3 case) and GREEN (step.test 92, connectors-calendar 7, unit 4233, int 219, test:db 3736/64, the two e2e). I did not re-run anything. Line numbers are at c29cae2. Focused checks outside the diff are named below.

### Finding Verdicts

- **N1 (positive-offset record waits): ADDRESSED.**
  - Evidence:
    - `src/lib/automation/step.ts:444`: arming stores `appointment: appointment.id` in the wait.
    - `step.ts:436-437`: each later visit at this node reads that row through `loadAppointmentById` (`src/lib/automation/conditions.ts:279-283`), never "the contact's next".
    - `step.ts:432-433,439`: `closed()` treats `cancelled` as closed always, and `no_show`/`completed` only when `offset_minutes < 0`.
  - Tests (step.test.ts):
    - "a wait after the visit goes on at its time when the visit is completed or a no-show; a cancellation still ends it" (+120).
    - "a contact's wait after the visit keeps its own appointment when the contact books a later one" (stored id 9, while the contact's next visit is id 12).
    - The arming test now expects `appointment: 9`.
    - The round-1 −1440 closed cases still pass.
- **N2 (early claim with its time past): ADDRESSED.** `step.ts:457` returns `passed(ctx, node)`, as on arrival. Test: "claimed early with its time already past, it follows if_passed" (if_passed `exit` → WAIT_PASSED). A narrow side effect is listed under New Breakage.
- **N3 (only Google bookings skip): ADDRESSED.** `src/lib/automation/executors.ts:130` checks `appointment.source === "google"`. Test: the I2 integration case adds a `source: "jobber"` booking and asserts its insert `trc<c>a<id>`.

### New Breakage in the Fix Diff

- **None Critical or Important.**
- **Runs armed before this change** (wait with no `appointment` key): `kept` is null, so they fall back to `loadAppointment` (`step.ts:437`), the round-1 behaviour. Their next arm stores the id. This is sane, and no deployed runs exist: the branch is not released.
- **The stored id cannot reach another client's appointment.** `loadAppointmentById` goes through `fromClient(db, clientId, …)` (`conditions.ts:280`). That is the run's ScopedDb, or an explicit `client_id` filter on the member client, which is also under RLS. The id comes only from the engine's own `enrollments.wait`.
- **The id is never stale across visits.** I checked that `engine_apply` (20261011050741, l.139 and l.163) sets `wait` to `p_next.wait` or `{}` when it advances, so leaving the node or a later go_to clears it. The matcher's wake merges `r.wait || patch` and keeps `appointment`. `kept` also requires `wait.node === node.id`.
- **I1, I2, M2, M3 stay fixed.**
  - I1: re-read at every visit, re-arm when moved later, closed → exit (now by `closed()`).
  - I2: the closed check and the Google skip are in `executors.ts:129-130`.
  - M2 (`needs.ts`, `load.ts`) and M3 (`calendar.ts` `syncRows`) are untouched by this diff.
- **Minor, from N2 (`step.ts:457`):** `early` means `next_run_at < timeout_at`. A run made due a little before its time (a resume or retry) but claimed after it, with the appointment unchanged (`until == set ≤ now`), now follows `passed()`. With `if_passed: "skip"` or `"exit"`, that skips or exits a reminder whose time just came. Before N2 it went on. This needs a wake just before the time plus claim lag, and only matters for non-default `if_passed` (the default is `continue`, `step.ts:506-513`). Fix: `if (early && until <= ctx.now) return until < set ? passed(ctx, node) : apply(…next…)`.
- **Cosmetic:** a contact-subject run woken by a change to *another* appointment of the same contact re-reads its own appointment and re-arms at the same time, adding one more "waiting" history line. The timing is unaffected.

### Out-of-Scope Observations

- **The implementer's stated limit is real, and it hits the builder's default, not only unusual workflows.** Severity: Important for a ruling (pre-existing since the first commit; not caused by this fix).
  - How runs get their subject: appointment triggers declare `subjects: ["appointment", "contact"]` (catalog.ts `appointmentTrigger`), and the run's subject is the workflow's `settings.subject`. An appointment-subject workflow does get appointment-subject runs (the calendar integration tests use one).
  - Why the default is contact: the definition defaults `subject` to `"contact"` (definition.ts:225). The builder's `fitSubject` (workflow-builder.tsx:34-41) changes the subject only when the current one is not allowed by the triggers, and `contact` is allowed. So a workflow a person builds from "Appointment completed" or "Appointment no-show" runs for the contact unless they change "Who it runs for".
  - What then happens on arrival: the contact branch of `loadAppointment` reads only booked or confirmed visits starting from now on.
    - If the contact has no later booking, an after-visit wait ("2 hours after the appointment → review request") exits NO_APPOINTMENT and nothing is sent.
    - If the contact has a later booking, the wait times itself off that later visit: a message tied to the wrong appointment.
    - The same reading affects "Appointment booked" reminders in a contact workflow when the contact already has an earlier booking.
  - The Task 23 templates use subject `appointment`, so the shipped templates are safe.
  - Suggested fix: when every trigger is an appointment trigger, default "Who it runs for" to Appointment (in `fitSubject`, or when the trigger is added). Alternatively, carry the triggering event's appointment id into the run so a contact run reads that visit. The controller should rule.
- M1, M4, M5 and M7 remain deferred; M6 is recorded only.

### Verdict — **Fix round:** All findings addressed, no new Critical/Important breakage

N1, N2 and N3 are fixed with tests that name them. Legacy runs fall back safely, the stored id is client-scoped and cleared on advance, and I1, I2, M2 and M3 hold. One Minor edge from N2 remains, plus the pre-existing contact-subject default that needs a ruling (above).

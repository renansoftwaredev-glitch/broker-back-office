# Task 74 carries (binding, on top of task-74-brief.md)

Read `task-6-report.md`, `task-7-report.md`, `task-9-report.md`, `task-10-report.md`, `task-14-report.md`, `task-73-report.md` (with fix rounds) for exact names.

1. **Condition wake latency (Task 7 carry):** a condition wake arriving while the run is mid-step can be up to an hour late today. Make a condition wait re-check promptly: when the matcher sees an event relevant to a waiting run's condition, mark it (the existing late/fired merge, never overwrite `wait.fired`/`wait.stop`) so the next claim re-evaluates within a tick; say the worst-case delay in the report and test it.
2. **Same evaluator everywhere:** condition waits use Task 73's `matchesWhen` with the same facts (client zone, EN70 day counts) as branches; `simulateRun` advances its simulated clock through recurring and condition waits and evaluates with that clock (Task 73 I1).
3. **Recurring waits in the workflow's zone:** "every Tuesday at 9:00" uses the workflow's time zone setting (default the client's zone); DST gaps/overlaps handled (a 2:30 that does not exist moves to 3:00; a repeated hour fires once); test both transitions. The zone setting is the one Task 81 will reuse.
4. **Give-up timeouts:** "wait until deal is won, give up after 30 days" — EN18 (timeout_minutes decides on_timeout, else max_days); a timeout path history line in plain words; REASON_TEXT.CONDITION_WAIT.
5. **Exactly once / leases:** waits re-arm through the existing step functions (engine_apply/engine_hold); never a new path that could re-run a send; lock order unchanged.
6. **Builder:** wait kinds labelled in plain words; zone picker accessible; e2e covers adding a recurring wait and a condition wait.
7. Rules: dispatch-common.md; a migration only if needed (`npx supabase migration new <name>`), newest bodies, grants restated; EN13. After any test that runs the matcher, `npm run demo:reset`.

## Rides along (Task 73 re-review, optional notes taken)
8. Add a small pgTAP file guarding EN70 in SQL: a non-UTC client, a date value and a created_at one minute either side of the client's midnight 30 days back, checked for whole-client and one-contact (`p_contact_id`) results of `contacts_in_segment`.
9. `src/lib/automation/definition.ts` ~:130-131: "An if/else needs at least one path" / "at most 10 paths" (Path wording).

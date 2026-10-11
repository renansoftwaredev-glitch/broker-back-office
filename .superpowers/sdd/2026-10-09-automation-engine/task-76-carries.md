# Task 76 carries (binding, on top of task-76-brief.md)

Read `task-4-report.md`, `task-6-report.md`, `task-7-report.md`, `task-9-report.md`, `task-10-report.md`, `task-13-report.md` (with fix rounds).

1. **Text-back guard (EN32b carry):** a run started by "Add to workflow" from a call-triggered run must never lead to a missed-call text-back; the executor's text-back refusal must cover a run that inherits a call origin. Test it (or, if text-back is not built yet, leave a pinned TODO naming EN32b and Task 83).
2. **Add to another workflow:** goes through the existing `run_start` effect with the target workflow's re-entry, runs-per-day and loop guards (EN46, self-trigger rules); EN39 does not apply to manual starts (they start now), but a switched-off target refuses with a plain reason; the target must be in the SAME client; exactly once (a retried step starts one run).
3. **Remove from workflow(s):** through `runs_exit` (newest body); "this workflow / another / all others / all" as GoHighLevel; a removed run that is mid-send is never interrupted unsafely — it follows the exactly-once rules (EN45b/EN46: settle as unknown INTERRUPTED, never re-send); history lines in plain words.
4. **Calculate a value:** money in cents with half-up rounding, no floats; dates via the client's zone (EN70 day rules); divide by zero → a permanent step failure with a plain reason, never NaN/Infinity stored; field type checks (number/money/date only); writes through `field_set` (checkReferences, CR020 guard).
5. **Status-only clients (EN10):** a calculation never writes invoice amounts or pay links into run vars or history for funding/credit-repair clients.
6. **Builder:** the workflow picker lists only the client's workflows; plain words; accessible.
7. Rules: dispatch-common.md; SQL only if needed (new migration, newest bodies, grants restated); EN13; `npm run demo:reset` after tests that run the matcher.

## Rides along (Task 75 re-review optional note)
8. `src/lib/automation/test-run.ts` ~:351 (split case): when `def.settings.subject === "client"`, the test run pushes a failed step with the SPLIT_NEEDS_RECORD words and ends the walk, as the executor does (no "always takes this path" promise).

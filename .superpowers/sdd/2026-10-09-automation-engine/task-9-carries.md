# Task 9 carries (binding, on top of task-9-brief.md)

Read `task-1-report.md` … `task-8-report.md` (with fix rounds) for exact shipped names: definition schema and catalog (Tasks 1–2), tables (3), publish/switch/manual start (4), send gate + redaction (5), events/matcher/schedules (6), step functions `engine_claim` / `engine_apply` / `engine_hold` / `engine_stop` / `engine_begin` / `engine_finish` (7, with EN37/EN38), errors/retry/http/content gate (8).

## Step functions (Task 7 and its fix rounds)
1. **engine_claim in its own short transaction**; each step's begin/finish is its own call. Never hold a claim lock across a provider call.
2. **engine_finish(p_next …):** send `p_next` with a `node_id` key. Without the lease it returns false but still records the step-run and message outcome (EN37) — treat false as "lost the lease: stop working this run", never as "not sent".
3. **engine_hold p_release:** pass `p_release = true` after any refused send other than RATE_LIMIT / CONNECTION_INVALID (those free the step themselves); NEVER after a timeout or an unknown outcome (EN38: a lost outcome must never become a second send).
4. **History lines:** the executor writes its own `branch`, `skipped` and `goal` lines. EN27: it writes `skipped` only for steps it skips itself (if_passed skip etc.), never a second one for a person's Skip.
5. **Transient SQL:** SQLSTATE class 40 and 55P03 from step functions are transient (retry), everything else from them is a permanent step failure with a plain reason.
6. **Funding guards (EF5/EF6/EF19):** CR024/CR033/CR020 raised by a step map to a permanent step failure with a plain reason, never roll back unrelated work.

## Running actions
7. Run actions on `spec.params.parse(node.params)` output, never raw params (zod preprocess).
8. Strict mode on every step (Task 2 publish checks are lenient): UNKNOWN_EVENT for goals[].on / wait.event outside GOAL_EVENTS; goal `then.go_to` targets must exist; `settings.subject` in every trigger's subjects.
9. `renderText` UNKNOWN_PLACEHOLDER is a permanent failure (as MISSING_VALUE).
10. **Message order (Task 8):** `clientCopyProblem` on the AUTHORED text (status-only clients) → `renderText` → `contentCheck` on the rendered text → enforce the 1600-character SMS limit AFTER contentCheck (it can lengthen a first SMS). Send the rendered text held in memory; NEVER send from `messages.body` (redacted copy).
11. **Recipient pinning:** send only to the address `engine_begin` returned / stored (the one the gate checked).
12. `add_stage_checklist` applies F's tier2Lock (`src/lib/actions/checklists.ts:39-48`); `field_set` runs `checkReferences` (`src/lib/actions/opportunities.ts:60`).
13. NO_PHONE: needs REASON_TEXT / CODE_MESSAGES text; handle its email fallback as the brief says.
14. **EN10:** never copy invoice amounts or pay links into run vars or step detail for status-only clients (funding, credit-repair). Anything written to `enrollment_events.detail` passes the Task 5 redaction and the 2000-byte cap.

## Waits and goals
15. **wait.fired merge:** a step's write of `wait` merges with `wait.fired` / `wait.stop` set by the matcher; never overwrite them.
16. **EN18:** an event wait's `timeout_minutes` decides when `on_timeout` fires (else `max_days`).
17. Queued re-entry keeps the queuing event's vars so `{{event.x}}` renders.

## Rules
dispatch-common.md. Lock order contact → workflow → run. Back-dated fixture clients. EN13. Integration tests use `Fixture.owner()` / `Fixture.member(role)` as the brief says.

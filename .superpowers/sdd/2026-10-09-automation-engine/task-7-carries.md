# Task 7 carries (binding, on top of task-7-brief.md)

Read `task-3-report.md` … `task-6-report.md` (with fix rounds) for exact shipped names (tables, `engine_claim`, `engine_match_events`, `engine_fire_schedules`, the send gate, redaction, `is_zone_name`, sync functions).

## From earlier reviews (engine)
1. **Purpose branch (Task 5 review):** `engine_begin` runs the send gate and the `send:` per-contact lock only for customer messages. `purpose = 'internal'` (staff notices) never runs the gate or that lock (EN29 holds customer messages only) and may only go to member recipients. Test: an internal notice is never held.
2. **Recipient pinning (Task 5 review):** send only to the phone/email the gate checked — return it from `engine_begin` or store it on the `messages` row — so a contact edited between the gate and the provider call cannot change who receives it.
3. **Never send from `messages.body`** — it is the redacted copy (Task 5). The send uses the rendered text in memory.
4. **wait.fired merge (Task 6):** when the matcher resumes a leased run it sets `wait.fired` / `wait.stop`; a step's later write of `wait` must merge, never overwrite them.
5. **EN18:** an event wait's `timeout_minutes` decides when `on_timeout` fires (else `max_days`).
6. **Lock order (Task 4):** lock a workflow before its runs, or use SKIP LOCKED; never a run then its workflow.
7. **Funding guards (EF5/EF6/EF19):** an engine step that moves a stage, writes a deal or touches money for a funding client must never roll back unrelated work on CR024/CR033/CR020 — map them to a permanent step failure with a plain reason.
8. **Step detail redaction (Tasks 7, 9, 11, 33):** anything written to `enrollment_events.detail` passes the Task 5 redaction (SSN, card, `/d/` `/p/` tokens) and respects the 2000-byte cap (mask or trim so the masked text still fits).
9. **EN10:** never copy invoice amounts or pay links into run vars or step detail for status-only clients (funding, credit-repair).
10. **engine_claim in its own short transaction** (Task 6): if the executor's design calls claim and steps in one transaction, the claim lock serializes every executor — say how Task 7's functions are meant to be called (Task 10 owns the route).

## Small fixes carried into this task's migration (Task 6 re-review)
11. **N1:** in `engine_match_events` and `engine_fire_schedules` (re-create from the NEWEST bodies, migration 20261010201552): when an event is set aside, KEEP its payload (it is already masked; Task 10 trims after 7 days); re-raise SQLSTATE classes `42`, `XX` and `0A` as well as the transient ones, so a bad migration stalls loudly instead of silently setting aside every event or nulling every schedule. Tests.
12. Enforce `p_limit := least(p_limit, 50)` in both functions (one subtransaction per row; PostgreSQL's 64-subxact cache).
13. Add a `-- ponytail:` note on `engine_claim`'s `limit p_limit * 4` (head-of-line ceiling when one contact has ≥ 4×p_limit due runs; upgrade: pick one run per contact before limiting).
14. **N2:** narrow `src/lib/sync/store.ts:69-70` `insertOpportunity` / `insertTask` TS types to exactly the keys `sync_import_opportunity` / `sync_import_task` copy, so a future field cannot be silently dropped.

## Rules
Follow dispatch-common.md: new migration via `npx supabase migration new` in the worktree; re-create functions from their NEWEST bodies; definers `search_path=''`; explicit grants; back-dated fixture clients; EN13.

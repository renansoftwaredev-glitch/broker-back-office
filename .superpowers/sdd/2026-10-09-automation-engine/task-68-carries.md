# Task 68 carries (binding, on top of task-68-brief.md)

Read `task-7-report.md`, `task-9-report.md`, `task-13-report.md`, `task-14-report.md` (with fix rounds) for the step contract and the builder.

1. **Exactly once (EN37/EN38/EN45/EN45b):** the pick and the owner write happen under the step's lease; a retried step (same step key) must NOT pick a second person or advance the rotation twice. Record the pick with the step run (or make `engine_pick_owner` idempotent per step key) so a crash after the pick and before finish re-uses the same person. Test: a retried step re-uses the first pick and the counter moved once.
2. **Concurrency:** the split stays exact under concurrent runs (row lock on the rotation rows or an advisory lock per (client, rotation_key)); keep the lock order rule (contact → workflow → run) and never hold the lock across a provider call. Test with two sessions or concurrent integration calls.
3. **Reach:** only users who still reach the client (owner/admin of its agency, or staff assigned to it, `client_ids_of`); a removed member is skipped; nobody left → `NO_ASSIGNEE` permanent failure with a plain REASON_TEXT and the default on_fail task.
4. **EN43:** DB errors from `engine_pick_owner` follow EN43 (transient classes ladder, stall classes re-throw, others permanent).
5. **Rotation key:** stable per step (workflow + node id), so editing the people list does not reset others' counts unexpectedly; say what happens when a person is removed from the list (their count stays, they are not picked).
6. **Privacy:** the step card lists team members by display name/email from `getClientTeam` (server-only, B2's batched lookup); never expose other agencies' users.
7. Rules: dispatch-common.md; new migration only via `npx supabase migration new assignment_rotation`; definers `search_path=''`; explicit revokes/grants; EN13. Next.js 16 guides before the step card.

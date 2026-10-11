# Task 77 carries (binding, on top of task-77-brief.md)

Read `task-3-report.md`, `task-4-report.md`, `task-6-report.md`, `task-10-report.md`, `task-73-report.md` and `task-76-report.md` (with fix rounds) for the exact names that shipped.

1. **Lock order (Task 4 carry):** lock a workflow before its runs, or use SKIP LOCKED. Never lock a run and then its workflow. This applies to create, cancel and status.
2. **EN39 and switching off mid-drip:** the matcher skips an event whose `created_at` is older than the workflow's `enabled_at`, and it skips events for a workflow that is off. So turning a workflow off and on again ends a drip's remaining batches. That is the ruling (EN75): turning a workflow off stops its bulk adds, like GoHighLevel.
   - The "Bulk adds" list must say so honestly. It must never show "waiting" forever.
   - `enrollment_job_status` also returns `skipped int`: events processed without starting a run (already in, re-entry, workflow off or switched off, contact deleted). Then started + skipped + pending = total.
   - The list shows "Stopped: the workflow was turned off" when the workflow's `enabled_at` is newer than the job's `created_at`, or the workflow is off, and events are left.
   - Test: switch off and on mid-drip; the remaining batches start nothing; the status adds up.
3. **Last batch within a year (EN76):** refuse when the last batch's `not_before` would be more than 365 days after now. Use a new code `WF006` with the words "The last batch would start more than a year from now. Use bigger batches or a shorter gap." Nothing is written. Test it.
4. **contacts_in_segment:** call the NEWEST engine body (20261011130111_segments_client_day: E1 optional `p_contact_id`, EN70 client-zone day counts). Call it in its 2-argument form for the whole list. A `{ "filter": ... }` selection must resolve with the same rules as a saved list, so preview and create agree with the contact list.
5. **Selection by ids:** ids that are not this client's, or that belong to deleted contacts, are ignored. They are never counted and never started, and the words never reveal that another client's id exists. Deleted contacts are left out of every selection.
   - A contact deleted after the job was created but before its batch must not start a run. Check whether the matcher already refuses that. If it does not, the job's event is processed without a run and counted as skipped. Test it.
6. **Consent counts:** the latest row is the newest `captured_at`, then the highest `id`. A contact with no row at all counts as "not agreed". The send gate stays the only thing that holds a message; the preview only informs.
7. **Exactly once:** each contact gets one event per job (external id `<job>:<contact>` with its unique key). Insert the events in one set-based statement, not a loop. Start is disabled while the request is pending (the codebase's usual `useTransition` pattern), so a double click does not create two jobs.
8. **Throughput:** measure how long the engine tick (`run.ts`, `engine_match_round` with EVENT_BATCH) takes to match 10,000 events released at once, locally, and put the number in the report. If it is longer than about an hour, add a `ponytail:` note naming the ceiling. Do not change the matcher for it.
9. **Time zone:** At a set time is `type="datetime-local"` in the CLIENT's zone. Convert it on the server with the helper the engine already uses (Task 74's DST rules). A time that falls in a DST gap moves forward, the same as Task 74. Never use the browser's zone.
10. **Words and privacy:**
    - The selection never goes in a URL.
    - The audit holds only counts and ids, never names or contact data.
    - `startReason` names the person and the list label. When the person is gone, use the wording describe.ts already uses for a removed member.
    - No AI or tool names in the words.
    - Plain words on every refusal (WF004, WF005, WF006, CR007).
11. **Who can do what:** owners and admins can start and cancel. Staff assigned to the client can preview and see the Bulk adds list, but get no Start or Cancel button. Another agency sees nothing (RLS + pgTAP).
12. **Accessible:** the form has labels, a live region for the preview sentence, and focus kept after a refused Start; Cancel is one click plus one confirmation.
13. **Rules:** follow dispatch-common.md.
    - Create a new migration with `npx supabase migration new` in the worktree.
    - Re-create any function from its NEWEST body, and restate its grants.
    - Definers use `search_path=''`.
    - Use back-dated fixture clients.
    - EN13.
    - Run `npm run demo:reset` after tests that run the matcher.

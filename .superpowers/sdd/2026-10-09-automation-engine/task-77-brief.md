### Task 77: Add contacts to a workflow in bulk: now, at a set time, or in batches

Runs after Task 76 (Amendments B4). GHL adds filtered contacts to a published workflow now, at a set time, or in drip batches, with progress on a bulk-actions page (https://help.gohighlevel.com/support/solutions/articles/155000007595-how-to-add-contacts-in-bulk-to-a-workflow). GHL-PARITY row H9 asks for a preview with the count and how many lack consent before anything starts. The engine spec §2 listed drip batches as out; Renan's instruction of 2026-10-10 brings them in. Adding deals in bulk waits for the deal bulk bar (ROADMAP row 4c).

**Used by:** "send last year's customers the review request now, or 50 a day"; a reactivation workflow started for a saved list; later, the parity bulk bar's "Add to workflow" (Notes for the GHL parity pack).

**Files:**
- Create: `supabase/migrations/<stamp>_enrollment_jobs.sql`, `supabase/tests/enrollment_jobs.test.sql`, `src/components/bulk-add.tsx`, `tests/integration/engine-bulk.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`previewBulkAdd`, `startBulkAdd`, `cancelBulkAdd`), `src/lib/actions/common.ts` (`CODE_MESSAGES` `WF005` "Pick 10,000 contacts or fewer."), `src/lib/automation/describe.ts` (`startReason` reads `job_id`), `src/components/run-log.tsx` ("Bulk adds"), `"src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx"`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `tests/e2e/workflows.spec.ts`, `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`private.automation_events.not_before`, `enrollments.job_id`, `started_by`), Task 4 (the `WF004` rule: on, with a `manual` trigger), Task 6 (manual events name their workflow; only due events are matched; `actor` and `job_id` copied at start), `contacts_in_segment` (2 arguments until parity Task 25), `segments`, `consents` (the latest row: newest `captured_at`, then highest `id`).
- Produces (SQL):
  - `public.enrollment_jobs`: client conventions; `workflow_id` (composite FK cascade), `selection_label text not null check (char_length(selection_label) between 1 and 100)`, `total int not null check (total between 1 and 10000)`, `start_at timestamptz not null`, `batch_size int check (batch_size between 1 and 1000)` [A], `every_minutes int check (every_minutes between 5 and 10080)` [A] (5 minutes to 7 days), `check ((batch_size is null) = (every_minutes is null))`, `cancelled_at timestamptz`, `created_by uuid default auth.uid() references auth.users on delete set null`. Authenticated `select` (policy on `accessible_client_ids()`); no API writes.
  - `public.enrollment_job_preview(p_workflow_id bigint, p_selection jsonb) returns table (total int, already_in int, no_marketing_sms int, no_marketing_email int)` (definer; `require_client_access`, then aal2): the selection is `{ "segment_id": n }` (a saved list of the client), `{ "filter": <segment filter> }` or `{ "ids": [...] }` (contacts of the client); `already_in` = contacts with a live run in this workflow (re-entry skips them); the consent counts are contacts whose latest marketing SMS, or marketing email, row is not `granted`.
  - `public.enrollment_job_create(p_workflow_id bigint, p_selection jsonb, p_selection_label text, p_start_at timestamptz, p_batch_size int, p_every_minutes int) returns bigint` (definer; `require_client_admin`, then aal2): the workflow must be on with a `manual` trigger and subject `contact` (`WF004`); more than 10,000 [A] contacts → `WF005` with nothing written; `p_start_at` null means now and must be within 365 days [A]; the selection is resolved once (a snapshot); one `manual` automation event per contact with payload `{ "match": { "workflow_id": w }, "actor": auth.uid(), "job_id": id }`, source `job:<id>`, external id `<id>:<contact id>`, and `not_before = start_at + ((n - 1) / batch_size) * every_minutes` minutes for the n-th contact (whole batches; all at `start_at` without batches). Audit `workflow.bulk_started` (`{"contacts": n}`).
  - `public.enrollment_job_cancel(p_job_id bigint) returns int` (definer; `require_client_admin`, then aal2): deletes the job's unprocessed events, sets `cancelled_at`, returns how many it removed; runs already started go on. Audit `workflow.bulk_cancelled`.
  - `public.enrollment_job_status(p_job_id bigint) returns table (pending int, started int, next_at timestamptz)` (definer; `require_client_access`, then aal2): unprocessed events, runs with this `job_id`, and the earliest pending `not_before`.
- Produces (TS): `previewBulkAdd`, `startBulkAdd`, `cancelBulkAdd` (zod; the selection never goes in a URL); `startReason` gains "Added in bulk by <name> (<selection label>)".
- Screens: the builder's "Add contacts" (owners and admins; a workflow that cannot be started by hand shows "Add the 'Started from a contact' trigger and turn the workflow on first"). Its form: Who (a saved list, or "Everyone who matches" with contact condition rows); the preview sentence ("312 contacts. 40 are already in this workflow and will be skipped. 25 have not agreed to marketing texts: their texts will not be sent."); When (Now, or At a set time with `type="datetime-local"` in the client's zone); "Spread out" (N contacts every M minutes, hours or days); "Start". The run log page lists "Bulk adds": list name, total, started, waiting, next batch, and "Cancel the rest" (owners and admins).
- **Usability acceptance:** an owner adds a saved list at 50 a day in one form with the preview in front of them; cancelling the rest is one click and one confirmation; nothing starts for a contact before its batch time.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/enrollment_jobs.test.sql (guard block; client A; workflow wm on, subject contact, reentry after_end, triggers manual and contact.created; workflow wx on without a manual trigger;
-- contacts k1–k5, k1 already in a live run of wm, k2 with a marketing SMS grant; saved list seg holding k1–k5; S staff assigned to A, D admin, M2 other agency;
-- fx.sel = '{"segment_id": <seg>}'; pg_temp.match() runs engine_match_events(100) and returns the new run count)
select throws_ok($$select enrollment_job_create((select wm from fx), (select sel from fx), 'Last year', null, null, null)$$, 'CR007', null, 'staff cannot start a bulk add');   -- S
select is((select row(total, already_in, no_marketing_sms)::text from enrollment_job_preview((select wm from fx), (select sel from fx))), '(5,1,4)', 'the preview counts who is already in and who has no marketing text consent');   -- S may preview
select throws_ok($$select enrollment_job_create((select wx from fx), (select sel from fx), 'Last year', null, null, null)$$, 'WF004', null, 'a bulk add needs a workflow that is on with a manual trigger');   -- D
select throws_ok($$select enrollment_job_create((select wm from fx), (select big from fx), 'Everyone', null, null, null)$$, 'WF005', null, 'more than 10,000 contacts is refused with nothing written');   -- big: a filter matching 10,001 seeded contacts
-- D: job j = enrollment_job_create(wm, sel, 'Last year', now(), 2, 60)
select is((select array_agg((extract(epoch from e.not_before - j.start_at) / 60)::int order by e.id) from private.automation_events e, enrollment_jobs j where j.id = (select j from fx) and e.source = 'job:' || j.id), array[0, 0, 60, 60, 120], 'batches of 2 every 60 minutes are released at 0, 60 and 120 minutes');
select is(pg_temp.match(), 1, 'only the first batch is matched now, and a contact already in the workflow is skipped');
select is(enrollment_job_cancel((select j from fx)), 3, 'cancel removes the waiting events');
select is((select count(*) from enrollments where job_id = (select j from fx)), 1::bigint, 'and keeps the run already started');
select is((select action from audit_log order by id desc limit 1), 'workflow.bulk_cancelled', 'cancelling is audited');   -- superuser read
select is((select count(*) from enrollment_jobs), 0::bigint, 'another agency sees no job');   -- M2
```

```ts
// tests/integration/engine-bulk.test.ts
test("a scheduled bulk add starts nothing before its time and every contact after it", ...)
test("a drip of 3 batches starts one batch per interval", ...)
test("the send gate still applies: a contact without consent gets no text and the run goes on", ...)
test("the run log says Added in bulk by the owner, with the list's name", ...)
// tests/e2e/workflows.spec.ts
test("an owner adds a saved list in batches, sees the preview, and cancels the rest", ...)
```

- [ ] **Step 2: Guards:** `enrollment_jobs` → verbs `'SELECT'`, grant: the read-only branch (EF11), fixture rows (and A, B, C in `access.test.sql`), index `(created_by)` (EF28).
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/engine-bulk.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_enrollment_jobs.sql supabase/tests/enrollment_jobs.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/components/bulk-add.tsx src/components/run-log.tsx src/lib/actions/workflows.ts src/lib/actions/common.ts src/lib/automation/describe.ts "src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx" tests/integration/engine-bulk.test.ts tests/e2e/workflows.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): add contacts in bulk now, at a set time or in batches, with a consent preview"`.

---


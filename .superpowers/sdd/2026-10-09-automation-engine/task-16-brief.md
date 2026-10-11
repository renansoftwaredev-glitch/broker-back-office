### Task 16: HQ flag "Workflow failing"

**Files:**
- Create: `supabase/migrations/<stamp>_hq_workflow_problems.sql`
- Modify: `supabase/tests/agency_hq_summary.test.sql`, `supabase/tests/hq_scale.test.sql`, `src/lib/hq/flags.ts`, `src/lib/hq/summary.ts`, `src/components/hq-panels.tsx`, `tests/unit/hq/flags.test.ts`, `tests/unit/hq/summary.test.ts`, `tests/e2e/hq.spec.ts`, `tests/e2e/users.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 3–7.
- Produces:
  - `public.agency_hq_summary()` gains a last column `workflow_problems int`. A new return type, so the migration drops and re-creates the function with the body copied exactly from the newest definition (`20261008200353_agency_hq_summary_bounds.sql` at `1bebacf`; check again when the task runs, EF17), the security settings and grants restated, plus one grouped CTE (no per-client loop): per client, non-test runs `failed`, plus runs `paused` with `SELF_TRIGGER` or `LOOP_NODE_VISITS`, plus `RUNS_PER_DAY` events of the last 24 h, plus connections `invalid` whose provider is in `needs` of an enabled workflow's current version. `WORKFLOW_OFF` pauses and test runs do not count. Index `enrollments_problem_idx on public.enrollments (client_id) where status in ('failed', 'paused')`.
  - `flags.ts`: `FlagInput.workflow_problems: number`; `FlagKey` adds `"workflow_failing"`; `FLAG_LABELS.workflow_failing = "Workflow failing"`, placed after F's `funding_stuck` (order today: `no_leads, overdue_work, sync_failed, funding_stuck, payment_problem, …`, `flags.ts:24`; EF40); it fires when `workflow_problems > 0` (product fact, like "Sync failed"; spec §9). `summary.ts` `HqRow` and `RawHqRow` gain `workflow_problems: number`.
  - `hq-panels.tsx`: the flag's icon `Workflow` (aria-hidden) with the words, and in the HQ table the flag is a link to `/clients/<id>/workflows`.
  - The e2e reuses Task 14's `seedFailedRuns(clientId, workflowId, 1)`; no second helper (EF45).
- **Usability acceptance:** the flag reads "Workflow failing" with an icon and links straight to the client's workflow list, where the banner names the failing workflows.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/hq/flags.test.ts
test("workflow failing fires at one problem, not at zero, and sits after sync failed", () => {
  expect(clientFlags({ ...base, workflow_problems: 0 }, TODAY)).toEqual([]);
  expect(clientFlags({ ...base, workflow_problems: 1, last_sync_status: "failed" }, TODAY)).toEqual(["sync_failed", "workflow_failing"]);
});
// tests/e2e/hq.spec.ts
test("HQ shows Workflow failing for a client with a failed run and links to its workflows", ...)
```

```sql
-- agency_hq_summary.test.sql (plan grows by 4)
select is((select workflow_problems from agency_hq_summary() where name = 'A'), 3, 'failed runs, guard pauses and invalid needed connections count');
select is((select workflow_problems from agency_hq_summary() where name = 'B'), 0, 'runs paused because the workflow is off and test runs do not count');
select is((select workflow_problems from agency_hq_summary() where name = 'T'), 1, 'a RUNS_PER_DAY refusal in the last 24 hours counts');
select is((select count(*) from agency_hq_summary() where workflow_problems is null), 0::bigint, 'a client with no runs has 0, not null');
-- hq_scale.test.sql (plan grows by 1; each client gets 200 runs, 5 failed)
select doesnt_match(pg_temp.hq_plan(), 'Seq Scan on enrollments', 'the problem count reads the partial run index');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/hq` and `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same plus `npx playwright test tests/e2e/hq.spec.ts`, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS, and `100 clients summarize in under a second` still passes.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_hq_workflow_problems.sql supabase/tests/agency_hq_summary.test.sql supabase/tests/hq_scale.test.sql src/lib/hq/flags.ts src/lib/hq/summary.ts src/components/hq-panels.tsx tests/unit/hq/flags.test.ts tests/unit/hq/summary.test.ts tests/e2e/hq.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(hq): Workflow failing flag from failed runs, guard pauses and invalid connections"`.

---


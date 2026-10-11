### Task 68: Round-robin and weighted assignment (GHL E15)

Runs after Task 67. GHL (E15): an "Assign to User" action gives one user, round robin, an equal or weighted split (for example 5:2), and "only unassigned contacts" (HC 155000003300; V). Trifecta does the same, never picks someone who cannot reach the client, and keeps the split exact under concurrent ticks. Assigning to a team waits for teams (#1e, row O8).

**Used by:** action "Assign an owner" (`assign_owner`) in any workflow, such as a speed-to-lead variant that shares new leads among the team.

**Files:**
- Create: `supabase/migrations/<stamp>_assignment_rotation.sql`, `supabase/tests/assignment_rotation.test.sql`, `tests/integration/engine-assign.test.ts`
- Modify: `src/lib/automation/registry.ts` (`ParamField.input` gains `"users_weighted"`), `src/lib/automation/catalog.ts` (`assign_owner` params), `src/lib/automation/effects.ts`, `src/lib/automation/step.ts`, `src/lib/automation/describe.ts` (`REASON_TEXT.NO_ASSIGNEE`), `src/components/step-card.tsx`, `tests/unit/automation/definition.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `engine_apply` effect `owner_assign` (Task 7); `getClientTeam` (Team & roles); `client_assignments`.
- Produces:
  - `assign_owner` params: `{ mode: "user"; user_id: string } | { mode: "rotate"; users: { user_id: string; weight: number /* integer 1–100 */ }[] /* 2–20, unique ids */; only_unassigned: boolean /* default true */ }`. The Task 1 shape `{ user_id }` is read as `mode: "user"` (zod preprocess), so older drafts stay valid.
  - SQL `private.assignment_rotations (client_id bigint not null references public.clients (id) on delete cascade, rotation_key text not null, user_id uuid not null, assigned int not null default 0, created_at, updated_at, primary key (client_id, rotation_key, user_id))`: in `private`, no API grants.
  - `public.engine_pick_owner(p_client_id bigint, p_rotation_key text, p_users uuid[], p_weights int[]) returns uuid` (service role; revoke from `public, anon, authenticated`): keeps only users who still reach the client (owner or admin of its agency, or staff with a `client_assignments` row: `p_client_id in (select private.client_ids_of(u))`, EF6); inserts their missing rows `on conflict do nothing`, locks them `for update`; picks the smallest `(assigned + 1)::numeric / weight`, ties by array order; adds 1 to its `assigned`; null when nobody is left. `rotation_key` = `<workflow id>:<node id>`. ponytail: counters only grow; add a "start the split again" button if teams change often.
  - Executor (`step.ts`, `effects.ts`): `rotate` → when `only_unassigned` and the record already has an owner, `engine_apply none` with event detail `{"skipped": "has_owner"}`; else `engine_pick_owner` → null → permanent failure `NO_ASSIGNEE` (default `on_fail` task "Nobody to assign: check the people in this step"); else `engine_apply owner_assign`. A pick whose apply is lost leaves one counter a step ahead: the split drifts by one and the step key still stops a second assignment. `REASON_TEXT.NO_ASSIGNEE` = "nobody in the step can take this contact".
  - Step card, input `users_weighted`: one row per person from `getClientTeam(clientId)`, a checkbox and a number field "Share" (default 1, so ticking names gives an equal split), and the checkbox "Only people with no owner yet" (ticked).
- **Usability acceptance:** setting a 2:1 split is ticking two names and typing 2 beside one of them, on the step card itself; the safe defaults are an equal split and "only people with no owner yet"; nothing on the card uses a code.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/assignment_rotation.test.sql (guard block; client A; owner M, admin D, staff S assigned to A, staff S0 not assigned; pg_temp.picks(n, users, weights) calls engine_pick_owner n times as service_role with a fresh rotation key and returns the count per user as text, sorted; pg_temp.picks_in_order returns the picked ids in order)
select is(pg_temp.picks(7, array[M, D], array[5, 2]), 'D:2,M:5', 'weights 5:2 give 5 and 2 over 7 picks');
select is(pg_temp.picks_in_order(4, array[M, S], array[1, 1]), array[M, S, M, S], 'an equal split alternates');
select is(engine_pick_owner((select a from fx), 'w:n2', array[S0], array[1]), null, 'a member who cannot reach the client is never picked');
select ok(not has_function_privilege('authenticated', 'public.engine_pick_owner(bigint,text,uuid[],integer[])', 'execute'), 'only the service role picks');
```

```ts
// tests/unit/automation/definition.test.ts
test("an older assign_owner { user_id } still parses as mode user", ...)
test("rotate needs 2–20 people with whole-number shares from 1 to 100", ...)
// tests/integration/engine-assign.test.ts
test("only unassigned skips a contact that already has an owner", ...)
test("two ticks at once give 10 leads 5 and 5 to two people", ...)      // Promise.all([tick(), tick()])
test("nobody left to assign makes the on_fail task", ...)                // the only person in the step is unassigned from the client
// tests/e2e/workflows.spec.ts
test("an owner sets a 2:1 split in the step card and the draft saves itself", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/definition.test.ts`, `npm run test:int -- tests/integration/engine-assign.test.ts`, `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_assignment_rotation.sql supabase/tests/assignment_rotation.test.sql tests/integration/engine-assign.test.ts src/lib/automation/registry.ts src/lib/automation/catalog.ts src/lib/automation/effects.ts src/lib/automation/step.ts src/lib/automation/describe.ts src/components/step-card.tsx tests/unit/automation/definition.test.ts tests/e2e/workflows.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(engine): round-robin and weighted owner assignment, only unassigned by default"`.

---


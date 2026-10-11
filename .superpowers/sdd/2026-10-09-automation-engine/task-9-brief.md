### Task 9: The executor: `runEngine`, internal and control steps, waits and goals

**Files:**
- Create: `src/lib/automation/run.ts`, `src/lib/automation/step.ts`, `src/lib/automation/executors.ts`, `src/lib/automation/effects.ts`, `tests/integration/engine.test.ts`, `tests/integration/engine-fixture.ts`
- Modify: `tests/integration/db.ts` (add `Fixture.owner()` and `Fixture.member(role)`: a member with a TOTP factor and an aal2 session, made the way `member()` in `tests/integration/vault.test.ts` makes one, moved into `db.ts` so vitest never imports the e2e `users.ts`; EF38)

**Interfaces:**
- Consumes: Tasks 1, 2, 5–8; `scopedDb`; `checklistTasks`, `checklistOf`; `failureCode` pattern of `src/lib/sync/worker.ts`.
- Produces:
  - `run.ts` (`import "server-only"` is not used: the route and the integration tests import it):
    - `ENGINE_BUDGET_MS = 35_000`, `KICK_BUDGET_MS = 8_000`, `CLAIM_BATCH = 25`, `EVENT_BATCH = 100` (R46 budget; spec §4.2).
    - `type Providers = { email?: EmailSender; sms?: SmsSender; payments?: PaymentRegistry; calendar?: CalendarProvider; esign?: EsignProvider }` (each interface is defined by the task that first needs it; absent → `CONNECTION_MISSING`).
    - `type EngineDeps = { admin: SupabaseClient<Database>; now?: () => number; random?: () => number; budgetMs?: number; providers?: Providers; post?: SafePost; log?: Pick<Console, "error"> }`.
    - `runEngine(deps: EngineDeps): Promise<{ events: number; started: number; steps: number }>`: until the budget is used: (1) `engine_match_events(EVENT_BATCH)`, (2) `engine_fire_schedules(10)`, (3) due polls (`engine_claim_polls`, Task 20; skipped until then), (4) `engine_claim(CLAIM_BATCH)`, then `runStep` for each claimed run, one `scopedDb(admin, run.client_id)` per run. Stops when a round claims nothing.
  - `step.ts`: `runStep(ctx: StepContext): Promise<void>` with `type StepContext = { db: ScopedDb; run: Tables<"enrollments">; def: WorkflowDefinition; now: number; random: () => number; demo: boolean; statusOnly: boolean; providers: Providers; post: SafePost; log: Pick<Console, "error"> }` (`statusOnly` = `isStatusOnly(clients.pack_key)`, read once per client per tick; text steps pass it to `contentCheck` as `clientCopy`, and every send passes `node.content_class` to `engine_begin`). Order:
    1. `parseDefinition(version.definition, "strict")` fails → `engine_stop failed INVALID_DEFINITION` (fail closed; versions are cached per tick).
    2. `wait.stop` (`REPLIED`) → `engine_stop exited`. `wait.skip` → `engine_apply none` to `nextNodeId`, event `skipped`. `wait.fired` that is a goal → the goal's `then` (exit, or go to its node: `engine_apply none` with `p_next.node_id`).
    3. `settings.pause_on_closed_days` and `engine_closed_until` returns a time → `engine_hold` `CLOSED_DAY`.
    4. By node type: **wait** (duration → `next_run_at = now + minutes`; until → `at`; record → `engine_stop failed NOT_BUILT` until Task 22 (`appointment.starts_at`) and Task 24 (`invoice.due_on`) add their readers here (the tables do not exist yet; EF18), then the record's date plus offset, read from the run's appointment or invoice; past → `if_passed`; beyond `max_days` → `exited` `WAIT_MAX`; event → `wait = { event, timeout_at }`, resumed by the event, else at `timeout_at` the `on_timeout` path), **if_else** (first branch whose `when` passes `engine_contact_matches`, else the else list; event `branch` with the branch index; Task 73 replaces this with `matchesWhen` over the run's record facts, Task 74 adds recurring and condition waits, Task 75 the split node), **go_to** (`goto_counts[id] < max` → target, else next; count passed in `p_next.goto`), **exit** (`engine_stop exited`), **approval** (Task 32; until then `engine_stop failed NOT_BUILT`), **action**: `internal` delivery → `engine_apply` with the spec's effect (built by `effects.ts`: `buildEffect(kind, params, record, now): Effect`, e.g. `create_task` `due_in_hours` → `due_at`, `add_stage_checklist` → `checklistTasks` rows); external → `executorFor(kind)`, wrapped by the lost-outcome table and the classes:
       - `engine_begin` → `existing: started` → `at_most_once`: `engine_finish unknown` (never re-sent); `same_id_resend` and `idempotent_key`: call again with the same key; `existing` done/failed/unknown → advance.
       - not `go` → gate decision: `hold` → `engine_hold` (a second `GATE_ERROR` 15 min later → block); `block` → fallback: `email` when the node has `email_fallback` params and the email passes its own gate, else the node's `on_fail` (default `task` "Text not sent: no SMS consent. Contact them another way." with the reason in words; `OPTED_OUT` → `continue`).
       - Text steps: for a status-only client, `clientCopyProblem(<the step's own text>)` first, before any placeholder is filled (`CLIENT_COPY_CLAIM` → task; EF7); then `renderText` (`MISSING_VALUE` → permanent failure `MISSING_VALUE <key>`), then `contentCheck` on the rendered text (block → task).
       - Provider errors by `classify`: permanent → `on_fail`; auth → connection `invalid` (+ `last_error_code`), `engine_hold CONNECTION_INVALID` for up to 72 h, then `failed`; rate_limit → `engine_hold` until `retryAfterMs`, attempt unchanged; transient → `retryDelayMs` → hold with attempt + 1, or `failed` (dead letter) when null; unknown → `engine_finish unknown` and advance.
       - A database refusal from `engine_apply` (`23503`, `23514`, `EN001`, `CR020`, `CR021`, `CR024`, `CR033`; Task 7) → permanent failure with that code, logged as `{ code, ids }`, and `on_fail` applies; `REASON_TEXT` (Task 14) gains `CR024` "funding deals are closed with Mark funded", `CR020` "the text held a sensitive number", `CR021` and `CR033` "these funding figures are locked", `EN001` "that person does not work on this client" (EF6).
    5. `on_fail`: `stop` → `failed`; `continue` → next node; `task` → `engine_apply task_create` then next; `path` → its first node.
  - `executors.ts` (`import "server-only"`): `type Executor = (ctx: StepContext, node: ActionNode, key: string) => Promise<{ status: "done"; providerRef?: string; vars?: Record<string, string> }>` (throws `ProviderError` on failure); `EXECUTORS: Record<string, Executor>` (one line per connector task); `executorFor(kind): Executor | undefined`. `key` = `` `${run.id}:${node.id}:${run.visit_no}` `` (the step key).
  - `tests/integration/engine-fixture.ts`: `publishWorkflow(fx, client, def: WorkflowDefinition, opts?: { enabled?: boolean }): Promise<{ workflowId: number; versionId: number }>` (service role inserts the workflow and version 1), `tick(deps?)` = `runEngine({ admin, ...deps })`, `fakeEmail()` returning `{ sender: EmailSender; sent: { to: string; subject: string }[] }` (the `EmailSender` interface is declared here as `{ send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string> }): Promise<{ providerId: string }> }`, Task 21 moves it to `src/lib/connectors/email.ts` unchanged).

- [ ] **Step 1: Write the failing integration tests** `tests/integration/engine.test.ts` (Fixture client with contacts; workflows published through `publishWorkflow`; time moved with `now`).

```ts
test("a contact-created workflow tags the contact and completes", async () => { ... expect(contact.tags).toContain("new_lead"); expect(run.status).toBe("completed"); });
test("two ticks at once run each step once", async () => {
  // 20 contacts, workflow: add_tag → create_task
  await Promise.all([tick(), tick()]);
  expect(await count("step_runs", { status: "done" })).toBe(40);
  expect(await count("tasks", { title: "Call them" })).toBe(20);
});
test("a crash between send and record leaves unknown and no resend", async () => {
  // fakeEmail; after the first tick, the test sets the step run back to 'started' and expires the lease (a crash after the provider call)
  expect(email.sent).toHaveLength(1);
  expect(message.status).toBe("unknown");
  expect(run.node_id).toBe("n_after1"); // the run continued
});
test("the retry ladder ends in a dead letter, and a retry resumes it", async () => {
  // a webhook step whose post always answers 503; now advances past each hold
  expect(run.status).toBe("failed"); expect(run.error_code).toBe("WEBHOOK_HTTP_503"); expect(holds).toHaveLength(6);
  await owner.rpc("enrollment_retry", { p_ids: [run.id] });   // Fixture.owner(), aal2
  post.answer = 200; await tick();
  expect(run.status).toBe("completed");
});
test("a tag workflow that feeds itself pauses with a notice and stays on", async () => {
  // trigger tag_added 'vip', steps: remove_tag 'vip' → add_tag 'vip'
  expect(run.status + ":" + run.error_code).toBe("paused:SELF_TRIGGER");
  expect(workflow.enabled).toBe(true);
  expect(await count("enrollments", { workflow_id })).toBe(1);
});
test("version pinning: a run on v1 finishes on v1 after v2 is published", ...)
test("moving runs to v2 continues at the same node id", ...)
test("an invalid connection holds steps; reconnecting resumes them", async () => {
  // fakeEmail throws ProviderError 401 → connections.status 'invalid', run held CONNECTION_INVALID; engine_connection_restored → sent
});
test("a closed-day hold, then the send", ...)  // closed day today; hold until local midnight; now moves → sent once
test("a wait for an event times out into its timeout path; the event pulls it forward instead", ...)
test("go_to past its max takes the next node", ...)   // go_to max 2 → the target runs twice, then the node after the go_to; goto_counts {"n_goto01": 2}
test("a workflow switched off pauses its runs; switched on, they continue", ...)
test("a client paused mid-run resumes at the same node", ...)   // paused_reason set while the run waits at n_wait01; ticks run nothing; cleared → the run goes on from n_wait01's next node, visit_no unchanged by the pause
test("a step with a missing placeholder fails permanently into its on_fail task", ...) // MISSING_VALUE business.booking_link → task, no send
test("a refused effect fails into on_fail with its code", ...)   // a stage move to won on a funding pipeline → CR024 → the on_fail task (EF6)
test("a contact named Claude still gets a funding status message", ...)   // status-only client; the step's own text is clean, the rendered text holds "Claude" → sent (EF7)
test("no log line carries the token, the phone or a body", async () => {
  // fakeEmail throws an Error whose message quotes "+12125550123" and "sk_test_secret"; deps.log is a spy
  for (const call of log.error.mock.calls) expect(JSON.stringify(call)).not.toMatch(/\+1212|sk_test_secret|Hi Ana/);
});
```

- [ ] **Step 2: Run** `npm run test:int -- tests/integration/engine.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run test:int && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/run.ts src/lib/automation/step.ts src/lib/automation/executors.ts src/lib/automation/effects.ts tests/integration/engine.test.ts tests/integration/engine-fixture.ts tests/integration/db.ts`, then `git commit -m "feat(engine): runEngine with idempotent internal steps, waits, goals, loop guards and the retry ladder"`.

---


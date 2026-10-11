### Task 14: Test run, execution log, bulk actions and the contact's Automations

**Files:**
- Create: `src/lib/automation/describe.ts`, `src/lib/automation/test-run.ts`, `src/components/test-run.tsx`, `src/components/run-log.tsx`, `src/components/contact-automations.tsx`, `src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx`, `supabase/migrations/<stamp>_workflow_test_log.sql`, `tests/unit/automation/describe.test.ts`, `tests/unit/automation/test-run.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`runWorkflowTest`, `retryRuns`, `skipRuns`, `removeRuns`, `startManualRun`), `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx` (an "Automations" section), `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 2, 4, 5 (`send_gate_preview`), 6 (`engine_contact_matches` semantics through `contacts_in_segment`), 13; `search_contacts` (ruling 48).
- Produces:
  - `describe.ts`: `REASON_TEXT: Record<string, string>` for every reason code of Tasks 5–9 (for example `QUIET_HOURS` "quiet hours", `NO_CONSENT` "no consent for this message", `OPTED_OUT` "they opted out", `A2P_NOT_APPROVED` "texts wait for A2P approval", `CLOSED_DAY` "the business is closed that day", `CAP_MARKETING` "the daily limit of marketing texts", `ZONE_NEEDED` "their time zone is unknown", `SELF_TRIGGER` "the workflow started itself again", `LOOP_NODE_VISITS` "the run reached 500 steps", `RUNS_PER_DAY` "10 runs for this contact in 24 hours", `WORKFLOW_OFF` "the workflow is off", `MISSING_VALUE` "a value in the message is empty", `CONNECTION_INVALID` "the connection needs to be renewed", `CONNECTION_MISSING` "nothing is connected to send this"); `describeEvent(e: { kind: string; reason_code: string | null; detail: Record<string, unknown>; node_id: string | null; created_at: string; test: boolean }, ctx: { stepLabel(nodeId: string): string; zone: string | null }): string`. Examples (spec §9): "Held: quiet hours, sends 9:00 AM Tue (contact's zone America/Chicago)", "Blocked: no SMS consent → task created", "Sent: email «Thanks for your request»" (step label, not the body), "Not sure it was sent: the provider did not answer. It will not be sent again.", "Demo: not sent". Names are joined at render time, never stored. `startReason(run: { trigger_id: string | null; started_by: string | null; test: boolean }, def: WorkflowDefinition, memberName: (userId: string) => string): string`: "Started when: <the trigger's describe>", "Started by hand by <name>", "Test run" (Task 77 adds "Added in bulk by <name> (<list>)").
  - `test-run.ts`: `simulateRun(def: WorkflowDefinition, lookups: { matches(filter: SegmentFilter): Promise<boolean>; gate(channel: "sms" | "email", purpose: string, sendAnyway: boolean, contentClass: ContentClass | null): Promise<GateDecision>; closedUntil(at: Date): Promise<Date | null>; context: PlaceholderContext; zone: string; now: Date }): Promise<TestStep[]>` with `type TestStep = { nodeId: string; kind: TestStepKind; text: string; rendered?: { subject?: string; body: string } }` (Task 73 replaces `matches` with `facts: ConditionFacts`). It walks the tree like the executor, evaluates branches and gates, renders every message with real data, fast-forwards waits ("Would wait until Tue 9:00 AM America/Chicago") and goes down the timeout path of an event wait ("No reply in the test: goes on after 15 minutes"). It applies and sends nothing.
  - SQL `public.workflow_test_log(p_workflow_id bigint, p_contact_id bigint, p_steps jsonb) returns bigint`: definer, any member with access and aal2; inserts a `test = true` run (`completed`) and one event per step (`kind`, `reason_code`, `node_id`, `test = true`), the normal log format (spec §9).
  - Actions: `runWorkflowTest(input: { id: number; contact_id: number }): Promise<ActionResult<{ steps: TestStep[] }>>` (members; the draft, strict-parsed; gates through `send_gate_preview`; logs through `workflow_test_log`); `retryRuns`, `skipRuns`, `removeRuns` (`{ ids: number[] }` → `{ count }`, owners and admins); `startManualRun(input: { workflow_id: number; contact_id: number })`; `findContactRuns(input: { workflow_id: number; q: string }): Promise<ActionResult<{ runs: { id: number; contact_name: string; status: string; node_id: string | null; started_at: string }[] }>>` (members; `search_contacts`, then that workflow's runs for the matches; the term never enters a URL).
  - Test run panel on the builder: a contact search box (client-side, calling `search_contacts` through a server action; the term never enters a URL), a result list to pick from, "Run test", then the steps in plain words with each rendered message shown in a quoted block, and the note "Nothing was sent or changed."
  - Run log page `/clients/[clientId]/workflows/[workflowId]/runs`: filters as `searchParams` (`status`, `version`, `from`, `to`, `size` 25, 50 or 100: no contact data), table in a scrolling card: a checkbox, Contact (name joined at render), Status (words), Why it started (`startReason`), Step now, Next step at (`next_run_at` of an active run in the client's zone, else "—"), Last update, Started. A row opens its timeline (`describeEvent`). For owners and admins: "Select all on this page", then "Retry", "Skip this step", "Remove", each with one confirmation stating the count. Test runs carry the badge "Test". "Find a contact's runs" is a search box posting to `findContactRuns` (results below the box). A "Steps" view (`?view=steps`) lists one row per step result from `enrollment_events` (`step_done`, `step_failed`, `step_unknown`, `held`, `blocked`, `skipped`): Step (label), Result (`describeEvent`), When, Contact; filters `step` (a node id) and `result` (`done`, `failed`, `unknown`, `held`, `blocked`, `skipped`) as `searchParams`. Under the tables: "History is kept for 13 months." (Task 10).
  - Contact page "Automations" section: the contact's runs (workflow name, status in words, step now, link to the run) and "Start a workflow" (enabled `manual` workflows; members).
- **Usability acceptance:** pick a contact by typing part of the name and press "Run test": every step shows in plain words on one screen, with "Nothing was sent or changed."; an owner retries every failed run of a workflow in 3 clicks (Failed filter, Select all, Retry) plus the confirmation.

- [ ] **Step 1: Write the failing tests.**

```ts
// describe.test.ts
test("every reason code has a sentence with no codes in it", () => { for (const [code, text] of Object.entries(REASON_TEXT)) expect(text).not.toMatch(/[A-Z_]{3,}/); });
test("startReason names the trigger, the person who started it by hand, or a test run", ...)
test("a quiet-hours hold names the time and the contact's zone", () =>
  expect(describeEvent({ kind: "held", reason_code: "QUIET_HOURS", detail: { until: "2026-10-13T14:00:00Z", zone: "America/Chicago" }, node_id: "n_sms001", created_at: "…", test: false }, ctx)).toBe("Held: quiet hours, sends 9:00 AM Tue (contact's zone America/Chicago)"));
test("a block with a task fallback says so", ...); test("an unknown send says it will not be sent again", ...); test("a demo send says Demo: not sent", ...)
// test-run.test.ts
test("a branch is chosen from the contact's data and the other is skipped", ...)
test("messages render with real data; a missing value is shown as the step's failure", ...)
test("a closed gate shows the hold and the next open time", ...)
test("an event wait fast-forwards down its timeout path", ...)
test("nothing is applied: lookups are the only calls", ...)
// tests/e2e/workflows.spec.ts (added)
test("edit, publish, then a test run shows the log and sends nothing", ...)   // spec §13
test("bulk retry of failed runs", ...)                                         // seedFailedRuns(clientId, workflowId, 3) → Failed filter → Select all → Retry → "3 runs will try again"
test("the contact page shows its automations", ...)
test("the run log URL carries filters only, no contact data", ...)            // expect(page.url()).toMatch(/\/runs\?status=failed$/)
test("the run log says why each run started and when its next step runs", ...)   // "Started when: Tag added: vip", "Started by hand by <owner name>"
test("finding a contact's runs keeps the name out of the URL", ...)           // type "Wendy" → her run listed; page.url() has no "Wendy"
test("the steps view filters by step and result with the filters in the URL only", ...)   // ?view=steps&step=n_mail01&result=held
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces (`seedFailedRuns(clientId, workflowId, n)` in `tests/e2e/users.ts`, service role; Task 16 reuses it, EF45).
- [ ] **Step 4: Run** the same, then `npx supabase db reset && npm run seed:packs && npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/describe.ts src/lib/automation/test-run.ts src/components/test-run.tsx src/components/run-log.tsx src/components/contact-automations.tsx "src/app/(app)/clients/[clientId]/workflows/[workflowId]/runs/page.tsx" "src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx" src/lib/actions/workflows.ts supabase/migrations/*_workflow_test_log.sql tests/unit/automation/describe.test.ts tests/unit/automation/test-run.test.ts tests/e2e/workflows.spec.ts tests/e2e/users.ts src/lib/database.types.ts`, then `git commit -m "feat(workflows): exact test run, plain-words run log, bulk retry, skip and remove"`.

---


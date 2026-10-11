### Task 73: Branch conditions on deals, appointments and invoices, in AND/OR sets, and the trigger that started the run

Runs after Task 68 (Amendments B2). GHL's If/Else holds named branches of field, operator and value rows joined by AND or OR in groups, plus a fixed "none" branch, and "workflow trigger is / is not" is a condition, so one workflow can branch on what started it (https://help.gohighlevel.com/support/solutions/articles/155000002471-workflow-action-if-else ; seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "If/else"). Trifecta does the same over contact, deal and run fields here, and over appointment, invoice and score fields from Tasks 22, 24 and 71. Conditions read back as one sentence, and a dropdown field is compared by the words the owner sees (GHL needs option ids there, same HC page).

**Used by:** every if/else step; the condition wait (Task 74); paths such as "deal value is at least $5,000" or "started by the web form".

**Files:**
- Create: `src/lib/automation/conditions.ts`, `tests/unit/automation/conditions.test.ts`, `tests/integration/engine-branches.test.ts`
- Modify: `src/lib/automation/definition.ts` (`if_else.when`), `src/lib/automation/publish-check.ts`, `src/lib/automation/step.ts`, `src/lib/automation/test-run.ts`, `src/lib/actions/workflows.ts` (`runWorkflowTest` builds the facts), `src/components/step-card.tsx` (the condition editor), `tests/unit/automation/definition.test.ts`, `tests/unit/automation/publish-check.test.ts`, `tests/unit/automation/test-run.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`WorkflowDefinition`, `WorkflowTrigger.id`, `SubjectType`), Task 3 (`enrollments.trigger_id`), Task 9 (`StepContext`; `engine_apply none` with event `branch`), Task 14 (`simulateRun`), `segmentFilterSchema`'s operator rules, `contacts_in_segment` (the agreement test only), ruling 26 (an empty string is missing).
- Produces (`conditions.ts`, no server imports except `loadFacts`, which takes the client it is given):
  - `type ConditionOp = "eq" | "neq" | "contains" | "gte" | "lte" | "older_than_days" | "newer_than_days" | "is_empty" | "not_empty"` (the segment operators).
  - `type ConditionField = { key: string; label: string; record: "contact" | "deal" | "appointment" | "invoice" | "run"; type: "text" | "number" | "money" | "date" | "tags" | "choice"; options?: string[] }`; `CONDITION_FIELDS: ConditionField[]`, here: `contact.email`, `contact.phone`, `contact.source` (text), `contact.tags` (tags), `contact.created_at` (date); `deal.pipeline_key`, `deal.stage_key` (choice, from the client's pipelines), `deal.stage_kind` (choice `open`, `won`, `lost`), `deal.status` (choice), `deal.value_cents` (money), `deal.created_at` (date); `run.trigger` (choice: the workflow's trigger ids, shown by their `describe`). Custom fields are `contact.custom.<key>` and `deal.custom.<key>`, typed from `field_definitions`. Tasks 22, 24 and 71 append theirs.
  - `type Condition = { field: string; op: ConditionOp; value?: string | number | boolean }`; `type BranchWhen = { any: { all: Condition[] }[] }`; `BRANCH_LIMITS = { sets: 10, conditions: 20 }` [A] (the values parity filter v2 will use, parity plan Task 25; filters v2 is not built, so they are defined here, EF39).
  - `branchWhenSchema` (zod): 1–10 sets, 0–20 conditions per set (an empty set always matches), the operator and value rules of `segmentFilterSchema` (`contains` only on tags; day operators need a whole number above 0). A v1 `{ all: SegmentCondition[] }` is preprocessed to `{ any: [{ all: <the same rows, each field prefixed "contact."> }] }`, so drafts and pack filters written before this task stay valid.
  - `type ConditionFacts = { now: number; contact: Record<string, unknown> | null; deal: Record<string, unknown> | null; appointment: Record<string, unknown> | null; invoice: Record<string, unknown> | null; run: { trigger: string | null } }`.
  - `matchesWhen(when: BranchWhen, facts: ConditionFacts): boolean`: true when any set has every condition true. Ruling 26: null, an empty or blank string and an empty array are missing, and only `is_empty` matches them; a record the run does not have makes every condition on it false except `is_empty`. Money values are cents; dates compare as instants; `older_than_days` and `newer_than_days` count from `facts.now`.
  - `loadFacts(db: ScopedDb | SupabaseClient<Database>, run: { client_id: number; contact_id: number | null; subject_type: SubjectType; subject_id: number; trigger_id: string | null }, now: number): Promise<ConditionFacts>`: the contact; the deal = the run's subject deal, else the contact's most recently updated open deal [A], with `pipeline_key`, `stage_key` and `stage_kind` joined by key; `run.trigger = trigger_id`. Tasks 22, 24 and 71 add the appointment, the invoice and the score.
  - `describeWhen(when: BranchWhen, label: (field: string) => string): string`: sets joined by ", or ", conditions by " and ", e.g. "Deal value is at least $5,000.00, or tags include vip".
- `definition.ts`: `if_else.branches[].when: BranchWhen`.
- Publish checks (Task 2 table): `UNKNOWN_FIELD` "This condition uses a field that does not exist." (a field neither in `CONDITION_FIELDS` nor `contact.custom.<key>` or `deal.custom.<key>`); `UNKNOWN_TRIGGER` "This condition names a trigger this workflow no longer has." (a `run.trigger` value not among `def.triggers[].id`).
- Executor (`step.ts`): `if_else` loads the facts once per visit and takes the first branch whose `when` passes `matchesWhen`, else the else list; event `branch` with `{ index }` (`-1` for the else list).
- Test run: `simulateRun`'s `lookups.matches` becomes `lookups.facts: ConditionFacts`, built by `runWorkflowTest` with the member's RLS client, so a test reads only what that member may read; a test run has no trigger, so `run.trigger` is null and the step says "No trigger in a test run".
- Step card, under each branch: its label; rows of field (a native `<select>` with an `<optgroup>` per record: Contact, Deal, Appointment, Invoice, This run), operator in words ("is", "is not", "includes", "is at least", "is at most", "more than N days ago", "within the last N days", "is empty", "is not empty"), and a value input by type (money in dollars, dates as `type="date"`, choices as a select of the words the owner sees); "And" between rows; "Add a condition"; "Or match this set instead" adds a set; "Add a path" (to 10); the summary line under the card is `describeWhen`.
- **Usability acceptance:** an owner builds "deal value is at least $5,000, or tags include vip" with selects and one number, and the card reads it back as that sentence; nothing shows a field key or an operator code.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/conditions.test.ts — facts(over?) builds a contact with tags ["vip"], a deal at sales/won worth 500000 cents, run.trigger "t_form01"
test("sets are OR and conditions inside a set are AND", ...)
test("a v1 contact filter parses as one set of contact fields", () =>
  expect(branchWhenSchema.parse({ all: [{ field: "tags", op: "contains", value: "vip" }] })).toEqual({ any: [{ all: [{ field: "contact.tags", op: "contains", value: "vip" }] }] }));
test("deal value at least $5,000 matches 500000 cents and not 499999", () => {
  const when = { any: [{ all: [{ field: "deal.value_cents", op: "gte" as const, value: 500000 }] }] };
  expect(matchesWhen(when, facts())).toBe(true);
  expect(matchesWhen(when, facts({ deal: { value_cents: 499999 } }))).toBe(false);
});
test("an empty or blank string is missing: only is_empty matches it (ruling 26)", ...)
test("a condition on a deal the run does not have is false, and is_empty is true", ...)
test("run.trigger matches the trigger that started the run", ...)
test("11 sets or 21 conditions in a set are refused", ...)
test("describeWhen reads the conditions as one sentence with no codes", () =>
  expect(describeWhen(bigDealOrVip, label)).toBe("Deal value is at least $5,000.00, or tags include vip"));
// tests/unit/automation/publish-check.test.ts: PUBLISH_CASES gain UNKNOWN_FIELD (field "deal.colour") and UNKNOWN_TRIGGER (value "t_gone01")
// tests/unit/automation/test-run.test.ts
test("the test run takes the branch the contact's deal matches", ...)
// tests/integration/engine-branches.test.ts
test("a branch on deal value sends big deals one way and small deals the other", ...)
test("a branch on which trigger started the run", ...)          // triggers t_form01 (lead.received) and t_tag001 (tag added); each run takes its own path
test("contact conditions agree with contacts_in_segment", ...)  // 12 filters × 6 fixture contacts: matchesWhen(prefixed filter, facts) equals membership in contacts_in_segment, called through Fixture.owner() (an aal2 member: the service role has no execute on contacts_in_segment, EF39)
// tests/e2e/workflows.spec.ts
test("an owner builds a two-set condition and the card reads it back as a sentence", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine-branches.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/conditions.ts src/lib/automation/definition.ts src/lib/automation/publish-check.ts src/lib/automation/step.ts src/lib/automation/test-run.ts src/lib/actions/workflows.ts src/components/step-card.tsx tests/unit/automation/conditions.test.ts tests/unit/automation/definition.test.ts tests/unit/automation/publish-check.test.ts tests/unit/automation/test-run.test.ts tests/integration/engine-branches.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): branch conditions on deals and the starting trigger, in AND and OR sets"`.

---


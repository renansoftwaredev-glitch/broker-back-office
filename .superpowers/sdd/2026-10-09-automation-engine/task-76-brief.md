### Task 76: Add to or remove from another workflow, and "Calculate a value"

Runs after Task 75 (Amendments B11, B13). GHL has "add to workflow" and "remove from workflow" (this one, another, all others, or all) (https://help.gohighlevel.com/support/solutions/articles/155000002553-workflow-action-remove-from-workflow ; seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Internal (logic)"), and a math step: add, subtract, multiply or divide on number or money fields, add or subtract days, months or years on dates, one operation at a time (https://help.gohighlevel.com/support/solutions/articles/155000003356-workflow-action-math-operation). Ending this run is the existing "End the workflow" step (`exit`). Formatter steps are not built (B11).

**Used by:** a speed-to-lead variant that hands a booked lead to the reminders workflow and takes it out of the nurture workflow; "Next service date = Last service date + 6 months"; "Balance + $50.00".

**Files:**
- Create: `src/lib/automation/calc.ts`, `tests/unit/automation/calc.test.ts`, `tests/integration/engine-other-workflows.test.ts`
- Modify: `src/lib/automation/registry.ts` (`ParamField.input` gains `"workflow"`), `src/lib/automation/catalog.ts`, `src/lib/automation/effects.ts`, `src/lib/automation/step.ts`, `src/lib/automation/describe.ts`, `src/components/step-card.tsx`, `tests/unit/automation/registry.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 7 effects `run_start`, `runs_exit`, `field_set`; Task 4 (`'manual' = any(trigger_kinds)`); Task 6 (re-entry and loop guards on start); `field_definitions` (custom field types).
- Produces (catalog; group `Records`; delivery `internal`):
  - `workflow.start` "Add to another workflow": params `{ workflow: { key: string } | { id: number } }` (a pack template names a key; a workflow built in the client names an id). The executor resolves it in the run's client; a workflow that is off, deleted, or has no `manual` trigger fails permanently with `TARGET_NOT_STARTABLE` (default `on_fail` task "Could not add them to <name>: turn it on and give it a 'Started from a contact' trigger"); otherwise the effect `run_start`. The start then follows the target's re-entry rule and the loop guards (Task 6: a workflow that adds itself pauses with `SELF_TRIGGER`; two that feed each other stop at 10 runs a day).
  - `workflow.remove` "Remove from a workflow": params `{ from: "all_others" | { key: string } | { id: number } }` → `runs_exit`.
  - `calc` "Calculate a value": params `{ object: "contact" | "deal"; field: string /* a custom field key of type number, money or date */; op: CalcOp; amount: number | { field: string } }` with `type CalcOp = "add" | "subtract" | "multiply" | "divide" | "add_days" | "add_months" | "add_years" | "subtract_days" | "subtract_months" | "subtract_years"` → `field_set` with the result.
  - `calculate(input: { type: "number" | "money" | "date"; value: number | string | null; op: CalcOp; amount: number }): { ok: true; value: number | string } | { ok: false; code: "MISSING_VALUE" | "CALC_DIVIDE_BY_ZERO" | "CALC_TYPE" }` (`calc.ts`): money stays whole cents, rounded half away from zero; a month or year added to the 29th–31st falls on the month's last day when the day does not exist (the rule Task 35's later `nextIssueDate` also follows); a date operation on a number or money field, or the reverse, is `CALC_TYPE`.
  - `REASON_TEXT`: `TARGET_NOT_STARTABLE` "the other workflow is off or cannot be started by hand", `CALC_DIVIDE_BY_ZERO` "a calculation divided by zero", `CALC_TYPE` "the calculation does not fit the field's type".
- Step card, input `workflow`: a select of the client's workflows (for "Add to another workflow", only those that are on with a "Started from a contact" trigger; the others are listed as disabled with that reason).
- **Usability acceptance:** "Add to another workflow" is one select; "add 6 months to Last service date" is three selects and a number; every card reads as a sentence ("Add 6 months to Next service date").

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/calc.test.ts
test.each([
  ["2026-01-31", "add_months", 1, "2026-02-28"],
  ["2028-01-31", "add_months", 1, "2028-02-29"],
  ["2026-03-15", "add_years", 1, "2027-03-15"],
  ["2026-03-01", "subtract_days", 1, "2026-02-28"],
])("%s %s %d is %s", (value, op, amount, expected) => expect(calculate({ type: "date", value, op: op as CalcOp, amount })).toEqual({ ok: true, value: expected }));
test("money stays whole cents: 1000 cents divided by 3 is 333", () => expect(calculate({ type: "money", value: 1000, op: "divide", amount: 3 })).toEqual({ ok: true, value: 333 }));
test("dividing by zero is CALC_DIVIDE_BY_ZERO; an empty source value is MISSING_VALUE", ...)
test("a date operation on a money field is CALC_TYPE", ...)
// tests/unit/automation/registry.test.ts (added)
test("workflow.start, workflow.remove and calc are internal steps in the Records group", ...)
// tests/integration/engine-other-workflows.test.ts
test("Add to another workflow starts the target once, even when the step is retried", ...)
test("a workflow that adds itself is stopped by the self-trigger guard", ...)
test("Remove from a workflow ends the contact's run in the other workflow and says which workflow removed it", ...)
test("a target that is off fails into the on_fail task with the reason in words", ...)
test("adding 6 months to a service date and $50.00 to a balance", ...)
// tests/e2e/workflows.spec.ts
test("an owner adds a step that removes the contact from the nurture workflow", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine-other-workflows.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/calc.ts src/lib/automation/registry.ts src/lib/automation/catalog.ts src/lib/automation/effects.ts src/lib/automation/step.ts src/lib/automation/describe.ts src/components/step-card.tsx tests/unit/automation/calc.test.ts tests/unit/automation/registry.test.ts tests/integration/engine-other-workflows.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): add to and remove from other workflows, and calculate a value"`.

---


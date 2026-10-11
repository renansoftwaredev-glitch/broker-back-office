### Task 18: The describe-it seam

**Files:**
- Create: `src/lib/automation/describe-it.ts`, `tests/unit/automation/describe-it.test.ts`
- Modify: `src/lib/actions/workflows.ts` (`createDraftWorkflow`), `src/components/workflow-list.tsx` ("Duplicate"), `tests/unit/actions/workflows.test.ts`

**Interfaces:**
- Consumes: `parseDefinition`, `publishErrors`, `listActions`, `listTriggers`, `PLACEHOLDERS`, `GOAL_EVENTS`.
- Produces:
  - `type DraftGenerator = (sentence: string, catalog: DescribeCatalog) => Promise<unknown>`; `type DescribeCatalog = { triggers: { kind: string; label: string }[]; actions: { kind: string; label: string; fields: ParamField[] }[]; placeholders: string[]; goals: string[] }`; `describeCatalog(): DescribeCatalog` (from the registry, so a new connector's actions reach the generator with no change here).
  - `DESCRIBE_IT_MAX_CHARS = 500`; `draftFromSentence(sentence: string, generate: DraftGenerator): Promise<{ ok: true; draft: WorkflowDefinition; warnings: PublishError[] } | { ok: false; errors: PublishError[] }>`: refuses an empty or too long sentence before calling the generator; the generated value must pass `parseDefinition(…, "strict")` (the same zod schema as a hand-built workflow); `publishErrors` come back as warnings for the person to fix.
  - `notConfigured: DraftGenerator` throws `DescribeItUnavailable` ("Describe it arrives with the Claude panel."). The Claude panel (2b) supplies the real generator.
  - `createDraftWorkflow(input: { client_id: number; name: string; draft: unknown }): Promise<ActionResult<{ id: number }>>`: strict-parses the draft and creates the workflow **switched off** and unpublished, for review (GHL "Workflow AI builder", made safer). "Duplicate" on the list uses it now, so the seam has a live caller.

- [ ] **Step 1: Write the failing tests.**

```ts
test("a generated draft that passes the schema comes back with its publish warnings", ...)
test("an invalid generated draft is refused with the same errors parseDefinition gives", async () => {
  const raw = { schema: 1, triggers: [{ id: "t_x00001", kind: "contact.created", params: {} }], settings: {}, goals: [], nodes: [{ id: "n_x00001", type: "action", kind: "teleport", params: {} }] };
  expect(await draftFromSentence("When a lead comes in, teleport them", async () => raw)).toEqual({ ok: false, errors: (parseDefinition(raw, "strict") as { errors: PublishError[] }).errors });
});
test("the generator receives the registry: every action and trigger kind with its label", ...)
test("a sentence over 500 characters is refused before the generator runs", ...)
test("notConfigured answers in plain words", ...)
// actions/workflows.test.ts
test("createDraftWorkflow creates the workflow switched off and unpublished", ...)
test("createDraftWorkflow refuses a draft that fails the strict schema", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation/describe-it.test.ts tests/unit/actions/workflows.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same and `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/describe-it.ts src/lib/actions/workflows.ts src/components/workflow-list.tsx tests/unit/automation/describe-it.test.ts tests/unit/actions/workflows.test.ts`, then `git commit -m "feat(workflows): describe-it seam validated by the workflow schema; duplicate as its first caller"`.

---


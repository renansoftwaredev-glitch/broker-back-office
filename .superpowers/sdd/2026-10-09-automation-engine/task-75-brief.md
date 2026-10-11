### Task 75: A/B split

Runs after Task 74 (Amendments B12). GHL's split sends contacts down 2–5 random paths whose percentages total 100; a contact always takes the same path again; statistics show the count per path (https://help.gohighlevel.com/support/solutions/articles/155000003304-workflow-action-split). The engine spec §2 listed A/B split as out; Renan's instruction of 2026-10-10 brings it in.

**Used by:** comparing two review-request wordings or two offers; the counts per path on the card.

**Files:**
- Create: `src/lib/automation/split.ts`, `tests/unit/automation/split.test.ts`
- Modify: `src/lib/automation/definition.ts`, `src/lib/automation/publish-check.ts` (`SPLIT_TOTAL`), `src/lib/automation/step.ts`, `src/lib/automation/test-run.ts`, `src/lib/automation/load.ts` (`splitCounts`), `src/components/step-card.tsx`, `tests/unit/automation/definition.test.ts`, `tests/unit/automation/publish-check.test.ts`, `tests/integration/engine.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`walkNodes`, `nextNodeId`, `LIMITS`), Task 9 (`engine_apply none`), Task 13 (`load.ts`, step counts from `enrollment_events`).
- Produces:
  - Node `{ id; type: "split"; paths: { label: string /* 1–40 */; percent: number /* whole, 1–99 */; nodes: WorkflowNode[] }[] /* 2–5 */ }`; its paths count toward `LIMITS.branches` and `depth`; `nextNodeId` rejoins after the split as it does after an `if_else`.
  - Publish check `SPLIT_TOTAL` "The paths must add up to 100%."
  - `splitPath(percents: number[], seed: string): number` (`split.ts`): FNV-1a 32-bit of `seed`, mod 100, then the first path whose running total exceeds it. The executor's seed is `<workflow id>:<node id>:<subject type>:<subject id>`, so the same contact (or deal) takes the same path on every visit and every version.
  - Executor: `engine_apply none` to the chosen path's first node (or past the split when that path is empty), event `branch` with `{ index, split: true }`.
  - `splitCounts(workflowId: number, nodeId: string): Promise<number[]>` (`load.ts`) from `branch` events of the last 30 days; the card shows "Path A (50%): 52 · Path B (50%): 48 in the last 30 days".
  - Test run: "Would take Path A (50%): this contact always takes this path".
- **Usability acceptance:** a 50/50 split is "Split" from the step list and two labels; shares start equal, and the card says "The paths must add up to 100%." until they do.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/split.test.ts
test("the same seed always gets the same path", () => expect(splitPath([50, 50], "7:n_split1:contact:42")).toBe(splitPath([50, 50], "7:n_split1:contact:42")));
test("10,000 seeds split 50/50 and 70/30 within 2 points of their shares", ...)
test("a 1% path is reachable", ...)
// tests/unit/automation/definition.test.ts (added)
test("a split needs 2 to 5 paths with whole percents from 1 to 99", ...)
test("nextNodeId rejoins after a split", ...)
// tests/unit/automation/publish-check.test.ts: PUBLISH_CASES gain SPLIT_TOTAL (60 + 30)
// tests/integration/engine.test.ts (added)
test("a split sends each contact down one path, records it, and a returning contact keeps its path", ...)
// tests/e2e/workflows.spec.ts
test("an owner splits 50/50 and sees the count per path", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/split.ts src/lib/automation/definition.ts src/lib/automation/publish-check.ts src/lib/automation/step.ts src/lib/automation/test-run.ts src/lib/automation/load.ts src/components/step-card.tsx tests/unit/automation/split.test.ts tests/unit/automation/definition.test.ts tests/unit/automation/publish-check.test.ts tests/integration/engine.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): A/B split with sticky paths and counts per path"`.

---


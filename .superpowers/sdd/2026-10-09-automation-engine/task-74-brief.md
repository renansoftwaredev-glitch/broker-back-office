### Task 74: Recurring and condition waits, and the workflow's time zone

Runs after Task 73 (Amendments B3, B7). GHL's wait step has eight kinds: until a reply, a set time, a date, a recurring day and time, a time around an appointment or invoice, a team reply, a contact action, and until conditions are met (seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Wait types"; https://help.gohighlevel.com/support/solutions/articles/155000002470-workflow-action-wait ; the recurring wait shipped after 273 votes, https://ideas.gohighlevel.com/automations/p/set-wait-step-to-a-specific-day). Tasks 1 and 9 cover five; this task adds the recurring wait and the condition wait, and Task 38 adds the team reply event. GHL's workflow time zone setting (the account's or the contact's, https://help.gohighlevel.com/support/solutions/articles/48001239875-workflow-settings-overview) becomes `settings.timezone`.

**Used by:** "every Tuesday at 9:00" follow-ups; "wait until the deal is won, give up after 30 days"; Task 81's send window (the same zone setting).

**Files:**
- Create: `tests/integration/engine-waits.test.ts`
- Modify: `src/lib/automation/definition.ts`, `src/lib/automation/step.ts`, `src/lib/automation/test-run.ts`, `src/lib/automation/describe.ts` (`REASON_TEXT.CONDITION_WAIT`), `src/components/step-card.tsx`, `src/components/workflow-builder.tsx` (the time zone setting), `tests/unit/automation/definition.test.ts`, `tests/unit/automation/test-run.test.ts`, `tests/e2e/workflows.spec.ts`

**Interfaces:**
- Consumes: Task 4 (`private.next_fire` with `weekdays` and `month_days`; `public.engine_next_fire`), Task 6 (any event for the contact wakes a condition wait), Task 7 (`engine_hold` with `p_quiet`), Task 73 (`BranchWhen`, `branchWhenSchema`, `matchesWhen`, `loadFacts`, `describeWhen`).
- Produces (`definition.ts`):
  - Wait kinds gain `{ kind: "recurring"; weekdays?: number[] /* 0 = Sunday … 6, 1–7 unique */; month_days?: number[] /* 1–28, unique */; at: "HH:MM" }` (exactly one of `weekdays` and `month_days`) and `{ kind: "conditions"; when: BranchWhen; recheck_minutes: number /* default 60, 15–1440, both [A] */; on_timeout: WorkflowNode[] }`; `nextNodeId` treats this `on_timeout` as it does an event wait's.
  - `settings.timezone: "contact" | "business"` (default `"contact"`): `"contact"` uses `contacts.timezone`, else `clients.timezone`; `"business"` uses `clients.timezone`.
- Executor (`step.ts`):
  - recurring → `next_run_at = engine_next_fire({ weekdays | month_days, at }, zone, now)` and on to the next node like a duration wait; beyond `max_days` → `exited` `WAIT_MAX`.
  - conditions → on the first visit, `matchesWhen(when, loadFacts(...))` true → the next node at once; false → `wait = { conditions: true, timeout_at: now + max_days }`, `next_run_at = now + recheck_minutes`, event `waiting`. Each later visit re-checks: true → the next node, event `resumed`; false before `timeout_at` → `engine_hold(..., 'CONDITION_WAIT', ..., p_quiet => true)` until `min(now + recheck_minutes, timeout_at)`; at `timeout_at` → the `on_timeout` path. Task 6 wakes the run on any event for its contact, so a payment or a stage move is seen at the next tick, not at the next hourly check.
  - `REASON_TEXT.CONDITION_WAIT` = "waiting until its conditions are met".
- Test run: a recurring wait reads "Would wait until the next Tuesday at 9:00 AM (contact's time zone)" (described, not computed); a condition wait is checked once against the test facts: met → "Conditions met: goes on", else "Conditions not met in the test: after <max_days> days it goes down the 'gave up waiting' steps".
- Step card: the wait kind select gains "Until a day of the week or month" (weekday checkboxes, or month-day numbers, and a time) and "Until conditions are met" (Task 73's condition editor, "Check again every N minutes", "Give up after N days" with its own steps). Settings section: "Days and hours follow: the contact's time zone (the business's when unknown) / the business's time zone".
- **Usability acceptance:** "every Tuesday and Thursday at 9 AM" is two checkboxes and a time; "wait until the deal is won, give up after 30 days" is one condition row and one number; the card reads both back as sentences.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/definition.test.ts (added)
test("a recurring wait needs weekdays or month days, not both, and month days stop at 28", ...)
test("a condition wait re-checks every 60 minutes by default and accepts 15 to 1440", ...)
test("settings.timezone defaults to contact", ...)
// tests/unit/automation/test-run.test.ts (added)
test("a recurring wait is described in the chosen zone, not computed", ...)
test("a condition wait not met in the test goes down its gave-up-waiting steps", ...)
// tests/integration/engine-waits.test.ts (now = Wed 2026-10-14 15:00Z; contact in America/Los_Angeles, client in America/Chicago)
test("a recurring wait resumes at the next Tuesday 9:00 in the contact's zone", ...)   // next_run_at 2026-10-20T16:00:00Z
test("with the business time zone setting it uses the client's zone", ...)             // next_run_at 2026-10-20T14:00:00Z
test("a condition wait goes on at the next tick after the deal moves to won", ...)
test("a condition wait re-checks without writing history and takes its timeout path at max_days", ...)   // three re-checks: one waiting event, no held event; at timeout the on_timeout task
// tests/e2e/workflows.spec.ts
test("an owner sets a Tuesday and Thursday 9 AM wait and the card reads it back", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/automation`, `npm run test:int -- tests/integration/engine-waits.test.ts` and `npx playwright test tests/e2e/workflows.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/automation/definition.ts src/lib/automation/step.ts src/lib/automation/test-run.ts src/lib/automation/describe.ts src/components/step-card.tsx src/components/workflow-builder.tsx tests/unit/automation/definition.test.ts tests/unit/automation/test-run.test.ts tests/integration/engine-waits.test.ts tests/e2e/workflows.spec.ts`, then `git commit -m "feat(engine): recurring and condition waits in the contact's or the business's time zone"`.

---


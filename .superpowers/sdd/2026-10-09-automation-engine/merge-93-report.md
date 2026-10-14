# Merge task (Ruling EN201): Task 93 onto feat/lane2b

**Status: DONE_WITH_CONCERNS** (minor, listed below).

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`. New branch **feat/lane2b**, made with `git switch -c feat/lane2b feat/automation-engine` at **5316eac**, the engine branch's head at the time. The skip-worktree flags on supabase/config.toml and demo-safety.test.ts survived the switch: the two files are identical on both branches, so nothing needed re-applying. Not pushed. Files staged by path only; nothing excluded was staged. No committed migration's content was edited. Nothing in the main checkout was touched except this report.

## Commits on feat/lane2b (base 5316eac)

| New | From | Subject |
|---|---|---|
| **0722ea3** | b64af57 | R2-1 and R2-2 tests. **Without** lane 2's migration 20261014055341 (git rm'd, then amended); the message says so. |
| **2c34cee** | 7857f00 | missed-call text-back, EN189 |
| **c7a1602** | 606691f | "Paused by the owner" |
| **7b1a618** | f7f1515 | call recording, the card's text-back line |
| **61c1d6e** | fa21bbe | fix round 1 (I1, I2, M1–M3) |
| **acc9248** | new | `feat(db)`: health_check from 095729 plus R2-2 |
| **fdbc24f** | new | `chore(db)`: Task 93 migrations re-stamped (git mv only) |

`gen:types` produced only line-ending changes, so there was nothing to commit.

## Conflicts and resolutions

- **7857f00, `tests/unit/automation/publish-check.test.ts`**: the only textual conflict. Both sides kept:
  - main's (Task 32) `APPROVAL_TIMEOUT_JOINS` expectation;
  - lane 2's new `CALL_TRIGGER_SMS` words, replacing the old "until counsel confirms" line.
- **Merged by git without conflict.** Each was checked by reading the diff:
  - `describe.ts`: both short forms updated; Task 32's APPROVAL_* entries kept.
  - `publish-check.ts`: `missedCallOnly` and the transactional exemption sit beside Task 32's approval rules. fa21bbe's M3 rule merged cleanly on top.
  - `webhooks.ts`: the header comment keeps the Authorize.net sentence and adds the R2-1 paragraph; `clears` param added.
  - `connections-panel.tsx`: `NO_RECORDING` replaced by `textBackLine(...)`. Authorize.net's imports, confirm text and `AuthorizeNetConnect` are untouched.
  - `connections.ts`: the calls schema gains `record_calls` and `record_notice`. Authorize.net's imports and actions are untouched.
  - The rest: `catalog.ts`, `design.spec.ts`, `connections.spec.ts`, `database.types.ts`, `release_safety.test.sql`.
- Packs: the engine branch has no pack commits since lane 2's base, so the version bumps applied as-is (bases and overlays 4→5, ai-agency 7→8).
- Main-lane behaviour kept: Tasks 32, 34a, 41, the 89 merge and 90. The full unit, pgTAP and integration suites and the e2e set pass on the merged tree (counts below).
- No conflict markers anywhere (`git grep` over src, tests, supabase, packs and docs).

## health_check handling

- Lane 2's 20261014055341 was a single statement (the function plus its revoke), so it is **left out entirely**.
- New migration **`20261014131503_health_check_held_alerts.sql`** (made with `npx supabase migration new`). It is the `create or replace function private.health_check()` block and its revoke, copied from **20261014095729_authorize_net_webhook_health.sql** lines 31–137, with a new header.
- The diff against 095729's body is exactly R2-2's lines:

```
-  v_new boolean;
+  v_alerted timestamptz;
...
-    returning h.id, (h.xmax = 0) into v_id, v_new;
-    continue when not v_new;
+    returning h.id, h.alerted_at into v_id, v_alerted;
+    -- re-review 2 R2-2: a problem alerts once: when it opens, or, held back by the cooldown below, on a later check once the cooldown
+    -- has passed while it is still open
+    continue when v_alerted is not null;
```

- This is the same diff lane 2's 055341 made against 054604.
- `revoke execute on function private.health_check() from public, anon, authenticated, service_role;` is restated, as in 095729. The function has no grant.
- **Authorize.net's lines survive** in the new body:
  - `authorize_net` is in the orphan cleanup;
  - `'Authorize.net'` is in both word builders;
  - its own "what to do" branch is there.
- pgTAP `authorize_net_health.test.sql` and `release_safety.test.sql` (with R2-2's +3) pass.
- The R2-1 TypeScript (webhooks.ts `clears` and the three Twilio routes) stays, in 0722ea3.

## Re-stamped migrations (fdbc24f, git mv, content unchanged, order kept)

The engine branch's newest migration at 5316eac was `20261014130224_approvals_since.sql`.

| Old | New |
|---|---|
| (055341 left out) | `20261014131503_health_check_held_alerts.sql` (new, acc9248) |
| `20261014055344_text_back.sql` | `20261014131504_text_back.sql` |
| `20261014055346_call_recording.sql` | `20261014131505_call_recording.sql` |
| `20261014124901_missed_call_consent_transactional.sql` | `20261014131506_missed_call_consent_transactional.sql` |

- 131506's `call_record` (M1) is the last body applied; the `db reset` log shows that order.
- No file outside supabase/migrations names the old stamps.
- None of the engine branch's migrations after 054604 re-creates send_gate, call_record or number_calls_set. Only health_check is re-created there (090200–095729).

## Gate (lane-2 stack 563xx)

These ran in order: `npx supabase db reset`, `npm run seed:packs` (13 packs seeded), `npm run demo:seed`, then `npm run gen:types` (line endings only, nothing committed).

| Check | Result |
|---|---|
| test:db | **101 files, 4985 tests, PASS**: 4956 + text_back 22 + release_safety R2-2 3 + calls 4 |
| unit | **195 files, 4823 tests, passed** |
| integration (NODE_OPTIONS 4096) | **52 files, 515 tests: 514 passed, 1 failed** (568 s). The failure was `worker.test.ts:457` ("a hanging GHL upsert…": status `running`, want `done`). This is the GHL sync worker under a 300 ms budget, a timing test that Task 93 does not touch. Re-run alone: **29/29 passed**. |
| typecheck, lint | clean |
| build | OK |
| e2e calls, twilio, workflows, settings, hq, payments | First run (right after integration, before any demo:reset): **72 passed, 1 failed, 4 did not run**. The failure was `payments.spec.ts:140` ("chooses Stripe as default and makes an invoice"); the 4 that did not run were serial tests after it. After it: payments alone **9/9**, calls+hq+payments **24/24**, then after `demo:reset` the whole set again: **77/77 passed** (6.2 min). |

`npm run demo:reset` ran at the end. The tree is clean.

## Concerns

1. **The engine branch has moved.** It is at 5b782a6 now (Task 95, e.g. "create a workflow from the trigger that starts it"), past this branch's base 5316eac.
   - No new migration was added there, so the stamps 131503–131506 still sort last.
   - If lane 1 commits a migration stamped after 131506 before the controller's cherry-pick, re-stamp these four together, in this order.
   - Task 95's builder changes may conflict textually with publish-check.ts or describe.ts at that cherry-pick.
2. **0722ea3's R2-2 pgTAP tests fail on their own commit.** Its migration lands in the next commit, acc9248, as EN201's step order asks. Every commit from acc9248 on is green. Cherry-pick the seven together.
3. **Two flaky failures,** each passing on re-run: integration `worker.test.ts:457` (timing) and e2e `payments.spec.ts:140`. The e2e failure came in the run started right after the integration suite, without a demo:reset in between. Its error text was not captured before the re-runs replaced it.
4. **A React warning** appeared in the dev-server log during workflows.spec: "Each child in a list should have a unique key prop" (WorkflowList from WorkflowsPage). Task 93 does not touch those files (only packs/shared/workflows.json), so it most likely comes from the engine branch's own Task 95 work. No test failed on it.
5. **Carried from Task 93 (unchanged):**
   - `seed:packs` is needed on staging (v5, ai-agency v8).
   - The lawyer-packet carries are in task-93-report.md.
   - The M3 gaps (approval as a wait, go_to looping back over the reply) go to Task 92.

## Final message

Status: DONE_WITH_CONCERNS
Branch feat/lane2b (base 5316eac): 0722ea3 (b64af57 without 055341), 2c34cee (7857f00), c7a1602 (606691f), 7b1a618 (f7f1515), 61c1d6e (fa21bbe), acc9248 (new health_check migration 20261014131503 from 095729 + R2-2 only, Authorize.net lines kept), fdbc24f (re-stamp 055344/055346/124901 → 131504/131505/131506, in order). gen:types no change.
Conflicts: only publish-check.test.ts (Task 32's APPROVAL_TIMEOUT_JOINS kept plus lane 2's CALL_TRIGGER_SMS words). describe.ts, publish-check.ts, webhooks.ts, connections-panel.tsx, connections.ts and database.types.ts merged cleanly; each was checked.
Tests: test:db 4985/101 PASS; unit 4823/195; int 514/515 (worker.test.ts:457 timing flake, 29/29 alone); typecheck, lint and build clean; e2e calls+twilio+workflows+settings+hq+payments 77/77 after demo:reset (the first run had a payments.spec:140 flake, which passed in two re-runs); demo:reset done.
Concerns: feat has moved to 5b782a6 (Task 95, no new migrations), so re-stamp all four together if lane 1 adds a later migration first; 0722ea3's R2-2 pgTAP needs acc9248, so pick them together; two flakes; WorkflowList key warning in the dev log, not from Task 93; seed:packs needed on staging.

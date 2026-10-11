# Task 75 report: A/B split with sticky paths and counts per path (+ carries 1–9)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are limits and one result that differs from what carry 8 expected, listed at the end)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 842bfc9.
Commit: `4f57af0 feat(engine): A/B split with sticky paths and counts per path` (28 files, staged by path; tree clean afterwards; not pushed).
Read first: task-75-brief.md, task-75-carries.md, dispatch-common.md, task-1/9/13/14/73/74 reports (with fix rounds), the code they name,
`node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` (the step card is a client component; no new Next
API is used).

## The hash, and its distribution test

`src/lib/automation/split.ts` (no server imports; the executor, the test run and the builder all read it):

```
seed = "<workflow id>:<step id>:<kind of record>:<record id>"      splitSeed(workflowId, nodeId, subjectType, subjectId)
slot = FNV-1a 32-bit of the seed's UTF-8 bytes, mod 100             fnv1a(text); offset basis 0x811c9dc5, prime 0x01000193
path = the first path whose running total of percents is above slot splitPath(percents, seed)
```
The kind of record is the run's `subject_type` (contact, opportunity, client ...), the id its `subject_id`. The version is not in the seed,
so a contact keeps its path across versions, re-entries, retries, test runs and moves. The header of split.ts documents all of this.
`splitPath` never answers a path that does not exist: shares that fall short give the rest to the last path, shares that run over cut the
last paths short, an empty list answers 0 (no NaN, no `undefined`). `equalShares(n)` shares 100 evenly (3 paths: 34, 33, 33). `SPLIT_PATHS =
{ min: 2, max: 5 }`, `SPLIT_TOTAL_WORDS = "The paths must add up to 100%."`.

`tests/unit/automation/split.test.ts` (14 tests):
- the published FNV-1a test values ("", "a", "foobar") and a UTF-8 value;
- 12 contact and 12 deal seeds pinned to their slots (a change to the hash is a decision, not an accident);
- the running-total rule at the exact edges (slot 42 with 42/58 and 43/57; slot 99);
- **10,000 seeds within 2 points of every share**, for 50/50, 70/30, 34/33/33, 25x4, 20x5, 10/20/70, 5/95, 97/1/1/1 and 1/99, for contacts,
  for deals, for another step and for another workflow. The worst deviation I measured over those nine splits and four seed sets is 0.47
  points (the test's limit is 2);
- a 1% path is reachable (some of the 10,000 seeds take it) and a 99% path takes almost everyone;
- another workflow, step or kind of record is a different draw (agreement between two draws of the same 10,000 contacts is 4,500 to 5,500);
- never a path that does not exist, for [60, 30], [60, 60], [1, 1], [0, 0], [100], [NaN, NaN], [].

## Built, file by file

- `src/lib/automation/definition.ts`: node `{ id; type: "split"; paths: { label: string; percent: number; nodes: WorkflowNode[] }[] }`.
  Both modes: 2 to 5 paths ("A split needs at least 2 paths" / "A split can have at most 5 paths"), whole percents 1 to 99 ("Use a whole
  percent from 1 to 99", also for NaN, a string, null), a name of 1 to 40 characters that is not blank ("A path name can have at most 40
  characters", "Name each path"). Adding up to 100 is a publish check, so a draft at 60 + 30 still saves. `childLists` returns each path's
  steps (`.paths[i].nodes`), so `walkNodes`, `findNode`, `nextNodeId` (the line rejoins after the split, as after an if/else), the step limit,
  the depth limit and the duplicate-id check all see them. A split has at most 5 paths, which is within `LIMITS.branches` (10).
- `src/lib/automation/publish-check.ts`: `SPLIT_TOTAL` "The paths must add up to 100%." on the split's step, once per split.
- `src/lib/automation/run.ts`: `SPLIT_TOTAL` joins `RUN_CHECKS`, so a version that was published through the RPC without the check and does
  not add up fails its runs closed (`INVALID_DEFINITION`) instead of sending the last path the rest unseen.
- `src/lib/automation/step.ts`: `runSplit`. It reads nothing; the path is `splitPath(percents, splitSeed(run.workflow_id, node.id,
  run.subject_type, run.subject_id))`; one `branch` line `{ branch: index, split: true }` (held until the apply succeeds, like every
  executor line); one `engine_apply none` to the path's first step, or past the split when the path is empty (`nextNodeId`). `Detail` now
  allows booleans.
- `src/lib/automation/test-run.ts`: a `split` case with the same `splitPath` and `splitSeed` on `lookups.subject` (`{ workflowId, type, id }`,
  new and required). Text: "Would take Path A (50%): this contact always takes this path"; kind `branch`, detail `{ branch: index }`; the
  walk goes into the path's steps, or past the split when the path is empty.
- `src/lib/actions/workflows.ts` (`runWorkflowTest`): passes `subject` (the contact, or for a deal workflow the deal it reads, as its live run
  would have).
- `src/lib/automation/describe.ts`: `stepLabel` "Split"; `REASON_TEXT.SPLIT_TOTAL`; a `branch` line with `split: true` reads "Split: took
  «Long email»" (a test run's logged line has no `split` key, see deviation 4, and reads "Took «Long email»"); `duration` moved here (carry 8).
- `src/lib/automation/load.ts`: `splitCounts(workflowId, nodeId): Promise<number[]>` (one grouped RPC; a path no run took is 0; a database
  error throws, never zeros); `loadWorkflow` returns `splits` (a `number[]` per split step of the draft); `branchLabel` names a split's paths.
- `supabase/migrations/20261011142617_workflow_split_counts.sql` (made with `npx supabase migration new workflow_split_counts`):
  `public.workflow_split_counts(p_workflow_id bigint, p_node_id text) returns table (path int, runs int)`: SQL, stable, **security invoker**,
  `search_path = ''`, revoked from public and anon, granted to authenticated. Last 30 days, `not test`, `kind = 'branch'`, `detail.split =
  'true'`, `detail.branch` a number, grouped by path, **`count(distinct enrollment_id)`** (runs, not lines, as `workflow_step_counts`). It
  reads through the existing `enrollment_events_workflow_id_created_at_idx (workflow_id, created_at)`: no row per run comes back and there
  is no per-run loop.
- `src/lib/database.types.ts`: regenerated, additive (`workflow_split_counts`).
- `src/components/step-card.tsx`: "Split" in the add menu (two paths "Path A" and "Path B", 50 and 50); `SplitBody` (below); slots `path:<i>`
  in `childList`, `setChildList`, `slotsOf` (so `editNode`, `readList`, `editList` and the move, delete and add buttons work inside a path);
  `NumberField` gets an optional `errorId`; `Builder.splits`; carry 9; carry 8's import.
- `src/components/workflow-builder.tsx`: passes `splits` into the builder.
- `src/lib/automation/conditions.ts`: `readsLatestDeal(subject, when)` (carry 9).

### The card
- Each path has "Path name" (a field that keeps what is typed and sends the draft only a name of 1 to 40 characters; blank says "Name each
  path"), "Percent" (a `NumberField`, whole 1 to 99, typed freely; accessible name "Percent for Short email", which starts with its visible
  label), and its own step list ("Steps of Short email"). The path's title reads "Short email (60%)".
- "Total: 100%". When it is not 100 the card says "The paths must add up to 100%." as an alert below the paths, and every percent field is
  `aria-invalid` and points at that message (`aria-describedby`). After a failed publish the same sentence is the card's error at the top
  and the fields point at that one instead: it is said once, never twice.
- "Add a path" (to 5) and "Remove this path (Path C)" (from 3; asks first when the path has steps). Both share the percents out equally
  again (3 paths: 34, 33, 33), and the card says so. A new path takes the next letter not in use.
- The counts line: "Short email (60%): 3 · Long email (40%): 2 in the last 30 days" (the paths as the draft has them now; the counts are by
  path number).
- The step's own "Reached N · Held N · Failed N" works unchanged: the branch lines are history at that step, and test runs are left out.

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 deterministic | FNV-1a hash above, no `Math.random`; documented in split.ts; stable across re-entry, retry, test run, version, move | split.test (14); step unit "retried step"; int "a returning contact keeps its path" (6 contacts leave and re-enter: two runs, the same `branch`, never the other side's tag); mutant: `Math.random` fails step unit ×2 and int ×3 |
| 2 moved runs | the draw happens when the run reaches the split, on the node of the version it is on, so a moved run draws on the new shape; the `branch` line carries the version (column) and the index of the new shape; nothing stored on the run, so no stale state to misread; `splitPath` always answers an index in range, `runSplit` falls back to `nextNodeId` | step unit "a run moved onto a split whose paths changed" (50/50 to 10/10/80, six contacts); int "a run moved onto a split whose paths changed takes the path the new shape gives" (20 contacts wait before the split, v2 changes the shape, `workflow_move_runs` moves 20, each takes `pathOf([10,10,80])`, the line is version 2 with `{branch, split: true}`, tags match) |
| 3 exactly once | one internal step through `engine_apply none`; the line is held and written only after the apply succeeds; a stale lease writes none, the retry takes the same path and writes one | step unit (lost lease writes none; a database error writes none; a retry equals the first); int: a second tick adds no line (20 stay 20); mutant "line written before the apply" fails two step tests |
| 4 counts | `workflow_split_counts` (grouped, indexed, `not test`, runs not lines, RLS by invoker); the card shows them in words | pgTAP 12; int (counts equal the tally by `splitPath`, and a member who reaches no client gets `[]`); unit `splitCounts` ×2; e2e (the card reads "Short email (60%): 3 · Long email (40%): 2 in the last 30 days" from seeded lines and a test run's line does not count; "Reached 5") |
| 5 SPLIT_TOTAL | publish check, plain message, also a run check | publish-check ×13 (6 cases, each also proved structurally valid, plus the passing totals and "only the wrong split is named"); int "a version whose split does not add up to 100 is not run"; mutant "< 100" fails 2 cases |
| 6 simulateRun | same `splitPath` and `splitSeed`; `lookups.subject` is the run's subject | test-run unit ×3 (contacts 42 and 43 take the two paths; the test equals the executor for four share sets and 40 contacts each; an empty path; a deal); action test (the contact, and the deal a deal workflow reads); mutant "workflow id 0" fails 4 |
| 7 rules | `migration new`; invoker function with `search_path = ''` and explicit grants; Next 16 client component; labels, error association, ≥ 24 px targets (the existing `Button size="sm"`); `method="post"` not needed (no form) | pgTAP, e2e axe at 375 px |
| 8 duration | moved from test-run.ts to describe.ts; test-run.ts imports it from there; step-card.tsx imports it from describe.ts | describe unit; **build result below** |
| 9 EN71 line | `readsLatestDeal(subject, when)`: false for "opportunity" and "client" | conditions unit |

## TDD evidence
- Tests came first for each piece. Red runs I watched: `split.test.ts` with split.ts moved away (the file failed to import, no test ran);
  `publish-check` 8 failed before the check; `describe` 4 failed; `test-run` 3 failed (a missing node case: "A step it goes to does not
  exist"); `step` 9 of 11 split tests failed before `runSplit`; `load` 2 failed; `conditions` 1 failed; pgTAP `workflow_split_counts`
  failed 12 of 12 before the function ("No function matches"). The `definition` tests were written first and run together with the schema
  change (they showed two mistakes of mine in the tests, fixed, then green); the integration tests and the e2e test were written after the
  code and proved with mutants instead.
- Mutants (each applied alone, the file run, the source restored byte for byte): `Math.random` for the hash (step unit 2 failed, int 3
  failed); seed without the kind of record (step unit 2 failed; the first version of my test did not catch it, because both contacts and
  deals landed on the same path for that number, so the test now pins number 46 of workflow 5: slot 32 as a contact, 55 as a deal);
  the line written before the apply (2 failed); total check `< 100` (2 failed); hash mod 101 (1 failed); test-run seed without the workflow
  id (4 failed); `SPLIT_TOTAL` out of `RUN_CHECKS` (the int "not run" test failed).

## Counts (this worktree; the migration was applied with `npx supabase migration up`, no `db reset`, so no re-seed was needed)

| Check | Result |
|---|---|
| `npm test` | 148 files, 3966 passed (3908 + 58: split 14, definition 9, publish-check 13, step 11, test-run 3, describe 2, load 2, conditions 1, step-card 1, workflows action 1, and the pgTAP-file guard 1) |
| `npm run test:db` | 53 files, 3212 tests, PASS (3200 + 12) |
| `npm run test:int` | 19 files, 160 passed (156 + 4); then `npm run demo:reset` |
| `npm run gen:types` | additive: `workflow_split_counts` |
| `npm run typecheck` / `npm run lint` | clean / clean (run again after the last comment edit) |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 23 passed (22 + 1), run twice, the second after the last source edit; then `npm run demo:reset` |
| `npx next build` | exit 0 |
| afterwards | ports 3100 and 4699 free, no dev server or background process left; tree clean |

### Carry 8: the bundle (`npx next build`, `.next/diagnostics/route-bundle-stats.json`, first-load uncompressed JS)

| `/clients/[clientId]/workflows/[workflowId]` | bytes |
|---|---|
| before this task (build of 842bfc9) | 1,178,302 |
| after this task | 1,179,539 (+1,237) |
| this task's code with `step-card.tsx` importing a value from test-run.ts again (the old coupling, measured with a temporary edit) | 1,182,065 |

So carry 8 itself shrinks the builder route by **2,526 bytes** (the strings of test-run.ts and content.ts are no longer in any client
chunk), but the split card (about 3.8 KB of new client code) is larger than that, so the route is **1,237 bytes bigger than before the
task**, not smaller. The saving is small (about 0.2 percent of the route). The runs route and the list route did not change (1,106,695 and 980,392).

## Deviations (and why)
1. **A migration, a pgTAP file and a type regeneration** (none is in the brief's file list): the counts need a grouped query, and PostgREST
   cannot group; pulling every branch line to count them in the app would be the per-run loop carry 4 forbids. The function is the same
   shape as Task 13's `workflow_step_counts`.
2. **The history detail is `{ branch: index, split: true }`, not `{ index, split: true }`**: `branch` is the key the run log
   (`describeEvent`), the label lookup and `workflow_test_log`'s whitelist already read (Task 73 deviation 1 kept it for the same reason).
3. **Counts are runs, not lines**: a run that comes round a split twice (a go back) counts once, as Task 13's step counts do. A contact who
   re-enters is a new run, so counts again.
4. **A test run's logged line has no `split` key**: `workflow_test_log` keeps only the keys it whitelists (until, branch, channel, then,
   key), and I did not change that function. A test run's line in the run log therefore reads "Took «Short email»", a live line "Split:
   took «Short email»".
5. **`SPLIT_TOTAL` is also a run check** (`run.ts`, not in the brief's file list), so a version published through the RPC with shares that
   do not add up fails closed.
6. **`TestLookups.subject` is required** (workflowId, type, id): the test must know the record the live run would be for. The action passes
   the contact, or the deal it reads for a deal workflow; the existing unit helper was updated.
7. **Shares are shared out equally again on every add or remove** (the card says so), instead of leaving an invalid total or inventing a
   rule for whose share the new path takes.
8. **The e2e helper `seedSplitLines`** (tests/e2e/users.ts) seeds runs and branch lines for the counts, and one test run's line that must
   not count.
9. **Other files beyond the brief's list**: run.ts, conditions.ts (carry 9), describe.ts, workflows.ts (the action), workflow-builder.tsx,
   database.types.ts, the migration and pgTAP file, and the tests that changed with them (load, conditions, describe, step-card, the
   workflows action test, users.ts).

## Concerns
1. **Counts follow the path number.** The card reads "Path A (50%): 52" by the draft's current paths, while the 30 days of history was
   written under whatever versions were live. After a path is removed, added in the middle or moved, an old count sits under the wrong name
   until 30 days pass. Counting by the path's label would drift the same way; the honest fix is the version in the query, or a
   note on the card after a publish; a later task.
2. **A split in a go-back loop draws the same path every time** (it is the same contact), by design; an author who wants a different path per
   lap needs another mechanism.
3. **Editing shares moves contacts at the edges only** (documented in split.ts), but adding a path or changing a share in the middle
   shifts the slots of every path after it, so those contacts can move to another path in the next version. Contacts already past the split
   are not moved (a run keeps the steps it is on).
4. **A deal workflow's test run with no deal** draws on the contact (the live run would not exist); the panel already says the contact has
   no deal.
5. **FNV-1a is not a cryptographic hash**, which is fine for fair sharing of contacts but would not stand if a person could choose
   contact ids to land on a path; they cannot (the ids are the database's).
6. The pre-existing dev-server line "The destination stream errored while writing data" appears once per workflows e2e run (Task 13 note).
7. **EN13 / merge checklist**: `20261011142617_workflow_split_counts.sql` is a new engine migration and is re-stamped with the others.
8. `supabase status` and `demo:reset` print local-only keys and the path of the demo login file; I did not read or copy any of them.

## Fix round 1

Commit: `e690ba8 fix(engine): independent split draws, stable path ids, splits only for contacts and deals` (27 files, staged by path; tree clean;
not pushed). `4f57af0` is untouched. New migration `supabase/migrations/20261011145850_split_path_ids.sql` (made with `npx supabase migration new
split_path_ids`; the first round's migration is not edited). Rulings EN72, EN73 and EN74 applied.

| Item | Where | Change |
|---|---|---|
| EN73 the hash | `split.ts` | The slot is now `fmix32(fnv1a(seed)) % 100`. `fmix32` is murmur3's finalizer: `h ^= h >>> 16; h = imul(h, 0x85ebca6b); h ^= h >>> 13; h = imul(h, 0xc2b2ae35); h ^= h >>> 16`. New exports `fmix32`, `slotOf(seed)`, `splitNoun`. The header comment documents the hash and why. The pinned slot table is re-pinned (contacts 42 to 53 of workflow 7, step n_split1: 22, 29, 37, 59, 26, 9, 67, 63, 23, 81, 60, 92; the same numbers as deals: 52, 13, 23, 46, 2, 14, 88, 91, 7, 12, 37, 35). The two-pair independence test is replaced by a deterministic sweep: 200 pairs of step ids (made like `newNodeId`, from a fixed generator) x 4,000 contacts, the inner 50/50's first-path share among the outer 50/50's first-path contacts within 4 points of 50. **Red first**: with the bare FNV-1a the worst pair ran 79.65% (29.65 points off); with the finalizer the worst is 3.11 points (the limit is 4; a fair draw of about 2,000 contacts has a standard deviation of about 1.1). |
| EN72 path ids | `definition.ts` | A split path is `{ id; label; percent; nodes }`. `id` is `p_` and 6 to 16 lowercase letters or digits ("A path id is p_ and 6 to 16 lowercase letters or digits", also for a number or null), unique within its split ("Two paths share the same id.", `DUPLICATE_ID`, in both modes). An older draft or version whose paths have none gets one each on every read, made from the step's id and the path's place (`p_` + FNV-1a of `<step id>:<place>` in base 36), so every read of the same draft gives the same ids and the builder saves them with the draft from then on. `newPathId()` makes new ones. |
| | `step.ts` | The `branch` line is `{ branch: index, path: <path id>, split: true }`. |
| | `test-run.ts`, `actions/workflows.ts` | The test's step detail is the same `{ branch, path, split: true }`. |
| | migration | `workflow_split_counts(p_workflow_id, p_node_id)` now returns `(path_id text, runs int)` grouped by the line's path id (the first version is dropped and made again: the return type changes). Same rules: invoker, `search_path = ''`, 30 days, no test runs, runs not lines, grouped in the database, the same index; lines with no path id (before this round) are not counted. |
| | migration, `workflow_test_log` | Re-created from its only body (a diff against 20261011041628 shows only the whitelist): a step's detail also keeps `split` (the value true) and `path` (a path id). A test run's line therefore reads "Split: took «X»" in the run log like a live one. Grants restated. |
| | `load.ts`, `describe.ts` | `splitCounts(workflowId, nodeId)` returns `Record<pathId, runs>`; `loadWorkflow` returns `splits` the same way. `LogContext.pathLabel(nodeId, pathId)`: a split line is read by the path's name now ("Split: took «Quick email»"); a path taken out since reads "Split: took a path that was removed since"; an older line with no path id falls back to the place. |
| | `step-card.tsx` | The card keys its counts by path id: renamed, a path keeps its count; a path added has none; a path taken out takes its count away. Each path's card is keyed by its id, so what is typed in a field follows the path. |
| EN74 whole business | `publish-check.ts` | `SPLIT_NEEDS_RECORD` "A split shares out contacts or deals; this workflow runs for the whole business, so every run would take the same path." (once per split, before SPLIT_TOTAL). `RUN_CHECKS` moved here from run.ts (exported, so it is tested) and now holds `SPLIT_TOTAL` and `SPLIT_NEEDS_RECORD`: a version published through the RPC with either fails its runs closed. |
| | `step.ts` | A split reached by a run for the whole business stops it: `engine_stop failed SPLIT_NEEDS_RECORD`, no draw, no line. `REASON_TEXT.SPLIT_NEEDS_RECORD` gives the words. |
| | `step-card.tsx` | "Split" is not in the add menu when "Who it runs for" is the whole business. |
| Thin slices | `split.test.ts` | Shares of 5% or less are held to half a point (2 points otherwise) for 10,000 contacts of a contact, a deal, another step and another workflow; 1/99, 99/1, 3/97, 5/95 and 97/1/1/1 are in; the 1/99 case asserts the 1% path within half a point of 1 and the 99% path within half a point of 99, not only "above 0". The worst I measured: 0.17 points for the thin slices, 1.31 for the others. |
| Nouns | `step-card.tsx`, `test-run.ts` | The card says "Each contact (or deal) takes one of these paths ..." from `def.settings.subject`; the test says "this contact (or deal) always takes this path" from `lookups.subject.type` (`splitNoun`). A deal workflow tested on a contact with no deal sets `subject.standIn`, and the test says "Would take Path C (33%) as an example: this contact has no deal, and each deal takes its own path." with no "always". |
| Focus and live line | `step-card.tsx`, `workflow-builder.tsx` | After "Add a path" focus goes to the new path's name field; after "Remove this path" to the name of the path before it (the first path's when the first was taken away). The builder's polite live line (`Builder.announce`, the existing sr-only `aria-live` paragraph, not a second `role="status"`) says "Added Path C. Percents shared out again: 34, 33, 33." or "Removed Path C. Percents shared out again: 50, 50.". |
| pgTAP | `workflow_split_counts.test.sql` | Now 14 tests: a client B in agency 1 that the staff member is not assigned to ("nothing of a client of their own agency that they are not assigned to"), the owner sees B's, other agency, and lines with no path id, with a path that is not an id, and with a path id but no split mark are left out. `workflow_test_log.test.sql` now 28: the split and path keys are kept, a bad path id and a split mark that is not true are dropped, and a test run's split line never counts. |

### Tests added or changed (red first where it could be)
- `split.test.ts` 14 -> 18: FNV-1a values, fmix32 values (`fmix32(1)` is the published 0x514e28b7), the slot, the pins, the sweep (red with the bare hash), thin slices, `splitNoun`.
- `definition.test.ts` +4: the id format and its messages, ids for an older draft (the same on every read, four different, the same after a save), duplicates within a split only, `newPathId`.
- `publish-check.test.ts` +6: `SPLIT_NEEDS_RECORD` (2 cases x 2, the contact/deal/whole-business message test) and the run-check test.
- `step.test.ts` split block 11 -> 12: the line names the id; a renamed path keeps its id and a moved path takes its own id with it; a deal and a contact with the same number draw apart (number 46 of workflow 5: contact first path, deal second); a whole-business run is stopped (this replaces the old pin that it draws on the business).
- `test-run.test.ts` 3 -> 4 split tests: the detail, the nouns, the stand-in. `workflows.test.ts` (action): the log gets the path id and the split mark; the stand-in. `describe.test.ts`: lines by path id, renamed, removed, a test's line. `load.test.ts`: counts by path id.
- `engine.test.ts` (int) 4 -> 5 split tests: lines name the path id; counts by path id; a version without path ids runs and each path is named by a stable made id.
- e2e `workflows.spec.ts` 23 -> 24: the first split test now checks the noun, focus, the live line, counts that follow a renamed path, a path added and a path taken out (its confirm), the run log reading a test run's line as "Split: took «Long email»"; the new test checks the add menu per "Who it runs for" and the card's publish message.

### Counts (after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 53 files, 3216 tests, PASS (3212 + 2 + 2) |
| `npm test` | 148 files, 3982 passed (3966 + 16) |
| `npm run test:int` | 19 files, 161 passed (160 + 1); then `npm run demo:reset` |
| `npm run gen:types` | one line: `workflow_split_counts` returns `path_id` |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 24 passed (23 + 1); then `npm run demo:reset` |
| afterwards | ports 3100 and 4699 free, no dev server or background process left; tree clean |

### Notes and deviations
1. The history keeps both numbers: `branch` (the place, which the run log's fallback and `workflow_test_log` already read) and `path` (the id, which the counts and the names use).
2. The path ids made for an older draft come from the step's id and the path's place, not at random, so a version that was published before this round names its paths the same way on every read and in every tick; only the builder's own new paths use `newPathId()`.
3. The restriction (EN74) is for the whole business only. The invoice and appointment subjects (Tasks 22 and 24) have a record each, so a split can draw on them; the sentence says "contacts or deals" as the ruling words it.
4. A moved path (the card has no way to reorder paths; a hand-edited draft could) keeps its id and so its count, but the contacts it gets change, because the shares are cumulative from the first path.
5. The first round's concern 1 (counts followed the path number) is closed by EN72.

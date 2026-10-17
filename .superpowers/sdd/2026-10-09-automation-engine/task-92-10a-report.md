# Task 92-10a report: workflow folders polish (lane 2)

**Status:** DONE_WITH_CONCERNS. The gate is green on its first run, and `feat/lane2o` is pushed (`3501f535`).

- Branch `feat/lane2o` in `AI CRM Platform Worktrees\lane2`. It starts from `origin/feat/lane2n` = `cdbd566a`, which was also `origin/feat/automation-engine` (checked before the branch was made).
- There is one migration: `20261017082209_workflow_folders_polish.sql`.

## Rows

| Row | What changed | file:line |
|---|---|---|
| C61 | `workflow_folder_delete` first reads the folder's client. It then row-locks the folder and its subfolders (`for no key update`, in id order), then takes the client's folder lock, then reads the folder again. That is the order a move takes the same locks: its row, then the trigger's client lock. The function was re-created from its newest body (20261014205808), with the grants restated. A pgTAP check covers the order, and the two-session probe below covers the race. | `supabase/migrations/20261017082209_workflow_folders_polish.sql:15-52`; `supabase/tests/workflow_folders.test.sql:55-61` |
| C62 | The chevron's target is 24 × 24 px (`size-6`). The row's left padding went from 0.25rem to 0, so the chevron icon stays in the same place. The folder icon and name move 4 px to the right. | `src/components/workflow-folders.tsx:180-187` |
| C63 | The list's status sentences put workflow names in curly quotes: moves, the failed switch, the failed copy, delete and restore (`quoted`). Folder names follow "the folder" or a path, so they stay as they were. | `src/components/workflow-list.tsx:82, 162, 688, 702, 713, 716, 951-952` |
| C64 | `moveToFolder` and `moveFolder` now take `client_id` and filter on it. The list passes its own client. A workflow from another client is refused as "Workflow not found.", the same as an unknown one. A folder from another client gets "That folder is not there any more.", the same as an unknown one. | `src/lib/actions/workflows.ts:400-418, 422-428, 459-473`; `src/components/workflow-list.tsx:158, 180` |
| C65 | The migration drops `workflows.folder` and `private.workflow_folders_from_labels()`, the column's only reader. The proof that nothing else reads it is below. Types were regenerated: the only change is the dropped column, removed from Row, Insert and Update. | migration `:9-10`; `src/lib/database.types.ts` (workflows) |
| C66 | New `useSelectCommit` hook. A pointer pick, or a choice in a phone's own picker, goes at once. A choice made with arrows or type-ahead waits for Enter or for focus to leave. It is used on the phone Folder select (controlled, so it keeps the choice while it waits) and on the trigger select. | `src/components/workflow-folders.tsx:239-299`; `src/components/workflow-list.tsx:470, 521` |
| C67 | The warning was "Each child in a list should have a unique key. Check the render method of `WorkflowList`. It was passed a child from WorkflowsPage." Its cause: when the page's data streams in late, the `ListFilters` element the page passes as a prop arrives after WorkflowList has rendered. React then checks it as a list child. The fix gives the page's prop elements (`ListFilters`, the start-page section) a key. | `src/app/(app)/clients/[clientId]/workflows/(list)/page.tsx:101-103, 115, 138` |
| C69 | New `deletedWords(tree, node)`. It builds the sentence after a folder delete from the same parts as the question. It says only the kinds the folder held: "Deleted the folder Leads. Its 1 workflow went to Not in a folder. Facebook and Website form moved to the top of the folder list." | `src/lib/automation/folders.ts:102-113`; `src/components/workflow-list.tsx:420` |
| C70 | When `total === 0`, the empty state shows wherever the list is: All, Not in a folder, or a folder. "Every workflow is in a folder." and "Nothing in Leads yet." no longer show for a client with no workflows. | `src/components/workflow-list.tsx:223-227` |
| C104 | The check **failed**: after a failed switch-off, focus was on `BODY`, so I fixed it. `Switch` now marks a busy switch with `aria-disabled` and does not run its click while busy, so the switch keeps focus. A new `locked` prop keeps a draft's switch `disabled`, as before. The builder passes `locked={draft}`, so its draft switch also behaves as before. | `src/components/workflow-list.tsx:784-785, 993-1020`; `src/components/workflow-builder.tsx:824-825` |

### Failing-first evidence
- **Unit tests.** Each was red before its code change:
  - C64: 2 tests in `tests/unit/actions/workflows.test.ts`.
  - C69: 1 test in `tests/unit/automation/folders.test.ts`.
- **pgTAP.** 3 of 38 checks were red before the migration (C61 lock order, C65 column, C65 function).
- **UI rows.** A temporary spec (`zz-red-92-10a.spec.ts`, never staged, now deleted) ran against the old UI. Each check was red:
  - C62: the chevron measured 16×16.
  - C66, phone select: one ArrowDown changed the address to `?folder=none`.
  - C66, trigger select: one ArrowDown changed the address to `?trigger=appointment.booked`.
  - C70: "Every workflow is in a folder." showed once for a client with no workflows.
  - C104: after the failed switch, focus was on `BODY`.
- **After the fixes,** the same spec gave 24×24, no address change, 0 times, and focus on the switch.
- **C63 and C69:** the before screenshots show the old sentences.

## C61: the two-session probe (lane-2 database, as postgres via `docker exec … psql`)
- **Fixtures.** One agency, one owner and one client, all committed and removed afterwards. The folders are Leads (holding Facebook ads and the workflow w1), Other and Billing.
- **How it runs.** The move starts first, and the delete starts 1 s later as the owner (claims `aal2`, role `authenticated`).
- **Scenario A: a subfolder's move against its parent's delete.**
  - The move session runs `select … where name='Facebook ads' for no key update`.
  - That session runs `pg_sleep(2)`.
  - That session runs `update … set parent_id = Other`, whose trigger takes the client lock. This is the order an UPDATE takes them: the row, then the lock.
  - The other session runs `workflow_folder_delete(Leads)`.
- **Scenario B: a move of the folder itself, committed while the delete waits.**
  - The move session moves Leads into Billing.
  - That session runs `pg_sleep(2)`, then commits.
  - The other session runs `workflow_folder_delete(Leads)`.

| Run | Scenario A | Scenario B |
|---|---|---|
| Old function | `ERROR: deadlock detected` (40P01) in the delete (Leads stays, w1 stays in Leads) | No error, but the contents went to the top: `Facebook ads in the top`, `w1 in no folder`, though Leads had moved into Billing |
| New function | Both finish: `Facebook ads in Other` (its move won), `w1 in no folder` (Leads was at the top) | Both finish: `Facebook ads in Billing`, `w1 in Billing` |
| The brief's literal order (client lock first, then `select … for update`), as a throwaway function, dropped after | `ERROR: deadlock detected` (in the move this time) | not run |

**Ruling proposal (C61 lock order):** a folder delete takes the folder's rows first and the client's folder lock second. The brief asked for the client lock first, but a move takes its row first and the lock second (inside its trigger). With the client lock first, the delete and the move deadlock on each other; the probe above shows this.
- The rows are taken with `no key update`, not `for update`, for two reasons:
  - A workflow moved into the folder at the same moment only key-shares the row, so it does not wait.
  - So does a new folder made inside it, and that new folder must not wait while it holds the client lock.
- **Cost:** a rare three-way race can still end in a 40P01, which the user sees as "try again". In it, a folder is moved into the one being deleted after the delete has taken its rows, and a third admin moves that folder again at the same moment. A `ponytail:` comment in the function marks this.

## C65: proof that nothing reads `workflows.folder`
1. **App, scripts, packs and tests** (`grep -rnw folder src scripts tests packs`, ignoring `folder_id` and `workflow_folders`). The only matches are:
   - the list's `folder` address parameter (`list-filter.ts`, `page.tsx`, `new/page.tsx`);
   - props named `folder` (gallery, trigger picker, Save in);
   - CSS classes, comments and UI words.

   No `.select(...)` names the column, no insert or update payload writes `folder:`, and no `.folder` is read off a workflow row. `typecheck` passes on the regenerated types. supabase-js types its select strings, so a select that named the column would fail to compile.
2. **Every SQL function's newest body.** The live database was checked after the migration with `pg_proc.prosrc ~* '\mfolder\M'`, outside the system schemas. Only `private.workflow_folders_check` and `public.workflow_folder_delete` match, and every match line is a comment or an error message. Before the migration, `private.workflow_folders_from_labels` read `w.folder`; it is dropped in the same migration. `apply_pack` and every other pack function are covered by this check.
3. **Views and materialized views:** `pg_views` and `pg_matviews` return 0 rows that mention it. **Policies:** `pg_policies` returns 0 rows.
4. **Packs:** no file under `packs/` contains the word.
5. **Demo seed:** `scripts/seed-demo.ts:687-700` makes folders through `workflow_folders` and `folder_id` only.
6. **Tests that wrote it:** two pgTAP files used the column. Both now use folders and `folder_id`.
   - `workflow_folders.test.sql`: label fixtures, the labels-to-folders checks, and "the old label is no longer written". These were replaced by `hasnt_column` and `hasnt_function` checks.
   - `workflow_list.test.sql:135`: `folder = 'Leads'` in the updated_at check.

**Release note (Release 5):** this release drops the column `public.workflows.folder` (text): the free-text folder label from before Task 97, read-only and not written since 20261014205808. It also drops the function `private.workflow_folders_from_labels()`, which turned those labels into folders once.

## Commits (feat/lane2o, on cdbd566a)
- `8662c625` fix(folders): moves stay within the list's client (C64)
- `684100d4` fix(folders): delete locks rows before the client lock; drop workflows.folder (C61, C65)
- `cbb2e105` fix(workflows): key the elements the list page passes as props (C67)
- `1001af2c` feat(folders): deletedWords says what a deleted folder held and where it went (C69)
- `3501f535` fix(folders): chevron target, quoted names, delete line, empty list, selects, switch focus (C62, C63, C66, C69, C70, C104)

## Gate (each run once, in this order, after db reset → seed:packs → demo:seed)

| Step | Result |
|---|---|
| db reset | 297 migrations |
| test:db | PASS, 132 files, 6339 tests (6342 − 41 + 38 in `workflow_folders.test.sql`) |
| unit | 239 files, 5458/5458 |
| int (verbose to file) | 71 files, 725/725 (1024 s) |
| typecheck | clean |
| lint | 0 errors; 2 warnings in the ledger's mock scripts (`.superpowers/…/mock-src`), unchanged from before |
| build | OK |
| gen:types | no diff (the dropped column is already committed in `684100d4`) |
| e2e (lock held 05:21–05:32, then removed) | 117/117 passed in 10.7 min across workflows (50), design (42), connections (13), calls (6) and agency-os (7). The "unique key" warning showed 0 times. |
| demo:reset | OK |

## Screenshots: `LEDGER\design\built\92-10a\`
- Each view has a before and an after shot: `*-before.png` from cdbd566a's UI, `*-after.png` from 3501f535.
  - `list-1440`: All workflows with the tree (Leads › Facebook ads, Website form; Billing), just after "Move to…". The status line reads "Moved Daily summary to Billing." before and "Moved “Daily summary” to Billing." after.
  - `delete-status-1440`: just after Facebook ads was deleted. Before: "Its workflows and subfolders moved up to Leads." After: "Deleted the folder Facebook ads. Its 2 workflows went into Leads."
  - `list-390`: the phone list with the Folder select.
  - `empty-none-390`: a client with one folder and no workflows, at Not in a folder. Before: "Every workflow is in a folder." After: the "Nothing runs on its own yet" empty state.
- **How they were taken:** by a temporary spec, `tests/e2e/zz-shots-92-10a.spec.ts`. It was never staged and has been deleted.

## Concerns
1. **C61 lock order differs from the brief's wording.** The brief says "client lock first"; I took the rows first, as the Task 97 review m6 says ("matches the trigger's lock order"). The probe shows the brief's order still deadlocks. See the Ruling proposal above. A rare three-way race can still end in a 40P01; the `ponytail:` comment marks it.
2. **C63 covers more sentences than the folder ones.** I quoted names in every status sentence of the list: switch, copy, delete and restore as well as moves, so the line reads the same everywhere. Three e2e expectations outside the folder tests changed with it: Old promo's delete and restore, and Speed to lead's delete.
   - **Ruling proposal (C63):** quote workflow names in status sentences with “ ” marks. Folder names stay bare, because "the folder X" or a path already marks them.
3. **C104 changed the shared `Switch`.** The check failed, so I fixed it at the shared `Switch`, which three places use:
   - The list and the builder pass `locked` for a draft, so a draft's switch stays disabled and out of the Tab order, as before. I touched one line in `workflow-builder.tsx` (not words).
   - The webhook switch in Connections now also keeps focus while it is busy. The connections spec passed 13/13.
4. **C67 fix is outside the brief's file list, and the evidence is timing-based.** The fix is in `workflows/(list)/page.tsx`.
   - The warning only appears when the page's data streams in late. I reproduced it with a throttled network (40 KB/s, 200 ms latency): 2 of 2 first loads before the fix, 0 of 2 after.
   - The full gate run logged it 0 times. Earlier runs logged it 0–2 times per file, so the gate alone proves little.
   - Other pages that pass server-made elements to a client list could show the same pattern. I found no other "It was passed a child from" in this run.
5. **There is no templates e2e spec in the repo.** In place of "workflows, templates and design", the gate ran workflows and design, plus connections (the shared Switch), calls and agency-os (pack templates and the workflows list).
6. **C66 was tested only in headless Chromium on Windows.** There, ArrowDown on a closed select changes it and fires a change; the red run proved the old code navigated. Two paths are not tested:
   - Opening the popup by keyboard (Alt+↓ or F4), then Enter inside it. If the browser does not pass those keys to the page, the choice goes when focus leaves.
   - Real Windows Chrome, by hand.
7. **One select of the same kind is untouched.** The start page's "Save it in" select (`SaveIn`, `workflow-folders.tsx`) still replaces the address on every arrow press. It does not add history entries. It is not in C66's row; I suggest it for C142.
8. **Dev-server noise in the e2e log.** The gate log has 89 `Error: aborted` / ECONNRESET lines, 85 of them in `design.spec.ts`'s page-load loops (long client name, screenshots). The dev runs of workflows.spec also logged one "The destination stream errored while writing data." No test failed. I did not check whether this noise exists on cdbd566a.
9. **Push instructions conflict.** `pc-context-lane2.md` says "Never push", but this dispatch said to push `feat/lane2o`, so I pushed.
10. **Probe clean-up.** The probe left nothing behind: its fixtures and throwaway function were removed. The gate's `db reset` and `demo:reset` ran afterwards. The temporary specs `zz-shots`, `zz-probe` and `zz-red` were never staged and are deleted.

## Fix round 1 (review `task-92-10a-review.md`: M1, M2, N1)

**Status:** DONE. `feat/lane2o` is pushed (`3501f535..e0e67101`).

| Item | What changed | file:line | Failing first |
|---|---|---|---|
| M1 (C61) | The re-read after the client's folder lock is now `select * into v_f … for update`. A workflow moved into the folder during a delete now waits for the delete, then is refused (the folder is gone). Before, it could commit between the delete's moves and the delete itself, and the foreign key's `set null` left it in Not in a folder. I edited the migration in place: it has only been on the lane branch. A new pgTAP check confirms `for update` comes after the client lock (39 checks in the file now). | `supabase/migrations/20261017082209_workflow_folders_polish.sql:4-5, 37-40`; `supabase/tests/workflow_folders.test.sql:64-67` | The new pgTAP check failed on the old body ("and then locks the folder fully"). The probe failed too (scenario C below). |
| M2 (C66) | The handlers moved out of the hook into `selectCommitHandlers`, a plain function that a node test can drive. The "made by a key" mark now clears in the next task (`setTimeout`). The pointer-down reset is gone, because the next-task reset does its job. Windows is unchanged: the change an arrow makes comes in the same task, so it still waits for Enter or for focus to leave. On macOS an arrow only opens the menu, so the pick made there goes at once. | `src/components/workflow-folders.tsx:239-281`; `tests/unit/automation/select-commit.test.ts` (4 tests) | The macOS test ("an arrow that only opens the menu … does not hold back the pick") failed on the extracted handlers before the reset was added. The other 3 tests passed on the same extraction, which shows the extraction kept the behaviour. |
| N1 | `seedWorkflowFolder` now sits above `workflowIdByKey`'s doc comment, so that comment is back above its own function. | `tests/e2e/users.ts:1601-1607` (helper 1601-1604, doc comment 1606) | n/a |

### M1 probes, on the lane-2 database
**Setup:**
- Fixtures: one agency, one owner and one client. The folders are Top › Leads (holding Facebook ads and the workflow `w_in`), Other and Billing. The workflow `w_move` is in no folder.
- The first session starts, and the second starts 1 s later. The owner has claims `aal2` and role `authenticated`.
- Old body: the migration as committed in `684100d4`. New body: after `db reset` on `2cfc319b`.

**Scenarios:**
- **C:** the move holds its transaction 3 s. Session 1 moves `w_move` into Leads; session 2 deletes Leads.
- **D:** the delete is held open 3 s. Session 1 deletes Leads; session 2 moves `w_move` into Leads.
- **E:** session 1 inserts the folder Sub into Leads and holds its transaction 3 s; session 2 deletes Leads.
- **A and B** are the first round's scenarios, run again on the new body.

| Scenario | Old body | New body |
|---|---|---|
| C | The delete waited about 2.2 s, then finished. Result: `w_in in Top; w_move in no folder` (the move is lost) | The delete waited about 2.2 s, then finished. Result: `w_in in Top; w_move in Top` (both moved up) |
| D | The move waited about 2.3 s, then failed with `workflows_folder_fkey` (23503). `w_move` stays in no folder. | The same: it waited about 2.1 s, then failed with 23503. The app says this as "That folder is not there any more. Reload the page." |
| E | No deadlock; `Sub in Top` | No deadlock; `Sub in Top` |
| A (first round) | n/a | Both finish: `Facebook ads in Other`, `w1 in no folder` |
| B (first round) | n/a | Both finish: `Facebook ads in Billing`, `w1 in Billing` |

The fixtures were removed afterwards: a count shows 0 probe agencies and 0 probe users.

- **Note:** a probe agency, "probe-92-10a-review" (client "Probe 92-10a review"), was in the lane-2 database. It appeared because the setup file in my scratchpad probe folder had been changed to the review's names, so my first setup run made it. I deleted it with my own fixtures. Nothing else was touched.

### Tests (fix round 1)

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | 297 migrations; the new body is live (`for update` after the client lock: true) |
| pgTAP: `workflow_folders`, `workflow_list` and `workflow_trash` | 108/108 PASS |
| unit: `select-commit`, `folders` and `actions/workflows` | 64/64 |
| typecheck | clean |
| lint | 0 errors; the same 2 warnings in the ledger mock scripts |
| e2e: `workflows.spec.ts` alone | `e2e.lock` was checked first and was absent. 50/50 in 6.6 min; the "unique key" warning showed 0 times |
| demo:reset | OK |

### Commits (fix round 1)
- `2cfc319b` fix(folders): a folder delete locks the folder fully after the client lock (92-10a fix round 1, M1)
- `5f7c1c36` fix(folders): a select's key choice counts only in the key's own task (92-10a fix round 1, M2)
- `e0e67101` test(e2e): workflowIdByKey's doc comment back above it (92-10a fix round 1, N1)

### Concerns (fix round 1)
1. **M2 is still untested on a Mac.** The unit test fakes the order of events: on Windows the change comes in the key's own task; on macOS the pick comes later. A real Mac has not been tried.
2. **The new M2 code is the next-task reset, not the arrow wait.** The Windows arrow wait itself was proved by the first round's red check (`zz-red-92-10a`) and is covered by the workflows.spec C66 checks (50/50).
3. **The migration was edited in place, as directed.** Any database that already ran 20261017082209 keeps the old body. Only the lane-2 database had, and it was reset.

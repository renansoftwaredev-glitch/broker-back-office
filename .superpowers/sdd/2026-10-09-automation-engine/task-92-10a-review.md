# Task 92-10a review: workflow folders polish (lane 2)

- **Range:** `feat/lane2o` cdbd566a..3501f535 (5 commits), as in `task-92-10a-package.diff`.
- **Spec:** MET. Every row (C61–C67, C69, C70, C104) does what its row and its Task 97 review ask. C61 follows ruling EN281 (rows first, then the client lock); C63 follows EN282.
- **Quality:** NEEDS FIXES. One small round: M1 (one SQL clause, already probed below). M2 and the notes may be carried.

## What I ran (lane 2, 563xx only; no Playwright)

- **pgTAP:** `workflow_folders`, `workflow_list` and `workflow_trash` test files: 107/107 passed.
- **Unit:** `tests/unit/automation/folders.test.ts` and `tests/unit/actions/workflows.test.ts`: 60/60 passed.
- **Two-session probes** (postgres, `docker exec … psql`):
  - **Fixtures:** one agency, one owner and one client, with the folders Top › Leads and the workflows `w_in` (in Leads) and `w_move` (in no folder). All of it was removed afterwards; a count shows 0 left.
  - **Variant:** a session-local `pg_temp` copy of the function. Nothing was committed to the schema.
- **Live database checks:**
  - The triggers on `workflows`, `workflow_folders` and `clients`.
  - Every function body (`pg_proc.prosrc`) that has an advisory lock, a row lock, `folder` or `folder_id`.
  - The column is gone, and the stack is at 20261017082209.

## Findings

### Critical: none. Important: none.

### Minor

**M1. C61: a workflow moved into the folder while the folder is deleted still loses its move.** (`20261017082209_workflow_folders_polish.sql:35-37`)
- **Why:**
  - The delete holds the folder row `for no key update`, so a workflow move into it can still take its key-share at any time.
  - The move can commit after the delete has updated its workflows but before the delete removes the row. The FK's `on delete set null (folder_id)` then puts that workflow in **Not in a folder**, not one level up.
  - This is the m6 class: contents land in the wrong place. It existed before this task.
- **Probe:** the move holds its transaction for 3 s, and the delete starts 1 s later.
  - **Live function:** the delete waited about 2 s, then finished: `w_in -> Top`, `w_move -> NO FOLDER`. This is the lost move.
  - **Variant:** the re-read after the advisory lock becomes `select * into v_f … where f.id = p_folder_id for update`:
    - Move first: both moved up (`w_in -> Top`, `w_move -> Top`).
    - Delete first, held open 3 s: the move waited, then got 23503 (`workflows_folder_fkey`). The app says this as "That folder is not there any more. Reload the page."
    - A folder insert into Leads that holds its transaction: no deadlock, and `Sub` went to Top.
- **Fix:** add `for update` to the re-read, which comes after `pg_advisory_xact_lock`.
  - Do not add it to the first row lock. A folder insert's trigger takes the client lock before its FK key-share, so `for update` there would deadlock with it.
  - After the client lock, the only key-share holders are single-statement workflow writes, and they wait on nothing the delete holds.
- **Test:** add the probe (a third scenario) to the report. The pgTAP text check can also assert `for update` after `pg_advisory_xact_lock`.

**M2. C66: the select hook likely needs a second Enter on macOS.** (`workflow-folders.tsx:244-270`)
- **Why:**
  - In Chrome on macOS, ArrowUp/ArrowDown open the select's menu; they do not change the value. Keys inside the open menu do not reach the page.
  - So `keyed` is set by the arrow that opened the menu. A pick in the menu, by Enter or by mouse, then fires `change` with `keyed = true`. The pick waits for a second Enter, or for focus to leave.
  - It still works without a mouse, but it reads as "nothing happened".
  - Windows and Linux behave as tested.
- **Suggestion:** count a change as keyed only when it fires in the same task as the key. For example, `keyed.current = true; setTimeout(() => (keyed.current = false))` in `onKeyDown`, then re-run the red check on Windows. Or carry it to C142 with the `SaveIn` select (report concern 7).
- **Not verified here:** I have no Mac. This rests on Blink's macOS select behaviour.

### Notes

**N1. Misplaced doc comment** (`tests/e2e/users.ts:1601-1606`)
- `seedWorkflowFolder` was inserted between `workflowIdByKey`'s JSDoc ("The id of the client's workflow made from a pack template…") and the function.
- That doc now sits above the wrong helper. Move the new helper above the comment.

**N2. C67 has no automated check.**
- The proof is a throttled manual repro (2/2 before, 0/2 after), plus 0 warnings in the gate log.
- Accept: the warning is timing-based, and the fix (keys on the two prop elements) is harmless. Keep the e2e server-log count as the watch.

**N3. The C61 pgTAP check is weak** (`workflow_folders.test.sql:55-61`)
- It is a text-position check on `pg_get_functiondef`. It fails on the old body and guards the order, but it proves no race. The probes are the proof.

**N4. C65: the drop is one-way, and that is acceptable.**
- `release/r4` and `origin/main` already hold 20261014205808. That migration turned every label into a folder when it ran.
- Since then:
  - Members have no insert or update grant on the column.
  - No code writes it. I grepped `src`, `scripts`, `packs` and `supabase/functions` on both `release/r4` and HEAD.
- So no row can hold a label that the folder tables lack, except:
  - case or space variants merged into one folder at R4 (spelling only);
  - stale labels of workflows moved since then, where the folder is the truth.
- I could not count rows: the lane-2 database has already dropped the column, and I did not touch the 553xx/543xx stacks.
- **Optional, for the R5 notes:** before the push, run `select count(*) from workflows where folder is not null and btrim(folder) <> '' and folder_id is null` on staging. This is for the record only; no snapshot is needed.

**N5. Merge notes for the controller.**
- **Migration order:** `feat/automation-engine` (9f2b1a24) has `20261017085503_composer_fixes.sql`, which sorts after this task's 20261017082209. Re-stamp the lane-2 migration when bringing it onto feat, as the lane convention says.
- **Files changed on both lanes:** `src/lib/database.types.ts` and `tests/e2e/users.ts`. Run gen:types after the merge.
- **Later greps for the C65 proof:** lane 1 adds `snippets.folder`, and its `apply_pack` writes it. So after the merge, `prosrc ~* '\mfolder\M'` also matches `apply_pack`. That is a different table, so the C65 proof still holds.

**N6. Two e2e checks wait a fixed time** (`workflows.spec.ts` C66 checks)
- The C66 negative checks wait a fixed 600 ms, then assert the address did not change. They pass, and the red run proved them, but a navigation slower than 600 ms would go unseen. This is acceptable for now.

## 1. C61 (EN281): lock order against every other locker

**Locks the delete takes, in order:**
1. It reads the client, with no lock.
2. `require_client_admin`.
3. It locks the folder and its subfolders `for no key update`, in id order. LockRows runs above the Sort, so the order holds.
4. The advisory lock `hashtextextended('workflow_folders', client)`.
5. It re-reads the folder.
6. It updates the subfolders. This fires `workflow_folders_check`; its advisory lock is re-entrant.
7. It updates the workflows in the folder (`no key update`). `folder_id` is in no unique index, and its FK goes to the folder's parent (key-share).
8. It deletes the folder (`for update`).
9. The audit insert takes a key-share on `agencies`.

**Re-created correctly:**
- It comes from the newest body, 20261014205808, the only earlier definition.
- It is `security definer` with `set search_path = ''`.
- Grants restated (`revoke … from public, anon`, `grant … to authenticated`). There is no overload.
- The early `return` when another delete took the folder is correct.

**Functions that lock folders, workflows or the client, with their newest body and how each meets the delete:**

| Function | Newest body | What it locks | Against the new delete |
|---|---|---|---|
| `private.workflow_folders_check` (trigger: insert, or update of `parent_id`) | 20261014205808 | the moved row (first, as the UPDATE's row lock), then the client's advisory lock, then the FK key-share on the new parent | Same order as the delete: no 2-party cycle. Folder moves in both orders are correct (implementer's scenarios A and B). The three-way case (a folder moved in after step 3, then moved or deleted again by a third session) can still raise 40P01. It is accepted by EN281 and marked `ponytail:`. |
| `public.workflow_folder_delete` (a second delete) | 20261017082209 | as above | Parent and child deletes share only the child row, so there is no cycle. I traced both orders: the late delete re-reads (EPQ) and moves its contents to the right place. Sibling deletes share no row. |
| `renameFolder` (UPDATE of `name`) | n/a (no trigger fires) | the row, `no key update` (the name index is an expression index, so it is not a "key") | It waits on the delete's row lock and takes no advisory lock: no cycle. |
| Workflow moves, inserts, duplicates and Save in (supabase-js, one statement each) | n/a | the workflow row, then an FK key-share on the folder | No cycle. **M1:** they can lose their place, because the key-share is compatible with `no key update`. |
| `workflow_publish` | 20261014041844 | workflow rows | These touch no folder row and no folder advisory lock, and none writes `folder_id` (prosrc). The only overlap is the delete's own workflow UPDATE: they wait on each other one way only. No cycle. |
| `workflow_set_enabled` | 20261011050733 | workflow rows | same as `workflow_publish` |
| `workflow_restore_version`, `workflow_move_runs`, `workflow_delete`, `workflow_restore` | 20261011185029 | workflow rows | same as `workflow_publish` |
| `private.enrollments_act` | 20261013110850 | workflow rows | same as `workflow_publish` |
| `engine_alert_sent` | 20261012220525 | workflow rows | same as `workflow_publish` |
| `private.purge_deleted_workflows` | 20261011175741 | workflow rows | same as `workflow_publish` |
| `engine_fire_schedules` | 20261012170749 | workflows `for no key update … skip locked`; clients read only | same as `workflow_publish` |
| `client_restore` | 20261013144804 | clients and workflows `no key update` | same as `workflow_publish` |
| `apply_pack` | 20261011091914 | clients `for update`; inserts workflows with no `folder_id` | The delete takes no lock on `clients`: the audit's FK goes to `agencies`, and no UPDATE changes `client_id`. No cycle. |
| `client_delete` | 20261012191004 | clients `no key update` | same as `apply_pack` |
| `client_plan_set` | 20261017031624 | clients | same as `apply_pack` |
| `client_internal_set` | 20261010215531 | clients | same as `apply_pack` |
| `ghl_connection_save` | 20261009070917 | clients | same as `apply_pack` |
| `claim_sync_job` | 20261012170749 | clients | same as `apply_pack` |
| `private.results_email_sweep` | 20261015125258 | clients | same as `apply_pack` |
| `private.purge_deleted_clients` | 20261012170749 | clients `for update skip locked`, then cascade deletes of folder rows | It could wait on the delete's folder rows. It only runs on clients 30 days in the trash, and `require_client_admin` refuses a trashed client. Not reachable. |

- The other advisory locks (send, rotation, import and so on) use other keys with seed 0. They cannot collide in practice.

## 2. C65: the column drop

- **App code:** nothing reads or writes `workflows.folder`.
  - Every `folder` match in `src`, `scripts`, `packs` and `tests` is the list's address parameter, a prop, CSS or words.
  - The seed uses `folder_id` only (`scripts/seed-demo.ts:687-700`).
  - `packs/` has no match.
- **Function bodies:** in the live database, `prosrc ~* '\mfolder\M'` matches only `workflow_folders_check`, `workflow_folder_delete` and two `storage.*` functions, all unrelated.
  - `apply_pack`, at its newest lane-2 body, does not mention it.
  - Lane 1's new migrations mention only `snippets.folder` (N5).
- **Views and policies:** none depend on it. The `drop column` without `cascade` would have failed if one did.
- **Tests:** the two pgTAP files that used it now use `folder_id`. `workflow_trash.test.sql:118-145` already used `folder_id`.
- **The dropped function:** its only callers were the Task 97 migration and the pgTAP file (replaced by `hasnt_function`).
- **Types:** the only diff is the column, removed from Row, Insert and Update.
- **Reversibility:** see N4.

## 3. C64: no oracle

- **`moveToFolder`** filters `.eq("client_id", list client)`:
  - Another client's workflow, an unknown id, or an id hidden by row-level security matches 0 rows. All three get "Workflow not found." (`workflows.ts:402-418`).
  - A target folder of another client fails the composite FK (`(client_id, folder_id)` → 23503). That is `FOLDER_GONE`, the same answer as an unknown folder.
- **`moveFolder`** sends `folderAdmin(…, clientId)` and filters the UPDATE on `client_id`:
  - Another client's folder and an unknown folder both get "That folder is not there any more. Reload the page." before any role check. So the role answer (CR007) only appears for a folder of the passed client, which the member can already read.
- **The list** passes its own `clientId` on both paths (`workflow-list.tsx:158, 180`), and these are the only callers.
- **Tests:** the unit tests pin the filters; without C64 they fail.

## 4. C104: the shared Switch

**Who uses it:**
- the list (`busy`, plus `locked={row.version === null}`);
- the builder (`busy`, plus `locked={draft}`);
- Connections' webhook (`busy` only, at `webhook-endpoints.tsx:320`).

**Behaviour:**
- A draft is still `disabled`: out of the Tab order, at 50% opacity, with the same `aria-describedby`. That is the same as before for the list and the builder.
- While busy, the switch keeps focus and is `aria-disabled="true"`. Its click handler is removed, so Space and Enter do nothing. It stays at 50% (`aria-disabled:opacity-50`, which matches `[aria-disabled="true"]`).
- Double activation is guarded as before: both the old and the new guard depend on the busy re-render.
- **Webhook switch:** it now keeps focus after a failed toggle, which is an improvement. No webhook test asserted `toBeDisabled` while busy (connections spec 13/13 in the gate).
- `aria-disabled` is allowed on `role="switch"`, and axe passes.
- **Builder:** one line, not words. It is allowed under the brief's "hands off", which covers words only.
- **Verdict:** no regression found.

## 5. Rows C62, C63, C66, C67, C69 and C70

| Row | Met | A test that fails without it | Words and accessibility |
|---|---|---|---|
| C62 | Yes. `size-6` chevron (24×24). The padding moved, so the chevron sits where it was. | e2e: the bounding box is ≥ 24, and a click closes the folder without navigating (red 16×16). | WCAG 2.5.8 met. The keyboard still uses the tree's arrows. |
| C63 | Yes, every status sentence in the list: move, switch, copy, delete and restore. Folder names stay bare (EN282). | e2e expectations with “ ” | Plain. |
| C66 | Yes on Windows and Linux. Enter or blur commits, and a pointer or phone pick goes at once. `SelectField` passes the handlers through. | e2e: ArrowDown does not change the address; Enter goes there; Back returns once (red: `?trigger=…` and `?folder=none`). | It works without a mouse. M2 is the macOS second Enter. |
| C67 | Yes (keys on `ListFilters` and the start-page section). | none (N2) | n/a |
| C69 | Yes. `deletedWords` says only the kinds the folder held. | Unit: both kinds, workflows only, subfolders only, and empty. Plus the e2e sentence. | Plain, and it matches the question's parts. |
| C70 | Yes. `total === 0` shows the empty state in All, Not in a folder and a folder. | e2e at three places (red: "Every workflow is in a folder." showed once). | Plain. |

---

## Re-review: fix round 1 (3501f535..e0e67101; M1, M2 and N1, as the controller ruled)

**Verdict: APPROVED.** M1, M2 and N1 are fixed. I found no regression.

### What I ran (lane 2, 563xx; no Playwright)
- **pgTAP:** `workflow_folders`, `workflow_list` and `workflow_trash` test files: 108/108 passed.
- **Unit:** `select-commit`, `folders` and `actions/workflows` tests: 64/64 passed.
- **Live body:** the stack runs the edited function. Its `for update` comes after `pg_advisory_xact_lock`.
- **Probes:** the same fixtures as round 1, with the delete run as `authenticated`. They were removed afterwards; a count shows 0 left.

| Scenario | Result on the new body |
|---|---|
| C: the move into Leads holds 3 s; the delete starts 1 s later | The delete waited about 2 s, then both finished. `w_in -> Top`, `w_move -> Top`, so the move is no longer lost. |
| E: a folder insert into Leads holds 3 s; the delete starts 1 s later | No deadlock. `Sub in Top`. |
| D: the delete holds 3 s; the move starts 1 s later | The move waited, then failed with 23503 (`workflows_folder_fkey`), which the app says as "That folder is not there any more." `w_move` stays where it was. |
| A: a subfolder is row-locked, then moved, while its parent is deleted | Both finished. `Facebook ads in Other`. |

### M1: fixed
- The re-read after the client lock is now `for update`, the variant probed in round 1.
- The comment says why it must come after the lock.
- The new pgTAP check is meaningful as a guard:
  - On the old body, `position('for update')` is 0, so the check fails.
  - No comment in the body contains the phrase, so it finds the real clause.
- It is still a text check. The probes above prove the behaviour.

### M2: fixed
- **`selectCommitHandlers`:** a key now marks `keyed` only until the next task (`setTimeout`).
- **Windows and Linux keep the wait.** There, an arrow on a closed select fires `change` in the key's own task. The implementer's `workflows.spec` run (50/50, including the C66 arrow checks) shows Chromium on Windows still waits.
- **macOS is fixed.** The pick in the menu that an arrow opened comes later, so it goes at once.
- **The macOS unit test fails without the fix.** Without the reset, `keyed` stays true and the pick only waits, so `commit` is called 0 times, not 1.
- **The dropped pointer-down reset is covered.** The last test pins a pointer pick after arrows.
- **Both callers still work:** `FolderSelect` spreads the handlers and overrides `onChange`; the trigger select spreads them. Typecheck passed in the implementer's run.
- **Still not run:** a real Mac, as the report says.

### N1: fixed
- `workflowIdByKey`'s doc comment sits above it again (`tests/e2e/users.ts:1606`).

### Note
- **R1 (no action needed).** `useSelectCommit` keeps a mutable object in `useState` that is never set. It works and stays stable, but `useRef` is the usual holder for this.

# Task 97 report (lane 1): workflow folders (EN206) + the 95-3 re-review carries

**Status: DONE_WITH_CONCERNS**

Branch feat/automation-engine, not pushed. Controller chore commits (1711bd83, 1c6f03ba, 8be422da, 6a8c623f, 3290fbc0, 27e27de1) landed in between.

## Commits
| Hash | Subject |
|---|---|
| 093c7a65 | fix(workflows): a whole line cut or copied keeps its line break; an approval lane that goes back says it then stops; the ready-made count leaves agency-only templates out (95-3 re-review carries) |
| 016246bd | feat(db): workflow folders as records, up to 3 levels, with the old labels moved into them (Task 97) |
| 8d220dc0 | feat(workflows): folders beside the list, with subfolders, breadcrumbs, Move to…, a bulk bar and drag and drop (Task 97) |
| 7d53723a | test(workflows): the list's rows carry their folder id |
| caf37a9e | fix(workflows): the Move to… choices read at body size, and its buttons sit on one row on a phone |

## Design pass (impeccable, Operate)
- No PRODUCT.md/DESIGN.md; the incumbent system (direction.md, 95 list) was the authority, as an extension, not a redesign.
- Mock: `LEDGER\design\mock-workflow-folders.html` (source `design\mock-src\folders.mjs`, renderer `folders-render.mjs`).
- PNGs in `design\mocks\folders\`: main, drag, move and delete states at 1440, and main, move and delete at 390.
- Impeccable detector over the changed UI files: `[]`.

## Files
- **Carries (093c7a65)**
  - `text-with-values.tsx` `clipped()`: the filler rule applies only when the selection reaches the end of the field.
  - `flow.tsx`: an approval lane's "Go back" reads "…, then stops".
  - `gallery.ts` `agencyOnlyKeys()`. `load.ts` `countNotAdded` leaves those templates out unless the client is the agency's own client.
- **Database (016246bd)**
  - Migration `supabase/migrations/20261014205808_workflow_folders.sql`, made with `supabase migration new`:
    - `public.workflow_folders` follows the client conventions:
      - `name`: 1–60 characters, no space at either end.
      - Unique per parent whatever the case (`nulls not distinct`).
      - `parent_id` is a composite foreign key within the client.
      - Also `position`, `created_by`/`created_at`/`updated_at` and `set_updated_at`.
    - `private.workflow_folders_check` (a definer trigger with a per-client transaction lock): WF010 past 3 levels, WF011 for a folder inside itself or one of its subfolders.
    - Policies:
      - Members of the client read folders.
      - Owners and admins insert and update them.
      - No member has a delete grant or a delete policy.
    - `public.workflow_folder_delete(id)`:
      - A definer; `require_client_admin` first.
      - Moves the folder's subfolders and workflows (Deleted ones too) up one level, then deletes the folder.
      - Writes the audit entry `workflow_folder.deleted`.
      - Deletes no workflow.
    - `workflows.folder_id`: a foreign key `on delete set null (folder_id)` with an index.
    - Grants restated: members write `folder_id` and no longer `folder`. The `folder` column stays readable and is not dropped.
    - Labels become folders: `private.workflow_folders_from_labels()`, run once and repeatable. One folder per client and label, whatever the case, spelled as on the oldest workflow that has it.
    - Not re-created: send_gate, call_record, health_check.
  - Tests:
    - New `supabase/tests/workflow_folders.test.sql` (41 tests).
    - `workflow_trash.test.sql` now uses folder ids.
    - `rls.test.sql`, `access.test.sql` and `schema.test.sql` know the new table: fixture rows, policy verbs and the grant matrix.
  - `database.types.ts` regenerated.
- **App (8d220dc0, caf37a9e)**
  - `src/lib/automation/folders.ts` (new, pure): `buildFolderTree` (counts include subfolders), `flattenTree`, `folderPath`/`pathWords` (breadcrumbs), `subtreeIds`, `levels`, `canMoveFolder`, `canAddFolder`, `folderSummary`.
  - `list-filter.ts`:
    - `folder` is an id or `none`; `sub=0` turns subfolders off.
    - `filterWorkflows(rows, p, scope)`.
    - `listHref`.
  - `load.ts`: `WorkflowRow.folderId` and `loadFolders`.
  - `actions/workflows.ts`:
    - `moveToFolder({ ids, folder_id })`:
      - one or many, at most 500;
      - whoever may edit the workflows, under row-level security;
      - writes `folder_id` only, so no version is made.
    - `createFolder`, `renameFolder` and `moveFolder`: owners and admins. A taken name goes on the name field, and WF010/WF011 are said in words.
    - `deleteFolder` calls the RPC.
    - `createWorkflow` and `addTemplate` take `folder_id`; Duplicate keeps it. A folder that has gone gives "That folder is not there any more. Reload the page."
  - `common.ts`: messages for WF010 and WF011.
  - `src/components/workflow-folders.tsx` (new):
    - `FolderTreeNav`:
      - `tree`/`treeitem` links with roving tabindex: ↑ ↓, → ←, Home and End;
      - the current folder is brass-soft with `aria-current`;
      - counts per folder, plus All workflows and Not in a folder;
      - the drop targets.
    - `FolderSelect`: the phone's and tablet's "Folder" select.
    - `FolderMenu`: New folder inside, Rename, Move folder…, Delete folder.
    - `FolderNameDialog`.
    - `MoveDialog`: indented radios, "Now here" disabled, "New folder here" for owners and admins, error inside the dialog.
    - `SaveIn` for the start page.
  - `workflow-list.tsx`:
    - Folder panel and content grid at ≥1280 px; breadcrumbs (`nav "Folder path"`); the folder's h2 and summary.
    - A tick column and the bulk bar, whose row is kept as the run log's is: "n selected · Move to… · Clear the selection".
    - Rows drag onto the tree (the ticked set when the row is ticked).
    - The row menu's "Move to…" replaces the folder items. The folder group headings are gone; a row in another folder says "In Facebook ads".
    - Empty-folder state.
    - Delete with contents: "Move them up and delete the folder", then the list goes to the parent folder.
  - `ListFilters`: hidden folder; the search placeholder "Search in <folder>"; "Include subfolders" (only when the folder has subfolders).
  - `workflows/page.tsx`: folders, scope, view counts inside the folder, and New workflow carrying `?folder=`.
  - `workflows/new/page.tsx`, `template-gallery.tsx` and `trigger-picker.tsx`: "Save it in" (the folder in the address) is passed to Use this and to Build your own.
  - `globals.css`:
    - `.folder-item`;
    - the ticked-row tint;
    - `.wf-pick`;
    - the mobile grid with a tick column (the `wf-group` rules removed).
- **Tests**
  - Unit: `tests/unit/automation/folders.test.ts` (new); `list-filter.test.ts`, `actions/workflows.test.ts`, `gallery.test.ts` and `load.test.ts` updated.
  - e2e `workflows.spec.ts`:
    - the Task 78 test is now search and views only;
    - 2 new folder tests;
    - list cell indices shifted for the tick column;
    - the menu items list changed;
    - the line-break carry.
  - `agency-os.spec.ts`: cell indices.

## Tests (exact counts, final runs)
- `npm run test:db`: PASS, 103 files, 5045 tests.
- Unit (`vitest run`): 207 files, 4993 passed.
- `npm run test:int`: 52 files, 515/515 passed.
- typecheck: clean.
- Lint: 0 errors, 1 warning (`mock-src/partners.mjs`, not mine).
- `next build`: compiled.
- `gen:types`: no diff after the migration commit.
- e2e `workflows.spec.ts`:
  - 49/49 (cold);
  - 49/49 again on a warm `.next`;
  - after the last polish commit, `workflows` + `agency-os` together 56/56.
- e2e `design` + `navigation`: 49/49.
- One run of the full workflows spec failed at "at 375 px a text step's sheet…" (a dialog still open after Escape; builder code this task does not touch). Alone it passed, and it passed in the three later full runs.
- `npm run demo:reset`: done. The database was reset once (`supabase db reset`) and `npm run demo:seed` was run after it.

**Seen failing first:**
- e2e line break: on the old code, the cut-then-paste gave "…welcome.Reply STOP…".
- `gallery.test` `agencyOnlyKeys`: not a function.
- pgTAP `workflow_folders.test.sql` before the migration: planned 41, ran 0. After it, 12 failures from the label spelling rule (`min()` picked "leads"); fixed to the oldest workflow's spelling.
- `list-filter.test`: 2 failed before the folder-id rules.
- `actions/workflows.test`: 6 failed before the actions.
- Full test:db: `rls`, `access`, `schema` and `workflow_trash` failed until they knew the new table and the removed `folder` grant.
- `folders.test.ts` was written right after `folders.ts` and passed on its first run.
- The e2e folder tests were written with the UI. Fixed on the way:
  - focus was lost after Move, because the dialog's focus return ran after the announcement; the dialog now closes before the sentence;
  - radio names needed `exact`;
  - a navigation wait.

## Screenshots (`LEDGER\design\built\97\`, from a temporary spec, deleted and never staged)
- `folder-panel-1440.png`
- `nested-breadcrumbs-1440.png`
- `nested-breadcrumbs-390.png`
- `move-to-dialog-1440.png` (with "New folder here")
- `move-to-dialog-390.png`
- `bulk-move-1440.png`
- `delete-with-contents-1440.png`
- `delete-with-contents-390.png`
- `phone-folder-select-390.png`
- `phone-folder-select-full-390.png`

## Deviations from the mock
1. **The tree's New folder opens a dialog.** It has a name field and "Put it in", defaulting to the current folder. The folder's own menu offers "New folder inside".
2. **The folder's actions are in one menu** (New folder inside, Rename, Move folder…, Delete folder), not on each tree item. A treeitem cannot hold buttons.
3. **"Include subfolders" sits in the filter row** and shows only when the folder has subfolders.
4. **The status sentence is the list's existing notice line**, above the bulk bar, and it takes focus.
5. **The delete dialog says what the folder holds in total** ("4 workflows and 2 subfolders"), not "1 workflow … with 5 more inside them".
6. **The phone's pinned button stays "New workflow"**, not "New workflow here". It still saves into the folder.
7. **Group headings by folder are gone**, replaced by the tree and an "In <folder>" line on rows from another folder.
8. **Dropping a folder onto "All workflows" moves it to the top.** Folder drags are for owners and admins only.

## Concerns
- **A React "unique key" warning exists before this task.** It is a dev-only browser warning, seen 2–3 times per full run and attributed to WorkflowList from WorkflowsPage. With the pre-97 list and page checked out, `agency-os.spec` shows the same warning, attributed to ListFilters' select. Its cause was not found, and it did not reproduce in an isolated run.
- **The phone's Folder select navigates on change**, like the existing trigger select. It changes the list shown, not the page.
- **`workflows.folder` is kept but no longer written.** Drop it in a later task.
- **`position` is stored but no screen reorders folders yet.** Siblings sort by name.
- **Drag and drop is HTML5 and only for pointer devices.** Touch and keyboard users use Move to… (WCAG 2.5.7).
- **The approval-lane "then stops" wording has no e2e check**, because approvals cannot be added from the picker. The change is one ternary in `flow.tsx`.
- **New migration 20261014205808.** Lane 2's cherry-picks must stay re-stamped after it.
- **The demo seed makes no folders.**
- **`.superpowers/.../partner-portal-spec.md` shows as modified** in the worktree. It is not this task's and was left alone.

# Task 97 review: workflow folders (EN206) + the 95-3 re-review carries

Scope: commits 093c7a65, 016246bd, 8d220dc0, 7d53723a and caf37a9e (base 8b70a53a).

How it was checked:
- Read-only. No suite was re-run, and the database was not touched.
- I read the brief, the report, the 95-3 re-review and the migration line by line.
- I read the app diff with `git diff 8b70a53a..caf37a9e` and the new `workflow-folders.tsx` in full.
- I read the pgTAP and e2e test lists.
- I compared the mock PNGs in `design\mocks\folders\` with the screenshots in `design\built\97\`.
- Skills: security-review, impeccable (critique).

## Verdict: **Changes needed** (one Important item, plus small Minors to fix in the same round)

The database work is solid. The UI matches the mock closely. Only the delete question's wording blocks approval.

## What holds (checked)

### RLS on `workflow_folders`
- Select uses `accessible_client_ids()`. Insert and update use `admin_client_ids()`, both in USING and in WITH CHECK (migration l.85-91).
- Members have no DELETE grant and there is no delete policy.
- Column grants: insert on `(client_id, parent_id, name, position)`; update on `(parent_id, name, position)`. `client_id` cannot be changed.
- pgTAP covers these cases:
  - staff read their own folders and are refused create, rename, delete and a direct delete;
  - an owner without MFA is refused;
  - an admin cannot insert under another client's folder;
  - another agency's owner cannot delete.

### Crossing clients
- `parent_id` is a composite FK `(client_id, parent_id)`, and `workflows.folder_id` is a composite FK `(client_id, folder_id)` with `on delete set null (folder_id)`.
- So Move to…, the bulk bar, a drop and `createWorkflow`/`addTemplate` cannot put a workflow in another client's folder. The database refuses it with 23503, and the app says "That folder is not there any more".
- pgTAP l.84 covers it.

### SECURITY DEFINER functions
- `workflow_folders_check`, `workflow_folders_from_labels` and `workflow_folder_delete` all use `set search_path = ''`.
- Execute is revoked from public and anon.
- The delete RPC is granted to authenticated only.
- There are no overloads.
- The delete RPC reads the folder past RLS. It calls `require_client_admin` before it does anything, so a folder that does not exist and one out of reach are refused the same way.

### Depth ≤ 3 and no loops, enforced in SQL
- The ancestor walk catches a folder put inside itself or a descendant (WF011).
- Ancestors + 1 + the deepest level below is at most 3 (WF010).
- A per-client advisory lock makes concurrent moves take turns.
- Client-side, `canMoveFolder` and `canAddFolder` use the same arithmetic.

### Delete moves the contents up one level
- It runs in one function, so it is one transaction.
- Subfolders and workflows (Deleted ones too) go to the parent. A name clash rolls back everything (23505, said in words).
- It writes an audit row and deletes no workflow. Tests at l.126-144 cover it.

### The old labels
- They become folders: one per client and label (case-insensitive), spelled as on the oldest workflow. Running it again adds nothing.
- `workflows.folder` stays readable, and its write grant is withdrawn. No code path writes it any more; I grepped `src`, `scripts` and the migrations.
- No committed migration was edited: the stat shows only the new file.
- send_gate, call_record and health_check are not re-created.

### Moving a workflow makes no version
- `moveToFolder` writes only `folder_id`, under `workflows_update` RLS (`deleted_at is null`).
- pgTAP l.79-81 checks that `updated_at`, the draft and the version count stay the same.

### Brief items 2–7
All are present:
- tree, phone select, breadcrumbs, counts that include subfolders;
- New folder, Rename, Move folder, Delete with contents;
- a drag onto a folder, Move to… with "New folder here", the bulk bar kept in its row;
- search, views and counts scoped to the folder, "Include subfolders";
- "Save it in" on the start page, and Duplicate keeps the folder;
- plain words.

### The 95-3 carries
All three are addressed:
- **Cut or copy keeps the line break:** `clipped()` applies the filler rule only when the selection reaches the end of the field, and there is an e2e check for Shift+↓.
- **"then stops":** `flow.tsx:311`. An approval's lanes always end the run, so `closes` is the right test.
- **The ready-made count:** `countNotAdded` drops `agencyOnlyKeys` unless the client is the agency's own, with a unit test.

## Findings

### Critical
None.

### Important

**I1. The delete question miscounts what moves to "Not in a folder"** (`src/components/workflow-list.tsx:426-434`; this is deviation 5)
- `folderSummary(node)` uses `node.total`, which includes the workflows inside the subfolders. The next sentence says those workflows move to "Not in a folder".
- Failure scenario, from the built screenshot `delete-with-contents-1440.png`:
  - The dialog says "Leads holds 4 workflows and 2 subfolders. Its workflows and subfolders move up one level, to **Not in a folder and the top of the folder list**."
  - Only Speed to lead goes to Not in a folder. The 3 others stay inside Facebook ads, Spring promo and Website form.
  - An owner reads that 4 workflows will lose their folder and either cancels a safe delete or expects a mess.
- This is a destructive action's only explanation, in an area Renan already finds confusing (ux-priority).
- The mock had the split right: "1 workflow and 2 subfolders, with 5 more workflows inside them".
- **Fix:** say what goes where, using `node.own` and the subfolder names. For example:
  > "Speed to lead goes to Not in a folder. Facebook ads and Website form (with the 3 workflows in them) move to the top of the folder list. No workflow is deleted."

  For a nested folder:
  > "… go into Leads."

  Drop the bolded "Not in a folder and the top of the folder list" phrase. Add one unit or e2e assertion on the sentence.

### Minor

**m1. A folder tree with no Tab stop** (`src/components/workflow-folders.tsx:73`)
- `tabKey` falls back to `here`. When the current folder sits inside a collapsed parent, neither `focusKey` nor `here` is rendered, so no treeitem has `tabIndex=0`. The tree then cannot be reached with Tab.
- Scenario: in Safari, which does not focus a link on click, a user inside Spring promo clicks the chevron on Leads to collapse it, then Tabs to the tree. The tree is skipped.
- **Fix:** fall back to the nearest visible ancestor of `here`, else `items[0]`.

**m2. Subfolder groups are not owned by their treeitem** (`workflow-folders.tsx:192`)
- The `ul role="group"` is a sibling of the `<a role="treeitem">` because `li` has `role="none"`. Screen readers therefore attach the group to the tree, not to its parent folder, so the "n of m" announcements can be wrong. `aria-level` hides most of it.
- **Fix:** give each group an id and set `aria-owns` on the treeitem. This is the APG navigation-treeview pattern.

**m3. Everyone with folders but no workflows sees "No workflows match. Change the search or the filters above."** (`workflow-list.tsx:220-229`)
- The condition `total === 0 && !folders?.records.length` skips the empty state once a folder exists.
- Scenario: an owner moves every workflow to Deleted and keeps the folders. At All workflows, with no filter set, they are told to change filters.
- **Fix:** use `total === 0 && place.kind === "all"` for the EmptyState branch.

**m4. The same instruction appears twice on desktop** (`workflow-folders.tsx:224`, `workflow-list.tsx:850`)
- The tree's footer says "Drag a workflow onto a folder, or tick it and press Move to…".
- The kept bar row says "Tick workflows to move them, or drag them onto a folder."
- That is redundant noise in the area Renan finds confusing.
- **Fix:** keep the bar's sentence, which is the run-log pattern, and drop the tree's footer.

**m5. No focus ring in forced colours** (`globals.css:332`)
- `.folder-item` sets `outline: none` and shows focus with `box-shadow`. Windows High Contrast removes box-shadow, so the focused treeitem has no indicator (WCAG 2.4.7).
- **Fix:** use `outline: 2px solid transparent; outline-offset: -2px` in place of `outline: none`.

**m6. The delete RPC reads the folder before it takes the client lock** (migration l.139-141)
- Scenario: admin A moves Leads into Billing while admin B deletes Leads. B read `parent_id = null` before A committed, so B moves Leads' contents to the top instead of into Billing.
- Separately, a delete (which holds the advisory lock, then row-locks the subfolders) and a concurrent move of one of those subfolders (row lock first, then the advisory lock in the trigger) can deadlock. Postgres aborts one with 40P01, said as "Could not … Please try again."
- Both cases are rare and nothing is lost.
- **Fix** in the next migration that touches folders: `select … for update` on the folder, which also matches the trigger's lock order. A committed migration must not be edited.
- **Carry to Task 92.**

**m7. The chevron's hit area is 16 px inside the link** (`workflow-folders.tsx:173-183`)
- A near miss opens the folder instead of collapsing it (WCAG 2.5.8 spacing).
- **Fix:** give it 24 px. **Carry to Task 92.**

**m8. Status sentences put workflow names in without marks**
- Example: "Moved Speed to lead to Leads." This matches the existing list sentences.
- **Carry to Task 92's copy pass**: quote names or set them in bold.

**m9. Dragging rows from another tab**
- Dragging rows from one client's tab onto "Not in a folder" in another client's tab takes them out of their folder. The user may edit them, and the status line says so.
- **Accept.** Optionally pass `client_id` to `moveToFolder`/`moveFolder` and filter on it.

## Rulings on the report's concerns

| Concern | Ruling |
|---|---|
| React "unique key" warning (exists before this task) | Accept now. Carry the hunt to Task 92. |
| Phone Folder select navigates on change | Accept: it follows the trigger-select precedent. Carry to Task 92: on Windows Chrome, arrowing a closed select fires `change` on each press, so each arrow loads a folder and adds a history entry. Revisit both selects together. |
| `workflows.folder` kept, not written | Accept. Carry "drop the column" to Task 92. |
| `position` stored, unused | Accept. |
| Drag and drop is pointer-only | Accept. Move to… and the bulk bar meet WCAG 2.5.7. |
| No e2e check for "then stops" in an approval lane | Accept: one ternary, and approvals cannot be added from the picker. |
| New migration 20261014205808, Lane 2 re-stamp | Accept. Controller note: Lane 2 cherry-picks stay stamped after it. |
| Demo seed makes no folders | Carry to Task 92: the demo should show folders, because Renan judges by the demo and screenshots. |
| `partner-portal-spec.md` modified | Accept: not this task's file. |
| Deviations 1–4 and 6–8 | Accept. Each is reasoned and matches the mock's intent. |
| Deviation 5 (delete dialog counts the total) | **Fix now**: this is I1. |

## Fix-round list
1. **I1:** rewrite the delete question to say what goes where (own workflows vs subfolders and the workflows inside them, and the destination in plain words), with one test on the sentence.
2. **m1:** the tree's Tab stop falls back to a visible item.
3. **m2:** `aria-owns` from each treeitem to its group.
4. **m3:** the EmptyState shows when the client has no workflows, even with folders.
5. **m4:** drop the tree footer hint.
6. **m5:** a transparent outline on `.folder-item` for forced colours.

Carry to Task 92: m6, m7, m8, dropping `workflows.folder`, the select-on-change behaviour, the React key warning, and demo-seed folders.

### Task 97: Workflow folders (Ruling EN206; LANE 1, after 95-3)

**Today:** `workflows.folder` is a free-text label (≤60 chars), one level; a folder exists only while a workflow carries its label; it is made by moving a workflow ("New folder…" in a row menu); `moveToFolder` changes only the folder (no new version) — keep that property.

**Build (design pass first — impeccable, Operate; mock in LEDGER\design\mock-workflow-folders.html + PNGs at 1440/390, matching the 95 list's look):**
1. **Folders as records:** `workflow_folders` (client conventions; `name` 1–60 chars, unique per parent case-insensitive; `parent_id` for subfolders up to 3 levels; `position`; created_by/at); `workflows.folder_id` (FK set null); migrate every existing label to a folder record (one per distinct label per client) and keep `workflows.folder` readable until the code no longer uses it, then stop writing it (do not drop the column in this task). RLS: members of the client read; owners/admins create/rename/move/delete folders; anyone who may edit a workflow may move it (as today).
2. **Folder panel** beside the list (desktop: left column with the tree, counts per folder incl. subfolders, "All workflows", "Not in a folder"; phone: a "Folder" selector at the top), keyboard-navigable tree (tree/treeitem semantics), current folder highlighted, breadcrumbs "Workflows › Leads › Facebook ads" in the list header.
3. **Manage folders:** New folder (empty allowed), Rename, Move folder (to another parent, depth ≤3), Delete (only empty folders delete directly; a folder with contents asks: "Move its workflows and subfolders up one level" — never deletes workflows), drag a folder onto another.
4. **Move workflows:** drag and drop a row (or several) onto a folder; a keyboard/touch "Move to…" dialog with the folder tree and "New folder here"; tick boxes + a bulk bar "Move n to…" (respecting the 95-3 run-log bulk-bar pattern); focus returns sensibly; a status line says what moved.
5. **Search and filters work inside the current folder** (with an "Include subfolders" default on); tabs counts reflect the folder.
6. **Start page and Duplicate:** "Use this" can pick a folder (defaults to the current folder when coming from one); Duplicate keeps the folder.
7. **Words:** plain ("Folder", "Move to…", "Not in a folder"); no GHL wording.

**Tests:** pgTAP (migration of labels; depth ≤3; unique names per parent; delete-with-contents moves up and deletes no workflow; RLS by role; moving a workflow creates no version); unit (tree building, breadcrumbs, counts); e2e (create, rename, nest, drag a workflow in, keyboard Move to…, bulk move, delete with contents, phone selector; axe).

**Rules:** no engine change; never re-create send_gate/call_record/health_check; migrations via `npx supabase migration new`, newest bodies, grants restated, no overloads.

**First commit (from Task 95-3's re-review):** cut/copy of a whole line keeps its line break (apply the filler rule only when the selection reaches the end of the field; one e2e check); in an approval's timeout lane, a "Go back" to a step inside the lane reads "then stops"; the list's "n more ready-made workflows" excludes the agency-only template for clients that are not the agency's own.

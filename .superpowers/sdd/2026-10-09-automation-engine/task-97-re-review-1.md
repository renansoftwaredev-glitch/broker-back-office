# Task 97 re-review 1 (fix round 1)

Scope: I1, m1–m5 and the demo-seed folders from `task-97-review.md`, plus any breakage in commits 5768f9ca and efd360dd (on top of caf37a9e).

How it was checked:
- Read-only.
- `git diff caf37a9e..efd360dd`, the fix report, and the re-shot screenshots `delete-with-contents-390.png` and `folder-panel-1440.png`.
- No suite was re-run.

## Verdict: **Approved**

## Finding verdicts

### I1 (the delete question): ADDRESSED
- `deleteWords` (`src/lib/automation/folders.ts:88-100`) builds the question in separate sentences:
  - where the folder's own workflows go, using `node.own`: "to Not in a folder" at the top, "into <parent path>" when nested;
  - where its subfolders go, with the workflows inside them, using `child.total`: "to the top of the folder list" or "into <parent path>";
  - then "No workflow is deleted.";
  - an empty folder gives just "It is empty.".
- Each case is right:

  | Case | What it says | Where it is checked |
  |---|---|---|
  | Nested folder | "Its 2 workflows go into Leads." / "Spring promo (with the 1 workflow in it) moves into Leads." | unit test |
  | No workflows of its own | Only the subfolder sentence | unit test, "Old moves to the top…" |
  | No subfolders | Only the own sentence | code path at l.93 |
  | Subfolders with no workflows | Leaves out the "(with …)" part | unit test |
  | Singular and plural (goes/go, moves/move, it/them) | Agree | unit test |
  | Three names | "A, B and C" | unit test |

- The dialog (`workflow-list.tsx:426-431`) renders one `<p>` per sentence. The misleading bold phrase is gone.
- The e2e test asserts all three sentences in the real dialog.
- `delete-with-contents-390.png` reads "Its 1 workflow goes to Not in a folder. / Facebook ads and Website form (with the 4 workflows in them) move to the top of the folder list. / No workflow is deleted."

### m1 (the Tab stop): ADDRESSED
- `workflow-folders.tsx:73-81`: `tabKey` is the last-focused item if it is shown, else `here`, else the nearest shown ancestor, else `items[0]`.
- A root is always shown, so a folder place always resolves to an item. "All workflows" and "Not in a folder" are always shown.

### m2 (`aria-owns`): ADDRESSED, no duplicate owner
- `workflow-folders.tsx:167` sets `aria-owns` on the treeitem only while its group renders (`isOpen && children`).
- l.202 gives that group the matching id, `${titleId}-g${key}`. The id is unique per item, and each group has exactly one owner.
- The group's DOM parent is an `li` with `role="none"`, which is presentational, so the only owner the accessibility tree sees is the treeitem.
- This matches the APG navigation-treeview pattern.

### m3 (the empty state): ADDRESSED
- `workflow-list.tsx:220` checks `total === 0 && place.kind === "all"`. A client with folders but no workflows now gets "Nothing runs on its own yet", and a folder place still gets its own empty state.

### m4 (the hint said twice): ADDRESSED
- The tree's footer hint is removed. The bar row keeps its sentence (`folder-panel-1440.png`).

### m5 (forced colours): ADDRESSED
- `globals.css:332-334` uses `outline: 2px solid transparent; outline-offset: -2px`.

### Demo-seed folders: ADDRESSED, local only
- `seedFolders` (`scripts/seed-demo.ts:643-656`) runs inside `main()` after `localServiceClient()`, which stops before anything is written unless the Supabase URL is localhost, 127.0.0.1 or [::1] (l.3, l.952).
- It writes through the demo owner's session, so RLS applies and folders are made as on the Workflows page.
- A missing parent or template stops the seed (`missing`). The count of moved workflows is checked.
- `demoFolders` (`scripts/demo-data.ts:1555-1563`) gives folders only to northside and clearflow, with one subfolder. A unit test covers it.

## New findings

### Critical / Important
None.

### Minor

**n1. The status line after a delete still uses the old wording**
- Where: `workflow-list.tsx:418`.
- It says "Its workflows and subfolders moved up to the top." even when the folder had only one of the two.
- "the top" is vague for workflows, which went to Not in a folder.
- **Fix:** build it from the same parts as `deleteWords` (for example "Deleted the folder Leads. Speed to lead is now in Not in a folder; Facebook ads and Website form are at the top."). **Carry to Task 92's copy pass.**

**n2. "Not in a folder" with no workflows at all says "Every workflow is in a folder."**
- Where: `workflow-list.tsx` empty-folder branch.
- It only happens when the client has no workflows and the user opens that place.
- **Accept**, or carry to Task 92 alongside n1.

## Carries (unchanged from the review)
- To Task 92: m6–m9, dropping `workflows.folder`, the select-on-change behaviour, and the React key warning.
- Demo folders are done here, and n1 and n2 are added to the carries.

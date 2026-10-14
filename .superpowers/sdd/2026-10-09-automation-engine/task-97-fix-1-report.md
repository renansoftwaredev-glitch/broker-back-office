# Task 97 fix round 1 report (task-97-review.md: I1, m1–m5, plus folders in the demo)

**Status: DONE**

Branch feat/automation-engine, not pushed.

## Commits
- `5768f9ca` fix(workflows): the delete question says what goes where; the folder tree always has a Tab stop and owns its groups; no folder hint twice (Task 97 fix round 1)
- `efd360dd` feat(demo): Northside and Clearflow open with workflow folders and a subfolder (Task 97)

## Fixes
- **I1. The delete question.**
  - New `deleteWords(tree, node)` in `src/lib/automation/folders.ts`. It says:
    - where the folder's own workflows go: "Its 1 workflow goes to Not in a folder." or "… go into Leads.";
    - where its named subfolders go, with the workflows inside them: "Facebook ads and Website form (with the 4 workflows in them) move to the top of the folder list." or "… move into Leads.";
    - then "No workflow is deleted.";
    - an empty folder reads "It is empty.".
  - The dialog in `workflow-list.tsx` shows one paragraph per sentence. The bolded "Not in a folder and the top of the folder list" phrase is gone.
  - Tests:
    - a unit test covers a top-level folder, a nested one, a subfolder with no workflows, an empty folder and a list of three names;
    - the e2e test checks the three sentences in the real dialog.
- **m1. Tab stop.** The tree's Tab stop is the item last focused, then the current one, then its nearest visible parent, then the first item.
- **m2. Groups.** Each subfolder `group` has an id. Its treeitem has `aria-owns` pointing to it while it is open.
- **m3. Empty state.** The "Nothing runs on its own yet" EmptyState now shows whenever the client has no workflows (at All workflows), even when it has folders.
- **m4. Footer hint.** The tree's footer hint is removed. The bulk bar row keeps its sentence.
- **m5. Forced colours.** `.folder-item` has `outline: 2px solid transparent; outline-offset: -2px` in place of `outline: none`, so forced-colours mode draws a focus ring.
- **Demo folders.**
  - `scripts/demo-data.ts` has a new `demoFolders(client)`. Northside and Clearflow get:
    - Leads (Speed to lead), with the subfolder Missed calls (Answer a missed call);
    - Appointments (Appointment reminders, No-show rebook);
    - Billing (Invoice chaser, Payment receipt).
  - `scripts/seed-demo.ts` has a new `seedFolders`. It runs as the demo owner, as the Workflows page does: a folder insert, then `folder_id` on the workflows. The seed stops if a template is missing.
  - The seed prints "Workflow folders: …" for each client.
  - `docs/demo.md` says what the demo shows.
  - Unit test: only the two trade clients have folders, with exactly one subfolder; each folder holds templates their pack installs; parents come first; no workflow is in two folders.

## Tests (exact counts)
- `npm run test:db`: PASS, 103 files, 5045 tests.
- Unit (`vitest run`): 207 files, 4995 passed.
- `npm run test:int`: 52 files, 515/515 passed.
- Typecheck: clean.
- Lint: 0 errors, 1 warning (`mock-src/partners.mjs`, not mine).
- `next build`: compiled.
- `gen:types`: no diff.
- e2e `workflows` + `design` + `navigation` in one run: 98/98 passed. That includes the three folder tests, which had also passed on their own (3/3) right after the change.
- `npm run demo:reset`: done. Its log shows the folders on Northside and Clearflow and "none" on the other clients.
- **Seen failing first:** the `deleteWords` unit test, because the function was missing. The demo-folders unit test was written with its function and passed on its first run.

## Screenshots (re-shot into `LEDGER\design\built\97\`, by a temporary spec, deleted and never staged)
- `delete-with-contents-1440.png` and `-390.png`, with the new sentences.
- `folder-panel-1440.png`, `nested-breadcrumbs-1440.png` and `-390.png`, with no tree footer.
- `move-to-dialog-1440.png` and `-390.png`.
- `bulk-move-1440.png`.
- `phone-folder-select-390.png` and `phone-folder-select-full-390.png`.

## Notes
- The pre-existing React "unique key" dev warning still shows in the e2e server log. Its hunt is carried to Task 92 by the review.
- m6–m9 are carried to Task 92 as the review ruled. The demo-seed folders are done here, as the coordinator asked.
- `design\partner-portal-spec.md` was not touched.

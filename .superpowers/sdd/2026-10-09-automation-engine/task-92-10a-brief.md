### Task 92-10a: Workflow folders polish (LANE 2)

**Why.** Renan finds the workflows screens confusing (memory "UX priority"). The folders that Task 97 shipped have known gaps in locking, accessibility and wording.

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200):
1. Run `git fetch origin`.
2. Run `git switch -c feat/lane2o origin/feat/lane2n`. The base is the head of the Merge 92-10b branch; the controller gives the exact sha in the dispatch.
3. Run db reset, then seed:packs, then demo:seed.

**Source of truth:** the rows in LEDGER\task-92-plan.md: C61, C62, C63, C64 (optional; do it, it is small), C65, C66, C67, C69, C70, and C104 (check only). Read each row's cited Task 97 review (task-97-review.md and its re-review) for its exact scenario.

**Files:**
- `src/components/workflow-list.tsx`
- `src/components/workflow-folders.tsx`
- the folder actions in `src/lib/actions/workflows.ts` (`moveToFolder`, `moveFolder` and folder delete only)
- one migration: `npx supabase migration new workflow_folders_polish`
- `src/lib/database.types.ts` (gen:types)
- `tests/e2e/workflows.spec.ts` (the folder tests only)

**Rows, in short:**
- **C61:** folder delete takes the client lock first, then reads the folder (`select … for update`), so it cannot deadlock (40P01) with a move. Re-create the function from its NEWEST body, with grants restated. Write a pgTAP test, or a two-session probe in the report if one session cannot reach the race (as Task 78 M4 did).
- **C62:** the folder chevron's hit area is at least 24×24 px (WCAG 2.5.8).
- **C63:** status sentences put workflow names in quotes.
- **C64:** moving rows by drag passes `client_id`, and the server refuses a workflow of another client the same way as an unknown one.
- **C65:** drop the `workflows.folder` column. It is kept but no longer written. First prove that nothing reads it: grep the code, every SQL function's newest body, the views, packs, `apply_pack` and the demo seed. Then regenerate types.
  - Release note: name the dropped column in the report, for Release 5's notes.
- **C66:** on Windows Chrome, the phone Folder select and the trigger select navigate on every arrow key. Navigate only on a committed change (blur or Enter), or use a button-driven pattern. It must still work without a mouse.
- **C67:** find and fix the React "unique key" dev warning. Find it in the e2e server log.
- **C69:** the delete status line says what actually moved: workflows, folders or both.
- **C70:** "Every workflow is in a folder." must not show when the client has no workflows; show the empty state instead.
- **C104 (check only):** after a failed Switch, focus stays on the Switch. Fix it only if it fails.

**Rules:**
- Plain words. Never use AI or tool names. Every string passes `claimProblems`.
- Migrations only via `npx supabase migration new`. Re-create functions from their NEWEST bodies, with grants restated; no overloads.
- Hands off:
  - the engine SQL, `step.ts` and `run.ts`;
  - the conversations files, `nav.ts` and the shell reads (lane 1's Conversations);
  - the builder words that 92-10b just changed (`describe`, `catalog`, the pickers and `step-card.tsx`), except where a row needs them.
- Never run `git add -A`. Never stage `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.
- Use one commit per row or group.
- Never run unit and e2e at the same time. If lane 1 is gating, wait or run focused files. The gate must pass on the FIRST run; a failure is a finding to name, not a silent rerun.

**Screenshots:** take before and after shots of the Workflows list with folders, at 1440 and 390, into LEDGER\design\built\92-10a\.

**Gate, run each once:**
- test:db
- unit
- int
- typecheck
- lint
- build
- gen:types (one expected diff: the dropped column)
- the e2e specs for workflows, templates and design
- demo:reset

**Report:** LEDGER\task-92-10a-report.md, with:
- a table of row | what changed | file:line;
- the proof that C65's column has no readers;
- the commits and the counts.

Push feat/lane2o when the gate is green.

### Task 92-11: Documents and storage (LANE 2)

**Why.** Files we no longer need must leave Storage (privacy), the contracts list must not come up empty, and the document writer has two accessibility gaps.

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (563xx, app 3200):
1. Run `git fetch origin && git switch -c feat/lane2s origin/feat/automation-engine`. The base is 3d601b0e; stop if it is anything else.
2. Run db reset, then seed:packs, then demo:seed.

**Rows (LEDGER\task-92-plan.md; read each cited review: Task 88's fix-1 report and re-review 1; ledger line ~576 for C115):**
- **C72:** superseded written-template PDFs stay in the vault, hidden. Delete one when no signing request uses it any more.
  - Do it in the same transaction as the supersede, or in a nightly sweep. Pick one and say why.
  - Delete the Storage object as well as the row.
  - Never delete a file a sent, signed or pending request still points at.
- **C73:** the written-files filter runs after `.limit(50)` (`src/lib/data/load.ts:~195-199`), so the contracts list can come up empty. Filter in the query, before the limit. Test it with 60 rows where the first 50 are filtered out.
- **C74:** when Escape closes a panel in the document writer's toolbar, the roving tabindex returns to the button that opened it (`document-writer.tsx` `closeMenu`).
- **C75:** the unprintable-characters note is a polite live region (`document-writer.tsx:~595-599`); fix the chip paste-text nit the review names.
- **C115:** a purged client's vault files leave Storage too.
  - The client purge job removes the client's Storage objects through the Storage API with the service role, in batches, and is idempotent: a re-run finishes a partial purge.
  - Find the purge in the code first, and list what it deletes today.
  - Never touch another client's files: scope every path by client id, and test that.
  - Record counts only in the audit, never file names.
  - If the purge is SQL-only, add the Storage removal as a step of the job that calls it, or a follow-up job. Say which.

**Rules:**
- Privacy first. Deleting is irreversible, so each delete path needs a test that proves it never removes a file still in use or another client's file.
- Migrations only via `npx supabase migration new … </dev/null`. Re-create functions from their NEWEST bodies, with grants restated; no overloads.
- The service role is used only where the admin-client guard allows it. Add the new use to its list with a reason.
- No AI or tool names in client-facing text. Plain words.
- Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.
- EN268/EN292: every full suite (test:db, int, build and e2e) takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` (holder, suite and start time), and waits while another holder has it.
- Never run unit and e2e at the same time. A failure is a finding, not a silent rerun. Under load, sample the CPU, run each failed file alone once, and report with the evidence.

**Gate, run each once:**
- test:db
- unit
- int (verbose reporter to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for signing (all six), vault and clients-contacts, under the lock
- demo:reset

**Report:** LEDGER\task-92-11-report.md, with a table of row | what changed | file:line, the delete-safety tests, the commits and the counts. Push feat/lane2s when green.

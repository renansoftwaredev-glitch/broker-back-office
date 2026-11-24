# Merge gate: Phase 3 with origin/main (ruling FR-ak)

Renan said "merge" on 2026-11-23. The integration line is origin/main (d02bc7c0, release 10.19, today). It already has next 16.4.6, the Next.js security fix. This branch forked from f4ee0f35 (release/r10), and origin/main has 562 commits past that point. A trial merge found 18 conflicting files:

next.config.ts, package-lock.json, package.json, playwright.config.ts, src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx, src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx, src/components/app-sidebar.tsx, src/components/funding/package-dialog.tsx, src/components/funding/vault-panel.tsx, src/lib/actions/common.ts, src/lib/ai/step.ts, src/lib/vault/files.ts, supabase/tests/access.test.sql, supabase/tests/rls.test.sql, supabase/tests/schema.test.sql, tests/unit/automation/describe.test.ts, tests/unit/nav.test.ts, tests/unit/vault/files.test.ts.

docs/grants/merge-notes.md lists the shared files and functions the grant work changed, and the rules each side must keep. Read it first.

## Steps

1. **Merge.** In this worktree, on claude/grant-intelligence-8d6ac1, run `git fetch origin main`, then `git merge --no-ff origin/main`. Do not rebase.
   - `supabase/config.toml` is skip-worktree here: its local ports 583xx and project id are never committed. If origin/main changed it, keep its committed content as origin/main has it, then put back the local port and project-id lines. Leave the file skip-worktree again.
2. **Resolve each conflict so that both sides' intent survives.**
   - package.json and package-lock.json: take next and eslint-config-next 16.4.6 from origin/main, and keep every dependency either side added. Then run `npm install` so the lock matches.
   - common.ts CODE_MESSAGES: keep both sides' codes. If origin/main added codes that clash with ours (GR001 to GR059 are the grant module's), report it; never renumber a code silently.
   - The shared test files (access, rls, schema, nav, describe and files tests): keep both sides' entries, with no duplicates (merge notes: one copy of the `grant_research_runs` lines).
   - The rest: read both sides' commits for the file, and keep both behaviours.
3. **Re-stamp our migrations after origin/main's newest.** This is the house rule (see lane commit 1bc61b303, "R5c-4 re-stamp (EN495)").
   - origin/main's newest migration is 20261123103605. Every migration this branch added (`git diff --name-only --diff-filter=A f4ee0f35 HEAD -- supabase/migrations`, about 130 files, 20261113* to 20261115*) gets a new timestamp after it. Keep their relative order and their names after the timestamp, for example 20261124000001_ upward. Rename with `git mv`.
   - Update every reference to an old file name: tests that read a migration by name (for example tests/unit/grants/brief-sql-lists.test.ts), scripts, and docs/grants/merge-notes.md. Grep for each old timestamp.
4. **Shared functions.** Our migrations now run last, so our newest body of any function wins. List every function that both our migrations and origin/main's migrations since f4ee0f35 define or re-create:
   - grep `create or replace function` in `git diff f4ee0f35 origin/main -- supabase/migrations` and in ours;
   - the merge notes name `vault_dispose_due`, `signing_written_sweep`, `vault_document_company_kept`, `purge_deleted_clients`, `vault_document_begin`, `vault_open`, `grant_document_protected`, and the `vault_access_log` reason check.
   For each one, check that our newest body also holds every change origin/main made after f4ee0f35. If it does not, add a new migration, `20261124900000_grants_merge_shared_functions.sql`, that re-creates the function whole with both sides' lines, its security setting, `search_path ''`, revokes and grants. Do the same for any table, check or policy that both sides changed.
4b. **"License" in SQL-made words (the owner's choice, US spelling on screen).** Commit 6f5ce51b changed every TypeScript string. task-license-report.md in this folder lists 9 grant SQL functions whose client-visible words still say "licence", plus the seeded source reason 'No licence'.
   - In one new migration, `20261124900001_grants_license_words.sql`, re-create each of those functions whole from its newest body (after the re-stamp), with its security setting, `search_path ''`, revokes and grants. Change only the visible words to "license".
   - Change nothing the code compares against: an enum value, a reason key, or a string a test or the app matches on as data. Update the pgTAP and other tests that assert those words.
   - Make this its own commit: `fix(grants): US spelling "license" in the database's words`.
5. **Regenerate types.** Run `npm run gen:types` after a clean `npx supabase db reset`.
6. **Runs, from a clean reset and the three seeds** (`npm run seed:packs`, `npm run demo:seed`, `npm run seed:grants`), one at a time:
   - typecheck with NODE_OPTIONS=--max-old-space-size=8192;
   - lint;
   - `npm test`;
   - `npm run test:db`;
   - `npm run test:int -- --maxWorkers=1`;
   - `npm run eval:grants`.
   Rerun a failure alone before calling it real. Known baselines are in docs/grants/merge-notes.md. Fix real failures caused by the merge. If a failure was already red on origin/main itself (judge from the failing test's own history with `git log origin/main -- <test file>` and from whether the merge touched its code; never use git stash), report it and do not fix it.
7. **Do not run the full e2e suite.** The controller runs it with the shared lock after you report. Run only, in one run at 1 worker on ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796: every tests/e2e/grants-*.spec.ts, plus the specs of each conflicted page (contacts, documents, navigation, funding vault).
   - If the webServer stops on the Next.js notice, rerun the same command.
   - Next 16.4.6 should end that notice and the overlay failures. Say whether it did.

## Rules

- Never push. Never run `supabase db push`, `--linked`, `--db-url` or `supabase config push`. Never touch main, the main checkout, staging or any other worktree.
- Commit by path, never `git add -A`, never a bare stash. The merge commit message is `Merge origin/main (d02bc7c, release 10.19) into the grant branch`, followed by a blank line and the Co-Authored-By line. Each later fix is its own commit: `fix(merge): ...` or `chore(db): re-stamp the grant migrations after origin/main's newest`.
- Never read .env.local, .demo/login.md or client-audits/. Never kill a process you did not start. Never touch the e2e.lock file. Never run `next upgrade`.
- Do not dispatch subagents.
- Report to task-merge-report.md:
  - each conflict and how it was resolved;
  - the re-stamp map (old name to new name);
  - each shared function and what was done;
  - the run counts;
  - failures already red on origin/main;
  - anything Phases 4 and 5 must know. Their branches hold our migrations under the old names, and their own migrations (20261120* and others) depend on our tables, so after this re-stamp they must move theirs after ours.

# Fix round 7 for B4, B5 and B6 (small, targeted)

Work in this worktree, branch `claude/grant-operations-p5`, at its tip (fix round 6 ended at `422d4228e`; `4dfa57b7f` adds only ledger files). Read first, in this folder: `review-fix6.md` (full text), `task-b456-fix-6-report.md`, `task-b456-fix-6-brief.md`.

Renan's rule: at every state exactly one next step, by the person it names, at the place it links to, allowed by the database; a waiting step names no one and really ends. Keep this round small: only the lines these findings need.

## Rulings (all FIX, failing test first)
1. **I-1** the id-change check compares with records created before the last **successful** run started (`grant_sources.last_run_started_at`; this run's start when null), so a renumbered source keeps failing every day until the platform team acts. Test: the renumbered portal (and SAM.gov) run twice; the second run still fails; no old record reads `gone`.
2. **m-1** that failure gets its own code (e.g. `ids_changed`), not retried, with its own words on the card, in the failed-job list (`failureWords`, ERROR_WORDS, CODE_NEXT) and in the owner notice (`grant_job_failed`, re-created whole from its newest body in a new migration): "Ask the platform team to check this source's reader." No page says "Nothing to do" for it.
3. **m-2** a grant with no codes and only an adjustable who-may-apply rule gets the WHO_ADJUSTABLE words ("Add a rule that must be met…") and a true explanation. Unit test.
4. **m-3** a page-0 empty answer while the source has stored records is retried once, about an hour later, like a changed total (same `retried` flag and dedupe key). A 404 stays not retried. Integration test.
5. **m-4** `nameless: read.nameless ?? null` (and any other new field read from `grant_record_reads` the same way). Unit test with the field missing.
6. **m-5** the SAM.gov "once only" check fails if the `retried` check is removed (assert on the retry job count or payload, not on the dedupe result).

New migrations only, `20261125005100` and up; never edit a committed migration (G9); never amend a commit. Update the design document rows touched.

## Checks at the end
In ONE run on the final code tip: `npx supabase db reset`, `seed:packs`, `test:db` (all, before the other seeds), then seeds demo, grants, grant-writer, grants-ops, typecheck, lint, `npm test`, `npm run test:int -- tests/integration/grants --maxWorkers=2`, `npm run build`, then at 1 worker grants-sources, grants-research, grants-drafted-rules, release-loops and the full journey (name them). A failure that passes alone is a load flake: name it with its error line.

Rules: stack AI_CRM_Platform_GrantOps (603xx), app 3600, mock ports 4880-4891 as `task-merge-p4-report.md` names them; MAILPIT_URL=http://127.0.0.1:60324; NODE_OPTIONS=--max-old-space-size=8192. Never the full e2e suite, never the e2e lock, never `next upgrade`. No paid or live calls. Never read `.env.local` or `.demo/login.md`. Never push, stash, force, amend, `git add -A`, or touch another worktree or stack. Processes: record the PID of each process you start and stop only those exact PIDs; never a recursive process-tree helper or stop by name. Do not edit progress.md or the review and report files. No subagents. Long commands in the background with a log file. Skills first: karpathy-guidelines, test-driven-development, systematic-debugging, supabase-postgres-best-practices, verification-before-completion.

Commits by path, small logical steps, messages `fix(grants-ops): ...`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Return: status; commits; a table of each ruling with the test that fails without it; decisions with cost if wrong; runs with counts and each failure named with its error line; concerns. You cannot write report files; the controller saves your text.

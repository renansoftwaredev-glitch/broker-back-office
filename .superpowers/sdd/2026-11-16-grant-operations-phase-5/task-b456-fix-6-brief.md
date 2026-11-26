# Fix round 6 for B4, B5 and B6 (last edges of the grant-record cases, and the who-may-apply loop)

Work in this worktree, branch `claude/grant-operations-p5`, at its tip (fix round 5 ended at `933da0461`; later commits add only ledger files). Read first, in this folder: `review-fix5.md` (full text), `task-b456-fix-5-report.md` (the table of 8 record cases), `task-b456-fix-5-brief.md`. Design: `docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md`.

Renan's rule: the operator knows nothing about grants. At every state there is exactly one next step, the person it names can do it, at the place it links to, and the database allows it. A waiting step names no one and really ends on its own. Least code; prove each case with a test.

## Rulings (all FIX, failing test first)
1. **I-1 the who-may-apply loop.** When a hard who-may-apply rule exists but is not approved, the engine does not push "Add a rule saying who may apply"; the pending rule's own finding ("Approve or reject this rule", cause `rule_pending`, owner or admin, requirements page) is the step. Check the same for grants with no codes ("Add a rule saying who may apply" while a pending rule exists). Bump `ENGINE_VERSION` (nothing is live). Tests: `decide` and `checkNeeds` for both.
2. **m-1 a SAM.gov run is whole.** Keep page 1's `totalRecords` in the job; fail the run with `shape` when a later page's total differs, or when `totalPages` is not `ceil(totalRecords / pageSize)`. Send a stable sort if the SAM.gov API takes one (read the recorded fixtures and `sam-listings.ts`; if it takes none, say so). The portal sorts by PortalID instead of `_id` (check CKAN `datastore_search` `sort` in the recorded fixtures and connector; keep the stand-ins in step).
3. **m-2 an id format change is no success.** At a run's end, when it listed listings but marked none of the source's stored records seen, while the source holds stored records, the run fails with `shape` (no success).
4. **m-3** `grant_opportunities_seen` raises 22023 unless the key is `sam_listings` or `ca_grants_portal` and the list holds at most 1,000 ids (check the page size each sync sends fits).
5. **A total that changed mid-run** (the portal, and SAM.gov after ruling 2) is retried once, about an hour later the same day, instead of never; a second failure that day stays failed. So a daily portal reload during the 09:30 UTC run does not fail every day. Other `shape` failures stay not retried.
6. **A permanent row with no id**: the Sources card shows how many listings had no id at the last sync (it may already), and case 6's words for "not listed while the run had id-less listings" say so ("…had N listings without an id…"), so the platform team can see it.
7. **m-4 tests**: a record seen only by a later failed run (reads unread); a listing the database refuses still marked seen.

New migrations only, `20261125004900` and up; never edit a committed migration (G9); never amend a commit. Update the design document's record-case table.

## Checks at the end
In ONE run on the final code tip: `npx supabase db reset`, `seed:packs`, `test:db` (all, before the other seeds), then seeds demo, grants, grant-writer, grants-ops, typecheck, lint, `npm test`, `npm run test:int -- tests/integration/grants --maxWorkers=2`, `npm run build`, then at 1 worker the grant e2e specs your change touches plus release-loops, the full journey, grants-strategy, grants-sources and grants-research (name them). A failure that passes alone is a load flake: name it with its error line.

Rules: stack AI_CRM_Platform_GrantOps (603xx), app 3600, mock ports 4880-4891 as `task-merge-p4-report.md` names them; MAILPIT_URL=http://127.0.0.1:60324; NODE_OPTIONS=--max-old-space-size=8192. Never the full e2e suite, never the e2e lock, never `next upgrade`. No paid or live calls (recorded pages and stand-ins only). Never read `.env.local` or `.demo/login.md`. Never push, stash, force, amend, `git add -A`, or touch another worktree or stack. Processes: record the PID of each process you start and stop only those exact PIDs; never a recursive process-tree helper or stop by name. Do not edit progress.md or the review and report files. No subagents. Long commands in the background with a log file. Skills first: karpathy-guidelines, test-driven-development, systematic-debugging, supabase-postgres-best-practices, verification-before-completion. This is NOT the Next.js you know: read `node_modules/next/dist/docs/` for what you touch.

Commits by path, small logical steps, messages `fix(grants-ops): ...`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Return: status; commits; the full table of grant-record cases after this round; a table of each ruling with the test that fails without it; decisions with cost if wrong; runs with counts and each failure named with its error line; concerns. You cannot write report files; the controller saves your text.

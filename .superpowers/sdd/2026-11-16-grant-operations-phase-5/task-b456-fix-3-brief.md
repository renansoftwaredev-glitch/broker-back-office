# Fix round 3 for B4, B5 and B6 (the rest of I-A, and two small ones)

Work in this worktree, branch `claude/grant-operations-p5`, at its tip (fix round 2 ended at `a0218f5bf`; later commits add only ledger files). Read first, in this folder: `task-b456-fix-2-report.md` (its Concerns), `review-fix1-spec.md` (I-A), `task-b456-fix-2-brief.md`. Design: `docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md`. A fresh reviewer is reading fix round 2 at the same time; the controller may send you its findings to add to this round.

Renan's rule: the operator knows nothing about grants. At every state there is exactly one next step, the person it names can do it, at the place it links to, and the database allows it. A step that ends on its own says so and names no one.

## Rulings
1. **I-A, the rest: a grant record that is not verified, while the application is written** (kind `source` findings from `SOURCE_ACTION` in `src/lib/grants/eligibility/decide.ts`). First find out, by reading and with a test, what ends each case today: a Grants.gov detail read (`detailDue`, `queueDetailFetch`, the worker's `fetch_detail`), the daily syncs (Grants.gov, Simpler, SAM.gov, California), an owner's or admin's review of a staff record (`grant_opportunity_review`), and what the system records when a source no longer returns a record. Then:
   - **A read will come on its own** (a detail read is queued or running, or the source's sync reads it daily): the step says the record is being read again from its source and, where known, by when. Nothing to press, names no one (the same way as "Eligibility is being checked again").
   - **A read comes only when someone opens the grant's page** (Grants.gov, no read queued): the step links the grant's page, as fix round 2 built.
   - **The source no longer returns the record** (or the read ended without it): the step says the source no longer lists this grant, names an owner or admin, and is Withdraw on the application page. If Phase 3 already has a way for an owner or admin to verify such a record by hand, that is the step instead; say which in the report. If nothing records that the source no longer returns it, record the smallest true fact that lets the guide know (for example the read's outcome), in a new migration `20261125004500` or later.
   - **No close date / closing time unknown / test data**: check the step leads to a place where the named person can end it; if not, the same pattern as above.
   Every case gets a unit test in the guide and one integration test for the "no longer returned" case.
2. **Phase 4's review-round notice** ("Review round N stopped. The research changed. … Take the new research to go on.") at internal review says to send the writing back to drafting first, then take the new research there, as M9's notice and the writing pages' note now do. Find where it is written (SQL or TypeScript); re-create from the newest body if SQL.
3. **The Release page's "none" state** (a newer upload came after the release) gets a direct test (unit or integration) that fails without fix round 2's change.

New migrations only, `20261125004500` and up; never edit a committed migration (G9). Failing test first, then the smallest change. Update the design document's rows for I-A (B6-c) and the notice.

## Checks at the end
In ONE run on the final code tip: `npx supabase db reset`, `seed:packs`, `test:db` (all, before the other seeds), then seeds demo, grants, grant-writer, grants-ops, typecheck, lint, `npm test`, `npm run test:int -- tests/integration/grants --maxWorkers=2`, `npm run build`, then the grant e2e specs your change touches at 1 worker (name them; at least `tests/e2e/grants/release-loops.spec.ts` and the full journey). A failure that passes alone is a load flake: name it with its error line.

Rules: stack AI_CRM_Platform_GrantOps (603xx), app 3600, mock ports 4880-4891 as `task-merge-p4-report.md` names them; MAILPIT_URL=http://127.0.0.1:60324; NODE_OPTIONS=--max-old-space-size=8192. Never the full e2e suite, never the e2e lock, never `next upgrade`. No paid or live calls (every source read goes to the stand-ins the tests use). Never read `.env.local` or `.demo/login.md`. Never push, stash, force, amend a commit, `git add -A`, kill a process you did not start, or touch another worktree or stack. Do not edit progress.md or the review and report files. No subagents. Long commands in the background with a log file. Skills first: karpathy-guidelines, test-driven-development, systematic-debugging, supabase-postgres-best-practices, verification-before-completion. This is NOT the Next.js you know: read `node_modules/next/dist/docs/` for what you touch.

Commits by path, small logical steps, messages `fix(grants-ops): ...`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Return: status; commits; what ends each source case (a table: case, what ends it, the step's words, who, link, test); decisions with their cost if wrong; runs with counts and each failure named with its error line; concerns. You cannot write report files; the controller saves your text.

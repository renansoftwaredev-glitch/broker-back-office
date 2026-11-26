# Fix round 4 for B4, B5 and B6 (the last loose ends of round 3)

Work in this worktree, branch `claude/grant-operations-p5`, at its tip (fix round 3 ended at `2a7174b2a`; later commits add only ledger files). Read first, in this folder: `task-b456-fix-3-report.md` (its table and Concerns) and `task-b456-fix-3-brief.md`. Design: `docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md`. A fresh reviewer is reading fix round 3 at the same time; the controller may send you its findings to add to this round.

Renan's rule: the operator knows nothing about grants. At every state there is exactly one next step, the person it names can do it, at the place it links to, and the database allows it. A step that ends on its own says so and names no one, and only while it really will end on its own.

## Rulings (all FIX, failing test first, smallest change)
1. **A source that stays failing or off** (SAM.gov or California, the "daily sync" step; also Grants.gov if its daily sync stops): the waiting step holds only while the source is on and its last run succeeded within about a day. Otherwise the step names an owner or admin, says the source's reads stopped (since when), and links the Sources page where that source's state, key and terms are (look at what the Sources page already shows and links; use its anchor). Read the source's state from what is already stored (runs, switches, terms approval); no new table.
2. **"Review the official requirements"** names an owner or admin wherever only an owner or admin can do what ends it (check the requirements page's approve control and its database check), in the guide and the findings table alike.
3. **The adjustable `applicant_type` finding** gets a link to where its rule is made (the requirements page, the same as round 3's m2) and the right person.
4. **The findings table and the guide agree**: when the guide says the grant is no longer listed, the findings table's row for that source finding does not link "Refresh the record from its source" to the grant's page; it shows the guide's words and link (or none). Use one shared function for both, not two copies.
5. **Carry, do not build:** a Grants.gov record our database refuses on every read keeps saying "open the page after <time>" (C618).

New migrations only, `20261125004600` and up, if any are needed; never edit a committed migration (G9); never amend a commit. Update the design document's rows.

## Checks at the end
In ONE run on the final code tip: `npx supabase db reset`, `seed:packs`, `test:db` (all, before the other seeds), then seeds demo, grants, grant-writer, grants-ops, typecheck, lint, `npm test`, `npm run test:int -- tests/integration/grants --maxWorkers=2`, `npm run build`, then at 1 worker the grant e2e specs your change touches plus `tests/e2e/grants/release-loops.spec.ts`, the full journey and `grants-strategy` (name them). A failure that passes alone is a load flake: name it with its error line.

Rules: stack AI_CRM_Platform_GrantOps (603xx), app 3600, mock ports 4880-4891 as `task-merge-p4-report.md` names them; MAILPIT_URL=http://127.0.0.1:60324; NODE_OPTIONS=--max-old-space-size=8192. Never the full e2e suite, never the e2e lock, never `next upgrade`. No paid or live calls. Never read `.env.local` or `.demo/login.md`. Never push, stash, force, amend, `git add -A`, kill a process you did not start, or touch another worktree or stack. Do not edit progress.md or the review and report files. No subagents. Long commands in the background with a log file. Skills first: karpathy-guidelines, test-driven-development, systematic-debugging, verification-before-completion. This is NOT the Next.js you know: read `node_modules/next/dist/docs/` for what you touch.

Commits by path, small logical steps, messages `fix(grants-ops): ...`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Return: status; commits; a table of each ruling and added finding with what was done and the test that fails without it; decisions with cost if wrong; runs with counts and each failure named with its error line; concerns. You cannot write report files; the controller saves your text.

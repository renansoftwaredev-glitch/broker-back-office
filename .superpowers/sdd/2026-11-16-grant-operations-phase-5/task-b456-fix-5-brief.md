# Fix round 5 for B4, B5 and B6: a grant record's state from what each listing showed

Work in this worktree, branch `claude/grant-operations-p5`, at its tip (fix round 4 ended at `09192105f`; later commits add only ledger files). Read first, in this folder: `review-fix4.md` (full text), `task-b456-fix-4-report.md`, `task-b456-fix-4-brief.md`, `task-b456-fix-3-report.md` (its table of record cases). Design: `docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b4-b5.md`.

Renan's rule: the operator knows nothing about grants. At every state there is exactly one next step, the person it names can do it, at the place it links to, and the database allows it. A waiting step names no one and really ends on its own. **This is the fifth round on the same area: make every case end for sure, with the least code, and prove each case with a test.**

## Ruling 1 (I-A): one fact per record, "seen in the listing"
A per-source count cannot tell whether one record was listed. Replace it with a per-record fact:
- With each SAM.gov and California page it reads, the sync marks every row whose source id it can read (even a row that then fails to parse or that the database refuses) as seen now, for the matching `grant_opportunities` row (same source and source id). Read the id leniently, apart from the strict parse. One service-role-only update per page, by source and a list of ids; use the existing unique index on source and source id (check it exists). New column, for example `grant_opportunities.source_seen_at`, nullable, set only by the service role.
- A row with no readable id is counted (keep `grant_sources.last_run_skipped` for that count only, or a renamed column; say which), because it might be any record.
- Then, for a written application whose grant record is stale, on a source whose whole last run succeeded within about a day:
  - **Seen in that run** but not refreshed (its listing is there but our reader could not read it): step "We could not read this grant's listing on <source>. Ask the platform team to fix the <source> reader." Owner or admin. No link, or the Sources page card if it shows this. It ends when the reader is fixed and the next run saves the record.
  - **Not seen in that run, and that run had no row without an id**: "no longer listed", Withdraw, owner or admin (as before).
  - **Not seen, but that run had rows without an id**: the same reader step (we cannot tell; the reader must be fixed).
  - Old runs with no seen data (null): treat as not known, as round 4 did, until the first run after deploy; the step says it waits for the next run and names no one (it ends within a day).
- Grants.gov keeps its explicit "no such record" answer.
- Remove what this makes dead (the per-source `gone`/`missed` logic that it replaces, and the unreachable `daily` step, m-G), with its words and design line.

## Ruling 2 (m-A): a run that is not whole is no success
Refuse success when a run reads 0 listings while the source holds live records in our database. California: carry page 0's `total` in the job payload; when a later page's `total` differs, the run fails (no success recorded). Tests for both.

## Smaller items (all FIX)
- **m-B** the Sources card shows "Not counted at the last sync" when its count is null (if the count stays).
- **m-C** the findings table passes the waiting judgements and uses the same words and who as the guide's `need()`.
- **m-D** when the grant is no longer listed, the table's other rows say "None: the grant is no longer listed."
- **m-E** tests: the time condition of the seen/run comparison; SAM.gov over 2 or more pages; a run with no skips; the Sources row rendered.
- **Known 1** the research page's link `/grants/sources#source-sam_listings` points at the existing `#source-<key>-heading` anchor.
- **Known 2** the engine's words for an approved adjustable "who may apply" rule say to add a rule that must be met (what really ends it), not to reject it (the database refuses that). Nothing is live, so bump the engine version if the words change and say so.
- m-F: note only.

New migrations only, `20261125004800` and up; never edit a committed migration (G9); never amend a commit. Update the design document's rows (the record-case table) and contracts if they change.

## Checks at the end
In ONE run on the final code tip: `npx supabase db reset`, `seed:packs`, `test:db` (all, before the other seeds), then seeds demo, grants, grant-writer, grants-ops, typecheck, lint, `npm test`, `npm run test:int -- tests/integration/grants --maxWorkers=2`, `npm run build`, then at 1 worker the grant e2e specs your change touches plus release-loops, the full journey, grants-strategy and grants-sources (name them). A failure that passes alone is a load flake: name it with its error line.

Rules: stack AI_CRM_Platform_GrantOps (603xx), app 3600, mock ports 4880-4891 as `task-merge-p4-report.md` names them; MAILPIT_URL=http://127.0.0.1:60324; NODE_OPTIONS=--max-old-space-size=8192. Never the full e2e suite, never the e2e lock, never `next upgrade`. No paid or live calls (every source read goes to the recorded pages and stand-ins). Never read `.env.local` or `.demo/login.md`. Never push, stash, force, amend, `git add -A`, or touch another worktree or stack. **Processes: record the PID of each process you start and stop only those exact PIDs. Never use a recursive process-tree helper or stop anything by name.** Do not edit progress.md or the review and report files. No subagents. Long commands in the background with a log file. Skills first: karpathy-guidelines, test-driven-development, systematic-debugging, supabase-postgres-best-practices, verification-before-completion. This is NOT the Next.js you know: read `node_modules/next/dist/docs/` for what you touch.

Commits by path, small logical steps, messages `fix(grants-ops): ...`, each ending with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Return: status; commits; the full table of grant-record cases after this round (case, what ends it, words, who, link, test); a table of each item with the test that fails without it; decisions with cost if wrong; runs with counts and each failure named with its error line; concerns. You cannot write report files; the controller saves your text.

### Task 92-9: Funding deadlines carries + Agency HQ setup facts in SQL (LANE 1; Ruling EN251)

**Source of truth:** LEDGER\task-92-plan.md, rows C24, C25, C26, C29, C30, C31, C32 and C126. Read the Task 90 review and re-review they cite (LEDGER\task-90-*.md) for the exact scenarios.

**Items:**
- **C24 (perf):** `state_deadlines_open` filters to the caller's client(s) before it computes, not after. Show EXPLAIN before and after, and keep the same rows.
- **C26 (correctness):** a yearly date that has passed stays "Past due" until it is marked done or lapses. It never rolls silently into next year. Fix it in both the SQL (`20261014115057:90-97`'s newest body) and `src/lib/funding/deadlines.ts:74`. pgTAP: one day after a missed date, the deadline is still due, with "Past due".
- **C29 (correctness):** skipping a deadline closes its open `deadline:<state>:<kind>:*` task in the same transaction. Un-skipping does not reopen it; the next due run makes a new task as it does today.
- **C30:** `state_deadlines_skipped` filters on `pack_key`, the same as `_open`.
- **C31:** "Does not apply" is not offered on renewals of registrations the client holds (`if_registered`). The server refuses the skip too, so the UI is not the only gate.
- **C25 + C32 (audit and UX):**
  - Show who marked done and when, and who skipped and when. Use the stored `skipped_by`, and add `done_by`/`done_at` if `updated_by` cannot tell "marked" from "last wrote".
  - Write one audit row per mark, skip and un-skip, using the codebase's existing audit or activity pattern. Do not invent a new one.
- **C126 (perf, required before ~50 clients):** add a per-client "has a contact" fact and a switched-on-workflows fact to `agency_hq_summary`. Then drop the per-client reads in `src/lib/hq/setup.ts`, so HQ's "x of y set up" makes one call no matter how many clients there are, and is never cut off at the 1,000-row limit. Use the query counter (`DEBUG_QUERIES=1`) and show HQ's calls before and after.

**Rules:**
- Make one migration, with `npx supabase migration new`. Re-create each function from feat's NEWEST body: grep every migration for `create or replace function <name>` and take the last one. Keep its security mode, search_path and exact grants. No oracle: an unknown id and an id that is not yours give the same answer.
- Funding text never names AI or tools, and every string passes `claimProblems`. Money stays gated (FR49, FR52, FR53). Credit repair stays on hold.
- Do not touch the engine SQL, `step.ts`, `run.ts` or the payments files. Lane 2 owns payments right now.
- Keep the 98-3 funding layout and components as they are.
- Packs: if a pack definition changes, bump it one past feat's version.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (NODE_OPTIONS=--max-old-space-size=4096)
- typecheck
- lint
- the e2e specs for funding-hq, registrations/deadlines, hq and lenders
- then demo:reset

Rerun a load flake once and name it.

**Report:** LEDGER\task-92-9-report.md, with:
- a table of items with file:line;
- the commits;
- the EXPLAIN for C24;
- the HQ query count before and after for C126;
- the test counts.

# Task F1-2c: Funding HQ reads (LANE 1; M; review: fresh reviewer; re-review: yes)

**Why now (EN638, spec §23).** Funding HQ (F1-9, lane 2) needs its data: the route by phase, the money by month and the lender
scorecard. F1-6a gave the phase map (`src/lib/funding/phases.ts`); F1-2c makes its SQL twin and the three reads. Start after
Merge F1-2e (the feat that holds it).

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §16 (Funding HQ), §17.0 (the phase map, lost stages in none, Did not
  finish), §17.2 (HQ's layout, for what the reads must give), §18 and §18.2's F1-2c part, §19, §21's F1-2c lines, §23's F1-2c row and
  the lane file table ("Two read-only cross-lane imports": the parity test imports `phases.ts`, read only);
- memories: funding-no-state-rules (**no registrations item and no state warning anywhere**: the §23 row's "registrations" in the
  needs-you list is left from before revision 1.4; leave it out), priority-ai-funding;
- `src/lib/funding/phases.ts` (read only), `packs/overlays/funding.json` (v18: business_funding has four lost stages, personal three),
  the money grant (`private.money_client_ids()`), `lender_hub` on the plan, the commissions and submissions tables, and C399's 1,001-file
  fixture pattern in earlier pgTAP files;
- skills: `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`.

**The bar:**
- (a) Migration `funding_f1_hq` (one, from `npx supabase migration new`, sorting after feat's newest): `private.funding_phase(p_pipeline
  text, p_stage text) returns text`, the SQL twin of `phases.ts`; lost stages return null; `tests/fixtures/funding/phases.json` holds
  every pipeline and stage with its phase, and a unit test checks `phases.ts` against it (read-only import) while pgTAP checks
  `funding_phase` against the same file's values, so the two can never drift.
- (b) `public.funding_hq_route(p_client_id bigint, p_owner uuid default null) returns jsonb` (member: client access, `lender_hub`):
  per phase, open files, dollars asked and the line's counts; the sentence's facts (funded this month in count, and in dollars only for
  money holders; open files and dollars asked; the oldest stuck file; the newest late commission for money holders); the needs-you
  items: new applications, message fallbacks, a missing business address on the broker profile, renewal checks due in 30 days [A]
  (no registrations); counted over every open file, no row cap. `p_owner` filters to one owner's files.
- (c) `public.funding_hq_money(p_client_id bigint, p_from date, p_to date) returns jsonb` (money grant only, as
  `private.money_client_ids()`): by the month the files funded: funded, promised, paid, late, clawbacks, not due; fees still to invoice.
- (d) `public.funding_scorecard(p_client_id bigint, p_from date, p_to date) returns jsonb` (member; the commission columns only for
  money holders, absent, never null-filled with a hint, for others): per lender, sent, approved, median days to decision, funded amount
  and files, commission promised, paid, late or short, clawbacks.
- (e) `src/lib/funding/hq.ts`: the server reads that call (b) to (d) and shape them for the page, plus the needs-you items' words.
- (f) Plans checked with `explain` on 1,001 files: deals by client, status and stage; commissions by client and funded date; an index
  added only where a plan shows a scan, with the plan before and after in the report.
- (g) Every definer `search_path = ''`, explicit revoke and grant; a member without client access gets nothing; a member without the
  money grant never sees a dollar of commission or money (test each read as such a member).

**Scope (lane 1 only):** the migration; `src/lib/database.types.ts` (only your migration's change); `src/lib/funding/hq.ts`;
`tests/fixtures/funding/phases.json`; pgTAP; unit; integration where a read needs the server path.

**Out of scope:** every screen and e2e (F1-9 draws HQ); any change to `phases.ts` (lane 2's; if the map is wrong, stop and hand back).

**Tests:** pgTAP: parity with the fixture for every stage of every pipeline; each read's grants and refusals (no access, no
`lender_hub`, no money grant); each count and sum on a small fixture with known answers (including a lost file in no phase, a Did not
finish file, a funded file this month and last month, a late commission, a clawback); the 1,001-file plans. Unit: `hq.ts` shaping and
the parity import. One mutant per rule, each killed; failing first with counts.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup
`origin/feat/lane1-f1-2c`. Gate (EN501): your own files green; test:db for your files and every funding, money and lender pgTAP file;
the WHOLE unit suite once and the funding, money and lender integration files under the lock on a quiet machine; typecheck and lint
clean (clear `.next` first); gen:types only your migration. Quiet machine, lock, never-rules, commits, report (`task-f1-2c-report.md`,
`task-f1-2c-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

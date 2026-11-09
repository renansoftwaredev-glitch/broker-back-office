# Task F1-9: Funding HQ (LANE 2; M; review: fresh reviewer; re-review: yes)

**Why now (spec §23).** Lane 2's task after F1-4. F1-2c (merged) gave Funding HQ its reads: `funding_hq_route`, `funding_hq_money`,
`funding_scorecard` and `src/lib/funding/hq.ts` (`hqRoute`, `hqMoney`, `hqScorecard`, `hqNeeds`). F1-9 draws MC's screen 2 on them.
Start after Merge F1-4, from the feat that holds it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §16's HQ lines, §17.0 (the route: six phases), §17.2 (Funding HQ, items 1
  to 7), §17.6 (R9, R11, R14: what waits for later phases), §17.7, §20, §21's F1-9 lines, §23's F1-9 row and the lane table;
- `LEDGER\task-f1-2c-report.md` (all three rounds: the keys of each read as built, stuck reasons, renewals window, timings),
  `LEDGER\task-f1-2c-rereview-2.md`, and rulings EN690, EN692, EN694 and carries C437, C438 in `LEDGER\progress.md`;
- lane 1 code, read only: `src/lib/funding/hq.ts`, `phases.ts`, `money.ts`, the three migrations `20261108125618_funding_f1_hq`,
  `20261108160327_funding_f1_hq_fix`, `20261108175253_funding_f1_hq_fix_2`; today's HQ page `FUND/(hq)/page.tsx` and
  `funding-hq.spec.ts`; Agency HQ's funding flag, attention list and summary (`src/lib/hq/*`) so the two pages agree;
- memories: funding-no-state-rules, priority-ai-funding (amazing UI), ux-priority, three-goals;
- skills: `impeccable`, `accessibility`, `react-best-practices`, `test-driven-development`. AGENTS.md: read
  `node_modules/next/dist/docs/` before writing route code.

**The bar (§17.2):**
- (a) Header: "Funding HQ", the date and time on the client's calendar, **All processors** (a filter by deal owner through `p_owner`:
  the route, the sentence's counts, the stuck lines and needs-you follow it; money stays client-wide) and **New deal** (to `FUND/apply`).
- (b) The headline card: the sentence (dollars for money-grant holders, a count for everyone else); the facts line (open files and
  dollars asked; the oldest stuck file with its reason, C437: "sat N days in <stage>" only when `stuck.oldest.reasons` includes
  `stage`, else that reason's words from `hqNeeds`; the newest late commission for money holders only); the route with, per phase, open
  files, dollars asked and its line; each stop opens the deals board filtered to that phase.
- (c) "N things need you": `hqNeeds`'s cards, one action each, in §17.2's order. **No state deadlines and no registrations item**
  (revision 1.4 cut state rules; §17.2 item 3's "today's state deadlines" is stale, carry C435). Vault alerts as today.
- (d) "Commissions, promised and paid" (money grant only): by funded month from `funding_hq_money`, the promised bar over the paid bar
  per month, "not stated" where no rule, "estimate" until paid; "Fees to invoice from <month>: $X". Non-holders never see the section or
  any dollar from it.
- (e) "Renewals coming due": the route's renewals (past within 90 days, or within 30 days), with "and N older" from
  `needs.renewals_older`; the section carries `id="renewals"` (C437: the renewals summary card links to `/clients/{id}/funding#renewals`).
- (f) "Lender scorecard" with a period picker (default Jan 1 to today): the components only, no combined score; money columns only
  for money holders (absent, not blank, for others).
- (g) "Next lender to join" as §17.2 item 7 (existing Programs data).
- (h) C438: one request loads each read once; if the page also needs `funding_files` for its own lines, load it once and pass it down.
- (i) The page and `funding-hq.spec.ts` agree with Agency HQ: a file Agency HQ calls stuck is stuck here too (same client, same answer).
- (j) WCAG 2.2 AA (axe clean at 1440 and 390), no sideways scroll at 390, 200% text, chips with words, charts with a text table or
  labels, targets 24 px and 44 px for phone actions; words per §20 (no AI, tool or vendor names, no promised results, no state rules).

**Scope (lane 2 only):** `FUND/(hq)/page.tsx` and `src/components/funding/hq/*`; `funding-hq.spec.ts` rewritten; unit tests of the
page's pure pieces. Screenshots at 1440 and 390 for a money holder and for a member without the money grant, with All processors set and
not set, under `LEDGER\design\built\f1-9\`.

**Out of scope:** every lane 1 file, including `hq.ts` and the three reads (if a read lacks something, stop and hand back); "numbers
waiting to be confirmed" (F1-10); MC's paid-down bar and renewal mark (phase 5); the declined-files fit line (phase 3).

**Extras at dispatch:** branch `feat/lane2-f1-9` from `refs/remotes/origin/feat/automation-engine` (the head the controller names),
`npm ci`, db reset of the lane 2 stack, `seed:packs` and `demo:seed`; backup `origin/feat/lane2-f1-9`. Gate (EN501): your own files
green; the WHOLE unit suite once and funding-hq, funding-money, navigation and hq specs under the lock (EN688: a game may be open; e2e
`--workers=1`; any failure rerun alone at once; passes alone = load flake, listed; fails alone twice = red, stop and hand back); clear
`.next` before typecheck and the e2e; typecheck and lint clean; restore any tracked file an e2e changed (C420). Lock, never-rules,
commits, report (`task-f1-9-report.md`, `task-f1-9-package.diff`): exactly as in `LEDGER\task-f1-5-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

**Added (C451, lane 2's own test file):** `tests/unit/funding/statement-scan.test.ts`'s timing checks ("a small file whose stream inflates
to 512 MB is refused quickly" at 5,000 ms, "where the worker cannot report its memory…" at 10,000 ms, "the file was changed after it was
made") time out in nearly every whole unit run under game load (EN688) and pass alone. Make them load-proof without making them
meaningless: assert the refusal and its reason, and bound time by a generous limit (or by bytes read / memory reached) that a loaded
machine meets; keep one check that a runaway stream is stopped. Its own commit.

**Added (C453, from F1-4's re-review N3):** the staff form `FUND/apply` (F1-4) stops on a client's own required custom field after the
company is saved: the refusal marks no field and leaves an orphan company. F1-9's New deal is the first link to that form, so fix it
here: ask the client's required custom fields on the staff form (or validate them before anything is saved), with the error tied to the
field; a test for a client with one required custom field.
C451 also covers `tests/unit/scripts/statement-eval.test.ts`'s dry run ("meets the bar on every fixture", the stand-in, never the paid
eval), which hits its 5 s test timeout under load: give it a load-proof limit in the same commit.

### Task 98 batch 3: Polish the rest — funding staff screens (Rulings EN225, EN226; LANE 1)

**Source of truth.** LEDGER\design\audit-2026-10-15\audit.md:
- section 1, "Funding (Trifecta Funding)";
- section 2, the shared problems that apply here;
- section 3, "Batch 3": parts 98-3a … 98-3e and their "Done when".

Reuse the components from batches 1 and 2: PageHeader, AttentionList, DataList, the header actions and the confirm pattern. See LEDGER\task-98-1-report.md, task-98-2-report.md and task-98-2-fix-1-report.md.

**Carried into this batch:**
1. **"Mark funded" stays the funding deal's primary action.** (Task 98-2 review.) The batch-2 rule "next stage only, never a one-press won" still holds on funding deals. The won stage is reached only through Mark funded, which is guarded by CR024 in the database.
2. **Partner lists move to DataList.** (Task 92-7 carry.) This covers Partners, Partner and Commissions (`36`–`38-*`), plus the audit's P3 notes:
   - show one notice at a time;
   - the "Add a partner" form opens from the header action and is never always open.
3. **Lender status words stay exactly as they are** (funding rulings FR37b/FR40): "Active", "Applying", "Not applied yet — see how to join", "Paused: left out of matching; open files continue", "Offboarded: records kept".
   - Tabs: **Working with (n)** = active + applying; **Not applied (n)** = prospect; **Paused (n)** = paused. Offboarded lenders go under ⋮ "Show offboarded".
4. **Money stays gated** (FR49/FR52/FR53). Fee and commission tiles and values render only for money holders. Staff without the money grant get none in the HTML or the RSC payload. Assert this as before.
5. **Never render `LenderStat.open_commissions`.** "Fees collected (by last payment date)" keeps its label. Funding HQ calls `funding_files` with `p_client_id`.
6. **Funding HQ tiles:** at most 4 at full size.
   - A tile whose true value is 0 or none moves into a small "Nothing yet" line. Never show a full-size $0 tile.
   - Every remaining tile is one whole link with its number in the accessible name.
7. **No change** to money, engine, RLS or SQL behaviour, and no migration. This is design only. No AI or tool names in funding text, and every string passes `claimProblems`.

**Mocks first.** Build HTML mockups at 1440 and 390 for Funding HQ, Lenders, the lender page and the funding deal, into LEDGER\design\mocks\98-3\. Use impeccable in Operate mode, with the real demo data. Then build to them.

**Screenshots.** Take before (audit) and after shots at 1440 and 390 for every changed page, into LEDGER\design\built\98-3\, using the same names as the audit shots.

**Done when:** the audit's batch 3 "Done when" holds, plus:
- the partner lists are DataLists, with one notice;
- "Mark funded" is the funding deal's only primary action;
- axe finds no violations;
- no sideways scroll at 390 on any changed page.

**Gate:**
- the full unit suite;
- `npm run test:int`;
- typecheck;
- lint;
- the e2e specs for funding-hq, lenders, submissions, funding-money and partners;
- then the whole e2e suite once.

Rerun a load flake once and name it. Run `npm run demo:reset` after e2e.

**Report:** LEDGER\task-98-3-report.md, with a table of the items, the commits and the test counts.

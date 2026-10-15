### Merge 94d: partner commissions from lane 2 onto feat/automation-engine (Ruling EN219)

Main checkout, branch feat/automation-engine. Source: feat/lane2d commits on top of 714f008e that belong to Task 94d: 526e07f3, 037520d5, a80d237a, d069cafd, c4964013, 11751e8a (check with `git log --oneline 714f008e..feat/lane2d`; take ONLY these six — any later Task 87 commits stay in lane 2). Approach as LEDGER\merge-94-report.md: cherry-pick in order; never `git add -A`.
1. **Stamps:** feat's newest is Task 33's 20261015010906_ai_plan_tier. Re-stamp the three 94d migrations with `git mv`, content unchanged, order kept: 20261014233331_partner_commissions → 20261015010910, 20261015002441_partner_commissions_fixes → 20261015010911, 20261015010438_partner_payout_void_fee → 20261015010912. Update references.
2. **Newest bodies:** check no 94d migration re-creates a function that feat changed after 714f008e (Task 33 re-created ai_* only); if one does, rebuild it in a NEW migration from feat's newest body plus the 94d change.
3. **Conflicts:** keep both sides (likely schema.test.sql, catalog/picker for the new trigger, database.types.ts).
4. **gen:types** after; commit if it differs beyond line endings.
5. **Gate:** db reset (lane-1 stack), seed:packs, demo:seed, test:db, unit, int, typecheck, lint, build, gen:types (no diff), e2e partners + signing + workflows + design + navigation + ai (never unit and e2e together), then demo:reset.
6. Write LEDGER\merge-94d-report.md (commits, stamp map, conflicts, exact counts). Do not push.

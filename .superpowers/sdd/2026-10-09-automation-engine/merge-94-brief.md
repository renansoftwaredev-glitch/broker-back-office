### Merge 94: partner portal (94a, 94b, 94c) from lane 2 onto feat/automation-engine (Ruling EN214)

Main checkout, branch feat/automation-engine. Source: feat/lane2c commits 6df51717 … c391bb0a (15 commits on 1843235b; list with `git log --oneline 1843235b..feat/lane2c`). Approach as merge-89/merge-93 (LEDGER\merge-93-report.md): cherry-pick in order; never `git add -A`.

1. **Migration stamps:** feat's newest is 20261014205808_workflow_folders. Re-stamp the four lane-2 migrations that sort before it with `git mv`, content unchanged, keeping their order and staying before 20261014210405: 173820_partner_portal → 20261014205810, 185822_partner_sign_in_one_session → 205811, 190601_partner_referrals → 205812, 203040_partner_referrals_review → 205813 (same names). Update every reference (tests, docs, ledger spec) to the new stamps. 210405, 212145, 215625 keep theirs.
2. **Newest bodies:** check that no lane-2 migration re-creates a function that feat changed after 1843235b (grep feat's migrations since then); if one does, rebuild it in a NEW migration from feat's newest body plus the lane-2 change, grants restated, no overloads.
3. **Conflicts:** `supabase/tests/schema.test.sql` (with Task 97) and any others: keep both sides. Packs: funding pack version must be one higher than feat's current funding version (lane 2 made v6 off v5 — check feat; renumber if needed and say which).
4. **gen:types** after the merge; commit the regenerated `src/lib/database.types.ts` if it differs.
5. **Gate:** `npx supabase db reset` on the lane-1 stack, test:db, unit, int, typecheck, lint, build, gen:types (no diff), e2e partners + signing + workflows + design + navigation (never unit and e2e together), then `npm run demo:reset`.
6. Write LEDGER\merge-94-report.md (commits, the stamp map, conflicts and how resolved, pack versions, exact counts). Do not push.

### Merge 34b+35: invoice money, deposits/installments/recurring from lane 2 onto feat/automation-engine (Ruling EN223)

Main checkout, branch feat/automation-engine. Source: feat/lane2e (based on feat 1f66e239). Take ONLY these commits, in order — Task 34b: 40002416, a8370f10, 3a7df7b2, cef07914, d6b834f9, e7f55cd2; Task 35: f51337f8, d80a58c2, ca7449aa, a90f1fd6, 4bff521f, c18894aa, 8244ae37, 3be2a0d5, e22dd615, 1e349a35. Lane 2 is building Task 36 on top — never take later commits. Approach as LEDGER\merge-87-88-report.md; never `git add -A`.
1. **Stamps:** feat's newest is 20261015112606_connect_invite_revoke_in_flight (Task 69). Re-stamp all six lane-2 migrations with `git mv`, content unchanged, order kept: 20261015062201 → 20261015112610, 20261015074739 → 20261015112611, 20261015085339 → 20261015112612, 20261015094342 → 20261015112613, 20261015103454 → 20261015112614, 20261015110549 → 20261015112615 (same names). Update references.
2. **Newest bodies:** check no lane-2 migration re-creates a function feat changed after 1f66e239 (feat since: Tasks 48, 71, 69 — calendly hook_key, lead scoring, connect invites). If one does, rebuild in a NEW migration from feat's newest body plus the lane-2 change.
3. **Conflicts:** keep both sides (schema/rls/access tests, catalog, packs — pack versions: take the higher and bump one more if both changed the same pack, database.types.ts).
4. **gen:types** after; commit only if it differs beyond line endings.
5. **Gate:** db reset (lane-1 stack), seed:packs, demo:seed, test:db, unit, int, typecheck, lint, build, gen:types (no diff), FULL e2e (never unit and e2e together), then demo:reset.
6. Write LEDGER\merge-34b-35-report.md (commit map, stamp map, conflicts, pack versions, exact counts). Do not push.

### Merge 98-4: feat/lane2u = origin/feat + Task 98 batch 4 (Ruling EN252 pattern)

Work in LANE 2 (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, 563xx, app 3200). Lane 1 is building R4b-2; do not touch it.

Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.

1. Run `git fetch origin && git switch -c feat/lane2u origin/feat/automation-engine`. The base must be 846b337e; stop if it is anything else.
2. Cherry-pick, in order, `git log --reverse --oneline 851fdc60..origin/feat/lane2t`: 6 commits, 41520e50 … 5ad4c9f0. 98-4 has no migration; confirm it.
3. Conflicts: keep both sides. The likely spots:
   - `src/lib/nav.ts` and `tests/e2e/navigation.spec.ts` (R4b-1 added My calls to Settings);
   - the Settings pages and `connections-panel.tsx` (R4b-1 links);
   - `tests/e2e/agency-os.spec.ts` (the settings count; R4b-1's My calls may change it again);
   - `database.types.ts` (regenerate).
4. Full gate, each step once, every full suite under the EN292 lock (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`):
   - db reset, seed:packs, demo:seed
   - test:db
   - unit
   - int (verbose to a file)
   - typecheck
   - lint
   - build
   - gen:types (no diff)
   - the FULL e2e suite
   - demo:reset

   A failure is a finding. Under load, sample the CPU, run each failed file alone once, and report. A real break blocks the push; fix it only if it is a test count or wording caused by combining the two lanes, and say so.
5. Run `git push -u origin feat/lane2u`.
6. Report: LEDGER\merge-98-4-report.md (commit map, conflicts, counts, final sha).

No subagents; no cross-session messages.

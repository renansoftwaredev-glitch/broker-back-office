### Merge Audit A: feat/lane2-audit-a2 = origin/feat (with R5a-1) + Audit Batch A (Ruling EN252 pattern)

Work in LANE 2 (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, 563xx, app 3200). Lane 1 is on R5a-2; do not touch it.

Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`, `.superpowers/` or `client-audits/`.

1. Run `git fetch origin && git switch -c feat/lane2-audit-a2 origin/feat/automation-engine`. The base must contain R5a-1 (commit 8ab3b469 or its pushed equivalent); stop if it does not.
2. Cherry-pick, in order, every commit in `git log --reverse --oneline 4e4a4b16..origin/feat/lane2-audit-a` (953aa5e4 … 94fbe43b), skipping ledger-only commits.
3. Conflicts:
   - **Packs:** R5a-1 bumped 8 packs (services). Audit A changed ai-agency, hvac, plumbing, roofing and law-firm. Keep both changes and re-bump each touched pack one past feat's version. Update the pack version pins and the `content.test` pin line.
   - **Migrations:** re-stamp any Audit A migration that sorts before feat's newest (`npx supabase migration new <name> </dev/null`, byte-identical, amend). Then check whether feat re-created any function Audit A re-creates; if so, rebuild from the newest body in a NEW migration.
   - Keep both sides of `database.types.ts`, `.env.example`, `docs/go-live.md` and `nav.ts`, and regenerate the types.
4. Full gate, each step once, under the EN292 lock (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`; lane 1 may hold it, so wait):
   - db reset, seed:packs, demo:seed
   - test:db
   - unit
   - int (verbose to a file)
   - typecheck
   - lint
   - build
   - gen:types (no diff)
   - the WHOLE e2e suite
   - `npm audit --omit=dev`
   - demo:reset

   A failure is a finding. Under load, sample the CPU, run each failed file alone once, and report. A real break blocks the push.
5. Run `git push -u origin feat/lane2-audit-a2`. The controller then fast-forwards feat.
6. Report: LEDGER\merge-audit-a-report.md (commit map, pack bumps, stamps, conflicts, counts, final sha).

No subagents; no cross-session messages.

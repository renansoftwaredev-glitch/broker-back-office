# Merge F1-3a report (lane 2, EN651)

**Status: the full merge gate passed on head d09638c8. e2e run 1 gave 566 of 566, nothing failed or flaky. One step needed a second
run: the first typecheck failed on stale `.next/dev` route types (see Notes); after `.next` was cleared it passed. Nothing else failed.**
feat, main and staging were not touched. The live eval stays Renan's step (EN651) and was not tried again.

## Refs
- **Head:** `d09638c868e68c4bb37d697fa24ae589e3fa372a` (d09638c8), local `feat/lane2-f1-3a` in `Worktrees\lane2`.
- **Rebase:** at 08:30Z, after `git fetch`, `refs/remotes/origin/feat/automation-engine` was `95de0931` (Merge FX-0). The 9 F1-3a commits
  (62430029..7fd267e4) rebased onto it with no conflicts and no stash:
  - the two sides share no file (`git diff --name-only` from 62430029 compared both ways);
  - none of feat's added files existed untracked in lane 2; feat touches neither skip-worktree file (`supabase/config.toml`,
    `tests/unit/scripts/demo-safety.test.ts`);
  - feat brings 3 migrations (funding_fx0_fixes, funding_fx0_late_fees, funding_fx0_invoice_view); the gate below ran with them.
- **Commits now:** 78f1d0ee, 8f3ebec8, 98eb2daa, acdef8ea, 43c2fc3f, 8076cdb9, 88b265b9, 8fb5df07, d09638c8 (the same 9, rebased).
- **Patch-id: equal.** `git diff 95de0931..d09638c8 | git patch-id --stable` and `git diff 62430029..7fd267e4 | git patch-id --stable` both
  give `8dbfe81f778bb2a71dd3f3449ce84174afa2349f`, with and without `.superpowers` excluded; both diffs are 47 files, +7,058 / -9.
- **Backup:** `origin/feat/lane2-f1-3a-b` = d09638c8, a new branch pushed at 08:30:31Z, no force. `origin/feat/lane2-f1-3a` stays at
  7fd267e4 (moving it would need a force push).
- **After the gate (10:08Z):** a fresh fetch still showed origin feat = 95de0931, and `git merge-base --is-ancestor
  refs/remotes/origin/feat/automation-engine HEAD` passed, so feat can fast-forward to d09638c8.
- **Migration:** none in F1-3a.
- **Lock (EN493):** `Worktrees\e2e.lock`, holder "lane 2 Merge F1-3a gate (feat/lane2-f1-3a-b d09638c8) 2026-11-07T08:30:40Z". It was
  free at 08:30:40Z and taken atomically (noclobber); released at **10:08:32Z**, after checking that the holder line was mine.

## Gate (from a fresh reset, in the controller's order, head d09638c8, lane 2 stack 563xx)
| Step | Result | Time (Z) |
|---|---|---|
| 1. db reset (`supabase db reset --local`) | exit 0; applied FX-0's three migrations | 08:30:52–08:31:28 |
| 2. seed:packs | "Seeded 14 new pack(s); 0 already up to date" | 08:31:28–08:31:29 |
| 3. gen:types | no content diff (`git diff --quiet` clean); the line-endings-only file was restored, not staged | 08:31:31–08:31:32 |
| 4. test:db | Files=205, Tests=11780, Result: PASS | 08:31:38–08:35:04 |
| 5. unit | 395 files, 9,555 passed, 0 failed | 08:35:14–08:35:50 |
| 6. integration (NODE_OPTIONS=--max-old-space-size=4096) | 122 files, 1,247 passed, 0 failed | 08:35:53–09:11:15 |
| 7. typecheck | first run **exit 2** ("Type 'string' is not assignable to type 'never'", stale `.next/dev` types, see Notes); after `.next` was cleared and the build ran, **exit 0** | 09:11:23–09:11:56; 09:13:20 |
| 8. lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files | 09:11:56–09:12:24 |
| 9. build (stale `.next` removed first) | exit 0 (Next.js 16.4.2, Turbopack, compiled in 11.2 s, 37 static pages) | 09:12:24–09:13:12 |
| 10. demo:seed | exit 0 | 09:14:15–09:14:30 |
| 11. whole e2e, run 1 (NODE_OPTIONS unset; `npx playwright test`; port 3200 free before) | **566 passed of 566** in 53.4 min; 0 failed, 0 flaky; warm-up 120 of 120 pages in 47 s | 09:14:34–10:07:58 |
| 12. npm audit --omit=dev | "found 0 vulnerabilities" | 10:08:07 |
| 13. demo:reset | exit 0 | 10:08:08–10:08:22 |
| Worktree after | 0 changed paths outside `.superpowers`; port 3200 free | 10:08:22 |

- One e2e run was enough (the second allowed run was not needed).
- **Counts against Merge C392 (the last lane 2 merge, re-check EN643 for unit):**
  - test:db: 203 files / 11,604 tests → 205 / 11,780 (FX-0's pgTAP; F1-3a adds none);
  - unit: 391 files / 9,435 → 395 / 9,555. F1-3a's own: `ai/statement` 17, `funding/statements` 48, `funding/statement-scan` 27,
    `scripts/statement-eval` 15 (four new files, 107 tests) and `signing/pdf-pages` 2 → 3; the rest is FX-0's;
  - integration: 121 / 1,244 → 122 / 1,247 (FX-0's; F1-3a adds none);
  - e2e: 565 → 566 (FX-0's; F1-3a adds none).

## Notes (EN525)
- **The first typecheck failed, on stale build output, not on the code.** `tsconfig.json` includes `.next/dev/types/**/*.ts`, which
  `next typegen` does not rewrite. Lane 2's `.next/dev/types` were left from an earlier `next dev` run, made before FX-0 removed the
  Settings, Fees route (`src/app/(app)/clients/[clientId]/settings/fees/`, 3262984d); they still named it, which gives "Type 'string' is
  not assignable to type 'never'". The controller's order clears `.next` before the build (step 9), which came after typecheck (step 7).
  Once `.next` was cleared and built, typecheck exited 0 on the same tree. The earlier full typechecks of F1-3a (on 15a734dc and 7fd267e4)
  were clean, and the source did not change between the two runs here. For the next lane 2 gate: clear `.next` before typecheck.
- Nothing else failed. The live eval was not run (EN651: Renan's step, with his own key).

## CPU load (sampled every 60 s, 08:30–10:07Z, 96 samples)
- **Whole gate:** median 32.5%, min 7%, max 70%. No sample reached 90%, so no top-process capture fired.
- **Integration** (08:35–09:11Z, 35 samples): median 23%, min 7%, max 50%.
- **e2e run 1** (09:14–10:08Z, 53 samples): median 40%, min 15%, max 66%. For comparison, Merge C392's passing run had median 42.5% and
  max 88%.
- No other heavy program showed in the samples; nothing was stopped. The only processes started were mine (the scans, vitest, the build,
  Playwright and its `next dev` on 3200, the sampler), and each ended on its own.

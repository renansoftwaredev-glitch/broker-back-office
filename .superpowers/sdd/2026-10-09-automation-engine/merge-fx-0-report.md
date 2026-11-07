# Merge FX-0 report (lane 1, ruling EN648)

REPORT: FX-0 implementer: Merge FX-0 gate on 95de0931: DONE

- **Head:** local `feat/automation-engine` = **95de0931** (docs(ledger) bad77e22 rebased; only `.superpowers` files), on top of the eight
  FX-0 commits, on origin feat **62430029** (Merge C392).
- **Rebase:** `git fetch`, then `git rebase refs/remotes/origin/feat/automation-engine`; clean, no conflicts, no stash (the working tree
  had no tracked changes). Origin feat 62430029 is an ancestor of 95de0931.
  - fe430d70 test(funding): FX-0 failing first ... (was eca22160)
  - 3262984d fix(funding): FX-0: the fee per client named in its consent ... (was 5bd997cf)
  - 99c0ed52 fix(funding): FX-0 gate: the fee consent's amount and percent read as typed (was 36e557db)
  - f7bfed95 test(funding): FX-0 fix round 1 failing first (EN644) ... (was 5e1f907f)
  - d8cca51d fix(funding): FX-0 fix round 1 (EN644) ... (was 0972edbe)
  - a6185567 test(funding): FX-0 fix round 2 failing first (EN646) ... (was 541e3469)
  - a855ee97 fix(funding): FX-0 fix round 2 (EN646) ... (was 6907d2d4)
  - 95de0931 docs(ledger): Merge C392, FX-0 review rounds and fixes, F-1 spec 1.5, F1-3a brief (EN641-EN648) (was bad77e22)
- **Patch-id (code, `.superpowers` and `.claude` excluded):** gated `c6ad2fd0..6907d2d4` = `1ebfa5216027cfeaf1d6876e02734af74b555595`;
  rebased `62430029..a855ee97` = the same; `62430029..95de0931` = the same (the ledger commit adds no code).
- **Backup:** pushed `origin/feat/lane1-fx-0-b` = 95de0931 (a new name, no force). Feat not pushed.
- **Lock (EN493):** free when asked; my background until-loop took it with noclobber at **2026-11-07T05:59:51Z**, holder "lane 1 Merge
  FX-0 gate (feat/automation-engine 95de0931) 2026-11-07T05:59:51Z". Released at **07:40:11Z** after checking the holder line was mine.
  Another lane took it right after.

## Gate (all on 95de0931, in this order)

| Step | Result | Time (UTC) |
|---|---|---|
| `supabase db reset` | newest migration 20261107053451 | 06:00:08 |
| `npm run seed:packs` | 14 packs | 06:00:47 |
| `npm run gen:types` | **no diff** (git showed the file as modified for line endings only; `git diff --stat` empty; restored with checkout, not staged) | 06:01 |
| `npm run test:db` | **205 files, 11,780 assertions, PASS** | 06:01-06:04:32 |
| Unit (`npm test`) | **391 files, 9,447 passed** (FX-0's 9,361 + C392's receptionist tests) | to 06:05:13 |
| Integration (`test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **122 files, 1,247 passed** (2,168 s) | 06:05:20-06:41:29 |
| Typecheck | clean | 06:42 |
| Lint | 0 errors, 2 warnings (`.superpowers/.../design/mock-src/*.mjs`, not this task's) | 06:42 |
| Build (`.next` removed first) | compiled; **37/37** static pages | 06:42:47-06:43:32 |
| `npm run demo:seed` | pass; Trifecta Funding (Demo): 1 deal funded ($50,000; fee line and commission made from the demo's fee consent) | 06:43:51-06:44:06 |
| Whole e2e, ONE run, NODE_OPTIONS unset | **566 passed of 566, 0 flaky, 0 failed** (55.2 min) | 06:44:14-07:39:26 |
| `npm audit --omit=dev` | **found 0 vulnerabilities** | 07:39 |
| `npm run demo:reset` | pass | 07:39:49-07:40:02 |

No failure, so no second e2e run and nothing to report under EN525.

## CPU (Win32_Processor LoadPercentage, every 60 s, 06:00:06Z to 07:39:49Z, 99 samples)

| Window | Samples | Min | Median | Mean | p90 | Max |
|---|---|---|---|---|---|---|
| Whole gate | 99 | 9 | 38 | 43.6 | 77 | 100 |
| Integration (06:05-06:41) | 35 | 9 | 26 | 29.5 | 40 | 99 |
| Whole e2e (06:44-07:39) | 54 | 14 | 48 | 51.8 | 90 | 100 |

9 samples were at 90% or more, all during the e2e. The sampler was a PowerShell loop I started and stopped after demo:reset; no other
process was touched. No dev server was left on port 3100.

## Files

- `LEDGER\merge-fx-0-report.md` (this file). Nothing was staged or committed during the gate; the working tree has no tracked changes.

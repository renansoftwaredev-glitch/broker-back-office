# Merge QF-5 report: lane 1 feat = 137a094c + QF-5 (ruling EN798)

**Status: DONE.** Final sha `aa62c635fede6a598549f57debc6712b92b697fd` (local `feat/automation-engine`; backup `origin/feat/lane1-qf5`).
`origin/feat/automation-engine` is still `137a094c`. The controller pushes feat.

## Base
- At the start, HEAD was `137a094c`, the same as `origin/feat/automation-engine` (checked again after `git fetch`).
- `git status` showed one tracked change, ` M .superpowers/.../progress.md`, plus the known untracked folders. I never staged, restored or stashed `progress.md`.

## Commit map (cherry-pick -x, in order, `6496b1cd..origin/feat/lane2-qf5`, head `c1488e49`)
All 12 commits touch code or tests. None is ledger-only, so I skipped none.

| Lane 2 | Lane 1 | Subject |
|---|---|---|
| `10a48aac` | `1e20b935` | test(qf5): the signing writer, failing first, by hand in three browsers |
| `d7f4b516` | `778ec604` | fix(signing): QF-5 the document writer types where a person clicks, ... |
| `07ba5d3b` | `4aabda1d` | fix(signing): QF-5 drop the value click handler ... |
| `7aeb69fa` | `5bcb7df2` | fix(signing): QF-5 bring back the value click handler ... |
| `719076b6` | `8b57ba88` | test(qf5): fix round 1 failing first ... |
| `60c098f6` | `3df06cee` | fix(signing): QF-5 fix round 1 ... |
| `f725f2a2` | `36242ed1` | test(qf5): fix round 2 failing first ... |
| `70c91c5b` | `9f6ab21a` | fix(signing): QF-5 fix round 2 ... |
| `01029990` | `00d23900` | test(qf5): fix round 3 failing first ... |
| `4f6d3dce` | `7bc645a5` | fix(signing): QF-5 fix round 3 ... |
| `a76e4e48` | `4c5e9249` | test(qf5): fix round 4 failing first ... |
| `c1488e49` | `aa62c635` | fix(signing): QF-5 fix round 4 ... |

- **Conflicts:** none.
- **Same content:** `git diff 6496b1cd origin/feat/lane2-qf5` and `git diff 137a094c HEAD` are byte-identical (9 files, +1,088 -26).
- **`npm ci`:** done. `happy-dom@21.0.4` is installed (deduped under vitest).
  - npm's allowScripts check skipped two postinstall scripts, `esbuild@0.28.2` and `unrs-resolver@1.12.2`.
  - Every later step passed without them.

## Gate (EN798), with exact counts
Gate script and logs: `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-qf5\` (`gate.sh`, `summary.txt`, `cpu.log`, one log, JSON and summary per run).

| Step | Result | Time (Z) |
|---|---|---|
| 1. `.next` cleared; typecheck; lint (no lock) | typecheck exit 0. lint exit 0: 0 errors, 7 warnings, all under `.superpowers`, none in `src` or `tests`. Two are the known tracked mock scripts (`98-batch1.mjs`, `partners.mjs`). Five are in the untracked QA-3 scripts (`design/qa-3/scripts/...`), which did not exist at QF-5's gate. | 11:21:04–11:22:37 |
| 2. whole unit suite | **457 files, 10,414 of 10,414** (66 s) | 11:22:37–11:23:50 |
| 3a. `npm run test:e2e:writer` on `next dev` (Chromium, Firefox, WebKit) | **21 of 21** (7 tests x 3 browsers), 0 flaky | 11:23:55–11:27:27 |
| 3b. signing.spec alone, Chromium | **6 of 6** | –11:28:39 |
| 3b. signing-fields.spec alone, Chromium | **3 of 3** | –11:29:57 |
| 3b. signing-handoff.spec alone, Chromium | **3 of 3** | –11:31:05 |
| 3b. signing-signer.spec alone, Chromium | **4 of 4** | –11:32:04 |
| 3b. signing-signers.spec alone, Chromium | **5 of 5** | –11:33:15 |
| 3b. signing-write.spec alone, Chromium | **5 of 5** | –11:34:24 |
| 3b. bulk-send | no such spec in `tests/e2e` | |
| 4a. `.next` cleared; `next build` | exit 0 on the first try: compiled in 12.2 s, 38/38 pages | 11:34:31–11:35:26 |
| 4b. the writer spec on `next start -p 3100`, three browsers | **21 of 21** | 11:35:28–11:36:47 |
| 4c. `csp.spec` on `next start -p 3100`, three browsers | **12 of 12** (4 per browser) | 11:36:49–11:40:07 |

- **Signing specs on dev:** 26 of 26 (3b), plus the writer's 21 (3a).
- **The production runs** used lane 1's gitignored `tests/e2e/.auth/pw-prod.config.ts`, the one from Merge QF-3+QF-4.
  - It is the repo's `playwright.config.ts` with the three browsers and `webServer` = `npx next start -p 3100` (`E2E_PRODUCTION=1`).
  - For 4b, I passed `tests/e2e/signing-writer.spec.ts` as the filter. That is what `test:e2e:writer` runs: the same base config, the same three projects and the same spec.
  - I could not run `npm run test:e2e:writer` itself against the build, because its config always starts its own `npm run dev`.
- **Stopping the server:** Playwright stopped `next start` after each run. After 4c, nothing listened on 3100.
- **Other notes:**
  - Every e2e run used `--workers=1`.
  - No run ended in a setup error.
  - Nothing touched `release-1` or the app on 3300.

## Reruns
None. Every run passed the first time. There were no load flakes and no reds.

## Lock times
The lock file was free each time I asked for it, so there was no wait. Each line was taken with noclobber and released by the gate script once it checked that the line was still its own.

| Holder line | Held (Z) |
|---|---|
| `lane1 merge QF-5 s2-unit 2026-11-12T11:22:37Z` | 11:22:37–11:23:50 |
| `lane1 merge QF-5 s3-signing-e2e-dev 2026-11-12T11:23:50Z` | 11:23:50–11:34:24 |
| `lane1 merge QF-5 s4-production 2026-11-12T11:34:24Z` | 11:34:24–11:40:10 |

After 11:40:10Z the lock file does not exist. No lane 1 line remains.

## CPU and games
- **Samples:** 38, about every 30 s, in `cpu.log` (Win32 LoadPercentage, game cores over 5 s, top 3 processes).
- **Quiet checks** before each step (5 s, the whole machine):
  - typecheck and lint 15%
  - unit 10.8%
  - signing e2e 13.8%
  - production 6.6%
- **LoadPercentage per step:**

| Step | Samples | Min | Median | Max |
|---|---|---|---|---|
| 1 typecheck, lint | 3 | 73% | 82% | 87% |
| 2 unit | 3 | 84% | 100% | 100% |
| 3 signing e2e on dev | 20 | 37% | 81% | 100% |
| 4 build and production runs | 12 | 25% | 64% | 88% |

- **Games:** VALORANT was never seen.
  - The Roblox player (PID 27076) was idle the whole time: at most 0.08 core.
  - Roblox Studio (PIDs 21396, 26264) used at most 0.23 core.
- **The game watcher** never fired. No BUSY flag was written, and it stopped no process.
- **QA-3:** browsers against 3300 (Firefox, WebKit) show up in the top processes at times. That is the load the brief expects.

## C420 (tightened)
`git status --short -- .superpowers`, before and after each run:

| When | Lines |
|---|---|
| Before the gate | 1: ` M .superpowers/sdd/2026-10-09-automation-engine/progress.md` |
| After each of the 9 e2e runs | 1 (the same line); 0 `.png` rewritten |
| At the end | 1: ` M .../progress.md` |

- I restored 0 files: no run rewrote a ledger `.png`, and no other tracked file changed.
- I restored no folder, no `.md` and no `.diff`. `progress.md` still shows ` M`.

## Push
- **The push:** at 11:40Z, `git push origin HEAD:refs/heads/feat/lane1-qf5` created the branch at `aa62c635`. Before the push, `git ls-remote` showed that the branch did not exist. No force.
- **Not pushed:** `feat/automation-engine` (still `137a094c` on origin).

## Processes (EN789)
- **What I started:** the gate script, its watcher (`watch.ps1`), `next dev` and `next start` (both through Playwright), and my waiters and monitor.
- **One script flaw:**
  - The watcher waits for `gate.sh` to exit, and Git Bash kept the gate's `bash.exe` (PID 35564) alive while the watcher (PID 35988) ran.
  - So both stayed up after "GATE DONE". I checked that both were mine, started at 11:21:03Z, and stopped them with `taskkill /T` on 35564.
- **Now:** no process of mine is running, and port 3100 is free.
- **Not touched:** I stopped no process I did not start.

## Not run or not checked
- **Not in the reduced gate (EN798):** test:db, integration, gen:types, the whole e2e, demo:seed and demo:reset.
- **Not done:** `npm audit`, the real model, `.env.local`, `.demo/login.md` and `client-audits/`.
- **Lane 2:** read only (its branch log and diffs).

## Decisions for the controller
- None blocking. feat is ready to fast-forward `137a094c..aa62c635`.
- **For awareness:** lint now shows 7 warnings, not 2. The 5 new ones are in the untracked QA-3 scripts under `.superpowers/.../design/qa-3/scripts/`. They are not in the repo's code and are not from QF-5.

# Merge F1-2i (EN755): gate report

**Status: GREEN.** The whole gate passed on the first run, with no flake and no rerun:
- no rebase was needed: origin feat is still `a3c57068` (Merge F1-2h), and it is an ancestor of the head;
- db reset (442 migrations), seed:packs, gen:types, test:db, unit, integration, typecheck, lint, build, demo:seed, npm audit and demo:reset
  all passed;
- the whole e2e passed **607 of 607** in one run (1.0 h).

Nothing was pushed to feat, main or staging. The controller can fast-forward feat from `a3c57068` to `c4d40e06`.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Head **`c4d40e06c019b20128c90677c4880cb59f024a16`** (`c4d40e06`). That is `a3c57068` plus 9 commits:
  - F1-2i's 6 code commits: `ad4b46e8`, `b50db9cd`, `4865bc34`, `a4623900` (the first round) and `b9c85621`, `73c6e5f3` (fix round 1);
  - the controller's 3 ledger commits, `9e48aabb`, `203b39de` and `c4d40e06`, which touch only `.superpowers/` (checked commit by commit).
- **No rebase.** `git fetch origin feat/automation-engine` gave FETCH_HEAD `a3c57068`, and `git merge-base --is-ancestor FETCH_HEAD HEAD`
  passed. No commit was rewritten and no untracked file was moved.
- F1-2i's files outside `.superpowers/`: `src/lib/funding/missing.ts`, three migrations, `supabase/tests/funding_f1_owner_id_requests.test.sql`,
  `tests/integration/funding-messages.test.ts` and `tests/unit/funding/missing.test.ts`.
- `package.json` and `package-lock.json` did not change, so no `npm ci` was run.
- Backups:
  - the new `origin/feat/lane1-f1-2i-b` at `c4d40e06` (plain push of a new branch, no force);
  - `origin/feat/lane1-f1-2i` at `73c6e5f3`, unchanged (the fix round 1 code head; it lacks only the ledger commit `c4d40e06`).
- HEAD did not move during the gate. After a final fetch at the end, origin feat is still `a3c57068`, and it is still an ancestor of HEAD.

## Where F1-2i meets the rest of feat

F1-2i adds a "Photo ID, owner N of M" request on the client's link when one owner's ID is accepted and more owners are named. No e2e file
failed on it:
- `funding-deal.spec.ts` 18/18, `funding-portal.spec.ts` 9/9 and `funding-apply.spec.ts` 5/5;
- `document-link.spec.ts` 9/9 and `submissions.spec.ts` 12/12, which drive the link and its requests;
- `vault.spec.ts` 4/4.

So there is no red from the two changes meeting to report. Lane 2's F1-8 is not on this head, so its e2e changes were not part of this
run. That meeting point comes at F1-8's merge gate, where a co-owner deal that accepts one photo ID will now gain a request (F1-2i's
report, concern 6).

## The whole gate

The script is `scratchpad\merge-f1-2i\gate.sh`. It is Merge F1-2h's `gate.sh` with only the folder, the holder line
(`lane1 Merge F1-2i <UTC>`) and the header comment changed. It keeps the rules of the last gates:
- a unit or integration file that fails alone gets one more alone run, and fails the gate only if it fails twice;
- the build's `next/font/google` fetch error is retried as a setup error (it did not happen);
- a whole e2e run that runs no test is retried as a setup error (it did not happen);
- EN740 for `calls-transcripts.spec.ts:87` (it was not needed).

C475 needed no special case. The e2e ran from 13:04:48Z to 14:07:21Z, outside the 06:00Z-08:00Z window, and `funding-portal.spec.ts:367`
ran at 13:31:55Z and passed (12.4 s).

Logs, `summary.txt`, `cpu.log`, `restored.txt`, `lock-wait.log`, `flakes.txt` (empty), `failed-files.txt` (empty), the e2e JSON and its
per-file and per-test summary (`11-e2e-1.txt`) are in
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-2i\`.

| Step | Result |
|---|---|
| Lock | Held by lane 2 (`lane2 F1-8 2026-11-10T12:02:27Z`) when the gate started at 12:04:25Z. The gate waited, checking every 60 s (last seen held at 12:19:26Z), and never touched lane 2's lock. Taken atomically (noclobber) at 12:20:26Z as `lane1 Merge F1-2i 2026-11-10T12:20:26Z`, held without a gap until 14:07:41Z (after demo:reset), then removed after checking the holder line was its own. |
| db reset | pass, **442 migrations** (439 + F1-2i's three), last `20261110115512_funding_f1_owner_id_lock.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: **229 files, 12,693 tests** (227 s). That is 228 + 1 files and 12,667 + 26 tests, F1-2i's new pgTAP file. |
| unit | **443/443 files, 10,199/10,199 tests** (40 s). No failure. |
| integration (`--max-old-space-size=4096`) | **127/127 files, 1,302/1,302 tests** (2,247 s). No failure. |
| typecheck | exit 0 (`next typegen` then `tsc --noEmit`, 5 s) |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before (`mock-src/98-batch1.mjs`, `mock-src/partners.mjs`) |
| build | exit 0, 38 static pages; no font-fetch error |
| demo:seed | exit 0 (it seeded; no refusal) |
| port 3100 | free before the e2e; nothing listening at the end. No tracked change before the e2e. |
| **whole e2e** (`--workers=1`, 13:04:48Z-14:07:21Z) | **607 passed, 0 failed, 0 did not run, 0 flaky, of 607** (1.0 h). No setup error. |
| batch and alone reruns | none needed |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e. The gate ran in one part, in the brief's order.

The funding files and the other files near F1-2i, in the whole run:

| File | Result |
|---|---|
| `funding-apply.spec.ts` | 5/5 |
| `funding-consent.spec.ts` | 4/4 |
| `funding-deal.spec.ts` | 18/18 |
| `funding-hq.spec.ts` | 9/9 (`:401` in 6.7 s at 13:28Z) |
| `funding-money.spec.ts` | 8/8 |
| `funding-portal.spec.ts` | 9/9 (`:367`, C475's test, 12.4 s at 13:31Z) |
| `document-link.spec.ts` | 9/9 |
| `submissions.spec.ts` | 12/12 |
| `vault.spec.ts` | 4/4 |
| `calls-transcripts.spec.ts` | 2/2 (`:87` in 25.7 s against its 90 s limit) |
| `plans.spec.ts` | 27/27 |
| `proposals.spec.ts` | 18/18 |

The web server's log has the usual `Error: aborted` lines from cancelled page loads, 318 of them.

## Flakes

None. No unit, integration, test:db or e2e file failed, so no file needed a rerun.

## CPU while the gate ran

These are 30 s samples from `cpu.log`, 205 in all.
- Roblox Studio (`RobloxStudioBeta`, PID 29340) was open for the whole gate.
- No VALORANT, Roblox Player or other game was seen.
- Only 5 samples were at 90% or more (12:25:08Z, 13:05:25Z, 13:05:58Z, 13:22:43Z, 13:55:42Z). On those, the top processes were `node` (7),
  `vmmemwsl` (5), `msmpeng` (3), `system` (2), `searchindexer` (2) and `chrome` (2).
- I did not start or stop any of these processes.

| Window | Samples | Median | Range | At 100% |
|---|---|---|---|---|
| db reset to unit, 12:20Z to 12:25Z | 10 | 38.5% | 20 to 100% | 1 |
| integration, 12:25Z to 13:03Z | 72 | 34% | 11 to 71% | 0 |
| typecheck to demo:seed, 13:03Z to 13:04Z | 3 | 64% | 45 to 74% | 0 |
| the whole e2e, 13:04Z to 14:07Z | 120 | 48% | 17 to 97% | 0 |
| audit to demo:reset, 14:07Z | 0 | - | - | - |

The load was close to Merge F1-2h's (whole e2e median 48% both times).

## Restored files (C420)

After the whole e2e, 59 tracked files were restored with `git checkout --` and never committed. They are the same 59 ledger screenshots as in
Merge F1-2h, all under `.superpowers/sdd/2026-10-09-automation-engine/design/built/`:
- `f1-4/` (2): `step-5-1440`, `step-5-390`;
- `f1-5a/` (5): `close-dialog-390`, `closed-390`, `offers-1440`, `offers-390`, `preferences-390`;
- `f1-5b/` (9): `file-funded`, `file-lenders`, `file-lost` and `file-offers`, each at 1440 and 390, plus `file-offers-200-percent`;
- `f1-6b/` (22): `apply`, `closing`, `documents`, `funded`, `lost`, `offers`, `offers-staff`, `passed` and `review`, each at 1440 and 390,
  plus `funded-staff-1440`, `missing-390`, `send-dialog-1440` and `signed-1440`;
- `f1-7/` (2): `card-1440`, `card-390`;
- `f1-9/` (9): `hq-money-1440`, `hq-money-390`, `hq-money-200-percent`, `hq-money-processor-1440`, `hq-money-processor-390`,
  `hq-staff-1440`, `hq-staff-390`, `hq-staff-processor-1440`, `hq-staff-processor-390`;
- `f1-10/` (10): `hq-no-hub-staff-1440`, `hq-numbers-waiting-1440`, `hq-numbers-waiting-390`, `offers-1440`, `offers-390`,
  `signed-again-1440`, `signed-again-390`, `signed-application-390`, `signed-stopped-1440`, `step-5-document-390`.

No ledger file other than a screenshot changed. No tracked file was changed before the run. After demo:reset the worktree had no tracked
changes.

## Not run, and for the controller

1. Nothing is red, and there is nothing to decide for this gate. The controller fast-forwards `feat/automation-engine` from `a3c57068` to
   `c4d40e06`.
2. **F1-8's merge gate will be where F1-2i meets lane 2's e2e.** On a co-owner deal, accepting one owner's photo ID on the link now adds
   "Photo ID, owner 2 of 2". Any F1-8 e2e that expects the photo ID item done, or counts the link's items, after one acceptance on such a
   deal will go red there. Nothing on this head does that.
3. **The December 1 date from Merge F1-2h still stands.** `funding-deal.spec.ts:188-190` reads fixed months (Aug, Sep, Oct 2026), and the
   C463 case fails from December 1, 06:00Z. It passed today because the client's month is November. It is lane 2 follow-up 1, for F1-8.
4. The paid statement eval was not run, and no test called the real model.
5. This report is not committed (`.superpowers/` is never staged here).
6. The lock was free when the gate ended (my line removed at 14:07:41Z; no lock file afterwards).

No processes were stopped. Nothing outside the gate's own steps was started or killed.

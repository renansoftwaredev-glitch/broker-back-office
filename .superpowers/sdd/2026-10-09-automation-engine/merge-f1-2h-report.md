# Merge F1-2h (EN752): gate report

**Status: GREEN.** The whole gate passed on the first run, with no flake and no rerun:
- the rebase onto origin feat `014c8650` (Merge F1-10) had no conflicts;
- db reset (439 migrations), seed:packs, gen:types, test:db, unit, integration, typecheck, lint, build, demo:seed, npm audit and demo:reset
  all passed;
- the whole e2e passed **607 of 607** in one run (1.0 h), with every F1-10 funding file in it.

Nothing was pushed to feat, main or staging. The controller can fast-forward feat from `014c8650` to `4edad6ad`.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `033e3253`. That is old base `839f47ac` plus 26 commits:
  - F1-2h's 20 code commits, `8f8e58d5` to `d8228bfc` (the first round, fix round 1 and fix round 2);
  - the controller's 6 ledger commits, which touch only `.superpowers/` (checked commit by commit).
- Rebased with a plain `git rebase` onto FETCH_HEAD = `014c8650` (Merge F1-10).
  - All 26 commits replayed with **no conflicts**. The subjects match one for one.
  - No tracked change was in the way, and no untracked file blocked the rebase, so **nothing was moved**.
  - F1-10 and F1-2h touch no file in common, `.superpowers/` included:
    - F1-10's 40 files (`839f47ac..014c8650`) are the HQ and deal pages, the portal page, `attention-list.tsx`, the apply, deal and portal
      components, `stips-list.tsx`, `submissions-panel.tsx`, `link-copy.ts`, `portal.ts`, eight e2e files with `users.ts`, and eleven unit
      files;
    - F1-2h's 39 files outside `.superpowers/` are the answers and sign routes, `actions/offers.ts`, `data/lenders.ts`,
      `database.types.ts`, `application-server.ts`, `programs.ts`, `vault/link.ts`, eight migrations, eleven pgTAP files, one fixture,
      four integration files and seven unit files.
  - After the rebase, the only difference from the old head is exactly F1-10's 40 files.
- Final head **`4edad6ada1811cb7430ff075bee9d24a93e3d672`** (`4edad6ad`), pushed as the new branch `origin/feat/lane1-f1-2h-b` (no
  force). `origin/feat/lane1-f1-2h` is unchanged at `d8228bfc`. HEAD did not move during the gate.
- Backups:
  - `origin/feat/lane1-f1-2h` at `d8228bfc`, the fix round 2 code head on the old base;
  - the new `origin/feat/lane1-f1-2h-b` at `4edad6ad`;
  - the old head `033e3253`, in the reflog.
- After a final fetch at the end, origin feat is still `014c8650`, and it is an ancestor of HEAD (checked with
  `git merge-base --is-ancestor`).
- `package.json` and `package-lock.json` did not change, neither in `839f47ac..014c8650` nor in F1-2h, so no `npm ci` was run.

| Old | New | Subject |
|---|---|---|
| 8f8e58d5 | c681fbbc | test(funding): F1-2h C469 failing first: a submission and the application's dates count on the client's own day |
| 20ba7805 | 6fdac3e5 | test(funding): F1-2h C469 failing first: one helper for the client's today, and a month's edge at any hour |
| 3d0f3f01 | 0bb51fd7 | fix(funding): F1-2h C469 a submission and the application's dates count on the client's own day |
| 41d6955e | 8eea0ff1 | test(funding): F1-2h C465 failing first: the statements item is held only by the latest 3 months, read |
| 2f022089 | 2e24bedd | feat(funding): F1-2h C465 the statements item is held only by the latest 3 months, read |
| 4e74dccd | 208895c8 | test(funding): F1-2h C466 failing first: a photo ID for each owner the application names |
| 0c3b974a | 02639bed | feat(funding): F1-2h C466 a photo ID for each owner the application names |
| cb80f031 | 9f86d29a | test(funding): F1-2h C470 failing first: the portal's statements line, months and a date only |
| 2ffc3fce | 18a63b25 | feat(funding): F1-2h C470 the portal's statements line: the months read and the day the figures were confirmed |
| 252be349 | 9e2e2340 | test(funding): F1-2h C471 failing first: each confirmation keeps the proposal it was made against |
| ccd72572 | b5d52f60 | feat(funding): F1-2h C471 each confirmation keeps the proposal it was made against |
| 24f1852b | 3b094757 | test(funding): F1-2h C472 failing first: the sign route refuses a page whose shown lines changed |
| b6d2be8e | 117c6dc1 | feat(funding): F1-2h C472 the sign route refuses a page whose shown application or disclosure changed |
| b7dbd240 | 4557d422 | test(funding): F1-2h C474 failing first: one request per item key on a link |
| cf96ef01 | 0b6a503d | feat(funding): F1-2h C474 one request per item key on a link |
| c6d07e10 | 4b79695a | test(funding): F1-2h C472 the unit's fake client typed as scopedDb's (typecheck) |
| 325a7cc5 | 7d381818 | docs(ledger): Merge F1-10 done (feat 014c8650): the five release conditions on feat; F1-10 rounds, re-review, screenshots; F1-8 brief carries |
| df91467d | ddc3c7cf | docs(ledger): F1-2h done by its implementer, EN543, review dispatched, F1-8 follow-ups |
| fe446178 | 8d1c839c | docs(ledger): F1-2h review, fix round 1 ruling (EN749), F1-8 follow-up list |
| 6b784c3d | f8e77135 | test(funding): F1-2h fix round 1 failing first: a shared request outlives its owner; due dates; months as a list |
| 35b6708d | 24277195 | fix(funding): F1-2h fix round 1: a shared request passes to a waiting condition; due dates; months as a list |
| a0f3a37b | 1bd1988f | docs(ledger): F1-2h fix round 1 done, M2 smaller variant ruled (EN750, C476), re-review dispatched |
| 176a6cda | b6f504d4 | docs(ledger): F1-2h re-review 1, small fix round 2 (EN751) |
| fb587007 | a79a2221 | test(funding): F1-2h fix round 2 failing first: a received shared request is handed on; the owner is not deleted |
| d8228bfc | 71f9ac7b | fix(funding): F1-2h fix round 2: a shared request is handed on whatever its status; its owner is not deleted |
| 033e3253 | 4edad6ad | docs(ledger): F1-2h fix round 2 done, EN752, Merge F1-2h dispatched |

## Where the two tasks meet

The two tasks share no file, so they could only meet at run time. Each meeting point the brief named passed:
- **F1-10's calls into lane 1** (`askClientForStips`, `deal_items_held` into `missingItems`, `figuresWaitingFrom`) and the optional
  `statements` on `PortalView`: typecheck passed, the whole unit suite passed, and the e2e files that use them passed (below).
- **C465 (the latest 3 months).** `funding-deal.spec.ts` passed 18/18, including the C463 case that reads Aug, Sep and Oct 2026 for the
  Review deal. It passes now because the client's month is November. From December 1 (Chicago) those months stop holding the item, as
  F1-2h's report says (lane 2 follow-up 1, for F1-8).
- **C466 (an ID per owner).** No funding e2e file failed on a photo ID: `funding-deal` 18/18, `funding-portal` 9/9, `funding-apply` 5/5.
- **Replace resets to asked (EN752).** `document-link.spec.ts` (its "Please replace" path at line 379) passed 9/9, and `submissions.spec.ts`
  passed 12/12.

## The whole gate

The script is `scratchpad\merge-f1-2h\gate.sh`. It is Merge F1-2g's `gate.sh` with only the folder, the holder line
(`lane1 Merge F1-2h <UTC>`) and the header comment changed. It keeps the rules of the last gates:
- a unit or integration file that fails alone gets one more alone run, and fails the gate only if it fails twice;
- the build's `next/font/google` fetch error is retried as a setup error (it did not happen);
- a whole e2e run that runs no test is retried as a setup error (it did not happen);
- EN740 for `calls-transcripts.spec.ts:87` (it was not needed).

C475 needed no special case. The e2e ran from 10:00Z to 11:01Z, outside the 06:00Z-08:00Z window, and `funding-portal.spec.ts:367` ran at
10:27:28Z and passed (12.3 s).

Logs, `summary.txt`, `cpu.log`, `restored.txt`, `mapping.txt`, `flakes.txt` (empty), the e2e JSON with its per-file and per-test summary
(`11-e2e-1.txt`), and the file lists of both sides are in
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-2h\`.

| Step | Result |
|---|---|
| Lock | Free when the gate started. Taken atomically (noclobber) at 09:15:45Z as `lane1 Merge F1-2h 2026-11-10T09:15:45Z`, held without a gap until 11:01:19Z (after demo:reset), then removed after checking the holder line was its own. |
| db reset | pass, **439 migrations** (431 + F1-2h's eight), last `20261110090537_funding_f1_handoff_fix.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: **228 files, 12,667 tests** (219 s) |
| unit | **443/443 files, 10,196/10,196 tests** (40 s). No failure. |
| integration (`--max-old-space-size=4096`) | **127/127 files, 1,301/1,301 tests** (2,231 s). No failure. |
| typecheck | exit 0 |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before (`mock-src/98-batch1.mjs`, `mock-src/partners.mjs`) |
| build | exit 0, 38 static pages; no font-fetch error |
| demo:seed | exit 0 (it seeded; no refusal) |
| port 3100 | free before the e2e; nothing listening at the end. No tracked change before the e2e. |
| **whole e2e** (`--workers=1`, 10:00:00Z-11:01:00Z) | **607 passed, 0 failed, 0 did not run, 0 flaky, of 607** (1.0 h). No setup error. |
| batch and alone reruns | none needed |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e. The gate ran in one part, in the brief's order.

The funding files and the other files the two tasks touch, in the whole run:

| File | Result |
|---|---|
| `funding-apply.spec.ts` | 5/5 |
| `funding-consent.spec.ts` | 4/4 |
| `funding-deal.spec.ts` | 18/18 |
| `funding-hq.spec.ts` | 9/9 (`:401`, the old `:392` and C469's test, 6.6 s at 10:24Z) |
| `funding-money.spec.ts` | 8/8 |
| `funding-portal.spec.ts` | 9/9 (`:367`, C475's test, 12.3 s at 10:27Z) |
| `document-link.spec.ts` | 9/9 |
| `submissions.spec.ts` | 12/12 |
| `vault.spec.ts` | 4/4 |
| `calls-transcripts.spec.ts` | 2/2 (`:87` in 25.2 s against its 90 s limit) |
| `plans.spec.ts` | 27/27 |
| `proposals.spec.ts` | 18/18 |

The web server's log has the usual `Error: aborted` lines from cancelled page loads, 310 of them.

## Flakes

None. No unit, integration, test:db or e2e file failed, so no file needed a rerun.

## CPU while the gate ran

These are 30 s samples from `cpu.log`, 202 in all.
- Roblox Studio (`RobloxStudioBeta`, PID 29340) was open for the whole gate.
- No VALORANT, Roblox Player or other game was seen.
- Only 5 samples were at 90% or more. On those, the top processes were `node` (6), `vmmemwsl` (5), `msmpeng` (4) and `system` (3).
- I did not start or stop any of these processes.

| Window | Samples | Median | Range | At 100% |
|---|---|---|---|---|
| db reset to unit, 09:15Z to 09:20Z | 10 | 43.5% | 26 to 100% | 1 |
| integration, 09:20Z to 09:57Z | 71 | 31% | 10 to 79% | 0 |
| typecheck to demo:seed, 09:57Z to 09:59Z | 4 | 55% | 31 to 69% | 0 |
| the whole e2e, 10:00Z to 11:01Z | 116 | 48% | 15 to 100% | 2 |
| audit to demo:reset, 11:01Z | 1 | 45% | - | 0 |

The machine was much quieter than in Merge F1-2g (whole e2e median 48% against 100%), which fits a run with no failure.

## Restored files (C420)

After the whole e2e, 59 tracked files were restored with `git checkout --` and never committed. All of them are ledger screenshots under
`.superpowers/sdd/2026-10-09-automation-engine/design/built/`:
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

No ledger file other than a screenshot changed, so none was left alone. No tracked file was changed before the run. After demo:reset the
worktree had no tracked changes.

## Not run, and for the controller

1. Nothing is red, and there is nothing to decide for this gate. The controller fast-forwards `feat/automation-engine` from `014c8650` to
   `4edad6ad`.
2. **A date that will break a test.** `funding-deal.spec.ts:188-190` reads fixed months (Aug, Sep, Oct 2026). With C465 now on this head,
   the C463 case fails from December 1, 06:00Z (Chicago's midnight). It passed today only because the client's month is November. This is
   lane 2 follow-up 1 in F1-2h's report, for F1-8; it should land before December 1.
3. The paid statement eval was not run, and no test called the real model.
4. This report is not committed (`.superpowers/` is never staged here).
5. The backup `origin/feat/lane1-f1-2h` is at `d8228bfc` on the old base. The rebased commits, the ledger commits included, exist only in
   the new `origin/feat/lane1-f1-2h-b` and locally (the old ones are in the reflog).
6. The lane 2 follow-ups from F1-2h's report and review (C470, C471, C472's hash, C474's stopgap, C466's co-owners) are unchanged by the
   merge. They are F1-8's.

No processes were stopped. Nothing outside the gate's own steps was started or killed.

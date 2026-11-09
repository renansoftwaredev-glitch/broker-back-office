# Merge F1-2b (EN711): gate report

**Status: GREEN.** Every gate step passed:
- db reset (421 migrations), seed:packs and gen:types;
- test:db, unit (two load flakes), integration (no flakes), typecheck, lint and build;
- demo:seed, the whole e2e (585 of 585 on the first run, so no e2e reruns), npm audit and demo:reset.

Nothing was pushed to feat, main or staging.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `6865f242`, which is old base `eac10a93` plus 38 commits: F1-2b's code commits (94dd23e4 to 8364f575, with EN703's 6eac5f91
  and C443's eeecbf08) and the controller's ledger commits.
- Rebased with a plain `git rebase` onto FETCH_HEAD = `6e302303` (Merge F1-5b), which is still origin feat.
  - All 38 commits replayed with **no conflicts**. The subjects match one for one.
  - No tracked change was in the way, and no untracked file blocked the rebase, so **nothing was moved**.
  - Merge F1-5b and F1-2b touch no file in common. F1-5b's 16 files are the link and portal screens, `link-copy.ts`, `portal.ts`, three
    e2e specs and five unit files. EN703's `tests/e2e/submissions.spec.ts:370` change replayed cleanly.
  - After the rebase, the only difference from the old head is Merge F1-5b's own files.
- Final head **`e329156cfda5e9a2dddc695421669ada9bd5482e`** (`e329156c`), pushed as the new branch `origin/feat/lane1-f1-2b-b`
  (no force). `origin/feat/lane1-f1-2b` is unchanged at `d60510f5`. No commits were made, and HEAD did not move during the gate.
- Backups: `origin/feat/lane1-f1-2b` (`d60510f5`, the head before fix round 3's ledger commits) and the new `origin/feat/lane1-f1-2b-b`.
  The old head `6865f242` is in the reflog. No extra local branch was made.
- After a final fetch, origin feat is still `6e302303` and is an ancestor of HEAD (checked with `git merge-base --is-ancestor`).
- `package.json` and `package-lock.json` did not change, neither in `eac10a93..6e302303` nor in F1-2b, so no `npm ci` was run.

| Old | New | Subject |
|---|---|---|
| 94dd23e4 | cc206e1e | test(funding): F1-2b failing tests: stips by item, approved messages, offer figures |
| c6987cf4 | 73cde46c | test(funding): F1-2b failing tests: a staff link's documents carry their item keys |
| e3c3037f | 489db9d8 | feat(funding): F1-2b stips by item, approved messages, offer figures |
| ced96f64 | 362617dd | test(funding): C421: the link page's offers comment says what the page does now |
| 7f72ccdb | ec5e3204 | test(funding): C439: a stuck file with no stage clock sorts last for Funding HQ's oldest |
| cb19aec6 | 03558c98 | test(funding): F1-2b cases the mutants asked for |
| 5ccc87cd | 4088db3c | test(funding): C440 failing: the portal's signed permissions carry when they stopped |
| a2e957bc | 7cb97934 | test(funding): C440 failing: portalView gives each signed permission its stop date |
| b61defb4 | a4a790ef | feat(funding): C440: the portal's signed permissions say when they stopped |
| 301e474d | c5d741e0 | test(funding): C442 failing: a stip leaves the client's link when its submission ends |
| 2e4cc75a | 0af7b976 | feat(funding): C442: a stip leaves the client's link when its submission ends |
| eeecbf08 | 53f9250c | test(payments): C443: an id of 1111 no longer reads as a card's last four in the log check |
| 4da4c4d4 | 5c476b90 | fix(funding): common.ts back to plain line endings |
| 872b4f8c | a46132ca | fix(funding): F1-2b's send reasons have words |
| d47929b1 | 04886170 | docs(ledger): Merge F1-5b done (feat 6e302303), F1-5b screenshots, C443 in the F1-2b brief, F1-4 dispatched (EN701) |
| ea179a96 | ca77273a | docs(ledger): F1-9 brief (C437, C438) |
| 143549a2 | a3865c5a | docs(ledger): F1-2b done by its implementer, EN543, rulings EN702 (F1-2f, C445) and EN703, review dispatched |
| 6eac5f91 | e64d94f3 | test(e2e): EN703: asking for a stip queues the approved email and its reminders, not a task |
| 98842bc6 | c9771196 | docs(ledger): EN703 done (submissions.spec.ts:370, 12/12 alone) |
| 9b3c84ef | 54cb4da9 | docs(ledger): F1-2b review, fix round 1 ruling (EN704), carry C446 |
| e9ec2443 | 1be7fb99 | test(funding): F1-2b fix round 1 failing tests (EN704) |
| 809e4648 | 47a0b454 | fix(funding): F1-2b fix round 1 (EN704): one reminder chain, approvals on a link that asks |
| 68c2188e | 332d3ee7 | test(funding): F1-2b fix round 1 cases the mutants asked for (EN704) |
| 6d150e0e | de03e424 | docs(ledger): F1-2f brief (C441, C445) |
| 7c7cf1d8 | f1cead07 | docs(ledger): F1-2b fix round 1 done, EN705, re-review dispatched |
| 210d7b15 | 7ac84baf | docs(ledger): F1-4 done by its implementer, EN543, review dispatched |
| 12047b8f | bef6cbf4 | docs(ledger): F1-2b re-review 1, fix round 2 ruling (EN706) |
| 16e0a986 | a0317e70 | test(funding): F1-2b fix round 2 failing tests (EN706) |
| 860cd57b | 5380dee6 | fix(funding): F1-2b fix round 2 (EN706): chains per link, give way only to a live chain |
| 250bd243 | 64460eb7 | docs(ledger): F1-4 review, fix round 1 (EN707), exception EN708, carries C448-C450 in the F1-2f brief |
| 2c121d8b | aa9af334 | docs(ledger): F1-2b fix round 2 done, re-review 2 dispatched |
| cd7bceb3 | c4fd8bf7 | docs(ledger): F1-2b re-review 2, fix round 3 ruling (EN709) |
| b3b80388 | a5e5bb21 | test(funding): F1-2b fix round 3 failing tests (EN709) |
| 8364f575 | 781e4f54 | fix(funding): F1-2b fix round 3 (EN709): one cover test, "every item" never covers details |
| 86debc49 | 8bd6f394 | docs(ledger): F1-4 fix round 1 done, re-review dispatched |
| d60510f5 | 69efeba0 | docs(ledger): F1-4 re-review ready to merge, EN710, carries C451-C453 in the F1-2f and F1-9 briefs |
| fba3dd9a | 89b13c7b | docs(ledger): F1-2b fix round 3 done, re-review 3 dispatched |
| 6865f242 | e329156c | docs(ledger): F1-2b re-review 3 ready to merge, Merge F1-2b dispatched (EN711) |

## The whole gate

The script is `scratchpad\merge-f1-2b\gate.sh`. It is Merge F1-2c's `gate.sh` with `en699.sh`'s e2e rerun machinery folded in, and these
changes:
- the new folder and the holder line `lane1 Merge F1-2b <UTC>`;
- the e2e runs with the line and JSON reporters, summarised per file by `report.mjs`;
- a failed e2e run goes through the EN699 path: all failed files in one batch, then each file that fails again alone, then a second
  alone run (twice alone = red). A run that ran no test is retried as a setup error;
- demo:seed refusing because the demo exists counts as seeded;
- C420 restores `.png` files and any non-ledger file. A changed ledger file that is not a screenshot is only listed, because the
  controller may be editing it.

Logs, `summary.txt`, `cpu.log`, `restored.txt`, `flakes.txt`, `mapping.txt` and the e2e JSON with its summary (`11-e2e-1.txt`) are in
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-2b\`.

| Step | Result |
|---|---|
| Lock, first hold | Lane 2's `lane2 F1-4 N1 2026-11-09T03:37:17Z` had released it by the time the gate started. I took it at 03:45:25Z (`lane1 Merge F1-2b 2026-11-09T03:45:25Z`). The script released it at 03:53:03Z when it stopped on the unit rerun (see Flakes). |
| Lock, second hold | Taken again at 03:54:00Z (`lane1 Merge F1-2b 2026-11-09T03:54:00Z`) and held without a gap until 05:34:59Z, after demo:reset. The e2e ran from 04:34:56Z to 05:34:41Z inside this hold. |
| db reset | pass, **421 migrations** (415 + F1-2b's six), last `20261109031926_funding_f1_stips_fix_3.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: 213 files, 12,325 tests (310 s) |
| unit | Whole run: 424 of 426 files and 9,906 of 9,909 tests passed (67 s). The 3 failures were timing limits in 2 files. Both files then passed without the suite (see Flakes). |
| integration (`--max-old-space-size=4096`) | **126/126 files, 1,280/1,280 tests** (2,331 s). No failure, so `payments-authorizenet.test.ts` passed in the whole run. |
| typecheck | exit 0 |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before (`design/mock-src/98-batch1.mjs:414`, `partners.mjs:5`) |
| build | exit 0, 37 static pages |
| demo:seed | exit 0 (it seeded; no refusal) |
| port 3100 | free before the e2e; nothing listening at the end |
| **whole e2e** (`--workers=1`) | **585 passed, 0 failed, 0 flaky, 0 did not run** (59.7 min), exit 0. No reruns were needed. |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e.

The gate ran in two parts. The first part stopped after unit (see Flakes). The second part (`FROM=int` in the same script) went on from
integration. Unit and test:db do not change the database, so integration ran on the same reset and seeded database it would have had in
one run, and the steps stayed in the gate's order.

Spec files that F1-2b and Merge F1-5b both bear on all passed in the whole run: `submissions.spec.ts` 12/12 (EN703's line 370 included),
`funding-portal.spec.ts` 6/6 and `document-link.spec.ts` 9/9.

## Flakes

- **Unit, 03:52Z, three timing tests in two files.** All failed under the whole suite while the machine was at 100% CPU:
  - `tests/unit/funding/statement-scan.test.ts` › "fix round 2: the scan's memory, outside the V8 heap (EN649 I-1, M-9)":
    - "a small file whose stream inflates to 512 MB is refused quickly, by the worker's own memory": 13,171 ms against 5,000 ms;
    - "where the worker cannot report its memory, the process's own growth stops it": 10,297 ms against 10,000 ms.

    These are the known C451 load flakes.
  - `tests/unit/scripts/statement-eval.test.ts` › "the dry run: the stand-in answers the truth, nothing leaves the machine" › "meets the
    bar on every fixture, raising exactly each fixture's flags and finding its open positions": the 5,000 ms test timeout. This is the
    stand-in dry run, which is part of the unit suite. It is not the paid eval, which was not run.
- **How they settled.**
  - **The script's rerun (03:52:43Z) was not truly alone.** It ran both files in one vitest invocation:
    - `statement-eval.test.ts` passed in full;
    - `statement-scan.test.ts` had 26 of 27 pass. The 512 MB test took 5,954 ms against 5,000 ms, and CPU was still at 100%.

    The script read that as red and stopped. That was my script's fault: the brief says each file alone.
  - **`statement-scan.test.ts` truly alone (03:53:21Z): 27/27 passed** (9.5 s).
  - I fixed the script to rerun each failed file in its own invocation, then resumed the gate at integration.
  - `statement-eval.test.ts` was not run alone. It passed in the shared rerun, which ran it with more load than an alone run would.
- **Integration:** none. C443's fix held: `payments-authorizenet.test.ts` passed in the whole run.
- **e2e:** none.

## CPU while the gate ran

These are 30 s samples from `cpu.log`, 207 in all. Roblox Player and Roblox Studio were open the whole time. VALORANT was never seen. I
did not start or stop either game.

| Window | Samples | Median | Range | At 100% |
|---|---|---|---|---|
| db reset to unit, 03:45Z to 03:53Z | 15 | 85% | 38 to 100% | 5 (the unit run and its rerun sat at 100%) |
| integration, 03:54Z to 04:33Z | 74 | 36% | 8 to 100% | 9 |
| typecheck to demo:seed, 04:33Z to 04:35Z | 4 | 39% | 27 to 100% | 1 |
| the whole e2e, 04:35Z to 05:35Z | 114 | 48% | 10 to 100% | 9 |

## Restored files (C420)

After the whole e2e, 26 tracked files were restored with `git checkout --` and never committed. All of them are ledger screenshots under
`.superpowers/sdd/2026-10-09-automation-engine/design/built/`:
- `f1-5a/`: `close-dialog-390`, `closed-390`, `offers-1440`, `offers-390` and `preferences-390`;
- `f1-5b/`: `file-funded`, `file-lenders`, `file-lost` and `file-offers`, each at 1440 and 390, plus `file-offers-200-percent`;
- `f1-6a/`: `documents`, `funded`, `lost`, `offers` and `passed`, each at 1440 and 390;
- `f1-7/`: `card-1440` and `card-390`.

No ledger file other than a screenshot changed, so none was left alone. After demo:reset the worktree had no tracked changes.

## Not run, and for the controller

1. `statement-eval.test.ts` was not rerun on its own. It passed in the shared rerun (see Flakes).
2. The paid statement eval was not run.
3. Nothing else from the gate was skipped.
4. feat has not been fast-forwarded. The controller fast-forwards `feat/automation-engine` from `6e302303` to `e329156c`.
5. This report is not committed (`.superpowers/` is never staged here).
6. The `statement-scan` timing tests (C451) failed again under load in this gate.

No processes were stopped. Nothing outside the gate's own steps was started or killed.

# Merge F1-3b (EN717): gate report

**Status: GREEN.** Every gate step passed on the first run:
- db reset (424 migrations), seed:packs and gen:types;
- test:db, unit, integration, typecheck, lint and build, with no failures and no flakes;
- demo:seed, the whole e2e (590 of 590 on the first run, so no e2e reruns), npm audit and demo:reset.

Nothing was pushed to feat, main or staging.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `eaf85fda`, which is old base `e0270135` plus 13 commits: F1-3b's six code commits (8bfdc40c, 0ff1afbd, 9bfd9995, b55f80d1,
  4088351d, b76556b3) and the controller's seven ledger commits.
- Rebased with a plain `git rebase` onto FETCH_HEAD = `14b95d51` (Merge F1-4, with EN714's outreach_gate fix), which is still origin feat.
  - All 13 commits replayed with **no conflicts**. The subjects match one for one.
  - No tracked change was in the way, and no untracked file blocked the rebase, so **nothing was moved**.
  - Merge F1-4 and F1-3b touch no file in common. F1-4's 33 files are the application screens (`src/components/funding/apply/`, the
    `/apply` pages), `link-page.tsx`, `link-post.ts`, `portal-footer.tsx`, `link-copy.ts`, `src/lib/nav.ts`, `outreach_gate.test.sql`,
    four e2e files (`document-link`, `funding-apply`, `funding-portal`, `users.ts`) and seven unit files, `email-paths.test.ts` among them.
    The files the brief named for F1-3b (`next.config.ts`, `src/lib/actions/common.ts`, `src/lib/funding/hq.ts` and the access, rls and
    schema pgTAP files) replayed cleanly.
  - After the rebase, the only difference from the old head is Merge F1-4's own 33 files.
- Final head **`61a5a5d6ef7d52ec99fa31699028baa743a56adc`** (`61a5a5d6`), pushed as the new branch `origin/feat/lane1-f1-3b-b` (no force).
  `origin/feat/lane1-f1-3b` is unchanged at `b76556b3`. No commits were made, and HEAD did not move during the gate.
- Backups: `origin/feat/lane1-f1-3b` (`b76556b3`, the fix round 1 code head) and the new `origin/feat/lane1-f1-3b-b`. The old head
  `eaf85fda` is in the reflog. No extra local branch was made.
- After a final fetch at the end, origin feat is still `14b95d51` and is an ancestor of HEAD (checked with `git merge-base --is-ancestor`).
- `package.json` and `package-lock.json` did not change, neither in `e0270135..14b95d51` nor in F1-3b, so no `npm ci` was run.

| Old | New | Subject |
|---|---|---|
| 1b9406b1 | 2c308ce2 | docs(ledger): F1-3b brief, C451 grows, F1-3b dispatched (EN713) |
| 8bfdc40c | ef9fd226 | test(funding): F1-3b failing first: the statement reader's data, worker and actions |
| 0ff1afbd | 691a3bfe | feat(funding): F1-3b the bank-statement reader's data, worker and actions |
| 9bfd9995 | da9c208d | test(funding): F1-3b the statement tests hold on a used database, and the race needs the save's own lock |
| b55f80d1 | d4dd5a77 | fix(funding): F1-3b the reader's tables in the catalogue guards: updated_at, fixtures, grants and policies |
| 752b03fb | 596bed2b | docs(ledger): Merge F1-4 done (feat 14b95d51) with EN714's date-proof test, F1-9 dispatched (EN715) |
| d7e6a605 | 55c696eb | docs(ledger): F1-3b done by its implementer, EN543, review dispatched, carry C454 |
| 8d19ff83 | 7b187291 | docs(ledger): F1-3b review, fix round 1 ruling (EN716), carries C455-C457 for F1-6b |
| 196b43a3 | d7d1bf4a | docs(ledger): F1-6b brief (C412, C414, C428, C429, C433, C455-C457) |
| 4088351d | ade9fa84 | test(funding): F1-3b fix round 1 (EN716) failing first |
| b76556b3 | 2dd0441c | fix(funding): F1-3b fix round 1 (EN716): Read again keeps the earlier read on a refusal; machine_read in words; no cron for Deleted |
| 976b8b3d | 6f51f73f | docs(ledger): F1-3b fix round 1 done, re-review dispatched |
| eaf85fda | 61a5a5d6 | docs(ledger): F1-3b re-review ready to merge, EN717, Merge F1-3b dispatched |

## The whole gate

The script is `scratchpad\merge-f1-3b\gate.sh`. It is Merge F1-2b's `gate.sh` (with its fix that reruns each failed vitest file in its
own run) with only the folder and the holder line changed to `lane1 Merge F1-3b <UTC>`.

Logs, `summary.txt`, `cpu.log`, `restored.txt`, `mapping.txt`, `lock-wait.log` and the e2e JSON with its per-file summary
(`11-e2e-1.txt`) are in
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-3b\`.

| Step | Result |
|---|---|
| Lock | Lane 2 held it (`lane2 F1-9 2026-11-09T08:24:50Z`) when the gate started at 08:29:57Z. The script waited, checking once a minute, and took it atomically (noclobber) at 08:44:59Z after lane 2 released it (`lane1 Merge F1-3b 2026-11-09T08:44:59Z`). It held it without a gap until 10:40:23Z, after demo:reset, then removed it after checking the holder line was its own. Lane 2 took it again at 10:40:24Z. |
| db reset | pass, **424 migrations** (421 + F1-3b's three), last `20261109080316_funding_f1_statements_fix.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: **215 files, 12,457 tests** (216 s). `outreach_gate.test.sql` passed with EN714's fix. |
| unit | **433/433 files, 9,993/9,993 tests** (40 s). No failure, so the C451 timing tests passed in the whole run. |
| integration (`--max-old-space-size=4096`) | **127/127 files, 1,289/1,289 tests** (2,681 s). No failure. |
| typecheck | exit 0 |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before (`design/mock-src/98-batch1.mjs:414`, `partners.mjs:5`) |
| build | exit 0, 38 static pages |
| demo:seed | exit 0 (it seeded; no refusal) |
| port 3100 | free before the e2e; nothing listening at the end |
| **whole e2e** (`--workers=1`) | **590 passed, 0 failed, 0 flaky, 0 did not run** (62.7 min, 09:37:23Z to 10:40:06Z), exit 0. No reruns were needed. |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e. The gate ran in one part, in the brief's order.

The funding spec files all passed in the whole run: `funding-apply.spec.ts` 4/4, `funding-portal.spec.ts` 7/7, `document-link.spec.ts`
9/9, `funding-deal.spec.ts` 9/9, `funding-hq.spec.ts` 4/4, `funding-money.spec.ts` 8/8, `funding-consent.spec.ts` 4/4 and
`submissions.spec.ts` 12/12. The web server's log has the usual `Error: aborted` lines from cancelled page loads (the last green run had
them too). No test failed on them.

## Flakes

None. Every step passed on its first run, so nothing was rerun:
- **Unit:** none. The C451 timing tests (`statement-scan` and `statement-eval`) passed in the whole run.
- **Integration:** none. F1-3b's race test (`funding-statements.test.ts`, concern 8) passed in the whole run.
- **e2e:** none.

## CPU while the gate ran

These are 30 s samples from `cpu.log`, 217 in all. Roblox Player was open the whole time. Its process changed at about 10:18Z (PID 34708
to 22084), so it was restarted then. Roblox Studio was open until about 09:23Z and then closed. VALORANT was never seen. I did not start
or stop either one.

| Window | Samples | Median | Range | At 100% |
|---|---|---|---|---|
| db reset to unit, 08:45Z to 08:50Z | 9 | 40% | 19 to 100% | 1 |
| integration, 08:50Z to 09:35Z | 85 | 46% | 10 to 100% | 19 |
| typecheck to demo:seed, 09:35Z to 09:37Z | 5 | 93% | 31 to 100% | 2 |
| the whole e2e to demo:reset, 09:37Z to 10:40Z | 118 | 54% | 6 to 100% | 17 |

## Restored files (C420)

After the whole e2e, 28 tracked files were restored with `git checkout --` and never committed. All of them are ledger screenshots under
`.superpowers/sdd/2026-10-09-automation-engine/design/built/`:
- `f1-4/`: `step-5-1440` and `step-5-390`;
- `f1-5a/`: `close-dialog-390`, `closed-390`, `offers-1440`, `offers-390` and `preferences-390`;
- `f1-5b/`: `file-funded`, `file-lenders`, `file-lost` and `file-offers`, each at 1440 and 390, plus `file-offers-200-percent`;
- `f1-6a/`: `documents`, `funded`, `lost`, `offers` and `passed`, each at 1440 and 390;
- `f1-7/`: `card-1440` and `card-390`.

No ledger file other than a screenshot changed, so none was left alone. After demo:reset the worktree had no tracked changes.

## Not run, and for the controller

1. The paid statement eval was not run, and no test called the real model.
2. Nothing else from the gate was skipped.
3. feat has not been fast-forwarded. The controller fast-forwards `feat/automation-engine` from `14b95d51` to `61a5a5d6`.
4. This report is not committed (`.superpowers/` is never staged here).
5. The backup `origin/feat/lane1-f1-3b` is at `b76556b3`, not at the old local head `eaf85fda`. The ledger commits after it exist only in
   the new `origin/feat/lane1-f1-3b-b` (rebased) and in the reflog.

No processes were stopped. Nothing outside the gate's own steps was started or killed.

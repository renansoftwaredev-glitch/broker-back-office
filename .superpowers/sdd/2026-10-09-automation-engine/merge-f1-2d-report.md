# Merge F1-2d (EN678): gate report

**Status: GREEN.** Every step passed on the first run; no second e2e run was needed. Nothing pushed to feat, main or staging.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `ae9d704f` (origin feat `5195d027` + 13 commits). R1 commit before the rebase: `a6607772`.
- Rebased onto `refs/remotes/origin/feat/automation-engine` = `a4554263` (Merge F1-7, the F1-7 fix round's last commit). 14 commits replayed with no
  conflicts. origin feat is an ancestor of HEAD (checked).
- Final head **`26c57ca48dc0a9f099e59ef8209e2623d67382e7`** (`26c57ca4`), pushed as the new branch `origin/feat/lane1-f1-2d-b` (no force).
  `origin/feat/lane1-f1-2d` is unchanged at `49793365`. No commits came after the push, so no fast-forward of `-b` was needed.
- The F1-7 commits add no migrations and do not change `package-lock.json`, so no `npm ci` was run.
- The rebased commits on feat `a4554263`: `a54274b6`, `9827be2a`, `5c09fd10`, `0431240b`, `30ac5435`, `5aa7a8e6`, `34e6f27d`, `f613a3ea`, `3f026609`,
  `a51e8045`, `fcf773d4`, `7345c856`, `f58662be`, `26c57ca4`.

## R1 (test-only): `26c57ca4` test(funding): Merge F1-2d (EN678): the staff send refused whole when an older request may not be voided (R1)

Files: `supabase/tests/funding_f1_signing.test.sql` (plan 79 → 81) and `tests/unit/actions/applications.test.ts` (2 → 3 tests). No app code changed.

- pgTAP: a staff member (role `staff`, assigned to client F, aal2) who is neither the sender nor an owner or admin sends other answers
  (`answers v5`, their own fresh upload) while the owner's unsigned `staff2` request is live. Result: `CR007`; no request uses the upload
  (count 0); `staff2` is still `sent` (not voided).
- Unit: the first send answers `{request_id: null}`, the second fails with CR007. The action returns `OTHER_SENDER`'s words ("An earlier
  application sent by someone else is still waiting to be signed. Its sender, an owner or an admin can send this one."), the stored PDF's
  row is deleted (id 41) and its file removed, and no signing link is issued (nothing emailed).
- Single files outside the lock, before the rebase: pgTAP 81/81 pass; unit 3/3 pass.
- Mutants (each restored right after; `git status` clean for src):
  - `public.signing_void` without its CR007 refusal (re-created inside the test transaction in a temporary copy of the file, deleted
    afterwards): new tests 62 and 63 fail (64-66 also fail, as they use the request the mutant voided).
  - The action without its CR007 mapping: the new unit test fails ("Only owners and admins can do this." received).
  - The action with no stored-PDF removal on a refused send (`if (!answer.error && (…)) removeStored`): the new unit test fails.
  - Dropping only `answer.error ||` from the removal condition is an equivalent mutant (a refused send leaves `request_id` null, which
    removes it anyway); the new test passes there, as it should.

## The whole gate (`scratchpad\merge-f1-2d\gate.sh`, from Merge F1-2a's, plus the C420 restore after each e2e)

Logs and `summary.txt`, `cpu.log`, `restored.txt` in
`C:\Users\Renan\AppData\Local\Temp\claude\1f33112691e2530b\98b76c45-fba0-492d-9fee-6bf3ea830129\scratchpad\merge-f1-2d\`.

| Step | Result |
|---|---|
| Lock | Waited 06:03:14Z to 06:42:24Z (lane 2 F1-5a EN677 held it from 06:02:52Z). Taken 06:42:24Z, released 08:21:41Z. |
| Quiet machine | 06:43:29Z (samples 24, 42, 31%); no game process seen in the whole CPU log. |
| db reset | pass, 410 migrations, last `20261108033508_funding_f1_signing_fix.sql` |
| seed:packs | pass, 14 new packs seeded |
| gen:types | line endings only; file restored, not committed |
| test:db | PASS, Files=208, Tests=12085 |
| unit | 414/414 files, 9770/9770 tests |
| integration (`--max-old-space-size=4096`) | 124/124 files, 1267/1267 tests (2184 s) |
| typecheck | exit 0 |
| lint | exit 0: 0 errors, 2 warnings (both in ledger mock files `design/mock-src/98-batch1.mjs:414` and `partners.mjs:5`, the same two as Merge F1-2a) |
| build | exit 0, 37 static pages |
| demo:seed | exit 0 |
| port 3100 | free before the e2e; nothing listening after |
| e2e run 1 | **578 passed** (54.5 min), 0 failed, 0 flaky; no second run |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e.

- **Restored after e2e run 1 (C420, `git checkout --`, never committed): 12 tracked files**, all ledger screenshots: the 10 f1-6a ones
  (`design/built/f1-6a/{documents,funded,lost,offers,passed}-{1440,390}.png`) and 2 f1-7 ones that came with Merge F1-7
  (`design/built/f1-7/card-1440.png`, `card-390.png`).
- CPU (190 samples, 30 s): median 37% overall, max 100%; median 27% during integration, 50% during the e2e. There are 45 "top" lines
  at 90% or more.
- Flakes: none.
- Processes stopped: none. Nothing outside the gate's own steps was started or killed.
- Tracked changes left in the worktree: 3 ledger files (`progress.md`, `task-f1-2e-brief.md`, `task-f1-5-report.md`), modified
  06:16Z to 06:43Z, which is before the gate started and was not by this agent. They are left as they are and not staged.
- Lane 2 took the lock at 08:21:47Z, after this gate released it.

## Not done here

- feat has not been fast-forwarded (that is the controller's step). This report is not committed (`.superpowers/` is never staged here).

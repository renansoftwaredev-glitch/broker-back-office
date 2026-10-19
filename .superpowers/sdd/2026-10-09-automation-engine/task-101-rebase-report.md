# Task 101 rebase report (lane 2, feat/lane2x)

**Status: DONE.**
- `feat/lane2x` starts at origin feat 1f30a199 and is pushed: `origin/feat/lane2x` = 66330ff5.
- The full gate is green under the lock: test:db 6841/6841, unit 5713/5713, int 788/788, e2e 420/420.

## Commit map (old on feat/lane2w → new on feat/lane2x)

| Old | New | Subject |
|---|---|---|
| 23c3942d | c3cbac60 | feat(db): Task 101 data |
| f40044ee | e7c021dd | feat(engine): Task 101 template engine gaps |
| cce6d3c4 | 86491419 | test(engine): Task 101 gate |
| 926c5754 | b19bc3d2 | fix(db): Task 101 fix round 1 |
| 10112e92 | 06c4cee6 | fix(engine): Task 101 fix round 1 |
| — | d95a6082 | chore(db): the 8 migrations re-stamped (M-4) |
| — | 66330ff5 | fix(engine): re-review O-1 |

- All five cherry-picks applied with no conflicts.
- No dependency changed between edb52264 and 1f30a199 (package.json and the lockfile are the same).
- Feat touched no pack between those commits, so the pack versions stay one past feat's (appointment 15 … roofing 16).

## Migration renames (M-4, the EN13 pattern)

Each file was moved with `git mv`, in the same order and with the same name after the timestamp. All now sort after feat's newest,
`20261018184723_call_transcripts_switch`.

| Old | New |
|---|---|
| 20261018180724_invoice_reminder_catch_up.sql | 20261018184724_invoice_reminder_catch_up.sql |
| 20261018180958_invoice_deposit.sql | 20261018184725_invoice_deposit.sql |
| 20261018181000_estimate_viewed.sql | 20261018184726_estimate_viewed.sql |
| 20261018181003_appointment_cancelled_late.sql | 20261018184727_appointment_cancelled_late.sql |
| 20261018181005_digest_content.sql | 20261018184728_digest_content.sql |
| 20261018181008_card_unusable.sql | 20261018184729_card_unusable.sql |
| 20261018181010_agency_payment_received.sql | 20261018184730_agency_payment_received.sql |
| 20261018181012_subscription_plan_ref.sql | 20261018184731_subscription_plan_ref.sql |

**Byte comparison.**
- Every moved file has the same git blob as its source: `git hash-object` on the new path equals `git ls-tree HEAD` on the old path for all 8,
  and `git diff --cached -M100%` lists each as R100.
- A plain `cmp` against `git show` differs only in line endings, because the checkout uses CRLF (core.autocrlf).

**References.** No file outside the migrations named the old timestamps (grep, excluding node_modules, .next and .superpowers).

## O-1 (task-101-re-review-1.md)

`declineKind` (src/lib/payments/providers/stripe.ts) now returns `"unread"` in three cases:
- the payments list is empty;
- it holds only paid attempts;
- there is no payments list.

So such a failure is recorded as `STRIPE_DECLINE_UNREAD`, and a known hard decline is not cleared. The unit test in task-101.test.ts adds
those three cases. Only the payments-subscriptions soft-decline test checks `STRIPE_PAYMENT_FAILED`; its invoice has an unpaid attempt, so
it still passes.

## Gate (lock taken 19:01:45; checked before each run; released after demo:reset)

| Run | Result |
|---|---|
| db reset, seed:packs (13 new), demo:seed | OK |
| gen:types | no diff (database.types.ts showed "M" from line endings only; `git diff` is empty, and the file was restored) |
| test:db | 140 files, 6841/6841 PASS |
| unit (whole suite) | 253 files, 5713/5713 |
| typecheck | clean |
| lint | 0 errors, 2 warnings (.superpowers mock-src) |
| test:int (whole suite) | 78 files, 788/788 (1154 s) |
| build | OK |
| full e2e | **420/420 passed** (44.5 min). CPU averaged 78.8% over 237 samples. |
| demo:reset | done |
| push | `git push -u origin feat/lane2x`: a new branch, tracking `origin/feat/lane2x` |

## O-2 (the lock overlap at 18:15 to 18:3x, fix round 1)

What I know:
- Lane 2 created the lock at 18:15:20 with noclobber, so creation succeeds only when no lock file exists.
- Its runs:
  - db reset and seeds: about 18:15–18:17;
  - test:db (202 s): about 18:17–18:21;
  - gen:types, typecheck, lint and focused unit: about 18:21–18:25;
  - focused int: about 18:25–18:3x.
- Lane 2 deleted the lock only after demo:reset.
- A lane-1 lock written at 18:24:39 means lane 1 overwrote lane 2's file. Lane 1's write does not refuse an existing file.

So from about 18:24 the lane-1 run overlapped lane 2's focused unit and int runs. Lane 2's full test:db (18:17–18:21) ran before the
overlap. The controller should weigh lane 1's 18:24–18:3x results with that in mind.

This rebase gate ran entirely under its own lock, which was still lane 2's at every check.

## Ruling proposals (unnumbered)

- Every lane takes the lock with an exclusive create, refusing an existing file (as lane 2's `set -o noclobber` does), and checks that it
  still holds the lock before each suite. Why: an overwrite like the one at 18:24 cannot happen silently. Cost: one shell idiom in the
  dispatch notes.

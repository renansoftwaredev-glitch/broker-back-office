# Merge F1-2g (EN741): gate report

**Status: RED by the rule (EN525), and the cause is not F1-2g.** One e2e test, `tests/e2e/funding-hq.spec.ts:392`, failed twice alone, so
the gate stopped there. That test fails every night between 00:00Z and the client's midnight in Chicago (06:00Z in November):
- it reached that point at 00:50Z, 01:21Z and 01:23Z;
- the cause is a time-of-day bug in F1-9's Funding HQ code (below);
- F1-2g changes no file on that path.

Everything else in the gate passed:
- the rebase onto origin feat `bd7e50ea` had no conflicts;
- db reset (431 migrations), seed:packs, gen:types, test:db, typecheck, lint, build, demo:seed, npm audit and demo:reset;
- unit, with one load flake that passed alone;
- integration, with no failure;
- the whole e2e (on a machine at 100% CPU with VALORANT running): 27 tests failed in 26 files. 25 of those files then passed in the batch
  rerun. The 26th is `funding-hq`.

`calls-transcripts.spec.ts` passed 2/2 in the whole run, so EN740 was not needed. Nothing was pushed to feat, main or staging.

## Refs

- Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`.
- Before: `2eba0a35`. That is old base `a1de8d92` plus 17 commits:
  - F1-2g's 9 code commits, `38b6ea8b` to `29e3e131` (C463, C464, fix rounds 1 and 2);
  - the controller's 8 ledger commits.
- Rebased with a plain `git rebase` onto FETCH_HEAD = `bd7e50ea` (Merge F1-6b).
  - All 17 commits replayed with **no conflicts**. The subjects match one for one.
  - No tracked change was in the way, and no untracked file blocked the rebase, so **nothing was moved**.
  - F1-6b and F1-2g touch no file in common:
    - F1-6b's 27 files are the deal page and its components, `statements.ts`, `statement-scan.ts`, `src/lib/ai/statement.ts`,
      `documents/[requestId]/page.tsx`, `funding-deal.spec.ts` and eight unit files;
    - F1-2g's are `missing.ts`, `offers.ts` (action and words), `link.ts`, `funding-consents.ts`, `client-messages.ts`, `describe.ts`,
      `database.types.ts`, `docs/go-live.md`, four migrations, six pgTAP files, one integration file and five unit files.
  - After the rebase, the only difference from the old head is exactly F1-6b's 27 files.
- **F1-6b's call of `missingItems` with F1-2g's new optional `held`.** The call in `funding-deal-view.tsx:147` passes no `held`, and
  `DealItems.held` is optional. Typecheck passed, and in the batch `funding-deal.spec.ts` passed 16/16. That includes the band's
  "one Ask for every item not asked yet" test (line 383), which goes through F1-2g's approval words. So M1 (pass `deal_items_held` into
  `missingItems`) is still lane 2's open line for F1-10, as before.
- Final head **`bd7b6747b110519d2e92a6ac8758c559b7f79212`** (`bd7b6747`), pushed as the new branch `origin/feat/lane1-f1-2g-b` (no
  force). `origin/feat/lane1-f1-2g` is unchanged at `29e3e131`. HEAD did not move during the gate.
- Backups:
  - `origin/feat/lane1-f1-2g` at `29e3e131`, the fix round 2 code head on the old base;
  - the new `origin/feat/lane1-f1-2g-b` at `bd7b6747`;
  - the old head `2eba0a35`, in the reflog.
- After a final fetch at the end, origin feat is still `bd7e50ea`, and it is an ancestor of HEAD (checked with `git merge-base --is-ancestor`).
- `package.json` and `package-lock.json` did not change, neither in `a1de8d92..bd7e50ea` nor in F1-2g, so no `npm ci` was run.

| Old | New | Subject |
|---|---|---|
| 38b6ea8b | 6f00eed0 | test(funding): F1-2g C463 failing first: what the deal's vault holds counts for its item |
| 4b799640 | ad2ef058 | docs(ledger): F1-6b fix round 1 done, re-review dispatched |
| 52b575de | c9dd7788 | docs(ledger): F1-6b re-review ready to merge, small fix round 2 (EN731), release condition C464 |
| b6f1307d | 9092a0ac | feat(funding): F1-2g C463 what the deal's vault holds counts for its item |
| e1306f47 | 2d9850c8 | test(funding): F1-2g C464 failing first: a lender's conditions asked in one press |
| 0b6962bf | 9606233d | feat(funding): F1-2g C464 a lender's conditions asked in one press, one email chain |
| 72d844b6 | c93e8f1c | test(funding): F1-2g the portal view's pinned keys include held |
| 2a402667 | 4d3be1a9 | docs(ledger): F1-6b fix round 2 done, Merge F1-6b dispatched (EN732) |
| ddc2e97f | d838f164 | docs(ledger): F1-2g done by its implementer, EN543, review dispatched |
| 43470e78 | bb949556 | docs(ledger): F1-2g review, fix round 1 ruling (EN734), carries C465 and C466 |
| 780dc2eb | 241dd499 | test(funding): F1-2g fix round 1 failing first: a lender's condition is never held |
| 58111ed7 | 70b9d4ea | fix(funding): F1-2g fix round 1 a lender's condition is never held; the task and the words follow |
| 4e8a106d | 65aec6ba | docs(ledger): F1-2g fix round 1 done, re-review dispatched |
| af792aff | 98d6fbd1 | docs(ledger): F1-2g re-review ready to merge, small fix round 2 (EN735) |
| e46a42ce | 7d54fb9c | test(funding): F1-2g fix round 2 failing first: the recount's trigger order, one condition in the singular |
| 29e3e131 | 65045e12 | fix(funding): F1-2g fix round 2 the recount fires after the disposal's deal lock; one condition in the singular |
| 2eba0a35 | bd7b6747 | docs(ledger): Merge F1-6b done (EN740), F1-2g fix round 2 green on rerun (EN739), Merge F1-2g next (EN741), C467 required in F1-10 |

## The whole gate

The script is `scratchpad\merge-f1-2g\gate.sh`. It is Merge F1-2f's `gate.sh` with these changes:
- the folder, the holder line (`lane1 Merge F1-2g <UTC>`) and the header comment;
- a unit or integration file that fails alone gets one more alone run, and fails the gate only if it fails twice (as in Merge F1-6b's gate);
- the build's `next/font/google` fetch error is retried as a setup error (also from Merge F1-6b; it did not happen this time);
- Playwright's stdin comes from `/dev/null`;
- EN740: if `calls-transcripts.spec.ts` failed twice alone with `:87` as its only failed test, the script would record it and go on. It was
  not needed.

Logs, `summary.txt`, `cpu.log`, `restored.txt`, `mapping.txt`, `flakes.txt`, `e2e-results.txt`, the e2e JSON files with their per-file
summaries, and `en-time.mts` (the check below) are in
`C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-f1-2g\`.

| Step | Result |
|---|---|
| Lock | Free when the gate started. Taken atomically (noclobber) at 22:19:33Z as `lane1 Merge F1-2g 2026-11-09T22:19:33Z`, held without a gap until 01:23:41Z (after demo:reset), then removed after checking the holder line was its own. |
| db reset | pass, **431 migrations** (427 + F1-2g's four), last `20261109183146_funding_f1_vault_held_order.sql` |
| seed:packs | pass: 14 new packs seeded, 0 already up to date |
| gen:types | line endings only; the file was restored and not committed |
| test:db | PASS: **220 files, 12,564 tests** (367 s) |
| unit | **437 of 438 files, 10,121 of 10,122 tests** (106 s). The one failure, `tests/unit/outreach/jobs.test.ts`, passed alone 23/23 (a load flake, below). |
| integration (`--max-old-space-size=4096`) | **127/127 files, 1,297/1,297 tests** (2,379 s). No failure. |
| typecheck | exit 0 |
| lint | exit 0: 0 errors and 2 warnings, the same two ledger mock files as before (`mock-src/98-batch1.mjs`, `mock-src/partners.mjs`) |
| build | exit 0, 38 static pages; no font-fetch error |
| demo:seed | exit 0 (it seeded; no refusal) |
| port 3100 | free before the e2e; nothing listening at the end. No tracked change before the e2e. |
| **whole e2e** (`--workers=1`, 23:10:57Z-00:42:52Z) | **392 passed, 27 failed, 181 did not run, of 600** (1.5 h). The 27 failures are in 26 files (`hq.spec.ts` has two). The 181 that did not run are later tests in the same serial files. No setup error. |
| batch rerun of the 26 files (00:43:44Z-01:19:32Z) | **256 passed, 1 failed, 5 did not run, of 262** (35.8 min). 25 files fully green. The failure is `funding-hq.spec.ts:392`; the 5 not run are the tests after it in that serial file. |
| `funding-hq.spec.ts` alone, 1st (01:19:40Z-01:21:39Z) | 1 passed (`:159`), **`:392` failed** at the same line, 5 did not run (2.0 min) |
| `funding-hq.spec.ts` alone, 2nd (01:21:41Z-01:23:25Z) | 1 passed, **`:392` failed** at the same line, 5 did not run (1.7 min): **red by EN525**, so the gate stopped |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | exit 0 |

`.next` was cleared before typecheck, before build and before the e2e. It was not cleared between the e2e runs (the script keeps the dev
cache between runs). The gate ran in one part, in the brief's order.

The funding spec files in the whole run, and then in the batch:

| File | Whole run | Batch |
|---|---|---|
| `funding-apply.spec.ts` | 4/4 | not needed |
| `funding-consent.spec.ts` | 4/4 | not needed |
| `calls-transcripts.spec.ts` | 2/2 | not needed |
| `document-link.spec.ts` | 2 passed, 1 failed, 6 not run | 9/9 |
| `funding-deal.spec.ts` | 8 passed, 1 failed, 7 not run | 16/16 |
| `funding-money.spec.ts` | 5 passed, 1 failed, 2 not run | 8/8 |
| `funding-portal.spec.ts` | 3 passed, 1 failed, 3 not run | 7/7 |
| `submissions.spec.ts` | 3 passed, 1 failed, 8 not run | 12/12 |
| `vault.spec.ts` | 0 passed, 1 failed, 3 not run | 4/4 |
| `funding-hq.spec.ts` | 0 passed, 1 failed (`:159`), 6 not run | `:159` passed, `:392` failed, 5 not run |

The web server's log has the usual `Error: aborted` lines from cancelled page loads, 257 of them in the whole run.

## The red: `funding-hq.spec.ts:392`, and why it is not F1-2g

**What fails.** The test "staff without the money grant…" passes every check up to line 433. There it expects "Next lender to join: E2E
Join Capital." on Funding HQ, and the line is not there. It failed the same way at the same line three times:
- in the batch (about 00:50Z, CPU about 30%);
- alone at 01:21Z;
- alone again at 01:23Z.

In the whole run it never got that far: test `:159` failed first under load, because the URL stayed `/clients/new` after "Create client".
`:159` passed in the batch and in both alone runs.

**The cause: a time-of-day bug in F1-9's code, in the window 00:00Z to the client's midnight.**
- The test's lender program has one entry gate: at least 1 submission in the last 30 days. Test `:159` makes that submission a minute
  before.
- Funding HQ's page takes `today` in the client's time zone (`localDate(now, client.timezone)`, `page.tsx:54`). For America/Chicago that
  is still Nov 9 until 06:00Z.
- `brokerFigures` (`src/lib/funding/programs.ts:110-114`) counts a submission only if `today` minus its UTC day is 0 or more. A
  submission sent at 01:20Z on Nov 10 is UTC day Nov 10, which is one day after Chicago's Nov 9. So it is skipped as if it were in the
  future: `submissions30d` is 0.
- So the gate is not met, the program is not "Open now", and "Next lender to join" is not shown.

**The check.** `en-time.mts` in the scratchpad runs `brokerFigures` itself:
- sent at 01:20Z on Nov 10, with today Nov 9: 0;
- sent at 23:00Z on Nov 9, with today Nov 9: 1;
- sent at 07:00Z on Nov 10, with today Nov 10: 1.

All three asserts passed. The test cannot pass between 00:00Z and 06:00Z, and should pass outside that window.

**Not F1-2g, and not the merge of the two.**
- `git diff bd7e50ea HEAD` is empty for `programs.ts`, `src/lib/data/lenders.ts`, the Funding HQ route, `src/components/funding/hq/` and
  `funding-hq.spec.ts`.
- F1-6b does not touch them either. The HQ page is F1-9's; `programs.ts` last changed on 2026-10-11.
- Earlier gates ran this file before 00:00Z, and it passed 7/7 each time:
  - Merge F1-2f, 15:08Z-16:31Z;
  - Merge F1-6b's whole e2e, 18:27Z-19:32Z.

  This gate is the first to reach `:392` inside the window.

**What would settle it.** Run `funding-hq.spec.ts` alone on this head under the lock after 06:00Z (Chicago's midnight). I did not wait for
that; the rule says stop and hand back.

## Flakes

### Unit (EN688, EN699)

- **What failed.** In the whole run, `tests/unit/outreach/jobs.test.ts` "DuckDB is loaded only inside the import, never at a module's top
  level" timed out at its 5 s limit (it ran 22.6 s), at 22:29Z.
- **How it settled.** The file passed alone at once, in its own vitest run: 23/23 at 22:29:06Z. So it is a load flake. This file was also a
  load flake in F1-2g's fix round 2 gate and in Merge F1-6b.
- **Why not this merge.** Neither F1-2g nor F1-6b touches outreach.

### Integration and test:db

None.

### Whole e2e (EN688, EN699)

27 tests failed in the whole run, at a median CPU of 100% with VALORANT running (below):

`document-link:157`, `estimates:79`, `funding-deal:383`, `funding-hq:159`, `funding-money:187`, `funding-portal:199`, `hq:82`, `hq:375`,
`navigation:311`, `number-porting:51`, `outreach-replies:80`, `outreach-sending:57`, `owner-interview:106`, `partners:248`,
`payments:174`, `pipelines-tasks:86`, `plans:66`, `proposals:53`, `prospecting-review:367`, `prospecting:304`, `receptionist-knowledge:70`,
`resend:38`, `results:51`, `submissions:240`, `vault:46`, `winback:104`, `workflows:128`.

How they failed:
- most were 5 s expect timeouts or 30 s test timeouts after a click;
- `owner-interview:106` failed at 0.0 s because its `beforeAll` hook (a database read of the demo client) passed its 30 s timeout.

25 of the 26 files passed fully in the batch (256 tests together), so each is a load flake settled in the batch, and no alone run was
needed for them. The one exception is `funding-hq.spec.ts`, above.

Three of the whole run's failures are on paths F1-2g touches, and all three passed in the batch:
- `document-link:157`: "Your choices were saved." not shown within 5 s. Passed 9/9 in the batch.
- `funding-deal:383`: the Ask dialog still open 5 s after Send; this is the band's one Ask through F1-2g's approval. Passed 16/16 in the
  batch.
- `vault:46`. Passed 4/4 in the batch.

## CPU while the gate ran

These are 30 s samples from `cpu.log`, 324 in all.
- VALORANT (`VALORANT-Win64-Shipping`, PIDs 34444 then 22556) ran from 23:29Z to 00:46Z, during most of the whole e2e and the batch's first
  minutes.
- Roblox Player ran from 23:00Z to 00:02Z (PIDs 35576, then 30220).
- Roblox Studio was seen from 01:21Z to 01:23Z.
- No python process was seen.
- On the 149 samples at 90% or more, the top process was `valorant-win64-shipping` 102 times, then `vmmemwsl` (23), `node` (6),
  `chrome-headless-shell` (6) and `msmpeng` (5).
- I did not start or stop any of these processes.

| Window | Samples | Median | Range | At 100% |
|---|---|---|---|---|
| db reset to unit, 22:19Z to 22:29Z | 18 | 100% | 44 to 100% | 12 |
| integration, 22:29Z to 23:08Z | 75 | 46% | 12 to 100% | 4 |
| typecheck to demo:seed, 23:08Z to 23:10Z | 4 | 45.5% | 44 to 49% | 0 |
| the whole e2e, 23:10Z to 00:42Z | 153 | 100% | 27 to 100% | 89 |
| the batch, 00:43Z to 01:19Z | 67 | 63% | 23 to 100% | 12 |
| the alone runs to demo:reset, 01:19Z to 01:23Z | 7 | 70% | 47 to 100% | 1 |

The whole e2e ran on a machine much busier than in Merge F1-2f (median 100% against 88%), which fits its 27 failures. The batch and the
alone runs had a quieter machine, and `funding-hq:392` failed there anyway, at the same line every time.

## Restored files (C420)

After the e2e runs, tracked files were restored with `git checkout --` and never committed:
- 11 after the whole e2e;
- 24 after the batch;
- 0 after each alone run.

All of them are ledger screenshots under `.superpowers/sdd/2026-10-09-automation-engine/design/built/`.

After the whole e2e:
- `f1-4/`: `step-5-1440` and `step-5-390`;
- `f1-5a/`: `close-dialog-390` and `preferences-390`;
- `f1-6b/`: `documents-1440`, `documents-390`, `funded-1440`, `funded-390` and `funded-staff-1440`;
- `f1-7/`: `card-1440` and `card-390`.

After the batch:
- `f1-5a/`: `close-dialog-390`, `closed-390`, `offers-1440`, `offers-390` and `preferences-390`;
- `f1-5b/`: `file-funded`, `file-lenders`, `file-lost` and `file-offers`, each at 1440 and 390, plus `file-offers-200-percent`;
- `f1-6b/`: `documents`, `funded` and `offers`, each at 1440 and 390, plus `funded-staff-1440`, `missing-390`, `offers-staff-1440` and
  `offers-staff-390`.

No ledger file other than a screenshot changed, so none was left alone. After demo:reset the worktree had no tracked changes.

## Not run, and for the controller

1. **Decide on `funding-hq.spec.ts:392`.** It is red by the rule, but the cause is the time-of-day window, not F1-2g. Two ways to settle
   it:
   - rerun `funding-hq.spec.ts` alone on `bd7b6747` under the lock after 06:00Z, and if it passes 7/7, fast-forward;
   - or rule it as a known time-of-day failure, like EN740.

   Either way, the bug needs a carry. `brokerFigures` should count a submission by the client's own day, not by its UTC day; or the page
   could pass the UTC date. Until then, a broker who sends a file between 6 pm and midnight Chicago time does not see it counted in Funding
   HQ until midnight. The same comparison may affect other "today versus a UTC timestamp" checks; I did not look further.
2. Because of the stop, the 5 tests after `:392` in `funding-hq.spec.ts` (`:464`, `:513`, `:529`, `:577`, `:586`) did not run in this gate.
   Every other file of the e2e had a full green run, in the whole run or in the batch.
3. The paid statement eval was not run, and no test called the real model.
4. feat has not been fast-forwarded. Once the red is settled, the controller fast-forwards `feat/automation-engine` from `bd7e50ea` to
   `bd7b6747`.
5. This report is not committed (`.superpowers/` is never staged here).
6. The backup `origin/feat/lane1-f1-2g` is at `29e3e131` on the old base. The rebased commits, the ledger commits included, exist only in
   the new `origin/feat/lane1-f1-2g-b` and locally (the old ones are in the reflog).
7. M1 (lane 2's line passing `deal_items_held` into `missingItems` on the deal page) is still open for F1-10. The merge does not change
   that.

No processes were stopped. Nothing outside the gate's own steps was started or killed, apart from the short `tsx` check of
`brokerFigures` and two read-only `psql` queries, which found nothing that bears on the red.

## Settle (EN742)

EN742 accepts `funding-hq.spec.ts:392` as the time-of-day bug in F1-9's code (carry C469). It asks for the five tests that never ran,
`:464`, `:513`, `:529`, `:577` and `:586`, to be settled on `bd7b6747`.

**Two of the five cannot run without `:392`.** The file is `test.describe.serial`. Its `beforeAll` makes the users and the two non-funding
clients. `:159` makes the funding client, its deal and the submission that every later test reads. `:392` then seeds more state before
its failing line 433:
- the stalled file `STALLED` (10 days in Docs Needed);
- the prospect lender "E2E Join Capital" with its program;
- the broker's insurance date and the agreement's volume minimum.

What each of the five needs:
- **`:464` needs `:392`'s state.** It expects "1 file is open. One has sat 10 days in Docs Needed." and the `STALLED` card. Without
  `:392` it cannot pass. With `:392` it never runs: serial mode skips everything after `:392`'s failure.
- **`:586` needs `:392`'s state, and also needs the C469 window to be over.** It measures and then clicks "Start the application: E2E Join
  Capital ISO program". That button exists only when the program is "Open now", which needs today's submission counted. Before 06:00Z
  (Chicago's midnight), that is the very bug in `:392`.
- **`:513`, `:529` and `:577` need only `:159`'s state** (the client, the Example Capital submission, the credit-repair and plain
  clients).

So `--grep-invert` with `:392`'s title would have run `:464` next, failed it, and skipped the other three. I ran the file by line instead:
`:159`, `:513`, `:529` and `:577`, together, `--workers=1`. The script is `scratchpad\merge-f1-2g\settle.sh`; its logs are the `settle-*`
and `40-settle.*` files there.

| Step | Result |
|---|---|
| Lock | Free. Taken atomically (noclobber) at 01:27:57Z as `lane2-free lane1 Merge F1-2g settle 2026-11-10T01:27:57Z`, held until 01:30:27Z (after demo:reset), removed after checking the holder line was its own |
| Head | `bd7b6747`, checked by the script |
| demo:seed | refused because the demo already exists (not a failure) |
| `.next` and port 3100 | `.next` cleared; port 3100 free; no tracked change before the run |
| `funding-hq.spec.ts:159 :513 :529 :577` (01:28:01Z-01:30:10Z) | **4 passed, 0 failed** (2.2 min): `:159` 40.3 s, `:513` 2.6 s, `:529` 5.5 s, `:577` 2.2 s. No alone run was needed. |
| C420 | 0 tracked files changed by the run, so nothing to restore |
| demo:reset | exit 0; no tracked changes after; nothing listening on 3100 |

The five, settled:

| Test | Result |
|---|---|
| `:464` All processors | **not run**: needs `:392`'s stalled file |
| `:513` the scorecard's period | **passed** (with `:159`) |
| `:529` C453, New deal's staff form | **passed** (with `:159`) |
| `:577` a 404 for non-funding clients | **passed** (with `:159`) |
| `:586` 390 px, 200% text, 24 px, axe | **not run**: needs `:392`'s join program, and that program open (C469, until 06:00Z) |

**What settles the last two.** Run the whole `funding-hq.spec.ts` alone on `bd7b6747` under the lock after 06:00Z. Then `:392` should pass
too, and `:464` and `:586` run behind it. The only other way is a change to the test (for example, `:464` and `:586` seeding their own
state), which is a code change for C469's task, not something for this gate.

## Settle 2 (EN743)

EN743 asks for the whole `funding-hq.spec.ts` to be run alone after Chicago's midnight, so that C469's window is over and `:464` and `:586`
run behind `:392`. The script is `scratchpad\merge-f1-2g\settle2.sh`; its logs are the `settle2-*` and `50-hq-1.*` files there.

**How the script checked the head (EN743's correction).** The controller added ledger commits after `bd7b6747`, so the script did not
require HEAD to equal it. Once it held the lock, it required three things:
- `git merge-base --is-ancestor bd7b6747 HEAD`;
- an empty `git diff --name-only bd7b6747 HEAD -- . ':!.superpowers'`;
- no tracked changes outside `.superpowers`.

At 06:05Z, HEAD was `d77e8af1`: `bd7b6747` plus 4 ledger commits (`14fcc797`, `d3ccf7c9`, `d78504fe`, `d77e8af1`), with no change outside
`.superpowers`. So the code under test was exactly `bd7b6747`'s.

| Step | Result |
|---|---|
| Wait | a background wait from 01:33Z to 06:05:01Z |
| Lock | Free at 06:05:01Z. Taken atomically (noclobber) as `lane1 Merge F1-2g settle 2 2026-11-10T06:05:01Z`, held until 06:07:53Z (after demo:reset), removed after checking the holder line was its own. Lane 2 took it at once (`lane2 F1-10 fix 1 2026-11-10T06:07:53Z`); I did not touch that. |
| demo:seed | refused because the demo already exists (not a failure) |
| `.next` and port 3100 | `.next` cleared; port 3100 free |
| **whole `funding-hq.spec.ts`**, `--workers=1` (06:05:08Z-06:07:37Z) | **7 passed, 0 failed** (2.5 min). No second run was needed. |
| C420 | 10 tracked files restored with `git checkout --`, all `f1-9` screenshots |
| demo:reset | exit 0; nothing listening on 3100 |
| CPU | 6 samples, median 50.5% (26 to 88%); Roblox Studio open; no VALORANT |

| Test | Time | Result |
|---|---|---|
| `:159` Dave's path | 40.5 s | passed |
| `:392` staff without the money grant (the C469 test) | 7.7 s | passed |
| `:464` All processors | 9.7 s | passed |
| `:513` the scorecard's period | 2.8 s | passed |
| `:529` C453, New deal's staff form | 5.2 s | passed |
| `:577` a 404 for non-funding clients | 1.6 s | passed |
| `:586` 390 px, 200% text, 24 px, axe; Start the application | 10.0 s | passed |

This confirms the cause of the gate's red. Once Chicago's day had turned, `:392` showed "Next lender to join: E2E Join Capital." and
passed. `:586`'s "Start the application" button was there, and its click worked.

**Restored files (C420).** The 10 restored files are all under `design/built/f1-9/`:
- `hq-money-1440`, `hq-money-390`, `hq-money-200-percent`, `hq-money-processor-1440` and `hq-money-processor-390`;
- `hq-staff-1440`, `hq-staff-390`, `hq-staff-processor-1440` and `hq-staff-processor-390`;
- `staff-form-required-field-1440`.

**Five other tracked changes are not mine, and I left them.** These are five `design/built/f1-10/` screenshots:
- `deal-conditions-asked-390`, `deal-conditions-one-press-1440`;
- `hq-no-hub-staff-1440`, `hq-numbers-waiting-1440`, `hq-numbers-waiting-390`.

They were already changed in the worktree before the run: the script records the changed files before each run and leaves those alone.
They are lane 2's F1-10 screenshots, which `funding-hq.spec.ts` does not write.

**Result.** Every test of the whole gate has now passed on `bd7b6747`'s code:
- `funding-hq.spec.ts` 7/7 here;
- every other e2e file in the whole run or the batch;
- every other step as listed above.

`:392`'s failures were C469's time-of-day bug (EN742). feat can be fast-forwarded from `bd7e50ea` to `bd7b6747`, or to the current local
head `d77e8af1`, which adds only ledger commits.

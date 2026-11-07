# Merge F1-1 report (lane 1, EN656)

**Status: one failure (EN525). The full merge gate ran on head be0c9f1f. The e2e run gave 566 of 566 in one clean run, test:db and
unit passed, and integration gave 1,249 of 1,250.** The one failure is `tests/integration/connectors-gmail.test.ts`, "a funding client's
marketing email is blocked as the gate already rules". It is caused by F1-1's own FN001 rule (below) and is none of the carries
C407, C408 or C409, which all passed. It fails the same when run alone. Nothing has been pushed since the backup `-b`; feat, main and
staging were not touched. The fix (test-only) waits for the controller.

## Refs

- **Head:** `be0c9f1f5bcbf6de2507827e2fb1a396b7d1b6ae` (be0c9f1f), local `feat/automation-engine` in `AI CRM Platform Automations`.
- **Rebase:**
  - After `git fetch`, `refs/remotes/origin/feat/automation-engine` was `d09638c8` (Merge F1-3a). The 10 commits rebased onto it with
    no conflicts and no stash: the 9 F1-1 commits (906e9c4a..a7db072d) and the controller's ledger commit 96eda00d.
  - The working tree was clean (only the untracked reports, research_notes, client-audits and .impeccable).
  - F1-3a's files (`src/lib/ai/statement.ts`, `src/lib/ai/step.ts`, `src/lib/funding/statements.ts`, `statement-scan.ts`, scripts,
    fixtures, tests) and F1-1's share none.
  - 96eda00d became be0c9f1f with the same `.superpowers` content (`git diff 96eda00d be0c9f1f -- .superpowers` is empty).
- **Commits now:** 3cbfe5e3, 10c80b9e, d51cef4b, fdf8facf, 7e983381, 0675df1d, 6b1e0d97, f22f4a8d, 50747ff5 (the 9 F1-1 commits), then
  be0c9f1f (the ledger).
- **Patch-id: equal.** The F1-1 code diff with `.superpowers` and `.claude` excluded gives `eebc345532bd3474311dd56f2522b74de815d869`
  both times: `95de0931..a7db072d` (the gated head) and `d09638c8..50747ff5` (rebased).
- **Backup:** `origin/feat/lane1-f1-1-b` = be0c9f1f, a new branch pushed before the gate, no force. `origin/feat/lane1-f1-1` stays at
  a7db072d.
- **After the gate (13:27Z):** a fresh fetch still showed origin feat = d09638c8, and `git merge-base --is-ancestor
  refs/remotes/origin/feat/automation-engine HEAD` passed: feat can fast-forward to be0c9f1f.
- **Migration:** `20261107075035_funding_f1_texts.sql`, applied by the reset (404 migrations).
- **Lock (EN493):**
  - `Worktrees\e2e.lock`, holder "lane1 Merge F1-1 gate (feat/lane1-f1-1-b be0c9f1f) 2026-11-07T11:48:34Z".
  - It was free at 11:48:34Z and taken atomically (noclobber). Released at **13:27:49Z**, after checking that the holder line was mine.

## Gate (from a fresh reset, in the controller's order, head be0c9f1f, lane 1 stack 553xx)

| Step | Result | Time (Z) |
|---|---|---|
| 1. db reset (`supabase db reset --local`) | exit 0; 404 migrations, funding_f1_texts included | 11:48:51–11:49:24 |
| 2. seed:packs | "Seeded 14 new pack(s); 0 already up to date" | 11:49:24–11:49:25 |
| 3. gen:types | no content diff (`git diff --ignore-cr-at-eol --quiet`); the line-endings-only file was restored, not staged | 11:49:25–11:49:32 |
| 4. test:db | Files=206, Tests=11809, Result: PASS (C407's outreach_deliverability passed) | 11:49:38–11:53:09 |
| 5. unit | 402 files, 9,616 passed, 0 failed | 11:53:17–11:53:53 |
| 6. integration (NODE_OPTIONS=--max-old-space-size=4096) | 122 files, **1,249 passed, 1 failed** (connectors-gmail, below); outreach-send (C408) passed | 11:53:59–12:29:48 |
| 7. typecheck (`.next` cleared first) | exit 0 | 12:30:38–12:31:14 |
| 8. lint | 0 errors; 2 warnings, both in the untracked `.superpowers` mock-src files | 12:31:14–12:31:44 |
| 9. build (`.next` cleared first) | exit 0 (compiled in 11.7 s, 37 static pages) | 12:31:49–12:32:38 |
| 10. demo:seed | exit 0 | 12:32:46–12:33:04 |
| 11. whole e2e, run 1 (NODE_OPTIONS unset; `npx playwright test`; port 3100 free before) | **566 passed of 566** in 53.5 min; 0 failed, 0 flaky (invoices.spec.ts, C409, passed); warm-up 120 of 120 pages in 47 s | 12:33:11–13:26:39 |
| 12. npm audit --omit=dev | "found 0 vulnerabilities" | 13:26:58 |
| 13. demo:reset | exit 0 | 13:26:58–13:27:12 |
| connectors-gmail.test.ts alone (to confirm) | 1 failed of 11, the same test | 13:27:37 |
| Worktree after | 0 changed paths outside the untracked folders; port 3100 free | 13:27:49 |

- One e2e run was enough.
- **Counts against Merge F1-3a** (lane 2's gate on d09638c8):
  - test:db: 205 files / 11,780 tests → 206 / 11,809 (F1-1's funding_f1_texts, 29);
  - unit: 395 / 9,555 → 402 / 9,616 (F1-1's 7 new files and its additions);
  - integration: 122 / 1,247 → 122 / 1,250 (F1-1's 3 new cases: two in client-messages, one in engine);
  - e2e: 566 → 566.

## The failure (EN525)

`tests/integration/connectors-gmail.test.ts:455`, "a funding client's marketing email is blocked as the gate already rules":
`expected [] to deeply equal [ { reason_code: 'NO_CONSENT' } ]` (`:464`). It fails the same alone (13:27Z).

- **Not a carry.** C407 (outreach_deliverability) passed in test:db; C408 (outreach-send) passed in integration; C409 (the invoices axe
  check) passed in e2e.
- **Cause: F1-1's FN001 rule, working as specified.**
  - The test makes a funding client with no broker profile and publishes a marketing email step to a contact with no marketing consent.
    It expects the send gate to block it with NO_CONSENT and the task "Email not sent: no email consent. Contact them another way.".
  - Since F1-1 (§9, I7), the engine's email step refuses a funding client's marketing email that has no business address with FN001,
    before `engine_begin`. The gate is never asked, so there is no "blocked" line.
  - The run instead gets a `step_failed` FN001 line and the task "Email not sent: the business address is missing from Broker profile,
    and funding marketing emails must show it. Contact them another way.". Nothing is sent either way.
  - This file was not in the integration subsets the F1-1 rounds ran (they named the messaging, client-messages, engine, signing,
    booking, payments and partner files). It is the one F1-1 consequence the whole suite found.
- **Proposed fix (test-only, lane 1 file, not applied):** give that test's client a broker profile with an address, so the gate still
  decides (NO_CONSENT, as its name says). FN001 itself is already covered by `step.test.ts`, and a second case here could show it
  end to end. Then rerun connectors-gmail.test.ts, and the whole integration suite if the controller wants it.
- Nothing else failed.

## CPU load (sampled every 60 s, 11:48–13:27Z, 97 samples)

| Window | Samples | Median | Min | Max |
|---|---|---|---|---|
| Whole gate | 97 | 32% | 7% | 91% |
| test:db | 4 | 31.5% | 16% | 40% |
| Integration (11:54–12:30Z) | 35 | 26% | 7% | 42% |
| e2e run 1 (12:33–13:27Z) | 52 | 38% | 13% | 91% |

- One sample reached 90%: 91% at 12:33:43Z, the e2e run's first minute, while `next dev` warmed 120 pages.
- The capture that fired lists processes by total CPU seconds since start, not current load: explorer, Docker (backend and Desktop),
  claude, RiotClientServices. It shows no other heavy run at that minute.
- The next sample (12:34Z) was back in the normal range. For comparison, Merge F1-3a's run had median 40% and max 66%.
- Nothing was stopped. The only processes started were mine (the reset, vitest, the build, Playwright and its `next dev` on 3100, the
  sampler), and each ended on its own; the sampler was stopped by its own stop file.

## EN657

Ruling EN657: the proposed test-only fix, made. The whole gate is not re-run (the EN540 pattern).

- **Commit:** `33368150` test(funding): F1-1 merge gate (EN657): connectors-gmail's funding marketing case has a business address, and
  FN001 is shown end to end. Only `tests/integration/connectors-gmail.test.ts` changed.
- **New head:** `33368150492f2d82510880d8ab746ae170b5dd82` (33368150), on be0c9f1f. Backup `origin/feat/lane1-f1-1-b` fast-forwarded
  be0c9f1f..33368150, no force. feat, main and staging untouched.
- **What changed:**
  - "a funding client's marketing email is blocked as the gate already rules" now gives its client a broker profile with an address, so
    the send gate decides NO_CONSENT, as its name says. Its assertions are unchanged.
  - New case: a funding client with no address sends a marketing email to a contact with marketing consent. It is refused with FN001
    (one `step_failed` FN001 line, no `blocked` line), nothing is sent (no Gmail send, no message row), and the step fails into its
    task "Email not sent: the business address is missing from Broker profile, and funding marketing emails must show it. Contact them
    another way.".
- **Counts:**
  - `connectors-gmail.test.ts` alone (outside the lock, one file; lane 2's F1-6a fix round held it): **12 / 12 passed**, the 11 before
    plus the new case.
  - eslint on the file: clean. tsc: clean.
  - With this, the gate's integration count is 1,251 tests (1,250 + 1), with the one failure gone.

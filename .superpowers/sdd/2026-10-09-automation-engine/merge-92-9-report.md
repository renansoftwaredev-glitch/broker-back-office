# Merge 92-9 (Ruling EN252): feat/automation-engine = feat/lane2j + Task 92-9

**Status: DONE.** feat/automation-engine is pushed at **7ae00346de4d6a769b216ed199be7bc9d079366a**, a fast-forward from origin's
9e050c01 (`9e050c01..7ae00346`). Every gate step is green. Two known-style flakes showed under load and passed when run alone: the
what-if unit test (known, carried in 92-12) and one invoices e2e test (new note, see Concerns 1).

Checkout: lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations` (stack 553xx, app 3100). Lane 2 (Worktrees\lane2) and
Worktrees\release-1 were not touched. No subagents, no cross-session messages. Only feat/automation-engine was pushed, without force.
No `git add -A`; the only staging was the four `git mv` of the migrations. Nothing under `.superpowers/` was staged or committed (the four
ledger files that were already modified stayed modified and unstaged throughout).

## 1. Method

The brief listed "6 commits" after 9e050c01; `git log 9e050c01..HEAD` showed **5** (the 5 listed SHAs). Old head: be8f8303.

Instead of `git rebase --onto` plus a later re-stamp, I redid the commits with cherry-pick (the brief's second option), so each re-stamp
is amended into the commit that brought the migration in, before the next pick:

1. `git fetch origin`; origin/feat/lane2j = d077a605, origin/feat/automation-engine = 9e050c01.
2. `git switch --detach origin/feat/lane2j`.
3. For each of the 5 commits, in order: `git cherry-pick <sha>` (no `-x`); if it added a migration: `npx supabase migration new <same
   name>` (0-byte file), remove that empty file, `git mv <old> <new>`, `git commit --amend --no-edit`.
4. `git switch -C feat/automation-engine HEAD`; checked `origin/feat/automation-engine` (9e050c01) and `origin/feat/lane2j` are both
   ancestors of HEAD.

## 2. Commit map (on d077a605)

| New | From | Subject (short) | patch-id |
|---|---|---|---|
| ceaf0c66 | f8664605 | fix(funding): Task 92-9: deadline carries C24-C32 and Agency HQ's set-up facts in SQL (C126) | differs only by the migration path; same without `supabase/migrations` (1984231f1214…) |
| 3e9344df | 9a79f7f9 | fix(funding): Task 92-9 pre-review: Mark as done closes the deadline's open task, as a skip does | same without migrations (c2070675c1e1…) |
| 64da15a8 | 005c9b6a | fix(funding): Task 92-9 fix round 1: deadline lock against the hourly job, next-cycle alerts, … | same without migrations (fe0695ecd9ec…) |
| d1758ed2 | cdc8b6cb | fix(funding): Task 92-9 fix round 2: the deadline job locks only lines acting this hour; race tests … | same without migrations (24ccfc13a842…) |
| **7ae00346** | be8f8303 | test(funding): Task 92-9 fix round 3: the deadline race tests hold long enough and prove the race ran (Q-1) | same (c3c782617d92…) |

Full SHAs: ceaf0c66cc1353273a2716f0b2af413068cc9190, 3e9344df03ca5d459b41ce4adeb9a413679b34ac,
64da15a800fdaa07d82c8cd673627dbe5dbf5e0f, d1758ed20b9fc1135d0823dfcfd77997d3c54e28, 7ae00346de4d6a769b216ed199be7bc9d079366a.

Each new commit carries exactly one `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line (from the source). Author and
author dates are the source's.

Checks at HEAD:
- Of the paths 92-9 changed (9e050c01..be8f8303), all are byte-identical to be8f8303 except `src/lib/database.types.ts` (both sides
  changed it) and the four migrations (same blobs under new names).
- Of the paths 92-5 changed (9e050c01..d077a605), all are byte-identical to d077a605 except `src/lib/database.types.ts`.
- d077a605..HEAD: 25 files, +1306 −171. 9e050c01..HEAD: 41 files, +1998 −255. Nothing under `.superpowers/`, `.claude/` or
  `supabase/config.toml`.

## 3. Stamp map

The CLI stamps in UTC (local clock was 16:57 EDT = 20:57 UTC), so all four new stamps sort after lane2j's `20261016175539_invoice_carries`
and keep their original order.

| Old (be8f8303 line) | New (feat) | Blob (old = new) | Bytes | sha256 (first 16) |
|---|---|---|---|---|
| 20261016173943_deadline_audit_and_hq_setup.sql (f8664605) | **20261016205743_deadline_audit_and_hq_setup.sql** (ceaf0c66) | c3716f4e9fce… | 24910 | e3fe40efbb2bc0c7 |
| 20261016182500_deadline_done_closes_task.sql (9a79f7f9) | **20261016205754_deadline_done_closes_task.sql** (3e9344df) | 5a776a05bd05… | 2570 | ad55b788312d689c |
| 20261016185038_deadline_fix_round_1.sql (005c9b6a) | **20261016205803_deadline_fix_round_1.sql** (64da15a8) | 95ca1f952987… | 16103 | a51fbff86edd19b0 |
| 20261016192803_deadline_job_locks_acting_lines.sql (cdc8b6cb) | **20261016205813_deadline_job_locks_acting_lines.sql** (d1758ed2) | 4b5c5ff7ed65… | 5151 | bbc4826f6a49fec8 |

- Byte compare: `git show <src>:<old>` vs `git show HEAD:<new>` with `cmp`: all four equal; `git rev-parse` gives the same blob for each.
- `git log --name-only d077a605..HEAD` finds the old stamps 0 times; each commit adds only its new-stamp file.
- The fix-round migration (`deadline_fix_round_1`) was re-stamped too; there is no other fix-round migration (round 3 had no SQL).
- `db reset` applied … 20261016161240_clients_with_contacts → 20261016175539_invoice_carries → **20261016205743** →
  **20261016205754** → **20261016205803** → **20261016205813**.
- Byte-for-byte means the SQL comment headers still name the old file stamps (e.g. 205754 says "newest: 20261016173943_…",
  205803 names 173943 and 182500, 205813 names 185038). Comments only; see Concerns 2.

## 4. Newest bodies

No clash; no rebuild migration was needed.
- 92-5's `20261016175539_invoice_carries` creates only index `invoices_estimate_open_idx` and function `public.coupon_uses` (+ grants).
  None of the four 92-9 migrations names `coupon`, `invoices_estimate_open_idx` or `public.invoices`.
- 92-9's migrations touch `registrations`, `private.registration_firsts`, the `state_deadline*` functions, `clients_with_contacts` and
  `agency_hq_summary` (both feat's own, from Merge 99). 175539 names none of them.

## 5. Conflicts

**No cherry-pick stopped.** One file was changed by both sides and auto-merged: `src/lib/database.types.ts` (lane2j: `coupon_uses`;
92-9: its type changes). Each side's other paths are byte-identical to its source (section 2). `gen:types` after the reset gives no diff,
so the merged file equals the generated one.

## 6. Gate (lane 1 stack 553xx; each step once on 7ae00346; unit and e2e never together; lane 2 was running beside this)

| Check | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK; "Seeded 13 new pack(s); 0 already up to date" |
| test:db | **130 files, 6244 tests, PASS** (92-9's 129/6237 + `invoice_carries.test.sql`'s 7) |
| unit (`npx vitest run`) | **234 files, 5388 tests: 5387 passed, 1 failed** — the known what-if load flake (`tests/unit/proposals/what-if.test.ts`, 30 s timeout, CPU 83% at the time). **Rerun alone: 19/19 passed.** |
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 725 tests, all passed** (1588 s). 725 = 92-5's 722 + 92-9's 3 new deadline tests over the shared base of 709. |
| typecheck | clean, exit 0 (the existing `.next/dev/types` held only `cache-life.d.ts` and `root-params.d.ts`; it did not need clearing) |
| lint | 0 errors; 2 warnings, the usual ledger mocks (`98-batch1.mjs` `fee`, `partners.mjs` `CSS`) |
| `npm run build` | compiled; 32/32 static pages |
| gen:types | no diff (`git diff --numstat` and `git diff -w` empty; LF/CRLF warning only; file checked out again, nothing committed) |
| e2e: funding-hq, deadlines, hq, invoices, payments, estimates | **36 tests: 29 passed, 1 failed, 6 did not run** (3.5 min). The failure is `invoices.spec.ts:88` at :132 (`getByRole('menu')` expected 0, got 1); the 6 that did not run are the rest of the serial `invoices` describe. **`invoices.spec.ts` rerun alone: 8/8 passed** (1.1 min). Per spec: deadlines 2, estimates 2, funding-hq 4, hq 10, invoices 8, payments 10. |
| `npm run demo:reset` | done at the end |

CPU (Win32_Processor LoadPercentage): during the six-spec run, samples 99, 90, 54, 99; before the invoices rerun 73, after 54.

The web server logged the usual aborted-request lines (`Error: aborted`, "destination stream errored", uncaughtException aborted) and
`google: not revoked { code: 'GOOGLE_HTTP_400' }` in payments.spec. No test failed on them.

## Release notes for staging

1. **Push four migrations after `20261016175539_invoice_carries`, in this order:** `20261016205743_deadline_audit_and_hq_setup`,
   `20261016205754_deadline_done_closes_task`, `20261016205803_deadline_fix_round_1`, `20261016205813_deadline_job_locks_acting_lines`.
   The old 173943/182500/185038/192803 stamps were never on origin (origin's feat was 9e050c01 before this push). I did not check any
   hosted database.
2. Release 4 (release/r4) was cut from d077a605 and does not hold 92-9.

## Concerns

1. **New e2e race in `tests/e2e/invoices.spec.ts:129-132` (92-5's test, unchanged here):** the test clicks "Actions for …", then
   asserts `menuitem "Change …"` has count 0, which passes at once even before the menu opens; under load the menu opened after the
   Escape and stayed. Fix: wait for the menu (e.g. `await expect(page.getByRole("menu")).toBeVisible()`) before the count-0 check.
   92-9 touches no invoice code. Not fixed here (merge only); suggest it for 92-12 with C99.
2. **Stale stamp names in migration comments:** the re-stamped bodies are byte-identical, so their comment headers still cite
   `20261016173943_…`, `20261016182500_…` and `20261016185038_…`. Harmless to SQL; a later migration's header can name the new stamps.
3. The what-if unit flake showed again at 83% CPU; it stays with 92-12.
4. Carried, not changed: C101, C134, C99, C133 as ruled; Task 99's staging notes stand.

## Final message

Status: DONE. feat/automation-engine = d077a605 + ceaf0c66, 3e9344df, 64da15a8, d1758ed2, **7ae00346** (from f8664605 … be8f8303),
pushed as a fast-forward 9e050c01..7ae00346. Four migrations re-stamped to 205743/205754/205803/205813 (byte-identical). No conflict
stops, no rebuild migration.

Tests: test:db 6244/130 PASS; unit 5387/5388 (what-if flake, 19/19 alone); int 725/725 (71 files); typecheck clean; lint 0 errors
(2 ledger-mock warnings); build OK; gen:types no diff; six e2e specs 29 passed, 1 failed (invoices :132 menu race), 6 did not run;
invoices.spec alone 8/8; demo:reset done.

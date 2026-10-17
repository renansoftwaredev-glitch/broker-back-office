# Merge 92-12 (Ruling EN252): feat/lane2l = feat + Task 92-12 flaky-test fixes

**Status: DONE_WITH_CONCERNS.** feat/lane2l is pushed at **4889abb198f99129fdb513dec5666dbf1d84bfb3** (new branch on origin).
The full e2e passed on its first run, **391/391**, with the warm-up. Every other gate step is green except the unit run, which had
**1 failure**: `tests/unit/admin-client-guard.test.ts` timed out at Vitest's 5 s default under load (Concern 1). That file passed alone
afterwards (14/14, 978 ms) as a diagnosis; the gate step itself was not re-run.

Checkout: lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2` (stack 563xx, app 3200). The Automations checkout (553xx) and
Worktrees\release-1 were not touched. No subagents, no cross-session messages. Only feat/lane2l was pushed, without force.
No `git add -A`; the only staging was one `git mv` of the migration. Nothing under `.superpowers/` was staged; `supabase/config.toml` and
`tests/unit/scripts/demo-safety.test.ts` stay skip-worktree and unchanged. The untracked `design/built/33/` folder was left alone.
`.env.local` and `.demo/login.md` were not read.

## 1. Method

1. `git fetch origin`. origin/feat/automation-engine = **93f2ed20** (Task 102), as the brief requires. origin/feat/lane2k = d2058b93.
2. `git switch -c feat/lane2l origin/feat/automation-engine`.
3. `git cherry-pick` (no `-x`) of each commit of `d077a605..origin/feat/lane2k`, in order. After the C127 pick (93ed3592, the one that
   adds the migration): `npx supabase migration new redact_text_cap` (0-byte file), remove that empty file, `git mv` the old file onto
   the new name, `git commit --amend --no-edit`. Then the remaining 22 picks.
4. Checks: origin/feat/automation-engine is an ancestor of HEAD; the old stamp is in no commit.

**Count: 25 commits, not 21.** The brief says "there should be 21"; `git log --reverse --oneline d077a605..origin/feat/lane2k` lists
25, ending at the brief's head d2058b93: the 13 first-round commits, 5 pre-review, 5 fix round 1, 1 fix round 2 (42da656f) and d2058b93
(EN262 amended). These match task-92-12-report.md's commit tables plus d2058b93. All 25 were picked, as "every commit from
d077a605..origin/feat/lane2k (head d2058b93)" says.

## 2. Commit map (on 93f2ed20)

| New | From | Subject (short) | patch-id |
|---|---|---|---|
| 5b7c5823 | 62bce66f | test(payments): tax-change test backdates since (C90) | same |
| f218f785 | 60d2fd0c | test(partners): digits-only referral codes, claim's event by type and id (C95) | same |
| 5186f3fd | 93ed3592 | fix(redaction): 255 cap in both redact twins (C127) | differs only by the migration path; same without `supabase/migrations` (36520a7bda6d…) |
| af795528 | b16935ff | test(proposals): pack fixture read once per process (what-if) | same |
| f9be6e58 | fa391130 | test(engine): moved-split test adds contacts until two paths (C116) | same |
| cdcd6d37 | 74d30bc4 | test(partners): referrals integration stamp digits only (C129) | same |
| 58cf1c8c | 2b0f33d7 | test(workflows): menu focus before End, step sheet before Escape (C76, C96) | same |
| 05152404 | 8b26761e | fix(partners): Send to all focus from the mounting button (C94, C128) | same |
| a8017a5c | 94c6c64e | fix(payments): invoice editor stays put while options load (C99) | same |
| 1bcac5af | 235eef03 | test(e2e): loginWithMfa page-load time (C86) | same |
| 821b706c | dc51cba5 | test(loading): relative loading-state check (C133) | same |
| 9744f2d4 | 3e122686 | test(e2e): partner page data, invoice menu before Escape (C139) | same |
| e3f3814a | 46cb9230 | test(partners): used-link alert by its words | same |
| 813d53aa | 8451f322 | fix(signing): "Sent again" survives the refresh | same |
| fa0bc981 | a3d05929 | test(e2e): global setup warms every page (EN258) | same |
| 05f6522b | db2eeeda | test(e2e): estimate and pipeline menus open before checks | same |
| 72f5e111 | 4a3e1ad0 | docs(redaction): name the 255 ceiling | same |
| e1f0ff86 | b43f908c | test(e2e): createClientInUi page-load time | same |
| a0f6167c | c6c656e9 | fix(payments): two lines of tax room on a phone (I1) | same |
| a8a13f71 | ddafefd3 | test(e2e): warm-up stops on a failing page, own limits (M1, M2) | same |
| b3dddd7c | ef40180f | test(redaction): every scheme pattern's 255 cap pinned (M3) | same |
| 69289e66 | 48fb4e23 | fix(signing): focus to the words after Send again (M4) | same |
| 81fc4fe9 | 696bd463 | test(loading): Settings loading words exact (N1) | same |
| 6c2181ba | 42da656f | test(e2e): repeat test 60 s budget; warm-up limit says why (R1-I1, R1-M1) | same |
| **4889abb1** | d2058b93 | test(e2e): warm-up overall limit 180 s (EN262 amended) | same |

Full SHAs, in order: 5b7c58231be35097d4c49ebc48d9046e27cde004, f218f785752bae237ed350a056ca9f6936cffa45,
5186f3fda256ce28a94fce4472b62766672871f5, af795528316ee098e05a3010835cf0b54d3e61c2, f9be6e58527498437daf7677af2d3ed0b87459d1,
cdcd6d370105de49d5a5a325452bec8c2dca9abf, 58cf1c8cd5412101f2ec5b6a57355340bf72fbc9, 0515240466939b7a36a96291c78c7a9997a01544,
a8017a5c1ea1f5fa568489b73eddc1a60e5518ce, 1bcac5afdad75d1d8e996819e8a76373af5a0874, 821b706cc486845ec175819f0709aea76058eaec,
9744f2d4905dce08db5e7e48546a9e99372eb52a, e3f3814af93dda0f12ab5fd570bee0ae9fb0ac66, 813d53aa0e3de86e8fc81cdabe7049e7953ca14b,
fa0bc981ac7428f72646abef1c34eb7c0ff73725, 05f6522b3568d264e447d3bd6108f8e7ea48a5ba, 72f5e111befbcd971b56a8a68438e12bec68102b,
e1f0ff86c819befced4fade0045379958cd5d592, a0f6167c406e854c941ab9491f2cd525b4ea0d19, a8a13f71a80925b73ccdb60e9ec88346fdb7488f,
b3dddd7cbc232a025a30625589cdc67615f12f0e, 69289e6690f143303de3d711cd4190ea303bfcdf, 81fc4fe91a67773eda35834b972b1d397e14f18f,
6c2181ba1f87009db75feb4468110d2409d3d710, 4889abb198f99129fdb513dec5666dbf1d84bfb3.

Each new commit carries exactly one `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` line (from the source). Author and author
dates are the source's.

Checks at HEAD:
- Of the paths 92-12 changed (d077a605..d2058b93), every one is byte-identical to d2058b93 except the migration (same blob, new name).
- Of the paths feat changed (d077a605..93f2ed20: 92-9 and Task 102, 31 files), every one is byte-identical to 93f2ed20.
- 93f2ed20..HEAD: 23 files, +336 −74. Nothing under `.superpowers/` or `.claude/`, nor `supabase/config.toml` or `demo-safety.test.ts`.

## 3. Stamp map

| Old (lane2k) | New (feat/lane2l) | Blob (old = new = `git hash-object`) | Bytes | sha256 (first 16) |
|---|---|---|---|---|
| 20261016191756_redact_text_cap.sql (93ed3592) | **20261017014903_redact_text_cap.sql** (5186f3fd) | dc8570eda972… | 2798 | 247394b206737953 |

- The CLI stamps in UTC (01:49 UTC on 10-17 = 21:49 EDT on 10-16), so the new stamp sorts after feat's newest,
  `20261016214710_inbound_text_activity` (Task 102), and after 92-9's 205743…205813.
- Byte compare: `git show 93ed3592:<old> | cmp - <(git show HEAD:<new>)` equal; `git rev-parse` gives the same blob for both.
- `git log --name-only 93f2ed20..HEAD` finds the old stamp 0 times; `git grep 20261016191756 HEAD` (outside `.superpowers`) finds nothing,
  and nothing in lane2k referred to the old file name.
- `db reset` applied … 20261016205813_deadline_job_locks_acting_lines → 20261016214710_inbound_text_activity →
  **20261017014903_redact_text_cap**.
- The file's comment header names its source body, `20261015224907_sensitive_guards_fixes.sql`, not its own stamp, so no comment is stale.

## 4. Newest bodies

No clash; no rebuild migration was needed.
- The 92-12 migration touches one function: `create or replace function private.redact_text(text)`, plus the restated revoke.
- `git grep 'function private\.redact_text'` on feat: newest definition is still `20261015224907_sensitive_guards_fixes.sql:111`, the
  body 92-12 was built from. None of feat's five migrations since d077a605 (205743, 205754, 205803, 205813, 214710) re-creates it.
- 214710 (Task 102) creates `private.inbound_message_activity()` (an after-insert trigger on `public.messages`) and
  `private.inbound_message_activities_backfill()`. It names `redact_message` only in a comment and does not call or re-create any redact
  function.

## 5. Conflicts

**None.** No cherry-pick stopped, and no path was changed by both sides (the intersection of `d077a605..d2058b93` and
`d077a605..93f2ed20` is empty). The brief's likely spots:
- `tests/e2e/helpers.ts`, `tests/e2e/global-setup.ts`: changed only by 92-12.
- e2e specs: 92-12 changed estimates, invoices, loading, partners, pipelines-tasks, signing, workflows; feat changed clients-contacts,
  deadlines and `users.ts` (Task 102's additive `seedInboundText`). No overlap. The warm-up's `pageRoutes()` found 82 pages, the same
  count as on lane2k (feat added no page).
- `src/lib/database.types.ts`: changed only by feat (92-12's function is in `private`). `gen:types` after the reset gives no diff.

## 6. Gate (lane 2 stack 563xx; each step once on 4889abb1; unit and e2e never together; lane 1 was running beside this)

| Check | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK; "Seeded 13 new pack(s); 0 already up to date" |
| test:db | **131 files, 6257 tests, PASS** |
| unit (`npx vitest run`) | **234 files, 5391 tests: 5390 passed, 1 failed** — `admin-client-guard.test.ts` "only the ruling 54 files reach the service-role client": `Test timed out in 5000ms` (Concern 1). CPU at the time: 100% just before the run. Diagnosis afterwards (not a gate rerun): the file alone 14/14 in 978 ms at 53% CPU |
| integration (`npm run test:int`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 725 tests, all passed** (1110 s). CPU 18 samples, avg 86%, min 56, max 100 |
| typecheck | clean, exit 0 (`.next/dev/types` did not need clearing) |
| lint | 0 errors; 2 warnings, the usual ledger mocks (`98-batch1.mjs` `fee`, `partners.mjs` `CSS`) |
| `npm run build` | compiled in 11.8 s; 32/32 static pages |
| gen:types | no diff (`git diff --numstat` and `git diff -w` empty; LF/CRLF warning only; file checked out again) |
| FULL e2e (`npx playwright test`) | **391 passed, 0 failed, 0 flaky** in 40.4 min (02:20:14Z–03:00:41Z), first run. Warm-up: "Warmed 82 of 82 pages in 35 s (slowest /c/0, 2.9 s)". CPU 40 samples, avg 85.6%, min 52, max 100 |
| `npm run demo:reset` | done: Trifecta Demo, 6 clients, 162 contacts, 159 deals |

391 = lane2k's 390 + Task 102's new contact-page test. The web server logged its usual lines (`client_internal_set failed PL003`,
`engine: a step failed`, aborted requests); no test failed on them.

## Release notes for staging

1. **Push one migration after `20261016214710_inbound_text_activity`:** `20261017014903_redact_text_cap` (re-creates
   `private.redact_text` with the 255 cap; execute revoked from everyone, as before). The old 191756 stamp was never on feat. I did not
   check any hosted database.
2. Product changes carried: invoice editor top stays put while loading (5% from the top on tall screens, phone unchanged); "Sent again"
   stays on the documents row with focus on it; "Send to all" focus fix.
3. Every e2e invocation now starts with the warm-up (35 s here; limit 180 s).

## Concerns

1. **New unit load flake: `tests/unit/admin-client-guard.test.ts:91`.** The test runs `globSync("src/**/*")` and reads every source file
   synchronously inside Vitest's default 5 s. With 234 workers spawning at ~100% CPU it ran out of time; alone it takes under 1 s. The
   gate's unit step is therefore not green on its first run. Suggested fix for a later task: give the test a stated budget (a page-scan's
   cost, e.g. `test(..., 30_000)`) or read the file list once in a `beforeAll`. Not fixed here (merge only). It is outside 92-12's rows,
   and the what-if flake 92-12 fixed did not show.
2. Brief count mismatch: 25 commits in the range, not 21 (section 1). All 25 are the reviewed lane2k commits.
3. Carried, not changed: the open items of task-92-12-report.md (the post-action 5 s waits under synthetic load in
   `pipelines-tasks.spec`, e2e and `test:int` not sharing one stack), and C101, C134 as ruled.

## Final message

Status: DONE_WITH_CONCERNS. feat/lane2l = 93f2ed20 + 25 commits (5b7c5823 … **4889abb1**, from 62bce66f … d2058b93), pushed as a new
branch. One migration re-stamped 20261016191756 → 20261017014903_redact_text_cap (byte-identical). No conflicts, no rebuild migration.

Tests: test:db 6257/131 PASS; unit 5390/5391 (admin-client-guard 5 s timeout under load; 14/14 alone); int 725/725 (71 files);
typecheck clean; lint 0 errors (2 ledger-mock warnings); build OK; gen:types no diff; full e2e 391/391 first run (warm-up 35 s);
demo:reset done.

# Merge QF-3 + QF-4: report (lane 1)

**Status: DONE, gate GREEN.** Final head `7c936e872344726a04babbb5f5fc4920b319b5aa` on `feat/automation-engine` in lane 1. The backup
`origin/feat/lane1-qf34` is at `7c936e87`. I did not push `feat/automation-engine`: origin is still `659ed187`, an ancestor of HEAD, so it
can fast-forward.

The gate found four real failures. All four were stale tests left by QF-3, which no whole run had covered since QF-3 (EN785). I fixed
each in its own test-only commit, as the brief allows for a stale test. None was caused by QF-4. The controller should look at them;
see "Decisions for the controller".

## Commits (20 on top of `8762500c`)

### QF-4, cherry-picked with `-x`, in order (no commit skipped: none touches only the ledger)

| Lane 2 | Lane 1 | Subject (short) |
|---|---|---|
| `6f52d009` | `efda5f39` | test(security): failing first: a nonce per request, cookie options, nosniff, referrer policy, pay page policy |
| `50af100e` | `4c767b1f` | fix(security): SL1 and SL6: script nonce per request, session cookie Lax 7 days, nosniff, referrer, form-action |
| `a0e8a32b` | `3eec45ea` | test(qf4): failing first: theme, zod, hover prefetch, deals and contacts at volume (conflict, see below) |
| `b0b80565` | `d37e2ebd` | fix(shell): P9, P7, SC10, P2, m1 (conflict, see below) |
| `903a3622` | `159207a5` | fix(volume): SC1, SC3, SC4, SC9, SC11 (migration `20261111120000`) |
| `331d7ac5` | `2e5ca530` | test(security): failing first in a production build |
| `94fe3431` | `8dbaef12` | fix(security): SL1 in a production build |
| `de50ae91` | `d5abdc63` | test(volume): failing first: Funding HQ separators, phase board past 500 |
| `1d21404c` | `5db5b710` | fix(volume): SC11 Funding HQ route stops |
| `ed871791` | `d35f9c5a` | test(contacts): the edit step waits for the address |
| `cc9d4f92` | `a208994d` | test(security): failing first: connect invite form-action |
| `66acecba` | `0bf40c6c` | fix(security): SL6 connect invite form-action |
| `2a71bb61` | `266a0bd9` | test(qf4): fix round 1 failing first |
| `cd82b566` | `ebaf0d74` | fix(security): fix round 1 I1, I2, Minors 1 and 2 |
| `13bf88ac` | `9a1b9ecb` | fix(volume): fix round 1 Minors 3, 4, 8, 10 |
| `6496b1cd` | `e67ce5d5` | test(shell): prefetch count starts with the pointer away |

### Merge commits (mine, test only)

| Sha | What |
|---|---|
| `6e5be416` | test(db): QF-4's pgTAP users get a live session (step 4) |
| `62eff825` | test(signing): `signing-fields.test.ts` follows C490 (gate step 4, integration) |
| `d125b175` | test(e2e): an account's second agency is written straight in (QF-3 SA1, CR041) (gate step 8) |
| `7c936e87` | test(e2e): HQ's browser-error check reports from one of the app's pages (QF-3 SL7) (gate step 8) |

All 20 commits: 78 files, +2,089 −518. No product code changed beyond QF-4's own commits.

## Base check
- HEAD was `8762500c`, equal to `origin/feat/lane1-qf3`. `659ed187` (`origin/feat/automation-engine`) was its ancestor.
- `git status` showed only ` M .superpowers/.../progress.md` among tracked files. I never staged, restored or stashed it. It still shows ` M`.

## Migrations
- QF-4's `20261111120000_qf4_deals_contacts_at_volume.sql` keeps its name. It sorts after `20261111061600` (the newest on feat before
  QF-3) and before QF-3's six `20261111145*` migrations and `20261112000600`. No QF-4 migration sorts before `20261111061600`.
- None of QF-3's migrations touches `search_contacts`, `count_contacts`, `pipeline_*` or `opportunities`. QF-4 drops the old
  `search_contacts` signature, and nothing later re-creates it.
- db reset applied **453** migrations, ending with `20261112000600_qf3_fix_round_1.sql`. That is feat's 445 plus QF-4's one plus QF-3's
  seven.

## Conflicts and how I resolved them
1. **`supabase/tests/search_contacts.test.sql`** (in `a0e8a32b`): the file's header. QF-3 added the live-session helper with `plan(27)`;
   QF-4 changed the plan to `plan(40)`. I kept QF-3's helper and QF-4's `plan(40)`.
2. **`src/app/api/errors/route.ts`** (in `b0b80565`): the import block. QF-3 added `isAppRoute` and `readCapped` and still imported
   `browserReport` from `scrub`; QF-4 moved `browserReport` to `@/lib/monitoring/browser-report`. I kept both: QF-3's two imports and
   QF-4's new path, in QF-3's order. QF-4's `scrub.test` checks that import line, and it passed.
3. **`src/lib/database.types.ts`**: it merged without a conflict. `gen:types` on the merged database differs from the merged file only in
   line endings. I restored it each time and never staged it, so there is nothing to commit.

The other files the brief named (`owners.test.sql`, `tests/e2e/helpers.ts`, `team.spec.ts`, `vault.spec.ts`) did not conflict.
`owners.test.sql` auto-merged, and QF-4's 16 commits do not touch the other three.

## Step 4: live sessions against QF-4's code
- **pgTAP files changed** (`6e5be416`):
  - `deals_at_volume.test.sql` (new in QF-4) now has `b3478ae1`'s helper block, and its one member claim carries `session_id`.
  - `search_contacts.test.sql` has the helper through the conflict resolution. QF-4's one claim added after the 10,000-contact insert
    (line 130) now carries `session_id`.
  - `owners.test.sql` needed nothing. QF-4 changed only its `search_contacts` calls there, and every claim already carried `session_id`.
- **Failing first, on the merged database:**

| File | Before the fix | After |
|---|---|---|
| `deals_at_volume` | 5 of 14 failed | 14/14 |
| `search_contacts` | 2 of 40 failed | 40/40 |
| `owners` | 31/31 | 31/31 |

- **`git grep -n "request.jwt.claims" -- tests scripts src`** shows three sites, all with a live `session_id`. QF-4 added none.
  - `tests/e2e/staff-alerts.spec.ts:169`
  - `tests/integration/calendars.test.ts:293`
  - `tests/integration/deadlines.test.ts:201`
- **Catalog check:** `live_session.test.sql` passed 35/35 on the merged database. QF-4's four functions are all `SECURITY INVOKER`:
  `pipeline_stage_totals`, `pipeline_board_cards`, `search_contacts` and `count_contacts`.
  - Each is `stable`, with `search_path=""` and execute for `authenticated` only.
  - None reads the token or `aal` itself.
  - The tables they read (`contacts`, `opportunities`, `pipeline_stages`) have RLS on. Each table's select policy is
    `client_id = any(private.accessible_client_ids())`, and that helper calls `session_live` (live_session's "eight helpers" check).
  - So there is no SECURITY DEFINER bypass, and no new migration was needed. The failing-first runs above show it in practice: a claim
    without a live session reads none of these rows.

## Gate (EN785), each step with counts

The machine was quiet whenever I took the lock. VALORANT never ran during the gate. Details are under "CPU and games".

| Step | Result | Time (Z) |
|---|---|---|
| 1. `.next` cleared; db reset; seed:packs; demo:seed | 453 migrations; 14 packs seeded, 0 up to date; funding demo built (client 6) | 04:55:05–04:56:15 |
| 2. whole test:db | Files=236, Tests=**12,895**. 1 failure: `funding_f1_hq.test.sql` test 47 at about 04:58Z. It passed 54/54 alone at 05:00:28Z. See EN688 reruns. | 04:56:20–05:00:28 |
| 3. whole unit | 456 files, **10,402 of 10,402** | 05:00:33–05:01:42 |
| 4. whole integration (verbose log: `LEDGER\merge-qf34-integration.log`) | 127 files, **1,304 of 1,305**. The 1 failure, `signing-fields.test.ts`, failed twice alone: **red**, a stale test (below). Fixed in `62eff825`; 5/5 alone after. | 05:01:48–05:45:18 |
| 5. typecheck, lint (`.next` cleared) | typecheck exit 0. lint: 0 errors, 2 warnings, both in the known ledger mock files `98-batch1.mjs` and `partners.mjs` | 05:47:39–05:49:05 |
| 6. gen:types | No content diff, only line endings; restored, never staged | 05:49:06 |
| 7. production build | exit 0, 38/38 pages generated. The only `○` entries are `/apple-icon.png` and `/manifest.webmanifest` (metadata files the proxy matcher skips). They are the same on feat's QF-1+QF-2 gate build. No page route is static. | 05:49:12–05:50:32 |
| 7. csp.spec + prefetch.spec on `next start -p 3100` | **15 of 15**: Chromium, Firefox and WebKit, each csp 4/4 and prefetch 1/1 | 05:50:39–05:54:55 |
| 7. `curl -I` | Below. My server stopped; port 3100 was free after a setup error, see "Setup errors". | 05:54:58–05:55:04 |
| 8. whole e2e, `--workers=1`, `next dev` | Run 1 cascaded. Run 2: **639 passed, 1 failed, 0 flaky, 0 did not run, 1 skipped** (`prefetch.spec`, which skips itself under `next dev`) of 641. The failure (`demo-audit`) passed 3/3 alone. | run 1 05:55:52–06:48:05; run 2 07:26:56–08:43:13 |
| 9. demo:seed then demo:reset, twice | Below | 08:43:13–08:44:28 |

### Step 7: `curl -I` on `next start -p 3100`
- **`/login`, twice:**
  - 200 with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and
    `Referrer-Policy: strict-origin-when-cross-origin`.
  - `script-src 'self' 'nonce-…' 'strict-dynamic'`, with a different nonce each time (`h5pxyMW1785Wnk5C+SBpDw==`, then
    `mmbcpMFYzUZlHVJuskq8Hg==`). No `'unsafe-inline'` in `script-src`.
  - The policy ends `form-action 'self'; frame-ancestors 'none'`.
- **`/api/nope`:** 404 with `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, nosniff and the referrer policy.
- **`/b/pay/<token>`:** 200, `Referrer-Policy: same-origin`, `form-action 'self' https://buy.stripe.com`, nonce script-src, no
  `'unsafe-inline'` in `script-src`.
- **`/c/<token>`:** 404, `Referrer-Policy: no-referrer`, `form-action 'self' https://accounts.google.com https://connect.stripe.com`, nonce
  script-src.

These match QF-4's gate.

### Step 8: why I ran the whole e2e a second time (the controller asked)
Run 1 finished, but it left specs unrun, so the controller's rule says to keep the whole rerun.
- **Run 1:** 373 passed, 42 failed, 0 flaky, 225 did not run, 1 skipped (`prefetch.spec`), of 641.
- **Three real failures, all stale QF-3 tests:**
  - `demo-badge.spec:51` and `hq.spec:319` failed with **CR041** ("This person belongs to another agency.").
  - `hq.spec:82` found no row in HQ's Errors table.
- **The cascade:**
  - `hq.spec:319`'s `beforeAll` failed halfway, after creating "E2E Staff Agency" but before it could record that agency.
  - Every spec after it failed its first test on "More than one agency exists": 37 files, 39 tests.
  - Their serial describes then left 225 tests unrun.
- **Why not the alone reruns:**
  - The gate's EN688 alone reruns would all have run against the leftover agency, so I stopped the gate (06:48:41Z) and released the
    lock.
  - The CR041 fix is in `tests/e2e/users.ts`, which 94 of the 96 spec files import. "Every spec that imports the changed helper,
    alone" is the whole suite anyway.
- **What I ran instead:** I fixed the three, ran `demo-badge` (3/3) and `hq.spec` (13/13) alone under the lock, then ran the whole e2e
  again.
- **The leftover agency:** the stopped alone run's global setup had already deleted it by name.

### Step 9
| Cycle | demo:seed | Before the reset | demo:reset | After the reset |
|---|---|---|---|---|
| 1 | Refused by its own guard: "The demo workspace already exists" (exit 1) | Funding demo client 2435: 20 vault files, 6 link tokens | exit 0: "Deleted 1 demo workspace(s) and 20 vault file(s)." | 0 rows or files of 2435 left; 1 new funding demo client (2555) |
| 2 | Refused the same way | Client 2555: 20 vault files, 4 link tokens | exit 0, the same words | 0 left; new client 2561 |

`demo:seed` builds from an empty database: step 1 did that after the db reset. Here it refuses because the demo already exists.

## Real failures (red under EN688) and their fixes: all stale tests from QF-3, none from QF-4
1. **`tests/integration/signing-fields.test.ts`, "opens only through vault_open with fresh MFA"** (`62eff825`):
   - **Failure:** expected 401 STEP_UP for a code verified 10 minutes ago, and got 200. It failed in the whole run and twice alone.
   - **Cause:** QF-3's C490 (EN779, `20261111145100_qf3_vault_open.sql`) asks for the code once per sign-in, with no 5-minute window.
     QF-3 updated the route's comment but not this test, and QF-3's reduced gate ran only four integration files.
   - **Fix:** the test now checks that this open succeeds (200) and is logged as a download for review. It passed 5/5 alone.
   - **Precedent:** this is the same kind of fix as QF-3's `8762500c` (`submissions.spec`).
2. **`demo-badge.spec:51` and `hq.spec:319`, CR041** (`d125b175`):
   - **Cause:** QF-3 SA1 makes `add_agency_member` refuse an account that already belongs to another agency. Two e2e helpers still made
     a second membership through it: `addToSingleAgency` and `seedAgencyWhereStaff`.
   - **Why the state stays:** an account in two agencies is still real. The demo owner is one, and `scripts/seed-demo.ts:1780` writes
     that membership straight in.
   - **Fix:** a new `addSecondMembership` writes the membership and the staff member's client assignments with the service role. Fresh
     users still go through `add_agency_member`.
3. **`hq.spec:82`, "Errors lists a browser error"** (`7c936e87`):
   - **Cause:** QF-3 SL7 makes `/api/errors` keep a report only when its route is one of the app's pages. The spec reported from the
     made-up `/e2e-hq-errors/77`. It got 204, and the report was dropped.
   - **Check:** I confirmed with `scrubRoute` and `isAppRoute` that `/e2e-hq-errors/[id]` is refused.
   - **Fix:** the reports now come from `/clients/9999001/documents/bulk/77` and `/live`. They are stored as
     `/clients/[id]/documents/bulk/[id]` and `/live`, and both are accepted. No other spec reports errors on those routes.
   - **Checks kept:** the row is from the browser, with its name and no address; the foreign error is kept but not listed, and counted
     apart; the clean-up by route prefix.
   - It passed 13/13 alone, and in run 2.

## EN688 reruns (not red)
- **test:db `funding_f1_hq.test.sql` test 47:**
  - **What failed:** "per lender … on A's calendar". Alpha Capital's sent count was 4 instead of 3, and its median days 2 instead of 3.
  - **When:** in the whole run at about 04:58Z, about two minutes before midnight on A's calendar (`America/New_York`).
  - **Alone:** 54/54 at 05:00:28Z, just after that midnight.
  - **My reading:** this is a time-of-day sensitivity in the fixture near the day boundary, not load. I did not prove the exact
    mechanism.
  - **Merge:** QF-4 does not touch the file, and QF-3 changed only its claims. Not caused by the merge.
- **e2e `demo-audit.spec:81` (run 2):**
  - **What failed:** a 404 on `/clients/<id>/prospecting/results`.
  - **Cause:** run 1's cascade left it.
    - `prospecting.spec`, `prospecting-review.spec` and `prospecting-results.spec` failed in `beforeAll` at `createMember`, before
      `makePlatformOwner`.
    - Their `afterAll` then ran `restorePlatformOwner(null)`, because each declares `let before = null`. That set
      `private.platform_settings.own_agency_id` to null.
    - Trifecta (Demo) was then not Trifecta's own account (`is_trifecta_account`), so the page answered 404.
    - Run 2's own `demo-funding.spec` ran `demo:reset` at 07:49Z and set the platform owner again.
  - **Alone:** 3/3 at 08:43:13Z.
  - It is not a load flake, and not caused by the merge.
- **Cascade test noted:** the gate's rerun of run 1's 39 files was stopped by me after starting (see step 8). It produced no result.

## Lock times
- I waited from 04:46:58Z while lane 2 held the lock as "lane2 QF-4 gate completion 2026-11-12T04:31:30Z". No lane 2 process ran during
  the wait. Lane 2 released it at 04:54:23Z.

| Holder line (noclobber) | Held (Z) | Released by |
|---|---|---|
| `lane1 merge QF-3+QF-4 s1-reset-seed 2026-11-12T04:54:59Z` | 04:54:59–05:45:18 | the gate's EXIT trap, at the integration red |
| `… s5-typecheck-lint 2026-11-12T05:47:28Z` | 05:47:28–05:55:11 | the trap, at the port-3100 setup error |
| `… s8-e2e 2026-11-12T05:55:41Z` | 05:55:41–06:48:41 | me, by hand, after stopping the cascaded run; the line was ours |
| (lane 2 held "lane2 QF-5 gate (prod build, signing e2e x3 browsers, unit suite)") | 06:48:44–about 07:24 | lane 2 |
| `… alone-08-fix-alone 2026-11-12T07:24:37Z` | 07:24:37–07:26:24 | the trap |
| `… s8-e2e 2026-11-12T07:26:44Z` | 07:26:44–08:44:28 | the trap, gate done |

After my release at 08:44:28Z, lane 2 took the lock at 08:44:48Z ("lane2 QF-5 fix round 1 gate …"). No lane 1 line remains.

## CPU and games
Machine-load samples (Win32 LoadPercentage) about every 30 s are in `cpu.log`, with the top processes every 4th sample.

| Window | Samples | Median | Min | Max | ≥90% | 100% |
|---|---|---|---|---|---|---|
| Reset, test:db, unit | 13 | 51% | 22% | 100% | 2 | 2 |
| Integration | 81 | 59% | 12% | 100% | 12 | 4 |
| Typecheck to production run | 15 | 88% | 37% | 100% | 7 | 3 |
| e2e run 1 (cascaded) | 97 | 90% | 40% | 100% | 50 | 23 |
| e2e run 2 | 141 | 63% | 28% | 100% | 19 | 3 |
| Alone rerun and demo | 4 | 51.5% | 29% | 77% | 0 | 0 |

**Samples taken before each suite** (5 s, total machine load, game cores):
- test:db: 10.8%, Roblox player 0.05 core.
- unit: 17.8%, Blender 0.98 core.
- integration: 24.8%, Blender 0.96 core.
- typecheck and lint: 12.5%, Roblox Studio 0.29 + 0.10 core.
- build: 15.2%.
- production run: 20.4%.
- e2e run 1: 30.3%, Blender 1.37 core, Studio 0.35 core.
- e2e run 2: 8.8%, Studio 0.36 + 0.06 core.

**Games:**
- **VALORANT:** not seen in any sample.
- **Roblox player (PID 35360):** ran the whole time, idle. It used 356 CPU-seconds over about 3.8 h, about 3% of one core.
- **Roblox Studio** is an editor, not a game. It was open from 05:29Z: PID 26264 at about 0.39 core on average (4,520 CPU-seconds), and
  PID 21396 at about 0.13 core. A third Studio, PID 31616, ran for one minute at 05:13–05:14Z (3.28 cores, then 0.36). It was a startup
  spike, not a game.
- **The 05:13Z flag:** my first watcher counted Studio as a busy game at 05:13:56Z and tried to stop the integration step. Its saved
  Windows pid was stale (Git Bash exec), so the kill found no process ("4188 not found"). Integration ran on untouched. I cleared the
  flag at about 05:18Z, because Studio had closed.
- **The new watcher:** from then on, a separate watcher (`watch2.ps1`) acted instead. It treats Studio as busy only at 1 core or more in
  two samples running, and stops only lane 1's own `node`/`supabase` processes started since the gate began. It never had to act.

**Top process:** `vmmemwsl` (Docker's WSL VM) in 17 of 25 top samples in run 1 and in 25 of 34 in run 2, `node` in most of the rest.
Blender (about 1 core) appears early in the gate.

**Processes I stopped** (all mine):
- The cascaded run's driver, gate and Playwright (06:48:41Z).
- My step-7 `next start` (PID 32584, lane 1, `-p 3100`), which the script's taskkill missed.

I stopped no other process.

## Setup errors (not test failures)
- **Step 7's stop of `next start`:**
  - The script's taskkill used the npx process's Windows pid, which Git Bash's exec had left behind.
  - The server stayed on 3100, and step 8's port check stopped the gate (05:55:11Z).
  - I stopped PID 32584 myself (verified lane 1, `start -p 3100`), and the script now also stops the verified 3100 listener.
  - Step 8 resumed at once. Steps 1 to 7 were not rerun.
- **The integration resume:** after `62eff825`, I resumed at step 5. The whole integration step had run once: 126 of 127 files passed,
  and the one red file passed alone after its fix. I did not rerun steps 2 to 4 ("each step once"). The only commit after them changes
  one integration test file.

## C420 (tightened)
`git status --short -- .superpowers`:

| When | Lines |
|---|---|
| Before the gate | 1: ` M …/progress.md` |
| After the production run | 1 (0 `.png` restored) |
| After e2e run 1, before the restore | 100: progress.md plus 99 `.png` |
| After that restore | 1 |
| After the alone run (`demo-badge`, `hq`) | 1 (0 restored) |
| After e2e run 2, before the restore | 103: progress.md plus 102 `.png` |
| After that restore and at the end | 1: ` M …/progress.md` |

- I restored **201** `.png` files (99 + 102), each with its own `git checkout -- <path>`, all under
  `.superpowers/sdd/2026-10-09-automation-engine/design/built/`: f1-8 58, f1-6b 44, f1-10 26, f1-9 20, f1-5b 18, f1-11 12, f1-7 8,
  f1-5a 8, f1-4 7.
- I restored no folder, no `.md` and no `.diff`. No other tracked file changed (`left-changed.txt` is empty).
- Untracked files are the same before and after (15 entries). I did not open `client-audits/`.

## Push
- **First push:** at 04:46:46Z, `git push origin HEAD:refs/heads/feat/lane1-qf34` created the branch at `6e5be416`. `git ls-remote` had
  shown that the branch did not exist.
- **Second push:** at 08:45:08Z, the same command fast-forwarded it `6e5be416..7c936e87`. No force.
- **Afterwards:** `origin/feat/lane1-qf34` is `7c936e87`, and `origin/feat/automation-engine` is still `659ed187`.

## Decisions for the controller
1. **The four test-only merge commits** (`62eff825`, `d125b175`, `7c936e87`, and `6e5be416` for step 4) need review.
   - The first three fix stale tests that QF-3's C490, SA1 and SL7 left. They surfaced only now, because EN785 moved the whole runs
     here.
   - `d125b175` changes a shared e2e helper module (`users.ts`). Only two helpers changed, and only for an account's second agency.
2. **Carry candidates**, none blocking:
   - **A.** The prospecting specs' `afterAll` runs `restorePlatformOwner(null)` when their `beforeAll` failed before `makePlatformOwner`.
     That clears the platform owner for later specs. Restore only when `makePlatformOwner` ran.
   - **B.** `funding_f1_hq.test.sql` test 47 fails close to midnight on A's calendar (`America/New_York`).
   - **C.** `tests/integration/funding-statements.test.ts:377`'s comment still speaks of "a sign-in code older than 5 minutes". The
     test mocks the RPC and passes.

## Not run or not checked
- The paid statement eval and the real model: not called.
- `npm ci`: not run.
- `npm audit`: not in this brief, not run.
- I did not read `.env.local`, `.demo/login.md` or `client-audits/`.
- The QA app on 3300 (`release-1`): not touched.
- Lane 2: read only (its branch log and its scratch Playwright config, for the production run's config).
- The exact mechanism of `funding_f1_hq` test 47's time-of-day failure: not proven.
- Each step ran once, except as described above: e2e run 2 after run 1's cascade, and the resumes at steps 5 and 8.

## Files
- **Gate scripts and logs:** `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\merge-qf34\`
  - `gate.sh`, `driver.sh`, `q34.ps1`, `watch2.ps1`, `alone.sh`, `report.mjs`, `demo-left.mjs`
  - `summary.txt`, `cpu.log`, `kills.log`, `restored.txt`, `flakes.txt`
  - `01-*` to `09-*` logs, `07-curl.txt`, `08-e2e-1.{log,json,txt}` (run 2), `run1-cascade\` (run 1), `08-fix-alone.*`,
    `08-alone-demo-audit.*`
- **Integration verbose log:** `LEDGER\merge-qf34-integration.log`.
- **This report** is not committed. Nothing under `.superpowers/` was staged.

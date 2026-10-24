# Audit Batch B, fix round 1 (I1, M1–M9, M11; Ruling EN379): report

**Status:** DONE. Pushed `origin/feat/lane2-audit-b` 4faa2954..**35ccb8d2** (fast-forward, no rebase).

**Worktree:** `Worktrees\lane2`, branch `feat/lane2-audit-b`. The lane 2 stack (5632x) was up and at the branch's migrations; the new migrations were applied with `supabase migration up --local` (no reset). M10 and M12 are left as carries C186 and C187.

## Commits (one per fix)

| Hash | Fix | Subject (short) |
|---|---|---|
| ca545902 | I1 | the plain address's redirect is said only from an answer; deferred, timed out or failed is unknown, no finding |
| 891bd937 | M1 | the claim checks the opt-out list again; due checks of an opted-out site are skipped as `OPTED_OUT` |
| a5b8322a | M3 | the speed test runs only on a page the reader reads |
| 3da180a0 | M2 | robots.txt that could not be read is `ROBOTS_UNREADABLE`, never "the site asks" |
| 67786389 | M4 | the kick reads the whole site: the run's 90 s budget, and New audit declares `maxDuration = 120` |
| 95ed40d2 | M11 | `goo.gle`, `youtube.com`, `youtu.be` refused before any request |
| be2bd635 | M7 | the after-hours call is due at the next 7:30 pm local, never already overdue |
| ddeda416 | M8 | deleted audits still count toward the 200-a-month cap |
| 721bcd57 | M5 | test: a reachable client that is not the agency's own account is a 404 |
| a857754e | M6 | test (e2e): New audit from a deal |
| 35ccb8d2 | M9 | the Delete dialog says screenshot files stay in storage for now |

M3 went before M2: M3 moves the speed check onto `reader.page`, so M2's own reason then reaches the speed check and the site checks from one place (the reader).

## What changed, fix by fix

**I1 (`server.ts` readSite, `site-rules.ts`).**
- `redirects_to_https` is now `boolean | null`:
  - `true` when the probe's `final_url` is https (the reader only moves to https by following an answered redirect);
  - `false` when the probe answered with `code === null`;
  - `null` for anything else (deferred, timed out, unreachable, refused, partial).
- `siteFindings` emits `no_https_redirect` only on `=== false`.
- The optional reorder (probe before the inner pages) was not done. With M4 the read fits the window, and the reorder would cost two inner pages under a long Crawl-delay.

**M1 (migration `20261024010840_business_audit_claim_optouts`).**
- `business_audit_claim` is re-created from its newest body (`20261023034429`), with grants restated.
- A new step runs after the `CHECK_LOST` sweep. Due checks of the claimed keys whose audit host is on the agency's list are set to skipped `OPTED_OUT`, and their audits settle. The host is lower case without `www.`, or a host under an opted-out domain, as `business_audit_start` reads it.
- Words: `OPTED_OUT` reads "The site is on the opt-out list".
- The opt-out page's intro ("No audit reads a site on this list…") is now true for audits already running.

**M3 (`server.ts` runSlow).**
- The speed check now calls `reader.page(check.url)` instead of `reader.robots`.
- With no HTML back:
  - `ROBOTS_DISALLOWED` is skipped;
  - any other code fails with that code (`READER_REDIRECT_REFUSED`, unreachable, `READER_HTTP_nnn`, deferred, …), tried once more. These are the site checks' own rules.

**M2 (`reader.ts`, `words.ts`).**
- A new code, `ROBOTS_UNREADABLE`. `page()` returns it when robots.txt gave no rules (`robotsFrom`'s `all: "disallow"`: 5xx, 429, broken off, too many redirects, no answer).
- Words: "The site's rules for automated readers could not be read".
- A robots.txt with a code (unreachable, refused address) already gave its own reader code after M3.
- **Behaviour change (Batch A's reader):** a 5xx, 429 or broken robots.txt now *fails* the site checks (tried once more) instead of skipping them as `ROBOTS_DISALLOWED`.

**M4: done as a small change.**
- `KICK_BUDGET_MS` (20 s) is deleted. `kickAuditWorker` uses the run's default `AUDIT_BUDGET_MS` (90 s), still site checks only (`slow: false`). The run ends when the read is done, so the budget is only a ceiling.
- The New audit page exports `maxDuration = 120`. Next's docs say a page's `maxDuration` sets its Server Actions' timeout, and `after()` runs within it.
- `docs/go-live.md` §3 is updated to match.
- This changes refresh §T7's "[A] kick 20 s". EN379 allowed it. Before the fix, the unit test showed pages 10–14 and the plain address deferred.

**M11 (`reader.ts`).**
- `goo.gle`, `youtube.com` (including `m.youtube.com`) and `youtu.be` join `PLATFORM_HOSTS`.
- `notyoutube.com` and `goo.gle.example` stay readable.
- YouTube is treated as a refused Google platform, as the review suggested.

**M7 (migration `20261024011625_business_audit_after_hours_due`).**
- `business_audit_start` is re-created from its newest body (`20261023033540`), with grants restated.
- The after-hours task is due at today's 19:30 local if that is still ahead, else tomorrow's.

**M8 (migration `20261024011745_business_audit_cap_counts_deleted`).**
- `business_audit_delete` is re-created from `20261023033540`. Its audit-log row now carries `before: {"started_at": …}`.
- `business_audit_start` is re-created from the M7 body. BA003 adds the `business_audit.deleted` log rows created this month whose `started_at` is this month (served by the `audit_log (agency_id, created_at)` index).
- Grants are restated for both.

**M5 (`tests/unit/business-audit/gate.test.ts`).**
- `auditClient` is tested with a reachable client in three cases, each a 404: an ai-agency client that is not the agency's own account, another pack with every module on, and no pack.
- The mutation that drops `if (!hasAudits(...)) notFound()` was killed: 3 of 4 tests failed.

**M6 (e2e, `business-audits.spec.ts`).** A new last test:
- makes a deal with a company by SQL;
- opens `/new?deal=<id>`, which shows "For the deal Harbor deal, business Harbor Plumbing.";
- checks the website field reads `https://harbor-e2e.example` and there is no Business name field;
- runs axe.

It was seen failing with the page mutated to ignore `?deal=`.

**M9 (`audit-controls.tsx`).** The dialog now reads: "Its checks, findings and proof go now. Any screenshot files it saved stay in storage for now. The company and its deal stay." The e2e delete test asserts these words, and the text passes `claimProblems` (probe: `[]`, also for both new reason texts).

## Tests (exact counts, focused only)

**Seen failing first:**

| Fix | What failed before the fix |
|---|---|
| I1 | unit site-rules: 1 failed; int: `no_https_redirect` present |
| M1 | pgTAP worker tests 8–9 (have `{232,234}`, `speed:running`) |
| M2 | 4 unit tests (3 reader, 1 words); the int 503 case |
| M3 | 2 int tests (the new one, and the request list) |
| M4 | kick unit test (p10–p14 and `http://` deferred) |
| M5 | mutation: 3 of 4 failed |
| M6 | e2e failed under the mutation |
| M7 | pgTAP test 18 (have `{19:30,0}`) |
| M8 | pgTAP test 51 (no exception) |
| M9 | e2e test 5 failed at the dialog words (4 passed, 1 did not run) |
| M11 | 4 reader cases |

**Final:**

| Suite | Files | Result |
|---|---|---|
| pgTAP: `business_audit_functions` (52), `business_audit_worker` (30), `business_audits` (27) | 3 | **109/109 PASS** |
| pgTAP guards: `schema`, `access`, `rls` | 3 | **150/150 PASS** |
| Unit: `tests/unit/business-audit/*` (12 files), `actions/business-audits`, `admin-client-guard`, `automation/describe`, `nav` | 16 | **304/304 passed** |
| Int: `tests/integration/audit-worker.test.ts` | 1 | **10/10 passed** (3 new tests: I1 short budget, M3 redirect, M2 503) |
| e2e: `tests/e2e/business-audits.spec.ts` | 1 | **6/6 passed** (1.3 min) |

**The e2e lock:** taken 2026-10-23T21:19:42-04:00, covering 3 runs (the M6 mutation, M9 fail-first, final), and removed after `demo:reset`.

**Other checks:**
- typecheck: 0 errors.
- lint: 0 errors, 2 warnings, the earlier ones in `.superpowers/…/mock-src/98-batch1.mjs` and `partners.mjs`.
- gen:types: no diff (no signature changed).
- `demo:reset`: run after the e2e.

**Not run (per the dispatch):** the full test:db, unit, int and e2e suites, build, and npm audit.

## Concerns and notes for the controller

1. **Newest function bodies changed.** Task 9 and any later re-create must copy from:
   - `business_audit_claim`: `20261024010840`;
   - `business_audit_start` and `business_audit_delete`: `20261024011745`.
2. **M3 costs one request per audit.** The speed check reads the home page once more, plus robots.txt when it runs in a different run from the site checks. The first int test's request list now shows the home page three times. It is polite (the 1 s gap holds).
3. **M2 changes Batch A's reader.** A robots.txt that cannot be read fails the site checks (tried once more), shown as "Could not run: The site's rules for automated readers could not be read". Before, they were skipped as the site asking.
4. **M4 holds the start page's function.** It stays open up to about 100 s in `after()` on a large or slow site. It is mostly idle, waiting on turns. The Vercel plan must allow 120 s, as the go-live line already says for the route.
5. **M8 has a known ceiling.** It is marked `ponytail:` in the migration: audits removed with a whole client (a client purge, by cascade) leave no log row and free their room. Own accounts are not purged. Also, the agency audit log now lists `started_at` on a "Deleted an audit" row.
6. **M1 leaves some things running.** It skips only due checks of the claimed keys, at claim time. A read already in flight finishes, and an opted-out audit's person tasks stay open.
7. **The M7 test's time zone is picked at run time.** It chooses an `Etc/GMT…` zone where it is already 19:31–23:58, so the test is deterministic whatever the clock (fixed offsets, no daylight saving).
8. **The new migrations are dated `20261024…`.** That is the CLI's UTC stamp. They sort after feat's newest and after R5a-2's `20261023021619`.

## Round 2 (re-review 1 minors R1 and R2)

**Status:** DONE. Pushed `origin/feat/lane2-audit-b` 35ccb8d2..**25b0b5ab** (fast-forward). No Playwright and no full suite were run: lane 1 holds `e2e.lock` for its gate.

| Hash | Fix | Subject (short) |
|---|---|---|
| 56df5b7e | R1 | test: the I1 int test no longer races the claim |
| 25b0b5ab | R2 | concurrent claims cannot deadlock: every check update picks its rows with skip locked; audits settle in id order |

**R1 (`tests/integration/audit-worker.test.ts`, `tests/integration/mocks/site.ts`).**
- The site mock gains `hang: true`: an address that never answers. `close()` now also calls `closeAllConnections()`, so a hanging request cannot hold it.
- The I1 test no longer uses a short budget. It runs the full default budget, the http robots.txt answers 404 (open), and the plain address `http://lumen.example/` hangs until the reader's own 10 s timeout. The probe is then `READER_TIMEOUT`, which means unknown.
- The test asserts:
  - all four requests were asked;
  - `basics` is done;
  - there is no `no_https_redirect` finding.
- Nothing depends on how fast the claim runs. The test takes about 13 s.
- **Seen failing with the I1 fix reverted:** with the probe line set back to `protocol === "https:"`, `no_https_redirect` is present (1 failed). The line was restored afterwards.

**R2 (migration `20261024013922_business_audit_claim_skip_locked`).**
- `business_audit_claim` is re-created from its newest body (`20261024010840`). It is still `security definer` with `search_path=''`, keeps the same signature (no overload), and restates the revoke from public, anon and authenticated and the grant to service_role.
- The opted-out step now picks its rows in a CTE, `order by k.id for update of k skip locked`, and then updates by id. This is the same lock order as the due-checks step below it.
- **Beyond the brief:** the lost-check (`CHECK_LOST`) sweep had the same unlocked `update`, and it races the same way when two claims run at once. It gets the same pattern.
- The audits touched by those two steps are collected and settled once, `order by a.id`. Before, they settled per row in two separate loops, which could lock audit rows in two orders.
- A row the other claim holds is left to that claim, or to the next run. Each check is still changed by one claim only.
- **Test:** a pgTAP pin in `business_audit_worker.test.sql`, now 31 tests. In `pg_get_functiondef` of the claim:
  - `update public.business_audit_checks k` appears 3 times;
  - `order by k.id for update of k skip locked` appears 3 times;
  - the id-ordered settle loop appears once.
- **Seen failing first:** against the round 1 body it read have `{3,1,0}`, want `{3,3,1}`.
- The behavioural tests for lost, opted out, claimed and settle-to-review still pass on the new body.

**Tests (focused):**

| Suite | Result |
|---|---|
| pgTAP: `business_audit_worker` (31), `business_audit_functions` (52), `business_audits` (27) | **110/110 PASS** |
| pgTAP guards: `schema`, `access`, `rls` | **150/150 PASS** |
| Int: `tests/integration/audit-worker.test.ts` | **10/10 passed** (run after each fix) |
| tsc `--noEmit` | 0 errors |
| eslint on the two R1 files | 0 problems |
| gen:types | no diff |

**Newest body now:**
- `business_audit_claim`: `20261024013922`;
- `business_audit_start` and `business_audit_delete`: unchanged, `20261024011745`.

**Not done:**
- R3 (other start pages declare `maxDuration = 120`) is a carry. No such page exists yet.
- The skip-locked claim was pinned, not run as a two-session test: the int helpers have no direct Postgres client (only the CLI), so I did not build one.

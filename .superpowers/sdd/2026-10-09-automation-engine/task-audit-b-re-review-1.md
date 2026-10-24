# Audit Batch B: scoped re-review 1 (fix round 1)

Package: `task-audit-b-fix-package.diff`, 4faa2954..35ccb8d2 on `feat/lane2-audit-b`. Scope: I1, M1–M9 and M11 (EN379), plus the three new migrations and two named risks. M10 and M12 are carried as C186 and C187, outside this scope.

## 1. Spec Compliance: ✅

Each fix in scope is in place, and its test fails without it. I checked this myself with mutants, as the next table shows.

⚠️ Not verified by me: the e2e spec (M6, and M9's dialog words; Playwright is not allowed here). I read the code and the spec text. The fix report says both were seen failing under a mutation and that the spec passes 6/6.

**What I ran:**
- **pgTAP:** `business_audit_functions`, `business_audit_worker` and `business_audits`: 3 files, **109/109 PASS**.
- **Int:** `tests/integration/audit-worker.test.ts`: **10/10 passed** (26 s).
- **Unit:** `tests/unit/business-audit/*`, `actions/business-audits`, `admin-client-guard`, `automation/describe`, `nav` and `docs/go-live-lists`: 17 files, **307/307 passed**.
- **Read-only SQL on 563xx:**
  - every `business_audit_*` function, `call_audit_worker` and `health_check` has exactly one signature (no overloads), and each is a definer with `search_path=""`, except the non-definer trigger `business_audit_report_frozen`, which still sets `search_path=""`;
  - anon has execute on none;
  - authenticated has the people functions only;
  - service_role has only `business_audit_claim` and `business_audit_check_save`.
- **Mutants.** Source mutants were scratch copies swapped in by a Vite resolve plugin, so the worktree was untouched. SQL mutants were `create or replace` inside the pgTAP file's own `begin … rollback`. Afterwards I confirmed the live bodies were still the new ones (`OPTED_OUT`, `v_after_hours` and `business_audit.deleted` are all present).

| Fix | Mutant | Killed by |
|---|---|---|
| I1 (rules) | `=== false` back to `!redirects_to_https` | unit `site-rules` "no HTTPS, a bad certificate…" (1 failed) |
| I1 (worker) | probe result `… ? false : null` changed to `false` | int "a plain-address check the window left unasked…" (`no_https_redirect` present) |
| M1 | `business_audit_claim` re-created from `20261023034429` | pgTAP worker tests 8–9 |
| M2 | the `rules.all === "disallow"` → `ROBOTS_UNREADABLE` line removed | 3 reader unit tests (5xx, broken off, 429) |
| M3 | `if (!home.html) …` gate removed | int "a home page that sends readers to another site gets no speed call" |
| M4 | kick given `budgetMs: 20_000` again | unit `kick.test.ts` |
| M5 | `if (!hasAudits(…)) notFound()` removed | unit `gate.test.ts` (3 of 4 failed) |
| M7 | `business_audit_start` re-created from `20261023033540` | pgTAP functions test 18 (and 51) |
| M8 | `business_audit_start` re-created from `20261024011625` | pgTAP functions test 51 |
| M11 | — | `reader.test.ts` cases for `goo.gle`, `www.youtube.com`, `m.youtube.com` and `youtu.be` (refused before any request); `notyoutube.com` and `goo.gle.example` still read |

**The three migrations.** I diffed each re-created body against the newest earlier body:
- **`20261024010840` (claim):** identical except the added opt-out step.
- **`20261024011625` (start):** identical except `v_after_hours` and its use.
- **`20261024011745` (start):** identical to `011625` except the BA003 count of deleted audits.
- **`20261024011745` (delete):** identical except `returning started_at` and the log row's `before`.

All of them keep `security definer` and `search_path=''`, and restate their grants. aal2 comes through `require_client_access` and `require_client_admin` (via `accessible_client_ids`), as before. The claim stays service-role only.

## 2. Strengths

- **I1 is fixed at its root.**
  - `redirects_to_https` is `true` only after a followed redirect to https, and `false` only when the http address answered (`code === null`).
  - Deferred, timed-out, unreachable, refused, robots-closed and robots-unreadable probes are all `null`, and `siteFindings` speaks only on `=== false`.
  - A 4xx or 5xx answer on the plain address is a real answer with no redirect, so "did not send visitors to the secure one" is then true.
- **M3 puts the speed test behind the same reader rules as the site checks.** Google is asked only for a page the reader itself reads, so a robots-closed, refused or off-site-redirecting home page never reaches PSI.
- **M4 is small.** The kick uses the same 90 s budget, still site checks only, and the run ends as soon as the read is done. The unit test proves 14 linked pages plus the plain address are read with none deferred.
- **M1 skips opted-out sites at claim time.** Due checks of the claimed keys whose host (or a parent domain) is opted out are skipped as `OPTED_OUT`, matched the same way `business_audit_start` matches hosts, and their audits settle.
- **M7 and M8 are re-created from the newest bodies, and M7's test is deterministic.** It picks a fixed-offset `Etc/GMT…` zone where it is already 19:31–23:58, so it does not depend on the clock or on daylight saving.
- **Every new staff string reads plainly** (`OPTED_OUT`, `ROBOTS_UNREADABLE`, the Delete dialog), and the report says they pass `claimProblems`.

## 3. The two named risks

### (a) M4: the New audit page's function stays open up to about 100 s, with `maxDuration = 120`

- **What applies.**
  - The project has no `vercel.json`, and `next.config.ts` sets no duration.
  - Next's docs (`node_modules/next/dist/docs/.../route-segment-config/maxDuration.md`): a page's `maxDuration` "change[s] the default timeout of all Server Actions used on the page".
  - The `after.md` docs: `after` "will run for the platform's default or configured max duration of your route". On Vercel it is kept alive with `waitUntil`.
  - `startBusinessAudit` is called only from `new-audit-form.tsx` on this page (grep), so 120 s applies.
- **Is 120 s allowed?** Yes, on the setup the go-live doc already requires.
  - Refresh §T7 [R 2026-10-22]: with Fluid compute, functions default to 300 s, up to 300 s on Hobby and 800 s on Pro. So 120 is within the limit, and in fact *below* the Fluid default.
  - `/api/audit-worker` already declares 120 s, and go-live §3 says the plan must allow it ("with Fluid compute"). M4 adds no new plan requirement.
  - Without Fluid compute (legacy limits: Hobby at most 60 s), the deploy would refuse both 120 s settings alike. That is already a go-live check.
  - Fluid bills active CPU, and the kick mostly waits on 1 s turns, so the extra wall time costs little.
- **Can it reach the limit?** No.
  - No request starts after start + 80 s (`AUDIT_BUDGET_MS − LAST_REQUEST_MS`), and each request is capped at 10 s (`READER_TIMEOUT_MS`).
  - So the reads end by about 90 s, and the claim and saves fit well under 120 s.
- **What happens past the limit.**
  - Vercel ends the invocation. The answer was already sent, so the user sees nothing, but the `after()` work is cut.
  - `runAuditWorker` saves only after all reads finish, so nothing of that run is saved.
  - The claimed checks stay `running` under their 150 s lease. The cron run re-claims them after it expires (attempt 2), and a second loss marks them `CHECK_LOST` (`failed`).
  - Without the Vault `audit_worker_url` (cron off), nothing re-claims them. They would stay `running`, and `audit_behind` would not fire either (it watches queued checks, and only when that secret exists).
  - That is the documented "the cron is required" state, not a new hole.
- **Carry (nit):** any later page that starts an audit (for example Task 9's place step, or a "Start audit" button on a deal) runs the kick under *its own* page's `maxDuration`. Fluid's 300 s default is enough, but declare 120 there too for consistency.

### (b) M2: an unreadable robots.txt now fails the site checks

The rule is followed.
- **What `robotsFrom` does** (`src/lib/business-audit/robots.ts:43-47`):
  - any 4xx except 429 gives `all: "allow"`, so a site with **no robots.txt (404) is read normally** (unit test "…one that answers 404 opens it");
  - 5xx, 429, a broken-off body or no status gives `all: "disallow"`, which is now `ROBOTS_UNREADABLE` and is never read;
  - unreachable, timed out or refused never gets as far as the rules: it returns its own reader code (`READER_UNREACHABLE`, `READER_TIMEOUT`, `READER_ADDRESS_REFUSED`), and that page is not read either.
- **Against RFC 9309:**
  - §2.3.1.3 says "unavailable" (4xx) MAY be crawled;
  - §2.3.1.4 says "unreachable" (5xx or network error) MUST be treated as a full disallow.
  - Treating 429 as unreachable is stricter than the RFC (it follows Google's reading) and errs toward not reading.
  - More than 5 redirects counts as unreadable; the RFC lets a crawler treat that as unavailable (allow), so this is also the stricter side.
- **Edge cases checked in the code:**
  - a catch-all site that serves HTML at `/robots.txt` with a 200 parses to no groups, so it is allowed;
  - a robots.txt that redirects to the home page is followed and parsed, so it is allowed;
  - a 401 or 403 is allowed (RFC), and a bot-blocking site then fails at the page with `READER_HTTP_403`.
  - So no site without a robots.txt is wrongly blocked.
- **Fail rather than skip is right for a transient 5xx.** The check is tried once more within a minute, then shows "Could not run: The site's rules for automated readers could not be read".
- **The plain-address probe:** an unreadable http robots.txt makes the probe `null` (unknown), so it produces no finding.

## 4. Issues

### Critical
None.

### Important
None.

### Minor

- **R1. The I1 int test can flake when the suite is busy.** (`tests/integration/audit-worker.test.ts`, "a plain-address check the window left unasked…")
  - `notAfter` is set *before* the claim RPC, with a 1.7 s window (`budgetMs: 11_700`). The home page's turn comes 1 s after the first robots.txt request.
  - If the claim and its setup take over about 0.7 s (a full parallel int run on a busy database), the home page is deferred too. Then `basics` is `failed:READER_DEFERRED`, and `expect(...basics).toBe("done")` fails.
  - It passed alone here (10/10).
  - Fix: decide what "plain address unasked" means without wall-clock luck. Either serve the http address from a mock that never answers, so the reader's timeout makes the probe `null`, or test `readSite` and the probe with an injected clock, as `kick.test.ts` does.
- **R2 (nit). Concurrent claims could deadlock, harmlessly.** (`20261024010840`, the opt-out step)
  - The `update … set status = 'skipped'` locks without `skip locked`. Two concurrent claims (the kick plus the cron) touching several opted-out rows in different orders could deadlock.
  - Postgres would abort one, so that run returns 500 and the next minute's run recovers.
  - It is rare and harmless. Add `skip locked` through a CTE if it ever shows up in logs.
- **R3 (carry). Other start pages need their own `maxDuration`.** See risk (a): a page other than New audit that calls `startBusinessAudit` should declare `maxDuration = 120` too.

## 5. Assessment

**Task quality:** Approved

**Reasoning:** I1 and every minor in scope are fixed at their root, each with a test I watched fail against a mutant. The three migrations copy their newest bodies with only the intended change, grants restated, no overloads and an empty search path. Neither named risk holds: 120 s fits the required Vercel setup and cannot be reached, and a missing robots.txt (404) is still read. What remains is one test-timing minor and two notes.

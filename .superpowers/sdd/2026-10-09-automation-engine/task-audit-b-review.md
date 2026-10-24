# Audit Batch B (Tasks 2, 3, 7, 8 + Batch A Minors A/B): review

Package: `task-audit-b-package.diff`, 365a2214..4faa2954 on `feat/lane2-audit-b` (lane 2 worktree, read-only).

## 1. Spec Compliance: ✅ (one Important fact-accuracy fix below)

Every brief item is present: Minors A and B land in the first commit (d8a49290); the seven tables with RLS, the private `audit-evidence` bucket with no storage policy (refresh §T2); the people functions and the opt-out list (T3); the worker, claim and save, cron `audit-worker`, `audit_behind` on Health, the go-live cron row and its drift test (T7); the screens and the opt-out page, with nav in its own commit (4a329104) and mocks in `design/mocks/audit/` before the built shots (T8).

⚠️ Could not verify:
- **pgTAP and integration counts.** The lane 2 stack (5632x) was down, and starting it was out of scope. So there were no SQL probes, no `has_function_privilege` read, and no `test:db` or `test:int` run. I read the SQL and the tests and took the gate counts from the report.
- **Mutation checks.** The worktree could not be changed. The tests that would catch each key guard are named below. I ran the focused unit suites: 15 files, 278 passed. I also ran two read-only probes from the scratchpad (one deferred-probe check, one claims/hosts check).
- The e2e suite was not run (not allowed).
- The domain list was not checked against live platform pages (fetching them is forbidden).

## 2. Strengths

- **SSRF.** Every site request goes through Batch A's reader, built on net.ts's guarded GET:
  - platform hosts are refused before any request, robots.txt included;
  - redirects must stay on the same site and never go from https to http (max 3);
  - each request has a 10 s timeout and a 2 MB cap;
  - every request carries the `notAfter` deadline.
  - The speed test asks Google only after the page's own robots.txt answered and allows it. A refused or private address never reaches PSI: the robots fetch fails first. The query string is stripped before the page goes to PSI.
  - The int test sends `127.0.0.1` through the real `createReader` and gets `READER_ADDRESS_REFUSED`. `AUDIT_SITE_BASE_URL` is refused in production (tested).
- **`private.health_check`.** It is re-created from its true newest body (`20261019225124`). A diff shows the only change is the `audit_behind` branch, and the revoke is restated. `call_audit_worker` follows `call_engine_tick` (Vault values trimmed, 120 s pg_net timeout).
- **The worker functions.** `business_audit_claim` and `business_audit_check_save` are service-role only, with `search_path=''`, and the privileges are pinned in pgTAP.
  - The claim skips clients in Deleted and demo agencies, under a 150 s lease, and marks a run lost after its second try as `CHECK_LOST`.
  - The save writes only under its lease (R44) and goes through `scopedDb`. It locks the audit row so concurrent saves settle the move to review (a race the int test caught).
- **Access.**
  - The people functions are definers that call `require_client_access` or `require_client_admin` first; both check aal2 through `accessible_client_ids`. Delete returns CR007 for staff.
  - The opt-out list uses `is_agency_admin` (aal2).
  - BA001 is the G7 rule (`pack_key = 'ai-agency'` and `client_plans.internal`).
  - `hasAudits` reads `all_modules`, which `client_entitlements` sets from `setup->>'internal'`, so the UI gate matches the database rule.
  - Unassigned staff get a 404 on the audits page and on site opt-outs (e2e).
- **Minor A.** The new hosts are refused (`instagr.am`, `ig.me`, `fb.watch`, `m.me`, `messenger.com`, every `.google` host, and every `google.<cc>` host except `sites.google.*`), each with a test that no request was made. My probe also showed `yelp.to` refused (by the Yelp pattern) and `sites.google.com` still readable.
- **Minor B.** Each page is now judged on its own. A home page built by scripts suppresses every absence, and the reviewer's probe now gives 0 lacks (test added).
- **Logs** carry codes and ids only: an int test proves no host, path, query, page text or company name appears in any log line.
- **Allow-list.** `AUDIT_WORKER_DIRECT_CALLS` pins the claim and the upload, and no other `business-audit` file may hold the service role.
- **The screens.**
  - One h1, `method="post"` forms, labelled fields, focus to the reason field and back to Dismiss on Cancel.
  - Accessible names start with the visible label ("Dismiss: …").
  - Live-region status, and axe on every page (e2e).
  - The 10 s refresh reads only the audit's own rows.
- **Client-facing words.** No AI or tool name appears in finding sentences: `tool_seen` keeps the tool in the `tool` column, capped at 200 characters. The new certificate sentence passes `claimProblems` (probe: `[]`).

## 3. Issues

### Critical
None.

### Important

**I1. An unread http-to-https redirect probe produces a false "did not send visitors" finding.** (`src/lib/business-audit/server.ts:1510-1511` in the package, `readSite`)

- **What:**
  - `redirects = new URL((await reader.page(\`http://${final.host}/\`, notAfter)).final_url).protocol === "https:"`.
  - When that request is never made (`READER_DEFERRED`), or fails (timeout, unreachable, refused), `page()` returns `final_url` = the http address itself. So `redirects_to_https` is `false`.
  - `site-rules.ts:113` then emits `no_https_redirect`: "Your site's plain (http) address did not send visitors to the secure one when we read it on …", with the *home page* as its proof.
- **Why it matters:**
  - The probe is the last request on the site. It shares the site's 1 s turn queue with up to 14 picked pages and http's own robots.txt.
  - The after-start kick, which does every audit's site checks first, has `notAfter` = start + 10 s. So on most real sites the probe is deferred and never sent.
  - Scratch probe: `reader.page("http://lumen.example/", past deadline)` returns `{code: "READER_DEFERRED", final_url: "http://lumen.example/"}` with no request made.
  - The built screenshot `design/built/audit-b/audit-page-390.png` shows the sentence on the e2e site.
  - This is a stated fact that was never observed, printed in a prospect-facing report (the rule: facts only; the lock: a failure is a finding).
- **Fix:**
  - Set `redirects_to_https` only from an answered probe: `code === null`, or a redirect the reader followed to https.
  - Otherwise pass "unknown" (for example `null`) and make `siteFindings` skip `no_https_redirect` when it is unknown.
  - Optionally, ask the probe right after the home page, before the inner pages, so the kick's short window still sends it.
  - Add a unit test (an unanswered or deferred probe gives no `no_https_redirect`) and an int case with a short `budgetMs` and no http mock page.

### Minor

- **M1. Opt-outs are not re-checked by the worker.** (`business_audit_claim`, worker migration)
  - A site opted out after an audit started is still read by queued checks and retries, including the later PSI run.
  - The opt-out page intro promises "No audit reads a site on this list". The add confirmation's "No new audit…" is accurate.
  - Fix: skip checks of audits whose host is opted out at claim time (save them as skipped `OPTED_OUT`), or soften the intro.
- **M2. The speed check's reason is wrong when robots.txt could not be read.** (`server.ts` `runSlow`)
  - `robots.code || !isAllowed(...)` gives `skipped ROBOTS_DISALLOWED` for a refused or unreachable address too. The staff page then reads "The site asks automated readers not to read this page".
  - Fix: return `skipped(robots.code)` when a code is set.
- **M3. The speed test can run on a page the reader refused.** PSI runs on `check.url` whenever that origin's robots.txt allows it, even when the home page sends readers to another site (`READER_REDIRECT_REFUSED`; Google would follow it). Consider skipping speed when the site read was refused, or note it for Task 12.
- **M4. The kick's 10 s window truncates the site read.**
  - The kick saves the site checks as `done` on the pages read in about 10 s (deferred pages are dropped), and the cron run never re-reads them. Absences are then judged on fewer pages than a 90 s run would read.
  - The sentences stay truthful ("on the N pages we read"), but quality drops.
  - Consider re-queuing the site checks when any picked page was deferred, so the cron run reads the whole site.
- **M5. No test for the `hasAudits` 404.**
  - No test opens `/clients/<reachable non-own client>/business-audits` and expects a 404.
  - A mutation dropping `if (!hasAudits(...)) notFound()` in `gate.ts` survives: only `nav.test.ts` covers `hasAudits`. The data stays safe (RLS shows nothing; start returns BA001).
  - Add an e2e or unit check on another client of the same agency.
- **M6. The `?deal=` path of New audit is untested.** Nothing tests the deal's company and website being filled in, including the embed through `opportunities_client_id_company_id_fkey`.
- **M7. The after-hours task can be due in the past.** (`business_audit_start`) It is due at 19:30 *today*, so an audit started after 19:30 local creates an overdue task. Use the next 19:30.
- **M8. Deleting an audit reopens the monthly cap.** BA003 counts existing rows, so deleting audits frees cap room. Owners and admins only; low risk, but the cap is a cost guard. Count from the audit log as well, or soft-delete.
- **M9. The Delete dialog overstates.** It says "Its checks, findings and proof go now", but screenshot files stay in Storage until Task 15's orphan pass (per plan). Reword ("its files are removed within a day") or carry to Task 15.
- **M10. `business_audit_findings_replace` stores any member-supplied sentence.** Its comment says "recomputed by the server", but the RPC is executable by any member. A crafted call could store text that skips `claimProblems` or contains tool names. Carry to Task 10 (server-built findings only) and Task 12 (re-check every sentence before freezing).
- **M11. Minor A misses two Google domains.** `goo.gle` (Google's own short domain) and `youtube.com`/`youtu.be` are not refused (probe: false). Add `goo.gle`; decide whether YouTube counts as a refused Google platform.
- **M12. Carry for Task 9: the refresh reloads the whole page.** `AuditRefresh` calls `router.refresh()`, which re-renders the whole server tree, not "only the check list" (refresh §T8). Nothing billable renders yet. Task 9 must keep the live Google panel out of the refreshed tree (client-loaded on click and on print).

## 4. Assessment

**Task quality:** Needs fixes

**Reasoning:** The schema, access rules, worker leasing, Health and fetch safety are well built and tested. But the http-redirect probe's unanswered result becomes a client-facing "did not send visitors to the secure one" finding on most kick-run audits: a stated fact never observed. Fix I1 with a test before the merge; the minors can ride along or be carried.

### Guards and the tests that catch them (mutation checks were not possible in a read-only worktree)
- **Refused platform hosts:** `reader.test.ts` "a platform page is refused before any request" (one case per host, with no request made).
- **Minor B:** `site-rules.test.ts` "a script-built home page beside one plain page…".
- **BA001 and BA002:** `business_audit_functions.test.sql` tests 1–4 (the report says a mutation dropping the own-account rule was killed).
- **Stale lease:** `business_audit_worker.test.sql` "a save with a stale lease does nothing".
- **Deleted and demo clients never claimed:** worker test 2, and int "a demo agency's audit is never claimed".
- **`audit_behind`:** worker tests 27–28.
- **Route 401/500/405:** int route test.
- **Private address:** int `127.0.0.1` test.
- **Log hygiene:** int "no log line carries…".
- **`hasAudits` gate in `auditClient`:** no test (M5).

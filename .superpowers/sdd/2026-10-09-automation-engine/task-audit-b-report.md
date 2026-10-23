# Audit tool, Batch B (Tasks 2, 3, 7, 8): report

**Status:** DONE. The gate is green after one fix: two e2e menu pins my `nav.ts` change broke, fixed and rerun whole. Pushed `origin/feat/lane2-audit-b` at **4faa2954**.

**Branch:** `feat/lane2-audit-b` in `Worktrees\lane2`, cut from origin `feat/automation-engine` at 365a2214. That base holds Batch A (5535bfcc through 365a2214, checked in `git log`).

**R5a-2:** at gate time it was committed on lane 1's local feat (41f6d457, fe31c180) but not pushed, so there was nothing to rebase onto. When it lands, expect small mechanical conflicts in:
- `src/lib/nav.ts`: R5a-2 edits `SETTINGS_GROUPS`; mine edits `clientMenu` and `agencyMenu`, in its own commit 4a329104;
- `src/lib/audit/labels.ts` and its test: appends next to each other;
- `docs/go-live.md`: different sections.

R5a-2's migration `20261023021619_calendar_settings.sql` sorts before mine, and it does not touch `health_check`.

**Rulings followed:** EN359, EN365 (no AI in this batch), EN367 (the refresh lists the service-role files; named in the allow-list comment) and EN374 (no AI or tool names in prospect words).

## Commits

| Hash | Subject (short) |
|---|---|
| d8a49290 | Batch A re-review Minors A and B |
| d3156851 | Task 2: the audit tables, row-level security and the private `audit-evidence` bucket |
| ca43b1f5 | Task 3: the people functions, the opt-out list, the actions and the audit-log words |
| eb0f2bf2 | Task 7: the worker (claim, save, route, kick, cron, `audit_behind`, test overrides, go-live) |
| 4a329104 | nav: Audits (own ai-agency account) and Site opt-outs (own commit, for R5a-2) |
| 804b93c3 | Task 7 fix: a seen tool's link is capped at 200 characters; the allow-list comment names EN367 |
| 216d3c10 | Task 8: the list, New audit, the audit page and the opt-out page |
| 4faa2954 | e2e: the agency menu pins hold Site opt-outs (gate fix) |

The diff against 365a2214 is 57 files, +3,654 / −40. The migrations are `20261023032950_business_audit_tables`, `20261023033540_business_audit_functions` and `20261023034429_business_audit_worker`, all after feat's newest (`20261022201018`).

## First commit: Minors A and B

**A.** These hosts are now refused before any request:
- Facebook: `fb.watch`, `m.me`, `messenger.com`;
- Instagram: `instagr.am`, `ig.me`;
- Google: every host under the `.google` domain (`share.google`), and every `google.<country>` host except `sites.google.<country>` (so `m.google.com` and `business.google.com` are refused).

I did not open any of those platforms' pages to confirm the domains, because the brief forbids fetching them. The list comes from what I know. There are 9 new test cases, and `sites.google.com` stays readable.

**B.** Each page is judged on its own. Only full pages with at least `READABLE_TEXT_MIN` characters count. A home page built by scripts means nothing is judged missing (`site_not_readable`).
- The reviewer's probe gave 11 false lacks before and 0 after; I saw it fail with 11 first.
- A script-built inner page beside a readable home page is simply left out of "the N pages we read" (tested).

## Task 2: tables, row-level security, bucket

**Tables:**
- `business_audits`, `business_audit_checks`, `business_audit_evidence`, `business_audit_findings`, `business_audit_tests` and `business_audit_observations`, all keyed by `(client_id, audit_id)` and cascading;
- `business_audit_optouts`, per agency.

**Access:**
- Members who reach the client can read (`accessible_client_ids`); owners and admins read the opt-out list (`admin_agency_ids`).
- `authenticated` gets `SELECT` only; `service_role` gets full grants.
- Every table has the `set_updated_at` trigger, and every foreign key has an index.

**Rules in the database:**
- BA005 trigger: a lack needs at least one evidence id, and every id it names must be evidence of the same audit (nulls refused).
- Freeze trigger: once `report` is set, neither it nor the status can change (`22023`).
- The partial unique index `business_audits_one_running` gives one running audit per company.
- An evidence `storage_path` must be `<client>/<audit>/<uuid>.<png|jpg|jpeg|webp>`.

**Bucket:** `audit-evidence` (private, 5 MB, png, jpeg and webp) with no storage policy, following the vault pattern (refresh §T2).

**Columns beyond the plan:**
- `fields text[]` on evidence (an `api` row's fields used; the service name goes in `note`);
- `tool jsonb` on findings (`tool_seen` keeps the tool out of the sentence; Task 12 needs it);
- costs are `cost_microcents` (G5).

**Tests:** `business_audits.test.sql` has 27 tests, seen failing first. The `rls`, `schema` and `access` guards gained fixture rows for the seven tables, the verb case, the grant matrix, and `business_audit_optouts` in the agency-table exclusions.

## Task 3: people functions and the opt-out list

**Functions:** `business_audit_start`, `_test_log`, `_observe`, `_findings_replace`, `_finding_dismiss`, `_review`, `_delete` and `_optout_set`. All are definers with an empty search path, executable by members only, and each checks access first.

**What `business_audit_start` checks:**
- BA001: the client must be on the ai-agency pack and be an own account (`client_plans.internal`, G7);
- BA002: the host (without `www.`), or any site under an opted-out domain;
- BA003: 200 audits in the calendar month (UTC) across the agency, under an advisory lock per agency;
- BA004: the one-running index;
- `23503`: a deal or company of another client.

**What a start does:**
- finds the company by domain, or makes it;
- makes the 14 checks and the person tasks (the after-hours call due at 19:30 in the client's time zone);
- writes "Audit started" on the deal.

**Words and codes:**
- BA001 to BA005 and BA007 are in `CODE_MESSAGES`.
- The audit log has words for `business_audit.deleted`, `audit_optout.added` and `audit_optout.removed`.
- The engine-codes scan in `describe.test.ts` skips `business_audit_*` migrations: BA codes are `CODE_MESSAGES`, and the check reasons show only on the audit page.

**TS actions** in `src/lib/actions/business-audits.ts`:
- `startBusinessAudit`: refuses a bad address, a port, credentials, a host without a dot, an industry with no audit content, or a missing business name, all before any call;
- `dismissAuditFinding`, `deleteBusinessAudit` and `setSiteOptOut` (a pasted address is read for its host).

**Tests, seen failing first:**
- pgTAP `business_audit_functions.test.sql`: 50 tests. A mutation that drops the own-account rule is killed.
- Unit `business-audits.test.ts`: 16 cases.

## Task 7: the worker

**Database (migration `business_audit_worker`):**
- `business_audit_claim(p_keys, p_audits)`, service role:
  - takes the due checks of the given keys for at most `p_audits` audits, under a 150 s lease, each claim counted as a try;
  - never claims for a client in Deleted or a demo agency;
  - fails a check whose run was lost after its second try as `CHECK_LOST`.
- `business_audit_check_save`, service role, called through `scopedDb`:
  - writes only under its lease;
  - saves the evidence, then the findings with their evidence indexes mapped to the saved ids;
  - replaces the check's open findings and keeps dismissed ones;
  - a first-try failure goes back to the queue;
  - adds the cost to the check and the audit;
  - when the booking check saw texting, makes the "Audit: send a test text" task once;
  - locks the audit row, so sibling saves take turns and the last one moves the audit to review.
- `private.call_audit_worker()` and the cron job `audit-worker` (`* * * * *`).
- `private.health_check` is re-created from its newest body (`20261019225124`), plus `audit_behind`: queued checks untouched for over 10 minutes, only when Vault `audit_worker_url` exists, never for demo agencies or clients in Deleted.

**Code:**
- `src/lib/business-audit/server.ts`: one run takes the site checks of up to 2 audits and the slow checks of 1 audit, concurrently.
  - The site is read once per audit: robots.txt, the home page, the picked pages, then the plain address to see whether it redirects. Every request carries a deadline of the budget minus 10 s.
  - Then `siteFindings` runs. A certificate failure gives the basics check its `certificate_problem` finding.
  - The speed check skips a page robots.txt closes, and stores its screenshot in `audit-evidence/<client>/<audit>/<uuid>.jpg`.
  - Answers is skipped as `NOT_SET_UP` until Task 11, and so is speed without `AUDIT_GOOGLE_API_KEY`.
  - Logs carry codes and ids only.
- `services.ts`: `AUDIT_SITE_BASE_URL` routes the reader through a site mock (refused in production).
- `speed.ts` reads `GOOGLE_BASE_URL`, with the PSI origin added to its origins.
- `POST /api/audit-worker`: `maxDuration = 120`, a 90 s budget; 500 when unconfigured, 401 on a wrong secret, 405 on GET.
- `startBusinessAudit` kicks a 20 s run of the site checks only.

**Pins and docs:**
- The allow-list gains the route and `server.ts`.
- `AUDIT_WORKER_DIRECT_CALLS` pins the claim and the screenshot upload, and checks that no other `business-audit` file holds the service role.
- `proxy-matcher` gains `/api/audit-worker`; the override is in all three test configs.
- `go-live.md`: §3 (Vault `audit_worker_url`), §6 and §11 (a) (`AUDIT_GOOGLE_API_KEY`), the test-only row, and the §11 (b) cron row (the drift test checks it). `.env.example` is updated.

**Tests, seen failing first:**
- pgTAP `business_audit_worker.test.sql`: 28 tests.
- Integration `audit-worker.test.ts`, 7 tests:
  - a whole run, with the site read once and the screenshot stored;
  - robots.txt closed: no page fetch and no speed call;
  - `127.0.0.1` gives `READER_ADDRESS_REFUSED` after the retry;
  - a demo agency is never claimed;
  - no page text, address or key in any log line;
  - the override is refused in production;
  - the route.

  The first run also caught a race: concurrent saves of one audit's checks never moved it to review. The audit-row lock fixed it; the test passed 3 runs out of 3 after.
- A mutation dropping the kick from the action is killed.

## Task 8: screens (mocks first)

**Mocks:** `LEDGER\design\mocks\audit\mock-audits-list-{1440,390}.png` and `mock-audit-page-{1440,390}.png`. The source is `design/mock-src/audit-b.mjs`.

**Built screenshots:** `LEDGER\design\built\audit-b\` holds `audits-list`, `audit-page`, `new-audit` and `site-optouts`, each at 1440 and 390. The temporary spec that made them is archived as `mock-src/shots-audit-b.spec.ts.txt`, not committed.

**Navigation (commit 4a329104):**
- `clientMenu(..., { audits })`: "Audits" sits under Customers after Deals when `hasAudits` holds (the ai-agency pack with every module on, which is how an own account shows).
- `agencyMenu`: "Site opt-outs" under Records and compliance, before Incidents.
- The sidebar and the palette read the same flag.

**Pages:**
- `/clients/<id>/business-audits`: list with state chips, open gaps and the start time.
- `/new`, with `?deal=` taking the deal's company and website.
- `/<auditId>`:
  - the 14 checks, each with its state and the reason in words;
  - open findings grouped by check, each with its proof (`<details>`);
  - Dismiss with a reason, focus to the field and back on Cancel;
  - Dismissed (n) with Open again;
  - Delete in the ⋮ menu for owners and admins.
- `/agency/site-optouts`: add, and remove after a question.

**Gate and refresh:**
- `auditClient()` answers 404 unless the client is reachable and passes `hasAudits`.
- `AuditRefresh` re-reads every 10 s only while a check waits or runs. It reads the audit's own rows: nothing billable.

**Tests:**
- Unit `load.test.ts`, 4 tests. I did not run it before writing `load.ts`. Two mutations of `load.ts` were then applied: one killed at once, the other (every evidence row on every finding) survived, so I strengthened the test and saw it killed.
- `nav` and `palette` tests were seen failing first.
- e2e `business-audits.spec.ts`, 5 tests, serial, with axe:
  - start, then the worker route, then the checks, findings and proof;
  - dismiss needs a reason, then Open again;
  - assigned staff see the audit; unassigned staff get a 404, and staff get a 404 on opt-outs;
  - an opt-out, then a start under it gives the BA002 words, then remove;
  - delete.

  This spec passed on its first run (written after the pages, so not seen failing).

## Gate (EN292 lock 00:49:14 to 02:01:28)

| Step | Result |
|---|---|
| db reset, seed:packs (14 new), demo:seed | pass |
| test:db | PASS, 155 files, 7,463 tests |
| unit | 270 files, 6,077 passed |
| int | 83 files, 869 passed (1,181 s) |
| typecheck | 0 errors |
| lint | 0 errors, 2 warnings (`.superpowers/…/mock-src/98-batch1.mjs`, `partners.mjs`; not this branch) |
| build | pass; the new routes are listed |
| gen:types | no diff |
| e2e (full) | 412 passed, 2 failed, 22 did not run (36.6 min). Both failures were real pins my nav change broke: `design.spec.ts:449` and `navigation.spec.ts:67` count or list the Records and compliance links. Fixed in 4faa2954, and both files rerun whole: 52 passed. The 22 that did not run belong to those two files (one test failed in each, which stopped the rest of its file). No C172, C183 or C180, and no conversations picker flake. |
| npm audit --omit=dev | 0 vulnerabilities |
| demo:reset | pass; lock removed |

The dev server logged ECONNRESET "aborted" lines, as in earlier gates; no test failed with them.

## Deviations and proposals (unnumbered, for the controller)

1. **No "not on Google" gap without the place step.** Plan T3 step 8 stores `profile_not_found` when no place is chosen. Until Task 9's place step exists, nobody has looked, so a stored lack would be false. Now, with no `place_id`:
   - profile, competitors and reviews are skipped as `NO_PLACE`, and no reviews task is made;
   - Task 9 should re-create `business_audit_start` with an explicit "Not on Google" choice.
2. **Demo agencies.** `business_audit_start` skips a demo audit's 9 automated checks (`DEMO`) and puts it straight into review. The claim and `audit_behind` also leave demo agencies out. Without this, demo audits would sit "running" forever and block a re-run (BA004).
3. **Lease and timing.** The lease is 150 s (over the route's 120 s), with one round per run: 2 audits' site checks and 1 audit's slow checks (speed plus answers, which counts as two checks). Sitemaps are not read; the pages are picked from the home page's links.
4. **Tools are detected from page code and links only.** The speed test's request hosts are stored in its result, but they do not yet become `tool_seen` findings (they would cross into another check's save). Task 12 can merge them.
5. **Actions deferred to Task 10.** `logAuditTest` and `recordAuditObservation` are left for Task 10, whose forms and `beginEvidenceUpload` set their shapes. The SQL functions exist and are tested.
6. **New columns:** `fields` on evidence and `tool` on findings (see Task 2). The table check on `values` uses the plan's column name.
7. **No dedicated `not-found.tsx`.** The app's default 404 serves, as the other pages do.

## Concerns

1. **R5a-2 pick:** small textual conflicts in `nav.ts`, `labels.ts` (and its test) and `go-live.md`; the controller resolves them at the merge. My `nav.ts` edit is in its own commit (4a329104).
2. **The platform domain list (Minor A)** comes from knowledge, not pages read today: the brief forbids fetching those platforms.
3. **Some tests were not seen failing first.** Task 8's e2e and `load.test.ts` were written before their code ran. Both were checked afterwards with mutations or reruns, as described above.
4. **Screenshots stay out of the audit page for now.** It shows "A mobile screenshot from Google's mobile speed test" as text. Showing the image needs a signed download URL (service role), which comes with Task 10 or 13.
5. **Deleting an audit leaves its Storage files.** Removing them is Task 15's retention and orphan pass.

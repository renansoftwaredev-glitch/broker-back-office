### Task R6a-2: Import runner, job registry and licence files (LANE 2; L; spec "The import runner", EN416; EN428 C13, C19, C22)

**Why.** The pipeline reads candidates and licence confirmations from platform tables refreshed on a schedule; every later job needs one registry so the worker route is never edited by two lanes.

**Builds on.** R6a-0's runner decision and trade ids; R6a-1's tables; the audit worker's cron pattern (`private.call_audit_worker`, `src/app/api/audit-worker/route.ts`).

**Do.**
1. `/api/outreach-worker` (POST, secret header, `maxDuration` per the runner) as a **dispatcher** over `src/lib/outreach/jobs/index.ts`: `JOBS: Record<JobName, Job>` with `Job = {due(now: Date, admin): Promise<boolean>; run(admin, now: Date, deadline: number): Promise<JobReport>}`; the route runs due jobs within a time budget and never fails the whole run on one job's error.
2. Job `import` (`jobs/import.ts`): `importOverture(area, trades, release)` upserts `place_records` by Overture id, replacing an area's rows per release; licence importers for Florida DBPR construction and electrical CSVs (class codes CAC, RA, CMC, RM = HVAC; CFC, RF = plumbing; roofing codes from the file's code list), the TSBPE RMP CSV (phone flagged "may be personal"), TDLR open data by API with a 1 s delay (name, licence, county only). Never import owner telephone, mailing address or full owner name. Resumable per (area, trade) chunk with `private.import_chunks`.
3. **California is deferred** (EN428 C19): no CSLB parser, no Excel dependency; carried until a California run is planned.
4. pg_cron `outreach-worker` every minute calling the route (Vault URL and worker secret, the audit pattern).
5. If R6a-0 chose B: `scripts/import-places.ts` plus `.github/workflows/import-places.yml` calling the same functions.

**Data.** Migration `outbound_imports`: `private.import_chunks`, the cron job, `place_records_import` and `licence_records_import` (service role only), and **re-create** `public.place_records_for_area(p_client_id, p_area)` from R6a-1's body (R6a-1 created it as a plain capped list; own account only, `OB018`, its access check stays first, as R6a-1's pgTAP pins). The import uses `@duckdb/node-api` at an exact version at least two weeks old, with `serverExternalPackages` and a `/tmp` extension directory (EN430); the httpfs and spatial extensions load on a cold start. One import call per area (R6a-0: statewide is near the 1 GB budget).

**Rules.** Overture and licence fetches only through `testBase('OVERTURE_BASE_URL')`, `testBase('LICENCE_BASE_URL')` overrides with fixtures in `tests/fixtures/outreach/`. TDLR's own full-field CSV is never fetched (robots.txt). Texas rows import (confirm-only) even while Texas prospecting is off.

**Tests.** Unit parsers including Review Focus 1's parsing half; integration import job; pgTAP grants.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6a-2-report.md` with rows imported from fixtures and the runner used.

**Files:**
- Create: `src/lib/outreach/sources/overture.ts`, `src/lib/outreach/sources/licences/{florida,tsbpe,tdlr}.ts`, `src/lib/outreach/jobs/{index,import}.ts`, `src/app/api/outreach-worker/route.ts`, `supabase/migrations/<ts>_outbound_imports.sql`, `tests/fixtures/outreach/{overture-tampa.json,dbpr-construction.csv,dbpr-electrical.csv,tsbpe-rmp.csv,tdlr.json}`, `tests/integration/mocks/outreach-data.ts`
- Modify: `src/lib/connectors/test-override.ts`, `tests/unit/admin-client-guard.test.ts`, `docs/go-live.md` (cron row)
- Test: `tests/unit/outreach/{licences,overture,jobs}.test.ts`, `tests/integration/outreach-imports.test.ts`, `supabase/tests/outbound_imports.test.sql`

**Interfaces:**
- Consumes: R6a-1 tables; R6a-0 `OVERTURE_TRADES`.
- Produces: `JobName = 'import'|'find'|'expire'|'callback'|'dnc'|'release'|'health'|'gates'|'poll'|'grading'`; `JOBS` registry (later tasks add one entry each); `parseDbpr(csv: string, board: 'construction'|'electrical'): LicenceRow[]`; `parseTsbpe(csv: string): LicenceRow[]`; `parseTdlr(rows: unknown[]): LicenceRow[]`; `overtureRowToPlace(row: unknown): PlaceRecordInput | {skip: string}`; `OVERTURE_TRADES: Record<Trade, string>` with `Trade = 'hvac'|'plumbing'|'roofing'|'electrical'|'law'`.

- [ ] **Step 1: Failing unit tests**: `parseDbpr` maps CAC to hvac and drops NULL & VOID rows; `parseTsbpe` keeps the phone with `personal: true`; `parseTdlr` has no phone or address; no parser output contains an owner phone or mailing address key; `overtureRowToPlace skips malformed rows with reasons` (`closed`, `no_id`, a website with a query string normalised to its host, a non-US phone dropped to null); the registry runs only due jobs and isolates one job's throw.
- [ ] **Step 2:** Run `npm test -- outreach/licences outreach/overture outreach/jobs`. Expected: FAIL.
- [ ] **Step 3:** Implement the parsers, `overtureRowToPlace` (E.164 via the app's `normalizePhone`) and the registry.
- [ ] **Step 4: Failing integration test**: the `import` job against the mock imports the Tampa fixture; re-running the same release changes no row counts; a chunk interrupted mid-way resumes.
- [ ] **Step 5:** Implement the route, the job, the migration and cron; pin the service-role use in `admin-client-guard.test.ts`.
- [ ] **Step 6:** Run unit, int and `test:db`. Expected: PASS.
- [ ] **Step 7:** Commit.

---


---
Plan Global Constraints (docs/superpowers/plans/2026-10-25-r6-lead-engine.md):

## Global Constraints

Every task's requirements include these. Values are copied from the spec.

- **Rulings in force:** EN238 (lawyer questions never block the build), EN292 (every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`), EN374 and EN405 (no AI, tool or vendor names in client- or prospect-facing words), EN383 (nothing to main or staging, and no deploy, until Renan says so), EN414 (light audits, contract v2), EN415 (free first, paid data an owner's option, never automatic), EN416 (Texas off until registration or counsel), EN417 and EN420 (gates), EN418 and EN421 (company facts, company-subject rule), EN419 (Florida Telemarketing Act defaults), EN424 (`company_name` is "Trifecta"), EN425 (booked calls are video meetings or the prospect calls us), EN426 (spec approved; recommended answers), EN428 (this plan's pre-flight rulings C1–C32).
- **Prospecting runs only in Trifecta's own account** (`OB001`); `private.place_records` is readable only by Trifecta's own account (`OB018`).
- **Caps:** 25 a day per mailbox, 50 per domain, 100 for the account. **Ramp per mailbox:** days 1–14 warm-up (real mail by hand), week 3: 5, week 4: 10, week 5: 15, week 6: 20, week 7 on: 25. One source: the health job writes `sender_mailboxes.cap_today`; `sender_mailbox_take` reads it (EN428 C9).
- **Light audits:** `AUDIT_LIGHT_MONTHLY_CAP = 1000`; the free pre-screen does not count.
- **Yield gates:** fewer than 8 sendable per 100 candidates, or fewer than 40% with a confirmed address after the first 100 qualified leads, shows "Free sources are running low for this run"; nothing is bought automatically.
- **Bounces:** 3% baseline [A]; slow (halve the cap 7 days) at 4 of the last 50 sends; pause at 6 of the last 50; more than 10 of the first 200 stops that address source.
- **Gate 1** (after the first 200 outreach sends per domain, deliverability only): ≤ 10 hard bounces of 200 per address source, 0 spam or abuse replies, Google's spam rate below 0.10% if shown, no Gmail or Microsoft seed in Spam. **Gate 2** (cohort = leads that received any of the first 1,000 sends; each lead matures 10 business days after its last step or its stop; judged when all have matured): at least 2 positive replies and at least 1 booked call.
- **Seed tests:** 8 inboxes; only Spam fails; 1 Gmail or Microsoft seed in Spam holds the ramp; 2 or more pause the mailbox.
- **`OB_WORDS_FL`** (refused for purpose `outreach` only: drafts, answers, subjects, slot values and the footer; folded, whole word, any case): funding, fund, funds, loan, loans, lending, lender, credit, financing, finance, income, profit, profits, profitable, invest, investment, investing, investor, ROI, "return on investment", earn, earnings, revenue, "make money", "business opportunity", "passive income", wealth. Win-back drafts keep the existing marketing checks (EN428 C15). One SQL copy, `private.ob_words()`, parity-tested (EN428 C8).
- **Free-mail and ISP domains, never domain-blocked:** gmail.com, googlemail.com, yahoo.com, ymail.com, aol.com, outlook.com, hotmail.com, live.com, msn.com, icloud.com, me.com, mac.com, comcast.net, att.net, sbcglobal.net, bellsouth.net, verizon.net, cox.net, charter.net, earthlink.net, proton.me, protonmail.com, gmx.com, zohomail.com. One source: `private.free_mail_domains()`, parity-tested with the TS `FREE_MAIL_DOMAINS` through `tests/fixtures/outreach/free-mail.json` (EN428 C9).
- **Canonical address:** `private.email_canonical(text)` (lower, trimmed, trailing dot removed) before `private.email_hash` on every outreach path; TS `normaliseAddress` parity-tested with the same fixture (EN428 C9).
- **Business days:** weekends only, no holidays [A]; one TS helper `src/lib/time/business-days.ts` (built on `src/lib/conversations/hours.ts`) and one SQL helper `private.add_business_days(p_from timestamptz, p_days int, p_tz text)`, both created by R6b-2 (EN428 C9, C10).
- **`company_name` = "Trifecta"** (source: Renan's decision of 2026-10-25, confirmer Renan). Footer: "{Person}, Trifecta, {postal address}. This is a sales email from Trifecta. Why you got it: we looked at {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}."
- **Words on screen:** "Paid contact data", "Google's spam rate", "Fact check", "Rules check", "Open map data". Vendor names only in Settings → Data sources. Required credits where data shows: "© OpenStreetMap contributors", "Google Maps".
- **Error codes** `OB001`–`OB020` in `CODE_MESSAGES` (`src/lib/actions/common.ts`), plain words; **OB006–OB009 reserved** (a comment in `CODE_MESSAGES`, EN428 C30); `BA008` (light-check limit). Each task adds its own.
- **Money is integer cents everywhere**, including the person-time rate (`rate_cents_per_hour`, default 2500) (EN428 C21).
- **House rules:** migrations only via `npx supabase migration new <name> </dev/null`, never edited after push; definers `set search_path = ''`, `require_client_access` first for people's functions, revoked from `public, anon`, grants restated; service-role entry points revoked from `authenticated`; composite `(client_id, id)` keys; an index per foreign key; clients in Deleted skipped by service-role claims (EN100); service-role code only through `scopedDb` and pinned in `tests/unit/admin-client-guard.test.ts`; outside services only through `testBase()` overrides with a mock in `tests/integration/mocks/`; TDD (each test seen failing first, or say why); Verify-first for any outside fact, URL recorded in the report; never `git add -A`; never stage `.superpowers/` or `client-audits/`; never read `.env.local` or `.demo/login.md`.
- **Newest-body pins (EN428 C24):** every task that re-creates a function greps `supabase/migrations/` for its newest body **at dispatch**, re-creates from that, and records the file in its report; the pins in this plan were true on 2026-10-25 and may move while lane 1 works on R5b-4 and R5c.
- **Standard gate** (every task, each once, unless the task says otherwise): `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`; `npm run test:db`; `npm test`; `npm run test:int` (verbose to a file); `npm run typecheck`; `npm run lint`; `npm run build`; `npm run gen:types` (no diff after commit); the task's e2e specs under the lock; `npm run demo:reset`.
- **Report:** `LEDGER\task-<id>-report.md` (LEDGER = `.superpowers/sdd/2026-10-09-automation-engine/`): commits, counts per suite, failing-first evidence, Verify-first URLs, newest-body pins used, what still needs a real account.


### Task R6a-0: Verify first and the Overture spike (LANE 2; S; spec "The import runner", Q8; EN428 C20)

**Why.** The finder's discovery source is Overture's GeoParquet on public S3; the repo has no Parquet reader and no CI. Q8 (decided A): run the import inside the app if it fits; otherwise a monthly GitHub Action. The trade category ids changed in September 2026.

**Builds on.** `r6-feasibility-sample.md` §2–3 (the sample read both metro boxes with DuckDB and httpfs, no account, in 8.5 s).

**Do.**
1. `npm i --no-save @duckdb/node-api` (no `package.json` change before the dependency ruling).
2. Spike `scripts/spikes/overture-probe.ts`: read release `2026-10-21.0` (or the STAC catalog's latest) for the Tampa Bay box (Hillsborough, Pinellas, Pasco) and `taxonomy.primary in ('hvac_service','plumbing')`; print the count, wall time, peak memory and 5 rows' `id, names.primary, websites[1], phones[1], operating_status, confidence, brand`.
3. **Measure locally only.** No Vercel preview deploy without Renan's yes (EN383); record "loads on Vercel: unverified" and the local time and memory against a 300 s, 1 GB budget [A].
4. Add `scripts/spikes` to `tsconfig.json`'s `exclude` so the typecheck gate passes without the package.
5. Look up the `taxonomy.primary` ids for roofing, electrical contractors and lawyers in Overture's Taxonomy Explorer.
6. Count rows per trade with a website and with an email field for Tampa Bay, Orlando and Jacksonville (Q7 decided A then B).
7. Write the decision: runner A (in the app, needs the dependency ruling) or B (GitHub Action).

**Data.** None.

**Rules.** Only the probe script and the `tsconfig.json` exclude are committed. Verify-first: Overture's getting-data and taxonomy pages; record URLs and the release id.

**Tests.** None (a spike); the numbers go in the report.

**Gate.** `npm run typecheck`, `npm run lint`.

**Report.** `task-r6a-0-report.md`: runner decision, local times, memory, "Vercel unverified", ids, counts, URLs.

**Files:**
- Create: `scripts/spikes/overture-probe.ts`
- Modify: `tsconfig.json` (exclude `scripts/spikes`)

**Interfaces:**
- Produces: the runner decision (A or B); `OVERTURE_TRADES` values for R6a-2 (`hvac_service`, `plumbing`, plus the three looked up); per-area counts for R6a-5's coverage-plan defaults.

- [ ] **Step 1:** `npm i --no-save @duckdb/node-api`, then `npx tsx scripts/spikes/overture-probe.ts --area tampa-bay --trades hvac_service,plumbing`. Expected: a row count near the sample's metro numbers, a wall time and peak memory printed.
- [ ] **Step 2:** Record the taxonomy ids and per-area counts in the report.
- [ ] **Step 3:** Run `npm run typecheck`. Expected: PASS with `scripts/spikes` excluded.
- [ ] **Step 4:** Commit: `git add scripts/spikes/overture-probe.ts tsconfig.json && git commit -m "chore(outreach): R6a-0 Overture probe script (spike, excluded from typecheck)"`.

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


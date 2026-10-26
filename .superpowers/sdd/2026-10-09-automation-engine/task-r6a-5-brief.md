### Task R6a-5: Daily finding pipeline (LANE 2; L; spec "What runs, every weekday", yield gates; EN428 C2, C3, C22, C26)

**Why.** Renan's requirement: the engine finds its own leads and queues only finished ones.

**Builds on.** R6a-1 tables, blocks and `outbound_seen`; R6a-2 `place_records`, `licence_records`, the job registry; R6a-3 `startLightAudit`, `findingsV2` (service role); R6a-4 finder modules.

**Do.** Steps 1–9 and 11–12 of the spec's pipeline in `findDay(db, runId, now)`: pull (shortfall ÷ 0.125, skipping the seen ledger), clean (closed, brand or national, CRM, client, opt-out, blocked, Texas while off), dedupe (domain, then phone last 10), pre-screen (flagged to "Check these"), confirm the site, confirm the licence (no match never drops), start a light audit, find the address (`readSitePages` then `findAddresses`; MX mandatory; notice refuses; `restricted_word` skips), qualify (tiers 1–5, `min_strength` 3, hooks `only_phone` and `no_booking`), queue to Ready, count "Didn't make it" reasons, set the yield-gate state and notice, auto-advance the coverage plan and warn at fewer than 4 weeks of supply. **Step 10 (drafting the first email) is wired in R6a-7 once R6b-2's H3 exists** (EN428 C3); until then finished leads queue without a draft. A run lease prevents two workers on one run. Leads whose findings carry the contract's `stale` flag get a new light audit before drafting. Job `expire` (03:15 UTC) deletes leads never contacted after 90 days with their facts and signals, and the finder-created company and light audit with them unless anything else points at the company; blocks are never deleted.

**Data.** Migration `outbound_pipeline`: `outbound_leads_add`, `lead_signal_add`, `outbound_run_lease` (service role), `outbound_runs.yield_gate`, the "Didn't make it" counters, `outbound_expire`.

**Rules.** Jobs `find` and `expire` register in the job registry. The run never moves to Running by itself.

**Tests.** Unit, integration (including Review Focus 1's pipeline half and 5) and pgTAP below.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6a-5-report.md` with the fixture day's funnel.

**Files:**
- Create: `src/lib/outreach/{pipeline,tiers,dedupe,coverage}.ts`, `src/lib/outreach/jobs/{find,expire}.ts`, `supabase/migrations/<ts>_outbound_pipeline.sql`
- Modify: `src/lib/outreach/jobs/index.ts` (two entries)
- Test: `tests/unit/outreach/{tiers,dedupe,coverage}.test.ts`, `tests/integration/outreach-pipeline.test.ts`, `supabase/tests/outbound_pipeline.test.sql`

**Interfaces:**
- Consumes: R6a-2, R6a-3, R6a-4 producers.
- Produces: `findDay(db: ScopedDb, runId: number, now: Date, hooks?: {draftFirstEmail?: (db: ScopedDb, leadId: number) => Promise<void>}): Promise<FindDayResult>` with `FindDayResult = {pulled: number; finished: number; didntMakeIt: Record<DidntMakeItReason, number>; gate: 'ok'|'low_yield'|'low_address'}`; `tierOf(findings: ContractFindingV2[], person: PersonEvidence[]): {strength: 1|2|3|4|5; hook: 'only_phone'|'no_booking'|'site_weakness'|'called'|'reviews'|'asked'|null}`; `dedupeKey(r: PlaceRecord): string`; `nextArea(plan: CoveragePlan, supplyLeft: number): CoveragePlan`.

- [ ] **Step 1: Failing unit tests**: `tierOf` gives 3 with hook `only_phone` for `no_online_booking` + `no_web_form`; 2 for `speed_poor_field` alone; never 4 from an automatic finding; `dedupeKey` prefers the domain and ignores free-mail domains (via `isFreeMail`); `nextArea` advances when supply is 0 and warns under 4 weeks.
- [ ] **Step 2:** Run. Expected: FAIL. Implement. Run. Expected: PASS.
- [ ] **Step 3: Failing integration tests** (fixtures and mocks): `findDay survives rows with missing fields`; a Tampa fixture day produces finished leads with facts and a light audit each; `two concurrent findDay calls create each lead once`; a Texas area is skipped with the `OB017` reason while off; the yield gate trips at 7 sendable per 100 candidates and sets the notice; a skipped lead does not return the next day; `expire` deletes a 91-day-old uncontacted lead and its finder-created company, keeps a company with a deal, and keeps every block; a `draftFirstEmail` hook, when given, is called once per finished lead.
- [ ] **Step 4:** Implement `findDay`, the jobs and the migration.
- [ ] **Step 5:** Run unit, int, `test:db`. Expected: PASS.
- [ ] **Step 6:** Commit.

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
- **Error codes** `OB001`–`OB023` in `CODE_MESSAGES` (`OB021` on the do-not-call list, `OB022` no list from the last 31 days, `OB023` outside calling hours — taken by R6a-6, EN442; the next free code is `OB024`) (`src/lib/actions/common.ts`), plain words; **OB006–OB009 reserved** (a comment in `CODE_MESSAGES`, EN428 C30); `BA008` (light-check limit). Each task adds its own.
- **Money is integer cents everywhere**, including the person-time rate (`rate_cents_per_hour`, default 2500) (EN428 C21).
- **House rules:** migrations only via `npx supabase migration new <name> </dev/null`, never edited after push; definers `set search_path = ''`, `require_client_access` first for people's functions, revoked from `public, anon`, grants restated; service-role entry points revoked from `authenticated`; composite `(client_id, id)` keys; an index per foreign key; clients in Deleted skipped by service-role claims (EN100); service-role code only through `scopedDb` and pinned in `tests/unit/admin-client-guard.test.ts`; outside services only through `testBase()` overrides with a mock in `tests/integration/mocks/`; TDD (each test seen failing first, or say why); Verify-first for any outside fact, URL recorded in the report; never `git add -A`; never stage `.superpowers/` or `client-audits/`; never read `.env.local` or `.demo/login.md`.
- **Newest-body pins (EN428 C24):** every task that re-creates a function greps `supabase/migrations/` for its newest body **at dispatch**, re-creates from that, and records the file in its report; the pins in this plan were true on 2026-10-25 and may move while lane 1 works on R5b-4 and R5c.
- **Standard gate** (every task, each once, unless the task says otherwise): `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`; `npm run test:db`; `npm test`; `npm run test:int` (verbose to a file); `npm run typecheck`; `npm run lint`; `npm run build`; `npm run gen:types` (no diff after commit); the task's e2e specs under the lock; `npm run demo:reset`.
- **Report:** `LEDGER\task-<id>-report.md` (LEDGER = `.superpowers/sdd/2026-10-09-automation-engine/`): commits, counts per suite, failing-first evidence, Verify-first URLs, newest-body pins used, what still needs a real account.


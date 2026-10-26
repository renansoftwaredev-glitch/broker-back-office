### Task R6a-6: Dialer test calls, phone blocks, registry and state call settings (LANE 1; M; spec "Phone rules", EN416, EN419, EN425; EN428 C1, C13, C14)

**Why.** Strength-4 evidence and the Phone first fallback need one-click test calls and every phone rule enforced in `call_start`.

**Builds on.** `call_start(p_client_id, p_contact_id, p_phone_number_id, p_key_sha256, p_anyway, p_way)` (newest `20261022144221_call_abroad.sql`; re-check at dispatch), call outcomes, `business_audit_test_log`, R6a-1 blocks (`private.outreach_block_write`) and `state_settings`.

**Do.** `call_start` gains `p_purpose text default null` (`test` | `sales`): test forces recording off and no voicemail drop; outcome "Do not call" writes a phone block through the single writer; `call_start` refuses a blocked number (`OB013`), Texas sales calls while `texas_prospecting` is off (`OB016`), **every Trifecta-dialled sales call to a Florida prospect while `florida_sales_calls` is off, booked or not** (`OB019`, EN425, EN428 C1), and registry numbers for sales calls; jobs `callback` (the 48 clock-hour watch from inbound calls) and `dnc` (31-day staleness) in the registry; DNC import (`private.dnc_numbers`) from a SAN download an owner uploads. The lead drawer's Test call button and watch panel are built by R6a-7 (lane 2) against this `p_purpose` (EN428 C14); this task keeps the SQL, the dialer component and the jobs.

**Data.** Migration `outreach_calls` re-creating `call_start` from its newest body, grants restated.

**Rules.** Calling hours 8 a.m. to 9 p.m. in the lead's zone; the test-call script from the spec shown on the dialer when `p_purpose = 'test'`.

**Tests.** Unit, pgTAP and e2e below.

**Gate.** Standard gate; e2e: `calls-dialer.spec.ts`, `calls-out.spec.ts`.

**Report.** `task-r6a-6-report.md` (what needs the real SAN and voice number).

**Files:**
- Create: `supabase/migrations/<ts>_outreach_calls.sql`, `src/lib/outreach/callback-watch.ts`, `src/lib/outreach/dnc.ts`, `src/lib/outreach/jobs/{callback,dnc}.ts`
- Modify: the dialer component, `src/lib/outreach/jobs/index.ts`, `src/lib/actions/common.ts`
- Test: `supabase/tests/outreach_calls.test.sql`, `tests/unit/outreach/callback-watch.test.ts`, `tests/e2e/calls-dialer.spec.ts` (extend)

**Interfaces:**
- Produces: `call_start(..., p_purpose text default null)`; `callbackWatchEndsAt(placedAt: Date): Date` (placedAt + 48 h); `classifyCallback(calls: CallRow[], lead: {phone10: string; testCallAt: Date}): 'called_back'|'no_callback'|'watching'`.

- [ ] **Step 1: Failing tests**: `callback watch is 48 clock hours across DST`; pgTAP `OB013`, `OB016`, `OB019` for an unbooked **and** a booked Florida prospect while off, and allowed after the setting turns on with a document; a test call writes `business_audit_tests` with recording off; a "Do not call" outcome writes a phone block through `outreach_block_write`.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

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


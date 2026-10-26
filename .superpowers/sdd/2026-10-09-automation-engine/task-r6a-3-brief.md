### Task R6a-3: Audit light mode and contract v2 (LANE 2; M; Ruling EN414; EN428 C2, C22)

**Why.** Light audits must reach the automatic tiers without a person's review, while proposals and reports keep reading only reviewed audits; the worker and the engine must call the audit as the service role.

**Builds on.** `business_audit_start` (newest body `20261024153716_business_audit_usage.sql`), `business_audit_claim`, `business_audit_findings_for_company` (`20261024225552`), `src/lib/business-audit/server.ts` `runAuditWorker`, `checks.ts`. Re-check newest bodies at dispatch.

**Do.** The spec's EN414 points 1–8: `business_audits.mode` (`full` default, `light`); light runs exactly `speed`, `search`, `booking`, `tools`, `offers`, `basics`, `industry`, creates no person tasks and ends `auto_done`; findings gain `origin` (`automatic` | `person`); contract v2; `AUDIT_LIGHT_MONTHLY_CAP = 1000` (`BA008`, "This month's light check limit is reached."); BA002 and BA004 apply; a light audit cannot be reviewed, frozen or printed. **Service-role access (EN428 C2):** one private implementation each, `private.business_audit_start_impl(...)` and `private.business_audit_findings_v2(p_client_id, p_company_id)`; the people's functions become thin wrappers after `require_client_access`; service-role entry points `public.business_audit_light_start(p_client_id, p_company_id, p_url, p_pack_key)` and `public.business_audit_findings_v2_for_worker(p_client_id, p_company_id)` are revoked from `authenticated`.

**Data.** Migration `business_audit_light` re-creating the functions from their newest bodies, grants restated. R6a-1 already added `unique (client_id, id)` on `business_audit_findings`; do not add it again.

**Rules.** v1 callers (`for-proposal.ts`, the report) must not change behaviour: their tests stay green unmodified. The print route refuses a light audit (404).

**Tests.** pgTAP; integration; the existing proposal and report tests.

**Gate.** Standard gate; e2e: `business-audits.spec.ts`, `proposals.spec.ts`.

**Report.** `task-r6a-3-report.md`.

**Files:**
- Modify: `src/lib/business-audit/{server,checks,load}.ts`, the audit print route, `src/lib/actions/common.ts` (BA008), `tests/unit/admin-client-guard.test.ts`
- Create: `supabase/migrations/<ts>_business_audit_light.sql`
- Test: `supabase/tests/business_audit_light.test.sql`, `tests/integration/audit-worker.test.ts` (extend)

**Interfaces:**
- Produces: `startLightAudit(db: ScopedDb, input: {companyId: number; url: string; packKey: string}): Promise<number>` (audit id; calls `business_audit_light_start`); `findingsV2(db: ScopedDb, companyId: number): Promise<ContractFindingV2[]>` with `ContractFindingV2 = ContractFinding & {mode: 'full'|'light'; origin: 'automatic'|'person'; status: string}`; `startFullAuditForReply(db: ScopedDb, companyId: number, ownerUserId: string): Promise<number>` (used by R6d-2).

- [ ] **Step 1: Failing pgTAP**: a light audit ends `auto_done`; `business_audit_review` refuses it; v1 returns nothing for a company with only a light audit; v2 returns its findings with `origin = 'automatic'`; a newer reviewed audit hides the light one in v2; the 1,001st light audit in a month raises `BA008`; a light audit creates no `tasks` rows; `business_audit_findings_v2_for_worker` is refused to `authenticated` and works for the service role.
- [ ] **Step 2:** Run `npm run test:db -- supabase/tests/business_audit_light.test.sql`. Expected: FAIL.
- [ ] **Step 3:** Write the migration and the worker change.
- [ ] **Step 4: Failing integration**: a light audit against the site mock ends `auto_done` with **exactly** the 7 checks done and none of `answers`, `response`, `reviews`, `ads`, `social`, `profile`, `competitors`; the print route answers 404 for it.
- [ ] **Step 5:** Implement; run `test:db`, `test:int -- audit-worker` and the existing proposal tests. Expected: PASS, proposal tests unchanged.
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
- **Error codes** `OB001`–`OB020` in `CODE_MESSAGES` (`src/lib/actions/common.ts`), plain words; **OB006–OB009 reserved** (a comment in `CODE_MESSAGES`, EN428 C30); `BA008` (light-check limit). Each task adds its own.
- **Money is integer cents everywhere**, including the person-time rate (`rate_cents_per_hour`, default 2500) (EN428 C21).
- **House rules:** migrations only via `npx supabase migration new <name> </dev/null`, never edited after push; definers `set search_path = ''`, `require_client_access` first for people's functions, revoked from `public, anon`, grants restated; service-role entry points revoked from `authenticated`; composite `(client_id, id)` keys; an index per foreign key; clients in Deleted skipped by service-role claims (EN100); service-role code only through `scopedDb` and pinned in `tests/unit/admin-client-guard.test.ts`; outside services only through `testBase()` overrides with a mock in `tests/integration/mocks/`; TDD (each test seen failing first, or say why); Verify-first for any outside fact, URL recorded in the report; never `git add -A`; never stage `.superpowers/` or `client-audits/`; never read `.env.local` or `.demo/login.md`.
- **Newest-body pins (EN428 C24):** every task that re-creates a function greps `supabase/migrations/` for its newest body **at dispatch**, re-creates from that, and records the file in its report; the pins in this plan were true on 2026-10-25 and may move while lane 1 works on R5b-4 and R5c.
- **Standard gate** (every task, each once, unless the task says otherwise): `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`; `npm run test:db`; `npm test`; `npm run test:int` (verbose to a file); `npm run typecheck`; `npm run lint`; `npm run build`; `npm run gen:types` (no diff after commit); the task's e2e specs under the lock; `npm run demo:reset`.
- **Report:** `LEDGER\task-<id>-report.md` (LEDGER = `.superpowers/sdd/2026-10-09-automation-engine/`): commits, counts per suite, failing-first evidence, Verify-first URLs, newest-body pins used, what still needs a real account.


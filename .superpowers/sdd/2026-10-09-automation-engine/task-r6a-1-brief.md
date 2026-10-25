### Task R6a-1: Outreach data, access and the single block writer (LANE 2; M; spec "Data", "RLS", EN416, EN419; EN428 C1, C7, C9, C12, C29, C30)

**Why.** Every later task reads and writes runs, leads, facts, signals, the seen ledger, the two platform tables and the blocks; RLS, the own-account rules and one block writer must exist first.

**Builds on.** Team and roles (`private.accessible_client_ids()`, `admin_client_ids()`, `require_client_access`, `require_client_admin`), `private.client_setup(id)->>'internal'`, `private.email_hash`, `private.phone_hash`, `messaging_settings` and its column grants (`20261011050735_send_gate.sql`). Re-check newest bodies at dispatch.

**Do.**
1. Tables (spec "Data"): `outbound_runs`, `outbound_leads`, `lead_facts`, `lead_signals`, `outbound_seen` (with `reason`), `private.place_records`, `private.licence_records`, `private.outreach_blocks` (kinds `email`, `domain`, `phone`; scopes `client`, `platform`).
2. `private.platform_settings.own_agency_id`: `place_records` access checks Trifecta's own account, not any internal ai-agency account (`OB018`).
3. `messaging_settings.state_settings jsonb` (`{texas_prospecting: false, florida_sales_calls: false}` plus document references) with **no authenticated column grant**; written only by `state_setting_save` (owners, document attached). R6a-1 does not touch `holds` (EN428 C7).
4. `private.email_canonical(text)`, `private.free_mail_domains()`, and `private.outreach_block_write(p_scope text, p_client_id bigint, p_kind text, p_value text, p_source text)`: canonical form inside; a free-mail or ISP domain becomes an address block; every writer (people's `outbound_block_add`, erasure, later the unsubscribe, reply, complaint and do-not-call paths) calls it (EN428 C29).
5. People's functions: `outbound_run_save`, `outbound_run_move` (the five states and who may move them; Start calls `private.outbound_start_problems`, created here returning `'{}'`, ownership passes to lane 1 at R6c-3), `outbound_lead_decide` (keep; keep with a person-sourced licence fact; skip with one of six reasons into `outbound_seen`), `outbound_lead_erase` (deletes the lead's data and **writes a platform address block**), `outbound_block_add`, `state_setting_save`.
6. `private.outreach_blocked(p_client bigint, p_email text, p_domain text, p_phone text) returns text` (null or the block's source).
7. Codes: `OB001`; `OB002`–`OB005` (run moves); `OB017`; `OB018`; a comment reserving `OB006`–`OB009`.

**Data.** One migration `outbound_core`. RLS: read via `accessible_client_ids()`; writes only through definers; owners and admins run, move, erase and save state settings; assigned staff decide leads. `place_records`, `licence_records`, `outreach_blocks` have no API grants. Blocks are never deleted.

**Rules.** The free-mail list and the canonical form have one SQL source each, parity-tested with the TS copies through `tests/fixtures/outreach/free-mail.json` and `tests/fixtures/outreach/addresses.json`.

**Tests.** pgTAP for RLS, the move matrix, the block writer and refusals; unit for free-mail parity and the actions.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6a-1-report.md`.

**Files:**
- Create: `supabase/migrations/<ts>_outbound_core.sql`, `src/lib/outreach/types.ts`, `src/lib/actions/outreach.ts`, `src/lib/outreach/free-mail.ts`, `tests/fixtures/outreach/{free-mail,addresses}.json`
- Modify: `src/lib/actions/common.ts`, `supabase/tests/{rls,schema,access}.test.sql`
- Test: `supabase/tests/outbound_core.test.sql`, `tests/unit/outreach/free-mail.test.ts`, `tests/unit/outreach/parity.test.ts`, `tests/unit/actions/outreach.test.ts`

**Interfaces:**
- Produces: the tables and columns above; `RunStatus = 'draft'|'review'|'running'|'paused'|'done'`; `LeadState`; `SkipReason = 'not_our_kind'|'wrong_or_leadgen_site'|'address_looks_wrong'|'weak_finding'|'already_talking'|'other'`; `private.outreach_blocked(...)`; `private.outreach_block_write(...)`; `private.email_canonical(text) returns text`; `private.free_mail_domains() returns text[]`; `private.outbound_start_problems(bigint, bigint) returns text[]` (empty); `FREE_MAIL_DOMAINS: readonly string[]`, `isFreeMail(domain: string): boolean`; server actions `saveRun`, `moveRun`, `decideLead`, `eraseLead`, `addBlock`, `saveStateSetting` returning `ActionResult`.

- [ ] **Step 1: Write the failing pgTAP tests** in `outbound_core.test.sql`:
```sql
select throws_ok($$ select public.outbound_run_save(<client B id>, '{"kind":"prospecting"}'::jsonb) $$, 'OB001');
select is(private.outreach_blocked(<own>, 'Joe@Example.COM.', null, null), 'manual', 'outreach_blocked matches any case and a trailing dot');
select is((select kind from private.outreach_blocks where value_sha256 = private.email_hash('joe@gmail.com')), 'email', 'free-mail domain block becomes an address block');
select throws_ok($$ select public.outbound_run_move(<own>, <run in texas>, 'running') $$, 'OB017');
select throws_ok($$ select public.place_records_for_area(<other agency own account>, 'tampa-bay') $$, 'OB018');
select is((select count(*) from private.outreach_blocks where scope = 'platform' and source = 'erasure'), 1::bigint, 'erasure writes a platform address block');
select is(private.outbound_start_problems(<own>, <run>), '{}'::text[], 'start problems empty until lane 1 fills it');
select throws_ok($$ update public.messaging_settings set state_settings = '{"texas_prospecting":true}' where client_id = <own> $$, '42501');
```
plus RLS for clients A, B, C and staff assigned and unassigned, the move matrix (staff cannot Start), skip writes `outbound_seen` with its reason, blocks survive erasure and client purge, and `private.free_mail_domains()` equals the literal list from `free-mail.json`.
- [ ] **Step 2:** `npm run test:db -- supabase/tests/outbound_core.test.sql`. Expected: FAIL (functions missing).
- [ ] **Step 3:** Write the migration (tables, RLS, definers, grants, codes).
- [ ] **Step 4:** Unit tests: `isFreeMail('GMAIL.com.') === true`; `isFreeMail('acme-plumbing.com') === false`; `parity.test.ts` asserts `FREE_MAIL_DOMAINS` equals `free-mail.json` and that the pgTAP file's literal list equals it too. Implement `free-mail.ts`.
- [ ] **Step 5:** Server actions with zod schemas and `dbFailure` mapping; a unit test per refusal code's message.
- [ ] **Step 6:** Run `npm run test:db` and `npm test -- outreach actions/outreach`. Expected: PASS.
- [ ] **Step 7:** `npm run gen:types`; commit the migration, types, actions, fixtures and tests.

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


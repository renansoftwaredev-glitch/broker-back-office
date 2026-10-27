# R6 Lead Engine (ROADMAP 2e) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Trifecta's lead engine: every weekday it finds licensed local businesses from open place data, checks their sites, finds a published address, qualifies them on evidence, writes a fact-bound first email, and queues finished leads for a person to approve; approved emails send one at a time from a separate outreach Workspace through the one gate, replies are read and answered by a person, booked calls become proposals, and win-back does the same for clients' consented customers.

**Architecture:**
- **Finding** is a daily job on a worker route (`/api/outreach-worker`, the `call_sync_worker` pattern) that dispatches over a job registry. It reads two platform tables imported on a schedule: `private.place_records` (Overture Places, discovery) and `private.licence_records` (Florida and Texas licence files, confirm-only). Each candidate passes a free pre-screen, a site-ownership check, a light audit (EN414's light mode, contract v2) and an address finder before it becomes a lead.
- **Writing** is structured: the model returns sentences bound to fact ids or to code-owned phrases; a pure-TS Rules check and a two-pass model Fact check refuse anything unsupported; a person approves in a structured editor; a check counts as passed in SQL only when both checks pass, and the database requires a passed check's content hash before a send.
- **Sending** reuses the engine: purpose `outreach` in `private.send_gate` and `message_begin`, per-mailbox Gmail tokens from an Internal Google app in a separate Workspace, caps under an advisory lock, a deliverability self-pause table and two pilot gates. Replies arrive through the same mailboxes' Gmail history.

**Tech Stack:** Next.js 16.4.2 App Router, React 19.3.0, TypeScript 5.9.3 strict, Tailwind 4.3.3, zod 4.6.7, Supabase Postgres with RLS, pg_cron and pg_net, Vitest 5.0.3 (`npm test`, `npm run test:int`), Playwright 1.64.0 with `@axe-core/playwright` 4.13.0, pgTAP (`npm run test:db`), parse5 8.0.1 (already installed), `@anthropic-ai/sdk` 0.129.0 (already installed). One possible new dependency, `@duckdb/node-api`, only after Task R6a-0's spike and a controller ruling. No Excel reader (California is deferred, EN428 C19).

**Spec:** `.superpowers/sdd/2026-10-09-automation-engine/r6-lead-engine-spec.md` (Approved 2026-10-25, revision 8, Ruling EN426; values changed by Ruling EN428 are marked in place). It is the authority; where this plan is silent, the spec decides. Read with it: `r6-feasibility-sample.md` (measured values), `r6-plan-preflight.md` (the conflicts EN428 resolved; table at the end of this plan), `design/mocks/r6/` (8 screens; the spec's "Screen decisions (revision 5)" say where a mock is stale), `docs/superpowers/specs/2026-10-10-audit-tool-design.md` (the audit the finder reuses). `AGENTS.md` applies: this Next.js differs from training data; read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md`, `.../02-route-segment-config/maxDuration.md` and `.../04-functions/after.md` before writing a route.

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

## Review Focus

The five inputs most likely to bite a person that no spec rule spells out, each pinned to a test in its owning task:

1. **Malformed open data** (no website, a website with a path or query, a non-US phone, a closed place, the same Overture id in two releases): parsing skips each with a reason (R6a-2 `overtureRowToPlace skips malformed rows with reasons`), and the pipeline never throws on a stored row with missing fields (R6a-5 `findDay survives rows with missing fields`) (EN428 C22).
2. **A site that redirects to another registrable domain** (lead-gen, parked or brand redirect) or answers non-HTML: never treated as the business's own site. Test: R6a-4 `a redirect to another domain is not the business's site`.
3. **Address forms** (upper case, a trailing dot, `+tags`, an IDN domain): blocks, dedupe and hashes use one canonical form. Tests: R6a-1 pgTAP `outreach_blocked matches any case and a trailing dot`; R6a-4 `normaliseAddress canonical forms`; the shared parity fixture.
4. **Time** (DST and weekends): the 48 clock-hour call-back watch and gate 2's per-lead maturity are correct across a DST change. Tests: R6a-6 `callback watch is 48 clock hours across DST`; R6c-4 `leadMaturesAt counts business days from the last step across DST`.
5. **Two workers on one run at once** (cron plus a kick): no lead, light audit or paid lookup is created twice. Test: R6a-5 integration `two concurrent findDay calls create each lead once`.

## Task map, order and lanes

Plan ids follow the spec's task table, with the spec's R6a-4 split in two (site and address finder; daily pipeline), and win-back and paid data as their own tasks.

| # | Task | Size | Lane | Needs | Owner step before go-live (spec "Renan first") | Buildable and testable now against mocks |
|---|---|---|---|---|---|---|
| 1 | R6a-0 Verify first and the Overture spike (local) | S | 2 | — | none; a Vercel test deploy only with Renan's yes | yes (public data, local) |
| 2 | R6a-1 Outreach data, access and the single block writer | M | 2 | R6a-0 | none | yes |
| 3 | R6a-2 Import runner, job registry and licence files | L | 2 | R6a-1 | #10 only if the runner is B (GitHub secret) | yes (fixtures) |
| 4 | R6a-3 Audit light mode and contract v2 (EN414) | M | 2 | R6a-1 | none | yes |
| 5 | R6a-4 Site and address finder | M | 2 | R6a-1 | none | yes (site mock) |
| 6 | R6b-1 Writing core | M | 2 | R6a-1, R6a-3, R6a-4 | none ("Trifecta" decided) | yes |
| 7 | R6a-5 Daily finding pipeline | L | 2 | R6a-2, R6a-3, R6a-4 | none | yes |
| 8 | R6a-8 Win-back audiences and preview | S | 2 | R6a-1 | none | yes |
| 9 | R6a-9 Paid contact data (EN415) | M | 2 | R6a-5 | #11 provider account (live only) | yes (provider mock) |
| 10 | **R6b-2 Engine hooks for outreach** (H3, H5, H10, H17) | M | 1 | R6b-1 | none | yes (Anthropic mock) |
| 11 | R6a-6 Dialer test calls, phone blocks, registry, state call settings | M | 1 | R6a-1 | #6 SAN, #8 voice number, #12–#13 state documents (live only) | yes (Twilio mock) |
| 12 | R6c-1 Outreach purpose and the send record | S | 1 | R6b-1 | none | yes |
| 13 | R6c-2 Outreach mailboxes, the Internal app, Settings → Sending page | M | 1 | R6c-1 | #1 Workspace, #2 Internal app (live only) | yes (Gmail mock) |
| 14 | **R6c-3 The gate's outreach branch** (H7, H12), footer, unsubscribe, Send | M | 1 | R6c-1, R6c-2, R6a-1 | #4 postal address, #5 link alias (live only) | yes |
| 15 | R6c-4 Deliverability, gates and Sending today | M | 1 | R6c-2, R6c-3 | #3 seeds, #7 Postmaster (live only) | yes |
| 16 | R6a-7 Prospecting screens and the first-email wiring | M | 2 | R6a-5, R6a-9, R6b-2 (H3, H5), R6a-6 | none | yes |
| 17 | R6b-3 Fact check and the eval | S | 2 | R6b-2 (H5) | none (the live eval uses the existing Anthropic key) | yes (mock); the live eval needs the key |
| 18 | R6b-4 Review and writing screens, Start win-back | M | 2 | R6b-1, R6b-2 (H5, H17), R6b-3, R6a-8, R6c-2 | none | yes |
| 19 | R6d-1 Reply reading, labels and Replies | M | 1 | R6c-2 | #2 Internal app (live only) | yes (Gmail history mock) |
| 20 | R6d-2 The "yes" flow: answer, deal, booking, proposal | M | 1 | R6d-1, R6b-1, R6b-3 | #9 discovery calendar with a meeting link | yes |
| 21 | R6d-3 Resend inbound for win-back | M | 1 | R6c-1 | a client's own MX record (client owner) | yes (Resend mock) |
| 22 | R6e-1 Results, costs, budgets, HQ, Health, grading, demo | M | either | R6c-4, R6d-1, R6c-3 (H7) | none | yes |

**Lane 1 hooks that lane 2 waits on** (EN428 C3, C5, C7, C17):
- **H3** `draftOutreachForLead(db, leadId, step)` (R6b-2): drafts and checks a lead's first email; R6a-7 wires `findDay` step 10 to it.
- **H5** the checks seam (R6b-1 creates `src/lib/outreach/checks-pipeline.ts`, lane 2; R6b-2 calls it from `src/lib/automation/step.ts`) and the people's definers `outreach_draft_revise(p_client_id bigint, p_check_id bigint, p_structure jsonb)` and `outreach_draft_approve(p_client_id bigint, p_check_id bigint)` (R6b-2): R6b-3 fills the Fact check inside the seam; R6a-7 and R6b-4 approve and edit through the definers.
- **H7** `messaging_settings.outreach_stopped` (R6c-3), written only by `outreach_stop_set(p_client_id bigint, p_stopped boolean)`: Settings → Sending (lane 1) and R6e-1's HQ tile read it. R6a-1 does not touch `holds`.
- **H10** the `business_days` wait kind and the business-day helpers (R6b-2).
- **H12** `private.outbound_start_problems(p_client_id bigint, p_run_id bigint) returns text[]`: created empty by R6a-1 and called by `outbound_run_move`; **owned by lane 1 from R6c-3**, which re-creates it (postal address, valid sequence, clean `company_name`), and R6c-4 re-creates it again (a readable mailbox with a passed seed test). Lane 2 never edits it after R6a-1 (EN428 C12).
- **H17** `startWinback(db, clientId, filter, templateKey)` and the action `startWinbackAction` (R6b-2): R6b-4 adds the Start button to R6a-8's screen.

**Job registry** (`src/lib/outreach/jobs/index.ts`, created by R6a-2, append-only; each job its own file owned by its task; EN428 C13):

| Job | File | Owner task | When |
|---|---|---|---|
| `import` | `jobs/import.ts` | R6a-2 | Overture monthly; licence files weekly |
| `find` | `jobs/find.ts` | R6a-5 | 05:00 in each run's zone, and a kick after Start |
| `expire` | `jobs/expire.ts` | R6a-5 | daily 03:15 UTC [A] |
| `callback` | `jobs/callback.ts` | R6a-6 | every 15 minutes [A] |
| `dnc` | `jobs/dnc.ts` | R6a-6 | daily staleness check (31 days), import on upload |
| `release` | `jobs/release.ts` | R6c-3 | at each run's window opening |
| `health` | `jobs/health.ts` | R6c-4 | every 6 hours; writes `cap_today` at the window's start |
| `gates` | `jobs/gates.ts` | R6c-4 | daily |
| `poll` | `jobs/poll.ts` | R6d-1 | every 5 minutes |
| `grading` | `jobs/grading.ts` | R6e-1 | weekly |

**Lane 2 beside the calendars work (lane 1 on R5b-4 and R5c):** tasks 1–9 now; tasks 16–18 once their lane 1 hooks have merged. They create `src/lib/outreach/**`, `src/components/prospecting/**`, `src/app/(app)/clients/[clientId]/prospecting/**`, `src/app/(app)/clients/[clientId]/win-back/**` and `src/app/api/outreach-worker/**`, extend `src/lib/business-audit/**` (lane 2 owns it) and `src/lib/segments/**`, and add their own migrations. None edits lane 1's calendar, booking, appointment, Google Calendar connector, `call_start`, `send_gate`, `message_begin`, `messages`, `src/lib/ai/step.ts` or `src/lib/automation/**` files; importing a lane 1 module read-only is allowed.

**Lane 1 after the calendars work:** tasks 10–15, 19–21. They own `send_gate`, `message_begin`, `messages`, `call_start`, `src/lib/automation/**`, `src/lib/ai/step.ts`, the inbox, the Settings → Sending page, and from R6c-3 `private.outbound_start_problems`. They import lane 2 modules read-only (`words.ts`, `checks-pipeline.ts`, `free-mail.ts`) and add jobs only through the registry.

**Append-only shared files** (both lanes; rebase on origin feat before the gate; keep both sides): `src/lib/actions/common.ts` (`CODE_MESSAGES`), `src/lib/nav.ts`, `src/lib/database.types.ts` (regenerate), `src/lib/connectors/test-override.ts`, `src/lib/outreach/jobs/index.ts`, `tests/unit/admin-client-guard.test.ts`, `supabase/tests/{rls,schema,access}.test.sql`, `docs/go-live.md`, `docs/demo.md`, `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `.env.example`.

**Dependency order:**

```
LANE 2                                              LANE 1 (after R5b-4, R5c)
R6a-0 → R6a-1 ─┬→ R6a-2 ─┐
               ├→ R6a-3 ─┼→ R6a-5 → R6a-9 ───────┐
               ├→ R6a-4 ─┘                        │
               ├→ R6b-1 (needs R6a-3, R6a-4) ─────┼──────→ R6b-2  [H3, H5, H10, H17]
               ├→ R6a-8 ──────────────────┐       │          │
               │                          │       │          ├──────────→ R6b-3 (L2, needs H5)
               │                          │       │          │
               └──────────────────────────┼───────┼──────→ R6a-6  [call_start p_purpose]
                                          │       │          │
R6a-7 (L2) ⇐ R6a-5, R6a-9, H3, H5, R6a-6  │       │   R6b-1 → R6c-1 → R6c-2 [Settings → Sending page, VoiceSection slot,
R6b-4 (L2) ⇐ R6b-1, H5, H17, R6b-3, R6a-8, R6c-2             │         paused_reason, cap_today]
                                                             ├→ R6c-3 [H7 outreach_stopped, H12 start problems, release job]
                                                             ├→ R6c-4 [health and gates jobs, H12 again]
                                                             ├→ R6d-1 → R6d-2 ⇐ R6b-3
                                                             └→ R6d-3
R6e-1 (either) ⇐ R6c-4, R6d-1, H7
```

---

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

### Task R6a-4: Site and address finder (LANE 2; M; spec pipeline steps 4, 5, 8; feasibility §6; EN428 C9, C16, C26)

**Why.** Finding the business's own site and a published address is the funnel's bottleneck; the sample measured where it goes wrong.

**Builds on.** `src/lib/business-audit/reader.ts` (`createReader`, robots, SSRF guard), `parse.ts` (`parsePage`), `normaliseAuditUrl`; R6a-1 `isFreeMail` (imported, not copied).

**Do.**
1. `readSitePages(url, reader)`: the home page, up to five contact, about, booking or request pages and the first privacy-policy link, as `ParsedPage[]`.
2. `prescreen(url, reader)`: DNS resolves, home page HTTP 200 and HTML, robots allows `TrifectaAuditBot`, not parked or domain-sale (marker list), not a national-brand domain (code list from the sample), and the lead-gen pattern as a flag, not a drop.
3. `confirmOwnSite(pages, record)`: the record's phone (last 10 digits) or a licence number matching `licence_records` appears on the pages; a redirect to another registrable domain fails.
4. `findAddresses(pages)` (pure over pages): `mailto:`, Cloudflare-protected (`/cdn-cgi/l/email-protection`) and visible-text addresses (script and style excluded); `noTransferNotice` (`'email'|'sms_only'|null`; the CCPA link alone is not a notice).
5. `normaliseAddress` (parity with `private.email_canonical` through `addresses.json`) and `hasMx` (DNS only; no SMTP); refused prefixes `noreply`, `no-reply`, `donotreply`, `postmaster`, `abuse`, `mailer-daemon`, disposable domains; role and personal-looking flags; free-mail and sister-domain addresses accepted.
6. `OB_WORDS_FL` and `bannedWordIn` in `words.ts`; a hit on the business name or domain (domain split on punctuation) returns `skip: 'restricted_word'`.
7. **Area names (EN428 C16):** `saveRun` (R6a-1's action) refuses an area name with a banned word for `intro_local` use and offers the county name; a test pins it.
8. **The doubled fetch (EN428 C26):** the finder and the later light audit each read the site through the same reader politeness (≥ 1 s per host); the report records the doubled request count and machine time per site from the integration run; sharing one read is the upgrade path, carried.

**Data.** None (pure plus DNS).

**Rules.** Never retry under another user agent after a 403; a 403 makes the lead phone-only. Every fetch through the reader. DNS through `node:dns/promises` with a 2 s timeout, overridable in tests.

**Tests.** Unit and integration below; one fixture per `OB_WORDS_FL` word.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6a-4-report.md` with the doubled-fetch numbers.

**Files:**
- Create: `src/lib/outreach/site/{read,prescreen,confirm,addresses,notice,mx,leadgen}.ts`, `src/lib/outreach/words.ts`, `tests/fixtures/outreach/sites/*.html`
- Modify: `src/lib/actions/outreach.ts` (area-name check in `saveRun`)
- Test: `tests/unit/outreach/site/*.test.ts`, `tests/unit/outreach/words.test.ts`, `tests/integration/outreach-site.test.ts`

**Interfaces:**
- Consumes: `createReader`, `parsePage`, `ParsedPage`, `isFreeMail`.
- Produces: `readSitePages(url: string, reader: Reader): Promise<ParsedPage[]>`; `prescreen(url: string, reader: Reader): Promise<{ok: true; flagged: 'leadgen'|null} | {ok: false; reason: 'dns'|'http'|'robots'|'parked'|'national_brand'|'not_html'}>`; `confirmOwnSite(pages: ParsedPage[], rec: {phone10?: string; licenceNumbers: string[]; host: string}): boolean`; `findAddresses(pages: ParsedPage[]): {addresses: FoundAddress[]; notice: 'email'|'sms_only'|null}` with `FoundAddress = {address: string; domain: string; freeMail: boolean; role: boolean; personal: boolean; page: string}`; `normaliseAddress(a: string): string | null`; `hasMx(domain: string): Promise<boolean>`; `OB_WORDS_FL: readonly string[]`; `bannedWordIn(text: string): string | null`.

- [ ] **Step 1: Failing unit tests**:
```ts
expect(normaliseAddress('Joe+quotes@Acme-Plumbing.COM.')).toBe('joe+quotes@acme-plumbing.com');   // normaliseAddress canonical forms
expect(noTransferNotice('We will never sell or share your email address')).toBe('email');
expect(noTransferNotice('Mobile opt-in data will not be shared with third parties')).toBe('sms_only');
expect(noTransferNotice('Do Not Sell My Personal Information')).toBeNull();
expect(bannedWordIn('First Profit Plumbing')).toBe('profit');
expect(bannedWordIn('Trifecta')).toBeNull();
expect(findAddresses([pageWithCloudflareEmail]).addresses[0].address).toBe('office@harbor-air.example');
```
plus `addresses.json` parity, and `saveRun` refusing an area named "Profit Park" for `intro_local`.
- [ ] **Step 2:** Run `npm test -- outreach/site outreach/words actions/outreach`. Expected: FAIL.
- [ ] **Step 3:** Implement the modules and the `saveRun` check.
- [ ] **Step 4: Failing integration** (site mock): `a redirect to another domain is not the business's site`; a 403 site returns phone-only; the privacy page is read and its notice refuses; a parked page fails the pre-screen; a lead-gen fixture is flagged, not dropped; request counts recorded.
- [ ] **Step 5:** Run unit and int. Expected: PASS.
- [ ] **Step 6:** Commit.

---

### Task R6b-1: Writing core (LANE 2; M; spec "Structured writing", EN418, EN421, EN424; EN428 C4, C5, C6, C8, C22, C23, C25, C31)

**Why.** Every outreach sentence must be a code-owned phrase or bound to a sourced fact; the database will require a passed check's hash before a send, and a check passes only when both checks pass.

**Builds on.** `claimProblems`, `TOOL_WORDS`, `VENDOR_WORDS` (`src/lib/funding/claims.ts`), `contentCheck`, `fold` (`src/lib/proposals/modules.ts`), R6a-3 `findingsV2`, R6a-4 `OB_WORDS_FL`, `bannedWordIn`.

**Do.**
1. `company-facts.ts`: the code-owned list with `company_name` = "Trifecta" (source "Renan's decision of 2026-10-25", confirmer "Renan"), `serves_trade_area:{trade}:{area}` and `offers:{capability}` entries (empty until confirmed); `loadCompanyFacts(now, facts = COMPANY_FACTS)` drops expired facts and throws `OB020` on a `company_name` with a banned word.
2. `phrases.ts`: the spec's texts (`intro`, `intro_local`, `greet_team`, `greet_name`, `ask_send` with `{n}`, `close_reply`, `followup`, `followup_colleague`, the four offers) with their required facts; **no `greet_plain`** (EN428 C25); `phraseAvailable(id, facts, sheet)`.
3. `fact-sheet.ts`: `buildFactSheet(db, leadId, companyFacts)` from lead facts, contract v2 findings (sentence, `need`, date, source) and company facts; never a Google value.
4. `structure.ts`: the zod schema of the model's output (`subject`, `sentences` of `{phrase, slots}` or `{text, facts}`; at most 5 fact sentences, 120 words, subject ≤ 60 characters); `renderDraft`; `canonicalText` and `contentSha256` (NFC, trimmed, whitespace collapsed, footer excluded).
5. `rules-check.ts`: every refusal in the spec's code check list, the company-subject rule exactly as written (EN421, with masks), the number, date and name rule with the allowlist, the `claimProblems` subset, `TOOL_WORDS` and `VENDOR_WORDS`, `OB_WORDS_FL` (purpose outreach), first-message rules, offer-without-finding. `CheckCtx.kind: 'draft'|'answer'`: in answers an unbound sentence passes when it holds no unlisted number, date or name and is not company-subject (EN428 C31).
6. `checks-pipeline.ts` (the H5 seam, lane 2): `runChecks(input)` runs the Rules check and returns `fact: 'pending'`; R6b-3 fills the Fact check here; R6b-2 calls it from the engine.
7. Table `outreach_checks` (spec Data, EN428): revisions with `superseded_by`; partial unique keys (enrollment, node, visit, revision), (lead, step, revision) for first emails, (reply message, revision) for answers; `kind`; `company_name` used; `rules_result`, `fact_result`; **`passed` generated as `rules_result = 'passed' and fact_result = 'supported'`** (a null Fact check is never passed); `private.ob_words()` parity-tested with `OB_WORDS_FL`; `outreach_check_save` (service role).
8. A stub `src/components/prospecting/voice-section.tsx` exporting `VoiceSection` (renders nothing) for lane 1's Settings → Sending page slot (EN428 C23); R6b-4 fills it.
9. `tests/fixtures/outreach/adversarial.json`: code-layer classes with at least 10 variants each, every EN421 edge case, the EN424 loader cases, 40 clean drafts, and the answer fixture "Thanks for getting back to me." (passes).

**Data.** Migration `outreach_checks`.

**Rules.** Pure TS except the table and `private.ob_words()`. No model call in this task.

**Tests.** Unit, fixtures, parity and pgTAP below; manual mutants on `rulesCheck`.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6b-1-report.md` with fixture counts per class and the mutants killed.

**Files:**
- Create: `src/lib/outreach/{company-facts,phrases,fact-sheet,structure,rules-check,checks-pipeline}.ts`, `src/components/prospecting/voice-section.tsx`, `supabase/migrations/<ts>_outreach_checks.sql`, `tests/fixtures/outreach/adversarial.json`
- Test: `tests/unit/outreach/{company-facts,phrases,structure,rules-check,adversarial,checks-pipeline}.test.ts`, `tests/unit/outreach/parity.test.ts` (extend: `OB_WORDS_FL` against `private.ob_words()`'s literal), `supabase/tests/outreach_checks.test.sql`

**Interfaces:**
- Consumes: `OB_WORDS_FL`, `bannedWordIn` (R6a-4); `findingsV2` (R6a-3).
- Produces: `CompanyFact = {id: string; value: string; source: string; confirmedBy: string; confirmedOn: string; expiresOn: string|null}`; `loadCompanyFacts(now: Date, facts?: CompanyFact[]): CompanyFact[]`; `PhraseId`; `phraseAvailable(id: PhraseId, facts: CompanyFact[], sheet: FactSheet): boolean`; `buildFactSheet(db: ScopedDb, leadId: number, companyFacts: CompanyFact[]): Promise<FactSheet>`; `draftStructureSchema`, `DraftStructure`; `renderDraft(s: DraftStructure, sheet: FactSheet, ctx: RenderCtx): RenderedDraft`; `canonicalText(r: RenderedDraft): string`; `contentSha256(r: RenderedDraft): string`; `rulesCheck(s: DraftStructure, r: RenderedDraft, sheet: FactSheet, ctx: CheckCtx): RuleProblem[]` with `CheckCtx = {kind: 'draft'|'answer'; step: number; earlierStepSent: boolean; masks: string[]}`; `isCompanySubject(sentence: string, masks: string[]): boolean`; `runChecks(input: {structure: DraftStructure; sheet: FactSheet; ctx: CheckCtx}): Promise<{rendered: RenderedDraft; rules: RuleProblem[]; fact: 'pending'|'supported'|'unsupported'|'unavailable'; factReasons: string[]}>`; table `outreach_checks`; `VoiceSection`.

- [ ] **Step 1: Failing unit tests**:
```ts
expect(() => loadCompanyFacts(now, [{ id: 'company_name', value: 'Trifecta Credit Solutions', source: 's', confirmedBy: 'r', confirmedOn: '2026-10-25', expiresOn: null }])).toThrow('OB020');
expect(loadCompanyFacts(now).find(f => f.id === 'company_name')?.value).toBe('Trifecta');
expect(isCompanySubject('Several Tampa contractors already rely on this system.', [])).toBe(false);
expect(isCompanySubject('the tool we set up', [])).toBe(true);
expect(isCompanySubject('We Fix It Plumbing answered.', ['We Fix It Plumbing'])).toBe(false);
expect(phraseAvailable('intro_local', factsWithout('serves_trade_area:hvac:tampa-bay'), sheet)).toBe(false);
expect(rulesCheck(...answerWith('We cut missed calls 40% for a Tampa HVAC company.'), { kind: 'answer', ... })).toContainEqual(expect.objectContaining({ code: 'COMPANY_CLAIM' }));
expect(rulesCheck(...answerWith('Thanks for getting back to me.'), { kind: 'answer', ... })).toEqual([]);
expect(rulesCheck(...draftWith('Thanks for getting back to me.'), { kind: 'draft', ... })).toContainEqual(expect.objectContaining({ code: 'UNBOUND' }));
expect(contentSha256(withFooterA)).toBe(contentSha256(withFooterB));   // footer excluded
expect((await runChecks(validInput)).fact).toBe('pending');
```
and the `adversarial.test.ts` runner: every code-layer case refused, every clean draft passes.
- [ ] **Step 2:** Run `npm test -- outreach`. Expected: FAIL.
- [ ] **Step 3:** Implement the modules, the stub component and the fixtures.
- [ ] **Step 4: Failing pgTAP** `outreach_checks.test.sql`: `passed` is false when `fact_result` is null; true only for `('passed','supported')`; a second revision of the same (enrollment, node, visit) is accepted and supersedes the first; RLS; service-role writes only; `private.ob_words()` equals the literal list.
- [ ] **Step 5:** Run unit and `test:db`. Expected: PASS. Manual mutants on `rulesCheck` (flip the company-subject test, drop a word from `OB_WORDS_FL`): each must fail a fixture; record in the report.
- [ ] **Step 6:** Commit.

---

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

### Task R6a-8: Win-back audiences and preview (LANE 2; S; spec "Win-back audiences", Q9 decided yes; EN428 C15, C17)

**Why.** Clients email their own past customers who gave marketing consent; the rest become a call list.

**Builds on.** `contacts_in_segment(p_client_id, p_filter, p_contact_id)` (newest `20261015075808_lead_scoring.sql`; re-check at dispatch), `src/lib/segments/schema.ts`, consents.

**Do.** Derived fields `last_visit_at`, `last_won_at`, `open_deal_age_days`, `last_inbound_at` in the grammar and SQL; the four presets; `winbackPreview(clientId, filter)` returning `{match, emailable, callList}` (emailable needs marketing email consent); the Win-back setup screen in client accounts (menu "Win-back", campaigns module), drawn first as the spec's undrawn screen: pick a preset, see the split ("312 match. 87 can be emailed. 225 have no email permission (call list)."). **The Start button is added by R6b-4 once R6b-2's `startWinback` (H17) exists** (EN428 C17).

**Data.** Migration `winback_segments` re-creating `contacts_in_segment` from its newest body, grants restated.

**Rules.** Win-back is not a prospecting run: no Texas or Florida settings, and **`OB_WORDS_FL` does not apply** (purpose `outreach` only); win-back drafts keep the existing marketing checks with the pack's context (EN428 C15).

**Tests.** pgTAP, unit and e2e below.

**Gate.** Standard gate; e2e: `winback.spec.ts`, `workflows.spec.ts` (segments in triggers unchanged).

**Report.** `task-r6a-8-report.md`.

**Files:**
- Modify: `src/lib/segments/schema.ts`, `src/lib/nav.ts`
- Create: `src/lib/outreach/winback.ts`, `src/app/(app)/clients/[clientId]/win-back/page.tsx`, `supabase/migrations/<ts>_winback_segments.sql`, `tests/e2e/winback.spec.ts`
- Test: `tests/unit/segments/schema.test.ts` (extend), `supabase/tests/winback_segments.test.sql`

**Interfaces:**
- Produces: `WINBACK_PRESETS`; `winbackPreview(supabase, clientId: number, filter: SegmentFilter): Promise<{match: number; emailable: number; callList: number}>`.

- [ ] **Step 1: Failing pgTAP**: a contact with a completed appointment 19 months ago matches "No visit in 18 months"; one without marketing consent counts in `callList`; RLS holds.
- [ ] **Step 2:** Run. FAIL. Implement the migration and schema. Run. PASS.
- [ ] **Step 3:** Unit test the presets parse.
- [ ] **Step 4: Failing e2e** `winback.spec.ts`: a client owner picks "No visit in 18 months" and sees the three counts; staff of another client get 404; axe at 1440 and 390. Build the screen. Run under the lock. PASS.
- [ ] **Step 5:** Commit.

---

### Task R6a-9: Paid contact data (LANE 2; M; Ruling EN415; EN428 C18)

**Why.** Free sources first; paid data is an option the owner turns on per run, with a monthly budget that refuses rather than overruns.

**Builds on.** R6a-5 (`yield_gate`, qualified leads without an address), Vault, the cost-counter pattern (`business_audit_usage`).

**Do.**
1. `PaidProvider` interface and an Apollo-shaped adapter behind `testBase('PAID_DATA_BASE_URL')`.
2. **Its own table, not `connections`** (EN428 C18): `paid_providers` (client, provider, Vault secret `paid_<client>_<provider>`, status, connected_by/at); people's definers `paid_provider_connect(p_client_id, p_provider, p_secret_ref)`, `paid_data_enable(p_client_id, p_run_id, p_budget_cents)` and `paid_data_disable(p_client_id, p_run_id)`; actions `connectPaidProvider`, `enablePaidData`, `disablePaidData`.
3. `outbound_runs.paid_enabled`, `paid_monthly_budget_cents` (required to enable, `OB014`), `paid_provider`; the account cap `messaging_settings.paid_monthly_cap_cents` with no authenticated column grant (set through `paid_cap_save`, owners).
4. `paid_data_usage` table; `paid_lookup_take(p_run, p_company, p_kind, p_price_cents)` takes budget under a lock and refuses (`OB012`) when either limit would be crossed; unique key (run, company, kind).
5. Lookups only for qualified leads with a confirmed own site and no usable address, and for new candidates when the coverage plan is exhausted; results still pass MX, blocks, the notice rule and the Rules check; `address_source = 'paid'`.
6. `estimatePaidCost(run)`; the preview never runs a paid lookup.

**Data.** Migration `paid_data`.

**Rules.** Never automatic: the yield gate only shows the notice. Never exported, resold or used with LinkedIn; prospecting runs only.

**Tests.** pgTAP, unit and integration below.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6a-9-report.md`.

**Files:**
- Create: `src/lib/outreach/paid/{provider,apollo,budget}.ts`, `src/lib/actions/paid-data.ts`, `supabase/migrations/<ts>_paid_data.sql`, `tests/integration/mocks/paid-data.ts`
- Modify: `src/lib/outreach/pipeline.ts`, `src/lib/connectors/test-override.ts`, `src/lib/actions/common.ts`
- Test: `tests/unit/outreach/paid.test.ts`, `tests/integration/outreach-paid.test.ts`, `supabase/tests/paid_data.test.sql`

**Interfaces:**
- Consumes: `findDay` (R6a-5).
- Produces: `PaidProvider = {lookup(domain: string): Promise<{email: string; firstName?: string} | null>; priceCents: number}`; `paid_lookup_take(...) returns boolean`; `estimatePaidCost(run): {lookups: number; cents: number}`; actions `connectPaidProvider`, `enablePaidData`, `disablePaidData`.

- [ ] **Step 1: Failing pgTAP**: enabling without a budget refuses `OB014` ("Paid contact data needs a monthly budget first."); a lookup over the run budget refuses `OB012`; the same (run, company, kind) never charges twice; the account cap binds across two runs; `paid_monthly_cap_cents` cannot be updated directly by `authenticated`.
- [ ] **Step 2: Failing integration**: with paid off, a tripped gate shows the notice and makes no provider call; with paid on, only address-less qualified leads are looked up; a paid address on a site with a no-transfer notice is refused.
- [ ] **Step 3:** Implement. Run unit, int, `test:db`. PASS. Commit.

---

### Task R6b-2: Engine hooks for outreach (LANE 1; M; spec R6b "Sequences"; EN428 C3, C5, C9, C10, C11, C17)

**Why.** Lane 2's screens and checks need engine seams that only lane 1 may write: first-email drafting (H3), the checks seam and draft definers (H5), business-day waits (H10) and starting win-back (H17).

**Builds on.** `ai_draft` (catalog.ts:518), `approval`, `runAiStep` and `AI_MODELS` (`src/lib/ai/step.ts`), the wait kinds (`src/lib/automation/definition.ts:141–155`) and `engine_next_fire` (newest body; re-check at dispatch), workflow templates, `src/lib/conversations/hours.ts`; R6b-1 `runChecks`, `buildFactSheet`, `draftStructureSchema`, `outreach_checks`.

**Do.**
1. `AiKind` gains `outreach_draft` (`claude-sonnet-5-5`, tool-call output validated by `draftStructureSchema`, **at most 2 attempts**: one retry after a Rules-check refusal or bad tool output, each logged; EN428 C11) and `fact_check` (`claude-haiku-5-5`).
2. **H3** `draftOutreachForLead(db, leadId, step)`: builds the fact sheet, calls `outreach_draft`, runs `runChecks`, saves an `outreach_checks` row (lead, step, revision).
3. `ai_draft` param `mode: 'reply'|'outreach'`; in outreach mode it uses the same path for steps 2 and 3; **step 1 of an outreach workflow sends the lead's approved first-email check without re-drafting** (EN428 C3).
4. **H5** people's definers `outreach_draft_revise(p_client_id, p_check_id, p_structure)` (writes a new revision through `runChecks`, superseding the old) and `outreach_draft_approve(p_client_id, p_check_id)` (refuses a check that is not `passed`; records the approver; drives the engine's approval for enrolled drafts).
5. **H10** the `business_days` wait kind in `definition.ts`, the describe text, the publish check and `engine_next_fire` (SQL `private.add_business_days`); TS `src/lib/time/business-days.ts` (`addBusinessDays`, `businessDaysBetween`) built on `hours.ts`; weekends only [A].
6. **H17** `startWinback(db, clientId, filter, templateKey)` copies the "Win-back, 2 emails" template into the client's workflow and enrols the emailable contacts; action `startWinbackAction`.
7. Templates "Prospecting, 3 emails" (step 1 approved first email; waits 3 and 4 business days; `stop_on_reply`) and "Win-back, 2 emails" (5 business days), installed off, linted.

**Data.** Migration `outreach_engine_hooks` (definers, `private.add_business_days`, `engine_next_fire` re-created from its newest body).

**Rules.** Prompts never logged; fail closed without a key; the voice samples shape tone only and never enter the fact sheet.

**Tests.** Unit, pgTAP and integration below.

**Gate.** Standard gate; e2e: `workflows.spec.ts`, `ai-steps.spec.ts`.

**Report.** `task-r6b-2-report.md` (the newest bodies used and the hooks lane 2 can now use).

**Files:**
- Create: `src/lib/automation/outreach-draft.ts`, `src/lib/automation/winback-start.ts`, `src/lib/actions/winback.ts`, `src/lib/time/business-days.ts`, `supabase/migrations/<ts>_outreach_engine_hooks.sql`
- Modify: `src/lib/ai/step.ts`, `src/lib/automation/{catalog,step,definition,describe}.ts`, template sources
- Test: `tests/unit/ai/step.test.ts`, `tests/unit/automation/{catalog,definition}.test.ts`, `tests/unit/time/business-days.test.ts`, `tests/integration/outreach-draft.test.ts`, `supabase/tests/outreach_engine_hooks.test.sql`

**Interfaces:**
- Consumes: R6b-1 producers.
- Produces: `AiKind` includes `'outreach_draft' | 'fact_check'`; `draftOutreachForLead(db: ScopedDb, leadId: number, step: 1|2|3): Promise<{checkId: number}>`; `outreach_draft_revise(...)`, `outreach_draft_approve(...)`; wait kind `{kind: 'business_days'; days: number}`; `addBusinessDays(from: Date, days: number, zone: string): Date`, `businessDaysBetween(a: Date, b: Date, zone: string): number`; `private.add_business_days(timestamptz, int, text)`; `startWinback(db: ScopedDb, clientId: number, filter: SegmentFilter, templateKey: 'winback_2'): Promise<{workflowId: number; enrolled: number}>`; `startWinbackAction`.

- [ ] **Step 1: Failing tests**: the catalog accepts `mode: 'outreach'`; the Anthropic mock returning an unbound sentence twice produces a check with `rules_result = 'refused'` after exactly 2 attempts; a valid structure produces a check with `fact_result = null` and `passed = false`; step 1 of the prospecting template sends the approved first check and calls the model zero times; `outreach_draft_approve` refuses a check that is not passed; `addBusinessDays(Fri 17:00, 3)` is Wed; `engine_next_fire` for `business_days: 3` matches the TS helper across a DST change; `startWinback` enrols only emailable contacts.
- [ ] **Step 2:** Run. FAIL. Implement. Run unit, int, `test:db`. PASS. Commit.

---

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

### Task R6c-1: Outreach purpose and the send record (LANE 1; S; spec "The one gate", first part; EN428 C4)

**Why.** The database must refuse any outreach send without a passed check (both checks) of the same content hash.

**Builds on.** `messages` (purpose check), `message_begin(p_client_id, p_contact_id, p_send)` (newest `20261020000632_ai_replies.sql`; re-check at dispatch), R6b-1 `outreach_checks.passed`.

**Interfaces changed by R6b-1's review rounds (EN444, EN446; read `task-r6b-1-report.md` "Fix round 1" and "Fix round 2"):** `CheckCtx` (`names`, `replyText`, `conversationOnRecord`), `RenderCtx` (`sender.personId`, `previous`), slots as `[{name, value}]`, `saveCheck(db, {leadId, key, result})`, `outreach_check_save` with 17 arguments, check rows carrying `sender_id` and `previous_message_id`. **The content hash covers the plain line-feed text before any email encoding** (R6b-1 re-review N-10): the send record compares that hash, never the MIME-encoded body. `private.ob_words()` stores stems with a trailing `*`; any SQL match reads them as `words.ts` does (stem match, in-token separators removed, digit look-alikes mapped). The save refuses (22023) a `previous_message_id` the lead was not sent and a sender outside the account.

**Do.** `messages.purpose` gains `outreach` (email only; `22023` otherwise); columns `mailbox_id`, `check_id`, `reply_label`, `label_by`, `address_source`; a CHECK tying `purpose = 'outreach'` to `check_id`; `message_begin` refuses an outreach send without a `passed` check whose `content_sha256` matches the newest revision, without a mailbox, or without the footer (`OB010`).

**Data.** Migration `outreach_messages` re-creating `message_begin` from its newest body.

**Tests.** pgTAP below; the engine's message tests.

**Gate.** Standard gate; e2e: `conversations.spec.ts`, `workflows.spec.ts`.

**Report.** `task-r6c-1-report.md`.

**Files:** Create `supabase/migrations/<ts>_outreach_messages.sql`; Modify `src/lib/actions/common.ts`; Test `supabase/tests/outreach_messages.test.sql`.

**Interfaces:** Produces `OB010`; the `messages` columns above.

- [ ] **Step 1: Failing pgTAP**: an outreach text refused `22023`; an outreach email without a check refused `OB010`; **a check whose Rules check passed but whose Fact check is missing is refused**; a hash mismatch refused; a superseded revision refused; a passed newest revision accepted; existing purposes unchanged.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

### Task R6c-2: Outreach mailboxes, the Internal app and the Settings → Sending page (LANE 1; M; spec "Sending setup", tenancy ADR; EN428 C9, C23, C32)

**Why.** Prospecting sends only from mailboxes in the separate outreach Workspace, each readable so bounces and stops are caught; one page holds every sending setting.

**Builds on.** The Google OAuth flow (`src/lib/connectors/google/oauth.ts`), Gmail send (`gmail.ts`), Vault, `dmarc.ts`, R6a-4 `bannedWordIn`, R6b-1 `VoiceSection` stub.

**Do.** `sender_domains` and `sender_mailboxes` (spec Data, including `paused_reason` and `cap_today`, EN428 C9, C32); "Add a sending domain" checks (MX, SPF, DKIM, DMARC) live; "Connect" per mailbox through the outreach tenant's Internal app (`gmail.send` and `gmail.readonly`; env vars `OUTREACH_GOOGLE_CLIENT_ID` and `OUTREACH_GOOGLE_CLIENT_SECRET`); Vault secret `mbx_<client>_<id>`; the sender's first name checked with `bannedWordIn` at connect; `sendFromMailbox` sets `List-Unsubscribe` (HTTPS) and `List-Unsubscribe-Post`. **The Settings → Sending page** (`src/app/(app)/clients/[clientId]/settings/sending/page.tsx`), owned by lane 1, with sections for domains, mailboxes and (filled by R6c-3 and R6c-4) postal address, Stop all, seeds and Google's spam rate, plus a slot rendering lane 2's `VoiceSection` (EN428 C23).

**Data.** Migration `sender_mailboxes`.

**Rules.** Tokens read for one call, never logged; a mailbox can send only while `readable`.

**Tests.** Unit, integration, pgTAP and e2e below.

**Gate.** Standard gate; e2e: `connections.spec.ts`, `outreach-sending.spec.ts` (new).

**Report.** `task-r6c-2-report.md` (what needs the real Workspace and Internal app).

**Files:**
- Create: `src/lib/outreach/mailboxes.ts`, `src/lib/outreach/dns-check.ts`, `supabase/migrations/<ts>_sender_mailboxes.sql`, `src/app/(app)/clients/[clientId]/settings/sending/page.tsx`, `tests/e2e/outreach-sending.spec.ts`
- Modify: `src/lib/connectors/google/oauth.ts`, `tests/integration/mocks/gmail.ts`, `.env.example`, `docs/go-live.md`, `src/lib/nav.ts`
- Test: `tests/unit/outreach/dns-check.test.ts`, `tests/integration/outreach-mailboxes.test.ts`, `supabase/tests/sender_mailboxes.test.sql`

**Interfaces:**
- Produces: `checkDomainRecords(domain: string): Promise<{mx: boolean; spf: boolean; dkim: boolean; dmarc: 'none'|'quarantine'|'reject'|null}>`; `sendFromMailbox(db: ScopedDb, mailboxId: number, email: OutgoingEmail): Promise<{providerId: string}>`; `sender_mailboxes.paused_reason`, `cap_today`.

- [ ] **Step 1: Failing tests**: a sender first name "Fund" refused at connect; a send through the Gmail mock uses the lead's mailbox token and carries both unsubscribe headers; an unreadable mailbox cannot send; RLS hides secrets; the Settings → Sending page renders the `VoiceSection` slot and the domain wizard's green and red states (e2e, axe at 1440 and 390).
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

### Task R6c-3: The gate's outreach branch, footer, unsubscribe and Send (LANE 1; M; spec "The one gate", "Footer", "Stops and blocks", EN424, Screen decisions 3 and 6; EN428 C7, C12, C13, C29, C32)

**Why.** One way out: every outreach email passes the same gate, with caps, blocks, the footer and the sender's name.

**Builds on.** `private.send_gate` (newest `20261017212339_calls_outbound.sql`; re-check at dispatch), `/u/<token>` route, R6c-1, R6c-2 (`cap_today`, `paused_reason`), R6a-1 `outreach_block_write` and `outbound_start_problems`.

**Do.**
1. **H7** `messaging_settings.outreach_stopped boolean` (its own column, no authenticated grant) and `outreach_stop_set(p_client_id, p_stopped)` (owners and admins); the Stop all switch on Settings → Sending (EN428 C7).
2. The outreach branch in the spec's order: `outreach_stopped` and the counsel holds, DND, revoked consent, bounces and blocks, the account mode as a ceiling and the run's mode, a readable mailbox, **a mailbox with `paused_reason` set holds with `OB011`** ("This mailbox is paused: {reason}."; EN428 C32), closed days and the window, the three caps under an advisory lock on (mailbox, day) reading `cap_today`, content (passed newest revision, one recipient, no same-day duplicate, footer with token, no "Re:" on a first message), `company_name` clean or `OB020`, no readable mailbox or mode "off" → `OB015`.
3. The footer renderer with "Trifecta" and the postal address (Settings → Sending section).
4. Unsubscribe: writes an address block through `outreach_block_write` before the next tick, never expires, no oracle, POST without cookies or redirects; links on `u.<outreach domain>` once that alias answers its health check, otherwise the app's address with the Health problem "Links not aligned yet".
5. "Waiting for Send" and `outbound_send_now` for by-hand mode; job `release` in the registry (daily release up to the caps at each window opening).
6. **H12** re-create `private.outbound_start_problems` (now owned by lane 1): postal address set, a valid sequence, `company_name` clean (EN428 C12).

**Data.** Migration `outreach_gate` re-creating `send_gate` and `outbound_start_problems`.

**Tests.** pgTAP, unit and integration below.

**Gate.** Standard gate; e2e: `outreach-sending.spec.ts` (Send queue, Stop all), `public-links.spec.ts`.

**Report.** `task-r6c-3-report.md`.

**Files:**
- Create: `src/lib/outreach/{footer,release}.ts`, `src/lib/outreach/jobs/release.ts`, `supabase/migrations/<ts>_outreach_gate.sql`
- Modify: `src/app/(public)/u/[token]/route.ts`, Settings → Sending page sections, `src/lib/outreach/jobs/index.ts`, `src/lib/actions/common.ts`
- Test: `supabase/tests/outreach_gate.test.sql`, `tests/unit/outreach/footer.test.ts`, `tests/integration/outreach-send.test.ts`

**Interfaces:**
- Produces: `renderFooter(ctx: {person: string; companyName: string; postal: string; site: string; date: string; link: string}): string`; `sender_mailbox_take(p_mailbox bigint, p_at timestamptz) returns boolean`; `outbound_send_now(p_client bigint, p_message bigint)`; `outreach_stop_set(...)`; `messaging_settings.outreach_stopped`.

- [ ] **Step 1: Failing tests**: pgTAP every block and hold; no consent passes; second recipient refused; same-day duplicate refused; caps 25/50/100 under two concurrent takers reading `cap_today`; account mode "by hand" caps a run set to automatic; `OB011` for a paused mailbox; `OB015` with no readable mailbox; `OB020` with no clean name; `outreach_stopped` holds every outreach send and survives a messaging-settings save from `connections.ts`; Start refuses without a postal address; unit: the footer contains "Trifecta" and the postal address and `bannedWordIn(footer) === null`; integration: an unsubscribe POST blocks before the next tick; an unknown token gets the same page.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

### Task R6c-4: Deliverability, gates and Sending today (LANE 1; M; spec "Deliverability plan", EN417, EN420, mocks `todays-sends`, `settings-sending`; EN428 C9, C12, C13, C22, C32)

**Why.** The system slows and stops itself on measured signals, and the pilot gates decide when to continue.

**Builds on.** R6c-2, R6c-3; Health problems; HQ flags; R6b-2 business-day helpers.

**Do.** Warm-up and ramp states; job `health` writes `cap_today` (ramp, halving when slowed) and sets or clears `paused_reason` (it never re-creates `send_gate`; EN428 C32); seed tests (8 inboxes, only Spam fails); the weekly "Google's spam rate" entry; the self-pause table (bounces 4 and 6 of the last 50; stops 3 and 6 of the last 100; one spam reply pauses; a Google warning pauses every mailbox); paused-mailbox follow-ups hold 5 business days then end, with per-lead and bulk moves; job `gates`: gate 1 (deliverability only) and gate 2 (each cohort lead matures 10 business days after its last step or its stop; judged when all have matured; ≥ 2 positive and ≥ 1 booked) with the waiting count; Sending today and the Settings → Sending seed and spam-rate sections per the mocks; the person-time rate setting `rate_cents_per_hour` (default 2500). **H12** re-create `private.outbound_start_problems` adding "a readable mailbox with a passed seed test".

**Data.** Migration `outreach_deliverability`: `seed_tests`, `outreach_gates`, health columns, `rate_cents_per_hour`.

**Tests.** Unit, pgTAP and e2e below.

**Gate.** Standard gate; e2e: `outreach-sending.spec.ts`, `hq.spec.ts`.

**Report.** `task-r6c-4-report.md`.

**Files:**
- Create: `src/lib/outreach/deliverability/{health,ramp,gates,cohort}.ts`, `src/lib/outreach/jobs/{health,gates}.ts`, the Sending today page, `supabase/migrations/<ts>_outreach_deliverability.sql`
- Modify: `src/lib/outreach/jobs/index.ts`, Settings → Sending sections
- Test: `tests/unit/outreach/deliverability/*.test.ts`, `supabase/tests/outreach_deliverability.test.sql`, `tests/e2e/outreach-sending.spec.ts` (extend)

**Interfaces:**
- Produces: `capFor(m: Mailbox, today: Date): number`; `healthOf(signals: MailboxSignals): {word: HealthWord; action: 'none'|'slow'|'pause'}`; `gate1(counts: Gate1Counts): 'pass'|'fail'`; `gate2(cohort: CohortLead[]): 'pending'|'pass'|'fail'`; `leadMaturesAt(lastStepOrStopAt: Date, zone: string): Date` (+10 business days via `addBusinessDays`); `rate_cents_per_hour`.

- [ ] **Step 1: Failing tests**: `capFor` gives 0, 5, 10, 15, 20, 25 by week; `healthOf` slows at 4 of 50 and pauses at 6; `leadMaturesAt counts business days from the last step across DST`; a lead whose follow-up was held 5 business days matures later than one that was not; `gate2` is pending while any cohort lead is inside its window and passes with 2 positive and 1 booked; a seed in Promotions passes; the `health` job writes `cap_today` and `paused_reason`; Start refuses without a passed seed test.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS.
- [ ] **Step 3:** e2e: Sending today shows the ramp, a slowed mailbox with counts, a paused one with per-lead and bulk Move, gate 2 "pending: 70 still waiting"; axe at 1440 and 390. Commit.

---

### Task R6a-7: Prospecting screens and the first-email wiring (LANE 2; M; spec "Screens", mocks `new-run`, `leads`, `lead-drawer`, Screen decisions 1, 4, 5, 11, 13, 14; EN428 C3, C14)

**Why.** The person's whole job happens here: set up a run, approve finished leads with their first email, clear "Check these".

**Builds on.** R6a-1 actions, R6a-5 pipeline, R6a-9 paid actions, **R6b-2 H3 and H5**, **R6a-6 `call_start p_purpose`**; the mocks; the R5 look (shell, DataList, chips).

**From R6a-5 (report and its "Fix round 1 (EN448)" section).** Show `yield_gate`, `coverage_plan.warn`, `find_counts` (incl. `total` and `by_person`), `find_day`/`find_left`, the `finding` lead state and the kick after Start. Plain words for the "Didn't make it" reasons `lead_gen` and `check_failed`. Phone-only leads (EN448 I3: reason `refused_reader` or a no-sharing notice, phone kept) wait for Phone first and expire at 90 days like any uncontacted lead (EN449).

**Do.**
1. **Wire step 10** (EN428 C3): the `find` job passes `hooks.draftFirstEmail = draftOutreachForLead(db, leadId, 1)` to `findDay`.
2. Pages under `src/app/(app)/clients/[clientId]/prospecting/`: Prospecting home (runs, today's finished leads, yield, "What is switched on", supply weeks left; drawn first), New run (six steps; the preview runs free steps on up to 50 candidates and shows the paid cost only as an estimate; Texas areas show "Unavailable: Texas needs registration first"), Leads (Ready to approve with each lead's first email, "Show every email in full (up to 20)", Approve only on an opened email through `outreach_draft_approve`; Didn't make it; Check these with Keep, "I checked the licence, keep", Skip with the six reasons), Lead drawer (why ready, facts with sources and credits, Show on Google live, **Test call and the call-back watch** through `call_start` with `p_purpose = 'test'` (EN428 C14), Do not contact, Do not call, Erase), the paid notice and turn-on form (R6a-9 actions), Settings → Data sources (vendor names, company facts read-only, licence credits).
3. Menu "Prospecting" only in Trifecta's own account. Demo: a fictional run in Trifecta (Demo) from fixtures.
4. **Erase in the lead drawer** (EN434, R6a-1 review M1): `outbound_lead_erase` already deletes the lead's data and writes a platform address block. Erase also offers to remove the matching CRM contact and company when the lead created them, and records the erasure (who, when, no address) in the audit log.

**Data.** None beyond reads; uses actions and definers.

**Rules.** Words per Global Constraints; WCAG 2.2 AA; 390 px single column; no horizontal scroll.

**Tests.** e2e below.

**Gate.** Standard gate; e2e: `prospecting.spec.ts`, `navigation.spec.ts`, `design.spec.ts`.

**Report.** `task-r6a-7-report.md` with screenshots at both widths.

**Files:**
- Create: `src/app/(app)/clients/[clientId]/prospecting/{page,new/page,runs/[runId]/page,runs/[runId]/leads/page}.tsx`, components under `src/components/prospecting/`, `src/app/(app)/clients/[clientId]/settings/data-sources/page.tsx`, `tests/e2e/prospecting.spec.ts`
- Modify: `src/lib/outreach/jobs/find.ts`, `src/lib/nav.ts`, `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `docs/demo.md`

**Interfaces:**
- Consumes: R6a-1 actions, `findDay`, `estimatePaidCost`, `loadCompanyFacts`, `draftOutreachForLead`, `outreach_draft_approve`, `call_start(..., p_purpose)`.

- [ ] **Step 1: Failing e2e** (`prospecting.spec.ts`): create a run through six steps; the preview shows yield and reasons and makes no paid lookup; a Texas area is refused in words; a fixture day queues leads each with a first email; open 3 emails, Approve all shown approves exactly 3; Skip with a reason removes the lead and it does not return after a re-run; "I checked the licence, keep" records the fact; the drawer's Test call starts a test call and shows the watch; axe at 1440 and 390; keyboard only on Leads.
- [ ] **Step 2:** Run under the lock. FAIL. Build the pages to the mocks and wire step 10. Run. PASS.
- [ ] **Step 3:** Demo seed and `docs/demo.md`; commit.

---

### Task R6b-3: Fact check and the eval (LANE 2; S; spec R6b step 8, "How the checks are tested", EN421; EN428 C4, C5)

**Why.** A lexical rule cannot see a meaning that no word carries; a second, independent model catches those, fail-closed, and only then does a check count as passed.

**Builds on.** R6b-2 (`AiKind 'fact_check'`, the engine calling `runChecks`), R6b-1 `checks-pipeline.ts`, fixtures.

**Do.** `factCheck(sheet, rendered)`: sentence pass and whole-email pass with the subject; `supported` or `unsupported` with one reason; any `unsupported` blocks; error or timeout returns `unavailable`. Fill it into `runChecks` (lane 2's seam) so `fact_result` is written and `passed` can become true. `scripts/eval-outreach-check.ts`: seven classes × at least 30 variants (210+), 60 clean drafts, 3 runs; prints per-class catches and the 3/n bound; a miss exits non-zero.

**Tests.** Unit and integration below; the live eval.

**Gate.** Standard gate; e2e: none.

**Report.** `task-r6b-3-report.md` with the live eval table.

**Files:**
- Create: `src/lib/outreach/fact-check.ts`, `scripts/eval-outreach-check.ts`, `tests/fixtures/outreach/model-eval.json`
- Modify: `src/lib/outreach/checks-pipeline.ts`
- Test: `tests/unit/outreach/fact-check.test.ts`, `tests/integration/outreach-fact-check.test.ts`

**Interfaces:**
- Produces: `factCheck(sheet: FactSheet, r: RenderedDraft): Promise<{result: 'supported'|'unsupported'|'unavailable'; reasons: string[]}>`; `runChecks(...)` now returns a real `fact`.

- [ ] **Step 1: Failing tests** (Anthropic mock): an `unsupported` answer leaves `passed = false`; a timeout returns `unavailable` and `passed = false`; a supported draft makes `passed = true`; the prompt contains no voice samples and no site text.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS.
- [ ] **Step 3:** Run the live eval once (`npx tsx --conditions=react-server --env-file=.env.local scripts/eval-outreach-check.ts --live --runs 3`; about 1,620 Haiku calls, $0.25–$0.60 [computed]; only with Renan's yes); record results and bounds. Commit.

---

### Task R6b-4: Review and writing screens, Start win-back (LANE 2; M; mock `to-review`, Screen decisions 2 and 4, spec "The structured editor", "Voice, LinkedIn"; EN428 C5, C6, C17, C23)

**Why.** The person reviews last, in an editor that keeps every sentence's binding; win-back gets its Start button.

**Builds on.** R6b-1, R6b-2 (H5 definers, H17 `startWinbackAction`), R6b-3, R6a-7 pages, R6a-8 screen, R6c-2's Settings → Sending page slot.

**Do.** To review (follow-ups, flagged and edited drafts), the structured editor (rows, phrase alternatives, inline fact rows with bindings kept, Add a fact, Add, remove or move sentences, subject row, no free-text box; each save calls `outreach_draft_revise`, which writes a new revision; approve through `outreach_draft_approve`), "Show every email in full (up to 20)", `VoiceSection` filled (3–5 samples, do and don't lines, Reset), LinkedIn note tasks with Copy, Mark sent, Log reply, and the Win-back screen's Start button calling `startWinbackAction`.

**Tests.** e2e below.

**Gate.** Standard gate; e2e: `prospecting-review.spec.ts`, `prospecting.spec.ts`, `winback.spec.ts`, `outreach-sending.spec.ts`.

**Report.** `task-r6b-4-report.md`.

**Files:**
- Create: pages and components under `src/app/(app)/clients/[clientId]/prospecting/review/` and `src/components/prospecting/editor/`, `tests/e2e/prospecting-review.spec.ts`
- Modify: `src/components/prospecting/voice-section.tsx`, `src/app/(app)/clients/[clientId]/win-back/page.tsx`, `tests/e2e/winback.spec.ts`

- [ ] **Step 1: Failing e2e**: editing a fact row keeps its binding and creates revision 2; adding "Many Tampa contractors use our booking" shows the Rules check refusal in words; an approve button exists only on an opened email; "Can't approve yet: second check pending" when the Fact check is unavailable; the Voice section saves on Settings → Sending; Start win-back enrols the emailable contacts; axe at 1440 and 390; keyboard only.
- [ ] **Step 2:** Run under the lock. FAIL. Build. Run. PASS. Commit.

---

### Task R6d-1: Reply reading, labels and Replies (LANE 1; M; spec R6d "Reading", labels table; EN428 C13, C29)

**Why.** Replies, bounces and stops arrive in the outreach mailboxes and must be read, stopped on and labelled.

**Builds on.** R6c-2 (`gmail.readonly` tokens), `messages`, `stop_on_reply`, `OPT_OUT_KEYWORDS`/`PHRASES`, `ai_classify`, Auto-pilot handover, R6a-1 `outreach_block_write`.

**Do.** Job `poll` (every 5 minutes) reads each readable mailbox through Gmail history (cursor on `sender_mailboxes`); parse bounces (DSN) to `email_suppressions` and mailbox health; stop words first, then labels (closed list); stop and spam replies write blocks through `outreach_block_write` (spam also platform scope) and pause the mailbox; inbound rows in `messages` fire `message.replied`; Auto-pilot hands over on outreach contacts; the Replies board per mock.

**Data.** Migration `outreach_replies` (cursor column).

**Tests.** Unit, integration and e2e below.

**Gate.** Standard gate; e2e: `outreach-replies.spec.ts`, `conversations.spec.ts`, `conversations-autopilot.spec.ts`.

**Report.** `task-r6d-1-report.md`.

**Files:**
- Create: `src/lib/outreach/replies/{poll,bounce,labels}.ts`, `src/lib/outreach/jobs/poll.ts`, the Replies page, `supabase/migrations/<ts>_outreach_replies.sql`, `tests/e2e/outreach-replies.spec.ts`
- Modify: `src/lib/outreach/jobs/index.ts`, `tests/integration/mocks/gmail.ts` (history.list, messages.get)
- Test: `tests/unit/outreach/replies/*.test.ts`, `tests/integration/outreach-replies.test.ts`

**Interfaces:**
- Produces: `pollMailbox(db: ScopedDb, mailboxId: number): Promise<{read: number; bounces: number; stops: number}>`; `labelReply(text: string): Promise<ReplyLabel>`; `ReplyLabel` = the spec's closed list.

- [ ] **Step 1: Failing tests**: a DSN bounce suppresses and counts; "remove me" blocks before the next tick without an AI call; a reply ends the sequence; a spam reply pauses the mailbox and writes a platform block; the poll resumes from its cursor after a 500.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

### Task R6d-2: The "yes" flow: answer, deal, booking and proposal (LANE 1; M; spec R6d "The yes flow", Screen decisions 7 and 8, EN418, EN425; EN428 C1, C4, C9, C28, C31)

**Why.** A positive reply must become a person-approved answer with a booking link, a deal and, after the call, a proposal.

**Builds on.** R6d-1 labels, R6b-1 `runChecks` with `kind: 'answer'`, **R6b-3 Fact check**, "Suggest reply", `booking_once_make(p_client_id, p_calendar, p_hash, p_contact)`, R6a-3 `startFullAuditForReply`, proposals "Use audit findings", `src/lib/conversations/hours.ts`.

**Do.** On interested, wants-a-time or question: a deal at "Replied / Interested"; a full audit starts with its person tasks **assigned to the run owner and marked optional** (EN428 C28); a drafted answer (three strongest findings, one offer phrase whose facts exist, a one-time link) in Needs you within a minute, checked with `kind: 'answer'` (free sentences pass when they carry no unlisted number, date or name and are not company-subject; EN428 C31); a failed Rules or Fact check blocks the send; the answer goes out as purpose `outreach` through the gate with the footer, never held by caps; the 2-business-hour clock in Trifecta's own hours and zone through `hours.ts`; booked discovery calls are video meetings with "or call us at {number}" (the calendar's location holds a fixed meeting link until R5c); Trifecta never dials a booked Florida prospect while `florida_sales_calls` is off (`OB019`); completed → "Discovery held" and "Send the proposal".

**Data.** None beyond `outreach_checks` answer revisions.

**Tests.** Unit, integration and e2e below.

**Gate.** Standard gate; e2e: `outreach-replies.spec.ts`, `booking-after.spec.ts`, `proposals.spec.ts`.

**Report.** `task-r6d-2-report.md`.

**Files:**
- Create: `src/lib/outreach/answers.ts`
- Modify: the Replies page, the booking confirmation template for outreach calendars
- Test: `tests/unit/outreach/answers.test.ts`, `tests/integration/outreach-answers.test.ts`, `tests/e2e/outreach-replies.spec.ts` (extend)

**Interfaces:**
- Produces: `draftAnswer(db: ScopedDb, messageId: number): Promise<{checkId: number}>`; `answerDueAt(receivedAt: Date, hours: BusinessHours): Date`.

- [ ] **Step 1: Failing tests**: an answer sentence "We cut missed calls 40%" blocks the send; "Thanks for getting back to me." passes; `answerDueAt` skips nights and weekends in the account zone; the booking confirmation contains a video link and "or call us at"; `call_start` refuses dialling the booked Florida prospect while off; the audit's person tasks belong to the run owner and are optional.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

### Task R6d-3: Resend inbound for win-back (LANE 1; M; spec R6d "Reading"; EN428 C27)

**Why.** Win-back mail from clients on Resend needs replies in Conversations; it is also the inbox's first inbound email.

**Builds on.** The client's Resend connection (`src/lib/connectors/resend/*`), Standard Webhooks verification, `messages`.

**Do.** A reply subdomain per client with `Reply-To`; the `email.received` webhook (verified), then the Receiving API read; matching by sender address hash then thread headers; a `messages` row and `message.replied`; **an unknown sender lands in the client's Conversations as normal inbound** (EN428 C27); Gmail-sending clients keep "Mark replied".

**Tests.** Integration below.

**Gate.** Standard gate; e2e: `resend.spec.ts`, `conversations.spec.ts`.

**Report.** `task-r6d-3-report.md` (the client MX step for go-live).

**Files:**
- Create: `src/lib/connectors/resend/inbound.ts`, a route under `src/app/api/hooks/`
- Modify: `tests/integration/mocks/resend.ts`
- Test: `tests/integration/connectors-resend-inbound.test.ts`

- [ ] **Step 1: Failing tests**: a signed webhook creates one inbound message; a duplicate delivery writes once; a bad signature is 401; an unknown sender appears in the client's Conversations as a new inbound thread.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

### Task R6e-1: Results, costs, budgets, HQ, Health, grading and demo (EITHER LANE; M; spec R6e, Screen decision 15, EN417 costs; EN428 C13, C21)

**Why.** Renan sees whether a run pays, by source, tier and hook, with honest costs.

**Builds on.** All earlier tasks; `ai_usage`, `business_audit_usage`, `paid_data_usage`, `rate_cents_per_hour`, `outreach_stopped` (H7), HQ flags, Health problems.

**Do.** Results per mock `results.html` with Screen decision 15's corrections (no website-search or OSM rows): funnel (finding and outreach scales), costs measured or entered, cost per booked call money only and money plus person time at the Settings rate, budgets, gates, breakdowns by evidence strength, source and hook with counts always and rates only from 100 contacted per row ("Too few to judge (n of 100)"), "booked, did not join"; job `grading` (weekly; steps with at least 100 sends); HQ tile "Outreach needs you" including Stop all; Health problems (mailbox broken or paused, DNS failing, links not aligned, reply poll silent over 1 hour, import failed, light checks stuck); the demo run's results.

**Tests.** Unit and e2e below.

**Gate.** Standard gate; e2e: `prospecting-results.spec.ts`, `hq.spec.ts`, `demo-audit.spec.ts`.

**Report.** `task-r6e-1-report.md`.

**Files:**
- Create: `src/lib/outreach/results.ts`, `src/lib/outreach/jobs/grading.ts`, the Results page, `tests/e2e/prospecting-results.spec.ts`
- Modify: `src/lib/outreach/jobs/index.ts`
- Test: `tests/unit/outreach/results.test.ts`

**Interfaces:**
- Produces: `costPerBookedCall(moneyCents: number, personMinutes: number, rateCentsPerHour: number, booked: number): {moneyOnlyCents: number|null; withPeopleCents: number|null}` (null when `booked` is 0; rounded to the cent).

- [ ] **Step 1: Failing tests**: `costPerBookedCall(5400, 770, 2500, 3)` returns `{moneyOnlyCents: 1800, withPeopleCents: 12494}` ((5400 + 770 × 2500 / 60) ÷ 3, rounded); `booked = 0` returns nulls; a row with 99 contacted shows no rate; the by-source rows are exactly Open map data, Uploads, Paid contact data, Site found by a person.
- [ ] **Step 2:** Run. FAIL. Implement. Run. PASS. Commit.

---

## Self-review

- **Spec coverage:** finding (R6a-0–R6a-5), Places match-and-display (R6a-7 drawer), win-back (R6a-8, R6b-2 H17, R6b-4), paid data (R6a-9), phone rules and states (R6a-6, drawer in R6a-7), writing and checks (R6b-1–R6b-4), sending, gate and deliverability (R6c-1–R6c-4), replies, answers, booking and proposals (R6d-1–R6d-3), results and costs (R6e-1), demo (R6a-7, R6e-1), go-live rows (R6a-2, R6c-2). California is deferred (EN428 C19). The spec's Renan-first items are owner steps, not tasks.
- **Types:** `findingsV2`, `ContractFindingV2`, `FactSheet`, `RenderedDraft`, `runChecks`, `bannedWordIn`, `OB_WORDS_FL`, `sender_mailbox_take`, `outbound_start_problems`, `outreach_block_write`, `addBusinessDays`, `draftOutreachForLead` are named once and reused with the same names and signatures.
- **Review Focus:** each of the five lines is pinned to a named test in its owning task.

## Pre-flight conflicts resolved (Ruling EN428)

| # | Resolution | Where |
|---|---|---|
| C1 | `florida_sales_calls`; OB019 refuses every Trifecta-dialled Florida sales call, booked or not | R6a-1, R6a-6, R6d-2; spec |
| C2 | Private implementations with thin people's wrappers and service-role entry points | R6a-3 |
| C3 | `draftOutreachForLead` (H3, R6b-2); step 1 sends the approved first email; R6a-7 wires step 10 | R6b-2, R6a-5, R6a-7; spec |
| C4 | `passed` = Rules passed and Fact supported, in SQL; R6c-1 tests the missing Fact check; R6d-2 needs R6b-3 | R6b-1, R6c-1, R6b-3, R6d-2; spec |
| C5 | Seam `checks-pipeline.ts` (lane 2) called by the engine; `outreach_draft_revise` and `outreach_draft_approve` (H5) | R6b-1, R6b-2, R6b-3, R6b-4 |
| C6 | Revisions with `superseded_by`; keys per enrollment step, first email and answer | R6b-1, R6b-4, R6c-1; spec |
| C7 | `outreach_stopped` column and `outreach_stop_set` (H7, R6c-3); no `holds` key; `state_settings` and the paid cap without authenticated grants | R6a-1, R6a-9, R6c-3; spec |
| C8 | `company_name` recorded on each check; `private.ob_words()` with a parity test | R6b-1; spec |
| C9 | One source each: SQL free-mail list and `email_canonical` with shared fixtures; `cap_today`; one business-day helper | R6a-1, R6a-4, R6c-2, R6c-4, R6b-2; spec |
| C10 | `business_days` wait kind (H10) | R6b-2; spec |
| C11 | At most 2 drafting attempts; 1.3 stays the cost average | R6b-2; spec |
| C12 | `outbound_start_problems` created empty by R6a-1, owned by lane 1 from R6c-3 (H12), extended in R6c-4 | R6a-1, R6c-3, R6c-4; spec |
| C13 | Worker route is a dispatcher; job registry with one file and owner per job | R6a-2 and each job's task; spec |
| C14 | R6a-7 builds the drawer's Test call on R6a-6's `p_purpose` | R6a-6, R6a-7 |
| C15 | `OB_WORDS_FL` only for purpose `outreach`; win-back keeps the marketing checks | Global Constraints, R6a-8 |
| C16 | Area-name check in R6a-4; R6b-1 needs R6a-3 and R6a-4 | R6a-4, R6b-1 |
| C17 | `startWinback` (H17, R6b-2); Start button in R6b-4 | R6b-2, R6a-8, R6b-4 |
| C18 | `paid_providers` table and its connect, enable and disable actions | R6a-9; spec |
| C19 | California deferred and carried; no Excel dependency | R6a-2; spec |
| C20 | Local spike only; `--no-save`; `scripts/spikes` excluded from typecheck; Vercel only with Renan's yes | R6a-0; spec |
| C21 | All money in cents; exact test values | Global Constraints, R6c-4, R6e-1 |
| C22 | Review Focus 1 split; OB018 pgTAP; exactly 7 light checks; `loadCompanyFacts(now, facts?)`; maturity from each lead's last step | R6a-1, R6a-2, R6a-3, R6a-5, R6b-1, R6c-4 |
| C23 | Settings → Sending page owned by lane 1 with lane 2's `VoiceSection` slot | R6b-1 (stub), R6c-2 (page), R6b-4 (content) |
| C24 | Every re-creating task re-checks its newest-body pin at dispatch | Global Constraints and each such brief |
| C25 | `greet_plain` dropped | R6b-1 |
| C26 | Doubled fetch accepted for v1 under the same reader politeness and recorded; sharing one read is carried | R6a-4 |
| C27 | An unknown win-back sender lands in the client's Conversations as normal inbound | R6d-3 |
| C28 | Reply-started audit person tasks go to the run owner, optional | R6a-3, R6d-2; spec |
| C29 | `private.outreach_block_write` is the single writer; erasure writes a platform address block | R6a-1, R6a-6, R6c-3, R6d-1 |
| C30 | OB006–OB009 reserved | Global Constraints, R6a-1; spec |
| C31 | `CheckCtx.kind` with the answer rule and a passing fixture | R6b-1, R6d-2 |
| C32 | The gate (R6c-3) reads `paused_reason` and holds with OB011; R6c-4 only sets and clears it | R6c-2, R6c-3, R6c-4 |

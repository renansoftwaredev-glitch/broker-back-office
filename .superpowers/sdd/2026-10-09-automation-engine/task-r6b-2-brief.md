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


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


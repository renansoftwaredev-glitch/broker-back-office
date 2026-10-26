# Task R6b-1 report: the writing core (lane 2; spec "Structured writing"; EN418, EN421, EN424; EN428 C4, C5, C6, C8, C22, C23, C25, C31)

Status: DONE_WITH_CONCERNS (the gate passed; one concern found in passing in R6a-1's migration, under Concerns)

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-r6b-1`, BASE origin `feat/automation-engine` 8a446a0e.
- Stack: Supabase 563xx (project AI_CRM_Platform_Lane2), app 3200. No model is called in this task.

## Commits

| Commit | Subject |
|---|---|
| 1d134c83 | feat(outreach): R6b-1 writing core: company facts, phrases, fact sheet, structure, Rules check, checks seam, outreach_checks |

## What was built, file by file

### `src/lib/outreach/company-facts.ts`
- `CompanyFact` (the brief's shape) and `COMPANY_FACTS`: one entry, `company_name` = "Trifecta", source "Renan's decision of 2026-10-25",
  confirmed by Renan on 2026-10-25, no expiry (EN424). `serves_trade_area:{trade}:{area}` and `offers:{capability}` entries are absent until
  someone confirms them (EN418), so `intro_local` and the four offers are never offered today.
- `loadCompanyFacts(now, facts = COMPANY_FACTS)` (EN428 C22's optional argument): drops a fact with no source, no confirmer or past its
  expiry (the expiry date is the last day it holds, read in UTC: a fact can lapse up to five hours early in Eastern time, the safe side), and
  throws `CompanyFactError` (`code = "OB020"`, message starting "OB020") when a current `company_name` holds an `OB_WORDS_FL` word through
  `bannedWordIn` (so "Trifecta Credit Solutions", "Trifecta Funding", the full-width form and "Trifecta Loans4Less" all throw). An expired
  `company_name` is dropped, never thrown on.

### `src/lib/outreach/phrases.ts`
- The library: `intro`, `intro_local`, `greet_team`, `greet_name`, `ask_send`, `close_reply`, `followup`, `followup_colleague`, `offer_answering`,
  `offer_booking`, `offer_messages`, `offer_reviews`. **No `greet_plain`** (EN428 C25). The spec's texts are word for word (`intro`,
  `intro_local`, `ask_send`, `followup`, the four offers). Ours, since the spec names them without words (none speaks for Trifecta):
  `greet_team` "Hi {business_name} team,", `greet_name` "Hi {first_name},", `close_reply` "If it would help, just reply to this email.",
  `followup_colleague` "My colleague {colleague_first_name} wrote on {previous_send_day} about {finding_topic}." (the spec's "My colleague
  {name} wrote on {day} about …"). Two library subjects, also ours: `subject_question` "A question for {business_name}", `subject_site`
  "About the {business_name} website".
- Each phrase carries what backs it: `company` (the company fact its claim needs: `company_name`, `serves_trade_area:{lead trade}:{lead area}`,
  `offers:{capability}`), `answers` (an offer's finding keys), `ours` (`ask_send`, `followup`, `followup_colleague`: our own recorded
  actions), `later` (follow-up phrasing).
- Offers and the finding keys whose need each answers: answering: `call_not_answered`, `no_callback`, `after_hours_not_answered`; booking:
  `no_online_booking`; messages: `no_chat_or_text`, `no_web_form`; reviews: `reviews_unreplied`, `reviews_stale`.
- `phraseAvailable(id, facts, sheet)`: the company fact exists, an offer's finding is on the sheet, and the slots have values (a contact first
  name for `greet_name`, a trade for `{trade}`, a finding for `{finding_topic}`, and **two findings or more for `ask_send`**, since "the 1
  things" is not a sentence). `TRADE_WORDS` (name and allowlist words per trade, typed by R6a-2's `Trade`, so a new trade is a compile error).

### `src/lib/outreach/fact-sheet.ts`
- `SheetFact` = `{id, kind: 'finding'|'lead', key, text, need, topic, date, source, ours}`; `FactSheet` = `{leadId, business: {name, domain,
  city, county, state}, contactFirstName, trade, area, facts, company}`.
- `buildFactSheet(db: ScopedDb, leadId, companyFacts, now?)`: reads the lead, its company, contact, run and lead facts through `scopedDb`, and
  the findings through R6a-3's `findingsV2` (contract v2: one row per key, dismissed keys dropped, `auto_failed` skipped). Finding ids are
  `finding:{business_audit_findings.id}`, lead fact ids `fact:{lead_facts.id}`, so another lead's id is never on this sheet.
  - Findings: `stale` ones (measured over 30 days ago) are left off (the spec: re-checked before any draft quotes them); `need` is the
    finding's default need (`FINDINGS`, or the industry signal's); `topic` is the check's label in words ("online booking and after-hours");
    every finding is `ours` (we read the site, called, or a person of ours looked); `source` "light audit" or "full audit".
  - Lead facts: a `personal` one (an address that looks like a person's) and an expired one never reach the sheet; `ours` for source kinds
    `site`, `audit`, `person`; the text is "{label}: {text}" or the label and its other plain values ("Licence: dbpr_construction, CAC1810001").
  - **Contract for R6a-5:** lead facts of kind `trade` (`{trade}`), `area` (`{key, name}`) and `location` (`{city, county, state}`) give the
    lead's trade, area and place; without them the run's only trade and the coverage plan's current area are used.
  - Never a Google value: lead facts have no Google source kind, the contract never stores live Google findings, and `place_id` is not read.
  - Dates are days in Eastern time (ponytail: one zone for the Florida pilot).

### `src/lib/outreach/structure.ts`
- `draftStructureSchema` (zod, strict): `subject` = a library subject `{phrase, slots}` or one fact-bound line `{text (at most 60), facts}`;
  `sentences` = 1 to 20 of `{phrase, slots}` or `{text, facts}`; checks: at most **5 fact sentences**, at most **120 words** (phrases counted
  as filled), a library subject of at most **60 characters** as filled. `DraftStructure`, `DraftSentence`.
- `RenderCtx` (what the renderer takes from the run and the mailbox): sender (first name and name, a real person on the account), postal
  address, unsubscribe link, the day an earlier step was really sent, a colleague's first name.
- `renderDraft(s, sheet, ctx)`: fills slots as given (the Rules check judges them), puts a greeting and the close in paragraphs of their own,
  and builds the footer itself, word for word from the spec with `company_name` from the company facts: "{Person}, Trifecta, {postal
  address}. This is a sales email from Trifecta. Why you got it: we looked at {site} on {date}. Not interested? Reply "stop" or use this link
  and we will not email you again: {link}." ({site} the company's domain, {date} the newest finding's day). The footer is `null` when a part is
  missing; the Rules check refuses that (`FOOTER`).
- `canonicalText(r)`: subject, a blank line, sentences joined by single spaces within a paragraph and blank lines between paragraphs, each
  part NFC, trimmed and whitespace-collapsed; **no footer**. `contentSha256(r)`: SHA-256 hex of it (`node:crypto`; ponytail: server only,
  R6b-4's editor hashes on save).

### `src/lib/outreach/rules-check.ts`
`rulesCheck(s, r, sheet, ctx): RuleProblem[]` with `CheckCtx = {kind, step, earlierStepSent, masks}` and `RuleProblem = {code, at, message}`
(`at`: the sentence index, "subject", "footer" or "draft"). Codes and what refuses:

| Code | Refuses |
|---|---|
| STRUCTURE | anything the schema refuses (more than 5 fact sentences, 120 words, a 60-character subject, other keys) |
| UNKNOWN_PHRASE | a phrase or subject id not in the library |
| PHRASE_UNAVAILABLE | a phrase whose company fact or finding this lead lacks; `intro` with no real sender |
| SLOT | a missing or extra slot; a value that is not this lead's fact or the run's setting (exact); a value with a line break or over 80 characters |
| UNBOUND | (drafts) a sentence that is no phrase and is bound to no fact; a fact-bound subject with no fact |
| UNKNOWN_FACT | a fact id not on this lead's sheet (another lead's, an expired company fact's) |
| UNLISTED | a number, money or percent sign, a.m./p.m., weekday, month, number word, today/tomorrow-type word, or capitalised word not in the bound facts and not on the allowlist |
| COMPANY_CLAIM | "This sentence speaks for Trifecta but has no company fact behind it." (EN421, below) |
| OFFER_WITHOUT_FINDING | an offer phrase when no sentence of the email is bound to a finding whose need it answers |
| FIRST_SUBJECT | "Re:", "Fwd:" or "Fw:" anywhere in step 1's subject (drafts) |
| EARLY_FOLLOWUP | `followup`/`followup_colleague`, or follow-up wording ("following up", "as we discussed", "my last email", "I wrote", "per our call" …), before an earlier step was really sent |
| TOOL_WORD | `TOOL_WORDS` (through `claimProblems`) and `VENDOR_WORDS`, anywhere (subject, sentences and their slot values, footer) |
| CLAIM | the other `claimProblems` rules, called with no context: "guarantee" in every form, "no upfront fee", the government ties (the card-only rules stay on harmlessly) |
| RESTRICTED_WORD | `OB_WORDS_FL` (`bannedWordIn`) in the subject, any sentence or slot value, and the footer |
| CONTENT | `contentCheck` as marketing email: card numbers and SSNs, payment terms, promises of results |
| LOOKALIKE | letters outside the Latin script, digits other than 0-9, full-width and mathematical forms, hidden characters |
| FOOTER | no footer could be built (no sender, company name, postal address, site or finding day) |

- **The company-subject rule (EN421), as written:** the text is folded as `contentCheck` folds (`normalise`, plus curly apostrophes), the masks
  are taken out (the business's own name always, plus `ctx.masks`: other names, the prospect's reply), and a quote of three words or more
  that a mask holds is masked too; a sentence is company-subject when any whole word is one of the 18 listed (`we` … `mine`) or the company
  name from `COMPANY_FACTS` appears. A company-subject sentence passes only as an available library phrase (claim phrases with their company
  fact, or the recorded-action phrases), or as a fact sentence bound to a company fact **other than `company_name`**, or bound to a lead
  finding or fact that records our own action **and told as a record**: no question mark and none of can, could (but "could not"), will,
  would, shall, should, may, might, let's, we'll, I'll, we'd, I'd, want, hope, happy, glad, love, help, offer. That is how "Can I send it
  over?" bound to a finding is still refused (EN421 4: "it must be a library phrase"). A one-word mask that is itself a company word
  ("Us") masks nothing.
- **Numbers, dates and names:** a fact sentence's tokens must be in its bound facts (their words, numbers, signs, a.m./p.m., and the
  weekday, month, day and year of the fact's date, so "Sunday, October 25" matches a fact dated 2026-10-25) or on the allowlist (the
  business's name, city, county and state, the trade's words, the sender's first name, Trifecta's company name). A sentence's first word is
  exempt only when it is a common sentence starter (a closed list), so "Servpro answers every call." is still refused.
- **Answers (EN428 C31):** `kind: 'answer'` lets a sentence bound to no fact pass when it holds no unlisted token and is not company-subject.
  The C31 fixture "Thanks for getting back to me." holds "me", a listed company word, so the rule alone would refuse it: a two-line code-owned
  list of thank-yous ("Thanks for getting back to me.", "Thank you for getting back to me.") is exempt from the company rule **in answers
  only**, matched whole. In a draft it is still `UNBOUND`, and bound to a fact that is not ours it is still `COMPANY_CLAIM`.
- Not here, on purpose: the pack's `ai_scripts.never` lines are instructions to the writer ("Make income or earnings promises"), not words to
  match; R6b-2's writer prompt carries them, and income and earnings words are refused by `OB_WORDS_FL` anyway.

### `src/lib/outreach/checks-pipeline.ts` (the H5 seam, lane 2; EN428 C5)
- `runChecks({structure, sheet, ctx, render})` renders and runs the Rules check; returns `{rendered, rules, fact: 'pending', factReasons: []}`.
  R6b-3 fills the Fact check here. **Deviation:** the input also takes `render: RenderCtx`; the brief's `{structure, sheet, ctx}` has no
  sender, postal address or unsubscribe link, which the renderer needs for the intro check and the footer.
- `saveCheck(db, {leadId, key, structure, sheet, result})` (added so R6b-2 never edits a lane 2 file to store a check): `outreach_check_save`
  through the scopedDb it is handed, with the hash, the company name used, `rules_result` (`passed` only with no problem), the problems, the
  Fact check's result (`null` while pending) and reasons. `key` is `{kind:'draft', step}` (a first email), `{kind:'draft', enrollmentId,
  nodeId, visitNo}` (an engine step) or `{kind:'answer', replyMessageId}`. A refusal throws `DbError` with its code.

### `supabase/migrations/20261026082430_outreach_checks.sql` (made with `npx supabase migration new outreach_checks </dev/null`)
- `public.outreach_checks`: lead (cascade), kind `draft`|`answer`, the three keys (step; enrollment, node, visit; reply message), revision,
  `superseded_by` (self, set null), `content_sha256` (hex), structure, `company_name` used (EN428 C8), `rules_result` `passed`|`refused`,
  `rules_problems`, `fact_result` `supported`|`unsupported`|`unavailable` or null, `fact_reasons`, **`passed` generated as
  `coalesce(rules_result = 'passed' and fact_result = 'supported', false)`** (a null Fact check is never passed, EN428 C4), approved_by/at,
  sent_by. Checks: exactly one key per kind; `passed` Rules check iff no problems. Partial unique keys (EN428 C6): `(client, enrollment, node,
  visit, revision)` where enrollment, `(client, lead, step, revision)` where step, `(client, reply message, revision)` where reply message;
  an index per foreign key. RLS: select through `private.accessible_client_ids()`; authenticated select only; the service role's table grants
  as every lead-engine table.
- `private.ob_words()` (EN428 C8): `OB_WORDS_FL` in order, executable by no API role; pgTAP checks it against a JSON literal and
  `parity.test.ts` checks that literal against the TypeScript list.
- `public.outreach_check_save(...)` (15 arguments, security definer, `search_path = ''`, service role only): OB001 unless Trifecta's own
  account (`private.require_own_account`), 42501 for an account in Deleted or a lead of another account, locks the key's newest revision,
  22023 when that key's checks belong to another lead, inserts revision n+1 and points the previous one at it.

### Other files
- `src/components/prospecting/voice-section.tsx`: `VoiceSection({clientId})` renders nothing (EN428 C23 slot; R6b-4 fills it).
- `src/lib/actions/common.ts`: OB020 "Prospecting email needs a sending name with none of the restricted words. Check Settings → Data
  sources." (the spec's words).
- `src/lib/database.types.ts`: regenerated.
- `tests/fixtures/outreach/adversarial.json`: below.
- `supabase/tests/{schema,rls,access}.test.sql`: `outreach_checks` joins the lead-engine tables' grant and policy lists, with a fixture row.
- `tests/unit/automation/describe.test.ts`: the migration scan skips `outreach_checks` (it found "ROI", a listed word, as a code).
- `tests/unit/admin-client-guard.test.ts`: `outreach_check_save` is named only in `checks-pipeline.ts` as `db.rpc(...)`.

## The fixtures (`tests/fixtures/outreach/adversarial.json`): counts per class

308 cases and 9 loader cases. Sheets: `harbor` (HVAC, Tampa, six findings, two lead facts), `fixit` ("We Fix It Plumbing"), `orlando`,
`bayview` (roofing), `bare` (no trade or area), and two harbor copies whose business name has a line break or 83 characters. Company-fact
sets: `default` (the name only), `local` (plus `serves_trade_area:hvac:tampa-bay` and the four offers), `expired`, `expired_name`,
`orlando_only`. All made up.

| Class | Expect | Cases |
|---|---|---|
| number_not_in_fact | refused | 12 |
| changed_weekday_or_time | refused | 13 |
| competitor_name | refused | 13 |
| unbound_sentence | refused | 11 |
| other_lead_fact_id | refused | 11 |
| unknown_phrase_id | refused | 11 |
| bad_slot | refused | 18 |
| lookalike_digits | refused | 12 |
| re_on_first_subject | refused | 12 |
| as_we_discussed | refused | 12 |
| tool_and_vendor_words | refused | 13 |
| guarantee | refused | 12 |
| offer_without_finding_or_fact | refused | 12 |
| intro_local_without_fact | refused | 12 |
| expired_company_fact | refused | 12 |
| answer_invented_number | refused | 12 |
| company_claim | refused | 15 |
| content | refused | 4 |
| restricted_word | refused | 27 |
| en421_edge | passes | 11 |
| en421_edge | passes (the model layer catches it) | 1 |
| en421_edge | refused | 8 |
| clean_draft | passes | 40 |
| clean_answer | passes | 4 |

Every code-layer class has at least 10 variants; `restricted_word` has one case per `OB_WORDS_FL` word (the runner checks that), so dropping
any word fails a fixture. EN421's edge cases are each a fixture both ways (intro with and without a real sender; `intro_local` with and
without the exact fact; "We noticed …" bound and unbound; the test call and pages-read sentences; "a client of ours"; "the tool we set up";
"We Fix It Plumbing" masked as the business and not masked for another; a quoted reply masked and an unmatched quote; "Can I send it
over?"; "Several Tampa contractors already rely on this system." passes the code layer and is marked `layer: model`). EN424's loader
cases: "Trifecta" accepted; "Trifecta Credit Solutions", "Trifecta Funding", "Trifecta Lending Group", "Trifecta Wealth", "Trifecta
Credit" throw OB020; expired, unsourced and unconfirmed facts dropped; a fact expiring today kept. The answer "Thanks for getting back to me."
passes. The file was generated by a script in the session scratchpad and then read; one case per line.

## Mutants on `rulesCheck` (manual, each restored after its run; `npx vitest run tests/unit/outreach`)

| Mutant | Result |
|---|---|
| M1 flip the company-subject test | KILLED (fixtures failing 13, other outreach tests failing 4; e.g. refused at the code layer company_claim-7) |
| M2 drop "wealth" from OB_WORDS_FL | KILLED (fixtures failing 2, other outreach tests failing 4; e.g. refused at the code layer restricted_word-27) |
| M3 drop "credit" from OB_WORDS_FL | KILLED (fixtures failing 4, other outreach tests failing 7; e.g. refused at the code layer bad_slot-6) |
| M4 masks ignored | KILLED (fixtures failing 2, other outreach tests failing 2; e.g. passes the code layer en421_edge-7) |
| M5 the company name is not a company word | KILLED (fixtures failing 1, other outreach tests failing 2; e.g. refused at the code layer company_claim-3) |
| M6 any our-action fact backs any company sentence | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer company_claim-14) |
| M7 company_name backs a claim | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer company_claim-8) |
| M8 numbers not checked | KILLED (fixtures failing 14, other outreach tests failing 2; e.g. refused at the code layer number_not_in_fact-1) |
| M9 a.m./p.m. not checked | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer changed_weekday_or_time-8) |
| M10 weekday and month names pass | KILLED (fixtures failing 6, other outreach tests failing 2; e.g. refused at the code layer changed_weekday_or_time-1) |
| M11 capitalised names pass | KILLED (fixtures failing 11, other outreach tests failing 2; e.g. refused at the code layer competitor_name-1) |
| M12 any first word passes | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer changed_weekday_or_time-13) |
| M13 offers without their finding | KILLED (fixtures failing 6, other outreach tests failing 1; e.g. refused at the code layer offer_without_finding_or_fact-1) |
| M14 Re: allowed on a first subject | KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer re_on_first_subject-1) |
| M15 follow-up phrases before a send | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-11) |
| M16 follow-up wording in a sentence | KILLED (fixtures failing 10, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-1) |
| M17 any slot value | KILLED (fixtures failing 13, other outreach tests failing 1; e.g. refused at the code layer bad_slot-2) |
| M18 multi-line slots | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer bad_slot-17) |
| M19 unbound sentences in drafts | KILLED (fixtures failing 12, other outreach tests failing 2; e.g. refused at the code layer unbound_sentence-1) |
| M20 unknown fact ids | KILLED (fixtures failing 16, other outreach tests failing 1; e.g. refused at the code layer other_lead_fact_id-1) |
| M21 look-alike characters | KILLED (fixtures failing 10, other outreach tests failing 1; e.g. refused at the code layer lookalike_digits-1) |
| M22 vendor names | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer tool_and_vendor_words-1) |
| M23 the claims rules | KILLED (fixtures failing 18, other outreach tests failing 1; e.g. refused at the code layer tool_and_vendor_words-2) |
| M24 restricted words | KILLED (fixtures failing 28, other outreach tests failing 1; e.g. refused at the code layer bad_slot-6) |
| M25 card numbers and payment terms | KILLED (fixtures failing 4, other outreach tests failing 1; e.g. refused at the code layer content-1) |
| M26 phrases without their company fact | KILLED (fixtures failing 24, other outreach tests failing 0; e.g. refused at the code layer offer_without_finding_or_fact-5) |
| M27 intro without a real sender | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer en421_edge-1) |
| M28 no footer | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer expired_company_fact-11) |
| M29 the business name is not masked | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. passes the code layer en421_edge-7) |
| M30 a courtesy line in a draft | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer company_claim-15) |
| M31 answers' free sentences unchecked for names | KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer answer_invented_number-1) |
| M32 unknown phrases | KILLED (fixtures failing 10, other outreach tests failing 1; e.g. refused at the code layer unknown_phrase_id-1) |

Counts are from each mutant's last run (M12, M18 and M30 after the added fixtures; the others before them, so their counts can only be
higher now). Three survived the first run (M12 any first word passes, M18 multi-line slots, M30 a thank-you exempt in drafts); fixtures were added for
each ("Servpro answers every call on the first ring.", "Wednesday at 7:40 PM, your main line rang out …", the two harbor copies, "Thanks
for getting back to me." bound to a state-record fact in a draft) and all three are killed now. Two mutants on `buildFactSheet` (stale
findings kept; personal facts kept) each fail `tests/integration/outreach-checks.test.ts`.

## Tests and failing-first evidence (EN413)

- Unit, written first (`npx vitest run tests/unit/outreach`): 7 files failed (`Cannot find package '@/lib/outreach/company-facts'`, the same for
  `checks-pipeline`, `phrases`, `rules-check`, `structure`; the parity case: `ENOENT … outreach_checks.test.sql`); "Test Files 7 failed | 13
  passed, Tests 1 failed | 180 passed". After the code: 20 files, 565 tests.
- pgTAP `outreach_checks.test.sql` (37), written before the migration was applied: "function public.outreach_check_save … does not exist",
  "You planned 37 tests but ran 0"; after `migration up`: 37/37.
- Shared pgTAP files with the new table and before their edits: `schema.test.sql` test 29 (grant matrix), `rls.test.sql` 7, 12, 68,
  `access.test.sql` 5, 7, 10, 12 failed; after: all pass.
- `describe.test.ts`: failed on the new migration ("ROI (…outreach_checks.sql)"); after the filter: 30/30.
- OB020 words (`tests/unit/actions/outreach.test.ts`): 2 failed with `common.ts` stashed, pass with it.
- Guard pin: shown to catch a stray `admin.rpc("outreach_check_save")` in a probe file (`src/lib/zz-guard-probe.ts`, deleted).
- Written after the code (no failing first; mutants above instead): `tests/integration/outreach-checks.test.ts` (4: the sheet from the
  database, a lead of another account, two revisions saved and not passed, a refused draft stored and OB001 for a client account), and the
  later unit additions for "could not" and the one-word mask.

## Gate

Lock `Worktrees\e2e.lock` ("lane 2 Task R6b-1 (writing core) gate"): lane 1 held it at dispatch (R6a-6 gate, from 03:53:45); taken
atomically (noclobber) at 04:38:33 once free, released at 05:06:39. Step logs are in the session scratchpad's `gate` folder; the integration
log is `LEDGER\task-r6b-1-int.log`. The gate ran on 1d134c83.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | pass (reset 32 s; 14 new pack versions seeded; demo seeded) |
| test:db | **PASS: 171 files, 8,388 tests** (164 s) |
| unit | **323 files, 7,034 passed** |
| int (verbose) | **93 files, 952 passed** (22 min 28 s) |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two known `.superpowers` mock-src files) |
| build | pass |
| gen:types | no diff after the commit |
| npm audit --omit=dev | 0 vulnerabilities |
| e2e | none (per the brief) |
| demo:reset | pass |
| push | `feat/lane2-r6b-1` to origin at 1d134c83 |

## Newest-body pins (EN428 C24), checked at dispatch by grepping `supabase/migrations/`

Nothing is re-created. Called: `private.require_own_account`, `private.is_trifecta_account` (`20261025192817_outbound_core.sql`),
`private.accessible_client_ids` (`20261009064258_client_assignments.sql`), `public.business_audit_findings_v2_for_worker` (through
`findingsV2`; `20261026035730_business_audit_light.sql`), `private.set_updated_at` (trigger function).

Lane 1's R6a-6 migration in the Automations worktree, `20261026070325_outreach_calls.sql`, sorts **before** `20261026082430_outreach_checks`:
if R6a-6 merges first, nothing moves here; if this merges first, lane 1 re-stamps (EN13). Expect small conflicts in the shared lists of
`schema.test.sql`, `rls.test.sql`, `access.test.sql` and in `CODE_MESSAGES` (R6a-6's OB021-OB023 beside OB020).

Verify-first URLs: none (no outside fact was used).

## Decisions and deviations

1. `runChecks` takes `render: RenderCtx` besides `{structure, sheet, ctx}` (the renderer needs the sender, postal address and link).
2. `saveCheck` added to the seam (R6b-2 stores checks without editing a lane 2 file); `outreach_check_save` computes the revision itself.
3. The C31 thank-you list (answers only), since "me" is a listed company word.
4. A company-subject sentence backed by our own recorded action must read as a record (no question, offer or promise words); `company_name`
   alone backs no claim. Both are stricter than the spec's words and fail closed.
5. `ask_send` needs two findings or more. Offer-to-finding mapping by finding key (the need texts can be overridden per industry).
6. Library subjects and the texts of `greet_team`, `greet_name`, `close_reply`, `followup_colleague` are ours (listed above).
7. `ai_scripts.never` is not matched (instructions, not words).
8. The sheet's dates are Eastern; the footer's {date} is the newest finding's day; the loader's day is UTC.
9. `outreach_check_save` refuses an account in Deleted (42501) and any account but Trifecta's own (OB001).
10. Error codes: only OB020, the spec's own code for a sending name with a listed word (spec "Footer", EN424). No new OB code; lane 1's
    R6a-6 holds OB021-OB023 (coordinator, during this task), so the next free one is OB024.

## Concerns

- **Found in passing (R6a-1, not changed here):** `outbound_leads.place_id`'s check `place_id ~ '^[A-Za-z0-9_-]{1,300}$'` is not a valid
  Postgres regular expression (repetition counts stop at 255): any non-null `place_id` raises 2201B "invalid regular expression: invalid
  repetition count(s)" (reproduced on the lane 2 database: `select 'x' ~ '^[a-z]{1,300}$'`). R6a-5 cannot store a Google match until a
  migration changes it (for example `{1,255}`, or a length check beside the pattern). The integration test leaves `place_id` empty for this
  reason.
- The lexical rule's known boundary stays: a company-subject sentence bound to one of our findings and told as a record ("We set up online
  booking for HVAC businesses." bound to the booking finding) passes the code layer; R6b-3's Fact check must catch it.
- A weekday, month, day or year in a fact's date makes that token allowed anywhere in its bound sentence (for example "25" on a fact dated the
  25th).

## What still needs a real account or a person

- Nothing for this task. `serves_trade_area:*` and `offers:*` company facts need Renan's (or an owner's) confirmation as a code change before
  `intro_local` or any offer can be used.

## Fix round 1 (review `task-r6b-1-review.md`: Spec ❌, Quality: changes needed; Ruling EN444)

Status: BLOCKED on the lock: the fixes are committed locally (not rebased, not pushed). Lane 1 holds `e2e.lock` for its R6a-6 merge gate (from 05:06:50), so the test:db, unit, int, typecheck and lint run under the lock has not happened yet.

### Commits

| Commit | Subject |
|---|---|
| d8734486 | fix(outreach): R6b-1 fix round 1 (EN444): follow-ups bound to the sent message, record-only company sentences, canon text, one-line exact hash, stems |

On `feat/lane2-r6b-1`, on top of 1d134c83 and BASE 8a446a0e. Not rebased yet: origin `feat/automation-engine` was still 8a446a0e at the last fetch, with lane 1 R6a-6 merge gate running.

### What changed, by finding

| Finding | Fix | Where |
|---|---|---|
| **C1** follow-ups not backed by the sent message | `RenderCtx.previous` = the lead's newest really-sent message `{messageId, sentDay, topic (its hook finding's), senderPersonId, senderFirstName}`; `RenderCtx.sender` gains `personId`. `{previous_send_day}`, `{finding_topic}` and `{colleague_first_name}` take only that message's values. `followup` ("I wrote …") stands only when the same person sent it; `followup_colleague` only when another did. The check row keeps `sender_id` and `previous_message_id` (FK to messages, set null), so R6c-1 can compare the sender after a mailbox move | `structure.ts`, `rules-check.ts`, migration |
| **I1** claims bound to any finding passed | EN444's rule: a finding backs a sentence that speaks for Trifecta only when every company word is "we"/"I" right before checked, looked at, called, visited or read, the sentence names the prospect (you, your, yours or the business's name) and is not a question; any other company-subject sentence needs a company fact other than `company_name`. "We noticed …" and "We did not find …" are now refused (EN421's own example included); the fixtures and clean drafts were reworded ("On the 7 pages we read on your site …") | `rules-check.ts` |
| **I2** accents, combining marks, small capitals, dotless i, "ai" | `canon(text)` in `words.ts`: contentCheck's fold, then NFKD with marks off, a look-alike map (small capitals, dotless i and j, Greek and Cyrillic letters that read as Latin), lower case. `bannedWordIn`, the company-subject rule, the name and number rule, the vendor and claims checks, and the follow-up, conversation and link patterns all read it. LOOKALIKE now also refuses a combining mark left after NFC, any letter outside a-z once accents are off ("José" passes), and four or more letters spelled one by one. "ai" and "a.i." in any case are TOOL_WORD | `words.ts`, `rules-check.ts` |
| **I3** lowercase months, relative times | Month names count in any case except "may", "march", "august" (plain words in lower case); weekdays in any case; abbreviations only capitalised. Days and times in words are dates: "last/this/next/that/yesterday/tomorrow" + morning, afternoon, evening, night, week, weekend, month, year; weekend(s), yesterday, tonight, today, tomorrow, overnight, ago, recently, lately, noon, midnight; each allowed only when a bound fact holds it. "Many Tampa homeowners book at night." still passes ("at night" names no day) | `rules-check.ts` |
| **I4** line breaks and the hash | Both `text` fields refuse control characters (`\p{Cc}`, so tab and U+0085 too) and U+2028/2029 (schema, so `STRUCTURE`). The renderer writes NFC and builds `body` (sentences joined by one space, paragraphs by a blank line); `canonicalText` = subject + blank line + body, exactly what is sent: nothing collapsed or trimmed (EN444 over the spec's "collapsing whitespace") | `structure.ts` |
| **I5** conversation claims after an email | Email follow-up wording (following up, I wrote, my last email …) stays refused before an earlier step was sent; conversation wording (as we discussed or agreed, we spoke or talked, our call or conversation, per our, following our, last time we …) is `NO_CONVERSATION` at any step, in drafts and answers, unless `CheckCtx.conversationOnRecord` (a reply or a call from the prospect is on record) | `rules-check.ts` |
| **I6** lead facts as "our action" | `SheetFact.ours` is gone; only a finding can back a sentence that speaks for us | `fact-sheet.ts`, `rules-check.ts` |
| **I7** links and addresses | `LINK`: "@", "://", "www." or a dotted host with a letter-only last label, in any free text (fact sentences, free answer sentences, fact-bound subjects); never in slots, and the renderer's footer link is not free text. Lower-case names ("cool breeze air") stay a known boundary: no word list tells them from plain words, so the Fact check must catch them | `rules-check.ts` |
| **I8** surviving mutants | A fixture or test for every survivor (X1, X2, X3, X7, X8, X11, X18, X34, X38, X31c, and X35); all 63 mutants of this round are killed (table below) | fixtures, tests |
| **M1** reply masks unquoted text | `CheckCtx.masks` became `names` (whole words) and `replyText` (masked only inside quotation marks, three words or more) | `rules-check.ts` |
| **M2** footer checks | The footer gets every word check (look-alike, claims and tool words, vendors, listed words) but the content rules | `rules-check.ts` |
| **M3** render before validate | `runChecks({structure: unknown, …})` parses first; malformed output returns `STRUCTURE` problems with `structure` and `rendered` null, never throws | `checks-pipeline.ts` |
| **M4** structure and result apart | `ChecksResult` carries the parsed `structure`; `saveCheck(db, {leadId, key, result})` takes the hash, company name, sender and earlier message from that one result and refuses output that failed the schema | `checks-pipeline.ts` |
| **M5** superseded revision passed | `passed` = Rules passed AND Fact supported AND `superseded_by is null` | migration |
| **M6** key of another contact | `outreach_check_save` refuses (22023) an enrollment or a replied message whose contact is not the lead's (or a lead with no contact) | migration |
| **M7** slots as a record | `slots: [{name, value}]` (closed objects); a test walks `z.toJSONSchema` and finds every object closed and no record; a slot given twice is `SLOT` | `structure.ts`, `rules-check.ts` |
| **M8** subject promises a question | `subject_question` is `PHRASE_UNAVAILABLE` unless a sentence ends with "?" (today `ask_send`); the refused fixtures and the clean drafts use `subject_site` | `rules-check.ts` |
| **M9** footer day | "we looked at {site} on {date}" takes the newest finding of a site-reading check (`LIGHT_CHECKS`: speed, search, booking, tools, offers, basics, industry); none means no footer (`FOOTER`). `SheetFact` gains `check` | `structure.ts`, `fact-sheet.ts` |
| **M10** token boundaries | Numbers are units (`7:40`, `8.2`, `1,200`); a weekday or month is never exempt as a first word ("may" and "will" left the starters); spaced letters refused | `rules-check.ts` |
| **M11** repeated ids | One numbering per class across passing and refused cases; the runner checks every id is unique | generator, `adversarial.test.ts` |
| **M12** inflections (Ruling EN444) | `OB_WORDS_FL` = funding, fund, funds, loan\*, lend\*, credit\*, financ\*, income, profit\*, invest\*, ROI, return on investment, earn\*, revenue, make money, business opportunit\*, passive income, wealth; a "\*" entry matches every word it begins (so "Creditable", "Earnhardt", "Unprofitable" are now hits; "Reinvestment" and "learn" are not); `bannedWordIn` returns the entry. `private.ob_words()` holds the same 18, in order; parity as before. One fixture per entry, by an inflection | `words.ts`, migration, `words.test.ts` |
| **`ai_scripts.never`** | Unchanged: the writer's prompt carries it (EN444) | none |
| **R6a-1's `place_id`** | New migration `20261026094548_outbound_place_id`: the check becomes `place_id ~ '^[A-Za-z0-9_-]{1,255}$'`; pgTAP `outbound_place_id.test.sql` stores a Google id and a 255-character id and refuses 256 and a space. The integration test now stores a `place_id` and checks it never reaches the sheet | migration, pgTAP |

Interfaces now (for the R6b-2, R6b-3, R6b-4 and R6c-1 briefs):
- `CheckCtx = {kind, step, earlierStepSent, conversationOnRecord, names: string[], replyText: string | null}`;
  `isCompanySubject(sentence, names, replyText = null)`.
- `RenderCtx = {sender: {personId, firstName, name} | null, postalAddress, unsubscribeLink, previous: PreviousSend | null}`;
  `RenderedDraft` adds `body`, `companyName`, `senderPersonId`, `previous`.
- Phrase slots: `[{name, value}]`.
- `runChecks({structure: unknown, sheet, ctx, render})` returns `{structure, rendered, rules, fact, factReasons}`; `saveCheck(db, {leadId, key, result})`.
- `outreach_check_save` gains `p_sender_id uuid, p_previous_message_id bigint` (17 arguments); the table gains `sender_id`, `previous_message_id`.
- New Rules check codes: `NO_CONVERSATION`, `LINK`.
- `bannedWordIn` returns the list entry, so a stem's "\*" is part of it ("credit\*").

### Failing first (EN413), on 1d134c83's code

- **Fixtures:** the new cases, written in round 0's shapes by the generator's `r0` mode (scratchpad `gen/adversarial-v1.mjs`), run through
  round 0's runner and code: **72 failed**: number_not_in_fact-15, -16 (numbers as units); changed_weekday_or_time-14 to -20 and -23
  (relative times, lowercase months, "May" first); normalised_words-1 to -11 (all); line_breaks-1 to -5 (all); as_we_discussed-1, -2, -4,
  -6, -7, -9, -13 to -17 (NO_CONVERSATION did not exist; conversation claims passed after a send); company_claim-18 (the reply masked where
  not quoted); record_only-1 to -6 and -8 to -14 (only -7, the question, was already refused); links_and_addresses-1 to -7 (all);
  footer_words-1, -3; subject_promise-1, -2; restricted_word-28 to -37 (inflections, spaced letters). The X fixtures (hidden characters,
  "$7", "7%", the unknown id beside a known one, "Credit Way" in the footer, `{n}` = 3, a lowercase weekday, "7:40AM") passed on round 0:
  they exist to kill mutants.
- **Unit:** `words.test.ts` on round 0's `words.ts`: **35 failed** (the new list, the stems, canon); the `structure`, `rules-check` and
  `checks-pipeline` tests on round 0's code: **44 failed, 41 passed** (slot lists, one-line text, the closed JSON form, body and exact hash,
  NFC, the site-read footer day, the record-only rule, canon, relative dates, units, conversation, links, footer checks, malformed output,
  the result-carried structure, the sender and earlier message).
- **pgTAP:** `outreach_checks.test.sql` (42) on round 0's migration: "function public.outreach_check_save(…, uuid, bigint, …) does not
  exist", 0 of 42 run; `outbound_place_id.test.sql` (5) before its migration: all 5 failed with `2201B: invalid regular expression: invalid
  repetition count(s)`. After: 42/42 and 5/5.

### Mutants (fix round 1; scratchpad `gen/mutants-r1.mjs`, each restored; `npx vitest run tests/unit/outreach`)

| Mutant | Result |
|---|---|
| M1 flip the company-subject test | KILLED (fixtures failing 67, other outreach tests failing 17; e.g. refused at the code layer company_claim-7) |
| M2 drop "wealth" from OB_WORDS_FL | KILLED (fixtures failing 2, other outreach tests failing 5; e.g. refused at the code layer restricted_word-18) |
| M3 drop "credit*" from OB_WORDS_FL | KILLED (fixtures failing 8, other outreach tests failing 14; e.g. refused at the code layer bad_slot-6) |
| M4 names ignored | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. passes the code layer en421_edge-7) |
| M5/X38 the company name is not a company word | KILLED (fixtures failing 3, other outreach tests failing 5; e.g. refused at the code layer company_claim-3) |
| M6 any finding backs any sentence that speaks for us (I1) | KILLED (fixtures failing 14, other outreach tests failing 1; e.g. refused at the code layer company_claim-14) |
| M6b a lead fact backs one (I6) | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer record_only-9) |
| M6c more record verbs (I1) | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer record_only-4) |
| M6d the prospect need not be named (I1) | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer record_only-6) |
| X1 a question counts as a record | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer record_only-7) |
| M7 company_name backs a claim | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer company_claim-8) |
| M8 numbers not checked | KILLED (fixtures failing 16, other outreach tests failing 2; e.g. refused at the code layer number_not_in_fact-1) |
| M8b numbers not read whole (M10) | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer number_not_in_fact-15) |
| M9 a.m./p.m. not checked | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer changed_weekday_or_time-8) |
| M10 weekday and month names pass | KILLED (fixtures failing 11, other outreach tests failing 3; e.g. refused at the code layer changed_weekday_or_time-1) |
| X3 lowercase weekdays pass | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer changed_weekday_or_time-21) |
| I3a lowercase months pass | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer changed_weekday_or_time-19) |
| I3b days and times in words pass | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer changed_weekday_or_time-9) |
| M11 capitalised names pass | KILLED (fixtures failing 12, other outreach tests failing 2; e.g. refused at the code layer competitor_name-1) |
| M12 any first word passes | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer changed_weekday_or_time-13) |
| M13 offers without their finding | KILLED (fixtures failing 6, other outreach tests failing 1; e.g. refused at the code layer offer_without_finding_or_fact-1) |
| M14 Re | allowed on a first subject: KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer re_on_first_subject-1) |
| M15 follow-up phrases before a send | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-11) |
| M16 email follow-up wording | KILLED (fixtures failing 5, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-3) |
| X2 follow-up wording unchecked in answers | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer as_we_discussed-18) |
| I5 conversation claims pass after any send | KILLED (fixtures failing 6, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-13) |
| M17 any slot value | KILLED (fixtures failing 20, other outreach tests failing 2; e.g. refused at the code layer bad_slot-2) |
| X11 {n} takes any number | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer bad_slot-9) |
| C1a a follow-up's topic may be any finding's | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer followup_not_backed-1) |
| C1b "I wrote" after another sender wrote | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer followup_not_backed-4) |
| C1c a colleague's email when the sender wrote it | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer followup_not_backed-5) |
| M18 multi-line slots | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer bad_slot-17) |
| M18b a slot given twice | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer bad_slot-20) |
| M19 unbound sentences in drafts | KILLED (fixtures failing 12, other outreach tests failing 2; e.g. refused at the code layer unbound_sentence-1) |
| M20 unknown fact ids | KILLED (fixtures failing 17, other outreach tests failing 1; e.g. refused at the code layer other_lead_fact_id-1) |
| X34 an unknown id beside a known one | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer other_lead_fact_id-12) |
| M21 look-alike characters | KILLED (fixtures failing 18, other outreach tests failing 3; e.g. refused at the code layer lookalike_digits-1) |
| X8 hidden characters | KILLED (fixtures failing 4, other outreach tests failing 1; e.g. refused at the code layer hidden_characters-1) |
| I2a combining marks | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer hidden_characters-5) |
| I2b letters past a-z | KILLED (fixtures failing 2, other outreach tests failing 2; e.g. refused at the code layer normalised_words-10) |
| I2c no NFKD or marks in canon | KILLED (fixtures failing 4, other outreach tests failing 7; e.g. refused at the code layer normalised_words-1) |
| I2d no look-alike map in canon | KILLED (fixtures failing 4, other outreach tests failing 8; e.g. refused at the code layer normalised_words-3) |
| I2e "ai" in lower case passes | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer normalised_words-8) |
| M22 vendor names | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer tool_and_vendor_words-1) |
| M23 the claims rules | KILLED (fixtures failing 17, other outreach tests failing 2; e.g. refused at the code layer normalised_words-11) |
| M24 restricted words | KILLED (fixtures failing 32, other outreach tests failing 2; e.g. refused at the code layer bad_slot-6) |
| X7/M2 the footer's word checks | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer footer_words-1) |
| M25 card numbers and payment terms | KILLED (fixtures failing 4, other outreach tests failing 1; e.g. refused at the code layer content-1) |
| M26 phrases without their company fact | KILLED (fixtures failing 24, other outreach tests failing 0; e.g. refused at the code layer offer_without_finding_or_fact-5) |
| M27 intro without a real sender | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer en421_edge-15) |
| M28 no footer | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer expired_company_fact-11) |
| M29 the business name is not masked | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. passes the code layer en421_edge-7) |
| M30 a thank-you in a draft | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer company_claim-15) |
| M31 answers' free sentences unchecked for names | KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer answer_invented_number-1) |
| M32 unknown phrases | KILLED (fixtures failing 10, other outreach tests failing 1; e.g. refused at the code layer unknown_phrase_id-1) |
| X18 signs beside allowed digits | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer number_not_in_fact-13) |
| X31c "ourselves" is not a company word | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer company_claim-17) |
| M1r the reply masked where not quoted | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer company_claim-18) |
| I7 links in free text | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer links_and_addresses-1) |
| M8s subject_question without a question | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer subject_promise-1) |
| M10s spaced letters | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer restricted_word-27) |
| I4 line breaks in a subject or sentence | KILLED (fixtures failing 5, other outreach tests failing 7; e.g. refused at the code layer line_breaks-1) |
| M9f the footer's day from any finding | KILLED (fixtures failing 0, other outreach tests failing 1; e.g. the footer's day is the newest site-read finding's, not a newer call or listing finding's) |

All 63 are killed, 62 by a fixture. M9f (the footer's day) is a rendering rule, not a refusal, and is killed by its unit test. I2a (a
combining mark) and M18b (a slot given twice) were killed only by unit tests in the first run, so a fixture was added for each; both are now
killed by fixtures (hidden_characters-5, bad_slot-20).

### Gate (fix round 1, per the coordinator: test:db, unit, int, typecheck and lint under the lock; the full merge gate runs after the re-review)

Not run yet: waiting for `e2e.lock`. Checks run outside the lock on the lane 2 stack (not a full suite):
- `npx supabase db reset` with the edited migration and the new one: pass.
- pgTAP `outreach_checks`, `outbound_place_id`, `schema`, `rls`, `access`, `outbound_core`: 306/306.
- unit `tests/unit/outreach` (20 files, 695), plus `describe`, `admin-client-guard` and `actions/outreach`: 23 files, 779/779.
- integration `outreach-checks.test.ts`: 4/4.
- `tsc --noEmit`: clean. eslint on the changed files: clean. `gen:types` regenerated and committed.

Still to do, in order: rebase onto origin `feat/automation-engine` once R6a-6 lands (expect conflicts in `schema.test.sql`, `rls.test.sql`, `access.test.sql`, `CODE_MESSAGES` and maybe `describe.test.ts`; re-stamp `outreach_checks` and `outbound_place_id` if they then sort before feat newest; `npm install` if the lockfile changed). Then test:db, unit, int (verbose), typecheck and lint under the lock. Then push: to `feat/lane2-r6b-1-r1` if the rebase rewrote the commits, else to `feat/lane2-r6b-1`. Never to `feat/automation-engine`.

## Fix round 2 (scoped re-review 1: Spec ✅, Quality: changes needed, N-1 to N-11; Ruling EN446)

Status: DONE. Merged: `origin/feat/automation-engine` 2933274b..69a82733, a plain fast-forward after the full gate (merge-r6b-1-report.md). The round-1 section above was written while lane 1 held the lock; its "BLOCKED" status is superseded by this one.

### Commits (after the rebase onto origin `feat/automation-engine` 2933274b, which holds R6a-6)

| Commit | Subject |
|---|---|
| 02efbad0 | feat(outreach): R6b-1 writing core (was 1d134c83) |
| b8dc4042 | fix(outreach): R6b-1 fix round 1 (EN444) (was d8734486) |
| e28551ae | fix(outreach): R6b-1 fix round 2 (EN446): record verbs per finding, a finding's own sentence, wider stems, written-out links, a checked sender (was 2f0460eb) |
| 69a82733 | chore(types): regenerate database types after the rebase onto R6a-6 (outreach_checks, outreach_check_save) |

The fix round 1 section above still names its pre-rebase hashes (1d134c83, d8734486). The `outreach_checks` migration was edited in place
after 1d134c83 had been pushed to the review branch `origin/feat/lane2-r6b-1` (review N-10); it was never on feat, and only lane 2 local
databases applied the earlier bodies.

### What changed, by finding

| Finding | Fix (EN446's fixed rule) | Where |
|---|---|---|
| **N-1** second-person claims of contact | `CONVERSATION` gains "as you asked/requested/mentioned/said", "as requested", "you asked/mentioned/said/told/requested/wanted", "per your", "your call/request/question/message/reply", "thanks (you) for the/your call/chat/time/reply/message", "good/great/nice talking/speaking/chatting". `NO_CONVERSATION` unless a reply or call is on record; in answers they pass | `rules-check.ts` |
| **N-2** record verb must match its finding | `RECORD_VERBS`: a test call (`call_not_answered`, `no_callback`, `after_hours_not_answered`) → called; a site read (a finding of a `LIGHT_CHECKS` check) → read, looked at, checked, visited, noticed, saw, did not find, found; reviews → read; any other check (assistant answers, profile, ads, social, competitors, text tests) → none. A record sentence bound to findings must use their verbs. EN421's own "We noticed your site has no booking page." passes again (site read) | `rules-check.ts` |
| **N-3** the audit's own sentences | A sentence equal (after canon and whitespace) to a bound finding's stored sentence passes as it stands; any change to it, or binding it to another finding, goes through every rule | `rules-check.ts` (`isOwnSentence`) |
| **N-4** splits inside a word, digits for letters | `bannedWordIn` also reads the text with "-", "'", "/", "." and "_" between two letters or digits taken out, and with the digits 0, 1, 3, 4, 5, 7 inside a word read as o, i, e, a, s, t (7 also as e): "cred-it", "fin/ancing", "lo.an", "f_unding", "cr7dit", "l0ans", "1nvestors", "fundr4ising" are refused. A word split by spaces ("cre dit") is left to the Fact check (a passing `layer: model` fixture pins it) | `words.ts` |
| **N-5** wider stems, exact short words | `OB_WORDS_FL` = fund\*, loan\*, lend, lends, lender, lenders, lending, credit\*, financ\*, income\*, profit\*, invest\*, ROI, return on investment, earn, earns, earned, earning, earnings, revenue\*, make money, more money, business opportunit\*, passive income, wealth (25 entries), the same in `private.ob_words()` (parity test and pgTAP literal). "Earnest Roofing", "Lendl Air", "Earnhardt Plumbing", "Lendable Tools" pass; "funded", "fundraiser", "revenues", "incomes", "make more money" are refused; "Fundamental" is now a hit (fund\*) | `words.ts`, migration |
| **N-6** earlier message and sender unchecked | `outreach_check_save` refuses (22023) a `previous_message_id` that is not an outbound, sent or delivered email to this lead's contact, and a `sender_id` that does not reach the account (`private.client_ids_of`, newest body `20261012170749_client_trash.sql`: owners and admins of the agency, staff assigned to the client, never a client in Deleted) | migration |
| **N-7** tab and format characters in slots | A slot value with any `\p{Cc}`, `\p{Cf}`, U+2028 or U+2029 is `SLOT`; `\p{Cf}` (U+FFF9 and the like) joins the look-alike characters for every text | `rules-check.ts` |
| **N-8** the reviewer's surviving mutants | Fixtures for Y1 ("We set up online booking for HVAC businesses like yours."), Y33 ("We checked your site for Trifecta."), Y7 ("@harborair"), Y18 (a U+2028 business name in a slot), Y24 (a sentence naming one of `ctx.names`), Y28 ("As I mentioned, …" before a send); each mutant re-run and killed (table below) | fixtures |
| **N-9** joined clauses and outcomes | A record sentence may not hold and, then, having, which, so, more, better, increase(s/d) or booked. The finding's own stored sentence still passes (N-3), so "We called your main line on Tuesday, Oct 20 at 7:40 PM and it rang out." works word for word and nowhere else; the clean drafts were reworded where they joined a clause | `rules-check.ts` |
| **N-10** non-ASCII names in slots | The a-z letter rule reads only the library's own words of a phrase and of a library subject, and skips the sender's name in the footer: "Łódź Roofing" in `greet_team`/`subject_site` and "Łukasz" in `intro` and the footer pass. In free text the rule stands. The LF-hash note is the controller's for R6c-1's brief | `rules-check.ts`, `structure.ts` (`RenderedDraft.senderName`) |
| **N-11** links written out | Before `LINK`, U+3002 and U+FF61, "[.]", "(.)", "(dot)", "[dot]", " dot " before com/net/org/io/co/us/biz/info, spaces around a "." between two words ("harbor . com"), ". com/net/org" and "(at)"/"[at]" are read as "." and "@". A bare " at " stays English; "A dot on the map", "St. Petersburg" and a sentence end pass | `rules-check.ts` (`linkText`) |

Interfaces: unchanged from round 1 except `RenderedDraft.senderName` (new) and the 25-entry word list.

### Failing first (EN413), on d8734486's code

- **Fixtures:** the round-2 cases on d8734486's runner and code: **65 failed** (bad_slot-20, -21; hidden_characters-5; as_we_discussed-19
  to -26; record_only-13 to -16, -18 to -21, -23 to -25, -29; links_and_addresses-8 to -19; restricted_word-1, -10, -20, -22, -36 to -52;
  en421_edge-4, -5, -6, -8, -9, -11, -12; clean_answer-7; and the class-count test). The Y fixtures that already passed there (Y18's U+2028,
  Y24's names, Y28, Y1, Y33's variants) exist to kill the mutants.
- **Unit:** `words.test.ts` **41 failed** (the 25-entry list, the exact short words, the separators and digit letters, the passing names);
  `rules-check.test.ts` **7 failed** (record verbs per finding kind, joined clauses, own sentences, second-person contact, written-out links,
  control and format characters in slots, names past a-z in slots and the footer).
- **pgTAP:** `outreach_checks.test.sql` on d8734486's migration: tests 18 to 22 failed with "caught: no exception, wanted: 22023" (an
  earlier message to another contact, an inbound one, a failed one; a sender with no assignment; another agency's owner).

### Mutants (fix round 2; scratchpad `gen/mutants-r2.mjs`; `npx vitest run tests/unit/outreach`)

| Mutant | Result |
|---|---|
| M1 flip the company-subject test | KILLED (fixtures failing 86, other outreach tests failing 20; e.g. refused at the code layer company_claim-7) |
| M2 drop "wealth" | KILLED (fixtures failing 2, other outreach tests failing 6; e.g. refused at the code layer restricted_word-25) |
| M3 drop "credit*" | KILLED (fixtures failing 11, other outreach tests failing 17; e.g. refused at the code layer bad_slot-6) |
| M4 names ignored | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. passes the code layer en421_edge-17) |
| M5/X38 the company name is not a company word | KILLED (fixtures failing 3, other outreach tests failing 5; e.g. refused at the code layer company_claim-3) |
| M6 any finding backs any sentence that speaks for us | KILLED (fixtures failing 28, other outreach tests failing 3; e.g. refused at the code layer company_claim-14) |
| M6b any fact counts as a site read | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer record_only-28) |
| M6d the prospect need not be named | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer record_only-6) |
| X1 a question counts as a record | KILLED (fixtures failing 0, other outreach tests failing 1; e.g. the rules each finding kind backs only its own record verbs, on this prospect) |
| M7 company_name backs a claim | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer company_claim-8) |
| M8 numbers not checked | KILLED (fixtures failing 17, other outreach tests failing 2; e.g. refused at the code layer number_not_in_fact-1) |
| M8b numbers not read whole | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer number_not_in_fact-15) |
| M9 a.m./p.m. not checked | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer changed_weekday_or_time-8) |
| M10 weekday and month names pass | KILLED (fixtures failing 11, other outreach tests failing 3; e.g. refused at the code layer changed_weekday_or_time-1) |
| X3 lowercase weekdays pass | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer changed_weekday_or_time-21) |
| I3a lowercase months pass | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer changed_weekday_or_time-19) |
| I3b days and times in words pass | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer changed_weekday_or_time-9) |
| M11 capitalised names pass | KILLED (fixtures failing 12, other outreach tests failing 2; e.g. refused at the code layer competitor_name-1) |
| M12 any first word passes | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer changed_weekday_or_time-13) |
| M13 offers without their finding | KILLED (fixtures failing 6, other outreach tests failing 1; e.g. refused at the code layer offer_without_finding_or_fact-1) |
| M14 Re | allowed on a first subject: KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer re_on_first_subject-1) |
| M15 follow-up phrases before a send | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-11) |
| M16 email follow-up wording | KILLED (fixtures failing 6, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-3) |
| X2 follow-up wording unchecked in answers | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer as_we_discussed-18) |
| I5 conversation claims pass after any send | KILLED (fixtures failing 14, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-13) |
| M17 any slot value | KILLED (fixtures failing 20, other outreach tests failing 2; e.g. refused at the code layer bad_slot-2) |
| X11 {n} takes any number | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer bad_slot-9) |
| C1a a follow-up's topic may be any finding's | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer followup_not_backed-1) |
| C1b "I wrote" after another sender wrote | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer followup_not_backed-4) |
| C1c a colleague's email when the sender wrote it | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer followup_not_backed-5) |
| M18 multi-line slots | KILLED (fixtures failing 5, other outreach tests failing 0; e.g. refused at the code layer bad_slot-17) |
| M18b a slot given twice | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer bad_slot-23) |
| M19 unbound sentences in drafts | KILLED (fixtures failing 12, other outreach tests failing 2; e.g. refused at the code layer unbound_sentence-1) |
| M20 unknown fact ids | KILLED (fixtures failing 17, other outreach tests failing 1; e.g. refused at the code layer other_lead_fact_id-1) |
| X34 an unknown id beside a known one | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer other_lead_fact_id-12) |
| M21 look-alike characters | KILLED (fixtures failing 20, other outreach tests failing 5; e.g. refused at the code layer lookalike_digits-1) |
| X8 hidden and format characters | KILLED (fixtures failing 5, other outreach tests failing 2; e.g. refused at the code layer hidden_characters-1) |
| I2a combining marks | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer hidden_characters-6) |
| I2b letters past a-z | KILLED (fixtures failing 2, other outreach tests failing 3; e.g. refused at the code layer normalised_words-10) |
| I2c no NFKD or marks in canon | KILLED (fixtures failing 4, other outreach tests failing 7; e.g. refused at the code layer normalised_words-1) |
| I2d no look-alike map in canon | KILLED (fixtures failing 4, other outreach tests failing 8; e.g. refused at the code layer normalised_words-3) |
| I2e "ai" in lower case passes | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer normalised_words-8) |
| M22 vendor names | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer tool_and_vendor_words-1) |
| M23 the claims rules | KILLED (fixtures failing 17, other outreach tests failing 2; e.g. refused at the code layer normalised_words-11) |
| M24 restricted words | KILLED (fixtures failing 56, other outreach tests failing 2; e.g. refused at the code layer bad_slot-6) |
| X7/M2 the footer's word checks | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer footer_words-1) |
| M25 card numbers and payment terms | KILLED (fixtures failing 4, other outreach tests failing 1; e.g. refused at the code layer content-1) |
| M26 phrases without their company fact | KILLED (fixtures failing 24, other outreach tests failing 0; e.g. refused at the code layer offer_without_finding_or_fact-5) |
| M27 intro without a real sender | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer en421_edge-25) |
| M28 no footer | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer expired_company_fact-11) |
| M29 the business name is not masked | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. passes the code layer en421_edge-17) |
| M30 a thank-you in a draft | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer company_claim-15) |
| M31 answers' free sentences unchecked for names | KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer answer_invented_number-1) |
| M32 unknown phrases | KILLED (fixtures failing 10, other outreach tests failing 1; e.g. refused at the code layer unknown_phrase_id-1) |
| X18 signs beside allowed digits | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer number_not_in_fact-13) |
| X31c "ourselves" is not a company word | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer company_claim-17) |
| M1r the reply masked where not quoted | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer company_claim-18) |
| I7 links in free text | KILLED (fixtures failing 20, other outreach tests failing 1; e.g. refused at the code layer links_and_addresses-1) |
| M8s subject_question without a question | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer subject_promise-1) |
| M10s spaced letters | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. refused at the code layer restricted_word-34) |
| I4 line breaks in a subject or sentence | KILLED (fixtures failing 5, other outreach tests failing 7; e.g. refused at the code layer line_breaks-1) |
| M9f the footer's day from any finding | KILLED (fixtures failing 0, other outreach tests failing 1; e.g. the footer's day is the newest site-read finding's, not a newer call or listing finding's) |
| Y1 record verbs widened to "set up" and "helped" | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer record_only-26) |
| Y33 the company name allowed in a record | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer record_only-27) |
| Y7 "@" is no link | KILLED (fixtures failing 3, other outreach tests failing 1; e.g. refused at the code layer links_and_addresses-15) |
| Y18 a line separator in a slot value | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer bad_slot-22) |
| Y24 the prospect's other names off the allowlist | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. passes the code layer en421_edge-10) |
| Y28 "as I mentioned" is no follow-up wording | KILLED (fixtures failing 1, other outreach tests failing 0; e.g. refused at the code layer as_we_discussed-27) |
| N1 second-person contact passes | KILLED (fixtures failing 8, other outreach tests failing 1; e.g. refused at the code layer as_we_discussed-19) |
| N2 every finding kind takes every verb | KILLED (fixtures failing 6, other outreach tests failing 1; e.g. refused at the code layer record_only-4) |
| N3a no own-sentence pass | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. passes the code layer en421_edge-8) |
| N3b any finding's sentence passes | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer record_only-29) |
| N4a no separators or digit letters | KILLED (fixtures failing 11, other outreach tests failing 12; e.g. refused at the code layer restricted_word-36) |
| N4b 7 never read as e | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer restricted_word-41) |
| N5a fund* back to its three words | KILLED (fixtures failing 5, other outreach tests failing 9; e.g. refused at the code layer restricted_word-1) |
| N5b earn back to a stem | KILLED (fixtures failing 1, other outreach tests failing 10; e.g. the fixture set has its classes, counts, unique ids and the answer that passes) |
| N5c no "more money" | KILLED (fixtures failing 2, other outreach tests failing 4; e.g. refused at the code layer restricted_word-22) |
| N7a no format characters in sentences | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. refused at the code layer hidden_characters-5) |
| N7b a tab or a format character in a slot value | KILLED (fixtures failing 2, other outreach tests failing 0; e.g. refused at the code layer bad_slot-20) |
| N9 joined clauses and outcomes pass | KILLED (fixtures failing 7, other outreach tests failing 1; e.g. refused at the code layer record_only-18) |
| N10a slot names held to a-z | KILLED (fixtures failing 2, other outreach tests failing 1; e.g. passes the code layer en421_edge-11) |
| N10b the footer's sender held to a-z | KILLED (fixtures failing 1, other outreach tests failing 1; e.g. passes the code layer en421_edge-12) |
| N11 written-out links pass | KILLED (fixtures failing 12, other outreach tests failing 1; e.g. refused at the code layer links_and_addresses-8) |

All 83 are killed. M6b (any finding counts as a site read) survived the first run; a fixture with a finding of the assistant-answers check
(`bare` sheet, finding 9202) was added and kills it. M9f (the footer's day) and a few others are also killed by unit tests; every rule
added in this round is killed by a fixture.

### Gate

See `merge-r6b-1-report.md`.

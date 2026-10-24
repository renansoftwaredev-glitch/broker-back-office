### Audit tool, Batch C (Task 0, Tasks 9–13): review

Package c0763c79..dbe73abe on feat/lane2-audit-c (9 commits, pushed), read against task-audit-c-brief.md, dispatch-common.md, audit-plan-refresh.md (§0, T9–T13, §2, §4), the spec and plan on feat, the report mock and the built screenshots, and rulings EN365–EN367, EN374, EN379 (C186, C187), EN396.

**Verdict: Needs fixes. 0 Critical, 3 Important (I1 and I2 are EN396's required fixes (4) and (7), ruled after the build), 13 Minor.**

## 1. Spec Compliance: ❌

Built to the brief and the refresh in almost every point. The gaps:
- EN396 (4) and (7) are required and not yet built (I1, I2).
- Spec §6: each save row prints its price "with its label (priceLabel), basis words and check date", and each gain shows "the formula and the sources". The builder computes `price_label`, but the page never prints it. Gain lines print no source numbers, and the headline tile drops "Assumption" (I2, I3).

⚠️ What I could not verify:
- **V18:** whether Claude Haiku 5.5 takes web search. The claude-api reference lists `web_search_20260209` only for the Opus and Sonnet lines and does not say whether Haiku 5.5 takes the basic `web_search_20250305`. The run falls back to Sonnet on a 400 (EN365), so cost is the only exposure.
- **V10:** the real Places and Anthropic response shapes. They wait for Renan's key.
- **V7:** whether a PDF the prospect keeps may show live Places data. It is in the lawyer packet.
- **The Google logo (C194, EN396 (1)).** The text "Google Maps" is at every width.
- **What I did not re-run:** int (audit-answers, audit-google), e2e and the full gate. The gate evidence is the implementer's: test:db 7,606, unit 6,196, int 885, e2e 460/460, audit 0.
- **What I did run, on 563xx only:**
  - Focused unit: 8 files, 91/91.
  - pgTAP business_audit_usage and business_audit_functions: 74/74.
  - One read-only catalog query, shown in the Strengths below.
  - Seven mutants, through a scratchpad vitest config that aliases one module to a mutated copy. The worktree was never changed.

## 2. Strengths

**C186 closed on both member paths.**
- `business_audit_findings_replace` and `business_audit_review` are service-role only. I checked this on the local DB: authenticated=false and anon=false for both, service_role=true.
- Each is re-created from its only body. The diff against 20261024010200 changes only the access line and `p_user_id`.
- Person findings are rebuilt on the server from stored rows. Observation values reach a sentence only as an integer, through `count`, or as a validated date, through `plainDate`, and `dayWords` would throw on text. A value stored through a direct RPC call therefore cannot carry words into a finding.
- The freeze builds and checks the report from the RLS read and sends only the reviewer's choices.
- `admin-client-guard` pins each service-role use after an RLS read or a member RPC.

**`business_audit_start` re-created correctly.**
- Re-created from its newest body (20261024011745). The diff is only the city, "Not on Google" and its fixed sentence, which uses the account's time zone.
- The old signature is dropped. The DB shows one signature: definer, `search_path=""`, authenticated only.
- aal2 holds through `require_client_access` → `accessible_client_ids`.
- Every caller is updated: the actions, both pgTAP files and the unit test. No script calls it.

**Access holds everywhere.**
- `hasAudits` is the own-account test, because `all_modules` is `setup->>'internal'` (client_entitlements, 20261022200537).
- Staff read entitlements through the RPC.
- Unassigned staff get a 404 through `getClient`.
- The print page sits in `(print)`, goes through `auditClient`, and calls `notFound` unless the audit is done. The proxy matcher covers `/clients/...`, and RLS needs aal2, so a session without MFA reads nothing.
- Next prefetch skips dynamic routes (`node_modules/next/dist/docs` "Linking and Navigating"), so the "Print report" links never bill Google.

**Google matches the refresh.**
- The masks bill Text Search Pro, Place Details Enterprise and Text Search Enterprise, with `pageSize`, no reviews and no photos.
- Every call is `no-store` with a 10 s timeout and answers with codes only.
- The usage meter counts through the member's session.
- The rate limit is 10 a minute per member, shared with the print strip.
- Demo agencies make no call.
- The live panel is client state, so the 10 s `router.refresh()` never asks Google again (C187).
- An integration test scans every table for marker values.

**The Anthropic call is correct against the claude-api reference.**
- Model ids are `claude-haiku-5-5` and `claude-sonnet-5-5`.
- `output_config.effort` "low" is valid on Haiku 5.5, whose default is medium.
- `fallbacks: "default"` with `server-side-fallback-2026-07-01` is sent only on Sonnet 5.5, the only form Sonnet 5.5 accepts. Haiku has no server-side fallback, and none is sent.
- `web_search_20250305` with `max_uses: 2`.
- The cost math is right:
  - Haiku tokens are 10/50 microcents, with the long-prompt tier.
  - A search is 1,000,000 microcents.
  - Tokens are priced at the model that answered.
- The run is gated on the cap only, and a partial failure still counts its spend.

**Signed uploads follow the vault pattern.**
- The path is built on the server: `<client>/<audit>/<uuid>.<ext>`.
- The bucket limits size to 5 MB and types to png, jpeg and webp.
- A table check ties `storage_path` to the row's client and audit, so no path traversal is possible.
- Downloads are 60 s signed URLs, issued after an RLS read.

**The rest.**
- Task 0's rule tests use a registry fixture.
- The deal section sits after `<ProposalSection`, well away from `<ContactAppointments`.
- The e2e covers the place step, Show Google data, person checks, freeze, one Letter page, a claims check of the printed text, axe and 390 px.

## 3. Issues

### Critical
None.

### Important

**I1 (EN396 (4), ruled after the build: required). The answer sentence's date is in UTC.**
- **Where:** `src/lib/business-audit/server.ts:211` passes `zone: "UTC"` to `answerFindings`.
- **Why it matters:** an audit run in the evening in America/Chicago prints the next day's date in "…on Oct 25, 2026, your business was not named…". The person checks and "Not on Google" print the account's day.
- **The same UTC date appears in three more places in this batch:**
  - the `no_faq` sentence, `answer-rules.ts:34` ("read Oct 24, 2026");
  - the report's `checked_on`, `report.ts:65,173` (`iso.slice(0, 10)` of `started_at`);
  - its source dates.
- **Fix:**
  - Read the client's `timezone` once in `runAnswers` with the `scopedDb` it already holds (`clients.timezone`), and pass it to `answerFindings` and `faqFinding`.
  - Take `checked_on` and the source dates in the account's zone; `reportInput` can load `clients.timezone` beside the agency name.
  - Add a unit test that fails on UTC: a `run_at` of 02:00Z with the zone America/Chicago gives the previous day.
- **Earlier batches:** the site, speed and certificate sentences (`dayWords`) are also UTC. Fix them in the same round or carry them; that call is the controller's.

**I2 (EN396 (7), ruled after the build: required, plus spec §6). `save_total` adds prices of different units, and the save table prints no unit at all.**
- **Mixed units are added up.**
  - `report.ts:140-141` sums every counted row's `price_cents`.
  - The catalog's countable rows mix "per user" and "per seat" (5 rows, `per_user: true`) with "flat" and "per plan" (42 rows). I read this from `software-prices.json`.
  - The glance tile then prints the sum as "$X a month counted savings" (`audit-report.tsx:107`).
- **No unit is printed.**
  - The table cell prints only `showValue(s.price)` (`audit-report.tsx:150`).
  - `price_label` is built at `report.ts:135` but never rendered. It holds `priceLabel`, the unit, the basis words and the check date.
  - So "$10" per seat, billed annually, reads like a flat monthly price. The mock reads "$10 a seat [5]", and spec §6 requires "its label (priceLabel), basis words (BASIS_WORDS) and check date".
- **Fix:**
  - Sum only rows with the same `unit` and `per_user`.
  - With more than one unit, either show the counted rows apart with no total, or set `save_total` to null and have the glance say "N tools counted, see the table".
  - Render `price_label`, or at least the unit and billing words, in the price cell.
  - Add to `auditFactsCheck`: a `save_total` whose formula mixes units is a blocker.
  - Tests: two counted tools of different units give no single sum; the rendered row contains its unit words.

**I3. Gain figures lose their sources and the Assumption label.**
- **Gain lines cite nothing.**
  - `audit-report.tsx:172` prints `cite(g.estimate.base.source)`, but `computeEstimate` returns `computed` values, which carry no `source`. Every gain line therefore prints its formula with sourced pack figures and no source number.
  - In the built report (design/built/audit-c/report-letter.png), "$1,398,833 × 1% ÷ 12 to $1,398,833 × 4% ÷ 12" cites nothing. The AmSpa source (5) is listed but never referenced, and source 6 (Zenoti median ticket) backs no figure on the page.
  - Spec §6 says a gain "shows conservative to base, the formula and the sources", and the mock has `[6]`.
  - The same hole lets an EN374-dropped pack source (`cite` → `?? 0`, `report.ts:146`) keep its input labelled "sourced" while its estimate still reads "Estimate". EN374 says that fact reads as an assumption.
- **The headline drops "Assumption."**
  - The glance tile (`audit-report.tsx:110-111`) prints the largest gain as "(estimate). Not a promise." even when that gain is the Assumption one the reviewer switched on. That is the e2e case and the built report.
  - The mock reads "(estimate, assumption)". This is the most prominent number on the page.
- **Why this is not caught:** `auditFactsCheck` only checks the computed Labelled (`report.ts:210-211`), so neither hole is refused.
- **Fix:**
  - **Gain rows.** Carry each gain's sources and labels from `computed.estimate.factors`: the cite numbers of the sourced factors, and an `assumption` flag.
  - **EN374.** Treat a factor whose cite was refused (source 0) as an assumption, so the gain becomes "Assumption" and stays hidden unless shown.
  - **Rendering.** Print the factors' citation numbers on the gain line, and "(estimate, assumption)" on the glance when the largest gain is an Assumption.
  - **Sources list.** Cite only the factors of the gains shown, so no orphan source fills the 10-line cap.
  - **auditFactsCheck.** A gain whose sourced factor has no source number in range is a blocker.
  - **Unit tests.** The med-spa faster-replies gain cites the AmSpa source. The glance says "assumption" for an Assumption gain.

### Minor

**Answer sample.**
- **M1, `answers.ts:68-75`. A refusal, a truncated answer or an empty answer counts as "not named".** A `stop_reason` of `refusal`, `max_tokens` or `pause_turn`, or empty text, is read as a real answer that did not name the business. Haiku 5.5 refusals have no server-side fallback (claude-api reference), so a declined question would print a false gap. **Fix:** treat any `stop_reason` other than `end_turn`, or empty text, as `AI_NO_ANSWER`; keep counting the spend.
- **M2, `answers.ts:23,43,98-104`. Request timeouts are not bounded by the worker's budget.**
  - Question 1 runs alone with a 60 s timeout, then questions 2 and 3 run with 60 s more. That can exceed the 90 s budget and the 120 s route. The comment "the three run at once" is not what the code does.
  - If the route is killed after Anthropic answered, `spend()` never runs. After the 150 s lock the claim marks the check CHECK_LOST: the spend is lost from the cap and the check's cost.
  - **Fix:** pass `notAfter` in and set each request's `timeout` from the time left, for example half of it for question 1.
- **M3, `server.ts:38,203`. The model label on partial-failure spend can be wrong.** `AI_MODEL_UNKNOWN` labels it Sonnet, although the cost was already priced at the model that answered (`readAnswer`). When Haiku answered, `ai_usage`'s per-model rows are wrong. **Fix:** carry the model on `AnswerError`.

**Google.**
- **M4, `report/page.tsx:26`. The printed report drops the live strip silently.** On a rate limit, a Google error or "not set up", nothing tells staff the PDF lacks the Google part. **Fix:** add a `data-print-hide` note.
- **M5, `actions/business-audits.ts:59` and `google.ts:107`. The place ID is not validated at the trust boundary.** It is taken from the browser as any text of 300 characters or fewer. Only `placeLive`'s regex guards the path, and no test pins it. **Fix:** add the same `PLACE_ID` regex in `startSchema` (and SQL), plus a test that a bad stored ID makes no call.

**Person checks.**
- **M6, `20261024155425:27`. `findings_replace` stores every row under `p_check_key`.** So `after_hours_not_answered`, whose registry check is `booking`, is stored under `response`. It groups under "Test call and text" and orders as response.
- **M7, `actions/business-audits.ts`. Two actions have no behaviour test.** `beginEvidenceUpload` and `evidenceFileUrl` are covered only by the ordering pin; neither has a unit test that a frozen or unreachable audit is refused before signing. A mutant that drops the client from `evidencePath`'s regex survives. The table's `storage_path` check still blocks it.

**Report.**
- **M8, unit fixtures.** Mutant H, a headline that is the sum of the gains shown, survives in the builder; `auditFactsCheck`'s headline rule backs it at freeze time. The cause is that the "gains are never summed" fixture yields one gain. **Fix:** use a fixture with two or more gains.
- **M9, `people.test.ts`.** Mutant J, a call back after 48 hours counted as a call back, survives. **Fix:** test that a call back at 72 hours still gives `no_callback`.
- **M10, `report.ts:65`. Source dates print as ISO.** They read "2026-10-24", while every sentence reads "Oct 24, 2026", as the mock does. The paper cut can also clip a gap's date ("…on Oct…"); cut before the date, or keep the date.

**Copy, accessibility and test gaps.**
- **M11, `audit-report.tsx:141`. The save table at 390 px is untested with rows.** It sits in `overflow-x-auto`, and the e2e had no priced tool, so it never ran axe on it. If it overflows, axe `scrollable-region-focusable` applies. **Fix:** add a priced-tool case to the 390 run, or give the wrapper `tabIndex={0}` with a label.
- **M12. The print route has no direct test for its 404s.** No test covers another agency or unassigned staff on `/report`; today the shared `auditClient` covers both by construction.
- **M13, `answers.ts:10`. Nit: a comment is wrong.** It says the business's name is sent. Only the category and the city go out, as the integration test pins.

## 4. Mutants run

Each mutant ran on a scratchpad copy; the worktree was never changed.

| Mutant | Result |
|---|---|
| A: EN374 save rule removed | Killed |
| I: test-call rate guard removed | Killed |
| C: NP branch | Equivalent: NP rows have no price |
| E: replies above the count | Equivalent in effect |
| G: `evidencePath` without the client | Survived; the DB check backs it |
| H: headline as a sum | Survived; `auditFactsCheck` backs it |
| J: call-back window ignored | Survived |

The implementer's own mutants (rate limit, own account, search cost, cap gate, `isProposalSource`, severity, `estimateShown`, the C186 grant) cover the money and access guards.

## 5. Assessment

**Task quality:** Needs fixes

**Reasoning:** Access, C186, the Anthropic and Google calls and the database changes are sound and well pinned. The report's money figures are not yet trustworthy:
- the savings total adds unlike units and prints no unit (EN396 (7));
- gains print sourced figures with no source and a headline without its Assumption label;
- the answer date is UTC (EN396 (4)).

All three are small, contained fixes in `report.ts`, `audit-report.tsx` and `server.ts` with unit tests.

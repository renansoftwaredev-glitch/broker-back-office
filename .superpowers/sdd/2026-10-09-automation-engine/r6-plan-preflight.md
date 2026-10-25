# R6 plan pre-flight conflict scan (2026-10-25)

Read-only scan of `docs/superpowers/plans/2026-10-25-r6-lead-engine.md` (808 lines, 22 tasks) before Task 1 is dispatched.

**Checked against:**
- the approved spec, revision 8 (EN426);
- the code at worktree HEAD 767db4b0.

**Repo facts I checked:**

| Fact | Where |
|---|---|
| `require_client_access` refuses the service role | `20261009064258_client_assignments.sql:106–113` |
| `private.email_hash` = sha256(lower(btrim(x))) | `20261013100629_resend.sql` |
| The messaging-settings save writes `holds` wholesale | `src/lib/actions/connections.ts:1797` |
| `messaging_settings` column grants for authenticated | `20261011050735_send_gate.sql:572–575` |
| The engine's wait kinds have no business days | `src/lib/automation/definition.ts:141–155` |
| No Excel reader in `package.json` | — |
| The plan's "newest body" files are the newest today | — |

Line numbers ("L123") are the plan's. "C" numbers point to the conflict list at the end.

**Already confirmed by the controller, not re-checked:** the renumbering, OB011, OB012, OB014 and BA008.

---

## A. Pairs of tasks that share a file or an interface

| # | Producer → consumer | What is produced | What is consumed | Finding |
|---|---|---|---|---|
| A1 | R6a-0 → R6a-2 | Trade ids and the runner decision, in the report (L119) | `OVERTURE_TRADES: Record<Trade,string>` with `law` (L207) | OK: five ids in both. |
| A2 | R6a-0 → R6a-5 | Counts per area (L107) | Coverage-plan defaults | OK. |
| A3 | R6a-1 → R6a-2 | `private.place_records`, `private.licence_records` (L141) | Import functions write them (L196) | OK. |
| A4 | R6a-1 → R6a-4, R6a-5 | `isFreeMail`, `FREE_MAIL_DOMAINS` in TS (L158). The SQL `outbound_block_add` also needs the list (L150) | `FoundAddress.freeMail` (L284); `dedupeKey` ignores free-mail (L384) | **C9**: the list lives in two places (SQL and TS). R6a-4 must import `isFreeMail`, not keep its own copy. |
| A5 | R6a-1 → R6a-5, R6c-3 | `private.outreach_blocked(client,email,domain,phone)`, canonical forms inside (L145) | Pipeline "clean" (L369); the gate's block step (L611) | Signature OK. **C9**: the canonical form exists in SQL, in TS (`normaliseAddress`, L284) and in the existing `email_hash`, which keeps a trailing dot. |
| A6 | R6a-1 → R6a-6, R6c-3, R6d-1 | Only the people's function `outbound_block_add` (L144) | Do-not-call (L530), unsubscribe (L611), stop and spam replies with platform scope (L677) | **C29**: no service-role block writer exists, and erasure does not write the platform block the spec requires. |
| A7 | R6a-1 → R6a-6 | `state_settings {texas_prospecting, florida_first_calls}` (L143) | OB016, OB019 (L530) | **C1**: "first calls" contradicts EN425. **C7**: grants. |
| A8 | R6a-1 → R6c-3 | `holds.outreach` inside `messaging_settings.holds` (L143) | Gate step "Stop all outreach" (L611) | **C7**: `connections.ts:1797` rewrites `holds` on every settings save, which erases the key. |
| A9 | R6a-1 → R6c-3, R6c-4 | `outbound_run_move` (L144) | Start refusals: postal address, sequence, readable mailbox, seed test (spec; L611) | **C12**: lane 1 would have to edit lane 2's function. |
| A10 | R6a-1 → R6a-7 | `saveRun`, `moveRun`, `decideLead`, `eraseLead`, `addBlock`, `saveStateSetting` (L158) | Screens (L470) | OK, except paid-data actions are missing (**C18**). |
| A11 | R6a-2 → R6a-5 | `overtureRowToPlace` skips at import (L207, L209) | Review Focus 1 pinned to findDay (L41, L386) | **C22**: malformed rows never reach findDay. Split the test. |
| A12 | R6a-2 → R6a-5, R6d-1 (and the jobs R6a-6 and R6c-4 need) | `/api/outreach-worker/route.ts` (L201) | `find` job (L377), `poll` job (L671, lane 1); callback watch, DNC, health and gates have no job owner | **C13**: a file shared across lanes that is not on the append-only list. |
| A13 | R6a-3 → R6a-5 | `startLightAudit(db: ScopedDb,…)`, `findingsV2(supabase,…)` (L243) | `findDay(db: ScopedDb,…)` worker (L382) | **C2**: both wrap people's functions that refuse the service role. |
| A14 | R6a-3 → R6b-1 → R6b-2 | `findingsV2` → `buildFactSheet` (L319) | Engine draft step, service role (L501) | **C2**, as above. |
| A15 | R6a-3 → R6d-2 | `business_audit_start` (full) | "A full audit starts" on a reply (L692) | **C2**, and **C28**: person tasks with no person to own them. |
| A16 | R6a-4 → R6b-1 | `OB_WORDS_FL`, `bannedWordIn` (`words.ts`, L284) | Rules check (L321) | OK. The Needs column (L58) and the graph (L87) leave out R6a-3 and R6a-4 (**C16**). |
| A17 | R6a-4 → R6c-2, R6c-3 (lane 1) | `bannedWordIn` | Sender's first name at connect (L582); footer (L623) | OK: lane 1 imports a lane 2 file, which is consuming, not editing. |
| A18 | R6a-4 → R6a-5 | `prescreen`, `confirmOwnSite`, `findAddresses(pages)`, `hasMx` | Pipeline steps 4–8 | `findAddresses` is said to "read" (L269), but it is pure over pages and no producer fetches the contact and privacy pages: add `readSitePages(url, reader)`. **C26**: each site is fetched twice (finder and light audit). |
| A19 | R6b-1 → R6b-2 | `draftStructureSchema`, `rulesCheck`, `outreach_checks`, `buildFactSheet` (L335) | `ai_draft` outreach mode (L501) | `buildFactSheet` has no signature under Interfaces. **C4**: "passed" before any Fact check. |
| A20 | R6b-1 → R6c-1 | `outreach_checks.content_sha256` and result columns | `message_begin` accepts "a passed check" (L559) | **C4**. |
| A21 | R6b-1 → R6b-4 | `outreach_checks`, unique per (enrollment, node, visit) (L351) | Every edit re-runs the checks (L744) | **C6**: the unique key blocks a new check row for an edited draft. |
| A22 | R6b-1 → R6d-2 | `rulesCheck(s, r, sheet, ctx)` refuses a sentence with no phrase id or fact id | Answers' free sentences (L692; EN418 Screen decision 7) | **C31**: no "answer" mode exists, so a clean free sentence would be refused. |
| A23 | R6b-2 → R6b-3 | `AiKind 'fact_check'` (L501) | `factCheck` (L719) | Kind OK. **C5**: nothing wires `factCheck` into the draft flow without editing lane 1's `step.ts`. |
| A24 | R6b-2 → R6a-5, R6a-7, R6c-3 | Drafts only inside workflow `ai_draft` steps after enrollment (L501) | First email shown and approved with the lead (L472, L485); release then enrols (L611) | **C3**: first-email drafting has no owner, and step 1 would draft a second time. |
| A25 | R6b-2 → R6a-8 | "Win-back, 2 emails" template (L501) | Win-back screen (L405) | **C17**: no task starts a win-back run. |
| A26 | R6b-2 templates ↔ engine | "Waits 3 and 4 business days" (L501) | Engine wait kinds | **C10**: no business-day wait exists. |
| A27 | R6c-1 → R6c-3 | `messages.purpose='outreach'`, `check_id`, `mailbox_id`, OB010 (L559) | Gate content step (L611) | OK. |
| A28 | R6c-2 → R6c-3, R6c-4, R6d-1 | `sender_mailboxes` (readable, health, paused_reason per spec Data), `sendFromMailbox` (L594) | Gate step "readable mailbox"; OB011 pause (L638); history polling (L665) | **C32**: OB011 is assigned to R6c-4, but the gate is R6c-3's. |
| A29 | R6c-3 ↔ R6c-4 | `sender_mailbox_take` with the caps 25, 50, 100 (L621) | `capFor` ramp 0–25 and halving when slowed (L647) | **C9**: the ramp and slow-down caps live in TS and in SQL. |
| A30 | R6c-4 → R6e-1 | Person-time rate (default $25) (L638) | `costPerBookedCall(money, minutes, ratePerHour, booked)` (L793) | **C21**: units mixed (cents and dollars). |
| A31 | R6b-3 → R6d-2 | `factCheck` | Answers must pass the Fact check (L692) | **C4**: R6d-2 (#18) runs before R6b-3 (#19). |
| A32 | R6a-6 ↔ R6d-2 | OB019 "a booked Florida prospect allowed" (L544) | "Trifecta never dials the booked Florida prospect while the setting is off" (L704) | **C1**: the two tests contradict each other. EN425 governs. |
| A33 | R6a-6 ↔ R6a-7 | `call_start p_purpose` (L530) | Lead drawer's Test call and call-back watch (spec Screens; mock) | **C14**: no owner, and the component sits in the other lane's tree. |
| A34 | R6b-4 ↔ R6c-4 | Voice settings (L744) | Settings → Sending sections (L643) | **C23**: one page built from two lanes. |
| A35 | R6a-9 → R6a-7 | Paid notice, `estimatePaidCost` (L454) | Turn-on form, connect provider (L472) | **C18**: no `enablePaidData` or provider-connect action is produced. Using `connections` would touch shared connector code. |
| A36 | Many → `messaging_settings` | R6a-1 (`state_settings`, `holds.outreach`), R6a-9 (`paid_monthly_cap_cents`), R6c-3 and R6b-4 (`postal_address`, `outreach_voice`), R6c-4 (rate) | Existing column grants let owners and admins update `holds` directly | **C7**: no new column may join authenticated's update grant unless it is meant to. `state_settings` must be writable only through `state_setting_save`, with its document. |
| A37 | R6a-8 → engine | `contacts_in_segment` re-created (L407) | Engine trigger filters | OK; `workflows.spec.ts` is in the gate (L424). |
| A38 | Codes, all tasks | OB001–OB005, OB010–OB020, BA008 | Global constraint "OB001–OB020" (L32); spec pgTAP "OB001–OB020" | **C30**: OB006–OB009 are never assigned. |
| A39 | Append-only files | `common.ts`, `test-override.ts` (R6a-2, R6a-9), `nav.ts` (R6a-7, R6a-8), guard test, `go-live.md` (R6a-2, R6c-2), `tests/integration/mocks/gmail.ts` (R6c-2, R6d-1, both lane 1) | — | OK, as listed at L80. |

## B. Each task: internal agreement, spec agreement, and defects a reviewer would flag

| Task | Agrees with itself? | Agrees with the spec? | Reviewer defects |
|---|---|---|---|
| 1 R6a-0 | Commits a probe that imports `@duckdb/node-api` (L124) before the dependency ruling (L12); the gate's typecheck (L128) then fails | Q8 decided A: OK | **C20**: the preview deploy (L105, L122) is a push or deploy that needs Renan's OK (EN383; "ask for pushes"). |
| 2 R6a-1 | The tests match the Do list | EN416 and EN419 flags OK. Missing: erasure writes a platform block (spec Stops). The area-name banned-word check at save (spec L398) cannot be done here, because `words.ts` arrives in R6a-4 | `place_records` refusal is tested only as a schema privilege (L166), not OB018. `holds.outreach` (**C7**). SQL and TS duplicates (**C9**). |
| 3 R6a-2 | `parseCslb(ArrayBuffer)` and `cslb.xls` (L201, L207) have no parser in the repo | EN416: Texas rows import while off, OK. TDLR CSV never fetched, OK | **C19**: implies a new dependency. |
| 4 R6a-3 | Interfaces use `ScopedDb` and `supabase` against people's functions | EN414 points 1–8 OK; BA008 OK | **C2**. The integration test (L248) checks only that 5 person checks are absent, not that `profile` and `competitors` are: assert exactly the 7. "Cannot be printed" has no test or file. |
| 5 R6a-4 | `findAddresses` "reads" but is pure (L269 against L284) | Steps 4, 5 and 8 OK; the EN424 skip on business name and domain OK | Double fetch with the light audit (**C26**). |
| 6 R6b-1 | The test calls `loadCompanyFacts(now, [...])` (L339); the interface has one argument (L335) | Adds `greet_plain` (L318), which is not in the spec's phrase list. EN418, EN421 and EN424 OK | **C6** unique key; **C31** no answer mode; **C4** "passed"; **C8** `company_name` not visible to SQL. |
| 7 R6a-5 | Reads `findingsV2` through a people's function from the worker | Spec step 10 (draft each finished lead) has no owner | **C2**, **C3**, **C22** (Review Focus 1 ownership). |
| 8 R6a-8 | OK | Rules (L409) apply `OB_WORDS_FL` to win-back drafts; the spec scopes it to outreach (EN419) | **C15**: it would refuse funding and credit clients' own win-back. **C17**: no Start. |
| 9 R6a-9 | The OB014 and OB012 tests match the Do list | EN415 OK | **C18**: no turn-on or connect action; `connections` is shared. |
| 10 R6a-7 | The e2e approves first emails (L485) that nothing has drafted yet | Screen decisions 1, 4, 5, 11, 13, 14 OK. The drawer's Test call (spec Screens) is not in Do (L472) | **C3**, **C14**. |
| 11 R6b-2 | "Up to 1.3 attempts" (L501) | Templates' business-day waits do not exist in the engine | **C11**: 1.3 is the cost model's average, not a retry limit. **C10**. **C5**: no seam for R6b-3. |
| 12 R6a-6 | OK | EN425: the test "booked Florida prospect allowed" (L544) is wrong | **C1**. Callback-watch and DNC jobs have no worker owner (**C13**). |
| 13 R6c-1 | OK | OK | Its test must add "Rules check passed but Fact check missing is refused" (**C4**). |
| 14 R6c-2 | OK | Tenancy ADR and the Internal app for both scopes: OK | — |
| 15 R6c-3 | "Start refuses without a postal address" (L611) needs lane 2's `outbound_run_move` | EN424 OB020 needs `company_name` in SQL (**C8**) | **C12**, **C7**. |
| 16 R6c-4 | `cohortMaturesAt(firstEmailAt)` = +17 business days (L647) ignores follow-ups held up to 5 business days | EN420 judges each lead "finished its sequence … plus 10 business days" | Compute from each lead's last step or stop. **C9** (ramp caps), **C32**, **C23**. |
| 17 R6d-1 | Modifies lane 2's worker route (L671) | OK | **C13**. |
| 18 R6d-2 | Requires the Fact check; R6b-3 comes later | EN418, EN425 OK. `answerDueAt` should reuse `src/lib/conversations/hours.ts` | **C4**, **C28**, **C9** (business days), **C1**. |
| 19 R6b-3 | OK | Eval 7 × 30 = 210 and 3/n: OK | **C5**: cannot plug into `step.ts` in its lane. |
| 20 R6b-4 | Editor saves and approvals need engine calls | Screen decisions 2 and 4 OK | **C5**, **C6**, **C23**. |
| 21 R6d-3 | Test "lands unmatched in Needs you" (L771) | Win-back replies belong in the client's Conversations; "Needs you" is the prospecting board | Change the wording (**C27**). |
| 22 R6e-1 | `costPerBookedCall(54_00, 35*22, 25, 3.1)` mixes cents and dollars, and asserts "about" | Screen decision 15 rows OK | **C21**: weak, mixed-unit test. |

## C. Lane split: tasks 1–10 and 19–20

None of these tasks lists a lane 1 file. The check is: does the listed work force an edit to calendar, booking, `call_start`, `send_gate`, `message_begin`, `messages`, `src/lib/ai/step.ts` or `src/lib/automation/**`?

| Task | Files it lists | Forbidden file listed? | Work that forces a lane 1 edit |
|---|---|---|---|
| 1 R6a-0 | `scripts/spikes/overture-probe.ts`; temporary `/api/spike/overture` | No | None (see **C20** for deploy permission). |
| 2 R6a-1 | migration, `src/lib/outreach/*`, `src/lib/actions/outreach.ts`, `common.ts`, the three SQL test files | No | `holds.outreach` collides with `src/lib/actions/connections.ts` (**C7**). Start checks would later need lane 1 (**C12**). |
| 3 R6a-2 | `sources/*`, `imports.ts`, worker route, migration, fixtures, mocks, `test-override.ts`, guard test, `go-live.md` | No | None. |
| 4 R6a-3 | `src/lib/business-audit/*`, migration, tests | No | None. |
| 5 R6a-4 | `src/lib/outreach/site/*`, `words.ts` | No | None. |
| 6 R6b-1 | `src/lib/outreach/*`, migration, fixtures | No (imports `contentCheck` from `src/lib/automation/content.ts`, which is read-only use) | None. |
| 7 R6a-5 | `pipeline`, `tiers`, `dedupe`, `coverage`, migration, worker route | No | First-email drafting needs the engine's AI kind (**C3**). |
| 8 R6a-8 | `segments/schema.ts`, `winback.ts`, migration, page, `nav.ts` | No (`contacts_in_segment` is used by the engine but is not on the list) | Starting win-back needs the engine (**C17**). |
| 9 R6a-9 | `paid/*`, `pipeline.ts`, `test-override.ts`, `common.ts` | No | Using `connections` would touch shared connector code (**C18**). |
| 10 R6a-7 | prospecting pages, components, data-sources page, `nav.ts`, demo scripts | No | Approving the first email needs the engine's approval decision (**C3**, **C5**). |
| 19 R6b-3 | `fact-check.ts`, eval script, fixture | No (imports `runAiStep`, which is read-only use) | Wiring the Fact check into `ai_draft` needs `src/lib/automation/step.ts` (**C5**). |
| 20 R6b-4 | review pages, editor components, e2e | No | Saving an edit and approving it needs the engine's approval (**C5**, **C6**). |

**Result:** the file lists hold the lane split. Four functional seams (C3, C5, C7 and C17) would push lane 2 into lane 1 files unless lane 1 provides those seams first. In the other direction, lane 1 tasks edit lane 2's worker route and `outbound_run_move` (C12, C13), which the spec's rule "No task edits a function another lane owns" also forbids.

## D. Conflicts and proposed rulings

| # | Plan line | Conflict | Proposed ruling |
|---|---|---|---|
| C1 | L544 (R6a-6 test), L530, L143 | "A booked Florida prospect allowed" contradicts EN425 (spec L397, L608, L760) and R6d-2's test (L704). | OB019 refuses every Trifecta-dialled sales call to a Florida prospect while the setting is off, booked or not. Change L544 to "a booked prospect is refused too". Rename `florida_first_calls` to `florida_sales_calls`. |
| C2 | L243, L369, L382, L501, L692 | `startLightAudit` and `findingsV2` wrap people's functions (`require_client_access` refuses the service role); the worker and the engine call them as the service role. | R6a-3 adds one private implementation (`private.business_audit_findings_v2`, `private.business_audit_start_as_system`) with the public functions as thin wrappers. The TS takes `ScopedDb`. |
| C3 | L369, L472, L485, L501, L611 | Spec step 10 and Screen decision 2 (the first email is drafted and approved with the lead) have no owner. The engine drafts only after enrolment, so step 1 would draft a second time. | R6b-2 exports `draftOutreachForLead(db, leadId, step)`, which findDay calls once R6b-2 has merged. A workflow's step 1 sends the lead's approved first-email check without re-drafting; steps 2–3 use `ai_draft` → approval. R6a-7's email preview and Approve wait for R6b-2. |
| C4 | L515, L559, L692, L719 | A check is "passed" on the Rules check alone, so outreach could send between #13 and #19. R6d-2 (#18) needs the Fact check from R6b-3 (#19). | `outreach_checks.passed` = Rules check passed AND Fact check supported, enforced in SQL. A null Fact-check result is never passed, so nothing sends before R6b-3. R6c-1 tests that. R6d-2's Needs gains R6b-3. |
| C5 | L719, L744, L76 | The Fact check must run inside `ai_draft`, and editor saves and approvals go through the engine. Both are lane 1 code. | R6b-2 adds the seam: `src/lib/outreach/checks-pipeline.ts` (owned by lane 2) called from `step.ts`; it ships with the Rules check only and the Fact check "pending". It also adds people's definers `outreach_draft_revise(p_client,p_check,p_structure)` and `outreach_draft_approve(p_client,p_check)`. R6b-3 and R6b-4 then stay in lane 2. |
| C6 | L351, L744, L694 | Unique (enrollment, node, visit) blocks re-checks after an edit; answers have no enrollment. | Unique (enrollment, node, visit, revision) plus `superseded_by`. `message_begin` uses the newest passed revision. Answers are keyed by the message replied to plus a revision. |
| C7 | L143; `connections.ts:1797`; `send_gate.sql:572–575` | `holds.outreach` is erased by the existing settings save. New `messaging_settings` columns risk joining authenticated's direct update grant, which would let `state_settings` bypass the document rule. | A separate `messaging_settings.outreach_stopped` column, written only by a definer and created by R6c-3 (the gate owner). `state_settings` and the paid cap get no authenticated column grant. |
| C8 | L611, L623, L317 | The gate must check `company_name` (OB020), which lives only in TS. SQL would need a second word list. | R6b-1 records `company_name` on each `outreach_checks` row. One SQL list, `private.ob_words()`, plus a parity test with the TS `OB_WORDS_FL`. |
| C9 | L145, L150, L158, L284, L621, L647, L702 | The same logic is written twice: the free-mail list, the canonical address form (and `email_hash` keeps a trailing dot), the ramp and slow-down caps, and business-day maths (with the existing `businessDaysReach` in `src/lib/hq/flags.ts` and `src/lib/conversations/hours.ts`). | One source each: SQL for the free-mail list and `private.email_canonical()` (used before `email_hash`), with a shared fixture run by Vitest and pgTAP; R6c-4's health job writes `sender_mailboxes.cap_today`, which `sender_mailbox_take` reads; one `src/lib/time/business-days.ts` built on `hours.ts`. |
| C10 | L501 | The templates' "3 and 4 business days" waits cannot be expressed: the engine's waits are duration, until, record, event or recurring. | R6b-2 adds a `business_days` wait kind (with tests and the publish check) using C9's helper. Otherwise the spec must accept calendar days plus the Mon–Fri window, and gate 2's "17 business days" changes. |
| C11 | L501 | "Up to 1.3 attempts" is not a count. | At most 2 attempts per draft (one retry after a Rules-check refusal or bad tool output), each logged. 1.3 stays the cost model's average [A]. |
| C12 | L144, L611 | Start refusals (postal address, valid sequence, a readable mailbox with a passed seed test) need lane 1's columns inside lane 2's `outbound_run_move`. | R6a-1 creates `private.outbound_start_problems(p_client,p_run) returns text[]` (returns `{}`), called by the move. Its ownership passes to lane 1, which re-creates it in R6c-3 and R6c-4. |
| C13 | L201, L377, L671 | The worker route is edited by both lanes, and the callback, DNC, health and gate jobs have no owner. | R6a-2 makes the route a dispatcher over `src/lib/outreach/jobs/index.ts`. Each job is its own file owned by its task, and the registry goes on the append-only list. Add the `callback` and `dnc` jobs to R6a-6, and `health` and `gates` to R6c-4. |
| C14 | L472, L538 | The drawer's Test call and call-back watch (spec and mock) have no owner; R6a-6 cannot edit lane 2's components. | R6a-7 builds the button and panel, which show only once `call_start` accepts `p_purpose` (after R6a-6). R6a-6 keeps the SQL and the dialer. |
| C15 | L409 | `OB_WORDS_FL` is applied to win-back drafts, which would refuse funding and credit clients' own customer email. | `OB_WORDS_FL` applies only to purpose `outreach` (EN419). Win-back keeps the existing marketing checks with the pack's context. |
| C16 | L58, L87, spec L398 | The area-name banned-word check at run save has no owner, and R6a-1 runs before `words.ts` exists. The Needs column and graph leave out R6a-3 and R6a-4 for R6b-1. | R6a-4 adds the area check to `saveRun`, with a test. Fix R6b-1's Needs to read R6a-1, R6a-3, R6a-4. |
| C17 | L405 | No task starts a win-back run (copy the template, enrol the emailable contacts). | Add `startWinback(client, filter, templateKey)` to R6b-2 (lane 1). R6a-8's screen calls it once R6b-2 has merged. |
| C18 | L437, L472 | No `enablePaidData` or provider-connect action is produced. Storing the provider in `connections` would touch shared connector code. | R6a-9 adds `paid_provider_connect` (Vault, its own table, not `connections`), `enablePaidData` and `disablePaidData`, with tests. R6a-7 consumes them. |
| C19 | L201, L207, L12 | A CSLB `.xls` parser implies a new dependency. | Accept CSLB as CSV saved by the owner, or defer California (the pilot is Florida-only, EN416). No new dependency. |
| C20 | L105, L122, L124, L128 | The preview deploy needs Renan's OK. The committed probe imports a package that is not installed, so the typecheck gate fails. | Ask Renan before deploying (or measure locally and mark Vercel loading unverified). Install with `--no-save` for the spike and exclude `scripts/spikes/` from the typecheck until the dependency ruling. |
| C21 | L793, L795 | `costPerBookedCall(54_00, …, 25, 3.1)` mixes cents and dollars and asserts "about". | Everything in cents (`rateCentsPerHour: 2500`), returning cents, with exact expected values. |
| C22 | L41, L166, L248, L339, L647 | Weak or misplaced tests: malformed rows pinned to findDay; OB018 untested in R6a-1; the light audit's check set not asserted exactly; `loadCompanyFacts` arity; `cohortMaturesAt` counted from the first email. | Split Review Focus 1 between R6a-2 (parsing) and R6a-5 (pipeline). Add an OB018 pgTAP case to R6a-1. Assert exactly the 7 light checks. Add the optional `facts` argument to the interface. Compute maturity from each lead's last step or stop plus 10 business days. |
| C23 | L643, L744 | Settings → Sending is built by two lanes. | One page file owned by lane 1, with a slot for lane 2's `VoiceSection` component (owned by lane 2). |
| C24 | L233, L528, L557, L609 | "Newest body" file pins can go stale while lane 1 works on R5b-4 and R5c. | Each re-creating task greps the newest body at dispatch and records it in its report. |
| C25 | L318 | `greet_plain` is not in the spec's phrase list. | Add its text to the spec as a phrase with no claim about Trifecta, or drop it. |
| C26 | L269, L369 | The finder and the light audit fetch the same site twice. | R6a-5 passes the light audit reader's pages to `findAddresses`, or the report records the doubled fetch and its cost. |
| C27 | L771 | Win-back "unmatched in Needs you". | It lands unmatched in the client's Conversations. |
| C28 | L692 | A reply-started full audit creates person tasks with no person. | Assign them to the run owner, marked optional (spec: "offered, not required"). |
| C29 | L144, L150 | No service-role block writer exists, and erasure does not write a platform block. | R6a-1 adds `private.outreach_block_write(scope, client, kind, value, source)` (canonical form inside), used by every writer. Erasure writes a platform address block. |
| C30 | L32 | OB006–OB009 are never assigned. | Mark them reserved in `CODE_MESSAGES` comments, or assign them. The spec's pgTAP "OB001–OB020" then covers only the defined codes. |
| C31 | L321, L345, L692 | The Rules check refuses any sentence without a phrase or fact id, but EN418 lets answers carry free sentences under the number, name and company-subject rules. | Add `CheckCtx.kind: 'draft'|'answer'`; in answers an unbound sentence passes if it holds no unlisted number, date or name and is not company-subject. Add a passing fixture ("Thanks for getting back to me."). |
| C32 | L638 | OB011 (paused mailbox) is given to R6c-4, but the gate is R6c-3's. | R6c-3's gate reads `sender_mailboxes.paused_reason` (created by R6c-2) and holds with OB011. R6c-4 only sets and clears it, and does not re-create `send_gate`. |

# Audit tool, Batch D (Tasks 14, 15, 16): review

**Package:** `origin/feat/automation-engine` 008157ff ... `feat/lane2-audit-d` 6bea7b71 (lane 2). Read with the brief, the report, the
refresh (§0, T14–T16, §2–§4), the spec (§9–§12) and Rulings EN374, EN396–EN404. Batch C's report builder read again (EN402: R-M1–R-M4).

**Spec:** not met. One item is open: Ruling EN404 makes EN374 required for every pack source a prospect sees in a proposal, and at
6bea7b71 the med-spa "Zenoti … (vendor)" citation still prints (finding 1). Everything else in T14, T15 and T16 meets the brief.

**Quality:** Needs fixes (0 Critical, 2 Important, 6 Minor).

## Findings

### Important

**1. (EN404, required) Pack sources that name a tool still print in proposals. Not fixed.**
- The proposal builder runs no source check at all (`figures.ts:53` cites every sourced input, `figures.ts:141` every V estimate's
  `why_source`). The report's EN374 check is `claimProblems`, which knows only `TOOL_WORDS` and reads "AI" only in capitals:
  `claimProblems("Zenoti med spa trends 2026 (vendor) https://zenoti.com/...")`, `"KeepMe (vendor) https://www.keepme.ai/..."` and
  `"Invoca 2026 https://invoca.com/..."` all return `[]` (probe). So reusing it would not fix this either.
- Probe: `buildProposal` on the demo draft (audit 877) with each pack the editor offers (`loadRoiPacks`: newest rows, not internal, not
  ai-agency), every estimate switched on. The prospect-visible sources that name a tool or AI:

| Pack | Printed source | Where it prints |
|---|---|---|
| med-spa | `Zenoti med spa trends 2026 (vendor)` <zenoti.com/thecheckin/medspa-trends-2026> | the needs table's "why" of faster_lead_response (always, V basis) |
| med-spa | `Zenoti med spa trends 2026 (vendor platform data): median ticket $216` <same URL> | input average_ticket: break-even in proposal mode (`build.ts:301-313`, unit input), and no_show_savings / reactivation_revenue when shown |
| membership | `KeepMe (vendor)` <https://www.keepme.ai/case-studies/...> | faster_lead_response "why" (V): a tool name and an address that names AI (C182) |
| hvac | `Invoca 2026: 45% convert on the call` <invoca.com/reports/...> | input leads_that_convert_when_answered |
| hvac | `Invoca 2026 (vendor)` <same URL> | missed_calls_recovered "why" (V) |
| job-estimate | `Invoca 2026: 45% convert on the call`; `Invoca 2026 home-services benchmark (vendor)` | input; missed_calls_recovered "why" |
| plumbing | `Invoca 2026` <invoca.com/reports/...> | input leads_that_convert_when_answered |
| hvac (borderline) | `HomeAdvisor (vendor, lead marketplace): …`, `HomeAdvisor (~$7,500)`, `HomeAdvisor cost guide (vendor, lead marketplace)` | two inputs and one "why": a lead marketplace, not software. The controller decides whether it counts as a tool |

- **Not prospect-visible** (checked): funding's four Heron Data sources (the pack is internal, FR33; `loadRoiPacks` drops it). Vendor
  names on assumption-basis estimates (Clio, Roofr, RoofLink, ainora, PupPilot, Kemtai, GrowthSpree, ABC Fitness, Toast, ezCater, Stealth
  Agents) and in assumption inputs' notes (SchedulingKit, Gymdesk, CallRail): an assumption's `why` is null without a V source
  (`build.ts:218`), and `benchmark` text is the editor's only. law-firm (Hennessey, an agency; Law Week Colorado) and "Vendor quoted in
  Contracting Business" name no tool.
- **The same gap in the audit report (Batch C, prospect-facing):** an hvac or plumbing audit's call gain, once switched on, cites its
  sourced factors, so the one-page report prints `Invoca 2026: 45% convert on the call` and HomeAdvisor. `industries.test.ts` "no source
  link names AI or a tool" checks URLs only (upper-cased words against `TOOL_WORDS`), never names. The med-spa audit gain uses AmSpa only,
  so the report does not print Zenoti.
- **A separate category that needs a ruling, not a fix:** catalog price sources name the prospect's own current tools
  (`<tool> pricing page`, with the plan name in Current tools). With T14 the feed adds them automatically. For example, an audit that sees
  the LeadConnector widget adds `HighLevel (GoHighLevel)`, which prints "HighLevel (GoHighLevel) pricing page" (gohighlevel.com). An owner
  can also type in catalog rows named "AI Receptionist" (RingCentral), "AI Voice Assistant" (CallRail), "AI Workforce" (Broadly) or
  "AI Employee" (HighLevel), or tools named Smith.ai or Sameday AI. claims.ts already allows "services the client uses directly" to be
  named. The fix should exempt these on purpose and say so, or the ruling should say otherwise.
- Google is named as the data source ("Google's mobile speed test of your site", "What we saw on your Google listing"). That is
  attribution (refresh V6), so keep it.
- **Fix:** one shared source check used by the proposal's `cite` (inputs, V estimates, break-even) and by the report's `cite`. It refuses
  a name or address that names a vendor or tool (a list beside `TOOL_WORDS`, or a per-source flag in the pack schema), and checks
  addresses word by word in capitals so `keepme.ai` is caught. A refused source is not listed, and its figure reads as an assumption, as
  the report does. Add a pack content test over every sourced input and V estimate of every non-internal pack, names and URLs. Cost to
  state in the ruling: hvac, plumbing and job-estimate lose their sourced call figure (Invoca), so their call estimates become assumptions,
  hidden until switched on. If the fix is made in code, no pack changes and no pack bump is needed. Changing the pack text needs a bump
  (G4).

**2. (Batch C report builder, found on the EN402 re-read) An audit of a business whose own site address contains a tool word can never be reviewed.**
- `report.ts:101-102` runs `claimProblems` over every source, including the "what we observed" sources whose URL is the prospect's own
  page. On gemini-roofing.com, copilot-hvac.com, claudes-auto.com or any `crm-`/`gpt-` host, the page source is dropped, the lack gets
  source 0, and `auditFactsCheck` blocks with "Gap 1 has no source." (`report.ts:259`).
- `save[].seen_on` (the prospect's host) also goes through the words check (`report.ts:265`), so a tool seen on such a site blocks too.
- Probe: `buildAuditReport` with one booking lack. lumen.example builds; gemini-roofing.com gives `REFUSED ["Gap 1 has no source."]`.
- The reviewer cannot clear it, the report cannot freeze, and so the T14 feed never reaches that prospect's proposal. "Client copy names
  only the business" means the business's own name and address are allowed.
- **Fix:** apply the EN374/tool check to third-party sources (pack and catalog) only, never to the audited site's own addresses, and
  check `seen_on` without the business's host. Add a test with a gemini-roofing.com audit that freezes.

### Minor

**3. The route's 03:00 UTC removal call is untested.** `route.ts` wiring (`if (retentionHour(...)) await removeListedEvidence(...)
.catch(...)`) can be deleted and every test still passes: `kick.test.ts` pins only `retentionHour`, and the int tests call
`removeListedEvidence` directly. Add a POST test with the clock at 03:xx (removes) and 04:xx (does not), plus the `.catch` path (a
listing error still answers 200 with the run's result).

**4. A vacuous pgTAP assertion.** `business_audit_contract.test.sql:187` "and at most 1000 a call" lists only 4 rows. The mutant without
`least(..., 1000)` passes all 31 (run inside a rolled-back transaction, function restored). Insert more than 1000 rows (`generate_series`)
or assert on the function body.

**5. The Reviewed-day fix (72d31d58) has no test that fails without it.** The brief asks for every fix to be seen failing first. Add a
unit test on the audits list's state cell (or `listAudits` + render) with a review at 8 pm Chicago that reads the Chicago day.

**6. The feed adds only the tools the frozen report priced, and only within the report's save cap.** `for-proposal.ts:43-47` (`priced`
from `save`, which is `saveShown`). Spec §10.2 says "each detected catalog tool", with T and NP rows asking for the prospect's own figure.
ServiceTitan (no priced row), Podium-style NP rows and tools past the cap are dropped silently. This is not among the report's
deviations. Either append them (the editor already asks for the figure) or record the deviation.

**7. The demo's skipped checks say "Not set up yet", not the demo's own reason.** `demo-data.ts` gives speed and answers `NOT_SET_UP`.
The app's own start gives a demo agency's automated checks `DEMO` ("Demo prospects call no outside service",
`20261024153716:149`, `words.ts:19`). `docs/demo.md` repeats "Not set up yet". A demo viewer reads that as setup still to do. Use `DEMO`
in the fixture and the doc.

**8. "What we observed when we checked your business on <day>" is not true for every item.** `checked_on` is the audit's start day, but
the person checks are logged later. In the demo, the reviews observation and the answered call are two days after the start, and their
sources carry those later dates. The audit report's own header (Batch C) uses the same date. For a prospect-facing date (EN397), say
"from <start day>" or give the start-to-review range.

### Notes (no change asked)

- **The opportunity branch of the deal filter.** `for-proposal.ts:81` (and the deal section, `audit-section.tsx:17`, Batch C) admits an
  audit linked to the deal whose company differs from the deal's. That happens if the deal's company was changed after the audit, or if a
  start without `companyId` matched another company by domain (`business_audit_start` does not check that the deal's company is the
  audit's company). The audit is still the one staff tied to that deal, inside the same account. It is low risk; record it if the
  controller wants "of the deal's company" to be strict.
- **The EN404 accepted items were re-checked, and none has a defect.** The missed-call test is not fed. The editor-side "Use audit
  findings" stores numbers only, and the send re-reads through RLS with the client and deal-or-company filter, before
  `issueProposalLink`, pinned. Retention follows the vault pattern (below). "Within two days" holds: a delete right after the 03:05
  listing is listed the next night and removed in that 03:00 hour, about 24 h. Google per-call prices use "about" (`formatMoney` takes
  cents, so the units check out).
- **R-M1–R-M4 (EN402):** `perUnit` and `sameUnit` are sound for every catalog unit a fingerprint tool can reach. The only "per-minute"
  row (Avoca) has no price. R-M2's catch saves the claimed checks as failed so they retry. R-M3 cites only verified prices. R-M4's
  `half()` is bounded by `ANSWER_TIMEOUT_MS`. The only defect found on the re-read is finding 2.

## Security and privacy (checked)

- **New objects.** `private.audit_evidence_removals` has RLS on, no policy, and no privilege for anon, authenticated or service_role.
  Its check pins the bucket path shape and the client's own folder. Four definers, all `search_path=''`. The trigger function and the
  pass are executable by no API role. `removals_due` and `removals_done` belong to service_role only.
  `business_audit_findings_for_company` is a stable definer with `require_client_access` (aal2 through `has_client_access`); anon cannot
  execute it.
- **Re-creations.** No function is re-created, so there is no newest-body diff to make. `health_check` and `redact_text` are untouched,
  and the vault code is untouched. The migration sorts after feat's newest (20261024223819).
- **Retention cannot remove a file still in use, or another account's file.**
  - `removals_due` never lists a path any evidence row names, nor a path of a client in Deleted.
  - `removals_done` drops only this client's rows, and only once their objects are gone.
  - The worker keeps only paths in their own client's folder and removes only from `audit-evidence`.
  - The orphan pass skips Deleted clients and objects that are recent and still have an audit.
  - The expiry clears path and quote only, and keeps the row.
- **Rolled-back probes:**
  - P1: object names outside the path shape (a non-numeric folder, a top-level file, a 20-digit id). The pass lists nothing and does not
    error, so the `::bigint` casts are safe.
  - P2: deleting an agency cascades to its client, and the statement trigger lists that client's file.
  - P3: a file named by one expired and one current evidence row is listed but never due.
  - P4: a quote-only expired row clears its quote and inserts no null path.
  - P5: setting the med-spa pack on a client is refused with BA006, so the healthcare guard holds. The demo writes med-spa only as an
    audit's `pack_key` and a draft's ROI pack, never as a client pack.
- **Proposal side.**
  - Audits exist only in own accounts (BA001).
  - Every audit read filters `client_id` through the member's session, so a draft in another account, or one carrying a forged audit id,
    reads nothing. That gives `AUDIT_GONE`, and the send goes without "What we found".
  - `found` lives only in the snapshot, the public page reads no audit, and the browser sends only gap numbers.
  - The order pin in `admin-client-guard.test.ts` holds.

## Words (EN374, plain words)

- The new prospect text is plain and names no tool: "What we found", the "Seen" legend, the intro line, "section 3", and the headline
  formulas "Section 3 …" and "Section 5 …".
- The staff text (cost panel, Business check group, Delete dialog) may say "AI", and it is plain.
- The open words items are findings 1, 2, 7 and 8.

## Tests run (lane 2, 563xx)

- **Unit:** 12 files (for-proposal, build, draft, view, actions/proposals, admin-client-guard, costs, checks, kick, demo-data, report,
  industries), **326/326 passed**.
- **pgTAP:** `business_audit_contract` + `business_audit_functions`, **93/93 passed**.
- **Integration:** `audit-worker.test.ts`, **12/12 passed**.
- **Mutants (each file restored with `git checkout`; the tree is clean):**
  - A: factsCheck no longer walks `found`: killed (build.test).
  - B: the loader without `status = done`: killed (2 tests).
  - C: every seen tool appended, priced or not: killed.
  - D: the cost panel's `>=` changed to `>`: killed (2 tests).
  - E (SQL, rolled back): `removals_due` without its 1000 cap: **survived** (finding 4).
  - F: the route's removal call deleted: survives by inspection (finding 3).
- **Probes:** P1–P5 above; the proposal-sources build probe (finding 1); the `claimProblems` probe; the report-freeze probe (finding 2).
- **Not run:** Playwright (EN292, lane 1 holds the lock), so the e2e specs were read, not run.

## The gate note (C197: `calls-dialer.spec.ts:169`, axe color-contrast on `#_r_0_`)

**My view: not caused by this branch.** Accept the C197 "watch".
- The branch touches no calls or conversations code, no `components/ui`, and no global CSS. `proposal-view.css` adds only `.pv-found`
  rules.
- `_r_0_` is the page's first React `useId`. Line 169's test runs axe right after Escape closes the "Call how?" popover, and again right
  after the "Make a call" dialog opens.
- The `axe()` helper settles only the animations running when it looks (`helpers.ts:31-34`). Under a loaded full run, a React commit
  can land after that one-shot check and start an exit or entry fade while axe is scanning, so it reads half-faded colours. That fits
  "fails under the full run, 5/5 alone". It is a hypothesis; I did not reproduce it.
- **If it recurs:**
  - on a violation, log the element (`outerHTML` and computed opacity of `#_r_0_`);
  - in the test, wait for the popover to be gone (`toHaveCount(0)`) before axe;
  - in the helper, settle over two animation frames and re-check `getAnimations()`.

---

# Re-review of fix round 1 (6bea7b71..13ddd693; Rulings EN405–EN407)

**Verdict: Needs fixes.** One Important finding: EN407 is not met when two items share a source. One Minor that must be fixed now: the
report header. Everything else is fixed as ruled, and every fix has a test that fails without it.

## Findings

**R-1 (Important, EN407): an item can read a day that is not its own.**
- The found item takes its day from its source (`proposal-view.tsx:539`).
- But sources merge without their date:
  - the report's `cite` merges by name and address (`report.ts:725`);
  - the proposal's `at` merges by address, or by name when there is none (`build.ts:345`).
- So two observations from the same source on different days share one entry, dated by the first one cited.
- Probe (tsx, the real builders): a call lack captured Oct 10 and a text lack captured Oct 13, both "Our test calls and texts". The
  prospect reads: `Our text on Oct 13, 2026 at 10:02 am got no reply within a day. | Seen Oct 10, 2026`.
- That contradicts the item's own sentence. The report's Sources list shows the same single date (a Batch C imprecision, the same cause).
- The EN407 unit test cannot catch it, because it gives its two items different source names.
- Likely in real use: test calls, after-hours calls and texts are logged on different days.
- **Fix:** key "what we observed" sources by name, address and date in both places, so each day is its own source entry. Add the
  call/text two-day case as a test of the report, the feed and the view.

**R-2 (Minor, fix now): the printed report header still says `Checked <start day>`** (`audit-report.tsx:130`, open item 1).
- A prospect keeps this page, and person checks are logged on later days (the demo's reviews: Oct 24 against a header of Oct 22).
- EN397 ("every number and date a prospect reads must be true") and EN407's intent cover it.
- The fix is one word, "Checked from <day>" (or the start-to-latest range), with a test.

**R-3 (staff-only, carry, no fix now): the editor calls the four EN405 reasons "source not verified"** (`proposal-editor.tsx:265`,
open item 2).
- It is staff-facing and nothing a prospect reads is untrue.
- Three of the four reasons already end "(…, so not cited)". The med-spa growth reason does not, so its staff line is the least accurate.
- Suggested when next touched: one wording that covers both cases ("Not shown to the prospect: not an independent published source"),
  or the report's proposed `vendor` basis code.

## Checked, as ruled

**I-1 (EN405).**
- `outsideSourceNamesTool` (claims.ts) catches all three: Zenoti, KeepMe including `keepme.ai` (the address is read in capitals), and
  Invoca.
- It is used by the proposal builder (`resolveInputs` makes a refused sourced input an assumption; `whySource` never cites a refused
  "why") and by the report builder (`cite` and `auditFactsCheck`, on kind `sourced` only).
- The exemptions are exactly as ruled:
  - what we observed and `seen_on` are never checked;
  - catalog price sources and catalog products with "AI" in the name are exempt;
  - HomeAdvisor stays a source;
  - Heron Data stays off the list (internal pack).
- My build probe, re-run on the seeded packs (hvac 17, job-estimate 16, plumbing 17, membership 15, med-spa 2), prints no tool or vendor
  in any offered pack. The sources left are AmSpa, HomeAdvisor, Contracting Business, Hennessey and Law Week Colorado.
- Mutants, all killed:
  - the vendor list removed: 32 tests fail;
  - the capitals read of the address removed: 1;
  - a proposal input not refused: 1;
  - a proposal "why" not refused: 1;
  - `auditFactsCheck` not checking sources: 1.
- The vendor list only catches the names on it. That is accepted as carry C199.

**I-2.** The gemini-roofing.com probe on the report builder now builds with no blockers. A mutant that checks every source kind brings
the defect back and fails 6 tests.

**M-3, M-4 and M-5.** The new tests kill all three surviving mutants:
- M-3, the route's 03:00 call removed: 2 tests fail.
- M-4, `removals_due` without its 1000 cap, re-created inside a rolled-back transaction: "not ok 20 – and at most 1000 a call, with
  1,005 listed". The function was restored.
- M-5, the Reviewed day read in UTC: `audit-state.test` fails.

**M-6 (EN406).**
- Every detected catalog tool joins, priced in the report or not, and past the report's save cap. An unpriced tool comes in at its
  catalog row, and the editor reads "Price not checked: enter what they pay."
- `leftOut` and its status line cover the 30-tool cap.
- A mutant dropping the unpriced fallback is killed.

**M-7.** The demo database shows `speed|DEMO` and `answers|DEMO`, matching the fixture, `docs/demo.md` and the unit and e2e pins.

**M-8 (EN407).** The sentence now names no day, and each item reads its source's day. A mutant that drops the item's day is killed
(2 tests). This holds except for R-1.

**Packs.**
- The med-spa ticket: AmSpa's page, read today, says "Patients spend an average of $527 during a medical spa visit". AmSpa is a trade
  association, and the URL and wording are cited correctly (the controller accepted it).
- Invoca's 45% is now [A] in job-estimate, hvac and plumbing: basis assumption, no link, and the note keeps the vendor's page and the
  search.
- Each bump is one past feat's version (origin feat 008157ff is unmoved: 15/16/16/14/1 to 16/17/17/15/2).
- Lane 1's R5b-3 (fff03144) touches no pack, so there is no merge clash.

**Regressions.** None found.
- No test elsewhere still pins an old pack version or a vendor source.
- Snapshots already sent keep their old sources, by design.
- Typecheck passes.

**Tests run (563xx).**
- Unit, 50 files (claims, packs, proposals, business-audit, the route, admin-client-guard, actions/proposals, demo-data): **1,297/1,297
  passed**.
- pgTAP: contract, functions, healthcare_pack_guard and apply_pack, **171/171 passed**.
- Integration: audit-worker **12/12 passed**.
- Mutants: 11 run, all killed (files restored with `git checkout`, the tree is clean, the SQL was rolled back).
- Playwright not run (EN292).

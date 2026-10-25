# Audit tool, Batch D (Tasks 14, 15, 16): report

**Status:** DONE_WITH_CONCERNS. All three tasks are built and pushed. The gate is green except one e2e test outside this branch's code
(`calls-dialer.spec.ts:169`, an axe colour-contrast hit on a React-id element). It passed 5/5 when its file was run alone once. A
pgTAP catalog guard failed in the gate. That was a real finding, now fixed, and `test:db` passes again. Concerns below.

**Branch:** `feat/lane2-audit-d` in `Worktrees\lane2`. It was cut from origin feat a4755f3f (Audit C), then **rebased onto origin feat
008157ff** (R5b-2 merged at 2bbb67f6, plus the ledger commit) before the gate, as the controller asked. The rebase had no conflicts
(`scripts/demo-data.ts`, `docs/demo.md` and `admin-client-guard.test.ts` auto-merged). `gen:types` shows no diff after it.
Pushed as `origin/feat/lane2-audit-d` at **6bea7b71** (new branch; feat and main not touched).

**Rulings followed:** EN359, EN365–EN367, EN374, EN396–EN403, C195 (the gate waits 15 s after the reset before seed:packs). Not
re-created: `private.health_check` and `private.redact_text` (lane 1's).

## Commits

| Hash | Subject (short) |
|---|---|
| bc1702ef | feat(proposals): Audit Task 14: What we found from a reviewed audit, with the tools it saw in the draft |
| 2631c0d3 | feat(audits): Audit Task 15: the finding contract for outbound, 13-month evidence retention, and the audit cost panel |
| e9a990f1 | feat(demo): Audit Task 16: a fictional med spa prospect with a reviewed audit and the proposal draft that uses it |
| 18297cc2 | test(e2e): Batch D specs read the preview's second h3 and the cost panel's terms beside their values |
| 72d31d58 | fix(audits): the audits list's Reviewed day is the account's day (it read the UTC day; seen on the screenshots) |
| 6bea7b71 | test(db): the audit functions' catalog guard names Task 15's two service-role removal calls (found by the gate) |

Migration: `20261024225552_business_audit_contract`. It sorts after feat's newest (20261024223819), so no re-stamp is needed. No pack
changed, so no pack bump.

## Task 14: the proposal feed

- **`src/lib/business-audit/for-proposal.ts`** (new). It reads **only a frozen report**, whose gaps and sources passed
  `auditFactsCheck`, so a dismissed gap and live Google data cannot reach it.
  - `auditForProposal(id, reviewedAt, report, toolsSeen, catalog)` is pure. It parses the stored report with zod. Its findings are the
    report's gaps by gap number, each with the source the report printed (kind "what we observed"). Its tools are each priced tool in
    the report's save part, at its lowest catalog row.
  - `applyAuditToDraft(draft, audit, catalog)` is pure. It sets `draft.audit = { id, found }` (at most 6) and appends each tool once.
    It skips a tool already listed under any plan, or typed in by name. The 30-tool cap holds.
  - `loadAuditForProposal(supabase, clientId, opportunityId, catalog, auditId?)` reads with the **member's own session**. It reads the
    deal's company first, then a `done` audit in the same client, filtered by `company_id = deal's company OR opportunity_id = deal`. So
    one prospect's audit never reaches another prospect's proposal, and a draft carrying a forged audit id reads nothing.
  - `lowestRow` moved from `report.ts` into an export the feed shares. The report's behaviour is unchanged.
- **`draft.ts`:** `audit?: { id; found: number[] } | null`, a strictObject with a positive id and at most 6 positive numbers. Stored
  drafts without the key still parse. The prefill leaves the key out.
- **`build.ts`:**
  - `BuildInput.audit` and `ProposalContent.found?` are added. `found` is section 01, its items cite sources numbered first, and
    `OBSERVED_KIND` is citable.
  - `factsCheck` walks `found`: each item needs a listed source of kind "what we observed".
  - A draft whose audit no longer reads gets the warning `AUDIT_GONE`, and the proposal goes out without the section.
  - With `found`, "What we do not promise" says **section 3** (`NOT_PROMISED_AFTER_FOUND`). The headline formulas also name
    Section 3 and Section 5, a self-review finding.
  - Snapshots without an audit have **no `found` key**, so they are byte-identical to before.
  - The title is `FOUND_TITLE`, not `SECTION_TITLES.found`, because tests and e2e read `SECTION_TITLES` as the always-present sections.
- **`proposal-view.tsx` / `.css`:** "What we found" renders first when present. Each gap shows "Seen" and `Source n`. The legend gains
  "Seen" only then, and `pv-first` moves to the first section. Older snapshots render unchanged.
- **`proposal-editor.tsx`:**
  - A "Business check" group offers `Use audit findings (reviewed Oct 24, 2026)` and "Stop using the audit findings", with a live
    status line. Focus goes to the other button.
  - The preview builds with the audit, and Save stores the draft.
  - **The page** (`proposal/page.tsx`) loads the newest reviewed audit and the one the saved draft uses, both through RLS.
- **`src/lib/actions/proposals.ts`:** `sendProposal` loads the draft's audit with the member's session, in the same `Promise.all` as
  the packs and the offer, **before** `issueProposalLink`'s service role. This is pinned in `admin-client-guard.test.ts`, which also
  checks that `for-proposal.ts` holds no service role.

## Task 15: the finding contract, retention and the cost panel

**Migration `business_audit_contract`.** The vault pattern is followed and the vault code is untouched.
- `public.business_audit_findings_for_company(p_client_id, p_company_id)`:
  - returns `v` (contract version 1), id, kind, severity, measured_at, evidence_ids, sentence, key, check_key, audit_id and `stale`
    (measured more than 30 days ago);
  - covers the open gaps of the company's newest reviewed audit only;
  - is a stable definer with `require_client_access`, granted to authenticated, never anon.
  - `checks.test.ts` pins every v1 key to its check ("stable keys"), and a new key must be added to the pin.
- `private.audit_evidence_removals` uses the bucket's path shape and its own client folder. It has RLS and no privilege for any API
  role. It is filled by three things:
  - **the 13-month expiry**: `private.business_audit_retention` clears `storage_path` and `quote` of evidence captured more than 13
    months ago and lists the file. The row and its date stay.
  - **a `clients` after-delete trigger**: `business_audit_clients_list_files` lists every object in a purged client's folder.
  - **the orphan pass**: it lists any object no evidence row names whose audit is gone, or that is more than a day old [A]. That
    covers an abandoned upload, or a screenshot whose check save failed.
- Clients in Deleted are skipped by the expiry, the orphans and the due list.
- The pass runs nightly at **03:05 UTC** (`audit-evidence-retention`) and once at deploy.
- `public.business_audit_removals_due(p_limit)` is the service role's, cross-client, at most 1000. It never lists a path an evidence
  row names.
- `public.business_audit_removals_done(p_client_id, p_paths)` is the service role's, called through scopedDb. It drops a path only
  once its object is gone.

**Worker** (`server.ts` `removeListedEvidence`, `route.ts`):
- In the **03:00 UTC hour** each cron run removes the listed files through the Storage API, then drops them per client through
  scopedDb, with a 10 s budget after the checks.
- A Storage error keeps the rows. A failed listing is logged and never fails the run. Logs carry a status, a code or a client id,
  never a path.
- `AUDIT_WORKER_DIRECT_CALLS` gains `rpc business_audit_removals_due` and the second storage use.

**Cost panel** (`costs.ts`, `cost-panel.tsx`, on the audits list, for owners and admins only):
- This calendar month (UTC) of audits against the 200 cap. Deleted ones count, read from the audit log, as BA003 counts them.
- The answer sample's measured average cost.
- This account's AI use (`ai_usage`) against its monthly limit.
- Google calls per SKU against the free amounts, with prices at their [R 2026-10-22] figures and a link to Google's pricing page.
  "Billed now: about $X a call" shows once a SKU is past its free amount. "Google data is now billed at about $X per view" shows once
  Place Details or Text Search Enterprise is past it.
- It is a list, not a table, so nothing scrolls sideways at 390.

**Delete dialog** (Batch B M9): "...and any screenshot files it saved leave storage within two days." The bound is the nightly listing
plus the removal in the 03:00 UTC hour. `docs/go-live.md` gains the job row (its list test checks it) and a paragraph on the files,
including the rolbypassrls dependency.

## Task 16: the demo prospect

- **`scripts/demo-audit.json`** is the one JSON fixture (G6). It holds a fictional med spa, Lumen Aesthetics (Demo), at
  `lumen-aesthetics.example`, with three pages, two test calls and a reviews check.
- **`scripts/demo-data.ts` `demoAudit(client, now)`** is pure, for Trifecta (Demo) only:
  - the company, the contact Maya Lin (example.com, 555-0142), and a Growth deal at Discovery held with industry "Med spa";
  - the audit rows, built by the app's own rules: `parsePage`, `detect` and `siteFindings` on the pages (two tools seen, HubSpot and
    Tidio) and `personFindings` on the logged calls and reviews (call not answered, no call back, reviews unreplied);
  - the speed check and the answers check skipped `NOT_SET_UP`, since a demo never calls Google or the AI;
  - a placeholder Google place id that is never read, and the ads check left waiting on a person;
  - a person screenshot whose note says "Demo placeholder".
- **`scripts/seed-demo.ts` `seedAudit`:**
  - writes the rows with the service role and uploads a 1 × 1 placeholder PNG to `<client>/<audit>/<uuid>.png`;
  - reads the audit back as the owner (`getAudit`), builds the report with `buildAuditReport` (refused on any blocker), and freezes it
    with `business_audit_review`;
  - saves the deal's proposal draft through `loadAuditForProposal` and `applyAuditToDraft`, as the owner. Nothing is sent.
  - `demo:reset` now also removes the demo's audit screenshots from Storage.
  - Seed output: "Audit: Lumen Aesthetics (Demo): a reviewed audit (6 gaps on the page, 2 test calls, 2 tools priced) and a proposal
    draft that uses it". There are 12 open gaps in all.
- **`docs/demo.md`** gains an "Audit" section and a line in the Trifecta (Demo) row.
- `tests/unit/scripts/demo-safety.test.ts` needs **no change**.

## TDD evidence (seen failing first unless noted)

- for-proposal.test: the module was missing, so the file failed to load. Then 8/8.
- draft.test: 1 failed. view.test: the found test failed with the view stashed.
- build.test: 3 failed with build.ts stashed. The headline-formula test came from self-review and was written after its fix.
- actions/proposals.test: 1 failed with the action stashed. The admin-client-guard order pin: 1 failed with the action stashed.
- Contract pgTAP: written after the migration. 4 SQL mutants, each killed:
  - dismissed gaps shown;
  - a client in Deleted not skipped;
  - `done` without its storage check;
  - the orphan age ignored.
- Integration daily pass: its **first run failed**, a real finding. An expired file whose object is new was never listed, so the expiry
  now lists files directly. Then audit-worker int 12/12. The Storage-error test passed at once.
- costs.test (5), the checks.test v1 key pin, and the kick.test retention hour were written after the code and passed at once. They
  were not mutation-checked.
- demo-data.test: failed with demo-data.ts stashed (`demoAudit is not a function`). Then 116/116.
- e2e: written after the pages. The first focused run gave 31/31 across proposals, business-audits and demo-audit.
- The catalog guard: failed in the gate (have 2, want 0). It passes after 6bea7b71.

## Gate

Lock `Worktrees\e2e.lock`, taken at 19:59 after lane 1's "merge R5b-2" released it at 19:58:56. First the focused e2e (31/31) and the
screenshots ran. The gate ran on 72d31d58 from 20:11 to 21:26:39, with logs in the session scratchpad `gate-d\`. The lock was taken
again for the findings and released at 21:31:42.

| Step | Result |
|---|---|
| db reset, then a 15 s wait (C195), then seed:packs | pass; 14 packs |
| demo:seed | pass (the audit line above) |
| test:db | **FAIL 1** (`business_audit_functions.test.sql` #62, a catalog guard that did not know the two new service-role functions). Fixed in 6bea7b71, then **PASS: 162 files, 7,831 tests** |
| unit | **293 files, 6,287 passed** |
| int | **87 files, 910 passed** (22.8 min) |
| typecheck (next typegen + tsc) | 0 errors |
| lint | 0 errors, 2 warnings (`.superpowers/…/mock-src/98-batch1.mjs`, `partners.mjs`; as at Audit C) |
| build | pass |
| gen:types | no diff (line endings only) |
| WHOLE e2e | **469 passed, 1 failed, 2 did not run** (45.8 min). The failure is `calls-dialer.spec.ts:169`, an axe `color-contrast: #_r_0_` (a React useId node), and the 2 that did not run are its serial siblings. CPU after the gate: 25 % load. The file alone once: **5/5 passed** (1.2 min). This branch touches no calls or conversations code |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | pass, and again after the follow-up runs |

## Screenshots

`LEDGER\design\built\audit-d\`, each at 1440 and 390:
- `audits-list-cost-panel`;
- `demo-audit-page`;
- `demo-audit-report`;
- `proposal-editor-audit` (the Business check group, "Using 6 findings", the preview);
- `prospect-what-we-found` (the prospect's page: 01 What we found, Seen, Source n, the legend, "section 3").

They were made by a temporary spec, archived as `design/mock-src/shots-audit-d.spec.ts.txt` after this report and never committed. The
prospect page comes from a seeded send of the demo draft. Its two tools have no citable price, so a real send is blocked until their
figures are entered, and that page's software section reads "No current software was listed".

## Deviations, with reasons

1. **The missed-call test is not filled from the audit** (spec §10.2 and plan T14 say fill it). The proposal's test section prints "Not
   answered" as a share. That would make a percentage from one or two calls, which spec §5.5 and `auditFactsCheck` refuse, and the
   brief allows only figures that passed `auditFactsCheck`. The test calls still reach the proposal as sentences in What we found.
2. **The `found` ids are the frozen report's gap numbers**, not finding row ids. The feed reads only the frozen report, which is what
   passed `auditFactsCheck`. A frozen report never changes.
3. **The found sources keep the report's own names**, such as "Our test calls and texts" and "The pages of your site we read", instead
   of "Our business check". The two documents then cite alike.
4. **"Use audit findings" applies in the editor** (the pure `applyAuditToDraft` on the server-loaded audit), and Save stores it, like
   every other edit. There is no separate server action. The send reads the audit again through RLS with the deal-match filter, so
   safety is the same.
5. **The plan's `business_audit_expired_evidence` and `_evidence_forget`** are replaced by the refresh's vault pattern: SQL expiry and
   listing, `removals_due` and `removals_done`.
6. **No Health problem for a stuck removal list.** It would need re-creating `private.health_check`, which lane 1 changes. See the
   proposal below; go-live gives a check query meanwhile.
7. **The T14 e2e lives in `proposals.spec.ts`**, not `business-audits.spec.ts`. That spec has its own agency with a saved offer, so a
   real send runs; the reviewed audit is seeded as a review freezes one. The demo audit has its own spec, `demo-audit.spec.ts`. The cost
   panel is in `business-audits.spec.ts`.
8. **The demo's placeholder screenshot is the person's call-log screenshot** (labelled "Demo placeholder"), not a speed-test one,
   because a demo never calls the speed service.

## Concerns

1. **The `calls-dialer.spec.ts:169` flake** (an axe colour-contrast hit on a transient `#_r_0_` node) is in lane 1's area, not this
   branch. Watch it on feat.
2. **A proposal can cite a pack source that names a tool.** The med-spa proposal lists "Zenoti med spa trends 2026 (vendor)", which
   shows on the prospect screenshot. EN374 drops such sources in the audit report, but the proposal builder cites pack sources as it
   always has. This is pre-existing, not caused by Task 14, but it is prospect-facing.
3. **Prices per call print to the cent** ("about $0.03 a call" for $0.032). The per-1,000 price beside it is exact.
4. **After a `demo:reset`, the old demo screenshot's path stays in the removal list** until a 03:00 UTC worker run drops it (its object
   is already gone). Locally that is one row per reset.
5. **Batch D's review reads the report builder again (EN402).** This branch only moved `lowestRow` out of it.

## Proposals (unnumbered)

- When `private.health_check` is next re-created: add `audit_evidence_removals_behind`, for listed files waiting more than 3 days, as
  `vault_removals_behind` does.
- Decide the missed-call test feed. For example, fill only the date and the counts when fed from an audit, with no share; or keep it out.
- Apply EN374 to proposal pack sources too: a source whose name or address names a tool is not cited, and its figure reads as an
  assumption.
- Look into the `calls-dialer` contrast flake: which element `_r_0_` is, mid-transition, when axe runs.

## Fix round 1 (review task-audit-d-review.md; Rulings EN405–EN407)

**Status:** DONE_WITH_CONCERNS. Every item is fixed and pushed. The concerns are below.

**Branch:** `feat/lane2-audit-d` in `Worktrees\lane2`, pushed to **13ddd693** (from 6bea7b71). Origin feat is still 008157ff and is an
ancestor, so no rebase was needed. Feat and main were not touched. No migration was added, and no function was re-created.

### Commits

| Hash | Subject (short) |
|---|---|
| 1613d88c | fix: I-1 and I-2, one prospect-visible source check (EN405), and the business's own address is never checked |
| d7bf3c86 | fix: M-6, M-7 and M-8, every tool the audit saw, the demo's own skip reason, and each finding's own day |
| 92ae9679 | test: M-3, M-4 and M-5, the route's 03:00 UTC removal, the 1,000 cap, and the Reviewed day |
| 2376d626 | fix(packs): the vendor-data reasons the editor shows staff say "so not cited", not a ledger ruling number |
| 13ddd693 | test(e2e): the pins (hvac v17, the calls row, HomeAdvisor as Source 1, the demo's skip reason, "Price not checked") |

### I-1 (EN405): one shared check for prospect-visible sources

**The check.** `outsideSourceNamesTool({ name, url })` lives in `src/lib/funding/claims.ts`, beside `TOOL_WORDS`. It returns true when:
- `claimProblems` refuses the name and address;
- the address, read word by word in capitals, names AI (so `keepme.ai` is caught); or
- the text names a vendor in `VENDOR_WORDS`, in any case.

`VENDOR_WORDS` lists the software vendors our pack research cites and the catalog's best-known tools. HomeAdvisor is not on it. Heron
Data is left off on purpose: the funding pack is internal and never offered to a prospect. A `ponytail:` note gives the limit: a vendor
not on the list passes, so the pack content test is the guard.

**The proposal builder.** In `figures.ts`, `resolveInputs` treats a refused sourced input as an assumption. Its figure reads
"Assumption", the estimate rests on it (hidden until switched on), and break-even is left out as on any assumption. `whySource` never
cites a refused why, so the need reads "No published figure yet".

**The report builder.** In `report.ts`, `cite` and `auditFactsCheck` run the same check on the pack's sources (kind `sourced`) only.
The old second `claimProblems` pass over a gain's sources is gone, because `resolveInputs` now does it.

**Exempt on purpose, and pinned by tests:**
- the business's own pages: what we observed, and `seen_on`;
- the catalog price of the prospect's own tool, for example "HighLevel (GoHighLevel) pricing page", or a product name with "AI" in it.

Behaviour change on the Batch C report: a HighLevel price used to be dropped by the claims check. It is now cited to its pricing page
and can be counted. This follows the EN405 exemption.

**Packs (each one past feat's version; pins updated in the content, design and settings tests):**

| Pack | Change |
|---|---|
| job-estimate 15→16, hvac 16→17, plumbing 16→17 | Invoca's 45% "convert on the call" is now an **assumption [A]** with the same value. No link; the note keeps the vendor's page. In job-estimate and hvac, the calls estimate's reason is ours now, so its row reads "No published figure yet" |
| membership 14→15 | KeepMe's reason is ours (closes **C182**) |
| med-spa 1→2 | The growth reason (Zenoti) is ours. The ticket is now **AmSpa's $527 average spend per visit**: a trade association, the same AmSpa page the pack already cites for revenue, read 2026-10-25 ("Patients spend an average of $527 during a medical spa visit"). It replaces Zenoti's $216 median ticket |

- The hvac, plumbing and job-estimate call estimates were already assumptions (hidden until switched on), so they show nothing new.
- HomeAdvisor stays a source.
- **Independent sources searched (2026-10-25):** for the 45% call-conversion figure, I found none from government, a trade association
  or academia; only Invoca, its re-publications and a marketing blog. So it is [A].

**Tests:**
- the reviewer's build probe (`build.test.ts`): every pack the editor offers, every estimate on, two module registries, so no pack
  source names a tool or vendor;
- a content test over every sourced input and V estimate of every offered pack, by name and address;
- the builders refuse a vendor source: ServiceTitan and a Copilot `.ai` address in the proposal, Zenoti and ChatGPT in the report;
- hvac and plumbing call gains cite no vendor;
- unit tests of the check itself.

The probe and the content test failed before the fix.

### I-2: the business's own address is never checked

The gemini-roofing.com probe is now a test. It builds and freezes, its Calendly is "seen on gemini-roofing.com/contact", and
`auditFactsCheck` passes it. The same word in an outside source is still refused. It failed before the fix ("Gap 1 has no source.").
The proposal side had no such check, so it needed no change.

### The Minor items

- **M-3:** `tests/unit/api/audit-worker-route.test.ts` runs the route at 03:xx (removes after the checks, with a deadline 10 s out), at
  02:59, 04:00 and 15:03 (no removal), and with a failed removal (logged as `DB_57014`, 200 with the run's result). It mocks
  `runAuditWorker` and `removeListedEvidence` and keeps the real `retentionHour`. Mutants: removing the call fails 2 tests, and removing
  the `.catch` fails 1.
- **M-4:** the cap is now proved with 1,005 listed rows (`generate_series`). Those rows are removed again before the next assertion.
  The no-cap mutant (re-created inside the test's own transaction, then rolled back) fails "and at most 1000 a call, with 1,005 listed".
- **M-5:** `AuditState` moved unchanged to `components/business-audit/audit-state.tsx`, because a page file may not export it. A test
  reads a review at 01:00 UTC as "Reviewed Oct 24, 2026" in Chicago. With the UTC `dayWords`, it fails ("Oct 25").
- **M-6 (EN406):** `auditForProposal` lists every detected catalog tool, whether or not the report priced it and including any past
  the report's save cap of 4. Each tool comes in at its lowest priced row, or at its first row when none is priced. The proposal then
  prices each tool by PG's rule (spec §10.5).
  - A catalog row with no price we can cite now reads "Price not checked: enter what they pay." in the editor.
  - `applyAuditToDraft` returns `{ draft, leftOut }`. The status line says "N tools it saw were not added: a proposal lists at most 30
    tools." when the cap is hit.
  - Tests: six tools, with ServiceTitan unpriced and the report showing 4, all join. The cap leaves 2 out, or 1 with room for one.
  - The e2e audit flow adds an unpriced ServiceTitan.
  - The six-tool test failed on the old feed.
- **M-7:** the demo's speed and answers checks are now skipped as `DEMO` ("Demo prospects call no outside service"), in the fixture,
  `docs/demo.md` and the unit and e2e demo tests. The demo DB shows `answers|DEMO`, `speed|DEMO`.
- **M-8 (EN407), the first option:** the sentence reads "What we observed when we checked your business.", and each item reads its
  own day from its source ("… Seen Oct 10, 2026 Source 2"). A unit test with items seen on two days, and the e2e, check it.

### Tests run (lane 2, 563xx)

- **Unit:** each touched file and its neighbours passed:
  - packs, proposals, business-audit and funding claims: **59 files, 1,658 passed**;
  - business-audit, proposals, demo-data, the route test, admin-client-guard and actions/proposals: **43 files, 735 passed**;
  - after the pack wording commit, packs, build and view: **527 passed**.
- **pgTAP:** `business_audit_contract`, `business_audit_functions`, `healthcare_pack_guard` and `apply_pack`: **171/171**. After a lane-2
  db reset, contract and functions again: **93/93**.
- **Integration:** `audit-worker.test.ts` **12/12**. No int file was touched.
- **Typecheck:** 0 errors. **Lint:** 0 errors, the same 2 warnings in `.superpowers` mock sources. **gen:types:** no diff (line
  endings only, restored).
- **E2E** under `e2e.lock`, taken at 04:51:10 after lane 1 released it at 04:50, and deleted at 05:03:
  - Run 1: two pins failed, both caused by this round (design "HVAC pack v16", and proposals' single "No published figure yet").
  - Run 2, with settings.spec added for its hvac/16 pin: 73 passed, 1 failed (proposals' print check of Invoca's address), 9 did not
    run (its serial siblings).
  - Runs 3 and 4 were proposals only: one more pin (the editor's preview cell), then **17/17**.
  - Final: business-audits, demo-audit, design and settings **66/66** (run 2), and proposals **17/17** (run 4). Each failure was a pin
    this round changed, not a flake.
- **Database:** `db reset` on lane 2 (after the wording commit changed unpublished pack text), a 15 s wait, `seed:packs`, then
  `demo:seed` and `demo:reset` after the e2e. The demo audit is reseeded: "2 tools seen".

### Concerns

1. **med-spa's ticket rose from $216 to $527.** It is AmSpa's sourced figure, the right measure for "Average ticket", and fits
   EN405's "independent public source". The two estimates on it rise by 527/216, to $2,767–$7,115 and $2,108–$4,216; the research
   file's MS §3 shows $1,134–$2,916 and $864–$1,728. Both estimates stay hidden until switched on, because they rest on assumptions.
   Break-even in proposal mode is now cited to AmSpa ("At the benchmark $527 per treatment"). If the controller wants the lower,
   vendor-sourced figure kept as [A] at $216 instead, that is a one-line pack change plus a version bump.
2. **The report's catalog prices of tool-named products are now cited** (EN405's exemption). Before, the claims check dropped a
   HighLevel or "AI Receptionist" price and showed it as not verified.
3. **`VENDOR_WORDS` is a list.** A new vendor in future research passes until it is added. The pack content test catches any vendor
   on the list.
4. **The audit report's own header still reads "Checked <start day>"** (Batch C). EN407 and M-8 named only the proposal sentence, so
   I left the header alone. It is untrue for a person's check logged days later. A one-word fix ("Checked from …") would cover it.
5. **The editor's "Needs without a published figure" says "source not verified"** for the three reasons EN405 made ours. Those were
   read on the vendor's page; they are not cited because they are a vendor's. The text there is staff-only.
6. `tests/unit/scripts/demo-safety.test.ts` and `supabase/config.toml` were not touched.

### Proposals (unnumbered)

- The audit report header: "Checked from <start day>", or the start-to-review range.
- A research-basis code for "read, but a vendor's" (`vendor`), so the editor can say so instead of "source not verified".

## Fix round 2 (re-review of fix round 1: R-1, R-2, R-3)

**Status:** DONE. All three items are fixed and pushed. `feat/lane2-audit-d` is at **a628175d** (from 13ddd693). Origin feat is still
008157ff and is an ancestor. No migration was added and no function was re-created. Both fix-round-1 proposals above are now done (R-2,
R-3).

### Commits

| Hash | Subject (short) |
|---|---|
| d6b22b33 | fix: R-1 (EN407), what we observed is one source per name, address and day |
| 488e7e8a | fix: R-2, the printed report's header reads "Checked from <first day>" |
| a628175d | fix: R-3, the editor says "a vendor's own figure, so not cited" for the EN405 reasons |

### What changed

- **R-1.** The report's `cite` keys every source by name, address and day. The proposal's Sources list keys what we observed by name,
  address and day. Every other source keeps one entry per link, so one pack page still gives one source.
  - A call and a text logged two days apart are now two entries. Each item reads its own day.
  - The same source on the same day is still one entry.
  - Tests, each failing on the old code: the report (two entries, gaps cite 1 and 2), the feed (each gap's own day) and the view
    ("Seen Oct 10 … Source 1", "Seen Oct 13 … Source 2").
  - One existing proposal pin moved. Two observed sources with different names at one address are now two entries, as the report
    already listed them.
  - Reports and proposals frozen before this keep the sources they were frozen with.
- **R-2.** `audit-report.tsx` reads "Checked from <first day>". Each later check is dated in Sources. A component test, failing on the
  old header, checks it.
- **R-3.** The pack schema gains research basis `vendor`: read on a software vendor's own page, and never shown to a prospect.
  - The four EN405 reasons carry it: the job-estimate and hvac calls, membership's replies and med-spa's growth.
  - The editor's staff-only line reads "Not shown to the prospect: a vendor's own figure, so not cited" for these, and "source not
    verified" for the rest.
  - Their reason text is feat's wording again, because the line now says why. Fix round 1's "(…, so not cited)" is gone.
  - The pack versions stay 16, 17, 15 and 2. They are unpublished, so the lane-2 database was reset and reseeded.
  - Tests: the content pin of each reason's basis (failed before the pack edit), and the e2e editor line on the hvac calls reason.

### Tests run (lane 2, 563xx)

- **Unit:** packs, proposals, business-audit, demo-data and funding claims: **47 files, 1,253 passed**.
- **pgTAP** (none touched; rerun after the reset): contract and functions **93/93**.
- **Typecheck:** 0 errors. **Lint:** 0 errors, the same 2 warnings. **gen:types:** no diff.
- **E2E** under `e2e.lock` (taken at 05:19:56, deleted at 05:22): business-audits, proposals and demo-audit **31/31**, first run.
- **Database:** `db reset`, a 15 s wait, `seed:packs` (14 packs), `demo:seed`, and `demo:reset` after the e2e. The demo audit line
  still reads "2 tools seen".

### Concerns

- The med-spa ticket concern from fix round 1 still stands ($527 AmSpa against MS §3's $216). The controller accepted the source.
- A report frozen before R-1 that merged two days into one source keeps that one entry. Only new reviews split them.

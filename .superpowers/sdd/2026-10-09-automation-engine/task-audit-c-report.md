# Audit tool, Batch C (Task 0, Tasks 9, 10, 11, 12, 13): report

**Status:** DONE_WITH_CONCERNS. The full gate is green on the head **dbe73abe** (one step, seed:packs, failed once on a schema-cache race right after the reset; see Gate). Concerns below: the Google logo (text attribution only), V18, and the items a reviewer should know.

**Branch:** `feat/lane2-audit-c` in `Worktrees\lane2`, cut from origin `feat/automation-engine` at **c0763c79** (it holds Audit Batch B, R5a-3 and C172: checked in `git log`). Pushed: `origin/feat/lane2-audit-c` at **dbe73abe** (new branch; feat and main untouched).
During the work origin feat moved to **86175a56** (Merge R5b-1). Overlap with it, all mechanical: `src/lib/database.types.ts` (regenerate), `supabase/tests/{rls,schema}.test.sql` (my `business_audit_usage` lines beside R5b-1's `calendar_busy`), `docs/go-live.md`, `tests/unit/admin-client-guard.test.ts`, `tests/unit/automation/describe.test.ts`. R5b-1's migration `20261024120147_google_busy` sorts before mine. **I did not re-create `private.health_check`.**

**Rulings and carries followed:** EN359, EN365, EN366, EN367, EN374, EN379 (C186, C187), EN385 (no capped array inside a plain union: none added), EN392 (noted: health_check untouched), C189 (the New audit page already declares `maxDuration = 120`; the deal section's Run again links to it; no new page starts an audit).

## Commits

| Hash | Subject (short) |
|---|---|
| 170290e8 | feat(proposals): Task 0 (EN366): Workflows, Conversations and Payments live in the module list |
| a04bfbf2 | feat(audits): Task 9: live Google data on a click, Find on Google / Not on Google, usage meter |
| 14242d5f | feat(audits): Task 10: person checks; findings_replace is the service role's (C186) |
| 4d079468 | feat(audits): Task 11: the assistant-answer sample (EN365) |
| f8c3761d | feat(audits): Task 12: the report builder and auditFactsCheck |
| 0b524e43 | feat(audits): Task 13: review and freeze, the report and print page, the deal section; review is the service role's (C186) |
| 00325c0f | fix(audits): Google lookups gate on entitlements staff can read; person sources named by their check |
| 39283ce8 | test(e2e): Batch C e2e (place step, Show Google data, answers, person checks, freeze, print, deal section); review switches in local state |
| dbe73abe | fix(audits): the print-only cut of a long sentence shows on paper |

Diff against c0763c79: 66 files, +4,057 / −104. Migrations (all after feat's newest at the base): `20261024153716_business_audit_usage`, `20261024155425_business_audit_person_checks`, `20261024161945_business_audit_review_server`. No pack touched, so no pack bump.

## Task 0 (EN366): the module list

- `src/lib/proposals/modules.ts`: `automations`, `inbox` and `billing` are `live`, `delivered_on: "trifecta"`, with evidence files (each checked by `evidenceProblem`, which the registry test runs):
  - Workflows and automations: `src/app/(app)/clients/[clientId]/workflows/(list)/page.tsx` (the engine's Workflows page);
  - Conversations inbox and texting: `src/app/(app)/clients/[clientId]/conversations/page.tsx` (Task R4a-1);
  - Memberships and billing: `src/app/(app)/clients/[clientId]/invoices/page.tsx` (invoices, payment links; subscriptions in `src/lib/payments/subscriptions.ts`).
  - Calendar was already live (R5a-3).
- Tests: `tests/unit/proposals/modules.test.ts` pins the new live set and entries (seen failing first: 2 failed); its rule tests (evidenceProblem, status words, isLive) now use a fixture entry and the `live()` registry fixture, never `MODULES`. `tests/unit/proposals/build.test.ts`: the "no guarantee" pin uses `live("crm")` (with the inbox live, the real registry now offers the texting guarantee).
- **Behaviour change to note:** with the inbox live, the offer form no longer says "Neither is live yet" for the guarantee, and proposals count the tools these three modules replace. "Memberships and billing" is now live in the proposal words although memberships beyond subscriptions are not a separate feature (EN366 named Payments).

## Task 9: Google live data, the usage meter, the place step

- Migration `business_audit_usage`:
  - table `business_audit_usage (agency_id, month, sku, calls)`, owners and admins read it (`admin_agency_ids`), only `business_audit_usage_add(p_client_id, p_sku)` writes (definer, `require_client_access`); the SKU check refuses others (23514);
  - `business_audits.city` (typed by the person, ≤ 100);
  - `business_audit_start` re-created from its newest body (20261024011745) with `p_city` and `p_not_on_google`; the old signature dropped (no overloads). "Not on Google" stores `profile_not_found` (a fixed sentence with the date in the account's zone) with the person's evidence; a listing and Not on Google together are 22023. Batch B proposal 1 closed.
- `src/lib/business-audit/google.ts` (server-only): `findPlaces` (Text Search Pro, `places.id,places.displayName,places.formattedAddress`, `pageSize` 5), `placeLive` (Place Details Enterprise, `id,displayName,formattedAddress,businessStatus,rating,userRatingCount,regularOpeningHours,websiteUri,nationalPhoneNumber,googleMapsUri,primaryType`), `nearbyLive` (Text Search Enterprise, `places.id,places.displayName,places.rating,places.userRatingCount,places.websiteUri,places.googleMapsUri`, `pageSize` 4, the prospect removed, 3 kept), `liveGoogle` (the panel's data, read with the member's session; demo agencies and audits with no listing make no call). `fetch(…, { cache: "no-store" })`, a 10 s timeout, codes only (`PLACES_HTTP_<status>`, `PLACES_TIMEOUT`, `PLACES_UNREACHABLE`), each answered call counted by SKU, no response logged. Photos and reviews are never asked for.
- `src/lib/business-audit/live.ts` (pure): `liveFindings` gives `profile_not_operational`, `profile_no_hours`, `profile_no_website`, `profile_phone_mismatch`, `reviews_fewer_than_nearby` ("on Google Maps now"); a `LiveFinding` has no evidence and no writer takes it.
- `PLACES_BASE_URL` test override (origin `https://places.googleapis.com`) in `test-override.ts`, both vitest configs, `playwright.config.ts` (`PLACES_MOCK_PORT`, default 4690), `.env.example`, go-live §11; with the override set the app needs no key (the mock never reads it). Mock `tests/integration/mocks/places.ts` with marker values.
- Actions: `findBusinessPlaces` and `showGoogleData`, 10 a minute per member each [A] (`perMinute`; the live one is shared with the printed report through `liveLookups` in google.ts), only for the agency's own ai-agency account (`hasAudits` on entitlements, which assigned staff can read), never for a demo agency. `startBusinessAudit` takes `city`, `placeId`, `notOnGoogle`.
- Screens: New audit gains City and the place step (`place-picker.tsx`: Find on Google, the candidates, Not on Google, Not checked; "Listings from Google Maps"). The audit page gains "On Google Maps now" (`live-google-panel.tsx`, a client component): Google is asked **only when Show Google data is pressed**; the answer lives in component state, so the page's 10 s refresh (a server re-render) never asks again (**C187 closed**, e2e: a reload makes no Places request). `live-google-view.tsx` renders it with each place's Maps link and the attribution.
- The worker keeps the site's published numbers (`tel:` links as E.164, at most 5) in the search check's result, for the phone match and the test call.

## Task 10: person checks

- Migration `business_audit_person_checks`:
  - **C186 closed (findings):** `business_audit_findings_replace` re-created from its only body for the **service role only**; the server logs the person's row with the member's session first (`business_audit_test_log` / `_observe`, which check access), rebuilds that check's findings from the stored rows (`personFindings`) and writes them through `scopedDb`. No member can store a finding sentence.
  - `business_audit_test_follow_up`: a missed call's call back or a text's first reply, and how long a person looked (`checked_until`); BA007 for a time in the future or before the test.
- `src/lib/business-audit/people.ts` (pure): `OBSERVATION_FIELDS`, `socialField`, `personFindings` for response (call_not_answered, after_hours_not_answered, no_callback, text_no_reply, text_slow_reply), reviews (reviews_unreplied: fewer than half of the 10 newest, or of all when fewer; reviews_stale: newest over 90 days), ads (ads_running / no_ads_seen, and the side-by-side sentence with a missed call, no conclusion), social (social_inactive: over 30 days). Exact event and time in the account's zone; no rate or percentage. Thresholds in `thresholds.ts` [A].
- Actions: `logAuditTest`, `followUpAuditTest`, `recordAuditObservation`, `beginEvidenceUpload` (a signed upload into `<client>/<audit>/<uuid>.<ext>` after the RLS read), `evidenceFileUrl` (a 60 s signed download after the RLS read of the evidence row).
- Service role: `src/lib/actions/business-audits.ts` joins `ALLOWED` with its comment (EN367, refresh §T10); `AUDIT_ACTION_DIRECT_CALLS` pins the two storage uses, and a test pins that each one reads through RLS before `createAdminSupabase()` (also `rebuild`, each person action's RPC before its rebuild, and the freeze).
- Screens (`person-checks.tsx`, `test-log-form.tsx`, `observation-form.tsx`, `evidence-upload.tsx`): the test call ("Call from an ordinary phone, not the app's Call button.", real first name, no voicemail, no recording, the pack's question), the test text only when the site offers texting, the logged tests with their follow-up, the Google reviews form (with the listing's Maps link), the ads form (Meta Ad Library and Google Ads Transparency Center links), the social form (one date per linked profile; the worker now keeps the linked profiles in the social check's result), an optional screenshot on each, "View screenshot" in the proof.
- `tests/unit/business-audit/imports.test.ts`: no business-audit file imports `@/lib/connectors/**` (except the test-override and plain HTTP helpers), `@/lib/calls/**`, `@/lib/conversations/**`, `@/lib/automation/providers`, `@/lib/actions/{messages,calls,conversations}`, `@twilio/voice-sdk`, twilio, telnyx or resend.

## Task 11: the assistant-answer sample (EN365)

Facts checked in the claude-api skill reference (loaded before writing): model ids `claude-haiku-5-5` and `claude-sonnet-5-5`; `web_search_20250305` exists in SDK 0.129.0 with `max_uses`, `user_location { type: "approximate", city, region, country, timezone }` and `allowed_callers`; usage `server_tool_use.web_search_requests`; effort through `output_config`; Haiku 5.5's effort default is medium; Sonnet takes the `"default"` server-side fallback.
- `answers.ts` (server-only): `ANSWER_MODEL` = Haiku 5.5 (`AI_MODELS.reply`), `ANSWER_FALLBACK_MODEL` = Sonnet 5.5 (`AI_MODELS.draft`). **V18 is still [S]** (whether Haiku 5.5 takes web search): the first question is asked on Haiku; a 400 there moves the run to Sonnet ("Haiku when its web search works, else the mid model"). `web_search_20250305`, `max_uses: 2`, the city and region as location, effort low, the three questions at once (60 s each [A]). Only the business's category and city go out (the questions), never its name.
- Cost: tokens at `aiCostMicrocents` plus `web_search_requests × WEB_SEARCH_MICROCENTS` (new constant in `prices.ts`, 1 cent); written to the check and the audit (`business_audit_check_save`) and to Trifecta's own account through `ai_usage_add`. Gated on the cap only (`ai_step_facts`: `used_microcents >= cap_cents × 10^6` → skipped `AI_CAP_REACHED`). A failed sample still counts what it spent.
- `answer-rules.ts` (pure): `answerFindings` (not_named_in_answers, "When we asked 3 questions people ask about med spa in Austin on <date>, your business was not named in the answers."; its evidence is one quote row per question: the question, an excerpt ≤ 200, the cited pages) and `faqFinding` (no_faq from the home page and its links). `match.ts`: `namedIn` (whole-word name, a company suffix dropped, a one-word name only beside the city, or a cited page on the domain).
- Worker: the answers check runs in the slow lane; skipped `NOT_SET_UP` (no key), `NO_QUESTIONS` (no industry), `NO_CITY`, `AI_CAP_REACHED`. The audit page shows "Answer details (internal)" with the question, the excerpt and the cited pages as links (citations stay internal).
- Mock: `tests/integration/mocks/anthropic.ts` gains one optional `reply` hook (minimal touch, R4c owns it).

## Task 12: the report builder and auditFactsCheck

- `src/lib/business-audit/report.ts` (pure): `REPORT_CAPS`, `AuditReport`, `buildAuditReport`, `auditFactsCheck`.
  - Lacks by severity then check order, 6 shown, the rest counted; each with a "what we observed" source (person sources named by their check).
  - Needs: the industry's over the finding's default (signals carry their own); one line per need with every gap number.
  - Save: the lowest priced catalog row of each tool seen; counted only when it replaces, is a proposal source and every module is live; otherwise one reason ("kept: we connect to it", "price not verified", "price not published", "Replaced when … ship"); counted ones summed in `save_total`.
  - Gains: the industry's estimates for the gaps shown (money estimates only), never summed, assumption ones hidden unless shown and then "Assumption"; the glance shows the single largest.
  - Not checked: person checks never logged, failed or skipped checks, in prospect words (a staff reason that could name a tool or the AI limit is never printed).
  - EN374: a source whose name or address the claims check refuses is not listed, and its fact reads as an assumption (a catalog price then counts nothing).
  - `include_evidence_page` adds the gaps past the 6.
  - auditFactsCheck: unlabelled number, sourced number without its source, gap without a source, any sentence `claimProblems` refuses (lacks, needs, gains, not checked, method, save words, sources; never the tool names), a gain without both ends, a headline gain that is not one shown, a rate made from test calls.
- `usd`/`showValue` from `figure.ts`; **no change to `figures.ts` or `KINDS`**. `load.ts` gives each finding its check and tool, each check its reason code, the pages read, and the frozen report.

## Task 13: report page, print, review and freeze, deal section

- Mock first: `LEDGER\design\mocks\audit\report.html` with `report-1440.png`, `report-390.png`, `report-letter.pdf` (1 page) and `report-letter.png`; source `design/mock-src/audit-c-report.mjs`.
- Migration `business_audit_review_server`: **C186 closed (report)**: `business_audit_review` re-created from its only body for the **service role only**, with the reviewer as `p_user_id`, who must still reach the client (`private.client_ids_of`), else 42501; the old signature dropped.
- `freezeAuditReport`: reads the audit through RLS, refuses unless in review, builds through `review.ts` (`reportInput`: the pack, the agency's name, the registry, the reviewer's choices) and `buildAuditReport`, refuses on any blocker in words, then freezes through `scopedDb` with the session user. The browser sends only the choices.
- The audit page: "Review and freeze the report" (once nothing automated is left) with the assumption-gain switches and "Include the evidence page" (the preview follows the address `?show=…&evidence=1`; the boxes answer at once), the blockers, the preview (headings h3/h4 under the page's own h1), Freeze report; once frozen, "The report" and "Open the printed report".
- `src/app/(print)/layout.tsx` (no shell, always light, the `[data-proposal]` hook) and `(print)/clients/[clientId]/business-audits/[auditId]/report/page.tsx`: 404 unless reviewed and reachable (`auditClient`); the frozen report plus the live Google strip read at print time (counted, rate-limited with Show Google data); "Download PDF" is `window.print()`. Print rules are a page constant (`AUDIT_PRINT_CSS`, `@page { size: letter; margin: 0 }`), not globals.css; a sentence over 110 characters [A] is cut at a word with "…" on paper only (Tailwind's `print:` variant).
- `audit-report.tsx`: header band, three glance tiles, the 2 × 2 parts with table caption, the live strip (`LiveStrip`), how we checked, not checked, sources, the optional evidence page; status in words plus a shape.
- `audit-section.tsx` on the deal page, right after `<ProposalSection` (not in R5a-3's Book area): the latest audit of the deal's company or of the deal, its state in words, Open the audit, Print report once reviewed, Run again.

## Outside facts used (read 2026-10-22 in the refresh; not re-fetched: no live call allowed)

V1–V6 (Places SKUs, field tiers, `pageSize`, field masks, caching, attribution), V16–V17 (web search versions, `max_uses`, `user_location`, `web_search_requests`, $10 per 1,000, citations; token prices match `prices.ts`). Still [S]: **V18** (Haiku 5.5 web search: handled by the runtime fallback), V10 real response shapes (fixtures wait for Renan's key).

## TDD evidence

Seen failing first, then passing: modules.test (2 failed); business_audit_usage.test.sql (16 planned, died at the missing function); guard tests rls/schema (4 failed on the new table); live.test (module missing); people.test (5 failed on missing thresholds); imports.test (found `@/lib/connectors/http`, then allowed with a reason); the C186 findings_replace pin (failed with the grant put back); the review pins (5 failed before the migration); admin-client-guard (the actions file not allowed yet); the search check's phones assertion (failed with server.ts stashed).
Written before the code but first run after it (passed at once), then checked with mutants, each killed: actions T9 (rate limit removed, own-account check removed: 2 failed); audit-answers int (search cost removed, cap gate removed: 2 failed); report (isProposalSource dropped 2 failed; severity order dropped 1; estimateShown dropped 1; EN374 drop removed 1). match.test, audit-report.test, audit-google int (its marker scan proven by writing a marker: failed) and the T10/T13 action tests were not mutation-checked beyond that.
The e2e specs were written after the pages; their first runs found three real problems (the proof locator, the region names, and the review switches not answering until the server re-render, fixed in the component) and the screenshot run found a fourth (the print-only cut never showed on paper: fixed in dbe73abe).

## Gate

Lock `Worktrees\e2e.lock`, holder "lane 2 Audit Batch C", 13:33:06 to 14:54:14 (taken after lane 1's "merge R5b-1" released it). Before the gate, under the lock: the audits spec alone four times while fixing it (6/1/4, 6/1/4, 8/1/2, then 11/11) and the screenshot copy twice (9/1/1: its PDF was made under screen media, a shots-script slip; then 11/11). Logs: `C:\Users\Renan\AppData\Local\Temp\claude\C--Users-Renan--claude-spares-spare-GrgiN1\c779e422-3cb0-4a44-bf97-bd5ab7386f82\scratchpad\gate\` (summary.txt and one log per step).

| Step | Result |
|---|---|
| db reset (local) | pass |
| seed:packs | **exit 1**: `PGRST205 Could not find the table 'public.packs' in the schema cache`, 1 s after the reset (PostgREST had not reloaded). demo:seed, 13 s later, runs seed-packs itself and succeeded; 14 packs present. Run alone once afterwards: "Seeded 0 new pack(s); 14 already up to date". A timing race of the gate script (no wait after reset), not code |
| demo:seed | pass |
| test:db | **PASS, 158 files, 7,606 tests** |
| unit | **285 files, 6,196 passed** |
| int | **85 files, 885 passed** (19.6 min) |
| typecheck (next typegen + tsc) | 0 errors |
| lint | 0 errors, 2 warnings (`.superpowers/…/mock-src/98-batch1.mjs`, `partners.mjs`; not this branch) |
| build | pass; `/clients/[clientId]/business-audits/[auditId]/report` listed |
| gen:types | no diff |
| WHOLE e2e | **460 passed, 0 failed, 0 flaky** (42.2 min). The C172 M3 log printed 8 `requestfailed GET …/auth/v1/user ERR_CONNECTION_RESET` lines (the tests' own sign-outs, as at the C172 merge); no test failed with them |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | pass; lock removed |

## Screenshots

`LEDGER\design\built\audit-c\`: new-audit-place-step (1440, 390), audit-page-live-google (1440, 390), audit-page-person-checks (1440, 390), audit-page-review (1440), report (1440, 390), report-letter.png and report-letter.pdf (1 page), deal-audit-section-1440. Made by a temporary copy of the spec (archived as `design/mock-src/shots-audit-c.spec.ts.txt`, with its generator `make-shots-audit-c.py.txt`; never committed).

## Concerns

1. **The Google logo is not shown.** Google asks for its logo by default and allows the text "Google Maps" only where there is no room (refresh V6, brief T9). The official logo file is not in the repository and downloading it needs approval, so every width shows the text "Google Maps" (marked `ponytail:` in `live-google-view.tsx`). One small step: add Google's logo file to `public/brand/` and show it above 640 px.
2. **V18:** whether Haiku 5.5 takes web search is unconfirmed; a 400 moves the run to Sonnet 5.5 (about $0.14 an audit instead of $0.06). The first live run shows which; `result.model` on the answers check records it.
3. **EN365's $50 cap** for Trifecta's own account is a setting (Sending rules), not code; go-live says so. Until then the sample stops at $20 a month (about 330 audits on Haiku).
4. **The answer sentence's date is in UTC** (the worker does not read the account's zone); person and Not-on-Google dates use the account's zone.
5. **"Prepared by" is the agency's name** (as proposals use it) and is not run through the claims check; an agency whose name holds "AI" would print it.
6. **Live gaps are shown in the live strip,** not numbered among the stored gaps (spec §6 merges them at render); numbering stays stable between the frozen report and the print.
7. **save_total adds the counted lowest prices whatever their unit** (per seat, flat): fine for one or two tools; label them per unit if a report ever counts mixed units.
8. **Merge:** `business_audit_start` and `business_audit_review` change signature (old ones dropped); any later re-create copies from `20261024153716` (start), `20261024155425` (findings_replace) and `20261024161945` (review).
9. The FAQ gap reads the home page and its links only (one page): its sentence says so.

## Proposals (unnumbered)

- Add Google's official Maps logo to `public/brand/` (a download for Renan or the controller to approve) and switch the attribution to the logo above 640 px.
- After the first live audit with Renan's key, save `places-real.json` and an answer response as fixtures (refresh V10), and note which model the sample used (V18).
- A "Prepared by" display name in the agency's settings, checked by the claims check, instead of the agency's name.
- Give the worker the account's time zone (the claim could return it) so the answer sentence's date matches the others.

## Fix round 1 (task-audit-c-review.md; Rulings EN396, EN397)

**Status:** DONE. All three Important findings and every Minor are fixed, except C194 (the Google logo needs a download, so it waits for Renan). Pushed `origin/feat/lane2-audit-c` dbe73abe..**5f4528e1**, a fast-forward. Two new migrations; the three Batch C migrations were not edited.

### Commits (one per fix)

| Hash | Fix |
|---|---|
| 96091edd | I1 (EN396 (4)): every date a prospect reads is the account's day |
| eeed7c6b | I2 (EN396 (7)): savings are added only when their units match; each price prints its unit and label |
| 4c2ada2d | I3: a gain cites its sourced figures and says "assumption", on its line and on the headline |
| a85250be | M1, M2, M3 and M13 (all in `answers.ts`'s request and sample code, so one commit) |
| 49128723 | M4: the printed page tells staff when its live Google part is missing |
| 06eb78d0 | M5: the place ID is checked at the boundary (migration `20261024192104_business_audit_place_id_check`) |
| 0a953932 | M6: person findings stored under their own check (migration `20261024192246_business_audit_person_finding_checks`) |
| 163d801e | M7: behaviour tests for both evidence actions; kills mutant G |
| d6eb2f95 | M8: a two-gain fixture; kills mutant H |
| 53c35419 | M9: a call back at 72 hours; kills mutant J |
| 849b6bd9 | M10: the paper cut keeps a sentence's closing date (I1 already made the source dates words) |
| 68fc0f81 | M11: the save table's scroll box is a labelled region the keyboard reaches |
| 8b835026 | e2e: a priced tool, axe at 390 px with its row (M11), the print page 404 to unassigned staff (M12), the I3 headline and citation |
| 5f4528e1 | the save table's tool and page cells break only between words (the retaken screenshot showed "HubS pot") |

### What changed

**I1: dates in the account's time zone.**
- The worker reads the time zone of each client it claimed, in one read limited to those clients. That read is pinned in `AUDIT_WORKER_DIRECT_CALLS` as `from clients`.
- Every dated sentence takes that zone:
  - the answer sentence;
  - the FAQ gap;
  - the site rules (an optional `zone` on `SiteInput`);
  - the speed findings (`speedFindings(facts, url, zone)`);
  - the certificate sentence.
- The report's `checked_on` is the account's day. Its source dates are words in that zone. Catalog dates are words.
- `reportInput` loads `clients.timezone`. A new helper, `dayIn`, is in `format.ts`.

**I2: savings units.**
- Each save row now carries `unit` and `per_user`.
- `save_total` adds only flat prices, or holds a single per-seat price. Otherwise it is null, and the glance says "N tools counted: see What you could save". `save_total_per_user` adds "per seat" to the glance.
- The price cell now prints `price_label`: priceLabel, the unit, the basis words and the check date.
- `auditFactsCheck` refuses a total over mixed units and a total that is not the sum.

**I3: gain sources and the Assumption label.**
- Pack sources are only noted at resolve time. A gain that is shown cites the sources of its `factors`, so Sources holds no orphan entry. This removed the Zenoti line from the built report.
- A factor whose source EN374 drops makes its gain an Assumption, hidden until shown.
- Gain lines print `[n]`. The headline reads "(estimate, assumption)" when its gain is one.
- `auditFactsCheck` refuses an Estimate that cites nothing and a source number out of range.

**M1, M2, M3, M13: the answer sample.**
- **M1:** only `stop_reason: end_turn` with non-empty text counts as an answer. A refusal, a cut-off or paused turn, or an empty answer is `AI_NO_ANSWER`. It is never read as "not named", and its spend is kept.
- **M2:** `runAnswerCheck(input, client, notAfter)`:
  - the first request's timeout is half of the time left;
  - the other two get what is left;
  - each is capped at 60 s;
  - under 10 s left, the check returns `AI_NO_TIME` (new words) and runs again next time;
  - the header now says what the code does.
- **M3:** `AnswerError` carries the model that answered. The worker's `spend()` uses it.
- **M13:** the header says only the questions go out.

**M4:** `liveMissing()` gives one line for staff when the live part is missing: rate limit, Google error, not set up, or demo. It is `data-print-hide` above the printed report.

**M5:**
- `startSchema.placeId` takes only `^[A-Za-z0-9_-]{1,300}$`.
- A table check, `business_audits_place_id_format`, holds the same. Postgres counts a repeat only to 255, so the length is checked apart.
- A unit test pins that a bad stored ID makes no fetch.

**M6:** `business_audit_findings_replace` is re-created from its newest body (20261024155425): service role only, grants restated, no overload.
- Each row keeps its own `check_key`.
- The test calls may write the booking check's person gap (`after_hours_not_answered`). Any other check or key is 22023.
- Rebuilding the calls removes their own open findings and that booking gap only. The worker's booking findings stay. pgTAP pins all three.

**M7–M9 (tests only):**
- **M7:** a frozen, missing or wrong-type upload is refused before signing. The path is `7/41/<uuid>.jpg`. A download needs an evidence row with a file and is signed for 60 s. Another client's folder is refused.
- **M8:** a two-gain fixture; the headline is the larger gain, never the sum.
- **M9:** a call back at 72 hours still gives `no_callback`.

**M10:** `paperCut()` keeps a closing "on Oct 24, 2026." or "(read Oct 24, 2026)." whole and cuts before it.

**M11:** the table wrapper is `role="region"`, `aria-label="Tools and prices"`, `tabIndex={0}`. The e2e site now loads HubSpot's script, so the printed report has a priced row ("per seat", "Not counted: price not verified"). axe runs at 390 px with that row.

**M12:** the e2e checks that `/report` is a 404 for staff not assigned to the account.

### Mutants (each on a scratch edit, then restored)
- **G**, `evidencePath` without the client (`^[0-9]+/`): killed by M7's test.
- Removing `openAudit` from `beginEvidenceUpload`: killed.
- **H**, the headline as the sum of the gains: killed by M8's test.
- **J**, the call-back window ignored: killed by M9's test.
- The I1 worker change: stashed, the int zone test fails ("expected … to contain 'Oct 25, 2026'").

### Seen failing first
- I1: zones.test 3 failed; report zone test; int zone test (with server.ts stashed).
- I2: 2 failed.
- I3: 3 failed.
- M1–M3: 7 failed.
- M4: 1 failed.
- M5: pgTAP 2 failed, action test 1 failed. `placeLive`'s guard test passed: it pins behaviour that was already there.
- M6: pgTAP 2 failed.
- M10: 1 failed.
- M7 tests passed at once. Their mutants were killed.

### Tests (focused, as asked)
- **pgTAP**, business_audit_usage, _functions, business_audits, _worker, rls, schema and access: **7 files, 288 tests, PASS**.
- **Unit**, `tests/unit/business-audit/*`, actions/business-audits, admin-client-guard, `tests/unit/proposals/*`, automation/describe and test-config-overrides: **40 files, 615 passed**.
- **Integration**, audit-answers, audit-google and audit-worker: **3 files, 21 passed**.
- **typecheck** (next typegen + tsc): 0 errors.
- **lint**: 0 errors, the 2 old mock-src warnings.
- **gen:types**: no diff.
- **e2e** `business-audits.spec.ts`, under the lock at 16:13–16:22 and 16:22–16:27 (taken after lane 1's R5b-2 released it):
  - the first run failed on the old headline words (1 failed, 2 did not run);
  - a second run failed on a test regex that `sed` had mangled;
  - then **11/11**, and **11/11** again after the table-cell change;
  - demo:reset run after each lock; lock removed.

No full suites were run, as asked.

### Screenshots retaken
`design/built/audit-c/` was all retaken:
- the report now shows the price label, the gain's citation `[6]`, "(estimate, assumption)", word dates, and the paper cut keeping its date (L4);
- report-letter.pdf is still one page.

The temporary spec is archived again as `design/mock-src/shots-audit-c.spec.ts.txt`.

### Left, and why
- **C194, the Google logo:** it needs a download Renan approves (EN396 (1)). The text "Google Maps" stays.
- **Nothing else from the review is left.**

## Fix round 2 (task-audit-c-re-review-1.md; Ruling EN400)

**Status:** DONE. R-I1 and the four Minors (R-M1 to R-M4) are fixed, each with a test seen failing first. Pushed `origin/feat/lane2-audit-c` 5f4528e1..**6f05e213**, a fast-forward. One new migration; no earlier migration was edited.

### Commits (one per fix, staged by path)

| Hash | Fix |
|---|---|
| 286dc22f | R-I1: the worker's check save never removes a person's gap stored under its check (migration `20261024203747_business_audit_check_save_person_gaps`) |
| fc290f7a | R-M1: savings units compared by the whole unit; the glance says "priced in different units" |
| 8c57e566 | R-M3: a price not read on the vendor's own page cites no source, prints "not checked on the vendor's page", and is never counted |
| 95edde24 | R-M2: a failure after the worker's claim saves the claimed checks as failed, so check_save tries each again |
| 6f05e213 | R-M4: the answer sample's first question may take half the time left, up to 60 s |

### What changed

**R-I1 (the regression from M6).**
- `business_audit_check_save` is re-created from its newest body (20261024010300). It is service role only, with its grants restated and no overload.
- Its delete of the check's open findings now skips the booking check's person gap (`after_hours_not_answered`). That is the only person key stored under a worker check (fix round 1, M6). The worker's own booking gaps are still replaced on each save.
- New pin `supabase/tests/business_audit_person_gaps.test.sql` (plan 4). It replays the reviewer's probe (`probe_m6.sql`):
  - a person logs the after-hours call while the booking check runs;
  - the worker then saves booking as done with no finding of its own;
  - the person's gap stays open;
  - the worker's old `no_web_form` gap is gone.
- Before the migration, test 3 failed (have 0, want 1). After it, 4/4 pass.

**R-M1: units.**
- `perUnit(row)`: the row is per_user, or its unit names "per" anything other than "plan" or "month". So "per location", "per sub-account (location)", "per report" and "flat + per transaction" are per-unit. "per plan (100 / 500 / 2,000 unique customers)" and "per month, 12-month contract" are flat.
- `sameUnit`: one row, or all rows flat. Two per-unit prices of different tools are never added.
- `save_total_per_user` is replaced by `save_total_unit`. It holds the single counted price's own unit ("per seat", "per location"), or null for flat prices.
- The glance prints that unit: "$10 a month per seat". A unit that does not start with "per" prints in brackets.
- With counted prices in different units, the glance reads "N tools counted" and "priced in different units: see What you could save".
- The field was never merged or frozen outside dev databases, so nothing reads the old name.

**R-M3: unverified prices.**
- Only an `isProposalSource` row is cited to the vendor's page. Any other price is labelled `assumption` and has no source number. Its label keeps the basis words ("not verified on the vendor page", "third-party figure", "vendor page, search excerpt").
- Its reason is "not checked on the vendor's page", and it is never counted. A kept tool (fit `connect`) that is unverified is no longer cited either.
- A verified row whose citation EN374 drops still reads "price not verified".

**R-M2: the zone read.**
- The second claim and the time-zone read now sit in one try. On a failure, every check claimed so far is saved as `failed(codeOf(error))`, for example `DB_57014`. `check_save` then requeues each once.
- The run returns `{ claimed, saved }` and does not throw. A throw left the checks locked until the next claim marked them CHECK_LOST, a final failure.
- The second claim was the same bug (a failed slow claim stranded the site claim), so it is covered too.

**R-M4: the first question's timeout.**
- The first question now gets `min(60 s, time left / 2)`: 40 s with 80 s left (it was 30 s), and 60 s with 300 s left. This holds for the Haiku ask and for the Sonnet ask after Haiku's 400.
- The other questions still get `min(60 s, time left)`.

### Seen failing first
- R-I1: pgTAP test 3, "have 0, want 1".
- R-M1: 4 failed:
  - the new per-location test (got a 4,600 total);
  - the `save_total_unit` assertion;
  - the glance-words test ("priced per seat and per plan");
  - the fixture's "per seat" glance.
- R-M3: 2 failed (Podium and Tidio's reason; HubSpot's `sourced` kind).
- R-M2: 2 failed (both rejected with the old throw).
- R-M4: 1 failed ("expected 30000 to be greater than 39000").

### Tests (focused)
- **pgTAP**, business_audit_functions, _person_gaps, _usage, _worker, business_audits and audit_team: **6 files, 223 tests, PASS**.
- **Unit**, `tests/unit/business-audit/*`, admin-client-guard, pgtap-guard, `tests/unit/proposals/*` and `tests/unit/actions/*`: **1,411 passed**.
- **Integration**, audit-answers, audit-google and audit-worker: **3 files, 21 passed**.
- **typecheck** (tsc): 0 errors. **lint** on the changed folders: 0 errors. **gen:types**: no diff (after R-I1).
- **e2e** `business-audits.spec.ts`, under the lock (holder "lane 2 audit C fix round 2", 17:01:01 to 17:06:01, taken after lane 1's R5b-2 fix round 1 released it): **11/11** (2.4 min). It now pins HubSpot's row as "Not counted: not checked on the vendor's page" with no source number. demo:reset run; lock removed.

### Screenshots retaken
`design/built/audit-c/` was retaken in the same lock (the temporary spec, 11/11). The report's HubSpot row now reads "not checked on the vendor's page" with no `[n]`. report-letter.pdf is still one page (the spec checks it). The temporary spec is archived again as `design/mock-src/shots-audit-c.spec.ts.txt` and was deleted from the tree.

No full suites were run in the fix round. The merge gate runs them (merge-audit-c-report.md).

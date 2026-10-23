# Audit tool, Batch A (Tasks 1, 4, 6, 5): report

**Status:** DONE. Gate green; pushed `origin/feat/lane2-audit-a` at 253ce7de.
**Branch:** `feat/lane2-audit-a` in `Worktrees\lane2`, cut from origin `feat/automation-engine` at 4e4a4b16 (R4c-2, C174 and next 16.4.2 checked present).
**Rulings followed:** EN359 (lane 2 builds the audit), EN365 (service-role list: nothing service-role in Batch A), EN366 (Task 0 is not in this batch), EN367 (the refresh is the plan; audit content in TypeScript).

## Commits

| Hash | Subject |
|---|---|
| 953aa5e4 | docs: audit tool spec and plan (2026-10-10) |
| fd914370 | feat(audits): Task 1: checks and findings, industry audit content in TypeScript (EN367), a med-spa pack, the healthcare guard (BA006) |
| a35053ca | feat(audits): Task 4: a public-page reader that obeys robots.txt and connects only to checked public addresses |
| fac01166 | feat(audits): Task 6: mobile speed, field data, accessibility and SEO facts from Google's speed service |
| 90866ce4 | feat(audits): Task 5: sourced tool fingerprints and site finding rules with evidence for every gap |
| 253ce7de | docs(audits): Task 4 fix (gate): AUDIT_BOT_INFO_URL in go-live 11 (a) and .env.example |

48 files, +4,476 / -35 against 4e4a4b16 (2,030 of the added lines are the spec and plan copies).

## Task 1: checks, industry audit content, med-spa pack, healthcare guard

**Files.**
- New: `src/lib/business-audit/checks.ts`, `src/lib/business-audit/industries.ts`, `packs/overlays/med-spa.json`, `supabase/migrations/20261022201018_healthcare_pack_guard.sql`, `supabase/tests/healthcare_pack_guard.test.sql`, `tests/unit/business-audit/{checks,industries}.test.ts`.
- Changed: `packs/overlays/ai-agency.json` (v17 to v18, "Med spa" in the deal's industry list), `src/lib/packs/schema.ts` (HELD_PACKS gains med-spa; `uniqueKeys` and `httpsLink` exported), `src/lib/packs/describe.ts` (Keep in mind labels for `hipaa` and `before_after_media`), `src/lib/actions/common.ts` (BA006), `src/lib/actions/clients.ts` (createClientWithPack shows any CODE_MESSAGES code, so BA006 reads plainly), and tests that list every pack or every engine code: `tests/unit/packs/content.test.ts`, `tests/unit/automation/{gallery,describe}.test.ts`, `tests/unit/actions/clients.test.ts`, `tests/e2e/settings.spec.ts` (the industry dropdown text).

**What it does.**
- `checks.ts`: the 14 checks with prospect-facing names ("Assistant answers"); 45 generic findings with check, kind, severity (call, text and review lacks 4; no online booking 3; other lacks 2; information 1) and a default need; `live` on exactly the 4 Google profile lacks and `reviews_fewer_than_nearby`. It also holds `AuditValue`, `DraftEvidence`, `DraftFinding` and `draft()` (added in Task 6 and 5).
- `industries.ts` (EN367): zod-checked audit blocks for hvac, plumbing, roofing, law-firm and med-spa: search term, test question, three `{city}` questions, offers, signals (spec §5.14), needs, gains. The schema refuses a question without `{city}`, a need or gain on an unknown finding or signal, a signal that reuses a generic key, and a V signal without source and link. The unit test checks every gain against its pack's ROI estimates with `loadAllPacks`.
- Gains: hvac and plumbing call lacks to `missed_calls_recovered`; roofing call lacks to `speed_to_lead`; law-firm call lacks to `missed_calls_recovered`, `no_web_form` and `text_no_reply` to `faster_form_and_chat_response`; med-spa `call_not_answered`, `after_hours_not_answered`, `no_online_booking` and `no_consult_booking` to `faster_lead_response`. No gain on a review finding.
- Healthcare guard: `private.refuse_healthcare_pack()` (definer, `search_path = ''`, execute revoked from every API role), trigger `before insert or update of pack_key, pack_version on public.clients`, BA006 when any version of the pack carries `hipaa`. It covers an owner's direct insert or update through the API, `create_client_with_pack` and `apply_pack`.

**Tests, each seen failing first.**
- Unit: `checks.test.ts` 6, `industries.test.ts` 14; `content.test.ts` +2 (med-spa estimates $1,166–$4,663, $1,134–$2,916, $864–$1,728; med-spa flags, held, claims) and the med-spa rows in the pinned maps; `clients.test.ts` +1 (med-spa refused before any call; BA006's message).
- pgTAP `healthcare_pack_guard.test.sql` 9: create on med-spa and move to a hipaa pack refused as superuser; an owner's insert, `create_client_with_pack` and `apply_pack` refused; other packs and no pack unaffected; no API role runs the function. Seen failing (no function) before the migration.
- Existing fixtures that stand for a client after the healthcare cell now pass the guard explicitly (seen failing with BA006 first): `ai_usage.test.sql` and `call_transcripts.test.sql` disable the trigger for one insert inside their rolled-back transaction; `autopilot.test.ts` and `reply-suggest.test.ts` create the pack without the flag, put the client on it, then add the flag to the stored pack.

**Verify-first facts used (med-spa inputs, MS §12).**
- `annual_revenue` $1,398,833: sourced, research basis V, [R 2026-10-22] americanmedspa.org 2024 executive report recap ("increased from $1,307,587 to $1,398,833"; the page does not state the data year, which the note says).
- `average_ticket` $216: sourced, V, [R 2026-10-22] zenoti.com/thecheckin/medspa-trends-2026 ("The median is $216").
- `extra_growth_share` 1%–4%: assumption with research basis V: the same Zenoti page shows 5% against 1% [R]; the 4-point base is that difference and the 1-point conservative is ours. No link.
- `share_of_no_shows_prevented` 35%–45%: assumption, research basis unverified: SchedulingKit's page [R 2026-10-22] does not show either figure.
- `appointments_per_month`, `no_show_rate`, `lapsed_clients`, `monthly_reactivation_rate`, `office_hours_saved_per_month`, `cost_per_hour`: assumptions (as MS §3).
- The `no_consult_booking` signal's why: Zenoti survey [R 2026-10-22]: "79% have skipped booking because it was too difficult to reach someone or book online", 1,107 respondents described as "Americans" in its method section (the population is ambiguous, so the sentence says "1,107 Americans surveyed about med spa booking"). The research file's wording ("couldn't reach someone") was corrected to the page's.
- All four med-spa estimates rest on an assumption, so all are hidden by default (PG5b); `faster_lead_response`'s evidence is V.

**Pack bumps.** `med-spa` new at v1. `ai-agency` 17 to 18 (one past feat). Lane 1's R5a-1 also bumps every pack for `services`: whichever lands second re-bumps ai-agency (and pins med-spa's version in the content test) at the pick. hvac, plumbing, roofing and law-firm are untouched (EN367).

## Task 4: the reader

**Files.** New: `src/lib/business-audit/{thresholds,robots,parse,pick,reader}.ts`, `tests/unit/business-audit/{robots,parse,pick,reader}.test.ts`, `tests/fixtures/business-audit/pages/lumen-home.html`. Changed: `src/lib/automation/net.ts`, `tests/unit/automation/net.test.ts`, `tests/unit/automation/describe.test.ts`, `package.json`, `package-lock.json`; then `.env.example` and `docs/go-live.md` (gate fix).

**What it does.**
- `net.ts` (refresh §T4: one door): `createSafeRequest` gains `allowHttp` (http on port 80 through its own `http.request`, same address check and pinned socket), the answer's headers and a `cut` flag at `maxBytes`. New `createSafePage` returns content type, HSTS and `cut`, and names a refused certificate `PAGE_CERTIFICATE`. Webhooks and the A2P review are unchanged: every existing net test passes as it was, including "a failure before the TLS handshake finished" (still WEBHOOK_NETWORK for a webhook).
- `robots.ts`, RFC 9309 [R 2026-10-22]: our group over `*` (case-insensitive, merged groups), longest match with Allow winning a tie, `*` and `$`, 4xx open, 5xx or no answer closed, 500 KiB, Crawl-delay, Sitemap lines.
- `parse.ts` with parse5 8.0.1.
- `pick.ts`: the home page, then same-site pages ranked by the check words; no query strings or files; at most 15.
- `reader.ts` (server-only): robots.txt per origin (up to 5 redirects, even to another host, each re-checked; cached for the reader's life), no query string, cookie or auth header, `TrifectaAuditBot/1.0 (+AUDIT_BOT_INFO_URL)`, text/html only, 2 MB cut, 10 s, a 1 s gap or the Crawl-delay per site (www and bare host count as one), at most 3 redirects within the site or http to https. Codes: READER_URL_REFUSED, READER_ADDRESS_REFUSED, READER_TOO_LARGE, READER_TIMEOUT, READER_NOT_HTML, READER_REDIRECT_REFUSED, READER_CERTIFICATE, READER_UNREACHABLE, ROBOTS_DISALLOWED.

**Dependency.** `parse5@8.0.1` (MIT, one dependency `entities`), named by the plan and kept by the refresh (G9); `npm view` on 2026-10-22 confirms version, licence and dependency. It parses HTML as a browser does without running anything. `npm audit --omit=dev`: 0 vulnerabilities.

**Tests, each seen failing first.** Unit: `robots.test.ts` 8, `parse.test.ts` 6 declarations (12 cases), `pick.test.ts` 2, `reader.test.ts` 13 declarations (16 cases: each refused address, a host resolving to 169.254.169.254, a cross-site redirect, http to https followed with both origins' robots.txt read, 4 redirects and https to http refused, 2 MB cut, a robots-closed page not requested, 5xx closed and 404 open, robots.txt following a redirect to another host, crawl delay and 1 s gaps, agent string with and without the info page and no cookie, no query sent and non-HTML kept out, certificate and 404). `net.test.ts` +4 declarations (7 cases).

**Deviations from the plan, all smaller:** `Reader.page(url)` takes no rules (it reads each origin's robots.txt itself, so a redirect to www. is judged by www.'s file); `Reader.robots()` returns `{ rules, status, code }` so the worker can tell a closed site from an unreachable one; `PageResult` gains `hsts`; `ReaderCode` gains READER_CERTIFICATE and READER_UNREACHABLE. `thresholds.ts` holds only the constants Batch A uses (later tasks add theirs). Too many robots.txt redirects reads as no answer, so closed (the RFC allows "unavailable"; we take the cautious side).

## Task 6: the speed service

**Files.** New: `src/lib/business-audit/speed.ts`, `tests/unit/business-audit/speed.test.ts`, `tests/fixtures/business-audit/psi-{poor,good}.json`. Changed: `checks.ts` (draft types), `thresholds.ts` (ACCESSIBILITY_MIN).

**What it does.** One GET to `https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed` (the reference host, refresh §T6) with `strategy=MOBILE` and the four categories, through `providerFetch` (60 s, `cache: "no-store"`): SPEED_HTTP_<status>, SPEED_TIMEOUT, SPEED_BAD_RESPONSE (and providerFetch's own SPEED_UNREACHABLE and SPEED_NETWORK). The key never reaches an error or a log (tested with a 400 whose body echoes it). `speedFindings`: field data poor over LCP 4,000 ms, INP 500 ms, CLS 0.25; lab score 0–49 a lack, 50–89 information; no viewport; accessibility under 90 (our threshold); "Google has too few real visits to rate your site."; mixed content on an https page and the SEO score as information. Each sentence fixed, dated, with observed values and the service as evidence.

**Tests, seen failing first.** `speed.test.ts` 9 declarations (18 cases).

**Verify-first facts.** Endpoint, parameters and category enums [R 2026-10-22] (refresh V8). Lighthouse bands [R] (V13). Core Web Vitals thresholds [R] (V14). Still [S]: repeating `category` (V9), the response paths (V10), and CLS's field percentile arriving as 100 times the score. A keyless call answers quota 0 (V11), so the two fixtures are built from the documented shape; `psi-real.json` waits for the first keyed run.

## Task 5: fingerprints, signals, site rules

**Files.** New: `src/lib/business-audit/{fingerprints,signals,site-rules}.ts`, `tests/unit/business-audit/{fingerprints,site-rules}.test.ts`. Changed: `checks.ts` (DraftFinding gains `tool`).

**Fingerprints, each from the vendor's own page read 2026-10-22:** HighLevel chat (widgets.leadconnectorhq.com; help.gohighlevel.com), HubSpot (js.hs-scripts.com; developers.hubspot.com tracking-code v1), Calendly (assets.calendly.com and calendly.com links; developer.calendly.com), Acuity (*.acuityscheduling.com; developers.acuityscheduling.com), Tidio (code.tidio.co; developers.tidio.com), LiveChat (cdn.livechatinc.com; livechat.com help), CallRail (cdn.callrail.com; apidocs.callrail.com), ServiceTitan (embed.scheduler.servicetitan.com; help.servicetitan.com), Squarespace (static1/static.squarespace.com, images.squarespace-cdn.com; support.squarespace.com), Wix (static.parastorage.com; support.wix.com), Housecall Pro chat (chat.housecallpro.com; help.housecallpro.com), CareCredit (carecredit.com/go/; carecredit.com marketing toolkit), Sunbit (apply.sunbit.com; sunbit.com website templates). URLs are in `fingerprints.ts`.

**No fingerprint, because the vendor's page did not show the code's address (or answered 403):** Podium, Birdeye, NiceJob, Jotform, Mailchimp, Constant Contact, Keap, Broadly, Signpost, Thryv, Jobber, Clio Grow, Lawmatics, Roofr, Boulevard, Vagaro, Mindbody, Mangomint, Fresha, Square Appointments, Zenoti, Wisetack. Search excerpts named hosts for some of them (Podium, Jotform, Constant Contact, Zenoti); excerpts are [S], so they were not used. A med spa's booking platform therefore counts only as a booking link.

**Site rules.** Search basics (title, description, noindex or robots.txt closed to Googlebot, LocalBusiness data, a phone), booking, form, chat or text, `tool_seen` (the tool's name in `tool`, never in the sentence; refresh §T5), the offers the industry lists, https, certificate, http-to-https redirect and HSTS (the last two information), a privacy policy, social links, and the industry's signals. Every absence: "We did not find … on the N pages we read on <date>." with the pages as evidence.

**Tests, seen failing first** (run once with the three modules absent; then three mutations, each killed: whole-label host match, pages-read evidence, whole-word boundaries). `fingerprints.test.ts` 5 declarations (17 cases), `site-rules.test.ts` 8.

**Deviations:** `Fingerprint` gains `name` (a null-tool entry still needs one); `Detection` gains `from` ("page" or "requests"); `SiteInput` drops `requestHosts` (the detections already carry them) and gains `googlebotBlocked`. The trades' maintenance plan is their own signal, so hvac and plumbing do not also check the generic membership offer (spec §5.12 lists both; one gap would show twice). The roofing 65% pricing fact is not used: roofing checks financing only (§5.12), so no prices need exists to cite it.

## Gate (lock taken 18:39:45; Release 7 then lane 1's R5a-1 held it before)

| Step | Result |
|---|---|
| db reset, seed:packs (14 new), demo:seed | pass |
| test:db | PASS, 149 files, 7,192 tests |
| unit | first run 2 failed of 5,958 (`env-checklist.test.ts`: AUDIT_BOT_INFO_URL not in go-live 11 (a) nor .env.example). CPU 23% at the time; the file alone failed the same way: a real gap, not a flake. Fixed in 253ce7de; rerun: 267 files, 5,958 passed |
| int | 81 files, 855 passed (1,066 s) |
| typecheck | 0 errors |
| lint | 0 errors (2 warnings, both in `.superpowers/…/mock-src`, not this branch's files) |
| build | pass |
| gen:types | no diff (the migration adds a private function and a trigger only) |
| e2e (full) | 431 passed, 0 failed, 0 flaky (40.0 min, 1 worker) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| demo:reset | pass; lock released |

## [A] numbers introduced

READER_MAX_BYTES 2 MB, READER_TIMEOUT_MS 10 s, READER_MAX_PAGES 15, READER_MAX_REDIRECTS 3, READER_MIN_GAP_MS 1 s, ACCESSIBILITY_MIN 90 (all spec §14 or Decision 8). Sourced: ROBOTS_MAX_BYTES 500 KiB and ROBOTS_MAX_REDIRECTS 5 (RFC 9309), LCP 4,000 ms, INP 500 ms, CLS 0.25 (web.dev), lab bands 50 and 90 (Lighthouse). Signal word lists and severities are ours (word matching; every lack is reviewed by a person).

## Concerns

1. **Pack versions at the pick.** R5a-1 bumps every pack; ai-agency is 18 here. The content test's version pin (`ai-agency ? 16 + 1 + 1`) and med-spa's `version 1` early return will conflict with R5a's edit of the same test line. If R5a gives every base pack `services`, med-spa inherits appointment's.
2. **The healthcare guard changes four existing test fixtures** (two pgTAP, two integration). If lane 1 adds a fixture that puts a client on a hipaa pack, it needs the same treatment.
3. **net.ts is shared** with the engine's webhooks and the A2P review. The change is additive and every old net test passes unchanged, but a reviewer should look at the `plain` branch (port 80, `connect` instead of `secureConnect`) and that `PAGE_CERTIFICATE` is page-only.
4. **The `no_consult_booking` why link** is `zenoti.com/thecheckin/ai-receptionist-medspa-survey-results`: it passes claimProblems (lower-case "ai" in a URL is not the cased rule), but the URL itself says "ai-receptionist" and would print in the report's Sources strip (Task 13). The controller may prefer to drop the link (why_basis assumption) or keep it.
5. **Only 13 of the planned fingerprint scope** could be sourced; the widely used med-spa booking platforms and Podium are not among them. Each can be added once its vendor page that shows the code is found (or with a real site's evidence, if the controller rules that acceptable).
6. **AUDIT_BOT_INFO_URL** is now read and documented (Task 4) ahead of Task 7's other go-live lines.

## Fix round 1 (review task-audit-a-review.md: 0 C, 4 I, 7 M, 5 N; all fixed, none skipped)

Pushed `origin/feat/lane2-audit-a` 253ce7de..94fbe43b. Each fix's test was seen failing first. For a test that only kills a mutation
(M13, M15, M27, G4), the mutant was applied, seen failing, then reverted.

| Commit | Findings | What changed |
|---|---|---|
| f6f3b1a6 | I1 | `net.ts` answers `partial` when the timer fires, the body errors, or the connection drops after the headers; `createSafePage` returns it (webhooks and safeGet ignore it). The reader keeps what came as READER_PARTIAL; `PARTIAL_CODES` = READER_TOO_LARGE, READER_PARTIAL. `siteFindings` takes `partial` (and drops `pagesRead`): absences are judged only on pages read in full and name only them; no_title and no_description need a home page read in full; anything a partial page shows still counts. Tests at the net, reader and site-rule levels |
| 8fb6ae51 | I2 | `isPlatformHost` (one list, whole labels: facebook.com, fb.com, fb.me, instagram.com, tiktok.com, goo.gl, g.page, g.co; yelp.<any tld>; google.<tld>, www. and maps.) is checked first in `ask`, the one funnel for every request, so the page, its robots.txt and a robots.txt redirect to a platform are refused (READER_PLATFORM_REFUSED) with nothing sent. sites.google.com and look-alikes stay readable. 14 platform URLs tested |
| 21cd8853 | I3 | A signal may be `met_by: "booking"`: med spa's no_consult_booking and law's no_free_consultation_path are met by any booking tool or link the site shows. The reviewer's Acuity case, a booking link, a law scheduling link and the kept lack are tested |
| 5e2208f3 | I4 (EN374) | no_consult_booking: the link and the 79% figure are dropped; why = "A client who cannot book a consult online at any hour may book with a spa that lets them", source "Assumption", basis assumption. Test: every audit signal why_url and every url and why_url of the five audit packs is read through claimProblems' tool rule in capitals; the dropped address is shown to fail it |
| c37d9e82 | M1, M2, M7 | `page(url, notAfter)` and `robots(origin, notAfter)`: a request whose turn comes after the deadline is not made (READER_DEFERRED; a deferred robots.txt is not cached). `ask` reserves the site's turn before sleeping, so concurrent pages go out ≥ 1 s apart (fake-timer test). A robots.txt that fails, or breaks off after its headers, closes the site and the page is not asked (kills M13); a partial robots.txt now reads as no answer |
| 47f9ae9e | M3, M4 | The JSON-LD walk is iterative with at most 10,000 steps (200,000 nested arrays and a 20,000-deep @graph chain no longer throw). `https://schema.org/<Type>` reads as `<Type>`; LocalBusiness-family microdata (itemtype plus page itemprops name, address, telephone) is local data (ponytail: itemprops read page-wide) |
| 25ae694e | M5 | When the pages read in full hold fewer than READABLE_TEXT_MIN (100 [A]) visible characters, or no page was read in full, no absence is drawn, and the info finding `site_not_readable` says why. The site-rule test pages carry a line of plain text |
| a98ed972 | M6 | `*.acuityscheduling.com` (a business's own subdomain, never the vendor or www); a link pattern needs a path past its prefix (calendly.com/ and a bare carecredit.com/go/ no longer count) |
| 94fbe43b | N1–N5 | N1: a timeout while the PSI body is read is SPEED_TIMEOUT. N2: accessibility exactly 90 is information (kills M27). N3: pgTAP "any version that carries hipaa" refuses a client on the flagless version (kills G4; plan 10). N4: a URL with credentials is refused before any request (kills M15). N5: a 429 robots.txt closes the site; other 4xx still open it |

**Focused checks** (lane 1's R5a-1 merge gate held `e2e.lock`, so no Playwright):
- Unit (`business-audit`, `automation` incl. net and describe, `connectors`, `docs`, `packs`, `actions/clients`): 83 files, 2,190 passed. The business-audit files alone: 133 (101 before).
- Integration (hooks-out, connectors-twilio-a2p, engine): 3 files, 72 passed.
- pgTAP (healthcare_pack_guard, ai_usage, call_transcripts): 3 files, 83 passed.
- typecheck 0 errors; lint 0 errors; gen:types no diff.

**For the controller.**
- `SiteInput` changed for Task 7: `partial` added, `pagesRead` removed. `Reader.page`/`robots` take an optional `notAfter`.
- New codes: READER_PARTIAL, READER_PLATFORM_REFUSED, READER_DEFERRED; new info finding `site_not_readable`; new [A] READABLE_TEXT_MIN = 100.
- Outside this batch, found by the EN374 test when it was briefly run on every pack: the membership pack (proposals, not audits) cites `https://www.keepme.ai/case-studies/…` (an `.ai` domain). EN374 covers audit finding sources, so I left it; it may need the same ruling if proposals print that link.
- Not done: the full e2e (lock held); no file Playwright runs changed in this round.

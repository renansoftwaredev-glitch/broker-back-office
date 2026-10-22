# Audit tool (sub-project 2c): design

Date: 2026-10-10. Status: draft for Renan's review. Base: main at 225ea11.

Short names: **RM** `docs/product/ROADMAP.md`; **PG** the Proposal Generator spec `docs/superpowers/specs/2026-10-08-proposal-generator-design.md`; **EN** the automation engine spec `docs/superpowers/specs/2026-10-09-automation-engine-design.md`; **EP** its plan; **F** the funding spec, **FP** its plan; **OB** `docs/research/agency-ops/outbound-trygtm-product.md`; **PPR** `docs/research/pain-points/README.md`; **MS** `docs/research/industries/appointment-based/med-spa.md`; **MSP** `docs/research/pain-points/med-spa.md`; **CAT** `docs/research/pricing/software-prices-2026.md`; **CH** `docs/research/cross-cutting/compliance-and-hosting.md`; **R n** ruling n in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`.

Labels on facts about outside services:
- **[R]**: the official page was read on 2026-10-10.
- **[S]**: a search-engine excerpt of the official page. This environment's network policy blocked developers.google.com, facebook.com, twilio.com and rfc-editor.org, so the page itself was not opened. This is the same confidence as CAT's "VS" code. Every [S] fact is read on the page in a "Verify first" step of the plan before code depends on it.
- **[A]**: an assumption of ours. It is a named constant with its reason, and the owner can change it.

## 1. Why

Renan (RM row 2c, 2026-10-09): start from any business website, for example a med spa, and get a one-page report in four parts:
- **What you lack**: what we saw.
- **What you need**: the fix for each gap.
- **What you could save**: tools they pay for that we price.
- **What you could gain**: labelled estimates.

The findings also feed the Proposal Generator as "what we found".

The audit serves three jobs:
- **The sales call opener.** PPR's sales kit already says "Run the audit first … mystery-shop their form, DMs and phone" (PPR §5 item 1).
- **Evidence for outbound (2e).** A lead is "Ready" only on a finding we can show, such as "Test call Tue 2:14 pm rang out, no callback in 48 hours" (OB §3b).
- **The proposal.** Its first section becomes the gaps the prospect can check for themselves.

Mission check (RM line 7):
- **Time.** The audit replaces a manual review. `docs/product/AGENCY-WORKFLOWS.md` rows 1.5 and 2.3 each list 3–4 hours saved a month for a 10-client reference agency, marked [A] in that file.
- **Money.** The audit puts no figure on the prospect beyond the rules in §3. It shows money at stake only as pack estimates.

## 2. Scope

In:
1. An audit started from a website URL in Trifecta's own account (the `ai-agency` pack), stored on the prospect's company and, when there is one, its deal.
2. Fourteen checks (§5). They cover every item of RM row 2c, including its "plus more" list.
3. Evidence for every finding: page, date, screenshot, quote or a person's log (§4.4).
4. A review step: a person confirms or dismisses each finding before the report exists.
5. The one-page report on screen, in print and as a PDF made by printing (§8).
6. The feed into the Proposal Generator (§10): a "What we found" section, the detected tools and the test calls.
7. The finding contract that 2e reads (§11).
8. A `med-spa` overlay pack with an ROI block. Every audit pack (`hvac`, `plumbing`, `roofing`, `law-firm`, `med-spa`) gets an `audit` block.
9. A demo prospect (§11).

Out:
- **Automated, recorded or AI calls and texts to a prospect.** Tests are placed by a person from an ordinary phone (§5.5).
- **Fetching Google Maps, Yelp, Facebook, Instagram or Google Search pages with our reader.** Data from those platforms comes only from their official APIs, or from a person looking at the public page in a browser.
- **Rank tracking.** No official Google API reports where a site we do not own ranks. The Custom Search JSON API is closed to new customers. Google's spam policies name "scraping results for rank-checking" as prohibited (§5.2) [S].
- **A public link for the report.** v1 delivers a PDF and the proposal section. See Decision 4.
- **Audits inside client accounts.** v1 runs only in the agency's own account, like proposals (PG §3).
- **Flagship 1, "Money left on the table".** RM lists it under the audit tool, but it scans a client's own records (GHL import, CSV), not public pages. It gets its own spec.
- **Storing Google Places content beyond the place ID** (§7).

**Phases.** RM line 13 builds 2c after the Claude panel (2b), F and the automation engine (4). So the audit consumes, and does not create:
- Team & roles (`client_assignments`, `private.accessible_client_ids()`, `private.admin_client_ids()`, `private.require_client_access`, `audit_log`);
- F's `TOOL_WORDS` and the exported `normalise`;
- the engine's SSRF guard (`isBlockedAddress` and the pinned lookup in `src/lib/automation/net.ts`, EP Task 12);
- the Anthropic SDK and `ANTHROPIC_API_KEY` from 2b.

| Phase | Ships | Needs |
|---|---|---|
| A1 | Packs and the med-spa overlay, tables, the site reader, the site checks, the worker, the audit screens | — |
| A2 | Google live data, person checks, the answer check, the report and its review | A1 |
| A3 | The proposal feed, the 2e contract and retention, the demo prospect | A2 |

## 3. Rules

1. **A lack is an observed fact with evidence.** Every finding of kind `lack` names at least one evidence row: what was seen, where and when. The database refuses a lack without evidence (`BA005`). A lack about something missing names the pages read, for example "We did not find online booking on the 9 pages we read on Oct 10, 2026 (listed)". A person reviews every lack before the report exists, and can dismiss one with a reason.
2. **A saving comes only from a detected tool priced in the catalog.**
   - The tool must be seen on the site (§5.11) and have a row in `src/lib/proposals/software-prices.json`, the machine copy of CAT §1.
   - The price shown is the lowest catalog price for that tool. It is labelled "if you pay for it", because a script on a site proves the tool is installed, not the plan.
   - A saving is **counted** only when two things hold. That lowest row must be a proposal source (`isProposalSource`, ruling PG5a). And every module the tool needs must be live, the PG §6 rule. Otherwise the tool is listed with the reason it is not counted.
3. **A gain is a labelled estimate from the industry pack.** It comes from the pack's ROI block, run with `computeEstimate` (PG §5) on the pack's benchmarks.
   - It shows conservative and base values, its formula and its sources.
   - An estimate that rests on an assumption stays hidden unless the reviewer shows it, and then reads "Assumption" (PG5b).
   - Gains are never added together. Each is a separate "money at stake" figure, because the pack sources overlap (MS §3: "Do not stack all lines in a sales pitch without saying so").
4. **Public pages only, robots.txt respected, Google's official APIs only, no scraping that breaks a site's terms.**
   - Our reader fetches only pages any visitor can open: no login, no form submission, no CAPTCHA, no paywall, no query strings.
   - It obeys robots.txt (RFC 9309, https://www.rfc-editor.org/rfc/rfc9309.html [S]) for its own product token, or `*`.
   - It never asks Google's speed service to load a page that robots.txt closes to us.
   - It never fetches third-party platform pages (Google Maps, Google Search, Yelp, Facebook, Instagram, TikTok). Their data comes from official APIs or from a person.
   - A site owner who asks not to be read is put on the opt-out list, and their site is refused (`BA002`).
   - RFC 9309 itself says its rules are "not a form of access authorization" [S]. Whether a site's own terms can bar a reader that robots.txt allows is Appendix A item 3.
5. **Never a number without its source.**
   - Every number in a finding or the report is a labelled value `{ value, unit, kind, source }`, as in PG §5. Its kind is `observed` (a new kind: seen on the site, by an API or by a person on a date), `sourced`, `assumption`, `business` or `computed`.
   - `auditFactsCheck` blocks a report with an unlabelled number, a lack without evidence, or a sourced number without a source.
   - Thresholds are named constants. Each carries its source or [A], and the report words it as "Google rates this poor" or "our threshold".
6. **No AI or tool names in any text a prospect reads.**
   - Every prospect-facing sentence passes F's `TOOL_WORDS` check ("AI", "artificial intelligence", "Claude", "Anthropic", "GPT", "chatbot", "GoHighLevel", "HighLevel", "Supabase", "Vercel", "CRM").
   - The answer check is called "assistant answers" (§5.3).
   - Data sources the prospect can check for themselves are named, because rule 5 and Google's attribution terms require it (§7). These are Google, Meta's Ad Library and the prospect's own tools. See Decision 3.
7. **No promises.** Gains are "money at stake (estimate)", never "you will earn" (PPR "How to read the numbers"; the FTC Air AI case in PG §4).
   - No legal conclusions: the report never says "not ADA compliant" or "illegal".
   - Financing wording never suggests "as low as $X a month", because that would trigger Reg Z disclosures (`docs/research/industries/job-estimate/hvac.md` line 160).
8. **Fixed sentences, not generated prose.** Every finding sentence is a template from the check's rule, filled with labelled values. No model writes report text.

## 4. How an audit runs

### 4.1 Start

On the Trifecta account, **Audits → New audit** asks for:
- **Website** (required). It is normalised to `https://host/path`, and http is allowed so a missing HTTPS can be found.
- **Business name and city.** They default from the company or deal when the audit starts from a deal.
- **Industry.** A pack with an `audit` block. "Other" runs the generic checks only.
- **Company or deal.** It is found by domain (`companies.domain`) or created.

The form then lists Google's candidate places from a Text Search on name and city (§5.7). The person picks one or "Not on Google". Only the place ID is kept (§7).

`business_audit_start` refuses in five cases:
- `BA001`: not the agency's own account;
- `BA002`: the site is opted out;
- `BA003`: the monthly cap is reached (§12);
- `BA004`: an audit of this company is still running;
- `42501`: no access.

### 4.2 Automated checks

Each check is a row in `business_audit_checks`. The worker route `/api/audit-worker` (pg_cron every minute, the `call_sync_worker` pattern) claims queued checks with a lease and runs each in under 45 s. Starting an audit also kicks the worker with `after()`, as the engine's `kickEngine` does, so results appear within the minute. Checks run in this order:
1. robots.txt and the page picker;
2. pages;
3. the speed service;
4. the answer check.

A check ends `done`, `skipped` (with a reason code such as `ROBOTS_DISALLOWED`), `failed` (with an error code, retried once) or `person` (waiting on a person).

### 4.3 Person checks

Starting an audit creates dated tasks for the person who started it (the test-text task comes later, from the worker):

| Task | Due |
|---|---|
| "Audit: place a test call in business hours" | today |
| "Audit: place a test call after hours" | 7:30 pm in the agency account's time zone [A]; the tester checks the business's own hours first, because the prospect's time zone would come from Places data, which is not stored (§7) |
| "Audit: check the Google reviews and replies" | today |
| "Audit: check the ad libraries" | today |
| "Audit: check the social profiles" | today |
| "Audit: check for a call back" | 48 hours after a missed test call [A]; the 48 hours come from OB's example |
| "Audit: send a test text" | created by the worker once the pages show texting (an `sms:` link or texting words) |

Each task links to the audit page, which has a form for each result. A form takes about 3–5 minutes [A].

### 4.4 Evidence

| Kind | What it holds | Shown as |
|---|---|---|
| `page` | URL, fetched at, robots status, SHA-256 of the HTML (internal; the HTML is not kept), quote up to 200 characters | "Your home page, read Oct 10, 2026: '…'" |
| `pages_read` | the list of URLs read and the time | "Not found on the 9 pages we read on Oct 10 (listed)" |
| `screenshot` | private Storage object: the speed service's mobile screenshot, or a person's upload | thumbnail on the audit page; the speed screenshot also on the report |
| `api` | the service name, called at, the fields used (never Google Places values, §7) | "Google's mobile speed test, run Oct 10, 2026" |
| `quote` | a question and an excerpt of an answer, with its cited pages (answer check, internal) | on the audit page only |
| `person` | who (first name), when, channel, outcome, note up to 300 characters | "Our call on Tue Oct 6, 2:14 pm rang out" |

### 4.5 Review and the report

When no check is `queued` or `running`, the audit page shows **Review findings**. Each lack is shown with its evidence. The person can:
- dismiss a finding with a reason ("It's there: the booking page is linked in the footer");
- tick which assumption-based gains to show;
- press **Freeze report**.

`buildAuditReport` (pure) builds the report from the stored findings and runs `auditFactsCheck`. Then `business_audit_review` stores the frozen report, sets the status to `done` and writes "Audit reviewed: 6 gaps found" to the deal's timeline. A new audit of the same company is a new row, and old ones stay listed.

## 5. The checks

Each check gives what it measures, its source, the cost per audit, its limits and its evidence. Every cost is a list price from the cited page. "After the free tier" means past the monthly free calls the page lists.

| # | Check (key) | Measures | Source | Cost per audit | Main limit | Evidence |
|---|---|---|---|---|---|---|
| 1 | Site speed and mobile (`speed`) | Mobile lab score; real-user LCP, INP, CLS | PageSpeed Insights API v5 [S] | $0 | Lab scores vary; one page | Values, run date, mobile screenshot |
| 2 | Search basics (`search`) | Title, description, indexable, local business data, phone on site | Our reader; speed service SEO category | $0 | No rank positions | Page quote or pages read |
| 3 | Assistant answers (`answers`) | Named in answers to 3 local questions; FAQ and local data present | Anthropic API web search [R] | about $0.21 [A, §5.3] | One assistant, one day | Questions, date, named or not |
| 4 | Booking and after-hours capture (`booking`) | Online booking, form, chat or text, after-hours answer | Our reader; network request list; test call | $0 | App-only or hidden booking missed | Quote or pages read; person log |
| 5 | Test call and text (`response`) | Answered live, call back, text reply time | A person | $0 (staff time) | One or two tests are not a rate | Person log |
| 6 | Reviews (`reviews`) | Rating, count, newest review, replies among the 10 newest | Places API live [S]; a person on the public listing | $0.02 per view after the free tier [S] | API: 5 reviews, no replies | Live panel; person log |
| 7 | Google profile (`profile`) | Found, hours, website, phone match, status | Places API live [S] | $0.032 once, plus the shared details call | Part of the profile only | Live panel with attribution |
| 8 | Ads running (`ads`) | Active ads in Meta's and Google's ad libraries | A person on the public libraries | $0 | No US API | Person log |
| 9 | Social activity (`social`) | Profiles linked; newest post date | Our reader; a person | $0 | Public view only | Person log |
| 10 | Nearby competitors (`competitors`) | 3 nearby same-kind places: rating, count, website | Places Text Search live [S] | $0.035 per view after the free tier [S] | API order differs from what a searcher sees | Live panel |
| 11 | Tools on the site (`tools`) | Catalog tools whose code or links appear | Our reader; network request list; our fingerprints | $0 | Back-office tools leave no trace | Host or link, page, date |
| 12 | Prices, financing, memberships (`offers`) | Prices, a financing option, a membership or plan shown | Our reader | $0 | Image or PDF menus missed | Quote or pages read |
| 13 | Accessibility and security basics (`basics`) | HTTPS, certificate, redirect, HSTS, privacy page, accessibility score | Our reader; speed service | $0 | Automated checks find only some issues | Values, date |
| 14 | Industry checks (`industry`) | The pack's signals (med spa: gallery, credentials, consult booking) | Our reader; pack `audit.signals` | $0 | Word matching | Quote or pages read |

### 5.1 Site speed and mobile

- **Measures.** One PageSpeed Insights call, strategy MOBILE, with the categories performance, seo, accessibility and best-practices [S]. From the response:
  - the performance score (0–100);
  - real-user field data at the 75th percentile, when Google has it (`loadingExperience`: LCP, INP, CLS) [S];
  - the `viewport` audit;
  - the mobile screenshot (`final-screenshot`);
  - the list of hosts the page loaded (the network request audit). §5.4 and §5.11 use this list.
- **Source.** https://developers.google.com/speed/docs/insights/rest/v5/pagespeedapi/runpagespeed [S]. A key is recommended for automated use, https://developers.google.com/speed/docs/insights/v5/get-started [S].
  - Lab score bands: 0–49 poor, 50–89 needs improvement, 90–100 good, https://developer.chrome.com/docs/lighthouse/performance/performance-scoring [S].
  - Field thresholds at the 75th percentile: LCP good ≤ 2.5 s and poor > 4 s; INP good ≤ 200 ms and poor > 500 ms; CLS good ≤ 0.1 and poor > 0.25, https://web.dev/articles/defining-core-web-vitals-thresholds [S].
- **Cost.** $0. The Cloud console lists the API at price 0 (https://console.cloud.google.com/apis/library/pagespeedonline.googleapis.com [S]).
  - The daily quota is not stated on an official page we could read; the plan's "For Renan" item 1 reads it on the project's Quotas page.
  - The CrUX API is not called separately: the same response carries the field data. CrUX is free with 150 queries a minute (https://developer.chrome.com/docs/crux/api/ [S]).
- **Limits.**
  - The lab score varies from run to run, so the report shows it with its date and band, never as a fixed fact about the site.
  - Only the home page is tested.
  - A low-traffic site has no field data. The report then says "Google has too few real visits to rate your site", which is not a lack.
  - Skipped when robots.txt closes the home page to us.
- **Lacks.**
  - `speed_poor_field`: any field metric in Google's "poor" band.
  - `speed_poor_lab`: a lab score of 0–49.
  - `no_mobile_viewport`: the viewport audit fails.
  - A score of 50–89 is information, not a lack.
- **Evidence.** The values with Google's band words, the run date, and the mobile screenshot in the private bucket. The report shows a thumbnail. A "Run it yourself" link opens pagespeed.web.dev with the URL; that is a new run, so it is labelled that way.

### 5.2 Search basics

- **Measures**, on the pages read:
  - a `<title>` and a meta description on the home page;
  - one `<h1>`;
  - the home page is indexable (no `noindex`, and robots.txt does not block Googlebot);
  - a sitemap is listed or found at `/sitemap.xml`;
  - schema.org `LocalBusiness` data, or a subtype, with name, address and phone (https://schema.org/LocalBusiness);
  - a phone number on the site.

  The speed service's SEO category score is shown as information.
- **Source.** Our reader (§14) and the PageSpeed SEO category [S].
- **Cost.** $0.
- **Limits.** No ranking positions.
  - The Custom Search JSON API is closed to new customers, and existing ones must move off it by 1 January 2027 (https://developers.google.com/custom-search/v1/overview [S]).
  - Search Console needs read permission on the property (https://developers.google.com/webmaster-tools/v1/searchanalytics/query [S]).
  - Google's spam policies prohibit "scraping results for rank-checking" (https://developers.google.com/search/docs/essentials/spam-policies [S]).
  - So the report never says "you rank #N".
- **Lacks.** `no_title`, `no_description`, `not_indexable`, `no_local_data`, `phone_not_on_site`.
- **Evidence.** A page quote (for example the title text), or the pages read.

### 5.3 Assistant answers (AI-answer visibility)

- **Measures.** Two things.
  1. **Answer-readiness on the site** (free): an FAQ section, local business data (from §5.2), and the same phone on the site and in the person's listing check.
  2. **A sample.** The pack's three questions, with the city filled in (med spa: "Which med spas in {city} offer Botox consultations?"), are asked to a web-searching assistant. The check records whether the business's name appears in the answer or its domain among the cited pages.
- **Source.** The Anthropic Messages API with the web search tool (`web_search_20260209`, `max_uses: 2`, `user_location` set to the city), on the model the Claude panel (2b) configures. It defaults to `claude-opus-5-5` at effort `low`.
  - There is no official API for Google's AI Overviews or for ChatGPT's consumer answers [S]. Search Console counts AI-feature traffic only for sites you own (https://developers.google.com/search/docs/appearance/ai-features [S]).
  - So the sample is labelled "one assistant, one day".
- **Cost.** From https://platform.claude.com/docs/en/about-claude/pricing [R]:
  - Web search is "$10 per 1,000 searches, plus standard token costs", and search results "are counted as input tokens".
  - `claude-opus-5-5` costs $4 per million input tokens and $20 per million output tokens.
  - Per question [A]: up to 2 searches ($0.02), plus about 10,000 input tokens ($0.04), plus 500 output tokens ($0.01), about $0.07. Three questions come to about $0.21 an audit.
  - The token counts are an assumption. The real cost is taken from each response's `usage` and stored on the check (`cost_micros`), and the cost panel shows the measured average (§12).
  - Other services were compared and not chosen. OpenAI web search is $10 per 1,000 calls plus tokens (https://developers.openai.com/api/docs/pricing [S]). Gemini grounding is 5,000 free a month, then $14 per 1,000 (https://ai.google.dev/gemini-api/docs/pricing [S]). We stay on the one AI provider 2b already sets up.
- **Limits.**
  - Answers change by day, place and wording, and other assistants answer differently.
  - It is a sample, never a ranking.
  - The answer text and its citations stay on the internal audit page. Anthropic's web search docs require citations whenever outputs are shown directly to end users (https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool [R]). The prospect sees only "named in 0 of 3 answers on Oct 10" and the three questions.
  - No contact or patient data is sent: only the business's name, city and category.
- **Lacks.** `not_named_in_answers` (named in 0 of 3 answers), and `no_faq`.
- **Evidence.** Each question, the date, named or not, and the cited pages (internal).

### 5.4 Online booking and after-hours capture

- **Measures.**
  - A way to book online: a booking page, or a booking platform's link or widget.
  - A web form.
  - A chat widget or a "text us" link (`sms:`).
  - Whether a test call outside business hours reached a person (§5.5).
- **Source.**
  - Our reader finds links, forms and words.
  - The network request list from §5.1 finds widgets that scripts load after the page opens. The speed service runs a real browser on Google's side; we never run page scripts ourselves.
  - Booking and chat platforms are recognised by our fingerprint list (§5.11), each entry sourced from the vendor's own install page.
- **Cost.** $0.
- **Limits.**
  - Booking that only works in an app or behind a login is not seen.
  - Phone-only booking is a fact, not always a flaw. The need sentence comes from the pack: online booking for appointments and consults, after-hours booking for the trades (the HVAC fact below).
- **Lacks.** `no_online_booking`, `no_web_form`, `no_chat_or_text`, and `after_hours_not_answered` (from §5.5).
- **Evidence.**
  - For a find: the page quote (the link text) or the host seen, with the date.
  - For an absence: the pages read.
  - For after hours: the person's log.
- **Why it matters, in pack terms** (labels as the research files write them):
  - Med spa: in a Zenoti survey of 1,107 US med spa clients, "79% have skipped booking because they couldn't reach someone or book online" (vendor-biased; MSP §1, https://www.zenoti.com/thecheckin/ai-receptionist-medspa-survey-results).
  - HVAC off-hours calls were 14.1% of calls in June 2025 (ServiceTitan platform data, vendor-biased; `docs/research/pain-points/hvac.md` line 36).

### 5.5 Test call and test text response time

- **Measures.**
  - A test call in business hours and one after hours: answered live, voicemail, rang out, busy or a phone menu, and the seconds to answer.
  - For a missed call: whether the business calls back within 48 hours [A].
  - A test text, only when the site or listing offers texting: the minutes to the first reply, or no reply within 48 hours [A].
  - A web-form test is optional; the same log covers it.
- **Source.** A person, from an ordinary phone. Mystery shopping is the method the research itself relies on:
  - Clio's 2024 mystery shop of 500 law firms: "40% answered the phone", vendor-biased (`docs/research/pain-points/law-firm.md` W6, https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/);
  - Mike DelPrete's 2024 secret-shopping study (verified; `docs/research/pain-points/real-estate.md` R3);
  - PPR §5's sales-kit step.
- **What is never done:**
  - **No automated, recorded or AI call or text.** The FCC ruled that AI-generated voices are "artificial voice", so they need prior express consent (CH §3).
  - Twilio's policy needs consent specific to each sender (CH §2).
  - Unregistered 10DLC traffic is blocked (CH §2).
  - 2e has the approved limit "no cold texts or AI voice calls to owners' cells" (RM row 2e).
  - **No voicemail is left and no false booking is made.** If a person answers, the tester asks the pack's genuine question (med spa: "Do you have consult openings this week?"), gives their real first name and ends politely.
  - **No recording.** CH §4 lists twelve states that require every party's consent, two of them only in some settings.
  - **The number called is the business's published main line**, from its site or listing, never a person's cell found elsewhere.
- **Cost.** $0 in services. Staff time is about 5 minutes per test [A].
- **Limits.**
  - One or two calls are anecdotes, not a rate. The report never turns them into a percentage, and gains never use them as an input.
  - A call can be missed for innocent reasons, so the sentence states exactly what happened and when.
- **Lacks.** `call_not_answered`, `no_callback`, `after_hours_not_answered`, `text_no_reply`, and `text_slow_reply` (over 60 minutes [A]).
- **Evidence.** The tester's log: first name, time, channel, outcome. An optional screenshot of the phone's call log or text thread stays internal. Report sentence: "Our call on Tue Oct 6 at 2:14 pm rang out. No call back within 48 hours."

### 5.6 Reviews: rating, recency, reply rate

- **Measures.** Rating and review count, the date of the newest review, and how many of the 10 newest reviews have an owner reply.
- **Source.**
  - **Rating and count, live:** Places API (New) Place Details, fields `rating` and `userRatingCount` (Enterprise SKU) [S]: https://developers.google.com/maps/documentation/places/web-service/data-fields.
  - **Recency and replies, by a person:**
    - The Places API returns "a maximum of 5 reviews", sorted by relevance [S].
    - Its review object has no owner-reply field [S]: https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places.
    - The Business Profile API returns replies, but only for a profile the caller manages, with the owner's OAuth grant [S]: https://developers.google.com/my-business/content/implement-oauth.
    - So a person opens the public listing, sorts by newest and records the newest review's date and the replies among the 10 newest. The person also records the rating and count they see; those stored values are their observation, typed by hand and never copied from the API (§7).
- **Cost.** Place Details Enterprise: 1,000 free a month, then $20 per 1,000 [S]: https://developers.google.com/maps/billing-and-pricing/pricing. This call is shared with §5.7; we assume about two views per audit [A], so up to $0.04 an audit after the free tier.
- **Limits.**
  - The API is limited as above.
  - Google filters some reviews.
  - Counts change daily, so the stored observation carries its date.
  - No reviewer name or review text is stored.
- **Lacks.**
  - `reviews_unreplied`: fewer than half of the 10 newest have a reply [A].
  - `reviews_stale`: the newest review is older than 90 days [A].
  - `reviews_fewer_than_nearby` (live only, §7): fewer reviews than each of the 3 competitors.
- **Evidence.** The person's log ("Seen on your Google listing on Oct 10: 3 of your 10 newest reviews have a reply"), an internal screenshot, and the live panel.
- **Rules to keep in mind for the need sentence.** The FTC rule bans fake, bought or suppressed reviews, with penalties up to $53,088 per violation (CH, row "FTC Consumer Reviews and Testimonials Rule"). Google says businesses must not "selectively solicit positive reviews" (`docs/research/ghl/comms-ai-reputation.md` lines 419–420). The need is "Ask every customer for a review and reply to each one", never "ask happy customers".

### 5.7 Google Business Profile completeness

- **Measures (live):**
  - the listing is found;
  - it is operational (`businessStatus`);
  - hours are listed;
  - a website is listed and matches the audited site;
  - a phone is listed and matches the site's phone;
  - the primary type;
  - photos are present.
- **Source.**
  - **Finding the place:** Places API (New) Text Search, fields `id`, `displayName` and `formattedAddress`. That is the Text Search Pro SKU, 5,000 free a month, then $32 per 1,000 [S].
  - **The profile:** the same Place Details call as §5.6 (Enterprise) [S]. A request is billed at the highest SKU among its fields [S].
  - The `photos` field tier conflicts between Google's pages [S], so it is verified before use, and dropped from the field mask if it raises the SKU.
- **Cost.** $0.032 once per audit after the free tier, plus the shared details call.
- **Limits.**
  - Places shows only part of a profile. Posts, Q&A, services and the owner's description are not available. `editorialSummary` is written by Google, not the owner, so it is not used.
  - Live only, never stored (§7). Its lacks are live too, so they show on the screen and the printed report but not in the stored report, the proposal or 2e.
- **Lacks (live).** `profile_not_found` (the person chose "Not on Google"; this one is stored, because it is our observation), `profile_no_hours`, `profile_no_website`, `profile_phone_mismatch`, `profile_not_operational`.
- **Evidence.** The live panel with "Google Maps" attribution and the listing's `googleMapsUri` link (§7).

### 5.8 Ads running

- **Measures.** Whether the business has active ads in Meta's Ad Library and in Google's Ads Transparency Center, how many, and the first-seen date when shown.
- **Source.** A person, on the public libraries. The audit page builds the search links: Meta by page name, Google by domain. There is no API for US commercial ads:
  - Meta's Ad Library API returns political and issue ads anywhere, and ads of any kind only when delivered to the UK or EU (https://www.facebook.com/ads/library/api [S]).
  - Google's Transparency Center gives API access for ads served outside the EEA only to regulators (https://support.google.com/adspolicy/answer/13733850 [S]).
  - Its BigQuery dataset has region data for the EEA and Türkiye only (https://storage.googleapis.com/ads-transparency-center/api-data/README.txt [R]).
  - Meta's public library shows all advertisers' active ads to anyone without a login (https://www.facebook.com/help/259468828226154 [S]).
- **Cost.** $0. Staff time is about 3 minutes [A].
- **Limits.**
  - Spend and targeting are not shown for non-political ads [S].
  - The advertiser name may differ from the business name, so the person confirms the match.
  - Google Local Services Ads are not in either library. That is information only, and it is verified in the plan.
- **Findings.** `ads_running` and `no_ads_seen` are information, not lacks. Combined with a missed test call, the report states both facts side by side: "You have 3 active ads in Meta's Ad Library (seen Oct 10), and our test call on Oct 6 rang out." It draws no conclusion beyond the two facts.
- **Evidence.** The person's log and an internal screenshot.

### 5.9 Social activity

- **Measures.** The social profiles linked from the site (Instagram, Facebook, TikTok, YouTube, LinkedIn), and the date of the newest post on each.
- **Source.**
  - **Links:** our reader.
  - **Post dates:** a person viewing the public profile without logging in. Official APIs exist but need approvals that v1 does not wait for:
    - Facebook Page posts need "Page Public Content Access", which takes App Review (https://developers.facebook.com/docs/graph-api/reference/page/feed/ [S]).
    - Instagram Business Discovery needs our own professional account and covers business and creator accounts only (https://developers.facebook.com/docs/instagram-api/business-discovery [S]).
    - The YouTube Data API is free at 10,000 units a day (https://developers.google.com/youtube/v3/getting-started [S]). Its value here is small, so it is a later addition.
- **Cost.** $0.
- **Limits.** Personal or private accounts are not checked. Nobody logs in to see anything.
- **Lacks.** `social_inactive`: no post in 30 days on a profile the site links to [A]. `no_social_links` is information only.
- **Evidence.** The person's log and an internal screenshot.

### 5.10 Nearby competitors

- **Measures (live).** Up to 3 places of the same kind near the business: name, rating, review count, whether a website is listed. Also where the prospect falls among them by review count.
- **Source.** Places API (New) Text Search for "{pack search term} near {address}", with `rating` and `userRatingCount`. That is the Text Search Enterprise SKU, 1,000 free a month, then $35 per 1,000 [S].
- **Cost.** $0.035 per view after the free tier. That is up to $0.07 an audit at two views [A].
- **Limits.**
  - The API's order is not what a customer sees in Maps, where results vary by searcher. The report says "3 nearby places Google lists for '{term}'", never "your top competitors".
  - Live only, never stored (§7).
- **Evidence.** The live panel with Google attribution.

### 5.11 Tools detected on the site, priced from the catalog

- **Measures.** Tools whose code or links appear on the site, matched to catalog rows by `tool`.
- **Source.**
  - Our reader and the network request list (§5.1).
  - `src/lib/business-audit/fingerprints.ts`: one entry per tool, giving the hosts or link patterns that show it is installed. Each entry carries the URL of the vendor's own install or embed page and a checked date. A tool with no such page gets no fingerprint.
  - Bought detection was considered and not chosen. Wappalyzer's API needs its Business plan at $450 a month (https://www.wappalyzer.com/pricing/ [S]). BuiltWith Basic is $295 a month (https://builtwith.com/plans [S]). The open webappanalyzer signatures are GPL-3.0 (https://github.com/enthec/webappanalyzer [R]), so they are not copied into this codebase.
- **Cost.** $0.
- **Limits.**
  - Phone systems, field-service back offices and accounting tools rarely leave a trace on a website.
  - A trace proves installation, not the plan or payment (§3 rule 2).
  - CAT prices no med-spa booking software (Boulevard, Vagaro, Zenoti, Mangomint, Mindbody): its only booking tool is Acuity. So a med spa's booking platform shows as "seen, not in our price list" and adds nothing.
- **Findings.** `tool_seen` (information): it feeds "What you could save" (§6) and the proposal's tool list (§10).
- **Evidence.** The host or link, the page and the date.

### 5.12 Prices, financing and memberships

- **Measures.** Whether the site shows prices or price ranges, a financing option (a provider link or financing wording), and a membership or maintenance plan.
- **Source.** Our reader. The pack's `audit.offers` decides which ones matter:
  - HVAC and plumbing: plan and financing;
  - med spa: membership and financing;
  - roofing: financing;
  - law: none in v1.
- **Cost.** $0.
- **Limits.** Prices in images or PDF menus are missed. Every absence is reviewed by a person.
- **Lacks.** `no_prices_shown`, `no_financing_shown`, `no_membership_shown`, each only when the pack lists it.
- **Evidence.** A quote, or the pages read.
- **Supporting fact.** In Roofing Contractor's 2025 homeowner survey, 78% said they are more likely to call a roofer with transparent pricing online; the 2026 edition puts it at 65% (`docs/research/pain-points/roofing.md` line 28, https://www.roofingcontractor.com/articles/101774-homeowners-survey-the-roofing-customers-journey-in-2026). The roofing need sentence cites the 2026 figure, the newer one.

### 5.13 Accessibility and security basics

- **Measures.**
  - HTTPS used.
  - The certificate is valid, so the TLS handshake succeeds.
  - http redirects to https.
  - An HSTS header is sent.
  - A privacy policy link is present.
  - The speed service's accessibility score and the count of failed automated checks.
  - Its best-practices `is-on-https` audit, which catches mixed content.
- **Source.**
  - Our reader: the TLS handshake and headers of the home page.
  - The PageSpeed accessibility and best-practices categories [S]. Lighthouse accessibility uses a subset of axe-core's rules, weighted by user impact (https://developer.chrome.com/docs/lighthouse/accessibility/scoring [S]; axe-core is MPL 2.0, https://github.com/dequelabs/axe-core [R]).
  - Not used:
    - SSL Labs: "Commercial use is generally not allowed, except with an explicit permission from Qualys" (https://github.com/ssllabs/ssllabs-scan/blob/master/ssllabs-api-docs-v4.md [R]).
    - Safe Browsing v4: non-commercial use only (https://developers.google.com/safe-browsing/v4/usage-limits [S]).
- **Cost.** $0.
- **Limits.**
  - Automated checks find only part of the accessibility problems. The report says so, and never says "compliant" or "not compliant".
  - Only the home page is checked.
- **Lacks.**
  - `no_https`, `certificate_problem`.
  - `no_privacy_policy`. Its need cites the texting rules: Twilio's brand registration needs a functional website, and toll-free verification needs privacy and terms URLs (CH §2).
  - `accessibility_low`: a score under 90 [A], our threshold.
- **Evidence.** The values and the date.

### 5.14 Industry checks from the pack

- **Measures.** The pack's `audit.signals`. Each signal lists words or link patterns to look for, a lack sentence, a need sentence, an optional sourced "why", and a severity.

  | Pack | Signals in v1 |
  |---|---|
  | med spa | `no_before_after_gallery` (the need adds "with written photo consent", MS §10); `no_provider_credentials` (provider names with RN, NP, PA, MD or DO); `no_consult_booking` |
  | HVAC | `no_maintenance_plan`, `no_emergency_service` |
  | plumbing | `no_emergency_service`, `no_maintenance_plan` |
  | roofing | `no_insurance_claim_help`. Its need never suggests deductible waivers or rebates, which are banned in CO, TX, OK, GA and HI (`docs/research/industries/job-estimate/roofing.md` lines 152, 159–164). |
  | law firm | `no_free_consultation_path`, `no_practice_areas`, `no_after_hours_intake` |

- **Source.** Our reader and the pack.
- **Cost.** $0.
- **Limits.** This is word matching, so every lack is reviewed by a person.
- **Evidence.** A quote, or the pages read.

## 6. Filling the four parts

| Part | Filled from | Rules |
|---|---|---|
| What you lack | Open findings of kind `lack`: the stored ones plus the live Google ones at render (§7) | Highest severity first, then check order. Up to 6 on the page. Each sentence is the finding's template with its labelled values and a source number. |
| What you need | One need per shown lack: the pack's `audit.needs` override, else the finding's default need | Needs are capabilities, not products ("Every call answered or returned within minutes, day and night"). The same need for two lacks is shown once with both lack numbers. Module status belongs in the proposal. |
| What you could save | Every `tool_seen` with a catalog row | Price is the lowest catalog row for the tool, with its label (`priceLabel`), basis words (`BASIS_WORDS`) and check date. "Counted" only under §3 rule 2; otherwise one reason: "price not verified", "price not published", "kept: we connect to it", or "replaced when {roadmap words} ship". Total counted per month. Up to 4 rows. Always "if you pay for it; your plan may differ". |
| What you could gain | For each shown lack, the estimates the pack's `audit.gains` maps it to | `computeEstimate` on the pack's benchmarks (the audit has no business figures). Assumption-based estimates are hidden unless the reviewer shows them, and then read "Assumption". Each shows conservative to base, the formula and the sources. Up to 3, never summed. Titled "Money at stake (estimate). Not a promise." |

Gains are shown whatever the module status, because they are money at stake if the gap is closed by anyone (PPR "How to read the numbers": "at stake, not what Trifecta will earn"). The proposal applies the module rules later (PG §6). See Decision 9.

**Severity** (1–5): `call_not_answered`, `no_callback`, `after_hours_not_answered`, `text_no_reply` and `reviews_unreplied` are 4. `no_online_booking` is 3. Other lacks are 2, and information is 1. These are 2e's strengths (OB §3b), so 2e reads severity directly.

**Med-spa ROI block.** It comes from MS §3. The plan's "Verify first" sets each input's research basis from a page read in that task, and otherwise records the input as an assumption with a note (PG ruling PG5).

| Input | Conservative | Base | Source |
|---|---|---|---|
| `annual_revenue` | $1,398,833 | $1,398,833 | AmSpa 2024 report, 2023 data, association |
| `extra_growth_share` | 1% | 4% | Zenoti 2025, vendor platform data; conservative is an assumption |
| `appointments_per_month` | 300 | 300 | assumption |
| `no_show_rate` | 5% | 10% | assumption |
| `share_of_no_shows_prevented` | 35% | 45% | SchedulingKit, salon data, aggregator |
| `average_ticket` | $216 | $216 | Zenoti 2025 median, vendor |
| `lapsed_clients` | 400 | 400 | assumption |
| `monthly_reactivation_rate` | 1% | 2% | assumption |
| `office_hours_saved_per_month` | 20 | 40 | assumption |
| `cost_per_hour` | $20 | $25 | assumption |

Its estimates:
- `faster_lead_response` (`annual_revenue * extra_growth_share / 12`, module ai_agents);
- `no_show_savings` (module campaigns);
- `reactivation_revenue` (module campaigns);
- `staff_hours_saved` (time).

The unit is `average_ticket` with the label "treatment". MS §3 rounds its results to $10. The unit test expects the same formulas in whole dollars: $1,166–$4,663, $1,134–$2,916 and $864–$1,728 a month.

## 7. Google data: shown live, never stored

Google's terms allow the place ID to be stored without limit and latitude and longitude for up to 30 days. Other Places content must not be "pre-fetched, indexed, stored or cached" except as the terms allow. Sources [S]: https://developers.google.com/maps/documentation/places/web-service/policies and https://cloud.google.com/maps-platform/terms/maps-service-terms. The platform terms also bar creating content based on Google Maps content (https://cloud.google.com/maps-platform/terms [S]).

So:
1. **Stored:** only `place_id`, on the audit.
2. **Live:** the profile panel (§5.7), rating and count (§5.6) and competitors (§5.10). They are fetched on the server when the audit page or the report renders, with `fetch(…, { cache: "no-store" })`, and written nowhere: no table, no log, no frozen report, no proposal snapshot, no 2e signal. The lacks derived from them are computed at render too, and disappear when the live data no longer shows them.
3. **Attribution:** every live panel shows "Google Maps" text, because Places data shown without a map needs Google's logo or, where space is short, that text [S], plus each place's Maps link. Reviews themselves are never shown, so no author attribution is needed.
4. **Person observations are ours.** A person viewing the public listing in a browser records the newest review's date, the replies among the 10 newest, and the rating and count they see. They type them; the form is never pre-filled from the API. Only these person-recorded values reach the stored report, the proposal and 2e. Whether Google's consumer terms allow keeping them is Appendix A item 2.
5. **The printed report** renders the live panel at print time, with attribution and "Google data shown live on {date}". Whether a PDF the prospect keeps is allowed is Appendix A item 1. If the answer is no, the print view drops the live panel and the person-recorded facts remain.
6. **Usage:** every live call adds one to `business_audit_usage` for its agency, month and SKU. The audit page warns when a SKU passes its free monthly calls (§12).

## 8. The one-page report

**Where it lives.** It has two forms:
- `/clients/<id>/business-audits/<auditId>/report`, in the `(print)` route group (F Task 32 creates its layout; this plan creates it if it is missing);
- the same component, inside the audit page as a preview.

There is no public route in v1.

**Look.** It follows PG §9:
- always the light theme, with every text pair passing AA;
- Petrona headings and Geist text;
- brass only on the focus ring;
- status always as words plus a shape (DESIGN-DIRECTION principle 4);
- `lang="en"`, one h1, an h2 per part;
- table captions;
- usable at 320 px and at 200% text.

**Layout (Letter, portrait, one page).**

```
┌────────────────────────────────────────────────────────────────────┐
│ [logo]  Business check: Lumen Aesthetics            Oct 10, 2026   │
│         lumenaesthetics.example · Austin, TX        Prepared by …  │
├────────────────────────────────────────────────────────────────────┤
│  6 gaps we saw  │  $0 a month counted savings  │  up to $1,166–$4,663 │
│                 │  (2 tools listed, not counted)│  a month at stake (estimate) │
├──────────────────────────────────┬─────────────────────────────────┤
│ 1 What you lack (what we saw)    │ 2 What you need                 │
│ L1 Our call Tue Oct 6 2:14 pm    │ L1, L2 Every call answered or   │
│    rang out; no call back in 48h │    returned within minutes,     │
│    [1]                           │    day and night                │
│ L2 After-hours call Oct 6 8:05 pm│ L3 A way to book a consult      │
│    went to voicemail [1]         │    online, any hour             │
│ L3 No online booking on the 9    │ …                               │
│    pages we read Oct 10 [2]      │                                 │
│ …                                │                                 │
├──────────────────────────────────┼─────────────────────────────────┤
│ 3 What you could save            │ 4 What you could gain (estimate)│
│ Tool · seen on · lowest list     │ Faster replies: $1,166–$4,663 a │
│ price · counted?                 │ month. $1,398,833 × 1%–4% ÷ 12. │
│ If you pay for it; your plan may │ Sources 4, 5. Assumption-based  │
│ differ.                          │ lines say so. Not a promise.    │
├──────────────────────────────────┴─────────────────────────────────┤
│ Nearby on Google Maps (live Oct 10): 3 places for "med spa": …     │
├────────────────────────────────────────────────────────────────────┤
│ How we checked: we read 9 public pages of your site on Oct 10,     │
│ following its robots.txt; a person placed the test calls from an   │
│ ordinary phone. Sources: [1] Our test calls, Oct 6 … [2] Pages read │
└────────────────────────────────────────────────────────────────────┘
```

**One-page caps.** 6 lacks, 6 needs, 4 savings rows, 3 gains, 3 competitors and 10 short source lines.
- An over-long sentence is cut at a word with "…" on paper only; the screen shows it whole.
- Findings beyond the caps print on a second page, "All findings and evidence", only when the reviewer ticks "Include the evidence page".
- An e2e test prints the report to PDF at Letter size and asserts one page.

**Print.**
- `@page { size: Letter; margin: 0 }` with padding inside the page, so the browser has no room to print its own URL header (PG19).
- Buttons are hidden.
- Source URLs print in full in the Sources strip.
- "Download PDF" calls `window.print()`, as in PG §9.

**Sources.** One numbered list, in reading order, one entry per URL, built like PG's. Each entry gives the name, URL (when there is one), date and kind:
- `what we observed` (pages, tests, person checks);
- `sourced` (pack and catalog sources);
- `catalog price`;
- `live Google data`.

## 9. Stored on the prospect

- **The audit row** (`business_audits`) belongs to the Trifecta account's company for the business (found or created by domain), and to its deal when there is one. The frozen report (`report` jsonb, up to 200 KB) is written once, at review.
- **Checks, evidence, findings, tests and observations** are child rows keyed by `(client_id, audit_id)`. They are deleted with the audit, which is deleted with the company or the client.
- **Screenshots** sit in the private Storage bucket `audit-evidence` at `<client_id>/<audit_id>/<uuid>.<ext>`. A person's upload goes from the browser straight to Storage with their own session, under the bucket's access policy, because Server Action bodies are capped at 1 MB (`node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md`). The worker stores the speed screenshot with the service role.
- **On the deal page** (ai-agency deals), an **Audit** section shows:
  - the latest audit's status ("Reviewed Oct 10: 6 gaps", or "Waiting on 2 person checks");
  - Open, Print report and Run again.
- **The audits list** `/clients/<id>/business-audits` shows every audit by company, with its status and date.
- **Timeline.** `system` activities on the deal: "Audit started", "Audit reviewed: 6 gaps found". There are no figures, and no Google values.
- **Retention.** Audits, findings and person logs stay while the company exists. Screenshots and quotes older than 13 months are deleted by the daily pass [A] (the engine keeps run logs 13 months, EN Decision 5). Google content is never kept (§7). Delete audit (owners and admins) removes the audit at once.

## 10. Feeding the Proposal Generator

1. **Draft.** `ProposalDraft` gains an optional `audit: { id: number; found: number[] } | null`, holding the audit and the finding ids to include, at most 6. Old drafts without the key read as `null`.
2. **"Use audit findings"** shows in the editor when the deal's company has a reviewed audit. It:
   - sets `draft.audit` to that audit and its top lacks, by severity;
   - appends each detected catalog tool to `draft.tools` (`catalog_id` set, `monthly: null`). Prefill follows PG's rule: V and D rows prefill, and T and NP rows need the prospect's own figure. Tools already listed are skipped;
   - fills `missed_call_test` from the call tests, only when it is blank: the latest test date, calls placed, calls answered live, and no recording.

   Prefill never writes back to the audit.
3. **Build.** On the server, `buildProposal` gets `audit: AuditForProposal | null`, loaded by id through RLS. "The browser never sends numbers" (PG §8). It produces the optional snapshot key `found: { checked_on: string; items: { sentence: string; source: number }[] } | null`:
   - Each item is a stored lack sentence with a Sources entry of kind `what we observed`, a new citable kind beside "test calls we placed".
   - Live Google lacks never enter it (§7).
   - `factsCheck` walks `found` too.
4. **View.** The proposal page renders **"What we found"** before "What you need and why" when `found` is present. Section numbers follow the order. Snapshots without the key render as before.
5. **Savings and gains are not copied.** The proposal recomputes them from its own tools and the pack ROI, with the prospect's own figures when known. So one rule set produces both documents, and the audit stores no prices or estimates of its own beyond the frozen report.

## 11. Outbound (2e) and the demo workspace

**The finding contract** asked for in OB §3c: "a finding has id, kind, severity, measured_at, proof reference and a plain sentence". It is the `business_audit_findings` row:
- `id`, `kind` (`lack`, `ok` or `info`), `severity` (1–5), `measured_at`;
- `evidence_ids` (the proof reference);
- `sentence` (prospect-safe, `TOOL_WORDS`-checked);
- plus `key`, `check_key`, `company_id` and `status` (`open` or `dismissed`).

`public.business_audit_findings_for_company(p_client_id bigint, p_company_id bigint)` returns the open lacks of the company's latest reviewed audit. 2e re-runs an audit before quoting a finding older than 30 days (OB's own assumption). Live Google findings are not part of the contract.

**Demos.** RM's Demo workspace row says "every shipped feature adds its example". The task names RM row 3c, but no row 3c exists in RM (§16 item 6). The demo seed adds:
- a fictional prospect, "Lumen Aesthetics (Demo)", a med spa deal in the demo agency's Trifecta account;
- a reviewed audit built from fixtures: pages, a placeholder screenshot, two logged test calls, a reviews observation and two detected tools.

Demo agencies (`agencies.is_demo`) never call the speed service, Places or the answer check. The live Google panel reads "Demo: Google data is not fetched for demo prospects". `docs/demo.md` gains the section.

## 12. Costs and caps

Per audit, at list prices after the free tiers. All Google figures are [S] from https://developers.google.com/maps/billing-and-pricing/pricing; the answer figures are [R]:

| Service | Calls per audit | Price | Free each month | Cost |
|---|---|---|---|---|
| PageSpeed Insights (mobile) | 1 | price 0 [S] | quota not stated | $0 |
| Places Text Search Pro (find the place) | 1 | $32 per 1,000 | 5,000 | $0.032 |
| Places Place Details Enterprise (profile, rating) | 2 views [A] | $20 per 1,000 | 1,000 | $0.040 |
| Places Text Search Enterprise (competitors) | 2 views [A] | $35 per 1,000 | 1,000 | $0.070 |
| Answer check: web search | up to 6 searches | $10 per 1,000 [R] | none | up to $0.06 |
| Answer check: tokens on `claude-opus-5-5` | 3 questions | $4 in / $20 out per million [R] | none | about $0.15 [A] |
| Person checks, reader, fingerprints | — | — | — | $0 |
| **Total** | | | | **about $0.35** [A], or **about $0.21** while inside Google's free calls |

- **Free tiers.** The two Enterprise SKUs allow 1,000 free calls a month each [S]. At two views per audit, that covers about 500 audits a month before Google bills.
- **Cap.** `AUDIT_MONTHLY_CAP = 200` audits per agency per month [A] (`BA003`). See Decision 5.
- **Cost panel.** On the audits list, owners and admins see this month's audits, the measured answer-check cost (from `cost_micros`) and Google calls per SKU against the free amounts.
- **Keys.** `AUDIT_GOOGLE_API_KEY` is a server-only Vercel variable, restricted in the Cloud console to the PageSpeed and Places APIs (the plan's "For Renan" item 1). `ANTHROPIC_API_KEY` comes from 2b. No key is ever written to a file or a log.

## 13. Data

Migrations are created with `npx supabase migration new <name>` and never edited after commit. Grants are explicit. Definers use `search_path = ''`. Children reference parents with composite `(client_id, id)` keys. Every table has `created_at`, `updated_at` and the `set_updated_at` trigger, and every foreign key has an index (R6, R7, R11, R12).

| Table | Key columns | Who reads | Who writes |
|---|---|---|---|
| `business_audits` | `company_id`, `opportunity_id` (nullable, set null), `url`, `pack_key`, `place_id`, `status` (`running`, `review`, `done`, `failed`), `requested_by`, `started_at`, `reviewed_at`, `reviewed_by`, `report` jsonb (≤ 200 KB), `cost_micros` | `accessible_client_ids()` | functions only; delete by `admin_client_ids()` |
| `business_audit_checks` | `audit_id`, `check_key` (14), `status`, `reason_code`, `result` jsonb (no Places content), `attempts`, `locked_until`, `cost_micros`; unique `(audit_id, check_key)` | accessible | service role functions |
| `business_audit_evidence` | `audit_id`, `check_key`, `kind` (§4.4), `url`, `captured_at`, `quote` (≤ 200), `content_sha256`, `storage_path`, `note` (≤ 300), `recorded_by` | accessible | functions |
| `business_audit_findings` | `audit_id`, `company_id`, `check_key`, `key`, `kind`, `severity` 1–5, `sentence` (≤ 300), `values` jsonb (labelled), `evidence_ids bigint[]`, `status`, `dismissed_reason`, `measured_at` | accessible | functions; a lack needs ≥ 1 evidence id of the same audit (`BA005`) |
| `business_audit_tests` | `audit_id`, `channel` (`call`, `text` or `form`), `to_number` (E.164), `placed_at`, `placed_by`, `outside_hours` (the person's reading), `outcome`, `answer_seconds`, `reply_at`, `checked_until`, `note`, `evidence_id` | accessible | `business_audit_test_log` |
| `business_audit_observations` | `audit_id`, `check_key`, `field` (registry in TS: `rating`, `review_count`, `newest_review_on`, `replies_in_newest_10`, `meta_active_ads`, `google_active_ads`, `newest_post_on:<network>` …), `value` jsonb, `seen_at`, `seen_by`, `evidence_id` | accessible | `business_audit_observe` |
| `business_audit_optouts` | `agency_id`, `domain` (unique per agency), `reason`, `created_by` | `admin_agency_ids()` | owners and admins |
| `business_audit_usage` | `agency_id`, `month`, `sku`, `calls` | `admin_agency_ids()` | service role function |

Functions:
- **People** (`public`, definer, starting with `private.require_client_access`; revoked from `public, anon`; granted to `authenticated`):
  - `business_audit_start`, `business_audit_observe`, `business_audit_test_log`, `business_audit_finding_dismiss`;
  - `business_audit_findings_replace`, for the person checks only (`response`, `reviews`, `ads`, `social`); the server recomputes those findings from the logged rows;
  - `business_audit_review(p_client_id, p_audit_id, p_report jsonb)`, which refuses a report whose lacks lack evidence (`BA005`);
  - `business_audit_delete`, using `require_client_admin`;
  - `business_audit_optout_set`, for owners and admins of the agency;
  - `business_audit_usage_add`, called when a page renders live Google data as the signed-in user;
  - `business_audit_findings_for_company`.
- **Service role** (revoked from `public, anon, authenticated`):
  - `business_audit_claim(p_limit int)`;
  - `business_audit_check_save(p_client_id, …)`, guarded by the claimed `locked_until` (R44);
  - `business_audit_expired_evidence` and `business_audit_evidence_forget`, for the retention pass (§9).
- **Cron:** `private.call_audit_worker()`, a copy of `call_sync_worker` reading Vault `audit_worker_url` and `worker_secret`, scheduled as `audit-worker` every minute.
- **Healthcare guard:** a trigger on `clients` refuses a pack whose `compliance_flags` contain `hipaa` (`BA006`), so the med-spa pack serves audits and proposals but no med spa account stores data before the healthcare cell (RM "HIPAA healthcare cell"; CH §1).

Error codes, all in `CODE_MESSAGES`:

| Code | Message |
|---|---|
| BA001 | Audits run in the agency's own account. |
| BA002 | This site asked not to be read. |
| BA003 | This month's audit limit is reached. |
| BA004 | An audit of this business is still running. |
| BA005 | Every gap needs its evidence. |
| BA006 | This pack needs the healthcare setup first. |
| BA007 | A test result cannot be in the future or before the test. |

## 14. Security and privacy

- **The reader** is `src/lib/business-audit/reader.ts`, server-only.
  - **Addresses.** It allows http on port 80 and https on port 443 only. It uses the engine's `isBlockedAddress` and the pinned lookup, so the socket connects to the address that was checked.
  - **Redirects.** At most 3, each re-checked, and only within the same registrable domain or from http to https.
  - **Size and time.** 2 MB per page, 10 s per request, at most 15 pages per audit, and at least 1 second between requests to a host, or the site's `Crawl-delay` if longer [A].
  - **What it sends and takes.** No cookies and no auth headers. It reads `text/html` only and never runs scripts.
  - **User agent.** `TrifectaAuditBot/1.0`, followed by `(+URL)` with the info page's address from `AUDIT_BOT_INFO_URL`. That page explains what we read and how to opt out (Decision 11; plan "For Renan" item 3).
  - **robots.txt** follows RFC 9309 [S]:
    - the group for `TrifectaAuditBot`, else `*`;
    - the longest match wins, and Allow wins a tie;
    - a 4xx means no rules;
    - a 5xx or no answer means everything is disallowed;
    - parsing stops at 500 KiB.
- **Service role.** The worker route and `src/lib/business-audit/server.ts` join the `tests/unit/admin-client-guard.test.ts` allow-list under a new ruling, and reach the database only through `scopedDb`.
- **Logs.** Codes and ids only. No URL paths with query strings, no page text and no phone numbers.
- **Personal data.**
  - The audit holds business facts.
  - Testers are stored as user ids and shown by first name.
  - No reviewer names, review texts or answer texts reach the report.
  - Quotes are at most 200 characters of the business's own pages.
  - Screenshots stay internal.
- **Access.**
  - Owners, admins and staff assigned to the Trifecta account run and review audits (`accessible_client_ids()`).
  - Only owners and admins delete audits or manage opt-outs.
  - Staff not assigned to that account see nothing.
- **Forms** use `method="post"` (R32). Actions validate with zod, take the actor from the session (R20) and map errors with `dbFailure`.

## 15. Testing

- **Unit (Vitest).**
  - robots.txt: RFC 9309 group matching and precedence, plus 4xx, 5xx and size cases.
  - The reader's refusals.
  - The page picker.
  - Every fingerprint against a fixture page.
  - Every finding rule's lack, OK and absent paths.
  - The pack `audit` block schema.
  - The med-spa ROI against MS §3's figures.
  - `buildAuditReport`:
    - caps;
    - the savings rule on a V row, a T row, an NP row and a planned module;
    - gains hidden on assumptions and never summed.
  - `auditFactsCheck` on an unlabelled number and on a lack without evidence.
  - `TOOL_WORDS` on every template.
  - The draft's `audit` key and `found` in `buildProposal` and `factsCheck`.
- **pgTAP.**
  - RLS for clients A, B and C, and for staff assigned and not assigned.
  - `BA001`–`BA007`.
  - A frozen report cannot change.
  - Child rows cascade.
  - The healthcare guard.
  - The grant matrix.
  - Each new table in `rls.test.sql`, `schema.test.sql` and `access.test.sql`.
- **Integration**, with mock services in the style of `tests/e2e/mock-ghl.ts`:
  - the worker runs every automated check;
  - a robots-closed site gets no page fetch and no speed call;
  - an SSRF target is refused;
  - no Places value is written to any table (it scans every jsonb column for the mock's marker values);
  - a demo agency calls no service;
  - the answer check's cost is stored from `usage`.
- **E2E (Playwright).**
  - Start an audit, log two calls and a reviews observation, dismiss one lack, freeze.
  - The report prints to one Letter page (`page.pdf` page count).
  - The proposal shows "What we found".
  - Staff not assigned get a 404.
  - An `@axe-core/playwright` scan of the report.

## 16. Where the sources disagree, and the resolution

1. **Reviews "via Google's official API" (RM) vs reply rate.** The Places API returns at most 5 reviews and no owner replies [S], and the Business Profile API needs the owner [S]. Resolution: rating and count come live from the API, and recency and replies come from a person on the public listing (§5.6).
2. **A frozen report and proposal vs Google's storage terms.** Resolution: only the place ID is stored; Google data is live with attribution, and only person observations are stored (§7).
3. **"No AI or tool names" vs "never a number without its source" and Google's attribution rule.** Resolution: no AI words and no names of what Trifecta is built with; data sources the prospect can check, and the prospect's own tools, are named (Decision 3).
4. **"AI-answer visibility" vs no AI words.** Resolution: the prospect reads "assistant answers"; the spec and code say what it is.
5. **"Test call and test text" vs TCPA and 2e's limits.** AGENCY-WORKFLOWS row 1.5 suggests Twilio and AI transcription. Resolution: a person, an ordinary phone, no recording, no automation (§5.5).
6. **"Rows 2e and 3c" in the request vs RM.** RM has no row 3c. Resolution: demos follow the Demo workspace row (§11). If 3c means something else, see question 1 at the end.
7. **"Needs a med-spa pack" (RM row 2c) vs the healthcare cell before med spa (RM; CH §1).** Resolution: the pack serves audits and proposals; the `hipaa` flag blocks it on client accounts until the cell exists (`BA006`).
8. **OB's signal "the prospect opened our audit-report page" vs no public page in v1.** Resolution: deferred (Decision 4); 2e works without it.
9. **Savings from detection vs knowing the plan.** Resolution: the lowest catalog price, "if you pay for it", counted only under PG §6 (§3 rule 2).
10. **Flagship 1 is listed under the audit tool.** It scans a client's own data. Resolution: its own spec (§2 Out).
11. **Gains and module status.** PG counts only live modules; PPR frames cost as money at stake. Resolution: the audit shows money at stake, and the proposal applies the module rule (§6).
12. **MS §3's ROI lines overlap.** Resolution: the audit never sums gains.

## 17. Decisions for Renan

1. **Who may run audits?** (Recommended: owners, admins and staff assigned to the Trifecta account; only owners and admins delete audits and manage opt-outs.)
2. **Keep the assistant-answer sample?** It costs about $0.21 an audit [A] and is labelled "one assistant, one day". (Recommended: yes, 3 questions per pack.)
3. **Name data sources in the report** (Google, Meta's Ad Library, the prospect's own tools)? (Recommended: yes. The facts rule needs a source, and Google requires attribution.)
4. **A public link for the report?** It would be a second anonymous function with its own security review (PG §10), and 2e's "report opened" signal (OB). (Recommended: later, with 2e. v1 is PDF and the proposal section.)
5. **Monthly cap.** (Recommended: 200 audits per agency [A]. At the §12 estimate of about $0.35 an audit [A], that is about $70 a month at list prices once past Google's free calls. Raise it when the cost panel shows real use.)
6. **Test script.** (Recommended: a genuine question, the tester's real first name, no voicemail, no recording, the published main line only, one call in hours and one after.)
7. **Retention.** (Recommended: 13 months for screenshots and quotes; findings and logs stay with the company; Google data never kept.)
8. **Thresholds** [A]:
   - newest review older than 90 days;
   - fewer than half of the 10 newest reviews replied;
   - no social post in 30 days;
   - no call back within 48 hours;
   - a text reply after 60 minutes is slow;
   - accessibility under 90.

   (Recommended: as listed, each shown as "our threshold".)
9. **Show gains whatever the module status**, as money at stake? (Recommended: yes; the proposal applies the module rules.)
10. **The med-spa pack** for audits and proposals only, until the healthcare cell. (Recommended: yes.)
11. **The reader's name and info page.** (Recommended: `TrifectaAuditBot`, with a page on Trifecta's public website that Renan publishes.)

## Appendix A. Questions for counsel

1. **The printed report and Google's terms.** May a PDF given to the prospect show live Google Places data (rating, count, nearby places) with attribution? (Default: yes, live at print time; dropped if not, §7 item 5.)
2. **Person-recorded listing facts.** May we keep the review date, reply count, rating and count that a person read on the public Google listing, under Google's consumer terms?
3. **robots.txt vs site terms.** May the reader read a page that robots.txt allows when the site's terms of use forbid automated access? (Default: read; honour opt-outs at once.)
4. **Test calls and texts.** May a tester call or text a business's published main line without saying they are testing, under the TCPA, state law and the FTC Act? The research uses mystery shopping (§5.5) but is not legal authority. (Default: a genuine question, a real first name, no recording, no voicemail.)
5. **Naming nearby businesses** in a report given to a prospect (comparative statements).
6. **Quotes from a prospect's site** of up to 200 characters in an internal record and on the report.

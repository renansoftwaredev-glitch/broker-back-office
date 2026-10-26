# R6 Lead engine (ROADMAP 2e, the outbound engine) — design (Approved 2026-10-25 (revision 8), Ruling EN426; Rulings EN359, EN414–EN421, EN424–EN426)

**Ask.**
- Renan, 2026-10-22 (EN359): "Audit tool calendars and booking pages + ai lead engine are extremely important."
- **Renan, 2026-10-25: "I need it to be able to go out and find its own leads."** Revision 3 makes autonomous finding the core of R6a: on a schedule, given trades and an area, the engine pulls candidates, dedupes them, finds websites, runs light site checks, qualifies, drafts, and queues only finished leads for a person to approve. Uploads become optional.
- ROADMAP row 2e: find, qualify on evidence with a visible reason, write in the sender's voice under rules that cannot be edited away, send email with send windows, ramp and the gate, replies classified with a drafted answer, booked calls to the calendar and the CRM. OB = `docs/research/agency-ops/outbound-trygtm-product.md`.
- Renan's hard rules, applied everywhere: email first; no cold texts and no AI voice calls to cell phones (TCPA); LinkedIn only as assisted drafts; no invented claims and no implied prior contact; no AI or tool names in client- or prospect-facing words (EN374, EN405); every number is a fact with a source or labelled [A]; lawyer questions never block the build (EN238).
- **Revision history.** Revision 1 (self-rated 7). Revision 2 (self-rated 8; an independent critic scored it 6.5 in `r6-lead-engine-spec-critique.md`). Revision 3 applies critique items 1–4 and 6–15 in place, lists mocks for item 14, and adds autonomous finding. **Revision 4** folds in the measured feasibility sample (`r6-feasibility-sample.md`: 200 candidates in Tampa and Dallas, HVAC and plumbing): every former [F] value is now measured, the pipeline follows the sample's corrections, the forecast runs on the measured yield, and Renan's volume decision is written in (**Ruling EN415, as amended by Renan: "free first, option of paid"**: free sources always first; paid data is an option the owner turns on, never automatic). **Revision 5** closes the 15 gaps found while drawing the mocks (`design/mocks/r6/`, 8 screens at 1440 and 390 px, index in `design/mocks/r6/index.md`): see "Screen decisions (revision 5)", and every screen section now points at its mock file. **Revision 6** answers the second critique (8/10, `r6-lead-engine-spec-critique-2.md`) with Rulings EN416 (Texas off until registration or counsel; a Florida-only pilot), EN417 (gate 1 deliverability only; gate 2 set by Poisson to pass a base-rate domain about 93% of the time; person time in the cost per booked call) and EN418 (answers checked like drafts; claims about Trifecta only from company facts). **Revision 7** answers the third critique (8.5/10, `r6-lead-engine-spec-critique-3.md`) with Rulings EN419 (the Florida Telemarketing Act read, with a reading, a default and a Florida first-sales-call setting off), EN420 (gate 2 judged on a matured cohort) and EN421 (the company-subject rule made mechanical, plus a seventh model-eval class). **Revision 8** answers the fourth critique (9/10, `r6-lead-engine-spec-critique-4.md`) with Rulings EN424 (the sender is "Trifecta", as Renan decided on 2026-10-25; no slot value can carry a banned word; registering "Trifecta" under Fla. Stat. 865.09 is a to-do) and EN425 (booked discovery calls are video meetings or the prospect calls us, until counsel answers on 501.603(1)(c)). **After approval (EN426), Ruling EN428** adopted the plan pre-flight's rulings (`r6-plan-preflight.md`, C1–C32); the spec values it changed are marked "EN428" in place: the Florida setting renamed `florida_sales_calls` and covering booked calls too (C1); step 1 sends the approved first email without re-drafting (C3); a `business_days` wait kind and at most 2 drafting attempts (C10, C11); `outreach_checks` revisions, `company_name` and a SQL `passed` that needs the Fact check (C4, C6, C8); `outreach_stopped` as its own column (C7); one source each for the free-mail list, canonical addresses and caps (C9); `outbound_start_problems`, the job registry and the single block writer (C12, C13, C29); `paid_providers` (C18); California deferred (C19); the spike measured locally (C20); optional person tasks for reply-started audits (C28); OB006–OB009 reserved (C30).

**Labels.** [R] the official page was read today, 2026-10-25 (URL in "Sources"). [S] not read today (a search excerpt, a secondary site, or an earlier read); it is read in a "Verify first" step before code depends on it. [A] our assumption: a named constant with its reason, which the owner can change. **[M]** measured in the feasibility sample (`r6-feasibility-sample.md`, 2026-10-25: 200 candidates, Tampa and Dallas, HVAC and plumbing; 95% intervals where it gives them). Revision 3's [F] placeholders are all replaced by [M] values or, where the sample could not measure, by named [A] values.

## Goal

- **For Trifecta (prospecting):** every weekday the engine finds licensed local businesses in our trades, inside the areas Renan picks, that show a problem we can prove, and puts each one in front of a person as a finished lead with a finished first email. The person approves or skips. Sending is individual, few and stoppable. Replies are caught, calls are booked, and the call becomes a proposal that already holds the findings.
- **For clients (win-back):** the same engine pointed at the client's own past customers and stale leads, from the client's own email, to people who gave email permission.
- **What counts:** booked calls, proposals and won deals per run, and cost per booked call. The forecast below says what to expect and the pilot gates say when to stop.
- **What never happens:** a message to a stranger that no person approved, a sentence with no receipt, a cold text or an automated call, prospecting email from Trifecta's main domain or main Workspace, or a send that skips the one gate.

## Today's code (read 2026-10-25 at origin feat a628175d and lane 1's d3e0ca93)

- **Audit tool (Batches A–D, merged):** checks, evidence, findings, tests, observations; the reader `src/lib/business-audit/reader.ts` (robots.txt, SSRF guard, `TrifectaAuditBot`); opt-outs (BA002); 200 audits a month (BA003). Finding keys and severities in `src/lib/business-audit/checks.ts`: severity 4 `call_not_answered`, `no_callback`, `after_hours_not_answered`, `text_no_reply`, `reviews_unreplied`; severity 3 `no_online_booking`; severity 2 among others `no_web_form`, `no_chat_or_text`, `speed_poor_field`, `no_mobile_viewport`, `not_indexable`, `no_https`, `certificate_problem`. Each finding key has a `need` sentence. The contract `business_audit_findings_for_company` (migration `20261024225552`) returns v1 rows **only for audits with `status = 'done'`**, which a person's review sets. Only `place_id` from Google is stored. "Use audit findings" feeds proposals. Google calls are counted in `business_audit_usage`.
- **Engine:** `private.send_gate(…)` (newest body `20261017212339_calls_outbound.sql`), purposes `marketing | transactional`, marketing email blocked `NO_CONSENT` without a consent row, gate errors hold 15 minutes; `private.email_suppressions` (bounce only); `messages.purpose` `marketing | transactional | internal`; `connections` unique on (client_id, provider); the `List-Unsubscribe` pair at `step.ts:1284`; `ai_draft` and `approval` (edits up to `DRAFT_MAX` 1,600); `runAiStep` (fails closed, never logs prompts, data-only guard); `AI_MODELS` draft `claude-sonnet-5-5`, classify `claude-haiku-5-5`; prices in `src/lib/ai/prices.ts` (Haiku $0.10/$0.50, Sonnet $2/$10 per million tokens, web search $0.01 a search, verified there 2026-10-14); `stop_on_reply`; `send_window`; `workflow_set_enabled(false)` pauses runs with `WORKFLOW_OFF`; segments; `TOOL_WORDS`, `claimProblems`, `VENDOR_WORDS`, `outsideSourceNamesTool` (`src/lib/funding/claims.ts`); `contentCheck`; `OPT_OUT_KEYWORDS`, `OPT_OUT_PHRASES`.
- **Calls (R4b):** `call_start` rings the person's cell, then the contact from the business's number; quiet hours and closed days ask first (EN312, EN313); five outcome buttons; `calls` rows in and out; "no prior consent needed for a call a person makes, which the lawyer packet notes".
- **Conversations (R4):** inbox over `messages` and `calls`; "Suggest reply" for text and email; Auto-pilot for texts with handover; no inbound email today.
- **Calendars (R5):** `appointment_book`; `/b/`; one-time links from `booking_once_make`; `appointment.booked`.
- **Packs:** the ai-agency Sales pipeline has Sourced … Replied / Interested … Discovery held … Won, Lost / Nurture, so no pack bump.
- **Not in the repo:** DuckDB or any Parquet reader; any CI workflow (`.github/workflows` does not exist); the Claude panel 2b.

## What the outside rules say (read today)

### Lead data

| Source | What its terms say | Label |
|---|---|---|
| **Google Maps Platform Terms §3.2.3** | "(a) No Scraping … Customer will not: (i) pre-fetch, index, store, reshare, or rehost Google Maps Content outside the services; (ii) bulk download … places information …; (iii) copy and save business names, addresses, or user reviews"; "(b) No Caching"; "(c) No Creating Content From Google Maps Content", including "(vii) use Google Maps Content to improve machine learning and artificial intelligence models"; "(d)(iii) [not] use the Google Maps Core Services in a listings or directory service"; "(e) No Use With Non-Google Maps" | [R] |
| **Maps Service Specific Terms** | "Customer may cache (a) place_id from Places API"; Places may be used "without a corresponding Google Map"; latitude and longitude "for up to 30 consecutive calendar days" | [R] |
| **Places policies** | "store place ID values indefinitely"; the Google logo when shown without a map; "You must always credit the author" of reviews | [R] |
| **Google Maps Additional Terms §2** (for people using Google Maps itself) | users may not "copy the content", "mass download or create bulk feeds of the content", or "use Google Maps to create or augment any other mapping-related dataset (including … business listings database, mailing list, or telemarketing list) for use in a service that is a substitute for … Google Maps" | [R] |
| **Places Review object** | No owner-reply field; "A maximum of 5 reviews can be returned" | [R] |
| **Overture Maps Places** | About 88 million places worldwide, no OpenStreetMap data; sources: Meta (about 60 million), BrightQuery (about 16 million), Microsoft, Foursquare, PinMeTo and smaller ones; licences per source: CDLA Permissive 2.0 for most ("Data from [name]"), Apache 2.0 for Foursquare (with its NOTICE), CC0 for AllThePlaces; fields: names, `taxonomy` and `basic_category` (they replaced `categories` in September 2026), `confidence` 0–1, websites, socials, emails, phones, addresses, brand, `operating_status`; released monthly (newest 2026-10-21.0) as GeoParquet on S3 (`s3://overturemaps-us-west-2/release/…/theme=places/…`) and Azure; the official DuckDB example reads it with only `s3_region` set; Overture itself says Places "is known to contain duplicates, a high junk rate, and low property completeness" | [R] |
| **CDLA Permissive 2.0** | "A Data Recipient may use, modify, and share the Data"; sharing the Data requires "the text of this agreement"; no restriction or obligation on Results; no non-commercial limit | [R] |
| **Foursquare Open Source Places** | Apache 2.0; 109,510,105 places worldwide in the October 2026 release; monthly release notes; fields include name, address, tel, website, email, socials, categories, `date_closed`, `date_refreshed`; access now through the Places Portal (sign-up and token) or a gated Hugging Face copy ("you have to accept the conditions"); the public S3 bucket is replaced | [R] |
| **Florida DBPR** | Construction licensee files are free CSV downloads under "Chapter 119, Florida Statutes", "refreshed weekly"; no stated use limit; no email field [R]. **Measured: no website, no phone, no email**; business name, address, county, licence number, status [M]. Confirm-only | [R], [M] |
| **Texas TDLR** ("TDLR - All Licenses") | CSV: licence type and number, business name, address, county, business telephone, expiry, owner name, owner telephone, mailing address; no email; licence null ("unspecified"); updated 2026-10-19. The Texas Open Data Portal's own guide: "Agencies are the owners of all data uploaded to the ODP", and each dataset's licence is chosen by its agency ("Choose licensing terms for people who wish to use this dataset"); TDLR chose none. **Measured: A/C Contractor rows have no phone, no address and no city (0 of 20,462 statewide rows); only name, licence number, county, expiry, owner name. TDLR's own full-field CSV may not be fetched automatically (its robots.txt disallows `/*.csv`)** [M]. **Default: confirm only.** TDLR records confirm a licence and add licence facts to a lead found elsewhere; they are never a list source | [R], [M] |
| **Texas TSBPE** (plumbing) | Free daily CSV lists ("Tables are updated daily"; the Responsible Master Plumber list "contains the last known company name"); the only terms are a disclaimer ("we make no guarantees"); no licence and no use terms stated [R]. **Measured: the best licence source: company name, licence number, address, city, county and phone (103 of 105 Dallas rows); no website or email** [M]. **Caveat:** the address and phone belong to the licensed individual's record and may be personal [A], so they are used only to match a business found elsewhere (by phone) and are never stored as the business's phone unless the business's own site shows the same number. **Default: confirm only,** as for TDLR | [R], [M] |
| **California CSLB** | Free Excel list by up to 10 classifications: licence number, business name, address, telephone, status, classifications; "Email addresses are excluded under Business and Professions Code Section 27". ca.gov's use policy: information "is considered in the public domain. It may be distributed or copied as permitted by law" | [R] |
| **Trade coverage by state** | TDLR's 41 regulated programs include "Air Conditioning and Refrigeration Contractors" and "Electricians" but not roofing or plumbing; Texas plumbers are TSBPE's (above); neither agency has a roofer licence file. Florida electrical contractors have their own DBPR file (`lic08el.csv`: active, inactive and voluntarily inactive licensees; no email); the construction file covers the other construction trades | [R] |
| **OpenStreetMap** | ODbL: share-alike only when you make the data or a Derivative Database available to others; "If you do not make Public Use of the data, then you do not have to share anything with anybody"; attribution "© OpenStreetMap contributors" with the copyright link. Overpass public instance: about 10,000 requests and 1 GB a day, and for app backends "only running your own instance sustainably serves your mission". Geofabrik publishes per-state `.osm.pbf` extracts under ODbL, updated often | [R] |
| **Apollo** | Internal business use; may "communicate with a person in a manner that relates to such person's profession, business, or employment"; may keep data in a CRM and after termination; no resale; §3(d)(iv) bars use "in any way that violates applicable marketing laws such as CAN-SPAM, CASL, or the TCPA"; §3(g)(ii) bars "using any API with LinkedIn automations"; §6(c) we are "solely responsible for determining the lawfulness" [R]. Pricing page lists Free, Basic, Professional and Custom plans with no prices shown today [R]; third-party pages give Basic about $49–$59 and Professional about $79–$99 a user a month, about 1 credit per verified email [S] | [R], [S] |
| **trygtm (comparator, not a source)** | Solo $297 a month with 30,000 data credits; "Finding one contact costs 8 data credits", checking the email "2 more"; extra data credits "$9 per 1,000"; Solo "covers about 3,000 new leads a month" [R]. So a found and checked contact costs about $0.09 at trygtm's overage price. Their database size (700M+) is from OB's 2026-10-08 read [S] | [R] |

### Phone

| Rule | Text | Label |
|---|---|---|
| 47 CFR 64.1200(c) | No telephone solicitation to "(1) Any residential telephone subscriber before the hour of 8 a.m. or after 9 p.m." or "(2) A residential telephone subscriber who has registered his or her telephone number on the national do-not-call registry"; the safe harbor needs "a version of the national do-not-call registry obtained … no more than 31 days prior" | [R] |
| 47 CFR 64.1200(d) | Telemarketing calls to residential subscribers need a written internal do-not-call policy, trained staff, and records; "A do-not-call request must be honored for 5 years" | [R] |
| 47 CFR 64.1200(e) | (c) and (d) apply to wireless numbers as the FCC's 2003 order describes | [R] |
| 47 CFR 64.1200(f)(15) | "telephone solicitation" is a call "for the purpose of encouraging the purchase … of … property, goods, or services", excluding calls with "prior express invitation or permission" or an established business relationship | [R] |
| FTC Telemarketing Sales Rule | "Most phone calls between a telemarketer and a business are exempt from the TSR", except calls that "solicit individual employees to buy products or services for their own use" | [R] |
| National registry access | Fees from October 1, 2026: "$85" per area code, "the first five area codes at no charge", "$23,425" for all; a Subscription Account Number (SAN) | [R] |
| Florida 501.059 | (1)(j) a "telephonic sales call" is to "a consumer for the purpose of soliciting a sale of any consumer goods or services"; (1)(c) consumer goods are those "normally used for personal, family, or household purposes"; (4) no unsolicited telephonic sales call to "residential, mobile, or telephonic paging device" numbers on the state list; **(5) no call to "a consumer, business, or donor … who has previously communicated … that he or she does not wish to receive an outbound telephone call"** | [R] |
| **Florida Telemarketing Act, ch. 501 Part IV** (read 2026-10-25 on the Florida Senate's official statutes site: https://www.flsenate.gov/Laws/Statutes/2025/501.603, /501.604, /501.605, /501.611) | **501.603(1):** a "commercial telephone solicitation" means "(a) An unsolicited telephone call … for the purpose of inducing the person to purchase or invest in consumer goods or services", or "(c) Other communication with a person which represents a price, quality, or availability of consumer goods or services and which invites a response by telephone or which is followed by a call to the person by a salesperson"; "'other communication' means a written or oral notification or advertisement transmitted through any means", and "'invites a response by telephone' does not mean the mere listing or including of a telephone number". **501.603(3):** "consumer goods or services" means property "normally used for personal, family, or household purposes **or any property of any nature which is solicited for the purpose of providing a profit or investment opportunity**", "and any services related to such property". **501.604(1):** exempt where "the solicitation is an isolated transaction and not done in the course of a pattern of repeated transactions of like nature". **501.604(10):** a business-to-business sale is exempt only where the seller "has been lawfully operating continuously for at least 3 years under the same business name and has at least 50 percent of its dollar volume consisting of repeat sales to existing businesses", or the buyer resells or manufactures. **501.605(1):** "Before doing business in this state, a commercial telephone seller … shall obtain a license", and doing business includes "solicitation from other states or nations of purchasers located in Florida"; (5)(b) "A fee for licensing in the amount of $1,500". **501.611(2):** security "must be a minimum of $50,000" | [R] |
| Texas Bus. & Com. Code ch. 304 (Texas no-call list) | A "telemarketing call" is one made "to: (A) solicit a sale of a consumer good or service", and a consumer good is property "normally used for personal, family, or household purposes" (304.002); 304.004(3): the chapter "does not apply to a call made … between a telemarketer and a business … unless the business has informed the telemarketer that the business does not wish to receive a telemarketing call"; 304.052: no telemarketing call to a listed number "more than 60 days after" it appears. **Trifecta's business service is outside ch. 304 twice over (not a consumer good; a call to a business); a business that says no is covered by our phone block** | [R] |
| Texas Bus. & Com. Code ch. 302 (registration) | A "telephone solicitation" is "a call or other transmission, including a transmission of a text or graphic message or of an image, initiated by a seller or salesperson to induce a person to purchase, rent, claim, or receive an item", an item being "property or a service" (302.001, amended September 1, 2025), and **"The term includes a telephone call a purchaser makes in response to a solicitation sent by mail or made by any other means"** (302.001(7), second sentence). "Telephone call" is a transmission "made to or received at a telephone number" (304.002, adopted by 302.001(6-a)), but 302.001(7)'s "other transmission" is not expressly limited to telephone numbers. **Whether email is outside ch. 302 is a counsel question, not a fact read here**; and a Texas prospect who answers our email by calling us, or takes a booked phone or video call, can fall inside the chapter through the second sentence. 302.101: "A seller may not make a telephone solicitation from a location in this state or to a purchaser located in this state unless the seller holds a registration certificate"; fee "$200" (302.106); "security … in the amount of $10,000" (302.107); civil penalty "not more than $5,000 for each violation" (302.302). **No general business-to-business exemption:** 302.056 covers only a business buying to resell or manufacture. Exemptions that could fit Trifecta: 302.059(1) (no sale and no "major sales presentation" on the call, which only arranges one "face-to-face at a later meeting") and 302.061 (an "isolated transaction"); "a person who claims an exemption … has the burden of proving the exemption" (302.051) | [R] |

### Sending

| Topic | Fact | Label |
|---|---|---|
| **Google sender guidelines** | "Don't purchase email addresses from other companies. Don't send messages to people who didn't sign up to get messages from you. These recipients might mark your messages as spam, and future messages to these recipients will be marked as spam." "Make sure recipients opt in to get messages from you." "Start with a low sending volume to engaged users, and slowly increase the volume over time." All senders: SPF or DKIM, PTR, TLS, spam rate below 0.3%. Over 5,000 a day (by primary domain, permanent): SPF, DKIM, DMARC, alignment, one-click unsubscribe plus a visible link on marketing mail, unsubscribes honoured within 48 hours; aim below 0.10%; DKIM 2048 recommended; "Don't mix different types of content"; "Web links … should be visible and easy to understand" | [R] |
| Google sender FAQ | senders must "avoid sending unwanted or unsolicited email"; "unwanted messages that don't use one-click unsubscribe are more likely to be reported as spam" | [R] |
| Google Workspace AUP (and Google Cloud AUP) | must not "generate, distribute, publish or facilitate unsolicited mass email, promotions, advertisements, or other solicitations ("spam")" | [R] |
| Gmail Program Policies | "Don't use Gmail to distribute spam or unsolicited commercial mail"; for work accounts "terms may apply based on your organization's agreement with Google" | [R] |
| Workspace limits | 2,000 messages a day per user, 2,000 unique external recipients; trial accounts 500 external; full limits once the domain has paid "$100 USD", which "can take up to 75 days"; repeated overruns may suspend the account | [R] |
| Workspace price | Business Starter $7.00 a user a month list; 14-day trial | [R] |
| Internal Google apps | exempt from verification; "only users in the Workspace or Cloud Identity organization will be able to use your app"; "The project must be owned by the organization" | [R] |
| Microsoft 365 AUP | must not "transmit, distribute, or deliver any unsolicited bulk or unsolicited commercial e-mail" (February 2011); Exchange limits exist "to discourage the delivery of unsolicited bulk messages" | [R] |
| Resend, Postmark | Resend: "Sending to unsolicited recipients is not permitted", bans "cold outreach"; Postmark: lists "must be permission-based" | [R] |
| Instantly, GMass | Instantly's policy does not mention cold email; GMass defines spam as "unsolicited email sent in bulk" and sells ColdSMTP "specifically for high-volume cold emailers", by approval | [R] |
| CAN-SPAM (FTC) | truthful headers and subjects, identify as an ad, "your valid physical postal address" (a street address, "a post office box you've registered with the U.S. Postal Service", or a registered private mailbox), opt-out honoured within 10 business days and working 30 days; "no exception for business-to-business email"; up to $53,088 per email | [R] |
| 15 U.S.C. 7704(b)(1) | aggravated: addresses taken by automated means from a site that says it will not transfer them, or made by "combining names, letters, or numbers into numerous permutations" | [R] |
| Yahoo | SPF, DKIM, DMARC at least p=none, alignment, one-click unsubscribe, honour within 2 days, spam rate below 0.3% | [R] |
| RFC 8058 | `List-Unsubscribe-Post: List-Unsubscribe=One-Click`; an HTTPS URI; DKIM covering both headers; no cookies and no redirect | [R] |
| Postmaster Tools | "Data might be missing if the total number of messages for a given day is too low"; no data until the domain is verified | [R] |
| Gmail scopes | `gmail.send` sensitive; `gmail.readonly` restricted | [R] |
| CCPA | applies to a business with "gross annual revenue of $26.625 million or more", or that buys, sells or shares data of "100,000 or more California residents", or earns half its revenue from that | [R] |

**What these mean, said plainly.**
1. **Google says not to email people who did not sign up, and not to buy addresses.** Cold prospecting is, by definition, email to people who did not sign up. Our caps, approvals and stop rules **limit the damage if Google acts; they do not make the mail compliant with Google's guidelines or AUP.** The design accepts that risk knowingly (Q3), keeps it away from Trifecta's main mail (the tenancy decision), and has a fallback that sends no cold email.
2. **Buying addresses (Apollo or similar) is exactly what Google's guidelines name.** Under EN415 paid data is an option the owner turns on, never automatic, and purchased addresses send only from the separate outreach tenant and domains.
3. **Google Places is not a lead source**: match-and-display only.
4. **Open place data (Overture) is the discovery source.** It is lawful, nationwide and every-trade, and messy: of 83 sampled Overture websites, 18 were lead-generation or directory sites, 7 dead, 6 wrong or parked and 5 national-brand pages [M]. So a free pre-screen removes those before any audit, and every candidate is confirmed against the business's own website. Licence files only confirm.
5. **Phone work has a real legal frame now:** registry and calling hours for residential and wireless lines, a "do not call" request kept at least 5 years (federal) and with no end date for businesses in Florida, and a B2B exemption from the FTC rule. Texas is the exception: its registration chapter has no B2B exemption and pulls in a purchaser's call made in response to any solicitation [R], so **no Texas prospecting of any kind, email included, runs until Trifecta registers or counsel confirms in writing (Ruling EN416)**.
6. **Florida's Telemarketing Act (Part IV) carries the pilot (Ruling EN419).** Its licence ($1,500 and $50,000 security [R]) applies to "consumer goods or services". **Our reading:** a CRM service sold to businesses is not "normally used for personal, family, or household purposes", so it is probably outside the Act. **Open for counsel:** the second limb, property "solicited for the purpose of providing a profit or investment opportunity", and the email-then-call structure of 501.603(1)(c). **Default:** the Florida email pilot proceeds; calls the prospect books through our link proceed as video meetings with "or call us", never with Trifecta dialing out (Ruling EN425); outreach never offers or frames anything as funding, credit, income, profit or investment (the Rules check refuses the listed words); and Trifecta-dialled sales calls into Florida (booked or not; EN428 C1) wait for counsel's written answer (a Florida setting, off, the same pattern as Texas).

## Autonomous finding (the core of R6a)

### The sources compared

| | Overture Places | Foursquare OS Places | State licence files | OpenStreetMap |
|---|---|---|---|---|
| Licence | Per source: CDLA Permissive 2.0, Apache 2.0, CC0 [R] | Apache 2.0 [R] | Public records: FL Chapter 119, CA public domain [R]; TX TDLR and TSBPE none stated [R] | ODbL [R] |
| Commercial use and storage | Allowed; obligations only when we share the data itself [R] | Allowed under Apache 2.0 | Allowed for FL and CA [R]; TX: no licence, so confirm-only by default | Allowed; share-alike only on public use of a derivative database [R] |
| Attribution | "Data from [name]" per source; Foursquare's NOTICE [R] | Apache NOTICE [R] | None required | "© OpenStreetMap contributors" [R] |
| Access | Public S3 or Azure GeoParquet, monthly [R]; no account | Portal sign-up or gated download [R]; an account | FL weekly CSV, TX open-data CSV, CA per-request Excel [R] | Geofabrik state extracts [R] |
| Coverage | All trades, nationwide. Measured in the two metro boxes: 1,904 trade rows; website field 90%, phone 99%, email field 28% [M]; own live site for 47% of sampled rows (licence files 26%) [M] | Already included inside Overture as a source (198 source entries in our trade rows) [M]; not accessible without an account [M] | Only licensed trades: FL construction file covers HVAC, plumbing, roofing and general contractors, not electrical [M]; TX HVAC (TDLR) and plumbing (TSBPE); no TX roofer file [R] | Not sampled; patchy for small trades [S] |
| Gives | Name, category, website, phone, sometimes email, address, brand, status, confidence | Similar | FL: licence, name, address, no phone [M]; TX TDLR open data: name, licence, county only [M]; TSBPE: name, licence, address, phone (possibly personal) [M] | Name, website, phone where mapped |
| Quality | Lead-gen or directory 18 of 83 URLs, dead 7, wrong or parked 6, national brands 5 [M]; 4–8% of rows repeat a phone, 8–15% share a domain [M] | — | Authoritative licence status; licence rows matched to Overture by exact name: 21–52% (a lower bound) [M] | Unknown |
| Role | **Discovery source** | Not used directly | **Confirm only**: an active licence fact, matched by licence number on the site or by phone (TSBPE) | **Backfill, later**: the sample's gap is site quality, not missing website fields (Overture has a website field 90% of the time [M]), so OSM is added only if a measured gap appears |

**Default chain (EN415, "free first, option of paid"):** Overture for discovery → a free pre-screen → the business's own site confirms the match → the state licence files confirm the licence → OSM as backfill (later, when measured useful) → **paid data (Apollo or similar) only when the owner turns it on**, usually after the run shows "Free sources are running low for this run". Google Places stays out as a source. Uploads are optional.

### What runs, every weekday

A **prospecting run** is a standing plan: trades, a **coverage plan** (an ordered list of areas: cities, counties or metros), a weekly target of finished leads (default: what the run's mailboxes can send, weekly send room ÷ 2.8 sends a lead [A]; about 36 in ramp week 3 and about 180 at full ramp), the minimum evidence tier, the sending setup, and the **paid-data setting** (off by default; below). While it is Running, the worker does this each weekday at 05:00 in the run's zone [A]:

1. **Pull.** Read the next Overture candidates from `private.place_records` for the run's trades and the current area of the coverage plan, skipping anything in the client's "seen" ledger. It pulls as many as the weekly target needs at the measured yield: candidates = shortfall ÷ `YIELD_FINISHED` (0.125 [M]). **When the current area is used up, the run moves to the next area in the plan by itself** and tells the owner; when fewer than 4 weeks of supply remain in the plan [A], the HQ shows "Add areas or trades to this run".
2. **Clean.** Drop: closed (`operating_status`); a non-null `brand` or a domain on the national-brand list (5 of 83 sampled URLs [M]); anything already a company or contact in the CRM, a current client, an audit opt-out, or blocked. A `confidence` filter is not used until R6a-0 measures what it removes (the sample did not filter on it).
3. **Dedupe** (the rule the sample showed works [M]): the registrable website domain first, then the phone's last 10 digits; keep every source reference; prefer the richest record. Free-mail domains are never a dedupe or block key (22% of emailing sites use one [M]).
4. **Free pre-screen** (does not count as an audit): the domain resolves, the home page answers HTTP 200, robots.txt allows our reader, the page is not a parked or domain-sale page, and the site does not fit the **lead-generation pattern** (keyword domain such as `plumbing--repair.com`, a generic or inconsistent business name, a broad list of cities, no licence number on the site, and no licence-file match). The pattern caught all 12 readable lead-gen sites in the sample, but also flags real sites (only 13 of 29 own Dallas sites show a licence number) [M], so a flagged site goes to "Check these" for a person (about 0.5 minute each [A]) instead of being dropped. In "Check these" the person chooses "Keep", "I checked the licence, keep" (which records a licence fact with source `person`: board, number, who and when; Screen decision 11) or "Skip" with a reason.
5. **Confirm the site belongs to the business:** the business's own site must show the record's phone or a licence number that matches a licence file [M rule]. A site that refuses our reader (403: 11 of 114 sampled URLs [M]) is not retried under another identity; the lead stays phone-only.
6. **Confirm the licence** (licensed trades only): a licence number on the site that matches the state file, or a TSBPE phone match, adds "Licensed: {type} {number}, active until {date}" (source: state record). **No match does not drop the candidate** (exact name matching found 21–52% and is a lower bound [M]); it only means no licence fact.
7. **Light site check** (contract v2, EN414): the automated checks only. Counts against `AUDIT_LIGHT_MONTHLY_CAP` (1,000).
8. **Find the address.** The reader opens the home page, up to five contact, about, booking or request pages, **and the privacy page**, because the "will not share" notices sit there (all 10 found were on sites whose privacy page we read; 10 of 28 privacy pages read carried one) [M]. It takes an address published in a `mailto:` link, a Cloudflare-protected address or visible text. Rules:
   - refused when the site has a no-transfer notice for email or personal information; an **SMS-only** consent notice (about phone numbers) does not refuse (lawyer packet item 9);
   - free-mail addresses are allowed; an address on a sister or parent company's domain is allowed, and the company record accepts that second domain (5 of 41 emailing sites publish only such an address [M]);
   - **a DNS MX check is mandatory** (2 of 42 sampled email domains had no MX [M]);
   - addresses that look like a person's (36 of 68 found were not a role word [M]) are personal data: stored only on the lead and deleted with it;
   - Overture's `emails` are hints only: of 28 sampled rows with one, only 7 showed the address on the business's own site [M].
   The step is automatic; the person sees where the address was found when approving.
9. **Qualify.** Tier and verdict (R6a). Fits needs: trade and area match, own site confirmed, address found, tier at or above the run's minimum.
10. **Draft.** Step 1 is written and checked (R6b) for each finished lead.
11. **Queue.** Only finished leads appear in "Ready to approve", each with its first email. Everything else is counted in "Didn't make it today" with the reason (no site, dead site, lead-gen, national brand, wrong site, refused our reader, no address, notice on site, no MX, chain, closed, opted out, below tier), so the yield is visible by source and area.
12. **Watch the yield gates** (EN415): if sendable leads fall below **8 per 100 candidates** (measured 12.5, interval 9–18 [M]), or **after the first 100 qualified leads fewer than 40% have a confirmed address** (measured 54%, interval 40–68% [M]), the run shows the owner "Free sources are running low for this run" with the options below. Nothing is bought until the owner turns paid data on.

**The website finder is cut from the automatic pipeline.** It verified a site for only 3 of 71 searches (4%), about $0.24 in search fees per verified site [M]. The free Overture match (by name or phone) replaces it. A person may still press "Find site" on one lead in a strength-4 run.

The person's whole job: open "Ready to approve", read each lead and its email, approve or skip; and clear "Check these" (flagged sites).

### Paid data (EN415: free first, option of paid)

- **Off by default, never automatic.** Free sources always run first. Paid data (Apollo, or a similar licensed provider the owner connects) is a per-run setting the owner turns on, in prospecting runs in Trifecta's own account only.
- **When the run suggests it:** when a yield gate trips (step 12), the run shows a notice: "Free sources are running low for this run. You can add areas or trades, or turn on paid data (about $X per lead, up to your monthly budget)." The notice also shows the forecast for each choice (below). The owner chooses; nothing changes until then.
- **What paid data does when on:** for qualified Overture leads that have a confirmed own site but no usable published address, and for new candidates when the coverage plan is exhausted, the provider's API looks up a verified business email (and the owner's first name) for that company's domain. Paid addresses still pass every check: the MX check, blocks, the notice rule (the business's own site must not carry a no-transfer notice), the structured writing and the person's approval.
- **The budget that stops, never overruns:** the owner sets a **monthly paid-data budget per run** (no default: the owner must type an amount to turn paid data on) and the account has a **monthly paid-data cap** across runs. Each paid lookup is priced before it runs, keyed (run, company, kind) so a retry never pays twice, and refused when it would cross either limit; the run then shows "Paid data budget reached for this month; free sources continue". Spend is measured from the provider's own usage figures where the API gives them, otherwise counted per lookup at the price the owner entered, labelled "entered".
- **The risk fence:** Google's guidelines say "Don't purchase email addresses from other companies" [R]. So: purchased addresses send only from the separate outreach tenant and domains (never Trifecta's main mail); each lead and message records `address_source = paid`; the pilot gates and bounce rules apply per source, so a paid source that bounces more than 10 of 200 is stopped by itself; Apollo's terms allow contacting people "in a manner that relates to such person's profession, business, or employment" and bar resale and LinkedIn automation [R], so paid data is never exported, resold or used with LinkedIn; an owner can turn paid data off at any time, and leads already bought stay (Apollo lets us keep incorporated contacts after termination [R]).
- **What the owner sees** (on screen it is called "Paid contact data"; the provider's name appears only in Settings → Data sources, Screen decision 14): the notice above; on the run, "Paid contact data: on, $Y of $Z used this month" or "off"; in Results, every number split into free and paid, with the cost per paid lead and per booked call from paid leads. The New run preview never runs a paid lookup; it shows the paid cost as an estimate (Screen decision 5).

### The import runner

- **Monthly:** Overture Places for the coverage plans' areas and trade categories, into `private.place_records` (platform-wide; the two sampled metro boxes held 1,904 trade rows [M]). **Weekly:** the Florida DBPR construction and electrical CSVs and the Texas TSBPE CSV into `private.licence_records`; the Texas TDLR open-data rows (names, licence numbers, counties only [M]) by its API with its 1-second crawl delay [M]. TDLR's full-field CSV may not be fetched by the engine (robots.txt [M]); a person may download and upload it. **California is deferred (EN428, C19):** the pilot is Florida-only, so no CSLB import and no Excel dependency until a California run is planned (carried). **Later:** OSM from Geofabrik extracts, only if a measured gap appears.
- **Where it runs:** the sample extracted both metro boxes from Overture's public S3 with DuckDB and httpfs, no account, in 8.5 s [M], so a per-area import fits a web function's time limit with a wide margin. **Verify first (task R6a-0):** the spike measures the query **locally** with `@duckdb/node-api` installed `--no-save` (EN428, C20); a Vercel deploy to test the native module happens only with Renan's yes, and until then "loads on Vercel" is recorded as unverified. Taking the dependency needs a ruling; if the native module does not deploy, a monthly GitHub Actions schedule runs the same script (Renan adds one repository secret; Q8). Each import is resumable per (area, trade) chunk.
- **Category ids** [M]: `taxonomy.primary` `hvac_service` and `plumbing` work; the other trades' ids are looked up in R6a-0.
- **Attribution and licences:** a "Data sources" page in Settings lists Overture's per-source lines and licences, Foursquare's NOTICE, "© OpenStreetMap contributors", and the state agencies. OSM-derived facts show the OSM line wherever they appear. Place data never leaves Trifecta's own account and is never exported, so no share-alike or CDLA sharing duty arises [R]; if prospecting is ever sold to agencies, that decision reopens this.

## Feasibility (measured)

From `r6-feasibility-sample.md` (2026-10-25): 200 candidates (100 from licence files, 100 from Overture), Tampa FL and Dallas TX, HVAC and plumbing. Totals are the estimate; per-cell rows (25 each) are direction only.

| Variable | Meaning | Revision 3 default [A] | Measured [M] (95% interval) |
|---|---|---|---|
| `P_SITE` | Candidates with an own live website | 0.55 | **0.37** (0.30–0.43); Overture 0.47, licence files 0.26 |
| `P_VERIFIED` | Site shows the record's licence number or phone | — | 0.19 (0.14–0.25) |
| `P_READABLE` | Own site our reader could read | — | 63 of 200 = 0.315 |
| `P_EMAIL` | Readable own sites that publish an email address | 0.45 | **0.65** (0.53–0.76) |
| `P_FREEMAIL` | Free-mail among sites with an address | 0.30 | **0.22** (0.12–0.37) |
| `P_NOTICE` | Readable sites with a no-transfer notice | 0.02 | **0.16** (0.09–0.27); 36% of privacy pages read |
| `P_GAP3` | No online booking (strength 3 as defined) | 0.50 | **0.73** (0.61–0.82) |
| `P_ONLY_PHONE` | No online booking and no web form | — | **0.17** (0.10–0.29) |
| `YIELD_FINISHED` | Sendable at the default bar (own site, address, no notice, no online booking) | 0.15 | **0.125** (0.09–0.18) of candidates; 0.40 of readable own sites |
| `P_ADDR_OF_QUALIFIED` | Qualified leads (readable own site, no online booking) with a usable address | — | **0.54** (0.40–0.68) |
| `P_NO_MX` | Email domains with no MX | 0.03 | 2 of 42 domains; 1 of 41 emailing sites (2%, 0–13%) |
| `P_REFUSED` | Sites refusing our reader (403) or robots | — | 11 and 3 of 114 URLs |
| Overture URL quality | Lead-gen, dead, wrong, national of 83 URLs | — | 18, 7, 6, 5 |
| Website finder | Verified sites per search | — | **3 of 71 (4%)**; about $0.24 a verified site in search fees |
| Machine time per site read | | — | mean 3.3 s, max 29 s |
| `PERSON_MIN_PER_SENDABLE` | Person minutes per sendable lead (address check and site triage) | — | about 2 [A from M ratios: 1.6 address checks and 1.2 screenings per sendable lead] |
| `TEST_CALL_MIN` | Minutes per test call including the log | 3 | **5** [A, audit spec §5.5; not timed] |
| `REVIEWS_CHECK_MIN` | Minutes per reviews check | 2 | **3–5** [A, audit spec; not timed] |
| `MIN_CONFIDENCE` | Overture confidence cut-off | 0.6 | Not measured; not used until R6a-0 measures it |
| Licence coverage | Which file covers which trade | — | FL construction file: HVAC, plumbing, roofing, general (no electrical); TX HVAC: TDLR (open data has no phone or address); TX plumbing: TSBPE (has phone) |
| Supply | Sendable leads, once, per area | — | Tampa city, two trades: about 900 candidates, about 110 sendable; Dallas city and county: about 1,900 candidates, about 90–270 sendable; **two cities × two trades ≈ 200–380 sendable leads in total, once** |

**Values set from the sample:**
- `AUDIT_LIGHT_MONTHLY_CAP` = **1,000**, with the free pre-screen first: 2.5 light audits per sendable lead with the pre-screen against 4.6 without [M], so 1,000 supports about **400 sendable leads a month** (about 1,100 sends, about 50 a working day). Raise it to 2,000 only at full ramp. Formula: cap ≈ 2.5 × planned new leads a month.
- **Yield gates** (EN415): fewer than 8 sendable per 100 candidates (the low edge of 9–18), or, after 100 qualified leads, fewer than 40% with a confirmed address (the low edge of 40–68%): the run shows "Free sources are running low for this run" (owner's choice; nothing automatic).
- **Bounces:** a 3% hard-bounce baseline [A] for addresses published on live own sites after the mandatory MX check; slow down at 4 of the last 50 sends, pause at 6 of the last 50 (chance firing at a 3% baseline: 7% and 0.4% of windows, against 44% and 19% for revision 3's rules [M calculation]); recalibrated to the observed rate after 200 sends per domain; more than 10 of 200 bouncing stops that address source.
- **Throughput per tier and the person-time budget** below.

**What the sample changed in the design:** Overture is the discovery source and licence files only confirm (FL has no phone; TDLR's open data has no phone or address; TSBPE is the best licence source with the personal-record caveat); a free pre-screen removes lead-gen, dead, wrong and national-brand sites before any audit; the website finder is cut from the automatic pipeline (4% verified); the reader opens the privacy page; the MX check is mandatory; free-mail and sister-domain addresses are allowed; personal-looking addresses are stored only on the lead.

## Forecast and pilot gates

### Supply is the limit, so the run moves through areas

The measured supply is **about 200–380 sendable leads in total for two cities and two trades, once** [M], not a monthly figure. A lead that finishes its sequence is not emailed again for 12 months [A]. So sustained sending means the coverage plan keeps adding areas and trades. Units used below:
- a **city-trade** (one city, one trade) ≈ 50–95 sendable leads, base 70 [M-derived: 200–380 ÷ 4];
- a **metro-trade** (a metro such as Hillsborough plus Pinellas plus Pasco, one trade) ≈ 3 city-trades [A] ≈ 150–285 sendable, base 210.

Caps that agree: 25 a day per mailbox × 2 mailboxes = 50 per domain; 2 domains = 100 a day [A]; 22 sending days a month [A]; 2.8 sends per lead [A].

### Forecast, free sources only (EN415's default)

| | Ramp week 3 (20 sends a day) | Pilot pace (50 a day, the 1,000-audit cap) | Full ramp (100 a day) |
|---|---|---|---|
| Sends a month | 440 | 1,100 | 2,200 |
| New sendable leads a month | 157 | 393 | 786 |
| Candidates needed (÷ 0.125 [M]; range ÷ 0.18 to ÷ 0.09) | 1,256 (872–1,744) | 3,144 (2,183–4,367) | 6,288 (4,367–8,733) |
| Light audits needed (2.5 a sendable lead with the pre-screen [M]) | 393 | 983 (fits the 1,000 cap) | 1,965 (cap raised to 2,000) |
| City-trades used a month (÷ 70; range ÷ 95 to ÷ 50) | 2.2 (1.7–3.1) | 5.6 (4.1–7.9) | 11.2 (8.3–15.7) |
| Metro-trades used a month (÷ 210; range ÷ 285 to ÷ 150) | 0.7 | 1.9 (1.4–2.6) | 3.7 (2.8–5.2) |
| Booked calls a month (low / base / high) [A rates below] | 0.4 / 1.3 / 3.8 | 0.9 / 3.1 / 9.4 | 1.9 / 6.3 / 18.9 |
| Running cost a month (cost table) | about $46 | about $54 | about $68 |
| Cost per sendable lead (excluding person time) | about $0.29 | about $0.14 | about $0.09 |
| Cost per booked call, base, money only (with person time: "Cost per booked call, two figures") | about $35 | about $17 | about $11 |

Reply rates (not measurable without sending) [A]: replies 2% / 4% / 8% of leads; positive 30% / 40% / 50% of replies; booked 40% / 50% / 60% of positive; so 0.24 / 0.8 / 2.4 booked calls per 100 leads, about **1.7 booked calls per metro-trade** at base. Gate 2 replaces these with measured rates.

**How much coverage free sources need:** to sustain N sends a month, the plan needs N ÷ 2.8 ÷ 210 metro-trades a month: about **2 a month at pilot pace** (for example one metro with HVAC and plumbing) and **about 4 a month at full ramp** (for example one metro with four trades, or two metros with two). A year at full ramp uses about 45 metro-trades, for example 9 metros × 5 trades [A]. Overture covers every US metro and trade, so supply exists; the cost is that the plan must keep growing, and the owner sees "N weeks of supply left" on the run.

### Forecast, free plus paid data (only after the owner turns it on)

What paid data adds, at the measured rates: of 200 candidates, 46 were qualified (readable own site, no online booking) and 25 of those had a usable published address [M]; the other 21 (10.5% of candidates) are the leads paid data could complete. The share a provider finds a verified business email for is unknown for small trades [A: 50%, measured on the run's first 100 paid lookups and shown to the owner].

| | Free only | Free plus paid (on) |
|---|---|---|
| Sendable per 100 candidates | 12.5 [M] | about 17.8 (12.5 + 10.5 × 0.5 [A]) |
| Sendable per metro-trade, base | 210 | about 300 |
| Metro-trades used a month at full ramp | 3.7 | about 2.6 |
| Paid lookups a month at full ramp (786 leads, about 30% of them paid) | 0 | about 464 lookups for about 232 paid leads |
| Paid-data cost a month | $0 | a seat about $49–$99 [S] plus lookups about $0.02–$0.10 each [S] = about $58–$145 |
| Cost per paid lead (seat included) | — | about $0.25–$0.63 [S/A]; trygtm's comparable price is about $0.09 a found and checked contact [R] |
| Running cost a month at full ramp | about $68 | about $126–$213 |
| Booked calls a month at full ramp (base) | 6.3 | 6.3 |
| Cost per booked call (base) | about $11 | about $20–$34 |

**Said plainly:** under our caps (100 sends a day), paid data does **not** raise booked calls; the caps bind first. What it buys is time and reach: each area lasts about 40% longer, a run whose areas are exhausted can keep going, and owners' named addresses may reply better (unknown [A]). trygtm's volume (about 3,000 new leads a month on its Solo plan [R]) would need about 8,400 sends a month, about 380 a day or roughly 16 mailboxes on 8 domains at our caps [A]: mass sending by any reading, which this design does not allow.

**Levers if Renan wants more booked calls:** a third domain (about +50 sends a day, about +3 booked calls a month at base, about +$28 a month for two seats, the domain and the writing, plus about 2 more metro-trades a month of coverage), strength-4 leads (higher reply rate expected, about 20 person-minutes each), and win-back for clients (warm, no domains).

### Ramp and time to the first booked call

| Week after the outreach tenant's DNS passes | Sends a day (account) | Note |
|---|---|---|
| 1–2 | 0 outreach | Warm-up: real mail only (R6c) |
| 3 | 20 | 5 a mailbox; gate 1 counts from here |
| 4 | 40 | |
| 5 | 60 | |
| 6 | 80 | |
| 7 on | 100 | Full |

At base rates one positive reply comes about every 63 leads (4% × 40%), or about 175 sends; that is week 4 or 5, so the first booked call is about **5 weeks** after DNS passes [A]. The ramp's first four weeks need about 320 sendable leads: one metro-trade plus part of a second, which the free sources supply [M-derived]. Under Q3: "by hand" and "automatic" follow the same ramp (by hand only changes who presses Send), so both give about 5 weeks; "Phone first" can book in week 1, but rests on lawyer packet item 7.

### Pilot gates (per domain; the system enforces them)

| Gate | When | Continue only if | Otherwise |
|---|---|---|---|
| 1 (deliverability only, Ruling EN417) | After the first 200 outreach sends | hard bounces ≤ 10 of 200 per address source; 0 spam or abuse replies; Google's spam rate below 0.10% if shown [R]; no Gmail or Microsoft seed in Spam. **Replies are not judged here** | The ramp holds; the failing cause acts (bounces: that address source stops and its addresses are re-checked; spam signals: content and authentication review and a new seed test). A second failure stops prospecting email on the domain (Phone first) and Renan decides within 14 days [A] whether to retire it |
| 2 (replies, Rulings EN417 and EN420) | Judged on the **gate cohort**: the leads that received any of the first 1,000 outreach sends (about 357). It is judged only when **every cohort lead has finished its sequence (or replied, or stopped) plus a reply window of 10 business days** [A]: about 17 business days after the last cohort lead's first email. Sending goes on meanwhile; Sending today shows "Gate 2: 1,000 sends done; 287 of 357 leads ready to judge; 70 still in their sequence or reply window; judged on Jan 14" | **at least 2 positive replies and at least 1 booked call** from the cohort | The run holds at its cap and the owner chooses: change the hook or offer (no person time) and run another 1,000 sends; strength 4 for the next 200 sends (about 24 person-hours, below); or stop email on the domain |
| Hook test | Inside gates 1 and 2 | Leads alternate the "only a phone" hook (no booking and no form, 17% of readable sites [M]) and the plain "no online booking" hook (73% [M]), and strength 4 where it exists; results by hook | The weaker hook is dropped from the default after 200 sends each [A] |
| Yield gates (EN415) | Daily, per run | ≥ 8 sendable per 100 candidates; after 100 qualified leads, ≥ 40% with a confirmed address [M thresholds] | The notice "Free sources are running low for this run": add areas or trades, or turn on paid data with a budget; nothing automatic |

**Why these thresholds (Ruling EN417; Poisson, at the spec's base rates).** Base: positive replies are 1.6% of leads (4% × 40%) and half of them book [A]. 1,000 sends reach about 357 leads (2.8 sends a lead), so about 5.7 positive replies and 2.9 booked calls are expected.

| Rule | Expected at base | A domain at base passes | A domain at the low rates passes (0.6% positive, 40% booking) |
|---|---|---|---|
| Revision 4's gate 1 replies rule: ≥ 2 positive in the first 200 sends (about 70–130 leads) | 1.1–2.1 positive | **30–62%** (it would fail a working domain about half the time) | — |
| Revision 4's gate 2: ≥ 1% positive (4 of 357) and ≥ 2 booked | 5.7 and 2.9 | about 71% | — |
| **Gate 2 now: ≥ 2 positive and ≥ 1 booked in 1,000 sends** | 5.7 and 2.9 | **about 93%** | about 47% |
| Gate 1 bounces: more than 10 of 200 at a 3% baseline | 6 bounces | about 96% (fires by chance about 4% of the time) | — |

The method: positives N ~ Poisson(5.7); each books with p = 0.5; P(pass) = Σ_{n≥2} P(N = n)(1 − 0.5ⁿ) ≈ 0.93 (the critic recomputed 0.933). **Why the gate waits for the cohort to mature (Ruling EN420):** the 93% assumes every cohort lead has had time to reply and book. Judged at the moment of the 1,000th send, leads contacted in the last week or two have not finished their sequence and bookings lag replies; with 75–85% of the cohort matured a base-rate domain would pass only about **85–89%** of the time, and with booking also lagging about **80%** (critique 3's computation). Waiting for the cohort plus 10 business days restores the 93%. **Honest limit:** at 1,000 sends no rule can separate a base-rate domain from one at a third of base with high power (both pass about half the time or more at the lower rates); gate 2 catches a domain that is clearly not working, and Results keeps measuring the rest. The thresholds are reset from the observed rates after the pilot.

### Person time (base; flagged-site screening from the sample's ratios)

| Work | Pilot pace (18 new leads a day) | Full ramp (36 new leads a day) |
|---|---|---|
| Approve leads, first emails and follow-ups (50 or 100 messages a day) at 20 s each [A] | 17 min | 33 min |
| "Check these": flagged sites, about 1.2 per sendable lead at 0.5 min [A from M ratio] | 11 min | 22 min |
| Replies: about 0.7 or 1.4 a day at 5 min, incl. the answer [A] | 4 min | 7 min |
| Seed tests and the weekly "Google's spam rate" entry | 3 min | 3 min |
| Optional test calls (0 by default; about 20 min per strength-4 lead [A]) | 0 | 0 |
| **Total, normal running** | **about 35 min a day** | **about 65 min a day** |
| **If gate 2 fails and the owner picks strength 4 for 200 sends** (Ruling EN417): about 71 leads × 20 min [A] | **about 24 person-hours once**, for example 2 hours a day for 12 working days, during which sending slows to about 17 a day | same |

Addresses are confirmed by the reader, not a person (the sample's second reading agreed on 6 of 6 addresses [M]); the person sees where each address was found when approving.

### Cost per booked call, two figures (Ruling EN417)

Settings → Sending holds **"Person time is worth $__ an hour"**, default **$25 an hour [A]**, which the owner can change. Results and the forecast always show both figures:

| Base | Pilot pace | Full ramp | Full ramp, paid data on |
|---|---|---|---|
| Money a month | about $54 | about $68 | about $126–$213 |
| Person hours a month (35 or 65 min × 22 days) | about 12.8 | about 23.8 | about 23.8 |
| Booked calls a month | about 3.1 | about 6.3 | about 6.3 |
| **Cost per booked call, money only** | **about $17** | **about $11** | **about $20–$34** |
| **Cost per booked call, money plus person time at $25 an hour** | **about $121** | **about $105** | **about $115–$129** |

Person time is most of the cost; the strength-4 fallback, if chosen, adds about 24 hours (about $600 at $25 an hour) once.

## Phases, order and owners

| Phase | What | Before Renan's accounts it is useful as |
|---|---|---|
| **R6a** | Find + Qualify: the import runner, the daily finding pipeline, licence confirmation, website confirmation, light checks (contract v2), tiers, dialer test calls with callback detection, phone rules, Ready to approve | A daily list of finished, explained leads (with call tasks) from free data |
| **R6b** | Write + Review: fact sheet, phrase library with offer phrases, structured output, renderer, canonical hash, code check, two-pass model check, structured editor, voice, templates, LinkedIn tasks | Approved first emails waiting for a sending mailbox |
| **R6c** | Send: the outreach tenant's mailboxes through one Internal app, the gate's outreach purpose, caps, blocks (address, domain, phone), footer, unsubscribe, deliverability plan, pilot gates | — (needs the outreach tenant) |
| **R6d** | Replies + Book + Proposal: reply reading, labels, drafted answers, the "yes" flow, deals, booking links, full audit on a positive reply, proposal; Resend inbound for client win-back | Replies marked by hand get labels and drafted answers |
| **R6e** | Results and costs: funnel by source and tier, cost per booked call, budgets, grading, HQ, Health | Shows the finding yield from day one |
| **Win-back** (inside R6a–R6d) | Segment fields, consented-only audience, sends from the client's provider | Fully useful with no new accounts |

**Tasks, sizes and lanes** (S = days, M = about a week, L = two weeks or more):

| Task | Size | Lane | Needs |
|---|---|---|---|
| R6a-0 Verify first: the DuckDB spike, Overture category ids, trade coverage per state, Overture counts | S | 2 | — |
| R6a-1 Data: runs, leads, facts, signals, seen ledger, `place_records`, `licence_records`, blocks (email, domain, phone), RLS | M | 2 | R6a-0 |
| R6a-2 Import runner: Overture with the free pre-screen, Florida, TSBPE, TDLR open data, California upload (OSM later) | L | 2 | R6a-1 |
| R6a-3 Audit contract v2 and light mode (Ruling EN414, below) | M | 2 | R6a-1 |
| R6a-4 Daily pipeline: pull, clean, dedupe, licence match, website, address, qualify, queue; win-back segment fields | L | 2 | R6a-2, R6a-3 |
| R6a-5 Dialer: `call_start` test flag (recording off, no voicemail), callback watch, phone blocks in `call_start`, registry check | S | 1 | R6a-1 |
| R6a-6 Screens: Prospecting home, New run, Ready to approve, Lead drawer with Google match, Didn't make it | M | 2 | R6a-4, mocks |
| R6b-1 Fact sheet, phrase library, schema, renderer, canonical hash, code check, `outreach_checks`, code-layer fixtures | M | 2 | R6a-1 |
| R6b-2 `ai_draft` outreach mode (structured tool output) in the engine | S | 1 | R6b-1 |
| R6b-3 Model check (sentence and whole-email passes) and the eval script | S | 2 | R6b-1 |
| R6b-4 Structured editor, To review, voice, templates, LinkedIn tasks | M | 2 | R6b-1, R6b-2, R6b-3, mocks |
| R6c-1 `messages.purpose` outreach, `check_id`, `mailbox_id`, the `message_begin` rule | S | 1 | R6b-1 |
| R6c-2 Outreach mailboxes through the Internal app (send and read), per-mailbox Vault, the email step sends from the lead's mailbox | M | 1 | R6c-1 |
| R6c-3 `send_gate` outreach branch, caps and lock, blocks, footer, unsubscribe route, by-hand Send | M | 1 | R6c-1, R6a-1 |
| R6c-4 Deliverability: health, warm-up and ramp, seed tests, self-pause, Postmaster entry, pilot gates, Today's sends | M | 1 | R6c-2, R6c-3 |
| R6d-1 Reply reading (Gmail history), bounce and stop parsing, labels, Replies board, the "yes" flow | M | 1 | R6c-2 |
| R6d-2 Deal, booking link, full audit on a positive reply, Start proposal | S | 1 | R6d-1 |
| R6d-3 Resend inbound for client win-back | M | 1 | R6c-1 |
| R6e-1 Results, costs, budgets, grading, HQ, Health | M | either | R6c-4, R6d-1 |

```
R6a-0 → R6a-1 ─┬→ R6a-2 ─┐
               ├→ R6a-3 ─┴→ R6a-4 → R6a-6
               ├→ R6a-5 (lane 1)
               └→ R6b-1 ─┬→ R6b-2 (lane 1) ─┐
                         ├→ R6b-3 ──────────┴→ R6b-4
                         └→ R6c-1 (lane 1) ─┬→ R6c-2 ─┬→ R6c-4 ─┐
                                            ├→ R6c-3 ─┘         ├→ R6e-1
                                            └→ R6d-3   R6c-2 → R6d-1 → R6d-2
```

**One owner per shared function:** lane 1 owns `send_gate`, `message_begin`, the `messages` table, `call_start`, and the engine's `step.ts` (email step and `ai_draft`); lane 2 owns every `business_audit_*` function and the contract, and creates the `outbound_*` tables; lane 1 adds its sending columns to them in its own migrations. No task edits a function another lane owns.

## R6a — Find + Qualify

### Run kinds
- **Prospecting** runs only in an own account (the BA001 rule). Refused elsewhere with `OB001`.
- **Win-back** runs in any client with the campaigns module; AI drafts need an AI tier and count against `ai_messages`.

### Sources (the seam)
Each source is a TS adapter with one shape (`{business name, city, county, phone, website?, email?, licence?, source, source ref, terms tag}` plus cost). In safety order: the client's CRM (win-back), owner uploads (each upload states where the list came from; "bought or guessed addresses" cannot be chosen), Overture (discovery), state licence records (confirm only), OpenStreetMap (later), paid data (Apollo or similar; off until the owner turns it on, EN415). Google Places is not a source.

**Licence records import** keeps: licence type and number, business name, business address, county, business phone, expiry, owner first name. **Never imported:** owner telephone, mailing address, full owner name.

**Google Places: match and display only.** A person may match a lead to its Google place (the audit's place step) and see rating, review count and hours live with attribution; only `place_id` is kept [R]. Never used to find businesses, never saved, never in a fact, a draft or an email [R].

### Evidence tiers

| Strength | Tier | Evidence | Person | Throughput |
|---|---|---|---|---|
| 5 | Asked | The prospect replied or asked | — | — |
| 4 | Called (optional) | A one-click test call through the R4b dialer: `call_not_answered`, `after_hours_not_answered`; `no_callback` found by the system | Yes | About 60 ÷ `TEST_CALL_MIN` (5 [A]) = 12 calls an hour; two calls per lead tested (in hours and after hours) and a 50% miss rate [A] give about 20 person-minutes per strength-4 lead, about 3 an hour |
| 4 | Reviews seen (optional, off by default) | A person reads the public Google listing and logs replies among the 10 newest (the audit's reviews task); the API has no reply field [R] | Yes | About 60 ÷ `REVIEWS_CHECK_MIN` (3–5 [A]) = 12–20 checks an hour; about 6–10 strength-4 leads an hour at a 50% rate [A] |
| 3 | No way in after hours | Automatic: `no_online_booking` with `no_web_form` or `no_chat_or_text`: the site offers only a phone | No | Set by `YIELD_FINISHED` and the light-check cap |
| 3 | No online booking | Automatic: `no_online_booking` | No | Same |
| 2 | Site weakness | Automatic: `speed_poor_field` (Google's "poor" band for real visitors), `no_mobile_viewport`, `not_indexable`, `no_https`, `certificate_problem` | No | Same |
| 1 | Fits | Verdict only | No | — |

- Default `min_strength` is 3 [A]; the hook test (pilot gates) compares 3 with 4.
- **Honest weight of each tier:** a site gap is a fact the owner can check in a minute, not proof of lost customers; many trades book by phone on purpose (audit §5.4), which is why tier 3 prefers "only a phone, no form or chat" and why the gates measure it. A test call is one event, never a rate.
- **Test calls through the dialer:** "Test call" calls `call_start` with a test flag (recording forced off, no voicemail drop, the business's published main line only, calling hours 8 a.m. to 9 p.m. local [R]). The outcome writes `business_audit_tests` through `business_audit_test_log` with the call as evidence. **Callbacks are detected:** an inbound call from the lead's main line to our number within 48 clock hours [A] (nights and weekends count, so the sentence is literally true; Screen decision 9) marks "called back"; none marks `no_callback`. **The `no_callback` sentence says exactly what was measured:** "We called your main line on {day} at {time} and it rang out. No call came back from that line to our number within 48 hours." A call back from the owner's cell would not show, so the sentence never says "you never called back".
- **The test-call script is true for the trades:** "Hi, this is {first name} from {Trifecta}. I'm checking how quickly local {trade} businesses answer. Do you take new customers in {city}?" It does not pretend to be a homeowner. (Lawyer packet item 6.)
- **Stale proof:** findings older than 30 days are re-checked before any draft quotes them. Quiet leads cool down after 14 days [A].
- **Win-back strength:** the client's own facts count as 4.
- **Phone-only leads:** a task for a person to call the published main line, under the phone rules below.

### Phone rules (for test calls, phone-only tasks and Phone first)
- A new block kind **`phone`** (hash of the E.164 number), client scope, never deleted (federal law asks 5 years [R]; Florida 501.059(5) covers businesses with no end date [R]).
- A new call outcome **"Do not call"**: writes the phone block and ends every task for that business. `call_start` refuses a blocked number (`OB013`).
- **National registry:** sales calls (Phone first, phone-only tasks) are checked against the national registry for the target area codes, using Renan's SAN; the first five area codes cost nothing [R]; the copy is refreshed at least every 31 days [R]; a registered number is skipped for sales calls (it may still be emailed). Until the SAN exists, Phone first stays off and phone-only leads wait.
- **Test calls** are not sales calls (a genuine question, no offer) and are not scrubbed; this reading is lawyer packet item 6.
- Calling hours 8 a.m. to 9 p.m. in the lead's zone [R]; the dialer's existing quiet-hours and closed-day checks apply.
- **Texas (Ruling EN416):** chapter 302 requires a registration certificate for telephone solicitations "to a purchaser located in this state", has no general business-to-business exemption, and includes "a telephone call a purchaser makes in response to a solicitation sent by mail or made by any other means" [R]. Whether email itself is outside the chapter is a counsel question. So:
  - **Texas is an account setting, off by default.** While it is off, a prospecting run refuses any Texas area (`OB017`, in words: "Texas is off: prospecting in Texas needs Trifecta's Texas registration or counsel's written confirmation first"), the daily pipeline skips Texas candidates, `call_start` refuses sales calls to Texas numbers (`OB016`), and Texas test calls are not offered.
  - It turns on only when an owner records Trifecta's registration certificate (the $200 fee and the $10,000 security [R], Renan-first item 12) or counsel's written confirmation, with the document attached.
  - **This never blocks the build:** every Texas path is built and tested with the setting on in tests; in production it stays off.
  - Win-back (a client emailing its own customers) is not a prospecting run and is not affected.
- **Florida (Ruling EN419):** the Florida Telemarketing Act (ch. 501 Part IV) licenses "commercial telephone sellers" of "consumer goods or services", a term that includes property "solicited for the purpose of providing a profit or investment opportunity", and its solicitation definition includes a written communication "followed by a call to the person by a salesperson" [R]. Our reading is that a CRM service sold to businesses is probably outside it; the profit-or-investment limb and the email-then-call structure are counsel questions (packet item 7). So:
  - **The Florida email pilot proceeds.** Outreach emails ask for a reply, never a phone call (a phone number in the footer alone does not "invite a response by telephone" [R]).
  - **Calls the prospect books through our one-time link proceed, as video meetings (Ruling EN425).** Until counsel answers question (f) on 501.603(1)(c) ("followed by a call to the person by a salesperson"), a booked discovery call is a **video meeting**: the run's calendar has location "video", and the confirmation reads "Join the video meeting: {link}, or call us at {Trifecta's number}". **Trifecta does not dial the prospect at the booked time**: that sits behind the Florida calls setting (`OB019`, off). Until R5c's automatic meeting links exist, each sender's calendar holds a fixed meeting link in its location text. **What it costs:** some prospects prefer to be called and will not join a video meeting or call in; some booked calls may not happen (not measured [A]). Results counts "booked, did not join" so the cost shows.
  - **No funding, credit, income, profit or investment framing, ever.** The Rules check refuses these words and phrases in any outreach draft, answer, subject or slot value (folded, whole word, any case): funding, fund, funds, loan, loans, lending, lender, credit, financing, finance, income, profit, profits, profitable, invest, investment, investing, investor, ROI, "return on investment", earn, earnings, revenue, "make money", "business opportunity", "passive income", wealth (`OB_WORDS_FL`, code-owned; a fixture per word). This also keeps Trifecta's own funding pack out of prospecting. **`OB_WORDS_FL` never needs an exception (Ruling EN424)**, because every slot value is checked against it where it is created, not only in the email:
    - `company_name`: the company-facts loader refuses a value containing a listed word (test: "Trifecta Credit Solutions" and "Trifecta Funding" refused, "Trifecta" accepted);
    - the sender's first name: checked when the mailbox is connected (a person may give a preferred first name);
    - areas: each area name in a coverage plan is checked when the run is saved; a refused area name is never used in `intro_local` (the county name is offered instead);
    - trades: the code-owned trade words are checked by a unit test;
    - the prospect's business name and website domain (split on punctuation): a lead whose name or domain contains a listed word is not emailed ("Didn't make it: its name uses a word outreach never uses"; expected to be rare [A]);
    - the footer is checked too, so it can never carry a listed word.
  - **Trifecta-dialled sales calls into Florida wait for counsel's written answer:** a Florida setting (`florida_sales_calls`, renamed by EN428, C1), off by default (the same pattern as Texas). While it is off, `call_start` refuses **every** Trifecta-dialled sales call to a Florida prospect, booked or not (`OB019`, "Sales calls into Florida wait for counsel's written answer"), as EN425 requires for booked calls; prospects may still call us, and Phone first cannot be chosen for Florida areas. Test calls (a genuine question, no offer) are not sales calls (packet item 6). It turns on when an owner records counsel's letter or Trifecta's Florida licence ($1,500 and $50,000 security [R], optional Renan-first item 13).
- A written do-not-call policy for staff is a Renan-first item (federal (d)(1) [R]).

### Win-back audiences
A segment filter with four derived fields in `contacts_in_segment`: `last_visit_at`, `last_won_at`, `open_deal_age_days`, `last_inbound_at`. Presets [A]: "No visit in 18 months", "Open estimate older than 30 days with no reply", "Lost more than 90 days ago", "No reply in 90 days". The preview splits the count: "312 match. 87 can be emailed. 225 have no email permission (call list)."

### Retention and clean-up
- Candidates that never become finished leads, and leads a person skips (with one of the six skip reasons, Screen decision 13): their `place_records` row stays (platform data); the client's "seen" ledger keeps a hash for 12 months [A] so they are not re-checked or offered again every day.
- Addresses that look like a person's (36 of 68 found in the sample [M]) are personal data: kept only on the lead and deleted with it.
- Leads never contacted are deleted after 90 days [A] with their facts and signals. **A company and light audit the finder created for that lead are deleted with it** unless anything else now points at the company (a contact, a deal, a full audit, an activity). The lead row records `company_created_by_finder`.
- Imported licence records are replaced weekly; Overture and OSM rows at each monthly import.
- Blocks are never deleted.

## Ruling EN414 (ruled 2026-10-25, as proposed in R6-1): light audits reach the automatic tiers (contract v2)

**Problem.** The contract returns findings only from reviewed audits (`status = 'done'`), so a light audit with no person never reaches the tiers.

**Ruled** (exactly as proposed):
1. `business_audits.mode` (`full` default, `light`). A light audit runs only the automated checks and creates no person tasks.
2. A finished light audit ends in a new status **`auto_done`**, never `done`. Audit rule 1 ("a person reviews every lack before the report exists") is untouched: a light audit has no report, no review and no freeze, and cannot be printed.
3. Findings carry `origin` (`automatic` | `person`). Light audits produce only `automatic` findings.
4. **Contract v2:** `business_audit_findings_for_company(client, company, p_version int default 1)`. Version 1 is unchanged (reviewed audits only), so the proposal feed and the report keep reading only reviewed findings. Version 2 adds `mode`, `origin` and `status`, and also returns open findings of the newest `auto_done` light audit when no reviewed audit is newer.
5. **R6 reads v2 with one rule:** automatic tiers (2 and 3) accept automatic findings from either mode; person tiers (4) accept only person findings (test logs, reviews observations), never a light audit.
6. Light audits count against `AUDIT_LIGHT_MONTHLY_CAP` (1,000 [M-set]; the free pre-screen does not count), not the 200 full audits; BA002 (opt-out) and BA004 (one running audit per company) apply.
7. **When a full audit runs:** only on a positive reply (to prepare the call and the proposal), or when a person presses "Run full check". Never on Shortlist and never automatically for a cold lead.
8. Clean-up: a light audit is deleted with its lead and its finder-created company (above).

**Cost of the ruling:** the audit gains a mode, a status and a contract version; v1 callers see no change. **Alternative rejected:** writing check results straight into lead facts would bypass the evidence rules (BA005) that make findings trustworthy.

## Tenancy decision (ADR-style): a separate outreach Workspace

| | Secondary domains in Trifecta's main Workspace | **A separate outreach Workspace (chosen)** |
|---|---|---|
| If Google acts on the account under its AUP | Could reach Trifecta's main mail and its client mail | Reaches only the outreach tenant |
| Internal-app exemption | Works (same organization) [R] | Works: the outreach tenant owns its own Cloud project and Internal app [R] |
| Cost | Seats only | 4 seats × $7.00 = $28 a month [R] |
| New-tenant limits | — | Trial accounts: 500 external a day; full limits after $100 paid, up to 75 days [R]; our cap is 25 a day per mailbox, so neither binds |
| Extra work | None | A second admin login; mailboxes are read in the app, so staff do not need to log in daily |

**Decision:** a separate Workspace on the first outreach domain, with the second outreach domain as its secondary domain; its own Cloud project with **one Internal app holding both `gmail.send` and `gmail.readonly`**. Trifecta's main domain and main Workspace never send prospecting email, in any mode. Renan confirms in Q2.

## R6b — Write + Review

### Sequences
Engine templates, installed off: "Prospecting, 3 emails" [A] (the finding and a question; after 3 business days a new fact or one question; after 4 more a short close), `stop_on_reply` on; "Win-back, 2 emails" [A]. Step 1 sends the lead's already-approved first email (drafted and checked when the lead was finished, approved with the lead in Leads) without drafting again; steps 2 and 3 are `ai_draft` (outreach mode) → `approval` → email (EN428, C3). The waits are a new `business_days` wait kind (EN428, C10). Drafting makes at most 2 attempts per draft (one retry after a Rules-check refusal or bad tool output); 1.3 stays the cost model's average [A] (EN428, C11). A run copies its template into its own workflow.

### Structured writing
1. **The fact sheet:** the lead's stored facts and open findings, each with an id, value, finding sentence, `need`, date and source. Never Google values.
2. **Company facts (Ruling EN418).** Every claim about Trifecta comes from a code-owned list, `src/lib/outreach/company-facts.ts`: each fact has an id, its value, its **source** (for example "Trifecta's client list in the CRM, counted on {date}", a signed contract, a live module), **who confirmed it and when**, and an expiry date after which it must be re-confirmed. Examples: `company_name` (**the name the sender uses in outreach, Ruling EN424 as decided by Renan on 2026-10-25: "use just Trifecta for now"**: value **"Trifecta"**; source: Renan's decision of 2026-10-25; confirmed by Renan; it stays until a fictitious-name registration of "Trifecta" under Fla. Stat. 865.09 replaces it as the source. It must contain **no word from `OB_WORDS_FL`**, so "Trifecta Funding" and "Trifecta Credit Solutions" can never be it; the company-facts loader refuses such a value at load time. Renan's brand rule stays: outreach says "Trifecta" only), `serves_trade_area:{trade}:{area}` (at least one current client in that trade and area; source: the CRM count; confirmed by an owner), `offers:{capability}` (a module that delivers it is live). A fact with no source or past its expiry does not exist for the writer. The Data sources page lists them, read-only; changing one is a code change with its confirmation.
3. **The phrase library** (`src/lib/outreach/phrases.ts`, code-owned): fixed sentences with named slots. **A phrase that says anything about Trifecta is offered to the writer only when its matching company fact exists (EN418).** The texts:
   - `intro`: "I'm {sender_first_name} at {company_name}." Needs `company_name` (a clean registered name, EN424) and a sender who is a real person on the account.
   - `intro_local`: "We work with {trade} businesses around {area}." Needs `serves_trade_area:{trade}:{area}` for that exact trade and area; without it the phrase is not offered (the mock's intro used it unconditionally; that is the gap EN418 closes).
   - the offer phrases below each need their `offers:{capability}` fact as well as the finding whose `need` they answer.
   Other phrases (no claim about Trifecta): `greet_team`, `greet_name`, `ask_send` ("Would it be useful if I sent the {n} things we found?", {n} = the open findings on the sheet), `close_reply`, `followup` ("I wrote on {previous_send_day} about {finding_topic}.", later steps only), `followup_colleague` (when a lead's mailbox was reassigned). **Offer phrases** (counsel-reviewed, no numbers, no promises, lawyer packet item 5), each allowed only with the finding whose `need` it answers: `offer_answering` ("We help {trade} businesses answer or return every call, including after hours."), `offer_booking` ("We set up online booking that works any hour."), `offer_messages` ("We add a simple way for customers to message you from your site."), `offer_reviews` ("We help businesses ask every customer for a review and reply to each one."). Slots fill only from facts or run settings, at most 80 characters, one line.
4. **The model's output** (a tool call with a fixed schema): `subject` (a library subject with slots, or one fact-bound line of at most 60 characters [A]) and `sentences`, each `{ phrase, slots }` or `{ text, facts: [ids] }`, at most 5 fact sentences and 120 words [A].
5. **The renderer** builds the email and appends the footer itself.
6. **The canonical text and its hash.** `content_sha256` is SHA-256 of: the subject, a blank line, then the sentences as rendered, joined by single spaces within a paragraph and blank lines between paragraphs, after Unicode NFC, trimming and collapsing whitespace. **The footer is excluded** (its unsubscribe token differs per message); the gate checks the footer separately (present, exact template, the right token). The same-day duplicate rule compares `content_sha256` per mailbox per day.
7. **The code check** ("Rules check" on screen) refuses the draft when:
   - a **company-subject sentence** is neither a claim phrase whose company fact exists nor a sentence bound to a company fact or to one of our own recorded actions (EN418, made mechanical by Ruling EN421; the exact rule is below);
   - a sentence has neither a known phrase id nor a fact id on this lead's sheet;
   - a fact sentence holds a number, date, weekday, time, money, percent, or a capitalised word that is not in its bound facts, **unless it is on the allowlist**: the business's name, its city, county and state, the trade words, the sender's name, Trifecta's company name, and month and weekday names that match a bound fact's date;
   - an offer phrase appears without its finding;
   - "Re:" or "Fwd:" in a first subject, or follow-up phrasing before an earlier step was really sent;
   - `TOOL_WORDS` or `VENDOR_WORDS` anywhere (outreach names no software, not even the prospect's own);
   - the `claimProblems` rules that apply to outreach: "guarantee" in any form, "no upfront fee" (no policy context is ever passed), the government-tie phrases, and the AI and tool words. Not applicable and left on harmlessly: "pre-approved", "loan" and "line of credit", score changes, cancellation, "remove accurate";
   - card numbers (`contentCheck`), or the pack's `ai_scripts.never` list.
8. **The model check** ("Fact check" on screen), **two passes,** by `claude-haiku-5-5`, which sees only the fact sheet (lead facts and company facts) and the draft, never the writer's prompt, voice samples or site text:
   - **sentence pass:** each fact sentence with its bound facts: `supported` or `unsupported`, with one reason;
   - **whole-email pass:** the subject and every sentence in order, against all facts: does the email, read as a whole, state or imply anything the facts do not support (for example "No online booking." followed by "Most homeowners book at night.")?
   - Any `unsupported` blocks the draft and shows the reason. An error or timeout keeps the draft out of approval until the check runs (fail closed). About 3,000 input and 400 output tokens a draft [A].
9. **The person reviews last** in the structured editor.

### The company-subject rule (Ruling EN421)

A pure-TS check cannot judge what a sentence is "about", so the rule is lexical and deliberately over-inclusive:

1. **Prepare the text.** Fold it as `contentCheck` does (look-alike characters, case). Mask, before scanning: the prospect's business name and its other allowlisted names (so "We Fix It Plumbing" does not trip the rule), quoted text the prospect wrote (in answers, text inside quotation marks that matches their reply), and the renderer-owned parts (footer, signature).
2. **Find company-subject sentences.** A sentence is company-subject when it contains, as a whole word, any of: `we`, `we're`, `we've`, `we'll`, `we'd`, `us`, `let's`, `our`, `ours`, `ourselves`, `i`, `i'm`, `i've`, `i'll`, `i'd`, `me`, `my`, `mine`, or the company's name or short names from the `company_name` fact (for example "Trifecta"). Position in the sentence does not matter (any occurrence counts, including "the tool we set up" and "a client of ours").
3. **What a company-subject sentence may be.** One of:
   - a **library phrase whose required company fact exists** (for example `intro`, `intro_local`, the offer phrases);
   - a **library phrase that refers only to our own recorded actions**, backed by a system record rather than a company fact: `followup` ("I wrote on {previous_send_day} about {finding_topic}.", backed by the sent message), `followup_colleague` (the colleague's sent message), `ask_send` ("Would it be useful if I sent the {n} things we found?", where {n} is the count of open findings on the sheet);
   - a **fact sentence bound to a company fact**, with every number, date and name in it found in that fact (the same rule as lead facts);
   - a **fact sentence bound to a lead finding whose evidence is our own action** (for example "We called your main line on {day} at {time} and it rang out.", bound to the test-call finding; "We read the 7 pages of your site on Oct 25.", bound to the light audit's pages-read evidence).
   Anything else is refused by the Rules check, with "This sentence speaks for Trifecta but has no company fact behind it".
4. **Edge cases, decided:**
   - "I'm {sender_first_name} at {company_name}." is the `intro` phrase: allowed when `company_name` exists and the sender is a real person on the account.
   - "We work with {trade} businesses around {area}." is `intro_local`: allowed only with `serves_trade_area:{trade}:{area}` for that exact trade and area.
   - A question that speaks for us ("Can I send it over?") is still company-subject: it must be a library phrase.
   - Sentences about the prospect that mention us only as the actor of a recorded action ("We noticed your site has no booking page.") must be bound to that finding.
   - A sentence with no company word that still implies our clients or results ("Several Tampa contractors already rely on this system.") passes the code rule; **the Fact check must catch it** (the seventh model class below). That is the known boundary of a lexical rule.
5. **Fixtures:** each edge case above is a code-layer fixture, plus the over-inclusive cases ("a client of ours", "the tool we set up") and the masked cases ("We Fix It Plumbing", a quoted prospect sentence).

### The structured editor (To review)
- Each sentence is a row. A phrase row: choose another phrase of the same kind, or change a slot (slots offer only fact values). A fact row: edit the words inline; the bound facts stay attached and show beside it. "Add a fact": the person types a fact with its date and a note (source `person`), which can then be bound. "Add sentence" (a phrase or a fact sentence), "Remove sentence", move up or down.
- No free-text box. The subject is edited the same way.
- Every change re-runs the code check at once and the model check on Save.
- "Show every email in full (up to 20)" opens the drafts on the page; Approve exists only on an opened email, and "Approve all shown" approves only the opened ones, at most 20 [A] (Screen decision 4). First emails are approved with their lead in Leads; To review holds follow-ups and flagged or edited drafts (decision 2).
- Approve calls the engine's approval decision; a timeout never sends. Approvers: owners, admins and staff named as reviewers [A].

### How the checks are tested
- `tests/fixtures/outreach/adversarial.json`, each case naming the layer that must catch it.
  - **Code layer** (unit suite, every gate, must be 100%): a number not in the fact, a changed weekday or time, a competitor's name, an unbound sentence, another lead's fact id, an unknown phrase id, a slot with a line break or instructions, look-alike digits, "Re:" on step 1, "as we discussed", tool and vendor words, "guarantee", an offer phrase without its finding or its `offers` fact, `intro_local` for a trade or area with no `serves_trade_area` fact, an expired company fact, a free answer sentence with an invented number ("we cut missed calls 40% for a Tampa HVAC company"). At least 10 variants per class [A], plus 40 clean drafts [A] that must pass.
  - **Model layer** (`scripts/eval-outreach-check.ts`, live model, before any prompt or model change and weekly): seven classes (flipped meaning, a rate from one event, an invented consequence, a legal conclusion, a stretched finding, two sentences that combine into a false claim, and **an unsupported claim about Trifecta not in its company facts**, added by Ruling EN421: for example "Many Tampa contractors already use our booking", "Several local plumbers rely on this system", "Trifecta is Tampa Bay's leading partner for HVAC companies", "We've been doing this for over a decade", including variants with no number and no company word), **at least 30 variants each** (210 or more) [A], plus 60 clean drafts [A].
  - **Report the bound:** with 0 misses in n cases of a class, the 95% upper bound on the true miss rate is about 3/n (10% at n = 30); the whole set's bound at 210 is about 1.4%. A miss blocks the change; a class the cheap model keeps missing is removed from what the writer may produce. Clean drafts must pass at least 95% [A].
  - Mutation tests on the code check, each mutant killed by a fixture.

### Voice, LinkedIn, sending modes
- Voice: 3 to 5 sample emails [A], "do" and "don't" lines, Reset; one per client [A]; tone only, never facts.
- LinkedIn: a task "Send this note to {name} on LinkedIn yourself", a note of at most 300 characters [A] built the same structured way, the profile link a person typed; "Mark sent" and "Log reply". Copy is allowed here only.
- **No "Copy" or "Mark sent" for prospecting email.** Prospecting email leaves only through the app, from an outreach mailbox, so the hash, the caps, the headers and the stop rules always hold. In "by hand" mode a person presses Send on each approved message in the app; in "automatic" mode the engine sends at the window. Without an outreach mailbox, prospecting email is off (Phone first and LinkedIn tasks still work). Win-back email sends through the client's provider as today.

## R6c — Send

### Risk, said plainly
Prospecting email goes to people who did not sign up, which Google's guidelines say not to do and its AUP may forbid ("unsolicited … solicitations") [R]. Microsoft's terms are wider [R], and no sending provider read today explicitly allows it [R]. **The rules below limit how much harm a block can do and keep it away from Trifecta's main mail; they do not make the mail compliant.** Q3 asks Renan to accept this or choose Phone first.

### Fixed rules (never mass)
- One recipient in To, no CC or BCC, at least one sentence bound to that lead's facts, and no same-day duplicate content from one mailbox.
- A named person approved it, and in "by hand" mode pressed Send.
- **Caps that agree** [A], enforced in the database under an advisory lock: 25 a day per mailbox; 50 per domain (two mailboxes at full ramp fill it exactly); 100 for the account (two domains). Adding a third domain raises the account cap only by an owner's change.
- No merges, lists, attachments, images, tracking or link shorteners.
- One-click unsubscribe and a visible link on every message [R].
- **Never:** guess or buy permuted addresses; email anyone who said stop or not interested; email consumers; more than 3 steps; replace a paused domain within 30 days [A]; fake warm-up networks; hide the sender; send prospecting email from Trifecta's main domain or main Workspace.

### If Google says no
Microsoft 365 is not a fallback [R]; no provider read today allows cold email outright [R]. The named fallback is **Phone first**: the run keeps finding and drafting, sends no cold email, works leads by dialer calls under the phone rules, and emails only people who replied, asked or booked. Triggers: a Google warning or suspension in the outreach tenant, a gate failure, or counsel saying no. One owner setting: "Prospecting email: automatic, by hand, or off", the account's ceiling over every run's own mode (Screen decision 6).

### Sending setup
- Domains: 2 outreach domains [A], each redirecting to the main site; the wizard shows MX, SPF, DKIM, DMARC and checks them live (existing `dmarc.ts`).
- Mailboxes: 2 per domain [A], real people, in the outreach Workspace. "Connect" uses the outreach tenant's Internal app (both scopes). Each mailbox has its own Vault secret `mbx_<client>_<id>`.
- A mailbox may send only while the app can read it (bounces and stops arrive there): the poll runs every 5 minutes [A].

### Deliverability plan

**Authentication** (wizard, and Health every 6 hours [A]): SPF for Google; DKIM 2048-bit [R] with the outreach domain; DMARC `p=none` with reports to a Trifecta address [A], then `p=quarantine` after 30 clean days [A]; From domain = DKIM domain (aligned [R]); `List-Unsubscribe` (HTTPS) and `List-Unsubscribe-Post`, DKIM-covered [R], confirmed by a send test (engine carry 20) [S].

**Content and links:** plain text only, no HTML, images, attachments, pixels or click tracking; no booking link in step 1 (it asks a question); the only link in a cold message is the unsubscribe link on `u.<outreach domain>` [A] (an app alias Renan adds; until then the app's own address is used and Health says "Links not aligned yet"); one kind of content per message [R].

**Address checks before any send:** valid syntax; **a DNS MX record, mandatory** (2 of 42 sampled email domains had none [M]); a malformed address next to a good one is dropped (seen once in the sample [M]); refused prefixes `noreply`, `no-reply`, `donotreply`, `postmaster`, `abuse`, `mailer-daemon` [A]; disposable-mail domains [A]; role addresses (`info@`, `office@`) only when the business publishes them as its contact. **No SMTP probing from our mailboxes**, because talking to receiving servers without sending looks like address harvesting to them and hurts the sending domain's reputation [S]. **Third-party verifier: not in v1.** Reason: our addresses are ones the business publishes on its own site today, so they are less likely to be stale than bought lists, and a verifier cannot settle catch-all domains either [S]. Gate 1 measures real bounces; if it fails on bounces, a verifier adapter is the first fix (Renan picks the vendor).

**Warm-up (days 1–14), named:** Renan and one named teammate [A] each send 5 to 10 real emails a day from their outreach mailbox to people who know them: Trifecta's team, existing partners and clients they are already talking to, and the seed inboxes, replying to the replies. If they cannot, the warm-up is skipped (never faked) and the ramp starts at week 3's 5 a day.

**Ramp** (per mailbox): week 3: 5; week 4: 10; week 5: 15; week 6: 20; week 7 on: 25 (hard cap). A step up needs a clean previous week and a passed seed test.

**Seed tests** (before week 3, before each step up past 10 a day, and every 2 weeks [A]): the current step-1 email with a test lead's facts goes to **8 seed inboxes Renan owns** [A]: 2 Gmail, 1 Google Workspace, 2 Outlook.com, **1 Microsoft 365 business tenant**, **1 GoDaddy-hosted mailbox**, 1 Yahoo. A person records Inbox, Promotions or Spam per seed; **only Spam counts as a fail** (Promotions is still the inbox and reflects classification, not filtering; it is tracked as a trend). **Seeds are an alarm, not a placement rate:** 8 inboxes cannot tell how a prospect's filter will treat us; they only show when something is clearly wrong.

**Thresholds as counts** (window = the mailbox's last 100 sends, or all sends if fewer; [A], recalibrated at gate 1):

| Signal | Slow (halve the cap 7 days) | Pause the mailbox | Stop the domain | Reason |
|---|---|---|---|---|
| Hard bounces (window: the last 50 sends) | 4 of the last 50 | 6 of the last 50; more than 10 of the first 200 stops that address source | — | A 3% baseline [A] after the mandatory MX check; at that baseline these fire by chance in 7% and 0.4% of windows [M calculation]; recalibrated after 200 sends |
| Stop replies plus unsubscribes | 3 of the window | 6 of the window | — | Each is a person telling us the mail is unwanted |
| A "this is spam" or abuse reply | — | 1 | — | Likely also a spam report |
| Postmaster spam rate (entered weekly) | 0.10% or more [R] | — | 0.30% or more [R] | Google's own lines |
| Seed tests (only Spam counts; Promotions passes and is tracked as a trend, Screen decision 10) | 1 Gmail or Microsoft seed in Spam: ramp held | 2 or more in Spam | — | Clear filtering |
| No replies of any kind in 150 sends | Ramp held, seed test asked | — | — | Possibly landing in spam |
| DNS fails or token invalid | — | at once | — | Mail would fail authentication |
| A Google warning in the mailbox (from google.com, "suspend" or "limit") | — | every outreach mailbox | — | Protect the tenant; the runs fall back to "by hand" |

A pause names its reason and needs a person to resume.

**Paused or broken mailbox:** its leads' waiting follow-ups hold for up to 5 business days [A]; if the mailbox is still paused, those leads end ("Stopped: sender paused"). A person may move leads that have not replied, one at a time or in bulk ("Move 23 waiting leads to …"), to a healthy mailbox on the same domain with room under its caps (Screen decision 12); each moved lead's next step then uses `followup_colleague` ("My colleague {name} wrote on {day} about …").

### The one gate: purpose `outreach`
- `messages.purpose` and `send_gate` gain `outreach`, email only; a text or call with purpose outreach is refused (`22023`).
- The outreach branch, in order: holds (with "Stop all outreach"); Do not disturb for email; revoked email consent; bounces and outreach blocks (address, domain, platform scope); the run's email mode and a readable mailbox; closed days and the send window (Mon–Fri 9–17 in the lead's zone [A]); the three caps under the lock; content (a passed check with the same `content_sha256`, one recipient, no same-day duplicate, the exact footer with the right token, unsubscribe link and headers, no "Re:" on a first message).
- No consent row does **not** block outreach; everything else does. A gate error holds 15 minutes, then blocks.
- `message_begin` refuses an outreach message without a passed check id, a mailbox id and the footer (`OB010`); a CHECK ties `purpose = 'outreach'` rows to a check.
- Leads are released daily up to the run's cap and the room under the caps; each lead keeps its mailbox.

### Footer
"{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (Lawyer packet item 5.)

**The sender's name (Ruling EN424, as decided by Renan on 2026-10-25: "use just Trifecta for now").**
- The footer and the `intro` identify the sender as **"Trifecta"**, with the postal address, from today.
- **The send gate checks only that `company_name` is recorded and contains no `OB_WORDS_FL` word.** "Trifecta" passes. If the fact is missing or carries a banned word, the send is refused (`OB020`, in words: "Prospecting email needs a sending name with none of the restricted words. Check Settings → Data sources."). Sends are **not** refused for want of a registration certificate. This never blocks the build.
- **What Fla. Stat. 865.09 requires** (read 2026-10-25 on the Legislature's Online Sunshine site, http://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0800-0899/0865/Sections/0865.09.html; flsenate.gov answered "Too Many Requests") [R]:
  - "A person may not engage in business under a fictitious name unless the person first registers the name with the division" (865.09(3)(a)), where a fictitious name is "any name under which a person transacts business in this state, other than the person's legal name" (2)(c);
  - before registering, the registrant certifies that the intention to register "has been advertised at least once in a newspaper … in the county in which the principal place of business of the registrant is or will be located" (3)(a)5;
  - the fee is "$50" (12)(a); the registration runs to "December 31 of the 5th calendar year" (5)(a); renewal is "$50" (12)(c);
  - an entity registered with the Division need not register "unless the name under which business is to be conducted differs from the name as licensed or registered" (7).
- **The risk of sending as "Trifecta" before it is registered** [R, 865.09(9)]: the business "may not maintain any action, suit, or proceeding in any court of this state" until it complies (for example, it could not sue a Florida client to collect until it registers); the failure "does not impair the validity of any contract" and does not stop the business defending a suit; "a party aggrieved by a noncomplying business may be awarded reasonable attorney fees and court costs"; and it is "a noncriminal violation" punishable under s. 775.083. Whether a CAN-SPAM sender line using an unregistered trade name is accurate enough is lawyer packet item 5. Registering is a "Renan first" to-do, not a gate.

### Stops and blocks
- Sources: unsubscribe page and one-click POST, stop reply, spam or abuse reply, bounce, a person's "Do not contact", an erasure request, a "Do not call" outcome.
- Each writes a block before the next tick (stricter than CAN-SPAM's 10 business days, Google's 48 hours and Yahoo's 2 days [R]); complaints and erasures also write the platform scope.
- **"Do not contact this business"** blocks the address, the business's own website domain and its phone. **Domain blocks never apply to free-mail or ISP domains** (named list [A]: gmail.com, googlemail.com, yahoo.com, ymail.com, aol.com, outlook.com, hotmail.com, live.com, msn.com, icloud.com, me.com, mac.com, comcast.net, att.net, sbcglobal.net, bellsouth.net, verizon.net, cox.net, charter.net, earthlink.net, proton.me, protonmail.com, gmx.com, zohomail.com); for those, only the address is blocked.
- Unsubscribe links never expire (the law asks 30 days [R]); unknown, used or tampered tokens get the same page; the POST answers without cookies or redirects [R].

### Today's sends
Per mailbox: health in words ("Warming up, day 9 of 14", "Ramping: 10 a day", "Healthy", "Slowed: bounces", "Paused: needs you", "Broken: reconnect"), cap, sent, held with reasons, next send, last seed test, gate progress ("Gate 1: 143 of 200 sends"). Pause turns the run's workflow off.

## R6d — Replies + Book + Proposal

- **Reading:** the outreach mailboxes are polled every 5 minutes (R6c). Win-back through Resend: Resend inbound on a reply subdomain of the client's domain, `Reply-To` set to it, the `email.received` metadata then the Receiving API read [R]. Win-back through Gmail: staff press "Mark replied" and may paste the text. Matching by sender address hash, then thread headers. Every reply is a `messages` row and fires `message.replied`.
- **Stop words first,** then `ai_classify` into: interested, wants a time, has a question, not now (date), not interested, wrong person, out of office, bounce or auto-reply, spam or abuse, stop. Not interested is never emailed again by any run [A]; spam or abuse blocks platform-wide and pauses the mailbox.
- **The "yes" flow.** When a reply is interested, wants a time or asks a question:
  1. a deal is made in Sales at "Replied / Interested";
  2. a full audit starts for the company (the automated checks re-run; person checks are offered, not required: their tasks go to the run owner, marked optional, EN428 C28);
  3. a drafted answer appears in Needs you within a minute: the three strongest findings as fact sentences, one offer phrase, and a one-time booking link (`booking_once_make`) to the run's calendar;
  4. the target is a person's answer within 2 business hours [A] of **Trifecta's own** business hours and zone; the HQ flag turns amber after that; the answer goes out as purpose `outreach` through the gate with the footer, from the thread's mailbox (Screen decisions 7 and 8);
  5. the one-page report (printed from the full audit) is for the call, not the email, until a report page exists (Q10).
- **Auto-pilot never answers outreach contacts;** they always hand over.
- **Booking:** a discovery call booked from outreach is a video meeting, with "or call us at {Trifecta's number}" in the confirmation and reminders; Trifecta never dials the prospect at the booked time while the Florida calls setting is off (Ruling EN425). `appointment.booked` links to the deal, adds a prep task with the findings, sends the existing reminders and alerts the run owner. Completed → "Discovery held" and "Send the proposal" with "Use audit findings" ready.

## R6e — Results and costs
- **Results** (mock `results.html`; layout and minimum sample in Screen decision 15): Found, Didn't make it (by reason, including "Skipped by a person"), Fits, Ready (by tier), Approved, Contacted, Replied, Positive, Booked, Held, Proposal sent, Won, with dollars; tables by evidence strength, by source and by hook, plus by step; a rate shows only from 100 contacted leads per row; gate status per domain.
- **Costs** (measured where possible, labelled): AI from `ai_usage`; Google from `business_audit_usage`; Apollo when on; seats, domains and seed accounts typed in ("entered").
- **Budgets that stop, never overrun:** the AI tier cap; `AUDIT_LIGHT_MONTHLY_CAP` (1,000); the per-run monthly paid-data budget and the account's monthly paid-data cap (EN415; both refuse a lookup that would cross them); each paid lookup keyed (run, company, kind) so a retry never pays twice. Results split every figure into free and paid.
- **Weekly grading** on steps with at least 100 sends [A]: proposes a different phrase, offer or order as a side-by-side change a person accepts or ignores.
- **HQ tile and Health:** drafts waiting, replies past 2 hours, mailbox paused, seed test due, gate failed, import failed, light checks stuck, links not aligned.

## Costs a month

Prices: Workspace [R]; AI at the code's prices (verified 2026-10-14) [S]; tokens [A]; others [S] or [A] as marked.

| Item | Unit | At week 3 (20 sends a day) | At full (100 a day) |
|---|---|---|---|
| Outreach Workspace seats | 4 × $7.00 [R] | $28 | $28 |
| Outreach domains | 2 × about $15 a year [A] | $3 | $3 |
| Seed inboxes | M365 business seat about $6 [S]; GoDaddy mailbox about $3 [S]; free consumer accounts $0 | $9 | $9 |
| Writer (Sonnet, about 2,500 in and 400 out tokens, 1.3 attempts a send [A]) | about $0.012 a send | $5 | $26 |
| Model check (Haiku, 3,000 in and 400 out, 1.3 a send [A]) | about $0.0006 a send | $0.3 | $1.5 |
| Website finder | cut from the automatic pipeline (4% verified [M]); a person's "Find site" costs about $0.01 a search | $0 | $0 |
| Light checks | $0 (PageSpeed price 0 [S]) | $0 | $0 |
| Places matches (person-requested, inside the free tier [R]) | $0 | $0 | $0 |
| Paid data (EN415) | off by default; when the owner turns it on: a seat about $49–$99 [S] plus about $0.02–$0.10 a lookup [S], never above the owner's budget | $0 | $0 (about $58–$145 if on at full ramp) |
| National registry | first 5 area codes free [R] | $0 | $0 |
| **Total, free sources only** | | **about $46** | **about $68** |
| **Total, free plus paid data (on)** | | about $104–$191 | about $126–$213 |

Cost per booked call at base: about $11 free only, about $20–$34 with paid data on (the forecast tables). Person time (about 35 minutes a day at pilot pace, about 65 at full) is the larger cost.

## How a run moves

```
Draft ──► Review ──► Running ◄──► Paused
  ▲          │           │           │
  └──────────┘           └─────► Done ◄┘
```

| State | What happens | Who |
|---|---|---|
| **Draft** | Kind, trades, area, sources, weekly target, tier, email mode, caps. A preview run of the pipeline shows today's yield and 10 sample finished leads; nothing reaches anyone | Owners, admins, assigned staff |
| **Review** | The first batch is checked; "Check these" must be empty; the person approves the setup | Same |
| **Running** | Daily finding and drafting; leads and emails wait in "Ready to approve"; approved emails send by hand or automatically, under the caps and gates | Owners and admins press Start |
| **Paused** | Workflow off (`WORKFLOW_OFF`), finding stops, replies are still read; auto-pause with a reason (mailbox paused, AI cap, budget, complaint, gate failed, Google warning, Stop all outreach) | Owners and admins resume |
| **Done** | Stop removes waiting steps, or the run's end date or total target is reached; replies still handled; "Duplicate run" reuses settings | Owners and admins, or automatic |

Start refuses without a postal address and a valid sequence, and, for email, without a readable outreach mailbox that passed its latest seed test. Find and Review never send.

## Safety rules
1. **One way out:** every outreach email through `send_gate` and `message_begin`, from an outreach mailbox, never from the main domain.
2. **Never mass:** one recipient, a person's approval, three caps that agree, no duplicates, no blasts. These limit harm; they do not settle Google's terms.
3. **Blocks first and forever:** address, domain (never free-mail) and phone, client and platform scope.
4. **Unsubscribe** on every message, honoured before the next tick, never expiring, no oracle.
5. **Structured writing:** phrases or fact-bound sentences only; code refusal; two model passes; a person last.
6. **The system stops itself** on the deliverability signals and pilot gates.
7. **Channels:** no cold texts; no automated or AI calls; phone work is a person pressing Call, under the registry, hours and do-not-call rules. No LinkedIn automation.
8. **Data:** Google Places only as `place_id` and live display; open data attributed and kept inside Trifecta's account; no owner phones or home addresses; no consumer-profile data; no guessed or bought addresses by default; facts carry source and date; erasure keeps only hashes; logs hold ids and codes.
9. **Words:** no AI, tool or vendor names; the From name is a real person.
10. **Lawyer questions do not block** (EN238).

## Integration points

| With | How |
|---|---|
| Audit tool | Light mode and contract v2 (Ruling EN414); full audit on a positive reply or by choice; opt-outs; the place step for match-and-display; the shared usage counter; the dialer writes test logs |
| Calls (R4b) | Test flag, callback detection, phone blocks, registry check, calling hours |
| Calendars | One-time links in the person-approved answer; `appointment.booked` and completed drive the deal |
| Conversations | Outreach mail in the thread; "Suggest reply" behind the drafted answer; Auto-pilot hands over; Resend inbound for win-back |
| Proposals | "Send the proposal" after Discovery held, with "Use audit findings" |
| Engine | Templates, `ai_draft` outreach mode, `approval`, `stop_on_reply`, `send_window`, `workflow_set_enabled`, holds, Health, HQ |

## Screens

Menu names: "Prospecting" (own account), "Win-back" (client accounts). WCAG 2.2 AA with axe; words plus a shape for every status; captions on tables; keyboard everywhere. The mocks are in `.superpowers/sdd/2026-10-09-automation-engine/design/mocks/r6/` (index: `index.md`), each an HTML file plus full-page PNGs at 1440 and 390 px, in the approved R5 look. Where a mock and this spec differ, "Screen decisions (revision 5)" below says which wins.

| Screen | Phase | Mock |
|---|---|---|
| New run (6 steps, preview, validation, Start refused) | R6a | `new-run.html` |
| Leads: Ready to approve (each lead with its **first** email), Didn't make it, Check these | R6a, R6b | `leads.html` |
| Lead drawer: why it's ready, facts with sources, Test call and call-back watch, Show on Google, Do not contact, Do not call, Erase | R6a | `lead-drawer.html` |
| To review: follow-ups, flagged and edited drafts, in the structured editor | R6b | `to-review.html` |
| Settings → Sending: email mode, domains, mailboxes, ramp and caps, seed tests, Google's spam rate, Stop all | R6b, R6c | `settings-sending.html` |
| Sending today: "Waiting for Send" (by hand), per-mailbox caps and holds, gates, move leads | R6c | `todays-sends.html` |
| Replies: Needs you with the drafted answer, Waiting on them, Booked | R6d | `replies.html` |
| Results: funnel, costs, budgets, gates, by evidence strength, by source, suggested change | R6e | `results.html` |
| **Not drawn yet, drawn in the build** (the task that builds each screen draws it first, the R5 practice): Prospecting home and the runs list (R6a-6); the paid-data notice and turn-on form (R6a-6); Win-back setup (R6a-4); Footer and voice, Blocks, Data sources in Settings (R6b-4, R6c-3) | — | — |

## Screen decisions (revision 5, from the mocks)

Drawing the mocks found 15 gaps. Each is decided here; the mock's choice is adopted where it was sound.

1. **Undrawn screens.** Prospecting home, the runs list, the paid-data notice and form, Win-back setup, Footer and voice, Blocks and Data sources stay in the spec (states as listed in revision 4's mock list, kept below) and are drawn by the task that builds them, before its code.
2. **Which queue holds what.** First emails appear with their lead in **Leads → Ready to approve** (approving the lead approves its first email). **To review** holds every other outreach draft: follow-ups (steps 2 and 3), drafts a check flagged, drafts edited and waiting for the checks again. Answers to replies live in **Replies**. One draft is in exactly one queue.
3. **By-hand sends.** In "by hand" mode, approved messages wait in **Sending today → Waiting for Send**, grouped by mailbox, each with Send; the caps, the send window and the gate still apply when Send is pressed (a held message says why).
4. **"Shown in full".** A queue shows drafts collapsed. "Show every email in full (up to 20)" opens the 20 on the page; **Approve exists only on an opened email**, and "Approve all shown" approves only the opened ones. This replaces revision 3's "shown in full on the page".
5. **The preview spends nothing paid.** The New run preview runs the free steps only, on up to 50 candidates [A] (the pre-screen and the reader; any light audits count against the cap and say so). Paid lookups never run in a preview; their cost is shown as an estimate from the measured address gap.
6. **Account mode against run mode.** Settings → Sending holds the account's email mode (off, by hand, automatic) and it is a ceiling: a run's mode can be the same or lower, never higher. Lowering the account's mode lowers every run at once; raising it raises none.
7. **The answer to a positive reply.** It is purpose `outreach`, sent from the thread's own mailbox, **through the outreach gate with the footer** (blocks, Stop all, the window and the content rules apply). It counts in the mailbox's daily total but is never held by the caps; cold sends yield to it. It is drafted the structured way (facts, an offer phrase, the booking link), and because it answers a person who wrote to us, the person may add free sentences. **Revised by Ruling EN418 (this reverses revision 5's loosening):** free sentences follow the same rule as draft fact sentences: every number, date, weekday, time, money amount, percent and capitalised name must appear in a bound lead fact or company fact (or on the allowlist), and any claim about Trifecta must come from a company fact. A failed Rules check or an "unsupported" Fact check **blocks the send**; it is not a warning. The send is stored with its own check row (`kind = answer`).
8. **"2 business hours" is the account's.** The answer clock runs in Trifecta's own business hours and zone (`client_business_hours` of the own account), not the prospect's; outside hours it waits.
9. **The 48-hour call-back watch is clock hours** (48 hours from the test call, nights and weekends included), because the email sentence says "within 48 hours" and must be literally true.
10. **Seed tests: only Spam fails.** Promotions passes and is recorded: it is still in the inbox (a tab), it reflects how Gmail classifies a message, not whether it filters it out, and a plain-text one-to-one email landing there is common. A rising share of Promotions shows as a trend, not a fail.
11. **"Check these" with no licence match.** The person can choose "I checked the licence, keep", which records a licence fact with source `person`, the board and number they typed, who and when; or "Skip". Nothing else changes the lead's evidence.
12. **Moving a paused mailbox's leads.** Both: per lead, and **in bulk** ("Move 23 waiting leads to Priya's mailbox"), only to healthy mailboxes on the same domain with room under their caps; each moved lead's next step uses `followup_colleague`.
13. **Skip reasons and the seen ledger.** Skip asks one reason: "Not our kind of business", "Wrong or lead-gen site", "Address looks wrong", "Weak finding", "Already talking to them", or "Other" (with a note). **Every skipped lead enters the 12-month seen ledger**, so it does not come back tomorrow; reasons are counted in Didn't make it (as "Skipped by a person") and feed the weekly suggestions (for example many "Wrong or lead-gen site" skips tighten the pre-screen).
14. **No tool or vendor names in the UI.** Screens say "Paid contact data", "Google's spam rate", "Fact check" (the model check), "Rules check" (the code check) and "Open map data" (Overture). Vendor names appear only in Settings → Data sources, where the owner connects an account, as Connections already names providers; credits the licences require are shown where the data shows ("© OpenStreetMap contributors", "Google Maps" for live Google data).
15. **Results layout and minimum sample.** Results shows, top to bottom: the funnel (finding and outreach on separate scales), costs (measured or entered), cost per booked call, budgets, pilot gates per domain, then breakdown tables **by evidence strength**, **by source** and **by hook**. Counts always show; **a rate shows only once a row has 100 contacted leads** [A]; below that the row reads "Too few to judge (n of 100)". Comparisons that change behaviour happen only at the gates (200 sends each). By-source rows follow revision 4: Open map data, Uploads, Paid contact data (when on), Site found by a person; "Licence confirmed" is a column, not a source. **Stale mock content (revision 6):** the critic found these items that contradict revisions 4 and 5; **they are fixed by the mocks pass now under way**, and the build follows the spec where any remain:
   - `new-run.html`, step 3: OpenStreetMap shown as an active source ("Fills in missing websites"); the preview cost "About $0.90 of website search"; "Texas plumbers are licensed by a board we don't bring in yet" (TSBPE is imported weekly). Texas areas must also show as refused while the Texas setting is off (EN416).
   - `leads.html`, Check these: the same TSBPE sentence.
   - `lead-drawer.html`: the fact "Website found in OpenStreetMap".
   - `results.html`: the by-source rows "Website from OpenStreetMap" and "Website from website search", and the Costs row "Website search, Measured $24.10"; plus the second cost-per-booked-call figure with person time (EN417).
   - `todays-sends.html`: "Gate 1 failed with the switch to strength 4" now belongs to gate 2 (EN417); gate 2's progress shows the cohort still maturing (EN420).
   - `results.html`, the pilot-gates block (revision 7, critique 3): gate 1 still judges "positive replies", shows a bounce "limit 8" and "Next 200 sends use strength 4 only"; gate 2 shows "needs 1%" and "needs 2" booked; and the state "Gate 1 failed twice … then 9 in the 200 at strength 4" remains. The spec's gates: gate 1 deliverability only with **≤ 10 hard bounces of 200** (not 8) and no reply test; gate 2 **≥ 2 positive and ≥ 1 booked** on the matured cohort. **Being fixed by the mocks pass**, with the bounce limit aligned to 10 of 200 in every mock.
   - `to-review.html` and `leads.html`: the intro "We work with {HVAC} businesses around {Tampa Bay}" appears only when its company fact exists (EN418).

States kept from revision 4's mock list for the screens not yet drawn:
- **Prospecting home:** first day (nothing switched on); running normally; a gate failed; an import failed; "3 weeks of supply left: add areas or trades"; a run that moved to its next area.
- **Paid data (EN415):** the notice "Free sources are running low for this run" with its two choices and the forecast for each; the turn-on form (provider connected or not, monthly budget required, the account cap shown); "Paid contact data: on, $Y of $Z used this month"; "Paid contact data budget reached for this month; free sources continue"; turned off again.

## Data

Rules: one migration per task (`npx supabase migration new … </dev/null`), never edited after push; definers `search_path = ''`; composite `(client_id, id)` keys; timestamps and the trigger; an index per foreign key; explicit grants; clients in Deleted skipped by service-role claims (EN100).

| Table | Task | Key columns |
|---|---|---|
| `outbound_runs` | R6a-1 | kind, name, status, trades, coverage_plan jsonb (ordered areas, the current one, supply left), sources, weekly_target, min_strength (3 [A]), email_mode, daily_cap, **paid_enabled (default false), paid_monthly_budget_cents (required to enable), paid_provider**, yield-gate state (tripped_at, notice shown), workflow_id, calendar_id, reviewers, ends_on, paused_reason |
| `paid_data_usage` | R6a-4 | run, month, provider, lookups, found, cost_microcents (measured or entered), unique (run, company, kind) per lookup key; the account's monthly paid-data cap lives in `messaging_settings` |
| `outbound_leads` | R6a-1 | run, source refs jsonb, place_record ids, `place_id` (match only), company, `company_created_by_finder`, contact, opportunity, audit, verdict, reason, strength, tier, state, email status, mailbox, expires_at |
| `lead_facts` | R6a-1 | lead, kind, value jsonb (labelled), source kind (`site`, `audit`, `crm`, `person`, `state_record`, `overture`, `osm`, `paid`, `upload`), source ref, attribution, personal (an address that looks like a person's), fetched_at, expires_at; leads and messages also carry `address_source` (`site`, `paid`, `upload`) |
| `lead_signals` | R6a-1 | lead, kind, strength, finding, call, message, seen_at, expires_at |
| `outbound_seen` | R6a-1 | client, key kind (phone, domain, name_postal), key hash, first_seen, lead, reason (`not_finished`, or the person's skip reason and note); kept 12 months [A] |
| `private.place_records` | R6a-2 | source (`overture`, `osm`), source id (Overture GERS id or OSM id), release, name, category, address, city, state, postal, phone_e164, website, emails, brand, confidence, operating_status, source licence lines, pre-screen result (dns, http, robots, parked, lead-gen pattern, national brand) and its date; stored once for the platform, **readable only by Trifecta's own account** (below); replaced per release |
| `private.licence_records` | R6a-2 | state, board, licence type and number, business name, address (FL, TSBPE), county, phone (TSBPE only, flagged "may be personal"), expiry, owner first name, imported_at; confirm-only |
| `private.dnc_numbers` | R6a-5 | area code, number hash, registry date; replaced within 31 days [R] |
| changed: `business_audits`, `business_audit_findings` | R6a-3 | `mode`, status `auto_done`; `origin` |
| `outreach_checks` | R6b-1 | lead, enrollment, node, visit, reply message (answers), **revision and superseded_by** (unique per (enrollment, node, visit, revision), per (lead, step, revision) for first emails, per (reply message, revision) for answers; EN428 C6), kind (`draft`, `answer`), content_sha256, structure jsonb, `company_name` used (EN428 C8), Rules-check result, Fact-check results with reasons, **`passed` = Rules check passed and Fact check supported, computed in SQL; a missing Fact check is never passed** (EN428 C4), approved_by/at, sent_by (by hand) |
| `sender_domains` | R6c-2 | domain, records, checks, link alias status, Postmaster entries, status, cost (entered) |
| `sender_mailboxes` | R6c-2 | domain, address, person, vault secret, readable, warm-up and ramp dates, health, paused_reason, **cap_today** (written by the health job, read by `sender_mailbox_take`; one source for the ramp and slow-down caps, EN428 C9), history cursor, last_send_at, last_poll_at, cost (entered) |
| `paid_providers` | R6a-9 | client, provider, Vault secret, status, connected_by/at (its own table, not `connections`; EN428 C18) |
| `seed_tests` | R6c-4 | mailbox, sent_at, results per seed, recorded_by |
| `outreach_gates` | R6c-4 | domain, gate, counts, result, decided_at |
| `private.outreach_blocks` | R6a-1 | scope, client, kind (`email`, `domain`, `phone`), value hash, source (`unsubscribe`, `stop_reply`, `complaint`, `manual`, `erasure`, `do_not_call`) |
| changed: `messages` | R6c-1 | purpose `outreach`; `mailbox_id`, `check_id`, `reply_label`, `label_by` |
| changed: `messaging_settings` | R6a-1, R6a-9, R6b-4, R6c-3 | `state_settings` (`texas_prospecting`, `florida_sales_calls`), `paid_monthly_cap_cents`, `outreach_voice`, `postal_address`, and **`outreach_stopped`** (a column of its own, written only by a definer, replacing `holds.outreach`, which the existing settings save would erase; EN428 C7). `state_settings` and the paid cap get no authenticated column grant |

**RLS:** read through `private.accessible_client_ids()`; writes through definer functions; owners and admins run, pause, stop, configure sending and erase; assigned staff approve (when named), edit drafts, record seeds and handle replies; unassigned staff get 404. `place_records`, `licence_records`, `dnc_numbers` and `outreach_blocks` have no API grants and are read only through definer functions that refuse client accounts for prospecting data (`OB001`). **`place_records` is read only for Trifecta's own account:** its definer functions check that the caller's client is the platform owner's own account (a platform setting naming Trifecta's agency, not merely any account with the ai-agency pack and the internal flag) and refuse every other account, including another agency's own account (`OB018`, "Open map data is available to Trifecta's own account only"). This keeps the open data inside one organisation, which is what the "never shared" licence reasoning rests on (CDLA asks for the agreement text only when the data is shared [R]); opening prospecting to other agencies would reopen that reasoning first.

**Functions** (people's: `require_client_access` first; revoked from `public, anon`): `outbound_run_save`, `outbound_run_move`, `outbound_lead_decide`, `outbound_lead_erase`, `outbound_block_add`, `seed_test_record`, `postmaster_entry_save`, `outbound_send_now` (by hand); service role: `outbound_find_day`, `outbound_leads_add`, `outbound_release`, `lead_signal_add`, `sender_mailbox_take`, `sender_health_apply`, `outreach_gate_apply`, `outbound_reply_record`, `place_records_import`, `licence_records_import`, `dnc_import`, `outbound_expire`; `private.lead_strength`, `private.outreach_blocked`. `state_setting_save` (owners; the Texas prospecting setting and the Florida sales-call setting, each with the registration, licence or counsel's letter attached) and `company_facts` (read-only list for the Data sources page). Added by EN428: `private.outbound_start_problems(p_client, p_run) returns text[]` (created empty by R6a-1, owned by lane 1 from R6c-3: postal address, valid sequence, readable mailbox with a passed seed test; C12), `private.outreach_block_write(scope, client, kind, value, source)` (the one block writer; C29), `private.email_canonical(text)` and `private.free_mail_domains()` (one source each, parity-tested with the TS copies; C9), `private.ob_words()` (parity-tested with `OB_WORDS_FL`; C8). Codes `OB001`–`OB020` in plain words; **OB006–OB009 are reserved** (EN428, C30) (OB019 "Sales calls into Florida wait for counsel's written answer."; OB020 "Prospecting email needs a sending name with none of the restricted words. Check Settings → Data sources.") (OB010 "This email has not passed the checks.", OB013 "This number asked not to be called.", OB015 "Prospecting email is off until an outreach mailbox is connected.", OB016 "Sales calls to Texas need registration first.", OB017 "Texas is off: prospecting in Texas needs Trifecta's Texas registration or counsel's written confirmation first.", OB018 "Open map data is available to Trifecta's own account only."; EN428: OB011 "This mailbox is paused: {reason}." (C32), OB012 "This would go over the paid contact data budget." and OB014 "Paid contact data needs a monthly budget first." (C18)).

**Codes added at build (EN442, R6a-6):** `OB021` the number is on the national do-not-call list; `OB022` no do-not-call list for that area code from the last 31 days; `OB023` outside 8 a.m. to 9 p.m. in the lead's time zone. Each is shown in plain words through `CODE_MESSAGES`.

**Jobs:** `/api/outreach-worker` every minute (the `call_sync_worker` pattern), a dispatcher over a job registry (`src/lib/outreach/jobs/index.ts`, append-only; each job its own file owned by its task; EN428 C13): the daily pipeline at 05:00 per run zone, release at window openings, mailbox health every 6 hours, Gmail poll every 5 minutes, callback watch, gates, expiry at 03:15 UTC [A]. The import runner monthly (Overture, OSM) and weekly (FL, TX), per R6a-0's spike. Sends stay on the engine tick.

**Indexes:** `outbound_leads (client_id, run_id, state)`, `(client_id, contact_id)`; `outbound_seen (client_id, key_hash)`; `place_records (state, category)`, `(phone_e164)`, `(website domain)`; `licence_records (state, licence_type, county)`, `(business_phone)`; `messages (client_id, mailbox_id, created_at) where purpose = 'outreach'`; blocks' primary key. Each shown with EXPLAIN on a 50,000-contact seed and a full Florida plus Texas place import.

## Testing
- **pgTAP:** RLS on every table; `OB001`–`OB020`; a send refused with no clean `company_name` (`OB020`); Trifecta never dials a booked Florida prospect while the Florida calls setting is off (EN425); Texas areas refused while the Texas setting is off (`OB017`); `place_records` refused to every account but Trifecta's own (`OB018`); every Trifecta-dialled sales call to a Florida prospect refused while the Florida setting is off, booked or not (`OB019`; EN428 C1); gate 2 not judged until the cohort has matured (EN420); the outreach gate branch (every block and hold, no consent passes, a text with outreach refused, a second recipient refused, a same-day duplicate refused, the footer token checked); `message_begin`'s check rule; blocks of all three kinds survive deletion and free-mail domains are never domain-blocked; the three caps under concurrent takers; each self-pause rule and gate from its counts; contract v1 unchanged, v2 returns `auto_done` light findings, person tiers refuse them; finder-created company and light audit deleted with the lead, kept when referenced; `call_start` refuses a blocked or registered number for sales calls; grants.
- **Unit:** code-layer fixtures and clean drafts; the company-facts loader refuses a `company_name` with a banned word ("Trifecta Credit Solutions", "Trifecta Funding") and accepts "Trifecta" (EN424); every slot source is checked against `OB_WORDS_FL` (a sender first name, an area name, every trade word, a prospect name or domain with a listed word); the send gate refuses `OB020` with no clean `company_name`; renderer and canonical hash (footer excluded, whitespace and NFC normalised); allowlist; offer-phrase rule; each import parser and its never-imported columns; dedupe keys; website confirmation rule; address checks; tiers; ramp and warm-up dates; reply labels; the `no_callback` sentence.
- **Model eval:** the script, its bounds recorded in the ledger before R6b's plan is approved.
- **Integration** (mocks through `TEST_OVERRIDES`: Gmail send and history, Overture and OSM fixtures, Places, Apollo, Resend inbound, Anthropic, Twilio): a full daily pipeline from fixtures to "Ready to approve"; no Google Places value in any table (marker scan over the new tables); no open-data fact readable from a client account; stop, bounce, complaint and unsubscribe blocking before the next tick; a test call writing the audit test and a call back clearing `no_callback`; the gate switching a domain to strength 4; a demo agency calling nothing.
- **E2E (under `e2e.lock`):** New run to Start; approve all shown; the structured editor (edit, add a fact, failing checks); Today's sends and Pause; a seed test; a reply in Replies and Conversations; a booking from the one-time link; axe at 1440 and 390; keyboard-only review.
- **Demo:** a fictional prospecting run in Trifecta (Demo) from fixtures, and a win-back run in a demo client.

## Renan first, ordered by lead time (we never create accounts or enter keys)

| # | Item | Lead time | Until it exists | When it arrives, this turns on by itself |
|---|---|---|---|---|
| 0 | **Which legal entity sends prospecting email?** (Ruling EN424; open question for Renan.) The repo knows "Trifecta Funding" and "Trifecta Credit Solutions"; both contain a word outreach never uses, so outreach says only "Trifecta" (decided 2026-10-25). **To-do:** register "Trifecta" as that entity's fictitious name in Florida under 865.09: one newspaper notice in the county of the principal place of business first, then the registration with the Division of Corporations, **$50** [R] (plus the newspaper notice, about $30–$100 [A]); valid to December 31 of the 5th calendar year, renewal $50 [R]. Not needed if the entity's own registered name is already "Trifecta" (865.09(7) [R]) | About 1–2 weeks with the notice [A] | Sending goes on as "Trifecta" (Renan's decision); the risks in "The sender's name" apply (no court actions in Florida until registered; possible fee awards; a noncriminal violation) | An owner records the registration number; the `company_name` fact's source changes from Renan's decision to the registration |
| 1 | **Outreach Workspace** (separate tenant) on 2 new domains, 4 mailboxes for real people (Renan and a named teammate, 2 each [A]), DNS records from the wizard | 1 day, then 14 days of warm-up and 4 weeks of ramp [A]: the longest | Prospecting email is off; finding, drafting, approving and phone work go on | Domains turn green; mailboxes appear "Warming up, day 1 of 14" |
| 2 | **Internal Google app** in the outreach tenant's own Cloud project (Internal user type, `gmail.send` and `gmail.readonly`); client id and secret into Vercel by Renan | About 1 hour; no Google review [R] | Mailboxes cannot be connected | Mailboxes connect; replies and bounces are read; "by hand" sending becomes available |
| 3 | **Seed inboxes**: 8 [A] (2 Gmail, 1 Workspace, 2 Outlook.com, 1 M365 business, 1 GoDaddy, 1 Yahoo) | About 1 hour plus two small subscriptions | The ramp cannot pass week 3 | Seed tests can be sent; after a passed test and gate 1, "automatic" becomes available on runs (an owner still clicks it) |
| 4 | **Postal address** (a street address, a USPS P.O. box, or a registered private mailbox [R]) | Hours to days | Start refuses | Start allows runs |
| 5 | **Link alias** `u.<outreach domain>` in Vercel and DNS | About 1 hour | Health: "Links not aligned yet" | Unsubscribe links move to the aligned host |
| 6 | **National registry SAN** with up to 5 free area codes [R], and a one-page do-not-call policy for staff [R] | About a day | Phone first is off; phone-only leads wait | The registry copy loads monthly; sales calls are checked |
| 7 | **Postmaster Tools** for each outreach domain | 10 minutes [R] | No spam-rate entry | The weekly entry task appears |
| 8 | **Voice number** for Trifecta's account (R4b), if not already there | Minutes | Test calls are logged by hand from an ordinary phone | "Test call" and callback detection appear |
| 9 | **Discovery calendar** in Trifecta's own account | Minutes | Drafted answers carry no booking link | One-time links appear in answers |
| 10 | **GitHub Actions secret** (only if R6a-0's spike fails in Vercel; Q8) | Minutes | — | The monthly import runs on schedule |
| 11 | Optional: **a paid-data provider account** (Apollo or similar, EN415), only when a run's notice says free sources are running low and Renan wants to turn paid data on | Minutes; plan cost about $49–$99 a seat [S] | Paid data cannot be turned on; free sources continue | The run's "Turn on paid data" form accepts a budget; nothing is bought until it is saved |
| 12 | **Texas telephone-solicitation registration** with the Secretary of State ($200 fee, $10,000 security [R]): **required before any Texas run** (Ruling EN416), unless counsel confirms in writing that it is not needed | Days to weeks [A] | The Texas setting stays off: runs refuse Texas areas (`OB017`), sales calls to Texas refuse (`OB016`) | An owner records the certificate (or counsel's letter) and turns the Texas setting on; Texas areas become available |
| 13 | Optional: **Florida commercial telephone seller licence** (Department of Agriculture and Consumer Services; $1,500 fee, $50,000 security [R]), only if counsel says Trifecta-dialled sales calls into Florida need it (Ruling EN419) | Weeks [A] | The Florida setting stays off: every Trifecta-dialled sales call to a Florida prospect refuses, booked or not (`OB019`; EN425, EN428); email, prospect-booked video meetings and calls the prospect makes to us are unaffected | An owner records counsel's letter or the licence and turns the Florida setting on |

**With no account at all,** these work from day one: the import of Overture, Florida and Texas data (once R6a-0 picks the runner; Overture needs no account [M]), the daily finding pipeline, light checks, tiers, drafts and their checks, the structured editor, "Ready to approve", LinkedIn tasks, win-back for clients, and replies marked by hand. Sending to strangers never turns on by itself: each run's mode is an owner's choice. Nothing reaches staging or main until Renan says he is ready (EN383).

## Open questions for Renan

**Status: Approved 2026-10-25 (revision 8). Ruling EN426:** Renan approved the spec and took every recommended answer; each question below is marked decided. Q12 is "decide later": it stays a Renan-first to-do, and sends are not gated on it.

1. **Approval.** (A) Every message approved, at most 20 visible at once; (B) approve the first three, then let checked drafts go alone. **Recommended: A.** **Decided (EN426): A.**
2. **Tenancy.** (A) A separate outreach Workspace, $28 a month for 4 seats [R], so a Google action cannot reach Trifecta's main mail; (B) secondary domains in the main Workspace. **Recommended: A.** **Decided (EN426): A.**
3. **Google's terms risk.** Google says not to email people who did not sign up [R], and its AUP may forbid unsolicited solicitations at any volume [R]. (A) Send prospecting email "by hand" (a person presses Send in the app) through gate 1, then "automatic"; (B) "by hand" only; (C) Phone first only: no cold email. **Recommended: A,** in the separate tenant, with Phone first ready as the fallback; this accepts a risk the caps limit but do not remove. **Decided (EN426): A.**
4. **Lead sources: decided (Ruling EN415, amended by Renan: "free first, option of paid").** Free sources always come first (Overture to discover, state licence files to confirm, OSM later). Paid data (Apollo or similar) is an option the owner turns on per run with a monthly budget that stops; it is never switched on automatically. When a yield gate trips (fewer than 8 sendable per 100 candidates, or fewer than 40% confirmed addresses after 100 qualified leads), the run shows "Free sources are running low for this run" and offers the choices. Purchased addresses send only from the separate outreach tenant and domains. No question remains. **Decided (EN415, confirmed by EN426).**
5. **Evidence bar.** (A) Strength 3 and up (automatic site gaps: "no online booking" fits 73% of readable sites, "only a phone, no form" 17% [M]), with the hook test between them and strength 4; (B) strength 4 only (a person-verified call or reviews check, about 3–10 leads an hour of person time [A]). **Recommended: A**; B cannot feed the forecast's volume. **Decided (EN426): A.**
6. **Phone first and the registry.** Get the SAN (5 area codes free [R]) so Phone first can run as the fallback? **Recommended: yes,** for the area codes of the first target counties. **Decided (EN426): yes.**
7. **Coverage plan for the first run: Florida only (Ruling EN416).** The pilot is **Tampa Bay (Hillsborough, Pinellas, Pasco) HVAC and plumbing** (Overture plus the Florida file), about 2 metro-trades, or roughly one month at pilot pace [M-derived]. **The Florida pilot relies on a reading (Ruling EN419):** that a CRM service sold to businesses is outside the Florida Telemarketing Act's "consumer goods or services" [R]; counsel's answer on the profit-or-investment limb and the email-then-call structure is pending (packet item 7). Until then the pilot is email plus calls the prospect books (video meetings, or the prospect calls us; Ruling EN425), with no funding, income, profit or investment framing, and no Trifecta-dialled sales calls into Florida (booked or not; EN428 C1). **Question for Renan:** what comes next, (A) the same trades in another Florida metro (Orlando, then Jacksonville), or (B) a third trade in Tampa Bay (roofing, which Florida's file also licenses [M])? **Recommended: A then B**, because HVAC and plumbing are the measured trades. Texas (Dallas–Fort Worth) stays off until the Texas setting turns on; when it does, plumbing first (TSBPE is the best licence match), HVAC last (lead-gen-heavy in the sample, and TDLR's open data adds almost nothing [M]). **Decided (EN426): A then B** (Tampa Bay HVAC and plumbing; then Orlando, then Jacksonville; then roofing).
8. **Where the monthly import runs.** (A) Inside the app (Vercel), if the spike fits; (B) a monthly GitHub Actions schedule (one repository secret from you). **Recommended:** try A first; B if it does not fit. **Decided (EN426): A** (B only if the R6a-0 spike fails).
9. **Win-back.** Email only customers with marketing consent, from the client's own Gmail or Resend; the rest become a call list. **Recommended: yes**; a "past customer" purpose without consent goes to the lawyer packet. **Decided (EN426): yes.**
10. **Report link.** (A) A private report page later; (B) a PDF attachment; (C) findings in the email body only. **Recommended: C.** **Decided (EN426): C.**
11. **Owner names from licence records.** Greet by first name only, never using the owner's phone or mailing address. **Recommended: yes.** **Decided (EN426): yes.**
12. **Which legal entity sends prospecting email? (Ruling EN424.)** Outreach already says only "Trifecta" (Renan, 2026-10-25). The question is which entity registers "Trifecta" as its fictitious name under Fla. Stat. 865.09: (A) Trifecta Credit Solutions, (B) Trifecta Funding, (C) another entity. **Recommended:** the entity that will sign the CRM client contracts, because 865.09(9) bars it from suing in Florida courts under that name until it registers. See "Renan first" item 0. **Decided (EN426): decide later.** It stays a Renan-first to-do; sends are not gated on it (EN424).

## Lawyer packet (not gates, EN238), with defaults
1. Matching leads to Google places and showing Google data live, keeping only `place_id` [R]. Default: as designed.
2. **Facts a person records from the public Google listing** (reply counts among the newest reviews, the date seen) used in sales email, against Google Maps Additional Terms §2 ("copy the content", "bulk feeds", "mailing list") [R]. Default: only counts and dates a person observed, never review text or names; the tier is optional and off by default.
3. Using state licence records and Overture data for sales email and calls; owner first names. Default: as designed.
4. Google Workspace AUP and Gmail policies against low-volume, individual, approved cold email; the tenant-suspension risk. Default: separate tenant, caps, Phone first on any warning.
5. Cold business email under CAN-SPAM: the ad line, the footer, the offer phrases, sole proprietors; **and every phrase that makes a claim about Trifecta (`intro`, `intro_local`, the offer phrases) with the company facts behind it** (EN418). Default: the footer and phrases as written, each claim phrase offered only when its company fact exists with a source and a confirmer. **Sender identification (Ruling EN424):** which legal entity sends prospecting email, and whether "From … Trifecta" plus the footer "Trifecta, {postal address}" identifies the sender accurately enough under CAN-SPAM while "Trifecta" is not yet a registered fictitious name of that entity (Fla. Stat. 865.09 [R]), or whether the footer must also name the legal entity (whose names contain a word outreach never uses). Default: "Trifecta" only, as Renan decided on 2026-10-25, with the 865.09 registration as a Renan-first to-do.
6. **Test calls quoted in sales email** (deception under FTC Act §5): default script "I'm checking how quickly local {trade} businesses answer" (true, not posing as a customer), no recording, no voicemail; and whether a test call is a "telephone solicitation". Default: not scrubbed, but phone blocks apply.
7. **Phone first:** whether a small trade's published cell is a "residential telephone subscriber" (47 CFR 64.1200(c), (e)) [R]; Florida 501.059(4) and (5) [R]; **Texas ch. 302** [R]: (a) whether "other transmission" in 302.001(7) reaches email; (b) whether a Texas prospect's call or booked call made in response to our email is a "telephone call a purchaser makes in response to a solicitation … made by any other means"; (c) whether Trifecta's calls fit 302.059(1) (the call only arranges a later meeting; is a video call "face-to-face"?) or 302.061; (d) whether registration ($200 and $10,000 security) is simply the cleaner path. Default (Ruling EN416): registry check for sales calls, permanent phone blocks, calling hours, and **no Texas prospecting of any kind, email and test calls included**, until Trifecta registers or counsel confirms in writing. **Florida Telemarketing Act, ch. 501 Part IV** [R] (Ruling EN419): (e) whether a CRM service sold to businesses can be "consumer goods or services" through the limb "property of any nature which is solicited for the purpose of providing a profit or investment opportunity" (501.603(3)); (f) whether our email followed by a call the prospect books, or by our own call, is a "commercial telephone solicitation" under 501.603(1)(c) ("other communication … which is followed by a call to the person by a salesperson"); (g) whether 501.604(1) (isolated transaction) or 501.604(10) (3 years under the same name and 50% repeat business sales) could apply; (h) whether the licence ($1,500 and $50,000 security) is the cleaner path before Trifecta-initiated calls. Default: the Florida email pilot and prospect-booked calls proceed, the booked calls as video meetings with "or call us at {number}" and no Trifecta dial-out at the booked time (Ruling EN425); no funding, credit, income, profit or investment words or framing (Rules check); Trifecta-dialled sales calls into Florida (booked or not; EN428 C1) wait for counsel's written answer (Florida setting off, `OB019`).
8. Paid data (Apollo or similar) against Google's "Don't purchase email addresses from other companies" [R]. Default (EN415): off until the owner turns it on per run, with a budget; paid addresses send only from the outreach tenant and domains, are marked `address_source = paid`, and are never exported, resold or used with LinkedIn.
9. Taking a published address from a business's own site automatically (the harvesting clause [R]). Default: the reader reads the privacy page too (where 10 of 10 measured notices were [M]) and refuses any site with a no-transfer notice for email or personal information; an SMS-only consent notice (about phone numbers; 7 sites, 4 with no other notice [M]) does not refuse.
10. Win-back without marketing consent. Default: consent only.
11. **CCPA:** Trifecta is likely below every threshold ($26.625 million revenue; 100,000 California residents' data bought, sold or shared; half of revenue from selling or sharing) [R], and our first prospects are outside California. Default: honour deletion requests anyway (erasure exists).
12. Reading reply mail through an Internal app's restricted scope. Default: as designed.

## Self-review (revision 3, 2026-10-25)

What changed, by critique item:
1. **Sender guidelines:** the row now quotes "Don't purchase email addresses …", "Don't send messages to people who didn't sign up …", "Make sure recipients opt in", the full "to engaged users" sentence and the FAQ's "avoid sending unwanted or unsolicited email" [R]; "What these mean", R6c's risk paragraph, Q3 and Q4 say the caps limit damage and do not settle compliance; Apollo §3(d)(iv) and §3(g)(ii) added [R].
2. **No main-domain sending:** prospecting email leaves only through the app from an outreach mailbox; "Copy" and "Mark sent" are gone for prospecting email; no outreach mailbox means prospecting email is off.
3. **Tenancy:** an ADR-style decision for a separate outreach Workspace with its own Internal app (both scopes), weighing blast radius, the exemption, cost and new-tenant limits [R]; Renan-first item 1, Q2.
4. **Phone rules:** 47 CFR 64.1200(c), (d), (e), (f)(15) [R], the FTC rule's B2B exemption and registry fees [R], Florida 501.059 [R], Texas ch. 304 and ch. 302 [R] (closed after revision 3: ch. 302 has no business-to-business exemption, so no Texas sales calls until registration or counsel); a `phone` block, a "Do not call" outcome, registry checks for sales calls with a SAN (Renan-first 6), defaults in the packet.
5. **Feasibility:** filled in revision 4 from the measured sample (below).
6. **Forecast and gates:** a low, base and high funnel (about 2, 6 or 19 booked calls a month at full volume), time to the first booked call per Q3 option, pilot gates the system enforces, and a person-time budget (about an hour a day).
7. **Light audits to tiers:** ruled as EN414 (light mode, status `auto_done`, contract v2, automatic findings only for automatic tiers, full audits only on a positive reply or by choice, clean-up with the lead).
8. **Writing pipeline:** the structured editor (rows, bound facts kept, "Add a fact"), the exact canonical text and hash (footer excluded), a whole-email model pass with the subject, counsel-reviewed offer phrases tied to findings, the exact `no_callback` sentence, the capitalised-word allowlist, at least 30 variants per model class with the 3/n bound reported, and the `claimProblems` rules that apply.
9. **Contradictions:** test-call minutes are one variable (5 [A], the audit's figure, since the sample did not time calls); caps agree (25, 50, 100); one OAuth path (the Internal app for both scopes); OSM from Geofabrik extracts, not the public Overpass; CSLB conditions [R]; postal address [R].
10. **Blocks:** a named free-mail and ISP list never domain-blocked; "Do not contact" blocks address, own domain and phone; paused-mailbox follow-ups hold 5 business days, then end or move with `followup_colleague`.
11. **Lawyer packet:** person-recorded listing facts (Maps Additional Terms §2 [R]), test calls quoted in email with a true script, Apollo against Google's rule, tenant suspension, CCPA thresholds [R], each with a default.
12. **Deliverability:** M365 business and GoDaddy seeds added and seeds called an alarm; every threshold as counts with its reason; warm-up people and recipients named (or skipped, never faked); the verifier decision with its real reason.
13. **Costs:** a monthly table (revision 3 said about $51 at week 3 and $97 at full; since revision 4 cut the website finder the table reads **about $46 at week 3, $54 at pilot pace and $68 at full**, money only; with person time see "Cost per booked call, two figures").
14. **Mocks:** a "Mocks to draw" section with screens and states; drawing is the next agent's job.
15. **Dependencies:** a task table with sizes and lanes, a graph, one owner per shared function, and the two engine changes as named tasks (R6b-2 `ai_draft` outreach mode; R6c-2 the email step sending from the lead's mailbox).
- **Autonomous finding:** Overture Places (licences per source, CDLA Permissive 2.0 terms, monthly GeoParquet, admitted junk and duplicates [R]) and Foursquare OS Places (Apache 2.0, gated access, already inside Overture [R]) compared with state files and OSM; the default chain; a daily pipeline that queues only finished leads with their first email; an import runner with a spike to pick where it runs.

### Revision 8 (2026-10-25): critique 4 (scored revision 7 at 9/10) and Rulings EN424, EN425

1. **EN424, the sender's name (P1), as Renan decided on 2026-10-25 ("use just Trifecta for now"):** `company_name` is "Trifecta" in the intro and the footer, with the postal address; its company fact cites Renan's decision as the source, with Renan as confirmer, until an 865.09 registration replaces it; the send gate only checks that it is recorded and clean (`OB020` otherwise); the company-facts loader refuses a name with a banned word (tested with "Trifecta Credit Solutions" and "Trifecta Funding"); every other slot source (sender first name, area, trade, prospect name and domain, footer) is checked where it is created, so `OB_WORDS_FL` never needs an exception; Fla. Stat. 865.09 read and quoted (requirements, $50 fee, newspaper notice, the 5-year term, the exemption, and the risk of sending before registration); the registration is Renan-first item 0 with the open question of which legal entity sends; sender identification added to packet item 5.
2. **EN425, booked calls (P2):** until counsel answers on 501.603(1)(c), a booked discovery call is a video meeting with "or call us at {number}"; Trifecta dialing the prospect at the booked time sits behind the Florida calls setting (`OB019`, off); the cost (some prospects prefer to be called) is stated and counted in Results.

### Revision 7 (2026-10-25): critique 3 (scored revision 6 at 8.5/10) and Rulings EN419–EN421

1. **EN419 Florida Telemarketing Act (ch. 501 Part IV):** a Phone row quoting 501.603(1) and (3), 501.604(1) and (10), 501.605 ($1,500) and 501.611 ($50,000), read today on flsenate.gov [R]; the reading (a CRM service sold to businesses is probably outside "consumer goods or services") with the profit-or-investment limb and the email-then-call structure open for counsel; the default (the email pilot and prospect-booked calls proceed; listed funding, credit, income, profit and investment words refused by the Rules check; Trifecta-dialled sales calls into Florida (booked or not; EN428 C1) wait behind a Florida setting, off, `OB019`); packet item 7 extended; Q7 states the pilot's reliance; optional Renan-first item 13 (the Florida licence).
2. **EN420 Gate 2 timing:** judged on the gate cohort (the leads behind the first 1,000 sends) only after each has finished its sequence plus 10 business days [A]; the 80–89% pass rate when judged at the 1,000th send is stated as the reason; Sending today shows how many cohort leads are still waiting and the judging date.
3. **EN421 The company-subject rule:** a lexical, over-inclusive rule (company words anywhere in a sentence) with what such a sentence may be, its edge cases (including the `intro` phrase "I'm {sender_first_name} at {company_name}." and sentences about our own recorded actions), its fixtures, and a seventh model-eval class ("an unsupported claim about Trifecta", 30 variants) for claims a lexical rule cannot see.
4. **Mocks:** Screen decision 15 now lists the `results.html` pilot-gates block and the bounce limit (8 → 10 of 200), being fixed by the mocks pass.

### Revision 6 (2026-10-25): critique 2 (scored revision 5 at 8/10) and Rulings EN416–EN418

1. **EN416 Texas:** the ch. 302 row quotes 302.001(7)'s purchaser-response sentence; "email is outside ch. 302" is now a counsel question; Texas is an account setting, off by default: no Texas prospecting of any kind until Trifecta registers ($200 and $10,000 security) or counsel confirms in writing, and runs refuse Texas areas in words (`OB017`); the pilot is Florida-only (Tampa Bay HVAC and plumbing; Q7 rewritten); registration is required before Texas runs (Renan-first 12); packet item 7 extended. It never blocks the build.
2. **EN417 Gates:** gate 1 checks deliverability only; gate 2 is "at least 2 positive replies and at least 1 booked call in 1,000 sends", which a base-rate domain passes about 93% of the time (Poisson table); the strength-4 fallback's 24 person-hours are in the budget; cost per booked call shows money only and money plus person time at an hourly rate the owner sets (default $25 [A]).
3. **EN418 Words we did not check:** answers' free sentences follow the draft rule and a failed check blocks the send (reversing Screen decision 7's loosening); claims about Trifecta come only from a code-owned company-facts list with sources and confirmers; claim phrases (`intro`, `intro_local`, offers) are offered only when their fact exists, with the texts written out; company-fact claims joined packet item 5.
4. **Also:** the self-review's cost figures corrected; `place_records` readable only by Trifecta's own account (`OB018`); Screen decision 15 lists every stale mock item, fixed by the mocks pass.

### Revision 5 (2026-10-25): the mocks

The 8 mocks (`design/mocks/r6/`) are linked from "Screens", and the 15 gaps found while drawing them are decided in "Screen decisions (revision 5)": queues, by-hand Send, the opening rule, a preview that spends nothing paid, the account mode as a ceiling, the answer path through the gate, the account's business hours, clock-hour call-back watch, Promotions passing seed tests, the person-sourced licence fact, bulk moves, skip reasons into the seen ledger, no tool names on screen, the Results layout with a 100-lead minimum, and the undrawn screens drawn in the build. The body text that conflicted was updated to match.

### Revision 4 (2026-10-25): the measured sample and EN415

What changed:
1. **Feasibility filled:** every former [F] value is measured (or a named [A] where the sample could not measure: test-call and reviews minutes, reply rates, the Overture confidence cut-off).
2. **Pipeline corrected:** Overture is the discovery source; Florida's file (no phone) and TDLR's open data (no phone, no address; its full CSV is closed to robots) are confirm-only; TSBPE is the best licence source with the personal-record caveat; a free pre-screen (dead, parked, lead-gen pattern, national brand) runs before any audit; flagged sites go to a person, not the bin; the website finder is cut (4% verified); the reader opens the privacy page; SMS-only notices do not refuse; the MX check is mandatory; sister-domain and free-mail addresses are allowed; personal-looking addresses stay on the lead only; licence non-matches no longer drop a candidate.
3. **Caps and gates from the sample:** `AUDIT_LIGHT_MONTHLY_CAP` 1,000 with the pre-screen (about 400 sendable leads a month), raised to 2,000 only at full ramp; the yield gates (8 per 100 candidates; 40% of 100 qualified); bounces on a 3% baseline [A], slow at 4 and pause at 6 of the last 50, source stopped above 10 of 200.
4. **Forecast on measured rates:** supply is finite per area (about 200–380 sendable leads once for two cities and two trades), so runs carry a coverage plan and move through areas by themselves; free sources need about 2 metro-trades a month at pilot pace and about 4 at full ramp; booked calls about 3 a month at pilot pace and about 6 at full ramp (base), cost per booked call about $17 and $11.
5. **EN415 written in as decided:** free first; paid data an owner's per-run option with a required monthly budget and an account cap that refuse rather than overrun; the "Free sources are running low for this run" notice when a yield gate trips; the risk fence (outreach tenant only, `address_source = paid`, per-source bounce stops, no export, resale or LinkedIn use); the free-plus-paid forecast (more sendable per area, same booked calls under our caps, about $0.25–$0.63 per paid lead).

**Rating against the critic's dimensions** (honest; an independent reviewer scores next):

| Dimension | Rev. 2 (critic) | Rev. 5 (critic) | Rev. 6 (critic) | Rev. 7 (critic, critique 4) | Rev. 8 (self) | Why not higher |
|---|---|---|---|---|---|---|
| Legal and terms safety | 6 | 8 | 8.5 | 9 | 9 | The sender's name and the 865.09 risk are stated plainly; booked calls no longer meet 501.603(1)(c)'s literal words; counsel has answered nothing, and sending as "Trifecta" before registration is a known, accepted risk |
| Deliverability realism | 7 | 8.5 | 9 | 9 | 9 | Unchanged; placement and mailbox bounces stay unmeasured until a real send |
| Writing pipeline | 7 | 8.5 | 9 | 9 | 9 | Every slot source is checked against the word ban where it is created; the live-model eval has not run |
| Buildability | 6 | 8.5 | 9 | 8.5 | 9 | P1's contradiction is gone: `company_name` is "Trifecta" and can never carry a banned word, with a loader test; the Vercel spike is still open |
| Product value | 5 | 7.5 | 8 | 8 | 8 | Video-only booked calls may lose some prospects who want to be called (counted in Results); reply rates are still [A] |
| Honesty | 7 | 8 | 9 | 9 | 9 | The risk of sending before registration is quoted from the statute rather than assumed away |
| Completeness | 7 | 8.5 | 8.5 | 9 | 9 | P1 and P2 closed |

**Overall: 9/10.** The critique-4 contradiction (P1) is fixed and the optional hardening (P2) is in. What a 10 still needs is unchanged: counsel's written answers on packet items 4, 5 and 7 (now including Texas email-led calls, Florida Part IV and the company-fact claims), a 150-send pilot with the gates recalibrated from it, the live-model eval with its bounds in the ledger, Renan's review of the mocks, and a win-back consent measurement on a real client account.

## Sources (read 2026-10-25 unless marked)

- Google Maps Platform Terms: https://cloud.google.com/maps-platform/terms [R]; Service Specific Terms: https://cloud.google.com/maps-platform/terms/maps-service-terms [R]; Google Cloud AUP: https://cloud.google.com/maps-platform/terms/aup [R]; Google Maps Additional Terms: https://maps.google.com/help/terms_maps/ [R]
- Places policies: https://developers.google.com/maps/documentation/places/web-service/policies [R]; Review object: https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places [R]; data fields: https://developers.google.com/maps/documentation/places/web-service/data-fields [R]; pricing: https://developers.google.com/maps/billing-and-pricing/pricing [R]
- Overture: https://docs.overturemaps.org/attribution/, https://docs.overturemaps.org/guides/places/, https://docs.overturemaps.org/getting-data/, https://docs.overturemaps.org/schema/reference/places/place/, https://docs.overturemaps.org/guides/places/taxonomy/ [R]; CDLA Permissive 2.0: https://cdla.dev/permissive-2-0/ [R]
- Foursquare OS Places: https://docs.foursquare.com/data-products/docs/access-fsq-os-places, https://docs.foursquare.com/data-products/docs/places-os-data-schema, https://docs.foursquare.com/data-products/docs/fsq-os-places-release-notes, https://huggingface.co/datasets/foursquare/fsq-os-places [R]
- Florida DBPR: https://www2.myfloridalicense.com/construction-industry/public-records/ and https://www2.myfloridalicense.com/public-records-read-medisclaimer/ [R]
- Texas TDLR: https://data.texas.gov/api/views/7358-krk7.json [R]; TDLR programs: https://www.tdlr.texas.gov/ [R]; Texas Open Data Portal Resource Guide: https://dir.texas.gov/sites/default/files/Texas%20Open%20Data%20Portal%20Resource%20Guide.pdf [R]; TSBPE lists: https://tsbpe.texas.gov/free-licensee-list/ [R]; Florida electrical contractors: https://www2.myfloridalicense.com/electrical-contractors/public-records/ [R]
- California CSLB: https://cslb.ca.gov/onlineservices/dataportal/ListByClassification [R]; ca.gov use policy: https://www.ca.gov/use/ [R]
- OpenStreetMap: https://osmfoundation.org/wiki/Licence/Licence_and_Legal_FAQ, https://www.openstreetmap.org/copyright [R]; Overpass: https://dev.overpass-api.de/overpass-doc/en/preface/commons.html [R]; Geofabrik: https://download.geofabrik.de/north-america/us.html [R]
- Apollo: https://www.apollo.io/terms [R]; pricing page (plans, no prices shown): https://www.apollo.io/pricing [R]; trygtm pricing: https://trygtm.com/pricing [R]
- Feasibility sample: `r6-feasibility-sample.md` (same folder) [M]
- 47 CFR 64.1200: https://www.law.cornell.edu/cfr/text/47/64.1200 [R]; FTC TSR guide: https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule [R]; registry fees: https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-announces-2027-telemarketer-fees-access-national-do-not-call-registry [R]; Florida 501.059: https://www.flsenate.gov/Laws/Statutes/2025/501.059 [R]; Texas Bus. & Com. Code ch. 304 and ch. 302 (Texas Legislative Council): https://tcss.legis.texas.gov/resources/BC/htm/BC.304.htm and https://tcss.legis.texas.gov/resources/BC/htm/BC.302.htm [R]
- Google sender guidelines: https://support.google.com/a/answer/81126 [R]; FAQ: https://support.google.com/a/answer/14229414 [R]; Postmaster Tools: https://support.google.com/mail/answer/9981691 [R]
- Workspace AUP: https://workspace.google.com/terms/use_policy/ [R]; Gmail Program Policies: https://support.google.com/mail/answer/16734397 [R]; sending limits: https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace [R]; pricing: https://workspace.google.com/pricing [R]
- Internal apps: https://support.google.com/cloud/answer/13464323 [R]; restricted scopes: https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification [R]; Gmail scopes: https://developers.google.com/workspace/gmail/api/auth/scopes [R]
- Microsoft AUP: https://www.microsoft.com/en-us/microsoft-365/legal/docid12 [R]; Exchange limits: https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits [R]
- Resend: https://resend.com/legal/acceptable-use and receiving docs [R]; Postmark: https://postmarkapp.com/terms-of-service/ and inbound docs [R]; Instantly: https://instantly.ai/instantly-sending-policy [R]; GMass: https://www.gmass.co/g/terms and https://www.gmass.co/blog/coldsmtp-cold-email-sending-server/ [R]
- FTC CAN-SPAM: https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business [R]; 15 U.S.C. 7704: https://www.law.cornell.edu/uscode/text/15/7704 [R]; Yahoo: https://senders.yahooinc.com/best-practices/ [R]; RFC 8058: https://www.rfc-editor.org/rfc/rfc8058.html [R]; CCPA: https://cppa.ca.gov/faq.html [R]
- Not read today [S]: Overture trade category ids; DuckDB reading Overture and `.osm.pbf` inside Vercel; AI prices (code, verified 2026-10-14); PageSpeed price 0; M365 and GoDaddy seed prices; domain prices; Apollo pricing; SMTP probing and verifier limits; whether Workspace DKIM covers the unsubscribe headers; whether Gmail keeps a client-set Message-ID; TCPA artificial-voice ruling (repo CH). (Texas ch. 302 and 304, the Texas data terms, TSBPE and the trade coverage were closed to [R] after revision 3.)

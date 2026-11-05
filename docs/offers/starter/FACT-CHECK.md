# Fact-check: Starter offer kit

Checked October 7, 2026, by WebFetch of each cited page (plus primary rule text where a cited page was blocked). Scope: the 7 files in this folder and the headline numbers they borrow from `reports/Industry packs for universal CRM.md` and `docs/research/industries/job-estimate/{_shared,hvac,plumbing}.md`. Quotes are kept under 15 words. This is not legal advice.

## Summary

| Verdict | Claims |
|---|---|
| VERIFIED (source says the same number, population and year) | 68 |
| MISMATCH (corrected in the files) | 17 |
| SOURCE ADDED (was unsourced or "not confirmed"; now sourced) | 5 |
| UNREACHABLE | 0 left. Two cited pages were blocked (WSGR 403, Wipfli 429); both claims were verified against the primary rule instead (FCC 24-17; 12 CFR 1026.24) |
| NOT CHECKED (cited to internal notes only, no public source fetched) | 2 |
| OPEN (needs Renan's decision, wording not changed) | 1 |
| COMPUTED: arithmetic correct | 7 |
| COMPUTED: recomputed because an input changed | 4 |
| ASSUMPTIONS (labels kept or added; arithmetic checked) | 46 |

**The single biggest error:** the "66% hang up / 51% stop after one provider" pair. These are not in Invoca's 2026 call benchmark. They come from a separate Invoca survey of only 134 US and UK home-services buyers, and say something different: "51% would stop after one bad experience" and an unexplained "hang up 66%". The kit used 51% as the share of unanswered callers who never call back, which drove every ROI example. That factor is now **50% [assumption]**, and all ROI numbers were recomputed.

### Do NOT use these in front of customers (old wording; fixed in the kit, so delete any older copies, PDFs or drafted emails)

1. "66% of callers hang up when nobody answers" and "51% stop after trying one provider" (or "51% won't call back").
2. "Invoca, 70M+ home-services calls" (70M+ is Invoca's whole dataset across 10 industries).
3. Old ROI figures: HVAC 6.1 / 20.9 jobs, $1,526 / $7,326 / $7,851 revenue, $763 / $3,926 profit, 7.9x; plumber 3.7 / 6.8 jobs, $916 / $2,381 / $2,731, $458 / $1,366, 2.7x; "6 to 21 jobs, $1,500 to $7,300".
4. "HVAC leads cost $127.74 / $128" without saying it is Google search ads for AC installation and repair.
5. "Healthy maintenance programs renew 86%+" (the cited article has no such figure).
6. "Self-serve AI receptionists cost $25–$300 a month" (source says $25–$899).
7. "Unregistered business texts get filtered" (they are blocked).
8. "FTC review-rule fines up to about $52,000" (current maximum is $53,088).
9. "Quiet hours are 8am–8pm" stated as the law, and "3 messages per 24 hours in NJ".
10. **The gas-leak demo where the AI transfers the caller live to the tech.** Federal pipeline-safety guidance says not to use a phone near a gas leak. The AI now tells the caller to hang up and leave, then texts the tech.
11. "Any caller who hangs up gets a text" (in the default setup, callers who hang up while the shop's own phones ring never reach our line).
12. "Live in 7 days" including texting, and "texting approval takes 3–10 business days" (Twilio warns campaign vetting can take several weeks).
13. "The Air AI settlement imposed..." (it is a proposed order, in force once the court signs it).

### Still open: do not use until resolved

- **Missed-call text-back consent (lawyer).** CTIA treats a reply as "conversational" only when the consumer texted first. A text after a voice call is a business-first text. Counsel must confirm the legal basis before any client goes live with text-back.
- **Tagline "Every call answered, every missed caller texted back in under a minute"** (README line 3, sales-kit §0). The guarantee covers 98% of calls that reach our line, and the default setup misses hang-ups during the shop's own ringing. Renan decided 2026-11-05: "Calls your team can't pick up get answered, day and night."
- **HVAC 34% / plumbing 74% answer rates.** Only a secondary site shows them; Invoca's own text shows the 32%–74% range. Say "a secondary reading of Invoca's data", never "Invoca says HVAC answers 34%".

### Needs a lawyer

1. Missed-call text-back consent basis (TCPA, CTIA, Florida FTSA and other state laws).
2. Whether an AI answering an inbound call is outside the TCPA's robocall rules (kit's existing assumption).
3. Night-time text-backs to web forms in FL, OK, MD, NJ, TX.
4. The all-party recording-consent state list (from Wikipedia, secondary) and the single nationwide disclosure script.
5. Whether plain SMS counts as "online" under California B&P §17941 (the bot-disclosure law).
6. The exact gas-smell / CO script (owner, counsel and insurer), since it is safety advice.
7. The client agreement: guarantee and refund wording, DPA, no-earnings-claims language (FTC Air AI case).
8. PCI scope of call recordings that capture a card number (ask a PCI QSA; the kit's claim is from internal notes only).
9. Review requests when Growth turns them on (FTC rule plus Endorsement Guides on gating).

### Also found (not changed; Renan to decide)

- README lists "No EIN" under "Does not fit", but compliance-checklist §1 says Sole Proprietor registration is "Enough for Starter".
- README says skip shops that answer "90%+" of calls; sales-kit objection 2 says "95%+".
- The same errors live in files outside this folder, which this task did not touch: `_shared.md` (66%/51%, ~$52,000), `hvac.md` (86% renewals cited to Contracting Business; 51% in the ROI; gas escalation wording), `plumbing.md` (51%; plumbing ticket is now sourceable at $341), the Industry packs report (66%/51%, the 0.5–0.85 range built on them, AgentZap $25–$300), and `packs/` JSON that copies these inputs.

## Claims table

Labels: **S** = sourced (link in the kit), **A** = assumption, **C** = computed, **none** = no label in the kit.

### A. Market and problem numbers

| # | File(s) | Claim | Label | Source checked | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 1 | README, sales-kit, proposal, roi-calculator | 52% of home-services callers reach a person | S | [Invoca 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026) | VERIFIED | "52% of callers to home services businesses speak with a person." Marked (vendor). |
| 2 | README, sales-kit, proposal | The 52% is from "70M+ calls" | S | Invoca 2026 | MISMATCH | 70M+ calls is a dataset "spanning 10 industries"; home services is 9 sub-industries inside it. Reworded. |
| 3 | README, roi-calculator, delivery-stack; hvac.md, plumbing.md | HVAC ~34% answered, plumbing 74% | S (secondary) | [Stealth Agents](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026) | VERIFIED (secondary only) | Table shows "HVAC: 34%", "Plumbing: 74%". Invoca's text only says "ranging from 32% to 74%". Kept the secondary label. |
| 4 | README, roi-calculator, delivery-stack, sales-kit; _shared.md | CallRail: 14% of home-services calls missed (Jan 2025) | S (via _shared.md, no URL) | [CallRail, Jan 15, 2025](https://www.callrail.com/blog/callrail-releases-benchmark-report) | VERIFIED | Lists "home services (14%)"; based on 1.1M leads. Direct link and (vendor) added. |
| 5 | README, sales-kit, proposal; _shared.md, report | When nobody answers, 66% of callers hang up | S ("Invoca consumer survey, same report") | [Invoca Buyer Experience Report 2026](https://www.invoca.com/uk/reports/home-services-buyer-experience-report-2026) | MISMATCH | Not in the benchmark. Different report, 134 US and UK buyers, May 2026: "Home services (hang up) 66%", no "unanswered" context. Removed. |
| 6 | README, sales-kit, proposal; _shared.md, report | 51% stop after trying one provider | S | Same survey | MISMATCH | Source: "51% would stop after one bad experience" (n = 134). Reworded everywhere. |
| 7 | roi-calculator, proposal, sales-kit audit page; hvac.md, plumbing.md | 1 − r: 51% of unanswered callers won't call back | S (Invoca) | Same survey; [CallRail](https://www.callrail.com/blog/callrail-releases-benchmark-report) | MISMATCH | No source measures callbacks. Now **50% [assumption]** (the report's own HVAC example uses 50%); CallRail (vendor) says "up to 85%". All ROI examples recomputed (rows 101–104). |
| 8 | README, roi-calculator, proposal | 38% of digital-marketing calls are leads | S | Invoca 2026 | VERIFIED | "38% of calls from digital marketing are leads." Added: applying it to all calls is an [assumption]. |
| 9 | README, roi-calculator, proposal | 45% of leads convert on the call when answered | S | Invoca 2026 | VERIFIED | "45% of those leads convert on the call." AI matching humans stays an [assumption]. |
| 10 | README, sales-kit, proposal; hvac.md, report | HVAC leads cost $127.74 (~$128) | S (Search Sherpa citing LocaliQ) | [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/) (primary) | MISMATCH (scope) | $127.74 is the Google search-ad cost per lead for "Air Conditioning Installation & Repair", Apr 2024–Mar 2025, 3,200+ campaigns. Reworded; plumbing **$129.02** added. |
| 11 | README, roi-calculator, proposal | HVAC repair ~$350 | S (via Search Sherpa) | [HomeAdvisor](https://www.homeadvisor.com/cost/heating-and-cooling/repair-an-hvac-system/) | VERIFIED | National average "$350" (updated Jun 19, 2026). Linked to HomeAdvisor directly. |
| 12 | README, roi-calculator, proposal | Service call $100–$250 | S | HomeAdvisor (same page) | VERIFIED | "$100 to $250" for the initial service call. |
| 13 | README, roi-calculator, proposal | Replacement ~$7,500 | S | [HomeAdvisor](https://www.homeadvisor.com/cost/heating-and-cooling) | VERIFIED | "around $7,500 on average", most pay $5,000–$12,500 (Jun 17, 2026). |
| 14 | proposal | Maintenance plan $175–$263 (from $175–$350) | S | [Search Sherpa](https://thesearchsherpa.com/hvac-seo-cost/) citing HomeAdvisor | VERIFIED (secondary) | "HVAC maintenance service: $175 to $350." Midpoint $262.50. |
| 15 | roi-calculator, README; plumbing.md | No plumbing ticket sourced; HVAC $350 used as proxy | A | [HomeAdvisor plumber](https://www.homeadvisor.com/cost/plumbing/hire-a-plumber/) | SOURCE ADDED | "Hiring a plumber costs an average of $341" (range $182–$501). Plumber base V changed $350 → $341. |
| 16 | README; hvac.md, report | ServiceTitan holds ~62% of the top 500 HVAC/plumbing firms | S | [Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report) | VERIFIED | "312 of the 500 top HVAC/plumbing businesses use ServiceTitan." The page does not name the top-500 list. |

### B. Pricing benchmarks

| # | File(s) | Claim | Label | Source checked | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 17 | README | Report's Starter band $297–$497/mo, setup $0–$500 | A (in report) | Industry packs report, tier table | VERIFIED | Report: "**$297–$497 a month**, setup $0–$500" [assumption]. |
| 18 | README | HVAC pack Starter $497/mo + $1,500 setup | inference | hvac.md §4 | VERIFIED | Matches hvac.md. |
| 19 | README, proposal | Growth $1,497 + $2,500; Complete $2,997 + $5,000 | inference | hvac.md §4 | VERIFIED | Matches hvac.md (inside the report's $997–$1,997 and $2,497–$4,997 bands). |
| 20 | README | Agencies charge $1,500–$2,500 setup + $300–$450/mo for a "voice only" starter receptionist | S (vendor) | [Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent) | VERIFIED (clarified) | Tier is "Inbound answering, FAQs, message taking", no booking. Added Ciela's booking tier, $2,500–$4,000 + $450–$650/mo, since Starter books. |
| 21 | README; report | Self-serve AI receptionists $25–$300/mo (secondary) | S | [AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025) | MISMATCH | Article: "costs $25 to $899 per month"; most small businesses pay $109–$299 for 24/7 with booking. AgentZap sells an AI receptionist: relabeled (vendor). |
| 22 | README | $1M–$3M HVAC firms pay agencies $1,000–$2,500/mo | S (agency) | [SaaS Hero](https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/) | VERIFIED | $1M–$3M revenue: "$1,000–$2,500" monthly retainer. |
| 23 | README | $497 is ~10% above Ciela's range; a half to a fifth of agency retainers | C | Rows 20, 22 | C: OK | 497 ÷ 450 = 1.10; 497 ÷ 1,000 = 0.50; 497 ÷ 2,500 = 0.20. |

### C. Delivery stack: vendor prices and capabilities

| # | File(s) | Claim | Label | Source checked | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 24 | delivery-stack, onboarding | AI Employee Unlimited $97 per sub-account; unlimited Voice AI | S | [HighLevel AI pricing](https://help.gohighlevel.com/support/solutions/articles/155000006652); [GHL pricing](https://www.gohighlevel.com/pricing) | VERIFIED | "Unlimited Voice AI (inbound, outbound, and widget)"; updated Sep 28, 2026. |
| 25 | delivery-stack | AI Employee Growth $50 with 100 voice minutes | S | Same | VERIFIED | "100 Voice AI minutes (inbound, outbound, and widget usage combined)". |
| 26 | delivery-stack | Pay-per-use: engine $0.045/min, TTS $0.015–$0.170/min | S | Same | VERIFIED | "$0.045/min"; TTS $0.015 to $0.170 (ElevenLabs V3). |
| 27 | delivery-stack | "Phone System charges still apply to all phone calls regardless of plan" | S | Same | VERIFIED | Exact sentence on the page. |
| 28 | delivery-stack | Fair-use quote; no minute threshold | S | Same | VERIFIED | "Unlimited usage is subject to HighLevel's Terms of Service..." No threshold stated. |
| 29 | delivery-stack, compliance, onboarding | LC Phone: local $1.15, toll-free $2.15, inbound $0.01165 (incl. forwarding), outbound $0.0166, recording $0.0025, SMS $0.00747, carrier fees $0.0025–$0.0070 | S | [LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556) | VERIFIED | All figures match; updated Sep 29, 2026. |
| 30 | delivery-stack | Agency plans: Starter $97 (3 sub-accounts), Unlimited $297 (rebill at cost), Agency Pro $497 (rebill with markup) | S | [GHL pricing](https://www.gohighlevel.com/pricing) | VERIFIED | "Rebill Phone & Email (no markup)" vs "...with Markup". |
| 31 | delivery-stack | Snapshots carry Voice AI agents, Conversation AI, workflows, calendars | S | [Snapshots overview](https://help.gohighlevel.com/support/solutions/articles/48000982511-snapshots-overview) | VERIFIED | All four listed as snapshot assets. |
| 32 | delivery-stack | GHL Voice AI transfers on conditions; Appointment Booking action; warm transfer not confirmed | S | [Voice AI overview](https://help.gohighlevel.com/support/solutions/articles/155000003911) | VERIFIED | "transfer calls to human agents based on specific conditions you define". No mention of warm or outside-number transfer, as the kit says. |
| 33 | delivery-stack | Retell $0.055 + $0.045 + $0.015 + $0.015 = $0.13/min; LLM $0.0016–$0.16; number $2; 20 free concurrent, then $8 | S | [Retell pricing](https://www.retellai.com/pricing) | VERIFIED | All figures match ($0.16 is GPT 5.5). |
| 34 | delivery-stack | Retell cold, warm, agentic warm transfer; whisper; dynamic numbers | S | [Retell transfer docs](https://docs.retellai.com/build/single-multi-prompt/transfer-call) | VERIFIED | All three modes and the "Whisper Debrief Message" documented. |
| 35 | delivery-stack | Retell native GHL, Cal.com, Calendly; ServiceTitan via automation platform | S | [Retell integrations](https://www.retellai.com/integrations) | VERIFIED | ServiceTitan is labeled "Unofficial Connector" through an automation platform. |
| 36 | delivery-stack | Vapi component prices, $82–$129 per 1,000 min, Core $29 (10 concurrent, 5 numbers), Pro $999 min, SLA 99% / 99.9%, Twilio $0.014, Telnyx $0.0055 | S | [Vapi pricing](https://vapi.ai/pricing) | VERIFIED | All ranges match the page. |
| 37 | delivery-stack | Vapi blind (default) and warm transfers; phone or SIP; native Google Calendar tool | S | [Vapi call forwarding](https://docs.vapi.ai/call-forwarding); [Vapi Google Calendar](https://docs.vapi.ai/tools/google-calendar) | VERIFIED | Blind is default; check availability and create events. |
| 38 | delivery-stack, onboarding | Zapier Jobber: Create Client, Create Request, Create Job | S | [Zapier Jobber](https://zapier.com/apps/jobber/integrations) | VERIFIED | Six actions incl. those three. |
| 39 | delivery-stack, onboarding | Zapier Housecall Pro: only "Create Customer" | S | [Zapier HCP](https://zapier.com/apps/housecall-pro/integrations) | VERIFIED | "Operations published here: 3 (2 events, 1 function)". |
| 40 | delivery-stack | HCP full API on MAX; ServiceTitan production API paid add-on, revocable | S | [Supergood ST](https://supergood.ai/api-report-card/servicetitan); [Supergood HCP](https://supergood.ai/api-report-card/housecall-pro) | VERIFIED (vendor) | "production access sits behind a paid API add-on". Supergood sells API access. |
| 41 | README | GHL has no native export of conversation history | S | [HighLevel Ideas](https://ideas.gohighlevel.com/conversations/p/conversation-history) | VERIFIED (indirect) | A user feature request to export history, no status shown. Not an official HighLevel statement. |
| 42 | delivery-stack | Conversation AI ~$0.005 per reply | S (affiliate) | [NetPartners](https://netpartners.marketing/gohighlevel-voice-ai-conversation-ai-pricing-2026/) | VERIFIED | Short SMS response "~$0.002-$0.005"; kit uses the top. Affiliate disclosed. |
| 43 | delivery-stack | Agency plan share $59.40 / $29.70 / $11.88 at 5 / 10 / 25 clients | S | [Stack Insiders](https://www.thestackinsiders.com/blog/gohighlevel-pricing-reddit) | VERIFIED | Exact figures on the page. |
| 44 | delivery-stack, compliance | A2P via GHL: $22.50 (sole prop / low volume) or $64 (standard) | S | [GHL Scale Up](https://www.ghlscaleup.com/blog/a2p-10dlc-fees-explained) | MISMATCH (label) | $64 is "High Volume Standard"; low-volume standard is $22.50. Fixed; marked secondary. |
| 45 | compliance, delivery-stack | Extra campaign $15; monthly $1.50 / $2 / $10 | S | GHL Scale Up | VERIFIED (secondary) | Matches; page says verified against HighLevel docs, Sept 2026. |
| 46 | compliance | TCR brand $4.50 (from $4.00, Aug 1, 2025); vetting $41.50; campaign vetting $15 | S | [usagepricing](https://www.usagepricing.com/blueprint/activity/twilio-2025-08-01-price-change) | VERIFIED (secondary) | All three match. |
| 47 | delivery-stack | GHL minor outages every 2–4 weeks | "unverified" notes | Internal notes only | NOT CHECKED | Kit already labels it unverified. |

### D. Texting registration

| # | File(s) | Claim | Label | Source checked | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 48 | compliance, proposal | Unregistered business texts are filtered and surcharged | S | [Twilio error 30034](https://www.twilio.com/docs/api/errors/30034) | MISMATCH (understated) | "Twilio blocks messages to U.S. numbers" from unregistered 10DLC numbers. Fixed in both files. |
| 49 | compliance | Each client is its own brand, with the client's details | S | [Twilio ISV](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/onboarding-isv) | VERIFIED | "Use that customer's details rather than your own ISV's details." |
| 50 | compliance, onboarding | Brand fields incl. rep mobile in +1 format | S | [Twilio business info](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/collect-business-info) | VERIFIED | Phone in E.164 format, legal name as registered with tax ID. |
| 51 | compliance, onboarding | Description 40–4,096 chars; opt-in flow 40–2,049; 2–5 samples | S | Same | VERIFIED | "between 40 and 2049 characters"; "Minimum of two... Maximum of five". |
| 52 | compliance, onboarding | Privacy policy and SMS terms pages needed | A | [Twilio changelog](https://static1.twilio.com/en-us/changelog/a2p-10dlc-campaign-registration-will-require-privacy-policy-and-) | SOURCE ADDED | From June 30, 2026, campaigns without both URLs "will be rejected during campaign review". |
| 53 | compliance | Low-volume standard: up to 2,000/day to T-Mobile | S | [Twilio A2P](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc) | VERIFIED | "Up to 2,000 SMS segments and MMS per day to T-Mobile". |
| 54 | README, compliance | Sole prop: ~1,000 T-Mobile messages/day | S | Twilio sole-prop page (cited) / A2P overview | VERIFIED (citation fixed) | The cited page does not say it; the A2P overview does: "1,000 SMS segments and MMS per day". Link changed. |
| 55 | compliance | Sole prop: 1 campaign, 1 number | S | Twilio A2P overview; sole-prop page | VERIFIED | "One Campaign per Brand"; "only have one 10DLC phone number". |
| 56 | compliance, onboarding | Sole prop owner must answer OTP within 24 hours | S | [Twilio sole prop](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview) | VERIFIED | "respond to this OTP within 24 hours". |
| 57 | compliance, onboarding | Toll-free verification takes ~3 business days | S | [Twilio TFV](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding) | VERIFIED | "Twilio reviews TFV requests within three business days." |
| 58 | compliance | Unverified toll-free numbers cannot send SMS | S ("same source") | [Twilio error 30032](https://www.twilio.com/docs/api/errors/30032) | VERIFIED (source replaced) | Cited page only implies it. Error 30032: unverified or pending toll-free traffic blocked since Jan 31, 2024. |
| 59 | compliance | Business registration number not needed for sole props (TFV) | S | Twilio TFV | VERIFIED | "Required for all business types except SOLE_PROPRIETOR." |

### E. Legal and compliance

| # | File(s) | Claim | Label | Source checked | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 60 | compliance, sales-kit; _shared.md | AI voices are "artificial voice" under the TCPA since Feb 8, 2024 | S (WSGR) | [FCC 24-17](https://docs.fcc.gov/public/attachments/FCC-24-17A1.pdf) (WSGR returned 403) | VERIFIED | Released Feb 8, 2024: restrictions "encompass current AI technologies that generate human voices". Citation changed to FCC. |
| 61 | compliance | AI calls need prior express consent; written for telemarketing | S | [eCFR 64.1200](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-47?part=64&section=64.1200) | VERIFIED | (a)(1) prior express consent; (a)(2) written for telemarketing. |
| 62 | compliance | CTIA: conversational = implied consent; informational = express; a coupon can make it promotional | S | [CTIA Principles, May 2023](https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf) | VERIFIED | A coupon code "may place the message in the promotional category". |
| 63 | compliance, sales-kit | Text-back to someone who just called is conversational and "Allowed" | S (CTIA) | Same | MISMATCH (lawyer) | CTIA conversational applies when "a Consumer texts a Non-Consumer first". A text after a call is business-first. Row split; text-back marked pending counsel. |
| 64 | compliance | First text identifies the business and says "Reply STOP to opt out" | S | [Twilio Messaging Policy](https://www.twilio.com/en-us/legal/messaging-policy) | VERIFIED | Initial message must include "Reply STOP to unsubscribe" or equivalent. |
| 65 | compliance | Quiet hours 8am–8pm by default, 9am–8pm in CT | S (notes; LeadGen Economy) | eCFR 64.1200(c)(1); [LeadGen Economy](https://www.leadgen-economy.com/blog/state-mini-tcpa-laws-ftsa-otsa/) | MISMATCH | Federal is 8am–9pm. FL and MD 8–8; OK 8–9; CT 9–8; TX 9–9 Mon–Sat, noon–9 Sun. 8–8 relabeled as our policy [assumption]. |
| 66 | compliance | Max 3 marketing touches per 24h in FL, OK, MD, NJ | S | LeadGen Economy; [Kelley Drye](https://www.kelleydrye.com/viewpoints/blogs/ad-law-access/marylands-new-telemarketing-law-now-in-effect) | MISMATCH | FL and OK confirmed; MD confirmed ("three calls in a 24-hour period"). NJ: no such cap found. NJ removed. |
| 67 | compliance; _shared.md | TCPA class actions +95.2% to 1,052 in H1 2025 | S | [TCPAWorld](https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/) | VERIFIED | "1,052 TCPA class actions... compared to just 539"; data from WebRecon. |
| 68 | compliance, sales-kit | All-party recording states: CA, CT, FL, HI, IL, MD, MA, MT, NH, OR, PA, WA | S | [Wikipedia](https://en.wikipedia.org/wiki/Telephone_call_recording_laws) | VERIFIED (secondary; lawyer) | Matches, with qualifiers now in the kit: MT "requires notification only"; OR one-party for calls. |
| 69 | compliance | California law follows Californians from one-party states | S | Wikipedia | VERIFIED (secondary) | California Supreme Court, 2006. |
| 70 | compliance | Cal. B&P §17941: undisclosed bot online to push a sale is unlawful | S | [FindLaw §17941](https://codes.findlaw.com/ca/business-and-professions-code/bpc-sect-17941/) | VERIFIED (nuance) | Requires "intent to mislead"; disclosing it is a bot is a safe harbor. SMS coverage flagged for counsel. |
| 71 | compliance | FCC proposed start-of-call AI disclosure, Aug 2024 | S | [Brownstein](https://www.bhfs.com/insight/fcc-proposes-new-ai-generated-robocall-rules/) | VERIFIED | Voted Aug 7, 2024; disclosure "at the beginning of each call". Final-rule status not rechecked. |
| 72 | compliance | One opt-out confirmation within 5 minutes; effective Apr 11, 2025 | S | eCFR 64.1200(a)(12); [Womble](https://www.womblebonddickinson.com/us/insights/blogs/new-fcc-tcpa-consumer-consent-revocation-mandates-effective-april-11-2025) | VERIFIED | Sent "within five minutes" is presumed within consent; date from law-firm sources. |
| 73 | compliance | Opt-outs honored within 10 business days | S | eCFR 64.1200(a)(10) | VERIFIED | "not to exceed ten business days". |
| 74 | compliance | Virginia: opt-out kept 10 years, from Jan 1, 2026 | S (notes) | [Va. Code §59.1-514](https://law.lis.virginia.gov/vacode/title59.1/chapter44/section59.1-514/) | VERIFIED | "honored for at least 10 years". Start date from a secondary source. |
| 75 | compliance | Opt-out records kept at least 5 years | S (notes) | eCFR 64.1200(d)(3) | SOURCE ADDED | "must be honored for 5 years from the time the request is made". |
| 76 | compliance | Revoke-all rule delayed to Jan 31, 2027 | S | [Burr & Forman](https://www.burr.com/telephone-consumer-protection-act/the-fcc-delays-effective-date-of-tcpa-revoke-all-rule-until-january-31-2027) | VERIFIED | Delay ordered Jan 6, 2026. Description of the rule tightened. |
| 77 | compliance; _shared.md | FTC review rule in force since Oct 21, 2024 | S | [FTC Q&A](https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers) | VERIFIED | "went into effect on October 21, 2024". |
| 78 | compliance; _shared.md | Penalties up to about $52,000 per violation | S | [16 CFR 1.98(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-16?part=1&section=1.98) | MISMATCH | Current FTC Act §5(m)(1)(A) maximum is $53,088 (assessed after Jan 17, 2025). |
| 79 | compliance | Whether the rule covers review "gating" was not confirmed | none | FTC Q&A | SOURCE ADDED | Rule "does not contain a specific prohibition"; FTC says it "could violate the FTC Act" (16 CFR 255.2). |
| 80 | compliance | No incentives tied to positive reviews; no fake or AI reviews; no suppression | S | [FTC press release](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials) | VERIFIED | Rule bans these, incl. "AI-generated fake reviews". |
| 81 | compliance | Stripe-hosted card fields qualify for SAQ A | S | [Stripe PCI guide](https://stripe.com/guides/pci-compliance) | VERIFIED | Checkout and Elements integration: "SAQ A". |
| 82 | compliance | Card numbers in recordings pull the phone stack into PCI scope | S (notes) | Internal notes only | NOT CHECKED | Note added in the file; confirm with a PCI QSA. |
| 83 | compliance | Stating a payment triggers Reg Z disclosures | S (Wipfli) | [12 CFR 1026.24(d)](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-12?part=1026&section=1026.24) (Wipfli returned 429) | VERIFIED | "The amount of any payment" is a trigger term; APR must then be disclosed. Citation changed to the rule. |
| 84 | compliance; _shared.md | California: license number on all advertising | S (stale 2020) | [CSLB #20-21](https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf) | VERIFIED | Sept 17, 2020: license number "on all commercial vehicles and advertisements"; penalties $100–$5,000. |
| 85 | README, compliance, sales-kit, proposal, onboarding | Gas smell: AI says leave and call 911 from outside, **then transfers the caller live** | inference | [PHMSA](https://primis.phmsa.dot.gov/stakeholder-comms/emergencyresponse/); [CenterPoint](https://actioncenter.centerpointenergy.com/en-us/resources/what-should-you-do-if-you-smell-natural-gas) | MISMATCH (safety) | Leave-and-call-from-outside VERIFIED. But PHMSA lists using "a telephone or cell phone" near a leak as a thing to avoid. Gas/CO flow changed to: hang up, leave, text alert; no transfer. |
| 86 | compliance | HVAC and plumbing are not HIPAA businesses | none | [45 CFR 160.103](https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-45?part=160&section=160.103) | SOURCE ADDED | Covered entity = health plan, clearinghouse, or provider transmitting health data. |
| 87 | compliance, sales-kit | CAN-SPAM: $53,088 per email; opt-out within 10 business days; postal address; no B2B exception | S | [FTC CAN-SPAM guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) | VERIFIED | "penalties of up to $53,088"; "no exception for business-to-business email". |
| 88 | README, compliance; report | FTC sued Air AI Aug 25, 2025 over earnings claims and unhonored refunds | S | [FTC Aug 2025](https://www.ftc.gov/news-events/news/press-releases/2025/08/ftc-sues-stop-air-ai-using-deceptive-claims-about-business-growth-earnings-potential-refund) | VERIFIED | Claimed buyers would "earn back tens of thousands of dollars"; refunds "rarely" honored. |
| 89 | README | Mar 24, 2026 settlement imposed $18M judgment, $50,000 paid, bans false earnings claims | S | [FTC Mar 2026](https://www.ftc.gov/news-events/news/press-releases/2026/03/air-ai-its-owners-will-be-banned-marketing-business-opportunities-settle-ftc-charges-company-misled) | MISMATCH (minor) | It is a proposed stipulated order (force of law once the court signs). Bans "earnings claims without adequate substantiation" and business-opportunity sales. Reworded. |

### F. Option A (Growth) support claims and the kit's own product claims

| # | File(s) | Claim | Label | Source checked | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 90 | proposal; hvac.md | Healthy maintenance programs renew 86%+ | S (Contracting Business) | [Contracting Business, Sept 8, 2026](https://www.contractingbusiness.com/contracting-business-success/article/55397404/beyond-the-tune-up-rethinking-the-hvac-maintenance-agreement) | MISMATCH | No "86" anywhere in the article. A vendor quoted there says retention ran "roughly 65% to 75%". Removed; the 65–75% quote added as context. |
| 91 | proposal | Plan customers close new work at about 70% | S (vendor) | [ServiceTitan KPIs](https://www.servicetitan.com/field-service-management/kpis) | VERIFIED | Closing-rate benchmark: "Service agreement customer 70%". |
| 92 | README, proposal | Any caller who hangs up before talking to anyone gets a text in 60 s | none | delivery-stack.md §4 (the kit's own design) | MISMATCH (internal) | In the default setup, hang-ups while the shop's phones ring never reach GHL. Reworded to "anyone who reaches our line". |
| 93 | README §line 3, sales-kit §0 | "Every call answered, every missed caller texted back in under a minute" | none | Same | DONE | Renan 2026-11-05: the tagline is now "Calls your team can't pick up get answered, day and night." (README title, sales-kit §0 core line, proposal template). 
| 94 | sales-kit, proposal | Live in 7 days (incl. texting) | none | Row 57 timeline; [Twilio](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc/direct-sole-proprietor-registration-overview) | MISMATCH | Campaign vetting "might take several weeks". Now "calls live in 7 days; texting when carriers approve". |

### G. Computed figures

| # | File(s) | Claim | Label | Check | Verdict | Evidence or correction |
|---|---|---|---|---|---|---|
| 95 | delivery-stack, README | COGS $164.75; margin 66.9%; 56.8% with $50 support hour | C | Line-by-line sum | C: OK | 332.25 ÷ 497 = 66.85%; 282.25 ÷ 497 = 56.79%. |
| 96 | delivery-stack | Sensitivity: $194.44 / $146.92 / $176.06 / Retell peak $267.33 | C | Exact arithmetic | C: OK | Match exact (unrounded) math; 1-cent gaps vs rounded line items are immaterial. |
| 97 | delivery-stack | Retell $163.33 (67.1%); Vapi $151–$189 (62–70%); "within $2"; peak +$11 vs +$104 | C | Exact arithmetic | C: OK | 164.75 − 163.33 = $1.42; 800 × $0.01415 = $11.32; 800 × $0.13 = $104. |
| 98 | delivery-stack | GHL $50 plan ≈ $99 at 800 min | C | 50 + 700 × $0.07 | C: OK | $0.07 = $0.045 + $0.015 + LLM; the LLM ~$0.01/min is now labeled [assumption]. |
| 99 | README, roi-calculator, proposal | Break-even: 2.0 / 4.0 service calls, 1.4 / 2.8 repairs, 0.07 / 0.13 replacements, 15 and 7.5 months, "about three $350 repairs" | C | 497 ÷ V and 497 ÷ (V × 0.5) | C: OK (label fixed) | Arithmetic right. Added: $250 is the **top** of the $100–$250 service-call range; at $100 it takes five. The old line "conservative uses the bottom of each range" was wrong for V and was reworded. |
| 100 | proposal | Option A: $1,880 / $3,750; $220 / $660; A ≈ 3× B | C | 0.25 × 7,500; 300 × 5% ÷ 12 × 175; 1,497 ÷ 497 | C: OK | 1,875; 3,750; 218.75; 656.25; 3.01. |
| 101 | roi-calculator §3, proposal §2 | HVAC example | C | Recomputed with 1 − r = 50% | RECOMPUTED | Jobs 6.1 → **6.0**, 20.9 → **20.5**; R_calls $1,526 → **$1,496**, $7,326 → **$7,182**; total base $7,851 → **$7,707**; profit $763 → **$748**, $3,926 → **$3,854**; 7.9x → **7.8x**; 1.5x unchanged. |
| 102 | roi-calculator §4 | Plumber example | C | Recomputed with 1 − r = 50% and V = $341 | RECOMPUTED | Jobs 3.7 → **3.6**, 6.8 → **6.7**; R_calls $916 → **$898**, $2,381 → **$2,274**; R_web $350 → **$341**; total $2,731 → **$2,615**; profit $458 → **$449**, $1,366 → **$1,308**; 2.7x → **2.6x**; 0.9x unchanged. |
| 103 | README | "6 to 21 jobs, $1,500 to $7,300" | C | Row 101 | RECOMPUTED | **About 6 to 20 jobs, $1,500 to $7,200.** |
| 104 | proposal §2 | Example cells and method line | C | Row 101 | RECOMPUTED | Same numbers as row 101; method now says 50% is our assumption. |

### H. Assumptions (labels kept or added; none presented as fact)

| # | File(s) | Assumption | Note |
|---|---|---|---|
| A1 | README | 2–10 trucks fit | Kept |
| A2 | README, roi, delivery | 500 calls (HVAC), 300 (plumber) | Kept; HVAC pack uses 400, report 600 |
| A3 | delivery | 40% of calls reach the AI | Kept; sits between 14% and 48% benchmarks |
| A4 | delivery | 4-minute AI calls → 800 minutes | Kept; 200 × 4 = 800 |
| A5 | delivery | 20 transfers × 3 min | Kept; = 60 min |
| A6 | delivery, README | 800 text segments/month | Kept |
| A7 | delivery | 10 clients share the $297 plan | Kept |
| A8 | delivery | Zapier $5 share | Kept |
| A9 | delivery | Carrier fee average $0.0045 | Kept; inside the $0.0025–$0.0070 sourced range |
| A10 | delivery, onboarding | 4–6 build hours per client after the first | Kept |
| A11 | delivery | Switch to Retell if latency > ~1.5 s | Kept |
| A12 | delivery, onboarding, proposal | Forward after 4 rings | Kept |
| A13 | delivery | Changing the listed number has local-search side effects | Kept |
| A14 | README, proposal | Usage caps 1,500 min / 2,000 segments | Kept |
| A15 | README | Guarantee thresholds 98% / 95% | Kept; Renan decides |
| A16 | README, roi, proposal | 50% gross margin | Kept |
| A17 | roi, proposal | 30 / 20 web leads a month | Kept |
| A18 | roi | +5 points web-lead lift | Kept; report says do not quote HBR "7x" |
| A19 | delivery | 1 support hour at $50 | Kept |
| A20 | delivery | Weekly test-call cadence | Kept |
| A21 | sales-kit | List-building proxies (ads, 4–150 reviews, 24h) | Kept |
| A22 | sales-kit | 50 shops before outreach | Kept |
| A23 | sales-kit | ~30 cold emails a day per mailbox | Kept |
| A24 | sales-kit | Cold-call windows | Kept |
| A25 | sales-kit | Door-knock windows | Kept |
| A26 | sales-kit | Demo build 1–2 hours | Kept |
| A27 | compliance | One lawyer review is enough for the first wave | Kept |
| A28 | compliance | GHL-hosted policy pages acceptable to reviewers | Kept (row 52 adds that the URLs are required) |
| A29 | compliance | Toll-free looks less local | Kept |
| A30 | compliance | Night text-back is responsive, not a solicitation | Kept; lawyer |
| A31 | compliance | AI answering an inbound call is not an outbound call | Kept; lawyer |
| A32 | compliance | Opening line covers the recorded transfer leg | Kept; test in GHL |
| A33 | compliance | GHL has no automatic card-number redaction | Kept; verify |
| A34 | compliance | License number in SMS signature | Kept |
| A35 | compliance | Common A2P rejection causes | Kept |
| A36 | compliance, onboarding | A2P timeline: **revised** from 3–10 business days to 2–6 weeks | Twilio: vetting "might take several weeks"; Telphi (vendor): three to six weeks |
| A37 | roi, proposal, sales-kit, README | 1 − r = 50% won't call back (new) | Replaces the mismatched 51% |
| A38 | roi | 38% lead share applied to all calls (new label) | Source covers digital-marketing calls only |
| A39 | roi, proposal | AI books as well as a human (45%) | Kept |
| A40 | sales-kit | Many owners use a cell as the business line (new label) | Was unlabeled |
| A41 | sales-kit | After-hours emergencies usually pay more (new label) | Was unlabeled; no after-hours ticket sourced |
| A42 | sales-kit | Busy season is when the most calls get missed (new label) | Was unlabeled |
| A43 | proposal | Emergencies go to whoever answers first (new label) | Was unlabeled |
| A44 | compliance | 8am–8pm (9am CT) as our default window (relabeled) | Was presented as the rule |
| A45 | delivery | LLM ~$0.01/min on the $50 plan (new label) | Was implicit |
| A46 | onboarding, proposal | 30-second on-call timeout | Kept |

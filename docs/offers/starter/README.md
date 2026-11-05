# Starter offer: "Calls your team can't pick up get answered, day and night"

**One line:** We answer every call your team misses, day and night, and text back every missed caller and web lead within 60 seconds, so the job gets booked with you instead of the next shop on Google.

Labels used in this kit: a linked figure is **sourced**. **[assumption]** is an input we chose. **[computed]** is arithmetic on labeled inputs. **(vendor)**, **(agency)** and **(secondary)** mean the source sells the fix or reports someone else's data, so treat it as directional. As of October 7, 2026.

## Who it is for

| Fits | Does not fit (say no or offer something else) |
|---|---|
| Residential HVAC and/or plumbing shop in the US, **2–10 trucks** [assumption] | Shop that answers 90%+ of calls today (prove it with the audit first) |
| Owner or a small office answers the phone; nobody on the phone after hours or at lunch | Shop that is booked out for weeks and does not want more work |
| Pays for leads (Google Ads, Local Services Ads, Angi). Google search-ad leads cost about **$127.74 each** for AC installation and repair and **$129.02** for plumbing (US campaigns, Apr 2024–Mar 2025; [LocaliQ](https://localiq.com/blog/home-services-search-advertising-benchmarks/), ad seller) | Owner who wants AI to cold-call or cold-text homeowners (needs written consent; see [compliance-checklist.md](compliance-checklist.md)) |
| Offers emergency or after-hours service, or wants to | Large ServiceTitan shop with a staffed call center (ServiceTitan holds ~62% of the top 500 HVAC/plumbing firms; [Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report)). Offer Growth instead |
| Runs Housecall Pro, Jobber, Google Calendar or nothing | No EIN (texting is capped at 1,000 T-Mobile segments a day for sole proprietors; [Twilio](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)) |
| Has a website (needed for text registration) | |

## The problem in numbers

- **Only 52% of home-services callers reach a person** ([Invoca 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026), vendor; nine home-services sub-industries inside a 70M+-call dataset that spans 10 industries). A secondary reading of the same data puts HVAC at about **34%** answered and plumbing at **74%** ([Stealth Agents](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026), secondary; Invoca's own text gives only the 32%–74% range). CallRail measured a lower **14%** missed rate for home services ([CallRail, Jan 2025](https://www.callrail.com/blog/callrail-releases-benchmark-report), vendor; method differs).
- In a separate Invoca survey of 134 US and UK home-services buyers (May 2026), **51% said they would stop after one bad experience** ([Invoca Buyer Experience Report 2026](https://www.invoca.com/uk/reports/home-services-buyer-experience-report-2026), vendor, small sample). No source we found measures how many unanswered callers call a competitor instead; we assume half [assumption].
- **38% of calls from digital marketing are leads, and 45% of those convert on the call** when someone answers (Invoca 2026).
- A repair is worth about **$350**, a service call **$100–$250**, a replacement about **$7,500** (HomeAdvisor cost guides: [repair](https://www.homeadvisor.com/cost/heating-and-cooling/repair-an-hvac-system/), [replacement](https://www.homeadvisor.com/cost/heating-and-cooling), June 2026). A plumber visit averages **$341** ([HomeAdvisor](https://www.homeadvisor.com/cost/plumbing/hire-a-plumber/)).

What that means for a 5-truck HVAC shop with 500 calls a month [assumption]: between **about 6 and 20 extra booked jobs a month, worth about $1,500 to $7,200** [computed; conservative and base cases in [roi-calculator.md](roi-calculator.md)]. These are estimates. The real number comes from the shop's own call log.

## What they get (per location)

1. **24/7 AI voice receptionist.** Picks up every call your team does not answer, plus all after-hours calls. It says it is an AI assistant and that the call may be recorded. It collects name, address, problem, owner or renter, and urgency. It books a time window in your calendar, or sends the booking request to your office if you run ServiceTitan or Housecall Pro.
2. **Emergency escalation.** For the emergencies you define (no heat in freezing weather, burst pipe, sewer backup), it transfers the caller live to your on-call tech. If the tech does not pick up, it texts the details to the tech and the owner and tells the caller when to expect a call back. For a gas smell or CO alarm it does not hold the caller on the line: it tells them to hang up, leave and call 911 or the gas utility from outside, and texts the alert to the tech and owner (federal pipeline-safety guidance says not to use a phone near a gas leak; [PHMSA](https://primis.phmsa.dot.gov/stakeholder-comms/emergencyresponse/)).
3. **Missed-call text-back.** Any caller who reaches our line and hangs up before talking to anyone gets a text from your business within 60 seconds. (In the default setup, a caller who hangs up while your own phones are still ringing never reaches our line; see [delivery-stack.md §4](delivery-stack.md).)
4. **Instant reply to web-form leads.** Every form on your website gets a text (and email) reply within 60 seconds, and the AI keeps the conversation going until the job is booked or handed to your office.
5. **Owner reports.** A text summary after every AI call, and a monthly scorecard: calls answered, after-hours calls, bookings, emergency transfers, text speed.
6. **Done-for-you setup in 7 days.** We write the call script with you, register your business for texting, connect your calendar, and test it with you before it goes live ([onboarding-checklist.md](onboarding-checklist.md)).

**Texts and calls run on your own phone account.** Your business connects its own Twilio account and pays Twilio directly at Twilio's rates: about **$31 a month** for a typical 5-truck shop (number, call minutes, recording, texts and the texting-registration fee; [pricing.md §2.6](../pricing.md) [computed]). We register it for business texting with you. We never bill per text, call or minute.

**AI Plus is included:** up to **1,500 written replies and drafts and 300 receptionist minutes a month**. A call-heavy shop adds **AI Pro** (up to 5,000 replies and 1,500 minutes) for **$47 more a month**; a typical 5-truck shop answers about 800 minutes a month [assumption, [delivery-stack.md](delivery-stack.md) §5], so it takes AI Pro: $544 + about $31 to Twilio = **about $575 a month all-in** ([pricing.md §4](../pricing.md)). At the monthly limit nothing is billed: written replies pause until the 1st and calls go to your usual line.

Not in Starter (these are Growth or Complete): lead-to-paid-job tracking, the money-left-on-the-table scan and two-way sync with your field-service software (Growth); reactivation of old customers, content done for you and getting found in search (Complete). Review requests, reminders and estimate follow-up come with every package as each one goes live.

## Price

**$497 per location per month + $497 one-time setup per location.** Month-to-month after the pilot, 30 days' notice to cancel. AI Pro adds $47 a month. Annual prepay: 2 months free; setup is not discounted. (Approved by Renan on 2026-10-10 with the rest of [pricing.md](../pricing.md), for now and open to change.)

This price is delivery option A, on the Trifecta CRM. While a client is served inside its own GoHighLevel account instead (option B), it pays GoHighLevel directly and pays us a one-time build ($1,497 at Starter level) and an optional care plan ($297 or $697 a month); option C sells a single service such as the receptionist on its own ([delivery-stack.md](delivery-stack.md), [pricing.md §6](../pricing.md)).

| Benchmark | Figure | Source |
|---|---|---|
| Starter list price proposed in our research | $297–$497/mo, setup $0–$500 | [Industry packs report](../../../reports/Industry%20packs%20for%20universal%20CRM.md) [assumption in the report] |
| HVAC pack suggestion for Starter | $497/mo + $1,500 setup | [hvac.md](../../research/industries/job-estimate/hvac.md) (inference) |
| What agencies charge for a starter AI receptionist (inbound answering, FAQs, message taking; no booking) | $1,500–$2,500 setup + $300–$450/mo | [Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent) (vendor) |
| What agencies charge for an AI booking agent (inbound plus calendar and CRM booking) | $2,500–$4,000 setup + $450–$650/mo | [Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent) (vendor) |
| Self-serve AI receptionists the owner might compare | $25–$899/mo; "most small businesses pay $109–$299/month" for 24/7 coverage with booking | [AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025) (vendor) |
| What $1M–$3M HVAC firms already pay agencies | $1,000–$2,500/mo | [SaaS Hero](https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/) (agency) |
| Our cost to deliver on the Trifecta CRM | $103/mo, 79% gross margin; with AI Pro $133 at $544, 76% | [pricing.md §2.7, §4](../pricing.md) [computed] |

Why this price: $497 is the top of the report's Starter band and matches the HVAC pack. It is about 10% above Ciela's no-booking receptionist range and at the low end of Ciela's booking-agent range ($450–$650), and it also includes text-back and web-lead replies. The $497 setup is far below the $1,500–$2,500 market so the pilot is an easy yes. It is a half to a fifth of what these owners already pay marketing agencies.

**Break-even line: two recovered service calls a month ($250 each) pay the fee. One recovered replacement ($7,500) pays for 15 months** [computed; revenue, before the shop's own job costs. $250 is the top of HomeAdvisor's $100–$250 service-call range; at $100 it takes five. On gross profit at a 50% margin [assumption], it takes about three $350 repairs a month].

## The 14-day pilot

| When | What happens |
|---|---|
| Day 0 | Owner signs the pilot agreement and pays the $497 setup. |
| Days 1–7 | We build and test ([onboarding-checklist.md](onboarding-checklist.md)). Owner joins one 45-minute kickoff and one 20-minute test session. |
| Days 8–21 | Live for 14 days. Owner gets a text summary after every AI call. |
| Day 21 | 30-minute review of the call log together: calls the AI answered, after-hours calls, bookings, emergencies, text speed. We redo the ROI estimate with the shop's real numbers (labeled as an estimate). |
| Day 22 | **Continue:** $497/month starts today; the 14 live days are not billed. **Stop:** we switch the forwarding off with you, you keep a CSV of every contact and the call log, and you owe nothing more. |

If text registration is still pending at go-live, we start voice-only and extend the pilot by the days texts were not running.

## The guarantee (operating metrics only)

In any calendar month, measured from the system's own call and message logs, which the owner can see:

- **At least 98% of calls that reach our line are answered** (by the AI or transferred to a person), and
- **At least 95% of missed-call and web-form texts go out within 60 seconds.**

If we miss either one, **that month's fee is refunded in full.** During the pilot, missing either one refunds the setup fee. Calls that never reach our line because the shop's own phone forwarding was turned off are not counted.

The thresholds are a recommendation [assumption]. Renan decides them before the first sale, then honors them exactly as written.

## What we never promise, and why

We never promise revenue, booked jobs, or a return on the fee. Every revenue figure we show is a labeled estimate built from the owner's own numbers.

The reason is the FTC's Air AI case. The FTC sued Air AI on August 25, 2025 for selling AI-powered "business growth" with claims of earning back tens of thousands of dollars and refund guarantees it did not honor ([FTC, Aug 2025](https://www.ftc.gov/news-events/news/press-releases/2025/08/ftc-sues-stop-air-ai-using-deceptive-claims-about-business-growth-earnings-potential-refund)). The proposed settlement order announced March 24, 2026 (in force once the court signs it) carries an $18M judgment, largely suspended, with $50,000 to be paid, and bans the company and its operators from selling any business opportunity and from making earnings claims without adequate substantiation ([FTC, Mar 2026](https://www.ftc.gov/news-events/news/press-releases/2026/03/air-ai-its-owners-will-be-banned-marketing-business-opportunities-settle-ftc-charges-company-misled)). The research notes on this are in [compliance-and-hosting.md §9](../../research/cross-cutting/compliance-and-hosting.md).

The rules that follow from it (from the [report](../../../reports/Industry%20packs%20for%20universal%20CRM.md), "What the agency itself must never promise"):

1. Guarantee only what the system controls: answer rate and text speed.
2. Label every revenue projection as an estimate from the client's inputs.
3. Honor every refund promise exactly as written.

## Delivery now, our platform later

Trifecta has no GoHighLevel (GHL) agency account. Until our own receptionist ships, we deliver Starter with GHL Voice AI and Conversation AI inside the client's own GHL account (option B), or as a single service (option C) ([delivery-stack.md](delivery-stack.md)). When our own platform is ready, we move each client over. We will ask each client's permission and do the move for them. We keep data in the field names our industry pack uses ([_shared.md](../../research/industries/job-estimate/_shared.md)) so the move is a straight copy. GHL has no native export of conversation history ([HighLevel Ideas](https://ideas.gohighlevel.com/conversations/p/conversation-history)), so the migration pulls it through the API.

Upgrade path: Starter → Growth ($997/mo + $1,497 setup for HVAC and plumbing) adds AI Pro, lead-to-paid-job tracking, the monthly money-left-on-the-table scan with a review call, 2 outside software connections and 3 hours of changes a month → Complete ($2,297/mo + $2,997 setup) adds content done for you, getting found in Google and AI search, the hiring pack, reactivation runs, a third connection and 6 hours of done-for-you work a month, with same-day support (approved 2026-10-10, [pricing.md §4, §7.1](../pricing.md)).

## Files in this kit

| File | Use it for |
|---|---|
| [delivery-stack.md](delivery-stack.md) | Which tools, what they cost, our margin |
| [compliance-checklist.md](compliance-checklist.md) | What must be true before a client goes live |
| [sales-kit.md](sales-kit.md) | Missed-call audit, scripts, emails, DMs, demo, objections, follow-up |
| [roi-calculator.md](roi-calculator.md) | Questions to ask, formulas, worked examples |
| [proposal-template.md](proposal-template.md) | Fill-in Option A / Option B proposal |
| [onboarding-checklist.md](onboarding-checklist.md) | Signed to live in 7 days |

# High-ticket consult base pack (shared by law firms, real estate, insurance agencies, mortgage)

One "consult-funnel" base pack plus four thin overlays. Each overlay changes five things: stage gate, field set, guardrail prompt set, system-of-record connector, compliance flags. Stage lists are synthesized from vendor feature sets and regulatory gates. No survey of "typical" stage names was found.

## The shared business model

All four share one shape:

**New lead → Contacted → Qualified → Consult / Appointment → Proposal / Agreement → Signed / Closed → Post-close referral**

Each industry has **one regulatory gate that must be a hard stage**, plus a long-cycle nurture pipeline:

| Dimension | Law firm | Real estate | Insurance | Mortgage |
|---|---|---|---|---|
| Gate stage | Conflict check → engagement letter | Signed written buyer agreement before touring (NAR, since Aug 17, 2024) | Quote → bind (licensed producer) | Application / TILA disclosures with NMLS IDs |
| Recurring pipeline | None (referral / past client) | Sphere / home anniversary | **Renewal / X-date** | **Rate-watch refinance** |
| AI guardrail | No legal advice; "not yet a client" disclaimer | Fair-housing language and ad targeting | No coverage advice or binding by AI | No rates / payments without Reg Z disclosures |
| System of record | Clio / MyCase / Filevine / Smokeball | Follow Up Boss / BoldTrail / Lofty + MLS | AMS (Epic / EZLynx / AMS360 / HawkSoft / QQCatalyst) | LOS (Encompass / Arive) |
| Billing module | Core | No | No | No |
| Partner channel | Medical / CPA / attorney referrals | Lenders / title (RESPA) | Realtors / LOs / dealers | Realtors / builders (RESPA) |
| Outbound risk | Highest (ABA Rule 7.3 + TCPA) | TCPA + Fair Housing | TCPA (lead-vendor consent) | TCPA + Reg Z + GLBA |

## Base pipelines

1. **Intake / sales** (overlay adds the gate stage): New Lead → Contact Attempted → Contacted → Qualified → [Gate] → Consult Scheduled → Consult Held → Proposal / Agreement Sent → Signed / Closed → Handed to System of Record → Post-close.
2. **Long-cycle nurture:** for not-ready leads (6–24 months in real estate; estate planning; pre-approved buyers).
3. **Past client / referral:** Closed → Review Request → Referral Ask → Anniversary touches.
4. **Referral partner:** Partner Identified → Intro → Active Referrer. Fee tracking only where rules allow; RESPA §8 for settlement services.

## Base module fit

| Module | Base call |
|---|---|
| 1 Core CRM | Core: intake pipeline + partner records |
| 2 Inbox | Core: SMS, email, chat and calls |
| 3 AI agents | Core: speed to lead, missed-call answering, qualification, booking. **Collects and routes; never advises** |
| 4 Campaigns | Core: nurture, reactivation, referrals, reviews |
| 5 Attribution | Core: source → signed / closed revenue (insurance: optional / core) |
| 6 Website + intake | Core for law, insurance and mortgage; optional for real estate (IDX sites come from the CRM vendor) |
| 7 Calendar | Core for law, real estate and mortgage; optional for insurance |
| 8 Billing | **Law only** (retainers, consult fees, flat fees; trust-account caveat). Not needed elsewhere: commissions and fees settle at closing or via the carrier |
| 9 Integrations | Core: the industry system of record (Clio, FUB, AMS, LOS) matters, not POS, payroll or access control |

## Shared pain points

- **Speed to lead and missed calls.** Best documented in law: in Clio's 2024 mystery shop only 40% of firms answered the phone and 33% answered email.
- **Long nurture cycles.** First-time buyers fell to 21% of purchases and their median age reached 40 (NAR 2025).
- **Tech under-use.** 7% of law firms and 7% of real estate agents use chatbots for lead capture.
- **Recurring-revenue leakage:** insurance renewals and mortgage refinance recapture.
- **Reviews and referrals** from closed clients.

## Shared custom fields

| Field | Record | Type |
|---|---|---|
| Lead source / referral source | Contact | Select / lookup |
| Qualified? + disqualification reason | Contact | Boolean + select |
| Consent for calls / texts | Contact | Boolean + **timestamp + IP + form wording + seller named** |
| Communication preference | Contact | Multi-select |
| Consultation / appointment date | Deal | Datetime |
| Agreement sent / signed | Deal | Datetime |
| System-of-record ID (matter, MLS, AMS client, LOS loan #) | Deal | Text (sync key) |
| Referral partner | Deal | Lookup |
| Closed value (fee / GCI / premium / loan amount) | Deal | Currency |

## Shared ROI drivers (formulas)

- **Missed calls / speed to lead** = inquiries × missed share × share lost to competitors × qualify rate × close rate × value per client
- **Extra closings** = extra deals per period × value per deal (÷ 12 for monthly)
- **Recurring recapture** = book size × extra retention or recapture rate × value
- **Hours saved** = hours × hourly cost
- **Software consolidation** = CRM replaced (FUB $69/user, AgencyZoom $99–$349)

Value per client was **not sourced** for law, insurance or mortgage: case fees, commissions and LO comp were research gaps. Each of those files labels these as assumptions to replace with the client's own numbers.

## Base offer tiers

| Tier | Modules | Job it does |
|---|---|---|
| **Starter** | 1, 2, 3 (AI voice receptionist + instant text / chat reply), 4 (review requests), 9 (CSV) | Never miss an inquiry |
| **Growth** | Starter + qualification intake with the gate stage, 6 (intake / quote forms), 7 (consult booking), 4 (nurture + reactivation), 5 (source-to-revenue) | Convert and nurture |
| **Complete** | Growth + system-of-record connector (Clio / FUB / AMS / LOS), recurring pipeline (renewal / refi / sphere), referral-partner pipeline, back-office agent, 8 (law only) | Run the front office end to end |

Price benchmarks:

- **Agency retainers for these four industries were not sourced.** The web-search budget ran out.
- Verified software anchors:
  - GoHighLevel $97 / $297 / $497 (+$50–$97 per sub-account for the AI Employee).
  - Follow Up Boss $69/user to $1,000/mo.
  - AgencyZoom $99–$349/mo.
  - AMS from ~$129/user to ~$500/mo.
- Generic AI-agency packages: $1,500–$5,000 setup plus $300–$1,500/mo per client (Ciela; DigitalAgencyNetwork summaries).

## Base AI agent script

**Jobs:**

- Answer every call and form within minutes, 24/7.
- Run structured intake (collect, don't advise).
- Capture consent with evidence.
- Book consults.
- Explain next steps and how fees work, using approved copy. Firms fail on clarity: only 18% of law-firm email replies stated next steps and cost.
- Nurture not-ready leads.
- Chase documents.
- Send status updates.
- Request reviews and referrals.

**Must never:**

- Give legal, coverage, tax or lending advice.
- Imply a client relationship has formed.
- Bind coverage.
- Quote rates or payments without required disclosures.
- Ask about or act on protected characteristics.
- Place AI outbound calls without prior express consent (written, for marketing).
- Pay or promise anything of value for referrals where the rules forbid it.

## Base compliance flags

- **TCPA:**
  - AI voices are "artificial voice" (FCC, Feb 8, 2024).
  - The FCC one-to-one consent rule was vacated by the 11th Circuit (*Insurance Marketing Coalition v. FCC*, Jan 24, 2025). Single consents covering multiple sellers remain usable under the prior regime, which matters for lead-buying insurance, mortgage and law firms.
  - Store consent evidence per contact (timestamp, IP, form wording, seller named). Honor revocations across channels.
- **FTC review rule.**
- **GLBA Safeguards Rule** (insurance and mortgage): written infosec program, qualified individual, encryption, MFA, vendor oversight. Breaches affecting 500+ consumers must be reported to the FTC within 30 days (since May 2024).
- **RESPA §8 / Reg X 1024.14** (real estate and mortgage): no fee, kickback or thing of value for settlement-service referrals. Co-marketing must be fair-market-value for services actually performed.

## Base KPIs

- Leads by source.
- Speed to first response (median; % under 5 minutes).
- Answered-call rate.
- Contact rate.
- Qualified rate.
- Consults booked / held.
- Consult → signed %.
- Cost per signed client.
- Referral-source ROI.
- Review count.

## Sources

- https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf
- https://www.law.cornell.edu/cfr/text/12/1026.36
- https://www.agencyzoom.com/pricing
- https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/
- https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help
- https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/
- https://www.nar.realtor/research-and-statistics/research-reports/highlights-from-the-profile-of-home-buyers-and-sellers
- https://www.gohighlevel.com/pricing
- https://www.followupboss.com/pricing
- https://www.quotesweep.com/blog/ams-comparison-2026
- https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent
- https://digitalagencynetwork.com/ai-agency-pricing/
- https://www.akingump.com/en/insights/ai-law-and-regulation-tracker/fcc-issues-declaratory-ruling-on-ai-generated-voice-robocalls
- https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule
- https://www.zwillgen.com/privacy/tcpa-lead-generation-rules-nixed-by-11th-circuit/
- https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act
- https://www.law.cornell.edu/cfr/text/12/1024.14

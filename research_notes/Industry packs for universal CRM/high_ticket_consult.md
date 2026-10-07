# High-ticket consultation businesses: law firms, real estate, independent insurance, mortgage (US, solo to ~50 staff) — CRM + AI industry-pack research

Research date: 2026-10-07. Research constraint note: the session's shared web-search budget ran out partway through, so several items (agency pricing, per-deal values, some compliance updates from 2025-2026) could not be sourced and are listed under Gaps instead of guessed. Sections marked "Inference" are pack-design recommendations derived from the cited facts, not facts themselves. Data older than 2024 is flagged with its year.

Industry abbreviations used below: LAW = law firms (PI, family, estate planning, immigration, criminal defense); RE = real estate agents/small brokerages; INS = independent P&C/life-health agencies; MTG = mortgage brokers/loan officers.

## 1. Pipeline: stages from inquiry to close to referral, plus second pipelines

### Takeaway
All four share one shape (New lead → Contacted → Qualified → Consult/Appointment → Proposal/Agreement → Signed/Closed → Post-close referral), but each has one regulatory gate that must be a hard stage: conflict check + engagement letter (LAW), signed written buyer agreement before touring (RE, since Aug 17, 2024), quote/bind (INS), and application/TILA disclosures carrying NMLS IDs (MTG). Every industry also needs a long-cycle nurture pipeline, and INS/MTG need a recurring pipeline (renewals, refinance watch).

### Cited Findings
- RE: Since Aug 17, 2024, NAR rules require MLS participants working with buyers to sign a written agreement with the buyer before touring a home; offers of buyer-broker compensation are prohibited on the MLS (they can still be negotiated off-MLS). NAR pays $418M over about 4 years. — [NAR settlement FAQ](https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf); [REALMLS summary](https://www.realmls.com/NAR-settlement/)
- RE: "Working with a buyer" includes identifying properties, negotiating, and presenting offers, so the agreement gate applies early in the funnel. — [NAR settlement FAQ](https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf)
- MTG: Reg Z §1026.36(g) requires the loan-originator organization's name and NMLSR ID, and the individual LO's name and NMLSR ID, on the credit application, the TILA disclosures, the note/loan contract and the security instrument. — [12 CFR 1026.36 (LII)](https://www.law.cornell.edu/cfr/text/12/1026.36)
- INS: AgencyZoom (the leading insurance sales CRM) packages separate sales, renewal automation, service center and referral-tracking workflows, so separate sales, renewal and service pipelines are the market norm. — [AgencyZoom pricing/features](https://www.agencyzoom.com/pricing)
- LAW: Clio's 2024 mystery shop asked firms about fees, procedures, experience and consultation availability, and only 18% of email responders clearly stated next steps and cost. The consult-booking and fee-disclosure step is where firms fail. — [2Civility on Clio 2024 LTR](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/); [ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)
- RE: Real estate CRMs fire `peopleStageUpdated` webhooks (Follow Up Boss), so the stage is the core sync object for migration. — [Follow Up Boss webhooks](https://docs.followupboss.com/reference/webhooks-guide)

### Inferences (proposed pack pipelines)
**LAW: "Intake" pipeline** (sub-variant by practice area):
New Inquiry → Contact Attempted → Contacted → Intake Screening (qualified / not-a-fit) → Conflict Check Pending → Conflict Cleared → Consultation Scheduled → Consultation Held → Fee Agreement / Engagement Letter Sent → Retained (Signed) → Handed Off to Case Mgmt (Clio/MyCase/Filevine) → Closed/Won.
Lost reasons: Declined by firm, Conflict, Statute expired, Hired other counsel, No response, Referred out.
- PI variant: add "Medical Treatment Confirmed" and "Liability/Insurance Verified" before the consult. Retainer = contingency agreement.
- Criminal defense: add "Court Date Captured". The cycle is very short (hours to days), so the speed stage matters most.
- Immigration: add "Eligibility Screening" and "Document Checklist Sent".
- Estate planning: Consultation → "Design Meeting" → "Signing Ceremony" (flat-fee packages). The nurture is long.
- Family law: add "Retainer Deposit Paid" (Stripe deposit). Opposing-party name is needed for the conflict check.
Second pipelines: (a) Long-cycle nurture (estate planning, not-ready family matters); (b) Referral partner pipeline (other attorneys, chiropractors/medical for PI, CPAs/financial advisors for estate planning); (c) Past-client review/referral (matter closed → review request → referral ask); (d) Declined/referred-out (track referral fees where the rules allow).

**RE: "Buyer" and "Seller/Listing" pipelines**
Buyer: New Lead → Attempted → Connected → Qualified (timeline/budget/pre-approval) → Buyer Agreement Sent → **Buyer Agreement Signed** (hard gate before "Showing") → Showing → Offer Submitted → Under Contract → Closed → Post-close.
Seller: New Lead → Connected → Valuation/CMA Sent → Listing Appointment Set → Listing Agreement Signed → Active Listing → Under Contract → Closed.
Second pipelines: (a) Long-term nurture (6-24 month buyers/sellers; drip + AI re-engagement); (b) Sphere/past-client (home-anniversary, annual CMA, referral asks); (c) Agent-to-agent referral (outbound/inbound referral fee tracking); (d) Lender/vendor partner pipeline (RESPA-sensitive, see Q8).

**INS: "New Business" pipeline**
New Lead → Contacted → Info Gathered (drivers/vehicles/property or business details) → Quoting (rater) → Quote Presented → Follow-up → Bound/Sold → Policy Issued (sync to AMS) → Cross-sell Opportunity.
Second pipelines: (a) **Renewal/X-date pipeline** (stages keyed to days-to-renewal: 90/60/30/Renewed/Lost); (b) X-date prospect nurture (the prospect's current-policy expiration date with a competitor); (c) Cross-sell/round-out (mono-line → multi-line); (d) Service pipeline (endorsements, claims assist); (e) Referral partner (realtors, auto dealers, mortgage LOs).

**MTG: "Purchase/Refi Loan" pipeline**
New Lead → Contacted → Pre-qualification → Application Started → Credit Pulled → **Pre-approved** (letter issued) → Under Contract (property identified) → Submitted to Processing/LOS → Underwriting → Conditional Approval → Clear to Close → Funded/Closed → Post-close.
Second pipelines: (a) **Rate-watch/refinance** pipeline (closed loans with note rate above a set threshold vs. current market); (b) Long-cycle pre-approval nurture (pre-approved, not yet under contract); (c) Realtor/builder referral-partner pipeline (RESPA-sensitive); (d) Past-client (anniversary, HELOC, purchase-again).

### Gaps
- No primary survey found that lists the "typical" stage names firms use. The stages above are synthesized from vendor feature sets and regulatory gates.

## 2. Key custom fields on contact and deal records (with field types)

### Takeaway
Each pack needs about 15-30 fields. The compliance-critical ones are: statute-of-limitations date and conflict-check status (LAW); buyer-agreement status/date and agreement type (RE); policy type, carrier, X-date/renewal date and premium (INS); NMLS ID, loan amount, loan purpose, rate-lock expiration and consent records (MTG). In all four, store TCPA consent evidence (timestamp, source, wording) as fields.

### Cited Findings
- RE: Follow Up Boss's `peopleUpdated` webhook covers name, emails, phones, address, **price** and background. These are the standard RE contact attributes to map in a migration. — [FUB webhooks](https://docs.followupboss.com/reference/webhooks-guide)
- LAW: Clio Manage exposes matters, contacts, activities, bills, calendar entries, documents and tasks via a REST/JSON API with webhooks. "Matter" is the deal-equivalent object to sync. — [Clio API reference](https://docs.developers.clio.com/clio-manage/api-reference/); [Clio webhooks guide](https://docs.developers.clio.com/guides/clio-manage/webhooks/)
- LAW: Lawmatics' API covers contacts, matters, activities and form submissions (intakes), and its webhooks cover matter status changes, invoice payments, document signatures and contact updates. — [Lawmatics Open API](https://help.lawmatics.com/en/articles/10699983-lawmatics-open-api)
- INS: HawkSoft's Partner API reads client, contact, policy, coverage, vehicle and driver data, and can write log notes, attachments and payment receipts back. This is the canonical INS data model. — [HawkSoft Partner API / AgencyZoom](https://support.agencyzoom.com/en/articles/4309169-hawksoft-integration); [partner.hawksoft.app](https://partner.hawksoft.app)
- MTG: Encompass APIs expose Loan (field values), eFolder (documents), Contacts (borrower and business contacts), Custom Data Objects and Webhooks for loan events. — [ICE Encompass Developer Connect](https://mortgagetech.ice.com/resources/encompass-developer-connect)
- MTG: NMLSR IDs of the organization and the individual LO are legally required on four loan documents. — [12 CFR 1026.36 (LII)](https://www.law.cornell.edu/cfr/text/12/1026.36)

### Inferences (proposed field sets; type in brackets)
**LAW (contact + matter)**
- Practice area [single-select: PI, Family, Estate Planning, Immigration, Criminal Defense, Other]; Case type/sub-type [dependent select, e.g. PI: auto, truck, slip-and-fall, med-mal, dog bite; Family: divorce, custody, support; Crim: DUI, drug, felony, misdemeanor; Immigration: family petition, asylum, removal defense, naturalization, employment visa; EP: will, trust, probate]
- Incident/arrest/event date [date]; **Statute-of-limitations date** [date, computed or entered; drives alerts]; Jurisdiction/state + county [select]; Court date [date] (criminal/family)
- **Conflict check status** [select: Not started / Pending / Cleared / Conflict found]; Adverse/opposing party names [multi-text]; Related parties [multi-text]
- Injury severity / treatment status [select] (PI); Insurance carrier and policy limits [text/currency] (PI); At-fault/liability notes [long text]
- Estimated case value [currency]; Fee type [select: contingency %, flat, hourly, hybrid]; Contingency % [number]; Retainer amount [currency]
- Immigration status/country of citizenship [select/text] (sensitive); Prior counsel [boolean/text]
- Lead source [select] + referral source [lookup]; Qualified? [boolean] + disqualification reason [select]
- Consent/communication preference [multi-select]; "Not yet a client" disclaimer acknowledged [boolean + timestamp]
- Consultation date [datetime]; Engagement letter sent/signed [datetime]

**RE (contact + deal)**
- Client type [select: Buyer, Seller, Buyer+Seller, Renter, Investor]; Timeline [select: 0-3, 3-6, 6-12, 12+ months]
- Price range min/max [currency]; Areas/ZIPs [multi-select]; Beds/baths/property type [number/select]
- **Pre-approval status** [select: None, Pre-qualified, Pre-approved] + lender [lookup to partner] + pre-approval amount [currency] + expiration [date]
- **Buyer agreement status** [select: Not sent, Sent, Signed, Expired] + signed date [date] + agreement type/term/compensation terms [select/number/text] (NAR 2024 gate)
- Listing agreement signed date [date]; List price / contract price [currency]; Contract date / closing date [date]; Commission % / GCI [number/currency]
- Home to sell first? [boolean]; Current address + purchase anniversary [date] (for sphere nurture)
- MLS ID / property address [text]; Lead source [select: Zillow, Realtor.com, IDX site, sphere, open house, social]
- Fair-housing-safe notes guidance: avoid fields recording protected characteristics (see Q8)

**INS (contact/household + policy + opportunity)**
- Line of business [select: Personal, Commercial, Life, Health/Medicare, Benefits]; **Policy type** [select: auto, home, renters, umbrella, BOP, GL, WC, commercial auto, cyber, flood, life, ...]
- Current carrier [text]; **X-date / renewal date** [date]; Current premium [currency]; Quoted premium [currency]; Written premium / commission [currency]
- Drivers count, vehicles count [number]; Property year built/roof year [number] (PL); Business class/NAICS, revenue, employees, payroll [select/number] (CL)
- Policy number [text]; AMS client ID [text, sync key]; Producer/CSR assigned [user]
- Lines held (for cross-sell scoring) [multi-select]; Household/account [relation]
- Referral source (realtor, LO, dealer) [lookup]; Consent for calls/texts [boolean + timestamp + source]

**MTG (borrower + loan)**
- Loan purpose [select: Purchase, Rate/Term Refi, Cash-out Refi, HELOC, Reverse]; Loan program [select: Conventional, FHA, VA, USDA, Jumbo, Non-QM/DSCR]
- **Loan amount** [currency]; Purchase price / property value [currency]; LTV [number, computed]; Down payment [currency]
- **Credit band** [select: <620, 620-679, 680-739, 740+] (self-reported pre-pull); Annual income / DTI [currency/number]; Employment type [select: W-2, self-employed]
- Occupancy [select: primary, second home, investment]; Property type/state [select]
- Pre-approval issued date / expiration [date]; Rate-lock date + **lock expiration** [date]; Note rate [number]; Closing/funding date [date]
- Current rate & lender on existing mortgage [number/text] (refi watch); Closed-loan rate [number] for rate-drop triggers
- LOS loan number (Encompass/Arive) [text, sync key]; LO NMLS ID and company NMLS ID [text, auto-inserted in templates]
- Buyer's agent [lookup to partner] (referral-partner tracking); GLBA privacy notice delivered [datetime]; TCPA consent [boolean + timestamp + wording]

### Gaps
- Could not verify a vendor-published field list for Lofty, BoldTrail/kvCORE, Arive or Total Expert. Search budget was exhausted.

## 3. Software used today (systems of record + CRMs), market share, API/export (migration + sync targets)

### Takeaway
LAW: Clio is the clear leader in solo/small, with an open, well-documented OAuth API and webhooks. MyCase, Smokeball and Filevine APIs are gated or restricted, and Lawmatics is the leading intake CRM with an open API on request. RE: Follow Up Boss (solo/teams) and BoldTrail/kvCORE (brokerages) dominate, with FUB the most open (documented API + webhooks). INS: Applied (Epic + EZLynx) and Vertafore (AMS360, QQCatalyst, AgencyZoom) dominate; APIs are mostly partner-gated (HawkSoft, Applied). MTG: ICE Encompass is the dominant LOS with a broad open API (Developer Connect). Independent CRMs (Total Expert, BNTouch, Jungo) sit on top of it. Hard market-share numbers are scarce and mostly vendor-sourced.

### Cited Findings
**LAW**
- ABA 2024 Legal Technology Survey: AI-based tool use was 46% at firms with 100+ attorneys, 30% at 10-49 attorneys and 18% among solos. — [ABA 2024 Practice Management TechReport](https://www.americanbar.org/groups/law_practice/resources/tech-report/2024/2024-practice-management-techreport) (via search snippet; page returned 403 to fetcher)
- Clio is "one of the leading tech platforms used by firms overall, with about 15% using it". Low confidence on what the 15% measures. — [ABA Journal](https://www.abajournal.com/web/article/clio-a-global-ai-leader-is-getting-even-bigger) (search snippet only)
- Named practice-management players: Clio, PracticePanther, MyCase, Smokeball, Zola Suite, CosmoLex, Filevine, TimeSolv, Thomson Reuters, LexisNexis. — [ResearchAndMarkets via BusinessWire (2025)](https://www.businesswire.com/news/home/20250609645680/en/Legal-Practice-Management-Software-Market-Report-2025-2030-with-Profiles-of-Thomson-Reuters-RELX-Aderant-Intapp-Clio-AbacusNext-MyCase-Rocket-Matter-Zola-Suite-and-more---ResearchAndMarkets.com)
- **Clio API**: REST/JSON, OAuth 2.0 authorization-code flow, full Clio Manage data model, regional endpoints (US/CA/EU-UK/AU), webhooks for matters, contacts, activities, bills, calendar entries, documents and tasks, plus a certified App Directory. Fully open. — [Clio developer docs](https://docs.developers.clio.com/clio-manage/api-reference/); [webhooks](https://docs.developers.clio.com/guides/clio-manage/webhooks/)
- **MyCase API**: launched late 2023. Access is restricted to the top "Advanced" plan, there are no official SDKs, much integration still runs through Zapier, and implementations often go through certified consultants (third-party grade "C", Sept 2026). — [Supergood MyCase API report card](https://supergood.ai/api-report-card/mycase)
- **Filevine API**: v2 REST at developer.filevine.io (cases, contacts, documents, billing, tasks, webhooks). Auth is by personal access tokens with no documented third-party OAuth flow. API access carries extra fees, and integrators say integrations are "deliberately limited". Third-party grade D+. — [Supergood Filevine API report card](https://supergood.ai/api-report-card/filevine)
- **Smokeball API**: public REST docs with OAuth 2.0 (matters, contacts, documents, billing, trust), but access goes only to vetted/approved technology partners. — [Smokeball API docs](https://docs.smokeball.com/docs/api-docs); [Supergood Smokeball](https://supergood.ai/api-report-card/smokeball)
- **Lawmatics** (legal CRM/intake): REST API enabled on request via support (Developer App credentials), docs at docs.lawmatics.com, rate limit of 150 requests/min per firm, webhooks, and a Zapier app. — [Lawmatics Open API](https://help.lawmatics.com/en/articles/10699983-lawmatics-open-api); [Lawmatics Zapier](https://help.lawmatics.com/en/articles/10699986-lawmatics-zapier-app-overview)

**RE**
- NAR 2025 Technology Survey: 21% of agents use a CRM with AI-powered insights. CRM ranks #2 as a source of highest-quality leads (23%) behind social media (39%). Brokerages are most likely to pay for CRM tools (36%). — [NAR "top tech tools" article](https://www.nar.realtor/news/real-estate-news/technology/the-top-tech-tools-giving-real-estate-agents-a-high-tech-edge); [HousingWire](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/); [full report PDF](https://cms.nar.realtor/sites/default/files/2025-09/2025-realtors-technology-survey-report-09-18-2025.pdf)
- Market positioning (third-party review site, low rigor): Follow Up Boss, Lofty and Wise Agent rank highest among solo agents, BoldTrail (formerly kvCORE) is the default for large teams and brokerages, and Lofty (formerly Chime) leans into AI lead scoring and an AI SMS responder. — [Dupple review](https://dupple.com/learn/best-crm-for-real-estate)
- **Follow Up Boss**: documented API + webhooks (people created/updated/deleted, tags, stage updated, relationships, text messages, calls, email-marketing events). Only the account owner can manage webhooks. Pricing: Grow $69/user/mo (+$39 calling), Pro $499/mo incl. 10 users, Platform $1,000/mo incl. 30 users; "250+ integrations". — [FUB webhooks](https://docs.followupboss.com/reference/webhooks-guide); [FUB pricing](https://www.followupboss.com/pricing)
- Sierra Interactive has an API authenticated by client key + secret (evidence is only a third-party wrapper). — [pkg.go.dev Tyro wrapper](https://pkg.go.dev/github.com/cu-library/tyro); [APITracker](https://apitracker.io/a/sierrainteractive/products)
- No public market-share percentages for FUB vs BoldTrail vs Lofty were found. — (search result summary; see Gaps)

**INS**
- Applied claims 57% of Reagan Consulting/IIABA 2025 "Best Practices" agencies use an Applied agency management system, 69 of Insurance Journal's Top 100 P/C agencies use Applied, and 8 of the 10 largest brokers do (Sept 18, 2025 press release; vendor-sourced and skewed to larger, top-performing agencies). — [Applied press release](https://int.appliedsystems.com/en-us/news/press-releases/2025/applied-remains-the-industrys-leading-provider-of-agency-management-systems-according-to-multiple-industry-lists/)
- Vertafore holds "34% share" of agency-management among the Global Top 100 (top-100 carriers/brokers, not small agencies). — [Apps Run The World](https://www.appsruntheworld.com/agency-management-adoption-among-the-global-top-100/)
- Ownership: Applied owns Epic and EZLynx (acquired 2021). Vertafore owns AMS360 and QQCatalyst. HawkSoft is private. NowCerts became Momentum AMP after merging with Insurance Gig. QQCatalyst is used by "23,000+ agents across 5,000+ agencies" (Vertafore description). Indicative AMS pricing: Applied Epic about $500/mo for a small agency or $150-200+/user; HawkSoft about $250; EZLynx about $350; NowCerts/Momentum from $169 + $45/user; QQCatalyst $129/user. — [QuoteSweep AMS comparison 2026](https://www.quotesweep.com/blog/ams-comparison-2026) (vendor blog citing Capterra/G2/TrustRadius)
- Technographic "market share" from web-tracking vendors is contradictory and low-reliability (e.g., AMS360 18.4%, Applied Epic 7.58%, EZLynx 43% in different categories). Do not use for planning. — [Saleswhale/6sense-style comparison](https://Saleswhale.com/tech/insurance-administration-and-management/ams360-vs-appliedepic)
- **HawkSoft Partner API**: gated. Docs are public at partner.hawksoft.app but credentials go only to approved partners, and agencies opt in to share data. Reads client/policy/coverage/vehicle/driver data and writes log notes/attachments/receipts (2-way). — [partner.hawksoft.app](https://partner.hawksoft.app); [AgencyZoom HawkSoft integration](https://support.agencyzoom.com/en/articles/4309169-hawksoft-integration)
- **AgencyZoom** (insurance sales CRM): Essential $149, Growth $199, Pro $349/mo (up to 7 users); single-location plan $99/mo. Includes an OpenAPI. AMS sync is 2-way with QQCatalyst, AMS360 and NowCerts, 1-way from HawkSoft, and import-only for EZLynx, Epic and TAM. — [AgencyZoom pricing](https://www.agencyzoom.com/pricing); [AgencyZoom AMS integrations](https://support.agencyzoom.com/en/articles/5014259-3-4-ams-integrations)
- EZLynx integrates with AgencyZoom only through Book-of-Business report import + Zapier, which signals limited open API access for third parties. — [AgencyZoom EZLynx import](https://support.agencyzoom.com/en/articles/4963992-ezlynx-book-of-business-import); [Zapier EZLynx](https://zapier.com/apps/ezlynx/integrations/agencyzoom-ca67272)

**MTG**
- Encompass is described as the most widely used US LOS and dominant for over a decade (vendor claim). The only hard share number found is 32% lender share in the 2017 STRATMOR Technology Insight Study (**2017, outdated**). — [BNTouch](https://bntouch.com/mortgage-crm-with-encompass-integration/) (search snippet); [Mortgage News Daily on 2017 study](https://www.mortgagenewsdaily.com/opinion/08162018-libor-substitutes) (search snippet)
- ICE bundles Encompass (LOS) with Surefire (CRM) and was migrating Encompass CRM customers to Surefire as of January 2025 (competitor claim). — [BNTouch](https://bntouch.com/mortgage-crm-with-encompass-integration/) (search snippet)
- **Encompass Developer Connect**: open APIs for Loan, eFolder, Contacts, Custom Data Objects, Webhooks (loan events) and Service ordering, plus an ISV & Developer Partner Program and OAuth 2.0. — [ICE Developer Connect](https://mortgagetech.ice.com/resources/encompass-developer-connect)
- Independent mortgage CRMs (e.g., BNTouch) maintain integrations with Encompass plus LendingPad, BytePro, Calyx, Floify and Arive, so CRM and LOS are separate purchases. — [BNTouch](https://bntouch.com/mortgage-crm-with-encompass-integration/) (search snippet)

### Inferences
- Migration priority targets: LAW → Clio (open API), Lawmatics (API on request), MyCase (Zapier/export). RE → Follow Up Boss (open API, CSV export), BoldTrail, Lofty. INS → AgencyZoom (OpenAPI), HawkSoft/Applied via partner programs (plan for CSV/book-of-business import as the default). MTG → Encompass (official API, partner program), Arive, plus CSV from CRMs.
- In INS and LAW (Filevine, Smokeball, Applied, HawkSoft) the system of record is partner-gated. The platform should position as the front office (lead → signed) and hand off to the system of record, not replace it. Budget for partner-program applications.
- GHL replacement angle: GoHighLevel's own price anchors (agency plans $97/$297/$497/mo; "AI Employee" add-on $50 or $97 per sub-account/mo) set the ceiling vendors are compared against. — [GoHighLevel pricing](https://www.gohighlevel.com/pricing)

### Gaps
- No independent 2024-2026 market-share study found for legal PM software (ABA TechReport detail pages returned 403), RE CRMs, insurance AMS among small agencies, or mortgage LOS/CRM (STRATMOR/ICE data not retrieved).
- API status for BoldTrail/kvCORE, Lofty, Applied Epic (Applied SDK/partner), EZLynx, Arive, Jungo (Salesforce-based), Total Expert and BNTouch not verified from developer docs.

## 4. Top 5 pain points an AI agency can solve, with quantified stats

### Takeaway
Speed-to-lead and missed calls are the best-documented, most quantified pain in LAW. Clio's 2024 mystery shop found only 33% of firms answered emails and 40% answered phones, and Hennessey's 2025 study found a 13-minute median form response with 26% never responding. RE pain is lead conversion and tech under-use: only 7% use chatbots for lead capture and 46% see no noticeable impact from AI. INS pain is retention/renewal workload and digital pressure. MTG pain is a shrinking, volatile LO base and refinance re-capture. Quantified per-deal values beyond RE could not be sourced.

### Cited Findings
**LAW**
- Clio 2024 Legal Trends Report (500 US firms mystery-shopped): only 33% responded to emails (40% in 2019) and only 40% answered phone calls (56% in 2019). 48% were unreachable by phone, including those that never called back. — [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/); [ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)
- Of email responders, 84% answered within 8 hours but only 18% clarified next steps and cost. Of phone responders, 41% gave rate information, 12% gave cost estimates and 36% explained next steps. 73% of shoppers were unlikely to recommend the firm, and shoppers who reached a person by phone were about 3x more likely to recommend. — [ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help); [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/)
- Only 7% of law firms use website chatbots. 51% of potential clients see chatbots as a helpful starting point, but 60% would use one only if human escalation is available. — [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/)
- Hennessey Digital 2025 Lead Form Response Time Study (1,333 US firms, PI, criminal defense and others, Q1 2025): median response 13 minutes; 25% under 5 minutes (13% in 2021); 33% within 10 minutes; 56% within 1 hour; 26% did not respond within 7 days; 87% responded by phone, 67% by email; texting has barely grown since 2021. — [Hennessey Digital 2025 study](https://www.hennessey.com/2025-lead-form-response-time-study/)
- **2019 data (older than 2024)**: 79% of legal consumers expect a response within 24 hours; 57% contact multiple firms; 42% say if they like the first lawyer they don't look further; 60% of firms did not respond to email. — [Clio press release (2019 report)](https://www.clio.com/about/press/clios-legal-trends-report-reveals-law-firms-struggle-to-respond-to-client-inquiries/) (search snippet); [StealthAgents compilation citing Clio 2019](https://stealthagents.com/research/legal-intake-response-time-statistics-2026) (secondary)
- Note the conflict: older snippets quote "60% did not respond to email / 27% did not answer phone" (2019 study), while the 2024 study reports 33% email response and 40% phone answer. Use 2024 numbers.
- Online scheduling on the website: 23% of solos and 18% of small firms offer it (ABA 2024 Solo & Small Firm TechReport, cited secondarily). — [StealthAgents citing ABA 2024](https://stealthagents.com/research/legal-intake-response-time-statistics-2026)
- Clio 2025 (solo/small): efficient solo/small firms (2-4 employees) saw about 2x revenue growth vs. industry averages 2020-2023. Commentary notes technology "solved the capacity problem but exposed the client acquisition problem" (Medium commentary, not Clio's wording). — [Clio blog 2025 highlights](https://www.clio.com/blog/solo-small-law-firms-highlights-2025-legal-trends/) (search snippet); [Medium commentary](https://medium.com/@marcapple/2025-legal-trends-report-the-solo-and-small-firm-efficiency-revolution-3e0cc73dad1e)

**RE**
- 68% of agents use AI, but 46% report no noticeable impact. Only 7% use chatbots for lead capture, and only 21% use a CRM with AI-powered insights (July 2025 survey, n=1,241). — [HousingWire on NAR 2025 Tech Survey](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/)
- Typical agent: 10 transactions/yr, $2.5M sales volume, median gross income $58,100 (2024). — [NAR 2025 Member Profile release](https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds)
- First-time buyers fell to a historic-low 21% share (July 2024-June 2025), and median first-time buyer age reached 40. Fewer, older buyers means longer nurture cycles. — [NAR Profile of Home Buyers and Sellers 2025 highlights](https://www.nar.realtor/research-and-statistics/research-reports/highlights-from-the-profile-of-home-buyers-and-sellers)
- 25% of members cite affordability as buyers' biggest hurdle. — [NAR 2025 Member Profile release](https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds)

**INS**
- 33% of independent agencies are concerned about direct online purchase channels, and 32% expanded digital services due to market conditions. — [Big I 2024 Agency Universe findings](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/); [Big I deep dive](https://www.independentagent.com/?p=26010)
- Agencies average 17 carrier appointments, so quoting and remarketing workload is heavy. 1 in 3 expects an ownership change within 5 years, so book value and retention matter. — [Big I 2024 findings](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/)
- Hard-market growth: 72% saw personal-lines revenue increases (avg +24%) and 68% saw commercial-lines increases (avg +21%). Premium-driven growth makes renewal shopping and retention outreach a pain point. — [Big I deep dive](https://www.independentagent.com/?p=26010)

**MTG**
- Active state-licensed MLOs originating at least one loan per quarter fell from almost 125,000 (2021) to about 82,500 (2025), down 34%. BLS mortgage employment fell 36% from Q2 2021 to Q2 2025 (peak 418,200). — [MBA Chart of the Week, Sept 2025](https://newslink.mba.org/mba-newslinks/2025/september/mba-newslink-wednesday-sept-3-2025/mba-chart-of-the-week-mortgage-industry-employment/)
- RETR counts 221,161 LOs who originated at least one mortgage in 2025 (220,449 in 2024), the first increase since COVID. Broker-channel LOs grew 12.5% to 56,803, banks/credit unions grew 5% to 89,389, and IMBs fell 11.7% to 74,969. — [HousingWire](https://www.housingwire.com/articles/loan-officer-growth-2025/)
- The two counts conflict because of definitions: MBA/NMLS counts state-licensed MLOs active each quarter, while RETR counts all producing LOs, including federally registered bank/credit-union LOs. — sources above

### Inferences
- Top 5 per industry (pack AI-agent priorities):
  - LAW: (1) 24/7 missed-call and after-hours answering (AI voice receptionist), (2) instant form/chat response under 5 minutes, (3) structured intake qualification + conflict data capture + SOL triage, (4) consult booking + fee/next-step clarity (the 18% problem), (5) review/referral generation from closed matters.
  - RE: (1) speed-to-lead on portal/IDX leads, (2) long-term nurture/reactivation of 6-24-month leads, (3) buyer-agreement e-sign workflow at the right stage, (4) sphere/past-client referral cadence, (5) appointment setting/ISA replacement.
  - INS: (1) quote-request speed-to-lead, (2) renewal/X-date remarketing outreach, (3) cross-sell mono-line households, (4) service-request deflection (COIs, ID cards, endorsements), (5) review and referral asks.
  - MTG: (1) speed-to-lead on rate-shopping leads, (2) pre-approval nurture until contract, (3) rate-drop refinance alerts to the past-client book, (4) realtor-partner co-marketing (RESPA-safe), (5) document-chase and status updates to borrowers/agents.
- RE value per transaction (derived): median gross income of $58,100 over 10 transactions gives about $5,800 of agent gross income per transaction side, and $2.5M over 10 gives an average price of about $250k per side. Brokerage splits would come out of that.

### Gaps
- Value of a signed PI case / average contingency fee, family/estate/immigration/criminal average fees, insurance agency average commission per policy/household, LO compensation (bps) and average loan size could not be sourced (search budget exhausted; Modex LO comp page returned 403).
- No current (2024+) cross-industry speed-to-lead conversion study retrieved. HBR's "Short Life of Online Sales Leads" (**2011**) page did not render its data — [HBR](https://hbr.org/2011/03/the-short-life-of-online-sales-leads).
- No RE-specific lead-response mystery-shop study (2024+) retrieved.

## 5. Module fit (1-9: core / optional / not needed)

### Takeaway
Modules 1-7 are core or near-core for all four. Module 8 (billing) is core only for LAW (retainers/deposits/flat-fee packages) and optional elsewhere. Module 9 (vendor integrations) is core for all four, but the "industry system" connector (Clio, FUB, AMS, LOS) matters, not POS, payroll or access control.

### Cited Findings
- LAW: 7% chatbot adoption, 23%/18% online scheduling (solo/small), and 40% phone answer rate show unmet need in Conversations, AI agents, Calendar and Website/intake. — [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/); [StealthAgents citing ABA 2024](https://stealthagents.com/research/legal-intake-response-time-statistics-2026)
- LAW: 71% of clients prefer flat fees for entire cases and firms bill 34% more cases flat-fee than in 2016, which supports Stripe packages/deposits. — [ABA Journal on Clio 2024](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)
- RE: Social media (39%) and CRM (23%) generate the highest-quality leads, and 79% use e-signature. — [HousingWire on NAR 2025](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/)
- INS: AgencyZoom bundles Google Reviews management, referral tracking, renewal automation and AMS integration as paid tiers, which validates Campaigns + Integrations as core. — [AgencyZoom pricing](https://www.agencyzoom.com/pricing)
- INS: 70% of agencies use e-signature and 56% use social media for marketing. — [Big I 2024](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/)

### Inferences (module grid)
| Module | LAW | RE | INS | MTG |
|---|---|---|---|---|
| 1 Core CRM | Core: intake pipeline + matter hand-off | Core: buyer/seller pipelines, sphere | Core: household/policy/renewal | Core: loan pipeline + partner records |
| 2 Conversations inbox | Core: SMS/email/chat/calls; firms miss 60% of phone inquiries | Core: SMS-first leads, social DMs | Core: SMS service requests | Core: SMS/email status updates |
| 3 AI agents | Core: voice receptionist + chat intake (no legal advice) | Core: speed-to-lead + nurture texting | Core: quote intake + service deflection (no binding/advice without licensed human) | Core: lead qualification + doc chase (no rate quotes without Reg Z disclosures) |
| 4 Campaigns | Core: reviews/referrals; optional outbound (solicitation rules) | Core: nurture, reactivation, sphere | Core: renewal/X-date, cross-sell, reviews | Core: rate-drop refi, pre-approval nurture |
| 5 Attribution/reporting | Core: cost per signed case | Core: source → closed GCI | Optional/core: close ratio, retention | Core: lead → funded |
| 6 Website + intake forms | Core: practice-area intake forms | Optional (IDX sites usually from FUB/BoldTrail/Lofty vendors) | Core: quote forms | Core: pre-qual/short app (no full 1003 unless secured) |
| 7 Calendar/booking | Core: consultations | Core: showings/listing appts | Optional: review meetings | Core: consult/app calls |
| 8 Billing (Stripe) | Core: retainers, consult fees, flat-fee packages (trust-account caveat: deposits into IOLTA need care) | Not needed (commission via closing) | Not needed (premium via carrier/agency bill) | Not needed (fees via closing; credit-report fee optional) |
| 9 Integrations | Core: Clio/MyCase/Lawmatics/Filevine | Core: FUB/BoldTrail/MLS/IDX/Zillow | Core: AMS (HawkSoft/Epic/EZLynx/AMS360/QQ) + raters | Core: LOS (Encompass/Arive), pricing engine, credit |

### Gaps
- No source verified on how Stripe handles IOLTA/trust-account deposits for law firms (LawPay is the dominant legal payments tool, but not verified this session). Flag for the billing module design.

## 6. KPIs owners track

### Takeaway
All four track lead source → appointment → signed/closed conversion and speed-to-lead. Industry-specific north stars: signed cases and cost per signed case (LAW), GCI and closed units (RE), written premium, retention and policies per household (INS), funded units/volume and pull-through (MTG).

### Cited Findings
- LAW: Clio's annual benchmarks track utilization, realization and collection (the classic "lockup" metrics) and responsiveness (email/phone answer rates). — [Clio 2025 solo/small highlights](https://www.clio.com/blog/solo-small-law-firms-highlights-2025-legal-trends/) (search snippet); [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/)
- LAW: Hennessey measures time-to-first-response, the share responding within 5/10/60 minutes, and channel mix. — [Hennessey 2025](https://www.hennessey.com/2025-lead-form-response-time-study/)
- RE: NAR benchmarks transactions per agent, sales volume and gross income. — [NAR 2025 Member Profile](https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds)
- RE: FUB sells call reporting at the Pro tier. — [FUB pricing](https://www.followupboss.com/pricing)
- INS: AgencyZoom features goal management, revenue tracking, sales activity reports, producer comp calculator and referral tracking. — [AgencyZoom pricing](https://www.agencyzoom.com/pricing)
- INS: Big I tracks revenue growth by personal/commercial lines and carriers per agency. — [Big I deep dive](https://www.independentagent.com/?p=26010)

### Inferences (KPI sets for dashboards)
- LAW: leads by source and practice area; speed-to-first-response (median, % <5 min); answered-call rate / missed calls; qualified rate; consults booked and show rate; consult → retained %; signed cases/month; cost per lead and cost per signed case; average fee/case value; review count/rating; referral-source ROI; SOL-risk alerts.
- RE: leads by source; speed-to-lead; contact rate; appointments set/met; buyer agreements signed; listings taken; under-contract and closed units; GCI; conversion by source; average days lead → close; sphere touches; referral %; cost per closing.
- INS: quotes issued; quote → bind (close ratio); new written premium; policies per household (rounding); retention rate (policy and premium); renewals at risk (X-date queue); cross-sell rate; producer activity (calls/quotes); review count; referral-partner ROI.
- MTG: leads; contact rate; applications; pre-approvals; pre-approval → contract; pull-through (app → funded); funded units and volume; cycle time; lock fallout; realtor-partner referrals; past-client recapture rate (refi); cost per funded loan.

### Gaps
- No owner survey ranking KPIs by importance was retrieved for any industry.

## 7. Typical agency pricing (setup, retainer, pay-per-lead/case) and average fee/commission per client

### Takeaway
Agency pricing could not be sourced this session (web-search budget exhausted). The only verified anchors are software prices: GHL $97-$497/mo (+$50-$97/sub-account AI add-on), FUB $69/user to $1,000/mo, AgencyZoom $99-$349/mo, AMS $129/user to about $500/mo. Agency retainers, pay-per-signed-case prices and per-deal commission values are open gaps for a follow-up pass.

### Cited Findings
- GoHighLevel agency plans: Starter $97/mo (3 sub-accounts), Unlimited $297/mo, Agency Pro $497/mo (SaaS mode, rebilling with markup). AI Employee add-on $50/mo (Growth) or $97/mo (Unlimited) per sub-account. — [GoHighLevel pricing](https://www.gohighlevel.com/pricing)
- RE CRM spend: Follow Up Boss Grow $69/user/mo, Pro $499/mo (10 users), Platform $1,000/mo (30 users). — [FUB pricing](https://www.followupboss.com/pricing)
- RE agents' out-of-pocket tech spend: 34% spend $50-$250/mo, 20% spend $251-$500, 24% spend over $500. — [HousingWire on NAR 2025](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/)
- INS: AgencyZoom $149/$199/$349/mo (up to 7 users), $99 single-location; AMS from about $129/user (QQCatalyst) to about $500/mo (Epic small). — [AgencyZoom pricing](https://www.agencyzoom.com/pricing); [QuoteSweep](https://www.quotesweep.com/blog/ams-comparison-2026)
- LAW: MyCase's API is gated to its top "Advanced" plan, with the third-party report card quoting $89/month. — [Supergood MyCase](https://supergood.ai/api-report-card/mycase)
- LAW: Solo practitioners increased tech spending 56% and overall tech spend rose 20% annually (Clio 2024). — [ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)
- RE average gross income per transaction is about $5,800 (derived from NAR median income / transactions; see Q4). — [NAR 2025 Member Profile](https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds)

### Inferences
- Price-to-value framing: an RE agent closing 10 deals/yr at about $5,800 each would recover a $300-$500/mo platform fee with roughly one extra closing per year. This is arithmetic from NAR medians, not a market price.
- RE agents already pay $50-$500+/mo out of pocket, so a per-agent seat under about $150/mo fits the existing budget band. Brokerages fund CRMs in 36% of cases, so sell team/brokerage plans too.

### Gaps
- Marketing/AI agency setup fees, monthly retainers, pay-per-lead and pay-per-signed-case pricing for each industry: not sourced.
- Average PI contingency fee/case value; family, estate, immigration and criminal average fees; INS commission % by line and per-household revenue; LO comp (bps) and average loan size: not sourced.
- AI receptionist market pricing (Smith.ai, Ruby, etc.): not sourced.

## 8. Compliance

### Takeaway
LAW is the most restrictive: no legal advice by AI, prospective-client confidentiality, disclaimers, and no live person-to-person solicitation, so AI outbound to cold prospects is risky and inbound/opt-in is safe. RE: Fair Housing ad rules (no targeting or exclusion by protected class), RESPA §8 limits on lender/title co-marketing, and the NAR 2024 buyer-agreement gate. INS: only licensed producers can "solicit/negotiate", so AI must collect and route rather than advise or bind, and the NAIC AI bulletin (Dec 2023) governs insurers' AI. MTG: Reg Z ad trigger terms, NMLS IDs on documents, GLBA Safeguards (breach notice to FTC since May 2024), and RESPA §8. TCPA is the universal outbound risk: AI-voice calls count as "artificial voice" (FCC, Feb 2024), and the one-to-one consent rule was vacated (Jan 2025), which relieves lead-buying INS/MTG/LAW somewhat.

### Cited Findings
**LAW**
- ABA Formal Opinion 512 (July 29, 2024) addresses generative AI under six duties: competence, confidentiality, communication, candor to the tribunal, supervision and fees. Lawyers must understand tool capabilities/limits and may not rely on AI output without independent review. — [Florida Bar News on ABA 512](https://www.floridabar.org/the-florida-bar-news/aba-issues-first-ethics-guidance-on-a-lawyers-use-of-ai-tools/); [FKKS summary](https://technologylaw.fkks.com/post/102jwnl/aba-issues-comprehensive-formal-ethics-opinion-on-lawyers-use-of-generative-ai)
- Practitioner/vendor reading of 512 for intake AI: it should not give legal advice or evaluate merits, should not imply an attorney-client relationship has formed, should state callers are not yet clients, should escalate crises to a human, and attorneys should review intake data before the consult. These are vendor interpretations, not text of the opinion. — [VoxBooster blog](https://voxbooster.com/blog/ai-voice-generator-law-firm-intake/)
- ABA Model Rules (canonical text; ABA site returned 403 to the fetcher, so re-verify): Rule 7.1 bans false or misleading communications about services. Rule 7.2 bars giving anything of value for a recommendation, except paying for ads, qualified referral services and reciprocal referral agreements. Rule 7.3 bars live person-to-person solicitation for pecuniary gain, with exceptions such as other lawyers, family/close personal/prior professional relationships, and persons who routinely use that type of legal service for business. Rule 1.18 imposes confidentiality and conflict duties to prospective clients. — [ABA Model Rule 7.3](https://www.americanbar.org/groups/professional_responsibility/publications/model_rules_of_professional_conduct/rule_7_3_solicitation_of_clients/); [Model Rules index](https://www.americanbar.org/groups/professional_responsibility/publications/model_rules_of_professional_conduct/model_rules_of_professional_conduct_table_of_contents/)
- Florida Bar Ethics Opinion 24-1 (2024) addresses generative AI, including chatbots that communicate with prospective clients. The fetch returned only site navigation, so its content was not verified. — [Florida Bar Opinion 24-1](https://www.floridabar.org/etopinions/opinion-24-1/)

**RE**
- Fair Housing Act (24 CFR 100.75): ads and statements may not indicate preference, limitation or discrimination by race, color, religion, sex, handicap, familial status or national origin. This covers words, photos, symbols, and **selecting media or locations that deny particular segments information** about housing, which applies to AI ad targeting and to AI agent scripts. — [24 CFR 100.75 (LII)](https://www.law.cornell.edu/cfr/text/24/100.75)
- RESPA §8 / Reg X 1024.14: no fee, kickback or "thing of value" for referrals of settlement-service business on federally related mortgages. "Thing of value" is broad, and "referral" means affirmatively influencing selection. Allowed: bona fide payment for services actually performed at market value, cooperative brokerage arrangements between real estate brokers, and promotional/educational activities not tied to referrals. This governs agent-lender co-marketing, shared CRM/lead programs and MSAs. — [12 CFR 1024.14 (LII)](https://www.law.cornell.edu/cfr/text/12/1024.14)
- NAR settlement: written buyer agreements before touring (from Aug 17, 2024), and no MLS compensation offers. AI agents and booking flows must not schedule tours for un-agreed buyers if the brokerage requires it. — [NAR settlement FAQ](https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf)

**INS**
- NAIC Model Bulletin on the Use of AI Systems by Insurers (adopted Dec 2023, **2023**): AI-supported decisions must comply with all insurance laws, and it sets governance expectations and exam requests. It targets insurers, not explicitly producers. — [NAIC AI topic page](https://content.naic.org/insurance-topics/artificial-intelligence)
- GLBA covers businesses offering "loans, financial or investment advice, or insurance". Safeguards Rule: written infosec program, a qualified individual, encryption, MFA and service-provider oversight. Breaches affecting 500+ consumers must be reported to the FTC within 30 days (effective May 2024). — [FTC GLBA](https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act)
- Insurance lead generation sits at the center of TCPA litigation: the petitioner that defeated the FCC's one-to-one consent rule was the Insurance Marketing Coalition. — [Morrison Foerster](https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule)

**MTG**
- Reg Z §1026.24: stating a downpayment, number of payments/term, payment amount or finance charge triggers disclosure of the downpayment, full repayment terms (including balloon) and the APR (and whether it can increase). Any rate must be stated as an "annual percentage rate". For dwelling-secured ads, §1026.24(i) bans misleading "fixed", misleading comparisons, implied government endorsement, use of the consumer's current lender's name, overstated debt-elimination claims, calling a broker a "counselor", and trigger terms in a foreign language with English-only disclosures. — [12 CFR 1026.24 (LII)](https://www.law.cornell.edu/cfr/text/12/1026.24)
- Reg Z §1026.36(g): company and LO names and NMLSR IDs go on the application, TILA disclosures, note and security instrument. §1026.36(d): LO pay cannot be based on loan terms (except a fixed % of the amount), and there is no dual compensation. — [12 CFR 1026.36 (LII)](https://www.law.cornell.edu/cfr/text/12/1026.36)
- GLBA Privacy + Safeguards Rule and the FTC breach-notice rule apply to mortgage brokers. — [FTC GLBA](https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act)

**TCPA (all four)**
- FCC Declaratory Ruling (Feb 8, 2024, effective on release): AI-generated/cloned voices are "artificial" voices under the TCPA. Calls to residential lines with them need prior express consent, and the existing artificial/prerecorded-voice rules apply. — [Akin Gump](https://www.akingump.com/en/insights/ai-law-and-regulation-tracker/fcc-issues-declaratory-ruling-on-ai-generated-voice-robocalls); [Wiley](https://www.wiley.law/alert-FCC-Extends-Regulatory-Reach-Over-AI-Announces-TCPA-Restrictions-Cover-AI-Generated-Voices-in-Outbound-Calls)
- The Eleventh Circuit (Insurance Marketing Coalition v. FCC) vacated the FCC's "one-to-one" consent rule and the "logically and topically associated" requirement days before their Jan 27, 2025 effective date. Single consents covering multiple sellers (comparison/lead-gen sites) remain usable under the prior regime. — [Morrison Foerster](https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule); [ZwillGen](https://www.zwillgen.com/privacy/tcpa-lead-generation-rules-nixed-by-11th-circuit/)

### Inferences (compliance flags for each pack)
- LAW pack flags: `ai_no_legal_advice`, `prospective_client_disclaimer` ("not an attorney; no attorney-client relationship"), `confidential_intake` (restricted fields, access logs, no use of intake data for model training), `conflict_check_required_before_consult`, `no_cold_outbound_ai_voice` (Rule 7.3 + TCPA), `advertising_disclaimer_by_state` (state-bar ad rules vary), `review_request_no_incentives`, `referral_fee_rules`.
- RE pack flags: `fair_housing_ai_guardrails` (block steering language and protected-class questions; audit ad audience targeting), `buyer_agreement_gate`, `respa_partner_comarketing` (no lead-sharing for referral value; MSAs must reflect fair market value), `tcpa_consent_on_portal_leads`.
- INS pack flags: `licensed_producer_required_for_advice_or_bind` (AI collects info, routes and books; it does not recommend coverage or bind), `glba_privacy`, `tcpa_lead_vendor_consent_audit`, `carrier_ad_approval` (to verify).
- MTG pack flags: `regz_trigger_term_filter` (AI and campaigns must not state payments or rates without APR/required disclosures), `nmls_id_in_templates`, `glba_safeguards` (MFA, encryption, vendor oversight, 30-day FTC breach notice), `respa_partner_comarketing`, `no_full_1003_in_chat` (route to LOS secure app), `tcpa`.
- Universal: store consent evidence (timestamp, IP, form wording, seller named) per contact. Honor revocations across channels. AI voice outbound only with prior express (written, for marketing) consent.

### Gaps (verify before shipping packs)
- FCC revocation-of-consent rule (adopted 2024; partly effective April 2025 with portions delayed): not retrieved this session.
- Supreme Court McLaughlin Chiropractic v. McKesson (2025) on deference to FCC TCPA interpretations: not retrieved.
- State mini-TCPAs (e.g., Florida FTSA, Oklahoma, Maryland) and state quiet-hours rules: not retrieved.
- HUD 2024 guidance on AI/algorithmic ad targeting under the FHA and its status after 2025 HUD guidance withdrawals: not retrieved.
- CFPB 2025 withdrawal of guidance documents (incl. RESPA §8 advisory opinions) and its effect on co-marketing: not retrieved.
- State insurance producer-licensing language on AI chatbots/unlicensed solicitation, and the number of states adopting the NAIC AI bulletin: not retrieved.
- State-specific bar rules on AI chatbots beyond the Florida 24-1 citation (e.g., Texas, California guidance): not retrieved.

## 9. Market attractiveness (counts, revenue, tech adoption, buying behavior) for ranking which packs to build first

### Takeaway
By count, RE (about 1.5M agents; exact 2025-26 NAR membership not retrieved) and LAW (463,000+ firms) are the largest. INS has about 39,000 independent agencies (concentrated, high-value accounts), and MTG has about 57,000 broker-channel LOs within about 221,000 producing LOs. Inferred ranking for a GHL-replacement CRM + AI platform: **LAW first** (huge firm count, documented intake failure, open Clio API, highest per-client value, buyer is the firm owner), **RE second** (largest volume and pain, but crowded CRM market and broker-paid tools), **INS third** (clear renewal/cross-sell ROI, concentrated buyers, but integration gated by AMS vendors), **MTG fourth** (smallest base, volatile, heaviest compliance and LOS lock-in, yet the broker channel is growing).

### Cited Findings
**LAW**
- 1.37M US lawyers in 2025 (1.35M in 2024). 463,000+ law firms (456,400 in 2024). 40% of firms are solo practices and 75% employ six or fewer attorneys. — [ABA 2025 Profile news](https://www.americanbar.org/news/abanews/aba-news-archives/2025/12/aba-2025-profile-of-the-legal-profession-report/) (search snippet); [TaxProf Blog](https://taxprofblog.aals.org/2025/12/10/aba-profile-of-the-legal-profession-number-of-lawyers-increase/)
- AI use: 72% of solo and 67% of small-firm legal professionals use AI in some capacity, but only 8% and 4% have adopted it widely. Mid-sized firms went from 19% to 93% in a year (Clio 2025). — [Clio 2025 solo/small highlights](https://www.clio.com/blog/solo-small-law-firms-highlights-2025-legal-trends/) (search snippet); [Canadian Lawyer](https://www.canadianlawyermag.com/news/general/solos-and-small-firms-lag-with-ai-adoption-clio-report/392441)
- 79% of legal professionals used AI in 2024 (19% in 2023). Tech spend is up 20%/yr, and solos are up 56% (Clio 2024). — [ABA Journal](https://abajournal.com/news/article/with-lawyers-being-less-responsive-to-clients-clio-unveils-new-ai-productivity-aide-to-help)

**RE**
- Median agent gross income is $58,100, with 10 transactions and $2.5M volume (2024 data). 12 years median experience. 55% are affiliated with independent (non-franchise) companies and 87% are independent contractors. 74% are very certain to stay active 2+ years. n=4,947, March 2025. — [NAR 2025 Member Profile](https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds)
- 67% of agents say their brokerage provides the tools they need, brokerages are the most likely payer for CRM (36%), and agents adopt tech mainly to save time (67%) and enhance client experience (64%). — [HousingWire on NAR 2025 Tech Survey](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/); [NAR article](https://www.nar.realtor/news/real-estate-news/technology/the-top-tech-tools-giving-real-estate-agents-a-high-tech-edge)
- Market context: existing-home sales ran at 3.98M units (annualized, August) with a median price of $429,100 per NAR's latest indicators page at fetch time. — [NAR quick stats](https://www.nar.realtor/research-and-statistics/quick-real-estate-statistics)

**INS**
- 39,000 independent P&C agencies in 2024 (40,000 in 2022). 75% grew revenue. 32% added staff. 8% converted from captive in 2 years (17% of small agencies). 45% of "jumbo" agencies made acquisitions. — [Big I 2024 findings](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/); [Big I deep dive](https://www.independentagent.com/?p=26010)
- Tech adoption: e-signature 70%, direct-bill commission statements 52%, social media marketing 56%. — [Big I 2024 findings](https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/)

**MTG**
- About 82,500 active state-licensed MLOs (2025, MBA/NMLS) vs. 221,161 producing LOs of all types (2025, RETR), of which 56,803 are in the broker channel (+12.5% YoY). — [MBA](https://newslink.mba.org/mba-newslinks/2025/september/mba-newslink-wednesday-sept-3-2025/mba-chart-of-the-week-mortgage-industry-employment/); [HousingWire](https://www.housingwire.com/articles/loan-officer-growth-2025/)

### Inferences
- How they buy: LAW owners buy directly and often choose on Clio App Directory compatibility. RE agents buy individually ($50-$500+/mo) but brokerages often supply the CRM, so sell to teams/brokerages for scale. INS agencies buy around their AMS (Applied/Vertafore ecosystems) and through association/peer channels like Big I (inferred from Best Practices adoption data). MTG buys at the company level, tied to the LOS, with individual LO add-ons.
- Typical revenue per account: an RE agent at a $58k median income is a small ticket individually but a large aggregate. LAW, INS and MTG revenue medians were not sourced.
- Ranking rationale (inference): pain intensity (LAW is quantified best), API openness (Clio, FUB, Encompass open; HawkSoft/Applied/Filevine gated), compliance build cost (MTG > LAW > INS > RE), and competition (RE CRM is most crowded).

### Gaps
- Total NAR membership (2025-2026), number of brokerages, and the number of captive vs independent insurance agents were not retrieved.
- Median revenue for small law firms, independent agencies (revenue tiers not in public summaries) and mortgage brokerages: not retrieved.
- 2026 editions (NAR 2026 Member Profile, Clio 2026 LTR, Big I 2026 study if released) were not checked.

## 10. Shared vs different across the four industries (summary for the pack architecture)

### Takeaway
Shared: one "high-ticket consult" base pack (speed-to-lead AI, missed-call answering, qualification intake, consult booking, long nurture, review/referral engine, consent ledger, source-to-revenue attribution). Different: the regulatory gate stage, the system-of-record connector, the recurring-revenue pipeline (none in LAW/RE, renewal in INS, refi in MTG), billing (LAW only), and the AI guardrails (no legal advice / fair housing / licensed-producer-only / Reg Z trigger terms).

### Cited Findings
- Speed and answer rates are documented failures in LAW (33% email / 40% phone answer). — [2Civility](https://www.2civility.org/2024-clio-legal-trends-report-fixing-the-first-impression-problem-for-law-firms/)
- In RE, chatbots for lead capture are rare (7%) and AI impact is weak (46% none). — [HousingWire](https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/)
- Regulatory gates differ: buyer agreement (NAR), NMLS IDs on documents (Reg Z), Fair Housing ad rules, RESPA §8, and AI as "artificial voice" under the TCPA. — [NAR FAQ](https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf); [1026.36](https://www.law.cornell.edu/cfr/text/12/1026.36); [24 CFR 100.75](https://www.law.cornell.edu/cfr/text/24/100.75); [1024.14](https://www.law.cornell.edu/cfr/text/12/1024.14); [Akin Gump](https://www.akingump.com/en/insights/ai-law-and-regulation-tracker/fcc-issues-declaratory-ruling-on-ai-generated-voice-robocalls)
- Systems of record differ in openness: Clio, FUB and Encompass are open; Filevine, Smokeball, MyCase and HawkSoft are gated. — sources in Q3

### Inferences
| Dimension | LAW | RE | INS | MTG |
|---|---|---|---|---|
| Gate stage | Conflict check → engagement letter | Buyer agreement before tour | Quote → bind (licensed) | Application → disclosures w/ NMLS IDs |
| Recurring pipeline | None (referral/past client) | Sphere/anniversary | **Renewal/X-date** | **Rate-watch refi** |
| AI guardrail | No legal advice; not-yet-client disclaimer | Fair housing language/targeting | No coverage advice/binding by AI | No rates/payments without Reg Z disclosures |
| System of record | Clio/MyCase/Filevine/Smokeball | FUB/BoldTrail/Lofty + MLS | AMS (Epic/EZLynx/AMS360/HawkSoft/QQ) | LOS (Encompass/Arive) |
| Billing module | Core | No | No | No |
| Partner channel | Medical/CPA/attorney referrals | Lenders/title (RESPA) | Realtors/LOs/dealers | Realtors/builders (RESPA) |
| Outbound risk | Highest (Rule 7.3 + TCPA) | TCPA + Fair Housing | TCPA (lead-vendor consent) | TCPA + Reg Z + GLBA |
- Architecture implication: build one "consult-funnel" base pack plus four thin overlays (stage gate, field set, guardrail prompt set, connector, compliance flags). This keeps industries as configuration, as the platform design intends.

### Gaps
- No single cross-industry benchmark study comparing these four verticals was found.

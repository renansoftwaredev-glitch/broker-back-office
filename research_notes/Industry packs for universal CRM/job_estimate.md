# Job/Estimate-Based Home and Field Services (HVAC, Plumbing, Roofing, Residential Solar, Auto Repair, Cleaning): Industry-Pack Research Notes

Scope: US SMBs (1 to ~50 locations/crews). Research date: 2026-10-07. Data older than 2024 is flagged with its year. Many benchmark figures come from vendor/agency blogs (marked "vendor" or "secondary"); treat as directional. Pipeline stage lists and field lists are design inferences grounded in the cited workflow facts; they are labeled as inferences.

Research limits: the session's web-search quota ran out mid-research, so some planned checks (agency pricing for auto/cleaning/solar, current status of the FTC click-to-cancel rule and FCC consent-revocation rule, state mini-TCPA laws, cleaning-software APIs) could not be completed; these are listed under Gaps.

---

## 1. Pipeline: stages from inquiry to estimate to sold job to completion to review/maintenance, plus second pipelines

### Takeaway
All six industries share one spine: New Lead, Contacted/Qualified, Appointment/Inspection Booked, Estimate Sent, Sold/Won, Scheduled, Completed, Invoiced/Paid, Review Requested. They differ in the second pipelines: maintenance memberships (HVAC, plumbing), insurance claims and supplements (roofing), finance approval, permitting and utility interconnection with statutory cancellation windows (solar), declined-work/deferred-service recapture (auto), and recurring-service retention (cleaning).

### Cited Findings
- HVAC/plumbing: ServiceTitan's KPI playbook tracks "membership closing ratio" (technicians at least 30%; CSRs can exceed 60% on inbound calls) and separate closing rates for tech-generated leads (75-85%), service-agreement customers (70%) and marketing leads (25-35%). This supports a separate Memberships pipeline and a lead-source field — [ServiceTitan KPIs](https://www.servicetitan.com/field-service-management/kpis)
- HVAC: about 88% of HVAC jobs are repairs, not replacements; 58% of calls come from active failures and 47% from routine maintenance (Housecall Pro 2026 State of Home Service Spending, via secondary) — [WebTonic HVAC lifecycle stats](https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/)
- HVAC: repeat customers drove 58% of completed work and 39% of annual revenue (ServiceTitan market report, **2022 data**) — [WebTonic](https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/)
- Roofing insurance workflow: claim intake and authorization (capture claim number, carrier and adjuster, plus the homeowner's authorization to talk with the insurer), then the adjuster appointment (typically 3-7 days after filing; the contractor should attend), then supplements for items the adjuster missed (code upgrades such as drip edge, ice and water shield, ventilation) — [OneClickCode roofing claims workflow](https://www.oneclickcode.com/blog/the-ultimate-roofing-claims-workflow); [Cedur supplements](https://cedur.com/how-to-supplement-roof-claims/)
- Roofing: wind and hail drove more than half of residential insurance claims, and roof-related claims were over 25% of residential claim value in 2024 — [Fixr roofing statistics](https://www.fixr.com/articles/us-roofing-industry-statistics)
- Roofing sales metrics Roofr recommends tracking: lead-to-appointment rate, close rate, sales-cycle length, pipeline value, speed to lead — [Roofr](https://roofr.com/blog/roofing-sales-metrics-to-track)
- Solar (California): customers have at least 3 business days to cancel (5 if 65 or older). The provider must give the CSLB Solar Energy System Disclosure Document. Since Nov 1, 2025, utilities collect that document plus a Supporting Information form with the interconnection application. The customer must sign the CPUC Solar Consumer Protection Guide before interconnection — [CPUC Solar Guide](https://www.cpuc.ca.gov/solarguide/)
- Solar (Texas SB 1036, effective Sept 1, 2025): 5-business-day cancellation without penalty; if the buyer cancels, third-party lenders must also cancel the associated loan — [TXSES](https://txses.org/solar-legislation-passed-in-texass-89th-legislative-session-2025/)
- Solar financing mix: after the 25D credit expired, a March 2026 report found 55% of installers named TPO (lease/PPA) their most popular option, ahead of loans (17%) and cash (16%). TPO is projected at 69% of 2026 installs, up from 45% in 2025 (search summary; underlying report not opened) — [Mayer Brown, June 2026](https://www.mayerbrown.com/en/insights/publications/2026/06/the-rise-of-third-party-solar-navigating-a-new-regulatory-frontier); [SEIA SMI Q3 2026](https://seia.org/?p=17820)
- Auto repair (California): B&P Code 9884.9 requires a written estimate and customer authorization before work, and further authorization when additional work is found. Estimates must carry the shop's BAR registration number (law-firm content site; moderate reliability) — [terms.law](https://terms.law/Demand-Letters/Consumer/california-auto-repair-fraud-demand.html); [LA County DCBA](https://dcba.lacounty.gov/portfolio/car-repairs/)
- Auto repair: the vertical CRM Steer markets "deferred work upsell", "abandoned booking follow-up" and "service reminders" as core features, which confirms declined-work and reminder pipelines as standard — [Steer pricing](https://steer.io/pricing)
- Cleaning: "64% of cleaning business leads come from repeat customers"; average client retention is 14-18 months, so the one-time-to-recurring conversion is the key lever — [Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/)

### Inferences
Proposed stage names (pack configuration). Suggested shared base: `New Lead > Contacted > Qualified > Appointment Booked > Estimate Sent > Follow-Up > Won > Scheduled > In Progress > Completed > Invoiced > Paid > Review Requested`, with lost reasons (price, timing, went with competitor, financing declined, no response).

- **HVAC** (main "Service & Install"): New Lead (call/web/chat) > Dispatched/Diagnostic Booked > Diagnostic Complete > Repair Quoted or Replacement Estimate (comfort advisor visit) > Options Presented (good/better/best) > Financing Pending > Sold > Install Scheduled > Installed > Invoiced/Paid > Review Requested > Membership Offered.
  - Second pipelines: (a) **Memberships**: Offered > Enrolled > Tune-up 1 Scheduled > Tune-up 1 Done > Tune-up 2 Scheduled > Tune-up 2 Done > Renewal Due (60/30/0 days) > Renewed / Lapsed > Win-back. (b) **Unsold Estimates**: Estimate Open > Follow-up 1 (24h) > Follow-up 2 (3d) > Follow-up 3 (7d) > Nurture (30/60/90d) > Re-engaged > Sold / Lost. (c) **Financing**: Application Sent > Approved / Declined / Counter > Funded. (d) **Replacement-lead turnover** (tech flags aging equipment > comfort advisor).
- **Plumbing**: same as HVAC, but emergencies dominate. Stages: Emergency Call / Standard Call > Dispatched > On Site > Repair Approved > Completed > Paid > Review. Larger-ticket sub-pipeline: Water Heater / Repipe / Sewer Line Estimate > Camera Inspection > Options Presented > Financing > Sold > Permit > Scheduled > Done. Second pipelines: Memberships (annual inspection, water-heater flush), Unsold Estimates.
- **Roofing (retail)**: New Lead > Inspection Booked > Inspected (photos/drone/measurement report) > Proposal Sent > Follow-Up > Signed > Material Ordered > Permit > Production Scheduled > Installed > Final Inspection > Invoiced > Paid > Review/Referral Requested > Warranty Registered.
  - **Insurance Claim pipeline**: Storm Lead > Free Inspection > Damage Found > Claim Filed (claim #) > Adjuster Meeting Scheduled > Adjuster Meeting Done > Scope/Estimate Received > Approved / Partial / Denied > Supplement Submitted > Supplement Approved > Contract Signed / Contingency Signed > ACV Check Collected > Production > Completion > Depreciation (RCV) Released > Deductible Collected > Closed. Also: Financing; Repair/Maintenance; Commercial bids.
- **Residential solar**: Lead > Qualified (homeownership, roof, utility bill, credit) > Consultation Booked > Site/Design (proposal) > Proposal Presented > Finance Option Selected (cash/loan/lease/PPA) > Credit Approved > Contract Signed > **Cancellation Window (3-5 business days by state)** > Site Survey > Engineering/Design Final > Permit Submitted > Permit Approved > Install Scheduled > Installed > Inspection Passed > Interconnection/PTO Submitted > PTO Received > System Activated > Review/Referral.
  - Second pipelines: Financing/Funding milestones (M1/M2/M3), Roof-work-required, Battery add-on/Service, Referral program.
- **Auto repair**: Inquiry / Appointment Request > Appointment Booked > Vehicle Checked In > Digital Vehicle Inspection Sent > Estimate Sent > Authorized (fully / partially) > In Service > Ready for Pickup > Paid > Review Requested.
  - Second pipelines: **Declined/Deferred Work** (Declined > Reminder 7/30/90d > Rebooked), **Service Reminders** (oil/maintenance due by date or mileage), **Lapsed customer win-back** (no visit 6/12/18 months), fleet accounts.
- **Residential cleaning**: Lead > Quote Sent (instant price by sq ft/beds/baths) > Booked First Clean > First Clean Done > Recurring Offer > Recurring Active (weekly / biweekly / monthly) > Paused > Cancelled > Win-back. One-time sub-types: deep clean, move-in/out, post-construction.
- **Commercial cleaning**: Lead > Walk-through Scheduled > Walk-through Done > Bid/Proposal Sent > Negotiation > Contract Signed > Onboarding > Active Account > Renewal Due > Renewed / Lost. (Inference; no source found that documents commercial janitorial pipelines.)

### Gaps
- No primary source found for standard pipeline stage taxonomies in ServiceTitan, Jobber or Housecall Pro default configurations; the stage lists above are design inferences.
- No source found for commercial-cleaning bid-cycle length or win rates.

---

## 2. Key custom fields on contact and deal records (with field type)

### Takeaway
Field sets follow the asset each industry works on: HVAC and plumbing track equipment (brand, age, fuel), roofing tracks the roof and the insurance claim, solar tracks the utility, usage and financing, auto tracks the vehicle (VIN, mileage), and cleaning tracks the home and the visit cadence. Compliance fields (consent timestamps, cancellation-window end date, license number) should ship in every pack.

### Cited Findings
- Roofing claim data to capture at intake: claim number, carrier, adjuster info, and the homeowner's authorization to communicate with the insurer — [OneClickCode](https://www.oneclickcode.com/blog/the-ultimate-roofing-claims-workflow)
- Roofing: three-tab and dimensional asphalt shingles cover ~80% of US homes, so a roof-type picklist should default to asphalt — [Fixr](https://www.fixr.com/articles/us-roofing-industry-statistics)
- Auto: Tekmetric's API exposes customer and vehicle records, repair orders, jobs, canned jobs, appointments, inventory and labor matrices; Shopmonkey's v3 API exposes Work Orders, Customers, Vehicles, Parts/Inventory, Invoices/Payments, Appointments and Webhooks. These are the objects a CRM must mirror — [Supergood Tekmetric](https://supergood.ai/api-report-card/tekmetric); [Supergood Shopmonkey docs](https://supergood.ai/docs/shopmonkey-api)
- Auto (CA): estimates must include itemized parts and labor, the customer's authorization signature and the BAR registration number — [terms.law](https://terms.law/Demand-Letters/Consumer/california-auto-repair-fraud-demand.html)
- Solar (CA): the CSLB Solar Energy System Disclosure Document shows the total cost of the system and is now collected by utilities at interconnection — [CPUC Solar Guide](https://www.cpuc.ca.gov/solarguide/)
- Solar: the average EnergySage system is ~12 kW at $2.60/W before incentives ($31,135) — [EnergySage](https://www.energysage.com/local-data/solar-panel-cost/)
- Cleaning pricing is driven by home size and pet/office factors: a recurring clean for a 1,500 sq ft home runs $120-$175 biweekly, and a 2,500 sq ft home with pets runs $175-$250 (2026; search summary of Housecall Pro/agency content) — [Housecall Pro cleaning pricing](https://www.housecallpro.com/?p=46025)
- ServiceTitan's API covers customers, jobs, invoicing, dispatch and inventory (membership and marketing objects not confirmed in the source) — [Supergood ServiceTitan](https://supergood.ai/api-report-card/servicetitan)

### Inferences
Recommended fields (type in brackets). **Common to all packs**: Service Address [address, deal-level, can differ from billing], Property Type [picklist: single-family / townhome / condo / multi-family / commercial], Owner vs Renter [picklist], Lead Source [picklist + UTM text], Preferred Contact Channel [picklist], SMS Marketing Consent [checkbox + timestamp + source URL/text], Voice/AI-call Consent [checkbox + timestamp], DNC Flag [checkbox], Review Requested Date [date], Review Left [checkbox + platform picklist], Financing Status [picklist: not offered / applied / approved / declined / funded], Lender [picklist], Estimate Amount [currency], Estimate Sent Date [date], Lost Reason [picklist].

- **HVAC**: Equipment Type [multi-select: AC / heat pump / furnace / boiler / mini-split / water heater], Equipment Brand [picklist: Carrier, Trane, Lennox, Goodman, Rheem, etc.], Model # / Serial # [text], Install Year [number] → System Age [formula], Fuel Type [picklist: gas / electric / oil / propane], Tonnage/BTU [number], Refrigerant [picklist: R-22 / R-410A / R-454B / R-32], Filter Size [text], Warranty Expiry [date], Membership Plan [picklist], Membership Start/Renewal Date [date], Visits Remaining [number], Home Sq Ft [number], Comfort Issue [multi-select], Emergency [checkbox], Last Service Date [date].
- **Plumbing**: Water Heater Type [picklist: tank / tankless / hybrid], Water Heater Age [number], Pipe Material [picklist: copper / PEX / galvanized / polybutylene / cast iron], Sewer Type [picklist: municipal / septic], Camera Inspection Done [checkbox + file], Emergency Type [picklist: leak / clog / no hot water / sewer backup], Shut-off Location [text], Membership fields as in HVAC.
- **Roofing**: Roof Type [picklist: asphalt 3-tab / architectural / metal / tile / slate / flat-TPO / EPDM], Roof Age [number], Squares [number], Pitch [text], Stories [number], Layers to Tear Off [number], Measurement Report [file/URL], Damage Type [multi-select: hail / wind / leak / age], Storm Date / Date of Loss [date], Insurance Carrier [picklist], Claim Number [text], Adjuster Name/Phone/Email [text], Adjuster Meeting Date [datetime], RCV / ACV / Depreciation / Deductible [currency], Supplement Amount [currency], Supplement Status [picklist], Mortgage Company (for check endorsement) [text], Permit # [text], Warranty Type [picklist], Job Type [picklist: retail / insurance / repair / commercial].
- **Solar**: Utility [picklist], Avg Monthly Bill [currency], Annual kWh [number], Rate Plan/NEM version [picklist], Roof Type/Age/Orientation/Shading [picklist/number], System Size kW [number], Panel/Inverter/Battery [picklist], Price per Watt [currency], Finance Type [picklist: cash / loan / lease / PPA / prepaid lease], Credit Status [picklist], Contract Signed Date [date], Cancellation Window End [date formula, 3 or 5 business days by state/age], Customer Age 65+ [checkbox, drives CA/TX rules], Disclosure Doc Delivered [checkbox + file], Permit Status [picklist], PTO Date [date], Sales Rep / Seller Registration # (TX) [text], HOA [checkbox].
- **Auto repair**: Vehicle Year/Make/Model [picklists], VIN [text, 17-char validation], License Plate [text], Mileage at Last Visit [number], Last Service Date [date], Next Service Due (date/mileage) [date/number], Declined Services [multi-line + amount currency], Repair Order # [text], Fleet Account [checkbox], Preferred Advisor [user lookup], Vehicles per Customer (one-to-many object, not a field).
- **Cleaning**: Home Sq Ft [number], Bedrooms/Bathrooms [number], Pets [picklist], Service Type [picklist: standard / deep / move-in-out / post-construction / commercial], Frequency [picklist: weekly / biweekly / every 4 weeks / one-time], Preferred Day/Time [picklist], Entry Instructions/Lockbox Code [secure text], Assigned Cleaner/Team [lookup], Recurring Price [currency], Subscription Status [picklist], Paused Until [date], Satisfaction Score [number]. Commercial: Facility Sq Ft, Facility Type, Cleaning Days/Week, Contract Term, Renewal Date.

### Gaps
- No vendor documentation reviewed for ServiceTitan's equipment/membership field schemas or AccuLynx/JobNimbus custom field structures (AccuLynx's API reportedly lacks custom-field support — see Q3).

---

## 3. Software they use today (market share, API/export: migration and sync targets)

### Takeaway
HVAC and plumbing split between ServiceTitan (larger firms) and Housecall Pro/Jobber (small firms). Roofing runs on AccuLynx/JobNimbus/Roofr. Solar runs on Aurora (design) plus Enerflo/Salesforce-style CRMs. Auto repair moves from Mitchell 1 to Tekmetric/Shopmonkey. Cleaning uses ZenMaid, Launch27, BookingKoala or Jobber. Most APIs are plan-gated or partner-gated, so sync means webhooks plus polling, and some data will need CSV import.

### Cited Findings
**HVAC / plumbing**
- About 9,000 businesses use ServiceTitan. 312 of the top 500 HVAC/plumbing businesses use it (~62%). Its customers are 63% HVAC, 20% plumbing, 5% electrical, 1% roofing and 11% other, and 41% have more than 500 Google reviews (Oct 2026) — [Orbital ServiceTitan landscape](https://www.withorbital.com/servicetitan-customer-landscape-report)
- Housecall Pro has more total HVAC/plumbing customers than ServiceTitan (search summary of Orbital) — [Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report)
- Housecall Pro: 45,000+ businesses and 180,000+ pros across 50+ industries (HVAC, plumbing, electrical, cleaning, etc.) — [Housecall Pro About](https://www.housecallpro.com/about/)
- Jobber: 400k+ service pros, 60+ countries, $100B+ invoiced, 50+ industries — [Jobber About](https://www.getjobber.com/about/)
- ServiceTitan API: developer portal at developer.servicetitan.io. Access needs a request form and admin-generated, environment-specific credentials. Production access sits behind a paid API add-on. Marketplace partners pay annual dues plus a per-tenant fee or revenue share. Webhooks are documented. Terms allow credential revocation without notice. Grade D (Sept 2026) — [Supergood ServiceTitan](https://supergood.ai/api-report-card/servicetitan). ServiceTitan also has bulk "export" endpoints for full data extraction — [servicepytan docs](https://servicepytan.readthedocs.io/en/latest/servicepytan.requests.html)
- Housecall Pro API: static API key; webhooks; jobs, customers, estimates, invoices. Full Open API access is reserved for the MAX plan (custom pricing). Grade C (Sept 2026) — [Supergood HCP](https://supergood.ai/api-report-card/housecall-pro)
- Jobber API: GraphQL only, OAuth 2.0, aimed at marketplace apps. Covers clients, jobs, quotes, scheduling, invoicing, time tracking and payments, with webhooks. Full access reportedly needs a ~$600+/mo tier. Grade C (Sept 2026) — [Supergood Jobber](https://supergood.ai/api-report-card/jobber); [Jobber Developer Center](https://developer.getjobber.com/docs/using_jobbers_api/api_rate_limits)
- Workiz API: public REST at developer.workiz.com with a static token. Covers clients, jobs, estimates, invoices, payments and communications. Add-on costs are reportedly $200-$300/mo per module. Grade C — [Supergood Workiz](https://supergood.ai/api-report-card/workiz)
- Source caveat: Supergood sells unofficial API access, so it has an incentive to grade vendor APIs harshly; the access-model facts are more reliable than the grades.

**Roofing**
- AccuLynx API: REST at apidocs.acculynx.com with per-location keys and webhooks. Only active customers get keys, the vendor gives no API support, there are no custom fields, and coverage is limited. Grade D+ (Sept 2026) — [Supergood AccuLynx](https://supergood.ai/api-report-card/acculynx)
- JobNimbus API: Postman collection only. Static API key, gated to the ~$550/mo "Established" tier. Covers contacts, jobs, estimates, invoices and payments, with webhooks for contact/job/activity/proposal events. Grade C — [Supergood JobNimbus](https://supergood.ai/api-report-card/jobnimbus)
- G2 segment mix: JobNimbus reviewers are 89.7% small business and 10.3% mid-market; AccuLynx reviewers are 83.3% small business and 16.7% mid-market — [G2 compare](https://www.g2.com/compare/jobnimbus-vs-quick-bid-vs-acculynx)
- Orbital names JobNimbus, AccuLynx, Roofr, RoofSnap, Leap and Dataforma as the roofing stack but gives no share figures — [Orbital roofing](https://www.withorbital.com/data/largest-roofing-contractors-in-the-us/)
- Roofr and AccuLynx connect via Zapier (triggers such as New Lead, Updated Project Status) — [Zapier Roofr-AccuLynx](https://zapier.com/apps/roofr/integrations/acculynx)
- ServiceTitan: only 1% of its customers are roofers — [Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report)

**Solar**
- Aurora Solar offers 29 "Sync API" endpoints for syncing with a CRM/ERP. A typical integration creates an Aurora project from CRM contact and address data — [Aurora blog](https://aurorasolar.com/blog/complex-solar-workflows-apis-can-help/); [Aurora docs](https://docs.aurorasolar.com/reference/common-workflows)
- Top residential installers in 2025: Sunrun and Freedom Forever — [Wood Mackenzie](https://www.woodmac.com/zh/news/opinion/the-us-solar-industry-navigated-unprecedented-change-in-20253/)

**Auto repair**
- Mitchell 1 (Snap-on) is the incumbent installed base. Tekmetric is the fastest-growing cloud shop-management system (SMS). Shopmonkey and AutoLeap are common modern swaps. "Most Tekmetric installs are a Mitchell1 replacement" — [Orbital Tekmetric](https://www.withorbital.com/data/software/tekmetric/); [Orbital Mitchell 1](https://www.withorbital.com/data/software/mitchell1/)
- Tekmetric: 14,000+ US independent shops (Orbital, June 2026); "more than 15,000 shops" (Tekmetric/MOTOR, July 9, 2026) — [Orbital](https://www.withorbital.com/data/software/tekmetric/); [MOTOR](https://www.motor.com/2026/07/tekmetric-launches-free-shop-benchmarking-tool/)
- Shopmonkey: 5,000+ customers and ~$7.2M revenue run rate; Tekmetric 3,000+ (**Dec 2022 / report Feb 2023 — stale**). That report says most shops "still operate on pen and paper, phones, and spreadsheets" — [Contrary Research](https://research.contrary.com/company/shopmonkey)
- Tekmetric API: partner-gated, needs a paid subscription and manual approval (2-3 weeks). OAuth client credentials, gated docs, 25 records per query. Covers customers/vehicles, ROs, inventory, appointments and payments. Grade F — [Supergood Tekmetric](https://supergood.ai/api-report-card/tekmetric)
- Shopmonkey API: public, self-serve docs (developer.shopmonkey.io), REST v3 with Bearer key. 50+ resources including work orders, customers, vehicles, invoices, appointments and webhooks — [Supergood Shopmonkey](https://supergood.ai/docs/shopmonkey-api)
- Auto-shop marketing CRMs integrate with "40+" SMS providers (Steer) — [Steer pricing](https://steer.io/pricing); [SteerCRM/AutoOps SMS connection](https://help.steercrm.com/knowledge/connecting-your-shop-management-system-to-autoops)

**Cleaning**
- BookingKoala: 2,363 websites detected, 1,226 live. It takes customers from Launch27 and ZenMaid (BuiltWith) — [BuiltWith BookingKoala](https://trends.builtwith.com/widgets/BookingKoala)
- ZenMaid is purpose-built for cleaning, with a Starter plan at $19/mo per user (+$4/seat) — [GetApp compare](https://www.getapp.ca/compare/101813/108721/zenmaid-software/vs/launch27); [ZenMaid vs Launch27](https://get.zenmaid.com/es/compare/launch27)
- Launch27 lists a free plan for up to 10 users (G2 listing) — [G2 Launch27 pricing](https://www.g2.com/products/launch27/pricing)
- Housecall Pro and Jobber both list cleaning among their industries — [Housecall Pro About](https://www.housecallpro.com/about/); [Jobber About](https://www.getjobber.com/about/)

### Inferences
- Migration priority by number of SMB targets: Housecall Pro and Jobber (REST/GraphQL plus webhooks; plan-gated), then ServiceTitan (partner program with fees; aim for read sync, not replacement), JobNimbus, Shopmonkey (easiest auto API), Tekmetric (gated), and AccuLynx (weak API; expect CSV export).
- Position the platform as the CRM, communications and AI layer on top of the field-service/shop-management system (FSM/SMS), not a replacement for dispatch, inventory or invoicing. Replacing ServiceTitan or Tekmetric is unrealistic for an agency, and the partner terms (revocable credentials) make deep sync fragile. Default to webhook-driven sync of contacts, jobs and estimates plus a nightly reconciliation pull.
- Small cleaning companies and small roofers may have no FSM at all, so the platform's own booking (Module 7) and billing (Module 8) can be the system of record.

### Gaps
- No reliable SMB market-share split (Housecall Pro vs Jobber vs ServiceTitan vs FieldEdge vs Workiz) was found for HVAC/plumbing; only ServiceTitan's top-500 share.
- FieldEdge, Successware, Roofr, Enerflo, Mitchell 1, ZenMaid, Launch27 and BookingKoala API details could not be verified (Supergood pages 404'd for Roofr, Enerflo and ZenMaid; search quota exhausted).
- No market-share data for solar CRMs (Enerflo, Salesforce-based, JobNimbus for solar, Sunbase, etc.) or roofing software shares.

---

## 4. Top 5 pain points an AI agency can solve (with quantified stats)

### Takeaway
The largest and best-documented pain is unanswered calls. HVAC has some of the worst answer rates (about 34% answered by a person in Invoca's 2026 data, by a secondary reading), auto service misses 10-21%, and lead costs are high ($50-$228 per lead in home services, ~$206 in solar). Speed-to-lead, unsold-estimate follow-up, membership/recurring retention and review generation follow. Each maps directly to Modules 2-4.

### Cited Findings
**Missed calls / answer rates**
- Across 9 home-services sub-industries (70M+ calls), only 52% of callers reach a person; 65% for calls over 15 seconds; 73% for calls over 30 seconds. The range across sub-industries is 32% to 74%. 38% of digital-marketing calls are leads, and 45% of those convert on the call (July 2026) — [Invoca 2026 Home Services Benchmarks](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)
- Per-trade answer rates from Invoca 2026, as read by a secondary source: plumbing 74%, pest 73%, carpeting 65%, home security 57%, lawn 54%, doors/windows 53%, restoration 51%, **HVAC 34%**, construction 32%. Invoca's consumer survey found 66% hung up when a call was not answered and 51% stopped after one provider — [Stealth Agents summary of Invoca](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026) (secondary; the per-trade split was not visible in Invoca's public text)
- CallRail's January 2025 small-business benchmark: a 14% missed-call rate for home services. Different methods produce very different "missed" rates — [Stealth Agents](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026)
- Automotive service: missed or failed calls up to 21%. Major operators run ~11-14%, best locations still average nearly 10%, and a healthy benchmark is 10% or less (Marchex; sample not disclosed) — [Marchex](https://www.marchex.com/up-to-21-percent-of-automotive-service-customer-calls-go-unanswered-creating-significant-revenue-leakage/)

**Speed to lead**
- HBR (**2011**): firms responding within 1 hour were ~7x as likely to qualify a lead as those responding later, and 60x as likely as those waiting 24+ hours (2,241 US companies) — [HBR, March 2011](https://hbr.org/2011/03/the-short-life-of-online-sales-leads) (figures via [Stealth Agents](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026); HBR body paywalled)
- Roofing: 74% of homeowners say responsiveness and communication matter more than price (Roofr 2026 Homeowner Survey); homeowners often pick the first responder — [Roofr](https://roofr.com/blog/roofing-sales-metrics-to-track)

**Lead costs and close rates**
- HVAC: Air Conditioning Installation & Repair leads average $127.74 (LocaliQ, 3,211 campaigns, Apr 2024-Mar 2025). That is $383 per booked job at a 1-in-3 close rate and $639 at 1-in-5 — [Search Sherpa HVAC](https://thesearchsherpa.com/hvac-seo-cost/). Shared-platform HVAC leads run ~$45-$85 and LSA ~$51 (agency search summary) — [Clicks Geek](https://clicksgeek.com/lead-generation-service-cost/); [Search Sherpa](https://thesearchsherpa.com/hvac-seo-cost/)
- HVAC close-rate benchmarks (ServiceTitan): marketing leads 25-35%, tech-generated leads 75-85%. Recommended service-tech targets: average ticket at least $375, closed calls at least 85%, membership conversion at least 30% — [ServiceTitan KPIs](https://www.servicetitan.com/field-service-management/kpis); [ServiceTitan metrics](https://www.servicetitan.com/field-service-management/metrics)
- Roofing: Google Search Ads ~$228/lead (LocaliQ 2025), the highest in home services; LSA ~$55-$95; shared platforms $50-$120+ split among 3-8 contractors. The result is ~$500-$571 lead cost per booked job across channels. Close rate on qualified leads is 30-50% — [Search Sherpa roofing](https://thesearchsherpa.com/roofing-seo-cost/); [Roofr](https://roofr.com/blog/roofing-sales-metrics-to-track)
- Solar: blended CPL ~$206 (Google Ads $200+, shared marketplaces ~$110). Purchased leads close at 5-8% versus 20-30% for referrals. Customer acquisition cost was ~$0.60/W in 2025, projected to rise ~40% to ~$0.84/W in 2026 (Wood Mackenzie, via secondary). Door-to-door costs $1,500-$3,000 per customer and digital $800-$1,500; blended $3,000-$5,000 (search summaries of agency content) — [EnrichLabs](https://www.enrichlabs.ai/blog/solar-company-marketing-complete-guide-2026); [SurgePV close rate](https://www.surgepv.com/blog/solar-close-rate); [SolarReviews lead costs](https://www.solarreviews.com/pros/how-much-do-solar-leads-cost-in-each-state)
- Cleaning: Google Ads CPL ~$46.99 (LocaliQ 2025), LSA $60-$70, commercial cleaning $60-$200 per lead — [Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/)

**Retention / recurring**
- HVAC: a healthy maintenance-agreement program clears an 86%+ annual renewal rate (Contracting Business) — [WebTonic](https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/); [Contracting Business](https://www.contractingbusiness.com/contracting-business-success/article/55397404/beyond-the-tune-up-rethinking-the-hvac-maintenance-agreement). Other agency sources cite a 66% industry average and an 80-96% top-shop range (vendor blogs, low reliability) — [search summary incl. Oxmaint](https://oxmaint.com/industries/hvac/hvac-service-contract-renewal-retention-tracking)
- Cleaning: average retention is 14-18 months; a $160 biweekly client is worth $4,160/yr and ~$6,000-$7,500 lifetime — [Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/)
- Auto: declined/deferred-work recapture and service reminders are headline features of vertical CRMs ("deferred work upsell", "abandoned booking follow-up", "service reminders") — [Steer](https://steer.io/pricing)

**Reviews**
- 41% of ServiceTitan customers have more than 500 Google reviews, which shows how review volume concentrates among the leading contractors — [Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report)

### Inferences
Top 5 per industry (ranked by documented size of the problem):
- **HVAC**: (1) unanswered/after-hours calls (34% answer rate per secondary reading of Invoca; peak-season overflow) → AI voice receptionist plus booking; (2) unsold replacement estimates ($7,500 average system; marketing-lead close 25-35%) → multi-touch estimate follow-up with financing offers; (3) membership enrollment/renewal (86%+ renewal is the healthy target) → renewal and tune-up scheduling campaigns; (4) speed-to-lead on $128 leads → instant SMS/AI chat; (5) reviews → post-job review requests.
- **Plumbing**: (1) emergency and after-hours calls (plumbing answers better at 74%, but emergencies are time-critical) → AI triage that dispatches on-call staff; (2) speed-to-lead; (3) large-ticket estimate follow-up (water heater, repipe, sewer); (4) memberships; (5) reviews.
- **Roofing**: (1) speed-to-lead after storms (highest CPL ~$228; first responder wins); (2) inspection no-shows/reschedules; (3) insurance-claim status communication (adjuster meeting, supplements, depreciation release) → back-office agent and automated homeowner updates; (4) unsold proposal follow-up; (5) reviews and referrals (warranty registration and referral asks).
- **Solar**: (1) speed-to-lead and appointment setting (purchased-lead close 5-8%; CAC rising to ~$0.84/W); (2) consent-compliant outreach (TCPA exposure, Q8); (3) long post-sale timeline communication (permit, install, PTO) to cut cancellations; (4) financing-option education after the shift to TPO; (5) referral programs (20-30% close).
- **Auto repair**: (1) missed calls during peak hours (10-21%); (2) declined-work recapture; (3) mileage/date-based service reminders and lapsed-customer win-back; (4) online booking; (5) reviews.
- **Cleaning**: (1) instant quote and booking for web leads; (2) converting one-time cleans to recurring; (3) churn/retention (14-18 month lifetime) with pause and win-back flows; (4) schedule-change and rebooking messaging (high message volume); (5) reviews.

### Gaps
- No verified primary source for the frequently repeated per-trade "unanswered" figures (e.g., roofing 76.6%, electrical 91%, plumbers 28.6%, from an analysis of 130,175 calls across 45 contractors); these appeared in search summaries without a traceable original and were excluded.
- No verified source for after-hours share of inbound calls by trade, plumbing average ticket, auto repair close rate on estimates (authorization rate) or cleaning quote-to-book rate.
- The often-cited 6.06% monthly cleaning churn (~73%/yr) and $174 average recurring clean ticket appeared only in search summaries without a verified source.

---

## 5. Module fit (1 Core CRM, 2 Conversations, 3 AI agents, 4 Campaigns, 5 Attribution, 6 Website/forms, 7 Calendar/booking, 8 Memberships/billing, 9 Vendor integrations)

### Takeaway
Modules 1-5 and 9 are core everywhere. Booking (7) is core for auto, cleaning, HVAC and plumbing but secondary for roofing and solar (where it means an inspection or consult calendar). Memberships/billing (8) is core for HVAC, plumbing and cleaning, optional for auto, and mostly not needed for roofing and solar (large one-off jobs paid through financing or the FSM).

### Cited Findings
- HVAC memberships are a tracked KPI with ≥30% tech conversion and ≥60% possible via CSRs — [ServiceTitan KPIs](https://www.servicetitan.com/field-service-management/kpis)
- Cleaning revenue is recurring (biweekly cadence, $4,160/yr per client) — [Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/)
- Auto vertical CRMs bundle online booking (Google Reserve), two-way messaging, reminders, reviews, call intelligence/AI call summaries and SMS sync with 40+ systems — [Steer](https://steer.io/pricing)
- Generative-AI referral calls in home services show a 45% lead rate and 41% conversion; paid search shows 40%/48% — [Invoca 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)
- FSM/SMS APIs are gated and paid (ServiceTitan add-on and partner dues; HCP MAX; Jobber premium; JobNimbus Established; Tekmetric approval) — see Q3 sources

### Inferences
| Module | HVAC | Plumbing | Roofing | Solar | Auto repair | Cleaning |
|---|---|---|---|---|---|---|
| 1 Core CRM | Core: customer, equipment and membership records | Core | Core: separate retail vs insurance pipelines | Core: long multi-stage pipeline | Core: customers with multiple vehicles | Core |
| 2 Conversations | Core: SMS/calls dominate | Core | Core: storm-season SMS volume | Core | Core: texting ROs/approvals is normal | Core: schedule-change texts |
| 3 AI agents | Core: voice receptionist for missed/after-hours calls; back-office estimate follow-up | Core: emergency triage | Core: voice and chat for storm surges; back-office claim updates | Core but compliance-gated: inbound only plus consented outbound | Core: answers peak-hour calls, books appointments, quotes status | Core: instant quotes and booking chat |
| 4 Campaigns | Core: tune-up and renewal campaigns, unsold-estimate drips, reviews | Core | Core: reviews, referrals, unsold proposals; storm outreach only with consent | Optional/high-risk: referrals and nurture; no cold outbound without consent | Core: reminders, declined work, win-back | Core: recurring conversion, win-back, reviews |
| 5 Attribution/reporting | Core: high CPL, multi-channel | Core | Core: highest CPL (~$228) | Core: CAC per watt | Core | Optional: ad spend is smaller |
| 6 Website/forms | Core | Core | Core: inspection request, storm landing pages | Core: savings calculator/utility-bill upload | Optional: SMS vendors often provide booking widgets | Core: instant-price quote form |
| 7 Calendar/booking | Core: dispatch stays in FSM; CRM books appointment windows | Core | Optional: inspection and adjuster meetings | Optional: consult and site-survey calendar | Core: online booking | Core: recurring scheduling and staff assignment (if no FSM) |
| 8 Memberships/billing | Core: maintenance plans (monthly/annual), deposits | Core | Not needed: optional deposits | Not needed: financing via lenders | Optional: oil-change/maintenance clubs, fleet billing | Core: recurring subscriptions, card on file, cancellation fees |
| 9 Vendor integrations | Core: ServiceTitan/HCP/Jobber/FieldEdge sync, financing (e.g., lender portals) | Core | Core: AccuLynx/JobNimbus/Roofr, measurement reports | Core: Aurora, financing partners, CRM | Core: Tekmetric/Shopmonkey/Mitchell 1 sync | Optional: ZenMaid/Launch27/BookingKoala/Jobber |

### Gaps
- No source quantified how many SMBs in each industry already pay for a separate marketing CRM (e.g., GHL, Podium, Broadly) alongside their FSM.

---

## 6. KPIs owners track

### Takeaway
Home-service owners track revenue per tech, average ticket, close rate, booking rate and membership metrics. Roofers track close rate, average job size and lead-to-appointment rate. Solar tracks CAC per watt and cancellations. Auto shops run on ARO, car count, parts margin and effective labor rate. Cleaning tracks recurring retention and LTV.

### Cited Findings
- **HVAC/plumbing** (ServiceTitan playbook): average ticket (+6% YoY target), closing % by lead type, membership closing ratio, call booking %, labor as % of revenue, lead turnover %, callback/recall rate — [ServiceTitan KPIs](https://www.servicetitan.com/field-service-management/kpis). Service-tech targets: average ticket ≥$375, closed calls ≥85%, membership conversion ≥30% — [ServiceTitan metrics](https://www.servicetitan.com/field-service-management/metrics)
- **HVAC**: maintenance-agreement renewal rate (86%+ healthy) — [WebTonic/Contracting Business](https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/)
- **Roofing** (Roofr): close rate (30-50% on qualified leads), average job size, lead response time (minutes), cost per lead by source, lead-to-appointment rate, sales cycle length, pipeline value — [Roofr](https://roofr.com/blog/roofing-sales-metrics-to-track)
- **Auto repair** (Tekmetric Shop Index tracks ARO, car count, parts margin and effective labor rate). Benchmarks (search summary of Tekmetric content, data through June 2026 from 10,000+ shops): monthly car count national average 118 / median 97 / top 25% 180; ARO $704.25 / $649.88 / $879.38; parts margin 58% / 56% / 65%; effective labor rate $134.92 / $134.31 / $154.06 — [Tekmetric four numbers](https://www.tekmetric.com/post/the-numbers-that-drive-auto-repair-shop-performance); [MOTOR on Shop Index](https://www.motor.com/2026/07/tekmetric-launches-free-shop-benchmarking-tool/) (the MOTOR article itself contained no numbers; figures not independently verified)
- **Solar**: CAC per watt ($0.60/W 2025 → ~$0.84/W 2026 forecast), cost per lead, close rate by source — [EnrichLabs](https://www.enrichlabs.ai/blog/solar-company-marketing-complete-guide-2026); [SurgePV](https://www.surgepv.com/blog/solar-close-rate)
- **Cleaning**: retention (14-18 months average), revenue per recurring client, CPL — [Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/)
- **Call handling** across home services: answer rate, lead rate and conversion on call — [Invoca 2026](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)

### Inferences
Default KPI dashboards per pack:
- HVAC/plumbing: call answer rate, booking rate, speed-to-lead, CPL/cost per booked job by source, average ticket, close rate (repair vs replacement), unsold-estimate value, active memberships, renewal rate, revenue per membership, review count/rating.
- Roofing: leads per storm event, speed-to-lead, inspection set rate, inspection-to-signed rate, retail vs insurance mix, average job size, supplement $ recovered, days from claim to production, CPL/CPA by source, reviews/referrals.
- Solar: lead-to-appointment, appointment-to-signed, cancellation rate inside the statutory window, kW sold, $/W, CAC/W, days to PTO, finance-mix share (TPO/loan/cash), referral %.
- Auto: answer rate, appointments booked online, car count, ARO, declined-work $ and recapture %, returning-customer %, reminder-to-booking conversion, reviews.
- Cleaning: quote-to-book, one-time-to-recurring conversion, active recurring clients, monthly churn, LTV, revenue per cleaner-hour, reviews.

### Gaps
- No verified benchmark for HVAC/plumbing booking rate, cleaning quote-to-book rate or solar cancellation rate.

---

## 7. Typical agency pricing and average job value / customer lifetime value

### Takeaway
Home-service agencies typically charge $1,000-$5,000/mo retainers (scaling with ad spend and locations) plus $500-$5,000 setup. Pay-per-lead runs $40-$150 for contractors and ~$200 for solar. Vertical SaaS CRMs (e.g., Steer for auto at $189-$629/mo) and GHL ($97-$497/mo agency plans) set the software price anchors. Job values range from ~$700 (auto ARO) and ~$160 per clean up to $7.5k-$21k (HVAC replacement, roof) and ~$31k (solar).

### Cited Findings
**Agency pricing**
- Field service flat retainers (2026): solo operator (≤$5k ad spend) $400-$1,500/mo; growing local ($5k-$15k) $1,750-$4,000/mo; established multi-tech ($15k-$30k) $2,800-$5,000/mo; regional fleet ($30k-$50k+) $5,000-$15,000+/mo — [SaaS Hero](https://www.saashero.net/google-ppc/flat-retainer-marketing-field-service/)
- HVAC retainers by company revenue: $1M-$3M → $1,000-$2,500/mo; $3M-$6M → $2,500-$5,000; $6M-$10M → $5,000-$8,000 (search summary of agency content) — [SaaS Hero](https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/). HVAC SEO: single market $1,000-$2,500/mo, multi-town $2,500-$4,500, multi-location/metro $4,500-$7,500+, with a $2,000 one-time roadmap — [Search Sherpa HVAC](https://thesearchsherpa.com/hvac-seo-cost/)
- Roofing SEO: $1,500-$4,000/mo typical; single market $750-$1,500; high-competition metros $3,500-$7,500; audits $500-$3,000 — [Search Sherpa roofing](https://thesearchsherpa.com/roofing-seo-cost/)
- General local-business agency pricing (2026): retainer $1,500-$8,000+/mo; setup/onboarding $1,000-$5,000; project setup $5,000-$15,000; ad-spend markup 20-30%; 6-12 month lock-ins; service contractors' CPL $40-$150; contractors spend $2,000-$6,000/mo total on fees plus ads — [Clicks Geek, Feb 2026](https://clicksgeek.com/lead-generation-service-cost/)
- GoHighLevel agency plans: Starter $97/mo, Unlimited $297/mo, Agency Pro $497/mo (SaaS mode lets agencies resell subscriptions and rebill phone, SMS, email and AI usage with markup) — [GoHighLevel pricing](https://www.gohighlevel.com/pricing)
- Auto vertical CRM pricing (Steer): Booking Tool $189/mo, Essentials $479/mo (campaigns, two-way texting, reminders, reviews), Ultimate $629/mo (caller ID, call intelligence, AI call summaries), websites +$100/mo — [Steer pricing](https://steer.io/pricing)

**Job values / LTV**
- HVAC: system replacement ~$7,500 average; repair ~$350; service call $100-$250; maintenance $175-$350 (HomeAdvisor via Search Sherpa) — [Search Sherpa HVAC](https://thesearchsherpa.com/hvac-seo-cost/). HVAC repair-revenue share rose from 21.6% (Q4 2021) to 31.3% (Q4 2025) (Housecall Pro, via secondary) — [WebTonic](https://www.webtonic.io/blog/hvac-lifecycle-and-retention-marketing-statistics/)
- HVAC: each $1 of maintenance-contract value is said to generate ~$2 of pull-through work (vendor blog, low reliability) — [search summary, Oxmaint](https://oxmaint.com/industries/hvac/hvac-service-contract-renewal-retention-tracking)
- Roofing: average replacement $9,605 (range $5,901-$13,371; HomeAdvisor 2025) — [Search Sherpa roofing](https://thesearchsherpa.com/roofing-seo-cost/); **conflict**: Fixr puts the 2025 range at $15,160-$27,580, with most spending ~$21,050 — [Fixr](https://www.fixr.com/articles/us-roofing-industry-statistics)
- Solar: $2.60/W, ~12 kW, $31,135 average before incentives (EnergySage, 2026) — [EnergySage](https://www.energysage.com/local-data/solar-panel-cost/)
- Auto: ARO ~$704 national average and median ~$650; median monthly car count 97 — [Tekmetric](https://www.tekmetric.com/post/the-numbers-that-drive-auto-repair-shop-performance)
- Cleaning: $160 biweekly → $4,160/yr; LTV ~$6,000-$7,500 — [Valley Marketing Group](https://thevalleymarketinggroup.com/blog/house-cleaning-google-ads-cost-per-lead-2026/). Franchise maid-service units average $577,840/yr gross — [ISSA/Marketdata, Apr 2026](https://www.issa.com/industry-news/17-billion-u-s-residential-maid-services-industry-continues-to-grow/)

### Inferences
- Suggested platform pricing anchors: AI receptionist plus CRM bundles can price between GHL's $297-$497 agency tiers and Steer's $479-$629 vertical tier. For HVAC/roofing, an all-in "CRM + AI + campaigns" retainer of ~$1,000-$3,000/mo (excluding ad spend) sits inside documented ranges. Cleaning shops (67% gross under $300k) likely support only ~$200-$600/mo.
- Rough auto LTV: ~$704 ARO × visits per year (not sourced) means auto LTV depends on reminder-driven repeat visits; this supports reminder and win-back modules.
- Pay-per-appointment is common in roofing and solar. Given lead costs of $200+ and ~$500-$571 lead cost per booked roofing job, appointment prices would logically sit in the low hundreds of dollars, but no source was verified.

### Gaps
- No verified pay-per-appointment rates for roofing or solar, and no agency retainer data specific to auto repair or cleaning (search quota exhausted).
- No verified customer-lifetime-value figure for HVAC, plumbing or auto.

---

## 8. Compliance (licensing display, door-to-door/solar sales, financing disclosure, TCPA, FTC reviews rule)

### Takeaway
Solar and roofing carry the highest regulatory load: state solar sales laws (CA, TX, CT, AZ) with cancellation windows and mandated disclosures, roofing deductible-rebate bans and door-to-door cooling-off rules, and heavy TCPA class-action exposure, now explicitly covering AI-generated voices. Every pack needs consent capture, DNC handling, license-number display (e.g., CA CSLB) and a review-request flow that complies with the FTC fake-reviews rule (no conditional incentives, no fake or AI reviews, no suppression).

### Cited Findings
**Contractor license display**
- California B&P 7030.5: license number required on all advertising (websites, online postings, print, TV/radio) and commercial vehicles; exception for radio ads under 30 seconds. Civil penalties $100-$5,000 — [CSLB Industry Bulletin 20-21 (**2020**)](https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf); [Gravel2Gavel](https://www.gravel2gavel.com/advertising/). Formatting rules ("License #"/"Lic. #", legible, ≥10-point type) come from a low-authority Q&A site — [EstatePass](https://www.estatepass.ai/contractor/questions/when-must-a-california-contractors-license-number-be-displayed-in-advertising-ac-e9f5f0/)

**Door-to-door / cooling-off**
- FTC Cooling-Off Rule: covers sales at the buyer's home or workplace ($25+) and temporary locations ($130+). The buyer can cancel until midnight of the third business day. Sellers must give written notice plus two cancellation forms. Emergency repairs are exempt, but extra items sold during a repair call are covered — [FTC](https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help)
- Florida: 3-day cancellation for door-to-door contracts (search summary) — [RoofVista](https://roofvista.com/resources/guides/avoid-roofing-scams-florida)

**Roofing-specific**
- Paying, waiving or rebating a homeowner's insurance deductible is illegal in Colorado (SB 38, **2012**) — [Colorado Roofing Association](https://coloradoroofing.org/news/waiving-insurance-deductibles-is-illegal-in-colorado). The same applies in Texas (fine up to $2,000 and up to 6 months in jail) — [Fixr on TX HB 2102](https://www.fixr.com/resources/how-texas-house-bill-2102-affects-you-and-your-roofer); Oklahoma (HB 1940) — [Stilwell Democrat](https://www.stilwelldemocrat.com/community/new-state-law-restricts-roofing-companies-ability-to-waive-deductibles/article_4ccd52f8-6550-11ed-9189-07d0b294aecf.html); Georgia (**2011**) — [PropertyCasualty360](https://propertycasualty360.com/2011/11/28/new-ga-law-to-stop-every-shingle-fraudster); and Hawaii (with 5-business-day rescission after a claim denial; bill **2020**) — [Hawaii SB2422](https://data.capitol.hawaii.gov/sessions/session2020/Bills/SB2422_.HTM)

**Solar sales laws**
- California: CPUC Solar Consumer Protection Guide (v4, 2025) must be signed for interconnection. 3-business-day cancellation (5 if 65+). CSLB Solar Energy System Disclosure Document required, and utilities collect it from Nov 1, 2025 (Resolution E-5364) — [CPUC](https://www.cpuc.ca.gov/solarguide/)
- Texas SB 1036 (effective Sept 1, 2025): residential solar retailers and salespeople register with TDLR; registration info goes in every sales agreement; 5-business-day cancellation with lender loan cancellation; bans implying utility or government affiliation, ignoring "no soliciting" signs, and using unlicensed installers. Penalties up to $2,500 per violation ($50k aggregate), enhanced for seniors (up to $10,000 / $100k) — [TXSES](https://txses.org/solar-legislation-passed-in-texass-89th-legislative-session-2025/). Registration/enforcement provisions reportedly begin Sept 1, 2026 — [Dallas News](https://www.dallasnews.com/news/watchdog/2025/07/02/new-texas-law-helps-shield-the-elderly-and-low-income-victims-from-solar-panel-scams/). **Conflict on senior age threshold**: TXSES says over 55; a search summary of Dallas News says 65+.
- Texas SB 1697: PUC best-practices guide for solar customers, linked on utility bills for 12 months — [TXSES](https://txses.org/solar-legislation-passed-in-texass-89th-legislative-session-2025/)
- Connecticut: a state consumer brochure is required at point of sale; door-to-door reps must carry ID; cold door-knocking is limited to 9am-8pm. Arizona: streamlined disclosures, a recommended independent roof inspection, and tighter equipment listing in contracts — [Aurora Solar regulation update](https://aurorasolar.com/home-solar/blog/solar-101/solar-regulation-update-consumer-protection)
- Federal: 25D homeowner credit expired Dec 31, 2025 (One Big Beautiful Bill, signed July 4, 2025). Any marketing still citing a "30% tax credit" for owned systems is now misleading — [Rewiring America](https://homes.rewiringamerica.org/federal-incentives/25d-rooftop-solar-tax-credit). The 48E business credit for leases/PPAs/prepaid products reportedly remains through end of 2027 — [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2026/06/the-rise-of-third-party-solar-navigating-a-new-regulatory-frontier)

**Financing disclosure**
- Regulation Z (TILA) trigger terms: stating a payment amount (e.g., "monthly payment"), term or finance-charge amount in an ad requires additional disclosures (terms of repayment, APR, and whether the APR can increase) — [Wipfli](https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance). This applies to AI-written "as low as $X/mo" HVAC, roofing or solar ads.

**Auto repair**
- California written-estimate and authorization rules (B&P 9884.9), enforced by BAR — [terms.law](https://terms.law/Demand-Letters/Consumer/california-auto-repair-fraud-demand.html); [LA County DCBA](https://dcba.lacounty.gov/portfolio/car-repairs/)

**TCPA / calling and texting**
- FCC Declaratory Ruling (Feb 8, 2024): AI-generated or cloned voices are "artificial or prerecorded voice" under the TCPA, so prior express consent is required (written consent for telemarketing) — [Hunton](https://huntonak.com/privacy-and-information-security-law/fcc-issues-declaratory-ruling-that-tcpa-applies-to-ai-generated-voice-calls). Direct impact: an outbound AI voice agent calling leads is treated like a robocall.
- The FCC "one-to-one consent" rule (the lead-generator loophole fix) was vacated by the 11th Circuit days before its Jan 27, 2025 effective date (Insurance Marketing Coalition v. FCC) — [Morrison Foerster](https://mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule)
- TCPA class actions: 1,052 filed in H1 2025 vs 539 in H1 2024 (+95.2%), after 2024 set the previous record — [TCPAWorld midyear](https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/). September 2025 filings spiked 283% — [TCPAWorld Oct 2025](https://tcpaworld.com/2025/10/28/woah-tcpa-class-actions-just-spiked-283-in-september-2025-and-this-out-of-control/)
- Solar TCPA cases: Horizon Solar Power $800k settlement (ATDS/prerecorded calls to DNC numbers) — [Lemberg Law](https://lemberglaw.com/horizon-solar-power-hosopo-tcpa-settlement-class-action-lawsuit/); Suntuity Solar class action advanced (national and Florida DNC) — [Bloomberg Law](https://news.bloomberglaw.com/litigation/consumer-advances-suntuity-solar-class-action-over-junk-calls); Direct Building Supplies must face a suit over solar-panel calls — [Bloomberg Law](https://news.bloomberglaw.com/litigation/direct-building-supplies-must-face-suit-over-solar-panel-calls); Momentum Solar reportedly agreed to pay up to $30M (low-quality aggregator; verify) — [CounselStack](https://blog.counselstack.com/momentum-solar-lawsuit)

**FTC reviews rule**
- Final rule announced Aug 14, 2024 (5-0 vote), effective Oct 21, 2024. Bans fake reviews (including AI-generated ones), buying reviews, compensation conditioned on sentiment, undisclosed insider reviews, company-controlled "independent" review sites, review suppression (threats, intimidation, or implying displayed reviews are all reviews) and fake social indicators. Civil penalties apply (up to nearly $52,000 per violation at 2024 levels, adjusted annually for inflation) — [FTC press release](https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials); [DWT](https://dwt.com/insights/2024/08/ftc-finalizes-rule-banning-fake-consumer-reviews)

**Subscriptions (memberships)**
- The FTC announced a final Click-to-Cancel (Negative Option) rule on Oct 16, 2024; industry petitioned for a stay, and the FTC denied a stay on Dec 13, 2024 — [FTC Negative Option Rule page](https://www.ftc.gov/legal-library/browse/rules/negative-option-rule). Its current status (reported court vacatur in 2025) was not verified in this session.

### Inferences
Compliance flags per pack:
- **All packs**: SMS/voice consent capture with timestamp and source; STOP handling; DNC scrub before any outbound; AI-voice outbound only with prior express (written, for marketing) consent; FTC-compliant review requests (ask every customer, no sentiment-conditional incentives, no AI-written reviews, disclose staff reviews); Reg Z trigger-term guardrails on AI-generated financing copy.
- **HVAC/plumbing**: state license # in ads (CA and others); membership auto-renew disclosures and easy cancellation (state auto-renewal laws; FTC rule status unclear); emergency-repair exemption from the cooling-off rule, but upsells during the visit are covered.
- **Roofing**: license display; deductible-rebate ban language blocked in AI scripts and campaigns ("we'll cover your deductible"); cooling-off/door-to-door forms; storm-outreach texting only to consented contacts; the claim-authorization form is a document type, not just a field.
- **Solar**: highest risk. A state-aware compliance engine (cancellation-window date, senior 65+ flag, CA disclosure doc, TX seller registration #, CT brochure and 9am-8pm door-knock window); no "30% federal tax credit" claims for owned systems after 2025; no implied utility/government affiliation in AI scripts; ban cold AI outbound.
- **Auto repair**: written estimate/authorization capture (CA) via SMS approval logs; service reminders are arguably informational, but marketing campaigns need marketing consent.
- **Cleaning**: lowest regulatory load (no contractor licensing documented in this research); recurring billing and cancellation terms plus FTC review rules apply.

### Gaps
- Not verified: current status of the FTC Click-to-Cancel rule (believed vacated by the 8th Circuit in July 2025 but not confirmed here); the FCC "revoke consent by any reasonable means" rule and its partial delay; state mini-TCPAs (Florida FTSA, Oklahoma, etc.) and quiet hours; A2P 10DLC texting registration requirements.
- License-display rules for states other than California (e.g., Texas TDLR for HVAC, Florida 489) were not confirmed.
- No litigation tracker breakdown of TCPA filings by industry (roofing/solar share) was found; TCPAWorld's midyear report gives totals only.
- Auto-repair estimate laws outside California were not researched.

---

## 9. Market attractiveness (establishments, revenue, tech adoption, buying behavior) and build-order ranking

### Takeaway
By size and fit, build HVAC first (with Plumbing as a closely derived pack), then Roofing, Auto Repair and Cleaning, with Solar last. HVAC and plumbing combine ~111k establishments, high tickets, recurring memberships, poor answer rates and an established habit of paying agencies. Roofing has ~95-109k fragmented firms and the highest CPL. Auto has ~166-227k shops but low tickets and entrenched vertical CRMs. Cleaning has many tiny firms. Solar has high tickets but a contracting market after 25D and the heaviest TCPA and state-law exposure.

### Cited Findings
**HVAC + plumbing (NAICS 238220)**
- ~111.2K establishments, ~$392B revenue, 1.21M workers (County Business Patterns-based figures cited in a search summary; underlying page not opened) — [Vanta Insights 238220](https://vantainsights.com/reports/238220-plumbing-heating-and-air-conditioning-contractors); [IBISWorld 238220](https://www.ibisworld.com/classifications/naics/238220/plumbing-heating-and-air-conditioning-contractors/)
- ServiceTitan holds ~62% of the top 500 HVAC/plumbing firms but only ~9,000 total customers, which leaves most SMBs on Housecall Pro (45k+ businesses across all trades), Jobber or other tools — [Orbital](https://www.withorbital.com/servicetitan-customer-landscape-report); [Housecall Pro](https://www.housecallpro.com/about/)
- Agencies already sell to HVAC on tiered retainers ($400 to $15,000+/mo) — [SaaS Hero](https://www.saashero.net/google-ppc/flat-retainer-marketing-field-service/)

**Roofing (NAICS 238160)**
- IBISWorld: 105,876 businesses (2025), 108,598 (2026) — [IBISWorld](https://www.ibisworld.com/united-states/number-of-businesses/roofing-contractors/198); Fixr: 101,679 (2025) — [Fixr](https://www.fixr.com/articles/us-roofing-industry-statistics); Orbital: 95,313 active companies (June 2026), ~98% independent, top 10 brands only 0.82% of locations, most run 1-3 trucks and 3-12 crew; TX 10.9%, FL 8.6%, CA 7.7% of locations — [Orbital roofing](https://www.withorbital.com/data/largest-roofing-contractors-in-the-us/)
- Market revenue $24.79B in 2025 per Fixr (this looks low against the size of the industry; treat with caution) — [Fixr](https://www.fixr.com/articles/us-roofing-industry-statistics)

**Residential solar**
- Residential installed 4,647 MW in 2025 (−2% vs 2024); forecast to contract ~19% in 2026 before a gradual recovery from 2027 (SEIA/WoodMac, via search summary) — [SEIA SMI 2025 Year in Review](https://seia.org/wp-content/uploads/2026/06/US-SMI-2025-YIR-ES.pdf); [Mercom](https://mercomindia.com/us-solar-industry-sees-14-yoy-decline-in-2025-with-43-2-gw-installed). Another summary cites a 2026 residential forecast of 3.5 GW — [SEIA SMI Q3 2026](https://seia.org/?p=17820)
- 56% of solar companies worried about tariffs and 50% about incentive changes (SolarReviews survey, date ~2025) — [SolarReviews](https://solarreviews.com/blog/solarreviews-solar-industry-survey-key-statistics)
- 25D expiry pushed installers toward TPO; installers struggle with the shift (tax-equity scarcity, prepaid products only in some states) — [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2026/06/the-rise-of-third-party-solar-navigating-a-new-regulatory-frontier); [Solar Builder, Oct 2025](https://solarbuildermag.com/featured/whats-next-for-residential-solar-financing-as-25d-expires/)

**Auto repair (NAICS 8111)**
- BLS QCEW: 176,403 establishments (Q4 2025) — [Stacker via KEYT](https://keyt.com/stacker-autos-transportation/2026/08/25/states-with-the-most-auto-repair-shops-per-capita/); Census NAICS 8111 ~166,000; IBISWorld (2024) ~227,000; Orbital 227,418 — [Orbital](https://www.withorbital.com/data/how-many-auto-repair-shops-in-the-us/)
- 75% of shops are single-location operators; the top 10 chains hold ~7% of sites — [Orbital](https://www.withorbital.com/data/how-many-auto-repair-shops-in-the-us/)
- Contrary (**Feb 2023**): ~70% independent; 53% of shops under $500K revenue; most still on paper/legacy tools — [Contrary](https://research.contrary.com/company/shopmonkey)
- Cloud SMS adoption: Tekmetric 14-15k+ shops (2026) — [Orbital](https://www.withorbital.com/data/software/tekmetric/); [MOTOR](https://www.motor.com/2026/07/tekmetric-launches-free-shop-benchmarking-tool/)

**Cleaning**
- Residential maid services: $17.2B (2025), +5.5% forecast for 2026; ~32,270 companies (3,900 solo); 67% gross under $300k; franchises are ~8% of units but 26% of sales; ~16% of US households (22M) use a maid service, up from 8% in 2012 (Marketdata, Apr 2026) — [ISSA](https://www.issa.com/industry-news/17-billion-u-s-residential-maid-services-industry-continues-to-grow/). **Conflict**: IBISWorld counts ~357k residential cleaning businesses (likely including nonemployer solo cleaners); ISSA notes the industry "is not tracked separately by the Census" — [IBISWorld](https://www.ibisworld.com/industry-statistics/market-size/residential-cleaning-services-united-states/)
- Commercial janitorial (NAICS 561720): ~67,799 establishments, 1.09M employees, ~$72.6B (CBP 2023 / Economic Census 2022, via search summary); other counts range from ~63k to 107k entities — [Vanta Insights 561720](https://vantainsights.com/industry/561720-janitorial-services)

**Buying behavior**
- Contractors buy marketing via retainers with 6-12 month contracts, setup fees and ad-spend markup — [Clicks Geek](https://clicksgeek.com/lead-generation-service-cost/); auto shops buy vertical marketing CRMs that plug into their SMS — [Steer](https://steer.io/pricing); GHL-based agencies resell white-label SaaS — [GoHighLevel](https://www.gohighlevel.com/pricing)

### Inferences
**Build-order ranking (inference)**
1. **HVAC** (pack 1): ~111k HVAC+plumbing establishments (~$3.5M average revenue per establishment, computed from $392B/111.2k and skewed by large firms). Large tickets ($7.5k replacement), the worst answer rates (~34%), recurring memberships (Module 8 differentiator), and a buyer used to agency retainers.
2. **Plumbing** (pack 2, cloned from HVAC): same NAICS and software, so marginal build cost is low; emergency-triage voice scripts are the main delta.
3. **Roofing** (pack 3): ~95-109k firms, 98% independent, highest CPL (~$228) and first-responder dynamics make AI speed-to-lead valuable. The insurance-claim pipeline is a differentiator. TCPA and storm-chaser rules require guardrails.
4. **Auto repair** (pack 4): largest count (~166-227k; 75% single-location) with recurring visits, but ARO is only ~$704, incumbents (Steer at $189-$629/mo and others) are entrenched, and SMS APIs are gated (Tekmetric) or require integration work (Mitchell 1). Win on AI phone answering plus declined-work recapture.
5. **Cleaning** (pack 5): many firms, but small (67% under $300k) and price-sensitive. Strong fit for booking, recurring billing and instant-quote AI; good volume play at lower price points. Commercial janitorial is a separate B2B variant (bid pipeline).
6. **Residential solar** (pack 6): high ticket (~$31k) and high CPL make AI valuable, but the market is contracting in 2026 after 25D, there are TPO financing shifts, and the industry has the heaviest TCPA litigation history plus state sales laws. Ship last, with a compliance engine (consent, cancellation windows, state disclosures) built first.

**Cross-industry summary: what they share vs where they differ**
- **Shared (build once in the core)**: lead > appointment/inspection > estimate > sold > scheduled > completed > paid > review spine; missed-call text-back and AI receptionist; speed-to-lead SMS; unsold-estimate drip; review requests (FTC-compliant); FSM/SMS sync via webhooks and polling; attribution by lead source with CPL/CPA; consent ledger and DNC; license-number display field; Reg Z-safe financing copy.
- **Different (pack configuration)**:
  - Asset object: equipment (HVAC/plumbing), roof plus claim (roofing), utility usage plus system (solar), vehicle with VIN and mileage (auto), home size and frequency (cleaning).
  - Recurring model: memberships (HVAC/plumbing), service reminders by mileage (auto), subscriptions (cleaning), none (roofing/solar, one-time plus referrals).
  - Second pipeline: memberships / insurance claims / permitting, PTO and finance milestones / declined work / recurring retention.
  - Compliance intensity: solar > roofing > HVAC/plumbing > auto > cleaning.
  - Integration target: ServiceTitan/HCP/Jobber; AccuLynx/JobNimbus/Roofr; Aurora/Enerflo; Tekmetric/Shopmonkey/Mitchell 1; ZenMaid/Launch27/BookingKoala/Jobber.
  - Ticket size and price point: solar/roofing/HVAC install (high) vs auto/cleaning (low, high frequency).

### Gaps
- No verified count of US residential solar installer companies (SEIA PDF returned 403; search quota exhausted).
- Average revenue per establishment was not sourced for roofing, auto or cleaning (only HVAC+plumbing derivable).
- No survey found on how SMB owners in these trades buy software or agency services (referrals, trade shows, FSM marketplaces); the buying-behavior notes above are inferred from pricing pages.
- Tech-adoption rates (share of firms using any FSM/SMS) were not found for any of the six industries except dated (2023) qualitative claims for auto.

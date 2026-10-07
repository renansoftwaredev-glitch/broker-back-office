# Residential solar industry pack

Archetype: job / estimate (base pack: [_shared.md](_shared.md)). Build priority: **#23 of 23**. Ship it last, and build the compliance engine first. Compliance: **High, the highest of all packs** (state solar sales laws, cancellation windows, heavy TCPA litigation). Integration: **Medium** (Aurora Sync API; Enerflo unverified).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US installers | **No verified count** (the SEIA PDF returned 403). Top residential installers in 2025: Sunrun and Freedom Forever | Wood Mackenzie |
| Market size | Residential installed 4,647 MW in 2025 (−2% vs 2024). Forecast to contract ~19% in 2026 before a gradual recovery from 2027. Another summary cites a 3.5 GW 2026 forecast | SEIA / WoodMac via search summary; Mercom |
| Average ticket | ~12 kW system at $2.60/W = **$31,135** before incentives | EnergySage (2026) |
| Financing mix | After 25D expired, 55% of installers named TPO (lease / PPA) their most popular option, ahead of loans (17%) and cash (16%). TPO projected at 69% of 2026 installs, up from 45% in 2025 (search summary) | Mayer Brown; SEIA SMI Q3 2026 |
| Acquisition cost | Blended CPL ~$206 (Google $200+, marketplaces ~$110). Purchased leads close 5–8%; referrals 20–30%. CAC ~$0.60/W in 2025, forecast ~$0.84/W in 2026. Door-to-door $1,500–$3,000 per customer, digital $800–$1,500, blended $3,000–$5,000 (search summaries) | EnrichLabs; SurgePV; SolarReviews |
| Sentiment | 56% of solar companies worried about tariffs and 50% about incentive changes (~2025) | SolarReviews |
| Typical revenue / LTV | Not in the notes. One-time sale plus referrals and battery add-ons | — |

## 2. What they need and why

| Module | Fit | Pain it solves for a solar installer |
|---|---|---|
| 1 Core CRM | Core | A sale takes 20+ steps from lead to Permission to Operate (PTO). The CRM shows every job's stage, so nothing stalls and customers don't cancel out of silence. |
| 2 Conversations inbox | Core | Customers ask "where's my permit?" constantly. One inbox answers it. |
| 3 AI agents | Core, consent-gated | Purchased leads close at only 5–8% and CAC is rising. Instant inbound answering and appointment setting help. Outbound only with consent. |
| 4 Campaigns | Optional / high-risk | Referral programs (20–30% close) and nurture are allowed. **No cold outbound without consent.** |
| 5 Attribution | Core | CAC per watt by channel. |
| 6 Website / forms | Core | Savings calculator and utility-bill upload. |
| 7 Calendar | Optional | Consults and site surveys. |
| 8 Billing | Not needed | Financing runs through lenders and TPO providers. |
| 9 Integrations | Core | Aurora (design), financing partners, existing CRM. |

## 3. Money it saves or earns

One residential solar installer selling about 12 kW systems, buying leads and running referrals.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Extra sales per month from instant response and appointment setting | 0.25 | 0.5 | assumption (purchased leads close 5–8%, SurgePV) |
| Extra referral leads per month | 1 | 2 | assumption |
| Referral close rate | 20% | 25% | SurgePV: referrals close 20–30% |
| Average system price | $31,135 | $31,135 | EnergySage: ~12 kW at $2.60/W, $31,135 before incentives |
| Office hours saved per month (permit/PTO status updates) | 20 | 40 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Speed to lead | extra sales × system price | $7,780 | $15,570 |
| Referral program | referral leads × close rate × system price | $6,230 | $15,570 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| **Total per month** | | **$14,410** | **$32,140** |
| Suggested Growth tier price (inference, see §4) | | $1,997 | $1,997 |
| **Net gain per month** | | **$12,413** | **$30,143** |
| Return on Growth price | | 7.2x | 16.1x |

- These are gross contract values, not installer margin (margin is not in the notes). With TPO (lease/PPA) now the most popular option, installer revenue per sale may differ.
- Not counted: fewer cancellations inside the 3–5 business-day window, lower wasted lead spend (blended CPL ~$206; CAC ~$0.84/W forecast for 2026).
- Market warning: residential installs are forecast to contract about 19% in 2026 after the 25D credit expired.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Inbound AI receptionist + instant SMS reply to web leads (consented), review requests, **state compliance engine always on** | $697/mo + $2,000 setup |
| Growth | Starter + full sales pipeline with cancellation-window stage, Aurora sync, CAC/W attribution, referral campaigns | $1,997/mo + $3,500 setup |
| Complete | Growth + post-sale milestone pipeline (permit / install / PTO) with automated customer updates, finance milestone tracking (M1 / M2 / M3), back-office agent, done-for-you referral program | $3,997/mo + $5,000 setup |

Benchmarks:

- No solar-specific agency retainer data was found.
- Pay-per-lead runs about $200 for solar (vs $40–$150 for other contractors).
- Pay-per-appointment is common, but no rate was verified.
- Prices above are higher than other trades because of the compliance engine and the ~$31k ticket. That is an inference.

## 5. Pipelines

- **Sales to PTO (main):** Lead → Qualified (homeownership, roof, utility bill, credit) → Consultation Booked → Site / Design (proposal) → Proposal Presented → Finance Option Selected (cash / loan / lease / PPA) → Credit Approved → Contract Signed → **Cancellation Window (3–5 business days by state)** → Site Survey → Engineering / Design Final → Permit Submitted → Permit Approved → Install Scheduled → Installed → Inspection Passed → Interconnection / PTO Submitted → PTO Received → System Activated → Review / Referral.
- **Financing / Funding milestones:** M1 / M2 / M3.
- **Roof-work-required.**
- **Battery add-on / Service.**
- **Referral program.**

## 6. Custom fields

Base fields are in `_shared.md`. Solar adds:

| Field | Record | Type |
|---|---|---|
| Utility | Contact | Picklist |
| Avg Monthly Bill | Contact | Currency |
| Annual kWh | Contact | Number |
| Rate Plan / NEM version | Contact | Picklist |
| Roof Type / Age / Orientation / Shading | Deal | Picklist / number |
| System Size kW | Deal | Number |
| Panel / Inverter / Battery | Deal | Picklist |
| Price per Watt | Deal | Currency |
| Finance Type | Deal | Picklist: cash / loan / lease / PPA / prepaid lease |
| Credit Status | Deal | Picklist |
| Contract Signed Date | Deal | Date |
| Cancellation Window End | Deal | Date formula (3 or 5 business days by state and age) |
| Customer Age 65+ | Contact | Checkbox (drives CA / TX rules; TX threshold conflicts, see §10) |
| Disclosure Doc Delivered | Deal | Checkbox + file |
| Permit Status | Deal | Picklist |
| PTO Date | Deal | Date |
| Sales Rep / Seller Registration # (TX) | Deal | Text |
| HOA | Contact | Checkbox |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Aurora Solar | Design / proposals | 29 "Sync API" endpoints for CRM / ERP sync. A typical integration creates an Aurora project from CRM contact and address data | Direct API |
| Enerflo | Solar CRM / sales platform | Not verified (supergood page 404) | Verify; CSV |
| Salesforce-based CRMs, JobNimbus for solar, Sunbase | CRMs | No share data. JobNimbus API is gated to its ~$550/mo tier | CSV / API per vendor |
| Lender and TPO portals | Financing | Not researched | Status via back-office agent or manual |

## 8. KPIs for the dashboard

- Lead-to-appointment %.
- Appointment-to-signed %.
- Cancellation rate inside the statutory window.
- kW sold.
- $/W.
- CAC per watt (~$0.60 → ~$0.84 forecast).
- CPL by source.
- Close rate by source (purchased 5–8% vs referral 20–30%).
- Days to PTO.
- Finance mix (TPO / loan / cash).
- Referral %.

## 9. AI agent scripts

**Solar-specific jobs:**

- Answer inbound calls and web leads at once.
- Qualify: homeownership, roof, utility, average bill.
- Collect a utility-bill upload.
- Book consultations and site surveys.
- Explain financing *types* (cash / loan / lease / PPA) in plain terms with approved copy.
- Send post-sale updates at every milestone (permit, install, inspection, PTO).
- Run the referral program.

**Must never:**

- Cold-call or cold-text with AI, or place any outbound AI call without consent on file.
- Claim a "30% federal tax credit" for an owned system. 25D expired Dec 31, 2025.
- Imply affiliation with a utility or the government.
- State payments, rates or savings without Reg Z disclosures.
- Discourage or delay a customer from cancelling inside the statutory window.
- Use door-knock scripts that ignore "no soliciting" signs (Texas).

## 10. Compliance flags

The state-aware compliance engine is required before launch.

- **California:**
  - The CPUC Solar Consumer Protection Guide (v4, 2025) must be signed before interconnection.
  - 3 business days to cancel (5 if 65 or older).
  - The CSLB Solar Energy System Disclosure Document is required; since Nov 1, 2025 utilities collect it with a Supporting Information form (Resolution E-5364).
- **Texas SB 1036** (effective Sept 1, 2025; registration and enforcement reportedly from Sept 1, 2026):
  - Retailers and salespeople register with TDLR, and the registration info goes in every agreement.
  - 5 business days to cancel without penalty, and lenders must cancel the linked loan.
  - Bans implied utility or government affiliation, ignoring "no soliciting" signs, and unlicensed installers.
  - Penalties up to $2,500 per violation ($50k aggregate), enhanced for seniors (up to $10,000 / $100k).
  - **The senior threshold conflicts:** TXSES says over 55; a Dallas News summary says 65+. Configure both until confirmed.
- **Texas SB 1697:** a PUC best-practices guide, linked on utility bills for 12 months.
- **Connecticut:** state brochure at point of sale; door-to-door reps carry ID; cold door-knocking limited to 9am–8pm.
- **Arizona:** streamlined disclosures, a recommended independent roof inspection, and tighter equipment listing in contracts.
- **Federal:**
  - 25D expired Dec 31, 2025. The 48E business credit for leases / PPAs / prepaid products reportedly remains through 2027.
  - Reg Z trigger terms.
  - FTC Cooling-Off Rule.
- **TCPA, the heaviest litigation history:**
  - Horizon Solar Power: $800k settlement.
  - Suntuity Solar: class action advanced.
  - Direct Building Supplies: must face suit.
  - Momentum Solar: reportedly up to $30M (low-quality source; verify).
  - Ban cold AI outbound.

## 11. Gaps

- No verified count of US residential installers.
- No installer margin data.
- No solar cancellation-rate benchmark.
- Enerflo and other solar CRM APIs were not verified.
- No solar CRM market shares.
- The Texas senior-age threshold conflicts.
- The Momentum settlement figure needs verification.
- No agency retainer or pay-per-appointment rates for solar.
- State solar laws beyond CA, TX, CT and AZ were not researched.

## 12. Sources

- https://www.woodmac.com/zh/news/opinion/the-us-solar-industry-navigated-unprecedented-change-in-20253/
- https://seia.org/wp-content/uploads/2026/06/US-SMI-2025-YIR-ES.pdf
- https://mercomindia.com/us-solar-industry-sees-14-yoy-decline-in-2025-with-43-2-gw-installed
- https://seia.org/?p=17820
- https://www.energysage.com/local-data/solar-panel-cost/
- https://www.mayerbrown.com/en/insights/publications/2026/06/the-rise-of-third-party-solar-navigating-a-new-regulatory-frontier
- https://solarbuildermag.com/featured/whats-next-for-residential-solar-financing-as-25d-expires/
- https://www.enrichlabs.ai/blog/solar-company-marketing-complete-guide-2026
- https://www.surgepv.com/blog/solar-close-rate
- https://www.solarreviews.com/pros/how-much-do-solar-leads-cost-in-each-state
- https://solarreviews.com/blog/solarreviews-solar-industry-survey-key-statistics
- https://aurorasolar.com/blog/complex-solar-workflows-apis-can-help/
- https://docs.aurorasolar.com/reference/common-workflows
- https://www.cpuc.ca.gov/solarguide/
- https://txses.org/solar-legislation-passed-in-texass-89th-legislative-session-2025/
- https://www.dallasnews.com/news/watchdog/2025/07/02/new-texas-law-helps-shield-the-elderly-and-low-income-victims-from-solar-panel-scams/
- https://aurorasolar.com/home-solar/blog/solar-101/solar-regulation-update-consumer-protection
- https://homes.rewiringamerica.org/federal-incentives/25d-rooftop-solar-tax-credit
- https://www.wipfli.com/insights/articles/fi-understand-triggering-terms-to-keep-your-advertising-in-compliance
- https://huntonak.com/privacy-and-information-security-law/fcc-issues-declaratory-ruling-that-tcpa-applies-to-ai-generated-voice-calls
- https://lemberglaw.com/horizon-solar-power-hosopo-tcpa-settlement-class-action-lawsuit/
- https://news.bloomberglaw.com/litigation/consumer-advances-suntuity-solar-class-action-over-junk-calls
- https://news.bloomberglaw.com/litigation/direct-building-supplies-must-face-suit-over-solar-panel-calls
- https://blog.counselstack.com/momentum-solar-lawsuit
- https://clicksgeek.com/lead-generation-service-cost/

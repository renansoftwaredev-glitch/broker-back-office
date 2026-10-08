# Independent insurance agency industry pack (P&C, life / health)

Archetype: high-ticket consult (base pack: [_shared.md](_shared.md)). Build priority: **#14 of 23**. Compliance: **Medium** (licensed-producer rules, GLBA, lead-vendor consent). Integration: **High difficulty** (AMS vendors are partner-gated; EZLynx and Epic are import-only for AgencyZoom).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US agencies | 39,000 independent P&C agencies in 2024 (40,000 in 2022) | Big I 2024 Agency Universe |
| Health of the market | 75% grew revenue; 32% added staff; 8% converted from captive within 2 years (17% of small agencies); 45% of "jumbo" agencies made acquisitions | Big I |
| Hard market | 72% saw personal-lines revenue increases (avg +24%); 68% saw commercial-lines increases (avg +21%) | Big I deep dive |
| Workload | Agencies average 17 carrier appointments, so quoting and remarketing are heavy. 1 in 3 expects an ownership change within 5 years, so book value and retention matter | Big I |
| Typical revenue | Not in the notes | — |
| Average ticket / commission | **Not in the notes** (commission % by line and per-household revenue were gaps) | — |
| Digital pressure | 33% are concerned about direct online purchase channels; 32% expanded digital services. Adoption: e-signature 70%, direct-bill commission statements 52%, social media marketing 56% | Big I |

## 2. What they need and why

| Module | Fit | Pain it solves for an agency |
|---|---|---|
| 1 Core CRM | Core | Households, policies and renewal dates in one view, so nothing renews unreviewed. |
| 2 Conversations inbox | Core | Clients text for ID cards, certificates and changes. One inbox for every CSR. |
| 3 AI agents | Core | The AI gathers quote details 24/7 and deflects routine service requests (COIs, ID cards, endorsements). A licensed producer advises and binds. |
| 4 Campaigns | Core | Premiums jumped 21–24%, so clients shop at renewal. Renewal and X-date outreach, cross-sell of mono-line households, reviews. |
| 5 Attribution | Optional / core | Close ratio and retention by source. |
| 6 Website + forms | Core | Quote-request forms per line. |
| 7 Calendar | Optional | Review meetings. |
| 8 Billing | Not needed | Premiums are carrier- or agency-billed. |
| 9 Integrations | Core | The AMS (HawkSoft, Epic, EZLynx, AMS360, QQCatalyst) and raters. |

## 3. Money it saves or earns

One independent P&C agency with about 1,500 policies in force, on HawkSoft, EZLynx, AMS360, QQCatalyst or Epic.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Policies in force | 1,500 | 1,500 | assumption |
| Extra annual retention (points) | 1% | 2% | assumption |
| Annual commission per policy | $150 | $200 | assumption (commission per policy was not sourced) |
| Extra policies bound per month from faster quote response | 1 | 2 | assumption |
| Extra cross-sell policies per month | 2 | 4 | assumption |
| Service hours deflected per month (COIs, ID cards, endorsements) | 20 | 40 | assumption |
| CSR cost per hour | $20 | $25 | assumption |
| Software replaced per month | $99 | $199 | AgencyZoom single-location $99; Growth $199 |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Renewal / X-date retention | policies × extra retention ÷ 12 × commission | $190 | $500 |
| Quote speed to lead | extra policies × commission | $150 | $400 |
| Cross-sell | extra policies × commission | $300 | $800 |
| Service deflection | hours × hourly cost | $400 | $1,000 |
| Software consolidation | replaced subscription | $100 | $200 |
| **Total per month** | | **$1,140** | **$2,900** |
| Suggested Growth tier price (inference, see §4) | | $697 | $697 |
| **Net gain per month** | | **$443** | **$2,203** |
| Return on Growth price | | 1.6x | 4.2x |

- Every value input here is an assumption because commission data was a research gap. Replace with the agency's real book before pitching.
- Not counted: book value at sale (1 in 3 agencies expects an ownership change within 5 years, Big I).

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Quote-intake chat / voice agent that routes to producers, inbox, review requests | $297/mo + $1,000 setup |
| Growth | Starter + renewal / X-date pipeline (90 / 60 / 30), cross-sell campaigns, service-deflection agent, book-of-business import | $697/mo + $1,500 setup |
| Complete | Growth + AMS partner sync (HawkSoft / AgencyZoom first), referral-partner pipeline (realtors, LOs, dealers), producer scorecards, done-for-you campaigns | $1,497/mo + $3,000 setup |

Benchmarks:

- No insurance agency-marketing pricing was sourced.
- AgencyZoom (leading insurance sales CRM): Essential $149, Growth $199, Pro $349/mo (up to 7 users); single-location $99/mo.
- AMS costs: QQCatalyst ~$129/user; NowCerts / Momentum from $169 + $45/user; HawkSoft ~$250; EZLynx ~$350; Applied Epic ~$500/mo small or $150–$200+/user (QuoteSweep, a vendor blog).

## 5. Pipelines

- **New Business:** New Lead → Contacted → Info Gathered (drivers / vehicles / property or business details) → Quoting (rater) → Quote Presented → Follow-up → Bound / Sold → Policy Issued (sync to AMS) → Cross-sell Opportunity.
- **Renewal / X-date:** stages keyed to days to renewal: 90 / 60 / 30 / Renewed / Lost.
- **X-date prospect nurture:** the prospect's current-policy expiration with a competitor.
- **Cross-sell / round-out:** mono-line → multi-line.
- **Service:** endorsements, claims assistance.
- **Referral partner:** realtors, auto dealers, mortgage LOs.

## 6. Custom fields

Base fields are in `_shared.md`. Insurance adds (contact / household + policy + opportunity):

| Field | Record | Type |
|---|---|---|
| Line of business | Deal | Select: Personal, Commercial, Life, Health / Medicare, Benefits |
| **Policy type** | Deal / Policy object | Select: auto, home, renters, umbrella, BOP, GL, WC, commercial auto, cyber, flood, life, … |
| Current carrier | Contact | Text |
| **X-date / renewal date** | Contact / Policy | Date |
| Current premium / quoted premium | Deal | Currency |
| Written premium / commission | Deal | Currency |
| Drivers count / vehicles count | Contact | Number |
| Property year built / roof year (PL) | Contact | Number |
| Business class / NAICS, revenue, employees, payroll (CL) | Company | Select / number |
| Policy number | Policy | Text |
| AMS client ID | Contact | Text (sync key) |
| Producer / CSR assigned | Contact | User |
| Lines held (for cross-sell scoring) | Contact | Multi-select |
| Household / account | Contact | Relation |
| Referral source (realtor, LO, dealer) | Contact | Lookup |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Applied Epic / EZLynx (Applied owns both) | Applied says 57% of Reagan / IIABA "Best Practices" agencies use an Applied AMS, plus 69 of the IJ Top 100 and 8 of the 10 largest brokers (vendor claim, skewed large) | Not verified. EZLynx reaches AgencyZoom only via Book-of-Business report import + Zapier, which signals limited third-party API access | Book-of-business CSV import; Zapier |
| Vertafore AMS360 / QQCatalyst | 34% share among the Global Top 100 (not small agencies). QQCatalyst: 23,000+ agents at 5,000+ agencies | AgencyZoom syncs both ways with QQCatalyst and AMS360 | Partner program; CSV |
| HawkSoft (private) | SMB | **Partner API, gated.** Docs public, credentials only for approved partners; agencies opt in. Reads client, policy, coverage, vehicle and driver data; writes log notes, attachments and payment receipts | Apply to the partner program |
| NowCerts → Momentum AMP | SMB | AgencyZoom 2-way sync | Verify |
| AgencyZoom (Vertafore) | Leading insurance sales CRM | OpenAPI. AMS sync: 2-way with QQCatalyst, AMS360, NowCerts; 1-way from HawkSoft; import-only for EZLynx, Epic, TAM | API; replace as the sales CRM |

Technographic "market share" figures for AMSs contradict each other and are low reliability. Do not use them for planning.

## 8. KPIs for the dashboard

- Quotes issued.
- Quote → bind (close ratio).
- New written premium.
- Policies per household.
- Retention rate (policy and premium).
- Renewals at risk (X-date queue).
- Cross-sell rate.
- Producer activity (calls / quotes).
- Review count.
- Referral-partner ROI.

## 9. AI agent scripts

**Insurance-specific jobs:**

- Respond to quote requests at once.
- Collect drivers, vehicles, property or business details.
- Capture the prospect's X-date.
- Book a producer review.
- Remind clients of renewals at 90 / 60 / 30 days.
- Take service requests (certificate of insurance, ID card, endorsement) and route them to a CSR.
- Prompt cross-sell for mono-line households.
- Ask for reviews and referrals.

**Must never:**

- Recommend coverage or limits.
- Bind or say a policy is in force.
- Quote a premium as final.
- Solicit or negotiate insurance. Only licensed producers can.
- Use lead-vendor numbers without verified consent records.

## 10. Compliance flags

- `licensed_producer_required_for_advice_or_bind`: the AI collects, routes and books; it does not recommend or bind.
- `glba_privacy`:
  - Privacy notice.
  - Data security (corrected 2026-10-08; see [pain-points/insurance-agency.md](../../pain-points/insurance-agency.md)): for insurance licensees, GLBA security is enforced mainly by **state insurance regulators**, not the FTC Safeguards Rule. 20+ states adopted the NAIC Insurance Data Security Model Law (#668); New York has 23 NYCRR 500 (secondary sources). Counsel to confirm which applies in each client's state; build to the stricter set: written security program, MFA, encryption, vendor oversight, and breach notice to the state regulator.
- `tcpa_lead_vendor_consent_audit`:
  - Insurance lead generation is at the center of TCPA litigation. The Insurance Marketing Coalition is the petitioner that got the one-to-one consent rule vacated (Jan 2025).
  - Audit consent on every purchased lead.
- **NAIC AI Model Bulletin** (Dec 2023): targets insurers' AI use, not producers explicitly.
- `carrier_ad_approval`: to verify.

## 11. Gaps

- No commission data (% by line, per household).
- No agency revenue tiers.
- No agency-marketing pricing.
- No independent AMS share among small agencies.
- API details for Applied Epic, EZLynx and AMS360 were not verified.
- State producer-licensing language on AI chatbots, and how many states adopted the NAIC bulletin, were not retrieved.
- The number of captive vs independent agents was not retrieved.

## 12. Sources

- https://www.independentagent.com/news/big-i-and-future-one-release-2024-agency-universe-findings/
- https://www.independentagent.com/?p=26010
- https://int.appliedsystems.com/en-us/news/press-releases/2025/applied-remains-the-industrys-leading-provider-of-agency-management-systems-according-to-multiple-industry-lists/
- https://www.appsruntheworld.com/agency-management-adoption-among-the-global-top-100/
- https://www.quotesweep.com/blog/ams-comparison-2026
- https://Saleswhale.com/tech/insurance-administration-and-management/ams360-vs-appliedepic
- https://partner.hawksoft.app
- https://support.agencyzoom.com/en/articles/4309169-hawksoft-integration
- https://www.agencyzoom.com/pricing
- https://support.agencyzoom.com/en/articles/5014259-3-4-ams-integrations
- https://support.agencyzoom.com/en/articles/4963992-ezlynx-book-of-business-import
- https://zapier.com/apps/ezlynx/integrations/agencyzoom-ca67272
- https://content.naic.org/insurance-topics/artificial-intelligence
- https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act
- https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule

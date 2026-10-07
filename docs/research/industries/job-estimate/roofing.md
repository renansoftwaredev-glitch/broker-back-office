# Roofing industry pack

Archetype: job / estimate (base pack: [_shared.md](_shared.md)). Build priority: **#6 of 23**. Compliance: **High** (deductible-rebate bans, door-to-door rules, storm-outreach TCPA risk). Integration: **Medium** (JobNimbus API gated to a ~$550/mo tier; AccuLynx API graded D+ with no custom fields).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US businesses | **Counts differ:** 105,876 (2025) and 108,598 (2026) per IBISWorld; 101,679 (2025) per Fixr; 95,313 active companies (June 2026) per Orbital | IBISWorld; Fixr; Orbital |
| Structure | ~98% independent; top 10 brands hold only 0.82% of locations; most run 1–3 trucks and 3–12 crew. TX 10.9%, FL 8.6%, CA 7.7% of locations | Orbital |
| Industry revenue | $24.79B in 2025 per Fixr. This looks low for the industry's size; treat with caution | Fixr |
| Average job | **Sources conflict:** average replacement $9,605 (range $5,901–$13,371; HomeAdvisor 2025) **vs** $15,160–$27,580 with most spending ~$21,050 (Fixr 2025) | Search Sherpa; Fixr |
| Insurance share | Wind and hail drove over half of residential insurance claims; roof claims were over 25% of residential claim value in 2024 | Fixr |
| Roof types | Asphalt shingles cover ~80% of US homes | Fixr |
| Lead costs | Google Ads ~$228 per lead (LocaliQ 2025), the highest in home services; LSA ~$55–$95; shared leads $50–$120+ split among 3–8 contractors. About $500–$571 of lead cost per booked job. Close rate 30–50% on qualified leads | Search Sherpa; Roofr |
| Customer lifetime value | Not in the notes (mostly one-time jobs plus referrals) | — |

## 2. What they need and why

| Module | Fit | Pain it solves for a roofer |
|---|---|---|
| 1 Core CRM | Core | Retail jobs and insurance claims move differently. Separate pipelines show where every claim is stuck. |
| 2 Conversations inbox | Core | Storm season floods the phones and texts. One inbox keeps up. |
| 3 AI agents | Core | 74% of homeowners rank responsiveness above price, and the first responder often wins. The AI answers storm surges. The back-office agent sends claim-status updates. |
| 4 Campaigns | Core | Proposal follow-up, review and referral asks, warranty registration. Storm outreach only to consented contacts. |
| 5 Attribution | Core | At ~$228 a lead, the owner must know which channel books inspections. |
| 6 Website / forms | Core | Inspection requests and storm landing pages. |
| 7 Calendar | Optional | Inspections and adjuster meetings. |
| 8 Billing | Not needed | Optional deposits; large jobs are paid via insurance checks or financing. |
| 9 Integrations | Core | AccuLynx / JobNimbus / Roofr; measurement reports. |

## 3. Money it saves or earns

One independent residential roofer (1–3 trucks) doing retail and insurance work, on JobNimbus, AccuLynx or Roofr.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Extra signed jobs per month from first response | 0.25 | 0.5 | assumption (Roofr 2026: 74% of homeowners rank responsiveness above price) |
| Extra signed jobs per month from proposal follow-up | 0.2 | 0.4 | assumption |
| Average roof job value | $9,605 | $9,605 | HomeAdvisor 2025 via Search Sherpa ($9,605). Fixr says ~$21,050 (conflict, not used) |
| Office hours saved per month (claim updates, scheduling) | 20 | 40 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Speed to lead | extra jobs × job value | $2,400 | $4,800 |
| Unsold-proposal follow-up | extra jobs × job value | $1,920 | $3,840 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| **Total per month** | | **$4,720** | **$9,640** |
| Suggested Growth tier price (inference, see §4) | | $1,497 | $1,497 |
| **Net gain per month** | | **$3,223** | **$8,143** |
| Return on Growth price | | 3.2x | 6.4x |

- With Fixr's $21,050 job value, the base total would be about $19,900 instead of the figure below.
- Not counted: supplement dollars recovered on insurance claims (no stat), reviews and referrals, reduced wasted lead spend (CPL ~$228 Google, ~$500–$571 lead cost per booked job, agency figures).
- No verified roofing missed-call rate. The often-repeated '76.6% unanswered' had no traceable source and is excluded.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Base Starter + storm-surge AI answering and inspection booking | $497/mo + $1,500 setup |
| Growth | Base Growth + retail proposal follow-up, review / referral engine, CRM sync with JobNimbus / AccuLynx / Roofr | $1,497/mo + $2,500 setup |
| Complete | Base Complete + insurance-claim pipeline with claim-authorization documents, adjuster scheduling, supplement tracking, homeowner status updates by the back-office agent | $2,997/mo + $5,000 setup |

Benchmarks:

- Roofing SEO typically runs **$1,500–$4,000/mo**. Single market $750–$1,500; high-competition metros $3,500–$7,500; audits $500–$3,000.
- Pay-per-appointment is common in roofing. With ~$500–$571 of lead cost per booked job, appointment prices would logically sit in the low hundreds, but no rate was verified.

## 5. Pipelines

- **Retail:** New Lead → Inspection Booked → Inspected (photos / drone / measurement report) → Proposal Sent → Follow-Up → Signed → Material Ordered → Permit → Production Scheduled → Installed → Final Inspection → Invoiced → Paid → Review / Referral Requested → Warranty Registered.
- **Insurance Claim:** Storm Lead → Free Inspection → Damage Found → Claim Filed (claim #) → Adjuster Meeting Scheduled → Adjuster Meeting Done → Scope / Estimate Received → Approved / Partial / Denied → Supplement Submitted → Supplement Approved → Contract Signed / Contingency Signed → ACV Check Collected → Production → Completion → Depreciation (RCV) Released → Deductible Collected → Closed.
  - The adjuster appointment is typically 3–7 days after filing, and the contractor should attend.
  - Supplements cover missed code items such as drip edge, ice and water shield, and ventilation.
- **Also:** Financing; Repair / Maintenance; Commercial bids.

## 6. Custom fields

Base fields are in `_shared.md`. Roofing adds:

| Field | Record | Type |
|---|---|---|
| Roof Type | Deal | Picklist: asphalt 3-tab / architectural / metal / tile / slate / flat-TPO / EPDM (default asphalt) |
| Roof Age | Deal | Number |
| Squares | Deal | Number |
| Pitch | Deal | Text |
| Stories | Deal | Number |
| Layers to Tear Off | Deal | Number |
| Measurement Report | Deal | File / URL |
| Damage Type | Deal | Multi-select: hail / wind / leak / age |
| Storm Date / Date of Loss | Deal | Date |
| Insurance Carrier | Deal | Picklist |
| Claim Number | Deal | Text |
| Adjuster Name / Phone / Email | Deal | Text |
| Adjuster Meeting Date | Deal | Datetime |
| RCV / ACV / Depreciation / Deductible | Deal | Currency |
| Supplement Amount | Deal | Currency |
| Supplement Status | Deal | Picklist |
| Mortgage Company (check endorsement) | Deal | Text |
| Permit # | Deal | Text |
| Warranty Type | Deal | Picklist |
| Job Type | Deal | Picklist: retail / insurance / repair / commercial |
| Claim Authorization | Deal | **Document type** (homeowner's authorization to talk with the insurer), not just a field |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| JobNimbus | SMB-heavy (G2 reviewers 89.7% small business) | Postman collection only; static key; **gated to the ~$550/mo "Established" tier**; contacts, jobs, estimates, invoices, payments; webhooks for contact, job, activity and proposal events. Graded C | API on Established tier; CSV otherwise |
| AccuLynx | SMB / mid (G2: 83.3% small business) | REST with per-location keys and webhooks. Only active customers get keys; no vendor API support; **no custom fields**; limited coverage. Graded D+ | Expect CSV export plus webhooks |
| Roofr | Estimating / CRM | Not verified (supergood page 404). Zapier triggers such as New Lead and Updated Project Status (e.g., Roofr → AccuLynx) | Zapier bridge; verify API |
| RoofSnap, Leap, Dataforma | Named in the stack | No share or API data | Verify |
| ServiceTitan | Rare (1% of its customers are roofers) | See HVAC file | — |

## 8. KPIs for the dashboard

- Leads per storm event.
- Speed to lead (minutes).
- Inspection set rate.
- Inspection-to-signed rate.
- Close rate (30–50% on qualified leads).
- Retail vs insurance mix.
- Average job size.
- Sales-cycle length.
- Pipeline value.
- Supplement $ recovered.
- Days from claim to production.
- CPL / CPA by source.
- Reviews and referrals.

## 9. AI agent scripts

**Roofing-specific jobs:**

- Answer storm-surge calls and texts.
- Book free inspections.
- Collect the claim number, carrier and adjuster details.
- Send the claim-authorization form.
- Remind the homeowner and crew of the adjuster meeting.
- Give status updates on scope, supplements, production and depreciation release.
- Follow up on retail proposals.
- Ask for reviews and referrals, and register warranties.

**Must never:**

- Offer to waive, rebate, pay or "cover" the homeowner's deductible, in any wording.
- Promise that a claim will be approved or what the insurer will pay.
- Text or call storm leads who have not given consent.
- State financing payments without Reg Z disclosures.

## 10. Compliance flags

- **Deductible rebate bans.** Block in AI scripts and campaigns any phrase like "we'll cover your deductible":
  - Colorado: SB 38 (2012).
  - Texas: HB 2102, fines up to $2,000 and up to 6 months in jail.
  - Oklahoma: HB 1940.
  - Georgia: 2011.
  - Hawaii: 2020 bill, which adds 5-business-day rescission after a claim denial.
- **Door-to-door / cooling-off:**
  - FTC Cooling-Off Rule: 3 business days, written notice plus two cancellation forms.
  - Florida: 3-day cancellation for door-to-door contracts (search summary).
  - Generate the forms from the contract stage.
- **Storm outreach** texts and calls only to consented contacts. TCPA class actions nearly doubled in H1 2025.
- **License display** in ads (California B&P 7030.5).
- **Reg Z** guardrail on financing copy.
- **FTC review rule.**

## 11. Gaps

- Business counts differ by source (95k–109k).
- Average job value conflicts ($9,605 vs ~$21,050).
- No verified roofing missed-call rate. "76.6% unanswered" had no traceable source and was excluded.
- No verified pay-per-appointment rates.
- No roofing software market shares.
- Roofr API was not verified.
- License rules outside California and the deductible laws of other states were not researched.

## 12. Sources

- https://www.ibisworld.com/united-states/number-of-businesses/roofing-contractors/198
- https://www.fixr.com/articles/us-roofing-industry-statistics
- https://www.withorbital.com/data/largest-roofing-contractors-in-the-us/
- https://thesearchsherpa.com/roofing-seo-cost/
- https://roofr.com/blog/roofing-sales-metrics-to-track
- https://www.oneclickcode.com/blog/the-ultimate-roofing-claims-workflow
- https://cedur.com/how-to-supplement-roof-claims/
- https://supergood.ai/api-report-card/acculynx
- https://supergood.ai/api-report-card/jobnimbus
- https://www.g2.com/compare/jobnimbus-vs-quick-bid-vs-acculynx
- https://zapier.com/apps/roofr/integrations/acculynx
- https://www.withorbital.com/servicetitan-customer-landscape-report
- https://coloradoroofing.org/news/waiving-insurance-deductibles-is-illegal-in-colorado
- https://www.fixr.com/resources/how-texas-house-bill-2102-affects-you-and-your-roofer
- https://www.stilwelldemocrat.com/community/new-state-law-restricts-roofing-companies-ability-to-waive-deductibles/article_4ccd52f8-6550-11ed-9189-07d0b294aecf.html
- https://propertycasualty360.com/2011/11/28/new-ga-law-to-stop-every-shingle-fraudster
- https://data.capitol.hawaii.gov/sessions/session2020/Bills/SB2422_.HTM
- https://consumer.ftc.gov/articles/buyers-remorse-ftcs-cooling-rule-may-help
- https://roofvista.com/resources/guides/avoid-roofing-scams-florida
- https://tcpaworld.com/2025/07/25/midyear-litigation-report-tcpa-class-actions-up-staggering-95-2-from-2024-previously-the-highest-year-on-record/
- https://cslb.ca.gov/Resources/IndustryBulletins/2020/20-21_Advertising_on_Vehicles.pdf

# Mortgage (brokers and loan officers) industry pack

Archetype: high-ticket consult (base pack: [_shared.md](_shared.md)). Build priority: **#20 of 23**. Compliance: **High** (Reg Z advertising and NMLS rules, GLBA Safeguards, RESPA §8). Integration: **Medium** (Encompass has an open API through a partner program; Arive and the CRMs are unverified).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US loan officers | **Counts conflict by definition:** ~82,500 active state-licensed MLOs originating at least one loan per quarter in 2025, down 34% from ~125,000 in 2021 (MBA / NMLS) **vs** 221,161 LOs who originated at least one mortgage in 2025 (RETR, incl. federally registered bank / credit-union LOs) | MBA; HousingWire |
| Channel trend | Broker-channel LOs grew 12.5% to 56,803; banks / credit unions +5% to 89,389; IMBs −11.7% to 74,969. BLS mortgage employment fell 36% from Q2 2021 to Q2 2025 (peak 418,200) | HousingWire; MBA |
| Typical revenue | Not in the notes | — |
| Average ticket | **Not in the notes** (LO comp in bps and average loan size were gaps). Context: median existing-home price $429,100 | NAR quick stats |
| Client lifetime value | Not in the notes. Value comes from repeat purchases, refinances, HELOCs and realtor referrals | — |

## 2. What they need and why

| Module | Fit | Pain it solves for a loan officer |
|---|---|---|
| 1 Core CRM | Core | Every borrower from first inquiry to funded loan, and every realtor partner, in one place. |
| 2 Conversations inbox | Core | Borrowers and agents want status updates by text and email. |
| 3 AI agents | Core | Rate shoppers contact several lenders at once. The AI qualifies them in seconds and chases documents. It never quotes rates without required disclosures. |
| 4 Campaigns | Core | Rate-drop refinance alerts to past clients and pre-approval nurture until the buyer goes under contract. |
| 5 Attribution | Core | Lead → funded loan by source. |
| 6 Website + forms | Core | Pre-qualification / short application only. The full application stays in the LOS secure portal. |
| 7 Calendar | Core | Consultation and application calls. |
| 8 Billing | Not needed | Fees are paid at closing; a credit-report fee is optional. |
| 9 Integrations | Core | LOS (Encompass, Arive), pricing engine, credit. |

## 3. Money it saves or earns

One loan officer or small broker shop originating through Encompass or Arive.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Compensation per funded loan | $3,000 | $4,000 | assumption (LO comp and loan size were not sourced) |
| Extra funded loans per month from speed to lead + pre-approval nurture | 0.25 | 0.5 | assumption |
| Extra refinance or repeat loans per month from rate-watch | 0.25 | 0.5 | assumption |
| Hours saved per month (document chase, status updates) | 10 | 20 | assumption |
| Processor cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Lead conversion | extra loans × comp | $750 | $2,000 |
| Past-client recapture | extra loans × comp | $750 | $2,000 |
| Hours saved | hours × hourly cost | $200 | $500 |
| **Total per month** | | **$1,700** | **$4,500** |
| Suggested Growth tier price (inference, see §4) | | $697 | $697 |
| **Net gain per month** | | **$1,003** | **$3,803** |
| Return on Growth price | | 2.4x | 6.5x |

- All value inputs are assumptions. Refinance volume depends on rates, which the notes do not forecast.
- Not counted: realtor-partner referrals (RESPA-sensitive), software consolidation.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Speed-to-lead agent with Reg Z-safe scripts, inbox, review requests, NMLS IDs auto-inserted in templates | $297/mo + $1,000 setup |
| Growth | Starter + loan pipeline, pre-approval nurture, document-chase agent, borrower / agent status updates, attribution | $697/mo + $1,500 setup |
| Complete | Growth + Encompass sync, rate-watch refinance pipeline, realtor / builder partner pipeline (RESPA-safe), done-for-you campaigns | $1,497/mo + $3,000 setup |

Benchmarks:

- No mortgage agency pricing was sourced.
- The market buys at company level, tied to the LOS, with individual LO add-ons (inference in the notes).
- CRM and LOS are separate purchases: independent CRMs like BNTouch integrate with several LOSs.

## 5. Pipelines

- **Purchase / Refi Loan (main):** New Lead → Contacted → Pre-qualification → Application Started → Credit Pulled → **Pre-approved** (letter issued) → Under Contract (property identified) → Submitted to Processing / LOS → Underwriting → Conditional Approval → Clear to Close → Funded / Closed → Post-close.
- **Rate-watch / refinance:** closed loans whose note rate is above a set threshold vs the current market.
- **Pre-approval nurture:** pre-approved, not yet under contract.
- **Realtor / builder referral partner:** RESPA-sensitive.
- **Past client:** anniversary, HELOC, purchase again.

## 6. Custom fields

Base fields are in `_shared.md`. Mortgage adds (borrower + loan):

| Field | Record | Type |
|---|---|---|
| Loan purpose | Deal | Select: Purchase, Rate / Term Refi, Cash-out Refi, HELOC, Reverse |
| Loan program | Deal | Select: Conventional, FHA, VA, USDA, Jumbo, Non-QM / DSCR |
| **Loan amount** | Deal | Currency |
| Purchase price / property value | Deal | Currency |
| LTV | Deal | Number (computed) |
| Down payment | Deal | Currency |
| **Credit band** (self-reported, before the pull) | Contact | Select: <620, 620–679, 680–739, 740+ |
| Annual income / DTI | Contact | Currency / number |
| Employment type | Contact | Select: W-2, self-employed |
| Occupancy | Deal | Select: primary, second home, investment |
| Property type / state | Deal | Select |
| Pre-approval issued / expiration | Deal | Date |
| Rate-lock date + **lock expiration** | Deal | Date |
| Note rate | Deal | Number |
| Closing / funding date | Deal | Date |
| Current rate and lender on existing mortgage | Contact | Number / text |
| Closed-loan rate (refi triggers) | Deal | Number |
| LOS loan number | Deal | Text (sync key) |
| LO NMLS ID / company NMLS ID | User / company setting | Text (auto-inserted in templates) |
| Buyer's agent | Deal | Lookup to partner |
| GLBA privacy notice delivered | Contact | Datetime |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| ICE Encompass | Most widely used US LOS (vendor claim). The only hard share found is 32% of lenders in a **2017** STRATMOR study (outdated) | **Encompass Developer Connect:** open APIs for Loan (field values), eFolder (documents), Contacts, Custom Data Objects, Webhooks (loan events) and Service ordering; ISV & Developer Partner Program; OAuth 2.0 | Join the partner program; webhook-driven sync |
| Surefire (ICE) | ICE's CRM. ICE was moving Encompass CRM customers to Surefire as of Jan 2025 (competitor claim) | Not verified | Replace; CSV |
| Arive | LOS | Not verified | Verify; CSV |
| BNTouch | Independent CRM integrating Encompass, LendingPad, BytePro, Calyx, Floify, Arive | Not verified | CSV |
| Total Expert, Jungo (Salesforce-based) | CRMs | Not verified | CSV |

## 8. KPIs for the dashboard

- Leads and contact rate.
- Applications.
- Pre-approvals.
- Pre-approval → contract.
- Pull-through (app → funded).
- Funded units and volume.
- Cycle time.
- Lock fallout.
- Realtor-partner referrals.
- Past-client recapture rate (refi).
- Cost per funded loan.

## 9. AI agent scripts

**Mortgage-specific jobs:**

- Reply to rate-shopping leads at once.
- Run a short pre-qualification: purpose, timeline, price range, self-reported credit band, employment type.
- Book consultation calls.
- Send the secure LOS application link.
- Chase documents and give status updates to borrowers and buyer's agents.
- Nurture pre-approved buyers.
- Send rate-watch alerts to past clients with approved, compliant copy.

**Must never:**

- State a rate, payment, term, down payment or finance charge without the required Reg Z disclosures. Any rate must be stated as an APR.
- Collect a full application (1003), SSN or bank statements in chat. Route to the LOS secure application.
- Use a consumer's current lender's name in an ad.
- Call a broker a "counselor", imply government endorsement, or use "fixed" misleadingly.
- Give trigger terms in another language with English-only disclosures.
- Offer anything of value for realtor referrals.
- Make outbound AI calls without consent.

## 10. Compliance flags

- `regz_trigger_term_filter` (12 CFR 1026.24):
  - Downpayment, number of payments / term, payment amount or finance charge triggers full disclosure.
  - Rates must be stated as APR.
  - §1026.24(i) bans a list of misleading practices for dwelling-secured ads.
- `nmls_id_in_templates` (12 CFR 1026.36(g)): company and LO names and NMLSR IDs on the application, TILA disclosures, note and security instrument.
- LO compensation (§1026.36(d)): pay cannot be based on loan terms, and no dual compensation. Do not build comp logic around loan terms.
- `glba_safeguards`: MFA, encryption, vendor oversight, 30-day FTC breach notice (500+ consumers).
- `respa_partner_comarketing` (Reg X 1024.14): no referral fees or things of value; fair-market-value MSAs.
- `no_full_1003_in_chat`.
- `tcpa`: consent evidence on purchased leads. The one-to-one consent rule was vacated in January 2025.

## 11. Gaps

- No LO compensation, average loan size or broker revenue figures. All ROI values are assumptions.
- No current LOS / CRM market share (STRATMOR / ICE data not retrieved).
- API status for Arive, Total Expert, BNTouch, Jungo and Surefire was not verified.
- The effect of the CFPB's 2025 guidance withdrawals (including RESPA §8 advisory opinions) on co-marketing was not retrieved.
- No mortgage agency pricing.

## 12. Sources

- https://newslink.mba.org/mba-newslinks/2025/september/mba-newslink-wednesday-sept-3-2025/mba-chart-of-the-week-mortgage-industry-employment/
- https://www.housingwire.com/articles/loan-officer-growth-2025/
- https://www.nar.realtor/research-and-statistics/quick-real-estate-statistics
- https://mortgagetech.ice.com/resources/encompass-developer-connect
- https://bntouch.com/mortgage-crm-with-encompass-integration/
- https://www.mortgagenewsdaily.com/opinion/08162018-libor-substitutes
- https://www.law.cornell.edu/cfr/text/12/1026.24
- https://www.law.cornell.edu/cfr/text/12/1026.36
- https://www.law.cornell.edu/cfr/text/12/1024.14
- https://www.ftc.gov/business-guidance/privacy-security/gramm-leach-bliley-act
- https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule

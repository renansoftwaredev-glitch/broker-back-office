# Real estate (agents, teams, small brokerages) industry pack

Archetype: high-ticket consult (base pack: [_shared.md](_shared.md)). Build priority: **#11 of 23**. Compliance: **Medium** (Fair Housing, RESPA §8, NAR buyer-agreement gate). Integration: **Low difficulty** (Follow Up Boss has a documented API and webhooks).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US agents | About 1.5M agents. The exact 2025–26 NAR membership was not retrieved | Notes (estimate) |
| Agent profile | 87% independent contractors; 55% affiliated with independent (non-franchise) firms; 12 years median experience; 74% very certain to stay active 2+ years (n=4,947, March 2025) | NAR 2025 Member Profile |
| Typical revenue | Median agent gross income **$58,100** with 10 transaction sides and $2.5M volume (2024 data) | NAR 2025 Member Profile |
| Average ticket | ~$5,800 gross income per side, on an average price of ~$250k per side (both derived). Market: existing-home sales 3.98M annualized (August), median price $429,100 | Derived from NAR; NAR quick stats |
| Client lifetime value | Not in the notes. The sphere and past-client pipeline drives repeat and referral business | — |
| Buyer trend | First-time buyers at a historic-low 21% share (July 2024–June 2025); median first-time buyer age 40. 25% of members cite affordability as buyers' biggest hurdle | NAR |
| Tech | 68% of agents use AI, but 46% see no noticeable impact; 7% use chatbots for lead capture; 21% use a CRM with AI insights. 79% use e-signature | HousingWire on NAR 2025 Tech Survey |

## 2. What they need and why

| Module | Fit | Pain it solves for an agent or team |
|---|---|---|
| 1 Core CRM | Core | Buyer and seller pipelines, plus a sphere that turns past clients into repeat and referral deals. |
| 2 Conversations inbox | Core | Leads come by text and social DMs. Social media (39%) and CRM (23%) produce the best leads. |
| 3 AI agents | Core | Only 7% use chatbots for lead capture. Portal leads go cold fast; the AI replies in seconds and nurtures for months. |
| 4 Campaigns | Core | Buyers now take longer (median first-time buyer age 40). Long nurture, reactivation, home anniversaries and annual CMAs keep the agent top of mind. |
| 5 Attribution | Core | Source → closed GCI, so the agent stops paying for portals that don't close. |
| 6 Website + forms | Optional | IDX sites usually come from FUB, BoldTrail or Lofty vendors. |
| 7 Calendar | Core | Showings and listing appointments. |
| 8 Billing | Not needed | Commission is paid at closing. |
| 9 Integrations | Core | Follow Up Boss / BoldTrail / MLS / IDX / Zillow. |

## 3. Money it saves or earns

One median agent: 10 transaction sides a year, $2.5M volume, $58,100 gross income (NAR 2025).

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Gross income per transaction side | $5,810 | $5,810 | Derived: NAR 2025 median $58,100 ÷ 10 transactions |
| Extra closings per year from speed to lead + long nurture | 1 | 2 | assumption |
| Extra closings per year from sphere / past-client touches | 0.5 | 1 | assumption |
| Hours saved per month (ISA / follow-up work) | 10 | 20 | assumption |
| Cost per hour | $20 | $25 | assumption |
| Software replaced per month | $69 | $108 | Follow Up Boss Grow $69/user (+$39 calling) |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Lead conversion | extra closings ÷ 12 × income per side | $480 | $970 |
| Sphere and referrals | extra closings ÷ 12 × income per side | $240 | $480 |
| Hours saved | hours × hourly cost | $200 | $500 |
| Software consolidation | replaced subscription | $70 | $110 |
| **Total per month** | | **$990** | **$2,060** |
| Suggested Growth tier price (inference, see §4) | | $149 | $149 |
| **Net gain per month** | | **$841** | **$1,911** |
| Return on Growth price | | 6.6x | 13.8x |

Sanity check: $58,100 a year is about $4,840 a month. One extra closing a year covers a $300–$500/mo platform fee (notes' inference).

- Brokerage splits are not deducted (the notes give no split data). Teams scale roughly per agent.
- Not counted: listing appointments won, reviews.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Speed-to-lead text and chat agent on portal / IDX leads, inbox, review requests | $97/agent/mo |
| Growth | Starter + buyer / seller pipelines with the buyer-agreement gate, long nurture, sphere campaigns, showing booking, source → GCI | $149/agent/mo |
| Complete (team / brokerage) | Growth + FUB / MLS sync, AI voice / ISA agent, referral and lender-partner pipelines (RESPA-safe), team routing and reporting | $499/mo for up to 5 agents, then per seat |

Benchmarks:

- No agency pricing sourced.
- Agents already pay out of pocket: 34% spend $50–$250/mo on tech, 20% $251–$500, 24% over $500.
- Follow Up Boss: Grow $69/user/mo (+$39 calling), Pro $499/mo for 10 users, Platform $1,000/mo for 30 users.
- Brokerages are the most likely payer for CRM (36%), and 67% of agents say their brokerage provides the tools they need. **Sell team and brokerage plans for scale.**
- Inference from the notes: a per-agent seat under ~$150/mo fits existing budgets, and one extra closing a year (~$5,800) covers a $300–$500/mo fee.

## 5. Pipelines

- **Buyer:** New Lead → Attempted → Connected → Qualified (timeline / budget / pre-approval) → Buyer Agreement Sent → **Buyer Agreement Signed** (hard gate before Showing) → Showing → Offer Submitted → Under Contract → Closed → Post-close.
- **Seller / Listing:** New Lead → Connected → Valuation / CMA Sent → Listing Appointment Set → Listing Agreement Signed → Active Listing → Under Contract → Closed.
- **Second pipelines:**
  - Long-term nurture (6–24-month buyers / sellers; drip + AI re-engagement).
  - Sphere / past client (home anniversary, annual CMA, referral asks).
  - Agent-to-agent referral (fee tracking).
  - Lender / vendor partner (RESPA-sensitive).

## 6. Custom fields

Base fields are in `_shared.md`. Real estate adds:

| Field | Record | Type |
|---|---|---|
| Client type | Contact | Select: Buyer, Seller, Buyer+Seller, Renter, Investor |
| Timeline | Contact | Select: 0–3, 3–6, 6–12, 12+ months |
| Price range min / max | Contact | Currency |
| Areas / ZIPs | Contact | Multi-select |
| Beds / baths / property type | Contact | Number / select |
| **Pre-approval status** | Contact | Select: None, Pre-qualified, Pre-approved |
| Lender | Contact | Lookup to partner |
| Pre-approval amount / expiration | Contact | Currency / date |
| **Buyer agreement status** | Deal | Select: Not sent, Sent, Signed, Expired |
| Buyer agreement signed date / type / term / compensation terms | Deal | Date / select / number / text |
| Listing agreement signed date | Deal | Date |
| List price / contract price | Deal | Currency |
| Contract date / closing date | Deal | Date |
| Commission % / GCI | Deal | Number / currency |
| Home to sell first? | Contact | Boolean |
| Current address + purchase anniversary | Contact | Address + date |
| MLS ID / property address | Deal | Text |
| Lead source | Contact | Select: Zillow, Realtor.com, IDX site, sphere, open house, social |

**Fair-housing rule for fields:** never create fields that record protected characteristics.

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Follow Up Boss | Ranks highest among solo agents and teams (review site, low rigor); "250+ integrations" | **Documented API + webhooks:** people created / updated / deleted, tags, `peopleStageUpdated`, relationships, texts, calls, email-marketing events. Only the account owner can manage webhooks | Build first; stage is the core sync object; CSV export also available |
| BoldTrail (formerly kvCORE) | Default for large teams and brokerages | Not verified | Verify; CSV |
| Lofty (formerly Chime) | AI lead scoring and AI SMS responder | Not verified | Verify; CSV |
| Wise Agent | Solo agents | Not verified | CSV |
| Sierra Interactive | IDX / CRM | API with client key + secret (evidence only from a third-party wrapper) | Verify |
| MLS / IDX / Zillow | Listing data and portal leads | Not researched | Lead intake via email parsing or partner feeds |

No public market-share percentages for FUB, BoldTrail or Lofty were found.

## 8. KPIs for the dashboard

- Leads by source.
- Speed to lead.
- Contact rate.
- Appointments set / met.
- Buyer agreements signed.
- Listings taken.
- Under-contract and closed units.
- GCI.
- Conversion by source.
- Average days lead → close.
- Sphere touches.
- Referral %.
- Cost per closing.

## 9. AI agent scripts

**Real-estate-specific jobs:**

- Reply to portal and IDX leads within seconds.
- Qualify timeline, budget and pre-approval status.
- Send the buyer agreement for e-signature when the buyer wants to tour.
- Book showings **only after the agreement is signed**, when the brokerage requires it.
- Set listing appointments and send CMAs.
- Nurture 6–24-month leads.
- Run home-anniversary and referral touches.

**Must never:**

- Steer buyers toward or away from neighborhoods based on, or by describing, protected characteristics.
- Ask about race, color, religion, sex, handicap, familial status or national origin.
- Schedule a tour for an un-agreed buyer where the brokerage requires the agreement.
- Advertise buyer-broker compensation on the MLS.
- Give legal, tax or lending advice.
- Offer lender or title referrals in exchange for anything of value.

## 10. Compliance flags

- `fair_housing_ai_guardrails`:
  - 24 CFR 100.75 bans ads and statements showing preference or limitation by protected class.
  - It also covers **selecting media or locations that deny particular segments information**, which reaches AI ad targeting and agent scripts.
  - Block steering language and protected-class questions; audit ad audiences.
- `buyer_agreement_gate`. NAR settlement:
  - Written buyer agreement before touring, from Aug 17, 2024. "Working with a buyer" includes identifying properties, negotiating and presenting offers.
  - No buyer-broker compensation offers on the MLS (still negotiable off-MLS).
  - NAR pays $418M over ~4 years.
- `respa_partner_comarketing`: Reg X 1024.14. No referral fees or things of value; MSAs at fair market value for services actually performed.
- `tcpa_consent_on_portal_leads`: store consent evidence per lead.
- HUD's 2024 guidance on AI ad targeting and its status after 2025 withdrawals was not retrieved.

## 11. Gaps

- Exact NAR membership and the number of brokerages were not retrieved.
- No market share for RE CRMs.
- API status for BoldTrail, Lofty and Sierra was not verified.
- No RE-specific 2024+ lead-response mystery-shop study.
- No agency pricing for real estate.
- HUD AI-targeting guidance status was not retrieved.
- The CFPB's 2025 withdrawal of RESPA guidance and its effect on co-marketing was not retrieved.

## 12. Sources

- https://www.nar.realtor/newsroom/realtors-show-strong-commitment-to-profession-amid-market-headwinds-new-nar-report-finds
- https://www.nar.realtor/research-and-statistics/quick-real-estate-statistics
- https://www.nar.realtor/research-and-statistics/research-reports/highlights-from-the-profile-of-home-buyers-and-sellers
- https://www.housingwire.com/articles/nar-2025-technology-survey-realtor-tech-usage-trends/
- https://www.nar.realtor/news/real-estate-news/technology/the-top-tech-tools-giving-real-estate-agents-a-high-tech-edge
- https://cms.nar.realtor/sites/default/files/2025-09/2025-realtors-technology-survey-report-09-18-2025.pdf
- https://dupple.com/learn/best-crm-for-real-estate
- https://docs.followupboss.com/reference/webhooks-guide
- https://www.followupboss.com/pricing
- https://pkg.go.dev/github.com/cu-library/tyro
- https://apitracker.io/a/sierrainteractive/products
- https://nar.realtor/sites/default/files/documents/nar-settlement-faq-2024-05-31.pdf
- https://www.realmls.com/NAR-settlement/
- https://www.law.cornell.edu/cfr/text/24/100.75
- https://www.law.cornell.edu/cfr/text/12/1024.14

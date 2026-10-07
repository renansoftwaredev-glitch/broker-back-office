# Gym + health club industry pack

Archetype: membership (base pack: [_shared.md](_shared.md)). Build priority: **#17 of 23**. Compliance: **Medium** (state auto-renewal and health-club cancellation laws). Integration: **High difficulty** (ABC is contract-locked with per-club data releases; ClubReady is not self-serve).

Best fit: independents and small chains (1–50 locations), with the platform as the CRM + AI layer on top of ABC or ClubReady.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US businesses | ~107,878 gym, health and fitness club businesses in 2026 (+1.3%; 2.1%/yr 2021–26). NAICS 713940: ~107,751 establishments and ~$47.0B revenue (scope includes swimming, skating and racquet facilities) | IBISWorld; Grata |
| Demand | 81M Americans held memberships in 2025 (record, +5.2%); 26.1% of people aged 6+; ~7B visits | HFA |
| Typical revenue | Median per location: $1.2M (budget), $1.8M (mid), $3.8M (higher-priced). Median EBITDA 23.6%. ~70% of costs are rent and staff. Median revenue growth 9.9% (2024). Benchmark participants skew larger | ABC citing HFA 2025 |
| Average ticket | HFA tiers: budget under $40/mo, mid $41–$69, higher-priced $70+. Average $58/mo (RunRepeat via aggregator, weak) | ABC; schedulingkit |
| Member lifetime value | Computed, not sourced: $58 × 16–23 months ≈ $940–$1,330; premium clubs ≈ $1,100–$1,600+ before PT. Tenure: 16.2 months gym-floor-only vs 22.6 months group training (Les Mills). An aggregator cites a ~3-year average duration | ABC; Churnkey |
| Secondary revenue | 22.6% of members use personal training and 32.3% small-group training. PT clients on ABC +78% YoY (Q1 2025). Average 21 PT sessions a year in 2024, down from 28 in 2019 | ABC citing HFA |
| Trend | H1 2026: traditional-gym cancellations +8% YoY, check-ins +1%. Gen Z churn 54.42% vs 26.48% for 65+ | ABC Wellness Watch; HFA |

## 2. What they need and why

| Module | Fit | Pain it solves for a gym |
|---|---|---|
| 1 Core CRM | Core | ABC handles billing, not the lead and member journey. The CRM owns leads, onboarding and saves. |
| 2 Conversations inbox | Core | 71% of emails to athletic clubs went unanswered (89% at multi-site independents). One inbox fixes that. |
| 3 AI agents | Core | 52% of gym searches happen outside opening hours, peaking midnight–5 AM. The AI books tours and guest passes all night. A voice agent covers the front desk. |
| 4 Campaigns | Core | Onboarding-90, attendance nudges, failed-payment, PT upsell and win-back sequences. |
| 5 Attribution | Core | Heavy paid ads. The owner sees cost per acquired member, not cost per lead. |
| 6 Website + forms | Optional | Franchise or vendor sites are common, but waivers and guest-pass forms are still needed. 66% of gym websites lack FAQs (85% of independents). |
| 7 Calendar | Optional | Tours, PT and assessments only. Classes stay in ABC. |
| 8 Billing | Optional | ABC / ClubReady own EFT and agreements. Replacing them is heavy. |
| 9 Integrations | Core | ABC / ClubReady sync for members, check-ins and billing status; Kisi / Brivo access control. |

## 3. Money it saves or earns

One independent club, about 1,200 members at the $58 average monthly dues, running ABC, ClubReady or similar for billing.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Active members | 1,200 | 1,200 | assumption (HFA budget-club median revenue $1.2M ÷ 12 ÷ $58 ≈ 1,700; smaller independent assumed) |
| Monthly dues | $58 | $58 | RunRepeat average via schedulingkit (aggregator, weak) |
| Paid leads per month | 200 | 200 | assumption |
| Extra lead-to-member conversion | 0.5% | 1% | assumption (KeepMe: 3–6 of 100 paid leads join; 57% of inquiries get no reply) |
| Share of dues uncollected | 4% | 8% | Gymdesk Benchmark 2026: 8% uncollected (MA-heavy platform data); conservative half |
| Share of uncollected recovered by dunning | 20% | 40% | assumption |
| Monthly churn | 3.4% | 3.4% | Derived from HFA 2025 66.4% annual retention (global sample) |
| Relative churn reduction from onboarding/attendance nudges | 5% | 10% | assumption |
| Extra months kept per saved or rejoined member | 6 | 6 | assumption |
| Former members rejoining per month | 2 | 4 | assumption |
| Front-desk hours saved per month | 20 | 40 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Faster lead response | leads × extra conversion × dues × 12 (first-year value) | $700 | $1,390 |
| Failed-payment recovery | members × dues × uncollected share × recovery rate | $560 | $2,230 |
| Early-churn saves | members × churn × reduction × months kept × dues | $710 | $1,420 |
| Win-back | rejoins × months kept × dues | $700 | $1,390 |
| Staff hours saved | hours × hourly cost | $400 | $1,000 |
| **Total per month** | | **$3,070** | **$7,430** |
| Suggested Growth tier price (inference, see §4) | | $1,500 | $1,500 |
| **Net gain per month** | | **$1,570** | **$5,930** |
| Return on Growth price | | 2.0x | 5.0x |

Sanity check: 1,200 members × $58 is about $69,600 a month in dues. The base total is about 11% of that.

- Not counted: PT upsell, reviews, software consolidation (ABC/ClubReady stay as billing system).
- Do not mix HFA's consumer 'churn' of 7.1% with the operator retention of 66.4%; they measure different things.
- Weak sources: the $58 average and the 8% uncollected figure come from an aggregator and an MA-heavy vendor benchmark.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price per location (inference) |
|---|---|---|
| Starter | Base Starter: 24/7 lead agent, tour / guest-pass reminders | $399/mo + $500 setup |
| Growth | Base Growth + PT upsell pipeline, voice front desk, ABC read sync | $1,500/mo + $1,500 setup |
| Complete | Base Complete + failed-payment recovery driven by ABC billing status, Kisi / Brivo access sync, corporate-wellness pipeline | $3,000/mo + $2,500 setup |

Benchmarks:

- Gym agency retainers: "a few thousand dollars a month" for one site up to "well into five figures" for multi-location.
- Percent-of-ad-spend fees are in the low-to-mid double digits with a floor (Stackmatix).
- General agency retainers: $3,500–$15,000+/mo (Clicksgeek).
- A low-end franchise example: My Gym at $29/mo DIY, or $250 setup + $99/mo per location per campaign.
- The notes' inference: software-only $199–$399 and done-for-you $1,000–$3,000 per location.

## 5. Pipelines

- **Membership Sales:** New Lead → Contacted → Tour / Guest Pass Booked → Tour Showed → Trial / Guest Pass Active → Offer Presented → Joined (Agreement Signed) → Onboarding (Day 0–90) → Active Member. Lost: No Show / Not Interested / Price / Joined Competitor.
- **PT & Upgrade Upsell:** PT Interest → Complimentary Session Booked → Session Done → Package Sold → Renewal Due.
- **Corporate / B2B Wellness (optional):** Prospect → Proposal → Signed → Employees Enrolled.
- Plus the base Onboarding 90, Failed Payment Recovery, Cancellation Save and Win-back pipelines.

## 6. Custom fields

Base fields are in `_shared.md`. Gym adds:

| Field | Record | Type |
|---|---|---|
| access_card_id / fob_id | Contact | Text |
| access_status | Contact | Picklist (synced to Brivo / Kisi) |
| pt_package_sessions_remaining | Contact | Number |
| assigned_trainer | Contact | User lookup |
| add_ons | Contact | Multi-select: tanning / childcare / towel / locker |
| corporate_account | Contact | Company lookup |
| annual_fee_due_date | Contact | Date |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| ABC Fitness (Ignite, Evo) | "Trusted by 40% of US clubs" (vendor claim). With Glofox: ~31M members, 24,000+ locations worldwide | REST (OAuth2 / Basic): members, prospects, clubs, calendars, employees. **Contract-locked:** partner agreement, per-club and per-endpoint whitelisting, signed Client Data Release Authorization per club, reported monthly API fee. Partner Marketplace exists | Partner application; read-mostly sync; owner signs a data release per club |
| Glofox (ABC) | Boutique / smaller | OpenAPI + signed webhooks; static keys; approval-gated; no sandbox (graded D+) | Approval, then API |
| ClubReady | Mid-market | ~130 endpoints (members, prospects, contracts, bookings, check-ins, billing, messaging). API key + Azure APIM key. Not self-serve; pricing and limits negotiated (graded C) | Signed agreement |
| Club OS | CRM add-on | No information found | Not researched |
| Daxko | Owner of Zen Planner | See boutique file | — |
| Kisi (access control) | 24-hour clubs | Public open API + SDKs. Integrates with ABC Glofox, ABC Ignite, Mindbody, PushPress, Zen Planner, Gymdesk, TeamUp, Gymflow | Direct API |
| Brivo (access control) | 24-hour clubs | Open API; "AI agent-friendly" API launched May 2026. A franchise synced members to grant or revoke access by payment status | Direct API |

## 8. KPIs for the dashboard

Base KPIs, plus:

- PT penetration % and PT revenue.
- Secondary revenue per member.
- Ghost-member % (4.6% never visited in 2025).
- Peak-hour utilization.
- Corporate members.

## 9. AI agent scripts

**Gym-specific jobs** (on top of the base script):

- Answer after-hours searches and DMs.
- Book tours and guest passes.
- Answer the front-desk phone.
- Book complimentary PT sessions.
- Tell past-due members how to restore access with a card-update link.
- Answer corporate-wellness inquiries.

**Must never:**

- Refuse, stall or route a cancel request into a call. NY and NYC require an online or email path.
- Take card numbers.
- Promise fitness or weight-loss results.
- Give injury or medical advice.

## 10. Compliance flags

- All base membership flags apply:
  - Cancel parity.
  - Timestamped cancel requests.
  - Non-blocking save offers.
  - Renewal and price-change notices.
  - Cooling-off.
  - Refund SLA.
  - Affirmative auto-renew consent.
- New York GBL §§621–624 health-club law, the 2025 any-channel cancellation amendment, and NYC rule 6 RCNY §5-110 (Oct 1, 2026). Equinox paid $600,000 over a "cancellation maze" (May 2025).
- Access suspension tied to billing status (Kisi / Brivo) should follow the club's written policy. No source covers notice rules for suspension.
- TCPA and 10DLC for lead texting. Outbound AI voice is blocked without consent.

## 11. Gaps

- No independent US market share for ABC, ClubReady or others. The 40% is a vendor claim.
- No Club OS information.
- No reliable US monthly churn split by segment.
- The often-quoted "7.3% monthly churn, Q1 2026" is car-wash data. Excluded.
- No fitness-specific win-back, save-offer or freeze save rates.
- HFA revenue medians skew to larger operators. SMB independent revenue is not covered.
- No fitness agency-owner pricing survey.
- Census CBP / QCEW counts were not retrieved.

## 12. Sources

- https://www.ibisworld.com/united-states/number-of-businesses/gym-health-fitness-clubs/1655/
- https://grata.com/market-research/713940-fitness-recreational-sports-centers
- https://www.healthandfitness.org/81-million-americans-were-members-of-a-fitness-facility-in-2025-new-hfa-report-finds/
- https://abcfitness.com/?p=28703
- https://schedulingkit.com/hub/industry-guides/fitness-booking-statistics
- https://churnkey.co/blog/membership-churn/
- https://www.webtonic.io/blog/fitness-lifecycle-and-retention-marketing-statistics
- https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion
- https://gymdesk.com/blog/martial-arts-industry-statistics
- https://www.stackmatix.com/blog/gym-marketing-agency
- https://clicksgeek.com/marketing-agency-retainer-pricing/
- https://www.searchcommander.com/?p=1813
- https://www.glofox.com/mindbody-vs-glofox-in/
- https://siliconrepublic.com/?p=987239
- https://supergood.ai/api-report-card/abc-fitness
- https://abcfinancial.3scale.net/docs
- https://abcfitness.com/partners/
- https://supergood.ai/api-report-card/glofox
- https://supergood.ai/api-report-card/clubready
- https://www.getkisi.com/integrations
- https://secure.businesswire.com/news/home/20260514005426/en/Brivo-Unveils-AI-Agent-Friendly-API
- https://brivo.com/partners/become-a-tech-partner/
- https://gymdesk.com/blog/click-to-cancel-gym-compliance

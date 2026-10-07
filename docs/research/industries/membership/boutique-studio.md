# Boutique fitness studio industry pack (yoga, pilates, cycling, barre, CrossFit-style boxes)

Archetype: membership (base pack: [_shared.md](_shared.md)). Build priority: **#13 of 23**. Compliance: **Medium** (auto-renewal and cancellation laws). Integration: **Medium** (Mindbody per-site activation and metered calls; PushPress and Wodify keys are self-serve).

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US studios | **No count of US boutique studios found.** CrossFit: ~5,000 US affiliates (about half of global). The global count fell from 11,366 (Mar 2024) to 9,899 (Mar 2025), −13%, after the affiliate fee rose from $3,000 to up to $4,500/yr; ~9,300 projected for 2026 | Fitness Avenue (CrossFit map) |
| Demand | Yoga is the most widely practiced facility activity (17.7M members) | HFA 2026 |
| Momentum | Studio cancellations −6% YoY and check-ins +27% in H1 2026 (vs gyms +8% / +1%) | ABC Mid-Year 2026 via Webtonic |
| Typical revenue | Not in the notes | — |
| Average ticket | Unlimited plans $110–$360/mo (unverified). Drop-in $35 (ClassPass data via aggregator, weak). Average class price $21.32, +6% YoY (unverified) | Search summaries; schedulingkit |
| Member lifetime value | Group-format tenure 22.6 months vs 16.2 gym-floor-only. Gym-only members are 56% more likely to cancel than group-format members. 75–80% annual retention (unsourced in article). Inference: ~$150/mo could reach $3,000+ LTV, an upper bound | ABC citing Les Mills / HFA; Uptivo |

## 2. What they need and why

| Module | Fit | Pain it solves for a studio |
|---|---|---|
| 1 Core CRM | Core | Tracks every intro-offer buyer to a membership decision, not just a class roster. |
| 2 Conversations inbox | Core | DMs and texts about classes and intro offers in one place. |
| 3 AI agents | Core (chat) / optional (voice) | The chat agent sells and books the intro offer at 11pm. |
| 4 Campaigns | Core | First-class reminders, "3 classes in" membership offers, pack-to-membership upgrades, win-back. |
| 5 Attribution | Core | Cost per member by channel, including ClassPass / aggregator visitors converted direct. |
| 6 Website + forms | Core | Intro-offer landing pages and waivers. |
| 7 Calendar | Core, synced | Class booking stays in Mindbody / Wodify / PushPress; the CRM reads and triggers on it. |
| 8 Billing | Optional (core for new studios) | Mindbody / Glofox usually bill. New studios can start on Stripe. |
| 9 Integrations | Core | Mindbody, ClassPass, Wodify, PushPress. |

## 3. Money it saves or earns

One boutique studio (yoga, pilates, cycling, barre or a CrossFit-style box) with about 200 members on Mindbody, PushPress, Wodify or Zen Planner.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Active members | 200 | 200 | assumption |
| Monthly unlimited price | $110 | $150 | Unverified $110–$360 range (search summary); $150 used in the notes' LTV example |
| Leads per month | 80 | 80 | assumption |
| Extra intro-offer → member conversion | 1% | 2% | assumption |
| Monthly churn | 1.8% | 2.4% | Derived from 75–80% annual retention (Uptivo, unsourced in the article) |
| Relative churn reduction | 10% | 10% | assumption |
| Extra months kept per saved or won-back member | 6 | 6 | assumption |
| Lapsed or ClassPass visitors converted per month | 1 | 2 | assumption |
| Hours saved per month | 10 | 20 | assumption |
| Cost per hour | $20 | $25 | assumption |
| Software replaced per month | $0 | $198 | Zen Planner Essentials $198 (website + lead capture); boxes on PushPress Grow would save $329 |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Intro-offer conversion (speed to lead) | leads × extra conversion × price × 12 | $1,060 | $2,880 |
| Churn saves | members × churn × reduction × months × price | $240 | $430 |
| Win-back / aggregator conversion | conversions × months × price | $660 | $1,800 |
| Staff hours saved | hours × hourly cost | $200 | $500 |
| Software consolidation | replaced subscription | $0 | $200 |
| **Total per month** | | **$2,160** | **$5,810** |
| Suggested Growth tier price (inference, see §4) | | $1,000 | $1,000 |
| **Net gain per month** | | **$1,160** | **$4,810** |
| Return on Growth price | | 2.2x | 5.8x |

Sanity check: 200 members × $150 is about $30,000 a month. The base total is about 19% of that, mostly from 2 extra members a month at first-year value.

- Not counted: class-pack → membership upgrades, workshops and teacher trainings, no-show fees.
- Weak sources: the boutique price range and retention rate are unverified or unsourced in the articles that cite them.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price per location (inference) |
|---|---|---|
| Starter | Base Starter + intro-offer chat agent | $299/mo + $500 setup |
| Growth | Base Growth + "3 classes in" offer and pack-to-membership upgrade campaigns, aggregator-convert pipeline, Mindbody / PushPress / Wodify sync | $1,000/mo + $1,500 setup |
| Complete | Base Complete + workshop / teacher-training pipeline, Stripe billing for new studios, done-for-you campaigns | $2,000/mo + $2,500 setup |

Benchmarks:

- No boutique-specific agency pricing was found. The anchors are vertical add-ons the owner already sees:
  - PushPress Grow $329/mo (boxes).
  - Zen Planner Essentials $198, Ultimate $348 (AI email/text campaigns), Engage from $249.
- The notes' general inference: $199–$399 software-only and $1,000–$3,000 done-for-you per location.

## 5. Pipelines

- **Intro Offer (main):** New Lead → Contacted → Intro Offer Purchased (first class free / 2-week unlimited) → First Class Booked → First Class Attended → 3+ Classes Attended → Membership / Package Offer → Converted to Membership / Class Pack → Active Member. Lost: Intro Expired.
- **Class-Pack to Membership Upgrade.**
- **Freeze / Pause.**
- **Teacher Training / Workshops** (yoga / pilates).
- **ClassPass / Aggregator Convert:** aggregator visitor → direct intro offer → member.
- **Boxes: No-Sweat Intro / Foundations:** Booked → Attended → Foundations / On-Ramp Enrolled → Graduated to Membership.
- Plus the base Cancellation Save and Win-back pipelines.

## 6. Custom fields

Base fields are in `_shared.md`. Boutique adds:

| Field | Record | Type |
|---|---|---|
| class_credits_remaining | Contact | Number |
| pack_expiry_date | Contact | Date |
| intro_offer_type | Contact | Picklist |
| intro_offer_expiry | Contact | Date |
| favorite_class_types | Contact | Multi-select |
| preferred_instructor | Contact | Lookup |
| no_show_count / late_cancel_count | Contact | Number |
| aggregator_source | Contact | Picklist: ClassPass / Wellhub / none |
| foundations_completed (boxes) | Contact | Boolean |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Mindbody | Dominant in boutique fitness: 40,000–65,000+ businesses globally; 600M+ bookings a year | Public API v6 (REST) + Webhooks API + Consumer API. Self-serve sandbox; **production needs an activation code from each studio**. **Pricing conflict:** ~5,000 free calls per billing cycle then ~$0.002/call, webhooks free (Carly) **vs** a hard 1,000 calls/day cap with ~1/3 cent overage (supergood). Consumer bookings reportedly $15/location/integration, $1.30/class booking, $2.50/appointment booking (search summary). No API path for gift cards, family accounts or enrollment payment plans | Use webhooks (free); minimize polling; put metered costs in COGS; owner activation step at onboarding |
| Glofox (ABC) | Studios | OpenAPI + signed webhooks; static keys; approval-gated; no sandbox | Approval, then API |
| Zen Planner (Daxko) | 5,000+ businesses | OpenAPI v1.0 (~63 operations), OAuth2 client credentials, webhooks for person and attendance events. **Credentials only via a Daxko sales rep**; legacy integration being retired; reviewers report fees to export payment data | Sales-rep request; CSV |
| Wodify | CrossFit-style boxes | Documented v1 REST; customer generates an x-api-key; published rate limits | Self-serve, two-way |
| PushPress | Boxes | Public API, Zapier, export via reporting. Free $0, Pro $159, Max $229; Grow (CRM / marketing) $329; branded app $97; processing 2.75–4.99% + $0.30 | Self-serve, two-way |
| ClassPass | Aggregator | No public API information found | Track as lead source; convert direct |

## 8. KPIs for the dashboard

Base KPIs, plus:

- Class fill rate / utilization.
- No-show and late-cancel rate (15% average class no-show; weak source).
- Intro-offer → membership conversion.
- Class-pack → membership upgrade %.
- Aggregator visits vs direct revenue.
- Instructor retention by class.

## 9. AI agent scripts

**Boutique-specific jobs:**

- Sell and book the intro offer from DMs and web chat.
- Remind first-timers what to bring and when to arrive.
- After the 3rd class, present the membership or pack offer.
- Invite ClassPass visitors to a direct intro offer.
- Promote workshops and teacher trainings.
- Run base cancellation and win-back flows.

**Must never:**

- Stall cancellations.
- Take card numbers.
- Give medical or injury advice, e.g., about pregnancy or injuries (route to the instructor).
- Message aggregator users in ways the aggregator's terms forbid. The terms were not researched, so verify.

## 10. Compliance flags

- All base membership cancellation and auto-renewal flags apply:
  - CA AB 2863.
  - CO SB25-145.
  - VT and VA rules.
  - NY GBL §§621–624.
  - NYC 6 RCNY §5-110 (studios fit the NY "health club" definition; confirm per studio type).
- Mindbody per-studio activation code is an owner-signed onboarding step.
- TCPA and 10DLC consent for class reminders vs promos. Outbound AI voice is blocked without consent.

## 11. Gaps

- No US count of boutique studios. The IBISWorld pilates/yoga page tried was the wrong page.
- No boutique revenue per studio.
- No reliable BTQ intro-offer-to-membership conversion rate. Gymdesk's 73% is martial arts.
- Boutique price ranges are unverified.
- ClassPass API and Mindbody-ClassPass integration details were not verified.
- Gymdesk, Ember, MyStudio and TeamUp APIs were not checked.

## 12. Sources

- https://www.fitnessavenue.ca/blogs/post/how-many-crossfit-gyms-are-there-2026-data-by-country
- https://www.healthandfitness.org/81-million-americans-were-members-of-a-fitness-facility-in-2025-new-hfa-report-finds/
- https://www.webtonic.io/blog/fitness-lifecycle-and-retention-marketing-statistics
- https://abcfitness.com/?p=28703
- https://uptivo.fit/blog/gym-member-retention-statistics
- https://schedulingkit.com/hub/industry-guides/fitness-booking-statistics
- https://supergood.ai/api-report-card/mindbody
- https://www.usecarly.com/blog/mindbody-api/
- https://apis.io/plans/mindbody/mindbody-plans-pricing/
- https://supergood.ai/api-report-card/glofox
- https://zenplanner.com/pricing/
- https://supergood.ai/api-report-card/zen-planner
- https://docs.wodify.com/docs/getting-started
- https://help.wodify.com/hc/en-us/articles/40131215742231-Wodify-APIs
- https://www.pushpress.com/pricing
- https://gymdesk.com/blog/click-to-cancel-gym-compliance

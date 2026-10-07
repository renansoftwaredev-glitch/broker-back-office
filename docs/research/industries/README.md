# Industry packs: index

There are 23 industry packs in 6 archetypes. Each archetype folder has a `_shared.md` base pack. Each industry file lists only its differences, in the same 12 sections:

1. Snapshot
2. What they need and why
3. Money it saves or earns
4. Offer tiers
5. Pipelines
6. Custom fields
7. Tools they use today
8. KPIs
9. AI agent scripts
10. Compliance flags
11. Gaps
12. Sources

Cross-industry rules are in [../cross-cutting/compliance-and-hosting.md](../cross-cutting/compliance-and-hosting.md) and [../cross-cutting/ghl-export-and-competitors.md](../cross-cutting/ghl-export-and-competitors.md).

**How to read the numbers:**

- ROI figures are **monthly, for one typical single-location business**, as *conservative – base*.
- They come from formulas whose inputs are either sourced from the research notes or labeled "assumption". The full model is in §3 of each file.
- Many pain-point statistics come from vendors who sell the fix, and are flagged in each file.
- The build rank is a judgment that combines the per-archetype rankings in the research notes with six factors:
  - Pain size and how well it is documented.
  - Ability to pay (agency retainer bands).
  - Integration access.
  - Compliance build cost.
  - Market count.
  - Competition.

Module key: 1 CRM · 2 Inbox · 3 AI agents · 4 Campaigns · 5 Attribution · 6 Website + forms · 7 Calendar · 8 Billing · 9 Integrations.

## Index

| Industry | Archetype | Rank | Core modules | Top pain point | Headline ROI driver (conservative – base, per month) | Compliance | Integration difficulty | File |
|---|---|---|---|---|---|---|---|---|
| HVAC | Job / estimate | 1 | 1–9 (all) | Only ~52% of home-services callers reach a person (Invoca); HVAC may be ~34% (secondary) | Missed calls recovered $1,200–$5,750; total $3,700–$11,160 | Medium | Medium | [hvac.md](job-estimate/hvac.md) |
| Plumbing | Job / estimate | 2 | 1–9 (all) | Time-critical emergency and after-hours calls | Missed / after-hours calls $1,200–$3,110; total $2,330–$6,440 | Medium | Medium | [plumbing.md](job-estimate/plumbing.md) |
| Law firm | High-ticket consult | 3 | 1–9 (all) | Only 40% of firms answer the phone and 33% answer email (Clio 2024) | Missed calls recovered $2,310–$10,770 (fee is an assumption); total $4,310–$16,970 | High | Low (Clio open) | [law-firm.md](high-ticket-consult/law-firm.md) |
| Med spa | Appointment | 4 | 1–6, 8, 9 (7 sync) | New-client visits −11% in 2025; 37% cancel after only one rebook (Zenoti) | AI booking / faster response $1,170–$4,660; total $3,560–$10,310 | High (HIPAA if medical) | Medium | [med-spa.md](appointment-based/med-spa.md) |
| Dental | Appointment | 5 | 1–6, 9 (7 sync) | 20–38% of calls missed; 85% of those callers don't retry (vendor) | Missed calls recovered $1,780–$6,830; total $3,780–$11,630 | High (HIPAA) | Low | [dental.md](appointment-based/dental.md) |
| Roofing | Job / estimate | 6 | 1–6, 9 | Highest CPL in home services (~$228 Google); first responder wins | Speed to lead $2,400–$4,800; total $4,720–$9,640 | High | Medium | [roofing.md](job-estimate/roofing.md) |
| Coach / course creator | B2B + coaching | 7 | 1–8 | ~25% sales-call no-shows; leads scattered across DMs | Show-rate lift $1,440–$4,800; total $2,090–$6,400 | Medium | Low | [coach-course-creator.md](b2b-coaching/coach-course-creator.md) |
| Martial arts | Membership | 8 | 1–8 | Manual trial follow-up (85% automated vs 71% manual conversion); 8% of tuition uncollected | Trial conversion $500–$1,010; total $1,550–$3,570 | Medium | High for sync (replace via CSV) | [martial-arts.md](membership/martial-arts.md) |
| Chiropractic + PT | Appointment | 9 | 1–4, 6, 9 (5 and 8 for chiro; 7 sync) | 70% of PT patients don't finish the plan of care; no-shows 15–31% | New-patient capture $1,000–$2,480; total $2,360–$6,750 (+$450–$890 PT plan-of-care) | High (HIPAA + PI solicitation) | High | [chiropractic-physical-therapy.md](appointment-based/chiropractic-physical-therapy.md) |
| Restaurant | Hospitality / retail | 10 | 1–5, 9 | QSR misses 40% of calls, fast casual ~25% (vendor) | Missed calls recovered $680–$2,200; total $2,250–$6,500 | Medium | Medium (Toast gated) | [restaurant.md](hospitality-retail/restaurant.md) |
| Real estate | High-ticket consult | 11 | 1–5, 7, 9 | Only 7% of agents use chatbots for lead capture; long nurture cycles | Extra closings $480–$970 per agent; total $990–$2,060 per agent | Medium | Low (FUB open) | [real-estate.md](high-ticket-consult/real-estate.md) |
| Auto repair | Job / estimate | 12 | 1–5, 7, 9 | Up to 21% of service calls missed (Marchex) | Missed calls recovered $1,720–$2,960; total $4,010–$7,250 | Medium | Medium | [auto-repair.md](job-estimate/auto-repair.md) |
| Boutique studio | Membership | 13 | 1–7, 9 | 57% of fitness inquiries get no reply; intro-offer drop-off | Intro-offer conversion $1,060–$2,880; total $2,160–$5,810 | Medium | Medium | [boutique-studio.md](membership/boutique-studio.md) |
| Insurance agency | High-ticket consult | 14 | 1–4, 6, 9 | Renewal shopping after 21–24% premium increases | Renewal + cross-sell + service deflection; total $1,140–$2,900 (commission is an assumption) | Medium | High | [insurance-agency.md](high-ticket-consult/insurance-agency.md) |
| Veterinary | Appointment | 15 | 1–4, 6, 9 (7 sync) | 25–30% of calls unanswered; 85% don't call back (vendor) | Missed calls recovered $910–$3,750; total $3,510–$9,010 | Medium (state vet-records law) | High | [veterinary.md](appointment-based/veterinary.md) |
| Consultant | B2B + coaching | 16 | 1–4, 7, 8 | Referral-dependent pipeline; 41% want retainers but lack them | Retainer conversion $1,000–$3,000; total $2,070–$6,450 | Low | Medium | [consultant.md](b2b-coaching/consultant.md) |
| Gym / health club | Membership | 17 | 1–5, 9 | Failed payments cause up to 1 in 3 cancellations; 57% of inquiries unanswered | Failed-payment recovery $560–$2,230; total $3,070–$7,430 | Medium | High | [gym-health-club.md](membership/gym-health-club.md) |
| Cleaning | Job / estimate | 18 | 1–4, 6–8 | Converting one-time cleans to recurring; 14–18 month retention | Recurring conversions $1,040–$2,080; total $1,940–$3,950 | Low | Low | [cleaning.md](job-estimate/cleaning.md) |
| Retail | Hospitality / retail | 19 | 1–5, 9 | 70.22% of online carts abandoned (Baymard) | Cart recovery $340–$950; total $930–$2,500 | Low | Low | [retail.md](hospitality-retail/retail.md) |
| Mortgage | High-ticket consult | 20 | 1–7, 9 | Rate shoppers and refinance recapture; volatile LO base | Lead conversion / recapture $750–$2,000 each (comp is an assumption); total $1,700–$4,500 | High | Medium | [mortgage.md](high-ticket-consult/mortgage.md) |
| Salon / barber | Appointment | 21 | 1–4, 9 (7 sync) | 72% of once-rebooked appointments cancel; ~20% no-shows without reminders | No-show reduction $1,080–$3,080; total $2,160–$6,220 | Low | Medium | [salon-barber.md](appointment-based/salon-barber.md) |
| Marketing agency | B2B + coaching | 22 (end customer) / channel #1 | 1–5, 7, 8 | Cold-email reply rate down to 3.43%; 78% client retention at 7-figure | New clients $2,500–$8,000; total $4,830–$13,760 | Low | Low | [marketing-agency.md](b2b-coaching/marketing-agency.md) |
| Residential solar | Job / estimate | 23 | 1–3, 5, 6, 9 | Purchased leads close at 5–8%; CAC rising to ~$0.84/W | Speed to lead $7,780–$15,570 gross contract value; total $14,410–$32,140 | High (highest) | Medium | [solar.md](job-estimate/solar.md) |

Archetype base packs:

- [appointment-based/_shared.md](appointment-based/_shared.md)
- [membership/_shared.md](membership/_shared.md)
- [job-estimate/_shared.md](job-estimate/_shared.md)
- [high-ticket-consult/_shared.md](high-ticket-consult/_shared.md)
- [hospitality-retail/_shared.md](hospitality-retail/_shared.md)
- [b2b-coaching/_shared.md](b2b-coaching/_shared.md)

## Recommended build order

**Platform prerequisites:**

- Build the consent ledger, send-time guard, opt-out engine and AI-disclosure opening line first. Every pack uses them.
- Build the white-label / sub-account layer early. Agencies are the channel.
- Build the **healthcare cell** before rank 4.
- Build the **solar compliance engine** before rank 23.

1. **HVAC.** About 111k HVAC + plumbing establishments, $7,500 replacement tickets, the worst documented answer rates, and owners already used to paying agency retainers. Membership plans also exercise billing (module 8).
2. **Plumbing.** Same NAICS code and software as HVAC, so it is mostly a clone. The emergency-triage voice script is the main new work.
3. **Law firm.** The largest count (463k+ firms), the best-documented intake failure (40% answer the phone), and an open Clio API. No HIPAA cell needed, but strict AI guardrails.
4. **Med spa.** The highest marketing intensity, and 81% are single-location owners who buy directly. It uses every module. It needs the healthcare cell, which dental then reuses.
5. **Dental.** The largest healthcare universe (~136k establishments, ~$1M billings per owner dentist) and the easiest PMS sync (NexHealth, Open Dental). It shares the healthcare cell with med spa.
6. **Roofing.** ~95–109k mostly independent firms with the highest CPL in home services. The insurance-claim pipeline is a differentiator. It reuses the HVAC job engine plus deductible-rebate guardrails.
7. **Coach / course creator.** The best module fit (1–8) and buyers used to GoHighLevel at $97–$497. Easy APIs (GHL, Kajabi, Calendly). Ships the earnings-claim linter.
8. **Martial arts.** Incumbents have no API, so this is a full replacement (CSV + Stripe billing). NY and NYC cancellation laws name MA schools, so a compliant cancel flow sells. Small revenue per school limits price.
9. **Chiropractic + PT.** ~66k chiro + ~39k PT clinics with a strong dropout use case. Reuses the healthcare cell. Needs the PI solicitation hold, and EHR APIs are gated.
10. **Restaurant.** The largest count (~606k establishments) and AI voice is the clear hero. Thin margins, a ~50% five-year survival rate and Toast's gated API argue for low-friction pricing.
11. **Real estate.** A huge agent count with a cheap, easy integration (FUB). The CRM market is crowded and brokerages often pay, so sell team and brokerage plans.
12. **Auto repair.** The largest shop count (166k–227k). Steer sets the price ceiling, and Tekmetric is gated. Lead with Shopmonkey and AI phone answering.
13. **Boutique studio.** Growing (check-ins +27% in H1 2026), but Mindbody's per-site activation and metered API add cost. CrossFit boxes on PushPress / Wodify are easy first targets.
14. **Insurance agency.** A clear renewal and cross-sell ROI, but the AMS partner gates slow integration and commission data is missing.
15. **Veterinary.** High client value and no HIPAA, but IDEXX partner review and 24–72h batch data limit live booking.
16. **Consultant.** Becomes the reusable B2B base pack (accounts, proposals, retainers). Low volume, plus HoneyBook / Dubsado migration work.
17. **Gym / health club.** The biggest revenue per location, but ABC's contract-locked API and per-club data releases slow onboarding. Sell as a layer on top of ABC.
18. **Cleaning.** Many small firms with low compliance load, but price-sensitive (67% gross under $300k). A good self-serve volume play once booking and billing are mature.
19. **Retail.** Reuses the restaurant engine with open Shopify / Square / Lightspeed APIs, but per-store value is small.
20. **Mortgage.** The heaviest compliance build (Reg Z, NMLS, GLBA, RESPA) and LOS lock-in, on a shrinking-then-recovering LO base.
21. **Salon / barber.** Many shops, but low tickets ($77–$114), and the booking incumbents already bundle reminders. Ship it as a light self-serve tier.
22. **Marketing agency (as an end customer).** GHL's home turf and the most crowded segment. Its white-label features ship much earlier as the channel.
23. **Residential solar.** High tickets, but the market is forecast to shrink ~19% in 2026, and solar has the heaviest TCPA litigation and state sales laws. Ship last, compliance engine first.


## Corrections (2026-10-07 fact-check)

- Index ROI figures follow the recomputed §3 models (callback share 51% → 50% [assumption]): HVAC $1,220–$5,860 / $3,720–$11,270 → $1,200–$5,750 / $3,700–$11,160; plumbing $1,220–$3,170 / $2,350–$6,500 → $1,200–$3,110 / $2,330–$6,440; auto repair $1,750–$3,020 / $4,040–$7,310 → $1,720–$2,960 / $4,010–$7,250.

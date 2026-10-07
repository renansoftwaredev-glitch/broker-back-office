# Hair salon + barbershop industry pack

Archetype: appointment-based (base pack: [_shared.md](_shared.md)). Build priority: **#21 of 23**. Compliance: **Low**. Integration: **Medium** (booking tools mostly unverified; Mindbody needs per-site activation; Boulevard API is Enterprise-only).

One pack with a **booth-renter mode** (whose client is this?) and a **walk-in queue** option for barbers.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US establishments | ~84,000 hair-care employer establishments: almost 80,000 beauty salons and 5,000+ barbershops (June 2024). Solo / nonemployer counts are missing and likely much larger | First Research |
| Growth | BLS projects 5% employment growth for barbers, hairstylists and cosmetologists, 2024–2034 | Beancount citing BLS |
| Typical revenue | Zenoti 2025 medians: full-service $2.1M (75th $2.6M; 90th $5.3M); specialty salons $596k (75th $734k; 90th $1.33M). Zenoti customers skew larger; a typical independent is smaller | Zenoti (vendor) |
| Average ticket | Full-service median $114 (75th $139; 90th $169); specialty $77 (75th $90; 90th $142); median tip rate 12% | Zenoti |
| Client lifetime value | Not in the notes | — |
| Retention | First-visit retention averages 45–55%; 30–35% rebook at checkout | JeriCommerce (aggregator) |
| Memberships | Membership growth +36% (full-service) and +16% (specialty); membership salons grew revenue and retained existing guests at 4x the rate of others | Zenoti |

## 2. What they need and why

| Module | Fit | Pain it solves for a salon or barbershop |
|---|---|---|
| 1 Core CRM | Core (light) | Knowing who is due, who is drifting and whose client belongs to which stylist or booth renter. |
| 2 Conversations inbox | Core | Clients text and DM on Instagram. One inbox means no lost booking requests while hands are busy. |
| 3 AI agents | Core | The phone rings while every stylist is mid-service. The AI receptionist answers and books. |
| 4 Campaigns | Core | Clients rebooked only once cancel 72% of appointments vs 4% after two or more rebooks (Zenoti). Rebook nudges, win-back and review requests fix the leak. |
| 5 Attribution | Optional | Ad spend is usually low. |
| 6 Website + intake | Optional | Consult forms for extensions, color correction and bridal. |
| 7 Calendar | Sync | Vagaro, Square or Booksy stays the book. |
| 8 Billing | Optional | Deposits cut no-shows ~45% (SchedulingKit). Memberships are growing fast. |
| 9 Integrations | Core | Appointments and last-visit dates live in the booking / POS tool. |

## 3. Money it saves or earns

One independent salon or barbershop on Vagaro, Square, Booksy or similar. Zenoti's figures come from larger salons, so volumes here are set lower.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Appointments per month | 400 | 400 | assumption (Zenoti specialty-salon median $596k ÷ $77 ≈ 645/month; typical independent is smaller) |
| No-show rate | 10% | 15% | SchedulingKit: ~20% without reminders (aggregator). Lower values assume the booking tool already sends some reminders (assumption) |
| No-show reduction (reminders / deposits) | 35% | 45% | SchedulingKit: SMS reminders −35% (Vagaro data); deposits −45% |
| Average ticket | $77 | $114 | Zenoti 2025 medians: specialty $77, full-service $114 (vendor data, skews larger) |
| Unique clients per month | 300 | 300 | assumption |
| Extra rebook-at-checkout rate | 2% | 5% | assumption (Zenoti: 10% average vs 30% at top salons rebook within 24h) |
| Lapsed clients (90+ days) | 300 | 300 | assumption |
| Share won back per month | 2% | 3% | assumption |
| Hours saved per month (booking calls, DMs) | 8 | 16 | assumption |
| Cost per hour | $20 | $25 | assumption |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| No-show reduction | appointments × no-show rate × reduction × ticket | $1,080 | $3,080 |
| Rebook nudges | clients × extra rebook rate × ticket | $460 | $1,710 |
| Win-back of lapsed clients | lapsed × win-back rate × ticket | $460 | $1,030 |
| Staff hours saved | hours × hourly cost | $160 | $400 |
| **Total per month** | | **$2,160** | **$6,220** |
| Suggested Growth tier price (inference, see §4) | | $497 | $497 |
| **Net gain per month** | | **$1,663** | **$5,723** |
| Return on Growth price | | 4.3x | 12.5x |

Sanity check: 400 appointments × $114 is about $45,600 a month; the base total is about 14% of that. SchedulingKit puts no-show losses at about $3,600 a month for a salon without reminders (aggregator), close to the base no-show line.

- Not counted: missed calls (no salon stat), membership revenue, retail attach, and software consolidation (no salon tool prices in the notes).
- Vendor-biased: SchedulingKit is an aggregator that cites Vagaro platform data. Zenoti's benchmarks come from its own customers.

## 4. Offer tiers

| Tier | Modules | Suggested price (inference) |
|---|---|---|
| Starter | AI voice receptionist (3), inbox (2), review requests (4), CRM light (1), CSV import (9) | $197/mo, self-serve setup |
| Growth | Starter + rebook / win-back campaigns (4), booking-tool sync (7), consult forms (6) | $497/mo + $500 setup |
| Complete | Growth + deposits and memberships (8), booth-renter mode, IG DM chat agent (3), done-for-you campaigns | $997/mo + $1,000 setup |

Benchmarks:

- **No sourced salon or barbershop agency pricing.**
- The notes' inference is a low-touch, lower-priced self-serve tier, because a typical salon earns well under $1M at a $77–$114 ticket.
- Self-serve AI receptionists sell for $25–$899/mo ([AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025), vendor).
- GoHighLevel's snapshot ecosystem already includes a salon niche product (SalonOps), price not given.

## 5. Pipelines

- **P1 New Client:** Inquiry → First Visit Booked → Showed (New Client) → Rebooked 2nd Visit → Rebooked 2+ → Regular (3+ visits) → Member. "Rebooked 2+" is its own stage because two or more rebooks sharply cut cancellations.
- **P2 Retention:** Due (usual interval) → Reminder Sent → At Risk (interval + 14d) → Lapsed (90d+) → Win-back → Returned | Churned.
- **P3 High-ticket consults** (extensions, bridal, color correction): Inquiry → Consult → Quote → Deposit Paid → Booked → Completed.

## 6. Custom fields

Base fields are in `_shared.md`. Salon/barber adds:

| Field | Record | Type |
|---|---|---|
| Preferred Stylist / Barber | Contact | Staff lookup |
| Owning Booth Renter | Contact | Staff lookup (decides whose client this is) |
| Services | Contact | Multi-select: cut, color, highlights/balayage, extensions, blowout, keratin, beard/shave, kids |
| Usual Rebook Interval | Contact | Number (days) |
| Next Appointment | Contact | Date (synced) |
| Color Formula | Contact | Long text |
| Hair Type / Texture | Contact | Dropdown |
| Patch Test Date | Contact | Date |
| Average Ticket / Lifetime Spend | Contact | Currency (synced) |
| No-show Count | Contact | Number |
| Membership | Contact | Dropdown |
| Service Package | Deal (consults) | Dropdown |
| Quote / Deposit | Deal | Currency |
| Event Date | Deal | Date |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Vagaro | 85,000–100,000 owner-run salons, spas and studios (estimate); 84% US; 86% under 50 employees | Not verified | CSV; verify developer portal |
| Booksy | "Owns the barber" (Orbital) | Not verified | CSV; verify |
| Square Appointments | Common | Not verified for appointments (Square's retail APIs are self-serve OAuth) | Verify; CSV |
| Mindbody | Some salons | Public API; per-site activation code; clients, staff, schedules, sales, sign-ins | Direct API after owner activation |
| Boulevard | High-end salons | Enterprise-only API; Core / Premier get Zapier, Make, Shopify, Klaviyo connectors | Zapier / Make bridge or CSV |
| Booker (Phorest), Acuity, Fresha | Alternatives | Not verified | CSV |

These tools already bundle reminders and marketing. Win on AI answering, DMs, rebook depth and win-back, not on reminders.

## 8. KPIs for the dashboard

- Average ticket.
- Rebook-at-checkout % (industry average 10% within 24h vs 30% at top salons).
- First-visit retention %.
- Utilization per stylist (median 47–49%).
- No-show %.
- Online booking % (median 26–28%; 90th percentile 54–61%).
- Lapsed clients (90d+) and win-backs.
- Membership count.
- Revenue per stylist.
- Retail attach.
- Tip rate.

## 9. AI agent scripts

**Chat and voice jobs:**

- Answer calls and DMs while stylists work.
- Book into the stylist's or booth renter's own calendar.
- Take deposits for long or high-ticket services by Stripe link.
- Run consult intake for extensions, color correction and bridal (photos, history, event date).
- Nudge rebooks at the usual interval.
- Win back clients gone 90+ days.
- Send review requests.

**Must never:**

- Book a booth renter's client with another stylist without the renter's rules allowing it.
- Promise color or extension results.
- Advise on allergies or skin reactions beyond "the stylist will do a patch test".
- Post client photos without photo consent.
- Take card numbers.

## 10. Compliance flags

- No health-privacy regime applies.
- TCPA:
  - Reminders vs marketing consent kept separate.
  - Outbound AI voice blocked without consent.
- FTC Consumer Reviews Rule.
- FTC Endorsement Guides for before/after photos: typical results or a disclosure, plus photo consent.
- **Booth-renter consent (inference):** booth renters are independent businesses. CTIA and Twilio say SMS consent is per sender and not transferable. A renter's marketing texts likely need consent captured for that renter, not just for the salon. Verify with counsel.
- State cosmetology board rules were not researched.

## 11. Gaps

- No salon or barbershop agency pricing.
- No barbershop-specific no-show rate.
- No salon client LTV.
- Nonemployer (solo) counts are missing.
- API details for Vagaro, Booksy, Square Appointments and Fresha were not verified.
- Zenoti benchmarks skew to larger salons.
- SchedulingKit and JeriCommerce are aggregators.
- State cosmetology board rules were not researched.

## 12. Sources

- https://www.firstresearch.com/industry-research/Hair-Care-Services.html
- https://beancount.io/blog/2026/05/18/salon-barbershop-booth-rental-bookkeeping-schedule-c-vs-schedule-e-1099-shop-owners-booth-renters-self-employment-records-guide
- https://www.zenoti.com/thecheckin/the-2026-beauty-and-wellness-benchmark-report-salon-edition
- https://www.zenoti.com/thecheckin/how-salons-can-make-more-money-without-raising-prices
- https://blog.jericommerce.com/resources/spas-salons-medspas-retention-statistics
- https://schedulingkit.com/hub/industry-guides/salon-industry-scheduling-statistics
- https://www.withorbital.com/data/software/vagaro/
- https://www.idatalabs.com/tech/products/vagaro
- https://datahorizzonresearch.com/salon-booking-software-market-73037
- https://www.mindbodyonline.com/es-es/node/4140
- https://supergood.ai/api-report-card/boulevard
- https://supplygem.com/gohighlevel-snapshots/
- https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025
- https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf
- https://www.twilio.com/en-us/legal/messaging-policy
- https://djholtlaw.com/medspa-compliance-2025-your-essential-guide-to-avoiding-costly-penalties/
- https://www.ftc.gov/news-events/news/press-releases/2024/08/federal-trade-commission-announces-final-rule-banning-fake-reviews-testimonials


## Corrections (2026-10-07 fact-check)

- Self-serve AI receptionists: $25–$300/mo → $25–$899/mo (AgentZap, vendor).

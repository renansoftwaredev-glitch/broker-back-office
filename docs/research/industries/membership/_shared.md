# Membership base pack: "Membership Fitness Core" (shared by gyms, boutique studios, martial arts)

One base pack covers about 80% of the configuration. The gym, boutique and martial-arts files are thin overlays that list only their differences. Stage names and field lists are design proposals, not vendor standards. The notes found no vendor-neutral stage taxonomy.

## The shared business model

All three run the same funnel:

**lead → contacted → trial / tour / intro offer booked → showed → joined → onboarding (first 90 days) → active member**

After that comes a separate retention lifecycle. Why it matters:

- Most member loss happens in **months 2–4** after joining.
- Close to half of new members quit within six months (Uptivo).
- **Failed payments drive up to one in three gym cancellations** (ABC Fitness 2025).
- Annual retention averages 66.4% (HFA 2025, global sample), about 3.4% a month by simple compounding (inference). Group and boutique formats retain better.

## Base pipelines

1. **Acquisition** (overlay sets the entry offer): New Lead → Contacted → Tour / Trial / Intro Booked → Showed → Offer Presented → Joined → Onboarding → Active. Lost: No Show / Not Interested / Price / Joined Competitor / Intro Expired.
2. **Onboarding 90:** Joined → First Visit Done → Intro Session Booked → 8 Visits in 30 Days → Habit Formed (12 weeks) → Graduated. Targets the month 2–4 cancel window.
3. **Failed Payment Recovery:** Payment Failed → Auto-Retry → Member Notified → Card Updated / Promise to Pay → Recovered / Collections / Cancelled.
4. **Cancellation Save:** Cancel Request Received → Save Offer (freeze / downgrade / credit) → Saved / Frozen / Cancelled (Compliant). This pipeline must never block a cancellation.
5. **Win-back:** Lapsed 30 → Lapsed 90 → Lapsed 180 → Re-engaged (guest pass / class) → Rejoined / Do Not Contact.

## Base module fit

| Module | Base call | Why |
|---|---|---|
| 1 Core CRM | Core | The lead and member lifecycle sits outside billing systems |
| 2 Inbox | Core | 57% of email, Facebook and Instagram inquiries got no reply (KeepMe) |
| 3 AI agents | Core | 52% of gym searches happen outside opening hours |
| 4 Campaigns | Core | Onboarding, failed-payment, attendance and win-back sequences |
| 5 Attribution | Core | Agencies should be measured on cost per acquired member, not cost per lead (Stackmatix) |
| 6 Website + forms | Varies by overlay | Waivers and intro-offer pages |
| 7 Calendar | Varies | Tours / trials / intro classes; class schedules usually stay in the vertical tool |
| 8 Billing | Varies | Optional where ABC / Mindbody bill; core where Spark / Kicksite are replaced |
| 9 Integrations | Varies | System of record lives elsewhere for gyms and studios |

## Shared pain points (strong evidence)

1. **Slow or no lead response.** 57% of inquiries get no reply. Replies take 4h (email), 17.5h (Facebook) and 37h (Instagram).
2. **Low paid-lead conversion.** 3–6 of every 100 paid leads become members. 55% of operators send zero reminders before tours.
3. **Early churn.** About half quit within six months; peak cancellations come in months 2–4. 15% of new members delay their first visit by 2+ weeks.
4. **Failed payments.** Up to 1 in 3 gym cancellations. 37% of gyms have automatic retries off (Gymdesk).
5. **Attendance drop-off.** Low-attendance members churn at about 2x baseline. One staff interaction raises next-month return by 20%; 2–3 interactions raise it by 50% (Retention Guru via ABC).

Reviews and referrals are a likely sixth play, but no fitness-specific stat was found.

## Shared custom fields

| Field | Record | Type |
|---|---|---|
| membership_status | Contact | Picklist: lead / trial / active / frozen / past-due / cancelled / lapsed |
| membership_plan | Contact | Picklist |
| join_date | Contact | Date |
| agreement_start / agreement_end | Contact | Date |
| contract_type | Contact | Picklist: month-to-month / 12-mo / paid-in-full |
| monthly_dues | Contact | Currency |
| billing_status | Contact | Picklist: current / failed / retrying / collections |
| payment_method_type | Contact | Picklist: card / ACH / neobank (17% of 2025 gym joins paid from neobank accounts) |
| failed_payment_count | Contact | Number |
| last_payment_date | Contact | Date |
| first_visit_date / last_visit_date | Contact | Date |
| visits_last_30d / avg_visits_per_week | Contact | Number |
| freeze_status + freeze_start / freeze_end | Contact | Boolean + dates |
| cancel_request_date | Contact | **Datetime, timestamped** (required for NYC) |
| cancel_reason | Contact | Picklist |
| lead_source | Contact | Picklist incl. paid social / Google / referral / walk-in / aggregator |
| referred_by | Contact | Contact lookup |
| goals | Contact | Multi-select: weight loss / strength / stress / sport / self-defense / confidence |
| waiver_signed | Contact | Boolean + date + document link |
| sms_consent / email_consent | Contact | Boolean + timestamp |
| auto_renew_consent | Contact | Checkbox + timestamp (CA, VT, ROSCA) |
| churn_risk_score | Contact | Number (AI-computed) |
| home_location | Contact | Lookup |
| offer_presented | Deal | Picklist |
| trial_start / trial_end | Deal | Date |
| tour_or_trial_showed | Deal | Boolean |
| objection | Deal | Picklist |
| agreement_value / deposit_paid | Deal | Currency |
| salesperson | Deal | User |

## Shared ROI drivers (formulas used in each overlay)

- **Faster lead response** = leads × extra conversion × monthly price × 12 (first-year value)
- **Failed-payment recovery** = members × price × uncollected share × recovered share
- **Churn saves** = members × monthly churn × relative reduction × extra months kept × price
- **Win-back** = rejoins × extra months kept × price
- **Staff hours** = hours × hourly cost
- **Software consolidation** = vertical marketing add-on replaced (PushPress Grow $329, Zen Planner $198–$348, Spark $199, Kicksite $49–$199)

## Base offer tiers

| Tier | Modules | Job it does |
|---|---|---|
| **Starter** | 1, 2, 3 (24/7 text + chat agent for leads), 4 (tour / trial reminders, reviews), 9 (CSV) | Answer every lead in a minute and get them in the door |
| **Growth** | Starter + 4 (onboarding-90, attendance and win-back), 5 (cost per member), 6 (intro / waiver pages), 7 (tours, trials, intro classes), voice agent | Turn trials into members and keep them past month 4 |
| **Complete** | Growth + 8 (Stripe billing and dunning where the vertical tool is replaced), 9 (two-way sync, access control), back-office agent incl. compliant cancel tool, done-for-you campaigns | Run the member lifecycle end to end |

Price benchmarks from the notes:

- Gym agency retainers: "a few thousand dollars a month for a single site" up to five figures for multi-location. Percent-of-ad-spend fees are "low-to-mid double digits" with a floor. Some agencies tie fees to joins (Stackmatix).
- Vertical marketing add-ons:
  - PushPress Grow $329/mo.
  - Zen Planner Essentials $198, Ultimate $348, Engage from $249.
  - Spark $199 all-in.
  - Kicksite $49–$199.
- GoHighLevel: $97 / $297 / $497.
- The notes' inference for agency pricing:
  - Software-only tier: **$199–$399 per location per month**.
  - Done-for-you AI + campaigns: **$1,000–$3,000 per location per month** plus a **$500–$2,500 setup**.
  - Discounts for added locations.
  - Not validated by an agency-owner survey.

## Base AI agent script

**Jobs:**

- Reply to every inquiry within a minute, 24/7, on SMS, web chat, Facebook and Instagram.
- Book tours, guest passes, trials and intro classes.
- Send pre-visit reminders.
- Run first-90-day nudges (first visit, intro session, 8 visits in 30 days).
- Text card-update links after a failed payment.
- Flag members with no visit in 7–14 days for a staff call.
- Run win-back offers.
- Request reviews and referrals.

**Must never:**

- **Refuse, stall or bury a cancellation.** When a member asks to cancel, the agent offers a save option *alongside* a direct "cancel now" path, logs a timestamped cancel request, and stops billing per jurisdiction rules.
- Require a phone call, visit or letter to cancel.
- Take card numbers by voice or chat. Send a Stripe or vendor update link.
- Give medical or injury advice. Route health questions to staff (inference).
- Call with an AI voice without consent.

## Base compliance flags

Federal status:

- The FTC click-to-cancel rule was **vacated by the Eighth Circuit on July 8, 2025** (*Custom Communications v. FTC*).
- The FTC opened an ANPRM in March 2026. No replacement rule exists as of Sept/Oct 2026.
- ROSCA still applies, with case-by-case FTC enforcement.
- About 30 states have auto-renewal laws (Skadden, Sept 2026, via Gymdesk).

| Flag | Rule |
|---|---|
| `cancel_channel_parity` | Cancel by the same channel as sign-up. NY/NYC also require an online or email path |
| `cancel_request_timestamp` | Required. NYC: refund anything billed after the first cancel attempt |
| `save_offer_non_blocking` | Save offers only next to a direct cancel link (CO SB25-145; NYC) |
| `renewal_reminder_and_price_change_notice` | CA AB 2863 (contracts from July 1, 2025); VT 30–60-day notice; NY GBL §527-a; NYC 5–30 days ahead |
| `cooling_off_period_days` | Configurable by jurisdiction; NY = 3 business days |
| `refund_SLA_days` | NY = 10 business days (cooling-off, death, disability, 25+ mile move, closure) |
| `affirmative_auto_renew_consent` | Checkbox + timestamp at sign-up (CA, VT, ROSCA) |

**New York City rule 6 RCNY §5-110** (effective Oct 1, 2026) covers gyms and martial-arts schools explicitly:

- An online or email cancel path is required even for in-person sign-ups.
- No mandatory phone call, visit or certified letter.
- Fines of $525 / $1,050 / $3,500 per violation.
- The city warned 187 gyms in Feb 2026.
- Equinox paid $600,000 to the NY AG in May 2025.

Other states named: Virginia, Utah, Idaho, Massachusetts, Georgia, Minnesota, Illinois, Arkansas. New Jersey passed a gym cancellation law (terms not retrieved).

Onboarding needs an owner-signed step:

- Mindbody needs a per-studio activation code.
- ABC needs a per-club Client Data Release Authorization.
- Add these to the pack's onboarding checklist.

## Base KPIs

- **Acquisition:** leads by source; speed-to-lead (median minutes); lead → booked %; show %; close %; cost per lead; cost per acquired member.
- **Members:** new joins; cancels; net growth; active members.
- **Churn:** monthly voluntary vs involuntary; 90-day and 6-month survival.
- **Engagement:** visits per member per week; % with no visit in 14 days.
- **Money:** revenue per member; failed-payment rate; recovered $; past-due $.
- **Other:** reviews and rating; AI-handled conversations %.

## Integration approach

| Overlay | Default |
|---|---|
| Gym | ABC / ClubReady stay the billing and agreement record; read-mostly sync; Kisi / Brivo access control |
| Boutique | Sync with Mindbody (webhooks free, polling metered); PushPress / Wodify self-serve keys |
| Martial arts | CSV migration from Spark / Kicksite (no API advertised) + Stripe billing |

Adjacent memberships (dance, gymnastics, swim, climbing) could likely reuse this pack, but they were not researched.

## Sources

- https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion
- https://abcfitness.com/?p=28703
- https://uptivo.fit/blog/gym-member-retention-statistics
- https://gymdesk.com/blog/martial-arts-industry-statistics
- https://www.glofox.com/blog/lead-response-time/
- https://www.stackmatix.com/blog/gym-marketing-agency
- https://www.pushpress.com/pricing
- https://zenplanner.com/pricing/
- https://sparkmembership.com/pricing/
- https://kicksite.com/pricing/
- https://www.gohighlevel.com/pricing
- https://gymdesk.com/blog/click-to-cancel-gym-compliance
- https://www.lw.com/en/insights/eighth-circuit-vacates-ftc-click-to-cancel-rule
- https://www.bclplaw.com/en-US/events-insights-news/im-not-dead-yet-is-the-demise-of-the-ftcs-click-to-cancel-exaggerated.html
- https://brooklyn.news12.com/new-state-law-makes-canceling-gym-memberships-easier
- https://athletechnews.com/?p=102054
- https://supergood.ai/api-report-card/mindbody
- https://supergood.ai/api-report-card/abc-fitness

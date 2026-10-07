# Martial arts school industry pack

Archetype: membership (base pack: [_shared.md](_shared.md)). Build priority: **#8 of 23**. Compliance: **Medium** (NY and NYC laws name martial-arts schools; COPPA and minors). Integration: **High for sync, easy to replace**. Spark and Kicksite advertise no API, so migrate by CSV and bill on Stripe.

## 1. Snapshot

| Item | Figure | Source |
|---|---|---|
| US studios | **Sources conflict:** 76,364 studios in 2026 (+6.0% YoY; 11.7%/yr 2021–26), $21.2B market, 132,246 employed **vs** "50,000+ schools, $5.3B revenue" (undated, likely older IBISWorld figure) | IBISWorld via Gymdesk; schedulingkit |
| Participants | 6.61M participants, 3.13M core (SFIA 2023, pre-2024) | Gymdesk |
| Typical revenue | $114,657 average with 112 members (Gymdesk 2022 platform data, pre-2024). By size: under 50 members $30.8k; 51–100 $72.4k; 101–200 $154.4k; 201–300 $270.0k; 300+ $369.2k. MMA averages $254k, kung fu $74.8k | Gymdesk |
| Average ticket | **Sources conflict:** $100/mo (Gymdesk Benchmark 2026) vs $150–$200/mo (weak source) | Gymdesk; schedulingkit |
| Student lifetime value | Computed, not sourced: $100–$150 × 12–24 months ≈ $1,200–$3,600, plus testing and uniform fees | Inference in notes |
| Kids | 78% run kids programs; schools with kids programs average 237 members vs 107 without. Largest age group 7–12 (26%, 2022 data); a weak source says 72% of students are under 18 | Gymdesk; schedulingkit |
| Tech adoption | 43% track attendance manually; 37% have payment retries off. A weak source says 41% use dedicated software | Gymdesk; schedulingkit |

## 2. What they need and why

| Module | Fit | Pain it solves for a school |
|---|---|---|
| 1 Core CRM | Core | Parents, kids and siblings in one family record, with ranks and attendance in view. |
| 2 Conversations inbox | Core | Parents text. Replies come from one inbox, not the owner's personal phone. |
| 3 AI agents | Core | Calls come in while the owner is teaching on the mat. The AI answers, books trials and follows up. |
| 4 Campaigns | Core | Trials convert at 85% with automated follow-up vs 71% manual (Gymdesk). Also belt-test, camp, renewal and attendance-rescue campaigns. |
| 5 Attribution | Core | Which ads and events bring enrolled students, not just trial sign-ups. |
| 6 Website + forms | Core | Trial booking, waivers signed by guardians. Many schools run on basic tools. |
| 7 Calendar | Core | Trial classes and belt tests. The class schedule can stay in Spark / Kicksite if kept. |
| 8 Billing | Core (option) | Replacing Spark / Kicksite billing: family billing, testing fees, automatic retries. 8% of tuition goes uncollected and 37% have retries off. |
| 9 Integrations | Optional | Spark and Kicksite have no documented API. |

## 3. Money it saves or earns

One school at the Gymdesk 2022 average: 112 members paying $100 a month, on Spark, Kicksite or manual tools.

**Inputs**

| Input | Conservative | Base | Source |
|---|---|---|---|
| Active students | 112 | 112 | Gymdesk 2022 platform average (pre-2024) |
| Monthly tuition | $100 | $100 | Gymdesk Benchmark 2026 ($100). A weak source says $150–$200 (conflict) |
| Trial students per month | 6 | 6 | assumption |
| Extra trial → enrollment conversion | 7% | 14% | Gymdesk 2026: 85% automated vs 71% manual (platform data); conservative half |
| Share of tuition uncollected | 8% | 8% | Gymdesk Benchmark 2026 |
| Share of uncollected recovered | 25% | 50% | assumption |
| Monthly churn | 4.2% | 4.2% | Derived from a weak source: 50% first-year dropout ÷ 12 |
| Relative churn reduction from attendance rescue | 10% | 20% | assumption |
| Extra months kept per saved or won-back student | 6 | 6 | assumption |
| Former students re-enrolling per month | 0.5 | 1 | assumption |
| Admin hours saved per month | 10 | 30 | assumption (Spark claims 15–25 hours a week back; vendor claim) |
| Cost per hour | $20 | $25 | assumption |
| Software replaced per month | $49 | $199 | Kicksite from $49; Spark $199 (Spark page; Bytomic lists $239, conflict) |

**Monthly result** (rounded to $10)

| Driver | Formula | Conservative | Base |
|---|---|---|---|
| Trial conversion (automated follow-up) | trials × extra conversion × tuition × 12 | $500 | $1,010 |
| Failed-payment recovery | students × tuition × uncollected × recovery | $220 | $450 |
| Attendance rescue (churn saves) | students × churn × reduction × months × tuition | $280 | $560 |
| Win-back | re-enrollments × months × tuition | $300 | $600 |
| Staff hours saved | hours × hourly cost | $200 | $750 |
| Software consolidation | replaced subscription | $50 | $200 |
| **Total per month** | | **$1,550** | **$3,570** |
| Suggested Growth tier price (inference, see §4) | | $499 | $499 |
| **Net gain per month** | | **$1,051** | **$3,071** |
| Return on Growth price | | 3.1x | 7.2x |

Sanity check: 112 × $100 is $11,200 a month (Gymdesk 2022 average revenue was $114,657 a year). The base total is about 32% of that, so lead with the conservative case for small schools.

- Not counted: belt-testing fees, uniforms, camps and birthday parties (no sourced fee levels).
- Weak sources: the 50% first-year dropout comes from an aggregator that cites unnamed 'industry research'.

## 4. Offer tiers

| Tier | Modules (differences from the base tiers) | Suggested price (inference) |
|---|---|---|
| Starter | Base Starter + parent-facing trial booking agent, CSV migration from Spark / Kicksite | $199/mo, free migration |
| Growth | Base Growth + rank-progression pipeline, attendance rescue, belt-test and camp campaigns, voice agent | $499/mo + $500 setup |
| Complete | Base Complete + Stripe family billing and testing fees with retries, kids-events pipeline, done-for-you campaigns | $999/mo + $1,000 setup |

Benchmarks:

- No MA-specific agency pricing was found.
- The owner compares against Spark at $199/mo all-in (CRM, payments, two-way SMS, 8-week free trial, free migration) and Kicksite at $49–$199/mo.
- Average school revenue is about $115k a year, so the Complete tier must show fast payback.

## 5. Pipelines

- **Trial to Enrollment** (lead is usually a parent): New Inquiry → Contacted → Trial / Intro Class Booked → Trial Attended → Enrollment Conference / Offer → Enrolled (Agreement Signed) → First Belt Test (≈3–4 months) → Active Student.
- **Rank Progression:** White → stripe / belt tests → Black Belt Candidate. Testing fees are a revenue event; the first promotion is a retention milestone.
- **Upgrade / Renewal:** Basic → Leadership / Black Belt Club → Renewal Due → Renewed.
- **Attendance Rescue:** No class in 7 days → 14 days → Instructor Call → Back on Mat / Cancel.
- **Kids Events:** Birthday Party / Summer Camp / After-School Pickup → Enrolled.
- Plus the base Failed Payment, Cancellation Save and Win-back pipelines.

## 6. Custom fields

Base fields are in `_shared.md`. Martial arts adds:

| Field | Record | Type |
|---|---|---|
| current_rank / belt | Contact | Picklist (ordered) |
| stripes | Contact | Number |
| rank_date | Contact | Date |
| next_test_date | Contact | Date |
| test_eligible | Contact | Boolean (computed from attendance count) |
| program | Contact | Picklist: Little Ninjas / Kids / Teens / Adult / BJJ / Kickboxing |
| date_of_birth | Contact | Date |
| is_minor | Contact | Boolean (computed) |
| guardian_contact | Contact | Contact lookup |
| family_account_id | Contact | Text |
| school_name | Contact | Text |
| after_school_pickup | Contact | Boolean |
| uniform_size | Contact | Picklist |
| leadership_or_black_belt_club | Contact | Boolean |

## 7. Tools they use today

| System | Position | API access | Import / sync path |
|---|---|---|---|
| Spark Membership | Leading MA platform (4.6/5) | Pricing page mentions no API, Zapier or export. **Price conflict:** $199/mo (Spark page) vs $239/mo (Bytomic) | CSV export (on request; not verified) → replace with platform + Stripe |
| Kicksite | Leading MA platform (4.8/5); $49–$199/mo by active students; free unlimited one-way texting; belt promotion, attendance, failed-payment alerts | Pricing page mentions no API, Zapier or export | CSV (not verified) → replace |
| Zen Planner (Daxko) | From $99/mo (Bytomic) | OpenAPI via a Daxko sales rep; webhooks | Sales-rep credentials or CSV |
| Gymdesk | Platform publishing the MA benchmark | Not checked | Verify |
| PushPress | Some schools | Public API, Zapier, export | Self-serve |
| Manual tools | 43% track attendance by hand | — | CSV / spreadsheet import |

## 8. KPIs for the dashboard

Base KPIs, plus:

- Trial → enrollment %.
- Promotions / belt tests per month.
- Testing-fee revenue.
- Students eligible but not tested.
- Kids vs adult mix.
- Upgrade (leadership / black-belt club) %.
- Renewal rate at agreement end.
- Attendance per student per week.

## 9. AI agent scripts

**MA-specific jobs:**

- Answer parent calls and texts during class.
- Book trial classes.
- Follow up after the trial (half of trial sign-ups convert within 10 days).
- Run attendance rescue at 7 and 14 days with a hand-off to the instructor.
- Tell guardians when a student is eligible to test.
- Promote camps and birthday parties.
- Send card-update links to the guardian after a failed payment.

**Must never:**

- Message, chat with or collect data directly from a child under 13. Talk to the guardian.
- Stall a cancellation.
- Take card numbers.
- Promise promotions or ranks.
- Give injury advice.

## 10. Compliance flags

- All base membership flags apply.
- **New York GBL §621(2)** defines "health club" to include martial-arts and self-defense schools.
- **NYC 6 RCNY §5-110** (Oct 1, 2026) names martial-arts schools explicitly:
  - Online or email cancel path.
  - Timestamped requests.
  - Refunds after the first cancel attempt.
  - Fines of $525 / $1,050 / $3,500.
- **COPPA:** applies to sites or services directed at under-13s or with actual knowledge of collecting their data.
  - The amended rule was published April 22, 2025.
  - An FTC age-verification policy statement followed Feb 25, 2026.
  - Use a guardian-as-account-holder model, with children as linked records.
  - Apply COPPA consent if any kid-facing portal collects data.
- Minors' liability waivers are signed by the guardian. Enforceability varies by state and was not researched.

## 11. Gaps

- School count and revenue conflict (76k vs 50k). Average revenue is 2022 data.
- Tuition conflict ($100 vs $150–$200).
- Trial conversion conflict: Gymdesk 73% vs a weak source's 55%.
- Whether Spark or Kicksite export CSV on request was not verified.
- Minors' waiver enforceability by state was not researched.
- COPPA amended-rule compliance dates were not confirmed.
- No MA agency pricing.
- Census counts for NAICS 611620 were not retrieved.

## 12. Sources

- https://www.ibisworld.com/united-states/number-of-businesses/martial-arts-studios/4187/
- https://gymdesk.com/blog/martial-arts-industry-statistics
- https://schedulingkit.com/statistics/martial-arts-statistics
- https://sparkmembership.com/pricing/
- https://kicksite.com/pricing/
- https://www.bytomic.com/blogs/journal/top-7-membership-management-tools-for-martial-arts/
- https://zenplanner.com/pricing/
- https://supergood.ai/api-report-card/zen-planner
- https://www.pushpress.com/pricing
- https://gymdesk.com/blog/click-to-cancel-gym-compliance
- https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa

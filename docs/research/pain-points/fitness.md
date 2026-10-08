# Gyms, boutique studios and martial-arts schools: pain → solution → proof

Research date: 2026-10-08. Part of [README.md](README.md). Base research: [../industries/membership/gym-health-club.md](../industries/membership/gym-health-club.md), [boutique-studio.md](../industries/membership/boutique-studio.md), [martial-arts.md](../industries/membership/martial-arts.md) (numbers corrected per [FACT-CHECK.md](../../offers/starter/FACT-CHECK.md)). One file, three modes; costs are shown per mode as **gym / boutique / martial arts**.

## How this was researched, and the limits

- **Owner voice** comes from the Health & Fitness Association (HFA, formerly IHRSA) 2025 benchmarking report, a Gymdesk survey of gym owners, a survey of 400+ fitness brands by a marketing agency, a 700-owner survey commissioned by Hapana, and Gymdesk's martial-arts platform benchmark. Measured behavior comes from KeepMe's mystery shop.
- **Vendor-heavy.** Every source except HFA sells software or marketing to gyms. HFA's sample is global and skews to larger operators.
- **Not read:** Hapana's report PDF (over our fetch size limit; read via summaries), Two-Brain Business and Athletech reports (gated), HFA's full report (members), Reddit r/gymowners and r/martialarts (blocked for our fetch and search tools). No martial-arts association survey was found.
- Labels as in [hvac.md](hvac.md#how-this-was-researched-and-the-limits). Quotes are 15 words or fewer, one per source.

## 1. Owner-voice evidence

| # | Source | Type | Mode | Pains raised | Quote or summary | Link |
|---|---|---|---|---|---|---|
| F1 | HFA 2025 Fitness Industry Benchmarking Report, 175 companies, 17,000+ facilities, 27 countries (Sept 30, 2025) | Association (global sample) | Gym | Retention: **66.4% of members kept year to year**; median revenue +9.9%; EBITDA 23.6% | Summary: member retention averaged 66.4% | [HFA](https://www.healthandfitness.org/hfa-releases-2025-fitness-industry-benchmarking-report/) |
| F2 | Gymdesk Gym Owner Survey 2024 (via Gymdesk's statistics page) | Vendor-biased (gym software) | Gym, studio, MA | **55.5% say attracting new members is their biggest concern**; 13.4% struggle most with staff; **74.8% don't know their member acquisition cost**; 71.3% of new members come from referrals vs 25.4% from paid ads | "attracting new members is their biggest concern" | [Gymdesk](https://gymdesk.com/blog/gym-owner-statistics) |
| F3 | Promotion Vault 2025 Fitness Revenue Pulse, 400+ US and Canadian fitness brands, mostly executives (Athletech, Mar 10, 2025) | Vendor-biased (marketing agency) | Gym, studio | Biggest revenue obstacle: **low guest-to-member conversion 37%**, low PT consultations 26%, low lead-to-guest 16%; yet 56% plan to chase more visits and only 11% conversion | Summary: 37% name low guest-to-member conversion their most pressing obstacle | [Athletech](https://athletechnews.com/member-conversion-pain-point-for-fitness-brands-survey/) |
| F4 | Hapana / McCrindle 2025 report, 700 US gym owners, managers and head-office staff | Vendor-biased (gym software); read via summaries | Gym | Members lost ~23% a year (28% at larger facilities); staff turnover 14–23% | Summary: average traditional gym loses 23% of members a year | [Hapana](https://www.hapana.com/ebooks/fitness-industry-report-gym-trends) |
| F5 | Gymdesk Martial Arts Benchmark 2026, 4,594 active gyms (platform data) | Vendor-biased (platform data, not a survey) | MA | Trial follow-up by hand; **8% of tuition never collected** (96% of it never charged); 37% switched off payment retries; 43% take attendance by hand; rare attenders quit at twice the rate | "Trials convert at 85% when software handles the follow-up" | [Gymdesk](https://gymdesk.com/blog/martial-arts-industry-statistics) |
| F6 | ABC Fitness (billing software) data, in the gym pack | Vendor-biased | Gym, studio | Failed payments drive up to 1 in 3 cancellations; H1 2026 traditional-gym cancellations +8%, studios −6% | Summary: failed payments behind up to 1 in 3 cancellations | [ABC Fitness](https://abcfitness.com/?p=28703) |
| F7 | Spark Membership (martial-arts software) on owners' challenges | Vendor-biased | MA | Getting new students and keeping them are the two biggest challenges | Summary: new students and retention are the top two challenges | [Spark](https://sparkmembership.com/challenges-faced-by-martial-arts-school-owners/) |

Supporting facts (measured behavior, not owner voice):

- **KeepMe mystery shop** (45 fitness brands, 1.6M conversations; vendor-biased, undated): **57% of membership inquiries by email, Facebook and Instagram got no reply**; average reply 4 hours (email), 17.5 hours (Facebook), 37 hours (Instagram); 52% of searches happen outside opening hours; only 3–6 of 100 paid leads become members ([KeepMe](https://www.keepme.ai/case-studies/research-the-state-us-fitness-operator-lead-conversion)).
- HFA: 81M US members in 2025 (in the gym pack).
- Athletech's gated 2025 outlook lists "billing errors" as the biggest cause of gym churn (sponsor content; not counted).

## 2. How often each pain appears

| Pain | Count | Sources | Cost to the owner (gym / boutique / martial arts) |
|---|---|---|---|
| Members quitting | 5 | F1, F4, F5, F6, F7 | **Early-churn saves $710–$1,420 / $240–$430 / $280–$560** and **win-back $700–$1,390 / $660–$1,800 / $300–$600** a month (churn from HFA 66.4% (gym), Uptivo (boutique, unsourced), weak 50% first-year dropout (MA) × assumed reduction and months kept; computed) |
| Getting and converting new members | 4 | F2, F3, F5, F7 | **$700–$1,390 / $1,060–$2,880 / $500–$1,010** a month (extra conversion [assumption; MA uses Gymdesk's 85% vs 71%, vendor] × dues × 12; computed) |
| Failed payments and uncollected dues | 2 | F5, F6 | **$560–$2,230 / not modeled / $220–$450** a month (members × dues × 4–8% uncollected (Gymdesk, MA-heavy) × 20–50% recovered [assumption]; computed) |
| Staff | 2 | F2, F4 | Not modeled (gap G1) |
| Not knowing what a member costs to acquire | 1 | F2 | Not modeled (SRC, #6) |
| Manual admin (attendance by hand) | 1 | F5 | **Hours $400–$1,000 / $200–$500 / $200–$750** a month [assumption] |

## 3. Ranked pains

1. **Members quitting** (5). Gyms keep about two-thirds of members a year (F1); attendance is the earliest warning (F5).
2. **Getting and converting new members** (4). Owners' top stated concern (F2: 55.5%) and the measured failure (KeepMe: 57% of inquiries unanswered). Largest modeled line for boutique studios ($1,060–$2,880).
3. **Failed payments** (2; gym $560–$2,230). Retries switched off at 37% of martial-arts gyms (F5).
4. **Staff** (2; G1).
5. **Unknown acquisition cost** (1). 74.8% don't know it (F2), so SRC reporting is itself a pitch.
6. **Manual admin** (1).

## 4. Solution design per pain

Status key: **Now** = the membership base pack in the core CRM (#1): **Acquisition**, **Onboarding 90**, **Failed payment recovery**, **Cancellation save** and **Win-back** pipelines; segments **Active members, no visit in 14 days**, **Failed payments**, **Past due members**, **Frozen members**, **Lapsed members**; flags `cancel_channel_parity`, `cancel_request_timestamp`, `save_offer_non_blocking`, `affirmative_auto_renew_consent`. No gym, studio or MA overlay is built yet. System-of-record access: ABC is contract-locked with per-club data releases; Mindbody needs a per-studio activation code; Spark and Kicksite advertise no API (migrate by CSV and bill on Stripe) (**#10**, **#9**).

### P1. Members quitting

| Item | Design |
|---|---|
| What the owner sees | **Onboarding 90** (Now): new members by stage (first visit, 8 visits in 30 days, habit at 12 weeks); the segment **Active members, no visit in 14 days**; MA: students with no class in 7 / 14 days. |
| What the AI does | Sends a personal nudge from the coach or instructor ("we missed you Tuesday; Thursday 6 p.m. has space"); books a class or a check-in; hands "I want to cancel" to the compliant cancel flow immediately. |
| What gets automated | Attendance-drop alerts; nudges at 7 and 14 days; instructor call task at 14 days (MA); win-back at 30 / 90 / 180 days (**Win-back** pipeline, Now; marketing consent). |
| Module / status | Pipelines and segments **Now**; check-in data from ABC / Mindbody / PushPress / Wodify **#10** (or Trifecta attendance for schools that migrate); campaigns **#5**. |
| Proof metric | 90-day survival of new members · members back on the floor within 14 days of a nudge · win-backs. |
| Pitch | "Members who stop showing up get a nudge before they quit, not a bill after." |

### P2. Getting and converting new members

| Item | Design |
|---|---|
| What the owner sees | **Acquisition** (Now): inquiry → tour / trial / intro booked → showed → offer → joined, with minutes to first reply per inquiry and conversion per step. |
| What the AI does | Replies to Instagram, Facebook, web and phone inquiries within a minute (disclosed as AI), books a tour, guest pass, intro offer or kids' trial (MA: talks to the parent, never the child); after the trial or third class, sends the membership offer. |
| What gets automated | Inquiry → reply → booking → reminders → post-visit offer → follow-ups until joined or lost; source captured. |
| Module / status | Pipeline **Now**; DM and voice agents **#3**; forms and waivers **#7**; booking **#8** (or the class system via **#10**); sequences **#4/#5**. |
| Proof metric | Inquiries answered (benchmark: 57% unanswered, KeepMe) · median minutes to first reply · trial or guest → member rate (MA benchmark 85% automated vs 71% manual, Gymdesk). |
| Pitch | "Every inquiry gets a reply and a visit booked, even at midnight." |

### P3. Failed payments

| Item | Design |
|---|---|
| What the owner sees | **Failed payment recovery** (Now): failed → retry → notified → card updated → recovered, with $ recovered this month. |
| What the AI does | Sends a polite card-update link (to the guardian for minors); answers billing questions from approved copy; **never** blocks or delays a cancellation. |
| What gets automated | Smart retries, card-update links, reminders; access suspension only per the club's written policy (Kisi / Brivo). |
| Module / status | Pipeline **Now**; Stripe billing **#9** (schools and studios that move billing); ABC / ClubReady billing status **#10** (gyms keep their billing system). |
| Proof metric | Failed payments recovered ($) · share of failed payments recovered within 14 days. |
| Pitch | "Failed payments get fixed before they turn into cancellations." |

### P4. Knowing what a member costs

| Item | Design |
|---|---|
| What the owner sees | Cost per joined member by source (ads, referrals, events, ClassPass), next to lead counts. |
| What the AI does | Tags source on every inquiry; asks "how did you hear about us?" at booking. |
| What gets automated | Monthly source report; referral ask to new members at day 30. |
| Module / status | Source **Now**; report **#6**; referral campaign **#5**. |
| Proof metric | Cost per joined member by source; referral share. |
| Pitch | "See what a new member costs you by channel; three in four owners don't know (Gymdesk survey)." |

### P5. Admin time

| Item | Design |
|---|---|
| What the owner sees | The "time given back" tile. |
| What the AI does | Answers schedule, pricing and freeze questions; summarizes conversations. |
| What gets automated | Reminders, waivers, belt-test eligibility notices (MA), class reminders. |
| Module / status | **#4**, **#6**; MA attendance and rank tracking on the overlay (not built). |
| Proof metric | Hours given back (count × minutes [assumption, shown]). |
| Pitch | "Front-desk questions get answered without you on your phone during class." |

## 5. The two-minute demo moment

1. **0:00–0:40.** The owner DMs the test account at "11:30 p.m.": "How much is a membership and can I try it first?" Within a minute: the AI disclosure, the intro offer, two class or tour times tomorrow, a waiver link. (MA version: a parent asks about a 7-year-old; the AI books a kids' trial with the parent.)
2. **0:40–1:05.** He replies: "Actually, I want to cancel my current membership." The AI gives the cancel link right away and mentions a freeze option once, without blocking.
3. **1:05–1:40.** Screen share: the inquiry on **Acquisition** with first reply in 0:35; the **Active members, no visit in 14 days** segment; a failed payment on **Failed payment recovery** with its card-update link.
4. **1:40–2:00.** "In a mystery shop of 45 fitness brands, 57% of inquiries got no reply. Your report shows inquiries answered, members saved and dollars recovered."

Honest note: DM and voice agents need #3; billing recovery needs #9 or the gym's billing system through #10 (ABC requires a per-club data release).

## 6. Objections owners raise, with honest answers

| Objection | Honest answer |
|---|---|
| "ABC / Mindbody already does this." | "They run billing and classes. We add instant replies, attendance nudges and win-back on top, and connect instead of replacing. ABC needs your signed data release per club." |
| "Most of my members come from referrals." | "Gymdesk's survey says 71% do. We ask every new member for a referral at day 30 and track which ones join." |
| "Members hate being chased." | "Nudges are short, from their coach, and stop when they come back or say stop." |
| "Will it make cancelling hard?" | "No. Cancel requests get the cancel path immediately; that's the law in New York and California, and it's our rule everywhere." |
| "I teach kids; can a bot talk to them?" | "It talks only to parents. Children are linked records under the guardian." |
| "Guarantee members?" | "No. I guarantee inquiries get answered and failed payments get a retry and a link." (FTC Air AI case.) |
| "Too expensive." | "Gym: at $58 a month, about 26 saved member-months a month cover the $1,500 Growth tier; MA: at $100 tuition, five student-months cover $499." [computed: 1,500 ÷ 58 = 25.9; 499 ÷ 100 = 5.0] |

## 7. Compliance flags that change the solution

- **Cancellation and auto-renewal:** the FTC's click-to-cancel rule was **vacated by the Eighth Circuit on July 8, 2025** ([Latham](https://www.lw.com/en/insights/eighth-circuit-vacates-ftc-click-to-cancel-rule)), but ROSCA, FTC Act §5 and state laws still apply: California AB 2863, Colorado SB25-145, Vermont and Virginia rules, New York GBL §§621–624 (which names martial-arts schools), and NYC 6 RCNY §5-110 (from Oct 1, 2026; fines $525 / $1,050 / $3,500). Product rules: cancel parity in every channel, timestamped requests, save offers that never block, renewal and price-change notices, affirmative auto-renew consent.
- **Minors (MA):** guardian-as-account-holder; no messages or data collection directly from children under 13 (COPPA, amended rule 2025); waivers signed by guardians (enforceability by state not researched).
- **Recurring billing:** ACH dues need a written preauthorization from the member (Regulation E); card-on-file rules per the processor. Not researched in depth.
- **Health claims:** no fitness, weight-loss or injury promises; medical and injury questions go to staff.
- **TCPA:** class reminders vs promotions; marketing consent for win-back; no outbound AI voice without consent; quiet hours.
- **Aggregators:** ClassPass and Wellhub terms on contacting their users were not researched; verify before "convert direct" campaigns.

## 8. What this pack does not fix

- **Staff and instructor turnover** (gap G1; +2 sources: F2, F4).
- **Pricing pressure** from budget gyms (not raised directly; outside a CRM).
- **Aggregator dependence** (boutique): direct-conversion campaigns are in the pack; aggregator terms unchecked.
- **Evidence gaps:** almost every source is vendor-run; no martial-arts association data; no owner forum quotes (Reddit blocked). Interview 5 gym, 5 studio and 5 MA owners.

## Sources

All links are inline above. Pack sources: [HFA 81M members](https://www.healthandfitness.org/81-million-americans-were-members-of-a-fitness-facility-in-2025-new-hfa-report-finds/); [Uptivo retention](https://uptivo.fit/blog/gym-member-retention-statistics) (unsourced in article); [Gymdesk click-to-cancel](https://gymdesk.com/blog/click-to-cancel-gym-compliance) (vendor); [FTC COPPA](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa).

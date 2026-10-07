# B2B services + coaching base pack (shared by coaches / course creators, consultants, marketing agencies)

The coach, consultant and agency files list only their differences. Stage names, fields and module calls are design inferences built on the cited facts.

## The shared business model

All three sell through a **discovery or strategy call**, then follow up, then sign and bill. They split into two shapes:

| Shape | Who | Selling motion |
|---|---|---|
| High-volume, contact-centric, DM-driven | Coaches / course creators | Application-gated funnel; booked call; one-call close (setter / closer); then program delivery |
| Low-volume, account-centric, referral-led | Consultants, agencies | Discovery → proposal → contract → retainer; needs company records, several contacts per deal, renewal / upsell pipelines |

**Lead source must be a first-class field.** Show rates differ sharply by source in B2B demo data (a proxy): customer referral median 85%, inbound organic 80%, paid search 70%, LinkedIn ads 67%, SDR outbound 60%, LinkedIn lead-gen forms 58% (GrowthSpree 2026, vendor).

## What B2B packs need that consumer packs lack

- A **company / account object** with hierarchy.
- **Many contacts per deal** with buying roles (economic buyer, champion, user, procurement, legal).
- **Proposals with view tracking.** Contracts / SOWs with e-signature status.
- **Retainer and recurring invoicing** tied to deals. MRR, renewal date and notice-period fields.
- **Cold outbound by email:** domain warm-up, separate sending domains, shared suppression list.
- **LinkedIn as manual-assist tasks:** AI drafts, a human sends.
- **Account-based reporting:** revenue per client, retention, net revenue retention.
- **California B2B-contact privacy handling.**

## Base module fit

| Module | Base call |
|---|---|
| 1 Core CRM | Core (accounts for consultant / agency; contacts + enrollments for coach) |
| 2 Inbox | Core (coach: IG / FB DMs, SMS, email; consultant / agency: email first) |
| 3 AI agents | Core (coach: AI setter; consultant: back-office proposal and research agent; agency: outbound / SDR + reporting agent). Voice optional or rarely needed |
| 4 Campaigns | Core (webinar / launch / reactivation; outbound email; referral-partner nurture) |
| 5 Attribution | Core for coach and agency; optional for consultant (low volume) |
| 6 Website + forms | Core for coach (funnels, applications); optional to core for consultant; optional for agency (onboarding forms core) |
| 7 Calendar | Core (sales / discovery calls; round-robin for teams) |
| 8 Billing | Core (payment plans; deposits; setup fee + recurring retainer) |
| 9 Integrations | Optional (Kajabi / Zoom / community; QuickBooks; e-signature; ad platforms, GA4, PM tools). POS and access control not needed |

## Shared pain points

1. **Booking and no-shows on sales calls.**
   - B2B median show rate is 62–72%, and the bottom quartile is under 55%.
   - Same-day bookings show 82–92%; bookings 14+ days out show 35–48%.
   - Each extra day between booking and call costs 3–5 points.
   - A 4-touch reminder sequence (confirmation email, 1-day email, 2-hour SMS, 15-minute calendar reminder) lifts show-up 12–22 points; SMS alone adds ~8.
   - 35–55% of no-shows are recoverable within 48h (GrowthSpree, vendor).
2. **Speed to lead and qualification.** Pre-qualified prospects close at 2–3x the rate of unfiltered leads (vendor summaries, low confidence).
3. **Follow-up after proposals and calls.**
4. **Outbound is getting harder.**
   - Average cold-email reply rate 3.43% (top quartile 5.5%; elite 10%+); 58% of replies come from the first email.
   - Cost per meeting $152.73 by cold email vs $2,777.78 by cold calling.
   - Recommended sequence: 4–7 emails over 14–21 days (Instantly 2026, vendor).
   - Reply rates reportedly fell from ~7% (2023) to ~5.1% (2024) to 3.43% (2025 data). This trend was not verified by fetch.
5. **Onboarding admin and retention.**

## Shared custom fields

| Field | Record | Type |
|---|---|---|
| Lead source (incl. sequence ID / mailbox / LinkedIn campaign for outbound) | Contact | Picklist + text |
| Referral source / affiliate | Contact | Lookup |
| LinkedIn / Instagram URL | Contact | URL |
| Time zone | Contact | Text |
| Consent / opt-out status (email + SMS) | Contact | Picklist + timestamp |
| HQ state (drives privacy rules) | Company | Picklist |
| Call outcome | Deal | Picklist |
| Objection / lost reason | Deal | Picklist |
| Price / contract value | Deal | Currency |
| Payment plan / pricing model | Deal | Picklist |
| Start / end / renewal date | Deal | Date |
| Proposal URL + status + viewed at | Deal | URL / picklist / datetime |
| Contract signed at | Deal | Datetime |
| Deposit / setup fee paid | Deal | Currency / boolean |

## Shared ROI drivers (formulas)

- **Show-rate lift** = calls booked × extra show rate × close rate × price
- **New engagements / clients** = extra wins per year × value ÷ 12 (or × monthly retainer for retainers)
- **Retention** = clients × extra retention × retainer
- **Hours saved** = hours × hourly value (owner time is worth money only if it is re-billed)
- **Software consolidation** = GoHighLevel ($97 / $297 / $497), Kajabi ($149–$399), others where priced

## Base offer tiers

| Tier | Modules | Job it does |
|---|---|---|
| **Starter** | 1, 2, 3 (AI qualifier / setter on DMs, forms and email), 7 (booking with 4-touch reminders), 4 (basic sequences) | Book more qualified calls and get people to show up |
| **Growth** | Starter + 4 (post-call / proposal follow-up, outbound with deliverability guardrails), 5, 6 (applications, intake, onboarding forms), 8 (payment plans / deposits / retainers) | Close and collect |
| **Complete** | Growth + delivery / onboarding and renewal pipelines, back-office agent (proposals, research briefs, reporting), integrations, done-for-you campaigns; white-label for agencies | Run sales, onboarding and renewals |

Price benchmarks (generic SMB AI-agency ranges; no segment-specific survey was found):

| Benchmark | Figure | Source |
|---|---|---|
| Small-business AI agency | Setup $1,500–$5,000; retainer $500–$1,500/mo | Taskip (Aug 2026) |
| Mid-market AI agency | Setup $5,000–$20,000; $1,500–$4,000/mo | Taskip |
| Productized packages | Lead Automation Starter $2,500/mo; B2B Outbound $3,200/mo; AI Content Engine $1,800/mo; AI Marketing Ops Bundle $4,500/mo | Taskip |
| **Conflicting range** | Small businesses spend $1,000–$3,500/mo; mid-market $4,000–$12,000; retainers $500–$8,000; productized $997–$4,500 | Codewave (search summary) |
| SEO / marketing retainer tiers | Entry $500–$1,000; professional $2,500–$5,000; premium $5,000–$10,000 | Shno (search summary) |
| Software anchor | GoHighLevel Starter $97, Unlimited $297 | GoHighLevel |

## Base AI agent script

**Jobs:**

- Reply to inbound DMs, forms and emails within minutes.
- Qualify (budget, urgency, fit, decision-maker).
- Book only qualified leads, as close to same-day as possible.
- Run the 4-touch reminder sequence.
- Recover no-shows within 48 hours.
- Follow up after calls and proposals.
- Collect onboarding information.
- Flag at-risk clients (missed sessions, failed payments, low engagement).

**Must never:**

- Make income or earnings promises.
- Make health claims without substantiation.
- Automate LinkedIn actions. LinkedIn bans bots and browser automation and restricts violating accounts; the AI drafts and a human sends.
- Send cold email without CAN-SPAM elements (physical address, opt-out) or from the primary domain.
- Take card numbers. Send a Stripe Checkout link.

## Base compliance flags

| Flag | Rule | Source |
|---|---|---|
| CAN-SPAM (no B2B exception) | Accurate headers; non-deceptive subjects; ad identification; physical postal address; clear opt-out honored within 10 business days; liability even when a third party sends; up to $53,088 per violating email | FTC |
| Bulk-sender rules | Gmail / Yahoo (Feb 2024) and Microsoft (May 5, 2025) for 5,000+/day: SPF + DKIM + DMARC (p=none OK) aligned, one-click unsubscribe, spam rate <0.3% (Gmail recommends <0.1%). Non-compliant Microsoft mail is junked, then rejected ("550; 5.7.515") | Google; Yahoo; dmarcian; Resend |
| Cold-email hygiene | Bounce rate under 2% (ideally under 1%) | Instantly |
| LinkedIn | No third-party automation; the Sales Navigator API (SNAP) is closed to new partners | LinkedIn Help; Microsoft Learn |
| CCPA B2B | California's B2B and employee exemptions expired Jan 1, 2023, so CA business-contact data is fully covered. VA, CO, UT, TX, FL, MT, NE exclude people acting in a commercial context (2023 article) | Katten; Hogan Lovells |

Platform features:

- CAN-SPAM footer.
- Shared suppression list across inbox, campaigns and outbound.
- DMARC / SPF / DKIM setup wizard.
- Separate cold-sending domain.
- Spam-rate monitor.
- California-contact flag that triggers CCPA notice and deletion workflows.

## Base KPIs

- Leads by source.
- Speed to lead.
- Calls booked.
- Show rate (target ≥70%), by lead source.
- Recovered no-shows.
- Close rate.
- Proposals sent and win rate.
- Cash collected vs contracted.
- Reply rate and cost per meeting (outbound; SMB target under $150).
- Retention / renewal rate.

## Sources

- https://www.growthspreeofficial.com/blogs/b2b-saas-demo-show-up-rate-no-show-recovery-benchmarks-2026-by-channel-acv-reminder-cadence
- https://dmchamp.com/tools/high-ticket-close-rate/
- https://www.hyperbound.ai/blog/ai-coaching-sales-funnel-templates
- https://instantly.ai/blog/email-sequence-benchmarks-2026-whats-a-good-open-rate-reply-rate-and-cost-per-meeting/?lng=en
- https://instantly.ai/blog/ai-sales-agent-benchmarks-2026-the-complete-performance-report/
- https://taskip.net/ai-agency-pricing/
- https://codewave.com/feeds/blog/ai-automation-agency-pricing
- https://www.shno.co/marketing-statistics/retainer-pricing-statistics
- https://www.gohighlevel.com/
- https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
- https://support.google.com/a/answer/81126
- https://senders.yahooinc.com/best-practices/
- https://dmarcian.com/microsoft-enforces-spf-dkim-dmarc/
- https://resend.com/blog/microsoft-bulk-sending-requirements-2025
- https://www.linkedin.com/help/linkedin/answer/a1341387
- https://learn.microsoft.com/en-us/linkedin/sales/
- https://katten.com/california-consumer-privacy-acts-employee-and-b2b-exemptions-to-expire-on-january-1-2023
- https://www.hlc.com/en/publications/10-key-differences-between-the-2023-california-virginia-and-colorado-privacy-laws

# Pricing: what it costs us, what the market charges, what we propose

Date: 2026-10-10. Status: draft for Renan's approval. Internal document (tool and vendor names are fine here; none of the wording below is customer copy).

How to read it:
- A linked figure is **sourced**. Outside prices were read on 2026-10-10 unless a date is given; figures marked "(research)" come from this repo's research files, which carry their own links.
- **[A]** is an assumption, with its basis. **(vendor)** or **(agency)** means the source sells the thing it prices; **(third-party)** means someone else's estimate of a hidden price; **unverified** means not confirmed on the vendor's own page.
- All prices are per location per month unless stated, US dollars, before tax.

---

## 1. One-page summary

**The rules this follows** (Renan, binding): everything GoHighLevel (GHL) includes for a client account is in every package; what GHL charges for, and everything Trifecta adds, is a paid add-on billed the way GHL bills it (flat monthly, no per-use charges); clients pay their own Twilio, email sender and card processor directly; Trifecta helps with A2P; the CRM core and automations are always included; Trifecta AI Agency, Trifecta Funding and Trifecta Credit Solutions are exempt.

### Proposed price list

| What | Monthly | One-time setup | Our cost / month | Gross margin | Market reference |
|---|---|---|---|---|---|
| **Starter** (everything GHL includes + industry pack + AI Growth + 1.5 h changes) | **$497** | $497–$1,497 by business type | $103 | 79% | GHL resold $97–$297 with no service; review/text tools $299–$599; AI booking agents $450–$650 |
| **Growth** (Starter + AI Unlimited + lead-to-paid-job tracking + money scan + 2 connections + 3 h) | **$997** | $997–$2,997 | $380 | 62% | HVAC retainers $1,000–$2,500; parts bought separately $1,082 |
| **Complete** (Growth + content + getting found + hiring + reactivation + 3 connections + 6 h done-for-you) | **$2,297** | $1,997–$4,997 | $1,083 | 53% | dental/med spa programs $2,500–$8,500; parts bought separately $2,417 |
| AI Growth / AI Unlimited | $50 / $97 | none | $9 / $39 typical | 82% / 60% | GHL $50 / $97 |
| AI receptionist (comes with an AI tier) | in the AI tier | $497 | in the AI tier | 40% on setup | agencies $300–$650/mo + $1,500–$4,000 setup |
| Content studio, done for you | $497 | $197 | $205 | 59% | $500–$2,000/mo for 8–12 posts |
| Money-left-on-the-table scan | $197 | $297 | $58 | 71% | no direct equivalent |
| Lead-to-paid-job tracking | $147 | $397 | $57 | 61% | CallRail $50–$195; WhatConverts $30–$160 |
| Getting found in Google and AI search | $497 | $497 | $231 | 53% | GBP management $300–$1,200; AI-search agencies $1,500–$5,000 |
| Hiring pack | $97 | $297 | $31 | 68% | Breezy HR $157–$529 |
| Outside software connection (each system) | $97 ($197 for gated systems) | $497 | $30 ($58) | 69% (71%) | Zapier $20–$104 do-it-yourself |
| Reactivation runs (own past customers) | $147 | $197 | $57 | 61% | reference proposal $46.56 (unverified) |
| White-label (the client's brand and web address in the app) | [A] — research before build | [A] — research before build | not costed | — | GHL: branded client-portal app $49/mo; white-label mobile app $497/mo (agency level) |

Margins include our people time at $50 an hour [A] and card fees. Healthy ranges: SaaS-plus-services companies run a 72% median gross margin, pure SaaS 82% ([SaasRise, June 2026](https://saasrise.com/blog/saas-benchmark-report-2026)); niche agencies 40–75% ([Revenue Memo, Apr 2026](https://www.revenuememo.com/p/marketing-agency-statistics)). Starter and Growth sit in the SaaS band; Complete sits in the agency band because most of it is people time.

### Four ways to deliver (section 6)

| Option | Client pays Trifecta | Client also pays | Our margin | Recommend when |
|---|---|---|---|---|
| **A. Trifecta CRM** | the packages above | its own Twilio (~$31/mo for a 5-truck HVAC shop [A]) and processor | 53–79% | the module it needs is live in our app |
| **B. Client's own GoHighLevel** (we build and maintain inside it) | build $997–$5,997 once + optional care plan $297 or $697 | GHL directly: $97/mo plan, $50 or $97 AI, phone and email usage | 50% on builds, 54–55% on care | client is on GHL already, wants to own the platform, or needs a feature we have not shipped |
| **C. Client keeps its own software** (services only) | each service: $147–$497/mo + $197–$997 setup | its own tools | 53–76% | client is locked into ServiceTitan, Mindbody, Clio, Toast and the like, or needs one fix |
| **D. Dedicated CRM per client** (a private copy of our code on the client's own servers, customized; FR75) | build fee + monthly retainer: **[A] — research before selling** | its own Twilio and processor; hosting on its own accounts or passed through in the retainer [A] | not set until priced; our cost from about $265/mo before custom work [computed, §6 D] | a very large client, a client that needs its data kept apart or features built only for it, or (after the HIPAA set-up) healthcare |

### Money (section 8)

With a mix of 50% Starter, 35% Growth, 15% Complete plus add-ons [A]: about **$1,099 revenue and $683 gross profit per client per month**.

| Clients | Revenue / month | Gross profit / month | Gross profit / year | People needed |
|---|---|---|---|---|
| 10 | $10,985 | $6,764 | $81,168 | 0.5 full-time |
| 25 | $27,463 | $17,074 | $204,888 | 1.2 |
| 50 | $54,925 | $34,187 | $410,244 | 2.3 |
| 100 | $109,850 | $68,479 | $821,748 | 4.6 |

Break-even: 8 clients cover $5,000 a month of overhead [A]; 15 cover $10,000. At 20% churn a year, signing 4 clients a month for two years ends at 78 clients instead of 96.

**Important timing fact:** only the CRM is live today (`src/lib/proposals/modules.ts`); the inbox, calendar, website, campaigns, billing and AI receptionist are planned. Proposals already hide planned modules. Until they ship, sell option B or C; option A prices apply module by module as each goes live.

**Open decisions: 15** (section 11), each with a recommended default.

---

## 2. Our cost to serve one client per month

### 2.1 Hosting

One shared Supabase project and one Vercel team serve every client, so the cost per client falls as clients are added.

| Item | Price | Source |
|---|---|---|
| Supabase Pro | $25/mo: 8 GB disk, 100 GB file storage, 250 GB egress, 100,000 monthly users, $10 compute credit (covers a Micro instance) | [supabase.com/pricing](https://supabase.com/pricing) |
| Supabase compute | Micro $10, Small $15, Medium $60, Large $110 (8 GB, 2 dedicated CPUs) | same |
| Supabase overage | disk $0.125/GB, file storage $0.0213/GB, egress $0.09/GB; Team plan $599/mo | same |
| Vercel Pro | $20/mo plan, $20/mo per developer seat, $20 usage credit; 1 TB transfer and 1M function calls included, then $0.15/GB and $0.60 per 1M | [vercel.com/pricing](https://vercel.com/pricing) |
| System email (logins, alerts) | Resend Pro $20/mo for 50,000 emails, $35 for 100,000; $0.90 per 1,000 over | [resend.com/pricing](https://resend.com/pricing) |

| Clients | Monthly platform bill [A] | Per client |
|---|---|---|
| 10 | $125 (Supabase Pro + staging Micro $10, Vercel Pro, Resend Pro, $50 other tools such as error tracking and backups) | $12.50 |
| 25 | $150 (Small compute) | $6.00 |
| 50 | $260 (Medium compute, second seat, more usage) | $5.20 |
| 100 | $415 (Large compute, storage and egress overage, two seats) | $4.15 |

The package costs below use the 25-client figure ($6). Not included: the HIPAA set-up (Supabase Team $599 + HIPAA add-on, Vercel $350 HIPAA add-on; `docs/research/cross-cutting/compliance-and-hosting.md`), which healthcare clients would need.

### 2.2 File storage, Google APIs, system email

- **File storage:** 100 GB is in Supabase Pro. At about 2 GB per client [A, documents and call recordings kept in the client's own Twilio], storage is free up to ~50 clients, then $0.04 per client per month.
- **Google APIs:** only Trifecta's internal tools (the audit tool) use them. Google Maps Platform gives 5,000 free calls per Pro product a month and 10,000 per Essentials product ([mapsplatform.google.com/pricing](https://mapsplatform.google.com/pricing/)); internal use stays inside that [A]. Zero per client.
- **System email:** in the platform bill above (Resend Pro).

### 2.3 AI

Claude API prices per million tokens ([platform.claude.com pricing](https://platform.claude.com/docs/en/about-claude/pricing)):

| Model | Input | Output | Cached input | Batch (50% off) |
|---|---|---|---|---|
| Claude Opus 5.5 | $4 | $20 | $0.20 | $2 / $10 |
| Claude Sonnet 5.5 | $2 | $10 | $0.10 | $1 / $5 |
| Claude Haiku 5.5 (prompts up to 100,000 tokens) | $0.10 | $0.50 | $0.01 | $0.05 / $0.25 |

**A written reply or draft:** about 3,000 cached input tokens (instructions and pack), 1,000 fresh input tokens and 300 output tokens on Sonnet 5.5 = $0.0003 + $0.002 + $0.003 ≈ **$0.006** [A: token counts from typical CRM drafting; Opus 5.5 would be about 2×, Haiku 5.5 about a tenth].

**One minute of the AI receptionist**, our side only:

| Part | Price | Per minute [A] | Who pays under bring-your-own |
|---|---|---|---|
| Phone line and call minutes | Twilio local number $1.15/mo, inbound $0.0085/min, outbound $0.014/min, recording $0.0025/min ([Twilio voice US](https://www.twilio.com/en-us/voice/pricing/us)) | $0.0085 | **the client's own Twilio** |
| Speech-to-text | Deepgram Flux English $0.0065/min, Nova-3 $0.0048/min ([deepgram.com/pricing](https://deepgram.com/pricing)) | $0.0065 | Trifecta |
| Text-to-speech | Deepgram Aura-2 $0.030 per 1,000 characters; Cartesia Startup $49 for 1.25M characters, 750–800 characters per minute of speech ([cartesia.ai/pricing](https://cartesia.ai/pricing)) | ~$0.01 (the AI talks about 40% of the call [A]) | Trifecta |
| Language model | Sonnet 5.5 with caching, about 4 turns a minute [A] | ~$0.007 | Trifecta |
| Our call server | [A] | ~$0.003 | Trifecta |
| **Our total** | | **≈ $0.03/min** [A] | |

Buy-instead-of-build check: Deepgram's all-in Voice Agent API is $0.075/min (Standard) ([deepgram.com/pricing](https://deepgram.com/pricing)); Twilio's ConversationRelay is $0.07/min and would land on the client's Twilio bill ([Twilio voice US](https://www.twilio.com/en-us/voice/pricing/us)), so we do not use it. Twilio's page lists no separate per-minute charge for streaming call audio to our server (read 2026-10-10; verify before build).

**Per client, by AI tier** [A]:

| Tier (spec caps) | Typical use | Typical cost | Cost at the cap |
|---|---|---|---|
| AI Growth: 1,500 replies, 300 minutes | 500 replies, 150 minutes | $7.50 | $18 |
| AI Unlimited: 10,000 replies, 2,000 minutes (spec) | 2,000 replies, 800 minutes (a 5-truck HVAC shop; `starter/delivery-stack.md`) | $36 | **$120, more than its $97 price** |
| AI Unlimited at the recommended caps: 5,000 replies, 1,500 minutes | same | $36 | $75 |

Heavier jobs: the monthly money scan reads a client's records once a month on Opus 5.5 through the Batch API, roughly 200,000 input and 10,000 output tokens = $0.40 + $0.10 = $0.50 [A]; we budget $2.

### 2.4 People time

All people work is priced at **$50 an hour** [A]. Basis: US/Canada/UK GoHighLevel specialists cost $30–$60+ an hour, advanced offshore $18–$35 ([Don't Do It Yourself, 2026](https://ddiy.co/?p=504066), affiliate-funded site); the Starter kit already used $50 (`starter/delivery-stack.md`).

| Work | Hours [A] | Cost |
|---|---|---|
| Starter onboarding with a ready pack (import, pack, A2P help, website from template, training) | 8 | $400 |
| A2P registration help (inside onboarding) | 1–2 | $50–$100 |
| Monthly support and changes: Starter / Growth / Complete | 1.5 / 3 / 6 | $75 / $150 / $300 |
| Monthly work per add-on (review, tuning, reports) | 0.5–3.75 | $25–$188 |

People time is most of the cost of every package. At 100 clients the mix needs about 650 hours a month, 4.6 people at 140 productive hours each [A].

### 2.5 Card fees on our own invoices

Stripe: cards 2.9% + 30¢, ACH 0.8% capped at $5, Stripe Billing 0.7% of recurring volume ([stripe.com/pricing](https://stripe.com/pricing)). On $497 by card: $14.71; by ACH: $3.98. Paying by ACH adds about 2 points of margin on every package.

### 2.6 What moved to the client under bring-your-own

The old Starter cost ($165, `starter/delivery-stack.md`) included GHL's AI fee ($97), a GHL plan share ($29.70) and phone, text and A2P usage (~$33). All of that leaves our bill:

| Now paid by the client directly | Typical 5-truck HVAC shop [A] |
|---|---|
| Twilio number and minutes: $1.15 + 800 × $0.0085 + 60 transfer minutes × $0.014 + recording 800 × $0.0025 | $10.79 |
| Texts: 800 segments × ($0.0083 + ~$0.0045 carrier fee) ([Twilio SMS US, Oct 2026](https://www.twilio.com/en-us/sms/pricing/us)) | $10.24 |
| A2P campaign fee: $1.50–$10/mo, plus ~$20–$65 once (secondary sources in `starter/FACT-CHECK.md` rows 44–46) | $10.00 |
| **Twilio total** | **≈ $31/mo** |
| Email sender: their Gmail or Microsoft 365, or their own Resend (free to $20) | $0–$20 |
| Card processing on their own sales | their processor's rates |

Trifecta still pays: hosting, AI, system email, people time and its own card fees.

### 2.7 Package cost build-up (25-client hosting share)

| | Starter $497 | Growth $997 | Complete $2,297 |
|---|---|---|---|
| Hosting | $6.00 | $6.00 | $6.00 |
| AI (typical) | $7.50 (AI Growth) | $36.00 (AI Unlimited) | $36.00 |
| Tools and AI for add-ons inside | none | $9 (tracking, scan, 2 connections) | $87 (adds local-listing tool $54, citations $10 [A], content, hiring, reactivation) |
| People time | 1.5 h = $75 | 6 h = $300 | 17.75 h = $887.50 |
| Card fee | $14.71 | $29.21 | $66.91 |
| **Total** | **$103** | **$380** | **$1,083** |
| **Gross margin** | **79%** | **62%** | **53%** |

Margins move by about one point between 10 and 100 clients.

---

## 3. Market prices (2025–2026)

### 3.1 GoHighLevel's own prices

| Item | Price | Source |
|---|---|---|
| Starter | $97/mo ($970/yr), 3 accounts, all core features, unlimited contacts and users | [gohighlevel.com/pricing](https://www.gohighlevel.com/pricing) (via GHL research §7, read 2026-10-10) |
| Unlimited | $297/mo ($2,970/yr), unlimited accounts, rebill phone and email at cost | same |
| Agency Pro | $497/mo ($4,970/yr), SaaS mode, rebill with markup | same |
| AI Employee | pay-per-use, or Growth $50/mo per location (1,000 conversation replies and 100 voice minutes), or Unlimited $97/mo per location (fair use); phone charges extra | [AI product pricing](https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing); [AI Employee access](https://help.gohighlevel.com/support/solutions/articles/155000003906-ai-employee-access-rebilling-and-reselling) |
| Other paid items | WhatsApp $10/mo per account + Meta usage; branded client-portal app $49/mo; HIPAA $297/mo; premium support $500/mo; dedicated email IP $59/mo; workflow premium actions $0.01 a run; LC Email $0.675 per 1,000 | [HighLevel pricing guide](https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide) |
| Phone (LC Phone) | number $1.15/mo, inbound $0.01165/min, SMS $0.00747 + carrier fees | [LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556) |

### 3.2 What GHL-based agencies charge clients

- SaaS mode needs the $497 plan; one guide's example resells the platform at $297 per client ([webdew, June 2026](https://www.webdew.com/blog/gohighlevel-saas-mode)). Other blogs put common resale at $97–$297 (search excerpts, not opened; unverified).
- These are software-only prices; done-for-you work is extra. Generic small-business AI agencies charge $1,500–$5,000 setup + $500–$1,500/mo (Taskip, Aug 2026, in `docs/research/industries/b2b-coaching/_shared.md`).
- Field-service retainers: $400–$1,500/mo for solo shops up to $5,000–$15,000 for regional ones; HVAC firms with $1M–$3M revenue pay $1,000–$2,500/mo ([SaaS Hero](https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/), agency).

### 3.3 AI receptionists

| Seller | Price | Source |
|---|---|---|
| Agencies: answering only | $1,500–$2,500 setup + $300–$450/mo | [Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent) (vendor) |
| Agencies: answering + booking | $2,500–$4,000 setup + $450–$650/mo | same |
| Agencies: full front desk | $4,000–$5,000 setup + $650–$800/mo | same (via `appointment-based/_shared.md`) |
| Self-serve tools | $25–$899/mo; most small businesses $109–$299 | [AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025) (vendor) |
| Goodcall / Rosie / Smith.ai AI | $79–$299 / $49–$299 / $150 Pro | software-prices research (`src/lib/proposals/software-prices.json`, checked 2026-10-08) |
| CallRail AI Voice Assistant | from $95/mo + a Lead Tracking plan from $55 | [callrail.com/pricing](https://www.callrail.com/pricing) |
| Human answering services | Ruby $250 (50 min) to $1,725 (500 min); Smith.ai human $300–$2,100 | software-prices research |

### 3.4 Content creation

Small businesses usually pay $500–$2,000/mo for basic social media management (1–2 platforms, 8–12 posts); beginner freelancers $300–$800 ([eClincher, Jan 2026](https://eclincher.com/articles/social-media-management-pricing-rates-and-costs-for-2026), vendor).

### 3.5 Call and lead attribution

- CallRail: Lead Tracking $50, Lead Tracking Complete $95, Lead Conversion $150, Lead Conversion Complete $195 ([callrail.com/pricing](https://www.callrail.com/pricing)).
- WhatConverts: $30, $60, $100, $160 single-account plans ([whatconverts.com/pricing](https://www.whatconverts.com/pricing/)).

### 3.6 Reviews and reputation

- Podium Core $399, Pro $599 on 12-month contracts (third-party); Birdeye $299 / $349 / $449 per location (third-party); NiceJob $75 / $125; Broadly $399 / $699 / $999 (software-prices research, checked 2026-10-08; Podium and Birdeye hide prices).
- BrightLocal Grow (reviews + listings) $65/mo monthly, $49 annual ([brightlocal.com/pricing](https://www.brightlocal.com/pricing/)).

### 3.7 Local SEO, Google Business Profile, AI search

- Google Business Profile management: basic $300–$600/mo, full map-pack program $800–$1,200, setup $250–$750 ([Colorado Web Impressions, Apr 2026](https://coloradowebimpressions.com/answers/how-much-does-google-business-profile-management-cost), agency).
- Software: BrightLocal Track $41, Manage $54, Grow $65 per location monthly; AI visibility tracking in all three ([brightlocal.com/pricing](https://www.brightlocal.com/pricing/)).
- AI-search (GEO) agencies: $1,500–$5,000/mo for small businesses ([Nutshell, Sep 2026](https://www.nutshell.com/blog/geo-costs), vendor).
- HVAC SEO: $1,000–$2,500/mo for a single market (Search Sherpa, in `job-estimate/hvac.md`).

### 3.8 Hiring tools

Breezy HR: Startup $189/mo monthly or $157 annual, Growth $329 / $273, Business $529 / $439; AI screening and texting are add-ons (texting from $41/mo) ([breezy.hr/pricing](https://breezy.hr/pricing)).

### 3.9 Field-service and industry software owners compare

| Tool | Price | Source |
|---|---|---|
| Jobber | Core $29, Connect $99, Grow $149, Plus $399 (annual; some unverified) | software-prices research ([getjobber.com/pricing](https://www.getjobber.com/pricing/)) |
| Housecall Pro | Basic $59, Essentials $149, MAX $299 (annual) | software-prices research ([housecallpro.com/pricing](https://www.housecallpro.com/pricing/)) |
| Steer (auto shops) | $189 / $479 / $629, websites +$100 | [steer.io/pricing](https://steer.io/pricing) (in `job-estimate/auto-repair.md`) |
| Weave (dental, vet) | from $199/mo | [getweave.com/pricing](https://www.getweave.com/pricing/) |
| Spark / Kicksite (martial arts) | $199 (Spark; Bytomic says $239) / $49–$199 | [sparkmembership.com/pricing](https://sparkmembership.com/pricing/); [kicksite.com/pricing](https://kicksite.com/pricing/) |
| PushPress / Zen Planner (gyms, studios) | Free, $159, $229, Grow $329 / $198–$348 | [pushpress.com/pricing](https://www.pushpress.com/pricing); [zenplanner.com/pricing](https://zenplanner.com/pricing/) |
| Follow Up Boss (real estate) | $69/user to $1,000/mo for 30 users | [followupboss.com/pricing](https://www.followupboss.com/pricing) |
| AgencyZoom (insurance) | $99–$349/mo | [agencyzoom.com/pricing](https://www.agencyzoom.com/pricing) |
| Klaviyo (retail) | ~$30–$45 at 1,000 contacts | [klaviyo.com pricing](https://klaviyo.com/uk/pricing) (in `hospitality-retail/_shared.md`) |
| Vendasta (agencies) | $99 / $499 / $999 | [vendasta.com/pricing](https://www.vendasta.com/pricing) |
| Zapier | Professional $19.99 annual / $29.99 monthly (750 tasks); Team $69 / $103.50 | [zapier.com/pricing](https://zapier.com/pricing) |

### 3.10 Benchmarks for "fair"

- **Gross margin:** SaaS-plus-services 72% median, pure SaaS 82%, all B2B 75% ([SaasRise, June 2026, 2,500 companies](https://saasrise.com/blog/saas-benchmark-report-2026)). Niche agencies 40–75%; people cost 40–60% of agency revenue ([Revenue Memo, Apr 2026](https://www.revenuememo.com/p/marketing-agency-statistics)).
- **Churn:** small-business SaaS loses 3–7% of customers a month, 30–58% a year ([Vena, Sep 2025](https://www.venasolutions.com/blog/saas-churn-rate)).
- **Annual prepay:** "2 months free", about 16–17% off, is the common offer ([Monetizely](https://www.getmonetizely.com/faqs/what-kind-of-discount-should-we-offer-for-annual-prepayment-versus-monthly-is-the-typical-approach-to-give-2-months-free-about-16-17-off-or-do-some-companies-do-a-different-discount-for-yearly-plans)); GHL ($970 vs 12 × $97) and Breezy do the same.

---

## 4. Proposed prices: packages

Every package includes the full list of what GHL includes for a client account: CRM and pipelines, workflows and automations, the conversations inbox (calls, texts, email on the client's own accounts), calendar and booking, website and forms, review requests and reminders, payments, invoices and memberships (on the client's own processor), client logins and the mobile app, API access and connections, and basic lead-source reports. Plus, from Trifecta: the industry pack for the client's business type, A2P registration help, and support.

### Starter: $497/month, setup $497–$1,497 (by business type, section 7)

- Adds: AI Growth (up to 1,500 written replies and drafts and 300 receptionist minutes a month), support by the next business day, 1.5 hours of changes a month.
- Our cost $103, margin 79%. With AI Unlimited (+$47, so $544) cost $133, margin 76%.
- **Why fair:** a business pays one price for what it buys today as a CRM, a review tool, a texting tool, a website builder and a booking tool; GHL resold with no service runs $97–$297, and review/text suites alone run $299–$599 (Podium, Birdeye, Broadly). Ours adds the done-for-you industry build and monthly help. It keeps the existing Starter price ($497, `starter/README.md`).
- A 5-truck HVAC shop that needs ~800 receptionist minutes takes AI Unlimited: $544 + ~$31 Twilio = **$575 a month all-in**. The old Starter was $497 with usage included but no CRM, website, reviews or payments.

### Growth: $997/month, setup $997–$2,997

- Starter + AI Unlimited, lead-to-paid-job tracking, the monthly money-left-on-the-table scan with a 30-minute review call, 2 outside software connections, 3 hours of changes a month.
- Our cost $380, margin 62%.
- **Why fair:** bought separately the parts cost $1,082 ($497 + $47 + $147 + $197 + 2 × $97), so Growth is 8% cheaper and adds 1.5 more hours. It sits at the bottom of the HVAC retainer band ($1,000–$2,500) without ad management, and below the research's Growth suggestion of $1,497 (`job-estimate/hvac.md` §4).

### Complete: $2,297/month, setup $1,997–$4,997

- Growth + content studio done for you, getting found in Google and AI search, the hiring pack, reactivation runs, a third connection, 6 hours of done-for-you campaigns and changes a month, same-day support.
- Our cost $1,083, margin 53%.
- **Why fair:** parts bought separately cost $2,417, so Complete is 5% cheaper and adds 4.5 more hours. A full dental or med spa marketing program runs $2,500–$8,500 (Redefine Web, Search Sherpa, in `appointment-based/_shared.md`); ours sits under that and below the research's $2,997 suggestion. Its margin is agency-like because it is mostly people work.

### Terms (all packages)

Month-to-month, 30 days' notice (as `starter/README.md`). Annual prepay: 2 months free on the monthly fee; setup fees not discounted. Per location: a second location pays the package again; setup for added locations is half [A].

---

## 5. Proposed prices: add-ons

Billed like GHL bills its paid items: a flat monthly price per location, no per-use charges. AI modules (receptionist, side-panel assistant, content drafting) come only with an AI tier, as GHL sells its AI only as the AI Employee (spec §6.2).

| Add-on | Monthly | Setup (hours [A]) | Our cost / mo | Margin | Market | Why fair |
|---|---|---|---|---|---|---|
| **AI Growth** | $50 | none | $9 typical, $19 at cap | 82% (61% at cap) | GHL $50 with 100 voice minutes | same price, three times GHL's voice minutes |
| **AI Unlimited** | $97 | none | $39 typical, $78 at the recommended cap | 60% (20% at cap) | GHL $97 | same price; caps must drop to 5,000 replies and 1,500 minutes or a heavy user costs more than $97 (§2.3) |
| **AI receptionist** | in the AI tier | $497 (script, call flows, emergency transfer, test calls; 6 h) | in the AI tier | 40% on setup | agencies $300–$650/mo + $1,500–$4,000 setup; self-serve $109–$299 | a fifth to a third of agency setup; monthly is just the AI tier |
| **Content studio, done for you** (12 posts, 2 emails, 1 blog a month in the client's voice; AI drafts, a person edits and schedules) | $497 | $197 (brand voice; 2 h) | $205 (3.75 h + AI) | 59% | $500–$2,000 for 8–12 posts | more content at the bottom of the market |
| **Money-left-on-the-table scan** (monthly scan of the client's own records for unfollowed estimates, lapsed plans, unreturned calls, dead contacts, missing consent, duplicate software; report + call) | $197 | $297 (connect data; 3 h) | $58 | 71% | none sold separately | one recovered $350 repair pays for it (HVAC repair average, `starter/README.md`) |
| **Lead-to-paid-job tracking** (call, form and ad source to booked job to paid invoice) | $147 | $397 (ads, field-service and QuickBooks links, tracking numbers on the client's Twilio; 4 h) | $57 | 61% | CallRail $50–$195; WhatConverts $30–$160 | under CallRail's $150 conversion plan, and it follows the lead to the paid invoice; basic lead-source reports stay free in every package |
| **Getting found in Google and AI search** (profile posts, photos, Q&A, review replies, listings sync, AI-answer checks, FAQ and schema fixes, monthly report) | $497 | $497 (audit + first fixes; 5 h) | $231 (3 h + listing tool $54 + citations $10) | 53% | GBP management $300–$1,200; AI-search agencies $1,500–$5,000 | at the top of basic GBP management, with AI search included |
| **Hiring pack** (applicant pipeline, application form, AI screening texts, interview booking) | $97 | $297 (3 h) | $31 | 68% | Breezy $157–$529 + $41 texting | under two-thirds of the cheapest paid applicant tool; texts ride on the client's Twilio. Employment-law review first (ROADMAP 3b) |
| **Outside software connection** (each system: field service, booking, practice management, POS, accounting) | $97; $197 for gated systems (ServiceTitan, ABC, Encompass, Tekmetric) | $497 per system (5 h); gated systems quoted | $30; $58 | 69%; 71% | Zapier $20–$104 do-it-yourself | we build, watch and fix it; the client pays its own vendor's API tier directly |
| **Reactivation runs** (the client's own past customers, email first; texts only to consented contacts) | $147 | $197 (2 h) | $57 | 61% | reference proposal $46.56 reactivation + $84.84 outreach (unverified, §7.8) | no cold AI outreach (consent rules) |
| **White-label** (the client's logo, colors and business name inside the app, its own web address such as crm.theirbusiness.com, branded emails and client links; a branded mobile app later; ROADMAP row WL, FR74) | [A] — research before build | [A] — research before build | not costed | — | GHL: branded client-portal app $49/mo per account; white-label mobile app $497/mo at agency level (GHL research §7) | it goes beyond what GHL includes for a client account (FR67), so it is a paid add-on; priced once domains, email sending and app-store costs are researched. A private copy (separate database and servers) is delivery option D (§6, FR75) |

**GHL paid items we mirror later, at GHL's price, when built:** branded client-portal app $49/mo, WhatsApp $10/mo (Meta's usage paid by the client), HIPAA $297/mo (with the healthcare cell). **Not mirrored:** workflow premium actions and Workflow Pro (automations are whole in every package), dedicated email IP (email runs on the client's own sender), phone and email resale (bring-your-own).

---

## 6. Delivery options

### A. The client runs on the Trifecta CRM

The packages and add-ons above. Our cost and margins are in §2.7 and §5. Recommend when the modules the client needs are live, the client is replacing a patchwork of tools, and a ready industry pack exists. Not available for healthcare work that touches patient data until the HIPAA cell exists (ROADMAP).

### B. Trifecta builds and runs the client's system inside the client's own GoHighLevel account

Trifecta has no GHL agency account. The client owns (or buys) its GHL account and pays GHL directly; Trifecta builds and maintains everything inside it: pipelines, workflows, forms, website, AI agents, A2P help. Our cost is people time only. No GHL subscription on our side and no rebilling or SaaS-mode income.

**What the client pays GHL** (§3.1): Starter plan $97/mo or $970/yr (one business fits in its 3 accounts); AI Employee $50 or $97 per location if it wants AI; phone and email usage through LC Phone and LC Email or its own Twilio; WhatsApp $10; HIPAA $297 for healthcare.

**What it pays Trifecta:**

| Build (one-time, by scope) | Hours [A] | Our cost | Price | Margin |
|---|---|---|---|---|
| Light (one pipeline, core automations, forms; salon, cleaning, retail) | 10 | $500 | $997 | 50% |
| Starter-level (industry pipelines, automations, AI agent, website, A2P help) | 15 | $750 | $1,497 | 50% |
| Growth-level (+ follow-up and renewal pipelines, connections, reporting) | 30 | $1,500 | $2,997 | 50% |
| Complete-level (+ campaigns, content set-up, multi-pipeline back office) | 50 | $2,500 | $4,997 | 50% |
| Heavy compliance (solar, mortgage, healthcare on GHL's HIPAA plan) | +10 | +$500 | +$1,000 | 50% |

Builds take about 25% more hours than in our app [A]: nothing is pre-built from our packs, and without an agency account we cannot use GHL snapshots.

| Care plan (optional, monthly) | Includes | Our cost | Price | Margin |
|---|---|---|---|---|
| Care | monthly health check (workflows, forms, A2P status, phone, AI agent), 2 hours of changes, next-business-day support | $134 (2.5 h + card fee) | $297 | 55% |
| Care Plus | 5 hours of changes, AI agent tuning, monthly report and call | $321 (6 h + card fee) | $697 | 54% |

**Example, 5-truck HVAC shop:** GHL $97 + AI $97 + phone and text ~$33 (`starter/delivery-stack.md`) + Care $297 = **~$524/mo** + $1,497 build; first year ~$7,785. On option A the same shop pays $544 + ~$31 Twilio = $575/mo + $497 setup; first year ~$7,397. Close on purpose: the client chooses by who it wants to own the platform.

**Recommend B when:** the client already runs on GHL; it wants to own its platform; it needs a feature we have not shipped (today: inbox, calendar, website, AI receptionist); coaches and marketers who live in GHL. It is the bridge until our modules ship.

### C. The client keeps its own CRM or field-service software and buys services only

Each service runs on Trifecta's platform and connects to the client's system (one connection included).

| Service | Monthly | Setup (hours) | Our cost / mo | Margin | Market |
|---|---|---|---|---|---|
| AI receptionist (up to 1,500 minutes and 5,000 replies; booking or hand-off into their system; call summaries; emergency transfer) | $297 | $997 (10 h + connection) | $124 typical, $163 at cap | 58% (45% at cap) | agencies $300–$650 + $1,500–$4,000 setup |
| Automations connected to their system | care $197 (1.5 h of changes + monitoring) | $997–$2,997 by scope (10–30 h) | $85 | 57% | SMB AI agencies $500–$1,500/mo |
| Reviews engine (requests after each job from their system, AI reply drafts) | $147 | $297 (3 h) | $35 | 76% | NiceJob $75–$125; Birdeye $299–$449; Podium $399+ |
| Content studio | $497 | $197 | $209 | 58% | $500–$2,000 |
| Getting found | $497 | $497 | $236 | 53% | $300–$1,200 GBP; $1,500–$5,000 AI search |
| Lead-to-paid-job tracking | $197 | $497 (5 h) | $86 | 56% | CallRail $50–$195 |
| Money-left-on-the-table scan | $197 | $497 (5 h) | $62 | 69% | none |
| Hiring pack | $147 | $397 (4 h) | $49 | 67% | Breezy $157–$529 |

Standalone prices are higher than add-on prices because each carries its own connection and support. Texts and calls still run on the client's own Twilio (or its own phone system), with A2P help in the setup. Three or more services: 10% off the monthly total [A].

**Recommend C when:** the client will not leave a system of record (ServiceTitan, Mindbody, ABC, Clio, Encompass, Toast, an insurance AMS: "connect, don't replace", ROADMAP #10); a low-ticket business needs one fix; or as a first sale that grows into A.

**Before our receptionist ships:** a standalone receptionist would need a voice platform on our account. On Retell (about $0.10–$0.13/min all-in, `starter/delivery-stack.md`) the typical 800 minutes cost $80–$104 and the margin at $297 falls to about 35–43%. Building it inside the client's GHL (option B) keeps our cost to people time.

### D. A dedicated CRM per client (approved 2026-10-10, FR75)

**What it is:** a private copy of Trifecta's code running on the client's own servers: its own Supabase project, its own Vercel project, its domain and branding, customized with features built just for it. Built from our code, not from scratch, so every copy starts with the CRM, the industry pack and whatever modules are live. It needs an instance manager that does not exist yet (ROADMAP row DC): create a copy, roll out each update and database migration to every copy, and run per-copy backups and monitoring.

**Default terms [A]:** Trifecta keeps the code and licenses it to the client; the client owns its data and can export it any time; handing over the source code is a priced option.

**What one copy costs (sourced prices, §2.1):**

| Item | Price | Source |
|---|---|---|
| Supabase Pro, one organization per copy | $25/mo, including $10 compute credit (covers a Micro instance); Small $15, Medium $60, Large $110 | [supabase.com/pricing](https://supabase.com/pricing) |
| Vercel Pro, one team per copy | $20/mo plan, $20/mo per developer seat, $20 usage credit | [vercel.com/pricing](https://vercel.com/pricing) |
| System email (logins, alerts) | Resend Pro $20/mo, or the client's own sender at $0 | [resend.com/pricing](https://resend.com/pricing) |
| Healthcare copy | Supabase Team $599/mo + HIPAA add-on; Vercel HIPAA add-on $350 (§2.1, `docs/research/cross-cutting/compliance-and-hosting.md`) | same pages |
| People time | $50 an hour our cost; $125 an hour charged for work beyond included hours (§2.4, decision 8, approved) | [A], approved |

| Our monthly cost per copy [computed] | Low | Typical |
|---|---|---|
| Hosting: Supabase Pro (Micro) + Vercel plan and one seat + system email | $25 + $40 + $0 = $65 | $25 + $15 Small compute (before the $10 credit) + $40 + $20 = $100 |
| Upkeep: roll out updates and migrations, check backups and monitoring, security patches, dedicated support [A: 4 h low, 8 h typical] | $200 | $400 |
| **Total before custom feature work** | **$265** | **$500** |

**One-time build [A]:** provision the copy, domain and branding, migrations, data import and the first custom features. Without custom features about 20 hours ($1,000 our cost) [A]; custom features by scope, charged at $125 an hour (§2.4).

**Price: [A] — research before selling.** Research first: what instance-manager tooling costs to build and run, whether hosting sits on the client's accounts or ours, Supabase's backup and point-in-time-recovery add-on prices, and what dedicated-CRM agencies charge.

**Against the gym reference proposal (§7.8):** its Option A charges $240 for hosting and $298.78 for engineering and support, **$538.78 per location per month**, before the $97.50 payment security and $112.50 training lines. Our cost for a dedicated copy is $265–$500 a month before custom work, so a retainer in the reference's range would leave little margin at the typical cost; option D is priced per client after research, not copied from it.

**Recommend D when:** the client is very large or multi-location and wants its own system; it needs its data kept apart from other clients; it needs features built only for it; or it is a healthcare client once the HIPAA set-up exists. Otherwise option A is cheaper for the client and for us.

### Per-industry delivery notes

| Business types | Best delivery today | Why |
|---|---|---|
| HVAC, plumbing, roofing, law firm | B now, A as modules ship | ready packs; field-service or Clio stays connected |
| Dental, med spa (medical), chiropractic and PT | B on the client's GHL with GHL's HIPAA add-on, or C for content and getting found only | no option A until the HIPAA cell; a receptionist hears patient details |
| Gym, boutique studio, restaurant, auto repair, insurance, mortgage | C first | members, orders, repair orders and policies live in Mindbody, ABC, Toast, Tekmetric, AMS, Encompass |
| Coaches, consultants, marketing agencies | B | they already use GHL |
| Cleaning, retail, martial arts, solo real-estate agents | C (one service) | Starter at $497 is more than a quarter of their estimated monthly gain (§7.1) |

---

## 7. By business type

Trifecta builds a custom CRM per business type: an industry pack (pipelines, fields, tags, segments) plus that type's automations, AI agent scripts, templates and connections. Packs in the repo: bases `appointment`, `b2b`, `consult`, `job-estimate`, `membership`, `visit`; overlays `hvac`, `plumbing`, `roofing`, `law-firm`, `ai-agency` (with `funding` and `credit-repair` on the funding branch; those three are Trifecta's own accounts and are not sold).

### 7.1 Build cost and setup fees by type

| Build tier | Types | Hours: Starter / Growth / Complete [A] | Our cost | Setup fee | Margin |
|---|---|---|---|---|---|
| **Ready pack** (overlay exists) | HVAC, plumbing, roofing, law firm | 8 / 16 / 30 | $400 / $800 / $1,500 | **$497 / $1,497 / $2,997** | 20% / 47% / 50% |
| **Base pack** (overlay to build from the research file) | auto repair, veterinary, gym, boutique studio, restaurant, coach, consultant, insurance, real-estate team | 12 / 24 / 40 | $600 / $1,200 / $2,000 | **$997 / $1,997 / $3,497** | 40% / 40% / 43% |
| **Light** | cleaning, salon and barber, retail, martial arts | 6 / 12 / 24 | $300 / $600 / $1,200 | **$497 / $997 / $1,997** | 40% / 40% / 40% |
| **Heavy compliance or gated systems** | solar, mortgage; dental, med spa, chiropractic and PT once the HIPAA cell exists | 16 / 32 / 50 | $800 / $1,600 / $2,500 | **$1,497 / $2,997 / $4,997** | 47% / 47% / 50% |

The ready-pack Starter setup stays at $497 on purpose, so a pilot is an easy yes (`starter/README.md`). The first client of a new type also needs the overlay written from its research file, about 20–40 hours [A] that Trifecta carries once and reuses.

**Fit rule [A]:** a package fits when its monthly price is at most a quarter of the research's conservative monthly gain for that type; "fits at base" means only at the research's base case. The gains are the research's monthly estimates for one typical location (`docs/research/industries/README.md`), built partly on vendor statistics; the real number comes from the client's own data.

### 7.2 Job and estimate (home and auto services)

What we build (`job-estimate/_shared.md`, overlays): main service pipeline (new lead → booked → estimate → options → financing → sold → installed → paid → review), unsold-estimate follow-up (24 h, 3 d, 7 d, then 30/60/90 d), memberships and renewals, financing; automations for missed-call follow-up, web-lead reply in a minute, reminders, review requests and win-back; an AI receptionist that answers every call and after-hours, qualifies, books windows and escalates emergencies, and never quotes monthly payments without required disclosures; templates for estimate, renewal and review messages; connections to Jobber, Housecall Pro, Workiz (open APIs) and ServiceTitan (paid partner API).

| Type | Extra build | Setup (S / G / C) | Package fit | Software today | Estimated gain / month |
|---|---|---|---|---|---|
| HVAC | membership tune-ups, replacement-lead flag from techs, gas/CO safety script | ready: $497 / $1,497 / $2,997 | Starter + AI Unlimited ($544); Growth and Complete fit at base | Housecall Pro $149–$189 or Jobber (stay, connected); review + receptionist + email tools $274–$883 (software-prices research §2) | $3,700–$11,160 |
| Plumbing | emergency triage, large-ticket pipeline (water heater, repipe, sewer) | ready | Starter + AI Unlimited; Growth fits at base | same as HVAC | $2,330–$6,440 |
| Roofing | insurance-claim pipeline (adjuster, supplements, depreciation), storm-surge answering | ready | Growth fits; Complete at base | Roofr $0–$299; JobNimbus API only on its ~$550 tier (research) | $4,720–$9,640 |
| Solar | state compliance engine, cancellation-window stage, permit-to-PTO milestones | heavy: $1,497 / $2,997 / $4,997 | every package fits (gain is contract value, not profit) | Aurora, Enerflo (no prices found) | $14,410–$32,140 |
| Auto repair | repair-order status lookups, declined-work and mileage reminders, fleet pipeline | base: $997 / $1,997 / $3,497 | Starter and Growth fit | Steer $189 / $479 / $629 | $4,010–$7,250 |
| Cleaning | instant quote by size, one-time-to-recurring pipeline, commercial bids | light: $497 / $997 / $1,997 | Starter fits only at base; offer C | ZenMaid from $19/user; Jobber, Housecall Pro | $1,940–$3,950 |

### 7.3 Appointment-based

What we build (`appointment-based/_shared.md`): new-client pipeline (inquiry → booked → showed → plan or treatment → active), recall and rebook, quote or treatment-plan follow-up; automations for confirmations, no-show rebooking, recall and reactivation, reviews; an AI receptionist and chat agent that books into the practice's calendar; intake and consent forms; connections to the practice or booking system.

| Type | Extra build | Setup | Package fit | Software today | Gain / month |
|---|---|---|---|---|---|
| Dental | insurance check stage, treatment-plan follow-up, hygiene recall fed by the PMS | heavy (after HIPAA cell) | Starter + AI Unlimited; Growth and Complete at base | Weave from $199; NexHealth for PMS sync (paid API); full marketing $2,500–$8,000 ([Redefine Web](https://redefineweb.com/blog/dental-marketing-agency/), agency) | $3,780–$11,630 |
| Med spa | consult-to-treatment with deposits, touch-up cadence, membership lifecycle | heavy (HIPAA if medical) | same as dental | Boulevard, Zenoti, Mindbody; programs $1,200–$8,500 (sources conflict) | $3,560–$10,310 |
| Chiropractic and PT | plan-of-care dropout rescue, PI solicitation hold | heavy (after HIPAA cell) | Starter + AI Unlimited; Growth at base | ChiroTouch, Jane, WebPT; chiro agencies mostly $1,000–$2,500 ([WebTonic](https://www.webtonic.io/blog/best-chiropractic-marketing-companies), agency) | $2,360–$6,750 |
| Veterinary | per-pet reminders, records request, estimate follow-up | base | Starter + AI Unlimited; Growth at base | Weave from $199; Cornerstone/ezyVet partner APIs | $3,510–$9,010 |
| Salon and barber | rebook depth, booth-renter mode, Instagram DM agent | light | Starter fits; offer C (receptionist or reviews) | Vagaro, Booksy, Square (bundle reminders already) | $2,160–$6,220 |

### 7.4 Membership

What we build (`membership/_shared.md`): lead → tour or trial → joined → onboarding (day 0–90) → active; failed-payment recovery, cancellation save, win-back; a 24/7 lead agent by text and chat, voice front desk; trial and waiver pages; connections to the gym software and door access (Kisi, Brivo).

| Type | Extra build | Setup | Package fit | Software today | Gain / month |
|---|---|---|---|---|---|
| Gym / health club | personal-training upsell, corporate wellness, access sync by payment status | base | Starter + AI Unlimited; Growth at base | ABC (contract-locked API), ClubReady; agencies "a few thousand a month" ([Stackmatix](https://www.stackmatix.com/blog/gym-marketing-agency), agency) | $3,070–$7,430 |
| Boutique studio | intro-offer funnel, class-pack upgrade, ClassPass convert | base | Starter; Growth at base | Mindbody, PushPress Grow $329, Zen Planner $198–$348 | $2,160–$5,810 |
| Martial arts | rank progression, attendance rescue, family billing | light | Starter only at base; offer C or a $297 fee (decision 5) | Spark $199, Kicksite $49–$199 | $1,550–$3,570 |

### 7.5 High-ticket consult

What we build (`high-ticket-consult/_shared.md`): intake with a qualification gate, consult booking, long nurture, past-client and referral-partner pipelines; an AI receptionist and chat intake with the industry's required disclaimers; intake and quote forms; connection to the system of record.

| Type | Extra build | Setup | Package fit | Software today | Gain / month |
|---|---|---|---|---|---|
| Law firm | conflict-check stage, statute-of-limitations alerts, practice-area variants, Clio hand-off | ready | Growth fits; Complete at base | Clio $49–$149/user (third-party), MyCase $50–$130/user, Lawmatics ~$267 sample (third-party) | $4,310–$16,970 |
| Insurance agency | renewal/X-date pipeline (90/60/30), cross-sell, service deflection, book-of-business import | base | Starter only at base; offer C | AgencyZoom $99–$349; AMS ~$129/user to ~$500 ([QuoteSweep](https://www.quotesweep.com/blog/ams-comparison-2026), vendor) | $1,140–$2,900 |
| Mortgage | Reg Z-safe scripts, NMLS IDs in templates, loan pipeline, rate-watch refinance | heavy | Starter and Growth only at base; offer C | Encompass + a separate CRM (BNTouch, Jungo, Total Expert) | $1,700–$4,500 |
| Real estate | buyer-agreement gate before showings, sphere and anniversary campaigns, FUB sync | base (team) | per agent the gain is $990–$2,060, so sell to teams: Starter covers a team of up to 5 [A] | Follow Up Boss $69/user to $1,000 | $990–$2,060 per agent |

### 7.6 Hospitality and retail

What we build (`hospitality-retail/_shared.md`): guest or customer lifecycle from POS data (first visit → regular → VIP → lapsed → win-back), catering, events and special-order pipelines with deposits; birthday, loyalty and win-back automations; an AI voice receptionist (restaurants) or chat agent (retail); connections to Square, Clover, Shopify, Lightspeed (open APIs) and Toast (partner-gated).

| Type | Extra build | Setup | Package fit | Software today | Gain / month |
|---|---|---|---|---|---|
| Restaurant | order and pay links by phone, catering and private-event pipelines, VIP pre-shift digest | base | Starter + AI Unlimited; Growth at base | Toast, OpenTable; agencies $1,500–$3,000 starter ([Stackmatix](https://www.stackmatix.com/blog/restaurant-marketing-agency), agency) | $2,250–$6,500 |
| Retail | cart recovery, second-purchase flows, special-order and consignment pipelines | light | Starter only at base; offer C | Shopify, Klaviyo ~$30–$45; email agencies $2,500–$8,000 | $930–$2,500 |

### 7.7 B2B and coaching

What we build (`b2b-coaching/_shared.md`): lead → application → qualified → call booked → held → proposal → won, onboarding and delivery, renewals; an AI setter on DMs and forms, 4-touch call reminders, proposal follow-up, payment plans and deposits; an earnings-claim check on AI copy for coaches; connections to Kajabi, Calendly, Stripe, QuickBooks.

| Type | Extra build | Setup | Package fit | Software today | Gain / month |
|---|---|---|---|---|---|
| Coach / course creator | program delivery and ascension pipelines, affiliate pipeline, GHL migration | base | Starter; Growth at base | GHL $97–$497, Kajabi $149–$399 (research) | $2,090–$6,400 |
| Consultant | proposals with view tracking, retainer conversion, HoneyBook/Dubsado migration | base | Starter; Growth at base | HoneyBook, Dubsado (no API), PandaDoc | $2,070–$6,450 |
| Marketing agency | its own sales and onboarding pipelines | base | Starter or Growth for its own use; a white-label partner plan needs a sub-account layer that is not on the roadmap | GHL $97–$497, Vendasta $99–$999 | $4,830–$13,760 |

### 7.8 The membership reference proposal (gym), priced against ours

Renan shared an AI agency owner's proposal from a social video. It is **unverified**: not a published price list. Per location per month:

| Reference Option A "Complete overhaul": $4,660.00 | Reference | Trifecta's version |
|---|---|---|
| Member management + billing $741.55, classes/calendar/PT $232.40, unified CRM $303.20, member mobile app $372.14 | $1,649.29 | included in every package (CRM, calendar, memberships and payments, client app) |
| POS + inventory $192.32, payroll + staff $163.96 | $356.28 | not rebuilt; connected (Complete's 3 connections) |
| Check-in + door access $144.87 | $144.87 | Kisi or Brivo connection |
| Data migration $272.60 | $272.60 | one-time, in the setup fee |
| AI: back-office agent $359.06, 24/7 voice $157.50, text + web chat $140.31, attribution $180.81, campaign builder $145.50 | $983.18 | AI Unlimited, lead-to-paid-job tracking; campaigns included |
| Website rebuild $171.15, online join + intake $116.35 | $287.50 | website and forms included; the rebuild is in setup |
| Hosting $240, payment security $97.50, AI usage + messaging $217.50, training $112.50, engineering + support $298.78 | $966.28 | hosting is ours; payment security is the client's processor; texts and calls on the client's Twilio (~$30–$60 for a gym [A]); AI in the tier; training in setup; support hours in Complete |

**Trifecta Option A (full overhaul):** Complete $2,297 + branded member app $49 (mirrors GHL's $49; not built yet) = **$2,346/location/month**, setup $3,497 (base pack, including migration). Our cost $1,090, margin 54%. **50% below the reference.**

| Reference Option B "Growth foundation": $816.58 | Reference | Trifecta's version |
|---|---|---|
| Website $111.88, AI web chat + text $65.00, after-hours AI voice $76.88 | $253.76 | Starter: website, forms, AI Growth (chat, text, 300 receptionist minutes) |
| Data sync $90.23, custom CRM with segments $103.44, attribution $70.94 | $264.61 | Starter (CRM, segments, basic lead-source reports) + 1 connection $97 |
| AI outreach $84.84, reactivation $46.56 | $131.40 | reactivation runs $147; no cold AI outreach (consent rules) |
| Support, hosting, usage | $166.81 | in Starter |

**Trifecta Option B (growth foundation):** Starter $497 + connection $97 + reactivation runs $147 = **$741/location/month**, setup $997 + $497 + $197 = $1,691. Our cost $190, margin 74%. **9% below the reference.**

**Against the gym's estimated gain** ($3,070–$7,430 a month, `membership/gym-health-club.md`): the reference A takes 63–152% of it; ours takes 32–76%; Option B takes 10–24%. For one gym, lead with Option B (or Growth); keep Complete for big clubs and multi-location groups. Our proposal generator's Option A / Option B per-location format fits both directly. The research's own gym tiers were $399 / $1,500 / $3,000.

---

## 8. Money we can make (option A)

**Mix [A]:** 50% Starter, 35% Growth, 15% Complete. Of Starter clients, 40% upgrade to AI Unlimited and 10% each add content, getting found and reactivation. Of Growth clients, 20% each add content, getting found, reactivation and a third connection, and 10% add hiring. Setup fees: 40% ready-pack types, 60% base-pack types. People at $50 an hour, 140 productive hours a month each.

| Clients | Revenue / mo | Cost / mo | Gross profit / mo | Revenue / yr | Cost / yr | Gross profit / yr | People hours / mo | Setup fees while signing them (our cost) |
|---|---|---|---|---|---|---|---|---|
| 10 | $10,985 | $4,221 | $6,764 | $131,820 | $50,652 | $81,168 | 65 (0.5 people) | $15,220 ($8,940) |
| 25 | $27,463 | $10,389 | $17,074 | $329,556 | $124,668 | $204,888 | 162 (1.2) | $38,050 ($22,350) |
| 50 | $54,925 | $20,738 | $34,187 | $659,100 | $248,856 | $410,244 | 325 (2.3) | $76,100 ($44,700) |
| 100 | $109,850 | $41,371 | $68,479 | $1,318,200 | $496,452 | $821,748 | 650 (4.6) | $152,200 ($89,400) |

Gross margin is 62% at every size, because people time scales with clients. Gross profit is before overhead and before Renan's and Dave's pay; if they do the work themselves, the "people" cost is their pay.

**Break-even [A overhead]:** average gross profit is $683 per client per month. Overhead of $1,500 (tools, insurance, accounting) needs 3 clients; $5,000 (plus legal review and marketing) needs 8; $10,000 (plus a modest owner draw) needs 15.

**Churn of 20% a year [A]** = 1.84% a month:
- An average client stays about 54 months and brings about $37,000 of gross profit.
- To hold 100 clients, sign 20 a year just to stand still; each year without replacements loses about $22,000 of monthly revenue. Replacements pay setup fees, which cover their onboarding.
- Signing 4 clients a month for 24 months ends at **78 clients instead of 96**.
- The small-business SaaS benchmark is worse, 30–58% a year (§3.10). At 40%, clients stay about 24 months (about $16,400 of gross profit each) and the same signing pace ends at 61. Annual prepay and the monthly scan's visible dollars are the main defenses.

Option B and C clients earn less per client (B: build fees plus $297–$697 care; C: $147–$497 per service) at similar 50–76% margins; early revenue will come mostly from them while modules ship.

---

## 9. Fairness checks

**Against the software it replaces** (example stacks in `docs/research/pricing/software-prices-2026.md` §2, prices checked 2026-10-08; the website line is now replaceable too because the website builder is in every package):

| Business | Tools Trifecta replaces today | Trifecta all-in | Verdict |
|---|---|---|---|
| HVAC (5 users) | reviews, AI receptionist, email, website: $313–$929 | Starter + AI Unlimited + Twilio: $575 | cheaper than the high stack, dearer than the cheapest tools; the gap buys done-for-you setup, support and a CRM with automations. Housecall Pro ($149–$189) stays and is connected |
| Plumbing (4 users) | $166–$758 | $575 | same pattern |
| Roofing (4 users) | $313–$929 | $575 | same pattern |
| Law firm (3 users) | intake CRM, answering, scheduling, email, website: $489–$757 | $575 | inside the range; MyCase or Clio stays |

**No hidden usage fees:** our invoice carries only flat prices. Texts, calls and email are billed by the client's own providers, and the proposal shows the expected amount (about $31 a month for a typical HVAC shop). AI never bills per use: at the cap, written replies pause until the 1st and calls go to the business's usual line (spec §7).

**Month-to-month:** 30 days' notice, no lock-in. **Annual prepay:** 2 months free, the market norm and GHL's own.

**What changes in the existing Starter kit** (not edited here; follow-up after approval):
- `starter/README.md` "Included usage: up to 1,500 AI call minutes and 2,000 text segments" is out of date: texts and calls are on the client's Twilio; AI minutes follow the AI tier.
- `starter/delivery-stack.md` assumes a Trifecta GHL agency account (plan share, AI Employee and phone usage on our bill). Trifecta has none: today's delivery is option B in the client's own GHL account.
- The upgrade path there (Growth $1,497 + $2,500, Complete $2,997 + $5,000) becomes $997 and $2,297 if this list is approved.
- Plans spec §5.3: AI Unlimited caps 10,000 / 2,000 → 5,000 / 1,500 if decision 3 is approved.

---

## 10. Sources (read 2026-10-10 unless dated)

Hosting and AI: [supabase.com/pricing](https://supabase.com/pricing) · [vercel.com/pricing](https://vercel.com/pricing) · [resend.com/pricing](https://resend.com/pricing) · [mapsplatform.google.com/pricing](https://mapsplatform.google.com/pricing/) · [Claude API pricing](https://platform.claude.com/docs/en/about-claude/pricing) · [deepgram.com/pricing](https://deepgram.com/pricing) · [cartesia.ai/pricing](https://cartesia.ai/pricing) · [Twilio voice US](https://www.twilio.com/en-us/voice/pricing/us) (page says current as of August 2026) · [Twilio SMS US](https://www.twilio.com/en-us/sms/pricing/us) (October 2026) · [stripe.com/pricing](https://stripe.com/pricing).

GoHighLevel: [pricing](https://www.gohighlevel.com/pricing) · [AI product pricing](https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing) · [AI Employee access](https://help.gohighlevel.com/support/solutions/articles/155000003906-ai-employee-access-rebilling-and-reselling) · [pricing guide](https://help.gohighlevel.com/support/solutions/articles/155000001156-highlevel-pricing-guide) · [LC Phone pricing](https://help.gohighlevel.com/support/solutions/articles/48001223556) (all via `.superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md` §6–7) · [webdew on SaaS mode, June 2026](https://www.webdew.com/blog/gohighlevel-saas-mode).

Market: [Ciela](https://ciela.ai/blogs/how-much-to-charge-for-ai-voice-agent) · [AgentZap](https://agentzap.ai/blog/ai-receptionist-pricing-complete-cost-guide-2025) · [callrail.com/pricing](https://www.callrail.com/pricing) · [whatconverts.com/pricing](https://www.whatconverts.com/pricing/) · [brightlocal.com/pricing](https://www.brightlocal.com/pricing/) · [Colorado Web Impressions, Apr 2026](https://coloradowebimpressions.com/answers/how-much-does-google-business-profile-management-cost) · [Nutshell, Sep 2026](https://www.nutshell.com/blog/geo-costs) · [eClincher, Jan 2026](https://eclincher.com/articles/social-media-management-pricing-rates-and-costs-for-2026) · [breezy.hr/pricing](https://breezy.hr/pricing) · [zapier.com/pricing](https://zapier.com/pricing) · [getweave.com/pricing](https://www.getweave.com/pricing/) · [SaaS Hero](https://www.saashero.net/google-ppc/digital-marketing-field-service-agencies/) · [Don't Do It Yourself](https://ddiy.co/?p=504066) · industry and tool prices in `src/lib/proposals/software-prices.json`, `docs/research/pricing/software-prices-2026.md` (checked 2026-10-08) and `docs/research/industries/*/*.md` (their §12 source lists).

Benchmarks: [SaasRise, June 2026](https://saasrise.com/blog/saas-benchmark-report-2026) · [Revenue Memo, Apr 2026](https://www.revenuememo.com/p/marketing-agency-statistics) · [Vena, Sep 2025](https://www.venasolutions.com/blog/saas-churn-rate) · [Monetizely](https://www.getmonetizely.com/faqs/what-kind-of-discount-should-we-offer-for-annual-prepayment-versus-monthly-is-the-typical-approach-to-give-2-months-free-about-16-17-off-or-do-some-companies-do-a-different-discount-for-yearly-plans).

---

## 11. Open decisions for Renan

1. **Starter stays $497 and includes AI Growth.** Recommended: yes. Call-heavy shops add AI Unlimited for $47 more.
2. **Growth $997 and Complete $2,297** (replacing $1,497 and $2,997 in the Starter kit). Recommended: yes; each is cheaper than its parts.
3. **AI Unlimited caps 5,000 replies and 1,500 receptionist minutes** instead of the spec's 10,000 and 2,000, which can cost $120 against a $97 price. Recommended: yes; review after three months of real use.
4. **Customer-facing AI tier names.** "Growth" clashes with the Growth package and "Unlimited" has a cap. Recommended: show "AI Plus" and "AI Pro" to clients [A]; keep the internal keys.
5. **Low-ticket types** (cleaning, martial arts, retail, insurance, mortgage, solo agents), where $497 is more than a quarter of the estimated gain. Recommended: sell option C single services first; allow Starter at a recorded $297 fee with self-serve setup only after 10 such clients show it pays.
6. **Healthcare** (dental, medical med spa, chiropractic and PT). Recommended: no option A until the HIPAA cell; option B only on the client's GHL with GHL's HIPAA add-on and counsel's review; otherwise content and getting found only.
7. **Annual prepay: 2 months free** on the monthly fee, setup not discounted. Recommended: yes.
8. **People cost $50 an hour, and $125 an hour for work beyond included hours** [A]. Recommended: yes.
9. **Ask clients to pay by ACH** (card fees cost about 2 points of margin). Recommended: ACH by default, card allowed.
10. **Until modules ship, sell option B or C;** option A only module by module as each goes live. Recommended: yes (proposals already hide planned modules).
11. **Standalone receptionist before ours ships:** build it in the client's GHL (option B) rather than buy a voice platform on our account. Recommended: option B.
12. **The gym reference proposal:** do not match $4,660; quote $2,346 (full overhaul) and $741 (growth foundation), leading with $741 for single gyms. Recommended: yes.
13. **First client of a new business type:** Trifecta carries the 20–40 hours of writing its overlay. Recommended: yes, building overlays in the research's rank order.
14. **Gated vendor API fees** (ServiceTitan API add-on, NexHealth, Mindbody calls, ABC's monthly fee). Recommended: the client pays its vendor directly; where only a partner can pay, the cost goes into the $197 gated-connection price, never as a usage line.
15. **Option D, the dedicated CRM per client** (approved as an option 2026-10-10, FR75): its build fee, retainer, terms and whether hosting sits on the client's accounts or is passed through. Recommended: no quote until the instance manager is specified and the research in §6 D is done; keep the default terms (we keep and license the code, the client owns and can export its data, source handover priced apart).

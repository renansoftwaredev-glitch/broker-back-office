# Software prices 2026: tools local service businesses and small law firms pay for

Purpose: feed the "Software you can stop paying for" table in Trifecta proposals.
Checked: 2026-10-08 (every row). Currency: USD, US list prices, before tax. Prices change; re-check the vendor page before putting a number in front of a prospect.

## How to read this file

Basis codes (last column of the summary table and in every tool section):

- **V** = read on the vendor's own pricing page on 2026-10-08. Pages were read by an automated fetch tool that summarises the page, so figures are as extracted; spot-check the ones you quote.
- **VS** = the vendor's page is script-rendered or blocked to automated fetch. The figure comes from a search-engine excerpt of the vendor's own domain. Medium confidence; verify on the page before quoting.
- **D** = derived from vendor figures (e.g. monthly price from the vendor's stated annual-saving percentage). The derivation is stated.
- **NP** = not published (vendor says "contact sales", "request pricing", or the price block is hidden).
- **T** = third-party figure. Used only where the vendor hides pricing, labelled with its source. Never treat as a quote.

Replace or Connect (based on the Trifecta CRM roadmap: CRM and pipelines exist; AI receptionist, texting, reviews, calendar, forms and automation are PLANNED; connects to field-service, accounting and law practice-management tools):

- **REPLACE** = Trifecta covers (or will cover) the function. Where the feature is still planned, the dependency is named, e.g. "REPLACE (when reviews ship)". Do not promise a replacement in a proposal before that feature ships.
- **CONNECT** = Trifecta integrates with the tool and the client keeps paying for it.
- **CONNECT (partial overlap)** = client keeps the tool, but one feature overlaps with a planned Trifecta feature.

Fetch problems (not bypassed): clio.com/pricing (HTTP 403), constantcontact.com/pricing (403), buildertrend.com/pricing (403), pro.houzz.com/pricing (503), pandadoc.com/pricing (429 on direct fetch), docusign.com product page (404, used ecom.docusign.com instead), rosie.ai/pricing (404, used heyrosie.com), avoca.ai/pricing (404), getworkiz.com (no DNS). Where a vendor page was blocked, only search-engine excerpts or labelled third-party figures are used, or the tool is marked not researched.

The machine copy of §1 is `src/lib/proposals/software-prices.json`; edit both together. The JSON marks doubtful rows `unverified` and computed ones `D` (a deliberate difference from the Basis column), listed in `tests/unit/proposals/catalog.test.ts`.

---

## 1. Summary table

Plan prices are per month. "annual" = billed annually (monthly equivalent); "mo-to-mo" = billed monthly.

### All-in-one CRM / marketing

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| HighLevel (GoHighLevel) | All-in-one CRM | Starter | 97 (annual 970/yr) | flat, 3 sub-accounts, unlimited users/contacts | REPLACE (CRM now; texting, reviews, calendar, forms, automation, AI when shipped) | [gohighlevel.com/pricing](https://www.gohighlevel.com/pricing) | V |
| HighLevel | All-in-one CRM | Unlimited | 297 (annual 2,970/yr) | flat, unlimited sub-accounts | REPLACE | [gohighlevel.com/pricing](https://www.gohighlevel.com/pricing) | V |
| HighLevel | All-in-one CRM | Agency Pro (SaaS mode) | 497 (annual 4,970/yr) | flat | REPLACE | [gohighlevel.com/pricing](https://www.gohighlevel.com/pricing) | V |
| HighLevel | AI add-on | AI Employee Growth / Unlimited | 50 / 97 | per sub-account (location) | REPLACE (when AI receptionist ships) | [help article](https://help.gohighlevel.com/support/solutions/articles/155000003906-ai-employee-access-rebilling-and-reselling) | V |
| HubSpot | All-in-one CRM | Customer Platform Starter | 20 list; promo "from 7" annual | per seat | REPLACE | [hubspot.com/pricing/suite](https://www.hubspot.com/pricing/suite) | V (promo ambiguous) |
| HubSpot | All-in-one CRM | Customer Platform Professional | 1,300 | flat, 6 seats; extra seats from 45 | REPLACE | [hubspot.com/pricing/suite](https://www.hubspot.com/pricing/suite) | V |
| HubSpot | CRM | Sales Hub Professional | 90 annual / 100 mo-to-mo, + 1,500 one-time onboarding | per seat | REPLACE | [hubspot.com/pricing/sales](https://www.hubspot.com/pricing/sales) | V |
| HubSpot | Marketing | Marketing Hub Professional | 800 annual, + 3,000 one-time onboarding | flat, 3 seats, 2,000 contacts | REPLACE (automation) | [hubspot.com/pricing/marketing/starter](https://www.hubspot.com/pricing/marketing/starter) | V |
| Keap | All-in-one CRM | Single plan | from 299 (annual 2,988/yr) | flat, 2 users; extra user 39 | REPLACE | [keap.com/pricing](https://keap.com/pricing) | V |
| Podium | Reviews / texting / webchat | Core, Pro, Signature | NP | per location | REPLACE (texting, reviews, calendar when shipped) | [podium.com/pricing](https://www.podium.com/pricing) | NP |
| Podium | same | Core / Pro | 399 / 599 (T) | per month, 12-month contract | same | [costbench.com](https://costbench.com/software/review-management/podium/) | T |
| Birdeye | Reviews / inbox | Custom quote | NP | per location | REPLACE (reviews, texting when shipped) | [birdeye.com/pricing](https://birdeye.com/pricing/) | NP |
| Birdeye | same | Starter / Growth / Dominate | 299 / 349 / 449 (T) | per location | same | [socialpilot.co](https://www.socialpilot.co/reviews/blogs/birdeye-pricing) | T |
| Thryv | SMB all-in-one | Starter | 99 (15% off annual) | flat, 1 user | REPLACE (partial: listings/website builder not on roadmap) | [thryv.com/pricing](https://thryv.com/pricing/) | V |
| Thryv | SMB all-in-one | Signature | 399 (15% off annual) | flat, 5 users | REPLACE (partial) | [thryv.com/pricing](https://thryv.com/pricing/) | V |

### Phones, call tracking, answering

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| RingCentral RingEX | Phone system | Core | 20 annual / 30 mo-to-mo | per user | CONNECT | [ringcentral.com](https://www.ringcentral.com/office/plansandpricing.html) | VS |
| RingCentral RingEX | Phone system | Advanced / Ultra | 25 / 35 annual; 35 / 45 mo-to-mo | per user | CONNECT | same | VS |
| RingCentral | AI add-on | AI Receptionist | from 39 | add-on | REPLACE (when AI receptionist ships) | same | V |
| Nextiva | Phone system | Core | 15 annual / 23 mo-to-mo | per user | CONNECT (partial overlap: SMS) | [nextiva.com/pricing](https://www.nextiva.com/pricing/) | V / D |
| Nextiva | Phone system | Engage | 25 annual / 50 mo-to-mo | per user | CONNECT (partial overlap) | same | V |
| Nextiva | Phone system | Scale | 75 | per user | CONNECT | same | V |
| Grasshopper | Virtual phone | True Solo / Solo Plus / Small Business | 14 / 25 / 55 (billed annually) | flat per plan | CONNECT | [grasshopper.com/pricing](https://grasshopper.com/pricing) | VS |
| Quo (OpenPhone) | Phone + texting | Starter | 15 annual / 19 mo-to-mo | per user | CONNECT (partial overlap: texting) | [quo.com/pricing](https://www.quo.com/pricing) | V |
| Quo | Phone + texting | Business | 23 annual / 33 mo-to-mo | per user | CONNECT (partial overlap) | same | V |
| Quo | Phone + texting | Scale | 35 annual / 47 mo-to-mo | per user | CONNECT (partial overlap) | same | V |
| Dialpad | Phone system | Connect Standard / Pro | 15 / 25 annual; 27 / 35 mo-to-mo | per user | CONNECT | [dialpad.com small business page](https://www.dialpad.com/products/small-business-phone-services/) | VS |
| Dialpad | AI Agent | credit pool | NP | per conversation credit | REPLACE (when AI receptionist ships) | [dialpad.com/pricing](https://www.dialpad.com/pricing/) | NP |
| CallRail | Call tracking | Lead Tracking | 50 | flat, 5 numbers, 250 min | CONNECT (call tracking not on roadmap) | [callrail.com/pricing](https://www.callrail.com/pricing) | V |
| CallRail | Call tracking | Lead Tracking Complete | 95 | flat | CONNECT | same | V |
| CallRail | Call tracking | Lead Conversion / Complete | 150 / 195 | flat | CONNECT | same | V |
| CallRail | AI | AI Voice Assistant | from 95 (needs a tracking plan from 55) | flat | REPLACE (when AI receptionist ships) | same | V |
| Ruby Receptionists | Live answering | 50 / 100 / 200 / 500 min | 250 / 395 / 720 / 1,725 | per plan | REPLACE (AI receptionist; human fallback not on roadmap) | [ruby.com/pricing](https://www.ruby.com/pricing/) | V |
| Smith.ai | Live (human-first) | Starter / Basic / Pro | 300 / 810 / 2,100 (30 / 90 / 300 calls) | per plan | REPLACE (AI receptionist; human fallback not on roadmap) | [smith.ai/pricing](https://smith.ai/pricing) | V |
| Smith.ai | AI receptionist | Free / Pro / Enterprise | 0 / 150 / 500 | per plan | REPLACE (when AI receptionist ships) | [smith.ai/ai-receptionist](https://smith.ai/ai-receptionist) | V |
| AnswerConnect | Live answering | 200 / 300 / 400 min | 350 / 395 / 575 | per plan | REPLACE (as Ruby) | [answerconnect.com/plans-direct](https://www.answerconnect.com/plans-direct) | V |

### AI receptionists

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| Goodcall | AI receptionist | Starter / Growth / Scale | 79 / 129 / 299 | per plan (100 / 500 / 2,000 unique customers) | REPLACE (when AI receptionist ships) | [goodcall.com/pricing](https://www.goodcall.com/pricing) | V |
| Rosie | AI receptionist | Professional / Scale / Growth | 49 / 149 / 299 (250 / 1,000 / 2,000 min) | per plan | REPLACE (when AI receptionist ships) | [heyrosie.com/pricing](https://www.heyrosie.com/pricing) | V |
| Sameday AI | AI receptionist (home services) | Launch / Scale | 449 / 789 (500 / 1,000 min) | per plan | REPLACE (when AI receptionist ships) | [sameday.ai/pricing](https://sameday.ai/pricing) | V |
| Avoca | AI receptionist (home services) | quote only | NP (T: roughly 1,000 to 3,500) | per-minute billing | REPLACE (when AI receptionist ships) | [avoca.ai](https://www.avoca.ai/industries-we-serve) | NP / T |
| HighLevel Voice AI | AI receptionist | usage | engine 0.045 per min + TTS + LLM; phone separate | per minute | REPLACE (when AI receptionist ships) | [help article](https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing) | V |

### Scheduling, reviews, texting

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| Calendly | Scheduling | Standard | 10 annual / 12 mo-to-mo | per seat | REPLACE (when calendar ships) | [calendly.com/pricing](https://calendly.com/pricing) | V |
| Calendly | Scheduling | Teams | 16 annual / 20 mo-to-mo | per seat | REPLACE (when calendar ships) | same | V |
| Acuity Scheduling | Scheduling | Starter | 16 annual / 20 mo-to-mo | flat, 1 calendar | REPLACE (when calendar ships) | [acuityscheduling.com/pricing](https://acuityscheduling.com/pricing) | V |
| Acuity Scheduling | Scheduling | Standard | 27 annual / 34 mo-to-mo | flat, up to 6 calendars, text reminders | REPLACE | same | V |
| Acuity Scheduling | Scheduling | Premium | 49 annual / 61 mo-to-mo | flat, up to 36 calendars | REPLACE | same | V |
| NiceJob | Reviews | Starter | 75 | flat | REPLACE (when reviews ship) | [get.nicejob.com/pricing](https://get.nicejob.com/pricing) | V |
| NiceJob | Reviews + rebooking | Pro | 125 | flat | REPLACE (reviews, automation) | same | V |
| Broadly | Reviews + AI | Standard / Pro / Premium | 399 / 699 / 999, + 350 onboarding each | flat, month-to-month | REPLACE (reviews, AI receptionist, texting) | [broadly.com/pricing](https://broadly.com/pricing/) | V |
| Broadly | AI workforce package | AI Workforce | 799 | flat, month-to-month | REPLACE | same | V |
| Signpost | Reviews + marketing | Foundation / Framework / Landmark | NP (6-month agreement) | flat | REPLACE (reviews, texting, automation) | [signpost.com/pricing](https://www.signpost.com/pricing/) | NP |

### Field service (CONNECT)

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| ServiceTitan | Field service | Starter / Essentials / The Works | NP (T: about 245 to 500) | per technician | CONNECT | [servicetitan.com/pricing](https://www.servicetitan.com/pricing) | NP / T |
| Housecall Pro | Field service | Basic | 59 annual / 79 mo-to-mo | flat, 1 user | CONNECT | [housecallpro.com/pricing](https://www.housecallpro.com/pricing/) | V |
| Housecall Pro | Field service | Essentials | 149 annual / 189 mo-to-mo | flat, 5 users | CONNECT | same | V |
| Housecall Pro | Field service | MAX | 299 annual / 329 mo-to-mo | flat, 8 users; extra 35 | CONNECT | same | V |
| Jobber | Field service | Core | 29 annual / 49 mo-to-mo | 1 user; extra user 29 | CONNECT | [getjobber.com/pricing](https://www.getjobber.com/pricing/) | V |
| Jobber | Field service | Connect | 99 annual / 139 mo-to-mo (1-user tier) | extra user 29 | CONNECT | same | V |
| Jobber | Field service | Grow | 149 annual / 199 mo-to-mo (1-user tier) | extra user 29 | CONNECT | same | V |
| Jobber | Field service | Plus | 399 annual / 499 mo-to-mo (15-user tier) | extra user 29 | CONNECT | same | V |
| FieldEdge | Field service | Select / Premier / Elite | NP (T: 100 to 200 per user) | per user | CONNECT | [fieldedge.com/pricing](https://www.fieldedge.com/pricing/) | NP / T |
| Service Fusion | Field service | Starter | 208 annual / 245 mo-to-mo | flat, unlimited users | CONNECT | [servicefusion.com/pricing](https://www.servicefusion.com/pricing) | V |
| Service Fusion | Field service | Plus | 325 annual / 382 mo-to-mo | flat, unlimited users | CONNECT | same | V |
| Service Fusion | Field service | Pro | 533 annual / 627 mo-to-mo | flat, unlimited users | CONNECT | same | V |
| Workiz | Field service | Standard / Pro / Ultimate | NP ("request pricing") | not shown | CONNECT | [workiz.com/pricing-plans](https://www.workiz.com/pricing-plans/) | NP |

### Law

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| Clio Manage | Practice management | EasyStart / Essentials / Advanced / top tier | NP-to-us (page blocked); T: 49 / 89 / 119 / 149 | per user | CONNECT | [clio.com/pricing](https://www.clio.com/pricing/) | T |
| Clio Grow | Intake CRM | standalone | T: conflicting (49 to 59 annual / 69 mo-to-mo + 399 setup) | per user | REPLACE (CRM, forms, pipelines) | [clio.com/pricing](https://www.clio.com/pricing/) | T |
| Lawmatics | Intake CRM | Essential / Premium / Enterprise | NP (T: sample Premium 267, + 1,499 onboarding; 3-user minimum) | flat quote | REPLACE (CRM, forms, automation) | [lawmatics.com/pricing](https://www.lawmatics.com/pricing/) | NP / T |
| MyCase | Practice management | Basic | 50 annual / 60 mo-to-mo | per user | CONNECT | [mycase.com/pricing](https://www.mycase.com/pricing/) | V |
| MyCase | Practice management | Pro | 100 annual / 120 mo-to-mo | per user | CONNECT (partial overlap: intake forms, texting) | same | V |
| MyCase | Practice management | Advanced | 130 annual / 150 mo-to-mo | per user | CONNECT (partial overlap) | same | V |
| PracticePanther | Practice management | Solo / Essential / Business / Business Pro | 49 / 69 / 89 / 114 annual; 59 / 79 / 99 / 124 mo-to-mo | per user | CONNECT | [practicepanther.com/pricing](https://www.practicepanther.com/pricing/) | V |
| Smokeball | Practice management | Bill / Boost / Grow / Prosper+ | NP (T: Bill 49, Boost 89 per user) | per user | CONNECT | [smokeball.com/pricing](https://www.smokeball.com/pricing) | NP / T |
| Rocket Matter | Practice management | Essentials / Pro / Premier / Elite | 59 / 95 / 115 / 145 (annual) | per user | CONNECT | [rocketmatter.com/pricing](https://www.rocketmatter.com/pricing/) | V |
| LawPay | Legal payments | Monthly | 19 + 2.99% + 0.30 per card; Amex 3.90% + 0.30; eCheck 1% | flat + per transaction | CONNECT | [lawpay.com/pricing](https://www.lawpay.com/pricing/) | V |

### Forms, e-sign, email, websites, chat

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| Jotform | Forms | Bronze / Silver / Gold | 34 / 39 / 99 annual; 39 / 49 / 129 mo-to-mo | flat (1,000 / 2,500 / 10,000 submissions) | REPLACE (when forms ship) | [jotform.com/pricing](https://www.jotform.com/pricing/) | V |
| DocuSign | E-sign | Personal / Standard / Business Pro | 11 / 30 / 45 (annual commitment) | Personal flat; others per user | CONNECT (e-sign not on roadmap) | [ecom.docusign.com](https://ecom.docusign.com/plans-and-pricing/esignature) | V |
| PandaDoc | Proposals / e-sign | Starter / Business | 19 / 49 annual; 35 / 65 mo-to-mo | per seat | CONNECT (e-sign not on roadmap) | [pandadoc.com/pricing](https://www.pandadoc.com/pricing/) | VS |
| Dropbox Sign | E-sign | Essentials / Standard | 10.05 / 17.50 annual; 15 / 25 mo-to-mo | Essentials 1 user; Standard per user | CONNECT (e-sign not on roadmap) | [sign.dropbox.com](https://sign.dropbox.com/products/dropbox-sign/pricing) | V |
| Mailchimp | Email marketing | Essentials / Standard / Premium | from 13 / 20 / 350 | flat, rises with contacts | REPLACE (when automation ships) | [mailchimp.com/pricing](https://mailchimp.com/pricing/marketing/) | V |
| Constant Contact | Email marketing | Lite / Standard / Premium | from 10.20 / 29.75 / 68 annual; 12 / 35 / 80 mo-to-mo | flat, rises with contacts | REPLACE (when automation ships) | [constantcontact.com/pricing](https://www.constantcontact.com/pricing) | VS |
| Wix | Website | Light / Core / Business / Business Elite | 17 / 29 / 39 / 159 annual; 24 / 36 / 46 / 172 mo-to-mo | flat | CONNECT (website builder not on roadmap) | [wix.com/plans](https://www.wix.com/plans) | VS |
| Squarespace | Website | Basic / Core / Plus / Advanced | 19 / 29 / 49 / 99 annual; 25 / 39 / 65 / 139 mo-to-mo | flat | CONNECT (not on roadmap) | [squarespace.com/pricing](https://www.squarespace.com/pricing) | V |
| LiveChat (Text by LiveChat) | Web chat | Essential / Growth | 19 / 79 annual; 25 / 99 mo-to-mo | per user | REPLACE (web chat via AI receptionist, if in scope) | [livechat.com/pricing](https://www.livechat.com/pricing/) | V |
| Tidio | Web chat + AI | Starter / Growth | 24.17 / from 49.17 | flat | REPLACE (web chat via AI receptionist, if in scope) | [tidio.com/pricing](https://www.tidio.com/pricing/) | V |

### Roofing, accounting, other

| Tool | Category | Plan | $/mo | Unit | Replace or connect | Source | Basis |
|---|---|---|---|---|---|---|---|
| AccuLynx | Roofing CRM | Pro / Elite | NP (T: conflicting) | per user | CONNECT | [acculynx.com/plan-options](https://acculynx.com/plan-options/) | NP / T |
| JobNimbus | Roofing CRM | Essentials / Pro / Premium / Enterprise | NP (T: base about 225 + per user) | base + per user | CONNECT | [jobnimbus.com/pricing](https://www.jobnimbus.com/pricing) | NP / T |
| Roofr | Roofing CRM + reports | Starter / Essentials / Scale | 0 / 209 / 299 annual; 0 / 249 / 349 mo-to-mo; reports 13 each (19 on Starter) | flat, unlimited users | CONNECT | [roofr.com/pricing](https://roofr.com/pricing) | V |
| CompanyCam | Job photos | Core / Crew / Scale | about 50 / 103 / 159 annual; 63 / 129 / 199 mo-to-mo | flat (1 / 3 / 3 users); extra user 29 | CONNECT | [companycam.com/pricing](https://companycam.com/pricing) | V |
| EagleView | Aerial measurement | Bid Perfect | 18 per report | per report | CONNECT | [eagleview.com/pricing](https://www.eagleview.com/pricing/) | V |
| QuickBooks Online | Accounting | Simple Start / Essentials / Plus | 38 / 85 / 140 regular (19 / 42.50 / 70 for first 3 months) | flat (1 / 3 / 5 users) | CONNECT | [quickbooks.intuit.com/pricing](https://quickbooks.intuit.com/pricing/) | V |
| Google Workspace | Email / docs | Business Starter / Standard | 7 / 14 regular per user | per user | CONNECT (untouched) | [workspace.google.com/pricing](https://workspace.google.com/pricing) | V |
| JobTread | Remodeler job management | single plan | 199 + 20 per extra internal user (16 annual) | flat + per user | CONNECT | [jobtread.com/pricing](https://www.jobtread.com/pricing) | V |

---

## 2. Typical stacks per industry

Method: one realistic small business (1 location, 3 to 5 users) and the tools it commonly pays for, using only prices in this file. Each line has a LOW and a HIGH figure, both from rows in section 1:

- LOW = cheapest published sensible option, annual billing where offered.
- HIGH = month-to-month billing or the pricier typical option (a third-party estimate is marked T).
- Choosing the tools and the user counts is an ASSUMPTION, not a survey. No source says this is what the average HVAC company buys; it is a scenario built from published prices. Label it "example stack" in proposals.
- Excluded from totals: usage (SMS, minutes, call overage), one-time fees, payment-processing percentages, ad and lead-gen spend (Google LSA, Angi), taxes, and software outside this file (e.g. Google Workspace).
- "Replaceable" is only what Trifecta replaces once the planned feature ships. Today (CRM and pipelines only), nothing in these stacks is replaceable except a CRM, and these stacks carry no separate CRM line because the field-service tool acts as the CRM.

### HVAC (assumption: 4 technicians + 1 office = 5 users; at most 1,500 email contacts)

| # | Tool | Plan | LOW | HIGH | Trifecta |
|---|---|---|---|---|---|
| 1 | Housecall Pro | Essentials (5 users) | 149 | 189 | CONNECT |
| 2 | Quo | Business x 3 users | 69 | 99 | CONNECT (partial overlap) |
| 3 | CallRail | Lead Tracking | 50 | 50 | CONNECT |
| 4 | NiceJob Pro (LOW) / Podium Core (HIGH, T) | reviews | 125 | 399 | REPLACE (when reviews ship) |
| 5 | Goodcall Growth (LOW) / Sameday AI Launch (HIGH) | AI receptionist | 129 | 449 | REPLACE (when AI receptionist ships) |
| 6 | Mailchimp Standard (LOW) / Constant Contact Standard (HIGH), "from" tier | email | 20 | 35 | REPLACE (when automation ships) |
| 7 | Wix Business | website | 39 | 46 | not replaced |
| 8 | QuickBooks Online Essentials (LOW) / Plus (HIGH), regular price | accounting | 85 | 140 | CONNECT |
| | **Total** | | **666** | **1,407** | |
| | Replaceable subtotal (lines 4 to 6) | | 274 | 883 | |

### Plumbing (assumption: 3 technicians + 1 office = 4 users; at most 1,500 email contacts)

| # | Tool | Plan | LOW | HIGH | Trifecta |
|---|---|---|---|---|---|
| 1 | Jobber Grow, 1-user tier + 3 extra users at 29 | field service | 236 | 286 | CONNECT |
| 2 | Quo | Starter x 3 users | 45 | 57 | CONNECT (partial overlap) |
| 3 | CallRail | Lead Tracking | 50 | 50 | CONNECT |
| 4 | NiceJob Starter (LOW) / Podium Core (HIGH, T) | reviews | 75 | 399 | REPLACE (when reviews ship) |
| 5 | Rosie Professional (LOW) / Smith.ai Starter human-first (HIGH) | answering | 49 | 300 | REPLACE (when AI receptionist ships) |
| 6 | Mailchimp Essentials (LOW) / Standard (HIGH), "from" tier | email | 13 | 20 | REPLACE (when automation ships) |
| 7 | Squarespace Core | website | 29 | 39 | not replaced |
| 8 | QuickBooks Online Simple Start (LOW) / Essentials (HIGH), regular price | accounting | 38 | 85 | CONNECT |
| | **Total** | | **535** | **1,236** | |
| | Replaceable subtotal (lines 4 to 6) | | 137 | 719 | |

Jobber caveat: the page showed the 1-user price of Grow and a per-extra-user price of 29. Tiers for 5, 10 and 15 users exist and their prices were not extracted, so line 1 may be off.

### Roofing (assumption: 4 users; 15 aerial measurement reports per month)

| # | Tool | Plan | LOW | HIGH | Trifecta |
|---|---|---|---|---|---|
| 1 | Roofr Scale | roofing CRM (unlimited users) | 299 | 349 | CONNECT |
| 2 | Measurement reports x 15: Roofr at 13 (LOW) / EagleView Bid Perfect at 18 (HIGH) | reports | 195 | 270 | CONNECT |
| 3 | CompanyCam Crew (3 users) | job photos | 103 | 129 | CONNECT |
| 4 | Quo | Business x 3 users | 69 | 99 | CONNECT (partial overlap) |
| 5 | NiceJob Pro (LOW) / Podium Core (HIGH, T) | reviews | 125 | 399 | REPLACE (when reviews ship) |
| 6 | Goodcall Growth (LOW) / Sameday AI Launch (HIGH) | AI receptionist | 129 | 449 | REPLACE (when AI receptionist ships) |
| 7 | Mailchimp Standard (LOW) / Constant Contact Standard (HIGH), "from" tier | email | 20 | 35 | REPLACE (when automation ships) |
| 8 | Wix Business | website | 39 | 46 | not replaced |
| | **Total** | | **979** | **1,776** | |
| | Replaceable subtotal (lines 5 to 7) | | 274 | 883 | |

Roofing caveats: AccuLynx and JobNimbus (the two most-named roofing CRMs) do not publish prices, so the stack uses Roofr, which does. CompanyCam LOW uses the annual "about 103" figure shown on its page.

### Law firm (assumption: 3 users; at most 1,500 email contacts)

| # | Tool | Plan | LOW | HIGH | Trifecta |
|---|---|---|---|---|---|
| 1 | MyCase Pro x 3 users | practice management | 300 | 360 | CONNECT (partial overlap: intake forms, texting) |
| 2 | Lawmatics Premium sample (T) | intake CRM | 267 | 267 | REPLACE (CRM, forms, automation) |
| 3 | LawPay monthly fee (excludes 2.99% + 0.30 per card) | payments | 19 | 19 | CONNECT |
| 4 | Smith.ai AI Pro (LOW) / Ruby Basic 100 min (HIGH) | answering | 150 | 395 | REPLACE (when AI receptionist ships; human fallback not on roadmap) |
| 5 | RingCentral RingEX Core x 3 users | phone | 60 | 90 | CONNECT |
| 6 | Calendly Standard x 3 seats | scheduling | 30 | 36 | REPLACE (when calendar ships) |
| 7 | Mailchimp Essentials (LOW) / Standard (HIGH), "from" tier | email | 13 | 20 | REPLACE (when automation ships) |
| 8 | Squarespace Core | website | 29 | 39 | not replaced |
| | **Total** | | **868** | **1,226** | |
| | Replaceable subtotal (lines 2, 4, 6, 7) | | 460 | 718 | |

Law caveats: Lawmatics is not published; the 267 figure is a third-party report of a sample from Lawmatics' calculator (3-user minimum, plus a 1,499 one-time onboarding fee that is excluded). Clio, the most common practice-management tool, is not used as the line-1 example because its page blocked automated fetch and only third-party prices exist. Line 1 already includes intake forms and texting, so lines 1 and 2 overlap in practice.

---

## 3. One section per tool

Every section: checked 2026-10-08. "Pub" = published or not.

### 3.1 All-in-one CRM / marketing

#### HighLevel (GoHighLevel)
- URL: https://www.gohighlevel.com/pricing. Pub: yes for agency plans; Enterprise contact sales.
- Plans: Starter 97/mo (970/yr), 3 sub-accounts, unlimited contacts and users. Unlimited 297/mo (2,970/yr), unlimited sub-accounts, rebill phone and email with no markup, basic API. Agency Pro 497/mo (4,970/yr), adds SaaS Mode, automated sub-account creation, rebill with markup, advanced API. Enterprise: custom.
- Add-ons: AI Employee Growth 50/mo per sub-account; AI Employee Unlimited 97/mo per sub-account; Branded Client Portal App 49/mo per sub-account; Dedicated Email IPs 59/mo per IP; HIPAA 297/mo; Premium Support 500/mo; White Label Mobile App 497/mo; WhatsApp 10/mo per sub-account; SEO (Search Atlas) 79/mo per sub-account; WordPress hosting from 10/mo per site.
- Usage billed separately: LC Phone local number 1.15/mo, toll-free 2.15/mo; SMS 0.00747 per segment; MMS out 0.0220; inbound call 0.01165/min, outbound 0.0166/min; A2P 10DLC registration 22.50 one-time (sole proprietor) or 64.00 one-time (high volume) plus 1.50 to 10.50 monthly (https://help.gohighlevel.com/support/solutions/articles/48001223556-lc-phone-pricing-structure). Voice AI: voice engine 0.045/min plus TTS (OpenAI 0.015/min; ElevenLabs V3 0.170/min) plus LLM tokens (https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing). AI Employee Growth includes 1,000 Conversation AI responses and 100 Voice AI minutes per month; Unlimited has unlimited Conversation AI and fair-use Voice AI; phone charges stay separate; rebilling AI needs the 497 plan (https://help.gohighlevel.com/support/solutions/articles/155000003906-ai-employee-access-rebilling-and-reselling).
- SaaS-mode price to end clients: HighLevel does not publish one; the agency sets it. HighLevel's own guide lists example agency price points: all-in-one 97 to 497+; standalone Email Starter 29, Funnel Builder 49, Calendar Solo 19 (https://www.gohighlevel.com/post/looking-to-sell-highlevel-to-compete-with-single-feature-saas). The SaaS Configurator (standalone offers) needs the 497 plan. No individual agency's published client price was verified for this file.
- Trifecta: REPLACE. Benchmark competitor for a CRM-replacement pitch.

#### HubSpot
- URLs: https://www.hubspot.com/pricing/suite (Customer Platform), https://www.hubspot.com/pricing/sales, https://www.hubspot.com/pricing/marketing/starter. Pub: yes through Professional; Enterprise has fixed prices on the page too.
- Free CRM: 0, up to 2 users.
- Customer Platform: Starter shows "from 7/mo/seat" on the page with 20/mo/seat struck through as the regular price; a search excerpt of hubspot.com adds a 10/seat month-to-month promo (VS). Professional 1,300/mo including 6 seats, extra core seats from 45/mo (the page also shows 1,450/mo, probably the monthly-billing price; ambiguous). Enterprise 4,700/mo including 8 seats, extra seats from 75.
- Sales Hub: Starter 20/seat regular; Professional 100/seat mo-to-mo or 90/seat annual, one-time onboarding 1,500; Enterprise 150/seat annual, onboarding 3,500.
- Marketing Hub: Starter 20/seat regular ("from 7"); Professional 800/mo billed annually with 3 core seats and 2,000 marketing contacts, extra seats 45, onboarding 3,000 one-time; Enterprise 3,600/mo with 5 seats, onboarding 7,000.
- Credits included: 500 Starter, 3,000 to 5,000 Professional, 5,000 to 10,000 Enterprise.
- Caveat: the fetch tool returned inconsistent Starter figures (7 versus 20 labelled both ways). Use "from 20 per seat per month list price, with a first-year promotion on the page".
- Trifecta: REPLACE.

#### Keap
- URL: https://keap.com/pricing. Pub: starting price yes; contact count pricing by calculator; implementation not published.
- One plan: from 299/mo billed annually (2,988/yr), 2 users included; extra user 39/mo. Price rises with contact count (calculator on the page).
- Text marketing: tier 1 included (500 messages, 100 voice minutes); tiers 2 to 6 cost 24 to 279/mo (1,000 to 25,000 messages); overage 0.015 per text and 0.01 per voice minute.
- Implementation services required, packages listed, price not public.
- Trifecta: REPLACE.

#### Podium
- URL: https://www.podium.com/pricing. Pub: NOT PUBLISHED ("talk to our sales team"). AI Employee is an add-on.
- Third-party only: Core 399/mo (up to 2 locations, 1 to 4 users), Pro 599/mo (up to 5 locations), Signature custom; 12-month contracts; extra locations 50/mo (costbench.com, socialpilot.co, pabau.com blog; https://costbench.com/software/review-management/podium/).
- Trifecta: REPLACE (when texting, reviews and webchat ship). Podium also bundles payments, which Trifecta does not plan.

#### Birdeye
- URL: https://birdeye.com/pricing/. Pub: NOT PUBLISHED (form asks locations and phone; custom quote).
- Third-party only: Starter 299/mo (1 location, unlimited users), Growth 349, Dominate 449 per location; implementation can add about 31% (socialpilot.co, spendbase, costbench; https://www.socialpilot.co/reviews/blogs/birdeye-pricing).
- Trifecta: REPLACE (reviews, texting, inbox).

#### Thryv
- URL: https://thryv.com/pricing/. Pub: Starter and Signature yes; Custom contact sales.
- Starter 99/mo (15% off annual): AI website builder, listings to 60+ directories, AI review management, trackable numbers, 1 user. Signature 399/mo (15% off annual): adds social, SEO site, advanced listings, 5 users.
- Trifecta: REPLACE (CRM, reviews). Listings and website builder are not on the roadmap.

### 3.2 Phones, call tracking, answering

#### RingCentral (RingEX)
- URL: https://www.ringcentral.com/office/plansandpricing.html. Pub: yes, but the price table is script-rendered (VS).
- Core 30/user mo-to-mo, 20/user annual; Advanced 35 / 25; Ultra 45 / 35 (search excerpt of ringcentral.com; "save up to 33% annually"). Another RingCentral page (shared/content/plans-and-pricing.html) shows legacy plan names Essentials, Standard, Premium, Ultimate with no figures extracted.
- Add-ons on the page: AI Receptionist from 39; Conversational Intelligence from 60; Call Queues Booster 35; Business SMS Booster 25. SMS not available during the 14-day trial.
- Trifecta: CONNECT. AI Receptionist add-on: REPLACE (when AI receptionist ships).

#### Nextiva
- URL: https://www.nextiva.com/pricing/. Pub: Core, Engage, Scale published; Enterprise Professional/Premium contact sales.
- Core 15/user (annual; 23 mo-to-mo, "save 35%"); Engage 25/user (annual; 50 mo-to-mo, "save 50%"); Scale 75/user. Core includes voice, business SMS, video; Engage adds toll-free number with minutes, chat and chatbot. XBert AI Receptionist is an add-on, price not shown (its product page returned 404).
- Trifecta: CONNECT (partial overlap: SMS, chatbot).

#### Grasshopper
- URL: https://grasshopper.com/pricing. Pub: yes (VS: prices from the page's structured data; included features from a search excerpt of grasshopper.com).
- True Solo 14/mo (1 number, 1 extension, 1 user); Solo Plus 25/mo (1 number, 3 extensions); Small Business 55/mo (4 numbers, unlimited extensions); billed annually ("pricing starting at 14/month, billed annually", annual saves over 20%). Mo-to-mo prices not extracted. 7-day free trial.
- Trifecta: CONNECT.

#### Quo (formerly OpenPhone)
- URL: https://www.quo.com/pricing. Pub: yes.
- Starter 15/user annual (19 mo-to-mo); Business 23 (33); Scale 35 (47). All plans: one number per user, calling and messaging to US and Canada, voicemail transcripts, Sona AI agent, 1,000 automation credits. Starter up to 10 shared users.
- Add-ons and fees: extra number 5/mo; carrier registration 19.50 one-time; monthly messaging compliance fee 1.50 to 3; Sona credit tiers 0 to 199/mo (overage 1.00 to 0.45 per call); automated SMS 0.01 per message.
- Trifecta: CONNECT (partial overlap: texting; Sona AI overlaps AI receptionist).

#### Dialpad
- URL: https://www.dialpad.com/pricing/ and https://www.dialpad.com/products/small-business-phone-services/. Pub: small-business page says "starts at 15 a month per user"; the main page lists AI Agent with credit-based pricing and no figures.
- Search excerpt of dialpad.com: Connect Standard 15/user and Pro 25/user annual; 27 and 35 mo-to-mo; Enterprise contact sales (VS, unverified on page).
- AI Agent: pool of credits, charged per resolved conversation; no figures.
- Trifecta: CONNECT. AI Agent: REPLACE (when AI receptionist ships).

#### CallRail
- URL: https://www.callrail.com/pricing. Pub: yes.
- Lead Tracking 50; Lead Tracking Complete 95; Lead Conversion 150; Lead Conversion Complete 195; yearly billing up to 10% off. Each includes 5 local numbers, 250 local minutes, 25 SMS; Complete adds 1,000 form submissions; Lead Conversion adds 10,000 transcription and 2,500 analysis minutes.
- Overage: local number 3 each; local minutes 0.05; toll-free number 5; toll-free minutes 0.08; SMS 0.03; form submissions 0.02; transcription 0.025 to 0.04 per minute.
- AI Voice Assistant: from 95/mo, needs a Lead Tracking plan (55+).
- Trifecta: CONNECT (call tracking is not on the roadmap). AI Voice Assistant: REPLACE (when AI receptionist ships).

#### Ruby Receptionists
- URL: https://www.ruby.com/pricing/. Pub: yes up to 500 minutes; larger plans contact sales; overage rate not published on the page.
- Receptionist: Starter 50 min 250; Basic 100 min 395; Standard 200 min 720; Professional 500 min 1,725. Chat: 10 chats 143; 30 chats 335; 50 chats 520. Bundles: +115 / +268 / +416 for 10 / 30 / 50 chats. No activation or setup fees stated.
- Trifecta: REPLACE (AI receptionist, when shipped). Caveat: Ruby is humans; a live-person fallback is not on the roadmap.

#### Smith.ai
- URLs: https://smith.ai/pricing (human-first), https://smith.ai/ai-receptionist (AI). Pub: yes up to Pro; Enterprise contact.
- Human-first: Starter 300 (30 calls, overage 11.50 per call); Basic 810 (90 calls, 10.50); Pro 2,100 (300 calls, 8.50). No setup fee. 10% off for a 12-month term. 30-day money-back. Per-call add-ons include appointment booking 1.50, conflict checks 0.50, call recording and transcription 0.25, complex routing 1.50, payments 1.00; per month add-ons: business caller ID 10, extra transfer destinations 15, inbound tracking numbers 5.
- AI Receptionist page: Free 0 (25 calls, 3.00 per extra call); Pro 150 (about 2.00 per call); Enterprise 500 (about 1.67 per call); live-agent escalation is a per-call add-on.
- Trifecta: REPLACE (when AI receptionist ships; human fallback not on roadmap).

#### AnswerConnect
- URL: https://www.answerconnect.com/plans-direct. Pub: yes, full rate card.
- Entry 200 min 350 (49.99 setup, 2.50 per extra min); Growth 300 min 395 (no setup, 1.85); Standard 400 min 575 (49.99 setup, 1.85); 550 min 795; 750 min 1,050; 950 min 1,325; 1,200 min 1,625; 1,500 min 2,025; 2,500 min 3,375; larger plans to 100,000 min at 132,950.
- Trifecta: REPLACE (as Ruby).

### 3.3 AI receptionists

#### Goodcall
- URL: https://www.goodcall.com/pricing. Pub: yes.
- Starter 79 (100 unique customers, about 150 calls, then 0.79 each); Growth 129 (500 customers, about 750 calls, then 0.26); Scale 299 (2,000 customers, about 3,000 calls, then 0.15); Enterprise contact sales. No per-minute charge. Includes a local number; call forwarding available. Annual price not shown.
- Trifecta: REPLACE (when AI receptionist ships).

#### Rosie
- URL: https://www.heyrosie.com/pricing (page dated 2026-09-21). Pub: yes.
- Professional 49 (250 min); Scale 149 (1,000 min); Growth 299 (2,000 min). Annual billing gives 2 months free. Add-on: Website Texting 50/mo (25 conversations, 1.00 each extra). 7-day trial. Minute overage not stated.
- Trifecta: REPLACE (when AI receptionist ships).

#### Sameday AI
- URL: https://sameday.ai/pricing. Pub: yes for Launch and Scale.
- Launch 449 (500 min, unlimited users, 3 locations); Scale 789 (1,000 min, unlimited locations, voice cloning); Enterprise contact. Serves HVAC, plumbing, roofing, solar, electrician, pest control, garage door, locksmith and others.
- Trifecta: REPLACE (when AI receptionist ships).

#### Avoca
- URL: https://www.avoca.ai/industries-we-serve (no pricing page found; avoca.ai/pricing returned 404). Pub: NOT PUBLISHED.
- Third-party only: quote-based, per-minute billing, estimates 1,000 to 3,500/mo depending on call volume and CSR count (getmacha.com, fieldcamp.ai, contractortoolstack.com; https://www.getmacha.com/blog/avoca-ai-complete-guide). Built for mid-market operators using ServiceTitan or Housecall Pro.
- Trifecta: REPLACE (when AI receptionist ships).

#### HighLevel Voice AI
- See 3.1 HighLevel. Voice engine 0.045/min plus TTS plus LLM tokens plus phone charges; AI Employee Growth 50 or Unlimited 97 per sub-account.

### 3.4 Scheduling

#### Calendly
- URL: https://calendly.com/pricing. Pub: yes.
- Free; Standard 10/seat annual, 12 mo-to-mo; Teams 16 annual, 20 mo-to-mo (both USD figures in the page data); Enterprise from 15,000/yr, 50-seat minimum. Free allows 1 event type. Notetaker and Callie AI are add-ons.
- Trifecta: REPLACE (when calendar ships).

#### Acuity Scheduling
- URL: https://acuityscheduling.com/pricing. Pub: yes.
- Starter 16 annual / 20 mo-to-mo (1 calendar, email reminders); Standard 27 / 34 (up to 6 calendars, text reminders, waitlist, packages); Premium 49 / 61 (up to 36 calendars, AI Booking Assistant, HIPAA BAA). 7-day trial.
- Trifecta: REPLACE (when calendar ships).

### 3.5 Reviews and texting

(Podium and Birdeye: see 3.1.)

#### NiceJob
- URL: https://get.nicejob.com/pricing (nicejob.com/pricing redirects there). Pub: yes.
- Starter 75/mo (review requests by SMS and email, social proof widgets, social sharing, leaderboard, microsite); Pro 125/mo (adds repeats, referrals, email broadcasts, AI review replies, gifts, NPS, competitive intel). No contracts. Add-ons: Sites 99/mo plus 199 setup; extra website pages 145 one-time plus 15/mo each; AI Leads coming soon.
- Trifecta: REPLACE (when reviews ship; Pro features also need automation).

#### Broadly
- URL: https://broadly.com/pricing/. Pub: yes; multi-location contact sales.
- Standard 399 + 350 onboarding; Pro 699 + 350; Premium 999 + 350 (includes AI phone receptionist, 300 min); AI Workforce package 799. Month-to-month.
- Trifecta: REPLACE (reviews, AI receptionist, texting, when shipped).

#### Signpost
- URL: https://www.signpost.com/pricing/. Pub: NOT PUBLISHED. Foundation, Framework, Landmark, Custom; 6-month agreement; no setup fees.
- Trifecta: REPLACE (reviews, texting, automation, when shipped).

### 3.6 Field service (Trifecta connects)

#### ServiceTitan
- URL: https://www.servicetitan.com/pricing. Pub: NOT PUBLISHED. Starter, Essentials, The Works; per technician; "Request Pricing".
- Third-party only: about 245 to 500 per technician per month, onboarding 5,000 to 50,000+ (getonecrew.com, projul.com, schedulingkit.com, costbench.com; https://www.getonecrew.com/post/servicetitan-pricing).
- Trifecta: CONNECT.

#### Housecall Pro
- URL: https://www.housecallpro.com/pricing/. Pub: yes.
- Basic 59 annual / 79 mo-to-mo (1 user); Essentials 149 / 189 (5 users); MAX 299 / 329 (8 users; extra user 35/mo).
- Add-ons listed (prices not extracted): CSR AI, Sales Proposal Tool, Pipeline, Payroll, Accounting, Voice Solutions, Campaigns, Vehicle GPS, Tap to Pay, Websites.
- Trifecta: CONNECT (partial overlap: CSR AI, Campaigns).

#### Jobber
- URL: https://www.getjobber.com/pricing/. Pub: yes.
- Core 29 annual / 49 mo-to-mo (1 user); Connect 99 / 139; Grow 149 / 199 (both shown for the 1-user tier; 5, 10 and 15-user tiers cost more and were not extracted); Plus 399 / 499 (15 users). Extra user 29/mo. A "1-year commitment, monthly" price also exists (e.g. Core 39, Connect 119, Grow 169, Plus 439).
- Add-ons: Marketing Suite 99/mo; AI Receptionist 29/mo; Pipeline 49/mo.
- Trifecta: CONNECT (partial overlap: AI Receptionist, Marketing Suite).

#### FieldEdge
- URL: https://www.fieldedge.com/pricing/. Pub: NOT PUBLISHED. Select, Premier, Elite; quote by number of technicians and add-ons.
- Third-party only: about 100 to 200 per user per month, setup from about 500 (connecteam.com review, saasworthy.com, fieldproxy.ai; estimates conflict).
- Trifecta: CONNECT.

#### Service Fusion
- URL: https://www.servicefusion.com/pricing. Pub: yes.
- Starter 208 annual / 245 mo-to-mo; Plus 325 / 382; Pro 533 / 627; unlimited users; month-to-month available. Add-ons: ServiceCall.ai, GPS fleet tracking. Annual billing is 15% off.
- Trifecta: CONNECT.

#### Workiz
- URL: https://www.workiz.com/pricing-plans/. Pub: NOT PUBLISHED ("Request pricing"); annual billing saves "$400+" per its FAQ. Standard, Pro (AI tools, Genius Leads, Genius Scheduling), Ultimate. Add-ons sold separately: Genius Phone, Genius Answering, Genius Marketing.
- Trifecta: CONNECT (partial overlap: Genius Answering).

### 3.7 Law

#### Clio Manage and Clio Grow
- URL: https://www.clio.com/pricing/. The page returned HTTP 403 to automated fetch; not bypassed. No vendor-page figures read.
- Third-party only (costbench.com, toolradar.com, checkthat.ai): Clio Manage per user per month EasyStart 49, Essentials 89, Advanced 119, top tier 149 (named "Complete" in some sources, "Expand" in one search excerpt); annual billing saves 16 to 22%; only EasyStart is said to be published openly. Clio Grow, third-party and conflicting: from 49 per user; as a standalone add-on 59 annual / 69 mo-to-mo per user plus 399 setup; bundle with Manage 115 per user (G2, fitgap, lawnext listings).
- Trifecta: Manage CONNECT; Grow REPLACE (CRM, forms, pipelines).

#### Lawmatics
- URL: https://www.lawmatics.com/pricing/. Pub: NOT PUBLISHED. Essential (3-user minimum; 500 contacts per vendor page), Premium (3-user minimum; 10,000 contacts; automation, email marketing), Enterprise (5-user minimum). Add-ons: Merlin Qualify, Time and Billing, Merlin Engage, Merlin Copilot.
- Third-party only: one review site reports a sample Premium price of 267/mo (3,204/yr) plus 1,499 one-time onboarding, said to come from Lawmatics' pricing calculator (layer3labs.io; https://www.layer3labs.io/guides/lawmatics-pricing). Other third-party pages differ on the Essential contact limit (2,500 versus 500).
- Trifecta: REPLACE (CRM, intake forms, automation, calendar, when shipped).

#### MyCase
- URL: https://www.mycase.com/pricing/. Pub: yes.
- Basic 60 mo-to-mo / 50 annual per user; Pro 120 / 100; Advanced 150 / 130. Pro adds e-signature, document generation, workflows, intake forms, 2-way texting; Advanced adds more AI and API access. Add-on: MyCase Accounting 39/user/mo. LawPay payments: no monthly fee. 10-day trial.
- Trifecta: CONNECT (partial overlap: intake forms, texting on Pro).

#### PracticePanther
- URL: https://www.practicepanther.com/pricing/. Pub: yes.
- Solo 59 mo-to-mo / 49 annual per user; Essential 79 / 69; Business 99 / 89 (2-way texting, intake forms, e-signature); Business Pro 124 / 114 (adds trust and operating accounting).
- Trifecta: CONNECT.

#### Smokeball
- URL: https://www.smokeball.com/pricing. Pub: NOT PUBLISHED (quote depends on users, plan, term). Plans: Bill, Boost, Grow, Prosper+. Archie AI add-on.
- Third-party only: Bill 49 and Boost 89 per user per month (costbench.com; https://costbench.com/software/legal-practice-management/smokeball-lpm/). Grow and Prosper+ custom.
- Trifecta: CONNECT.

#### Rocket Matter
- URL: https://www.rocketmatter.com/pricing/. Pub: yes (annual only).
- Essentials 59, Pro 95, Premier 115, Elite 145 per user per month, billed annually; mo-to-mo not published. CRM add-on: Core 39 per user per month, or Enterprise 147/mo for up to 3 users; 399 one-time onboarding. Website hosting 149/mo plus 599 setup.
- Trifecta: CONNECT.

#### LawPay
- URL: https://www.lawpay.com/pricing/. Pub: yes.
- 19/mo, no contract. Cards 2.99% + 0.30; American Express 3.90% + 0.30; eCheck 1%; Pay Later 5.95%; pass-through card-brand fees about 7.99/mo; foreign cards add 1.75%. Custom pricing available.
- Trifecta: CONNECT.

### 3.8 Forms and e-sign

#### Jotform
- URL: https://www.jotform.com/pricing/. Pub: yes.
- Starter 0 (100 submissions, 5 forms); Bronze 39 mo-to-mo / 34 annual (1,000 submissions, 25 forms); Silver 49 / 39 (2,500, 50); Gold 129 / 99 (10,000, 100 forms, HIPAA); Enterprise custom.
- Trifecta: REPLACE (when forms ship).

#### DocuSign
- URL: https://ecom.docusign.com/plans-and-pricing/esignature (docusign.com page 404). Pub: yes.
- Personal 11/mo (132/yr, 5 envelopes/mo, 1 user); Standard 30/user/mo (360/yr); Business Pro 45/user/mo (540/yr). Annual plans: 100 envelopes per user per year; monthly plans: 10 per user per month. Standard and Business Pro up to 50 users.
- Trifecta: CONNECT (e-sign not on roadmap).

#### PandaDoc
- URL: https://www.pandadoc.com/pricing/ (direct fetch returned HTTP 429). Pub: yes (VS).
- Search excerpt of pandadoc.com: Starter 19/seat annual, 35 mo-to-mo; Business 49/seat annual, 65 mo-to-mo. Free eSign and Enterprise tiers exist, not extracted.
- Trifecta: CONNECT.

#### Dropbox Sign
- URL: https://sign.dropbox.com/products/dropbox-sign/pricing. Pub: yes.
- Essentials 15/mo (10.05 annual), 1 user; Standard 25/user/mo (17.50 annual), 2+ users, 15 templates; Premium custom. Unlimited signature requests on all plans.
- Trifecta: CONNECT.

### 3.9 Email marketing

#### Mailchimp
- URL: https://mailchimp.com/pricing/marketing/. Pub: yes; price depends on contact count (20+ tiers).
- Free 0 (250 contacts, 500 sends); Essentials from 13/mo (501 to 1,500 contacts, 3 seats); Standard from 20/mo (5 seats); Premium from 350/mo (unlimited seats, phone support).
- Trifecta: REPLACE (when automation ships and email campaigns are in scope; confirm).

#### Constant Contact
- URL: https://www.constantcontact.com/pricing (HTTP 403 to direct fetch). Pub: yes (VS).
- Search excerpt of constantcontact.com: Lite from 12/mo (10.20 annual); Standard from 35 (29.75 annual); Premium from 80 (68 annual); price rises with contact count. SMS add-on from 10/mo for 500 messages on Lite and Standard; Premium includes 500 SMS.
- Trifecta: REPLACE (when automation ships; confirm email is in scope).

### 3.10 Websites and chat

#### Wix
- URL: https://www.wix.com/plans. Pub: yes (VS). The direct fetch returned GST-inclusive regional prices (17.77, 29.77, 39.77, 159.77), so US figures come from a search excerpt of wix.com.
- USD annual-billed monthly equivalents: Light 17, Core 29, Business 39, Business Elite 159; mo-to-mo 24, 36, 46, 172.
- Trifecta: CONNECT (website builder not on roadmap).

#### Squarespace
- URL: https://www.squarespace.com/pricing. Pub: yes.
- Basic 19 annual / 25 mo-to-mo; Core 29 / 39; Plus 49 / 65; Advanced 99 / 139. Card fees 2.9% + 0.30 on Basic and Core, 2.7% on Plus, 2.5% on Advanced; online-store fee 2% on Basic.
- Trifecta: CONNECT (not on roadmap).

#### LiveChat (Text by LiveChat)
- URL: https://www.livechat.com/pricing/. Pub: yes for Essential and Growth.
- Essential 19/user annual, 25 mo-to-mo (1 AI agent, 10 AI resolutions/mo); Growth 79 / 99 (10 AI agents, 200 resolutions); Enterprise custom.
- Trifecta: REPLACE (web chat, if the AI receptionist covers web chat; confirm).

#### Tidio
- URL: https://www.tidio.com/pricing/. Pub: yes through Growth.
- Free (50 conversations); Starter 24.17/mo mo-to-mo (290/yr; 100 conversations); Growth from 49.17; Plus from 300/mo plus usage; Premium contact. Lyro AI agent from 32.50/mo for 50 conversations; Flows from 24.17/mo.
- Trifecta: REPLACE (web chat and AI answers, if in scope; confirm).

### 3.11 Roofing

#### AccuLynx
- URL: https://acculynx.com/plan-options/ (pricing page also https://acculynx.com/pricing/). Pub: NOT PUBLISHED. Pro and Elite plans; monthly subscription, no long-term contract.
- Third-party only and conflicting (projul.com, hookagency.com, capterra.com): Essential about 250/mo base; Pro 55 to 75 per user; Elite 75 to 120 per user. Do not quote.
- Trifecta: CONNECT.

#### JobNimbus
- URL: https://www.jobnimbus.com/pricing. Pub: NOT PUBLISHED. Essentials (up to 3 users), Pro (10), Premium (19), Enterprise (20+); pricing request form; no required setup or onboarding fee.
- Third-party only (projul.com, capterra.com; older plan names Growing and Established): base 225 or 550/mo plus per user (admin 75, sales 55, field 30); texting extra.
- Trifecta: CONNECT.

#### Roofr
- URL: https://roofr.com/pricing. Pub: yes.
- Starter 0 (unlimited users, 19 per measurement report); Measure+ (13 per report; the fetch returned both 109 and 169, ambiguous); Essentials 249 mo-to-mo / 209 annual (unlimited proposals and invoices, payments); Scale 349 / 299 (7 job boards, automation, profit tracking). Unlimited users on all plans. Reports 13 each on paid plans; faster delivery adds 5 to 30.
- Add-ons: Instant Estimator 125/mo (149 shown for annual; ambiguous); Roofr Sites 99 (85 annual); AI Receptionist 99 (85 annual).
- Trifecta: CONNECT (partial overlap: AI Receptionist add-on).

#### CompanyCam
- URL: https://companycam.com/pricing. Pub: yes through Scale; Enterprise custom (50+ users).
- Core 63 mo-to-mo, about 50 annual (1 user); Crew 129, about 103 (3 users); Scale 199, about 159 (3 users). Extra user 29. Marketing Suite add-on 79 to 99/mo.
- Trifecta: CONNECT.

#### EagleView
- URL: https://www.eagleview.com/pricing/. Pub: per report yes for standard reports; Silver, Gold and Platinum volume plans, QuickMeasure and Premium/Extended Coverage reports contact sales.
- Bid Perfect 18; Full House 91 to 105; Walls, Windows and Doors 67.50 to 78; Walls 40; Gutter 13.75; commercial variants higher.
- Trifecta: CONNECT.

### 3.12 Accounting and other (CONNECT)

#### QuickBooks Online
- URL: https://quickbooks.intuit.com/pricing/. Pub: yes.
- Simple Start 38 regular (19 for the first 3 months); Essentials 85 (42.50); Plus 140 (70); Advanced 340 (170). Users 1 / 3 / 5 / 25.
- Trifecta: CONNECT.

#### Google Workspace
- URL: https://workspace.google.com/pricing. Pub: yes.
- Business Starter 7.00 regular per user (5.60 introductory annual); Standard 14.00 (9.80); Plus 22.00 (15.40). Introductory rates apply to the first 20 users for 12 months.
- Trifecta: CONNECT (not affected).

#### JobTread (remodelers)
- URL: https://www.jobtread.com/pricing. Pub: yes.
- 199/mo including 1 internal user; extra internal users 20/mo (16 annual) for users 2 to 10, lower tiers beyond; annual saves 20%; no setup fees; vendor, sub and customer portal users free.
- Trifecta: CONNECT.

#### Not researched or not available (next-industry tools)
- Albiware (restoration): pricing page is password-protected; NP.
- FieldRoutes (pest control): Growth and Corporate packages, priced per active customer, "Request Pricing"; NP.
- Buildertrend (remodelers): page returned HTTP 403; not researched.
- Houzz Pro (remodelers): page returned HTTP 503; not researched.
- Not looked at: PestPac, Briostack, Xactimate, DryDox, Encircle, Hover, Weave, Filevine, CosmoLex.

---

## 4. Sources

All pages fetched or searched 2026-10-08. Vendor pages:

- HighLevel: https://www.gohighlevel.com/pricing ; https://help.gohighlevel.com/support/solutions/articles/155000006652-ai-product-pricing ; https://help.gohighlevel.com/support/solutions/articles/155000003906-ai-employee-access-rebilling-and-reselling ; https://help.gohighlevel.com/support/solutions/articles/48001223556-lc-phone-pricing-structure ; https://www.gohighlevel.com/post/looking-to-sell-highlevel-to-compete-with-single-feature-saas ; https://ideas.gohighlevel.com/changelog/pricing-update-sms-voice-costs-effective-may-13-2026 (international routes only; no US figures)
- HubSpot: https://www.hubspot.com/pricing/suite ; https://www.hubspot.com/pricing/sales ; https://www.hubspot.com/pricing/marketing/starter
- Keap: https://keap.com/pricing
- Podium: https://www.podium.com/pricing
- Birdeye: https://birdeye.com/pricing/
- Thryv: https://thryv.com/pricing/
- RingCentral: https://www.ringcentral.com/office/plansandpricing.html ; https://www.ringcentral.com/shared/content/plans-and-pricing.html
- Nextiva: https://www.nextiva.com/pricing/
- Grasshopper: https://grasshopper.com/pricing
- Quo: https://www.quo.com/pricing
- Dialpad: https://www.dialpad.com/pricing/ ; https://www.dialpad.com/products/small-business-phone-services/
- CallRail: https://www.callrail.com/pricing
- Ruby: https://www.ruby.com/pricing/
- Smith.ai: https://smith.ai/pricing ; https://smith.ai/ai-receptionist
- AnswerConnect: https://www.answerconnect.com/plans-direct
- Goodcall: https://www.goodcall.com/pricing
- Rosie: https://www.heyrosie.com/pricing
- Sameday AI: https://sameday.ai/pricing
- Avoca: https://www.avoca.ai/industries-we-serve
- Calendly: https://calendly.com/pricing
- Acuity: https://acuityscheduling.com/pricing
- NiceJob: https://get.nicejob.com/pricing
- Broadly: https://broadly.com/pricing/
- Signpost: https://www.signpost.com/pricing/
- ServiceTitan: https://www.servicetitan.com/pricing
- Housecall Pro: https://www.housecallpro.com/pricing/
- Jobber: https://www.getjobber.com/pricing/
- FieldEdge: https://www.fieldedge.com/pricing/
- Service Fusion: https://www.servicefusion.com/pricing
- Workiz: https://www.workiz.com/pricing-plans/
- Clio: https://www.clio.com/pricing/ (blocked, 403)
- Lawmatics: https://www.lawmatics.com/pricing/
- MyCase: https://www.mycase.com/pricing/
- PracticePanther: https://www.practicepanther.com/pricing/
- Smokeball: https://www.smokeball.com/pricing
- Rocket Matter: https://www.rocketmatter.com/pricing/
- LawPay: https://www.lawpay.com/pricing/
- Jotform: https://www.jotform.com/pricing/
- DocuSign: https://ecom.docusign.com/plans-and-pricing/esignature
- PandaDoc: https://www.pandadoc.com/pricing/
- Dropbox Sign: https://sign.dropbox.com/products/dropbox-sign/pricing
- Mailchimp: https://mailchimp.com/pricing/marketing/
- Constant Contact: https://www.constantcontact.com/pricing (blocked, 403)
- Wix: https://www.wix.com/plans
- Squarespace: https://www.squarespace.com/pricing
- LiveChat: https://www.livechat.com/pricing/
- Tidio: https://www.tidio.com/pricing/
- AccuLynx: https://acculynx.com/plan-options/
- JobNimbus: https://www.jobnimbus.com/pricing
- Roofr: https://roofr.com/pricing
- CompanyCam: https://companycam.com/pricing
- EagleView: https://www.eagleview.com/pricing/
- QuickBooks Online: https://quickbooks.intuit.com/pricing/
- Google Workspace: https://workspace.google.com/pricing
- JobTread: https://www.jobtread.com/pricing
- Albiware: https://www.albiware.com/pricing/ (password-protected)
- FieldRoutes: https://www.fieldroutes.com/pricing/

Third-party pages used only for tools whose vendor hides pricing, always labelled T:

- Podium: https://costbench.com/software/review-management/podium/ ; https://www.socialpilot.co/reviews/podium-pricing
- Birdeye: https://www.socialpilot.co/reviews/blogs/birdeye-pricing ; https://costbench.com/software/review-management/birdeye
- ServiceTitan: https://www.getonecrew.com/post/servicetitan-pricing ; https://projul.com/blog/servicetitan-pricing-analysis-2026 ; https://schedulingkit.com/pricing-guides/servicetitan-pricing
- Avoca: https://www.getmacha.com/blog/avoca-ai-complete-guide ; https://fieldcamp.ai/reviews/avoca-ai/ ; https://contractortoolstack.com/software/avoca-ai/
- FieldEdge: https://connecteam.com/reviews/fieldedge/ ; https://www.fieldproxy.ai/fsm-software-pricing/fieldedge
- Clio: https://costbench.com/software/legal-practice-management/clio-manage/ ; https://toolradar.com/tools/clio/pricing ; https://checkthat.ai/brands/clio/pricing ; https://www.g2.com/products/clio-grow/pricing
- Lawmatics: https://www.layer3labs.io/guides/lawmatics-pricing ; https://www.capterra.com/p/177717/Lawmatics/pricing/
- Smokeball: https://costbench.com/software/legal-practice-management/smokeball-lpm/
- AccuLynx: https://projul.com/blog/acculynx-pricing-breakdown/ ; https://hookagency.com/blog/acculynx-pricing/
- JobNimbus: https://projul.com/blog/jobnimbus-pricing-analysis-2026/ ; https://www.capterra.com/p/126797/JobNimbus/pricing/

Search-engine excerpts of vendor domains (marked VS): RingCentral plan prices (ringcentral.com), Dialpad Standard/Pro (dialpad.com), Grasshopper plan features (grasshopper.com), Constant Contact plans (constantcontact.com), PandaDoc plans (pandadoc.com), Wix USD plans (wix.com), HubSpot Starter promo (hubspot.com).

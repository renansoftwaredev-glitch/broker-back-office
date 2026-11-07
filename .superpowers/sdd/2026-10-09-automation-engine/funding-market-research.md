# Funding desk market research (broker / ISO tools, data vendors, compliance)

Researched 2026-11-06 for Trifecta's funding side. Scope: everything a small Florida broker needs to run a full business-funding company that goes direct to lenders (no 60/40 partner split), funds businesses only, with consent, and never markets or communicates by text message.

**How to read this file**

- Every fact has a link. **(V)** = the vendor's own claim about itself, not independently checked. **[UNVERIFIED]** = a source exists but it is weak, secondary, or conflicts with another source.
- "Priority" ratings (must-have / strong / nice-to-have) and everything in section 6 are the researcher's recommendations, built from the sourced facts. They are not facts.
- This is not legal advice. Open legal questions are collected at the end of section 3 for the lawyer packet (memory: "Lawyer later").

---

## 0. Which products exist and are current

| Product | What it is | Status (as checked 2026-11) | Price | Source |
|---|---|---|---|---|
| **LendSaaS** | Funder-side MCA platform: origination, underwriting, servicing, syndication, with an ISO "Partner Portal" | Current. Dec 2025 integration with Receivabull listed | Not published | [lendsaas.com](https://www.lendsaas.com/), [CB Insights](https://www.cbinsights.com/company/lendsaas) |
| **Centrex Software** | Finance CRM for MCA brokers, ISOs, funders, syndicators | Current | Not published. Third-party estimates $25–$40/user/mo, implementation ~$2.5k–$15k [UNVERIFIED] | [centrexsoftware.com](https://centrexsoftware.com/), [Software Advice](https://www.softwareadvice.com/loan-origination/centrex-profile/), [GetApp](https://www.getapp.com/marketing-software/a/centrex/), [Prospeo](https://prospeo.io/s/centrex-pricing-reviews-pros-and-cons) |
| **MCA Suite** | MCA CRM for brokers and funders | **Possibly stale.** Latest site news is May 20, 2024 ("Version 2 Available Soon"); footer says © 2022 | Not published | [mcasuite.com](https://www.mcasuite.com/) |
| **LendingWise** | CRM + LOS + portals + servicing for private lenders and brokers (CRE, SBA, MCA, equipment, fix-and-flip) | Current; publishes prices | $119–$1,995/mo (see §2) | [lendingwise.com](https://www.lendingwise.com/), [pricing](https://www.lendingwise.com/pricing/) |
| **Cloudsquare Broker** | Salesforce-native MCA broker/ISO software | Current | GetApp lists from $75/user/mo; Salesforce licence likely extra [UNVERIFIED] | [cloudsquare.io/broker](https://www.cloudsquare.io/broker), [GetApp](https://www.getapp.com/finance-accounting-software/a/brokersuite) |
| **Lendflow** | Embedded-lending platform for lenders and brands (Connect, Intelligence, Automate) | Current. Not a broker CRM | Not published | [lendflow.com](https://www.lendflow.com/) |
| **Biz2Credit / Biz2X** | Affiliate (referral) program; Biz2X built a partner origination portal for Owners Bank brokers (Jan 2024) | Current | Referral fees, amounts not published | [Biz2Credit affiliate](https://www.biz2credit.com/partners/affiliate-program), [GlobeNewswire](https://www.globenewswire.com/news-release/2024/01/11/2807736/0/en/Owners-Bank-Expands-Partnership-with-Biz2X-to-Include-Partner-Origination-Portal.html) |
| **Lendio** | Marketplace; partner program on PartnerStack; integrates Ocrolus Encore | Current | $125 per qualified application [UNVERIFIED, PartnerStack listing only] | [PartnerStack](https://market.partnerstack.com/page/lendio), [Lendio + Encore](https://www.lendio.com/product-updates/new-integration-streamline-application-review-with-ocrolus-encore) |
| **Salesforce Financial Services Cloud** | Generic financial CRM | Current | $325 / $500 / $700 per user/mo (annual); Digital Origination add-on $175,000 per org/yr | [Salesforce pricing](https://www.salesforce.com/financial-services/pricing/) |
| **ConvergeHub** | General CRM marketed with MCA workflows | Current | $29–$85 core, $59–$117 bundled, per user/mo | [ConvergeHub pricing](https://www.convergehub.com/pricing) |
| **MCA Track, Onyx IQ, LendFoundry** | Funder-side (servicing, syndication, decisioning); not broker tools | Current | Not published | [MCA Track list](https://mca-track.com/best-mca-software/), [Cloudsquare list](https://cloudsquare.io/best-merchant-cash-advance-software-solutions/) |
| **HubSpot** | General CRM | No funding-specific template found | n/a | none found |
| **GoHighLevel "funding snapshots"** | No MCA / business-funding broker snapshot found. Closest is a business-credit-building snapshot that "does not apply for funding" | **Skip** | n/a | [snapshot vendor page](https://credit-repair-snapshot-for-ghl.pages.dev/services/business-credit-building) (low-quality source) |
| **Heron Data** | Document/bank-statement automation for funders and brokers, pushes data into CRMs | Current | Not published | [herondata.io](https://www.herondata.io/) |
| **Ocrolus (incl. Encore)** | Document + cash-flow analytics; Encore (Oct 2025) is double-opt-in deal sharing between brokers and funders | Current | Not published | [Ocrolus](https://www.ocrolus.com/pricing/), [Encore changelog](https://docs.ocrolus.com/changelog/october-2025) |

---

## 1. Feature catalogue by desk stage

### 1A. Lead intake and pre-qualification

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| All leads from every channel into one queue, with routing and **source attribution** | Cloudsquare (V) [link](https://www.cloudsquare.io/broker) | Know which source pays; feeds ROI by source | Must-have |
| Lead assignment to agents or teams | MCA Suite (V) [link](https://www.mcasuite.com/) | Fair distribution, accountability | Must-have |
| Funnel-style intake form with **instant calculations and guideline warnings** | LendingWise "Funnel-Style Deal Intake", "Instant Calcs & Guideline Warnings" (V) [link](https://www.lendingwise.com/) | Shows on the spot whether time in business, revenue, credit band and industry fit any lender | Must-have |
| Quick app + full app web forms | LendingWise Starter plan [link](https://www.lendingwise.com/pricing/) | Short form to capture, long form once qualified | Must-have |
| Early "kickout" rules before a human looks | Ocrolus Encore (V) [link](https://www.ocrolus.com/blog/introducing-encore-trusted-instant-cash-flow-data-for-smb-funding/); Heron flags "no-hopers and kickouts" (V) [link](https://www.herondata.io/) | Stops wasting processor time on files no lender will take | Strong |
| Business identity and principal verification with automated flags | Cloudsquare "Identity + Diligence AI" (V) [link](https://www.cloudsquare.io/broker) | Fraud and "is this a real business" check before work starts | Strong |
| Shared bad-merchant check by EIN (default, stacking history, split payer, slow pay) | DataMerch, integrated with LendSaaS and Cloudsquare [link](https://www.datamerch.com/) | Avoid submitting known defaulters; the site targets funders, broker eligibility not stated | Nice-to-have (check eligibility) |

### 1B. Application and e-signature

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Built-in document generation with e-sign (multi-party signing order) | LendingWise (unlimited e-sign on every plan) [link](https://www.lendingwise.com/pricing/); Centrex eSign (V) [link](https://centrexsoftware.com/); LendSaaS "eSign and Pre-filled Contracts" (V) [link](https://www.lendsaas.com/) | Application + authorizations signed in one sitting; pre-fill removes re-typing | Must-have |
| **Application scanner**: turn an ISO's PDF application into structured data | LendSaaS "Application Scanner" (V) [link](https://www.lendsaas.com/); Cloudsquare IntelliParse powered by Heron [deBanked Apr 2025](https://debanked.com/2025/04/cloudsquare-launches-intelliparse-to-automate-application-intake-and-financial-analysis-powered-by-heron) | No manual data entry when apps arrive as PDFs | Strong |
| Document merge from templates | MCA Suite "Document Merge" (V) [link](https://www.mcasuite.com/) | Standard packets per lender | Strong |

### 1C. Documents and stips, with a client upload portal

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Required-document conditions / integrated stip tracking ("what is missing") | LendingWise "required-doc conditions" [link](https://www.lendingwise.com/pricing/); Cloudsquare "Integrated stipulation tracking" (V) [link](https://www.cloudsquare.io/broker) | The single biggest time sink on a desk is chasing stips | Must-have |
| Borrower status + upload portal | LendingWise Starter [link](https://www.lendingwise.com/pricing/); Centrex merchant login (messages, upload, tasks, notes, transactions) (V) [link](https://centrexsoftware.com/); Cloudsquare Customer Portal (V) [link](https://www.cloudsquare.io/broker) | Client self-serves; fewer calls | Must-have |
| Auto document collection with AI review of uploads | LendingWise "Auto Doc Collection With AI Analysis" (25–1,000 AI reviews/mo by plan) [link](https://www.lendingwise.com/pricing/) | Rejects wrong or partial documents immediately | Strong |
| Email-inbox intake (reads bodies and attachments, forwarded mail) | Heron (V) [link](https://www.herondata.io/) | Documents arrive by email in real life | Strong |
| Secure document storage with access logs | MCA Suite "Secured Document Storage", "Users, Teams, Access Logs" (V) [link](https://www.mcasuite.com/) | Required by lender agreements and data-security rules (see §3) | Must-have |

### 1D. Bank-statement analysis (scrubbing before submission)

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Parse statements: NSFs, cash advances, alternative-lender payments | LendSaaS (V) [link](https://www.lendsaas.com/) | Lenders decline on NSFs and stacking; know before you submit | Must-have |
| Negative-balance days, average daily balance, NSF/overdraft counts per month | Ocrolus docs [cash-flow fields](https://docs.ocrolus.com/docs/consumer-analytics-1), [SMB export](https://docs.ocrolus.com/docs/export-cash-flow-analytics) | Core MCA underwriting numbers | Must-have |
| **Open-position (stacking) detection**: every MCA, term loan, line, recurring debt payment | Cloudsquare "Open Position Tracking" (V) [link](https://www.cloudsquare.io/broker); Heron (V) [link](https://www.herondata.io/glossary/bank-statement-parsing); MoneyThumb "counterparty verification" [link](https://www.moneythumb.com/pricing/) | Position count decides which lenders will even look | Must-have |
| Underwriting scorecard (monthly revenue, debt, operating expenses, risk) and "true revenue" (excludes transfers) | MoneyThumb PDF Insights [link](https://www.moneythumb.com/pricing/) | One number set the rep can quote correctly | Must-have |
| Balance reconciliation and doctored-statement detection | MoneyThumb reconciliation + Thumbprint [link](https://docs.moneythumb.com/welcome/core-concepts); Heron fraud (V) [link](https://www.herondata.io/); Ocrolus Detect (V) [link](https://www.ocrolus.com/pricing/) | Fake statements burn lender relationships | Strong |
| Live bank connection instead of PDFs; post-funding refresh | Plaid [link](https://plaid.com/pricing/); Ocrolus post-funding analytics (Beta) using Plaid data [link](https://docs.ocrolus.com/docs/post-funding-analytics); DecisionLogic instant verification [link](https://decisionlogic.com/?p=8022) | Fresher data; also powers renewal timing | Strong |
| Credit pulls (personal and business), public-record search | LendSaaS: Experian and Thomson Reuters CLEAR (V) [link](https://www.lendsaas.com/); MCA Suite: Microbilt (V) [link](https://www.mcasuite.com/) | Credit band for matching | Strong |

### 1E. Lender matching against a lender matrix

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| **Program management**: price a deal against every lender's program, rank the fits | Cloudsquare (V, claims 30 integrated lenders) [link](https://www.cloudsquare.io/broker); Heron "lender matching" (V) [link](https://www.herondata.io/) | Replaces the spreadsheet in the closer's head; stops "shotgunning" | Must-have |
| Add any funder / lender as a record | Centrex (V) [link](https://centrexsoftware.com/) | Going direct means growing your own lender list | Must-have |
| Pricing engine with live quotes | LendingWise Pro "Pricing Engine" [link](https://www.lendingwise.com/pricing/) | Fast ballpark for term products | Nice-to-have |

Matrix fields a broker needs per lender (recommendation, drawn from what the tools match on and what lenders publish): products; min time in business; min monthly revenue; min credit band; restricted industries; states served and states excluded; positions accepted (1st, 2nd, 3rd+); paper grade accepted; min/max amount; term range; required stips; submission method (email, portal, API); commission (points) and clawback terms; renewal policy; contact people. Lender examples of published minimums for *brokers* (not merchants): OnDeck asks partners for 2 years in business, $1M/month in new funding, an encrypted website with a privacy policy, business insurance and a US location [link](https://ondeck.com/?p=17).

### 1F. Submissions to many lenders and tracking

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| One-click submissions of the full package to several lenders | Cloudsquare (V) [link](https://www.cloudsquare.io/broker); MCA Suite "Submission Tracking" (V) [link](https://www.mcasuite.com/) | Same file to 3–6 lenders in minutes | Must-have |
| Delivery by API, email or lender portal | Heron (V) [link](https://www.herondata.io/); LendSaaS "Submissions API" on the lender side [link](https://www.lendsaas.com/) | Each lender takes files differently | Must-have (email first), API strong |
| Permissioned data sharing so the lender does not re-analyse statements | Ocrolus Encore, double opt-in (Oct 2025) [link](https://www.ocrolus.com/blog/introducing-encore-trusted-instant-cash-flow-data-for-smb-funding/) | Faster decisions; less PDF emailing | Nice-to-have |
| Per-lender submission status board | implied by all broker tools above | See every open submission, its age and next step | Must-have |

### 1G. Offers and side-by-side comparison

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| **Decision inbox**: read the lender's email, build the offer or decline record automatically | Cloudsquare "Lender Decision Inbox", "Automatic declines" (V) [link](https://www.cloudsquare.io/broker); Heron "decision intake", approvals/declines sync to CRM (V) [link](https://www.herondata.io/) | Offers arrive as emails; typing them in is where errors happen | Strong |
| **Side-by-side offer comparison** | Cloudsquare (V) [link](https://www.cloudsquare.io/broker) | Client sees amount, factor/rate, term, payment, total payback, net funding after fees and payoffs | Must-have |
| **Offer links**: client or ISO picks a customized offer and contracts generate | LendSaaS "Offer Links" (V) [link](https://www.lendsaas.com/) | Removes back-and-forth; the client chooses | Strong |

Offer fields to capture (recommendation): lender, product, funded amount, **net to client** (after fees and payoffs, which the FTC made Yellowstone disclose, §3), factor or APR, term, payment amount and frequency, total payback, holdback %, every fee, prepayment terms, broker compensation, expiry, the lender's state disclosure document.

### 1H. Conditions to fund and closing

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Open conditions per file ("conditions to fund") | LendingWise "open conditions", "workflow steps" (V) [link](https://www.lendingwise.com/) | Final stips (voided check, landlord letter, bank login, merchant interview) block the wire | Must-have |
| Merchant interview / verification call step | LendSaaS underwriting "Merchant Interviews" (V) [link](https://www.lendsaas.com/) | Lenders require it before funding | Strong (as a tracked task) |
| **State-disclosure step**: store the lender's disclosure, send it unaltered, keep proof of transmission with time | Required for brokers in New York (23 NYCRR 600.21) and in California's rules (see §3) | No disclosure proof = no offer presentation in NY/CA | Must-have |

### 1I. Funded deals and commission tracking

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Commission tracking and payouts to brokers / partners | MCA Suite "Commission Tracking" (V) [link](https://www.mcasuite.com/); ConvergeHub tracks fees, commissions, renewals [link](https://cloudsquare.io/best-merchant-cash-advance-software-solutions/) | The broker's revenue line | Must-have |
| **Commission reconciliation: promised vs paid** | Cloudsquare (V) [link](https://www.cloudsquare.io/broker) | Lenders underpay or pay late; catch every dollar | Must-have |
| Clawback tracking (early default reverses commission) | Clawbacks are standard in ISO agreements: e.g. a 60-day window [Funder Intel](https://www.funderintel.com/post/power-of-attorney-making-a-comeback-also-whats-new-with-clawbacks-and-psfs); default inside the first 30 daily / 5 weekly payments, 7-day cure, deducted from future commissions [Law Insider sample](https://www.lawinsider.com/clause/commission-claw-back) | Reps' pay must reverse too, or the house eats it | Must-have |
| Splits to reps, referral partners, sub-ISOs | Centrex multi-brand/ISO management (V) [link](https://centrexsoftware.com/) | Pay everyone right, every time | Must-have |

### 1J. Renewals and "eligible for more"

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| **Paydown monitoring** that flags the renewal window | Cloudsquare (V) [link](https://www.cloudsquare.io/broker); YouLend auto-flags eligibility [docs](https://docs.youlend.com/docs/renewals-guide) | Renewals are the cheapest deals a broker gets | Must-have |
| Renewal pipeline of every eligible client | Cloudsquare (V) [link](https://www.cloudsquare.io/broker); LendSaaS "Refinance Support" (V) [link](https://www.lendsaas.com/) | Call before a competitor does | Must-have |
| Renewal commission tracking | Kapitus pays "competitive commissions on renewals" [link](https://kapitus.com/partner/); United Capital Source mentions residuals on renewals in some cases [link](https://www.unitedcapitalsource.com/merchant-iso-referral-program/) | Second paycheck per client | Strong |

Timing facts: YouLend says merchants are usually eligible after paying off about 50% [docs](https://docs.youlend.com/docs/renewals-guide). Other sources cite 30% to 75%, and one funder 70% [UNVERIFIED, mixed-quality sources](https://www.nyccriminalattorneys.com/the-mca-renewal-cycle-why-the-offer-arrives-at-50-paid-down-like-clockwork/). So the threshold must be **per lender** in the matrix, not one global number.

### 1K. Declines and reasons

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Automatic decline capture from lender emails | Cloudsquare (V) [link](https://www.cloudsquare.io/broker) | Declines are data: they tune the lender matrix | Strong |
| Decline reason codes per lender | (recommendation) | "Too many positions", "industry", "NSFs", "state" feed matching and lender scorecards | Must-have |

### 1L. Reporting

| Feature | Who offers it | Why a broker values it | Priority |
|---|---|---|---|
| Closing stats, QC, deal insights | LendSaaS "Detailed Reporting" (V) [link](https://www.lendsaas.com/) | Know what's working | Must-have |
| Dashboards and charts | MCA Suite (V) [link](https://www.mcasuite.com/); LendingWise dashboard and pipeline [link](https://www.lendingwise.com/pricing/) | Daily desk view | Must-have |

Report set (recommendation): pipeline by stage and age; submissions per deal; approval rate and funded rate by lender, source and rep; funded volume; average commission (points and dollars); commission promised vs received; clawbacks; renewals due; decline reasons; time per stage.

### 1M. Client-facing pieces

| Piece | Who offers it | Notes | Priority |
|---|---|---|---|
| Application link | LendingWise web forms [link](https://www.lendingwise.com/pricing/) | Branded, mobile, save-and-resume | Must-have |
| Document portal | LendingWise, Centrex, Cloudsquare (links above) | Upload + checklist of what's missing | Must-have |
| Live status | LendingWise "borrower status" portal [link](https://www.lendingwise.com/pricing/) | Stops "any news?" calls | Must-have |
| "What you qualify for next" / renewal view | Cloudsquare Customer Portal (V) [link](https://www.cloudsquare.io/broker) | Renewal reminder **by email or portal only** (no SMS, per Renan's rule) | Strong |
| White-label on own domain | LendingWise Elite [link](https://www.lendingwise.com/pricing/); LendSaaS whitelabel (V) [link](https://www.lendsaas.com/) | Trifecta brand, not the vendor's | Strong |

Note: several tools ship SMS by default (LendingWise "SMS notifications", Centrex "send text messages"). Trifecta's funding module must have SMS **off and unavailable** for funding contacts.

### 1N. The business around the desk (scope added by Renan: "everything we need to run a full funding business")

#### Lender relationships

| Need | Facts | Priority |
|---|---|---|
| **ISO / broker onboarding with each lender** | Lenders vet brokers: OnDeck lists 2 years in business, $1M/month new funding, encrypted website with privacy policy, business insurance, US location [link](https://ondeck.com/?p=17). Greenbox's ISO application asks for EIN, ownership and the brokerage's funding practices [link](https://www.greenboxcapital.com/?p=3151). Fora weighs monthly submission volume and approval-to-funding file quality [link](https://forafinancial.com/partner-with-us). United Capital Source sets commission on an onboarding call [link](https://www.unitedcapitalsource.com/merchant-iso-referral-program/) | Must-have: per-lender onboarding checklist and status |
| **Agreements on file** (ISO agreement, referral agreement, NDAs), with key terms extracted: points, clawback window, PSF cap, non-solicit, renewal pay | One reviewed ISO agreement capped the PSF (fee the broker adds) at 5%, breach risking termination and clawback [Funder Intel](https://www.funderintel.com/post/power-of-attorney-making-a-comeback-also-whats-new-with-clawbacks-and-psfs). deBanked: brokers resist long clawback windows [link](https://debanked.com/?p=152070) | Must-have |
| **Lender contacts** (rep, underwriter, funding, commissions desk) | Kapitus assigns a dedicated partner manager [link](https://kapitus.com/partner/) | Must-have |
| **Lender scorecards** | Funders score brokers on conversion ratio (6–7% minimum, 10–11% good, 18–20% top tier on 100+ submissions), loss ratio (12–15%+ can end the relationship), early defaults inside the clawback window, and subjective conduct incl. stacking and backdoor deals [Funder Intel 2020](https://funderintel.com/post/kpis-funders-use-to-track-sales-partner-performance). Recommendation: the broker keeps the mirror image per lender: approval rate, time to decision, time to fund, points paid vs promised, clawbacks charged, decline reasons, renewal pay | Must-have (both directions: protect your own numbers with each lender) |

#### Money

| Need | Facts | Priority |
|---|---|---|
| Commissions in (per lender, per deal), points vs flat | Ranges quoted 2%–12% of funded amount (vendor) [Orderpin](https://www.orderpin.co/?p=8811); a funder CEO allowed brokers to upsell up to 12 points [PYMNTS](https://pymnts.com/?p=207269); Greenbox advertises "up to 19%" (V) [link](https://www.greenboxcapital.com/?p=3151). No single market standard [UNVERIFIED as a norm] | Must-have |
| Payouts out to reps and referral partners, with split rules | MCA Suite commission payouts (V) [link](https://www.mcasuite.com/) | Must-have |
| Clawbacks on early default, flowing down to rep/partner pay; reinstatement if the merchant cures | Law Insider sample clause returns commission if the merchant cures [link](https://www.lawinsider.com/clause/commission-claw-back) | Must-have |
| Statements to reps and partners; reconciliation against lender remittances | Cloudsquare reconciliation (V) [link](https://www.cloudsquare.io/broker) | Must-have |
| SBA deals: agent fees disclosed on **SBA Form 159**, signed by lender, applicant and agent; fee paid by applicant or lender, not both | [SBA Form 159](https://www.sba.gov/document/sba-form-159-fee-disclosure-compensation-agreement), [SBA FTA guidance](https://catran.sba.gov/ftadistapps/ftawiki/pdf/p.cfm?a=159+CAFS+Deck.pdf) | Must-have once SBA is offered |
| No upfront fees from clients (Florida, Georgia, Kansas ban broker advance fees, §3) | statutes in §3 | Must-have: the money module should not even allow a pre-closing client fee |

#### Team roles

Job postings show the real division of work:
- **Processor**: checks packages for completeness, verifies documents (e.g. months of bank statements), is the hub between sales, underwriting and funders; one posting $30k–$55k [High Rise Capital](https://apply.workable.com/high-rise-capital/jobs/view/D2D1D8CB98.md).
- **Underwriter / file reviewer**: assesses merchant financial health, submits files to funders, tracks to funding, collects stips with ISOs and funders [ZipRecruiter listings](https://www.ziprecruiter.com/Jobs/Mca-Underwriter).
- **Closer**: finalizes deals with the client, underwriters and funding partners [UNVERIFIED, single low-quality posting].

Recommended permissions (design, not a fact):

| Role | Sees | Does |
|---|---|---|
| Sales rep | Own leads and deals; offer summaries; own commission statement | Intake, pre-qual, application link, client calls/email |
| Processor | All open files' documents and stips | Stip chasing, statement scrub, packaging, submissions |
| Underwriter / closer | Full file incl. bank analysis and credit | Lender selection, offer negotiation, conditions to fund, closing |
| Admin / owner | Everything incl. lender agreements, commission schedules, partner payouts, compliance logs | Lender onboarding, payouts, registrations, user access |
| Referral partner (portal) | Only the clients they referred, status only | Refer, upload on the client's behalf (with client consent) |

#### Getting deals

| Channel | Facts | Notes |
|---|---|---|
| **Referral partners** (CPAs, bookkeepers, equipment vendors) | Kapitus and Biz2Credit run referral programs for people who work with business owners daily [Kapitus](https://kapitus.com/partner/), [Biz2Credit](https://www.biz2credit.com/partners/affiliate-program). CPAs: the AICPA commission/referral-fee rule requires disclosure of referral fees to the client, some states are stricter (California needs detailed written disclosure; Florida restricts CPA commissions/referral fees by statute; attest clients are a common prohibition) [CA Board of Accountancy](https://dca.ca.gov/cba/consumers/commission-fees.shtml), [Fla. Stat. 473.3205 (2017 text)](https://www.myfloridahouse.gov/Statutes/2017/0473.3205/) | Partner portal + disclosure template for CPA partners. Lawyer packet item |
| **Email** | CAN-SPAM has **no B2B exemption**: accurate headers, honest subject, identify as ad, physical address, opt-out honored within 10 business days, penalties up to $53,088 per email (inflation-adjusted) [FTC guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) | Main outbound channel under the no-text rule |
| **Phone calls** | Business lines cannot go on the National DNC Registry and most B2B sales calls are exempt from TSR DNC rules [FTC FAQ](https://consumer.ftc.gov/articles/national-do-not-call-registry-faqs), [TSR guide](https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule). But autodialed or prerecorded telemarketing to **cell phones** (incl. an owner's business cell) needs prior express written consent [47 CFR 64.1200](https://www.govinfo.gov/content/pkg/CFR-2021-title47-vol3/pdf/CFR-2021-title47-vol3-sec64-1200.pdf), [PossibleNOW](https://www.possiblenow.com/resources/do-not-call-solutions/what-are-the-b2b-telemarketing-consent-requirements/) | Manual dial or consented lists only; see §3 |
| **Ads / website** | Florida: a broker's ads must show the broker's actual address and phone number [Fla. Stat. 559.9614](https://www.flsenate.gov/Laws/Statutes/2025/559.9614) | Template footer |
| **Bought leads** (UCC filings, aged leads, live transfers) | UCC filings are public record; scraper vendors sell them from ~$20 per 1,000 results [Apify](https://apify.com/intelscrape/ucc-lien-scraper). Conversion claims (aged 8–15%, UCC 15–25%) have no stated basis [UNVERIFIED vendor guide](https://master-kappa-lilac.vercel.app/guides/mca-leads-2025/) | Track source ROI; keep consent provenance per lead |
| **Lender/marketplace referral out** (deals you can't place) | Lendio pays per qualified application [UNVERIFIED $125](https://market.partnerstack.com/page/lendio); Biz2Credit referral fees [link](https://www.biz2credit.com/partners/affiliate-program) | Monetize declines |

#### Running it legally

The broker's own registrations, disclosures, record keeping and data retention are in §3. In short: register as a broker where required (Texas by **Dec 31, 2026**, Virginia, Connecticut, Missouri; California CFL licence if brokering loans to CFL lenders); follow Florida's broker conduct rules at home; pass lender disclosures unaltered and keep proof (NY, CA); keep disclosure records at least 4 years (NY); keep telemarketing records per the TSR; run a written security program (FTC Safeguards Rule).

---

## 2. Data and integration vendors, with prices

| Vendor | What it extracts / does | Price (as published) | Source |
|---|---|---|---|
| **Ocrolus** | Bank statements, pay stubs, tax docs; cash flow (revenue, debt capacity); days of negative balance; average daily balance (all days and weekdays); NSF/overdraft counts per account per month; SMB Analytics Excel export; Detect (fraud); post-funding refresh via Plaid (Beta); Encore deal sharing | **Not published** ("Schedule demo"). Third-party claims of pay-per-page with up to 40% volume discount [UNVERIFIED](https://addy.com/blog/ocrolus-pricing) | [pricing page](https://www.ocrolus.com/pricing/), [docs](https://docs.ocrolus.com/docs/consumer-analytics-1), [post-funding](https://docs.ocrolus.com/docs/post-funding-analytics) |
| **MoneyThumb PDF Insights** | 75+ transaction categories incl. MCA positions, debt obligations, NSFs, transfers; scorecard (monthly revenue, debt, opex, risk); true revenue; counterparty verification (MCA providers, debt collectors); balance reconciliation; Thumbprint fraud; API/JSON | **From $599.95/year.** Billed per monthly statement, not per page; re-processing free; no minimums; up to 60% lower per conversion on larger purchases | [pricing](https://www.moneythumb.com/pricing/), [docs](https://docs.moneythumb.com/welcome/core-concepts) |
| **Heron Data** | Parses bank statements, tax returns, financials; ADB, overdrafts, inflows/outflows, external debt / every MCA, term loan, LOC (V); fraud; email-inbox intake; broker scrubbing, lender matching, submissions, decision intake; CRM sync to LendSaaS, Zoho, Orgmeter, TaskSuite, HubSpot, Salesforce, Centrex | **Not published** (demo) | [herondata.io](https://www.herondata.io/), [glossary](https://www.herondata.io/glossary/bank-statement-parsing) |
| **DecisionLogic** | Instant bank verification: income, balances, deposits in one report; works with banks in its 21,000+ network | **On request**; vendor FAQ says no minimums, volume discounts | [Software Advice](https://www.softwareadvice.com/product/527676-DecisionLogic/), [business lending](https://decisionlogic.com/?p=8022), [Beacon white paper](https://www.beaconfunding.com/Portals/0/Files/Decision-Logic-White-Paper.pdf) |
| **Plaid** | Auth, Identity, Balance, Transactions, Assets, Statements, Income | **No list prices published.** Plans: Pay as you go (no commitment), Growth (12-month), Custom. Free Limited Production up to 200 calls per product. Billing models: Assets per request; Transactions monthly subscription per account; Auth and Identity one-time; Statements per Item; Balance per request | [pricing](https://plaid.com/pricing/), [billing docs](https://plaid.com/docs/account/billing/) |
| **DataMerch** | Shared database since 2015, 300,000+ funder-reported records by EIN: Default, Suspicious Activity, Slow Pay, Split Payer, Stacking History, Default Satisfied; API included; bulk "Merchant Scrubber"; integrations LendSaaS, Cloudsquare, Dragin.io, CloudMaven; members must contribute records | **Not shown**; site targets funders, broker eligibility not stated | [datamerch.com](https://www.datamerch.com/) |
| **Credit / public records** | Experian and Thomson Reuters CLEAR (via LendSaaS); Microbilt (via MCA Suite) | Not checked | [LendSaaS](https://www.lendsaas.com/), [MCA Suite](https://www.mcasuite.com/) |
| **E-signature: BoldSign** | App and API e-sign | API from **$30/mo incl. 40 envelopes, then $0.75/envelope**; app plans $0–$138/mo (page shows two price sets) | [BoldSign pricing](https://boldsign.com/pricing/) |
| **E-signature: DocuSign** | E-sign | Prices not readable on the fetched page; Standard/Business Pro annual plans include up to 100 envelopes per user per year | [DocuSign plans](https://ecom.docusign.com/plans-and-pricing/esignature) |
| **UCC lead data** | Scraped state UCC filings | From ~$20 per 1,000 results (vendor listing) | [Apify](https://apify.com/intelscrape/ucc-lien-scraper) |
| **CRM / LOS reference prices** | — | LendingWise $119/$149 (Starter, 1 user), $600/$749 (Pro, 5 users + unlimited brokers), $1,595/$1,995 (Elite, 20 users) per month annual/monthly; Salesforce FSC $325–$700/user/mo + Digital Origination $175,000/org/yr; ConvergeHub $29–$117/user/mo; Cloudsquare Broker from $75/user/mo | [LendingWise](https://www.lendingwise.com/pricing/), [Salesforce](https://www.salesforce.com/financial-services/pricing/), [ConvergeHub](https://www.convergehub.com/pricing), [GetApp](https://www.getapp.com/finance-accounting-software/a/brokersuite) |

Takeaway: only MoneyThumb, BoldSign, LendingWise, Salesforce and ConvergeHub publish real numbers. Ocrolus, Heron, DecisionLogic, Plaid and DataMerch all need a sales call.

---

## 3. Compliance

### 3.1 State commercial-financing laws (in force or enacted)

"Provider" = the lender/funder. "Broker" = Trifecta's role. Most laws put the disclosure duty on the provider; the broker's duties are registration, conduct rules, and passing disclosures.

| State | Law | What it requires of a broker | In force | Source |
|---|---|---|---|---|
| **Florida** (home state) | Florida Commercial Financing Disclosure Law, Fla. Stat. 559.961–559.9615 (2023 HB 1353) | Provider discloses funds provided, funds disbursed, total to be paid, total dollar cost, payment terms, prepayment, at or before consummation. **Broker may not**: charge/collect/solicit an **advance fee** (third-party costs like credit checks or appraisals allowed if paid by check or money order to an independent party); make false or misleading statements or omit material facts; use deceptive representations; **advertise without the broker's actual address and phone number**. Exempt: deals over $500,000; providers with ≤5 Florida deals in 12 months; banks; real-estate-secured. AG enforces only: $500 per violation up to $20,000; after notice $1,000 up to $50,000; no private right of action. **No broker registration provision found** | Deals consummated on/after Jan 1, 2024 | [559.9612](https://www.flsenate.gov/Laws/Statutes/2025/559.9612), [559.9613](https://www.flsenate.gov/Laws/Statutes/2025/559.9613), [559.9614](https://www.flsenate.gov/Laws/Statutes/2025/559.9614), [559.9615](https://www.flsenate.gov/Laws/Statutes/2025/559.9615) |
| **Texas** | HB 700 (2025), commercial sales-based financing; OCCC rules 7 TAC ch. 86 | **Brokers must register with the OCCC (via NMLS) before doing business**; existing businesses by **Dec 31, 2026**; renew by Jan 31 each year; update within 90 days of a change. Brokers (and providers) may not set up **automatic debits** unless they hold a perfected first-priority security interest in the account. Provider discloses (offers under $1M) amounts, finance charge, total repayment, payments, fees, and **whether and how much it pays the broker**; recipient signs before the application is finalized. Confessions of judgment void. $10,000 civil penalty per violation; no private right of action | Law Sept 1, 2025; rules effective Jul 9, 2026; registration deadline Dec 31, 2026 | [HB 700 enrolled](https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00700F.HTM), [OCCC rules](https://occc.texas.gov/publications/legal/rules/), [adopted rules PDF](https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf), [Venable](https://www.venable.com/insights/publications/2026/03/state-commercial-financing-disclosure-laws) |
| **New York** | Commercial Finance Disclosure Law, 23 NYCRR Part 600 | Broker must **transmit the financer's disclosures unaltered** before communicating a specific offer, then give the financer **evidence of transmission incl. time**; or get the financer's confirmation it sent them. A broker cannot sign the disclosure for the client. Provider tells the client in writing how and by whom the broker is paid. Providers keep disclosures and transmission evidence **4 years**. "Interest" may only describe annualized rates. Covers up to $2,500,000; APR disclosure | Adopted Feb 1, 2023; compliance Aug 1, 2023 | [23 NYCRR 600 text (§600.21, §600.25)](https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text), [DFS release](https://www.dfs.ny.gov/reports_and_publications/press_releases/pr202302011), [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2023/02/the-suspense-is-over-nydfs-adopts-final-commercial-financing-disclosure-rules-announces-effective-date-and-provides-new-exemptions) |
| **California** | SB 1235 (2018) + DFPI regs; SB 362; SB 666; CCFPL rules; California Financing Law | Disclosure regs (APR, finance charge, payments) effective Dec 9, 2022; brokers must pass the financer's disclosures unaltered before presenting a specific offer and document it; financers keep copies ≥4 years (per 2021 modified rule text, verify against final) . **SB 362**: providers must use "APR" and not misleading "rate"/"interest" language, from Jan 1, 2026. **SB 666**: a provider **or broker** may not charge small businesses certain fees (e.g. ACH processing except NSF, statement fees, collateral monitoring unless 90+ days delinquent) on deals ≤$500,000; statutory damages $500–$2,500, from Jan 1, 2024. Providers file a CCFPL annual report by Mar 15 (rules since Oct 1, 2023; report asks nothing on brokering). **CFL**: brokering loans to CFL-licensed lenders needs a CFL broker licence (bond/net-worth requirements per DFPI FAQ). Threshold for SB 1235 disclosures: $500,000 [UNVERIFIED, vendor tracker](https://ferrylend.com/guides/commercial-financing-disclosure-laws) | Dec 9, 2022 / Jan 1, 2024 / Jan 1, 2026 | [DFPI regs effective](https://dfpi.ca.gov/press_release/dfpis-commercial-financing-disclosure-regulations-approved-to-become-effective-as-of-december-9-2022/), [2021 modified text](https://dfpi.ca.gov/wp-content/uploads/sites/337/2021/11/2021-11-05-Fourth-Modified-Text-SB-1235-Regulations.pdf), [DFPI Dec 2025 bulletin](https://dfpi.ca.gov/news/monthly-bulletins/monthly-bulletin-december-2025/), [CCFPL report](https://dfpi.ca.gov/rules-enforcement/laws-and-regulations/california-consumer-financial-protection-law/ccfpl-commercial-financing-annual-report-information/), [SB 666 (Mayer Brown)](https://www.mayerbrown.com/en/insights/publications/2023/11/bad-omen-ca-imposes-new-fee-udaap-and-annual-reporting-requirements-on-small-business-financers), [CFL FAQ](https://dfpi.ca.gov/regulated-industries/california-financing-law/california-finance-lenders-license-frequently-asked-questions/) |
| **Virginia** | Va. Code Title 6.2 ch. 22.1 (HB 1027, 2022); 10VAC5-240 | **Brokers must register with the SCC** (Form CCB-13001, provider/broker/both; $1,000 initial fee) and renew annually; plus SCC corporate registration. Broker = obtains or offers to obtain sales-based financing for compensation. Providers disclose; one funder lists the ISO fee as a line on the disclosure. De minimis: ≤5 deals in 12 months | Registration by Nov 1, 2022; disclosures statute Jul 1, 2022, regs Oct 1, 2022 | [SCC form](https://www.scc.virginia.gov/media/sccvirginiagov-home/regulated-industries/bureau-of-financial-institutions/application-forms/ccb13001.pdf), [Mayer Brown](https://mayerbrown.com/en/insights/publications/2022/04/virginia-enacts-merchant-cash-advance-registration-and-disclosure-law), [10VAC5-240](https://law.lis.virginia.gov/admincodefull/title10/agency5/chapter240), [Forward Financing](https://www.forwardfinancing.com/valegislation/) |
| **Connecticut** | Public Act 23-201; Conn. Gen. Stat. 36a-861 to 36a-872 | **Brokers must register** with the Banking Commissioner via NMLS (MU1/MU2); $1,000 initial, $500 annual by Sept 15; employees covered by a no-action position. Providers disclose for sales-based financing ≤$250,000 in the DOB's format. 2026 bill HB 5211 would drop the $250k cap and add estimated APR (dates Oct 1, 2026 / Jul 1, 2027) and DOB mentions PA 25-115 adding APR [UNVERIFIED whether enacted / what applies now] | Disclosures Jul 1, 2024; registration Oct 1, 2024 | [DOB registration](https://portal.ct.gov/dob/consumer-credit-licensing-info/consumer-credit-licensing-information/commercial-financing-provider-or-broker-registration-information), [PA 23-201](https://www.cga.ct.gov/2023/act/Pa/pdf/2023PA-00201-R00SB-01032-PA.PDF), [no-action memo](https://portal.ct.gov/-/media/dob/consumer-credit-division/commercial-financing---no-action-memo.pdf?rev=4579dfcffd984e758a0c0a6135558cef&hash=BD2AFAF573D24192FF090B787C3215A7), [HB 5211 analysis](https://prdext3.cga.ct.gov/2026/BA/PDF/2026HB-05211-R01-BA.PDF) |
| **Missouri** | SB 1359 (2024), RSMo 427.300 | **Brokers register with the Division of Finance**, $10,000 surety bond, ~$100 fee (renewal ~$50 [UNVERIFIED amounts]), renew by Jan 31, agent for service of process, disclose principals' felony convictions. Providers disclose (providers do not register) | Feb 28, 2025 (absent earlier rules) | [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2024/09/missouri-regulates-providers-and-brokers-under-new-commercial-financing-law), [Husch Blackwell](https://www.huschblackwell.com/newsandinsights/missouri-enacts-new-commercial-finance-disclosure-law), [Forward Financing](https://www.forwardfinancing.com/molegislation/) |
| **Georgia** | SB 90 (2023), O.C.G.A. 10-1-393.18 | **No advance fees** (credit checks/appraisals by check or money order allowed). Providers disclose for deals ≤$500,000; providers with ≤5 deals in 12 months exempt. AG enforces: $500 (max $20,000), repeat $1,000 (max $50,000); no private right | Jan 1, 2024 | [Buchalter](https://www.buchalter.com/publication/georgia-enacts-commercial-financing-disclosure-law-mandatory-compliance-date-january-1-2024/) |
| **Kansas** | SB 345 (2024), Commercial Financing Disclosure Act | **No advance fees**; no false or misleading statements or omissions. Providers disclose (no APR) for deals ≤$500,000; ≤5-deal providers exempt. AG enforces; no private right | Jul 1, 2024 | [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2024/06/kansas-enacts-commercial-finance-disclosure-law), [enrolled bill](https://www.kslegislature.gov/li/b2023_24/measures/documents/sb345_enrolled.pdf) |
| **Utah** | Commercial Financing Registration and Disclosure Act, Utah Code 7-27 | **Providers** register with DFI via NMLS; deals over $1,000,000 exempt. SB 25 (2024, eff. May 1, 2024) separated "broker" from "provider" and repealed some disclosure items, including the line on what the provider pays a broker. A broker registration duty was **not confirmed** [UNVERIFIED] | Registration and disclosures Jan 1, 2023 | [DFI](https://dfi.utah.gov/non-depository/commercial-financing/), [SB 25 enrolled](https://le.utah.gov/~2024/bills/sbillenr/SB0025.pdf), [Orrick](https://infobytes.orrick.com/2024-03-22/utah-amends-provisions-notifications-and-definitions-commercial-financing-transactions/), [deBanked](https://debanked.com/?p=202478) |
| **Louisiana** | HB 470 (2025), revenue-based financing | Disclosure at or before consummation; no entity exemptions and no dollar cap; **unclear whether brokers have duties**; no agency rules, providers design their own forms | Aug 1, 2025 | [Mayer Brown](https://www.mayerbrown.com/en/insights/publications/2025/08/louisiana-now-requires-disclosures-for-revenue-based-financing-transactions) |
| Pending | New Jersey S1760 (introduced Jan 13, 2026; APR for sales-based, closed-end, open-end, factoring; ≤$500k); Maryland SB 881 (2026) | Not enacted as far as found [UNVERIFIED status] | — | [Cobalt Intelligence](https://blog.cobaltintelligence.com/post/nj-bill-mandates-apr-disclosure-for-mca-factoring-deals), [Venable](https://www.venable.com/insights/publications/2026/03/state-commercial-financing-disclosure-laws), [MD testimony](https://mgaleg.maryland.gov/cmte_testimony/2026/ecm/1D6Q8O3_y-GSWNdcGTMJtEFXm3BswbzmO.pdf) |

What the CRM must do because of this table (recommendation):
1. A **state rules table** keyed on the client's state: broker registration needed? advance fees banned? disclosure handoff required? auto-debit restriction? Block the "present offer" button in NY/CA until the lender's disclosure was sent unaltered and the send was logged with a timestamp.
2. **No pre-closing fee** field for clients at all (FL, GA, KS ban it; Trifecta is in Florida).
3. **Broker registrations register**: state, ID, renewal date (TX Jan 31, MO Jan 31, CT Sept 15, VA annual), surety bond expiry, with reminders. Texas deadline is **Dec 31, 2026**, eight weeks from today.
4. Ad and email footers with the broker's actual address and phone (FL 559.9614).

### 3.2 Federal and cross-state rules

| Topic | Rule in plain words | Source |
|---|---|---|
| **TCPA: calls to cell phones** | Autodialed or prerecorded telemarketing calls (and texts) to wireless numbers need **prior express written consent**; this reaches an owner's cell even if used for business | [47 CFR 64.1200](https://www.govinfo.gov/content/pkg/CFR-2021-title47-vol3/pdf/CFR-2021-title47-vol3-sec64-1200.pdf), [PossibleNOW](https://www.possiblenow.com/resources/do-not-call-solutions/what-are-the-b2b-telemarketing-consent-requirements/) |
| TCPA: one-to-one consent | FCC's one-to-one consent rule was **vacated** by the 11th Circuit (Jan 2025) the day before it took effect | [Venable](https://www.venable.com/insights/publications/2025/01/eleventh-circuit-overrules-fccs-one-to-one) |
| TCPA: opt-outs | Honor opt-out requests within a reasonable time, **max 10 business days** (in force). The "revoke-all" part (one opt-out stops all unrelated messages) is delayed to **Jan 31, 2027** | [Orrick Jan 2026](https://infobytes.orrick.com/2026-01-16/fcc-extends-robocall-consent-revocation-rule-waiver-to-january-2027/), [NatLawReview](https://natlawreview.com/article/breaking-fcc-pushes-back-tcpa-consent-revocation-rule-new-effective-date-now) |
| TCPA: courts vs FCC | *McLaughlin v. McKesson* (U.S. Supreme Court, June 20, 2025): district courts are not bound by FCC interpretations. A Fifth Circuit ruling (reported Mar 2026) questioned the FCC's written-consent requirement in that circuit. Result: rules differ by court, so keep the strictest standard | [Cooley](https://www.cooley.com/news/insight/2025/2025-07-01-mclaughlin-chiropractic-us-supreme-court-invites-new-era-of-tcpa-jurisprudence), [InfoLawGroup](https://www.infolawgroup.com/insights/2026/3/16/is-a-customer-giving-you-a-phone-number-enough-to-call-or-text-them-maybe-at-least-according-to-the-fifth-circuit) |
| Do Not Call | Business lines cannot be registered; most B2B sales calls are exempt from the TSR's DNC provisions | [FTC DNC FAQ](https://consumer.ftc.gov/articles/national-do-not-call-registry-faqs), [TSR guide](https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule) |
| **Telemarketing Sales Rule (2024 amendments)** | Misrepresentation bans now **cover B2B telemarketing**; new recordkeeping (call detail records from Oct 15, 2024; consent records; DNC compliance). Retention moved toward 5 years [UNVERIFIED for the general retention period] | [FTC Mar 2024](https://www.ftc.gov/news-events/news/press-releases/2024/03/ftc-implements-new-protections-businesses-against-telemarketing-fraud-affirms-protections-against-ai), [FTC Oct 2024 blog](https://www.ftc.gov/business-guidance/blog/2024/10/mark-your-calendars-telemarketers-sellers-october-15-telemarketing-sales-rules-record-store-day) |
| **Florida Telephone Solicitation Act** | Since May 2023: prior express written consent is needed for **unsolicited** sales calls made with an automated system that both selects **and** dials numbers; consent can be a checkbox or similar act | [McGuireWoods](https://www.mcguirewoods.com/client-resources/alerts/2023/5/pro-business-amendments-to-floridas-mini-tcpa-now-in-effect) |
| **CAN-SPAM** | Applies to B2B email; opt-out in 10 business days; physical address; no deceptive subject lines | [FTC guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) |
| **GLBA / FTC Safeguards Rule** | Covers non-bank "financial institutions" incl. **finders** (added 2021). Requires: a Qualified Individual, written risk assessment, encryption at rest and in transit, MFA, access controls, logging, training, vendor oversight, incident response plan, annual written report, pen test yearly + scans every 6 months (or continuous monitoring), **dispose of customer data within 2 years of last use** unless needed. Breach of ≥500 consumers' unencrypted data → notify FTC within 30 days (since May 2024). Firms with data on fewer than 5,000 consumers are exempt from some provisions. **Whether it applies to a purely commercial broker is not settled by the FTC page** (GLBA protects info about consumers); owners' SSNs and personal credit are still sensitive and lender agreements will expect security [applicability UNVERIFIED] | [FTC Safeguards guide](https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know), [FTC breach rule](https://www.ftc.gov/business-guidance/blog/2024/05/safeguards-rule-notification-requirement-now-effect) |
| **SBA loans** | Any agent/broker paid on a 7(a) or 504 loan is disclosed on SBA Form 159, signed by lender, applicant and agent | [SBA Form 159](https://www.sba.gov/document/sba-form-159-fee-disclosure-compensation-agreement) |

### 3.3 Enforcement against deceptive MCA and broker practices

| Case | What happened | Lesson for the desk | Source |
|---|---|---|---|
| **FTC v. Yellowstone Capital** (2020 complaint, Apr 2021 order) | Kept debiting accounts after payoff; misstated how much funding businesses would actually receive; misled on collateral and personal guarantees. $9.8M surrendered; must disclose fees and **net amount received**; must **monitor marketers/ISOs**, investigate complaints and drop non-compliant ones | Show **net-to-client** in every offer; expect lenders to audit brokers | [FTC release](https://www.ftc.gov/news-events/news/press-releases/2021/04/cash-advance-firm-pay-98m-settle-ftc-complaint-it-overcharged-small-businesses), [refunds](https://www.ftc.gov/enforcement/refunds/yellowstone-capital-refunds) |
| **NY AG v. Yellowstone** (Jan 22, 2025) | $1.065B judgment; $534M+ of debts cancelled; "MCAs" were really fixed-payment loans; executives banned from MCA | Product labels matter; don't sell a fixed-payment deal as "a percentage of sales" | [NY AG](https://ag.ny.gov/press-release/2025/attorney-general-james-announces-1-billion-settlement-predatory-lender) |
| **FTC v. RCG Advances (Richmond Capital)** | Misrepresented MCA terms; abusive collection incl. threats; RCG and owner banned from MCA; separate $20.3M judgment against Jonathan Braun | Only work with lenders with clean collection practices; it reflects on the broker | [FTC case page](https://www.ftc.gov/legal-library/browse/cases-proceedings/192-3252-rcg-advances-llc) |
| **FTC v. Seek Capital** (complaint Nov 2024; order Oct 2025, announced Nov 17, 2025) | A business-financing "broker" claimed special lender relationships and 0% APR, said "no upfront fees" then charged; violated FTC Act, **TSR**, and Consumer Review Fairness Act (gagged reviews). $48.28M judgment (partly suspended); permanent ban from business financing | Never claim lender relationships you don't have, never promise rates or approvals, no hidden fees, no review gag clauses, documented consent before billing | [FTC Nov 2025](https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc) |

### 3.4 Record keeping and data retention (summary)

- Keep lender disclosures and proof of transmission (with time) **at least 4 years** (NY 600.21 makes the financer keep them; brokers must supply the evidence) [link](https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text).
- Keep telemarketing records (call detail, consent, DNC) per the TSR; 5 years is the proposed/partly-adopted period [UNVERIFIED general period] [link](https://www.ftc.gov/news-events/news/press-releases/2024/03/ftc-implements-new-protections-businesses-against-telemarketing-fraud-affirms-protections-against-ai).
- Dispose of customer data within 2 years after last use **unless** a legal or business need (like the above) requires keeping it (Safeguards Rule) [link](https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know).
- Recommendation: per-record retention clock = the longest legal hold that applies, then automatic secure deletion, with a deletion log.

### 3.5 Questions for the lawyer packet

1. Does the FTC Safeguards Rule apply to Trifecta as a commercial-only broker, given owners' personal data?
2. Which states must Trifecta register in before brokering there (TX by Dec 31, 2026; VA; CT; MO), and does Utah's amended "broker" definition carry a duty?
3. Does Florida's advance-fee ban affect any Trifecta CRM/AI subscription sold to the same business that also uses the funding desk?
4. Is a California CFL broker licence needed for any loan products Trifecta places with CFL-licensed lenders?
5. Connecticut: what is in force now after PA 25-115 / HB 5211?
6. Louisiana HB 470: does any duty fall on brokers?
7. CPA referral partners: disclosure template that satisfies AICPA and Florida/California boards.
8. Cold-calling owners' cell phones: is manual dialing without written consent acceptable given the Fifth Circuit split and Florida's FTSA?

---

## 4. UI patterns worth taking (patterns only, no one's look)

Evidence on what users praise is **thin**: LendingWise has 72 Capterra reviews (4.6) and 3 on G2, where reviewers liked the pipeline, document cloud storage and direct emails to borrowers [Capterra](https://capterra.com/p/166706/LendingWise/reviews/), [G2](https://www.g2.com/products/LendingWise/reviews); Centrex reviewers mention customizability [G2 compare](https://www.g2.com/compare/centrex-software-vs-loanpro); Cloudsquare Broker has no public user reviews [Software Advice](https://www.softwareadvice.com/loan-origination/brokersuite-profile/). So the list below is mostly patterns vendors chose to lead with.

1. **One file, every role**: a single deal record that sales, processing, underwriting and the client portal all read, with role-based views ([LendingWise "One Loan File for Every Role"](https://www.lendingwise.com/)).
2. **Live pre-qual meter in intake**: guideline warnings as fields are typed ([LendingWise](https://www.lendingwise.com/)).
3. **"What's missing" stip checklist** at the top of every file and mirrored in the client portal ([Cloudsquare](https://www.cloudsquare.io/broker), [LendingWise](https://www.lendingwise.com/pricing/)).
4. **Scorecard card** for the bank analysis: true monthly revenue, ADB, NSFs, negative days, positions ([MoneyThumb](https://www.moneythumb.com/pricing/), [Ocrolus](https://docs.ocrolus.com/docs/consumer-analytics-1)).
5. **Ranked lender fit list** with the reason each lender is in or out ([Cloudsquare program management](https://www.cloudsquare.io/broker)).
6. **Decision inbox**: lender emails become structured offers and declines for a human to confirm ([Cloudsquare](https://www.cloudsquare.io/broker), [Heron](https://www.herondata.io/)).
7. **Side-by-side offer table** with net-to-client prominent ([Cloudsquare](https://www.cloudsquare.io/broker); net amount per [FTC Yellowstone order](https://www.ftc.gov/news-events/news/press-releases/2021/04/cash-advance-firm-pay-98m-settle-ftc-complaint-it-overcharged-small-businesses)).
8. **Client chooses the offer by link** and the contract generates ([LendSaaS Offer Links](https://www.lendsaas.com/)).
9. **Paydown bar and renewal radar**: progress to each lender's renewal threshold ([Cloudsquare](https://www.cloudsquare.io/broker), [YouLend](https://docs.youlend.com/docs/renewals-guide)).
10. **Promised vs paid commission ledger** ([Cloudsquare](https://www.cloudsquare.io/broker)).
11. **Client portal that shows "what you qualify for next"** ([Cloudsquare](https://www.cloudsquare.io/broker)).
12. **White-label portals on Trifecta's domain** ([LendingWise Elite](https://www.lendingwise.com/pricing/), [LendSaaS](https://www.lendsaas.com/)).

---

## 5. Marketing fluff to ignore

- "Best MCA software" lists written by vendors that rank themselves first (Cloudsquare's list, MCA Track's list, ConvergeHub's list) [Cloudsquare](https://cloudsquare.io/best-merchant-cash-advance-software-solutions/), [MCA Track](https://mca-track.com/best-mca-software/), [ConvergeHub](https://www.convergehub.com/blog/best-merchant-cash-advance-crms-for-brokers-and-funders/). ConvergeHub's star ratings have no stated source.
- Self-published accuracy numbers: "99+%" (Ocrolus), "99.9%" (MoneyThumb), "50% decrease in time-to-offer" (Heron customer story) [Ocrolus](https://www.ocrolus.com/pricing/), [Heron](https://www.herondata.io/competitor/others).
- Lender-count claims ("30 integrated lenders") with no list [Cloudsquare](https://www.cloudsquare.io/broker).
- "Industry-leading commissions", "commissions up to 19%" with no schedule [Kapitus](https://kapitus.com/partner/), [Greenbox](https://www.greenboxcapital.com/?p=3151).
- Lead-vendor conversion rates and "exclusive" claims with no basis [lead guide](https://master-kappa-lilac.vercel.app/guides/mca-leads-2025/).
- "AI-powered" with no stated output or metric (common across vendor pages above).
- GoHighLevel "funding" snapshots that are really credit-building funnels [example](https://credit-repair-snapshot-for-ghl.pages.dev/services/business-credit-building).
- Any promise of approvals, rates or "0% APR": that exact pitch got Seek Capital banned [FTC](https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc).

---

## 6. Recommended "complete funding desk" in build order

For a small Florida broker going direct to lenders. Rules built in everywhere: businesses only; consent recorded; **no SMS channel for funding at all**; email and calls only. (Recommendation.)

**Phase 1: Legal foundation (before the first direct deal)**
1. State rules table (§3.1) driving warnings and blocks: registration needed, advance-fee ban, disclosure handoff, auto-debit restriction.
2. Broker registrations register with renewal and bond reminders (Texas by Dec 31, 2026).
3. Consent ledger: who consented to what, how, when (email, calls, data sharing with lenders), with opt-outs honored inside 10 business days.
4. Security baseline (Safeguards-style): MFA, encryption, role permissions, access logs, retention clocks and secure deletion.
5. Ad and email footer with Trifecta's actual address and phone; CAN-SPAM opt-out.

**Phase 2: Core desk**
6. Intake + pre-qual form with live guideline warnings (time in business, monthly revenue, credit band, industry, state, positions).
7. Application with e-sign (application, authorizations, consent), pre-filled.
8. Client portal: application link, document upload with "what's missing" checklist, live status.
9. Stip engine: per-lender required documents, conditions to fund, reminders by email.
10. Bank-statement scrub via one vendor (start with MoneyThumb for published pricing, keep the interface open for Ocrolus/Heron): true revenue, ADB, NSFs, negative days, positions, fraud flag.

**Phase 3: Going direct with lenders**
11. Lender records: onboarding checklist, ISO/referral agreements on file with key terms extracted (points, clawback window, PSF cap, renewal pay), contacts.
12. Lender matrix and ranked matching with in/out reasons.
13. Multi-lender submission (email packages first, API where lenders offer it) with a per-lender status board.
14. Decision inbox: offers and declines from lender emails, human-confirmed; decline reason codes.
15. Side-by-side offer comparison with net-to-client, total payback, payment, term, factor/APR, holdback, fees, broker compensation; offer pick by link.
16. Disclosure handoff: store each lender's state disclosure, send unaltered, log time, return proof to lender; block offer presentation where required (NY, CA).

**Phase 4: Money**
17. Commission ledger: expected (from agreement terms) vs received per deal.
18. Splits and payouts to reps and referral partners; statements.
19. Clawbacks on early default, flowing down to splits; reinstatement on cure.
20. SBA Form 159 support when SBA is added.

**Phase 5: Retention and insight**
21. Renewal radar: paydown tracking against each lender's threshold; renewal pipeline; email/portal renewal reminder.
22. Lender scorecards (approval rate, speed, points paid vs promised, clawbacks) and Trifecta's own numbers as lenders see them (conversion ratio, loss ratio, early defaults).
23. Reports: pipeline, funded volume, close rate, average commission, by source, rep, lender.

**Phase 6: Growth**
24. Referral-partner portal (CPAs, bookkeepers, equipment vendors) with status-only views and the referral-fee disclosure.
25. Lead-source ROI incl. bought lists, with consent provenance per lead.
26. Optional: live bank connection (Plaid / DecisionLogic), DataMerch screening (if brokers are eligible), Ocrolus Encore sharing, white-label domain.

# Direct lender relationships for a small US funding broker, 2026

Research for the Trifecta CRM funding pack (Trifecta Funding, run by Dave Burgio with Renan). Today Trifecta hands complete files to a partner, Ashley, who submits them to lenders and keeps 40% of the client fee. Renan's goal (ROADMAP row F, 2026-10-09): deal with lenders directly, keep 100%, and have the CRM support it.
Date: 2026-10-08. Input brief: `C:/Users/Renan/Desktop/Funding/docs/PRODUCT-BRIEF.md`. Companion files: `broker-operations.md` (workflow, tools, KPIs) and `business-credit-and-personal-funding.md` in this folder. This file does not repeat them.

This file records what sources say. It is not legal or financial advice. Section 10 lists questions for counsel.

## 0. How to read this file

Basis tags (every fact carries one, with its URL):

| Tag | Meaning |
|---|---|
| V | Official or primary page fetched and read this session |
| S | Search-result excerpt only; page not read |
| 3P | Third party (law firm, trade press, accounting firm, vendor blog, broker marketing site). Written `V/3P` when fetched and read, `S/3P` when only an excerpt was seen |
| unverified | Could not confirm; kept only because it matters, with the gap stated |

Limits of this research:

- The fetch tool returns a model-written extraction of a page, not raw page text. Statements below are my paraphrase of those extractions. Re-read the primary page before relying on a fee, a licensing rule or an SBA rule. Exceptions read as full text: SBA Form 159 (from a bank-hosted PDF copy) and New York 23 NYCRR 600 (DFS PDF).
- Quotation is avoided on purpose. Figures and requirement lists are restated in plain words.
- Blocks and failures, none bypassed:
  - `ecfr.gov` (13 CFR part 103) redirected to an `unblock.federalregister.gov` challenge page. I did not follow it. SBA agent rules come from Form 159 text, SBA notices and a law-firm article instead.
  - The SBA-hosted Form 159 PDF returned 404 to the fetch tool. I read a bank-hosted copy of the 08-21 edition (its OMB expiry line reads 11/30/2024). SBA's site search lists a newer PDF dated 2022-02. The current edition must be checked.
  - SmartBiz's partner-program PDF returned 404 after redirect. Fundbox's broker help article rendered an error page. `bluevine.com/partner` returned 404. For these I only have search excerpts (tag S).
  - Reddit and broker forums were not used. All pain points come from lender pages, regulators, trade press and vendors. No first-hand broker testimony was collected.
- No lender API documentation was read, except Lendflow's developer page. The one lender API statement (Forward Financing) is a marketing line.
- Programs change. Every row is true as of 2026-10-08 and should carry a "last verified" date in the CRM.

## 1. Findings in brief

1. Four routes exist: direct ISO/broker agreement, referral-partner program, marketplace or aggregator (revenue share), and referral to a bank (SBA) lender with a fee disclosure form. Each pays differently and gives Trifecta different control of the client. See 2.1.
2. Numeric entry gates are published by only three of the lenders checked: OnDeck (2 years, $1M a month), Kapitus (1 year, $500,000 a month) and Forward Financing (6 months, $500K a month, 100+ submissions a month). Greenbox, Credibly, Direct Merchants, Ameris Equipment Finance, Celtic Bank and T Bank publish no volume gate. See 2.3.
3. Joining is mostly a form, an onboarding call and a signed agreement. The only stated times: Greenbox replies within 1 business day, Fora calls within 4 hours, Celtic Bank answers within about 48 hours. See 2.4.
4. Submission is by lender portal (Kapitus, Credibly, OnDeck, Direct Merchants, Biz2Credit, Fundbox), by online application (Ameris, Fora), or by emailed signed form (Greenbox). Only Forward Financing says deals can be submitted from a CRM through an API. Lendflow sells API access to a 75+ lender network. See 3.1.
5. Lender-stated commissions: up to 19% (Greenbox), up to 15 points (Ameris equipment), up to 1 point (T Bank, SBA and commercial). Third-party ranges conflict (2 to 5 points versus 8 to 12 points for MCA). No single market rate exists. See 4.
6. SBA loans are different. A broker or referral agent paid by the applicant or the lender must sign SBA Form 159. Contingent fees are not allowed. A lender-paid referral fee cannot be passed on to the applicant. Trifecta's model (client fee plus lender commission) needs counsel on SBA deals. See 4.6.
7. Licensing is a patchwork. California requires a Finance Lenders Law broker license, and that license covers brokering only to licensed finance lenders. Texas, Connecticut, Missouri and Virginia register brokers of sales-based financing. New York imposes duties on brokers without a license. See 5.
8. Consent: for consumer products the federal rule allows sharing with the consumer's consent or to process a transaction the consumer requested. The Safeguards Rule covers finders and brokers. A marketplace consent form (Lendio) shows the pattern to copy: named class of recipients, scope of data, credit-report permission, click-to-accept. See 5.4.
9. Lenders judge brokers too. Fora monitors the performance of funded deals as part of partner evaluation. Credibly states that clawed-back commission is returned when the deal is later repaid in full. Greenbox bans double funding and extra merchant fees. See 6 and 7.
10. No program was found for personal loans, consolidation loans, 0% cards or business credit cards that accepts a broker's file under an ISO-style agreement. One marketplace (Loanable) offers a 50/50 net-profit split for personal-loan referrals. Everything else on consumer products is unverified. See 2.6.

## 2. How brokers and ISOs get direct relationships

### 2.1 Four routes

| Route | What it is | Who holds the client | Pay shape | Example from sources | Basis and URL |
|---|---|---|---|---|---|
| Direct ISO / funding-partner agreement | Broker signs the lender's agreement, gets portal access, submits files and manages the client | Broker | Commission on funded amount, renewal commission, clawback, volume bonuses | Credibly funding partner (broker manages own client relationships); Kapitus sales partner; Forward Financing ISO; Ameris broker program | V https://www.credibly.com/partner/ ; V https://kapitus.com/partner/sales-partners/ ; V https://www.forwardfinancing.com/isos/ ; V https://equipmentfinance.amerisbank.com/broker-program-ef/ |
| Referral-partner program | Broker sends leads or clients; lender handles the application, servicing and client | Lender | Lower or flexible commission, no clawback detail found | Credibly referral partners (lender manages 100% of the process after the lead arrives); Kapitus referral partners; Celtic Bank referral partners | V https://www.credibly.com/partner/referral-partnerships/ ; V https://kapitus.com/partner/ ; V https://www.celticbank.com/referral-partners |
| Marketplace or aggregator | A third party holds many lender relationships; the broker plugs in | Shared | Revenue share with the aggregator; one source says 50/50 net profit | Lendflow (75+ lenders through one program, vendor claim); Loanable (50/50 split of net profit); Lendio (lender-side and embedded marketplace) | V/3P https://www.lendflow.com/post/why-lender-access-matters-for-business-loan-brokers ; V/3P https://www.loanableusa.com/blog/personal-loan-referral-program ; V https://www.lendio.com/partners |
| Referral to a bank / SBA lender | Broker refers a borrower to a bank lender; a fee, if any, is disclosed on SBA Form 159 | Lender (bank) | Referral fee, up to 1 point at T Bank; not disclosed at Celtic Bank | T Bank, Celtic Bank, Live Oak | V https://t.bank/business-loans/loan-broker-referral-program/ ; V https://www.celticbank.com/referral-partners ; V https://www.liveoak.bank/business-loans/sba-lenders/ |

Observation (derived): a "direct" relationship in the roadmap sense (keep 100% of the lender commission, manage the client) matches the first row. The second and third rows keep the lender or aggregator between Trifecta and the client, which changes who owns renewals. Assumption.

### 2.2 Program-by-program

Only what each page states. "Not stated" means the page I read did not say.

| Program | Type | What the page says about joining | Basis and URL |
|---|---|---|---|
| Kapitus Sales Partner | ISO / broker (MCA, term, other products) | Targets ISOs, brokers and consultants. Entry requirements listed (see 2.3). A 3 to 5 minute application collects owner details (including date of birth and last 4 digits of the SSN), company details (tax ID, time in business, number of sales staff) and lending experience (current lender relationships, monthly volume with MCA/short-term and Tier 1 lenders, anticipated monthly applications, two industry references). Has a submission and tracking portal with real-time updates, renewal commissions, volume bonuses and quarterly promotions. Commission rates and approval time not stated. | V https://kapitus.com/partner/sales-partners/ ; V https://kapitus.com/sales-partner-program/ |
| Kapitus Referral Partner / Equipment Provider Partner | Referral; equipment vendor | Separate programs. The referral page gives no requirements, rates or process. The equipment program is for manufacturers and dealers, not brokers. | V https://kapitus.com/partner/ ; V https://kapitus.com/partner/referral-partners/ |
| OnDeck (Enova) | Partner program: brokers, sales organizations, direct lenders, content publishers | Six listed criteria (see 2.3). Applicant confirms the criteria, then starts an application. Existing partners log in at `partners.ondeck.com`. Other partnership types go to `partners@ondeck.com`. Products shown: line of credit $6K to $200K (12, 18 or 24 months); term loan $5K to $400K (up to 24 months). Commission, API and approval time not stated. | V https://www.ondeck.com/partner |
| OnDeck partner portal | Submit and track | A self-serve portal where partners submit and track applications and monitor open loans. | S https://www.ondeck.com/partner |
| Credibly Funding Partner (broker) | Direct ISO | Three steps: submit a funding-partner request form, complete an onboarding call, then use the partner portal and offer calculator. Approvals as fast as 2 hours and funding as fast as 4 hours (lender claim). Working capital $25,000 to $600,000, 6 to 24 months; MCA $5,000 to $600,000, 3 to 24 months; minimum credit score 550 for both. The page states that commissions taken back are returned if the associated deals are repaid in full. Rates not stated. | V https://www.credibly.com/partner/funding-partner/ ; V https://www.credibly.com/partner/ |
| Credibly Referral Partner | Referral | Submit the form, hold an exploratory call to align the operating flow and work through contract terms, then send traffic or leads. Online partner portal; approval in as little as 4 hours; Credibly services the deal end to end. Rates not stated. | V https://www.credibly.com/partner/referral-partnerships/ |
| Forward Financing ISO | Direct ISO (revenue-based financing) | Contact via the "Partner with Us" page, `info@forwardfinancing.com` or 888-244-9099. Requirements: 6 months in business, $500K+ a month total B/C funding, 100+ submissions a month, secure site with privacy policy. States ISOs are independent contractors. Dedicated account manager. Commission not stated. | V https://www.forwardfinancing.com/isos/ |
| Fora Financial broker partner | Direct broker | Four stated expectations: consistent monthly submissions, quality files that move from approval to funding, ongoing performance of funded deals (monitored), compliance with legal and ethical standards (extra documents or certifications may be required). Sign-up form; a business development associate contacts the applicant within 4 hours. A lighter "Referral Partnership" exists. Rates not stated. | V https://www.forafinancial.com/partner-with-us/ |
| Greenbox Capital ISO | Direct ISO | Online application; the applicant prints, signs and emails it back. Needs EIN, ownership information and brokerage funding practices. Review within 1 business day. Commission up to 19% (lender claim). Brokers must not double-fund and must not charge the merchant additional fees. Funds $5,000 to $250,000; MCA, invoice factoring, collateral loans, lines of credit, small business loans. Relationship managers; help desk replies within 4 business-hours; new partners get priority status for up to 60 days. | V https://www.greenboxcapital.com/company/iso-program/ |
| Rapid Finance (broker program) | Direct broker | A contact form (company, contact, state, referral source), `brokerpartners@rapidfinance.com`, 866-978-3065. Commissions described only as strong. Other pages list factoring, asset-based lending and equipment-leasing partner programs, a partner portal, white-label offers and partner training (search excerpt). | V https://www.rapidfinance.com/partner-programs/business-finance-brokers/ ; S https://www.rapidfinance.com/partner-programs/ |
| Direct Merchants Funding ISO | Direct ISO (MCA) | Open to MCA brokers, ISOs, referral partners and funding professionals. A short application; deals go through a digital submission platform (upload, track, work with underwriting). Commission and requirements not stated. | V https://directmerchantsfunding.com/isos/ |
| Fundbox partner | Referral / embedded | A partner form. Page claims $65M of revenue-share payments to partners and 40+ partners. Referral tracking in a Partner Portal and an invite email to the referred merchant within an hour (search excerpt). A broker conduct list exists (search excerpt; see 5.3). | V https://fundbox.com/partners/ ; S https://help.fundbox.com/s/article/I-m-a-broker-Is-there-anything-I-should-keep-in-mind-when-referring-customers-to-Fundbox |
| Bluevine | Partner inquiry | Email `partnerinquiry@bluevine.com`. The help article names an Accountant Partner Program and gives no criteria. A search excerpt lists business loan marketplaces, equipment lease brokers and ISOs among partner types. | V https://support.bluevine.com/s/article/Can-I-become-a-partner-with-Bluevine ; S https://www.bluevine.com/partner |
| Ameris Bank Equipment Finance (formerly Balboa Capital) | Broker program, equipment | Sign the broker agreement, supply a voided check, a W-9 and a driver's license copy, get approved, then fund deals. Commission up to 15 points. Corporations only. Application-only up to $500,000 hard collateral and $350,000 soft collateral. One-hour decisions in business hours; same-day funding if approved. Online application, e-signature, Portal360. No volume gate stated. | V https://equipmentfinance.amerisbank.com/broker-program-ef/ |
| Celtic Bank referral partners | SBA and commercial bank referral | Online partner application; status email typically within 48 hours; each loan broker gets a dedicated business development officer; referring starts on approval. Fees called attractive, amounts not stated. Products: SBA 7(a) $350K to $5M, USDA B&I, Celtic Express $50K to $150K, equipment $100K to $3M, CAPLines $500K to $5M. | V https://www.celticbank.com/referral-partners |
| T Bank loan broker referral | SBA and commercial bank referral | For CPAs, financial advisors, consultants and similar professionals. Payouts up to 1 point on funded volume. Pre-qualification in as little as 2 days; answers in 48 hours. Form 159 not mentioned on the page. | V https://t.bank/business-loans/loan-broker-referral-program/ |
| Live Oak Bank | SBA lender | States it works with brokers, intermediaries and individuals on acquisitions, partner buyouts and real estate purchases. No submission, fee or Form 159 detail on the page. | V https://www.liveoak.bank/business-loans/sba-lenders/ |
| Biz2Credit partner / affiliate | Referral | Register in about 5 minutes. Partner earns a percentage of the funded amount (rate not stated). CRM dashboard for client progress. Targets a funding decision in 15 minutes and funds in under 24 hours. | V https://www.biz2credit.com/partners/affiliate-program |
| Lendio | Marketplace; lender-side and embedded financing | The partners page is aimed at banks, credit unions, CDFIs and alternative lenders and at platforms embedding a marketplace. It says compensation may be received from lenders and may affect offer placement. It mentions ingesting transaction data by API. A per-application referral figure ($125) appears in a search excerpt about a tax-credit referral program, not about loans. | V https://www.lendio.com/partners ; S https://market.partnerstack.com/page/lendio |
| Lendflow | Aggregator / API | Developer page says applications can be submitted through its API; going live requires a paid plan. A vendor article claims access to 75+ lenders through one program and says many lenders have become more selective about adding referral partners. | V https://www.lendflow.com/resources/developers ; V/3P https://www.lendflow.com/post/why-lender-access-matters-for-business-loan-brokers |
| Loanable | Marketplace for brokers and referrers (including credit repair specialists) | Says it is a marketplace, not a lender. 50/50 split of net profit, paid Mondays by ACH, no volume commitment, approval within 24 hours (its own blog, 2026-08-16). | V/3P https://www.loanableusa.com/blog/personal-loan-referral-program |
| SmartBiz | SBA referral | Search excerpt said partners received a 2% referral fee and the borrower a 2% packaging fee. The agreement PDF now returns 404. Treat as outdated. | S https://www.smartbizloans.com/assist/agreements/partner_program.pdf |
| Live Oak referral terms | SBA referral | A search excerpt said referral fees are paid within 30 days after the month of closing and funding, only for leads not already in talks with the bank. The excerpt came from a PDF hosted on a portfolio site. | unverified https://s3images.coroflot.com/user_files/individual_files/original_pdf_370540_ler3nxsdihjjvmxisemwwf5vu.pdf |
| SBA itself | Government | SBA has no broker program. A lender joins by contacting the district-office lender relations specialist. The SBA lender page says nothing about brokers. A borrower applies through a lender. | V https://www.sba.gov/partners/lenders ; V https://www.sba.gov/funding-programs/loans/7a-loans |

### 2.3 Entry requirements side by side

| Requirement | OnDeck | Kapitus | Forward Financing | Fora | Greenbox | Ameris Equipment | Others |
|---|---|---|---|---|---|---|---|
| Time in business | 2+ years | 1 year | 6 months | Not stated | Not stated | Not stated | Credibly, Direct Merchants, Celtic, T Bank: not stated |
| Monthly funding volume | $1M+ ACH/MCA A-paper | $500,000 new business funding | $500K+ total B/C funding, 100+ submissions | "Consistent" (no number) | Not stated | Not stated | Balboa vendor program: $300,000+ monthly (vendors, not brokers; search excerpt) |
| Insurance (E&O) | Business insurance, general or professional | Professional liability | Not stated | Not stated | Not stated | Not stated | Not stated |
| Website | Encrypted site, privacy policy | Secure site, privacy policy | Secure site, privacy policy | Not stated | Not stated | Not stated | Not stated |
| Conduct | Ethical fiscal practices | Ethical and responsible fiscal conduct | Not stated | Legal, ethical and compliance standards; extra documents possible | No double funding; no extra merchant fees | Not stated | Fundbox: conduct list (5.3) |
| Location | US | US | Not stated | Not stated | Not stated | Not stated | |
| Identity / background | Not stated | Owner date of birth and last 4 of SSN; two industry references | Not stated | Not stated | EIN, ownership information | Voided check, W-9, ID copy | |
| Basis and URL | V https://www.ondeck.com/partner | V https://kapitus.com/partner/sales-partners/ ; V https://kapitus.com/sales-partner-program/ | V https://www.forwardfinancing.com/isos/ | V https://www.forafinancial.com/partner-with-us/ | V https://www.greenboxcapital.com/company/iso-program/ | V https://equipmentfinance.amerisbank.com/broker-program-ef/ | S https://balboacapital.com/?p=67886 |

No page I read states a licensing requirement, a criminal-background-check rule or a minimum insurance limit for a broker. Background checks are inferred only from the identity data collected (Kapitus, Greenbox, Ameris). Licensing and background checks: unverified as lender requirements. For SBA loans a lender must check that an agent is not debarred in SAM.gov (SBA Form 159 instructions, V, see 4.6).

Derived (assumption): the first lenders Trifecta can join are those without a published numeric gate (Credibly, Greenbox, Direct Merchants, Ameris Equipment, Celtic Bank, T Bank, Fora). OnDeck, Kapitus and Forward need a track record. The CRM should record Trifecta's own trailing volume so it knows when a gate is met.

### 2.4 Approval and onboarding time

| Program | Stated time | Basis and URL |
|---|---|---|
| Greenbox Capital | Reply within 1 business day | V https://www.greenboxcapital.com/company/iso-program/ |
| Fora Financial | Business development associate contacts the applicant within 4 hours | V https://www.forafinancial.com/partner-with-us/ |
| Celtic Bank | Status email typically within 48 hours | V https://www.celticbank.com/referral-partners |
| Loanable | Approval within 24 hours | V/3P https://www.loanableusa.com/blog/personal-loan-referral-program |
| Biz2Credit | Registration in as little as 5 minutes | V https://www.biz2credit.com/partners/affiliate-program |
| Kapitus | Application takes 3 to 5 minutes; approval time not stated | V https://kapitus.com/sales-partner-program/ |
| Credibly, OnDeck, Forward, Ameris, Rapid, Direct Merchants, Bluevine, Fundbox | Not stated on the pages read | V (pages listed in 2.2) |

For banks and SBA lenders, Form 159 and lender credit approval add steps. No time was found for becoming an SBA lender's referral partner beyond Celtic Bank's 48 hours.

### 2.5 Agreements that get signed

| Agreement | What sources say | Basis and URL |
|---|---|---|
| ISO / broker / funding-partner agreement | Ameris requires a signed broker agreement before funding. Greenbox uses a signed application. Credibly's referral path includes a call on contract terms. The lender sets commission, clawback, conduct and fee rules in it. | V https://equipmentfinance.amerisbank.com/broker-program-ef/ ; V https://www.greenboxcapital.com/company/iso-program/ ; V https://www.credibly.com/partner/referral-partnerships/ |
| Referral agreement | Celtic, T Bank, Biz2Credit and Kapitus offer referral programs. The agreement text was not published on the pages read. | V https://www.celticbank.com/referral-partners (others as in 2.2) |
| Typical clauses | A commercial-finance referral network lists: commission or revenue share, referral ownership and prospect-protection period, non-circumvention, clawback, independent-contractor status. It gives 2 to 5 points for MCA and working capital and 1 to 3 points for equipment. | V/3P https://commercialfinancereferrals.com/commercial-lending-iso-program |
| Independent contractor | Forward Financing states ISOs and Forward are independent contractors with no affiliation. | V https://www.forwardfinancing.com/isos/ |
| Non-circumvention, prospect protection | Defined in the 3P source above. No lender page read states its own term or duration. Duration of any lender's non-circumvention or prospect protection: unverified. | unverified |
| Anti-stacking | Sample "stacking prohibited" clause: a merchant may not take other advances against its future receipts while a lender's advance is open. | S/3P https://www.lawinsider.com/clause/stacking-prohibited |
| Non-solicit (payments industry sample) | A processor-ISO non-solicit of 18 months after termination appears in a sample. It is from card processing, not lending. Do not assume it applies to lenders. | S/3P https://greensheet.com/emagazine&article_id=1816 (one of several Green Sheet results; exact page not confirmed) |
| SBA Form 159 | Fee Disclosure and Compensation Agreement. Required whenever an agent is paid by the applicant or the SBA lender; signed by the lender, the applicant and the agent; one form per agent. | V (bank-hosted copy of the SBA form, 08-21 edition) https://midpennbank.com/content/uploads/2021/11/SBA-Form-159-updated_508-FINAL-11.22.2021.pdf ; S https://www.sba.gov/document/sba-form-159-fee-disclosure-compensation-agreement |
| Marketplace consent documents | Terms of Application and Credit Gathering Authorization (client-side). See 5.4. | V https://www.lendio.com/agreements/terms-of-application ; V https://www.lendio.com/agreements/credit-gathering-auth |

### 2.6 Coverage by Trifecta product

| Product | Direct route found | Gap |
|---|---|---|
| Business lines of credit | Credibly (network lines up to $300,000, per its FAQ); OnDeck LOC $6K to $200K; Fundbox and Bluevine partner forms; Celtic CAPLines | OnDeck gate is $1M a month. Credibly FAQ read at V https://www.credibly.com/resources/faq/ |
| Term loans | OnDeck $5K to $400K; Credibly long-term $50,000 to $10 million through partners; Celtic Express $50K to $150K; T Bank; Biz2Credit | |
| SBA loans | Celtic (7(a), CAPLines), T Bank (7(a), 504), Live Oak (broker mention only) | Fee terms undisclosed at Celtic and Live Oak. Form 159 applies |
| Equipment financing | Ameris Equipment (up to 15 points), Credibly equipment $10,000 to $10 million through partners, Kapitus equipment program (vendors only) | Balboa and Crest vendor programs are for vendors (S) |
| Revenue-based financing / MCA | Kapitus, Credibly, Forward, Fora, Greenbox, Direct Merchants, Rapid, Fundbox | Wide range of gates and commissions |
| Business credit cards | No broker or ISO program found. Issuer referral programs found in a search are customer referral programs (a cardholder refers a friend). | unverified for brokers. FTC enforcement against a card-procurement firm exists (5.3) |
| Personal loans | Loanable marketplace (50/50 net profit split, credit repair specialists named). LendingClub has a customer referral reward only. | No lender ISO-style program found |
| Consolidation loans | Same as personal loans | unverified |
| 0% cards | None found | unverified |

Sources: S https://thepointsguy.com/guide/refer-friends-earn-miles-points-or-cash/ (issuer consumer referral programs); S https://refer.lendingclub.com/zones/terms (LendingClub customer referral); 3P https://uppromote.com/affiliate-programs/upstart/ (an affiliate directory lists Upstart at 1.4% of funded loans; not an official page); S https://ir.upstart.com/news-releases/news-release-details/upstart-announces-availability-upstart-referral-network (Upstart's referral network is for banks and credit unions, not brokers).

## 3. How applications are submitted

### 3.1 Methods by program

| Program | Portal | Email / form | API | Basis and URL |
|---|---|---|---|---|
| Kapitus | Submission and tracking portal, real-time updates | Not stated | Not stated | V https://kapitus.com/partner/sales-partners/ |
| OnDeck | Self-serve partner portal (submit, track) | Not stated | Not stated | S https://www.ondeck.com/partner ; V (login at `partners.ondeck.com`) https://www.ondeck.com/partner |
| Credibly | Partner portal with deal pipeline and offer calculator | Not stated | Not stated | V https://www.credibly.com/partner/funding-partner/ |
| Forward Financing | Pipeline management, auto-generated electronic documents | Not stated | Submit deals from a CRM via API (marketing statement; docs not read) | V https://www.forwardfinancing.com/isos/ |
| Fora Financial | Online application | Not stated | Not stated | V https://www.forafinancial.com/partner-with-us/ |
| Greenbox | Not stated | Signed application returned by email; help desk | None mentioned | V https://www.greenboxcapital.com/company/iso-program/ |
| Direct Merchants Funding | Digital submission platform | Not stated | Not stated | V https://directmerchantsfunding.com/isos/ |
| Ameris Equipment | Online application, Portal360, e-signature | Not stated | Not stated | V https://equipmentfinance.amerisbank.com/broker-program-ef/ |
| Biz2Credit | CRM dashboard for client progress | Referral submission | Widget integration | V https://www.biz2credit.com/partners/affiliate-program |
| Fundbox | Partner Portal tracks referrals | Referred merchant gets an invite email within an hour | Embedded API for platforms (not broker-specific) | S https://help.fundbox.com/s/article/I-m-a-broker-Is-there-anything-I-should-keep-in-mind-when-referring-customers-to-Fundbox ; V https://fundbox.com/partners/ |
| Lendflow (aggregator) | Hosted marketplace | Not stated | API for submitting applications; paid plan to go live | V https://www.lendflow.com/resources/developers |
| Celtic Bank, T Bank, Live Oak (SBA) | Not stated | Referral by partner application, then referral to the development officer | None mentioned | V https://www.celticbank.com/referral-partners ; V https://t.bank/business-loans/loan-broker-referral-program/ |
| SBA loans generally | Borrower applies through a participating lender, which submits to SBA; Form 1919 goes to the lender | Not applicable | Not applicable | V https://www.sba.gov/funding-programs/loans/7a-loans ; V https://legacy.sba.gov/document/sba-form-1919-borrower-information-form |

Takeaways (derived):
- A multi-lender CRM cannot assume APIs. Plan for three channels per lender: portal (manual entry or upload), email package, and API where it exists. The CRM tracks the channel and the credential location, and a human marks "submitted" for portal and email lenders. Assumption.
- A lender's portal is the lender's record of the deal. The CRM keeps its own copy of status, because status otherwise lives in portal logins and inboxes (the brief's stated pain).

### 3.2 The standard application and document package

| Item | What lenders ask | Basis and URL |
|---|---|---|
| Short application | Fora: a basic online application. Kapitus partner form asks for owner data. Greenbox: a signed ISO application returned by email. | V https://www.forafinancial.com/requirements/ ; V https://www.greenboxcapital.com/company/iso-program/ |
| Bank statements | Fora: 3 recent months. Credibly: past 3 to 4 months of bank and credit card statements. | V https://www.forafinancial.com/requirements/ ; V https://www.credibly.com/resources/faq/ |
| Identity | Credibly: government photo ID copy, personal SSN, business tax ID. | V https://www.credibly.com/resources/faq/ |
| Business documents | Credibly: business lease copy; business tax returns for financing of $150,000 and up. | V https://www.credibly.com/resources/faq/ |
| Voided check | Ameris requires a voided check from the broker. A voided check from the merchant is not stated on the pages read. | V https://equipmentfinance.amerisbank.com/broker-program-ef/ |
| Credit check | Fora does a soft credit check at initial review. Lender policies differ on hard pulls. | V https://www.forafinancial.com/requirements/ |
| Minimum applicant criteria | Fora: 6+ months in business, FICO 570+, $240,000+ annual revenue, business checking, US, no open bankruptcy. Credibly: 6 months, $20,000+ average monthly deposits, 550+ score for most products; higher for equipment (1+ year, $25k+ monthly revenue) and long-term loans (2+ years, $500k+ annual). | V https://www.forafinancial.com/requirements/ ; V https://www.credibly.com/resources/faq/ |
| SBA | Borrower Information Form (SBA Form 1919) goes to the lender; Personal Financial Statement (SBA Form 413) is used for 7(a) and 504; the lender sets the rest. | V https://legacy.sba.gov/document/sba-form-1919-borrower-information-form ; V https://legacy.sba.gov/document/sba-form-413-personal-financial-statement ; V https://www.sba.gov/funding-programs/loans/7a-loans |
| Consent | Authorization to share data and to pull credit (see 5.4). | V https://www.lendio.com/agreements/credit-gathering-auth |

Document needs by product and the broker workflow are also in `broker-operations.md` section 2.2.

## 4. Commission structures

### 4.1 Lender-stated (official pages)

| Lender | Statement | Basis and URL |
|---|---|---|
| Greenbox Capital | ISO commissions up to 19% | V https://www.greenboxcapital.com/company/iso-program/ |
| Ameris Equipment Finance | Up to 15-point commissions | V https://equipmentfinance.amerisbank.com/broker-program-ef/ |
| T Bank | Payouts up to 1 point on funded volume (SBA and commercial) | V https://t.bank/business-loans/loan-broker-referral-program/ |
| Kapitus | Commissions on renewals, volume-based bonuses, quarterly promotions; rates not published | V https://kapitus.com/partner/sales-partners/ |
| Credibly | Commission described as leading the industry; flexible structures for referral partners; rates not published | V https://www.credibly.com/partner/ |
| Biz2Credit | A percentage of the funded amount; rate not published | V https://www.biz2credit.com/partners/affiliate-program |
| Fundbox | Revenue share; $65M paid to partners; rate not published | V https://fundbox.com/partners/ |
| Celtic Bank | Fees described as attractive; amounts not published | V https://www.celticbank.com/referral-partners |
| OnDeck, Forward, Fora, Rapid, Direct Merchants | Not published on the pages read | V (pages in 2.2) |
| SmartBiz (outdated) | 2% referral fee plus 2% packaging fee charged to the borrower | S https://www.smartbizloans.com/assist/agreements/partner_program.pdf |
| Bluevine accountant program | Bonuses up to $300 per funded account | S https://www.bluevine.com/partner/accountants |
| Fora affiliate (publishers) | 3.2% of funded transactions on an affiliate network listing; not the ISO program | S https://www.flexoffers.com/affiliate-programs/fora-financial-affiliate-program |

### 4.2 Industry sources (labelled, not official)

| Statement | Basis and URL |
|---|---|
| MCA and working capital: 2 to 5 points; equipment: 1 to 3 points | V/3P (commercial-finance referral network) https://commercialfinancereferrals.com/commercial-lending-iso-program |
| Brokers typically earn 1% to 3% of funded loan amounts as lender commission; payout structures include upfront, residual and performance tiers | V/3P (vendor blog, 2026-08-23) https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao |
| First-position revenue-based financing: 8 to 12 points on $15K to $250K files, up to 15 points for top brokers; renewals 2 to 5 points; clawback windows 30 to 90 days; business-loan referral programs 1% to 5%; one point equals 1% of funded amount | S/3P (broker-marketing sites, excerpts only) https://elitefunders.com/resources/business-loan-broker-commission/ ; https://mcadirectory.io/blog/how-to-start-mca-brokerage-2026 |
| An example of a typical 10% commission on a $100,000 MCA deal | V/3P (industry newsletter, 2021-08-28, updated 2022-11-20) https://www.funderintel.com/post/power-of-attorney-making-a-comeback-also-whats-new-with-clawbacks-and-psfs |
| Marketplace "Fundera" 2% to 5% of loan amount, lender-paid | V/3P, cited in `broker-operations.md` section 1 (https://merchantmaverick.com/?p=27357); not re-read here |
| SBA referral fees of up to 2 points are the subject of an industry webinar (2025-11-05) | V/3P (trade publication) https://colemanreport.com/what-brokers-need-to-know-from-sba-lenders-to-earn-up-to-2-points-referral-fee-11-5/ |

The ranges conflict: 2 to 5 points and 8 to 12 points are both given for MCA. The lender-stated ceilings (19%, 15 points) sit above both. Use the number in the signed agreement, not a market figure. Record the agreement's number per lender, product and position.

### 4.3 Upfront, residual, renewal

- A broker is paid when the deal funds and the funder confirms the amount. An accounting firm advises booking income at funding, not at cash receipt. V/3P (2026-07-15) https://iandsaccountingsvcs.com/blog/mca-broker-iso-commission-accounting
- "Residual" in lending appears mainly as renewal commission, not as a monthly percentage. Kapitus pays commissions on renewals (V https://kapitus.com/partner/sales-partners/). A Credibly search excerpt mentions benefits for partners focused on renewals (S https://www.credibly.com/partner/funding-partner/). Renewal rates by lender: unverified.
- Sub-broker splits: book gross commission as income and the split as a separate expense and payable. V/3P https://iandsaccountingsvcs.com/blog/mca-broker-iso-commission-accounting

### 4.4 Clawbacks

| Statement | Basis and URL |
|---|---|
| Credibly says commissions taken back are returned if the associated deals are later repaid in full | V https://www.credibly.com/partner/funding-partner/ |
| Industry newsletter: the average clawback window is about 30 days; 60 days is described as extreme; some funders have dropped clawbacks. Article from 2021, updated 2022; may be out of date. | V/3P https://www.funderintel.com/post/power-of-attorney-making-a-comeback-also-whats-new-with-clawbacks-and-psfs |
| Clawbacks apply when a merchant defaults within 30 to 90 days; recommended practice: reverse income on clawback and hold a reserve from historical rates | V/3P https://iandsaccountingsvcs.com/blog/mca-broker-iso-commission-accounting |
| A sample ISO agreement (payments industry) requires the agent to repay half of commissions if the merchant defaults between day 31 and day 45. Not a lending lender. | S/3P https://greensheet.com/emagazine&article_id=3033 (one of several Green Sheet results; exact page not confirmed) |
| A lending referral network lists clawback as a standard agreement term | V/3P https://commercialfinancereferrals.com/commercial-lending-iso-program |

Clawback windows for the specific lenders above: unverified. The agreement controls.

### 4.5 Fees charged to the client on top of lender commission

- Greenbox: brokers must not charge the merchant additional fees. V https://www.greenboxcapital.com/company/iso-program/
- An industry newsletter reports "professional service fees" (PSF) charged to merchants: one ISO agreement capped PSF at 5% and could terminate the partner for exceeding it; many ISOs charge up to 10% on top of a 10% commission. The newsletter described the layered fees as a merchant harm. V/3P (2021, updated 2022) https://www.funderintel.com/post/power-of-attorney-making-a-comeback-also-whats-new-with-clawbacks-and-psfs
- New York requires the financer to tell the recipient in writing how and by whom the broker will be paid (23 NYCRR 600.21(f)). V https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text
- The brief's model charges a client fee of about 10% after funding and also receives the lender commission. `broker-operations.md` section 1 records that no fetched source describes this as a norm. The sources here show three limits: a lender may ban extra fees (Greenbox), a state may require compensation disclosure (New York), and SBA bars paying an agent from both sides for the same service (4.6).

### 4.6 SBA loans: agent compensation

| Rule | Basis and URL |
|---|---|
| Form 159 is required whenever an agent is paid by the applicant or the SBA lender to help with the loan application. The lender, applicant and agent each sign. One form per agent. | V (SBA form text) https://midpennbank.com/content/uploads/2021/11/SBA-Form-159-updated_508-FINAL-11.22.2021.pdf |
| Services that must be disclosed: loan packaging, financial statement preparation for the loan, and consulting, broker or referral services paid by the applicant or the lender. | V (same form) |
| SBA does not allow contingency fees (fees paid only if the loan is approved) or charges for services not reasonably necessary for the application. | V (same form) |
| An agent may not be paid by both the applicant and the SBA lender for the same service. An agent employed by the lender must be paid by the lender and the fee cannot pass to the applicant. | V (same form) |
| Total agent compensation over $2,500 must be itemized (explanation of work; hourly rate or percentage of the loan) with supporting documents. Fees by the same agent are added together for the threshold. | V (same form) |
| The lender must confirm the agent is not debarred or excluded (SAM.gov) and must tell the applicant in writing that using an agent is not required. | V (same form) |
| The lender keeps the original and uploads a copy to SBA's Capital Access Financial System (7(a): within two Form 1502 reporting cycles; 504: within 30 days after the debenture funds). | V (same form) |
| False statements on the form can bring criminal liability under 18 U.S.C. 1001; violations can lead SBA to suspend the right to do business with SBA. | V (same form) |
| A law-firm article (2026-07-08) adds: a percentage-based fee paid by the applicant is capped at $30,000; flat or contingent fees are not permitted for applicants; lender-paid referral fees cannot be passed to the applicant. Confirm the cap against the SOP. | V/3P https://starfieldsmith.com/2026/07/best-practices-working-with-referral-agents/ |
| SOP 50 10 8.1 takes effect on October 1, 2026 and replaces 50 10 8. The notice page lists no agent-fee change. | V https://legacy.sba.gov/document/information-notice-5000-880695-issuance-sop-50-10-81 |
| SOP 50 10 8 took effect June 1, 2025 per a lender blog; an SBA search excerpt gives May 29, 2025 for the technical-update issuance. | V https://www.liveoak.bank/blog/navigating-the-sbas-new-sop-50-10-8 ; S https://www.sba.gov/document/information-notice-5000-868665-issuance-sop-50-10-8-technical-updates |

## 5. Licensing and compliance of direct brokering

### 5.1 California Financing Law (CFL)

| Fact | Basis and URL |
|---|---|
| The CFL requires licensing of finance lenders and brokers making and brokering consumer and commercial loans, with listed exceptions. Statute: Financial Code section 22000 and following. | V https://dfpi.ca.gov/regulated-industries/california-financing-law/ |
| A broker is anyone in the business of negotiating or performing any act as broker in connection with loans made by a finance lender. A broker license is required. | V https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/ |
| Applicants must keep a minimum net worth of at least $25,000 and a $25,000 surety bond; applications go through NMLS; regulations are at 10 CCR section 1404 and following. | V https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/ |
| A broker license authorizes brokering loans to licensed finance lenders only. It does not authorize brokering to other lenders. The FAQ notes a broker brokering real estate loans to a lender not licensed under the CFL may also need a Real Estate Law license. | V https://dfpi.ca.gov/regulated-industries/california-financing-law/california-finance-lenders-license-frequently-asked-questions/ ; V https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/ |
| Commercial loans below $5,000 are treated as consumer loans for CFL purposes. | S https://dfpi.ca.gov/regulated-industries/california-financing-law/california-finance-lenders-license-frequently-asked-questions/ |
| Commercial financing disclosures (SB 1235): a "provider" who extends a specific offer must give six disclosures (funds provided, total dollar cost, term, payment method and amount, prepayment, and, through January 1, 2024, an annualized rate). The recipient signs before the provider finalizes. The DFPI page does not mention brokers. | V https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/california-financing-law-commercial-financing-disclosures/ |
| SB 362 (Chapter 352, Statutes of 2025) took effect January 1, 2026. It limits misleading use of "interest" and "rate" and requires "APR" in set circumstances. | S https://infobytes.orrick.com/2025-10-17/california-strengthens-commercial-financing-laws/ ; S https://legiscan.com/CA/text/SB362/2025 |
| Real-estate and mortgage brokering is outside this file. | n/a |

Open point for counsel: many SBA lenders and community banks are not licensed finance lenders. A California broker license does not cover brokering to them (above). What Trifecta needs for California clients and bank lenders is unverified.

### 5.2 Other states that name brokers

| State | What is stated | Basis and URL |
|---|---|---|
| Texas | HB 700 added Finance Code Chapter 398. Providers and brokers of commercial sales-based financing must register with the OCCC through NMLS (applications open September 1, 2026). Registration deadline December 31, 2026, annual renewal by January 31; OCCC rules effective July 9, 2026; transaction records must be kept. No de minimis exemption is reported. | V https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/ ; S https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf ; V/3P https://www.alstonconsumerfinance.com/commercial-financing-disclosure-requirements-exemptions/ |
| Connecticut | Providers and commercial financing brokers had to register by October 1, 2024 through NMLS (forms MU1 and MU2). Statutes 36a-861 to 36a-872. A broker is a person who, for compensation, offers or offers to obtain commercial financing for a recipient. Covers sales-based financing up to $250,000. The deadline, NMLS forms and statute range were read on the page; the broker definition and the $250,000 limit come from a search excerpt of the same Department of Banking pages. | V https://portal.ct.gov/dob/consumer-credit-licensing-info/consumer-credit-licensing-information/commercial-financing-provider-or-broker-registration-information ; S same site |
| Missouri | RSMo 427.300: a broker must register with the Division of Finance and hold a $10,000 surety bond; $100 initial and $50 renewal fee; renew by January 31. Effective August 28, 2025 per the revisor page (a law-firm article gives February 28, 2025; conflict). | V https://revisor.mo.gov/main/OneSection.aspx?section=427.300 ; V/3P https://www.alstonconsumerfinance.com/commercial-financing-disclosure-requirements-exemptions/ |
| Virginia | Sales-based financing providers register with the State Corporation Commission under Chapter 22.1 of Title 6.2; the SCC keeps a list that includes brokers; 67 provider registrations at 2025-12-31. | S https://www.scc.virginia.gov/regulated-industries/bureau-of-financial-institutions/application-forms/ ; V/3P https://www.alstonconsumerfinance.com/commercial-financing-disclosure-requirements-exemptions/ |
| New York | No license. The Commercial Finance Disclosure Law regulation (23 NYCRR 600) defines a broker as anyone other than the financer, the recipient or the recipient's agent who, for a fee, commission or other consideration, takes part in a financing negotiation, advises on options, helps prepare applications, contacts the financer for the recipient, gathers or delivers documents, relays decisions, or obtains signatures. Duties (600.21): the broker must pass the financer's disclosures to the recipient unaltered before communicating a specific offer; the broker must give the financer evidence of transmission with the time; the financer must tell the recipient in writing how and by whom the broker is paid; financers keep transmission evidence four years. | V https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text |
| Utah | Registration (NMLS) applies to providers: $300 initial, $200 renewal, no bond; exemptions include five or fewer transactions in 12 months and transactions over $1,000,000. The FAQ does not mention brokers. A broker is defined in the statute (search excerpt). Whether brokers must register: unverified. | V https://dfi.utah.gov/wp-content/uploads/sites/29/2026/02/FAQs-Commercial-Financing-Registration-and-Disclosure-Act.pdf ; V https://dfi.utah.gov/non-depository/commercial-financing/ ; S https://le.utah.gov/xcode/Title7/Chapter27/C7-27_2022050420220504.pdf |
| Florida, Georgia, Kansas, Louisiana | A law-firm survey (2026-01-12) did not name broker-specific provisions for them. Broker-marketing sites say otherwise for some. Not relied on. | V/3P https://www.alstonconsumerfinance.com/commercial-financing-disclosure-requirements-exemptions/ |

Scope reminder: the registration laws above are written for commercial sales-based financing (MCA-type). They may not reach term loans, SBA loans, cards or consumer loans. Which products each state covers: unverified; counsel.

### 5.3 Federal rules and enforcement relevant to a broker

| Topic | What is stated | Basis and URL |
|---|---|---|
| Telemarketing Sales Rule, advance fees | 16 CFR 310.4(a)(4) bars requesting or taking a fee before obtaining a loan when the seller guaranteed or represented a high likelihood of getting or arranging it. Applies to telemarketing. The brief's fee is taken after funding. | S https://www.law.cornell.edu/cfr/text/16/310.4 ; V (cited in `broker-operations.md` section 8) https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule |
| FTC v. Seek Capital | Complaint (2024-11-15): telemarketers sold "lines of credit"; the firm applied for many personal credit cards in owners' names without their knowledge; charged 10% of total card amounts plus an early-termination fee up to $995; harm over $37 million. Settlement (2025-11-17): permanent ban from offering credit, loans, business financing, debt relief or credit repair; judgment $48,280,328 (partly suspended); bars billing without documented informed consent. | V https://www.ftc.gov/news-events/news/press-releases/2024/11/ftc-takes-action-against-bogus-business-finance-scheme-seek-capital-costing-small-business-owners ; V https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc |
| FTC red flags in small-business financing | Hidden fees deducted from proceeds, undisclosed personal guarantees, unauthorized withdrawals, collection threats. | V https://www.ftc.gov/business-guidance/blog/2020/06/looking-small-business-financing-read-first |
| Broker conduct required by a lender (Fundbox) | Do not pose as a Fundbox employee; no autodialed calls to cell phones without prior consent; no pre-recorded or artificial voices; no calls to numbers on do-not-call lists or outside 8am to 9pm local time; no overpromising approval; no discrimination on protected traits. | S https://help.fundbox.com/s/article/I-m-a-broker-Is-there-anything-I-should-keep-in-mind-when-referring-customers-to-Fundbox |
| Consumer-loan brokering | A marketplace blog says consumer lending brings TILA, state usury caps and licensing regimes for consumer-loan brokering, and that referral partners must disclose compensation. Self-interested source. | V/3P https://www.loanableusa.com/blog/personal-loan-referral-program |
| State loan-broker and credit-services laws for personal and consolidation loans | Not researched to a usable level. | unverified |

### 5.4 GLBA, consent and sharing a client's data with lenders

| Topic | What is stated | Basis and URL |
|---|---|---|
| Who is a "financial institution" | Regulation P (CFPB's GLBA privacy rule) defines it by activities that are financial in nature, and its examples include brokering loans. | V https://www.consumerfinance.gov/rules-policy/regulations/1016/3/ |
| Who is a "consumer" | An individual who obtains a financial product primarily for personal, family or household purposes. Derived from that definition: business-purpose loans fall outside the privacy rule's consumer definition, but a guarantor's or sole proprietor's personal data may raise a mixed case (assumption; counsel). | V https://www.consumerfinance.gov/rules-policy/regulations/1016/3/ |
| Sharing with a lender to process a requested product | 12 CFR 1016.14(a)(1) exempts disclosure needed to service or process a financial product the consumer requests or authorizes from notice and opt-out. | V https://www.consumerfinance.gov/rules-policy/regulations/1016/14/ |
| Sharing with consent | 12 CFR 1016.15(a)(1) permits disclosure with the consent or at the direction of the consumer, if not revoked. | V https://www.consumerfinance.gov/rules-policy/regulations/1016/15/ |
| Opt-out and notices | Sharing outside the exceptions needs an initial notice and an opt-out (1016.4, 1016.7, 1016.10). | V https://www.consumerfinance.gov/rules-policy/regulations/1016/6/ |
| Safeguards Rule (FTC) | Covers financial institutions under FTC jurisdiction, including mortgage brokers and "finders" who bring buyers and sellers together. Required: a Qualified Individual, a written risk assessment, access controls, encryption in transit and at rest, multi-factor authentication, secure disposal, monitoring, change management and an incident response plan. Notify the FTC within 30 days of discovering unauthorized access to unencrypted information of 500 or more consumers. Entities holding information on fewer than 5,000 consumers are exempt from some provisions. | V https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know |
| Credit reports (FCRA) | A report may be obtained on the consumer's written instructions (1681b(a)(2)), for a credit transaction involving the consumer (a)(3)(A), or for a legitimate business need in a business transaction the consumer starts (a)(3)(F). | V/3P https://www.law.cornell.edu/uscode/text/15/1681b |
| How a marketplace captures consent | Lendio's Terms of Application: Lendio may share all information and documents, except consumer credit reports, with "Recipients" (lenders) to fulfil the applicant's requests; compensation may be received from lenders and may affect placement; Lendio is not a lender. The Credit Gathering Authorization lets Lendio and Recipients obtain bank, creditor and card-processor statements and consumer or business credit reports from TransUnion, Experian, Equifax and Dun and Bradstreet during review, at closing and at times during the product's term. Acceptance is by clicking a button. It does not separate soft and hard pulls and shows no ECOA notice in the part read. | V https://www.lendio.com/agreements/terms-of-application ; V https://www.lendio.com/agreements/credit-gathering-auth |
| Disclosure transmission (NY) | Evidence and time of the broker's transmission of financer disclosures must be kept and given to the financer. | V https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text |
| Billing consent | The Seek Capital order bars billing without documented informed consent. | V https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc |
| E-SIGN | CFPB rules refer to the E-Sign Act's consumer-consent provisions when disclosures go electronically. Wording of 15 U.S.C. 7001(c) not read. | S https://www.consumerfinance.gov/rules-policy/regulations/1024/3/ |

What a consent record needs, as these sources imply (derived): who consented, to what (named lenders or a class), which data, which credit-report pulls, date and time, the wording version shown, how acceptance happened, any revocation. Section 9 turns this into a spec.

## 6. Relationship management

### 6.1 What lenders publish that a broker should keep

| Item | Examples from sources | Basis and URL |
|---|---|---|
| Contacts and account managers | Kapitus dedicated partner manager; Credibly relationship managers; Forward dedicated account manager; Celtic business development officer; Greenbox relationship managers and help desk | V https://kapitus.com/partner/ ; V https://www.credibly.com/partner/ ; V https://www.forwardfinancing.com/isos/ ; V https://www.celticbank.com/referral-partners ; V https://www.greenboxcapital.com/company/iso-program/ |
| Credit "box" | Fora: 6+ months, FICO 570+, $240,000+ annual revenue, checking, no open bankruptcy. Credibly: 6 months, $20,000+ monthly deposits, 550+ score; higher tiers for equipment and long-term loans. Ameris: corporations only; application-only limits by collateral. Forward: no confessions of judgment, landlord waivers or site inspections. | V https://www.forafinancial.com/requirements/ ; V https://www.credibly.com/resources/faq/ ; V https://equipmentfinance.amerisbank.com/broker-program-ef/ ; V https://www.forwardfinancing.com/isos/ |
| Product ranges | Credibly WC $25K to $600K; OnDeck LOC $6K to $200K, term $5K to $400K; Celtic ranges by product; Greenbox $5K to $250K | V (pages in 2.2) |
| Submission rules | Greenbox: no double funding, no extra merchant fees, signed application by email. Fundbox: call-time and consent rules. Kapitus and Credibly: portal submission. | V https://www.greenboxcapital.com/company/iso-program/ ; S Fundbox help article |
| Turn times (lender claims) | Credibly approval as fast as 2 to 4 hours, funding as fast as 4 hours; Fora decision 4 hours, funding 24 hours; Ameris decision 1 hour in business hours; Biz2Credit decision target 15 minutes, funds in under 24 hours; Celtic and T Bank 48 hours; Greenbox help desk reply 4 hours | V (pages in 2.2) |
| Quality statistics (lender claims) | Forward: 9 of 10 upfront approvals fund without modifications; 99% of deals close without extra stipulations | V https://www.forwardfinancing.com/isos/ |
| Priority status | Greenbox gives new partners priority treatment for up to 60 days | V https://www.greenboxcapital.com/company/iso-program/ |

### 6.2 How lenders judge brokers

- Fora monitors the ongoing performance of funded deals as part of partner evaluation and expects consistent monthly volume and quality files. V https://www.forafinancial.com/partner-with-us/
- New York rules let a financer end relationships with a broker found to have a pattern of not transmitting disclosures. V https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text
- A vendor article lists practices that protect a broker's standing: submit complete, qualified deals; know each lender's credit box; communicate quickly; deliver steady volume. It says a pattern of poor submissions ends a relationship. V/3P (vendor, 2026-08-23) https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao

### 6.3 What to log (derived from the sources above)

| Group | Log | Why (source) |
|---|---|---|
| Identity and status | Legal name, program type, status, owner, last contact, next review date | Programs and terms change; all rows in 2.2 are dated |
| People | Partner or account manager, backup contact, support desk, escalation | Every program above names a manager or support desk |
| Agreement | Type, signed date, term, renewal and termination notice, governing law, non-circumvention and prospect-protection terms, clawback window, fee rules, conduct rules | Agreement terms drive money and conduct (2.5, 4.4, 4.5) |
| Eligibility | Entry gates, our trailing volume against each gate, insurance proof and expiry | OnDeck, Kapitus and Forward publish numeric gates (2.3) |
| Credit box | Fields in 8.3 below, each with source URL and last-verified date | Lender pages publish boxes and change them |
| Submission | Channel, portal URL, credential location, package format, required forms, state limits | 3.1 |
| Money | Commission per product and position, renewal commission, expected payout timing, payment method, PSF rule | 4 |
| Performance | Submissions, approvals, offers, funded, days to decision, days to fund, stips per deal, modifications, decline reasons | Vendor and lender metrics (6.1, 6.2) |
| Payout reliability | Days from funding to payment, short-pays, disputes | A vendor article names payout reliability as a lender-vetting criterion. V/3P https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao |
| Accounting | Commission receivable aging by funder, clawback rate, net commission per deal after splits and expected clawbacks | V/3P https://iandsaccountingsvcs.com/blog/mca-broker-iso-commission-accounting |
| Compliance | Licenses and registrations needed per state, disclosure forms received and sent (NY), SBA Form 159 status, consent record per client | 5 |

## 7. Pain points of going direct

| Pain point | What sources say | Basis and URL |
|---|---|---|
| Entry gates favor volume | OnDeck $1M a month and 2 years; Kapitus $500,000 a month and 1 year; Forward $500K a month and 100+ submissions | V https://www.ondeck.com/partner ; V https://kapitus.com/partner/sales-partners/ ; V https://www.forwardfinancing.com/isos/ |
| Lenders are selective about new partners | A vendor says many lenders have become more selective about adding referral partners, and that the alternative is to share a significant part of revenue with an aggregator. Vendor interest. | V/3P https://www.lendflow.com/post/why-lender-access-matters-for-business-loan-brokers |
| Every lender wants something different | Different applications, forms, portals and credentials per lender (Greenbox emailed form; Kapitus and Credibly portals; Ameris voided check, W-9, ID). More on workflow friction in `broker-operations.md` section 5. | V (pages in 2.2) |
| Lenders grade the broker | Fora monitors funded-deal performance; Fundbox and Greenbox set conduct rules | V https://www.forafinancial.com/partner-with-us/ ; V https://www.greenboxcapital.com/company/iso-program/ |
| Clawbacks | Windows of 30 to 90 days; one source calls 60 days extreme and says some funders dropped them; Credibly states that clawed-back commission is returned when the deal is later repaid in full | V/3P https://www.funderintel.com/post/power-of-attorney-making-a-comeback-also-whats-new-with-clawbacks-and-psfs ; V https://www.credibly.com/partner/funding-partner/ |
| Fee limits on top of commission | Greenbox bans extra merchant fees; one ISO agreement capped PSF at 5%; SBA bars two-sided pay and contingent fees | V https://www.greenboxcapital.com/company/iso-program/ ; V/3P FunderIntel (above); V (SBA Form 159 copy) |
| Double funding and stacking | Greenbox has a zero-tolerance policy on double funding; a stacking-prohibited clause is standard in MCA contracts | V https://www.greenboxcapital.com/company/iso-program/ ; S/3P https://www.lawinsider.com/clause/stacking-prohibited |
| State registrations multiply | Texas (by 2026-12-31), Connecticut, Missouri, Virginia; New York disclosure duties; California license limited to finance lenders | V/S in 5.1 and 5.2 |
| Enforcement risk for fee-based funding brokers | Seek Capital: permanent ban and a $48 million judgment for card procurement with undisclosed applications and fees; FTC red-flag list | V https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc |
| Commission opacity | Most lender pages do not publish rates, renewals or clawback windows; third-party ranges conflict | V (pages in 4.1); 4.2 |
| Payout reliability | No documented US case of a small-business funder not paying broker commissions was found. A search returned unrelated cases (real estate, UK peer-to-peer). Reliability can only be measured by logging payments. | unverified |
| Transition from a partner | Moving files off Ashley's lender relationships raises questions on who holds each agreement and any prospect-protection claim. No source covers it. | unverified (assumption); see 10 |

## 8. Conflicts and gaps

1. Commission ranges conflict: 2 to 5 points (V/3P) versus 8 to 12 points (S/3P) for MCA, versus lender ceilings of 19% and 15 points (V). Use signed terms.
2. Credibly states approval as fast as 2 hours on one page and as little as 4 hours on another. Lender claims; log actual times.
3. Missouri statute effective date: August 28, 2025 (revisor page read) versus February 28, 2025 (law-firm article).
4. SOP 50 10 8 date: June 1, 2025 (lender blog, trade article) versus May 29, 2025 (SBA search excerpt for the technical-updates notice). SOP 50 10 8.1 is effective October 1, 2026.
5. Form 159 edition: text read is the 08-21 edition; SBA lists a 2022-02 PDF. Check the current edition.
6. Gaps: licensing rules for personal, consolidation and card brokering by state; any lender ISO-style program for personal loans, consolidation loans, 0% cards or business cards; lender API documentation; actual non-circumvention and prospect-protection durations; actual lender commission schedules; first-hand broker experience.

## 9. What the Trifecta CRM should build

Each item cites a fact above or is labelled an assumption. All of it respects the brief's anti-goal: no SSNs, IDs or bank statements in ordinary CRM fields; they stay in the secure document store the funding pack chooses. Build order is a suggestion (assumption): 9.1, 9.2, 9.5, 9.7 first, because they replace Ashley's role; then 9.3, 9.4, 9.6, 9.8, then 9.9.

### 9.1 Lender directory with relationship records

- One record per lender and per program (Kapitus Sales Partner and Kapitus Referral are separate records). Fields: program type (direct ISO, referral, marketplace, bank or SBA referral), status, products, partner manager and backup, support desk, submission channels and where credentials are stored (reference only, not the password), entry gates and Trifecta's trailing volume against them, insurance requirement and expiry, state and licensing notes, commission schedule per product and position, renewal commission, clawback window, PSF or extra-fee rule, stacking and conduct rules, stated turn times, agreement links, source URL and last-verified date for every field.
- Tied to: separate programs and gates (2.2, 2.3); contacts at every program (6.1); programs change (0, 8). Field list is an assumption.
- Access: partner (Ashley) sees only lenders and deals assigned to her during the transition (ROADMAP row F). Assumption.

### 9.2 Onboarding pipeline for signing lender agreements

- Stages (assumption, built from the steps the sources show): Target, Eligibility check, Application sent, Vetting or onboarding call, Documents collected, Agreement under review (counsel), Signed, Portal access and first test file, Active, Review due.
- Stage tasks from sources: Credibly form, call, portal (V 2.2); Kapitus application with owner data and two industry references (V 2.2); Ameris agreement, voided check, W-9, ID copy (V 2.2); Greenbox signed application by email (V 2.2); Celtic application with status in about 48 hours (V 2.2). A document checklist per lender; a reusable "broker kit" (W-9, voided check, ID, insurance certificate, references, privacy policy URL) held in the vault. Assumption for the kit.
- Eligibility gate: a stage that compares Trifecta's own numbers (months in business, trailing funded volume, submissions per month, insurance, website policy) with the gates in 2.3 and shows which lenders are open now. Tied to V OnDeck, Kapitus, Forward.
- Measures actual days from application to portal access per lender. No benchmark exists in the sources (2.4).
- Agreement fields: signed date, term, auto-renew, notice, clawback window, non-circumvention and prospect-protection terms, exclusivity, insurance duty, data-security duty. Tied to 2.5 (3P list of clauses). A "counsel reviewed" flag.

### 9.3 Criteria matching

- Rule-based "who fits this deal" with a visible reason for each match or exclusion. Fields per lender and product: minimum months in business, minimum monthly deposits or annual revenue, minimum score (and which score), amount range, term range, positions accepted, collateral or entity type (Ameris corporations only), excluded industries and states, credit-pull type, required documents. Each criterion stores its source URL and last-verified date.
- Seed data from V pages: Fora (6 months, 570, $240,000, checking, no open bankruptcy); Credibly (6 months, $20,000 deposits, 550, higher tiers); OnDeck ranges; Celtic ranges; Ameris limits (2.2, 3.2, 6.1).
- Bank and SBA lender boxes are not published on the pages read, so they are entered by hand from the relationship manager (assumption).
- Output feeds the packager (9.4). Phase 1 is rules only, no scoring model (assumption).

### 9.4 Submission packager (application plus documents plus consent record)

- Builds one package per (deal, lender): the lender's application data, the document set that lender requires, and a consent record check. Package formats per channel: portal upload list, email bundle, API payload where an API exists. Tied to 3.1 and 3.2 (channels and document lists differ).
- Consent record (per client, per lender) captures: signer, date and time, wording version shown, acceptance method, named recipients or recipient class, data scope, credit-report permission and whether soft or hard pull, E-SIGN consent, revocation date. The packager refuses to send to a lender outside the consent scope or after revocation. Tied to Regulation P consent and processing exceptions (V 5.4), FCRA written instructions (V/3P 5.4), Lendio's Recipients pattern (V 5.4). The wording itself is for counsel (10).
- Send log: what data went to which lender, when, by whom, through which channel. Tied to Safeguards Rule monitoring (V 5.4) and NY transmission evidence (V 5.2). Assumption that one log serves both.
- New York and similar: store the lender's disclosures as received, the unaltered copy sent to the client and the time sent, before any specific offer is shown. Tied to V 23 NYCRR 600.21(b).
- SBA deals: package includes Form 1919 and Form 413 data and a Form 159 task (agent, payer, amounts, itemization over $2,500, SAM check). Tied to V 3.2 and 4.6.
- Client-authorization step before any card application is submitted for the client (one authorization per card or issuer). Tied to V Seek Capital (5.3).

### 9.5 Per-lender submission tracking

- Status per (deal, lender): Packaged, Submitted (channel, time, who), Acknowledged, In underwriting, Stips requested, Offer, Declined (reason code), Accepted, Funded. Lender reference number, stip list with due dates, modification flag.
- Clocks: submit to decision, offer to funded. Tied to stated turn times (6.1) as targets and to Forward's modification statistic (V 6.1).
- Duplicate guard: warn before the same merchant goes to a second lender when a lender bans double funding or when the merchant already has an open advance; record the lender's stacking rule. Tied to V Greenbox, S/3P stacking clause (2.5, 7).
- Decline handling: on decline, show the next eligible lender from 9.3 (also in `broker-operations.md` section 10.3).
- A manual "mark submitted" works for portal and email lenders; API sync only where an API exists (3.1).

### 9.6 Offer comparison

- Normalized fields per offer: amount offered, net disbursed, total repayment, term, payment amount and frequency, fees, prepayment terms, personal guarantee, collateral or UCC, holdback, rate or factor as stated by the lender, and the lender's own disclosure document attached. Do not replace the lender's figures with the CRM's own calculation; show any CRM calculation labelled as such (assumption).
- Broker compensation line: the lender's commission and the client fee, shown to the client where a law or lender requires it (New York requires written disclosure of how and by whom the broker is paid; V 5.2). Staff view and client view are separate.
- Records which offer the client accepted, when, and that the lender's disclosures were delivered first (V NY 600.21; V DFPI: the recipient signs before the provider finalizes). Tied to 5.1 and 5.2.

### 9.7 Commission and clawback tracking per agreement

- Ledger row per funded deal: lender, program, agreement, product, position, funded amount, commission rate and basis from the agreement, expected amount and due date, received amount and date, variance, clawback window end, clawback events (amount, reason, date), renewal link, and any returned commission after full repayment (Credibly rule, V 4.4).
- Reports: commission receivable aging by funder, clawback rate, net commission per deal, reserve based on history. Tied to V/3P I&S metrics (4.3, 6.3).
- Client fee tracked on its own line, with a flag where the lender's agreement bars extra merchant fees (Greenbox, V 4.5), a flag on SBA deals (two-sided pay and contingent-fee limits, V 4.6) and a flag where counsel has not cleared the fee model. Tied to the brief's 10% fee and to 4.5.
- The 60/40 split with Ashley stays as an optional per-deal field for files in transition; direct-lender commission is 100% Trifecta (ROADMAP row F, the brief). Sub-broker splits are booked gross-then-expense (V/3P 4.3).
- Audit trail on every edit of a rate, amount or status. Assumption (dispute handling).

### 9.8 Lender scorecards

- Per lender and period: submissions, approval rate, offer rate, funded rate, average days to decision and to funding, stips and modifications per deal, decline reasons, average commission points, commission paid versus expected and days late (payout reliability), clawback rate, response time of the account manager, notes. Show the components; do not rank on a hidden score (assumption).
- A broker-side view of how each lender is judging Trifecta (volume against gate, funded-deal performance), because Fora and others monitor it. Tied to V Fora, V gates (2.3, 6.2).
- Tied to vendor and accounting metrics (6.3). No public benchmarks exist, so thresholds are set by Dave from Trifecta's own data (8).

### 9.9 Compliance rails (additions beyond the requested list)

- State registration tracker: which states Trifecta serves, which license or registration each needs (CA, TX, CT, MO, VA, NY duties), status, expiry and renewal dates (Texas deadline 2026-12-31; renewals by January 31 in TX and MO). Tied to 5.1 and 5.2. Which are required is for counsel.
- Product guard: the product and state determine which disclosures, forms and fee rules are on; a deal cannot be submitted while a required item is open. Assumption built on 4.6, 5.2, 5.3.
- Safeguards rails: access control, multi-factor authentication, audit log, 30-day breach clock with a count of affected consumers. Tied to V FTC Safeguards Rule (5.4).
- Not built (assumption): scraping lender portals, auto-filling portals with stored passwords, or calling unofficial APIs. Only official channels in 3.1.

## 10. Questions for counsel

Fee model and SBA
1. May Trifecta charge a client fee of about 10% after funding and also receive a lender commission on the same deal, for each product? Which lender agreements bar extra merchant fees (Greenbox does), and which states require written disclosure of broker pay (New York does)?
2. On SBA 7(a) and 504 deals, can Trifecta act as referral agent, packager or both? How do the rules on contingent fees, two-sided pay, the $2,500 itemization, the applicant-paid cap and the ban on passing lender-paid fees to the applicant apply to the brief's fee? What is the current Form 159 edition and what does SOP 50 10 8.1 (effective 2026-10-01) change?
3. For personal loans and consolidation loans, does a fee taken after funding satisfy the FTC Telemarketing Sales Rule and state advance-fee rules? Does any state require a fee cap or a loan-broker license?
4. Trifecta Credit Solutions (credit repair) feeds Trifecta Funding. What disclosures, fee-timing rules and conflict-of-interest statements apply when the same client is both?

Licensing
5. Does Trifecta need a California Financing Law broker license for California clients? The license covers brokering only to licensed finance lenders; what applies when the lender is a bank, credit union or SBA lender? How are commercial loans under $5,000 treated?
6. Which states require a broker license or registration for Trifecta's actual client mix and products (Texas by 2026-12-31, Connecticut, Missouri, Virginia, Utah, others)? Do these laws reach term loans, SBA loans, cards and equipment finance, or only sales-based financing? What are the thresholds?
7. Which states require licenses for brokering personal loans, consolidation loans and 0% cards? Does brokering business credit cards need any license?
8. What do New York's broker duties (pass lender disclosures unaltered, keep evidence of transmission) require in practice, and how long must records be kept?

Agreements
9. Review each lender agreement before signing: non-circumvention, prospect protection, exclusivity, clawback window and mechanics, offset rights, indemnity, E&O insurance level, data-security addenda, assignment, term and termination, governing law.
10. Moving from Ashley to direct lenders: which agreements does Ashley hold, in whose name are accounts, what do her agreement with Trifecta and the lenders' agreements say about files already submitted, prospect-protection periods, non-circumvention, her 40% share on files in flight, and her access to client data? How should the hand-off be documented?
11. What professional liability (E&O) coverage and limits will Kapitus, OnDeck and similar lenders accept, and what does the policy need to cover (brokering, data breach)?

Data and consent
12. Does the GLBA privacy rule apply to Trifecta's mixed client base (business owners with personal guarantees, sole proprietors, personal-loan clients)? Is Trifecta a "financial institution" under the Safeguards Rule as a finder or broker, and what program (Qualified Individual, written risk assessment, written security plan) is needed at its size?
13. What exact wording should the consent capture use: named lenders versus "participating lenders", data scope, soft versus hard credit pulls, FCRA written instructions, E-SIGN consent, TCPA consent for texts and calls, revocation, retention period? How should it differ for consumer versus business clients?
14. What happens to data already sent to lenders when a client revokes consent? How long must consent records, disclosure records and submission logs be kept (New York: four years for disclosure records)?
15. Do state privacy laws (for example California's) apply in addition to GLBA, and where does the GLBA exemption stop?

Conduct
16. Which advertising and sales claims are risky for Trifecta (approval speed, "no upfront cost", 0% rates, "special relationships" with lenders)? What review of ads, scripts and testimonials is needed given the Seek Capital order?
17. What card-application authorization steps are needed so that no card or credit pull happens without the client's documented, specific approval?

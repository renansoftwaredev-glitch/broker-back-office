# Funding broker operations in the US, 2026

Research for the Trifecta CRM funding industry pack ("Trifecta Funding", run by Dave Burgio, with partner Ashley on the lender side).
Date: 2026-10-08. Input brief: `C:/Users/Renan/Desktop/Funding/docs/PRODUCT-BRIEF.md` (Dave takes applications and reviews files; Ashley submits to lenders; client fee about 10% of funded amount after funding, split 60% Trifecta / 40% Ashley; lender commission 100% Trifecta; 5-stage GHL pipeline: Form Received, Funded, Declined, Changed Mind, DQ; products: business lines of credit, term loans, business credit cards, SBA, personal loans, 0% cards, consolidation loans).

This file records what sources say. It is not financial or legal advice.

## 0. How to read this file

Basis tags (every fact carries one, with its URL):

| Tag | Meaning |
|---|---|
| V | Page fetched and read this session |
| S | Search-result excerpt only; page not read |
| 3P | Third party (law firm, review site, aggregator, vendor blog about someone else). Combined as `V/3P` when fetched and read |
| unverified | Could not confirm; kept only because it matters, with the gap stated |

Limits of this research (be honest about them):

- Reddit was not used. The fetch tool refused it ("Claude Code is unable to fetch from www.reddit.com"). No workaround was attempted. So no first-hand broker forum posts were collected. All pain points below come from vendor marketing, vendor-run blogs, and the Fed survey. Treat them as vendor-framed, not as broker testimony.
- Blocked or missing pages (HTTP 403/404, not bypassed): centrexsoftware.com/pricing (403), softwareadvice.com Centrex profile (403), trustradius Centrex (403), g2.com Centrex (403), capterra.com (403), Lendio turndown article (403), lendsaas.com/pricing (404), herondata.io ISO-submission glossary (404), SBA 7(a) submission checklist PDF (404).
- The fetch tool returns a model-written extraction, not raw page text. Quoted strings come from that extraction. The SBA Form 159 was read directly as text from the PDF (full V). Re-read primary pages for anything high stakes (fees, licensing, SBA rules).
- Vendor numbers (Heron, Kaaj, Lendflow, Ocrolus, Credibly) are vendor claims. Marked "vendor claim".
- No public benchmark was found for the business-funding broker "application-to-funded rate". Do not invent one.

## 1. How brokers earn money (context for the fee model)

| Fact | Basis | Source |
|---|---|---|
| Business loan brokers typically earn 1% to 3% of the funded amount, paid by the lender, not charged to the borrower. Payout: some lenders pay right after funding, others on a monthly cycle. Structures vary: upfront, residual, performance tiers. | V (vendor claim) | https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao |
| Marketplace "Fundera" earns "2% - 5% of your loan amount from its partner" (lender-paid). | V/3P | https://merchantmaverick.com/?p=27357 |
| Business credit card "stacking" companies charge "between 9% and 12% of your credit limit". Dave's ~10% of funded amount sits inside this range (observation only). | V/3P | https://www.unitedcapitalsource.com/?p=136212 |
| An FTC case (Nov 2024 complaint, preliminary injunction granted) against a funding-procurement company alleged a fee of "10% of the credit amount of the credit card" charged up front, plus a "$995" termination fee, with cards applied for without owner authorization. These are allegations as summarized by a law firm. | V/3P | https://www.thewbkfirm.com/industry/ftc-obtains-injunction-against-funding-procurement-company-barring-contact-with-small-business-clients-over-fraud-allegations |
| ISO referral programs set commission rates at onboarding by volume and involvement, paid by direct deposit once the deal closes, with possible residual income on renewals depending on the partnership. | V | https://www.unitedcapitalsource.com/merchant-iso-referral-program/ |
| Lendio's affiliate program (referrals, not brokering): "$125 per qualified loan application", commissions for the account lifetime, paid the month after earning. | S | https://market.partnerstack.com/page/lendio |
| A fee paid by the client AND a commission paid by the lender on the same deal (Trifecta's model) is not described as a norm by any fetched source. Sources describe lender-paid OR client-paid. Flag for the attorney (the brief already does). | unverified | n/a |
| The 60/40 partner split of a client fee has no public benchmark. Sources mention "splits, buy rates, and sub-agent overrides" living "across multiple tabs and one person's head" (ConvergeHub, vendor blog). | S | https://www.convergehub.com/?p=20507 |

## 2. End-to-end workflow

The sequence below is the common shape across the sources. Where the shape is my synthesis, it is labelled "derived".

Source-backed stage sequences:

- MCA/ISO broker sequence: "New lead. Contacted. Docs requested. File complete. Submitted. Countered. Funded." (V/3P) https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders
- Platform sequence: application intake, lender matching and routing by credit criteria and deal size, then funding and commission. (V, vendor) https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao
- Funder-side sequence: submission, funder response, funding, payout; and deal registration, approval, close. (V, vendor) https://www.convergehub.com/?p=20507
- Lender decisions come back as four kinds: approvals, counters, stipulation requests, declines. (V, vendor) https://www.herondata.io/brokers/decision-intake

### 2.1 Step by step

| # | Step | What happens | Sourced facts |
|---|---|---|---|
| 1 | Lead intake | Leads from referrals, ads, partners. Brokers want source attribution and an owner assigned so there is "no silent lead decay". Partner/ISO submissions arrive through a co-branded page or portal in "under five minutes". | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders ; V https://www.unitedcapitalsource.com/merchant-iso-referral-program/ |
| 2 | Pre-qualification | Short questions that map to lender box fields (section 3.2): amount, purpose, time in business, monthly revenue or deposits, personal credit range, entity type, state, industry, existing debt or advances, bankruptcy. Lender pages publish exactly these thresholds. | Derived from V sources in 3.2 |
| 3 | Document collection | Per product (table 2.2). Brokers "lose time re-chasing documents, renaming PDFs, filling lender templates". Incomplete packets are the main stall. | V https://kaaj.ai/solutions/brokers ; V https://www.ocrolus.com/blog/secure-data-sharing-brokers-funders-deal-flow/ |
| 4 | Credit and file review | Bank statements are the core: lenders look at deposits, average daily balance, NSFs, negative days, and existing advances ("positions hide in plain sight"). For MCA, "decisions are driven more by bank statement cash flow than FICO". Personal credit is pulled with the owner's authorization. | V https://www.herondata.io/brokers/bank-statement-scrubbing ; V https://www.unitedcapitalsource.com/blog/merchant-cash-advance-requirements/ ; V https://www.unitedcapitalsource.com/blog/qualify-for-a-business-line-of-credit-2026/ |
| 5 | Match to lenders and products | Every deal is checked against every lender's credit box (tiers, states, industries, bank rules). Vendor claim: "40% of submissions go to the wrong lender", "30+ minutes per deal" checking ten lenders by hand, "2-3 days lost to every decline". | V (vendor claim) https://www.herondata.io/brokers/lender-matching |
| 6 | Submit to several lenders | "Every lender wants the same deal packaged a different way": different formats, checklists, re-keyed data, renamed PDFs. Delivery is by API, email, or lender portal. | V https://kaaj.ai/solutions/brokers ; V https://www.herondata.io/brokers/automated-submissions |
| 7 | Offers, counters, stips | Lender replies are approvals, counters, stip requests, declines. Vendor claim: "100+ lender replies a week", "2-5 min to log a single reply by hand". Offer links and contract generation exist in LendSaaS. | V (vendor claim) https://www.herondata.io/brokers/decision-intake ; V https://www.lendsaas.com |
| 8 | Client acceptance | Client picks an offer, signs (e-sign is standard in LOS/CRM tools). Cost-of-credit disclosures: CA (offers up to $500,000) and NY (up to $2,500,000) require providers to give them, and a broker can receive them on the client's behalf; NY requires disclosing how and by whom a broker is paid. | V/3P https://www.goodwinlaw.com/en/insights/publications/2022/06/06_13-california-finalizes-commercial-financing ; V/3P https://www.goodwinlaw.com/en/insights/publications/2023/02/02_14-new-york-finalizes-commercial-financing |
| 9 | Funding | Speed varies by product (table 2.3). | see 2.3 |
| 10 | Fee invoice / commission | Lender pays broker commission (immediately or monthly). Brokers need "clean visibility into expected and realized commissions". Client-fee invoicing is Trifecta-specific. | V (vendor) https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao ; V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders |
| 11 | Renewal / refinance | MCA-type funders: "usually eligible for a new cash advance after they have paid off around 50%". Early renewal can fund before the first is repaid. ISO programs may pay residuals on renewals. SBA 7(a) allows debt refinancing as a use of proceeds. Consolidation lenders ask for existing debts to compute debt-to-income. | V https://docs.youlend.com/docs/renewals-guide ; V https://www.unitedcapitalsource.com/merchant-iso-referral-program/ ; V https://www.sba.gov/funding-programs/loans/7a-loans ; V https://www.upstart.com/learn/documents-needed-to-apply-for-a-personal-loan/ |
| 12 | Declined / nurture | Decline waterfalls route a declined file to the next eligible lender. "Second look" marketplaces re-score declines and send them to another lender (vendor claims: 22% approval lift; referral payouts settled monthly within 15-20 days of month end). Lendio runs a "Lender Turndown" program where lenders refer their declines to Lendio's marketplace. Common nurture trigger: a recent NSF/overdraft history; one source's fix is holding a cushion for "three months" before reapplying. | V (vendor) https://www.lendflow.com/solutions/second-look-marketplace ; S https://www.fintechfutures.com/commercial-sme-lending/sme-lender-lendio-unveils-lender-turndown-initiative ; V https://www.unitedcapitalsource.com/blog/qualify-for-a-business-line-of-credit-2026/ |

No fetched US source gave a standard wait before re-applying after a decline. Treat any "wait N days" rule in the CRM as an assumption set by Dave/Ashley (the only number seen was for a UK business, so it was not used).

### 2.2 Documents by product, and why

| Product | Documents named | Why | Source |
|---|---|---|---|
| Business line of credit, new LLC (0-12 months) | Articles of Organization, EIN confirmation letter, operating agreement, government ID for all owners, 3-6 months bank statements, personal credit authorization | Entity proof, owner identity, bank-verified revenue, permission to pull credit | V https://www.unitedcapitalsource.com/blog/qualify-for-a-business-line-of-credit-2026/ |
| Business line of credit, established (12+ months) | The above plus most recent business tax return, year-to-date P&L, balance sheet, debt schedule | Bigger limits need financial statements and existing-debt picture | same |
| Bluevine line of credit | "Business bank statements, proof of revenue, and identification" | Revenue and identity | V https://www.bluevine.com/business-line-of-credit |
| Term loan / MCA / working capital | 3-6 months business bank statements (all pages), merchant processing statements if card-based, government ID, voided check or bank letter, EIN documentation, entity documents, tax returns or P&L sometimes for requests above $100,000 | Cash-flow underwriting; voided check for ACH funding and repayment (the "why" for the voided check is my reading) | V https://www.unitedcapitalsource.com/blog/merchant-cash-advance-requirements/ |
| Completeness of statements | Funders ask "whether the bank statements are complete, whether the revenue figures are accurate" | Trust and fraud screening | V https://www.ocrolus.com/blog/secure-data-sharing-brokers-funders-deal-flow/ |
| SBA 7(a) | "Your lender will help you determine which documents you'll need". Lender checklists name SBA Form 1919, Form 413 personal financial statement (current within 90 days), 3 years business tax returns and financials, year-to-date statements, business debt schedule, 3 years personal tax returns for 20%+ owners, Form 912 | Lender and SBA underwriting | V https://www.sba.gov/funding-programs/loans/7a-loans ; S (lender checklists) https://www.sba.gov/sites/default/files/2022-08/7a_Loan_Submission_Checklist_v_2.0.pdf and https://altaone.org/s/AltaOne-SBA-Loan-Application-Checklist-003.pdf |
| Business credit cards (stacking) | No document list found. Issuers focus on personal credit; applicants typically need 680+. | Cards are underwritten on the owner's credit | V/3P https://www.unitedcapitalsource.com/?p=136212 |
| Personal loan / consolidation | Photo ID (driver's license, state ID, passport, permanent resident card), income proof (pay stubs, W-2, tax returns, bank statements), employment details, address proof, bank routing and account numbers, Social Security number. Self-employed: tax returns, P&L, 1099s, business bank statements. Consolidation: existing debts to compute debt-to-income. | Identity, income, ability to repay | V/3P https://www.upstart.com/learn/documents-needed-to-apply-for-a-personal-loan/ |
| 0% personal cards | No source found for broker workflow or documents. | n/a | unverified |

### 2.3 Speed benchmarks (for "days to fund" targets)

| Fact | Basis | Source |
|---|---|---|
| SBA 7(a): median 21 days from approval to first disbursement, average 29, about 1 in 10 over 63 days; loans funded within 30 days fell from 78% (FY24) to 65% (FY26, nine months to June 30, 2026). | V | https://colemanreport.com/coleman-benchmark-data-shows-sba-7a-loans-fund-in-21-days/ |
| Online term lenders average 1.8 days to funding. | V (vendor claim) | https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao |
| Bluevine line: "as fast as 24 hours" via ACH. Credibly: approval "as fast as 2 hours", funding "as fast as 4 hours" after approval. | V (vendor claims) | https://www.bluevine.com/business-line-of-credit ; https://www.credibly.com/ |
| A marketplace partner program says it typically funds clients in 24-48 hours. | V (vendor claim) | https://www.unitedcapitalsource.com/merchant-iso-referral-program/ |
| Online line of credit decision speed by profile: new LLC 2-5 days, established 3-7, mature 5-10. | V | https://www.unitedcapitalsource.com/blog/qualify-for-a-business-line-of-credit-2026/ |
| Credit-card stacking: "Some can give you instant approval, while others might take up to 48 hours." | V/3P | https://www.unitedcapitalsource.com/?p=136212 |

## 3. Pipeline stages and fields

### 3.1 Stage sets seen

| Source | Stages | Basis |
|---|---|---|
| MCA broker | New lead, Contacted, Docs requested, File complete, Submitted, Countered, Funded | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders |
| ISO CRM | Submission, funder response, funding, payout; "define clear stages" | V (vendor) https://www.convergehub.com/?p=20507 |
| Mortgage wholesale (analog, not business funding) | Application Taken, Processing, Broker Initial Submission, Re-submitted for Approval, Final Approval | S https://www.lendingpad.com/kb/lendingpad-statuses |
| Commercial broker CRM | Visual pipeline from application to funding; track funding stage, expected close date, "which applications have stalled" (no stage names given) | V (vendor) https://www.lendflow.com/post/commercial-loan-broker-crm |
| Dave today (GHL) | Form Received, Funded, Declined, Changed Mind, DQ | V (the brief) |

Observation: Dave's five stages are outcomes plus one entry stage. The sources use roughly 7 working stages between lead and funded, and each lender submission has its own status. That is the gap the brief names ("can't show where a deal is stuck").

### 3.2 Lender "box" criteria: what lenders publish

| Lender / source | Min credit score | Time in business | Revenue / deposits | Other box rules | Basis and URL |
|---|---|---|---|---|---|
| Bluevine line of credit | 625 personal FICO | 12+ months | $10,000/month ($120,000/year) | Corporation or LLC only; no bankruptcy on file; good standing with Secretary of State; ineligible states NV, ND, SD and territories; excluded industries include gambling, adult, political campaigns, firearms, cannabis/hemp, financial institutions, insurance, crypto, donation nonprofits, auto dealerships; up to $250,000 | V https://www.bluevine.com/business-line-of-credit |
| Credibly (term, MCA, line, equipment, SBA) | 500+ | 6+ months | $15,000+ average monthly deposits (3-month average incl. latest month) | Deposits must hit a business bank account; up to $600,000 | V https://www.credibly.com/ |
| Online/fintech lenders (range) | 575-650+ | 6-12 months | New LLC about $20,000/month; established about $50,000; mature about $100,000 (profiles, not rules) | Bank-verified revenue and consistent deposits | V https://www.unitedcapitalsource.com/blog/qualify-for-a-business-line-of-credit-2026/ |
| Banks / credit unions (range) | 680-720+ | 12-24+ months | n/a | n/a | same |
| SBA programs (range) | 660-680+ | 12+ months | n/a | n/a | same |
| MCA / working capital (range) | 500-550+ workable, 600+ better pricing | 6+ months (12+ stronger) | $10,000-$15,000+/month minimum; $25,000+ stronger | NSF: under 5 in 3 months acceptable; more than 3-5 triggers decline or a larger reserve; ideal 0 or 1-2 in 6 months. Average daily balance $2,000+ minimum, $5,000+ strong. Negative days: "frequent negative days" signal stress, no numeric threshold given. | V https://www.unitedcapitalsource.com/blog/merchant-cash-advance-requirements/ |
| Business credit card stacking | 680+ typical (owner credit) | n/a | n/a | Typically 5-15 cards; intro APR usually 6-22 months, some to 24; post-intro APR 15%-35%; keep utilization under 30% per card; multiple hard inquiries; personal guarantee | V/3P https://www.unitedcapitalsource.com/?p=136212 |
| SBA 7(a) small loans (up to $350,000) | Since March 1, 2026 the SBSS score prescreen (previously 165 minimum under SOP 50 10 8, from 155) is no longer mandatory; any score floor is lender discretion. Lenders must show debt service coverage of at least 1.10x and analyze two months of operating account statements. | n/a | n/a | Lender writes a credit memo | V https://www.experian.com/blogs/business-information/2026/07/22/the-sba-sbss-sunset/ ; S (165 detail) https://www.nerdwallet.com/business/loans/learn/sba-loan-credit-score |
| Marketplaces (e.g. Fundera) | None of their own; each partner sets its own | n/a | n/a | n/a | V/3P https://merchantmaverick.com/?p=27357 |

Box fields that recur across sources (use these as the lender record):

- Minimum personal score; minimum time in business; minimum monthly revenue or average deposits; NSF limit; negative-days limit; average daily balance; number of existing positions or advances; entity type; bankruptcy rule; states served; industries excluded; amount range; product type. Heron lists a credit box as "tiers, states, industries, and bank rules." V https://www.herondata.io/brokers/lender-matching
- Existing advances ("positions") are read from bank statements as ordinary debits. V https://www.herondata.io/brokers/bank-statement-scrubbing
- Gap: no fetched source gave a numeric negative-days limit or a position-count limit. These must be entered by Ashley from each lender's own guidelines (assumption).
- Gap: no published criteria were found for personal-loan or consolidation lenders in this pass beyond document lists. Not researched in depth.

### 3.3 Fields brokers track

| Object | Fields named or implied by sources | Basis and URL |
|---|---|---|
| Lead / contact | Source attribution, owner, contact history, business details | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders ; V https://www.lendflow.com/post/commercial-loan-broker-crm |
| Deal | Funding stage, expected close date, stalled flag, lender responses, commission data | V https://www.lendflow.com/post/commercial-loan-broker-crm |
| Bank statement metrics | Average monthly deposit, minimum monthly deposit, negative balance days, NSF count, existing positions | V https://www.herondata.io/brokers/bank-statement-scrubbing ; S (deposit/negative-day definitions) https://www.unitedcapitalsource.com/blog/merchant-cash-advance-requirements/ |
| Lender submission | Where each deal was sent, response received, turnaround time | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders |
| Funder profile | Appetite, speed, risk tolerance | same |
| Lender decision | Lender, decision type (approve, counter, stip, decline), terms | V https://www.herondata.io/brokers/decision-intake |
| Commission | Structure per funder, payout timing, distribution discrepancies, residual reconciliations | V https://www.convergehub.com/?p=20507 |
| Partner / ISO | Referral channel, performance visibility | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders |
| SBA agent fee | Agent identity, services, who paid, amount; itemize if aggregate fees exceed $2,500 | V https://midpennbank.com/content/uploads/2021/11/SBA-Form-159-updated_508-FINAL-11.22.2021.pdf |

## 4. Tools brokers and ISOs use, with prices

Only prices from vendor pages are marked V. Aggregator figures are S or V/3P. "Not published" means the vendor page fetched showed none.

| Tool | What it is | Price | Basis and URL |
|---|---|---|---|
| GoHighLevel (Dave's current tool) | Agency/CRM platform | Starter $97/month ($970/year, 3 sub-accounts); Unlimited $297/month ($2,970/year); Agency Pro $497/month ($4,970/year, SaaS mode); Enterprise custom. Unlimited contacts and users on all. | V https://www.gohighlevel.com/pricing |
| Salesforce Financial Services Cloud | Enterprise CRM | Sales Core $325, Advanced $500, Max $700 per user per month, billed annually (Service editions same prices) | V https://www.salesforce.com/financial-services/pricing/ |
| HubSpot Sales Hub | General CRM | Starter from $7 per seat/month (annual) or $20 (monthly); Professional from $90 (annual) or $100 (monthly) with a mandatory $1,500 onboarding fee; Enterprise from $150 with a $3,500 onboarding fee | V https://www.hubspot.com/pricing/sales |
| Centrex Software | Finance CRM for brokers, ISOs, MCA shops: origination, servicing, syndication, white-label app, own e-sign | About $25 per user/month; implementation $2,500-$15,000+ one time; annual contract with 5-10 seat minimum (third-party review). Vendor pricing page returned 403. | V/3P https://prospeo.io/s/centrex-pricing-reviews-pros-and-cons ; S https://www.softwareadvice.com/loan-origination/centrex-profile/ |
| Centrex complaints (reviews) | E-sign "isn't as good as DocuSign" and doesn't integrate with it; no forecasting or task tracking; slowdowns after updates; steep learning curve | V/3P https://prospeo.io/s/centrex-pricing-reviews-pros-and-cons ; S https://www.softwareadvice.com/loan-origination/centrex-profile/reviews/ |
| LendSaaS | Alternative-lending origination and servicing; ISO partner portal, submissions API, offer links, application scanner, bank statement analysis, eSign; reports $6B funded volume | Not published (home page; pricing page 404) | V https://www.lendsaas.com |
| Lendflow | Embedded lending and broker/lender routing; 75+ lenders; decline waterfalls | Not published; three models: Connect (% of revenue or transaction fee), Intelligence (per-module), Automate (pay-as-you-go or bundle); "Contact Us" | V https://www.lendflow.com/pricing |
| LendingWise | Loan origination with broker portals | Starter $119/month (1 back-office user); Pro $600/month (5 users, unlimited brokers, borrower/broker portals, workflow automation); Elite $1,595/month (20 users, white label, open API); Enterprise custom. 15-day trial. Mortgage/commercial LOS, so heavier than a small shop needs. | V https://www.lendingwise.com/?p=7896 |
| Heron | Bank statement scrubbing, lender matching, automated multi-lender submissions, decision intake (broker tooling) | Not published | V https://www.herondata.io/brokers/lender-matching |
| Kaaj | Credit box matching, submission packaging for brokers | Not published | V https://kaaj.ai/solutions/brokers |
| Ocrolus | Bank statement and document analysis for lenders and brokers | Not published | V https://www.ocrolus.com/ |
| ConvergeHub | ISO/MCA CRM (vendor blog source) | Not stated | V https://www.convergehub.com/?p=20507 |
| Smaller LOS/CRM tools (aggregator prices) | LendWorks $99 (Advisor) / $199 (Professional) per user/month; Lendstream from $99 per user/month; Lend Engine from $499/month; LendAPI $999/month; LendFusion from EUR 1,659/month; LendCRM broker version $1,500/year with 3 users, $400 per extra user | S https://www.capterra.com/p/10037904/LendWorks/ ; https://www.capterra.com/p/186109/Lendstream/alternatives/ ; https://www.softwareadvice.com/product/546891-Lend-Engine/ ; https://www.getapp.com/all-software/a/lendapi/ ; https://www.rfp.wiki/accounting-finance/loan-management-system/loanpro/lendfusion ; https://www.getapp.com.au/software/2045503/lendcrm |
| Listicle of broker software | JMAC Lending, Nortridge, LenderFi, Lendio, TurnKey Lender, LoanPro, CloudBankIN, Bryt Software, LendingPad, "Fundrise Broker"; no prices given; the list looks low quality | V/3P https://gitnux.org/best/business-loan-broker-software/ |

How setups look in practice (what the sources describe):

- Spreadsheets and email threads are the default that tools replace: "Manual email and spreadsheet management doesn't scale". V https://www.lendflow.com/post/business-broker-lender-partnerships-how-lendflow-makes-it-work-ao
- Centrex is pitched as "Salesforce-equivalent functionality at significantly lower cost" for shops under 20 users. V/3P https://prospeo.io/s/centrex-pricing-reviews-pros-and-cons
- No fetched source documents how many small brokers run on GHL, HubSpot, or Salesforce. Unverified.

## 5. Pain points brokers name

All pain-point sources are vendor or aggregator content, not broker testimony. Reddit was not available.

| Pain point | What the source says | Basis and URL |
|---|---|---|
| Lost files / no system of record | "Without a shared system of record, application status is tracked via email threads, leading to delays and miscommunication on both sides." | V https://www.ocrolus.com/blog/secure-data-sharing-brokers-funders-deal-flow/ |
| Lost files / file handling | Brokers "reformat PDFs and rename files per lender spec"; "managing spreadsheets and email threads" | V https://kaaj.ai/solutions/brokers ; V https://www.lendflow.com/post/commercial-loan-broker-crm |
| Document chasing | "Repeated requests for missing or incomplete files from borrowers"; funders spend time "rekeying data, validating bank statements, following up for missing documents"; "Missing paperwork is a leading cause of stalled deals" | V https://kaaj.ai/solutions/brokers ; V https://www.ocrolus.com/blog/secure-data-sharing-brokers-funders-deal-flow/ ; S https://www.herondata.io/glossary/missing-info-request |
| Status questions | Brokers and funders "chase each other for status updates"; status lives in email | V https://www.ocrolus.com/blog/secure-data-sharing-brokers-funders-deal-flow/ ; S (same theme) https://www.convergehub.com/?p=20861 |
| Lender back-and-forth | "Every funder has different submission requirements"; vendor claim of 100+ lender replies a week at 2-5 minutes each to log; 2-3 days lost per decline | V https://www.ocrolus.com/blog/secure-data-sharing-brokers-funders-deal-flow/ ; V https://www.herondata.io/brokers/decision-intake ; V https://www.herondata.io/brokers/automated-submissions |
| Wrong-lender submissions | Vendor claim: 40% of submissions go to the wrong lender; 30+ minutes to check ten lenders | V https://www.herondata.io/brokers/lender-matching |
| Incomplete funding | A broker-CRM vendor cites "only 43% of applicant firms received full financing requested" (original source not named; the Fed's 2026 Main Street Metrics chart shows roughly half fully approved) | V (vendor-cited, unverified origin) https://www.lendflow.com/post/commercial-loan-broker-crm ; V https://www.fedsmallbusiness.org/-/media/project/clevelandfedtenant/fsbsite/reports/2026/2026-main-street-metrics.pdf |
| Commission tracking | "Brokers also need clean visibility into expected and realized commissions. Without this, leadership cannot accurately measure partner value, rep productivity, or true profitability." | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders |
| Partner splits | "Splits, buy rates, and sub-agent overrides live across multiple tabs and one person's head. Every pay cycle becomes an audit exercise" (vendor blog) | S https://www.convergehub.com/?p=20507 |
| Slow packaging loses clients | Slow turnaround "pushes borrowers toward faster competitors" | V https://kaaj.ai/solutions/brokers |

## 6. KPIs

| KPI | Definition used or implied | What sources give | Basis and URL |
|---|---|---|---|
| Application-to-funded rate | Funded deals / completed applications; Dave's own "funded / sent to Ashley" | No public benchmark found for business-funding brokers. ConvergeHub names "conversion rates across pipeline stages". | V (vendor) https://www.convergehub.com/?p=20507 ; benchmark: unverified |
| Days to fund | Days between stage dates (application to funded); also days in each stage | SBA 7(a) median 21 days approval-to-disbursement; online lenders 1.8 days (vendor). UCS partner dashboard shows "average time to fund". A mortgage-world formula for stage length is sum of days in stage / loans funded (analog). | V https://colemanreport.com/coleman-benchmark-data-shows-sba-7a-loans-fund-in-21-days/ ; V https://www.unitedcapitalsource.com/merchant-iso-referral-program/ ; S https://floify.com/blog/key-performance-metrics-loan-officer |
| Approval rate per lender | Approved / submitted, per lender | "Approval Numbers Tracking (shows funder responsiveness)" and "approval rate trends" are listed as KPIs. Mortgage analog: approved / submitted. | V (vendor) https://www.convergehub.com/?p=20507 ; S https://floify.com/blog/key-performance-metrics-loan-officer |
| Lender turnaround | Median days to decision, per lender | Australian mortgage broker platform shows median days to approval per lender (analog, non-US) | S https://www.mpamag.com/au/mortgage-industry/business-growth/connective-showcases-lender-approval-time-dashboard/298110 |
| Average funded amount | Mean funded amount | No source defines it; it is a basic sum/average over funded deals | assumption |
| Fee revenue | Fees invoiced vs collected; expected vs realized commissions | "Expected and realized commissions" tracked per deal; commission reports per funder | V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders ; V https://www.convergehub.com/?p=20507 |
| Applicant approval context | In the Fed's 2025 Small Business Credit Survey (published March 2026), about 52% of employer-firm applicants were approved for the full amount sought (value read from chart labels in extracted text; confirm on the chart). | V https://www.fedsmallbusiness.org/-/media/project/clevelandfedtenant/fsbsite/reports/2026/2026-main-street-metrics.pdf |
| Partner/channel performance | Revenue earned, clients funded, average time to fund, per-referral status | UCS partner dashboard shows these | V https://www.unitedcapitalsource.com/merchant-iso-referral-program/ |
| Lead source quality | Applications by source | Brief's own metric; Fintegration says source attribution prevents "silent lead decay" | V (brief) ; V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders |

## 7. Partner and lender-side collaboration patterns

How a partner such as Ashley is given limited access, from what tools document:

| Pattern | Detail | Basis and URL |
|---|---|---|
| Assigned-data-only | GoHighLevel: "Only Assigned Data limits a user's visibility to supported records associated with that user": contacts assigned to the user, opportunities the user owns, appointments and tasks tied to the user. Not all modules are supported. | V https://help.gohighlevel.com/support/solutions/articles/155000002544-user-roles-permissions-and-assigned-data-subaccount |
| Followers | A record can add up to 10 followers who can view and edit it even if their data access is restricted; they cannot change the owner. | V https://help.gohighlevel.com/support/solutions/articles/155000001362-contact-and-opportunity-followers-in-highlevel |
| Broker with no login | LendingWise: each broker gets their own Quick App and Full App links "without needing a user seat, even if they never log in"; "Files from these forms are credited to that broker". | V https://help.lendingwise.com/knowledge/broker-users-no-login-portal |
| Broker portal with scoped view | LendingWise brokers can have their own login and see only their own loan files, with permissions set for what they may edit and when. | S https://help.lendingwise.com/knowledge/broker-configuration-and-permission-settings-screen |
| ISO partner portal | LendSaaS lists a partner portal with separate ISO access and a submissions API. | V https://www.lendsaas.com |
| Partner dashboard | Co-branded dashboard with revenue earned, clients funded, average time to fund, per-referral tracking, real-time application status, a dedicated account manager. | V https://www.unitedcapitalsource.com/merchant-iso-referral-program/ |
| Partner portal in a general CRM | Salesforce Experience Cloud: assign leads to partners or let them work their own queue; lead assignment rules; deal registration. Record-sharing mechanics were not confirmed in the page read. | V/3P https://www.salesforceben.com/guide-to-salesforce-experience-cloud-partner-portals/ |
| Lender-side delivery | Submissions go to lenders by API, email, or the lender's portal; once an integration exists it is reusable. | V https://www.herondata.io/brokers/automated-submissions |
| Role definition | Vendor blog advice: "Define roles and communication protocols" for multi-party workflows. | V (vendor) https://www.convergehub.com/blog/how-to-manage-mca-submissions-and-broker-portals/ |
| Centrex broker portal | Described as "implied" by a review site, not confirmed. | unverified https://prospeo.io/s/centrex-pricing-reviews-pros-and-cons |

The brief's own risk note: Ashley may see the whole credit repair client list today in GHL; the brief recommends limiting her to assigned contacts.

## 8. Rules the sources describe (record only, attorney to confirm)

| Topic | What the source says | Basis and URL |
|---|---|---|
| SBA Form 159 | Required whenever an agent is paid by the applicant or the lender to help with an SBA 7(a) or 504 loan application; signed by SBA lender, applicant, and agent; separate form per agent; compensation must be disclosed for packaging, financial statement preparation, and consulting, broker, or referral services; "The SBA does not allow contingency fees (fees paid only if the loan is approved)"; if one agent's aggregate fees exceed $2,500, they must be itemized as an hourly rate or a percentage of the loan with a detailed explanation. | V (form read in full, edition 08-21) https://midpennbank.com/content/uploads/2021/11/SBA-Form-159-updated_508-FINAL-11.22.2021.pdf |
| Why this matters to Trifecta | The brief's fee is charged only after funding. The Form 159 text above says contingency fees (paid only if the loan is approved) are not allowed for SBA loans. Record for the attorney; do not treat as resolved. | derived from two V sources (the brief and the form) |
| Telemarketing Sales Rule | The FTC guide says the TSR prohibits requesting payment before a consumer obtains credit for advance-fee loans. The extracted guide did not describe conditions for fees taken after funding. | V https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule |
| California Financing Law | Commercial lenders and brokers acting for them must be licensed with DFPI unless exempt; a "commercial loan" means $5,000 or more not for personal, family or household purposes; the article's date was not confirmed. | V/3P https://www.paulhastings.com/insights/client-alerts/the-california-financing-law-commercial-and-consumer-lenders-beware |
| Commercial financing disclosures | California regulations effective December 9, 2022 (offers of $500,000 or less) and New York regulations effective February 1, 2023 with a six-month grace period (up to $2,500,000); special rules apply to brokers; New York requires disclosing "how and by whom a broker will be compensated". | V/3P https://www.goodwinlaw.com/en/insights/publications/2022/06/06_13-california-finalizes-commercial-financing ; V/3P https://www.goodwinlaw.com/en/insights/publications/2023/02/02_14-new-york-finalizes-commercial-financing |
| FTC enforcement pattern | Funding "procurement" companies charging fees on credit cards or loans have been sued for deception. | V/3P https://www.thewbkfirm.com/industry/ftc-obtains-injunction-against-funding-procurement-company-barring-contact-with-small-business-clients-over-fraud-allegations |
| Personal and consolidation loan broker licensing, APR caps, state fee limits | Not researched to a usable level. Search turned up only mortgage-rule and Illinois 36% cap items; not used. | unverified |

## 9. Open gaps

- First-hand broker voices (Reddit and forums): not collected.
- Funded-rate and approval-rate benchmarks for small business funding brokers: none found.
- Numeric negative-day and position limits per lender: none published in fetched pages.
- Personal loan, consolidation, and 0% personal card broker workflows and lender criteria: thin; only document lists and the stacking guide.
- How small brokers actually use GHL, HubSpot, or Salesforce for funding: no source.
- Centrex, LendSaaS, Lendflow real prices: not public.

## 10. What the Trifecta CRM should build

Each item is tied to a sourced fact (section number or URL) or labelled "assumption".

### 10.1 Pipelines

| Pipeline | Stages | Tied to |
|---|---|---|
| Funding deal (Dave, one per client request) | New Application, Contacted / Pre-qualified, Docs Needed, Docs Complete, In Review (Dave), Ready for Ashley, Submitted to Lenders, Offer Received, Offer Accepted, Closing / E-sign, Funded, Fee Invoiced, Fee Collected. Outcome lanes: Declined (all lenders), Changed Mind, DQ, Nurture. | Source sequence "New lead, Contacted, Docs requested, File complete, Submitted, Countered, Funded" (3.1, V/3P https://www.fintegrationfs.com/post/mca-broker-software-brokers-vs-direct-lenders). The brief's 5 stages become the outcome lanes. The exact stage names are an assumption. The brief's own metric "Deals that leave Documents Needed within 7 days" requires a Docs Needed stage. |
| Lender submission (Ashley, one per deal and lender) | Queued, Submitted, Stip Requested, Counter, Approved / Offer, Declined, Accepted, Funded | Lender replies are approvals, counters, stips, declines (V https://www.herondata.io/brokers/decision-intake). Per-lender tracking of where each deal was sent and turnaround (V/3P Fintegration). |
| Renewal / refinance | Eligible, Contacted, Re-applied, Funded | MCA-type renewals around 50% paid (V https://docs.youlend.com/docs/renewals-guide); residuals on renewals (V UCS ISO page). Whether Trifecta's products renew is an assumption to confirm with Ashley. |
| Nurture | Decline reason, Reapply date, Re-engaged | "Fix and reapply" pattern, three-month cushion for NSF issues (V UCS line-of-credit page). Reapply window length: assumption. |

### 10.2 Fields

| Group | Fields | Tied to |
|---|---|---|
| Intake and pre-qual | Lead source, product wanted, amount, purpose, entity type, state, industry, time in business, monthly revenue, credit range, existing debts or advances, bankruptcy, SMS/email consent | Lender box fields in 3.2 (V Bluevine, Credibly, UCS). Consent per the brief (risk: texting rules). |
| Document checklist | Per-product checklist (tables in 2.2) with received / missing / expired per item; statement period coverage | UCS, Upstart, SBA (2.2). Completeness is a named problem (V Ocrolus). |
| Review (Dave) | Avg monthly deposits, min monthly deposits, average daily balance, NSF count, negative days, existing positions, owner credit range, notes, "ready" flag | V https://www.herondata.io/brokers/bank-statement-scrubbing ; V UCS MCA page. Entered by hand in phase 1 (assumption: no automated statement analysis). |
| Lender record | Min score, min time in business, min revenue/deposits, max NSF, max negative days, max positions, entity types, states excluded, industries excluded, amount range, products, submission method (API/email/portal), typical speed, commission rule | Credit box = tiers, states, industries, bank rules (V Heron lender matching); example values in 3.2. Values are entered by Ashley (assumption). |
| Submission | Lender, product, date sent, method, status, decision date, decline reason, stip list | V Heron decision intake; V/3P Fintegration. |
| Offer | Lender, amount, term, rate or factor, payment, fees, expiry, accepted flag, disclosure sent | Offer links exist (V LendSaaS); disclosure rules (V/3P Goodwin CA/NY). Field list is an assumption. |
| Funding | Funded date, funded amount, lender, lender commission expected and received | "Expected and realized commissions" (V/3P Fintegration). |
| Fee and split | Fee rate (default 10%, editable per deal), fee amount, invoice status, paid date, Trifecta 60% / Ashley 40% amounts, Ashley invoice received and paid | The brief (V). Split has no public norm (section 1). |
| Compliance flags | SBA deal flag with agent fee details (Form 159); state of client; fee-disclosure text sent; broker-compensation disclosure | V Form 159 text (section 8); V/3P Goodwin NY "how and by whom a broker will be compensated". |

### 10.3 Features

| Feature | Why | Tied to |
|---|---|---|
| One application link with source tracking and an instant text | Brief goal; source attribution prevents "silent lead decay" | V/3P Fintegration; V UCS ISO page (under five minutes) |
| Document portal by product, with automatic reminders and a completeness check | Document chasing is the most cited pain | V Kaaj; V Ocrolus; V Lendflow CRM article (secure portal, SMS reminders) |
| Review sheet for bank statement metrics | Lenders decide on these | V Heron scrubbing; V UCS MCA |
| Lender directory with box criteria and a "who fits this deal" filter that shows why a lender matches or is excluded | Wrong-lender submissions and lost days per decline | V (vendor claims) Heron lender matching; V Kaaj. Rule-based only in phase 1 (assumption). |
| Per-lender submission log, stip tracker, decline reasons | Lender back-and-forth | V Heron decision intake; V Kaaj |
| Decline waterfall prompt: when a lender declines, suggest the next eligible lender | Declined files can be re-routed | V Lendflow; V Lendflow second look |
| Offer comparison and acceptance with e-sign | Standard in LOS/CRM tools | V LendSaaS; V Lendflow CRM article |
| Fee invoice after funding with automatic 60/40 and "expected Ashley invoice" check | Brief section 5 and 8; commission/split errors are a named pain | V (brief); S ConvergeHub; V/3P Fintegration |
| Lender commission ledger (expected vs received, 100% Trifecta) | "Expected and realized commissions" | V/3P Fintegration; V ConvergeHub (payout notifications, discrepancies) |
| Partner view for Ashley: only deals assigned to her, hide client ID and SSN files until "Ready for Ashley", read-only on fees except her invoice | Limited-access patterns | V GHL Only Assigned Data and followers; V LendingWise broker scoping. Hiding documents by stage is an assumption. |
| Audit trail of who changed a deal stage, lender status, or fee | Disputes about splits and status | assumption (ConvergeHub S describes dispute pain) |
| Nurture automations for Declined and Changed Mind, and renewal alerts | Declines and renewals recover revenue | V Lendflow second look (vendor claim); V YouLend renewals |
| SBA guard: flag SBA deals, show a Form 159 reminder, and warn that a contingent fee needs attorney sign-off | Form 159 text | V Form 159 |
| Role-based access to sensitive documents; keep ID and bank statements stored in the compliant store the brief chooses | Brief anti-goal and risk notes | V (brief) |

### 10.4 KPIs and dashboard

| KPI | Calculation | Tied to |
|---|---|---|
| Applications per month, by source | Count of new deals by source | Brief; Fintegration source attribution |
| Docs complete within 7 days | Share of deals that leave Docs Needed within 7 days | Brief |
| Application-to-funded rate and funded / sent-to-Ashley rate | Funded deals / deals that reached each earlier stage | Brief; ConvergeHub "conversion rates across pipeline stages". No external benchmark exists, so show Dave's own trend, no target (assumption). |
| Days to fund and days in each stage | Stage timestamps | Brief; SBA 21-day median as a reference for SBA deals only |
| Approval rate and median decision time, per lender | Approved / submitted; median days from submission to decision | ConvergeHub approval tracking (V); Floify and Connective analogs (S) |
| Decline reasons | Count by reason and lender | Heron decision intake (V); Lendflow second look (V) |
| Average funded amount | Mean of funded amounts, by product | assumption |
| Fees invoiced, collected, outstanding | From invoices | Brief; Fintegration |
| Trifecta share, Ashley owed, Ashley unpaid | 60% / 40% applied to collected fees (assumption: split applies to collected, not invoiced, fees; confirm with Dave) | Brief |
| Lender commission expected vs received | Per deal and per lender | V/3P Fintegration |
| Renewal-eligible clients and renewal conversion | Count and share | YouLend (V); assumption on Trifecta products |

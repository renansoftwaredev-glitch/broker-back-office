# Business credit building and personal funding (US, 2026): research for Trifecta Funding

Researched 2026-10-08. Scope: what the two services are, how they work, what regulators warn about, what tools exist, which KPIs fit, and what the Trifecta CRM should build. This is a record of what sources say. It is not financial, legal or credit advice.

## How to read this file

**Basis tags** (each fact carries a URL and one tag):

| Tag | Meaning |
|---|---|
| V | Official page fetched and read in this session |
| S | Search-result excerpt only; page not read |
| 3P | Third-party page (blog, vendor, review site, statute mirror), read or excerpted |
| unverified | No source found, fetch failed, or sources conflict |

Limits:
- "Read" means the page was fetched and a model-written extract of it was returned. Re-open the page before any client-facing or ad copy use.
- Prices, APRs and rates were captured on 2026-10-08 and change often.
- Blocks were not bypassed. Blocked or unreadable pages are named in section 7.
- `[A]` marks an assumption (Trifecta's own convention or guess, not a sourced fact).

---

## 1. Findings in brief

1. Business credit is built from a clean entity (entity, EIN, bank account, consistent address and phone), a D-U-N-S number, and a few vendor or card accounts that actually report. Reporting is voluntary for vendors and issuers, so each tradeline must be verified on the bureau file, not assumed.
2. Vendor lists online are mostly third-party claims. Vendors' own pages are often silent or say reporting is optional (section 2.3).
3. Business credit monitoring ranges from free summaries to about $149 to $1,999 per year per bureau product, and $39.99 to $74.99 per month for Nav Prime (section 2.4).
4. Personal funding preparation centers on the factors lenders and scoring models publish: payment history, utilization, new credit and inquiries, DTI, and income documents. Soft-pull prequalification is the common first step; a hard pull comes at application or funding, and the trigger differs by lender (section 3).
5. Regulators have repeatedly acted against "funding" firms that stacked cards, took upfront fees, inflated client incomes, sold authorized-user tradelines, or guaranteed results (section 4). Those cases define the guardrails the CRM should enforce.
6. No sourced credit-repair CRM read in this research includes business-credit or funding modules (section 5).

---

## 2. Business credit building

### 2.1 Setup steps

| # | Step | What sources say | Source |
|---|---|---|---|
| 1 | Entity | LLC, LLP or corporation creates a distinct legal entity; sole proprietorships do not. Experian and D&B say the same. | [V](https://www.sba.gov/blog/how-build-business-credit-quickly-5-simple-steps) [V](https://www.experian.com/small-business/establish-business-credit) [V](https://www.dnb.com/en-us/smb/resources/credit-scores/how-to-build-business-credit.html) |
| 1a | Ownership reporting (FinCEN BOI) | FinCEN's page says U.S.-formed companies are exempt from Beneficial Ownership Information reporting (interim final rule 2025-03-26; page says the exemption was made final 2026-08-11). Only foreign entities registered in a U.S. state report. | [V](https://www.fincen.gov/boi) |
| 2 | EIN | Free from the IRS. The applicant needs the responsible party's SSN or ITIN. One EIN per responsible party per day. The online session cannot be saved and expires after 15 minutes idle. IRS: "Beware of websites that charge for an EIN." | [V](https://www.irs.gov/businesses/small-businesses-self-employed/apply-for-an-employer-identification-number-ein-online) |
| 3 | Business bank account | Opened with the EIN; keeps business and personal money apart; bank relationships serve as references. | [V](https://www.sba.gov/blog/how-build-business-credit-quickly-5-simple-steps) [V](https://www.experian.com/small-business/establish-business-credit) |
| 4 | Business address | Choose one address and use it consistently ("Consistency is key for credit bureaus"). | [V](https://www.nav.com/resource/how-to-establish-business-credit/) |
| 5 | Business phone and listing | Experian lists a dedicated business phone line in the business name as a step. Nav adds: get the number listed in directory assistance if possible, and use a professional email on the business's own domain. Nav's 10-step guide adds "dedicated business phone and address". | [V](https://www.experian.com/small-business/establish-business-credit) [S](https://www.nav.com/resource/how-to-establish-business-credit/) [V](https://www.nav.com/resource/open-business-credit-file/) |
| 6 | D-U-N-S number | Free, nine digits, from Dun & Bradstreet. D&B's page gives no processing time. Nav says a day to a couple of weeks. A 3P blog says about 30 days. D-U-N-S Manager lets U.S. non-public companies view and request updates free. | [V](https://www.dnb.com/duns.html) [V](https://www.nav.com/resource/open-business-credit-file/) [3P](https://finmasters.com/how-long-does-it-take-to-build-business-credit/) |
| 6a | Industry code | Nav's 10-step guide lists "choose an industry code" as a step. | [V](https://www.nav.com/resource/open-business-credit-file/) |
| 7 | Find the file at each bureau | Experian: company search is free (match against "more than 27 million companies"); a $12.95 BizVerify report exists "for businesses not yet scored". Equifax: owners can buy their own report; Equifax points to the reseller eCredable. D&B: view scores through Credit Insights. | [S](https://www.experian.com/small-business/business-credit-reports) [V](https://smallbusiness.experian.com/pdp.aspx?pg=products-and-pricing) [V](https://www.equifax.com/business/product/business-credit-reports/) [V](https://www.dnb.com/en-us/utilities/small-business-pricing.html) |
| 8 | Trade accounts that report | Apply for net terms with vendors that report; SBA "Rule of Three": structure plus EIN, credit in the company's name, pay on or ahead of the due date. Nav: start with 2 to 3 reporting accounts; add more after 30 to 60 days; "tier 2" later. | [V](https://www.sba.gov/blog/how-use-rule-three-create-business-credit-profile) [V](https://www.nav.com/resource/how-to-establish-business-credit/) |
| 9 | Business card or charge card | Nav lists a business credit or charge card as step 4 of 7. Reporting by issuers is voluntary; no law requires it; most issuers pull the owner's personal credit at application. | [V](https://www.nav.com/resource/how-to-establish-business-credit/) [S](https://www.nav.com/business-credit-card/best/building-credit/) |
| 10 | Pay on time or early | Experian: paying per agreed terms is "the first and most important step". Nav: PAYDEX 90 to 100 for early payment, 80 to 89 for on time. | [V](https://smallbusiness.experian.com/pdp.aspx?pg=business-credit-score-advice) [V](https://www.nav.com/resource/how-to-establish-business-credit/) |
| 11 | Monitor and dispute | SBA: check all three business bureaus; each collects different data; correct wrong data with the right agency. | [V](https://www.sba.gov/blog/how-build-business-credit-quickly-5-simple-steps) |

SBA also notes that a new business's loan eligibility is typically based on the owner's personal credit score, so personal credit still matters during business-credit building. [V](https://www.sba.gov/business-guide/plan-your-business/establish-business-credit)

### 2.2 Bureaus and scores

| Bureau | Score or index | Facts | Source |
|---|---|---|---|
| Dun & Bradstreet | PAYDEX, 1 to 100 | Higher means more likely to pay on time. Built from "Trade Experiences" that suppliers submit voluntarily; D&B reviews, verifies and approves them first. D&B "cannot guarantee that trade references will be accepted". Minimum for a score: 3 payment experiences from 2 suppliers (Bankrate, 3P); D&B's own pages read here do not state a minimum. | [V](https://www.dnb.com/en-us/smb/resources/credit-scores/what-is-paydex-score.html) [V](https://www.dnb.com/en-us/smb/resources/credit-scores/what-is-a-trade-reference-impact-credit-scores.html) [3P](https://www.bankrate.com/credit-cards/business/what-is-paydex-score) |
| Experian Business | Intelliscore Plus, 1 to 100 | 76 to 100 low risk; 1 to 10 high risk. Factors: trade experiences, balances, payment habits, utilization and trends; public records; years in business, industry, company size. Middle bands (51 to 75, 26 to 50, 11 to 25) are from a search excerpt. | [V](https://smallbusiness.experian.com/pdp.aspx?pg=business-credit-score-advice) [S](https://www.experian.com/blogs/small-business-matters/2021/08/12/good-business-credit-score/) |
| Equifax Business | Business credit report with risk score and Payment Index | Report holds company profile, credit summary, public records, 12-month payment trend versus industry norm, and a risk score. Score ranges were not on the pages read. A search excerpt gives Payment Index 0 to 99 (closer to 0 is better) and Commercial Delinquency Score 101 to 662. | [V](https://www.equifax.com/newsroom/all-news/-/story/what-makes-up-a-commercial-credit-score-/) [S](https://assets.equifax.com/marketing/US/assets/efx-2036_bcir_plus_2-0.pdf) |
| FICO SBSS | Small Business Scoring Service | Nav sells it in its Expand plan. SBA Procedural Notice 5000-875701 (effective 2026-01-16) and supplemental guidance 5000-876777 (effective 2026-03-01) sunset the SBSS score for 7(a) small loans. The notice pages read do not show the details. A 3P blog says the cutoff is loans under $350,000 and that the minimum had moved from 155 to 165. | [V](https://legacy.sba.gov/document/procedural-notice-5000-875701-sunset-sbss-score-7a-small-loans) [V](https://legacy.sba.gov/document/procedural-notice-5000-876777-sba-procedural-notice-5000-876777-sunset-sbss-score-supplemental-guidance) [3P](https://beancount.io/blog/2026/08/06/sba-7a-small-loans-fico-sbss-sunset-debt-service-coverage-dscr-2026-guide) |

Business credit reports are not covered by FCRA-style consumer rights: the CFPB says small businesses "don't necessarily have the same set of rights" to dispute errors, and calls business credit agencies "opaque". [V](https://www.consumerfinance.gov/about-us/blog/inaccurate-small-business-credit-reports-can-block-access-to-loans) (dated 2022-02-18)

### 2.3 Vendors and starter tradelines

Reporting is voluntary and varies by vendor. D&B: suppliers "voluntarily submit" payment experiences. [V](https://www.dnb.com/en-us/smb/resources/credit-scores/what-is-paydex-score.html) Nav: "Not all accounts report to business credit bureaus." [V](https://www.nav.com/resource/how-to-establish-business-credit/)

**Vendor claims from Nav's list** (a third party's claims about vendors; Nav page read, vendor reporting not confirmed by the vendors; page dated 2026): [3P](https://www.nav.com/blog/this-new-service-can-help-you-build-business-credit-faster-31623/)

| Vendor | Bureaus per Nav | Notes per Nav |
|---|---|---|
| Quill | Experian | $100 minimum order; instant decision; 1 to 3 billing cycles to appear |
| Uline | Experian | may need 5+ purchases before net-30 |
| Crown Office Supplies | Experian | $99/yr fee; 90+ days operating; no personal credit check |
| Creative Analytics | Experian | $79/yr fee; 60 to 90 days to report; D-U-N-S and EIN needed |
| Wise Business Plans | Experian, Equifax, other | $99/yr fee |
| Branded Apparel Club | Experian, Equifax, other | $69.99/yr membership |
| Grainger | "Not confirmed" | 1 to 3 cycles to appear |
| HD Supply, Harbor Freight, Staples, Newegg Business | Experian | various conditions |
| IKEA (Slope financing) | Equifax | 1+ year old, $85K+ annual revenue |
| Amazon | Experian, Equifax, other | Pay by Invoice (invitation only) does not report; Amazon credit card reports |

Nav's general statement: net-30 accounts "typically" take one to three billing cycles (roughly 30 to 90 days) to appear on reports. [3P](https://www.nav.com/blog/this-new-service-can-help-you-build-business-credit-faster-31623/)

**What the vendors' own pages say:**

| Vendor | Own-page statement | Source |
|---|---|---|
| Quill | Net 30, $100 cart minimum, instant decision. Approved customers have "the option to share your information with credit reporting agencies". Unpaid invoices may be referred to accounts receivable, "which could negatively impact your credit score". A search excerpt mentions a D&B Trade Exchange program. Declined applicants can reapply after 90 consecutive days of card orders. | [V](https://www.quill.com/quill-net-30/cbi/94.cshtml) [S](https://www.quill.com/quill-net-30/cbi/94.cshtml) |
| Uline | Net 30 for qualified business customers via "Invoice Me" at checkout. The page says nothing about bureau reporting. | [V](https://www.uline.com/CustomerService/ULINE_FAQ_Ans?FAQ_ID=104) |
| Crown Office Supplies | Search excerpt: $99 annual fee; reports payment activity monthly to business credit bureaus in the business's name. Page fetch returned HTTP 403 and was not retried. | [S](https://crownofficesupplies.com/net30-application/) |

Conflict: Nav says Quill reports to Experian; Quill's page frames reporting as optional sharing. Treat every vendor's bureau list as unverified until it appears on the client's actual bureau file.

**Other starter-tradeline routes:**
- Membership tradeline: Nav says it "submits your Nav Prime membership payments as a tradeline to all the major business credit bureaus (Experian, Equifax, and Dun & Bradstreet)" monthly on the first of each month, with processing of 14 to 45 business days. Nav's 7-step guide says Prime offers "up to 2 active tradelines". [V](https://www.nav.com/nav-prime/) [V](https://www.nav.com/resource/how-to-establish-business-credit/)
- Reporting existing bills: eCredable "Business Lift" reports existing accounts (SaaS, virtual office, business utilities), can add up to 24 months of payment history, and reports to D&B, Equifax Business and Experian Business. Pricing not shown. [V](https://www.ecredable.com/)
- Business cards and tier-2 accounts: Nav says to add tier-2 accounts after 30 to 60 days. A 3P site says reporting and fees "change often, so confirm current terms with each vendor". [V](https://www.nav.com/resource/how-to-establish-business-credit/) [S](https://creditstrong.com/tier-2-business-credit-vendors)
- EIN-only business cards "normally only report to business credit bureaus" (Nav, search excerpt). [S](https://www.nav.com/business-credit-card/best/ein/)

### 2.4 Business credit monitoring services (own pages)

| Service | Plan | Price | Features | Source |
|---|---|---|---|---|
| Nav Prime | Free | $0/mo | Basic business credit ranges (D&B, Experian, Equifax); 1 personal score (Experian); basic funding-readiness snapshot | [V](https://www.nav.com/nav-prime/) |
| | Track | $39.99/mo | Prime membership tradeline; 6 scores and report data (D&B, Experian, Equifax, TransUnion); funding-readiness assessment; lender-partner discounts | [V](https://www.nav.com/nav-prime/) |
| | Build | $49.99/mo | Track plus Nav Credit Builder Card (beta) and automated bookkeeping tools | [V](https://www.nav.com/nav-prime/) |
| | Expand | $74.99/mo | Build plus 1-on-1 monthly coaching, FICO SBSS score, 7 scores | [V](https://www.nav.com/nav-prime/) |
| | Billing | Quarterly billing saves 20% | | [V](https://www.nav.com/nav-prime/) |
| Experian | Business Credit Advantage | $199/yr, 1 business | Intelliscore Plus, industry benchmarks, SBFE rating, payment trends, judgments, liens, UCC; continuous monitoring with email alerts | [V](https://smallbusiness.experian.com/pdp.aspx?pg=products-and-pricing) |
| | Reports | CreditScore $59.95; ProfilePlus $69.95; BizVerify $12.95 | Per-report purchases | [V](https://smallbusiness.experian.com/pdp.aspx?pg=products-and-pricing) |
| | Business CreditScore Pro | $1,995/yr full; $1,495/yr summary | Up to 30 reports a month | [V](https://smallbusiness.experian.com/pdp.aspx?pg=products-and-pricing) |
| Dun & Bradstreet | Credit Insights Score View | $15/mo or $149/yr | | [V](https://www.dnb.com/en-us/utilities/small-business-pricing.html) |
| | Basic | $49/mo or $499/yr | Monitor your profile | [V](https://www.dnb.com/en-us/utilities/small-business-pricing.html) |
| | Plus | $149/mo or $1,499/yr | "Build": submit financial and payment data, peer comparison, expanded alerts (feature text from a search excerpt) | [V](https://www.dnb.com/en-us/utilities/small-business-pricing.html) [S](https://www.dnb.com/en-us/products/dnb-credit-insights/dnb-credit-insights-plus.html) |
| | Premium | $199/mo or $1,999/yr | | [V](https://www.dnb.com/en-us/utilities/small-business-pricing.html) |
| | CreditSignal (free) | $0 | Shows some D&B scores for 14 days, then directional changes only (search excerpt) | [S](https://businesscredit.dnb.com/product/credit-signal/) |
| | Other D&B listings | Business Listing Basic $99/mo or $999/yr; Plus $119/mo or $1,199/yr; D-U-N-S Registered Seal $299.99/yr | No source read says these are required for credit building | [V](https://www.dnb.com/en-us/utilities/small-business-pricing.html) |
| Equifax | Business credit reports | Price not shown | Owners can buy their own report; page routes orders to approved reseller eCredable | [V](https://www.equifax.com/business/product/business-credit-reports/) |
| eCredable | Business Lift | Price not shown | Reports existing bills to three business bureaus | [V](https://www.ecredable.com/) |
| Others (Creditsafe, etc.) | | Not read | | unverified |

Conflicts: a search excerpt placed the tradeline first in the Build plan and the card in Expand; the Nav page read lists the tradeline from Track and the card from Build. 3P review sites quote Expand at $79.99 against Nav's $74.99. Use the page, re-check before quoting. [V](https://www.nav.com/nav-prime/) [S](https://www.nav.com/nav-prime/) [3P](https://www.zeni.ai/blog/best-business-credit-monitoring-software-2026)

Nav's monitoring page lists alerts for new inquiries, account changes, score changes and public records (liens, judgments, UCC filings). [V](https://www.nav.com/business-credit/when-to-consider-business-credit-monitoring/)

### 2.5 Typical timelines

| Claim | Source | Basis |
|---|---|---|
| Nav 7-step guide: setup weeks 1 to 4; vendors report months 1 to 3; scores appear around days 90 to 120; score growth months 4 to 12. "It may take a few weeks, or even a month or more" for new accounts to show. | https://www.nav.com/resource/how-to-establish-business-credit/ | V (vendor-reported) |
| Nav 10-step guide: initial scores "often" 60 to 90 days after vendors begin reporting; D-U-N-S a day to a couple of weeks. | https://www.nav.com/resource/open-business-credit-file/ | V (vendor-reported) |
| Nav net-30 page: one to three billing cycles (about 30 to 90 days) for a new account to appear. | https://www.nav.com/blog/this-new-service-can-help-you-build-business-credit-faster-31623/ | 3P |
| D&B: "There's no standard amount of time for establishing a business credit file." | https://www.dnb.com/en-us/smb/resources/credit-scores/how-to-build-business-credit.html | V |
| Experian and SBA pages read give no timelines. | https://www.experian.com/small-business/establish-business-credit ; https://www.sba.gov/business-guide/plan-your-business/establish-business-credit | V |
| Self.inc (2022-09-12): two to three years of building before being considered for a startup loan. | https://www.self.inc/blog/how-long-does-it-take-to-build-business-credit | 3P |
| Finmasters: first score can take upwards of 6 months; basic profile 3 to 6 months; strong profile 1 to 2 years. | https://finmasters.com/how-long-does-it-take-to-build-business-credit/ | S |
| Nav Prime membership tradeline: processing 14 to 45 business days. | https://www.nav.com/nav-prime/ | V |

Timelines come from vendors and bloggers selling these services. No regulator or bureau gives a standard figure. The CRM should treat them as editable expectations, not promises.

### 2.6 What a CRM can track per client (data the sources imply)

Section 8 turns this into a spec. The trackable items the sources point to:
- Each setup step in 2.1 with a date, an evidence note and an owner.
- The same business name, address and phone across the entity filing, bank, listings and vendor applications (Nav, Experian).
- A bureau-file check per bureau: found or not, score, date (SBA tells owners to check all three).
- Each tradeline from application to "visible on the bureau file" (voluntary reporting; 1 to 3 billing cycles).
- Due date, paid date and days beyond terms for each invoice (PAYDEX is driven by payment timing).
- Monitoring subscription, price, renewal date (D&B auto-renewal practices drew an FTC order; section 4.5).

---

## 3. Personal funding (personal loans, 0% cards, consolidation)

### 3.1 How brokers prepare clients

These are the factors the published sources name. The sources do not say what any lender's cutoff is, except where noted.

| Factor | What sources say | Source |
|---|---|---|
| Score model | FICO weights: payment history 35%, amounts owed 30%, length of history 15%, new credit 10%, credit mix 10%. | [V](https://www.myfico.com/credit-education/whats-in-your-credit-score) |
| Utilization | Experian: aim for no more than 30% on total and on each card; the highest scorers tend to stay under 10%. Equifax and TransUnion also cite 30% (search excerpt). | [V](https://www.experian.com/blogs/ask-experian/how-much-credit-should-i-use/) [S](https://www.equifax.com/personal/education/debt-management/articles/-/learn/credit-utilization-ratio/) |
| Inquiries | Hard inquiries come from applications and affect scores; soft inquiries (prescreens, own checks, account reviews) do not. Average hard-inquiry cost 5 to 10 points; stays on the report up to two years; FICO counts only the last 12 months. A myFICO blog excerpt says one inquiry usually costs "less than five points". | [V](https://www.consumerfinance.gov/ask-cfpb/what-is-a-credit-inquiry-en-1317/) [V](https://www.myfico.com/credit-education/credit-reports/manage-credit-inquiries) [S](https://www.myfico.com/credit-education/blog/rate-shop) |
| Rate-shopping window | Recent FICO versions treat multiple inquiries of the same type (student, auto, mortgage) within 45 days as one; older versions use 14 days. The source does not say whether personal-loan or credit-card applications are covered. | [V](https://www.myfico.com/credit-education/credit-reports/manage-credit-inquiries) |
| Credit report accuracy | Free reports at AnnualCreditReport.com; consumers can dispute errors themselves for free; accurate negative items cannot be removed and stay seven years (bankruptcy ten). | [V](https://www.sba.gov/business-guide/plan-your-business/establish-business-credit) [V](https://www.consumerfinance.gov/ask-cfpb/what-is-the-difference-between-credit-counseling-and-debt-settlement-debt-consolidation-or-credit-repair-en-1449/) [V](https://consumer.ftc.gov/articles/fixing-your-credit-faqs) |
| Debt-to-income | CFPB: monthly debt payments divided by gross monthly income. The 43% figure in CFPB material is a mortgage (Qualified Mortgage) rule, not a personal-loan rule. SoFi's education page says a 36% maximum; a SoFi search excerpt says "40% or less". | [S](https://files.consumerfinance.gov/f/201301_cfpb_ability-to-repay-summary.pdf) [V](https://www.sofi.com/learn/content/typical-personal-loan-requirements/) [S](https://www.sofi.com/learn/content/typical-personal-loan-requirements/) |
| Income documents | Upgrade: ID, pay stub, W-2 or tax return, employer details, bank account for deposit. SoFi: pay stubs, W-2s, tax returns (self-employed), employer letters, bank statements. Upstart: most applicants get an instant decision without extra documents. | [V](https://www.upgrade.com/personal-loans/) [V](https://www.sofi.com/learn/content/typical-personal-loan-requirements/) [V](https://www.upstart.com/personal-loans) |
| Consolidation | CFPB: borrow to repay separate loans; watch for teaser rates that expire and longer repayment that can raise total cost. CFPB distinguishes consolidation from nonprofit credit counseling (payment plans), debt settlement and credit repair. | [V](https://www.consumerfinance.gov/ask-cfpb/what-is-the-difference-between-credit-counseling-and-debt-settlement-debt-consolidation-or-credit-repair-en-1449/) |
| Consolidation mechanics by lender | Upgrade supports consolidation and gives a rate discount to borrowers who use proceeds to pay off debt. Discover loans cannot directly pay any Capital One account (including Discover or Capital One cards), secured loan or post-secondary education loan. | [V](https://www.upgrade.com/personal-loans/) [V](https://www.discover.com/personal-loans/) |
| Counseling alternative | FTC: nonprofit credit counseling and debt management plans exist; never pay anyone before they help settle debts. | [S](https://consumer.ftc.gov/articles/how-get-out-debt) |
| 0% cards | CFPB: a 0% intro APR does not add interest on the promoted balance during the promotion; deferred-interest offers add back-dated interest if not paid in full; balance-transfer fees may apply on 0% offers; new purchases can accrue interest. | [S](https://www.consumerfinance.gov/ask-cfpb/what-is-a-balance-transfer-fee-can-a-balance-transfer-fee-be-charged-on-a-zero-percent-interest-rate-offer-en-53/) [S](https://www.consumerfinance.gov/archive/blog/how-understand-special-promotional-financing-offers-credit-cards/) |

### 3.2 Lender and issuer criteria (as published, 2026-10-08)

**Personal loans:**

| Lender | Published criteria and terms | Pull timing | Source |
|---|---|---|---|
| Discover | Minimum individual or household income $25,000; $2,500 to $40,000; APR 6.99% to 24.99%; no fees; no minimum score stated | Soft to check rate; consent to hard inquiry if you proceed with application | [V](https://www.discover.com/personal-loans/) |
| Upgrade | $1,000 to $50,000; APR 7.74% to 35.99%; origination fee 1.85% to 9.99%; 24 to 84 months; no minimum score stated | Soft to check rate; hard "when funding" | [V](https://www.upgrade.com/personal-loans/) |
| Upstart | $1,000 to $75,000; APR 6.3% to 35.99%; origination example 8.15% ($815 on $10,000); income required, no minimum stated; considers education; no minimum score stated | Soft to check rate; hard when proceeding with full application | [V](https://www.upstart.com/personal-loans) |
| LightStream | Targets good-to-excellent profiles: several years of history with varied account types, stable income, assets, few delinquencies; no origination fees; rate 0.50% higher without AutoPay; 24 to 240 months | Not stated on page | [V](https://www.lightstream.com/personal-loans) |
| SoFi (education page) | Score of 580 or better, 670+ for better terms; DTI max 36%; docs: pay stubs, tax returns, bank statements, proof of employment; origination fees 1% to 10%. SoFi is a lender, not a neutral source. | Soft for prequalification; hard on application | [V](https://www.sofi.com/learn/content/typical-personal-loan-requirements/) |

**0% intro APR cards:**

| Issuer / card | Published | Source |
|---|---|---|
| Chase Freedom Unlimited | "0% intro APR for 15 months from account opening on purchases and balance transfers"; balance-transfer fee applies (amount not shown in the extract); subject to credit approval; not available to current holders or to holders who received a new-cardmember bonus in the last 24 months; page offers "Check for Offers" without saying soft or hard | [V](https://creditcards.chase.com/cash-back-credit-cards/freedom/unlimited) |
| Citi Simplicity | "Generally recommended to have good to excellent credit"; intro APR months and balance-transfer fee were blank placeholders on the page read | [V](https://www.citi.com/credit-cards/citi-simplicity-credit-card) |
| Capital One (all cards) | Pre-approval check is a soft inquiry using income and date of birth; accepting an offer triggers a hard inquiry; verification may still be required; not eligible with a credit freeze or lock; restrictions if applications were made multiple times within 30 days | [V](https://www.capitalone.com/credit-cards/preapprove/) |
| Wells Fargo Reflect | Page returned HTTP 404 | unverified |
| American Express Check for Offers | Fetch returned truncated content | unverified |
| Chase "5/24"-style rules | No issuer page read states any such rule | unverified |

### 3.3 Soft pulls versus hard pulls when shopping

| Point | Source | Basis |
|---|---|---|
| Soft inquiries (prescreens, own checks, account reviews) do not affect scores; hard inquiries from applications do. | https://www.consumerfinance.gov/ask-cfpb/what-is-a-credit-inquiry-en-1317/ | V |
| Prequalification and pre-approval use a soft pull; neither is a final lending decision; the lender can still deny or change terms (for example on DTI). | https://www.discover.com/personal-loans/resources/learn-about-personal-loans/prequalified-vs-preapproved/ | V |
| Final offers can change after the hard pull and income verification. | https://www.discover.com/personal-loans/resources/learn-about-personal-loans/prequalified-vs-preapproved/ ; search excerpt of other lenders | V / S |
| The hard-pull trigger differs: Discover at application consent, Upgrade at funding, Upstart at full application, Capital One cards at offer acceptance. | Section 3.2 sources | V |
| The 45-day shopping window is documented for student, auto and mortgage inquiries; the source does not list personal loans or credit cards. | https://www.myfico.com/credit-education/credit-reports/manage-credit-inquiries | V |
| For a consumer report pulled by a third party, FCRA permits a report "in accordance with the written instructions of the consumer". | https://www.ftc.gov/system/files/ftc_gov/pdf/fcra-may2023-508.pdf (search excerpt) | S |

---

## 4. Risks and abuses (regulator sources)

### 4.1 Card stacking

| Case | What the regulator says | Source |
|---|---|---|
| FTC v. Seed Consulting / Credit Navigator (announced 2021-01-29) | Charged $3,000 to $4,000 to apply for many cards (lines over $50,000), called "credit card stacking". Inflated applicants' incomes by about $100,000. Consumers used the lines to pay for training that did not deliver. Cited FTC Act, Telemarketing Sales Rule, Credit Repair Organizations Act, Consumer Review Fairness Act. Settlement: $2.1 million to consumers; ban on obtaining credit cards for consumers for fees; ban on misrepresenting financial status to financial institutions. | [V](https://www.ftc.gov/news-events/news/press-releases/2021/01/ftc-acts-stop-nevada-companies-charging-consumers-thousands-open-credit-cards-pay-training-schemes) |
| FTC v. Seek Capital (complaint 2024-11-15) | Advertised business loans; instead applied for many personal cards in owners' names and charged 10% of total credit; early termination fees up to $995; harassing telemarketing; review manipulation; over $37 million in losses. | [V](https://www.ftc.gov/news-events/news/press-releases/2024/11/ftc-takes-action-against-bogus-business-finance-scheme-seek-capital-costing-small-business-owners) |
| Seek Capital final order (announced 2025-11-17; order 2025-10-01) | $48,280,328 judgment, suspended in part; permanent ban from credit, loans, business financing, debt relief and credit repair services. Alleged misrepresentation of "special relationships" with lenders and zero percent APR terms, and "no upfront fees" claims alongside cancellation fees. | [V](https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc) |
| FTC v. Growth Cave / Apex Mind, "Buffalo Bridge" (complaint 2025-03-07) | Credit repair and "0% interest business loans" for $6,800 upfront; per the complaint it merely signed consumers up for multiple business credit cards. Cited FTC Act, Business Opportunity Rule, CROA, Reviews and Testimonials Rule. About $50 million in consumer harm. | [V](https://www.ftc.gov/news-events/news/press-releases/2025/03/ftc-takes-action-stop-sprawling-growth-cave-business-opportunity-credit-repair-scam) |
| Growth Cave settlement (2026-01-27) | $48,597,538 judgment, partly suspended; bans on business opportunities and credit repair; limits on AI use in marketing. | [V](https://www.ftc.gov/news-events/news/press-releases/2026/01/ftc-secures-settlement-banning-growth-cave-defendants-marketing-selling-business-opportunities) |

Income inflation is a separate violation: CROA bars advising a consumer to make untrue or misleading statements to creditors about creditworthiness. [3P statute mirror](https://www.law.cornell.edu/uscode/text/15/1679b) FTC consumer advice lists "ask you to lie on credit applications" among red flags. [V](https://consumer.ftc.gov/consumer-alerts/2026/01/spot-scams-when-fixing-your-credit)

### 4.2 Misleading funding guarantees and fee timing

| Rule or case | What it says | Source | Basis |
|---|---|---|---|
| TSR 16 CFR 310.4(a)(4) | No advance fee for a loan or extension of credit when the seller "has guaranteed or represented a high likelihood of success" in obtaining it. | https://www.law.cornell.edu/cfr/text/16/310.4 (eCFR link redirected to an unblock page and was not followed) | 3P mirror |
| TSR 310.4(a)(2) | No payment for credit repair until the promised time frame has expired and the seller has provided a consumer report showing the promised results. | same | 3P mirror |
| FTC TSR business guide | Headings confirm payment restrictions for credit repair and advance-fee loans and the ban on false statements to induce payment. | https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule | V (headings only) |
| CROA 15 U.S.C. 1679b(b) | No money charged or received for a credit repair service "before such service is fully performed". | https://www.law.cornell.edu/uscode/text/15/1679b | 3P mirror |
| CROA duties | Truthful statements; written contract with services, costs and timeline; three-day cancellation right; payment only after services are done. | https://consumer.ftc.gov/consumer-alerts/2026/01/spot-scams-when-fixing-your-credit | V |
| FTC on removal claims | "Companies that promise to repair your credit can't remove true information." | https://consumer.ftc.gov/articles/fixing-your-credit-faqs | V |
| BoostMyScore (FTC, March 2020) | Claimed a "guaranteed" biggest-possible FICO boost in under 60 days, about 120 points in two weeks, with advance fees. | https://www.ftc.gov/business-guidance/blog/2020/03/croa-case-shows-why-piggybacking-isnt-answer-consumers-shouldering-bad-credit | V |
| Seek Capital | "No upfront fees" advertising alongside hefty cancellation fees. | https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc | V |

Whether a given Trifecta offer is a "credit repair organization" under CROA, or is sold by telemarketing under the TSR, is a legal question these sources do not settle. [A] Treat both as applicable until counsel says otherwise.

### 4.3 Fake tradelines

| Practice | What the regulator says | Source |
|---|---|---|
| Authorized-user "piggybacking" for a fee | FTC alleged BoostMyScore LLC charged $325 to over $4,000 to add consumers as authorized users on strangers' accounts, without account access, to inflate scores; violations of FTC Act, CROA and TSR; illegal advance fees. | [V](https://www.ftc.gov/business-guidance/blog/2020/03/croa-case-shows-why-piggybacking-isnt-answer-consumers-shouldering-bad-credit) |
| Fraud screening of such tradelines | FICO markets a fraud flag for addresses associated with authorized-tradeline sales (FICO is not a regulator). | [S](https://marketplace.fico.com/first-party-fraud-flags) |
| New credit identities (CPNs) | FTC: a company that promises to create a new credit identity or hide bad credit or bankruptcy is a scam; such firms use stolen SSNs or get people to obtain EINs under false pretenses; using a number other than your own can bring "fines or prison". | [V](https://consumer.ftc.gov/articles/fixing-your-credit-faqs) [S](https://www.consumer.ftc.gov/articles/0225-credit-repair-scams) |
| Identity alteration | CROA bars statements meant to alter a consumer's identification to hide accurate, non-obsolete negative information. | [3P mirror](https://www.law.cornell.edu/uscode/text/15/1679b) |
| Fake or shell business tradelines | No regulator page about fake tradelines inside business-credit-building services was found. A DOJ press release (EDNY, 2025) describes credit lines opened in the names of other people or shell companies in a building-materials theft scheme; it is a different scheme. | [S](https://www.justice.gov/usao-edny/pr/five-individuals-charged-20-million-theft-and-fraud-scheme-targeting-hardware-and-home); the specific case is unverified |

CFPB data: 19.1% of consumers had at least one authorized-user account on their credit record, so authorized-user accounts themselves are normal; the abuse is selling them as a score lever. [S](https://files.consumerfinance.gov/f/documents/BecomingCreditVisible_Data_Point_Final.pdf)

### 4.4 Other conduct the regulators targeted
- Review gating and deleting negative reviews, and contract clauses barring reviews (Seek Capital; Consumer Review Fairness Act in Seed). [V](https://www.ftc.gov/news-events/news/press-releases/2024/11/ftc-takes-action-against-bogus-business-finance-scheme-seek-capital-costing-small-business-owners)
- Telemarketers claiming a purchase was needed for a "background check" (D&B CreditBuilder). [V](https://www.ftc.gov/node/77858)

### 4.5 Business-credit products sold with weak delivery
FTC v. Dun & Bradstreet (announced 2022-01-13): D&B did not give a reliable process to correct report errors; salespeople said CreditBuilder would help add payment history but "thousands of CreditBuilder subscribers could not get any such information added"; automatic annual renewals and escalating prices were not clearly disclosed. Order: investigate and correct disputes in set timeframes, disclose acceptance rates for payment history submissions, refunds for purchases between April 2015 and May 2020, limits on auto-renewal. [V](https://www.ftc.gov/node/77858)

### 4.6 Data handling
The FTC Safeguards Rule covers non-bank financial institutions, with examples including mortgage brokers, credit counselors and "finders". Required: a Qualified Individual, written risk assessment, access controls, encryption of customer information in transit and at rest (or approved alternatives), multi-factor authentication, staff training, service-provider oversight, an incident response plan, and notifying the FTC no later than 30 days after discovery of unauthorized access to unencrypted information of 500 or more consumers. Some provisions exempt institutions with information on fewer than 5,000 consumers. [V](https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know) Whether Trifecta Funding is covered is a legal question. [A]

---

## 5. Tools and pain points

### 5.1 Tools

| Tool | Facts | Source | Basis |
|---|---|---|---|
| Credit Repair Cloud | Personal $49, Start $179, Grow $299, Scale $399, Enterprise $599 per month; private-label client portal, lead capture, affiliate portal, billing from Start up, Zapier/API from Start up. The pricing page mentions no funding or business credit features. | https://www.creditrepaircloud.com/pricing | V |
| Credit Repair Cloud, DisputeFox, Client Dispute Manager | Search excerpt: Credit Repair Cloud $179 to $499 (conflicts with the $599 Enterprise tier on its own page), DisputeFox $129 to $399, Client Dispute Manager $107 per month; all centered on dispute rounds, client records, portals. No funding modules found. | https://www.getapp.com/all-software/a/client-dispute-manager/ | S |
| GoHighLevel pipelines | Job postings from credit repair firms describe GoHighLevel pipelines that sort prospects into Credit Repair, Personal Funding, Business Funding, education and authorized-user tradeline buckets. | https://www.onlinejobs.ph/jobseekers/job/1623930 | S |
| Business credit monitoring | Nav, Experian, D&B, Equifax via eCredable (section 2.4). | various | V |
| Soft-pull prequalification | Lender and issuer tools in section 3.2. | various | V |
| Loan-broker KPI tooling | Floify, Jungo, LenderHomePage publish mortgage-origination metrics (section 6). | https://floify.com/blog/key-performance-metrics-loan-officer | 3P |

### 5.2 Pain points

| Pain point | Evidence | Source | Basis |
|---|---|---|---|
| Tradelines that do not show up | Nav Prime Trustpilot reviews (4.4 of 5, 556 reviews when read): complaints of reporting problems, an incorrect "3 locations to Experian" listing, cancellation trouble, billing failures. A longer individual complaint (search excerpt) says nothing reported to D&B months after signup. Reviews are unverified individual claims. | https://www.trustpilot.com/review/nav.com | 3P |
| Vendor reporting is inconsistent and changes | "Confirm current terms with each vendor"; some vendors do not report until tier 2. Quill frames reporting as optional. | https://creditstrong.com/tier-2-business-credit-vendors ; https://www.quill.com/quill-net-30/cbi/94.cshtml | S / V |
| Submission is not acceptance | D&B "cannot guarantee that trade references will be accepted". | https://www.dnb.com/en-us/smb/resources/credit-scores/what-is-a-trade-reference-impact-credit-scores.html | V |
| Paying to "build" can disappoint | FTC D&B order (section 4.5). | https://www.ftc.gov/node/77858 | V |
| No consumer-style dispute rights for business files | CFPB 2022 blog. | https://www.consumerfinance.gov/about-us/blog/inaccurate-small-business-credit-reports-can-block-access-to-loans | V |
| Different files at each bureau | SBA: "each collects different data". | https://www.sba.gov/blog/how-build-business-credit-quickly-5-simple-steps | V |
| Prequalified is not approved | Discover and others (section 3.3). | https://www.discover.com/personal-loans/resources/learn-about-personal-loans/prequalified-vs-preapproved/ | V |
| Hard-pull timing varies by lender | Section 3.2. | various | V |
| Shopping-window coverage unclear for cards and personal loans | myFICO lists only student, auto and mortgage. | https://www.myfico.com/credit-education/credit-reports/manage-credit-inquiries | V |
| Client relationship ends at graduation | A marketing statement in a search excerpt says the relationship "usually ends at exactly the moment it becomes most valuable". Marketing claim. | https://www.onlinejobs.ph/jobseekers/job/1641682 | S (3P claim) |
| Credit repair churn | A podcast listing claims an average client stays 117 days with about $500 lifetime value. Do not use as a benchmark. | https://www.audible.co.uk/podcast/The-First-48-Hours-That-Decide-If-Your-Credit-Repair-Client-Stays-or-Leaves/B0H1Z3LR4B | unverified |
| No funding module in the credit repair CRM read | Credit Repair Cloud pricing page. | https://www.creditrepaircloud.com/pricing | V |
| Fee timing rules constrain billing | CROA and TSR (section 4.2). | various | V / 3P |

---

## 6. KPIs

KPI definitions are CRM conventions. The "Reference" column names the sourced fact the KPI measures, not a target. No targets are proposed because none were sourced.

### 6.1 Business credit building

| KPI | Definition | Reference | Source | Basis |
|---|---|---|---|---|
| Setup steps complete | Steps done / required steps in 2.1 | Step list | https://www.sba.gov/blog/how-build-business-credit-quickly-5-simple-steps | V |
| Days EIN to first tradeline applied | Calendar days | Nav timeline weeks 1 to 4 | https://www.nav.com/resource/how-to-establish-business-credit/ | V (vendor claim) |
| Days application to visible on bureau, per tradeline and bureau | Days from approval to first appearance | Nav: about 30 to 90 days | https://www.nav.com/blog/this-new-service-can-help-you-build-business-credit-faster-31623/ | 3P |
| Reporting tradelines active | Count verified on a bureau file | Nav: start with 2 to 3; D&B 3 experiences from 2 suppliers | https://www.nav.com/resource/how-to-establish-business-credit/ ; https://www.bankrate.com/credit-cards/business/what-is-paydex-score | V / 3P |
| Reporting verification rate | Tradelines verified on file / tradelines the vendor claimed to report | Vendor claims conflict (section 2.3) | section 2.3 | [A] |
| PAYDEX | D&B score, 1 to 100 | D&B | https://www.dnb.com/en-us/smb/resources/credit-scores/what-is-paydex-score.html | V |
| Intelliscore Plus | Experian score, 1 to 100 | Experian | https://smallbusiness.experian.com/pdp.aspx?pg=business-credit-score-advice | V |
| Equifax Payment Index | 0 to 99, closer to 0 is better | Equifax excerpt | https://assets.equifax.com/marketing/US/assets/efx-2036_bcir_plus_2-0.pdf | S |
| FICO SBSS | Where a lender or product still uses it | Nav Expand; SBA sunset for 7(a) small loans | https://www.nav.com/nav-prime/ | V |
| On-time or early payment rate | Invoices paid on or before due / invoices due | PAYDEX is payment-timing based | https://www.nav.com/resource/how-to-establish-business-credit/ | V |
| Open disputes and days to resolve | Count; days | D&B order requires set timeframes | https://www.ftc.gov/node/77858 | V |
| Monitoring and fee cost per client | Sum of subscription and vendor fees per month | Section 2.4 and 2.3 prices | section 2.4 | V / 3P |

### 6.2 Personal funding

| KPI | Definition | Reference | Source | Basis |
|---|---|---|---|---|
| Revolving utilization (total and per card) at each snapshot | Balance / limit | Experian 30% and under 10% | https://www.experian.com/blogs/ask-experian/how-much-credit-should-i-use/ | V |
| Hard inquiries in last 12 months | Count | FICO counts last 12 months | https://www.myfico.com/credit-education/credit-reports/manage-credit-inquiries | V |
| New accounts opened recently | Count | FICO new credit 10% | https://www.myfico.com/credit-education/whats-in-your-credit-score | V |
| DTI | Monthly debts / gross monthly income | CFPB definition; lender maximums vary (SoFi 36%) | https://www.sofi.com/learn/content/typical-personal-loan-requirements/ | V (lender) |
| Documents-ready rate | Required documents on file / required documents per lender | Section 3.1 | https://www.upgrade.com/personal-loans/ | V |
| Prequalification to application rate | Applications / soft-pull prequalifications | Mortgage-origination KPI adapted to personal funding | https://floify.com/blog/key-performance-metrics-loan-officer | 3P |
| Approval rate | Approved / submitted applications | Same | https://floify.com/blog/key-performance-metrics-loan-officer | 3P |
| Pull-through rate | Funded / applications submitted | Same | https://floify.com/blog/key-performance-metrics-loan-officer | 3P |
| Time to fund | Days from application to funding | Same | https://floify.com/blog/key-performance-metrics-loan-officer | 3P |
| Hard pulls per funded client | Hard inquiries created by Trifecta / funded clients | Hard-pull triggers differ by lender | section 3.2 | [A] |
| Offer cost | APR and origination fee of the accepted offer | Fee ranges in 3.2 | section 3.2 | V |

### 6.3 Both services and the hand-off

| KPI | Definition | Source | Basis |
|---|---|---|---|
| Contracts with written terms and cancellation date recorded | Contracts with both / contracts | CROA duties: https://consumer.ftc.gov/consumer-alerts/2026/01/spot-scams-when-fixing-your-credit | V |
| Fees billed before service delivered | Count (target zero by rule) | CROA 1679b(b), TSR 310.4(a) | 3P mirror |
| Guarantee-language flags in outbound copy | Count | FTC cases (section 4) | V |
| Complaints and refunds per 100 clients | Count / clients | [A] | [A] |
| Graduate-to-funding-consult rate | Credit repair graduates who book a funding consult / graduates | [A] | [A] |
| Days graduate to first funding application | Calendar days | [A] | [A] |
| Revenue per graduate | Sum of funding-service revenue / graduates | [A] | [A] |

---

## 7. Conflicts and gaps

**Conflicts between sources:**
1. Nav Prime plan contents and Expand price (section 2.4).
2. Credit Repair Cloud top tier: $499 (excerpt) versus $599 (own page).
3. Hard-inquiry cost: "less than five points" (myFICO blog excerpt) versus 5 to 10 average (myFICO page read).
4. SoFi DTI: 36% (page read) versus "40% or less" (excerpt).
5. PAYDEX minimum: 3 experiences from 2 suppliers (Bankrate); Nav's 10-step page says 2 tradelines with 3 experiences for an 80+; D&B's pages read are silent.
6. Quill and Uline reporting: Nav's list versus vendors' own pages (section 2.3).
7. Equifax Payment Index basis: 90-day distribution (excerpt) versus 12-month trend (page read).
8. Hard-inquiry retention: up to two years (myFICO, Discover) versus "at least a year" for credit uses, with some bureaus listing two (CFPB excerpt). [S](https://www.consumerfinance.gov/ask-cfpb/when-will-a-lender-run-a-credit-check-or-obtain-a-copy-of-my-credit-report-en-322/)

**Not read, blocked or not found (not bypassed):**
- eCFR TSR page redirected to an "unblock" page; the Cornell mirror was used instead.
- Crown Office Supplies page: HTTP 403.
- Wells Fargo Reflect: HTTP 404. American Express Check for Offers: truncated.
- D&B PAYDEX infographic PDF: HTTP 404.
- Equifax small-business pricing: not on the pages read.
- State licensing for loan brokers, credit services and credit repair: not researched.
- CRM vendors' business-credit modules beyond Credit Repair Cloud's pricing page: not found.
- Forum threads (Reddit and similar): not accessed.
- Creditsafe and other monitoring vendors: not read.

---

## 8. What the Trifecta CRM should build

Each item cites the section holding the sourced fact, or is marked [A] (assumption). Repo context: `docs/product/CLIENT-WORKFLOWS.md` already has a "Graduated or Cancelled" stage in CW-2.5; this section extends the idea to credit repair clients. (repo note, not an external fact)

### 8.1 Credit-building checklist and tracker per client

One **Business Credit Plan** record per client business, with a checklist generated from the steps below. Each step has: status (not started, in progress, done, blocked), date, evidence note (document link or ID), owner, and last-checked date. Evidence fields hold references, not full copies of sensitive documents. [A]

| Step | Fields | Basis |
|---|---|---|
| Entity | type (LLC, LLP, corporation, sole prop), state, formation date; sole prop shows a "no separate entity" warning | 2.1 row 1 (SBA, V) |
| EIN | number (masked), date, responsible party; note "free from IRS, one per party per day" | 2.1 row 2 (IRS, V) |
| Bank account | institution, opened date | 2.1 row 3 |
| Address, phone, listing, email domain | each value; "matches across bank, listings, vendor forms" flag | 2.1 rows 4 and 5 (Nav, Experian) |
| D-U-N-S | number, requested date, received date | 2.1 row 6 (D&B, V) |
| Industry code | code | 2.1 row 6a (Nav, V) |
| Bureau file check | per bureau: found (yes/no), score, report date, source (own page, Nav, other) | 2.1 row 7, 2.2 |
| Monitoring | service, plan, price, renewal date, cancel-by date | 2.4; FTC D&B auto-renewal order (4.5) |
| Disputes | bureau, item, opened, resolved | 2.2; CFPB (no FCRA-style rights) |
| Payment discipline | per tradeline invoice: due date, paid date, days vs terms | 2.1 row 10 |

Stage gating, all editable: a "tier 2" prompt appears only when the plan shows a configured number of verified reporting tradelines. The default is Nav's 2 to 3. (2.1 row 8, V; the setting itself is [A])

### 8.2 Funding-readiness score (a CRM convention, not a lender score)

**Label shown wherever the score appears:** "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval." (Basis for the warning: prequalification is not approval, 3.3, V.)

**Method.** No weighted formula is proposed because no source gives weights for readiness. [A] The score is "N of M inputs ready", plus a list of blockers and a list of inputs that cannot be scored yet. Inputs use only sourced thresholds; where the sources give none, the input is displayed without a pass or fail. Each lender's own stated rule is stored per lender instead of one global cutoff.

| Lane | Input | Rule in the CRM | Basis |
|---|---|---|---|
| Personal | Payment history | Ready when no open late or collection items remain on the latest report; show count otherwise | FICO payment history 35% (3.1, V) |
| Personal | Total utilization | Ready at or below 30%; show a "stretch" marker under 10% | Experian (3.1, V) |
| Personal | Per-card utilization | Ready when every card is at or below 30% | Experian (3.1, V) |
| Personal | Hard inquiries, last 12 months | Display count; no pass or fail (no sourced cutoff) | FICO 12-month window (3.1, V); cutoff [A] |
| Personal | Accounts opened recently | Display count; no pass or fail | FICO new credit 10% (3.1, V) |
| Personal | Report reviewed and errors disputed | Ready when a dated review exists and open errors are zero | FTC, CFPB, SBA (3.1, V) |
| Personal | Score on file | Display score, bureau, model and date; no cutoff | Discover, Upgrade, Upstart state no minimum score (3.2, V); SoFi 580 and 670 (3P lender) |
| Personal | DTI | Computed from client-stated income and debts; compare to the chosen lender's stored maximum | CFPB definition (S); SoFi 36% (V, lender) |
| Personal | Minimum income | Compare to the chosen lender's stored minimum | Discover $25,000 (3.2, V) |
| Personal | Documents ready | Required documents per lender on file | Upgrade, SoFi (3.1, V) |
| Personal | Soft-pull authorization | Ready when the client's written authorization is stored before any pull | FCRA written instructions (3.3, S) |
| Business | Entity, EIN, bank account | Ready when each is done | 2.1 (V) |
| Business | Consistent address and phone | Ready when the flag is clear | 2.1 rows 4 and 5 |
| Business | D-U-N-S issued | Ready when received | 2.1 row 6 |
| Business | Reporting tradelines verified | Ready at or above the configured count (default 2) | Nav (2.1 row 8, V); D&B 3 experiences from 2 suppliers (3P) |
| Business | Score present at a bureau | Ready when PAYDEX or Intelliscore exists | 2.2 (V) |
| Business | No payments past terms | Ready when none in the tracked window | PAYDEX is payment-timing based (2.1 row 10) |
| Business | Years in business | Display only | Experian factor, no cutoff (2.2, V) |
| Both | Staleness | Inputs older than a configurable age show "needs refresh" | [A] |

Output: a card per client with "Personal: N of M ready", "Business: N of M ready", blockers, and "not yet scorable". Nav's "funding readiness assessment" is the market precedent for a readiness view. (2.4, V)

### 8.3 Tradeline and step tracking

**Tradeline record** (one per account, any type: net-30 vendor, membership tradeline, business card, reported existing bill): vendor, type, application date, decision, credit limit and terms, fees and renewal date, first invoice date, due date, paid date, days beyond terms, bureaus the vendor claims, bureaus verified (D&B, Experian, Equifax, each with a verified date and the report it was seen on), and source of the claim. (2.3; claims conflict, so "claimed" and "verified" stay separate.)

**States:** Planned, Applied, Approved, Invoiced, Paid, Reported (per bureau), Verified on file. A configurable "expected to appear by" date is seeded from Nav's 30 to 90 days and labeled "vendor-reported estimate". (2.5, 3P)

**Automations:**
- Due-date reminders ahead of each invoice, because the score tracks payment timing. (2.1 row 10, V)
- Alert when "expected to appear by" passes without verification; task to check the bureau file and ask the vendor. (2.3, V/3P)
- Renewal and cancel-by reminders for fees and subscriptions. (2.3, 2.4, 4.5)
- Per-bureau check task after each new tradeline. (SBA, V)
- Dispute log with open date and target resolution. (2.2, 4.5)

**Guardrails (compliance, from section 4):**
- No bulk "apply to N cards" task type and no staff editing of a client's stated income; income fields are client-entered and dated. (Seed: income inflated about $100,000, 4.1, V)
- No authorized-user tradeline product; if one is added later it requires a compliance review gate. (BoostMyScore, 4.3, V)
- No fields or templates for new credit identities or CPNs. (4.3, V)
- A copy linter that flags guarantee or high-likelihood language ("guaranteed", "pre-approved in minutes", "0% interest business loans", "special relationships" with lenders) in sales scripts, emails and proposals. (Seek, Growth Cave, BoostMyScore, 4.1 and 4.2, V; the word list itself is [A])
- Invoice rules: block invoicing a credit-repair or funding-arrangement service before the configured completion event, and show the contract's cancellation date. (CROA, TSR, 4.2; the exact legal treatment needs counsel [A])
- Hard-pull log: a per-client counter and a per-lender field for when the hard pull occurs (application, funding, or offer acceptance). Prequalification is soft only; a hard pull requires the client's logged confirmation. (3.2 and 3.3, V; confirmation step [A])

**Data protection:** role-based access, encryption in transit and at rest, MFA for staff, audit log of who viewed or exported credit data, an incident-response runbook, and an FTC notification-timer template. (Safeguards Rule, 4.6, V; coverage is a legal question [A])

### 8.4 Hand-off: credit repair, then funding

Pipeline stages (names are [A]; the hand-off idea comes from 5.2, S):

1. **Credit repair (active).** Written contract, three-day cancellation date, fees only after services are performed, dispute rounds. (CROA, 4.2, V)
2. **Graduation review.** Triggered when the repair scope is complete or the client asks. Checks: services documented as performed; open errors resolved; the client's current report snapshot saved; the client's consent to share data across services recorded. [A]
3. **Fork by need.** Personal funding, business credit, or both. A client without a formed entity starts at the entity step; an owner with an entity but no tradelines starts at the vendor step. (2.1)
4. **Business credit track** (8.1 and 8.3) and/or **Personal funding track**: readiness checklist (8.2), then document collection, then soft-pull shopping across lenders, then the client's confirmation before any hard pull, then application, then funded or declined. (3.1 to 3.3)
5. **Post-funding.** Record the accepted offer (APR, fee, term), utilization after funding, and a follow-up to re-run the checklist. [A]

**Data carried across the hand-off:** report snapshots with dates, utilization, inquiries, disputes resolved, income documents on file, consents. Each service keeps its own agreement, contract date and fee schedule; a funding service is not billed under the repair contract. (4.2; legal treatment [A])

**Rules at the hand-off:**
- A graduate is not shown a funding promise; the readiness view carries the label in 8.2, and the funding offer copy passes the linter in 8.3. (4.1 to 4.2, V)
- If the client has recent hard inquiries or new accounts, the CRM shows them rather than hiding them. (3.1, V)
- Funding-track outreach to graduates is recorded as a new engagement with its own consent. [A]

**KPIs wired to the hand-off:** graduate-to-funding-consult rate, days graduate to first funding application, funded rate, and compliance flags (6.3). The "117 days / $500" churn figure is not used. (5.2, unverified)

### 8.5 Open items for Trifecta to decide

- Which lenders and issuers to store as the starting rule set (3.2 holds a snapshot only).
- The default reporting-tradeline count and staleness age (settings).
- Whether Trifecta Funding falls under CROA, the TSR and the Safeguards Rule (4.2, 4.6); counsel to confirm.
- State licensing for loan brokering and credit services (not researched, section 7).
- Which monitoring vendors to integrate and whether Trifecta resells or only refers (2.4 prices are retail).

# Credit repair: how US businesses operate and are regulated (2026)

Prepared 2026-10-08 for the Trifecta CRM. Subject: Trifecta Credit Solutions, a credit repair business on a white-labelled GoHighLevel account (about 27,000 contacts; dispute letters, a credit "analyzer", "dispute for me"). Goal: Trifecta's own CRM replaces that setup and feeds "funding-ready" clients to the funding side.

Sections 1 to 5 state facts only. Section 6 is a build list; every item is tied to a fact above or marked [A] (assumption). Nothing here is legal advice.

## Basis tags

| Tag | Meaning |
|---|---|
| V | Primary page read: statute or rule text (govinfo.gov), agency page, court order, or a vendor's own page for a vendor fact. |
| S | Search-result excerpt only; the page itself was not read. |
| 3P | Third-party page read (law firm, advocacy group, vendor blog, review site, Cornell LII mirror of official text). |
| unverified | Claim found, not confirmed against a primary source. |
| [A] | Assumption (section 6 only). |

## Method notes and what could not be read

- The fetch tool returns extracts written by a small model. For statutes, orders and PDFs I re-read the raw text (govinfo.gov PDFs, CFPB PDFs, state code pages). One extract (the CFPB December 2025 complaint report) contained figures that are not in the PDF; it was discarded and the raw PDF was used.
- Blocked or unavailable, not bypassed: eCFR (redirects to a bot-check page, so the CFR text was taken from govinfo.gov and a Cornell LII mirror), Reddit (not accessible to the search tool), Twilio support center (403), Capterra (403), annualcreditreport.com (403), Lexington Law FAQ (401), NCLC library copy of the 2011 FTC letter (403), house.gov (maintenance page), UltraDispute and ScoreCEO pricing pages (404), SmartCredit and MyFreeScoreNow price pages (price not in the fetched page).
- Texas statute site is a JavaScript app; the Texas Legislature mirror at tcss.legis.texas.gov was read instead.

## 0. Key facts

1. CROA bars a credit repair organization from charging or receiving money for a service "before such service is fully performed" (15 U.S.C. 1679b(b)). [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIIdashA.pdf)
2. The Telemarketing Sales Rule adds, for telemarketed credit repair, a second test: no fee until the promised time frame has expired and the seller has given a consumer report issued more than six months after the results (16 CFR 310.4(a)(2)). [V](https://www.govinfo.gov/content/pkg/CFR-2024-title16-vol1/pdf/CFR-2024-title16-vol1-part310.pdf)
3. The general-media and direct-mail exemptions do not cover calls responding to ads for services described in 310.4(a)(2) through (4), which includes credit repair (16 CFR 310.6(b)(5) and (b)(6)). [V](https://www.govinfo.gov/content/pkg/CFR-2024-title16-vol1/pdf/CFR-2024-title16-vol1-part310.pdf)
4. The CFPB's August 2024 order against Credit Repair Cloud (a software vendor) lists as "Advance Fees": sign-up, first-work, document-processing and consultation fees, monthly recurring fees, and pay-per-delete fees charged at the time or shortly after an item is removed. [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf)
5. Credit report providers do not allow credit repair companies to pull client reports (per Credit Repair Cloud's own help); imports run on the client's own monitoring login or a JSON file. [V](https://intercom.help/crc-support/en/articles/9190910)
6. Stripe lists credit repair as a prohibited business (page last updated 2026-09-22). [V](https://stripe.com/legal/restricted-businesses) Twilio rejects A2P 10DLC campaigns with credit repair content and says they cannot be resubmitted. [V](https://www.twilio.com/docs/api/errors/30950)
7. Per a third-party chart, 38 states have a credit-services statute and 11 have none; Georgia prohibits operating a credit repair services organization (misdemeanor). Texas and Washington statutes allow advance charges if a bond is posted; federal CROA still applies. [3P](https://thecredittracker.com/docs/credit-repair-state-laws-chart/) [V](https://consumer.georgia.gov/node/1326) [V](https://tcss.legis.texas.gov/resources/FI/htm/FI.393.htm) [V](https://app.leg.wa.gov/RCW/default.aspx?cite=19.134.020)
8. A federal bill, the Ending Scam Credit Repair Act, would add a six-month proof-of-results payment rule for all CROs, a ban on repeat "jamming" disputes, state licensing and a $500-per-violation damages floor. Introduced in the House 2025-01-09 (H.R. 306) and the Senate 2026-03-19 (S. 4144); no markup found. [V](https://www.govinfo.gov/content/pkg/BILLS-119hr306ih/html/BILLS-119hr306ih.htm) [V](https://www.govinfo.gov/content/pkg/BILLS-119s4144is/html/BILLS-119s4144is.htm)
9. Enforcement in 2026: FTC v. Credit Glory network (filed 2026-08-10, TRO, "nearly $200 million"); FTC sent $10.9 million in refunds from the Financial Education Services case on 2026-03-17. [V](https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-stops-sprawling-credit-repair-scheme-scammed-consumers-out-nearly-200-million) [V](https://www.ftc.gov/legal-library/browse/cases-proceedings/2223030-financial-education-services)
10. CFPB 2025 complaint data: 6.6 million complaints, 5.8 million (88%) about credit or consumer reporting; credit repair services were 46% of debt or credit management complaints, whose top issue was "Didn't provide services promised". [V](https://files.consumerfinance.gov/f/documents/cfpb_2025-cr-annual-report_2026-03.pdf)

## 1. End-to-end workflow

### 1.1 Stage map

| # | Stage | What happens in practice | Systems involved | Rules that touch it |
|---|---|---|---|---|
| 1 | Lead capture | Ads, search, referral, web form or call. GoHighLevel's credit repair snapshot ships a "Marketing Pipeline", a "Marketing Form - Claim Offer" form, a "Credit Repair Services" calendar group and six workflows. [V](https://playbooks.gohighlevel.com/credit-repair) | Ad platforms, forms, phone, CRM | TSR coverage if phone is used (1.2); untrue or misleading representations barred (CROA 1679b(a)); SMS limits (2.5) |
| 2 | Free consultation | Call or booking to explain the service and review the situation. Advice sites describe it as usually free with larger companies. [3P](https://www.smbceo.com/?p=18134) | Phone, calendar | The CFPB order treats "consultation fees" as Advance Fees. [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf) |
| 3 | Credit report review | Client orders own reports (no score hit) through a monitoring service; the tool imports and audits them. [V](https://intercom.help/crc-support/en/articles/9190910) | Monitoring service, CRM/dispute tool | Report access needs the consumer's written instructions or another permissible purpose (FCRA 604(a)(2)). [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIII-sec1681b.pdf) |
| 4 | Disclosure, agreement | Written disclosure (separate document) before any contract; written, dated, signed contract; cancellation notice. | E-sign, document store | CROA 1679c, 1679d, 1679e (section 2.1) |
| 5 | Onboarding | ID and SSN collection, monitoring enrollment, limited power of attorney (LPOA), intake. Credit Repair Cloud's 2026-08-25 changelog entry is titled "Collect SSN and LPOA Before a Single Letter Goes Out". [V](https://creditrepaircloud.canny.io/changelog) | Portal, e-sign | No services before the 3-business-day period ends (CROA 1679d(a)(2)) |
| 6 | Dispute rounds | Round 1 letters to bureaus (and furnishers); wait 30 to 45 days; act on each result; repeat. [V](https://help.creditrepaircloud.com/en/articles/9190951-what-happens-after-round-1) | Letter engine, print and mail | FCRA 611 clocks (1.6); Reg V furnisher rules |
| 7 | Progress tracking, updates | Item statuses, re-imports, progress reports. DisputeFox generates progress reports automatically at the second import. [V](https://www.disputefox.com/features) | Portal, email/SMS | SMS limits (2.5) |
| 8 | Graduation | No vendor source defines "graduation to funding-ready". [unverified] | CRM | See section 6.5 |
| 9 | Cancellation, refunds | 3-business-day right to cancel; later cancellations per contract and state law. | Billing | CROA 1679e, 1679f, 1679g |

### 1.2 Lead and free consultation

- TSR "telemarketing" means a plan, program or campaign to induce a purchase by telephone that involves more than one interstate telephone call. [V](https://www.govinfo.gov/content/pkg/CFR-2024-title16-vol1/pdf/CFR-2024-title16-vol1-part310.pdf)
- FTC guidance says internet sales fall outside the telephone definition, face-to-face has limited coverage, and credit repair stays covered even for calls answering general-media ads. [V](https://www.ftc.gov/business-guidance/resources/complying-telemarketing-sales-rule)
- In the CFPB audit scheme for Credit Repair Cloud users, a phone number on the user's website or ads is the test for "Telemarketing". [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf)
- Credit Glory's complaint alleges ads targeted servicemembers through Google search ads. [V](https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-stops-sprawling-credit-repair-scheme-scammed-consumers-out-nearly-200-million)

### 1.3 Pulling reports through monitoring services

| Service | Plans and price (own page) | Partner or API information | Basis |
|---|---|---|---|
| IdentityIQ (IDIQ) | Four plans from $8.49 to $34.99 per month; the page shows more than one price per plan (monthly and yearly) | IDIQ partnerships page: partner login, enrollment links, co-brandable material; no API or integration details on the page. A search excerpt of an IDIQ article says it "integrates with most credit repair software". | [V](https://www.identityiq.com/) [V](https://www.idiq.com/partnerships) [S](https://www.idiq.com/articles/idiq-partner-solutions) |
| MyScoreIQ (IDIQ) | Secure $9.99, Plus $14.99, Pro $24.99, Max $34.99 per month; FICO scores; 3-bureau on Plus and above | Same company as IdentityIQ | [V](https://www.myscoreiq.com/) |
| SmartCredit (ConsumerDirect) | Price not captured | Partner page lists affiliate, white label, partner portal and "API access" through "Consumer Credit Data" | [V](https://consumerdirect.com/partner-solutions/credit-services) |
| MyFreeScoreNow | Price not captured | Has an affiliate partner portal | [S](https://www.cypherlearning.com/marketplace/integrations/myfreescorenow) |
| Credit Hero Score | $27.99 per month to the consumer ($1, 7-day trial) | Described as "the only monitoring provider directly integrated with Credit Repair Cloud" | [V](https://intercom.help/crc-support/en/articles/9190995) |
| PrivacyGuard, 3Scores, Credit Dyno | Not captured | Listed as DisputeFox import sources | [V](https://www.disputefox.com/features) |

How imports work:
- Credit Repair Cloud imports from IdentityIQ, SmartCredit, MyFreeScoreNow, MyScoreIQ and PrivacyGuard; it does not accept FICO reports from other sources. [V](https://help.creditrepaircloud.com/en/articles/9191023-can-i-get-fico-scores)
- The import screen asks for the client's username, password, last four SSN digits and security word from the monitoring provider. [V](https://intercom.help/crc-support/en/articles/9190918)
- Credit Repair Cloud's help states: "No credit report provider will allow a credit repair company to 'pull reports' for Credit Repair clients" (terms of service); power-of-attorney ordering exists but is "rare". [V](https://intercom.help/crc-support/en/articles/9190910)
- Public developer documentation for IdentityIQ or MyScoreIQ report APIs: not found. [unverified]
- Credit Repair Cloud has a developer API (REST/XML, add or update leads, affiliates and clients) and DisputeFox has a Zapier connection. [V](https://intercom.help/crc-support/en/articles/9191010) [V](https://www.disputefox.com/features)
- Tri-bureau credit data APIs for lenders exist (for example CRS, iSoftpull) and put FCRA permissible purpose on the buyer; whether they sell to credit repair organizations is not stated in the excerpts read. [S](https://crscreditapi.com/best-credit-reporting-apis/) [unverified]

### 1.4 Dispute rounds and letters

- Vendor description: bureaus respond "within 30-45 days"; after Round 1 an item is deleted, verified or has no response; "verified" leads to requests for the method of verification, warning letters or complaints; after deletions "you can start over with Round 1 and dispute additional items". [V](https://help.creditrepaircloud.com/en/articles/9190951-what-happens-after-round-1)
- One third-party guide sends round two 35 days after round one is mailed. [3P](https://www.smartdispute.ai/how-credit-bureaus-investigate-disputes/)
- Letter types sold today: AI-written and "Metro 2" letters (DisputeFox, Client Dispute Manager). [V](https://www.disputefox.com/features) [V](https://clientdisputemanagersoftware.com/pricing) Metro 2 is the data format furnishers use to report to the bureaus. [S](https://www.cdiaonline.org/resources/furnishers-of-data-overview/metro2-information/)
- e-OSCAR is the web-based, Metro 2 compliant system the bureaus and furnishers use to process disputes; it was developed by Equifax, Experian, Innovis and TransUnion. Access for credit repair organizations is not described on the page. [V](https://www.e-oscar.org/)
- "Section 609 letters": a third-party source says section 609 is a disclosure right, not a dispute mechanism (disputes sit under section 611). [3P](https://finmasters.com/credit-repair-myths/)

Statutory clocks (FCRA 611, 15 U.S.C. 1681i; text read from govinfo.gov):

| Clock | Rule | Basis |
|---|---|---|
| Bureau reinvestigation | 30 days beginning on the date the agency receives the dispute | [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIII-sec1681i.pdf) |
| Extension | Up to 15 more days if the consumer sends relevant information during the 30 days; no extension if the item is found inaccurate, incomplete or unverifiable in that period | same |
| Notice to furnisher | Within 5 business days after the bureau receives the dispute | same |
| Frivolous or irrelevant | Bureau may stop the reinvestigation and must tell the consumer within 5 business days, with reasons and what is needed | same |
| Result notice | Written notice not later than 5 business days after the reinvestigation is completed | same |
| Deletion | Inaccurate, incomplete or unverifiable items are promptly deleted or modified | same |
| Reinsertion | Needs the furnisher's certification of accuracy; consumer notified in writing within 5 business days | same |
| Obsolescence | Adverse items 7 years; bankruptcies 10 years; the 7 years for collection or charge-off start 180 days after the delinquency began | [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIII-sec1681c.pdf) |
| Furnisher direct dispute (Reg V) | Furnisher reports results before the same period that would apply to a bureau; a furnisher need not investigate if it reasonably believes the dispute was submitted by, prepared by, or on a form supplied by a credit repair organization | [3P mirror of 12 CFR 1022.43](https://www.law.cornell.edu/cfr/text/12/1022.43) |
| CFPB complaint route | Bureaus have 60 days to respond; average response times in the latest months exceeded 50 days for all three | [V](https://files.consumerfinance.gov/f/documents/cfpb_fcra-611e-report_2025-12.pdf) |

Note: the 30 days run from receipt by the bureau, not from mailing. [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIII-sec1681i.pdf)

How bureaus treat third-party disputes:
- The CFPB reported (2022) that the bureaus were closing complaints with form letters when they suspected a credit repair organization, and said it expects substantive responses whether the consumer or an authorized representative files. [V](https://www.consumerfinance.gov/about-us/blog/report-illustrates-how-big-three-credit-reporting-companies-are-giving-consumers-the-runaround)
- In 2025 companies returned 63,200 complaints as submitted by an unauthorized third party, and one nationwide bureau accounted for more than 60% of those returns. [V](https://files.consumerfinance.gov/f/documents/cfpb_2025-cr-annual-report_2026-03.pdf)
- Experian's consumer guidance (search excerpt, paraphrased) says the bureaus must investigate disputes they receive from the consumer or from a credit repair company. [S](https://www.experian.com/blogs/ask-experian/how-do-credit-repair-companies-work/)

### 1.5 Progress tracking, client updates, graduation

- Credit Repair Cloud: set an item to "deleted" on the Dispute Items page and the client is notified automatically. [V](https://help.creditrepaircloud.com/en/articles/9190951-what-happens-after-round-1)
- DisputeFox: progress reports at the second import; one-click email or text delivery; client mobile app with two-way messaging. [V](https://www.disputefox.com/features)
- A GoHighLevel agency's marketing page (search excerpt) describes milestone texts to clients at each dispute stage. [S](https://netpartners.marketing/gohighlevel-for-credit-repair-kill-the-status-call-treadmill.md) The official snapshot lists no dispute-stage workflow. [V](https://playbooks.gohighlevel.com/credit-repair)
- Graduation or "funding-ready" criteria are not defined by any vendor page read. [unverified]

### 1.6 Cancellation and refunds

- CROA: a consumer may cancel without penalty or obligation before midnight of the 3rd business day after the contract is executed; the contract must be accompanied by a "Notice of Cancellation" form in duplicate; the consumer gets a copy of the contract and the disclosure. [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIIdashA.pdf)
- Waivers of CROA rights are void and a contract that does not comply is void (1679f). Damages are the greater of actual damage or the amount paid, plus costs and attorney fees; suits may be brought within 5 years (1679g, 1679i). [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIIdashA.pdf)
- Virginia's statute lets a subscription agreement take periodic payments during the term if the consumer "may cancel at any time" (59.1-335.5). [V](https://law.lis.virginia.gov/vacode/title59.1/chapter25.1/section59.1-335.5/)
- Ohio's statute caps the service estimate at 60 days, or 12 months for a periodic-payment contract that meets listed conditions (equal payments after services are performed, cancel at any time without paying for unrendered services, documented assent before renewal, review of adverse credit items with the buyer) (4712.05). [V](https://codes.ohio.gov/ohio-revised-code/section-4712.05)
- Refund windows per state in the third-party chart (3 to 15 days) could not be matched to statute text (the North Carolina article read contains no cancellation clause); treat as unverified. [3P](https://thecredittracker.com/docs/credit-repair-state-laws-chart/) [V](https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/ByArticle/Chapter_66/Article_30.pdf)
- CFPB redress for Lexington Law and CreditRepair.com customers is being administered for payments made after telemarketing contact between 2016-03-08 and 2023-08-30 (and 2011-07-21 to 2023-08-30 for affiliate transfers). [V](https://www.consumerfinance.gov/enforcement/payments-harmed-consumers/payments-by-case/lexlaw/)

## 2. Compliance (what the official texts say)

### 2.1 Credit Repair Organizations Act (15 U.S.C. 1679 to 1679j)

All rows: [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIIdashA.pdf) (GPO, 2015 edition; Cornell LII mirror of current text read in parallel).

| Section | Requirement |
|---|---|
| 1679a(3) | "Credit repair organization" = any person using interstate commerce or the mails to sell, provide or perform any service, for payment, for the express or implied purpose of improving a consumer's credit record, history or rating, or advising or assisting with that. Excludes 501(c)(3) nonprofits, creditors restructuring their own debt, depository institutions and credit unions (and affiliates). |
| 1679b(a) | No untrue or misleading statements (or advice to make them) to a bureau or a creditor about creditworthiness; no statements meant to alter identification to hide accurate, non-obsolete adverse information; no untrue or misleading representation of the organization's services; no fraud or deception in the offer or sale. |
| 1679b(b) | "No credit repair organization may charge or receive any money or other valuable consideration for the performance of any service which the credit repair organization has agreed to perform for any consumer before such service is fully performed." |
| 1679c | Before any contract, give a written "Consumer Credit File Rights Under State and Federal Law" statement as a document separate from the contract; keep the consumer-signed copy for 2 years. |
| 1679d(a) | No services until a written, dated contract is signed, and none before the end of the 3-business-day period beginning on the date the contract is signed. |
| 1679d(b) | Contract states payment terms and total of all payments; a full and detailed description of services, guarantees, and the estimated completion date or length of time; the organization's name and principal business address; a bold cancellation statement next to the signature line. |
| 1679e | Cancel before midnight of the 3rd business day; "Notice of Cancellation" form in duplicate; copies of contract, disclosure and any other signed document go to the consumer when signed. |
| 1679f | Waivers are void; non-complying contracts are void. |
| 1679g, 1679i | Greater of actual damages or amount paid; punitive damages; costs and fees; 5-year limitation (longer for willful misrepresentation, from discovery). |
| 1679h | FTC enforces (a violation is an unfair or deceptive act); state officials may sue after notice to the FTC. |
| 1679j | CROA does not displace state law except to the extent of inconsistency. |

Open interpretation points (sources differ, no ruling read):
- FTC Chair's 2011 letter to Rep. Bachus (listing text: it "finds partial payments for intermediate steps to be an evasion of the advance fee prohibition"). [S](https://library.nclc.org/topic/law-topic/credit-repair-organizations-act-croa)
- NCLC says CROA "lets CROs require payment immediately after a tradeline is removed" and that some CROs charge monthly fees on the theory that the "service" is sending letters. [3P](https://www.nclc.org/wp-content/uploads/2022/09/IB_State_Credit_Repair_Abuses.pdf) [3P](https://www.nclc.org/wp-content/uploads/2024/03/202403_Issue-Brief_Myths-Facts-About-Improving-State-Credit-Repair-Laws.pdf)
- Client Dispute Manager's blog says monthly subscriptions "after each month's work", per-deletion fees and first-work fees are compliant, and that charging before work begins is not. [3P](https://clientdisputemanagersoftware.com/is-charging-for-credit-repair-illegal-what-you-need-to-know-2/)
- The CFPB's Credit Repair Cloud order defines Advance Fees (for telemarketed services) to include monthly recurring fees, first-work fees and pay-per-delete fees. [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf)
- Whether a self-serve letter tool sold for a fee is a "service ... for the purpose of improving" credit is not addressed by the texts read. [unverified]

### 2.2 Telemarketing Sales Rule (16 CFR part 310)

All rows: [V](https://www.govinfo.gov/content/pkg/CFR-2024-title16-vol1/pdf/CFR-2024-title16-vol1-part310.pdf) (CFR 1-1-24 edition; recordkeeping text from the 2024 amendment via [3P mirror](https://www.law.cornell.edu/cfr/text/16/310.5)).

| Provision | Text or effect |
|---|---|
| 310.4(a)(2) | Abusive to request or receive payment for services represented to remove derogatory information from, or improve, credit history, record or rating until (i) the time frame the seller represented for all services has expired and (ii) the seller has provided a consumer report from a bureau showing the promised results, issued more than six months after the results were achieved. The rule does not change FCRA permissible-purpose limits on obtaining a report. |
| 310.6(b)(5), (b)(6) | Inbound-call exemptions for general-media and direct-mail responses do not apply to ads for services described in 310.4(a)(2) through (4). |
| 310.3(b) | Providing substantial assistance or support to a seller or telemarketer that the person knows, or consciously avoids knowing, is violating 310.3(a), (c), (d) or 310.4 is itself a violation. |
| 310.5 (amended 2024; effective 2024-05-16, 310.5(a)(2) compliance 2024-10-15 per search excerpt) | Keep for 5 years: each substantially different ad and script; a record per telemarketing call (parties, service, direction, numbers, date, time, duration, script, caller ID, disposition); customer records (name, phone, address, service, date purchased, date provided, amount paid); consent records; employee records; the do-not-call list. [S](https://www.federalregister.gov/documents/2024/04/16/2024-07180/telemarketing-sales-rule) |

NCLC notes the TSR's six-month rule applies only to telemarketing and says CROs have switched to internet-only transactions to avoid it. [3P](https://www.nclc.org/wp-content/uploads/2024/03/202403_Issue-Brief_Myths-Facts-About-Improving-State-Credit-Repair-Laws.pdf)

### 2.3 FCRA dispute rights

See the clock table in 1.4. Also: a consumer reporting agency may furnish a report "in accordance with the written instructions of the consumer to whom it relates" (604(a)(2)). [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIII-sec1681b.pdf) The required CROA disclosure tells consumers that neither they nor any credit repair company has "the right to have accurate, current, and verifiable information removed". [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIIdashA.pdf)

### 2.4 Data security

The FTC's Credit Glory complaint cites the Gramm-Leach-Bliley Act among the alleged violations. [V](https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-stops-sprawling-credit-repair-scheme-scammed-consumers-out-nearly-200-million) Whether the FTC Safeguards Rule lists credit repair organizations by name: not found. [unverified]

### 2.5 Channel and processor limits (private rules)

| Item | Fact | Basis |
|---|---|---|
| Card processing | Stripe's prohibited businesses list (updated 2026-09-22): "Credit monitoring (supportable in the United States), credit repair, and counseling services" under "Lending and credit". | [V](https://stripe.com/legal/restricted-businesses) |
| GoHighLevel snapshot | The credit repair snapshot lists Stripe for payments and Facebook, Instagram, Google and calendar integrations; it mentions no dispute tools and no Credit Repair Cloud or DisputeFox link. | [V](https://playbooks.gohighlevel.com/credit-repair) |
| ACH/processor view | An ACH provider says processors want subscription billing under $150 per month, charges after at least one month of work, per-client proof of service delivery, and pre-billing notices 48 to 72 hours ahead. | [3P](https://www.seamlesschex.com/deep-dives/credit-repair-approvals-hinge-on-your-billing-model) |
| SMS | Twilio error 30950: A2P 10DLC campaigns that promote or solicit credit repair, or collect information to market it, are rejected and "not eligible for resubmission". Whether status messages to existing clients are treated the same is not stated. | [V](https://www.twilio.com/docs/api/errors/30950) [unverified] |

### 2.6 State registration and bonding

Only some rows are verified against official text. The chart is a third-party compilation dated 2024-06-01; a second third-party list (Lexington Law blog) shows the same bond amounts. Where an official page disagrees with the chart, the last column says so.

Chart sources: [3P](https://thecredittracker.com/docs/credit-repair-state-laws-chart/) and [3P](https://www.lexingtonlaw.com/blog/credit-repair/credit-repair-laws.html).

| State | Statute (chart) | Bond (chart) | Registration per chart | Checked against official text |
|---|---|---|---|---|
| AL | none | n/a | n/a | An AG injunction against a credit repair company (2017) used general law. [S](https://infobytes.orrick.com/2017-11-02/alabama-ag-announces-permanent-injunction-against-credit-repair-company) |
| AK | none | n/a | n/a | - |
| AZ | A.R.S. 44-1701 | $25,000 | No | - |
| AR | 4-91-201 | $10,000 | No | - |
| CA | Civ. Code 1789.10 | $100,000 | Yes | AG complaint cites 1789.18 (bond $100,000), 1789.25 (registration certificate from the AG), 1789.13(a) (no charging before full performance). [V](https://oag.ca.gov/news/press-releases/brown-sues-executive-financial-credit-services-operating-illegally) |
| CO | C.R.S. 5-19-101 | n/a | No | AG settlement Dec 2025 with Personal Tradelines (stop offering credit repair in Colorado, $20,000). [S](https://coag.gov/press-releases/weiser-settlement-denver-credit-repair-company/) |
| CT | 36a-700 | n/a | No | - |
| DE | 6 Del. C. 2401 | $15,000 | Yes | - |
| FL | 817.7001 | $10,000 | No | - |
| GA | credit repair prohibited | n/a | n/a | O.C.G.A. 16-9-59: operating a credit repair services organization is a misdemeanor; exempt: lenders, insured banks, nonprofits, real estate brokers, attorneys, registered financial advisors. [V](https://consumer.georgia.gov/node/1326) |
| HI | 481B-12 | n/a | No | - |
| ID | 26-2221 | $15,000 | Yes | - |
| IL | 815 ILCS 605 | $100,000 | Yes | - |
| IN | IC 24-5-15 | $25,000 | No | - |
| IA | Code 538A | $10,000 | Yes | - |
| KS | K.S.A. 50-1116 | $25,000 | Yes | - |
| KY | none | n/a | n/a | - |
| LA | R.S. 9:3573.1 | $100,000 | Yes | AG page: annual registration and $100,000 surety bond filed with the Attorney General. [V](https://ag.louisiana.gov/Page/CreditRepairServices) |
| ME | 9-A 10-101 | $25,000 | No | - |
| MD | Com. Law 14-1901 | $50,000 | No | Disagrees: Commissioner's page says a licence is required for the principal executive office, applied for through NMLS. [V](https://labor.maryland.gov/finance/industry/creditserv.shtml) |
| MA | 15-93 s.68 | $10,000 | No | - |
| MI | 445.1821 | n/a | No | - |
| MN | 332.52 | $10,000 | Yes | - |
| MS | 81-22-1 | $50,000 | Yes | - |
| MO | 407.635 | $10,000 | Yes | - |
| MT | none | n/a | n/a | - |
| NE | 45-801 | $100,000 | Yes | - |
| NV | NRS 598.741 | $100,000 | Yes | - |
| NH | 359-D:1 | $25,000 | No | - |
| NJ | none | n/a | n/a | - |
| NM | none | n/a | n/a | - |
| NY | GBL Art. 28-BB, 458-a ff. | n/a | No | 458-e: unlawful for a credit services business to collect any fee in advance of the services specified in the contract. [V](https://www.nysenate.gov/legislation/laws/GBS/458-E) |
| NC | 66-220 | $10,000 | No | 66-222: $10,000 surety bond or trust account; 66-223: no charging before "full and complete performance". No registration clause and no $75 monthly cap found in the article text (a vendor blog claims a cap; unverified). [V](https://www.ncleg.gov/EnactedLegislation/Statutes/PDF/ByArticle/Chapter_66/Article_30.pdf) |
| ND | none | n/a | n/a | - |
| OH | R.C. 4712.01 | $50,000 | Yes | 4712.02: register with the Division of Financial Institutions, $100 fee; 4712.06: surety bond filed with the division; 4712.05: contract must state the percentage of customers for whom the organization fully performed in the prior year. [V](https://codes.ohio.gov/ohio-revised-code/section-4712.02) [V](https://codes.ohio.gov/ohio-revised-code/section-4712.05) |
| OK | 24 O.S. 131 | $10,000 | Yes | - |
| OR | ORS 697.602 | $10,000 | Yes | - |
| PA | 73 P.S. 2181 | $5,000 to $25,000 | No | - |
| RI | none | n/a | n/a | - |
| SC | 37-7-101 | $25,000 | Yes | - |
| SD | none | n/a | n/a | - |
| TN | T.C.A. 47-18-1001 | $100,000 | No | Disagrees: state page confirms the Credit Services Businesses Act and a licensing portal; a search excerpt of the rules says registration plus a $100,000 bond. [V](https://www.tn.gov/commerce/regboards/debt.html) [S](https://regulations.justia.com/states/tennessee/title-0780/subtitle-0780-05/chapter-0780-05-17/section-0780-05-17-02) |
| TX | Fin. Code ch. 393 | $10,000 | Yes | 393.101 register with the Secretary of State (fee up to $100, 393.104); 393.302: may charge before completing services "only if" a surety bond or surety account is in place; $10,000 bond form 2802 (excerpt). [V](https://tcss.legis.texas.gov/resources/FI/htm/FI.393.htm) [S](https://www.sos.texas.gov/statdoc/forms/2802.pdf) |
| UT | 13-21-1 | $100,000 | Yes | - |
| VT | none | n/a | n/a | - |
| VA | 59.1-335.1 | $50,000 | Yes | 335.3 registration; 335.4 bond = 100 times the standard fee, minimum $5,000, maximum $50,000; 335.5 bars charging before full performance unless a written, cancellable subscription agreement with periodic payments. [V](https://law.lis.virginia.gov/vacode/title59.1/chapter25.1/section59.1-335.4/) [V](https://law.lis.virginia.gov/vacode/title59.1/chapter25.1/section59.1-335.5/) |
| WA | RCW 19.134 | $10,000 | No | 19.134.020(1)(a): no charging before full performance "unless" the organization has a $10,000 surety bond and a trust account at a federally insured bank in the state. [V](https://app.leg.wa.gov/RCW/default.aspx?cite=19.134.020) |
| WV | Ch. 46A | $15,000 | Yes | - |
| WI | 422.501 | $25,000 | Yes | - |
| WY | none | n/a | n/a | - |

Counts from the chart: 38 states with a statute, 11 with none, plus Georgia (prohibition). Puerto Rico and the US Virgin Islands also appear. The chart covers no DC entry. The chart's "No" in the registration column is wrong or incomplete for at least Maryland and Tennessee. The cancellation and refund-period columns could not be reproduced from the statutes checked and are left out here.

Cross-check on advance fees and state bonds:
- NCLC: "Some states let CROs charge fees upfront if they post a bond." [3P](https://www.nclc.org/wp-content/uploads/2022/09/IB_State_Credit_Repair_Abuses.pdf)
- FTC v. RMCN Credit Services (E.D. Tex., filed 2011-10-12) alleges a "retainer" of $900 to $2,000 taken before services and that representatives told consumers "Texas law allows credit repair organizations that are registered and bonded to charge an advance fee". [V](https://www.ftc.gov/sites/default/files/documents/cases/2011/10/111013rmcncmpt.pdf)
- CROA 1679j: state law stands except to the extent it is inconsistent. [V](https://www.govinfo.gov/content/pkg/USCODE-2015-title15/pdf/USCODE-2015-title15-chap41-subchapIIdashA.pdf)

### 2.7 Pending federal legislation (not law)

ESCRA, H.R. 306 (introduced 2025-01-09, referred to House Financial Services) and S. 4144 (introduced 2026-03-19, referred to Senate Banking). Text of H.R. 306: [V](https://www.govinfo.gov/content/pkg/BILLS-119hr306ih/html/BILLS-119hr306ih.htm); S. 4144: [V](https://www.govinfo.gov/content/pkg/BILLS-119s4144is/html/BILLS-119s4144is.htm).
- Replaces 1679b(b): no fee until the CRO provides a bureau consumer report, issued not less than 6 months after the service, showing the representation was achieved.
- New 1679b(c) "Jamming": no multiple disputes of the same information unless the prior investigation period has run, results were returned (unless material changes), and the resubmission describes what is inaccurate.
- Disclosure adds "Credit repair organizations do not provide any services that you cannot do yourself for free"; records (including call recordings) kept 5 years; consumer gets copies of all communications sent on their behalf.
- No person may act as a CRO without a state licence (both texts say "on or after January 1, 2026").
- New 408A: dispute letters to furnishers by first-class mail with the CRO name and state licence number on the envelope and letter, an identification statement, and a written reply to furnisher inquiries within 15 business days.
- Damages floor: $500 per violation.
- Status: House testimony 2025-06-24; no markup or floor vote found. [S](https://mcbride.house.gov/media/press-releases/rep-mcbride-testifies-house-financial-services-committee-bipartisan-bill-crack)

### 2.8 Recent enforcement

| Date | Agency | Target | What | Basis |
|---|---|---|---|---|
| 2026-08-10 | FTC | Credit Glory network (16 related entities and 5 principals; the release's first sentence says 17 related companies), D. Ariz. | False promises, impersonating collectors, "illegal upfront fees", unlawful subscriptions; FTC Act, CROA, TSR, GLBA, ROSCA, EFTA; TRO granted; "nearly $200 million". Search excerpt: upfront fee plus $90 to $99 monthly maintenance fee. | [V](https://www.ftc.gov/news-events/news/press-releases/2026/08/ftc-stops-sprawling-credit-repair-scheme-scammed-consumers-out-nearly-200-million) [S](https://www.forbes.com/advisor/credit-score/ftc-halts-credit-repair-scheme-lmandp5/) |
| 2026-03-17 | FTC | Financial Education Services | Credit repair pyramid scheme, up to $89 per month, over $213 million; complaint 2022-05-31, permanent bans 2024-08-05; $10.9 million refunds sent 2026-03-17 | [V](https://www.ftc.gov/legal-library/browse/cases-proceedings/2223030-financial-education-services) |
| 2025-12 | Colorado AG | Personal Tradelines | Piggybacking, advance charges, missing disclosures; stop offering credit repair in the state, $20,000 | [S](https://coag.gov/press-releases/weiser-settlement-denver-credit-repair-company/) |
| 2025 | CFPB | Six pending FCRA enforcement actions (for example against 1st Alliance Lending, TransUnion, Snap Finance) | Voluntarily dismissed with prejudice within five months of the change in administration; CFPB v. Experian continues. Law-firm summary dated 2026-04-06. | [3P](https://www.mondaq.com/unitedstates/financial-services/1768598/credit-reporting) |
| 2024-08-12 | CFPB | Daniel A. Rosen Inc. d/b/a Credit Repair Cloud and Daniel Rosen, C.D. Cal. 2:21-cv-07492 | Substantial assistance to users who telemarketed and charged advance fees (TSR, CFPA); $1 million (company) and $2 million (Rosen) civil penalties; certification and audit program for users; remove phone-solicitation references and any feature recommending monthly fees | [V](https://www.consumerfinance.gov/enforcement/actions/daniel-a-rosen-inc-dba-credit-repair-cloud-and-daniel-rosen/) [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf) |
| 2023-08-28 | CFPB | PGX Holdings, Progrexion Marketing, John C. Heath Attorney at Law (Lexington Law, CreditRepair.com) | District court ruled in March 2023 that they violated the TSR advance-fee provision; proposed settlement with a $2.7 billion judgment and a 10-year ban on telemarketing credit repair; more than 4 million customers subjected to telemarketing; about $388 million combined revenue in 2022; Chapter 11 filed after the ruling; notice to enrolled customers of their right to cancel | [V](https://www.consumerfinance.gov/archive/newsroom/cfpb-reaches-multibillion-dollar-settlement-with-credit-repair-conglomerate/) |
| 2017-06-27 | CFPB | Prime Credit, IMC Capital, Commercial Credit Consultants, Park View Law and individuals, C.D. Cal. | Illegal advance fees; misrepresented that negative entries would be removed | [V](https://www.consumerfinance.gov/archive/newsroom/cfpb-takes-actions-against-credit-repair-companies-charging-illegal-fees-and-misleading-consumers/) |
| 2011-10-12 | FTC | RMCN Credit Services, E.D. Tex. | Retainer of $900 to $2,000 before services; state-bond advance-fee claim | [V](https://www.ftc.gov/sites/default/files/documents/cases/2011/10/111013rmcncmpt.pdf) |
| 2009-09-30 | California AG | Executive Financial Credit Services | No bond, no registration, charging before full performance | [V](https://oag.ca.gov/news/press-releases/brown-sues-executive-financial-credit-services-operating-illegally) |

### 2.9 What the CFPB's order on a software vendor required (primary text, ordered 2024-08-12)

From the order text: [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf)
- Paragraph 6: no substantially assisting a person the vendor knows (or consciously avoids knowing) uses telemarketing for credit repair and takes Advance Fees.
- Paragraph 8: certification program. Each user certifies within 30 days of joining and annually: affiliated users; telemarketing in the prior and next 12 months; all fees, when charged, recurring fees, preconditions to payment; and, if telemarketing, whether it gives a time frame and a six-month bureau report before payment.
- Paragraph 9: compliance monitoring. Count active consumers per user each year; audit within 30 days any user with 150 or more active consumers in 12 months; audit 50 random other users per quarter; audit includes a check for a telephone number on websites and ads and for "a monthly fee, a first-work fee, or any other fee within the first six months".
- Paragraphs 10 and 11: revoke access if a certification is missing; revoke access and notify the CFPB within 5 days if a user telemarkets and charges Advance Fees; otherwise document the determination.
- Paragraph 12: notice of the order to users for 5 years and certification that they read it.
- Paragraph 13: within 10 days remove references to soliciting leads by phone or video and any language or feature that recommends monthly fees.

The order binds the named defendants only. Whether the same theory is applied to other CRM or software vendors: not shown by the texts read. [unverified]

## 3. Tools used today

Prices are list prices from each vendor's own page, read 2026-10-08.

| Tool | Plans and price | Credit-report imports | Features noted | API | Basis |
|---|---|---|---|---|---|
| Credit Repair Cloud | Personal $49 per month (3 friends and family, 1 user); Start $179 (300 active clients, 3 users); Grow $299 (600, 6 users); Scale $399 (1,200, 12); Enterprise $599 (2,400, 24); annual plans 20% lower; extra 100 clients $20 to $50 per month by tier; first month free; no setup fee | IdentityIQ, SmartCredit, MyFreeScoreNow, MyScoreIQ, PrivacyGuard, plus Credit Hero Score (direct) | Private-label portal, Zapier/API automations on Start and up, client billing, email automations, changelog items on LPOA and identity alerts | Developer API (OAuth, REST/XML); Zapier | [V](https://www.creditrepaircloud.com/pricing) [V](https://help.creditrepaircloud.com/en/articles/9191023-can-i-get-fico-scores) [V](https://creditrepaircloud.canny.io/changelog) |
| DisputeFox | Starting $129 per month (1 user, 100 clients, 1,000 leads); Growing $379 (5 users, 1,000 clients); Scaling $499 (10 users, 2,000 clients); annual $1,299 / $3,999 / $4,999 (non-refundable); extra user $45 to $59; 100 more clients $20; fax $0.05 per page; 30-day trial; white label / custom server from $1,499 per month | IdentityIQ, MyScoreIQ, Smart Credit, MyFreeScoreNow, 3Scores, Privacy Guard, Credit Dyno | AI and Metro 2 letters, print and mail with certified tracking, progress reports, e-sign, invoicing (card and ACH), lead "hotness", AutoFox workflows, mobile app, own Twilio number | Zapier | [V](https://www.disputefox.com/pricing) [V](https://www.disputefox.com/features) |
| Client Dispute Manager (product login shows "CDM Credit Boss") | Solo $49 per month (3 clients); Starting $107 (125 clients, 1 team member); Growing $169 (250, 2); Enterprise $329 (500, 4); extra user $40; 100 more customers $40; free trial, no contracts | "5 credit monitoring imports" included (services not named) | AI and Metro 2 letters, AI Coach, automations, billing and invoicing, progress reports, mailing service, mobile app, Spanish platform | not stated | [V](https://clientdisputemanagersoftware.com/pricing) [V](https://clientdisputemanager.com/pricing) |
| UltraDispute | No prices shown (early access) | "Import 3-bureau credit reports" | Metro 2 letters, CRM, billing including a "Pay-Per-Delete Billing Model", portals, "State-Specific CROA Agreements (All 50 States)", "Predictive Compliance Monitoring" | not stated | [V](https://ultradispute.com/) |
| DisputeBee | About $39 (individual) and $79 (business) per month per a search excerpt | not captured | consumer and professional plans | not stated | [S](https://sourceforge.net/software/credit-repair/saas/) |
| DisputeBeast | Consumer DIY tool; software often $0 plus a monitoring subscription (about $49.99 per month) per a search excerpt | not captured | AI-assisted DIY | not stated | [S](https://ultradispute.com/blog/disputebeast-alternative/) |
| GoHighLevel credit repair snapshot | Free playbook bundle with the account | none | Marketing pipeline, form, calendars, six workflows; no dispute tools | native GHL | [V](https://playbooks.gohighlevel.com/credit-repair) |

Other names with no price captured: ScoreCEO (site exists, pricing page returned 404) [S](https://scoreceo.com/how-profitable-is-a-credit-repair-business-in-2026/) and Dispute Panda (Trustpilot listing only) [S](https://uk.trustpilot.com/review/disputepanda.com). No page was found for Score Pilot. [unverified]

Vendor-compliance facts: Credit Repair Cloud was the subject of the CFPB order in 2.9; UltraDispute and Client Dispute Manager publish compliance claims (see 2.1 for the conflict on fee timing). Monitoring-service subscriptions are paid by the consumer (IdentityIQ $8.49 to $34.99, MyScoreIQ $9.99 to $34.99, Credit Hero Score $27.99 per month; see 1.3).

## 4. Pain points

Consumers and regulators
- Most-complained-about product in 2025 was credit or consumer reporting (88% of 6.6 million complaints); the CFPB names credit repair organizations as one factor in complaint-volume growth and says AI tools help flood the system with "duplicative and spurious submissions". [V](https://files.consumerfinance.gov/f/documents/cfpb_2025-cr-annual-report_2026-03.pdf)
- Debt or credit management complaints (about 7,200 in 2025): credit repair services were 46%; the top issue "Didn't provide services promised" rose 40% in monthly average versus the prior two years. [V](https://files.consumerfinance.gov/f/documents/cfpb_2025-cr-annual-report_2026-03.pdf)
- NCLC: over 5,000 CFPB complaints tagged credit repair (to early 2024), monthly volume up four-fold 2017 to 2023; 19,387 FTC complaints about advance fees for credit repair 2019 to 2023. [3P](https://www.nclc.org/wp-content/uploads/2024/03/202403_Issue-Brief_Myths-Facts-About-Improving-State-Credit-Repair-Laws.pdf)

Operators
- Cannot pull reports; each client must hold a monitoring subscription and share a login; Credit Repair Cloud promotes a direct integration to avoid "login issues" and "buggy reimports". [V](https://intercom.help/crc-support/en/articles/9190910) [V](https://intercom.help/crc-support/en/articles/9190995)
- Third-party disputes get rejected or ignored: bureaus' form-letter closures (CFPB 2022), 63,200 complaints returned as unauthorized third party in 2025, furnishers may ignore CRO-prepared direct disputes, bureaus may drop disputes as frivolous. [V](https://www.consumerfinance.gov/about-us/blog/report-illustrates-how-big-three-credit-reporting-companies-are-giving-consumers-the-runaround) [V](https://files.consumerfinance.gov/f/documents/cfpb_2025-cr-annual-report_2026-03.pdf) [3P](https://www.law.cornell.edu/cfr/text/12/1022.43)
- Fee-timing uncertainty: vendor guidance calls monthly, first-work and per-deletion models compliant while the CFPB order lists them as Advance Fees for telemarketed services (2.1). [3P](https://clientdisputemanagersoftware.com/pay-per-deletion-vs-monthly-credit-repair/) [V](https://files.consumerfinance.gov/f/documents/cfpb_credit-repair-cloud-stipulated-final-judgment-and-order_2024-08.pdf)
- Payment and messaging rails: Stripe prohibits credit repair; GoHighLevel's own snapshot lists Stripe; Twilio rejects credit repair SMS campaigns. [V](https://stripe.com/legal/restricted-businesses) [V](https://playbooks.gohighlevel.com/credit-repair) [V](https://www.twilio.com/docs/api/errors/30950)
- Chargebacks: an ACH provider cites "a chargeback on a $750 enrollment fee is a $775 to $800 event". [3P](https://www.seamlesschex.com/deep-dives/credit-repair-approvals-hinge-on-your-billing-model)
- GoHighLevel has no dispute tooling in its credit repair snapshot; operators connect it to Credit Repair Cloud or DisputeFox through the vendors' Zapier/API access. [V](https://playbooks.gohighlevel.com/credit-repair) [V](https://intercom.help/crc-support/en/articles/9191010) [V](https://www.disputefox.com/features)
- Vendor reputation signals: Credit Repair Cloud has a BBB rating of F with 11 complaints in 3 years (not accredited) and a Trustpilot score of 4.8 from 2,354 reviews. Complaint themes were not visible on the pages read. [3P](https://www.bbb.org/us/ca/los-angeles/profile/computer-software-developers/credit-repair-cloud-1216-884189/complaints) [3P](https://www.trustpilot.com/review/creditrepaircloud.com)
- Market: IBISWorld (2026) shows $6.8 billion revenue, 25,352 businesses (down 7.5% a year from 2021), 13.0% profit margin, "moderate and increasing" competition. A blog quotes IBISWorld 2025 as $6.6 billion and 43,810 businesses; the figures differ. [S](https://www.ibisworld.com/united-states/industry/credit-repair-services/5741/) [3P](https://creditrepairsnapshotforghl.com/blog/credit-repair-industry-statistics-2026/)

## 5. KPIs

| KPI | Sourced figure | Basis |
|---|---|---|
| Average deletions per client | One unnamed "national credit repair company" (16 years in business): 7 deletions in month 1, 21 after 8 months (about 4 per month), average score 580 to 641. Blog post dated 2021-12-31. | [3P](https://askcarolynwarren.com/2021/12/31/credit-repair-statistics/), unverified |
| Deletion rate per dispute | No industry figure found. The CFPB December 2025 report text publishes no deletion rate. | [V](https://files.consumerfinance.gov/f/documents/cfpb_fcra-611e-report_2025-12.pdf) |
| Time to funding-ready | No figure found for personal credit repair. A business-credit funding vendor says a "fundable file" takes "typically 6 to 12 months" (business credit building, not disputes). | [3P](https://onlinecreditrepair.com/business-credit/) |
| Churn / retention | No credit-repair churn figure from a primary source. A search-result summary says Lexington Law's site states the average customer uses the service six months; I could not confirm it on a page (Lexington's FAQ returned 401, a Money.com review of Lexington Law gives no average). Credit Repair Cloud's calculator defines churn as "the annual percentage rate at which customers stop the subscription" and supplies no benchmark. | [unverified](https://www.lexingtonlaw.com/faq) [V](https://help.creditrepaircloud.com/en/articles/9190904-how-profitable-can-a-credit-repair-business-be) |
| Monthly revenue per client | Client Dispute Manager blog: $99 to $299 per month. FTC (Financial Education Services): up to $89 per month. Money.com review: Lexington Law "a single credit repair package for $139.95" per month. Search excerpts (unconfirmed): Lexington/Progrexion fees $79.95 to $129.95 in the CFPB case; Credit Glory $90 to $99 monthly maintenance fee. | [3P](https://clientdisputemanagersoftware.com/pay-per-deletion-vs-monthly-credit-repair/) [V](https://www.ftc.gov/legal-library/browse/cases-proceedings/2223030-financial-education-services) [3P](https://money.com/lexington-law-credit-repair-review/) [S](https://www.badcredit.org/how-to/how-much-does-lexington-law-cost/) [S](https://www.forbes.com/advisor/credit-score/ftc-halts-credit-repair-scheme-lmandp5/) |
| Pay-per-deletion price | $35 to $100 per confirmed removal ("industry data, 2026", no underlying source given) | [3P](https://clientdisputemanagersoftware.com/pay-per-deletion-vs-monthly-credit-repair/), unverified |
| Completion rate | Ohio requires the contract to state the percentage of the organization's customers for whom it "fully and completely performed" the services in the prior calendar year. | [V](https://codes.ohio.gov/ohio-revised-code/section-4712.05) |
| Complaint rate | CFPB 2025: top debt or credit management issue "Didn't provide services promised" up 40% in monthly average versus the prior two years. | [V](https://files.consumerfinance.gov/f/documents/cfpb_2025-cr-annual-report_2026-03.pdf) |
| Score drivers (for "ready" thresholds) | FICO weights: payment history 35%, amounts owed 30%, length of history 15%, new credit 10%, credit mix 10%. | [V](https://www.myfico.com/credit-education/whats-in-your-credit-score) |

## 6. What the Trifecta CRM should build

Each item cites a fact above or is marked [A].

### 6.1 Pipeline

| Stage | Exit condition | Basis |
|---|---|---|
| New lead | Source and channel recorded (phone vs web) | Telemarketing test depends on phone use (2.2, 2.9) |
| Consult booked / held | Consult outcome logged; no fee collected | "Consultation fees" are Advance Fees in the CFPB order (2.9) |
| Credit review | Client's own report imported; audit saved | Reports come from the client's monitoring account (1.3) |
| Agreement sent | Disclosure (separate document) and contract delivered before signature | CROA 1679c, 1679d (2.1) |
| Signed: cancellation window | Hold until midnight of the 3rd business day; no services before then | CROA 1679d(a)(2), 1679e (2.1) |
| Onboarding | Monitoring enrolled, ID/SSN and LPOA collected, state checked | 1.1 stage 5; state table 2.6 |
| Round N prepared / mailed | Letters generated; mailed date and tracking stored | 1.4 |
| Awaiting response | Receipt date known; due date = receipt + 30 (or + 45) | FCRA 611(a)(1) (1.4) |
| Response review | Each item set to deleted, updated, verified, no response, frivolous, reinserted | 1.4 clock table |
| Maintenance | Monthly review; re-import | Progress reports at second import (1.5) |
| Funding-ready review | Checklist in 6.5 passed | [A] |
| Handed to funding | Consent recorded; package sent | FCRA 604(a)(2) (2.3); [A] |
| Completed / graduated | Services fully performed; final report issued | CROA 1679b(b) (2.1) |
| Cancelled | Reason code; date (inside or outside 3 days); refund state | CROA 1679e, 1679f (1.6) |

### 6.2 Fields

Person and consent
- Legal name, state of residence (drives which statute applies), address, phone, email, SSN last four (as the import form uses), DOB [A], ID document status.
- Marketing channel and whether the first contact was a call (telemarketing flag). Basis: 2.2.
- Consent log: what was requested, how, when, text shown. TSR 310.5 requires consent records, including the copy in the format presented. Basis: [3P](https://www.law.cornell.edu/cfr/text/16/310.5).
- Written instructions to obtain reports (FCRA 604(a)(2)); LPOA status (CRC changelog item).

Agreement
- Disclosure delivered at (timestamp), signed copy file, retention until at least 2 years after signature (1679c). Contract version, signed-at, cancellation deadline (computed in business days), cancellation notice received, copy-of-documents-given flag (1679e(c)).
- Fee schedule: each charge with trigger event, amount, date, and the service-performed evidence it relies on. Basis: 1679b(b), 2.9.
- Service time estimate and guarantees (1679d(b)); for Ohio, the prior-year completion percentage (4712.05).
- Telemarketing flag; if set, six-month bureau-report evidence field and the date the promised time frame ends (TSR 310.4(a)(2)).

Credit data
- Monitoring provider, plan, enrollment date, last import date and source file, score snapshots by bureau and date (1.3).
- Tradeline items: bureau, furnisher, account, type, balance, status, date of first delinquency (7-year and 10-year clocks, 1681c), dispute reason, outcome history.

### 6.3 Dispute-round tracking

- Per round and per item: letter version, channel (bureau or furnisher direct), mailed date, delivered or received date, due date (+30, or +45 only when new relevant information was sent in the 30 days), response date, outcome, reinsertion date. Basis: 1681i (1.4). The clock runs from receipt, so the CRM stores receipt, not only mailing.
- Letters and mail copies saved and shown to the client when sent; ESCRA would require copies of communications at the time sent (bill text, 2.7). [A] as a current design choice.
- Re-dispute guard: block a repeat dispute of the same item until the prior clock has run, unless new information is attached. Basis: 1681i(a)(3) frivolous termination (1.4) and the proposed jamming ban (2.7); the blocking rule itself is [A].
- Reinsertion watch: compare each re-import to the deleted list and alert; the bureau must notify the consumer within 5 business days of reinsertion. Basis: 1681i(a)(5)(B).
- Furnisher-direct disputes flagged separately because Reg V lets a furnisher decline a CRO-prepared dispute. Basis: 12 CFR 1022.43(b)(2) (1.4).
- Aging-off tracker for items approaching 7 years (10 for bankruptcy). Basis: 1681c.
- Status messages to the client at each milestone through email and the portal; SMS only after confirming carrier rules. Basis: Twilio 30950 (2.5).

### 6.4 Compliance gates the CRM must enforce

| Gate | Rule enforced | Basis |
|---|---|---|
| No invoice, charge or payment link before services are fully performed | Block every charge unless the linked service event is marked performed; no deposit, setup, first-work or consultation fee | CROA 1679b(b) (2.1); CFPB order examples (2.9); NY 458-e, NC 66-223 (2.6) |
| Telemarketing gate | If the client was sold by phone, the charge needs the promised time frame ended and a bureau report dated more than 6 months after results on file | TSR 310.4(a)(2) (2.2) |
| Subscription and monthly billing | Allowed only where the tenant's compliance setting says so; Virginia and Ohio texts set conditions (cancel any time; documented renewal assent) | VA 59.1-335.5, OH 4712.05 (2.6); fee timing is disputed (2.1) |
| Disclosure before contract | Contract cannot be sent until the disclosure document is delivered and its signed copy stored | CROA 1679c (2.1) |
| Contract completeness | Required fields and bold cancellation statement present; notice of cancellation attached; copies delivered | CROA 1679d, 1679e (2.1) |
| 3-business-day hold | No letters, imports for dispute, or work logged before the hold ends; business-day calendar with US holidays [A] | CROA 1679d(a)(2) |
| State gate | Block activation for a client in a state where the organization has no registration, licence or bond on file; block outright for Georgia | State table 2.6 |
| Claims screen | AI-written letters and marketing copy checked against untrue or misleading statements and "remove accurate information" promises | CROA 1679b(a) (2.1); TX 393.304 [V](https://tcss.legis.texas.gov/resources/FI/htm/FI.393.htm) |
| Authorization before pulling or sharing reports | Written instructions recorded before any report import or hand-off | FCRA 604(a)(2) (2.3) |
| Records | 5-year retention for telemarketing records; 2 years minimum for signed disclosures; keep dispute and fee records at least 5 years (CROA limitation period) | TSR 310.5 (2.2); 1679c, 1679i (2.1); the 5-year choice for all records is [A] |
| Channel gate | No SMS campaigns promoting credit repair; billing provider must accept credit repair | Twilio 30950, Stripe list (2.5) |
| Tenant certification (if Trifecta serves other credit repair firms) | Annual certification of telemarketing and fees; audit triggers at 150 or more active consumers; revoke on advance fees with telemarketing; no phone-sales or monthly-fee prompts in the product | CFPB order paragraphs 8 to 13 (2.9); applicability to Trifecta is [A] |
| Platform language | Templates and onboarding copy avoid recommending monthly fees or phone solicitation | CFPB order paragraph 13 (2.9) |

### 6.5 Hand-off to funding

- "Funding-ready" is Trifecta's definition; no sourced standard exists (1.5, section 5). Store it as a checklist per funding product, edited by staff: score floor by bureau, utilization ceiling, open derogatories, recent inquiries, items still in dispute. Thresholds are [A].
- Reference points found: FICO weights (section 5); a funding vendor cites "utilization past 70%" blocking approvals and "sub-620" limiting options [3P](https://onlinecreditrepair.com/business-credit/); another says utilization should not exceed 30% and "high 700s" scores qualify for SBA and term loans [3P](https://www.unitedcapitalsource.com/personal-business-credit-repair/); the SBA discontinued the SBSS score for 7(a) Small loans from 2026-03-01 [3P](https://www.naggl.org/sba-notice-revising-previously-issued-underwriting-requirements-for-7a-small-loans/). Thresholds move, so keep them as editable settings [A].
- Hand-off record: consent timestamp and text (FCRA 604(a)(2)), latest 3-bureau scores with dates and source, open and deleted items, rounds completed, service-performed evidence, assigned funding advisor, target product. Fields are [A]; consent basis is 2.3.
- Keep the credit-repair contract and its fee schedule separate from funding fees. The CROA definition covers services to improve a credit record or give advice on it, for payment (1679a(3)); whether any funding-side service falls inside is a question the texts do not answer [unverified]. Packaged "credit repair plus funding prep" pricing exists with starting amounts such as $795 and $1,350 [3P](https://www.unitedcapitalsource.com/personal-business-credit-repair/).
- Sync back from funding: funded amount, date, product, so lifetime value and time-to-funding can be computed (section 5). [A]
- Client status after hand-off: the credit repair file stays open until services are fully performed or cancelled (1679b(b), 1679e).

### 6.6 Migration and reuse

- Import the roughly 27,000 GoHighLevel contacts with tags, custom fields and conversation history; see `docs/research/cross-cutting/ghl-export-and-competitors.md`. [A]
- Replace the GoHighLevel credit repair snapshot (marketing pipeline, form, calendars, six workflows) with the stages in 6.1. Basis: 2.5 and section 3.
- Keep the analyzer as the "Import and audit" step (as in Credit Repair Cloud) and "dispute for me" as the letter engine behind the claims screen and re-dispute guard. Basis: 1.3, 1.4; the mapping is [A].
- Monitoring: start with the file-import path (JSON/PDF upload) and client-credential import as used by Credit Repair Cloud and DisputeFox; request partner API terms from IDIQ and ConsumerDirect before building a direct connector (no public developer docs found; ConsumerDirect lists an API). Basis: 1.3; sequencing is [A].

### 6.7 Inputs still needed from Renan (not found in the research)

- Whether any sale or consultation happens by phone (decides the TSR gate).
- Fee structure today (setup, monthly, per deletion) and the states where clients live.
- Registrations and bonds Trifecta holds today, by state.
- Billing processor currently used with GoHighLevel.
- Funding product list and each product's readiness criteria.
- Whether Trifecta will resell the CRM to other credit repair firms (tenant certification gate).

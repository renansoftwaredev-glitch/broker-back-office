# Compliance and data-security rules for a US funding broker and credit-building service (Trifecta), 2026

Researched 2026-10-08 for the Trifecta CRM. Trifecta Funding (Dave Burgio, with partner Ashley on the lender side) brokers business lines of credit, term loans, business credit cards, SBA, personal loans, 0% cards and consolidation loans. Trifecta Credit Solutions (credit repair side) and a business credit-building service (D-U-N-S, tradelines) sit next to it.

This file records what sources say. It is not legal advice and it does not decide any legal question. Questions for counsel are the last section.

Sibling files that overlap (not repeated here): `docs/research/funding/broker-operations.md`, `docs/research/funding/business-credit-and-personal-funding.md`, `docs/research/cross-cutting/compliance-and-hosting.md`.

## 0. How to read this file

Every fact carries a basis tag and a URL.

| Tag | Meaning |
|---|---|
| V | Primary text or official page fetched and read (raw text searched). Includes statutes, rules, court filings, regulator pages, company pages about their own product. |
| V-x | Page read through the fetch tool, which returns a model-written extraction, not raw text. Re-read before relying on it. |
| V/3P | Fetched and read, but hosted by a third party (statute mirrors such as Cornell LII, FindLaw, public.law; law-firm articles). |
| S | Search-result excerpt only. Page not read. |
| 3P | Third-party summary, not fetched. |
| unverified | Could not confirm. Kept only because it matters. |
| derived | My inference from cited facts. Not a statement by a source. |

Limits of this research:

- The web-search budget (200 queries) ran out near the end. California Financial Code sections 22800-22806 and New York Financial Services Law section 801 were therefore read only through regulations, regulator pages and search excerpts, not the statute text.
- Blocked or missing pages, not bypassed: leginfo.legislature.ca.gov (HTTP 403, all California statute pages), nysenate.gov (403), law.justia.com (403), codes.findlaw.com FSL 801 (403; FSL 802 loaded), mass.gov 201 CMR 17 PDF (403), support.twilio.com forbidden-categories article (403), ftc.gov press-release pages by script (404; read through the fetch tool instead).
- Georgia: I could not open the enacted O.C.G.A. text. I read the Senate-passed and House-committee-substitute texts of SB 90 on legis.ga.gov. Both contain the same broker advance-fee ban.
- eCFR and govinfo pages were fetched through their public APIs/static HTML. Dates in URLs are the "as of" date.
- No state enforcement action about "credit card stacking" by name was found (section 5.6). That is a search result, not proof that none exists.
- Reddit and forums were not used.

## 1. Top findings

1. The closest enforcement match to a card-based "funding" offer is FTC v. Seek Capital (C.D. Cal. 2:24-cv-09511). The complaint says the company promised business loans and lines of credit but only applied for (mostly personal) credit cards, charged 10% of approved limits plus fees, never showed clients the applications, inflated incomes, claimed "no upfront fees" while charging termination fees, and posted fake reviews. A court granted summary judgment on several of these counts on 2025-09-16. [V] https://www.ftc.gov/system/files/ftc_gov/pdf/seek_complaint.pdf ; https://www.ftc.gov/system/files/ftc_gov/pdf/SeekCapital-SummaryJudgmentRuling.pdf
2. The FTC treated small-business owners as "consumers" for FTC Act and Telemarketing Sales Rule counts in that case. The TSR business-to-business exemption does not remove the ban on misrepresentation (310.3(a)(2)). [V] https://www.ftc.gov/system/files/ftc_gov/pdf/seek_complaint.pdf ; https://www.ecfr.gov/current/title-16/part-310
3. Florida, Georgia and Kansas bar a commercial-financing broker from assessing, collecting or soliciting an advance fee before closing. Florida also has a separate Loan Broker Act that names credit cards and lines of credit, makes a violation a third-degree felony and gives borrowers damages of at least what they paid. [V] https://www.flsenate.gov/Laws/Statutes/2025/559.9614 ; https://www.flsenate.gov/Laws/Statutes/2025/687.14 ; https://www.flsenate.gov/Laws/Statutes/2025/687.146
4. Broker registration for commercial financing exists in Missouri (all covered brokers, $10,000 bond), Connecticut, Virginia and Texas (sales-based/MCA-type financing only; Texas deadline 2026-12-31). California and New York impose broker duties to pass on the lender's disclosures but no registration was found. [V] URLs in section 3.
5. Twilio lists "Loan Advertisements - Third Party Lenders", "Debt Consolidation" and "Lead Generation" among forbidden SMS use cases and rejects debt-consolidation campaigns with no resubmission. A broker is a third-party lender in that vocabulary. [V] https://www.twilio.com/en-us/guidelines/us/sms ; https://www.twilio.com/docs/api/errors/30949
6. The FTC Safeguards Rule names mortgage brokers, finance companies and "finders" as covered financial institutions. It protects information about consumers (personal, family, household credit). Personal-loan, 0% card and consolidation clients are consumers. Required: written program, encryption in transit and at rest, MFA, logging, disposal within two years after last use (with exceptions), FTC notice within 30 days for 500+ consumers. [V] https://www.ecfr.gov/current/title-16/part-314
7. FCRA: FTC staff say a business-credit application creates a permissible purpose only for an individual personally liable for the debt, and a consumer's written instruction must clearly authorize the report. [V] https://www.ftc.gov/sites/default/files/documents/reports/40-years-experience-fair-credit-reporting-act-ftc-staff-report-summary-interpretations/110720fcrareport.pdf
8. For the credit-building service, the FTC's Dun & Bradstreet order (2022) and the $5.7 million settlement for alleged order violations (2025-09) target claims that paid products improve business credit scores and unclear auto-renewals. The Grand Teton Professionals case (2019) charged "tradeline"/authorized-user selling and advance fees under CROA. [V-x] URLs in section 5.
9. Trifecta's own model (nothing upfront, about 10% of funded amount invoiced after funding, plus a lender commission, split 60/40 with Ashley) avoids a pure "advance fee" by design. Whether a fee agreed before closing is "assessed" before closing under Florida/Georgia/Kansas wording, and whether SBA deals allow a contingent fee at all, are open questions. [derived from V sources in sections 3, 4 and 10]

## 2. Trifecta's model, as it bears on compliance

Source: the product brief, read in full. [V] `C:/Users/Renan/Desktop/Funding/docs/PRODUCT-BRIEF.md`

- Clients pay nothing upfront. After funding, one invoice: usually 10% of the amount funded, changeable per deal.
- The lender pays a commission to Trifecta on funded deals; all of it is Trifecta's.
- The client fee is split 60% Trifecta / 40% Ashley. Ashley invoices Trifecta.
- Many clients come from Trifecta Credit Solutions (credit repair).
- Documents (IDs, bank statements, SSNs) stay in GoHighLevel under the brief's anti-goals. A custom store is not planned.
- Texts rely on a form checkbox and the existing 844 number.
- The brief itself flags: loan-broker rules and fees for personal and consolidation loans, texting rules, and Ashley's access to the whole credit-repair client list.

## 3. Commercial financing disclosure laws (state by state)

### 3.1 Summary table

"Provider" = the party extending a specific offer (the lender or financer). Thresholds are per transaction. "Broker duty" is what the text imposes on someone who arranges the deal for a fee.

| State | Law | Who must disclose / broker duty | Products | Threshold and key exemptions | Broker registration | Basis and URL |
|---|---|---|---|---|---|---|
| California | Fin. Code 22800-22806 (SB 1235); 10 CCR 900-956; SB 362 effective 2026-01-01 | Provider gives disclosures with each specific offer; recipient signs before the provider finalizes. Broker must pass the financer's unaltered disclosures to the recipient before communicating a specific offer, send evidence and time of transmission to the financer, or obtain the financer's confirmation (10 CCR 952). Provider keeps each disclosure 4 years. | Commercial loans, open-end credit, factoring, asset-based lending, sales-based financing, leases (DFPI release lists "traditional installment loans, open-end credit, commercial factoring, and merchant cash advances") | Offer of $500,000 or less (10 CCR 921). Applies to recipients principally directed or managed from California (draft 954). Statutory exemptions sit in Fin. Code 22801 (not read; statute pages blocked). | None under SB 1235 found. Separate California Financing Law broker license (section 4). | V https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/california-financing-law-commercial-financing-disclosures/ ; V https://dfpi.ca.gov/wp-content/uploads/sites/337/2021/11/2021-11-05-Fourth-Modified-Text-SB-1235-Regulations.pdf (Fourth Modified Text, Nov 2021) ; V/3P https://www.law.cornell.edu/regulations/california/10-CCR-952 ; V/3P https://www.law.cornell.edu/regulations/california/10-CCR-921 ; V-x https://dfpi.ca.gov/press_release/dfpis-commercial-financing-disclosure-regulations-approved-to-become-effective-as-of-december-9-2022/ |
| New York | Fin. Services Law Art. 8 (801-811); 23 NYCRR 600 | Provider discloses at the time of a specific offer. "Provider" in the regulation includes a financer who sends an offer to a recipient's agent or broker expecting it to be shared. Broker must transmit the unaltered disclosures and may not present a specific offer without that or the financer's confirmation (600.21(b),(c)). If a broker is involved the provider must tell the recipient in writing how and by whom the broker is paid (600.21(f)). Disclosures kept 4 years. | Open-end, closed-end, sales-based, factoring, leases, other financing not mainly personal/household | Individual transaction over $2,500,000 exempt. Also exempt: financial institutions, a person making 5 or fewer transactions in 12 months, real-estate-secured, leases. | None found | V https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text ; V/3P https://codes.findlaw.com/ny/financial-services-law/fis-sect-802/ ; S (statute "provider" definition) https://codes.findlaw.com/ny/financial-services-law/fis-sect-801/ |
| Utah | Utah Code 7-27 | Provider (a person consummating more than 5 commercial financing transactions in the state in a calendar year) discloses before consummation. "Broker" is defined (compensation depends on the terms of the specific product) but no broker duty or registration appears in the text read. | Commercial loans, commercial open-end credit plans, accounts receivable purchases | Transactions over $1,000,000 exempt; real-estate-secured, leases, purchase-money, bank providers exempt | Providers register through NMLS ($300 initial, $200 renewal, expires Dec 31); no bond | V https://le.utah.gov/xcode/Title7/Chapter27/C7-27_2022050420220504.pdf (text includes 2024 amendments) ; V https://dfi.utah.gov/wp-content/uploads/sites/29/2026/02/FAQs-Commercial-Financing-Registration-and-Disclosure-Act.pdf |
| Virginia | Va. Code 6.2-2228 to 6.2-2238 (Ch. 22.1) | Provider discloses at the time of a specific offer, including whether the provider pays a broker and how much; recipient signs (e-signature allowed). Brokers are regulated too (registration). | Sales-based financing only | Exempt: financial institutions; 5 or fewer transactions with a recipient in 12 months; a single transaction over $500,000. Recipient must have its principal place of business in Virginia. | Providers and brokers register with the SCC ($1,000 initial, $500 annual by Sept 15) | V https://law.lis.virginia.gov/vacodefull/title6.2/chapter22.1/ |
| Georgia | O.C.G.A. 10-1-393.18 (SB 90, 2023) | Provider (more than 5 transactions a year) discloses before consummation. Broker may not assess, collect or solicit an advance fee, make false or misleading statements, or advertise without name, address and phone. | Commercial loans, open-end plans, accounts receivable purchases | $500,000 or less; transactions consummated on or after 2024-01-01; bank providers, leases, real-estate-secured exempt | None; broker conduct rules only | V https://www.legis.ga.gov/api/legislation/document/20232024/215610 (Senate-passed) ; V https://www.legis.ga.gov/api/legislation/document/20232024/217809 (House committee substitute) ; S (enacted, Jan 1 2024 date) https://www.buchalter.com/insights/georgia-enacts-commercial-financing-disclosure-law-mandatory-compliance-date-january-1-2024/ |
| Florida | Fla. Stat. 559.961-559.9615 | Provider (more than 5 transactions a year with Florida businesses) gives a written disclosure at or before consummation. Broker may not assess, collect or solicit an advance fee, lie, or advertise without address and phone (559.9614). | Commercial loans, accounts receivable purchases, commercial open-end credit plans | Transactions over $500,000 exempt; bank providers, money transmitters, leases, real-estate-secured exempt; transactions consummated on or after 2024-01-01 | None; Attorney General enforces | V https://www.flsenate.gov/Laws/Statutes/2025/559.9611 ; https://www.flsenate.gov/Laws/Statutes/2025/559.9612 ; https://www.flsenate.gov/Laws/Statutes/2025/559.9613 ; https://www.flsenate.gov/Laws/Statutes/2025/559.9614 |
| Connecticut | Conn. Gen. Stat. 36a-861 to 36a-872 (Public Act 23-201) | "Provider" includes a commercial financing broker unless exempt. Provider gives the listed disclosures with a specific offer, including whether it pays a broker out of the financed amount and how much; recipient signs (e-signature allowed). An offer cannot be revoked or changed for 3 calendar days except for underwriting or at the recipient's request. | Sales-based financing only | $250,000 or less; 5 or fewer transactions in 12 months exempt; bank, real-estate, lease exemptions | Providers and brokers register with the Banking Commissioner through NMLS ($1,000 initial, $500 annual by Sept 15); due by 2024-10-01 | V https://www.cga.ct.gov/2023/act/Pa/pdf/2023PA-00201-R00SB-01032-PA.PDF ; V https://portal.ct.gov/dob/consumer-credit-licensing-info/consumer-credit-licensing-information/commercial-financing-provider-or-broker-registration-information |
| Kansas | SB 345 (2024), Commercial Financing Disclosure Act | Provider (more than 5 transactions a year) discloses at or before consummation. Broker may not assess, collect or solicit an advance fee, lie, or make false representations. | Commercial loans, accounts receivable purchases, commercial open-end credit | $500,000 or less; bank, farm credit, money transmitter, lease, real-estate exemptions | None; Attorney General enforces | V https://www.kslegislature.gov/li_2024/b2023_24/measures/documents/sb345_enrolled.pdf ; S (effective 2024-07-01) https://www.venable.com/insights/publications/2024/06/new-commercial-financing-requirements-become |
| Missouri | RSMo 427.300 (SB 1359, 2024; amended 2025) | Provider (more than 5 transactions a year) discloses at or before consummation, using labelled items. Broker registers (below). | Commercial loans, accounts receivable purchases, commercial open-end credit | Transactions over $500,000 exempt; bank, farm credit, money transmitter, premium finance exemptions | Brokers register with the Division of Finance ($100 initial, $50 renewal by Jan 31), keep a $10,000 surety bond, disclose felony convictions of principals, name an in-state service agent | V https://revisor.mo.gov/main/OneSection.aspx?section=427.300 |
| Texas | Fin. Code ch. 398 (HB 700), effective 2025-09-01 | Provider discloses with a specific offer and obtains the recipient's signature before finalizing; disclosure includes whether the provider pays the broker and how much. | Sales-based financing only (MCA-style) | Disclosure applies to offers of less than $1,000,000 in the enrolled text. Banks, credit unions, leases, real-estate-secured exempt. | Providers and brokers register with the OCCC through NMLS by 2026-12-31; $1,000 initial and annual fee under adopted rules | V https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00700F.HTM ; V https://occc.texas.gov/industry/regulated-lenders/commercial-sales-based-finance/ ; V https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf |
| Louisiana | R.S. 9:3137.10 (Act 198, HB 470), effective 2025-08-01 | The transaction must include a written disclosure at or before consummation. The Act does not say who gives it. | Revenue-based financing (MCA-style) only | No dollar cap, no exemptions | None | V https://www.legis.la.gov/Legis/ViewDocument.aspx?d=1425126 ; V/3P https://www.mayerbrown.com/en/insights/publications/2025/08/louisiana-now-requires-disclosures-for-revenue-based-financing-transactions |

### 3.2 State notes

California

- Compliance and rules: DFPI says the final regulations were approved by the Office of Administrative Law on 2022-06-09 and are effective 2022-12-09. [V-x] https://dfpi.ca.gov/press_release/dfpis-commercial-financing-disclosure-regulations-approved-to-become-effective-as-of-december-9-2022/
- Definition of "broker" (draft 900(a)(6)): a person other than the financer, recipient or recipient's agent who, for compensation, takes part in negotiation, advises, helps prepare applications, contacts the financer other than to refer, gathers or delivers application documents, relays decisions, or obtains signatures. [V] https://dfpi.ca.gov/wp-content/uploads/sites/337/2021/11/2021-11-05-Fourth-Modified-Text-SB-1235-Regulations.pdf
- Offer amount for the $500,000 test: open-end uses the approved credit limit; asset-based lending and factoring use the approved credit or advance limit only if a limit above $500,000 is agreed in writing as reasonably expected to be advanced (otherwise they count as $500,000 or less); other transactions use the amount financed (10 CCR 921). Trifecta's CRM needs the lender's basis amount, not the client's request. [V/3P] https://www.law.cornell.edu/regulations/california/10-CCR-921
- Broker may rely on the financer without checking accuracy and has no liability if the financer's disclosures are defective, but remains liable for its own representations (952(f)). [V/3P] https://www.law.cornell.edu/regulations/california/10-CCR-952
- SB 362 (chaptered 2025-10, effective 2026-01-01): a provider may not use "interest" or "rate" in a way that could mislead, and after a specific offer must state the APR whenever it states a charge, pricing metric or financing amount during the application. It applies only where disclosure is otherwise required, so the $500,000 limit still applies. [V/3P] https://www.sfnet.com/home/chapters/canada/news-detail/2025/10/15/california-expands-oversight-of-commercial-finance-what-secured-lenders-need-to-know ; S https://infobytes.orrick.com/2025-10-17/california-strengthens-commercial-financing-laws/
- SB 825 (effective 2026-01-01): licensed entities remain subject to DFPI's unfair, deceptive or abusive acts or practices (UDAAP) authority under the CCFPL. [V/3P] same SFNet URL.
- California Consumer Financial Protection Law (CCFPL) commercial rules, effective 2023-10-01: "covered provider" = a person offering or providing commercial financing or another financial product or service to a small business, nonprofit or family farm managed from California; small business = for-profit entity with gross receipts of $16,000,000 or less (or the adjusted figure). UDAAP is unlawful for covered providers (10 CCR 1061). Covered providers that offer commercial financing file an annual report by March 15 (10 CCR 1062); providers making one transaction or five or fewer incidental transactions in 12 months are exempt from the report. [V] https://dfpi.ca.gov/rules-enforcement/laws-and-regulations/california-consumer-financial-protection-law/ccfpl-commercial-financing-annual-report-information/ ; V/3P https://www.law.cornell.edu/regulations/california/10-CCR-1060 ; V/3P https://www.law.cornell.edu/regulations/california/10-CCR-1061 ; V/3P https://www.law.cornell.edu/regulations/california/10-CCR-1062
- A search excerpt states that "another financial product or service" in the CCFPL rule includes brokering extensions of credit. Whether Trifecta is a "covered provider" as a broker is a counsel question. [S] https://dfpi.ca.gov/rules-enforcement/laws-and-regulations/california-consumer-financial-protection-law/ccfpl-commercial-financing-annual-report-information/

New York

- Rule effective on publication of the Notice of Adoption in the State Register; compliance date six months after publication (600.25). DFS announced adoption 2023-02-01. [V] https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text ; V https://www.dfs.ny.gov/reports_and_publications/press_releases/pr202302011
- The regulation defines "broker" like California: for a fee, takes part in negotiation, advises, helps prepare documents, contacts the financer other than to refer, gathers application documents, relays decisions or obtains signatures (600.1(j)). [V] same DFS URL.
- Statute definition of "provider" (excerpt): a person who extends a specific offer, and, unless exempt, a person who solicits and presents specific offers for a third party. [S] https://codes.findlaw.com/ny/financial-services-law/fis-sect-801/

Virginia, Connecticut, Texas, Missouri (broker registration states)

- Virginia: initial registration deadline was 2022-11-01; an application must disclose judgments, orders or convictions involving fraud, breach of trust or money laundering. Registration lapses if the annual $500 is not paid by Sept 15. The Attorney General can sue for injunction, damages and restitution. [V] https://law.lis.virginia.gov/vacodefull/title6.2/chapter22.1/
- Connecticut: effective 2024-07-01. A pending 2026 bill (HB 5211, file 729, Finance Committee) would delete the $250,000 limit and take effect 2027-07-01. Only the bill file was read; enactment is unverified. [V] https://www.cga.ct.gov/2023/act/Pa/pdf/2023PA-00201-R00SB-01032-PA.PDF ; V (bill file only) https://www.cga.ct.gov/2026/FC/PDF/2026HB-05211-R000729-FC.PDF
- Texas: HB 700 requires the Finance Commission to adopt rules by 2026-09-01 and registration by 2026-12-31; penalties $10,000 per violation; confessions of judgment void; automatic debits restricted; no private right of action. The adopted rules (7 TAC ch. 86, subch. C) were published in the Texas Register on 2026-07-03. [V] https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00700F.HTM ; V https://www.sos.state.tx.us/texreg/archive/July32026/Adopted%20Rules/7.BANKING%20AND%20SECURITIES.html
- Texas rules worth copying into the CRM: a broker must keep a transaction file for each recipient (disclosures given and the broker's agreement) for the later of four years from the transaction or two years from the final account entry; keep applications and adverse-action notices one year, advertisements one year, third-party agreements until one year after they end; maintain written data-security policies and procedures and keep breach notices (to recipients and to government agencies) for four years; report a breach affecting 250 or more Texas residents to the OCCC within 30 days of knowing. [V] https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf
- Texas rule 86.312 lists unfair, deceptive or abusive acts, including inaccurate descriptions of contracted-for services, charging fees "not specifically disclosed and contracted for", failing to perform contracted services, and improperly calling a transaction commercial when the funds are for personal, family or household use. [V] same OCCC rules PDF.
- Missouri: effective six months after the Division of Finance finalizes rules, or 2025-02-28 if the Division does not plan rules. I could not find the Division's declaration. In-force status is unverified; a March 2026 law-firm roundup lists Missouri as enacted. Fines $500 per incident up to $20,000, then $1,000 up to $50,000 after notice; Attorney General enforces; no private right of action. [V] https://revisor.mo.gov/main/OneSection.aspx?section=427.300 ; V-x/3P https://www.venable.com/insights/publications/2026/03/state-commercial-financing-disclosure-laws

Penalties in the Georgia, Florida, Kansas, Missouri and Utah texts are the same pattern: $500 per violation up to $20,000 for violations from the same documents, then $1,000 up to $50,000 after written notice; no private right of action; the underlying contract stays enforceable. [V] https://www.legis.ga.gov/api/legislation/document/20232024/215610 ; https://www.flsenate.gov/Laws/Statutes/2025/559.9615 ; https://www.kslegislature.gov/li_2024/b2023_24/measures/documents/sb345_enrolled.pdf ; https://le.utah.gov/xcode/Title7/Chapter27/C7-27_2022050420220504.pdf

Discrepancy to note: a search excerpt described the Texas threshold as "more than $500,000". The enrolled text says less than $1 million. The enrolled text (V) is used above. [S vs V] https://legiscan.com/TX/text/HB700/2025

### 3.3 Other states and pending bills

- Louisiana is the only additional state with an enacted statute found beyond the ten in the user's list. [V] https://www.legis.la.gov/Legis/ViewDocument.aspx?d=1425126
- A March 2026 roundup lists enacted laws in California, Connecticut, Florida, Georgia, Kansas, Missouri, New York, Texas, Utah and Virginia, and New Jersey SB 1760 as pending. [V-x/3P] https://www.venable.com/insights/publications/2026/03/state-commercial-financing-disclosure-laws
- Illinois SB 260 (Small Business Financing Transparency Act: registration plus disclosures) was introduced 2025-01-24. I found no sign it was enacted. [V for introduced text; status unverified] https://www.ilga.gov/ftp/legislation/104/SB/10400SB0260.htm
- One search result (an aggregator blog) claimed Illinois and New Jersey "passed" laws in 2026. No official source supports it. Treat as unverified. [3P, unverified] https://beancount.io/blog/2026/08/13/state-commercial-financing-disclosure-laws-2026-guide
- Other states: not researched. [unverified]

### 3.4 Which rules touch which Trifecta product (derived)

| Product | State commercial-disclosure laws | Broker advance-fee / licensing statutes | Federal and other |
|---|---|---|---|
| Business line of credit or term loan from a non-bank lender | CA, NY, UT, GA, FL, KS, MO apply to the lender (provider) at or under their thresholds. CA and NY add broker pass-through duties. | FL, GA, KS advance-fee ban; MO registration | FTC Act s.5; TSR misrepresentation ban |
| Business credit card from a bank | Bank providers are exempt in every statute read (FL 559.9612(1), GA (b)(1), KS s.3, MO subs. 4(1), UT 7-27-102(1), NY 802(a)). The broker provisions in FL, GA and KS are separate sentences from the provider exemption. | FL 559.9614, GA (f), KS s.4 read as applying to the broker; FL Loan Broker Act names "credit card" | FTC Seek case is about this model |
| SBA 7(a)/504 | Most SBA loans by banks are exempt as bank providers; loans over $500,000 exempt in most states | 13 CFR 103 agent rules; Form 159 | See 3.5 |
| Personal loan | Not commercial financing. Consumer rules apply. | CA broker license/Credit Services Act; TX credit services organization; FL Loan Broker Act ("loan of money"); NY brokering alone needs no Article IX licence | CFPB UDAAP covers brokering consumer credit; GLBA/Reg P; FCRA; TSR |
| 0% personal cards ("stacking") | Consumer credit | Same as personal loan; FL Act names credit cards | Seed Consulting (CROA, TSR, FTC Act) |
| Consolidation loan | Consumer credit | Same as personal loan | Carriers forbid "debt consolidation" SMS campaigns |
| Business credit building (D-U-N-S, trade lines) | None | State credit-services laws if it covers a consumer's credit | D&B order; CROA if personal credit is involved |

Basis: derived from the statutes cited in 3.1, 3.2, 4 and 5. Counsel to confirm.

### 3.5 Related federal rules for brokers

- Regulation B (ECOA): for the bans on discrimination (1002.4(a),(b)), "creditor" includes a person who regularly refers applicants to creditors or selects creditors to whom requests for credit may be made. [V] https://www.ecfr.gov/current/title-12/section-1002.2
- Regulation B record retention: 25 months for consumer credit applications, 12 months for business credit (for creditors). [V] https://www.ecfr.gov/current/title-12/section-1002.12
- SBA agents (packagers, referral agents, consultants): good cause for suspension includes fees without "a necessary and reasonable relationship" to services rendered, "guaranty" of approval, implying SBA affiliation or endorsement, and acting as both referral agent and packager paid by both applicant and lender (with a narrow disclosed exception). A fee based only on a percentage of the loan "can be reasonable". Compensation agreements must be filed with SBA. [V] https://www.ecfr.gov/current/title-13/part-103
- SBA Form 159: "The SBA does not allow contingency fees (fees paid only if the loan is approved)." Read in the sibling file. [V in sibling file] https://midpennbank.com/content/uploads/2021/11/SBA-Form-159-updated_508-FINAL-11.22.2021.pdf
- FTC Impersonation Rule: materially misrepresenting affiliation with, or endorsement or sponsorship by, a government entity or a business is an unfair or deceptive practice. [V] https://www.ecfr.gov/current/title-16/part-461

## 4. Broker licensing for personal and consolidation loans; advance-fee rules

### 4.1 Licensing and registration examples

| Jurisdiction | What the source says | Basis and URL |
|---|---|---|
| Federal | No federal licence for non-mortgage personal-loan brokers was found in the sources read. | unverified |
| California Financing Law | Any person engaging in the business of a finance lender or broker needs a licence. "Broker" includes any person negotiating or performing any act as broker in connection with loans made by a finance lender. A broker licence authorizes brokering only to lenders licensed as finance lenders, not to banks or credit unions; the broker may need another licence for those. | V https://dfpi.ca.gov/regulated-industries/california-financing-law/california-finance-lenders-license-frequently-asked-questions/ |
| California Financing Law scope | Covers consumer and commercial loans (search excerpt). A law-firm article read in the sibling file says a "commercial loan" is $5,000 or more not for personal, family or household purposes. | S https://dfpi.ca.gov/regulated-industries/california-financing-law/ ; V/3P (sibling file) https://www.paulhastings.com/insights/client-alerts/the-california-financing-law-commercial-and-consumer-lenders-beware |
| California Credit Services Act | "Credit services organization" includes a person who, for payment, sells or performs "obtaining a loan or other extension of credit for a consumer" or improving a consumer's credit. Exempt: a person licensed to make loans and supervised for that business, banks, licensed real estate brokers acting within the licence, attorneys within practice. Whether a finance-lender broker licence counts is not stated. | V/3P https://california.public.law/codes/ca_civ_code_section_1789.12 |
| Texas Finance Code ch. 393 | "Credit services organization" includes a person who, for payment, provides or represents it can provide "obtaining an extension of consumer credit for a consumer". Must register with the Secretary of State with security. Exempt: persons authorized to make loans and regulated, banks, credit unions, licensed real estate brokers and attorneys within scope, among others. | V https://www.sos.texas.gov/statdoc/faqs2800.shtml |
| Florida Loan Broker Act (687.14-687.148) | "Loan broker" arranges or assists in obtaining "a loan of money, a credit card, or a line of credit" for consideration. Excluded: banks, credit unions, consumer finance companies, credit card companies, mortgage brokers and others if licensed and acting within the licence. No registration requirement found in the sections read. | V https://www.flsenate.gov/Laws/Statutes/2025/687.14 |
| New York Banking Law Art. IX | DFS staff letter: the licence applies to those who both solicit and make loans, so brokering alone (soliciting, advertising, negotiating, taking applications) needs no Article IX licence. Letter dated 2006-02-06; current status not re-checked. | V https://www.dfs.ny.gov/legal/interpret/lo060206.htm |
| Mississippi | A Consumer Loan Broker Act requires a licence through NMLS (search excerpt). | S https://dbcf.ms.gov/consumer-finance/ |
| Other states | Not researched. | unverified |

### 4.2 Advance-fee and fee rules

| Rule | Who it reaches | What it bans or requires | Effect on a fee billed only after funding | Basis and URL |
|---|---|---|---|---|
| TSR 310.4(a)(4) | Sellers and telemarketers | Requesting or receiving any fee in advance of obtaining a loan or other extension of credit when the seller "guaranteed or represented a high likelihood of success" | Not triggered by a fee collected after funding; the "high likelihood" statement is the trigger for advance fees | V https://www.ecfr.gov/current/title-16/part-310 |
| TSR 310.6(b)(7) | Calls between a telemarketer and a business | Exempt, except the requirements of 310.3(a)(2) and (4) and retail sales of certain supplies | Business-to-business calls still carry the misrepresentation ban | V same URL |
| CROA, 15 U.S.C. 1679b(b) | Credit repair organizations: services "for the express or implied purpose of improving any consumer's credit record, credit history, or credit rating", or advice about that | No money for any service before it is fully performed; written contract, 3-business-day cancellation, required statement | Applies to credit repair and credit-building work on a consumer's file, not to loan brokerage alone (derived) | V https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapII-A-sec1679a.htm ; https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapII-A-sec1679b.htm ; https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapII-A-sec1679d.htm |
| FL 559.9611(2), 559.9614(1) | Commercial-financing brokers | "Advance fee" = consideration "assessed or collected by a broker before the closing". A broker may not assess, collect or solicit one. Actual third-party services (credit check, appraisal) may be paid by check or money order to an independent party. | A fee invoiced after closing is outside "collected". The word "assess" leaves open whether a pre-closing contract assesses it (derived) | V https://www.flsenate.gov/Laws/Statutes/2025/559.9611 ; https://www.flsenate.gov/Laws/Statutes/2025/559.9614 |
| GA 10-1-393.18(a)(2),(f)(1); KS SB 345 s.1(b)(4), s.4(a) | Commercial-financing brokers | Same wording as Florida | Same open question | V https://www.legis.ga.gov/api/legislation/document/20232024/215610 ; https://www.kslegislature.gov/li_2024/b2023_24/measures/documents/sb345_enrolled.pdf |
| FL 687.141, 687.143, 687.146, 687.147 | Loan brokers (loan, credit card, line of credit) | No advance fee from a borrower; no false representations. Fines up to $5,000 per violation; third-degree felony; borrower can recover at least what was paid plus attorney fees and punitive damages | Same open question; the penalties are severe | V https://www.flsenate.gov/Laws/Statutes/2025/687.141 ; https://www.flsenate.gov/Laws/Statutes/2025/687.143 ; https://www.flsenate.gov/Laws/Statutes/2025/687.146 ; https://www.flsenate.gov/Laws/Statutes/2025/687.147 |
| CA Civ. Code 1789.13(a),(d) | Credit services organizations | No money before full performance; no fee for referring a consumer to a credit grantor if the credit is on substantially the same terms available to the public or without the organization's help | Fee after performance is allowed, but (d) bars charging for referrals on public terms | V/3P https://california.public.law/codes/ca_civ_code_section_1789.13 |
| TX Fin. Code 393.302 | Credit services organizations | May take money before completing services only if bonded (excerpt: $10,000 per location) | n/a | S https://www.sos.texas.gov/statdoc/faqs2800.shtml |
| 13 CFR 103.4(e), 103.5; Form 159 | SBA agents | Reasonable-fee test; compensation agreement; no contingency fees on Form 159 | A fee paid only on approval conflicts with the Form 159 statement (derived) | V https://www.ecfr.gov/current/title-13/part-103 |
| NY 600.21(f); VA 6.2-2231(9); TX 398.051(a)(11); CT s.3(10) | Providers (and brokers where the broker is a provider) | Disclose how and by whom a broker is paid, or whether and how much the provider pays a broker | Lender commission paid to Trifecta shows up in the lender's disclosure to the client | V URLs in section 3.1 |

No advance-fee ban was found in the New York, Utah, Virginia, Connecticut, Missouri or Louisiana texts read. [V] URLs in section 3.1.

## 5. Credit card stacking and "business coaching" enforcement

### 5.1 FTC v. Seek Capital, LLC (C.D. Cal., filed 2024-11-04, No. 2:24-cv-09511-RGK) - the closest match

Conduct alleged in the complaint [V] https://www.ftc.gov/system/files/ftc_gov/pdf/seek_complaint.pdf :

- Ads and emails said "Your Business Loan in 2 Hours", "Instant Loan Pre-Approval", "pre-approved", "free to apply", "no upfront fees", "will not affect your credit score". Telemarketers said the company obtains business loans and lines of credit, has special lender relationships (25% higher approvals), and offers cards "with line of credit capability" and 0% APR for 18 or 24 months.
- The company only applied for credit cards, mostly personal, and did not apply for business loans or lines of credit. Telemarketers were trained not to say so.
- Fee: 10% of the total approved card limits plus additional fees. A former employee said applications targeted 125% of the requested amount, which raises the 10% fee.
- Early termination fee of $495 within 48 hours of signing or $995 after, mentioned in small print and not on calls. Telemarketers told people it was "too late to cancel" before any application was submitted.
- Clients never saw or approved the card applications. Income was inflated and false statements were made on applications to raise limits.
- People told they needed a co-signer had cards applied for in the co-signer's name without knowledge, sometimes listing the co-signer as a business owner.
- Clients who could not pay were told to charge the fee to a card the company had obtained, and were threatened with collections.
- Credit scores fell by about 160-200 points for some. At least one issuer sent a cease-and-desist letter and several issuers deny applications they identify as Seek's.
- Fake five-star reviews by employees, pressure to post reviews before service, and a contract clause barring negative reviews for three years.
- The contract used DocuSign during the call, with 22 initial boxes and a prefilled "Verification and Compliance Questionnaire".
- Counts: FTC Act deception (financing services, fee and billing), unfairness (fees without express informed consent), fake reviews, TSR 310.3(a)(2)(iii) misrepresentation, Consumer Review Fairness Act. Alleged consumer loss: more than $37 million, over 5,000 consumers.

Outcome:

- Preliminary injunction ruling 2025-02-20 (FTC: likely to succeed on all claims; barred from contacting consumers whose information was obtained before that date). [V-x] https://www.ftc.gov/news-events/news/press-releases/2025/03/ftc-secures-initial-win-small-business-finance-scheme-case-against-seek-capital
- Summary judgment 2025-09-16: granted for the FTC on misrepresentations about relationships with lenders, line-of-credit capabilities, financing terms, "no fees until funding" and credit-score impact (FTC Act and TSR); on billing practices for early termination fees and charging for certain services not provided; on the review-clause violation; on common enterprise; and on the CEO's individual liability. Other grounds denied. [V] https://www.ftc.gov/system/files/ftc_gov/pdf/SeekCapital-SummaryJudgmentRuling.pdf
- Final order: monetary judgment of $48,280,328 (suspended in part for inability to pay) and a permanent ban on marketing credit, loans or other business financing, debt relief or credit repair, plus bans on the misrepresentations above, billing without documented express informed consent, and restricting reviews. The extraction dates the order 2025-10-01; the release is filed under November 2025. [V-x] https://www.ftc.gov/news-events/news/press-releases/2025/11/seek-capital-ceo-are-permanently-banned-providing-business-financing-other-services-settle-ftc
- The complaint announcement of 2024-11 is in the search index but the page was not read. [S] https://www.ftc.gov/news-events/news/press-releases/2024/11/ftc-takes-action-against-bogus-business-finance-scheme-seek-capital-costing-small-business-owners

### 5.2 FTC v. Seed Consulting, LLC (D. Nev., settled 2021-01)

- Seed Consulting (d/b/a Seed Capital, Foundation Funding), Credit Navigator LLC and two individuals charged $3,000 to $4,000 to apply for multiple credit cards with combined limits over $50,000, to pay for training programs sold by other companies. They inflated applicants' annual incomes by about $100,000 on applications and misrepresented earnings. Charges: FTC Act, TSR, Credit Repair Organizations Act, Consumer Review Fairness Act. Terms: permanent ban on obtaining credit cards for consumers for a fee, ban on misrepresenting financial status to financial institutions, $2.1 million judgment. [V-x] https://www.ftc.gov/news-events/news/press-releases/2021/01/ftc-acts-stop-nevada-companies-charging-consumers-thousands-open-credit-cards-pay-training-schemes
- Refunds: over $2 million to 8,843 consumers (2021-09). [V-x] https://ftc.gov/news-events/news/press-releases/2021/09/ftc-returns-2m-consumers-who-paid-high-upfront-fees-get-funding-expensive-ineffective-training
- FTC consumer alert: "Income information on credit applications must be truthful." [V-x] https://consumer.ftc.gov/consumer-alerts/2021/01/training-program-trap-deceptive-financing

### 5.3 Business coaching cases

- Vision Solution Marketing LLC et al. (D. Utah, 2018): up to $13,995 charged, usually on consumers' credit cards, for a coaching program; deceptive income claims; most buyers earned little and ended up heavily in debt; asset freeze and sales ban by stipulated TRO. [V-x] https://www.ftc.gov/news-events/news/press-releases/2018/05/ftc-action-halts-deceptive-business-coaching-scheme
- FTC consumer alert on coaching scams (2026): warning signs are guaranteed income, "proven system", quick money, pressure, fake testimonials. [V-x] https://consumer.ftc.gov/consumer-alerts/2026/04/how-spot-and-avoid-business-coaching-scams

### 5.4 Credit building: tradelines and business credit reports

- FTC v. Grand Teton Professionals LLC et al. (D. Conn., 2019-06): promised to improve credit by adding consumers as "authorized users" on others' accounts ("tradelines"/"piggybacking"), charged illegal upfront fees, omitted required disclosures, threatened complainants by citing anti-disparagement and anti-chargeback clauses, and processed transfers and remotely created checks without proper authorization. Laws cited: FTC Act, CROA, TSR, Consumer Review Fairness Act, TILA, EFTA. [V-x] https://www.ftc.gov/node/48105
- FTC and Dun & Bradstreet (order finalized 2022): D&B sold CreditBuilder as a way to add payment history and raise scores, but thousands of subscribers could not get any information added; telemarketers falsely said businesses had to buy CreditBuilder to get a background check and credit report; subscriptions auto-renewed at rising prices without clear disclosure. Order terms include disclosing acceptance rates and limits on auto-renewal and upselling, and refunds for purchasers between April 2015 and May 2020. [V-x] https://www.ftc.gov/news-events/news/press-releases/2022/01/response-ftc-charges-dun-bradstreet-clean-small-business-credit-reporting-process-refund-customers
- 2025-09-29: D&B agreed to pay $5.7 million to resolve alleged violations of that order, including employees misrepresenting that fee-based products improve a business's credit score and failing to keep voice recordings of automatically renewed oral offers. [V-x] https://www.ftc.gov/news-events/news/press-releases/2025/09/dun-bradstreet-agrees-pay-57-million-resolve-alleged-violations-ftc-order
- D&B's own page: "There is no cost to request and receive a D-U-N-S Number", and no purchase is required to obtain, use or maintain one; expedited processing is an optional paid service. [V-x] https://www.dnb.com/duns-number/get-a-duns.html
- Nationwide Credit Services (2010) is an older credit-repair case with an up-front fee ban. [V-x] https://www.ftc.gov/node/46950

### 5.5 Merchant cash advance and small-business financing cases (context)

- FTC cases against RCG Advances/Jonathan Braun ($20.3 million judgment, 2024-02) and Yellowstone Capital (more than $9.8 million) on misstated terms and unauthorized debits. [S] https://www.ftc.gov/news-events/news/press-releases/2024/02/court-enters-203-million-judgment-ftc-case-against-merchant-cash-advance-operator-jonathan-braun ; https://www.ftc.gov/legal-library/browse/cases-proceedings/182-3202-yellowstone-capital-llc-ftc-v
- New York Attorney General settlement with Yellowstone Capital (search excerpt: all merchant debt cancelled). [S] https://ag.ny.gov/resources/individuals/credit-debt-lending/yellowstone-settlement

### 5.6 State actions

No state action specifically about credit-card stacking or business-funding coaching was found in the searches run. State activity found is about merchant cash advances (New York Attorney General) and rulemaking (California DFPI). [unverified as to absence] URLs in 5.5 and section 3.2.

### 5.7 Conduct alleged, and what the CRM should avoid enabling (derived)

| Conduct alleged (source section) | What the CRM should not make easy |
|---|---|
| Promising loans or lines of credit and delivering only card applications (5.1) | Marketing templates that call a card program a "loan" or "line of credit"; a deal type "business loan" attached to card-only submissions |
| Applications submitted without the client seeing them (5.1) | Staff or partner submitting an application the client has not viewed and e-signed for that issuer |
| Income or revenue overstated on applications (5.1, 5.2) | Editable income fields after client attestation; any "suggested income" auto-fill |
| Co-signer applications without the co-signer's knowledge (5.1) | Creating a submission under a third person's identity without that person's own authenticated consent |
| Fee as a percentage of approved limits, with limits inflated (5.1) | Fee calculated from approved limits; "request more than needed" prompts |
| "No upfront fees" with undisclosed termination fees; "too late to cancel" before submission (5.1) | Fee line items not shown in the pre-sale disclosure; cancel-block rules before submission |
| Fee charged to a card the company obtained; collection threats (5.1) | Charging a fee to a card created in the same deal; automatic collection referrals |
| "Pre-approved", special lender relationships, specific 0% terms (5.1) | Free-text claims; "pre-approved" status without a lender document |
| Fake or pressured reviews; no-negative-review clauses (5.1, 5.4) | Review requests before service delivery; contract text restricting reviews |
| Training/coaching sold with card-funded payment (5.2, 5.3) | Bundling a coaching or credit-building fee with card applications |
| Paid products said to raise business credit scores; auto-renewals not clearly disclosed (5.4) | Score-improvement claims; renewal terms hidden at checkout |
| Tradeline/authorized-user selling and advance fees (5.4) | A "tradeline" product without a CROA review |

## 6. GLBA Safeguards Rule (16 CFR 314)

Source for this section: the eCFR text of Part 314 as of 2026-10-01. [V] https://www.ecfr.gov/current/title-16/part-314

### 6.1 Does it apply to finance brokers?

- 314.1(b): applies to "financial institutions" under FTC jurisdiction, defined by activities that are financial in nature (Bank Holding Company Act s.4(k), 12 CFR 225.28 and 225.86). Listed entities include mortgage lenders, finance companies, mortgage brokers, credit counselors and financial advisors, tax preparers and "entities acting as finders". [V]
- 314.2(h)(2)(xi): "A mortgage broker is a financial institution because brokering loans is a financial activity." (xiii): a company acting as a finder bringing together buyers and sellers is a financial institution. [V]
- 314.2(g)(2): "financial service includes your evaluation or brokerage of information that you collect in connection with a request or an application from a consumer for a financial product or service." [V]
- The protected data is "customer information": records about a "customer", meaning a consumer with a continuing relationship for financial products used "primarily for personal, family, or household purposes". An individual who applies for credit for such purposes is a consumer even if no credit is extended; 314.2(e)(2)(i)(E) lists arranging or brokering a home mortgage loan or vehicle credit as a continuing relationship. [V]
- Consequence (derived): data on personal loans, 0% personal cards and consolidation loans is covered. Pure business-purpose clients are outside the literal definition, but owners' personal data, personal guarantors and sole proprietors blur the line. The FTC treated small-business owners as consumers in Seek (section 5.1), so one control set for everyone is the practical reading. This is a counsel question.
- The FTC guide does not address business versus consumer data. [V-x] https://www.ftc.gov/business-guidance/resources/ftc-safeguards-rule-what-your-business-needs-know

### 6.2 What it requires (314.3, 314.4)

| Requirement | Text summary | CRM implication (derived) |
|---|---|---|
| Written information security program (314.3(a)) | Appropriate to size, complexity, activities and data sensitivity; in readily accessible written parts | Policy document tied to the CRM; versioned |
| Qualified Individual (314.4(a)) | Designated person; may be an employee, affiliate or service provider; the institution keeps responsibility | Named owner field and sign-off |
| Written risk assessment (314.4(b)) | Criteria, confidentiality/integrity/availability assessment, mitigation; periodic reassessment | Data inventory and risk register |
| Access controls (314.4(c)(1)) | Authenticate and permit only authorized users; limit access to what each user needs; review periodically | Role-based, stage-based and field-level access |
| Data and systems inventory (314.4(c)(2)) | Identify and manage data, personnel, devices, systems | Inventory of where SSN/ID/bank statements live |
| Encryption (314.4(c)(3)) | Encrypt customer information in transit over external networks and at rest, or use approved compensating controls | Encryption at rest and TLS; key management |
| Secure development (314.4(c)(4)) | Practices for in-house apps; testing of external apps | Review of GoHighLevel and add-ons |
| Multi-factor authentication (314.4(c)(5)) | For any individual accessing any information system, unless the Qualified Individual approves equivalent controls in writing | MFA for all users, including partners |
| Disposal (314.4(c)(6)) | Dispose of customer information no later than two years after last use in connection with a product or service, unless needed for business operations or other legitimate purpose, required by law, or targeted disposal is infeasible; review retention periodically | Retention timers per document type |
| Change management (314.4(c)(7)) | Procedures | Change log |
| Monitoring and logging (314.4(c)(8)) | Monitor and log authorized users' activity; detect unauthorized access or tampering | Audit log of views, downloads, exports |
| Testing (314.4(d)) | Continuous monitoring, or annual penetration test plus vulnerability assessments at least every six months | Scheduled tests |
| Training and staffing (314.4(e)) | Security awareness training; qualified security personnel; updates | Training records |
| Service providers (314.4(f)) | Select capable providers, require safeguards by contract, assess periodically | Contract and review for GoHighLevel, SMS, e-sign, storage vendors, and for Ashley if she handles data |
| Adjust program (314.4(g)) | Update after testing, changes, assessments | Review cadence |
| Incident response plan (314.4(h)) | Written plan with goals, processes, roles, communications, remediation, documentation, post-incident revision | Incident workflow |
| Board report (314.4(i)) | Qualified Individual reports in writing at least annually to the board or a senior officer | Annual report |
| FTC notice (314.4(j), effective 2024-05-13) | Notify the FTC as soon as possible and no later than 30 days after discovery of a "notification event" involving information of at least 500 consumers; electronic form; law-enforcement delay allowed | Breach register with consumer counts |

"Notification event" = acquisition of unencrypted customer information without authorization; information counts as unencrypted if the key was accessed by an unauthorized person; unauthorized access is presumed to be acquisition unless there is reliable evidence otherwise (314.2(m)). [V] https://www.ecfr.gov/current/title-16/part-314

### 6.3 Exceptions and related rules

- Exception (314.6): institutions holding customer information on fewer than 5,000 consumers are exempt from 314.4(b)(1) (written risk assessment), (d)(2) (penetration/vulnerability testing), (h) (incident response plan) and (i) (board report). Everything else, including encryption, MFA, access control, disposal, logging, training, service-provider oversight and FTC notice, still applies. [V] https://www.ecfr.gov/current/title-16/part-314
- Privacy Rule (Regulation P, 12 CFR 1016): applies only to individuals who obtain financial products "primarily for personal, family, or household purposes", not to business-purpose customers. Redisclosure and reuse limits for information received under the processing/servicing exceptions are in 1016.11. [V] https://www.ecfr.gov/current/title-12/part-1016
- The Disposal Rule's example list includes folding disposal into a Safeguards program (682.3(b)(5)). [V] https://www.ecfr.gov/current/title-16/part-682

## 7. FCRA permissible purpose and consent capture

### 7.1 Rules and staff interpretations

| Point | What the source says | Basis and URL |
|---|---|---|
| Permissible purposes | A consumer reporting agency may furnish a report only in listed circumstances, including "in accordance with the written instructions of the consumer" (604(a)(2)) and to a person who intends to use the information "in connection with a credit transaction involving the consumer" (604(a)(3)(A)). | V https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapIII-sec1681b.htm |
| Who holds 604(a)(3)(A) | FTC staff speak of a "creditor" having a permissible purpose when a consumer applies for credit. A broker is not the creditor (derived), so the broker's route is the consumer's written instruction. | V https://www.ftc.gov/sites/default/files/documents/reports/40-years-experience-fair-credit-reporting-act-ftc-staff-report-summary-interpretations/110720fcrareport.pdf |
| Business credit | A report by a CRA on an individual is a "consumer report" even when used for commercial purposes. An application for business credit gives rise to a permissible purpose "except for a report on an individual who will be personally liable for the debt." | V same FTC staff report |
| Business reports | Information collected by a commercial reporting service solely for business transactions is not a consumer report; the personal credit of a consumer supplied to a business credit grantor is. | V same FTC staff report |
| Written instruction | Must clearly authorize the report, for example "I authorize you to procure a consumer report on me"; a form line saying credit reports "may be obtained" is a notification, not an authorization. Electronic signatures can qualify under E-SIGN; the authorization must be retainable and retrievable. | V same FTC staff report |
| Spouses and others | A creditor has no permissible purpose to obtain a report on a non-applicant spouse unless listed conditions apply. | V same FTC staff report |
| Passing reports on | The staff report warns that a lender sharing an applicant's report with third parties "for the purpose of providing consumer reports" may become a consumer reporting agency. Whether a broker forwarding a client's report to lenders is a reseller or CRA is a counsel question. | V same FTC staff report |
| Penalties | Knowing and willful false pretenses: fine and up to 2 years in prison (1681q). Willful noncompliance: actual or $100-$1,000 damages, punitive damages and fees; $1,000 or actual for a natural person who obtains a report under false pretenses or knowingly without a permissible purpose (1681n). | V https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapIII-sec1681q.htm ; https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap41-subchapIII-sec1681n.htm |
| Credit-score effects | The court in Seek found misrepresentations about credit-score impact. Telling clients a "soft pull" will not matter while submitting card applications drew an FTC count. | V https://www.ftc.gov/system/files/ftc_gov/pdf/SeekCapital-SummaryJudgmentRuling.pdf ; https://www.ftc.gov/system/files/ftc_gov/pdf/seek_complaint.pdf |

### 7.2 Consent capture (derived from the sources above)

A consent record for a report pull should hold: the exact authorization text and version, the named person, the lender or purpose, soft or hard pull, bureau, date, time, device and IP, signature or checkbox action, and a retrievable copy. It should be separate from marketing consent (7.1 shows the FCRA wording; section 9 shows the TCPA "not a condition of purchase" wording).

## 8. Handling sensitive documents (SSNs, bank statements, tax returns, IDs)

### 8.1 Disposal and retention

| Rule | What it requires | Basis and URL |
|---|---|---|
| FTC Disposal Rule, 16 CFR 682.3 | Anyone holding consumer information (a consumer report or information derived from one) for a business purpose must dispose of it with reasonable measures against unauthorized access: burn, pulverize or shred paper; destroy or erase electronic media; or hire a vetted disposal company. It does not set a retention period or require keeping records (682.4). | V https://www.ecfr.gov/current/title-16/part-682 |
| Safeguards 314.4(c)(6) | Dispose of customer information no later than two years after last use, with exceptions (section 6.2) | V https://www.ecfr.gov/current/title-16/part-314 |
| California Civ. Code 1798.81 | Businesses must take reasonable steps to dispose of customer records containing personal information by shredding, erasing or making it unreadable | V/3P https://california.public.law/codes/ca_civ_code_section_1798.81 |
| California 10 CCR 952(d); New York 600.21(a)(2),(d) | Providers keep each disclosure, and financers keep evidence of broker transmission, at least four years | V/3P https://www.law.cornell.edu/regulations/california/10-CCR-952 ; V https://www.dfs.ny.gov/industry_guidance/regulations/final_financial_services/rf_finservices_23nycrr600_text |
| Texas 7 TAC 86.311 | Four years or two years after final entry (later); applications and adverse-action notices one year; ads one year; breach notices four years | V https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf |
| TSR 310.5 | Five years for scripts, promotional material and telemarketing call records; the call record includes whether the call went to an individual or a business | V https://www.ecfr.gov/current/title-16/part-310 |
| Regulation B 1002.12 | Creditors keep applications 25 months (12 months for business credit) | V https://www.ecfr.gov/current/title-12/section-1002.12 |
| California Credit Services Act 1789.14 | Keep the pre-contract statement four years | V/3P https://california.public.law/codes/ca_civ_code_section_1789.14 |

Reading across (derived): the rules set minimum keep periods for disclosures, agreements, call records and consent proof, and a maximum-ish two-year disposal norm for customer information. The CRM needs a retention schedule by record class so that the identity-and-financial-document vault clears earlier than the deal and disclosure records.

### 8.2 State breach-notification and security laws

| Item | What the source says | Basis and URL |
|---|---|---|
| All states | All 50 states, DC, Guam, Puerto Rico and the Virgin Islands have laws requiring private businesses to notify individuals of breaches of personally identifiable information. | V https://www.ncsl.org/technology-and-communication/security-breach-notification-laws |
| Florida 501.171 | "Covered entity" includes any commercial entity holding personal information. Must take reasonable measures to protect data. Notice to the Department of Legal Affairs for breaches affecting 500 or more Floridians within 30 days (extension of 15 days for good cause); notice to individuals within 30 days of determining a breach. Personal information includes SSN, government ID numbers and financial account numbers in combination with a name. | V https://www.flsenate.gov/Laws/Statutes/2025/501.171 |
| California | Reasonable security duty for businesses owning, licensing or maintaining Californians' personal information; contracts with third parties must require the same (1798.81.5). SSN limits, including no requirement to send an SSN over the internet unless the connection is secure or the SSN is encrypted (1798.85). SB 446 (effective 2026-01-01): notify residents within 30 calendar days of discovery; attorney general sample copy within 15 days after notifying residents when more than 500 are affected. | V/3P https://california.public.law/codes/ca_civ_code_section_1798.81.5 ; V/3P https://california.public.law/codes/ca_civ_code_section_1798.85 ; S https://www.dataprotectionreport.com/2025/11/california-tightens-data-breach-notification-timelines-imposes-30-day-notice-requirement/ |
| New York | SHIELD Act: reasonable administrative, technical and physical safeguards, with a scaled standard for small businesses; compliant GLBA-regulated entities are deemed compliant (GBL 899-bb). Dec 2024 amendment: notice within 30 days and added DFS to the regulators notified. | V https://ag.ny.gov/resources/organizations/data-breach-reporting/shield-act ; S https://www.insideprivacy.com/cybersecurity-2/new-york-adopts-amendment-to-the-state-data-breach-notification-law/ |
| Massachusetts | 201 CMR 17.00 requires a written information security program for anyone holding Massachusetts residents' personal information, encryption of transmitted records over public networks and of data on laptops and portable devices. | S https://www.mass.gov/doc/201-cmr-17-standards-for-the-protection-of-personal-information-of-residents-of-the-commonwealth/download |
| Texas | Registrants under the new sales-based financing rules must have security policies and report breaches of 250+ Texans to the OCCC within 30 days. | V https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf |

### 8.3 Good practice for a separate encrypted vault

- The FTC's business guide lists five principles: take stock, scale down, lock it, pitch it, plan ahead. It says to encrypt sensitive information in transit and at rest, give each employee only the access their job needs, avoid using SSNs unnecessarily, shred paper records, consider extra firewalls for the machines holding sensitive data, and keep a response plan. [V-x] https://www.ftc.gov/business-guidance/resources/protecting-personal-information-guide-business
- A vault is a design choice that serves 314.4(c)(1) (access), (c)(3) (encryption), (c)(6) (disposal), (c)(8) (logging) and (f) (service providers). No source reads "you must use a separate vault". [derived] https://www.ecfr.gov/current/title-16/part-314
- The product brief keeps IDs, bank statements and SSNs in GoHighLevel and plans no custom store. If that stays, GoHighLevel is a service provider under 314.4(f), and the CRM should hold only document metadata and pointers. I did not verify GoHighLevel's MFA, encryption, logging or retention controls. [V brief; unverified for GoHighLevel] `C:/Users/Renan/Desktop/Funding/docs/PRODUCT-BRIEF.md`
- Tax returns: no IRS rule was read. Ask counsel (section 12).

## 9. TCPA and A2P for funding texts

### 9.1 Federal TCPA

| Point | What the source says | Basis and URL |
|---|---|---|
| Consent for marketing texts | A telephone call or message that introduces an advertisement or constitutes telemarketing, using an autodialer or prerecorded voice, needs prior express written consent. | V https://www.ecfr.gov/current/title-47/section-64.1200 |
| What the consent must say | A signed written agreement authorizing the seller to deliver advertisements or telemarketing messages by autodialer or prerecorded voice to the stated number, with a clear and conspicuous disclosure that signing authorizes this and is not required as a condition of purchasing any goods or services; electronic signatures count if valid under law. | V same URL, 64.1200(f)(9) |
| Telemarketing defined | Initiating a call or message to encourage the purchase of, or investment in, property, goods or services. | V same URL, 64.1200(f)(13) |
| Revocation | A called party may revoke by any reasonable method. Replies "stop", "quit", "end", "revoke", "opt out", "cancel" or "unsubscribe", or use of a designated opt-out site or number, are reasonable per se. Honor within a reasonable time not exceeding 10 business days; the sender may not designate an exclusive method; one confirmation text, sent within five minutes, is allowed. | V same URL, 64.1200(a)(10)-(12) |
| "Revoke all" | The extension of the rule that a revocation in response to one kind of message must apply to all future robocalls and robotexts from the caller on unrelated matters is waived until 2027-01-31 (order DA 26-12, 2026-01-06). | V https://docs.fcc.gov/public/attachments/DA-26-12A1.pdf |
| Quiet hours and DNC | No telephone solicitation to a residential subscriber before 8 a.m. or after 9 p.m. local time, or to a residential subscriber on the national do-not-call registry; safe-harbor needs written procedures, training, an internal list and a registry copy no more than 31 days old. | V https://www.ecfr.gov/current/title-47/section-64.1200 (c) |
| One-to-one consent rule | Vacated by the Eleventh Circuit on 2025-01-24 (Insurance Marketing Coalition v. FCC), so shared lead-generator consents are not barred by that rule. | S https://www.mofo.com/resources/insights/250130-eleventh-circuit-vacates-fcc-s-tcpa-one-to-one-consent-rule |
| TSR records | Five-year records of scripts and each telemarketing call, including whether the call went to an individual or a business. | V https://www.ecfr.gov/current/title-16/part-310 |

### 9.2 State texting laws

| State | What the source says | Basis and URL |
|---|---|---|
| Florida Telephone Solicitation Act, 501.059 | "Telephonic sales call" includes a text message soliciting a sale of consumer goods or services or "an extension of credit for consumer goods or services". Prior express written consent is defined (signature, clear authorization, number, disclosure that signing is not a condition of purchase); a checked box counts as a signature. A solicitor may not text anyone who said they do not want texts from it. Damages: actual or $500 whichever is greater, up to three times if willful or knowing. For text claims the called party must first reply STOP; the solicitor has 15 days to stop. | V https://www.flsenate.gov/Laws/Statutes/2025/501.059 |
| Texas SB 140 (effective 2025-09-01) | Extends the telephone-solicitation law to text messages; private right of action under the DTPA; registration as a "telephone solicitor" with a $10,000 security deposit may apply, though consent-based programs may fall outside it. | S https://www.morganlewis.com/pubs/2025/09/texas-telephone-solicitation-law-now-covers-text-messages |
| Other states | Not researched. | unverified |

### 9.3 Carrier and 10DLC restrictions on loan and credit content

| Point | What the source says | Basis and URL |
|---|---|---|
| CTIA principles (May 2023) | Senders should get consent to receive messages generally, express written consent for marketing, let consumers revoke, and should not use rented, sold or shared opt-in lists. Messages sorted as conversational, informational or promotional. | V https://api.ctia.org/wp-content/uploads/2023/05/230523-CTIA-Messaging-Principles-and-Best-Practices-FINAL.pdf |
| CTIA Short Code Monitoring Handbook v1.9 | Searched the full text for loan, finance, debt and high-risk financial terms: none found. It covers SHAFT-type and illegal content. The loan restrictions below come from carrier and platform policies, not from this handbook. | V https://api.ctia.org/wp-content/uploads/2024/01/CTIA-Short-Code-Monitoring-Handbook-v1.9-FINAL.pdf |
| Twilio US SMS guidelines | The use-case restrictions list includes "Loan Advertisements - Third Party Lenders", "Lead Generation", "High Risk Financial" (Payday Loans, Short Term-High Interest Loans, Third Party Mortgage Loan, Student Loans, Third Party Auto Loans), "Debt Forgiveness or Debt Collection", "Debt Consolidation", "Debt Reduction", "Credit Repair", and "Get rich quick" schemes. The page's separate "Toll Free" section lists "High-Risk Financial Services" (Payday Loans, Short Term-High Interest Loans, Auto Loans, Mortgage Loans, Student Loans, Debt Collection), "3rd Party Debt Collection or Consolidation", "Debt Reduction", "Credit Repair Programs" and "Lead Generation". | V https://www.twilio.com/en-us/guidelines/us/sms |
| Twilio error 30949 | A 10DLC campaign is rejected for "debt reduction or consolidation content", including promoting debt consolidation loans or programs, debt settlement, or collecting information to connect people with debt reduction or consolidation providers; "not eligible for resubmission". Existing creditors talking to their own customers about accounts may fit another use case. | V https://www.twilio.com/docs/api/errors/30949 |
| The Campaign Registry guide (April 2026) | Campaign registration has a field for whether the campaign includes content related to "direct lending or other loan arrangements". | V https://www.campaignregistry.com/wp-content/uploads/CSP-User-Guide_Apr_2026-v2_comp.pdf |
| T-Mobile and AT&T | Search excerpts: T-Mobile prohibits payday loans, non-direct lenders, debt collection, debt forgiveness (including consolidation and credit repair) and lead generation that shares information with third parties, with pass-through fines; AT&T prohibits loan advertisements except from direct lenders for secured loans, and affiliate lead or commission generation. The carrier documents were not read. | S https://support.referrizer.com/article/t-mobiles-a2p-messaging-guidelines ; S https://www.tatango.com/wp-content/uploads/2020/05/ATT-Code-of-Conduct-Shared-Short-Codes.pdf ; S https://one-to-one-sellers.insidearm.com/news/00047056-least-one-carrier-now-expressly-prohibits |
| Toll-free 844 | The Twilio page applies a restriction list to toll-free senders as well (row above). Whether GoHighLevel's toll-free verification applies the same list was not verified. | V (Twilio) https://www.twilio.com/en-us/guidelines/us/sms ; unverified (GoHighLevel) |

Reading across (derived): Trifecta is a broker, not a direct lender, and one product is a "consolidation loan". On these lists a promotional loan or consolidation text is a high-rejection category, and even status texts may be treated as lender content. Email and calls with consent are the channels not covered by these carrier lists. Confirm any SMS use case in writing with the SMS provider before building automations on it.

## 10. UDAAP and fee-disclosure risks for broker fees charged after funding

| Source | What it says | Basis and URL |
|---|---|---|
| Dodd-Frank 12 U.S.C. 5531, 5536 | The Bureau can act against unfair, deceptive or abusive acts "in connection with any transaction with a consumer for a consumer financial product or service". | V https://www.govinfo.gov/content/pkg/USCODE-2023-title12/html/USCODE-2023-title12-chap53-subchapV-partC-sec5531.htm |
| Scope of "consumer financial product or service" | Includes "extending credit and servicing loans, including acquiring, purchasing, selling, brokering, or other extensions of credit", with an exclusion for solely extending commercial credit to a person who originates consumer credit. So brokering personal and consolidation loans is covered; business-only brokering is not (derived). | V/3P https://www.law.cornell.edu/uscode/text/12/5481 |
| FTC Act s.5 | Applies to business financing: Seek counts for deceptive fee and billing practices and unfair billing without express informed consent. | V https://www.ftc.gov/system/files/ftc_gov/pdf/seek_complaint.pdf |
| California CCFPL rule 1061 | Unlawful for a covered provider to commit unfair, deceptive or abusive acts in commercial financing to small businesses; defines each term; "abusive" includes taking unreasonable advantage of lack of understanding of costs or of reasonable reliance on the provider to act in the client's interest. | V/3P https://www.law.cornell.edu/regulations/california/10-CCR-1061 |
| Texas Fin. Code 398.005(c); 7 TAC 86.312 | The Finance Commission must adopt rules identifying unfair, deceptive or abusive acts for sales-based financing providers and brokers; the adopted list includes undisclosed fees and misdescribing contracted services. | V https://capitol.texas.gov/tlodocs/89R/billtext/html/HB00700F.HTM ; https://occc.texas.gov/wp-content/uploads/2026/06/csbf-rules-adoption-fc-070926.pdf |
| Broker-pay disclosure | NY, VA, TX and CT put a "how and by whom is the broker paid" statement in the provider's disclosure. A lender commission to Trifecta on top of a client fee will appear to the client in those states. | V URLs in section 3.1 |
| TSR 310.3(a)(1) | Before a customer consents to pay, disclose the total cost, material restrictions and refund policy, for covered calls. For consumer credit subject to TILA, TILA disclosure satisfies the total-cost item. | V https://www.ecfr.gov/current/title-16/part-310 |
| FTC Unfair or Deceptive Fees Rule (16 CFR 464) | Limited to live-event tickets and short-term lodging. Not applicable to loan brokerage. | V https://www.ecfr.gov/current/title-16/part-464 |
| Reviews rule (16 CFR 465) | Fake reviews, buying reviews of a set sentiment, insider reviews without disclosure and review suppression are unfair or deceptive. | V https://www.ecfr.gov/current/title-16/part-465 |
| Seek fee facts | 10% of approved limits plus fees; limits inflated to raise fees; undisclosed early termination fees; fees on services not performed; summary judgment on early-termination and unperformed-service billing. | V https://www.ftc.gov/system/files/ftc_gov/pdf/SeekCapital-SummaryJudgmentRuling.pdf |

Risk list for a post-funding fee (derived from the rows above):

1. A "nothing upfront" claim must stay true for every fee: termination, cancellation, program and invoice fees included.
2. Fee base: Seek used approved limits; the brief uses the funded amount. The CRM should compute from the amount actually disbursed and accepted.
3. Fees on declined, withdrawn or never-submitted deals need an explicit rule (Seek charged people who cancelled before any application).
4. Paying the fee with a card obtained in the same deal needs separate informed consent.
5. Dual compensation (client fee plus lender commission) needs a disclosure in the engagement terms and a match with the lender's disclosure where the state requires it.
6. SBA deals have their own compensation rules (section 3.5).
7. Collections threats were pleaded as unfair conduct. Human review before any escalation.
8. Whether broker fees on consumer credit are "finance charges" under Regulation Z or covered by state caps is unresolved here. [unverified]

## 11. What the CRM must enforce or support

Each item is a design recommendation derived from the sources above (the section in brackets). The CRM should enforce what a rule requires and support what a rule leaves to counsel.

### 11.1 Gates (hard blocks in the workflow)

| # | Gate | Rule behind it |
|---|---|---|
| G1 | State gate: record the state where the business is principally directed or managed (and the individual's state for personal loans) before any quote. Unknown state blocks "present offer". | CA 954 draft, VA principal place of business, state regimes [3] |
| G2 | Purpose gate: signed statement of intended use (business or personal) at intake. Personal-purpose deals go to the consumer track; business-purpose deals cannot carry personal-use funds. | FL, GA, KS, MO, UT purpose statements; TX 86.312(b)(14); Safeguards consumer definition [3, 6] |
| G3 | Registration gate: a product-by-state matrix. Block "submit" or "present offer" for MCA/sales-based products where no active registration exists (CT, VA, TX), for any commercial broker deal in MO without registration and bond, and for personal-loan brokering where a licence or registration flag is open (CA, TX, others). | [3, 4] |
| G4 | Disclosure gate: before a specific offer reaches the client, attach the lender's state disclosure (CA, NY) or select a reason code for no disclosure (bank financer, over threshold, five-or-fewer exemption). Send it unaltered, record time and method, give a copy to the lender. | CA 952, NY 600.21 [3] |
| G5 | Threshold gate: capture the lender's basis amount (approved credit limit, advance limit or amount financed), not the client's request, and compare with state thresholds. | CA 921 [3.2] |
| G6 | Fee gate: no fee line or invoice before status "Funded" with funding evidence; fee terms shown and accepted before application submission; fee base is the disbursed/accepted amount; no fee on deals never submitted; no charging a card obtained in the deal without separate consent; all fee types shown in the pre-sale disclosure; SBA deals on a separate track pending counsel. | FL/GA/KS, TSR, Seek, Form 159 [4, 5, 10] |
| G7 | Application authorization gate: no submission to a lender or issuer unless the client has viewed and e-signed that application, named the issuer and product, and seen whether the pull is soft or hard. Income and revenue fields lock after attestation; any change needs a new attestation. A co-signer or other person needs that person's own authenticated consent. | Seek [5.1] |
| G8 | Credit-pull gate: a stored written authorization that names the person and purpose; a permissible-purpose code on each pull; pulls limited to applicants and people personally liable (or with written instruction); a log of who viewed a report. | FCRA [7] |
| G9 | Claim gate: outbound templates, ads and scripts come from an approved library with version history. Block "pre-approved" without a lender document, "no upfront fees" unless the fee policy matches, "0% for N months" unless from the issuer offer, "loan"/"line of credit" for card products, "guaranteed", "improve your score" for a paid builder, and any SBA or government affiliation. Keep ads one year (TX) and scripts five years (TSR). | Seek, D&B, TX 86.311, 16 CFR 461 [3.5, 5, 8] |
| G10 | Cancellation gate: show whether an application was submitted. Before submission, a cancellation costs nothing and the CRM never prints "too late to cancel". | Seek [5.1] |
| G11 | Credit-building gate: any service on a consumer's personal credit file routes to a CROA package (written contract, required statement, 3-business-day cancel, no payment before full performance). Business-only services get a claims review. D-U-N-S offered as free. | CROA, Grand Teton, D&B [4.2, 5.4] |
| G12 | Review gate: no review request before service is delivered; no incentive tied to sentiment; no contract text restricting reviews; insiders disclose. | 16 CFR 465, CRFA [5.1, 10] |
| G13 | Contact gate: see 11.3. |  |
| G14 | Classification gate: SSN, ID images, bank statements, tax returns and credit reports go only to the vault (11.2). Detect and block them in notes, chat, email and SMS. | Safeguards, FTC guide [6, 8] |

### 11.2 The vault

| # | Control | Rule behind it |
|---|---|---|
| V1 | Separate store with its own keys and its own access policy for SSN/ITIN, ID images, bank statements, tax returns, credit reports and signed originals. The main CRM stores only a pointer and metadata (type, date, source, retention date, who may open). | 314.4(c)(1),(2),(3) |
| V2 | Encryption at rest and in transit; key management and rotation. | 314.4(c)(3); CA 1798.85; MA 201 CMR 17 |
| V3 | MFA for every user, with step-up authentication and a reason code to open an SSN or ID. | 314.4(c)(5) |
| V4 | Stage- and role-based visibility; masked display by default (last four digits). | 314.4(c)(1) |
| V5 | Audit log of every view, download, print, export and failed access; tamper-evident; alerts for bulk access. | 314.4(c)(8) |
| V6 | Retention timers per document class with a legal-hold flag. Default disposal for identity and financial documents no later than two years after last use unless a stated exception applies; deal, disclosure, consent and call records follow their longer minimums (section 8.1). Certificate of deletion; deletion propagates to backups. | 314.4(c)(6); Disposal Rule; CA/NY/TX/TSR minimums |
| V7 | No sensitive data in free text, chat, email, SMS, URLs, logs or analytics; upload scanning and redaction. | 314.4(c); FTC guide |
| V8 | Service-provider register with contract, security terms and annual review for every vendor and partner touching the vault. | 314.4(f); CA 1798.81.5(c) |
| V9 | Incident register with notification clocks by state and counts of consumers per state: FTC 30 days at 500+ consumers; FL 30 days; CA 30 days; NY 30 days plus DFS; TX registrants 30 days to the OCCC at 250+. Written incident-response plan; annual security report; tests per 314.4(d). | 314.4(h),(i),(j),(d); state laws [6, 8.2] |
| V10 | Export and offboarding: exports watermarked and logged; user deprovisioning on role change. | 314.4(c)(1),(8) |

### 11.3 Consent and contact ledger

| # | Control | Rule behind it |
|---|---|---|
| C1 | One record per person, number, channel and purpose, with brand: marketing text, informational text, calls, email, report-pull authorization, privacy-notice acknowledgment, e-sign consent, data sharing with lenders and partner, application authorization, fee agreement. | TCPA, FCRA, Reg P [7, 9] |
| C2 | For each text consent: exact wording and version, unchecked box, timestamp, IP and device, name, number, form URL, seller identity, "not a condition of purchase" line, signature or checkbox proof. | 64.1200(f)(9); FL 501.059 |
| C3 | Consent belongs to the seller named. No reuse by Trifecta Credit Solutions for funding marketing, by Ashley, or by lenders without their own consent. | CTIA 5.1.4; TCPA seller language |
| C4 | Revocation by any reasonable method and the per-se words, applied across the channel within 10 business days (target immediately); one confirmation text only; a design ready for the cross-purpose "revoke all" rule on 2027-01-31. | 64.1200(a)(10)-(12); DA 26-12 |
| C5 | Send-time checks (fail closed): active consent for this channel and purpose; no STOP or do-not-contact; inside 8 a.m. to 9 p.m. recipient local time at minimum; do-not-call registry copy under 31 days old and internal list; frequency cap. | 64.1200(c); [cross-cutting/compliance-and-hosting.md] |
| C6 | Content class on every template (informational vs promotional vs loan/debt/lead-gen). Loan, consolidation and lead-generation content never queues to SMS unless the SMS provider has approved that use case in writing. | Twilio 30949 and guidelines |
| C7 | Call and text records kept five years including business calls. | TSR 310.5 |
| C8 | Privacy-notice and e-sign consent for personal-loan clients; separate unticked boxes. | Reg P; E-SIGN [7, 9] |

### 11.4 Disclosure and registration tracking per state

| # | Support | Rule behind it |
|---|---|---|
| D1 | A versioned state-rule table (who discloses, products, thresholds, signature, retention, broker duties, registration, penalties, source URL, "last verified" date), editable by counsel. Start from section 3.1. | [3] |
| D2 | A disclosure record per deal and lender: financer type, reason code if none, document hash, received and sent times, method, recipient, e-sign status, broker-compensation statement present, lender commission captured, retention-until date (four years minimum). | CA 952, NY 600.21, TX 86.311 |
| D3 | A registration registry: entity, state, type, NMLS or ID, status, renewal date, bond amount and expiry, with alerts and gate G3 reading it. Dates in the sources: TX registration by 2026-12-31 and NMLS renewals Nov 1 to Dec 31; VA and CT renewals Sept 15; MO renewals Jan 31; UT Dec 31; CA CCFPL annual report March 15. | TX OCCC page; VA 6.2-2230; CT s.10; MO 427.300; UT FAQ; CA 1062 [3] |
| D4 | Transaction-file view for brokers (Texas format): disclosures given, broker agreement, applications, adverse-action notices, ads, third-party agreements. | TX 86.311 |
| D5 | Data for the California annual report if Trifecta turns out to be a covered provider: counts and amounts by type, amount buckets and disclosed APRs. | CA 1062 |
| D6 | Complaints log with the OCCC notice text where Texas applies. | TX 86.310(d) |

### 11.5 Access limits for partners such as Ashley

| # | Limit | Rule behind it |
|---|---|---|
| A1 | Assigned-deals only, from the "Ready for Ashley" stage; no access to the Trifecta Credit Solutions client list. | Brief risk note; 314.4(c)(1) |
| A2 | Vault documents open only for the deal and need; expiring links; no bulk download or export; downloads logged; SSN and full ID masked unless a submission requires them, with step-up and reason. | 314.4(c)(1),(8) |
| A3 | MFA, unique login, no shared account, session timeout. | 314.4(c)(5) |
| A4 | Written agreement covering security duties, confidentiality, no reuse of client data for her own marketing, return or deletion on termination, breach reporting to Trifecta. Keep the agreement. | 314.4(f); Reg P 1016.11; TX 86.311(g) |
| A5 | Credit reports: no pull and no viewing without a named authorization; log each view; counsel decides if forwarding a report to lenders is allowed. | FCRA [7] |
| A6 | Her registration or licence status shown in the registry if she brokers in a registration state. | MO, CT, VA, TX [3] |
| A7 | Money view: her expected 40% and her own invoice; no other client fee data. | Brief; derived |
| A8 | Quarterly access review and automatic removal when a deal closes. | 314.4(c)(1),(g) |

### 11.6 Features to refuse or put behind counsel review (derived from section 5.7)

One-click multi-card auto-apply; auto-filled income; editable fee base; auto-charge of a stored card for fees; automatic collections referral; "pre-approved" status messages without a lender document; review requests before service; bundles of coaching with card applications; any "tradeline" product.

## 12. Questions for counsel

Licensing and registration

1. In which states will Trifecta Funding serve clients, and what licence or registration does each need for (a) commercial-financing brokering, (b) personal-loan and consolidation-loan brokering, (c) credit services or credit repair (CA Credit Services Act, TX ch. 393, CROA)?
2. Does a California Financing Law broker licence satisfy the Credit Services Act exemption for "a person holding a license to make loans"? Does brokering business credit cards from banks require any licence in California?
3. Does Trifecta ever broker merchant cash advance or revenue-based financing? If yes, it needs CT, VA and TX registration. If never, should the CRM block those products?
4. Is Ashley herself a "broker" who must register (MO, CT, VA, TX) or be licensed? What is her status (partner, contractor, sub-agent)? Is a 60/40 fee split with her lawful in each state?
5. Is Trifecta a "covered provider" under the California CCFPL as a broker, and does it owe the annual report or any registration?

Fees

6. Under Florida 559.9614, Georgia 10-1-393.18(f) and Kansas s.4, does an engagement agreement signed before closing that sets a 10% fee payable after funding "assess" or "solicit" an advance fee? Does Florida 687.141 treat it the same way for credit cards and lines of credit?
7. Is a client fee plus a lender commission on the same deal allowed in each state, and what disclosure is needed from Trifecta in states where the provider's form already reveals the commission?
8. May an SBA deal carry a success fee at all given the Form 159 contingency statement and 13 CFR 103? If not, what fee structure is allowed?
9. What cancellation, refund and no-fee-without-funding terms should the contract carry so a "nothing upfront" claim stays true?
10. Are broker fees on personal and consolidation loans "finance charges" under Regulation Z or subject to state fee caps?

Marketing and sales

11. Which phone and text activity is "telemarketing" under the TSR for Trifecta, and how far does the business-to-business exemption reach when the client is a sole proprietor?
12. Does brokering a "consolidation loan" fall inside the TSR "debt relief service" definition, or inside any state debt-settlement or debt-adjustment law, if no creditor terms are negotiated?
13. What claims can be made about approvals, rates, credit-score effects, speed and lender relationships? Who must hold substantiation?
14. Is the 844 number and GoHighLevel's SMS acceptable for loan-related status texts, and which messages must move to email or calls?
15. What does consent need to say for texts and calls, and does a business-owner's mobile number count as residential for quiet hours and the do-not-call registry? Which state mini-TCPA and telemarketing registration laws apply (FL, TX SB 140, others)?
16. May contact data and consent from Trifecta Credit Solutions be used for funding offers, and under what disclosure?

Credit building

17. Which parts of the credit-building service, if any, make Trifecta a credit repair organization under CROA (tradelines, authorized-user additions, personal credit file work)? If it is business-only, which federal and state rules still apply?
18. What can be said about D-U-N-S numbers and business credit scores, and does auto-renewal need ROSCA or state automatic-renewal compliance?

Data and credit reports

19. Is Trifecta a "financial institution" under the Safeguards Rule for its personal-loan, 0% card and consolidation clients, and for owners and guarantors of business clients? Who is the Qualified Individual? Does the 5,000-consumer exception apply?
20. Is GoHighLevel acceptable as the system of record for SSNs, IDs, bank statements and tax returns? What contract terms are needed under 314.4(f)? Is a separate vault expected?
21. What permissible purpose and consent language covers soft and hard pulls on business owners, spouses and guarantors? May Trifecta forward a client's report to Ashley and lenders without becoming a reseller or consumer reporting agency?
22. What retention schedule should apply to each record class given the two-year disposal norm and the four-year and five-year record rules? What tax-return handling rules (IRS) apply?
23. What breach-notification matrix should the incident plan use, and does Texas OCCC registration add duties?

Disclosure

24. When does Trifecta "extend a specific offer" (New York provider definition, Connecticut broker-as-provider), and is forwarding the lender's disclosure enough? What evidence of transmission is required?
25. Which states count the borrower by principal place of business, and how does the CRM prove it?
26. How do the bank-provider exemptions interact with the broker-conduct rules in Florida, Georgia and Kansas for bank-issued business cards?
27. Are the website "not a lender" disclosure, privacy policy and terms adequate for each state, and is a Regulation P privacy notice needed for personal-loan clients?
28. Do ECOA/Regulation B duties apply to Trifecta as a referrer of applicants, including data it may collect and the 12-month and 25-month record rules?
29. Is a Military Lending Act check needed for personal loans? [not researched]
30. Are insurance, bonds and a written compliance plan advisable before launch (Missouri bond, Texas credit-services bond)?

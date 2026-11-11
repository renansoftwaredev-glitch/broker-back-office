# Funding and credit pack (sub-project F): design

Date: 2026-10-09. Status: draft for Renan's review. Base: 4c2a344.

Short names: **BO** `docs/research/funding/broker-operations.md`; **CR** `docs/research/funding/credit-repair.md`; **CD** `docs/research/funding/compliance-and-data.md`; **BC** `docs/research/funding/business-credit-and-personal-funding.md`; **DL** `docs/research/funding/direct-lender-relationships.md`; **FB** Dave's brief `C:/Users/Renan/Desktop/Funding/docs/PRODUCT-BRIEF.md`; **AO** the Agency OS spec; **PG** the Proposal Generator spec; **EN** the automation engine spec; **EP** its plan `docs/superpowers/plans/2026-10-09-automation-engine.md`; **PP** the GHL parity pack spec; **R n** ruling n in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md`. **[A]** marks an assumption: a default Renan can change. A section number after a short name points into that file.

## 1. Why

Renan (2026-10-09, ROADMAP row F): make this the best CRM for funding and credit work, move away from the partner Ashley and keep 100%, and build the lender side "from A to Z". Two of his businesses will run on it:
- **Trifecta Funding**, run by Dave Burgio: business funding brokerage, personal funding and cards, business credit building, and credit repair clients who are ready for funding (FB §1).
- **Trifecta Credit Solutions**: credit repair on a white-labelled GoHighLevel sub-account with about 27,000 contacts (CR, header), SmartCredit for reports and Authorize.net for payments (`docs/research/agency-ops/ghl-seen-in-app.md`: "Authorize.net is connected and default").

Dave's pain today (FB §2): leads come from everywhere, files go to Ashley by email and text, the GoHighLevel pipeline has 5 stages and cannot show where a deal is stuck, and fees and the 60/40 split are worked out by hand.

Mission check. **Money:** on FB's own example, a $50,000 funded deal carries a $5,000 client fee, of which the partner's 40% is $2,000 (FB §8); going direct keeps it. **Time:** vendor claims put checking ten lenders by hand at "30+ minutes per deal" and logging one lender reply at 2–5 minutes (BO §2.1 rows 5 and 7). They appear only as labelled vendor claims (§4.5).

## 2. Scope

In: two industry packs (`funding` and `credit-repair`); the lender side from finding a program to offboarding a lender (§5); a secure document vault (§6) and a client document link (§7); a funding-readiness checklist (§8); money and a Funding HQ for Dave (§9); credit repair agreement, dispute rounds, SmartCredit file import and graduation (§10); built-in rules (§11); a partner role limited to assigned deals (§3).

Out:
- Automatic submission to any lender's form or portal, portal scraping and stored lender passwords (Renan, decision 3; DL §9.9).
- Lender APIs until one is verified from official documentation; none is today (DL §3.1).
- Logging in to a client's SmartCredit account; imports are files (§12).
- AI-written letters or client messages; letters come from fixed templates (§10.4).
- Authorized-user tradelines and any "credit identity" product (CD §5.4; BC §4.3).
- The Trifecta Funding website, which belongs to the Funding project (FB §5).

**Phases.** ROADMAP line 13 puts F before the automation engine (sub-project 4), so F works on its own; engine-dependent parts arrive as templates and providers once 4 ships.

| Phase | Ships | Needs |
|---|---|---|
| F1 | Both client accounts and packs, partner role and grants, vault, document link, readiness checklist, SSN guard, `audit_log` | — |
| F2 | Broker profile, program hub, lenders, agreements, criteria, matching, packager, submissions, stips, offers, closing, funded | F1 |
| F3 | Fees, commissions, clawbacks, renewals, splits, payouts, scorecards, upkeep alerts, pause and offboard, Funding HQ | F2 |
| F4 | Credit repair agreement records, charge rules, dispute rounds and clocks, letters, SmartCredit file import, graduation | F1 |
| After 4 | Reminders and status messages by email, and by SMS through the GHL provider; invoices through Authorize.net or NMI; e-sign through BoldSign | EN scope additions; EP Tasks 24, 41, 42, 52 |

Until 4 ships, every reminder is a task with a due date, created when its event happens, and a person sends the client link from their own email or phone (the seam PG §2 used).

## 3. Accounts, roles and access

**Two client accounts:** Trifecta Funding on the `funding` pack and Trifecta Credit Solutions on `credit-repair`. Each business is its own seller, so consent given to one is not reused by the other (CD §11.3 C3); credit repair contracts and fees stay apart from funding fees (BC §8.4; CR §6.5); each has its own payment account; and a client holds one pack (R19). Graduation copies an authorized summary across (§10.5).

| Who | Reaches | Money | Vault |
|---|---|---|---|
| Owner, admin | Every client (every member today, core spec §4; PP §7.9 once 1a ships) | Yes | Opens, with fresh MFA and a reason |
| Staff | Their clients | With a money grant for the client | Metadata; opens with a vault grant for the client |
| Partner (new) | Only assigned deals, through partner functions | Own expected split and own invoice | Documents an assigned deal needs, from the Matching stage on |

Grants live in `client_grants (client_id, user_id, grant: money | vault)`; owners and admins set them and each change goes to `audit_log`. `partner` is a new `agency_members.role` value. `private.accessible_client_ids()` and `private.admin_client_ids()` leave partners out, so every existing policy denies them. PP §5.1 rejects module switches; this is a role, not a switch.

**Ashley during the transition** (Renan, decision 2). Deals are direct by default; "Lender side: Partner" is set only on deals already in her hands or assigned to her. `deal_partners` holds each grant, which ends when the deal closes, on its end date or on revocation. On `/partner` she sees her deals' summary, stage and package (SSNs masked unless revealed with step-up and a reason), her expected split and her own invoice, and records submissions, decisions, stips and offers. She gets no client list, no Credit Solutions data, no export and no bulk download (CD §11.5 A1, A2, A7). Funding HQ lists active grants for a quarterly review (A8).

## 4. Packs

Both are overlays at version 1 while unpublished (R17): `funding` on base `b2b`, `credit-repair` on base `consult`. Stage checklists use the existing button (AO §6; `src/lib/checklists.ts`). Per R16 each pipeline closes at its won stage; money after funding lives in fee and commission records (§9), not in stages.

### 4.1 Business funding (`business_funding`)

**Stages:** New Application → Pre-qualified → Docs Needed → Docs Complete → In Review → Matching → Submitted → Decisions In → Offer Accepted → Closing → **Funded** (won); lost: Declined by All Lenders, Changed Mind, Not Qualified. The shape follows BO §3.1; FB's five stages become the start and the lost stages (FB §2); FB's metric "deals that leave Documents Needed within 7 days" needs the Docs Needed stage (FB §7).

**Deal fields** (BO §10.2):
- Intake: product (Line of credit, Term loan, Business credit card, SBA, Equipment), amount requested, use of funds, entity type, state of principal place of business, industry, months in business, monthly revenue and credit range (both client-stated), existing advances, open bankruptcy, lender side (Direct, Partner).
- Review, entered by hand from statements: average and lowest monthly deposits, average daily balance, NSFs and negative days in 90 days, positions.
- Funding: expected funding date, funded on, funded amount, net disbursed. Flags: SBA deal, card product.

Client-stated income and revenue lock once attested; a change needs a new attestation (§11, rule 7). Contact fields: lead source detail; purpose of funds, Business or Personal (CD §11.1 G2).

**Checklists:** Docs Needed carries the documents for the product (BO §2.2): for a new LLC, articles, EIN letter, operating agreement, owner ID, 3–6 months of statements and credit authorization; established businesses add the last tax return, year-to-date P&L, balance sheet and debt schedule; SBA adds Forms 1919 and 413 and the lender's list. In Review: complete the review fields, check positions, confirm the state. Closing: client signs the lender contract, funding date confirmed, lender's confirmation saved to the vault.

### 4.2 Personal funding (`personal_funding`)

**Stages:** New Application → Pre-qualified → Docs Needed → Readiness Review → Soft-pull Shopping → Client Confirmed Applications → Applied → Decisions In → **Funded** (won); lost: Declined, Changed Mind, Not Qualified.

The consumer track adds a privacy-notice acknowledgement through the link (CD §11.3 C8). Prequalification is a soft pull; a hard pull needs the client's logged confirmation for that lender, and the lender record says when its hard pull happens, which differs by lender (BC §3.2, §8.3). 0% cards need one authorization per issuer and card, with no bulk "apply to N cards" task (BC §8.3; CD §11.1 G7). Debt-to-income uses the client's stated figures against the chosen lender's stored maximum (BC §8.2). Card products get no automatic fee line until the fee basis for cards is set with counsel (Appendix A, item 9).

### 4.3 Business credit building (`business_credit`)

**Stages:** Intake → Entity and EIN → Bank, Address and Listings → D-U-N-S Requested → Starter Tradelines → Reporting Verified → Tier 2 → **Fundable** (won); lost: Paused, Cancelled.

**Checklist per client:** the stage checklists carry BC §2.1's steps: entity, EIN (free from the IRS), bank account, one address and phone everywhere, listing and email domain, D-U-N-S (free, BC §2.1 row 6), industry code, a file check at D&B, Experian and Equifax, and monitoring with its renewal date. Deal fields hold each bureau's result: found, score (PAYDEX, Intelliscore Plus, Equifax) and report date.

**Tradelines:** one `tradelines` record per account (vendor, type, applied, approved, limit, terms, fee, renewal date, due and paid dates) with two lists that never merge, because vendor claims and vendor pages disagree (BC §2.3):
- **Claimed:** the bureaus the vendor says it reports to, and where the claim came from.
- **Verified on file:** per bureau, the date seen and the vault document of that report.

"Expected to appear by" is approval plus 90 days, labelled "vendor-reported estimate" (Nav: 1–3 billing cycles, BC §2.3, 3P); when it passes unverified, a task asks someone to check the file. The Tier 2 checklist appears after 2 tradelines are verified (Nav: start with 2–3, BC §2.1 row 8; the setting is [A]). Client copy calls D-U-N-S free (CD §11.1 G11) and promises no score change (BC §4.5).

### 4.4 Renewals, nurture, lender programs and credit repair

| Pipeline | Stages | Basis |
|---|---|---|
| `renewals` | Check Due → Contacted → Re-applied → **Renewed**; Not Now | BO §2.1 row 11; DL §4.3. R16: a renewal is a new deal. |
| `nurture` | Reapply Date Set → **Re-engaged**; Dropped | BO §10.1. No sourced reapply wait exists, so the date is entered per deal (BO §2.1). |
| `lender_programs` | Target → Eligibility Check → Applying → Submitted → Onboarding Call → Agreement Review → Signed → Portal Access and Test File → **Active**; Not a Fit, Declined | DL §9.2; checklists from each program's published steps (DL §2.2) |
| `credit_repair` (`credit-repair` pack) | New Lead → Consult Booked → Consult Held → Credit Review → Agreement Sent → Signed: Cancellation Window → Onboarding → Active Disputes → Funding-ready Review → **Graduated**; Cancelled, Not a Fit | CR §6.1. Rounds repeat, so they are records with clocks (§10.3), not stages; the card shows "Round 2 · response due Oct 30". |

Credit repair contact fields: state of residence, first contact by phone (decides the telemarketing rule, CR §2.2), monitoring service, enrollment and last import dates.

### 4.5 ROI blocks

Both follow the `roi` format and the facts rule (PG §5; `src/lib/packs/schema.ts`); an estimate using any assumption input stays hidden unless the owner shows it (`estimateRestsOnAssumption`).
- **`funding`** replaces b2b's block (`src/lib/packs/merge.ts`). Unit: `average_fee_per_deal`, "funded deal". Business inputs: `funded_deals_per_month`, `average_fee_per_deal`, `partner_share_of_fee`, `share_of_partner_fee_kept` (FR18), `deals_matched_per_month`, `lender_replies_per_month`, `cost_per_hour`. Sourced vendor claims: `hours_matching_one_deal` 0.5/0.5 (BO §2.1 row 5) and `hours_logging_one_reply` 2/5 minutes (row 7). Assumptions: `share_of_matching_time_saved` and `share_of_reply_time_saved`, 0.5/0.8 [A]. Estimates: `partner_share_kept` (money, monthly, `funded_deals_per_month * average_fee_per_deal * partner_share_of_fee * share_of_partner_fee_kept`, business figures only, so shown); `lender_matching_hours` and `reply_logging_hours` (time; they rest on assumptions, so hidden by default).
- **`credit-repair`** keeps consult's block: no sourced figure supports a credit-repair estimate (CR §5 finds no deletion rate or time figure).
- Two small changes: `MODULE_KEYS` gains `lender_hub` ("Lender matching, submissions and commissions", roadmap F), `planned` until F2 ships (`src/lib/proposals/modules.ts`); `why_basis` gains `business`, shown as "Your figure" with no link, because `partner_share_kept` rests on the business's own split.

## 5. The lender side, A to Z

### 5.1 Step by step

| Step | What the CRM does | Basis |
|---|---|---|
| Find programs | Directory seeded from DL §2.2, a source URL and "last verified" date on every row, ranked by fit (§5.2) | DL §2.2, §2.3 |
| Apply | Per-program pack of copy-ready answers and documents; Renan submits on the lender's site and marks Submitted | Renan, decision 3 |
| Agreement terms | Signed agreement in the vault; key terms as fields with section references; Active makes the lender matchable | DL §2.5, §9.2 |
| Criteria box | Per lender and product; each criterion with source and verified date (§5.3) | BO §3.2; DL §9.3 |
| Matching | Rules only, a reason for every fit, exclusion or unknown (§5.4) | BO §10.3; DL §9.3 |
| Packaging | One package per deal and lender by method, refused without consent in scope (§5.5) | DL §3.1, §9.4 |
| Decisions and stips | Approve, counter, stips or decline with reason code; stip checklist, each stip askable through the client link | BO §2; DL §9.5 |
| Offer comparison | Lender's figures as stated, disclosure attached, CRM figures labelled "computed" (§5.6) | DL §9.6 |
| Closing | Closing checklist, expected funding date, lender confirmation in the vault | §4.1 |
| Funded | `deal_mark_funded` creates the fee line, expected commission, clawback watch, renewal task and any partner split (§9) | FB §5 item 4; DL §9.7 |
| Reconciliation | Expected against received, variance, late-payout alert | DL §6.3, §9.7 |
| Clawback window | End date from the agreement, events and returned commission recorded | DL §4.4 |
| Renewals | Check date per deal, prefilled from the lender's stated rule; renewal commission per agreement | BO §2.1 row 11; DL §4.3 |
| Scorecards | Components per lender and period, no hidden score (§9.3) | DL §9.8 |
| Upkeep | Last contact, next review, insurance expiry, volume against each minimum, with alerts | DL §6.3, §9.2 |
| Pause and offboard | Paused lenders leave matching while open files continue; offboarded keeps every record and still tracks open commissions and clawbacks | DL §9.1 |

### 5.2 Broker profile and program hub

**Broker profile**, entered once per funding client: legal name, DBA, entity, formed on, address, website, privacy policy URL, phone, email, sales staff, states served, references, insurance carrier and expiry. EIN, owner date of birth and owner SSN are vault values (§6); insurance certificate, W-9, voided check and ID copy are vault documents (the "broker kit", DL §9.2 [A]). Months in business, trailing 30- and 90-day funded volume, submissions per month and current lender relationships are computed from CRM records, never typed.

**Ranked by fit.** Each program lists its entry gates as `{ kind, value, source, url, verified_on }`; for example OnDeck 2+ years and $1M+ a month, Kapitus 1 year and $500,000 a month, Forward Financing 6 months, $500K+ a month and 100+ submissions a month (DL §2.3). Programs fall into "Open now" (every gate met by the computed profile), "Gates not published" (DL §2.3 names Credibly, Greenbox, Direct Merchants, Ameris Equipment, Celtic Bank, T Bank and Fora) and "Not yet", with the gap in words ("needs $500,000 a month; you funded $120,000 in the last 30 days"). Within a group, programs covering more of Trifecta's products come first; no weighted score [A].

**Application pack.** Each program stores its known questions (DL §2.2; Kapitus asks owner details including date of birth and the last 4 SSN digits, tax ID, time in business, sales staff, lender experience, monthly volume and two references), each mapped to a profile field with a Copy button. Vault answers show masked and reveal only with step-up and a reason, logged. Documents are per-file downloads, each logged; no zip. "Mark submitted" moves the tracker deal and creates a follow-up task, due at the lender's stated reply time when known (Greenbox 1 business day, Fora 4 hours, Celtic about 48 hours; DL §2.4), else in 3 business days [A].

### 5.3 Lenders, agreements and the criteria box

**Lender:** one `lenders` row per lender and one `lender_programs` row per program (Kapitus Sales Partner and Kapitus Referral are separate, DL §9.1). It holds status (Prospect, Applying, Active, Paused, Offboarded), partner manager and backup (contacts tagged `lender_contact`), support desk, submission channel (portal, email or API) with the portal URL and where credentials are kept but never the password (DL §9.1), stated turn times and conduct rules such as no double funding (Greenbox, DL §2.2).

**Agreement** (`lender_agreements`): the signed document in the vault; signed on, term, auto-renew and notice; commission rules per product and position (rate, basis, payout timing); renewal commission; clawback window and mechanics, including whether clawed-back commission returns after full repayment (Credibly says it does, DL §4.4); whether an extra client fee is allowed (Greenbox: no, DL §4.5); non-circumvention, prospect protection, exclusivity, insurance and data-security duties; volume minimum; "counsel reviewed on". An unstated term shows "not stated" and is never filled with a market figure, because market ranges conflict (DL §4.2, §8 item 1).

**Criteria box** (`lender_criteria`, per lender and product; BO §3.2, DL §9.3): minimum score and model, minimum months in business, minimum monthly revenue or average deposits, maximum NSFs, maximum negative days, minimum average daily balance, maximum positions, entity types, bankruptcy rule, excluded states and industries, amount and term ranges, hard-pull timing and required documents. Each criterion carries its source (agreement section, lender page URL or relationship manager) and verified date. Seed examples come from DL §3.2 (Fora: 6 months, FICO 570+, $240,000 a year; Credibly: 6 months, $20,000 deposits, 550). Bank and SBA lenders publish no box, so theirs is typed from the relationship manager (DL §9.3).

### 5.4 Matching

`matchLenders(deal, lenders)` in `src/lib/funding/match.ts` is pure. Per active lender and product it returns **Fits** (with the criteria met), **Excluded** (the first failing criterion in words, "needs 12 months in business; this file has 7") or **Unknown** (the missing deal fields or unstated criteria). Paused and offboarded lenders never match; lenders with an active agreement come first. The stacking guard asks for an acknowledgement when the lender bans double funding and the file shows positions, or another submission is open (DL §9.5). After a decline, the deal shows the next lenders that fit (BO §10.3).

### 5.5 Submission packager and consent record

One package per deal and lender, shaped by the lender's method:
- **Portal:** answers to type, each with Copy, and documents to upload, each downloaded and logged; a person marks it submitted.
- **Email:** the document list and a cover note for the person to send from their own mailbox. The CRM never attaches vault documents to an email it sends [A].
- **API:** reserved and off until a lender's API is verified (DL §3.1).

`package_check` must pass first. It refuses, naming the missing item and creating a task, when:
1. no data-sharing authorization in force names this lender or its class; a partner deal also needs Ashley among the recipients (CD §11.3 C3; DL §5.4);
2. the lender's pull type (soft or hard) is not authorized for this person (CD §7.1, §11.1 G8);
3. the client has not authorized this application for this lender and product, one per issuer for cards (CD §11.1 G7);
4. a deal that will carry a client fee lacks the fee-terms authorization (CD §11.1 G6);
5. the product and state need a registration that is not active in the registry (CD §11.1 G3, §11.4 D3);
6. an SBA deal's Form 159 task (agent, payer, amounts, itemization over $2,500, SAM check) is not done (DL §4.6).

The submission row is the send log: channel, time, who, document ids and field keys sent, and the authorization ids relied on (DL §9.4).

### 5.6 Decisions, stips and offers

Submission statuses: Packaged, Submitted, Acknowledged, In Underwriting, Stips Requested, Offer, Declined (reason code), Accepted, Funded, with clocks from submit to decision and offer to funded (DL §9.5). Stips: title, requested on, due on, status (Requested, Asked of Client, Received, Sent to Lender, Cleared); "Ask the client" adds the stip to the client's link (§7).

Offers hold amount, net disbursed, total repayment, term, payment amount and frequency, fees, prepayment terms, personal guarantee, collateral or UCC, holdback, rate or factor as stated, expiry and the lender's disclosure (DL §9.6). The comparison shows the lender's figures unchanged; a CRM figure such as total cost (total repayment minus net disbursed) is labelled "computed".

**Superseded (FX-0, ruling EN642, 2026-11-07): there is no disclosure gate.** An offer reaches the client's link with no disclosure and no reason; the lender sends its disclosure to the client. Staff may still attach the lender's disclosure (optional), and the client then opens it before choosing. A reason given is still checked: bank financer only for a lender recorded as a bank, small-provider exemption no longer taken. The text below is the earlier design. An offer reaches the client only after the lender's disclosure is attached unaltered with its send time, or a reason code is chosen: bank financer, over the state threshold, small-provider exemption, no state rule (CD §11.1 G4, G5; §11.4 D2). The threshold uses the lender's basis amount, not the client's request (CA 10 CCR 921, CD §3.2). The client sees the offer on the link with the disclosure first; their choice is recorded with time and device. Acceptance itself happens with the lender.

## 6. Secure document vault

**Contents** (CD §11.2 V1): vault values (SSN or ITIN, EIN, date of birth, account numbers) and vault documents (ID images, bank statements, tax returns, credit reports, signed agreements, lender disclosures), each class with its own retention. Normal CRM fields hold only a pointer and metadata: class, status, received date, uploaded by, retention date.

**Encryption** (CD §6.2: at rest and in transit). Each document has its own AES-256-GCM data key, wrapped with a key-encryption key `VAULT_KEK_V1` that Renan sets in Vercel env and that never enters the database, so a database or storage leak alone yields ciphertext. The browser encrypts with WebCrypto under the data key the server issues and uploads straight to a private Supabase Storage bucket through a signed upload URL, because Vercel's 4.5 MB body limit (EN §3) is too small for statements and photos. Downloads reverse it: after the access check and log, the server returns a 60-second signed URL [A] and the data key, and the browser decrypts. Vault values are encrypted server-side, keeping only the last 4 characters for the masked display (CD §11.2 V4).

**Opening.** `vault_open(item, reason)` (security definer) checks the role or grant (§3), the partner's deal for a partner, MFA verified within the last 5 minutes [A] from the session's `amr` claim (verify in the Supabase docs first), and a reason code (Review, Submission to <lender>, Client request, Other with text). It writes `vault_access_log` before returning anything (CD §11.2 V3, V5). The log is append-only for everyone: who, what, action (view, download, reveal, upload, replace, dispose, failed attempt), reason and time. More than 20 opens an hour by one user [A] raises a Funding HQ flag (V5).

> **Note 2026-11-11 (C490, ruling EN779; QF-3).** Renan chose "until I log out": a vault open needs the authenticator code once per
> sign-in session, not a code from the last 5 minutes. `private.mfa_fresh()` now asks for aal2 and a TOTP entry in the token's `amr`, with
> no time window, and a live session (QF-3 SA2: a signed-out token opens nothing). Every open is still logged with the person, the
> reason and the time. QF-3 SA3 also changed what is logged: someone who does not reach the item's client gets NO_ACCESS with no log
> row, and past 20 refused opens in an hour one user's refusals answer TOO_MANY without a row.

**Retention and disposal** (CD §8.1, §11.2 V6):

| Class | Kept until | Basis |
|---|---|---|
| Identity numbers, ID images, bank statements, tax returns, credit reports | 2 years after last use (the deal or credit file closes) | Safeguards 314.4(c)(6), CD §6.2 |
| Lender disclosures sent to clients, offer records | 4 years | CA 10 CCR 952(d), NY 600.21, CD §8.1 |
| Broker transaction file (Texas format) | Later of 4 years from the transaction or 2 years from the final entry | TX 7 TAC 86.311, CD §3.2 |
| Credit repair disclosure and contract | 5 years [A] (signed disclosure 2 years; claims run 5 years) | CR §2.1 (1679c, 1679i), §6.4 |
| Consents, authorizations, call and text records | 5 years | TSR 310.5, CR §2.2; CD §11.3 C7 |
| Lender agreements | Agreement end plus 5 years [A] | [A] |

A daily job deletes due objects and their wrapped keys and stamps `disposed_at`; the metadata row stays as the disposal record. An owner-only legal hold stops disposal. Backups age out on the provider's schedule, which the disposal record notes once verified.

**SSNs never in normal fields** (CD §11.1 G14). A trigger on free-text columns (activity bodies and notes, task titles, text values in contact, company and deal custom fields) rejects a dashed or spaced SSN and a Luhn-valid card number with code `CR020`, "Sensitive number: store it in the vault", for every client. The GHL import strips such values before saving and warns per contact without the value (the R49 pattern), which matters for the 27,000-contact credit repair move.

## 7. Client document link

**Page.** `/d/<token>`, per client and deal, following PG §8–9: 32 random bytes with only the SHA-256 stored, 14-day expiry [A], staff can turn it off, `noindex`, `no-referrer` and `no-store` headers, light theme, WCAG 2.2 AA, usable at 320 px. It shows the business's name (Trifecta Funding or Trifecta Credit Solutions) and nothing about how it is built. It holds:
- **Checklist:** each requested document as Needed, Received, Accepted or "Please replace" with the reason. Uploaded files are never shown back, so the link cannot be used to read a document.
- **Authorizations**, each a separate box with its exact published text, only those requested, in order: consent to electronic records; sharing with lenders (named or a class); credit report authorization (person, soft or hard, purpose); application authorization per lender and product, showing the income and revenue figures for attestation; fee terms; texts (unticked, with "not a condition of purchase"); the privacy notice on the consumer track (CD §7.2, §11.3 C1, C2, C8; DL §5.4).
- **Offers**, once a disclosure is attached (§5.6).

**Records.** Each authorization stores text version and hash, time, IP, user agent, contact and scope (lenders, data classes, pull type, product, issuer). The text box also writes a `consents` row (sms) with the authorization as evidence, so the engine's send gate reads it (EN §5). Only owners publish authorization texts; versions are immutable and record whether counsel reviewed them.

**Uploads.** PDF, JPEG, PNG or HEIC, checked by first bytes in the browser; 25 MB a file and 50 files a link [A]. The page and its route handlers check the token, then use the service role through `scopedDb`, as EN §11 does for `/u` and `/r`; no anon function is added. F lands before the engine, so it adds the service-role allow-list test that EP Task 10 plans (its ruling 53), listing `src/app/(public)/d/**` and `src/lib/vault/**`, under the next free ruling number (EP reserves 53); the path also joins the `src/proxy.ts` exclusions. Vercel Firewall rate limits come at go-live (PG §12).

**Reminders.** Before 4: creating the link adds a staff task "Documents still missing: N of M" due in 2 days [A], and staff send the link themselves. After 4: template `documents_missing` emails at day 1, 3 and 7 [A] and texts through the GHL provider within the approved use (§11, rule 14), stopping when the checklist is complete. Funding HQ shows FB's measure "complete documents within 7 days" (FB §7).

## 8. Funding-readiness checklist

The label, word for word from BC §8.2, appears wherever the checklist does: "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval."

Output: "Personal: N of M ready" and "Business: N of M ready", the blockers in words and the inputs that cannot be judged yet. No weighted formula, because no source gives weights (BC §8.2). `readiness(inputs, settings)` in `src/lib/funding/readiness.ts` uses only sourced thresholds:
- **Personal:** total and per-card utilization at or below 30% (Experian, BC §3.1); no open late or collection items; report reviewed and errors disputed; documents ready for the chosen lender; soft-pull authorization on file.
- **Business:** entity, EIN and bank account; consistent address and phone; D-U-N-S issued; 2 or more tradelines verified (default, BC §8.2); a score at a bureau; no payments past terms.
- **Shown without pass or fail** (no sourced cutoff): hard inquiries in 12 months, recent accounts, score, years in business. Debt-to-income and minimum income compare only with the chosen lender's stored rule. An input older than 30 days [A] shows "needs refresh".

## 9. Money and Funding HQ

Owners, admins and holders of the money grant for the client see money rows; a partner sees only their own split through partner functions. Every edit of a rate, amount or status goes to `audit_log` (DL §9.7).

### 9.1 Client fee

**Superseded (FX-0, ruling EN633, Renan 2026-11-06: "we decide per client what to charge them for all loans"): there is no 10% default and no automatic fee percent.** Staff with the money power set each client's fee (an amount, or a percent of the amount funded or of the net disbursed) and name it in the fee consent the client agrees to on the link; Mark funded makes the fee line from that consent only, and none without it; a different rate, a rate change or a fee invoice above it is refused (CR039); a late fee is never added to it. The text below is the earlier design. One `deal_fees` row per funded deal; the rate defaults to 10% (FB §8), editable per deal. The base is the amount disbursed and accepted, never a requested amount or an approved card limit (CD §10, list items 2 and 3). `deal_mark_funded` creates it as "To invoice" once the funding confirmation is in the vault (CD §11.1 G6). No line is created, and the deal says why, when the deal was never submitted, the lender's agreement bars an extra client fee (DL §4.5), the deal is SBA (DL §4.6) or the product is a card (Appendix A, items 8 and 9). Until 4's payment phase, staff invoice from the current tool and record the reference and payment by hand; after it, the line becomes an invoice on the client's default provider (EP Tasks 24, 41), sent automatically only when the fee-terms authorization is on file.

### 9.2 Commissions, clawbacks and splits

- **Expected commission** (`commissions`): rate, basis and due date from the agreement's rule, or "not stated". Received amount and date show the variance. A payout more than 5 business days [A] past due is late: it shows on Funding HQ and creates a task. Direct deals' commission is 100% Trifecta's (FB §8); on partner deals, the partner's agreement with Trifecta decides (Appendix A, item 13).
- **Clawback watch:** end date is the funded date plus the agreement's window, with a task for that date; clawback events (amount, reason, date) reverse the income; a commission returned after full repayment is recorded on its own (DL §4.4).
- **Partner split** (`partner_splits`): 40% by default (FB §8), configurable per deal, only on deals with lender side Partner, applied to fees as collected [A] (BO §10.4; Decision 6). It records the expected amount, the partner's invoice amount and date, a "matches expected" check and the paid date. Nothing is paid automatically (FB §6). **Payouts owed** lists unpaid partner amounts and their age.

### 9.3 Funding HQ and scorecards

`/clients/[clientId]/funding`, first in a funding client's sidebar.
- **Tiles**, each linked to its list: funded volume this month and year to date; fees invoiced, collected and outstanding; commissions expected, received and late; partner payouts owed; complete documents within 7 days (FB §7); median days from application to funded.
- **Stuck files** [A], reason in words: more than 7 days in one open stage; no lender decision after the lender's stated turn time or 3 business days; documents incomplete after 7 days; a stip overdue; an offer expiring within 2 days.
- **Lender table**, per lender and period (DL §9.8): submissions, approval rate (approved ÷ submitted), offer rate, funded rate, median days to decision and to funding, stips per deal, decline reasons, commission expected against paid and days late, clawback rate. Components only; no combined score.
- **Upkeep:** last contact over 30 days ago, a review date or insurance expiry within 30 days [A], and below pace on a volume minimum from the agreement or a program gate, on trailing 30-day figures.

Agency HQ (`/hq`) gains the flag "Funding files stuck" through `clientFlags` (`src/lib/hq/flags.ts`), on the AO §3 pattern; staff see the flag, not the money.

## 10. Credit repair

### 10.1 Agreement records (`croa_agreements`)

Disclosure delivered at, with its signed copy in the vault (1679c, CR §2.1); contract version, signed at and signed copy; cancellation deadline at midnight of the 3rd business day after signing, counting Monday to Friday without US federal holidays [A] (1679d, 1679e); cancellation received; copies delivered (1679e); state; sold by phone; service estimate; for Ohio, last year's completion percentage (CR §2.6, 4712.05); and the charge schedule (§10.2). Until BoldSign ships (EP Task 52), the signed PDF from the current tool is uploaded and its dates entered.

### 10.2 Charges only after the work

`credit_repair_charges` lists each planned charge with its trigger: a performed service event, such as "round 1 letters mailed for 3 items" or "item deleted", linked to its dispute record. A charge becomes payable only after that event is recorded (CROA 1679b(b); NY 458-e; NC 66-223; CR §6.4). No setup, consultation, first-work or deposit charge type exists (CR §0 item 4). When "sold by phone" is set, a charge also needs the promised time frame ended and a bureau report dated more than 6 months after the results, stored in the vault (TSR 310.4(a)(2), CR §2.2). Monthly billing stays off unless the client's setting enables it after counsel's answer (CR §6.4; Appendix A, item 2). Invoices use Authorize.net or NMI (EP Tasks 41, 42); the credit repair client cannot pick Stripe, which lists credit repair as prohibited (CR §2.5).

### 10.3 Dispute rounds and bureau clocks

`dispute_rounds` and `dispute_items` hold, per item: the credit item; the recipient, bureau or furnisher direct (flagged, Reg V, CR §1.4); letter template and version; mailed on and tracking number; delivered on; whether the consumer sent new information within the 30 days; response date and outcome (Deleted, Updated, Verified, No Response, Frivolous, Reinserted).

**Clock** (FCRA 611, CR §1.4): due date is the delivery date plus 30 days, or plus 45 when relevant new information was sent within the 30 days. The clock runs from receipt, so until the delivery date is entered the item shows "Due date unknown: record the delivery date", with a task due 7 days after mailing [A]. Each due date gets a task. A repeat dispute of the same item is blocked while its clock runs unless new information is attached (CR §6.3; the rule is [A]). Each import is compared with the deleted list and a reinsertion creates a task (1681i(a)(5)(B)). Items near 7 years from first delinquency, 10 for bankruptcy, show "ages off on …" (1681c).

### 10.4 Letters and reports

Letters are fixed templates with merge fields from the item and contact; staff edit the draft, the copy passes the claims check (§11, rule 11), and letters print with the PG §9 stylesheet and are kept in the vault. No AI drafting (Renan, decision 8). A SmartCredit file import (§12) creates a `credit_reports` row (source, report date, scores by bureau, vault document) and creates or updates `credit_items` (bureau, furnisher, account's last 4, type, balance, status, first delinquency, opened on). An import needs the client's written instruction on file (FCRA 604(a)(2), CR §2.3).

### 10.5 Graduation to funding

Funding-ready Review shows the readiness checklist (§8). `handoff_to_funding(contact, target_client, authorization)` creates a Business funding, Personal funding or Business credit deal in Trifecta Funding with source "Credit repair graduate", copying the latest score snapshot, open and deleted item counts and readiness inputs. It needs the client's authorization to share that summary with Trifecta Funding (CR §6.5; CD §11.3 C3); reports stay in Credit Solutions' vault unless the authorization includes them. The credit repair file stays open until services are fully performed or cancelled (1679b(b), CR §6.5); funding outreach is a new engagement with its own consent, and no funding promise is shown (BC §8.4). Funding results come back as a timeline line on the credit repair contact, with amounts hidden from staff without the money grant.

## 11. Built-in rules

Each rule lives in the database or a pure function, with a test. Where the research leaves a question open, the CRM takes the more careful default and the question goes to Appendix A.

| # | Rule | What the CRM does | Basis |
|---|---|---|---|
| 1 | Funding fee timing | §9.1; fee terms accepted before submission (`package_check` 4) | CD §11.1 G6; FB §8 |
| 2 | Credit repair charges | §10.2 | CR §6.4 |
| 3 | Credit repair documents | No contract before the disclosure is delivered; no dispute work, imports for dispute or charges before the cancellation deadline | CR §6.4 (1679c, 1679d) |
| 4 | Credit repair states | Activation needs a registration or bond on file for the client's state; Georgia is not offered | CR §2.6, §6.4 |
| 5 | Consent and authorizations | `package_check` 1–3; written instruction before any pull, import or hand-off; stated income and revenue lock after attestation | DL §5.4; CD §7, §11.1 G7, G8; CR §2.3 |
| 6 | Commercial financing disclosures | §5.6; a state rules table with thresholds and "last verified" dates, editable by owners | CD §3.1, §11.4 D1, D2 |
| 7 | Registrations | Registry of state, kind, number, status, renewal and bond, read by `package_check` 5 and rule 4 | CD §11.4 D3; DL §5.2 |
| 8 | Products offered | The brief's products (FB §1); revenue-based and MCA products stay off until registry entries exist for the states served (CT, VA, TX) | CD §1 item 4; Appendix A, item 11 |
| 9 | SBA | Form 159 task before packaging; no automatic fee line | DL §4.6 |
| 10 | Cancellation | Before submission a cancellation costs nothing; no "too late to cancel" text | CD §11.1 G10 |
| 11 | Client-facing claims | Templates, letters and link copy are checked for "guaranteed", "pre-approved" without a lender document, "no upfront fees" unless the fee policy matches, "loan" or "line of credit" for card products, score promises for paid building, and government affiliation; a match blocks saving | CD §11.1 G9; BC §8.3 |
| 12 | No AI or tool names | The same check blocks "AI", "artificial intelligence", "Claude", "Anthropic", "GPT", "chatbot", "GoHighLevel", "HighLevel", "Supabase", "Vercel" and "CRM" in client-facing copy [A list]. Services the client uses directly (SmartCredit, lenders, the payment page) may be named. | `C:/Users/Renan/Desktop/Funding/CLAUDE.md` line 23; FB §6 |
| 13 | Reviews | No review request before service is delivered; no sentiment incentive | CD §11.1 G12 |
| 14 | Texts | Through the GHL provider only for status, document, stip and appointment messages to existing clients; no loan, card, consolidation or credit repair promotion by SMS. Each template has a content class that the engine's send gate reads. | CR §2.5; CD §9.3, §11.3 C6; EN scope addition |
| 15 | Data safeguards | MFA for every user (core spec §4), encryption, access logs and disposal (§6); a security incident register with notice dates (FTC 30 days at 500+ consumers; FL, CA, NY 30 days; TX registrants 30 days at 250+) | CD §6.2, §8.2, §11.2 V9 |
| 16 | Business credit building | No authorized-user tradeline product; work on a consumer's personal file goes under the credit repair agreement | CD §11.1 G11; BC §4.3 |

## 12. Integrations

| Integration | In F | Later | Basis |
|---|---|---|---|
| SmartCredit (ConsumerDirect) | File import through the link or by staff; parsed where the format allows, else typed from the file (verify the export formats on a real export first). No client SmartCredit password is ever asked for or stored. | A ConsumerDirect connector through its partner API ("API access" on its partner page) once Renan has terms, feeding the same import | CR §1.3, §6.6; Renan, decision 5 |
| Authorize.net, NMI | Fee and charge records (§9.1, §10.2) | EP Tasks 41, 42 (NMI only with a provider-hosted page); one default provider per client | Renan, decision 6 |
| GHL SMS | — | EN's "texting through the connected GHL account"; F supplies templates and content classes | EN; Renan, decision 6 |
| Lender portals | Links, application packs, packages, "mark submitted" | Nothing automatic | Renan, decision 3; DL §9.9 |
| Lender APIs | — | Only after official documentation is read | DL §3.1 |
| GHL import | Existing import plus the SSN guard (§6) | — | Core spec §7; R42, R49 |
| Website applications | Staff entry | The engine's signed inbound webhook (EN §6) from the Funding project's Apply form | FB §5 |
| E-sign | Signed PDFs uploaded | BoldSign (EP Task 52) | EN scope addition E8 |

**Outside steps Renan starts now** (Claude never creates accounts or enters keys, AO §8): ask ConsumerDirect for partner API terms; open an Authorize.net sandbox (EP Task 41); apply to the first lender programs, which ask for professional liability insurance and a secure site with a privacy policy (OnDeck, Kapitus, Forward; DL §2.3); send Appendix A to counsel; set `VAULT_KEK_V1` in Vercel.

## 13. Data

Migrations are created with `supabase migration new` and never edited after commit; grants are explicit, public functions revoke execute from `public` and `anon`, definers use `search_path = ''` (R6, R7, R11, R12); children reference parents with composite `(client_id, id)` keys (core spec §5); money is in cents.

| Group | Tables | Users may |
|---|---|---|
| Access | `client_grants`, `deal_partners`, `audit_log` (exactly as PP §6.1 defines it, so 1a reuses it) | Grants through owner/admin functions; `audit_log` select for owners and admins |
| Lenders | `lenders`, `lender_programs`, `lender_agreements`, `lender_commission_rules`, `lender_criteria`, `broker_profiles` | Members select and write; agreement money terms need the money rule |
| Deals | `submissions` (with the send log), `submission_stips`, `offers`, `tradelines` | Members of the client |
| Authorizations | `authorization_texts` (immutable versions), `authorizations` (append-only; revocation is a new row) | Members select; written by the link routes and definer functions |
| Vault | `vault_documents` (metadata, path, wrapped key), `vault_values` (ciphertext, last 4), `vault_access_log` (append-only), `document_links` (token hash, items, expiry) | Members see metadata; ciphertext and wrapped keys only through `vault_open` |
| Money | `deal_fees`, `commissions` (with clawback fields), `partner_splits` | `private.money_client_ids()` |
| Credit repair | `croa_agreements`, `credit_repair_charges`, `credit_reports`, `credit_items`, `dispute_rounds`, `dispute_items` | Members of the client; charge amounts follow the money rule |
| Rules | `state_rules` (agency), `registrations` (client), `security_incidents` (agency) | Owners and admins write; incidents visible to owners only |

Functions: `private.accessible_client_ids()` and `private.admin_client_ids()` change to exclude partners; new helpers `private.money_client_ids()`, `private.vault_client_ids()`, `private.partner_opportunity_ids()`. Definer functions users call, each first checking access, role and aal2: `deal_mark_funded`, `package_check`, `vault_open`, `handoff_to_funding`, `grant_set`, `partner_assign`, `partner_deals`, `partner_deal`, `partner_record`. Service role only in the link routes through `scopedDb` (the allow-list in §7) and the daily `vault-dispose` job. Pure code lives in `src/lib/funding/` (`match.ts`, `readiness.ts`, `money.ts`, `clocks.ts`, `claims.ts`, `sensitive.ts`) and `src/lib/vault/crypto.ts` (browser and server halves).

## 14. Security and RLS

- Every new table carries `client_id` and the R8 policy form.
- Partners have no table access: the helper change denies them everywhere, and `/partner` uses only partner functions, each rechecking the grant, its end date and that the deal is open.
- Vault: owners and admins open by role, staff only with a vault grant for the client, partners only for an assigned deal's documents; every open needs fresh MFA and a reason and is logged first. No user or browser ever receives the key-encryption key.
- Money is hidden in the database from anyone without the money rule, as with `client_billing` (AO §4).
- Nothing sensitive in URLs or logs: links carry ids or a token (R30, R48); uploaded file names become the class and a number (`bank-statement-2.pdf`); errors are codes; vault values, document contents, signed authorization texts and offer terms never reach console logs, and audit rows hold ids and codes (PP §5.5).
- Vault data is not a field, so no CSV or GHL export can include it. Every form uses `method="post"` (R32).

## 15. Testing

**Unit (Vitest):** `matchLenders` (every criterion, unknowns, paused lenders, stacking guard, decline follow-on); `readiness` (every input, staleness, the exact label); money (FB's $50,000 example gives a $5,000 fee and $2,000 at 40%; no fee line where the agreement bars it, on SBA or cards; late-payout and clawback dates); clocks (CROA deadline across a weekend and a federal holiday; FCRA 30 and 45 days; "due date unknown"); the claims and no-AI lists against every client-facing string; SSN and card detectors with no false hit on phones or EINs; `crypto` round trip and wrong key; both packs and `roi` blocks against the schema; ranking order.

**pgTAP:** a partner reads nothing from any table (a loop like the existing RLS test) and partner functions return only assigned, open deals; staff without grants see no money and no ciphertext; a vault open without fresh MFA is refused and logged; logs and authorizations are append-only; each `package_check` refusal; `deal_mark_funded` creates its rows once; charges refuse before their event and before the cancellation deadline; the trigger rejects SSNs in every listed column; no new function is executable by anon.

**Integration:** the link flow against local Supabase Storage (issue, encrypted upload, complete, staff open, disposal removes the object); the GHL import strips SSN-shaped values and warns.

**E2E (Playwright):** Dave's path from application through the link, matching, package, submission and an offer with its disclosure to funded and the Funding HQ tiles; Ashley sees only her deal; staff without the grant see no money; credit repair from agreement through the cancellation window and a round with due dates to graduation; 375 px without sideways scroll; an axe scan.

**Demo** (`docs/demo.md`): two "(Demo)" clients, Funding and Credit Repair, with fictional lenders and each phase's example; vault documents are generated placeholder PDFs.

## 16. Where the sources disagree, and the resolution

1. **Where documents live.** FB §6 keeps IDs, statements and SSNs in GoHighLevel; ROADMAP row F asks for a vault. Resolution: the vault, Renan's newer decision (CD §8.3: GoHighLevel would otherwise be an unverified service provider). Decision 3.
2. **Ashley's role.** FB §1, §4, §8 make her the lender side; Renan's decision 2 goes direct. Resolution: direct by default; partner lane and split only on her assigned deals; BO §10.1's "Ready for Ashley" becomes Matching.
3. **Build order.** ROADMAP line 13 and row F put F before the engine; ROADMAP row 4 and EP "Before Task 1" start the engine right after the Proposal Generator. Resolution: line 13; F stands alone. Decision 2.
4. **GHL SMS provider.** EN's scope addition adds it, but no EP task builds it (Tasks 27–30 are Twilio, 59 Telnyx). Resolution: F's texts wait for a new EP task.
5. **SMS content.** The GHL account is A2P-approved, but carrier and Twilio lists restrict third-party loan, consolidation and credit repair content (CR §2.5; CD §9.3). Resolution: status and document texts to existing clients only (§11, rule 14).
6. **Payments.** Stripe prohibits credit repair (CR §2.5), yet EN's first provider is Stripe. Resolution: Authorize.net or NMI, and the credit repair client cannot select Stripe; Stripe's stance on loan brokers was not researched. Decision 8.
7. **Stages after Funded.** BO §10.1 adds Fee Invoiced and Fee Collected; R16 ends a pipeline at the sale. Resolution: fees live in `deal_fees`.
8. **Submissions as a pipeline.** BO §10.1's deal per lender would count one request several times. Resolution: submissions are records on the deal.
9. **Partner access.** PP §5.1 has client-level roles and no switches; F needs deal-level access. Resolution: a `partner` role served only by partner functions.
10. **Report import.** CR §6.6 suggests importing with the client's monitoring login, which means storing client passwords. Resolution: files; a partner API once terms arrive.
11. **ROI evidence.** The `roi` schema has no business evidence basis, but `partner_share_kept` rests on Dave's split. Resolution: `why_basis: business` (§4.5).
12. **Audit log.** PP defines `audit_log`, but 1a builds after F, which needs it (DL §9.7). Resolution: F creates it exactly as PP §6.1 defines it; the parity plan skips that step.
13. **"Tool names".** The Funding rule bans them in client-facing material, but clients must use SmartCredit and lender sites. Resolution: the list covers AI and the tools Trifecta runs on.
14. **Split basis.** FB §8 does not say invoiced or collected. Resolution: collected [A] (BO §10.4). Decision 6.

## 17. Decisions for Renan

1. **Two client accounts**, Trifecta Funding (`funding`) and Trifecta Credit Solutions (`credit-repair`), joined by the graduation hand-off. (Recommended: yes; it keeps each business's consents, contracts and payments apart.)
2. **Build order:** F before the engine, phases F1 → F2 → F3 → F4, with texts, emailed reminders, payment links and e-sign added after 4. (Recommended: yes; F2 and F3 end the hand-off of files to Ashley.)
3. **The vault in Trifecta**, replacing the brief's "documents stay in GoHighLevel". (Recommended: yes, and tell Dave, since it changes his brief.)
4. **Dave's access.** (Recommended: staff with money and vault grants for Trifecta Funding, and for Credit Solutions if he works those files, rather than admin, which would also show him every other client and agency billing.)
5. **Ashley's transition:** a partner login with MFA, limited to deals you assign, each grant ending when the deal closes or on an end date you set, no new deals after it. (Recommended: yes; you set the date.)
6. **Split basis:** 40% of the client fee as collected, checked against her invoice and paid by hand. (Recommended: collected; she invoices after the fact, FB §8.)
7. **Fee defaults:** 10% of the disbursed amount, editable per deal; no automatic fee line on SBA deals, card products, or deals from a lender whose agreement bars extra fees, until counsel answers. (Recommended: yes.)
8. **One processor for both businesses: Authorize.net**, already your GoHighLevel default; NMI only if its hosted page checks out. (Recommended: yes.)
9. **Texts through GHL** for status, document, stip and appointment messages to existing clients only; promotional funding or credit content by email. (Recommended: yes, until the approved campaign's described use is checked.)
10. **SmartCredit:** file import now, no client passwords stored, and a request to ConsumerDirect for partner API terms. (Recommended: yes.)
11. **Products:** start with the brief's list (lines of credit, term loans, business cards, SBA, personal loans, 0% cards, consolidation); revenue-based and MCA stay off until registrations are in place. (Recommended: yes.)
12. **Credit repair billing:** charges only after each service is performed, no monthly plan, until counsel answers; Renan supplies today's fee structure and client states (CR §6.7). (Recommended: yes.)
13. **Program directory:** seed from the research with "last verified" dates and apply first to programs with no published volume minimum (Credibly, Greenbox, Direct Merchants, Ameris, Celtic Bank, T Bank, Fora). (Recommended: yes.)
14. **Thresholds** [A]: stuck after 7 days in a stage; no lender reply after 3 business days or the lender's stated time; payouts late after 5 business days; vault alert at 20 opens an hour; link expiry 14 days; readiness refresh after 30 days. (Recommended: start with these, kept as named constants.)
15. **Retention:** identity and financial documents disposed of 2 years after last use; contracts, disclosures and consents kept 4–5 years (§6). (Recommended: yes, with counsel's confirmation.)

## Appendix A. Questions for counsel

Bracketed numbers point to the research files' own lists (CD §12, DL §10).

**Credit repair**
1. Licences, registrations and bonds needed in the states Trifecta Credit Solutions serves, and which are in place (CR §2.6, §6.7).
2. Whether monthly or per-deletion billing fits Trifecta's sales channels, given the CFPB order's list and the state texts (CR §2.1, §2.9).
3. Whether any sale or consultation happens by phone, which decides the TSR report rule (CR §6.7).
4. Whether a click-to-accept on the link counts as the signed CROA contract, or only a full e-signature does.
5. How "business day" is counted for the 3-day cancellation (§10.1 uses Monday to Friday without federal holidays).

**Funding fees and products**

6. Whether an engagement agreement signed before closing with a fee payable after funding "assesses" an advance fee under Florida 559.9614, Georgia 10-1-393.18 and Kansas, and under Florida 687.141 for cards and lines [CD 6].
7. Whether a client fee plus a lender commission on one deal is allowed in each state, and what Trifecta discloses [CD 7; DL 1].
8. Whether an SBA deal can carry any client fee, given Form 159 and 13 CFR 103 [CD 8; DL 2].
9. The allowed fee basis for card products; the CRM avoids approved limits (CD §5.1).
10. Fee rules and broker licences for personal and consolidation loans, by state [CD 10; DL 3, 7].
11. Which products and states need broker registration (CT, VA, TX, MO, CA) [CD 1–3; DL 5, 6].
12. Cancellation and refund terms that keep "nothing upfront" true [CD 9].

**Ashley and lenders**

13. Ashley's status and any registration she needs, whether the 60/40 split is allowed per state, her share and access on files in flight, and the prospect-protection and non-circumvention terms involved [CD 4; DL 10].
14. Review of each lender agreement before signing, and the E&O coverage lenders accept [DL 9, 11].
15. What New York's broker duties need in practice, including transmission evidence [DL 8; CD 24].

**Data and consent**

16. Whether the Safeguards Rule covers Trifecta Funding and Credit Solutions, who the Qualified Individual is, whether the 5,000-consumer exception applies, and the written program needed [CD 19; DL 12].
17. Wording for each authorization in §7 [CD 21; DL 13].
18. Whether forwarding a client's report to lenders or to Ashley makes Trifecta a reseller or a consumer reporting agency [CD 21].
19. What happens to data already sent when a client revokes consent [DL 14].
20. The retention schedule in §6, and IRS rules for tax returns [CD 22].
21. The breach-notice matrix for the incident register [CD 23].
22. Whether credit repair consent and data may be used for funding offers, and with what disclosure [CD 16].

**Marketing and messages**

23. Which status texts fit the approved GHL campaign, and which must move to email [CD 14].
24. Which claims are safe about approvals, speed, rates and lender relationships [CD 13; DL 16].
25. Whether business credit services touching a personal file make Trifecta a credit repair organization, and the D-U-N-S and auto-renewal wording [CD 17, 18].
26. Whether a Military Lending Act check is needed for personal loans [CD 29].

## Renan's answers (2026-10-09)

Approved as written, with every recommended default in "Decisions for Renan" (two client accounts; phases F1–F4 before the automation engine; the vault in Trifecta; Dave as staff with money and vault grants; Ashley as a partner limited to assigned deals with grants ending at close or an end date; the 40% split on collected fees; 10% of the disbursed amount, editable, with no automatic fee on SBA, card products or lenders that bar it; Authorize.net for both businesses; GHL texts for status, documents, stips and appointments only; SmartCredit by file import and a partner-API request to ConsumerDirect; the brief's products first; credit repair charged after each service with no monthly plan for now; apply first to programs with no published volume minimum; the threshold defaults as labelled assumptions; the retention periods with counsel confirming).

### Correction (Renan, 2026-10-09, supersedes Decisions 4–6 above)

- **Dave Burgio is Renan's business partner:** he is an **owner** of the funding and credit accounts, with full access (money, vault, settings), not staff with grants.
- **Ashley is removed entirely.** Trifecta handles every lender submission itself. No partner lane, no partner role, no partner login, no 40% split, no payouts owed to a partner. The client fee and lender commissions are 100% Trifecta's.
- Everything the spec built around the partner (the `partner` role and its functions, partner grants, split fields, "payouts owed", partner RLS tests) is dropped from scope.

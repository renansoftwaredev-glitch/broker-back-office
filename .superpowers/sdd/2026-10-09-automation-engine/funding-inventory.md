# Funding inventory (EN631)

Date: 2026-11-06. Code read at feat/automation-engine 4a95eeb7 in the Lane 1 worktree. Read-only: no server, test or lock was run, so every "tested" below means a test file exists, not that it passed today.

Sources read: the funding spec (`docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md`), `src/lib/funding/`, the funding actions in `src/lib/actions/`, the funding pages and components, the funding definers (newest bodies), the funding pack (`packs/overlays/funding.json`, v17), the test lists, the funding plan ledger (`AI CRM Platform\.superpowers\sdd\2026-10-09-funding-credit-pack\progress.md`), this ledger's progress.md, `design/direction.md`, `design/audit-2026-10-15/audit.md` and the screenshots in `design/built/98-3/` and `design/audit-2026-10-15/`. Binding memories: funding-go-direct, funding-offer-policy, credit-repair-hold, deliver-what-we-promise, three-goals, sell-build-to-order, ux-priority.

Short paths: `DEAL` = `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx`; `FUND` = `src/app/(app)/clients/[clientId]/funding`; `MIG` = `supabase/migrations`.

---

## 1. Who uses the funding side and for what

**The agency: owners and admins (Renan, Dave as owner per FR1).**
- Read Funding HQ first: vault alerts, state deadlines (Mark as done / Does not apply), stuck files, lender upkeep, then the numbers and the lender scorecard (`FUND/(hq)/page.tsx:36`).
- Run the lender side: add lenders, load the 19 researched programs, record agreements with their commission rules, criteria per product, pause and offboard (`FUND/lenders/`).
- Apply to lender programs from the program hub, with copy-ready answers and the broker kit (`FUND/programs/page.tsx`, `src/lib/actions/programs.ts:102`).
- Keep the broker profile and its insurance date (`FUND/profile/page.tsx`).
- Set money and vault grants for staff (`settings/access`), the default client fee (`settings/fees`), publish authorization texts (owners only, `settings/authorizations`), keep registrations (`settings/registrations`), read the vault log (`settings/vault-log`).
- Agency level: state rules (`/agency/state-rules`) and the incident register (owners, `/agency/incidents`).
- Run referral partners: add partners, confirm referral claims, approve and pay commission lines, year-end statements (`FUND/partners/`).

**Staff (funding processors).** They reach only clients they are assigned to.
- Work a file on the deal page: request documents (the client link), review uploads (only with the vault grant, FR32), fill review fields by hand from statements, read the readiness card and the lender match.
- Package a file per lender (package_check), download each document (logged, fresh MFA, reason), copy the answers, submit on the lender's own portal or mailbox, then Mark submitted (`src/lib/actions/submissions.ts:78`, `:104`).
- Record the lender's answer, stips and offers; ask the client for a stip; publish an offer behind the disclosure gate (`src/lib/actions/offers.ts:77`, `:146`, `:206`, `:269`).
- Mark funded. Only holders of the money grant see or type the fee rate and see the Money section (`src/lib/actions/money.ts:78`).
- Send a status update (engine Task 72, status-only text or email) (`DEAL:595`).

**The client business (the applicant).** No login. One private link per deal, `/d/<token>`, valid 14 days.
- Tick each authorization box and press one Confirm (data sharing, credit pull, application per lender and product, fee terms, texts, privacy notice).
- Upload each requested document (PDF, JPG, PNG, HEIC, 25 MB each); see Needed, Received, Accepted or "Please replace".
- Open an offer's disclosure first, then accept or decline it there. Acceptance itself happens with the lender.
- Receive status updates by text or email (status-only); document, stip and offer messages are sent by staff by hand (see §3).

**Referral partners (ISOs, accountants, agencies, past clients).** Partner portal `/partners/<code>/` by email sign-in link.
- Refer a business (form or referral link), follow each referral's status, sign the agreement and W-9 (the TIN goes to the vault), see earnings and download a statement. Commission only when "Earns commission" is Yes (default No, EN212b).

**Lenders.** No access to the CRM. Their people are contacts tagged `lender_contact`. Everything to and from a lender goes through staff on the lender's own portal or by email.

**Ashley.** No role. The spec correction of 2026-10-09 removed the partner lane, split and login. The memory funding-go-direct says she still submits some files today on a 60/40 split. The CRM has no way to record such a file's share (FR51: offer a one-line partner share only if Renan asks).

---

## 2. Every feature

State words: **Built, tested** (a unit, integration, pgTAP or e2e file covers it); **Built, thin tests** (only unit or pgTAP, no screen test); **Partly built**; **Spec, not built**; **Not in spec** (missing, and a funding desk would expect it).

### 2.1 Files, intake and the client link

| Feature | What it does | Where | State | Tests |
|---|---|---|---|---|
| Funding pack | 6 pipelines (business funding 14 stages, personal funding 12, business credit 10, renewals 5, nurture 3, lender programs 11), 38 deal fields, stage checklists, compliance flags. Internal pack (FR33). | `packs/overlays/funding.json` | Built, tested | `tests/unit/packs/*`, pack content tests |
| New deal from Funding HQ | Starts a business funding file from the header. | `FUND/(hq)/page.tsx:147` | Built, tested | `tests/e2e/funding-hq.spec.ts` |
| Partner referral intake | Referral form and link, claims queue, owner confirms, deal shows "Referred by". | `src/app/(public)/partners/[code]/refer`, `DEAL:360` | Built, tested | `tests/e2e/partners.spec.ts`, `tests/integration/partner-referrals.test.ts` |
| Inbound webhook intake | Generic signed inbound hook creates contacts. No funding application mapping. | `src/app/api/hooks/in` | Partly built | engine tests |
| Online application form | A public form where the owner enters business and owner facts, SSN, DOB, ownership and signs. | none | Not in spec (spec §12: "staff entry") | — |
| Client document link `/d/` | Token hash only, 14 days, noindex, no-referrer, frame-ancestors none, one Confirm for all boxes, uploads encrypted in the browser. | `src/app/(public)/d/[token]/page.tsx`, `src/components/funding/link-page.tsx` | Built, tested | `tests/e2e/document-link.spec.ts`, `tests/integration/document-link.test.ts`, `supabase/tests/document_links.test.sql`, `link_tokens.test.sql` |
| Staff side of the link | Request documents and authorizations, review (accept or replace), turn off, record a revocation. Link shown once with Copy. | `src/components/funding/link-panel.tsx`, `src/lib/actions/links.ts:161`, `:228`, `:252`, `:269` | Built, tested | same as above |
| Authorization texts and records | Versioned texts (owners publish), append-only records with IP, user agent, scope; revocation withdraws earlier grants (FR25); 5-year keep (FR26). | `settings/authorizations`, `src/lib/actions/authorizations.ts:30` | Built, tested | `tests/e2e/authorizations.spec.ts`, `supabase/tests/authorizations.test.sql` |
| Attestation lock | Client-stated revenue and income lock once attested; a change needs a new attestation. | MIG `20261009172644_authorizations.sql` | Built, tested | `supabase/tests/authorizations.test.sql` |
| Documents-missing reminder | A staff task "Documents still missing: N of M" that stays true (FR30). | MIG `20261009215708_document_link_review_reminder.sql` | Built, tested | `tests/e2e/document-link.spec.ts` |
| Automatic document reminders | Emails day 1, 3, 7 until complete (spec §7). | none (EN1 keeps them staff tasks) | Spec, not built | — |
| Secure vault | AES-256-GCM per file, KEK outside the DB, browser encrypt and decrypt, context AAD, values (SSN, ITIN, EIN, DOB, account) with last 4, step-up MFA and reason to open, access log, 20-an-hour alert. | `src/lib/vault/`, `src/components/funding/vault-panel.tsx`, `vault-open-dialog.tsx`, `src/lib/actions/vault.ts:49`, `:111`, `:162` | Built, tested | `tests/e2e/vault.spec.ts`, `tests/integration/vault.test.ts`, `supabase/tests/vault.test.sql` |
| Retention and disposal | Daily disposal job, orphan pass, removals watch. | `src/app/api/vault`, MIG `*vault_dispose*`, `*vault_orphans*` | Built, tested | `supabase/tests/vault_dispose.test.sql`, `vault_removals*.test.sql`, `tests/unit/api/vault-dispose-route.test.ts` |
| Legal hold | Owner hold stops disposal. | DB only; no screen | Partly built | `supabase/tests/vault.test.sql` |
| Vault access log screen | Who opened which item, when, why, refusals. Owners and admins. | `settings/vault-log` | Built, tested | `tests/e2e/vault.spec.ts` |
| SSN and card guard | Rejects SSN, ITIN and card numbers in free text (CR020); the GHL import strips them. | `src/lib/funding/sensitive.ts:115`, MIG `20261009110510_sensitive_guard_v2.sql` | Built, tested | `tests/unit/funding/sensitive.test.ts`, `supabase/tests/sensitive_guard.test.sql` |
| Claims and tool-word check | Blocks promises ("guaranteed", "pre-approved") and AI or tool names in client copy. | `src/lib/funding/claims.ts:90` | Built, tested | `tests/unit/funding/claims.test.ts` |

### 2.2 Pre-qualification and readiness

| Feature | What it does | Where | State | Tests |
|---|---|---|---|---|
| Readiness checklist | Personal and business lanes, "N of M ready", blockers with fixes, the fixed label, staleness after 30 days. On business funding, personal funding and business credit deals and the contact page. | `src/lib/funding/readiness.ts:103`, `src/components/funding/readiness-card.tsx`, `DEAL:445` | Built, tested | `tests/unit/funding/readiness.test.ts`, `tests/e2e/submissions.spec.ts` |
| Tradelines | Per-vendor tradelines, claimed vs verified bureaus, expected-by date, Tier 2 lock after 2 verified. | `src/components/funding/tradelines-panel.tsx`, `src/lib/actions/tradelines.ts:58` | Built, thin tests | `tests/unit/actions/tradelines.test.ts`, `supabase/tests/tradelines.test.sql`; no e2e |
| Soft-pull credit check | Pull a consented soft credit report by API. | none (research only, ledger line 653) | Not in spec | — |
| Bank statement analysis | Read statements into average deposits, NSFs, negative days, positions. | none; staff type the review fields | Not in spec (spec §4.1: "entered by hand") | — |

### 2.3 Lenders and programs

| Feature | What it does | Where | State | Tests |
|---|---|---|---|---|
| Lenders list | Tabs Working with / Not applied / Paused, search, Add a lender, Load the programs. | `FUND/lenders/(list)/page.tsx` | Built, tested | `tests/e2e/lenders.spec.ts`, `supabase/tests/lenders.test.sql` |
| Lender page | Details, criteria per product with source and date, agreements with terms "not stated" when blank, agreement files, commission rules (money), Mark as applying, Pause and Offboard in ⋮. | `FUND/lenders/[lenderId]/page.tsx` | Built, tested | `tests/e2e/lenders.spec.ts`, `tests/integration/lenders.test.ts` |
| Lender's own files and numbers | This lender's submissions, funded deals and commissions on its page. | none (only the HQ scorecard row) | Not in spec | — |
| Program directory and hub | 19 researched programs, gates with source and date, Open now / Gates not published / Not yet, gap in words, application pack with Copy, masked last 4 behind step-up, per-file broker kit, Mark submitted with follow-up. | `FUND/programs/page.tsx`, `src/lib/funding/programs.ts:154`, `program-directory.json` | Built, tested | `tests/e2e/lenders.spec.ts`, `tests/unit/funding/programs.test.ts` |
| Broker profile | Legal facts, insurance, computed figures (months in business, funded 30/90 days, submissions, relationships). | `FUND/profile/page.tsx`, `src/lib/actions/programs.ts:82` | Built, tested | `tests/unit/actions/programs.test.ts` |
| Lender matching | Pure rules: Fits, Excluded (first failing rule in words), Unknown; paused never match; next lenders after a decline. | `src/lib/funding/match.ts:176`, `src/components/funding/lender-match-panel.tsx` | Built, tested | `tests/unit/funding/match.test.ts`, `tests/e2e/submissions.spec.ts` |
| Lender API submission | Send a file by API. | none (out of scope until an API is verified) | Out of scope by decision | — |

### 2.4 Submissions, stips and offers

| Feature | What it does | Where | State | Tests |
|---|---|---|---|---|
| package_check | Refuses with words and a task: lender not usable, data sharing, credit pull type, application per lender and product, fee terms, SBA Form 159. | MIG `20261011004306_lender_hub_gate.sql` (package_check), `src/lib/actions/submissions.ts:60` | Built, tested | `supabase/tests/submissions.test.sql`, `tests/e2e/submissions.spec.ts` |
| Packaging | Portal or email package; stacking acknowledgement (CR022); per-document logged download; cover note for the person's own mailbox; no attachments sent by the CRM. | `src/components/funding/package-dialog.tsx`, `submissions-panel.tsx` | Built, tested | `tests/e2e/submissions.spec.ts` |
| Mark submitted | Records exactly the documents and answers sent, moves the deal to Submitted, sets the follow-up. | `src/lib/actions/submissions.ts:104` | Built, tested | same |
| Lender decisions | Status chain, decline reason codes, withdraw, clocks (submit to decision, offer to funded). | `src/lib/actions/offers.ts:77`, `src/lib/funding/offers.ts:197` | Built, tested | `tests/integration/offers.test.ts`, `tests/unit/funding/offers.test.ts` |
| Stips | Add, edit, delete while only asked, ask the client on the link. | `src/components/funding/stips-list.tsx`, `src/lib/actions/offers.ts:108`, `:146` | Built, tested | `tests/e2e/submissions.spec.ts` |
| Offers and comparison | Lender figures as stated, "Total cost (computed)", side-by-side table when 2+ offers. | `src/components/funding/offer-form.tsx`, `offer-comparison.tsx`, `src/lib/funding/offers.ts:42` | Built, tested | `tests/unit/funding/offers.test.ts` |
| Disclosure gate | An offer reaches the client only with the lender's disclosure or a reason (bank financer, over threshold, small provider, no state rule); client opens the disclosure before choosing. | MIG `20261013182135_link_tokens_2.sql:153` (offer_publish), `src/app/(public)/d/[token]/offers/route.ts` | Built, tested (with gaps, §5) | `tests/e2e/submissions.spec.ts`, `supabase/tests/submissions.test.sql` |
| Structured offer pricing | Factor rate, estimated APR, cost per dollar, daily or weekly payment as numbers. | none (rate is free text) | Not in spec | — |
| Funding-specific engine triggers | "Submission status changed", "document received", "offer chosen", "stip overdue". | none in `src/lib/automation/catalog.ts` | Not in spec | — |
| Funding workflow templates | Doc chase, stip chase, decline to nurture, renewal outreach. | pack has only shared templates (Partner referral received, Review request, Estimate follow-up, Subscription renewal reminder, Yearly plan renewal notice) | Not in spec | — |

### 2.5 Funded, money, commissions and renewals

| Feature | What it does | Where | State | Tests |
|---|---|---|---|---|
| Mark funded | Needs the funding confirmation in the vault (CR025) and the accepted submission; moves to Funded; creates the fee line, the commission, late-payout, clawback and renewal tasks. | MIG `20261011025921_plans_final_fixes.sql:23`, `src/components/funding/mark-funded-form.tsx` | Built, tested | `tests/e2e/funding-money.spec.ts`, `supabase/tests/funding_money.test.sql` |
| Client fee | Default rate per client (FR59, audited), editable per deal; no line for SBA, cards, lender bars fee, never submitted. | `settings/fees`, `src/lib/actions/money.ts:113`, `:133` | Built, tested | `tests/e2e/funding-money.spec.ts`, `tests/unit/funding/money.test.ts` |
| Fee to invoice | "Invoice this fee" makes a draft invoice on the client's default provider (Authorize.net). | `src/components/funding/money-section.tsx:110`, `src/lib/actions/payments.ts` (invoiceFee) | Built, tested | `tests/integration/invoice-money.test.ts` |
| Lender commission | Expected from the agreement's rule (rate, basis, payout days) or "not stated"; record payout and variance; late after 5 business days. | `src/lib/actions/money.ts:162`, `money-section.tsx` | Built, tested | `tests/e2e/funding-money.spec.ts`, `supabase/tests/funding_money.test.sql` |
| Clawbacks and returns | Clawback window task, clawback events, returned commission. | `src/lib/actions/money.ts:176`, `:190` | Built, tested | `supabase/tests/funding_money.test.sql` |
| Commission statement import | Load a lender's monthly statement and match lines to deals. | none | Not in spec | — |
| Split or multi-payment commissions | More than one commission row per deal (upfront plus trail, renewal). | `commissions` is one row per deal | Not in spec | — |
| Referral partner commissions | Commission lines from paid fees, approve, cancel, catch up, adjust, payout, void, year-end statement. | `FUND/partners/commissions/page.tsx`, `src/lib/actions/commissions.ts:76`–`:155` | Built, tested | `supabase/tests/partner_commissions.test.sql`, `tests/unit/partners/commissions.test.ts` |
| Internal rep commissions | Pay Trifecta's own closers or processors per funded deal. | none | Not in spec | — |
| Renewal check | A task "Check renewal for X" on the agreement's renewal date, or "Set the renewal check date" today. | MIG `20261011025921_plans_final_fixes.sql:219`, `:221` | Partly built | `supabase/tests/funding_money.test.sql` |
| Renewal deals | A renewal file in the renewals pipeline with its own fee and commission. | renewals pipeline exists; no deal is created; Mark funded refuses it (§3 step 10) | Partly built | — |
| Paydown tracking | Balance paid down, renewal eligibility (for example at 50%). | none | Not in spec | — |

### 2.6 Oversight, compliance and the business

| Feature | What it does | Where | State | Tests |
|---|---|---|---|---|
| Funding HQ | Needs you, at most 4 tiles, lender scorecard, funded this year. | `FUND/(hq)/page.tsx`, `src/lib/funding/hq.ts` | Built, tested | `tests/e2e/funding-hq.spec.ts`, `tests/unit/funding/hq.test.ts`, `supabase/tests/funding_hq.test.sql` |
| Stuck files | Over 7 days in a stage, no decision after turn time or 3 business days, documents incomplete after 7 days, stip overdue, offer expiring in 2 days. | `src/lib/funding/hq.ts:76` | Built, tested | `tests/unit/funding/hq.test.ts` |
| Lender scorecard | Sent, approved, offers, funded, withdrawn, days to decision and funding, stips per deal, decline reasons. Year to date only. | `src/lib/funding/hq.ts:142` | Partly built: no commission expected vs paid, days late or clawback rate (spec §9.3); no period choice | `tests/unit/funding/hq.test.ts` |
| Lender upkeep | Last contact (from activity on lender contacts), next review, volume minimum, insurance expiry. | `src/lib/funding/hq.ts:175` | Built, tested | same |
| Agency HQ flag | "Funding files stuck" on Agency HQ. | `src/lib/hq/flags.ts` | Built, tested | `tests/e2e/funding-hq.spec.ts` |
| State rules | 11 states with law, products, threshold, last verified; owners load and edit. | `/agency/state-rules`, `src/lib/funding/state-rules.json` | Built, tested | `tests/unit/funding/rules.test.ts`, `supabase/tests/funding_rules.test.sql` |
| State deadlines | Registration and annual report dates on Agency HQ and Funding HQ; Mark as done, Does not apply. | `src/lib/funding/deadlines.ts`, `src/components/funding/deadlines.tsx` | Built, tested | `tests/e2e/deadlines.spec.ts`, `supabase/tests/state_deadlines.test.sql` |
| Registrations | Per client: state, kind, number, status, renewal, bond. Not read by package_check (FR36). | `settings/registrations` | Built, thin tests | `supabase/tests/funding_rules.test.sql` |
| Incident register | Breach notice dates by recipient (FTC, FL, CA, NY, TX). Owners only. | `/agency/incidents`, `src/lib/funding/incidents.ts:89` | Built, thin tests | `supabase/tests/funding_rules.test.sql` |
| Money and vault grants | Per staff member per client; audited. | `settings/access`, `src/components/funding/grants-form.tsx` | Built, tested | `supabase/tests/access.test.sql`, `tests/e2e/funding-hq.spec.ts` |
| Lender hub plan gate | Lenders, matching, submissions, offers and commissions need the `lender_hub` module (PL001). | `src/lib/plans/entitlements.ts`, MIG `20261011004306_lender_hub_gate.sql` | Built, tested | `supabase/tests/lender_hub_gate.test.sql` |
| Agency-client cross-sell into Trifecta Funding | Refer an agency client's business into Trifecta Funding with its opt-in and the relationship disclosed (FR80). | none | Not in spec | — |
| Funding demo | "Trifecta Funding (Demo)" with fictional lenders, sealed placeholder documents, one funded deal, one stuck deal. | `scripts/seed-demo.ts` | Built, tested | `tests/unit/scripts/demo-data.test.ts` |
| Credit repair (F4) | CROA agreements, charges after work, dispute rounds and clocks, SmartCredit import, graduation. | none (Tasks 30–34) | Spec, not built: on hold (FR55, memory credit-repair-hold) | — |
| Partner lane for Ashley | Partner role, split, payouts owed. | none | Dropped by Renan (spec correction 2026-10-09; FR51) | — |

---

## 3. Every flow, end to end (business funding)

**1. First lead.** Staff press New deal on Funding HQ or the board, or a referral partner refers the business and an owner confirms it. GHL import also brings contacts. Breaks: there is no online application. Staff type every intake field and the owner's identity numbers into the vault. The deal's value and "Amount requested" are two separate figures.

**2. Pre-qualify.** Staff fill product, amount, months in business, stated revenue and credit range. The matching panel shows Fits, Excluded and Unknown. The readiness card shows blockers. Breaks: the credit range is client-stated only; there is no soft pull. The match list shows all 20 lenders, 17 of them "Not applied yet", each with "Missing: criteria … not entered" (screenshot `built/98-3/31-funding-deal-1440.png`).

**3. Documents.** Docs Needed adds the stage checklist tasks. Staff press Request documents; the link is shown once with Copy. The client ticks the boxes, presses Confirm, uploads. Staff accept or ask to replace. The "Documents still missing" task stays true. Breaks:
- Staff send the link from their own email or phone: the message is a staff task, never sent by the system (EN1; `src/lib/funding/templates.ts:95`).
- No automatic reminders. If the link is lost, the only way is to turn it off and make a new one.
- Uploads do not close the stage checklist tasks ("Collect the operating agreement" stays open).
- The deal does not move to Docs Complete by itself.
- Review fields (deposits, NSFs, negative days, positions) are typed by hand from the statements.

**4. Matching and packaging.** Staff pick a lender and product. package_check names each missing item and adds a task for it. The package lists answers with Copy and documents to download one by one, each a logged vault open with fresh MFA. Breaks: staff re-type every answer into each lender's portal, or send from their own mailbox. There is no bulk "send to these 3 lenders".

**5. Submitted.** Mark submitted records the documents and answers used, moves the deal to Submitted and sets a follow-up task at the lender's turn time. This step works with no workaround inside the CRM.

**6. Decisions and stips.** Staff record each lender's answer from its email or portal: status, decline code, stips. "Ask the client" puts a stip on the open link. After a decline the deal names the next lenders that fit. Breaks: every answer is typed by hand; nothing reads lender emails. The deal does not move to Decisions In by itself. Asking a stip on a link that already exists returns no link (`src/lib/actions/offers.ts:56`), so staff must tell the client to reopen a link they may no longer have.

**7. Offers.** Staff type the lender's figures, attach the lender's disclosure (or pick a reason), and publish. The client opens the disclosure, then accepts or declines on the link. Staff then mark the submission accepted. Breaks: "Your offer is ready" is never sent by the system, by design (FR80): it is a staff task. Pricing is free text, so the comparison cannot rank by cost per dollar or APR. The deal does not move to Offer Accepted by itself.

**8. Closing and funded.** Closing adds 3 checklist tasks. Staff upload the lender's funding confirmation to the vault, then Mark funded with the lender, date, funded amount and net disbursed. The database moves the deal to Funded, marks the submission funded and creates the fee line, the expected commission, the late-payout task, the clawback task and the renewal task. This works end to end (`tests/e2e/funding-hq.spec.ts`, Dave's path).

**9. Fee.** The fee line starts "To invoice". "Invoice this fee" makes a draft invoice on the client's provider. Staff send it and the payment updates the line. A paid fee feeds referral partner commission lines. Breaks: none found in the code; SBA, card and lender-bars-fee files get no line and say why.

**10. Commission.** The expected amount comes from the agreement's rule, else "not stated". Staff record the payout from the lender's statement, any clawback and any return. Breaks: one commission row per deal; no statement import; reconciliation is by hand per deal.

**11. Renewal.** Mark funded sets `renewal_check_on` and a task "Check renewal for X" (or "Set the renewal check date"). Breaks: no renewal deal is created in the renewals pipeline. A deal in the renewals pipeline cannot be marked funded (`MIG/20261011025921_plans_final_fixes.sql:23`, pipeline check for business and personal funding only), and lender matching runs only on business and personal funding deals (`DEAL:102`). So a renewal must be re-entered as a new business funding deal to get a fee and a commission, and the agreement's renewal rate (`src/lib/funding/lenders.ts:166`) is never used. Nothing tracks paydown.

**12. Declined by all.** Staff move the deal to a lost stage. Nurture is a separate pipeline with no automatic deal or reapply date.

Personal funding follows the same path, marked funded at Decisions In. Business credit is a tracker (tradelines, bureau scores) that feeds the readiness card.

---

## 4. Every screen

Direction rules used (`design/direction.md`): one PageHeader with a sentence and one primary action; "Needs you" first; stacked rows on a phone; chips with words; plain words; WCAG 2.2 AA.

| Screen | Route | What it shows | Empty, loading, error | Mobile | Weaknesses |
|---|---|---|---|---|---|
| Funding HQ | `FUND` | Needs you (vault alerts, deadlines, stuck files, upkeep), 4 tiles, lender scorecard, funded this year. Shot `built/98-3/30-funding-hq-1440.png`, `-390.png`. | Empty sentence for Needs you; `loading.tsx` skeleton; shared `(app)/error.tsx`. | Stacked; e2e checks 375 px and axe. | No view of open files by stage or amount, no "my files", no renewals due list. "Nothing yet: Commissions late · Fees collected … ·" is one hard sentence. Scorecard is year-to-date only and has no commission columns. In the 390 shot the pinned "New deal" bar covers the upkeep card (check live that the page leaves room for it). Partial figures past 1,000 files (§5). |
| Funding deal | `DEAL` | Header with Mark funded, stage rail, details, signing, custom fields, readiness, Lenders (submissions, comparison, match), Money, Tradelines, Documents (link and vault); tasks, appointments, invoices, history. Shots `31-funding-deal-1440.png` (5,045 px tall), `31-funding-deal-390.png` (7,311 px). | Each card has its own empty line ("No submissions on this deal yet …"); `loading.tsx`; shared error page. | One column; very long. | The page is the same at every stage: the next job (documents at Docs Needed, offers at Decisions In) is not first. Documents sit at the very bottom. The match list repeats 17 "Not applied yet" lenders with the same "Missing" line. Readiness reads "0 of 6 ready" with a list of "not entered yet". 32 empty fields behind a button. The demo deal sits in Closing with no submission, which the flow allows (stages and submissions are not tied). |
| Lenders | `FUND/lenders` | Tabs with counts, search, Add a lender, Load the programs. Shots `32-funding-lenders-1440.png`, `32b-…-not-applied-*.png`. | Tab empty states; `loading.tsx`. | DataList rows. | "Not applied" (17) repeats the Programs page. "not stated" for channel and turn time reads as missing data. |
| Lender page | `FUND/lenders/[lenderId]` | Status chip and one next step, details, criteria, agreements, files, commission rules (money). Shots `33-funding-lender-1440.png`, `33b-…-menu-1440.png`. | "No agreement recorded yet", "No criteria entered yet"; `loading.tsx`. | Stacked cards (`33-funding-lender-390.png`, 1,340 px). | No list of this lender's files, funded volume, commissions or scorecard. "Not stated yet: partner manager, backup contact, channel, portal …" is a long sentence. |
| Programs | `FUND/programs` | Your figures, tabs Open now / Gates not published / Not yet, search, table with Start the application. Shots `34-funding-programs-1440.png` (1,681 px), `-390.png` (3,465 px), `34b-…-details-1440.png`. | "Open now 0" tab; `loading.tsx`. | Long list at 390. | "Start the application" 16 times at equal weight. Each row's "Not applied yet — see how to join" links back into this page. "Your figures" is one dense sentence. No last-verified date in the row. |
| Broker profile | `FUND/profile` | Form plus computed figures. Shot `audit-2026-10-15/35-funding-profile-*.png`. | `loading.tsx`. | Single column. | Computed figures in one sentence (audit P3). The vault values (EIN, owner SSN, DOB) and the broker kit live elsewhere. |
| Partners, partner, commissions | `FUND/partners`, `[partnerId]`, `commissions` | Partner list, a partner's referrals and documents, commission lines by state. Shots `36`–`38-*`. | Empty states present; `loading.tsx`. | e2e checks 390. | The best funding pages (audit). Two stacked notices above the list; "Add a partner" form also open below the table. |
| Settings: Access, Fees, Authorizations, Registrations, Vault log | `/clients/[id]/settings/...` | Grants, default fee, authorization texts, registrations, vault log. | Non-funding clients get a plain "only for funding clients" page (Task 98-4e). | Settings layout. | Registrations are not used by any gate (FR36), so the page has no visible effect. |
| State rules, Incidents | `/agency/state-rules`, `/agency/incidents` | Rules table with details; incident form and notice dates. Shots `audit-2026-10-15/17-*`, `18-*`; `98-4/17-*`. | Loader button when empty. | Table rows open details. | Fine for owners; no link from a rule to the offers it gated. |
| Client document link | `/d/[token]` | Business name, progress chips, authorizations with one Confirm, What we need with uploads, offers with disclosure first. Shot `audit-2026-10-15/62-public-documents-390.png`. | Own `not-found.tsx` and `error.tsx`; dead link is one 404. | Tested at 320 px and 200% text. | No business logo or contact line ("questions? call …"). No status of the file ("with lenders", "offer ready"). Plain file input. Nothing says what happens after upload. |
| Partner portal | `/partners/[code]/...` | Sign-in, home, referrals, refer, documents, earnings. Shots `audit-2026-10-15/63`–`68-*`. | Clean empty states. | Tested at 390. | Model for the other public pages (audit). |

Missing screens a funding desk expects: a funding pipeline board with amounts and days in stage per file (the generic board serves it), a renewals-due list, a commissions-to-collect list across deals, a per-lender history page, a client-facing status page.

---

## 5. Bugs, risks and compliance gaps

**Compliance**
1. **MCA offers in FL, GA, KS, MO and UT skip the state disclosure rule.** `private.product_kind` maps "Merchant cash advance" and "Revenue-based financing" to `sales_based` (`MIG/20261010053620_submissions.sql:54`). Those five states list only `commercial_loan`, `open_end` and `factoring` (`src/lib/funding/state-rules.json:38`, `:73`, `:86`, `:121`, `:134`), though their notes say they cover "accounts receivable purchases". So offer_publish accepts the reason "no state rule" for an MCA to a business there (`MIG/20261013182135_link_tokens_2.sql:202`). Confirm the products with counsel, then add `sales_based` where it applies.
2. **Two no-disclosure reasons are not checked.** "Bank financer" and "small provider" pass on staff's word alone (`MIG/20261013182135_link_tokens_2.sql:177`, `:194`–`202`). An offer can reach the client without a required disclosure.
3. **Any disclosure on the deal can be attached to any offer.** The check matches only the deal and the class (`MIG/20261013182135_link_tokens_2.sql:196`–`197`), not the lender or the submission. Lender A's disclosure can go out with lender B's offer.
4. **"Over threshold" rests on a figure staff type.** `basis_amount_cents` is entered by hand (`src/lib/actions/offers.ts:200`); nothing ties it to the lender's stated amount.
5. **The fee-terms consent names no rate.** `fee_terms` has no scope keys (`src/lib/funding/authorizations.ts:41`). Mark funded takes any rate from 0 to 50% or the client default (`MIG/20261011025921_plans_final_fixes.sql:198`). The fee charged can differ from what the client agreed to, and nothing compares them.
6. **Consumer loans get an automatic 10% fee.** The no-fee rule exempts SBA and cards only (`MIG/20261011025921_plans_final_fixes.sql:102`–`107`). "Personal loan" and "Consolidation loan" (`src/lib/funding/authorizations.ts:89`) get a fee line. Charging a consumer to arrange a loan can need a state credit services or loan broker licence (spec Appendix A item 10, open with counsel). No registration kind covers it (`src/lib/funding/rules.ts:61`).
7. **No registration gate before submission.** FR36 removed it; package_check never reads registrations (`MIG/20261011004306_lender_hub_gate.sql`, package_check step 5 comment). Texas sales-based brokers (ch. 398) and Virginia and Connecticut rules are only deadline reminders. Renan's choice; listed so the spec decides it again with the facts.
8. **Consumer financial facts sit in clear deal fields.** Stated income, monthly debt and credit range for personal funding are ordinary custom fields every member of the client reads (`packs/overlays/funding.json`, fields `annual_income_stated`, `monthly_debt_stated`, `credit_range_stated`). They are not identity numbers, but they are consumer financial information under the Safeguards Rule.
9. **Link tokens in request logs.** `/d/` paths hold the token; accepted with log access limited to Renan (FR57, `docs/go-live.md`). Re-check if anyone else gets Vercel log access.
10. **A released data key plus Storage access decrypts a file without a logged open.** Accepted risk from funding Task 8, in go-live.

**Bugs and data risks**
11. **Funding HQ cuts the newest files first past 1,000.** The read is ordered by `opportunity_id` ascending under PostgREST's 1,000-row cap (`FUND/(hq)/page.tsx:55`–`60`), so a busy client loses its newest open and funded files from every tile and the stuck list. The page does warn (`:144`).
12. **Stip on an existing link returns no link.** `newLinkPath` returns null when the deal already has an open link (`src/lib/actions/offers.ts:56`–`57`); the staff task asks to send a link nobody can see again.
13. **Renewals cannot carry money.** See §3 step 11 (`MIG/20261011025921_plans_final_fixes.sql:23`; won guard `MIG/20261010164225_funding_pack_scope.sql`, keys `business_funding`, `personal_funding` only). A renewal moved to Renewed records no fee or commission.
14. **Stages and submissions drift.** Only Submitted and Funded move by themselves. A deal can sit in Closing with no submission (demo shot `31-funding-deal-1440.png`), and stuck-file timing reads the stage, not the lender status.
15. **Upload does not close the checklist.** Docs Needed tasks stay open after the client uploads the same document (checklist in `packs/overlays/funding.json`, `checklists.business_funding.docs_needed`).
16. **SBA and "established business" checklist items land on every deal** (funding ledger carry, line 50 of final-review-inputs).
17. **Funding clients carry b2b's Sales and Delivery pipelines** (`packs/base/b2b.json`); overlays cannot remove them, so the board shows 8 pipelines.
18. **The pack ships no funding workflows.** Its 5 templates include "Estimate follow-up" and "Subscription renewal reminder", which do not fit a funding broker, and no doc chase, stip chase or renewal outreach (`packs/overlays/funding.json`, `workflows`).

**Access checks looked at and found sound:** every funding definer checks client access, then `lender_hub`, then money or vault where needed (package_check, offer_publish, deal_mark_funded, fee_update, commission_record, client_fee_default_set). The TS actions add the pack check (`requireFundingClient`). Money is loaded only for money holders on HQ and the deal page.

---

## 6. Open funding carries

From the funding plan ledger (main checkout) and this ledger. "Open" means no later line closes it.

| Carry | What | Source |
|---|---|---|
| FR51 | One-line partner share for files still going through Ashley; offer only if Renan asks. | funding ledger line 297; memory funding-go-direct |
| FR55 | Credit repair Tasks 30–34 on hold; carries in `task-30-carries.md` (FR54 money side table, CR029 state registration gate). | funding ledger line 329 |
| EN1 | Document reminders stay staff tasks (no stored token), so no automatic reminders. | this ledger line 3 |
| Checklist gating | Conditional checklist items (SBA, established, self-employed, consolidation) become tasks on every deal; overlays cannot remove base pipelines. | funding ledger, final-review-inputs line 50 |
| Legal hold UI | No screen to set or lift a hold; refuse holds on disposed items. | funding ledger lines 90, 102 |
| Contact merge | Never re-point vault values or authorizations silently; re-seal or block the merge. | funding ledger lines 80, 114 |
| Funding HQ 1,000 rows | Move the tiles and stuck count into SQL. | funding ledger lines 333, 338; `FUND/(hq)/page.tsx:55` |
| Empty email label | `?? "Former team member"` blank-name pattern on the contact and lender pages. | funding ledger line 343 |
| Vault cursor | Nightly disposal cursor restarts at null; resume from the last cursor if a long failing tail is ever seen. | funding ledger line 104 |
| FR57 | `/d/` tokens in request logs; upgrade to fragment plus POST if anyone else reads logs. | funding ledger line 281; `docs/go-live.md` |
| Old links | Decide whether to turn off staging document, offer and stip links made before the EN153 fix. | this ledger line 918 |
| C348 | Phone numbers page names "GoHighLevel" for funding clients: decide label or client-facing word. | this ledger line 2440 |
| Task 36 minor | Link progress line reads "Agree: Done" when no box can be agreed, and "Choose your offer: Done" when all offers expired. | funding ledger line 390 |
| Counsel questions | Spec Appendix A (26 questions), plus fee basis for cards, consumer loan fees, MCA in disclosure states; parked for the one lawyer packet (memory lawyer-later). | spec Appendix A |

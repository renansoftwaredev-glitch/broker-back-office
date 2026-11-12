# QA-3 phase B: area 4, Get paid

App: release-1 at `137a094c`, `next start` on 3300, vendors on a dead port. Tested 2026-11-12.

### How it was run
- **Members:** `qa3-getpaid-admin@example.com` and `qa3-getpaid-staff@example.com`, made with the template's helpers; deleted at the end.
- **Records:**
  - Clients "QA3 getpaid HVAC" (id 7) and "QA3 getpaid Agency" (id 17), made with `createPackClient`.
  - QA3 contacts made with `addContact` and deals with `seedDeal`, plus one SQL insert.
  - The HVAC client's email account connected with `connectResendSender`.
  - All of these are preconditions.
- **Input:** clicks, `keyboard.type` and `press`, real `page.mouse` drags, `setInputFiles`, `selectOption`. No `fill`. `evaluate` was used only to read (clipboard, focus, scroll width).
- **Browsers and sizes:** every item in Chromium at 1440 and 390. The EDITOR items (PAY-003, 004, 048, 054) and the signature pad also in Firefox and WebKit at 1440.
- **Demo agency behaviour:** invoice and estimate email is recorded as `demo` and the flow continues. Signing email is refused, so the request stays "Not sent yet" and the signer is reached by Sign in person.

### 1. Results

| ID | Result | Run | Note |
|---|---|---|---|
| PAY-001 | PASS | Cr 1440/390 | Totals, filters by Status (focus kept), typed "Number or what it is for", typed "Made from". Staff without the money grant on the funding client see the "money permission" message; on HVAC, staff see Payments by design. F03. |
| PAY-002 | PASS | Cr 1440 | CSV of the filtered list, correct header and rows. |
| PAY-003 | PASS | Cr 1440/390, Ff, Wk | Picker focused; Continue with nobody: "Choose who the invoice is for."; typed search, Enter, pick, Continue opens the editor. F14. |
| PAY-004 | FAIL | Cr 1440/390, Ff, Wk | Lines, Add a line, Remove line, saved item, Taxed, discount; totals right after reload. F01, F16. |
| PAY-005 | PASS | Cr, Ff, Wk | Unknown code: "No coupon has that code."; QA3SAVE5 applies by Enter and by Apply; a used code: "This coupon cannot be used now…". |
| PAY-006 | FAIL | Cr 1440/390 | Split into 30% deposit plus 2 payments works and Mark as sent makes the 3 parts; Repeat preview works. F02. |
| PAY-007 | PASS | Cr 1440/390 | Save draft notice; Send and Save and send say "was sent by email." (demo); /i shows the invoice. |
| PAY-008 | PASS | Cr 1440/390 | Send as estimate: "EST-0001 was sent by email."; /e shows Accept and Decline. |
| PAY-009 | PASS | Cr 1440/390 | Change keeps lines, coupon, discount and terms; new price after reload (F01 applies). |
| PAY-010 | PASS | Cr 1440/390 | Send again (⋮ of an open invoice): sent (demo). |
| PAY-011 | PASS | Cr 1440/390 | Copy link: clipboard holds `/i/<token>`; the page opens with no session. |
| PAY-012 | PASS | Cr 1440/390 | Make a copy: new draft with the same 3 lines. |
| PAY-013 | PASS | Cr 1440/390 | "…is marked as sent. No message went to the customer."; Due. |
| PAY-014 | PASS | Cr 1440/390 | Asks first; "…is void."; Void after reload. |
| PAY-015 | PASS | Cr 1440/390 | Asks first; "The draft … was removed."; gone after reload. |
| PAY-016 | PASS | Cr 1440/390 | Amount prefilled with what is due; Check, note; "$100.00 recorded."; Partly paid; listed in Transactions. |
| PAY-017 | PASS | Cr 1440/390 | ⋮ "Remove the $100.00 payment…" asks first; balance back; timeline "recorded by mistake". |
| PAY-018 | PASS | Cr 1440/390 | "Repeats every month · next due…" → Stop repeating (asks first) → "Repeated every month · stopped". |
| PAY-019 | PASS | Cr 1440/390 | Extend: "now valid until…"; Copy link opens /e; Withdraw asks first, row Withdrawn. |
| PAY-020 | VENDOR | Cr 1440/390 | "Connect a payment provider to send a payment link." |
| PAY-021 | VENDOR | Cr 1440/390 | Precondition `seedSubscription`. Cancel says "Stripe is not connected, so this cannot be cancelled there…". |
| PAY-022 | PASS | Cr 1440 | Precondition: deal by SQL. Shows only the deal's invoice. |
| PAY-030 | PASS | Cr 1440/390 | Create proposal, then Edit proposal; staff see no section. |
| PAY-031 | PASS | Cr 1440/390 | Prefill; typed figures; a bad figure gives an error; tools; typed test date; options; note; kept after reload; no funding industry offered. F10. |
| PAY-032 | PASS | Cr 1440 | Demo deal 141, never saved: typed 90 kept, wage filled 22.00; Stop works. |
| PAY-033 | PASS (v1) / VENDOR (v2) | Cr 1440/390 | Precondition: offer links set by SQL, then restored (F13). v1: "Sent version 1.", link shown, prospect sees the note. v2 refused (F09). |
| PAY-034 | PASS | Cr 1440/390 | Copied link equals the field; Turn off gives 404 "Link not active…"; New link gives 200; old link stays 404. |
| PAY-040 | PASS | Cr 1440/390 | Status + Apply gives `?status=signed`; Clear filter returns to all. |
| PAY-041 | VENDOR | Cr 1440/390 | Template: 1 choice + Send. One-off: PDF, 2 signers, Move up, days. Without the tick: "Confirm the document is not one…". Request made; email refused. F04, F05. |
| PAY-042 | VENDOR | Cr 1440/390 | "Saved, but the email has not gone yet…" (F05). |
| PAY-043 | PASS | Cr 1440/390 | Void with Why typed: Status Voided, reason shown. |
| PAY-044 | VENDOR | Cr 1440/390 | Replacement takes the same place in the order; its email refused. |
| PAY-045 | PASS | Cr 1440/390 | Open signing page, consent, typed field, typed name, signature drawn by mouse ("Drawing ready."), "Thank you for signing"; signer 2 sees signer 1's fill; Status Signed. |
| PAY-046 | PASS | Cr 1440/390 | Signed copy downloads (15 KB) with its SHA-256; staff without the vault grant see "Ask an owner for the signed copy." |
| PAY-047 | PASS | Cr 1440 | Leaves the list and Send for signature. F12. |
| PAY-048 | PASS | Cr 1440/390, Ff, Wk | PDF pages render; 2 photos give "Made a 2-page PDF…"; saved contract choice works; "Write it here" deferred. F04, F11. |
| PAY-049 to 053 | DEFERRED | – | Writer, QF-5. |
| PAY-054 | PASS | Cr 1440/390, Ff, Wk | Mouse drag of Signature, Text (label typed), Date signed, and signer 2 onto page 2 with the wheel mid-drag (Cr and Ff); pointer move 15 → 24.2; arrows; Add field then Delete. Kept after reload. WebKit drag unproven (harness). F15. |
| PAY-055 | PASS | Cr 1440/390 | Saves to `?saved=1`; listed; offered in sends. |
| PAY-056 | PASS | Cr 1440/390 | Reopened template draws its PDF with the fields in place. |
| PAY-057 | PASS | Cr 1440/390 | Template, typed search, 3 ticked, typed hours, "Will get the document 2… skipped 1", progress page. F06. |
| PAY-058 | PASS | Cr 1440/390 | Pause and Resume words right; Show filters work. |
| JOB-PAY-1, 2 | BLOCKED | – | Vendor dead port; nothing a person starts. |
| JOB-PAY-3 | BLOCKED (send) | Cr 1440 | Precondition: next day set by SQL. The hourly database job made INV-0049 at 10:11; the engine tick never reaches the app here, so it stays queued. |
| JOB-PAY-4 | BLOCKED | Cr 1440/390 | First batch ran at Send ("Not sent: A demo client sends nothing"); later batches, reminders and expiry need the engine tick. |

### 2. Findings

All screenshot paths are under `shots\getpaid\`.

- **GETPAID-F01 · Broken · PAY-004, PAY-009 · contact page invoice editor**
  - Steps: New invoice (or ⋮ Change on a draft), click "Line 1: price", type, press Enter.
  - What happens: the dialog closes and "INV-0043 was sent by email." The invoice is open and the email recorded.
  - Scope: the same for "what it is", "quantity" and "Title", in Cr, Ff and Wk, at 1440 and 390. Once in Chromium, on a Change with a coupon applied, Enter did nothing.
  - What should happen: Enter never sends.
  - Screenshots: `f01-1440-enter-new-invoice.png`, `pay004-firefox-1440-enter.png`, `pay004-webkit-1440-enter.png`. Console clean.
  - Code: `src/components/invoice-editor.tsx:214-217` (onSubmit → `save(true)`); the form is at :235.
  - Fix: send only when the submitter is the Save and send button; ignore implicit submission.
- **GETPAID-F02 · Broken · PAY-006 · invoice editor, Repeat**
  - Steps: choose Repeat, click "First due date (optional)", type 03152027.
  - What happens: after "03152" the page shows "Something went wrong" and all input is lost.
  - Scope: Cr 1440 and 390. Due date, Deposit due, Last day and Valid until take the same keys fine.
  - Console: `RangeError: Not a YYYY-MM-DD date: "2-04-15"`.
  - Screenshots: `pay006-1440-repeat-date-typed.png`, `date-1440-first-due-date-optional-.png`.
  - Code: `src/lib/payments/schedule.ts:58` (the year is not padded) and `src/components/invoice-plan.tsx:92` (it throws during render; called at :129).
  - Fix: pad the year to 4 digits, and build the preview only for a plausible full date.
- **GETPAID-F03 · Confusing · PAY-001 · Payments**
  - What happens: a split invoice shows as its parent ("$3,000.00 due") plus each part ($900 + $1,050 + $1,050), so $6,000 looks owed. Due says "10 invoices" where 6 were sent. At 1440 the parent's Due column reads "None".
  - Screenshots: `pay001-390-payments.png`, `pay001-1440-filter-typed.png`.
  - Code: `invoices/page.tsx:193`.
  - Fix: list the parts under their parent, as the contact page does, and count what the list shows.
- **GETPAID-F04 · Confusing · PAY-048, PAY-041 · template editor Document, Saved contract**
  - What happens: uploads are renamed `contract-N.pdf` (the file's own name is dropped) and numbered per contact, so the list repeats names: "contract-4.pdf … contract-4.pdf, contract-1.pdf … contract-1.pdf".
  - Screenshot: `pay048-1440-saved-contract.png`.
  - Code: `supabase/migrations/20261111061600_funding_qf2_lender_files.sql:53`, `src/lib/signing/upload.ts:21`.
  - Fix: label saved contracts by title or template plus date, and number per client.
- **GETPAID-F05 · Confusing · PAY-041, 042, 044 · Send for signature, Send again, Replace**
  - What happens: the form says "…it is tried again within the hour." while the request page says "It is not tried again until you send it again."
  - Screenshots: `pay041-1440-template-sent.png`, `pay042-1440-send-again.png`, `pay041-1440-request-page.png`.
  - Code: `send-for-signature-form.tsx:154,167`, `signing-buttons.tsx:45,316` versus `lib/signing/state.ts:60`.
  - Fix: take the words from the request's state in both places.
- **GETPAID-F06 · Confusing · PAY-057 (staff) · Send to many**
  - What happens: staff see the whole form and only at the end read "Only owners and admins send to many at once."
  - Screenshot: `pay057-390-staff-bulk.png`.
  - Code: `components/bulk-send-form.tsx:320-325`.
  - Fix: show staff only that sentence and a link to Send for signature.
- **GETPAID-F07 · Ugly · PAY-047, 055 · Templates at 390**
  - What happens: the page scrolls sideways (scroll width 512 at 390); Changed is cut off and Archive is off screen.
  - Screenshot: `look-390-templates.png`.
  - Code: `documents/templates/page.tsx:46-47` (`min-w-[32rem]`).
  - Fix: use the phone table pattern.
- **GETPAID-F08 · Ugly · PAY-001 · Payments, Subscriptions at 390**
  - What happens: Status is cut to "Stat" with a half chip; Next charge and Provider are hidden in a sideways scroll with no cue.
  - Screenshot: `look-390-payments-subscriptions.png`.
  - Code: `invoices/page.tsx:231-232`.
  - Fix: give it the phone list layout the invoices table has.
- **GETPAID-F09 · Polish · PAY-033 · proposal Send, version 2**
  - What happens: "The earlier version's payment link could not be turned off, so nothing was sent." Version 1 had no payment link: the Stripe client is built before anyone checks for a link, so a Stripe outage blocks every re-send.
  - Screenshot: `pay033-1440-sent-v2.png`.
  - Code: `src/lib/actions/proposals.ts:108-113`.
  - Fix: call `payLinkOf` first and skip Stripe when there is no link.
- **GETPAID-F10 · Polish · PAY-031 · proposal editor**
  - What happens: a blank tool row gives "Fix: Enter what they pay for ." with no tool name, and Save drops the row silently.
  - Screenshot: `pay031-1440-editor-filled.png`.
  - Code: `src/lib/proposals/figures.ts:221`.
  - Fix: "Tool 3: choose a tool or remove it."
- **GETPAID-F11 · Polish · PAY-048 · template editor**
  - What happens: "Uploaded. The pages are loading." stays on screen after the pages have loaded.
  - Screenshot: `pay054-1440-fields-placed.png`.
  - Code: `signing-field-editor.tsx:238` (set); never cleared when the pages arrive.
  - Fix: update the status when the pages load, as the photo path does.
- **GETPAID-F12 · Polish (a11y) · PAY-047 · Templates, Archive**
  - What happens: the row vanishes along with its "Archived." status, so nobody sees or hears it, and focus falls to the page body.
  - Screenshot: `pay047-1440-archived.png`.
  - Code: `signing-buttons.tsx:253-256`.
  - Fix: announce in a page-level live region and move focus to the list.
- **GETPAID-F13 · Polish · PAY-033 (demo seed)**
  - What happens: the demo agency's Plans and prices has no booking link or reply email, so the demo can never send a proposal.
  - Fix: seed `example.test` values in `demo:seed`.
- **GETPAID-F14 · Polish · PAY-003 · Payments, New invoice**
  - What happens: the red "Choose who the invoice is for." stays visible while search results show.
  - Screenshot: `pay003-390-picker-results.png`.
  - Code: `new-invoice-button.tsx:94`.
  - Fix: clear the error when the search changes.
- **GETPAID-F15 · Polish · PAY-054 · field editor**
  - What happens: pages draw at full column width (1,084 by 1,534 px at 1440), so page 2 is about 2,150 px below the field kinds and can be reached only with the wheel mid-drag.
  - Screenshot: `pay054-1440-fields-placed.png`.
  - Code: `signing-field-editor.tsx:515-519`, `pdf-pages.tsx:91-120`.
  - Fix: make the field-kinds bar sticky, or cap the page width.
- **GETPAID-F16 · Polish · PAY-004 at 390 · invoice editor**
  - What happens: the line's first box has no visible label or placeholder, because the column header row is hidden on phones.
  - Screenshot: `look-390-invoice-editor-top.png`.
  - Code: `invoice-editor.tsx:276-300`.
  - Fix: show "What it is" on phones.

**Clicks for the main tasks:**
- Invoice sent from a contact: 2 (New invoice, Save and send).
- Record a payment: 2.
- Estimate: 2.
- Proposal: 3.
- Send a template for signature: 3.
- New PDF template: 4, plus 1 drag per field.
- Sign in person: 4.

**Words and product rules:**
- Plain English throughout.
- Customer pages (/i, /e, /s) show only the business name, with no tool or vendor names.
- Funding is never offered as a proposal industry, and the Note field says "No promises of revenue, jobs or return."

**Console:**
- Clean on every Get paid page in Chromium.
- Firefox showed only font-preload warnings.
- WebKit logged page errors "…due to access control checks" for cancelled `_rsc` prefetches from /hq. That page belongs to the agency area, not here.

### 3. Counts
- **Items:** 50. Run: 43 (all but the 5 deferred writer items and JOB-PAY-1 and 2).
- **Results:** PASS 34, FAIL 2, VENDOR 5, BLOCKED 4, DEFERRED 5.
- **Findings:** Broken 2, Confusing 4, Ugly 2, Polish 8 (16 in all).

# Task 34a report: Invoices you can run (lane 1)

**Status: DONE_WITH_CONCERNS** (every gate step ran; the concerns are design calls for the reviewer, listed below)

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, on fabbd47. Staged by path only; nothing under .superpowers/, .claude/, docs/design/slogan-options.png, docs/screenshots/ or scripts/walkthrough/ staged. Not pushed.

## Commits
- aafeebf fix(db): engine_claim_polls claims its batch once (Task 34a item 0, EN190)
- 527bda9 feat(db): invoice prefix and defaults, the /i/ token and page data, void and remove, the fee line to an invoice, contact address, invoice totals (Task 34a, part 1)
- 4bd5c0f feat(payments): drafts, edit, send with the /i/ link, void, copy, remove, the fee line to an invoice, invoice settings; paid events after a disconnect, pay-link masking and the Manual sentence (Task 34a, part 2)
- 2ffb3c9 feat(payments): the Invoices page with totals, filters, export and transactions; the customer's /i/ invoice page with print; invoice actions, defaults, Invoice this fee and the contact's address (Task 34a, part 3)
- 8fadde6 test(e2e): invoices you can run: defaults, address, draft, change, send, the customer's page, the Invoices page, copy and void, the fee line (Task 34a)
- 86fba10 test(e2e): the Invoices sidebar link in the design pass (Task 34a)

## Plan (as worked)
1. Item 0: engine_claim_polls with the CTE claim + pgTAP.
2. One migration: defaults and prefix, invoice columns, the /i/ token (issue function + guard), invoice_view, void/remove, the fee line to an invoice, payment_effects, contact address, /i/ masking, totals; pgTAP first.
3. Server: actions (draft, edit, send, void, copy, remove, link, fee, settings, request-payment carries), Stripe void/deactivate and the N1 due date, the Connect route's paid-after-disconnect, the engine's M3 masking and M8 sentence, the Workflows hint.
4. UI: invoice actions on the contact and deal pages, Settings → Payments defaults, the Invoices page and its CSV route, the /i/ page with print, "Invoice this fee", the contact's address.
5. Tests: unit, integration, e2e; then the gate.

## Built, file by file

### SQL
- `supabase/migrations/20261014070316_claim_polls_batch.sql` (item 0): `public.engine_claim_polls` re-created from its newest body (20261012170749_client_trash.sql:513–535) with the ids claimed once in a CTE (`select … limit … for update of x skip locked`), then `update … where id in (select id from claimed)`; everything else unchanged; grants restated (revoke public, anon, authenticated; grant service_role); same signature, no overload.
- `supabase/migrations/20261014070602_invoices_run.sql`:
  - `payment_settings` gains `invoice_prefix` (default `INV-`, `^[A-Z0-9-]{1,12}$`), `invoice_due_days` (default 30, 0–365), `invoice_title` (default `Invoice`), `invoice_terms`, `business_name`, `business_address`, `business_phone`, `logo_url` (https only). Column grants for insert and update (the existing admin policies apply). `reject_sensitive` on `invoice_terms`.
  - `private.invoice_number` re-created from its newest body (20261014020655): the client's prefix on the same per-client counter (only future numbers change; EN169 unchanged).
  - `invoices` gains `title`, `terms` (reject_sensitive on both), `provider_tried_at`, `link_token_hash` (32 bytes, unique where set), `link_issued_at`, `viewed_at`, `last_viewed_at`.
  - `private.invoices_guard_token` (definer trigger): an insert never names a hash; the hash and its time change only inside `public.invoice_issue_token` (its `trifecta.invoice_token` marker), for every role.
  - `public.invoice_issue_token(client, invoice, hash)` (service role): an invoice of the client, kind invoice, not void.
  - `public.invoice_view(token, record)` (service role, see decisions): never a draft, never a client in Deleted; business details from the settings else the client's name and first location; the customer's name, company, email and address lines; one line (34b adds lines); `pay_url` only for an open or part-paid invoice with an https link; `record` sets the view times, and the first view emits `invoice.viewed` and writes the timeline line "Invoice <number> opened" (no amount); a view within 30 minutes writes nothing.
  - `public.invoice_void(client, invoice, actor)` (service role): an unpaid draft or open invoice becomes void, `invoice.voided` (the chaser's goal; the sweep reads open invoices only), audit `invoice.void`. `public.invoice_remove_draft(client, invoice, actor)` (service role): a draft with no payment is deleted, audit `invoice.remove` (Task 26 N2).
  - `deal_fees.invoice_id` (composite FK to invoices, set null, indexed). `public.fee_invoice(fee, due_on)` (authenticated, definer): `require_money` first (EN10), the fee locked; refused once invoiced unless its invoice was voided, refused at $0 or with no contact on the deal (22023 words); a draft invoice on the client's default provider ("Client fee", the fee's amount, the given due date else the default days, the default title and terms), and the fee line marked invoiced with the invoice's number and the local day.
  - `private.payment_effects` re-created from its newest body (20261013233401): an invoice that becomes paid moves its fee line to paid (`paid_cents` the net paid, `paid_on` the client's local day) in a subtransaction that never rolls the payment back; the deal move's quiet list is CR024 only (EN160c); grants restated.
  - `contacts` gains `address_street`, `address_city`, `address_state`, `address_zip`, `date_of_birth` (from 1900), `website` (http/https).
  - `private.redact_text` and `private.redact_json` re-created from their newest bodies (20261012201958, 20261013144804): `/i/` links read `[invoice link]` in every stored copy (EN14).
  - `public.invoice_totals(client, from, to)` (security invoker, so EN10 holds through RLS): Draft (count, total), Due and Overdue (count, amount still owed; overdue = due date before the client's local today), Received (count, amount paid); invoices and payment links, not estimates; the dates are the invoice's local made-on day.
- pgTAP: `supabase/tests/invoices_run.test.sql` (51) and `oauth_states.test.sql` +1 (three polls due, a batch of 1 leases exactly one).

### TypeScript
- `src/lib/actions/payments.ts`:
  - `createInvoice`: a **draft** on the default provider (fail closed when it cannot be used), title and terms from the defaults, due date typed or today + default days. No provider call.
  - `editInvoice`: a draft nothing reached a provider for (no `provider_tried_at`, no provider id).
  - `sendInvoice({invoice_id, channel, request_id})`: the copy rules, placeholders, content gate, length and sender first (a stand-in link); a draft not yet at a provider is made there on the default provider at that time (Stripe: `hostInvoice` with key `invoice:<client>:<id>`, values figured from `provider_tried_at`); the /i/ link issued; the message through Task 38's one-off path (`oneOffAction`), stored copy masks the link and, for status-only clients, the amount; a sent or unknown message opens the invoice and sets `sent_at` once (invoice.sent). "Send again" sends the same link.
  - `voidInvoice` (any member who reads the invoice's money; unpaid only; at the provider first: Stripe voids the invoice, a payment link is turned off), `copyInvoice` (a new draft), `removeDraftInvoice` (owners and admins; a draft Stripe made is voided there first), `invoiceLink` (Copy link: a sent invoice), `invoiceFee` (fee_invoice; its own refusals in its words), `saveInvoiceSettings` (owners and admins).
  - N1: a refusal Stripe will repeat (`classify(..., "idempotent_key") === "permanent"`) reads "Stripe refused this invoice. An owner or admin can remove the draft and make a new one."; an unclear one keeps the draft ("Send it again to finish it"); a missing connection clears `provider_tried_at` (nothing reached Stripe).
  - `requestPayment` (Task 38 carries): an optional deal (one of the contact's, else a field error), the provider key includes the amount, and a link whose message was refused with no email to offer is turned off (`deactivateLink`) and its invoice voided.
- `src/lib/payments/invoice-link.ts`: the /i/ token = HMAC-SHA256 of the invoice's ids under LINK_TOKEN_SECRET (43 base64url characters); `issueInvoiceLink` sets its SHA-256 through `invoice_issue_token`.
- `src/lib/payments/provider.ts` / `providers/stripe.ts`: `createInvoice` input gains `triedAt` (N1: `when` from the first try, never the clock); `voidInvoice` and `deactivateLink`; `snapshotPayments` and `PAID_EVENTS`.
- `src/app/api/hooks/stripe/connect/route.ts`: a paid event whose account no connection holds (disconnected) is recorded from its own payload when the invoice or link is ours (found by its Stripe id; a second cross-client lookup, pinned in the ruling 53 test with its reason); a stopped connection records paid events from the payload too. Nothing is re-fetched then.
- Engine: `step.ts` (Task 24 M3) a status-only client's stored copy says `[payment link]` where the sent text has the link; `placeholders.ts` (Task 26 M8) `dropPayLinkSentence`: with no link, the sentence holding `{{invoice.pay_link}}` is left out; `needs.ts`/`load.ts`/`workflow-list.tsx`: under Manual a text's pay link is no longer a need, and the list says under Ready "Manual makes no payment links, so texts leave out the payment link sentence" (steps that make or refund a payment still need a provider); `redact.ts` masks /i/ links; `payments/spec.ts` adds the trigger `invoice.viewed` and words `invoice.voided` as voided here or at the provider.
- `src/lib/actions/contacts.ts` + `contact-form.tsx` + contact page: the address, date of birth and website (a bare domain gets https://); Details shows Address, Date of birth, Website.
- `src/lib/funding/money.ts` + `money-section.tsx`: "Invoice this fee" (to_invoice lines) and new words for `invoiceTool`.

### UI
- `invoice-actions.tsx` (on each invoice of the contact and deal pages): Send / Send again (email, or text when the contact has a phone; "Send it by email" after a refused text), Change (a draft not at a provider), Copy link, Make a copy, Void (confirm), Remove (owners and admins, confirm). Results in the list's live notice; focus to the notice when the button is gone; forms open on their first field and Cancel returns focus.
- `invoice-list.tsx`: the actions; "Remove" on a manual payment returns focus to the notice (EN160c); the New invoice form says it saves a draft and what a blank due date means.
- `request-payment.tsx`: the deal picker; a changed amount, text or deal starts a new request (fresh key, no stale email offer).
- Settings → Payments: `invoice-settings-form.tsx` (prefix, days until due, title, terms, business name, address, phone, logo link; blanks name what invoices show instead).
- `src/app/(app)/clients/[clientId]/invoices/page.tsx` (sidebar "Invoices"): four totals with counts and amounts, a date range, a status filter (Draft, Due, Overdue, Paid, Void), a search on number or what it is for, the list (newest first, 100 a page, captions and headers), Export CSV, and Transactions (payments with refunds, newest 50, "Removed" for a manual payment voided as a mistake). Funding and credit-repair clients: one sentence for anyone without the money power. `invoices/export/route.ts`: the same filters, member session, pages of 999 up to 9,990 rows, formula-safe CSV, no-store.
- `src/app/(public)/i/[token]/page.tsx` (+ `actions.ts`, `not-found.tsx`, `invoice-page-actions.tsx`): business details and logo (no referrer), Bill to, Issued and Due, the line table, Total / Paid / Amount due, terms, "Pay $X" to the provider's page when there is one, else "To pay, contact …", "Print or save as PDF" (browser print; a zero page margin, so no URL is printed). No amount in any address. `next.config.ts` sends the private-link headers for `/i/:token`; the proxy skips `/i/`.

## Tests (exact counts, each run once at the end; the local database was reset first)
- `npx supabase db reset` + `npm run seed:packs` (13 packs) + `npm run demo:seed`: done, to prove both migrations from scratch.
- `npm run test:db`: **94 files, 4764 tests, PASS**.
- Unit (`npx vitest run`): **189 files, 4726 tests, PASS**.
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **48 files, 477 tests, PASS** (358 s).
- `npm run typecheck`: clean. `npm run lint`: clean. `npm run build`: compiled, 30/30 pages. `npm run gen:types`: no diff.
- e2e before the whole run: payments + invoices 13/13; payments, funding-money, funding-hq, clients-contacts, design, workflows, contact-dnd, client-messages: 93 passed, 1 failed (design: the new route word), then design alone 41/41 after the two count/route-word updates.
- Whole e2e suite once (`npx playwright test`, 316 tests, 16.9 min): **311 passed, 1 failed, 4 did not run**. The failure: `signing.spec.ts:93` timed out in its own `page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500)` (it waits for the next TOTP window inside a 30 s test timeout); the 4 not run are the rest of that serial block. Not touched by this task. Rerun of `signing.spec.ts` alone: **6/6 passed**.
- `npm run demo:reset`: done.

## Seen failing first
- pgTAP `invoices_run.test.sql`: planned 51, ran 1 and stopped on the missing column before the migration.
- A test bug of mine (reading invoices as anon) and ruling 52's guard (`rls.test.sql` #75: a new anon function) were found by the runs; the page then moved to the service role (decision 1).
- Mutants: with the HEAD versions of `step.ts`, `placeholders.ts` and the Connect route put back, the M3/M8 integration test and the paid-after-disconnect test both failed; restored.
- e2e found real bugs fixed in the code: Change did not refresh the list; the filter form kept typed values after "Clear filters" (now keyed by the filters); Manual's name in Transactions.
- Written after the code (not seen red): the item 0 pgTAP case (it passes on the old code too: the overrun is not deterministic, which is why the CTE is needed), the unit tests for the new actions and helpers, most integration tests, and the e2e specs.

## Decisions (within the carries)
1. **The /i/ page reads with the service role, not anon.** `rls.test.sql` (ruling 52) allows one anon function and says another needs a security review and a new ruling. The page and its view action live under `src/app/(public)/i/**`, added to the ruling 54 allow-list in `admin-client-guard.test.ts` with its reason, as `/s/` was. `invoice_view` is granted to service_role only.
2. **One token per invoice, made by the server:** HMAC of the ids under LINK_TOKEN_SECRET; only its SHA-256 is stored and only `invoice_issue_token` (service role, marker) sets it. "Send again" and "Copy link" give the same link, so links already sent keep working. Rotating LINK_TOKEN_SECRET changes the token at the next send (the old link stops then).
3. **A new invoice is a draft; the provider is called at Send.** This moves Task 26's hosted invoice from "Make the invoice" to the first Send, so a draft can be changed with nothing at Stripe. Once a provider call started (`provider_tried_at`) the draft is no longer changed. Task 26's M1 tests moved to `invoices-run.test.ts` and now go through Send.
4. A paid in-part invoice is not voided (remove or refund the payment first). Void stops the sweep and the chaser through `invoice.voided`.
5. Removing a draft is for owners and admins (N2 "owner action"); voiding is for anyone who reads the invoice's money.
6. Messages use `{{business.name}}` (the client's name) as every message does; the invoice page uses the business name from the invoice settings.
7. The Invoices page search is the number and "what it is for" only (no customer name in the address); its actions stay on the contact and deal pages (each row links to its contact).
8. M8: under Manual the chaser now sends without the payment link sentence, and the list says so under Ready instead of "Connect a payment provider".
9. A fee whose invoice was voided can be invoiced again; a fee stays paid if its payment is later removed (deal_fees_guard allows no step back).
10. `invoice.viewed` emits once per invoice (the first view), so a workflow on it runs once.

## Not tested
- Real Stripe (mocks only); a real browser's print to PDF; "Copy link" (clipboard) in e2e; a text send of an invoice (e2e and integration send by email; the one-off text path is Task 38's, tested there); the logo image; a funding client with a hosted provider (none is built: Authorize.net is Task 41); the export's ten-page cap.

## Concerns for later
- Removing a manual payment that paid a fee's invoice leaves the fee line paid (the guard forbids a step back); a ruling may want a fee "unpaid" path.
- `snapshotPayments` keys an `invoice.paid` with no re-fetch as `<invoice id>:paid` (the re-fetch path uses the PaymentIntent), so a later refund event for that payment would not match it.
- A draft whose Stripe call was cut off before Stripe answered (`provider_tried_at`, no id) and is then removed may leave an unsent invoice in the client's Stripe (auto_advance off, so Stripe never sends it); marked `ponytail:` in the code.
- Under Manual the chaser's reminders carry no way to pay; a `{{invoice.link}}` placeholder (the /i/ page, now derivable by the server) would fix that.
- 34b (lines, discounts, coupons, taxes, late fees, tips, surcharging, saved items) is untouched; `invoice_view` returns one line built from the description.
- React's dev warning about a key in `WorkflowList` showed in the dev server log during the workflows spec; I did not trace whether it is new.

## Release notes
- Apply migrations 20261014070316 and 20261014070602 with the normal process (no data change beyond new columns; existing invoices keep their numbers; payment_settings rows get the defaults INV-, 30 days, "Invoice").
- LINK_TOKEN_SECRET must be set in production (it already signs /u/ and /r/); without it "Send" refuses with "The invoice link could not be made."
- The `/i/:token` page sends the private-link headers (no-store, noindex, no referrer, no framing) in a production build.
- Stripe: Void calls `POST /v1/invoices/{id}/void` and turning off a request's link calls `POST /v1/payment_links/{id}` on the connected account; Task 26's release notes already list write Invoices and write Payment Links for the platform key. No webhook change.
- No pack change, no seed:packs needed.

## Final message
DONE_WITH_CONCERNS. Commits aafeebf, 527bda9, 4bd5c0f, 2ffb3c9, 8fadde6, 86fba10. Tests (after db reset + seed:packs + demo:seed): pgTAP 4764/94, unit 4726/189, integration 477/48, typecheck/lint clean, build OK, gen:types no diff; whole e2e 316: 311 passed, 1 failed (signing.spec.ts:93, its own 30 s TOTP wait inside a 30 s timeout; not this task), 4 not run (same serial block), signing.spec alone 6/6; demo:reset done. Concerns: the /i/ page reads invoice_view with the service role (ruling 52's anon list unchanged; a ruling 54 line added for src/app/(public)/i/**); hosting at Stripe moved from "Make the invoice" to the first Send (new invoices are drafts); a fee stays paid if its payment is later removed; a snapshot-recorded invoice.paid is keyed <invoice id>:paid; under Manual the chaser now sends without any pay link ({{invoice.link}} to /i/ would fix it); the item 0 pgTAP case passes on the old code too (the overrun is not deterministic).

## Fix round 1 (review I1, M1–M5, M7)

**Status: DONE.** Ruling EN191. Commit 8928538 fix(payments): a voided fee invoice is billed again and never twice; void says the real state; Copy link label; export cap note; Mark as sent; a voided invoice's page shows only that (Task 34a review I1, M1-M5, M7). send_gate and call_record untouched; no committed migration edited.

### Fixes
- **I1** (`supabase/migrations/20261014082621_invoices_run_fixes.sql`, made with `npx supabase migration new`; bodies from their newest versions in 20261014070602, grants restated, same signatures):
  - `invoices.deal_fee_id` (composite FK to deal_fees, set null, indexed; backfilled from `deal_fees.invoice_id`) names the fee an invoice bills.
  - `public.fee_invoice`: a fee is invoiced again only when its own linked invoice is void; a fee with a reference typed in another tool and no invoice here is refused whatever its status ("This fee has an invoice reference from another tool. Clear it under Change the fee line first."); a void fee is refused ("This fee is void."); the new invoice gets `deal_fee_id`.
  - **Removing a fee's draft is refused (the choice):** `public.invoice_remove_draft` raises "This draft bills a fee. Void it instead; the fee can then be invoiced again." The app refuses it before any provider call. Reason: the fee line keeps a true record (no dead reference), and Void already leads to re-invoicing.
  - "Make a copy" of a fee's invoice goes through `fee_invoice`, so the copy bills the same fee and its payment marks the fee paid; it is refused while the fee's invoice is still live (no double billing).
  - "Invoice this fee" shows for a fee to invoice with no typed reference, or an invoiced fee whose invoice is void (the deal page reads the linked invoice's status).
- **M1:** `voidInvoice` reads `invoice_void`'s answer; when it did not void, it re-reads and says the real state (a payment on it, or paid or closed).
- **M2:** the button's accessible name is "Copy link to <number>".
- **M3:** an export cut at 9,990 rows ends with the line "The export stopped at 9,990 invoices. Choose dates to export the rest."
- **M4:** the new migration's header records that `redact_text`'s body in 20261014070602 came from 20261013144804_signing.sql (the comment there named 20261012201958).
- **M5:** `markInvoiceSent` and "Mark as sent": a Manual draft (no provider call started) opens with `sent_at` set (invoice.sent) and its link made, with no message. Owners and admins (requireClientAdmin, then the money check).
- **M7:** `public.invoice_view` answers a voided invoice with only `{status: "void", business: {name}}` and records nothing; the /i/ page shows the business name as its heading and "This invoice was voided." only.
- **e2e carry:** `signing.spec.ts` MFA test has `test.setTimeout(90_000)`.

### Tests
- New pgTAP `supabase/tests/invoices_run_fixes.test.sql` (14): seen failing first (14/14, the column missing), then passing. It covers re-invoicing only after void, the typed-reference refusals (status invoiced and to invoice), the refused fee-draft removal, void → invoice again → pay → fee paid, one live invoice per fee, and the voided page's keys.
- Unit +4 (void's real state, the fee copy and the refused removal, Mark as sent, the voided page reader); integration +1 ("a voided fee invoice is billed again and its payment marks the fee paid; double billing is refused", with Mark as sent sending no message); e2e: invoices.spec's copy test now marks as sent, copies the link (clipboard), voids and opens the voided page; its fee test voids the fee invoice and invoices the fee again. The unit and integration additions were written after the code.

### Gate (each run once)
- `npm run test:db`: **95 files, 4778 tests, PASS**.
- Unit: **189 files, 4731 tests, PASS**.
- Integration: **48 files, 478 tests, PASS**.
- typecheck clean; lint clean; build OK (30/30 pages); `gen:types` no diff.
- e2e invoices + payments + funding-money + funding-hq + signing: **31 passed**; lenders + submissions + business-credit + document-link + authorizations + vault + client-messages (the funding deal page's fee read changed): **39 passed**. The whole suite was not re-run this round (no shared helper or layout changed).
- `npm run demo:reset`: done. The database was not reset this round (the migration was applied with `supabase migration up`).

### Not this round (EN191)
M6 (refund matching for post-disconnect payments → 34b), concern 3 (a fee "unpaid" path → a later ruling), concern 4 (`{{invoice.link}}` → 34b).

### Final message (fix round 1)
DONE. Commit 8928538. Tests: pgTAP 4778/95, unit 4731/189, integration 478/48, typecheck/lint clean, build OK, gen:types no diff, e2e invoices+payments+funding-money+funding-hq+signing 31/31 and the other funding specs 39/39, demo:reset done. Choice: removing a fee's draft is refused ("Void it instead"); a copy of a fee invoice is made by fee_invoice and stays the fee's. Concerns: the whole e2e suite was not re-run this round; the new unit and integration tests were written after the code (the pgTAP file was seen failing first).

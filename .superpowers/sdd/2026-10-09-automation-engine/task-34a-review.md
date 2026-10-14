# Task 34a review: Invoices you can run (fabbd47..86fba10)

**Spec Compliance:** ✅ (items 0–10 of the EN188 34a bullet are built; one gap in item 1's void path, below as I1)

⚠️ Not verified: suite counts (no re-runs, by the rules); real Stripe void and payment-link deactivation (mocks only); browser print to PDF; the React key warning in WorkflowList (concern 7: `workflow-list.tsx:381` keys hints by their text, which is unique, so it is probably older; not traced); the item 0 batch cap under real concurrency (the pgTAP case passes on the old code too, as the report says).

## Strengths
- `/i/<token>` is sound. The token is server-issued (an HMAC over `i.<client>.<invoice>`, so it cannot collide with the `u.`/`r.`/`e.` link kinds). Only its SHA-256 is stored, and only `invoice_issue_token` (service role, transaction-local marker) can set it: `invoices_guard_token` nulls it on insert and refuses any other write (pgTAP 42501). The token has 256 bits, so ids cannot be enumerated. Lookup goes through a unique hash index, so the token itself has no timing oracle. Drafts and Deleted clients answer the same 404 words. The holder sees only that invoice, its business details and its own customer's name, company, email and address. The page sends no-store, noindex, no-referrer and no framing; the proxy skips `/i/`. Render writes nothing; the beacon records at most once per 30 minutes and emits `invoice.viewed` once. Errors log only their code. No amount appears in any URL, and the print margin is zero so no URL is printed. The service-role read follows the `/s/` precedent and the allow-list line is scoped to `src/app/(public)/i/**`.
- EN10 holds on every new read. `invoice_totals` is security invoker; the page, the transactions and the export use the member session plus an explicit money check for status-only clients. The export runs in pages of 999 with a 9,990-row cap, is formula-guarded (`= + - @ \t \r`) and no-store. The search is reduced to `[A-Za-z0-9 -]`, so it cannot inject into the PostgREST `or()` filter.
- Void goes to the provider first, then `invoice_void` (atomic `update … where status in (draft, open) and amount_paid_cents = 0`). The sweep reads open and part-paid invoices only, and the chaser's goal is `invoice.voided`. A Stripe webhook arriving first makes the local void return false, so there is no double emit.
- Edit is limited to drafts with no `provider_tried_at` and no provider id, re-checked in the update's WHERE. Resend goes through Task 38's `oneOffAction` (send gate, request_id idempotency, masked stored copy). N1's `when` is computed from `provider_tried_at` and never the clock, and its permanent refusal uses the specified words.
- `payment_effects` and `invoice_number` were re-created from their newest bodies; I diffed both and the only changes are the intended ones. The fee-paid move runs in a subtransaction that never rolls the payment back, and the quiet list is CR024 only. The `redact_text` body matches signing.sql plus the `/i/` patterns, in the same order as `redact.ts`. Item 0 follows the signing_expire_batch CTE pattern exactly, with grants restated and no overload. send_gate and call_record are untouched.
- Task 38 carries are met. A request with a deal checks that the deal belongs to the contact. The amount is part of the provider key and the form renews request_id on any change. An unsent link is deactivated and voided. M3 masks the stored copy in `step.ts`; resume never re-sends from `messages.body`. M8: the sentence is dropped and the hint shows under Ready.

## Issues

### Critical
None.

### Important
**I1. A fee whose invoice is voided or removed can never be billed again in the app.**
- Where: `src/components/funding/money-section.tsx:107`; `supabase/migrations/20261014070602_invoices_run.sql:258, :279-282`.
- What: "Invoice this fee" shows only for `to_invoice`. After its invoice is voided, the fee stays `invoiced` and points at a void invoice. After its draft is removed, the FK sets `invoice_id` to null but the status stays `invoiced` and `invoice_ref` keeps the dead number. `deal_fees_guard` forbids `invoiced → to_invoice`, and `deal_fees_client_deal_key` allows one line per deal, so no new line can be recorded. "Make a copy" makes an invoice that is not linked to the fee, so paying the copy never marks the fee paid. Report decision 9 ("can be invoiced again") is true only for a direct RPC.
- Why it matters: voiding a sent invoice with a mistake is a normal action, and the fee → invoice → paid chain is the core of the funding-first release.
- Fix:
  1. Offer the button when status is `to_invoice`, or when it is `invoiced` and its `invoice_id` is a void invoice.
  2. Make removing a fee's draft safe: either refuse `invoice_remove_draft` when a fee line points at the draft (point to Void instead), or clear `invoice_ref`/`invoiced_on` with it.
  3. Tighten `fee_invoice` to re-invoice an `invoiced` line only when `invoice_id` is not null and that invoice is void. Today a pre-34a line marked invoiced with a typed reference from the old tool (`invoice_id` null) passes the check and can be billed twice.
  4. Add an e2e or integration test: void the fee invoice, invoice the fee again, pay it, and check the fee is paid.

### Minor
- **M1.** `src/lib/actions/payments.ts:252`: `voidInvoice` ignores `invoice_void`'s `false`. If a manual payment lands between the read and the void, the member is told "INV-… is void" while the invoice is part-paid. Fix: when the result is false, re-read and word it ("This invoice has a payment on it…").
- **M2.** `src/components/invoice-actions.tsx:103`: WCAG 2.5.3 Label in Name. The visible text is "Copy link" but the accessible name is "Copy the customer's link to …", which does not contain it. Fix: "Copy link to {name}". The other buttons pass.
- **M3.** `src/app/(app)/clients/[clientId]/invoices/export/route.ts:33-37`: the export silently stops at 9,990 rows. Fix: when `list.more` is still true, add a last line or a page note that the export was cut, and suggest choosing dates.
- **M4.** `supabase/migrations/20261014070602_invoices_run.sql:432`: the comment says the body comes from 20261012201958, but it comes from 20261013144804_signing.sql (it has the `/s/` lines). The body is correct; only the provenance comment is wrong (migrations are never edited, so note it in the next re-creation).
- **M5. A Manual invoice now opens only by sending a message (concern 2).** A contact with no email or phone, or with both channels opted out, keeps the invoice a Draft forever: it is never swept or chased and counts under Draft. Recording a payment still works. Carry: a "Mark as sent" action (GHL has one).
- **M6. Snapshot `invoice.paid` is keyed `<in_id>:paid` (concern 5).** A later Stripe `charge.refunded`, keyed by PaymentIntent, will not match it, and our Refund action refuses a non-`pi_` id. The window is small (a paid event during a disconnect), and the snapshot payload has no PaymentIntent under the current API, so this is accepted. Carry: re-key on the next successful re-fetch, or say "Refund in Stripe" for these rows.
- **M7. Deterministic `/i/` token.** EN153/154's actual requirement (no caller-chosen hash, a service-role issue step) is met. The trade-off: one link per invoice for life, with no per-invoice revocation short of rotating LINK_TOKEN_SECRET, and a voided invoice's page keeps showing the customer's email and address to anyone holding the link. I accept it for 34a (the same secret already signs `/u/` and `/r/`). Record it in the ruling log.

### The concerns and the e2e failure
1. **Service-role read for `/i/`:** accepted. It follows the `/s/` precedent and is scoped to the folder; `invoice_view` validates and decides everything.
2. **Hosting moved to the first Send:** accepted. It enables editing drafts and matches GHL. The cost is M5.
3. **Fee stays paid after its payment is removed:** accepted. The guard deliberately forbids stepping back; a later ruling can add an "unpaid" path.
4. **No pay route under Manual:** carry `{{invoice.link}}` (the `/i/` page) to 34b or 35.
5. **Snapshot key:** M6.
6. **Item 0 test passes on the old code:** accepted. The overrun is nondeterministic and the CTE is materialized, as in Task 72's EXPLAIN check.
7. **WorkflowList key warning:** not traced. The new hints map has unique keys.

**e2e `signing.spec.ts:112`:** a pre-existing timing flake, not caused by this task and not the machine. The spec is untouched by 34a and passed 6/6 alone. The test runs under Playwright's default 30 s test timeout, signs in with MFA, then waits up to 30.5 s for the next TOTP window, so it fails whenever the clock phase leaves too little time. Carry: `test.setTimeout(90_000)` (or `test.slow()`) on that test.

## Assessment
**Task quality:** Needs fixes

**Reasoning:** The anonymous `/i/` surface, the money gating, void/edit/resend semantics, the newest-body re-creations and item 0 are correct and well tested. However, I1 leaves a funding fee permanently unbillable in the app once its invoice is voided or its draft removed, and the SQL check is loose enough to double-bill a pre-34a invoiced line.

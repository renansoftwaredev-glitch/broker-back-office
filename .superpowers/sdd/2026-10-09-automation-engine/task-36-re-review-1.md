# Task 36 re-review 1 (fix round 1: e36986b8, 372d43f9 on 787ad97d; migration 20261015131633)

Reviewer: opus, read-only (git show/diff, greps; no edits, DB changes or test runs). Scope: task-36-fix-1-report.md, the round's diff, the review's C-1, I-1–I-3, M-1–M-7, and anything the round broke.

## Verdict: Changes needed (one item, small)

Every review item is fixed as asked. One gap remains on the C-1 path itself: the new resolution in `createLink` can hand the payment link to an invoice that cannot take it. That invoice may be split into payments, or held as a draft by I-1's review. In the first case the payment is refused and never recorded, which is the same failure C-1 described. In the second, the customer is billed twice anyway, which I-1 was meant to stop.

## Finding

**N-1 (Critical, the C-1 class). "Create a payment link" for an estimate's total can still go to an invoice that must not take it.**
- Where: `src/lib/automation/executors.ts:388-396`. The estimate resolves to the invoice made from it if that invoice is not void, with no other check.
- Scenario A (split): an estimate names a 30% deposit and 2 payments, and an owner runs "Estimate accepted → Create a payment link (the invoice total) → text {{invoice.pay_link}}".
  - The link is made for the full $3,000 on the parent invoice, whose installments already carry their own Pay buttons.
  - The customer pays it. `payments_installment_guard` (`20261015085339_payment_schedules.sql:160-175`) refuses a payment on a parent with installments, so the webhook fails on every retry.
  - The money sits at the provider unrecorded while the installments' reminders keep asking for it. This is C-1's outcome again.
  - The same hole exists since Task 35 for an "Invoice sent" workflow on a split invoice; the fix below closes both.
- Scenario B (review hold): the deal already had a deposit link, so I-1 holds the made invoice as a draft.
  - The same workflow attaches a link to that held draft (`provider_invoice_id` is null, so the draft takes it) and texts it to the customer.
  - That is the double request I-1 exists to stop.
- Fix (one guard in `createLink`, after the resolution, for any `invoice_total` invoice):
  1. Refuse an invoice that has installments, or a `split_plan`, with `NO_INVOICE` (or a new code in words, "This invoice is paid in parts; each part has its own Pay button.") before any provider call.
  2. Refuse a draft made from an estimate with a retryable `ProviderError("INVOICE_NOT_SENT", …, true, …)`. The step then waits while the page opens the invoice a moment later. A held draft never opens by itself, so it ends as the owner's task through the ladder.
  3. Add one integration test for each case.

## Checked and accepted

- **C-1:**
  - `createLink` resolves an estimate to its made, non-void invoice, otherwise `NO_INVOICE` before the provider (`executors.ts:388-396`); `loadInvoice` is unchanged.
  - The shape check re-added in 131633:10-16 forbids `provider_invoice_id` and `hosted_url` on an estimate.
  - Existing estimates with pay links: none can exist, since 113101 and 131633 ship together and nothing created estimates before Task 36. No pre-check is needed beyond the prefix check already carried.
  - Integration test seen red first, including `NO_INVOICE` for a declined estimate.
- **I-1:**
  - `v_review` (131633:123-125) counts non-void `invoice` and `payment_link` rows on the deal that were not made from this estimate. That covers deposit_on_won links (payment_link plus opportunity_id), paid and unpaid invoices, and other accepted estimates' invoices.
  - Installments carry no `opportunity_id` and are rightly not counted.
  - The rule is conservative (a past paid invoice on the deal also holds the new one for review), which is the safe direction.
  - With `review`, the route skips `openAcceptedInvoice` (`answer/route.ts:37-42`). The page reads `invoice.open = false` and says "{business} will send your invoice."
  - The owner notice has no amount and names both numbers. The deal still moves to won, and deposit_on_won then finds the made invoice (`estimate_id`) and stops.
- **I-2:**
  - The settings form has an "Estimates" fieldset. `saveInvoiceSettings` validates the prefix with the same rule as the invoice prefix, both upper-cased before the equality check, and 1–365 days.
  - An equal prefix is refused in words before the write, and the settings page reads and passes both values.
  - The only other caller (`invoices-run.test.ts:255`) was updated. The shots match the form, and the hint now says the days count "from when it is saved".
- **I-3:**
  - The redemption moves inside `estimate_decide` after the insert, under the estimate's row lock (131633:136).
  - `coupon_redeem` was re-created from 20261015062201, and its body equals feat's merged 20261015112610 byte for byte. The only change is the two counts (`not in ('void','declined','expired')`). Grants are restated as the original's (revoked from public, anon, service_role; granted to authenticated), with no overload.
  - The app counts match: `couponUses` (`payments.ts:339`) and the settings "Used N" (`settings/payments/page.tsx:75`).
- **`estimate_decide`:** re-created from 113101. The line diff shows only the review flag, the redemption move and the M-2 note. Grants are service role only.
- **Minor items:**
  - **M-1:** body cap 8192. An oversized body after the token check gets 400 "Shorten the reason". Code points are counted, matching `char_length`. Answering a body with no Content-Length with the same 400 (report deviation) is accepted.
  - **M-2:** a status-only client's note keeps the reason on the estimate.
  - **M-3 and M-4:** the tests were added.
  - **M-5:** the hint names the day.
  - **M-6:** `\p{Cf}` is stripped except U+200D (emoji keep their variation selectors, which are Mn).
  - **M-7:** the label and titles read "Invoices and estimates" when an estimate is listed.
- **Nothing else broken:**
  - 20261015113101 is unedited.
  - send_gate, call_record, health_check, payment_effects and payment_record are untouched.
  - No signature changed (gen:types shows no diff).

## Cherry-pick note

feat's newest migration is now 20261015130447_contacts_leads_filter (committed). Re-stamp 113101, then 131633 (and fix round 2's migration if it adds one), after it and in that order. Neither `coupon_redeem` nor any of the six functions from 113101 has changed on feat as of this review. The review's carries stay open:
- copy or extend an estimate (Task 96);
- `/e/*` firewall limits;
- the staging check for an existing 'EST-' invoice prefix;
- the sweep index;
- `estimate.accepted` scoring.

## Fix round 2

1. N-1: the guard in `createLink` described above (no split parent, and wait on a draft made from an estimate), with two integration tests. No migration needed. Re-run int, unit, typecheck, lint and build.

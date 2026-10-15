# Task 36 review: Estimates with accept and decline (lane 2)

Reviewer: opus (read-only: git show/diff and greps; no edits, DB changes or test runs). Skills: security-review, impeccable (critique only; the launcher was not run, mocks and built shots read directly).
Scope: feat/lane2e 7c0471f7, 1a3e075a, a7e80de5, 5e8f9036, 787ad97d on 1e349a35, against the brief, plan "### Task 36", task-36-report.md, the 34b/35 reviews, EN10/EN153/EN154, mocks `design\mocks\36\` and shots `design\built\36\`.

## Verdict: Changes needed

The core is sound: the link is server-issued and hash-only, the page's GET only reads, the POST answers once under a row lock (two parallel accepts, accept against decline, accept against Withdraw and the expiry sweep all serialize), an accepted estimate makes exactly one invoice with its lines, discount, coupon, taxes and terms, splits from the acceptance day, and wins the deal at the estimate's total. One engine path can still take money against the estimate itself (C-1). Two paths can bill the same deal twice or misuse coupon limits (I-1, I-3). A ruled carry (estimate prefix and validity settings) has no UI (I-2).

## Critical

**C-1. A workflow on an estimate trigger can put a live payment link on the estimate. The money is then never recorded, and the customer is still chased for it.**
- Where: `src/lib/automation/conditions.ts:333-337` (`loadInvoice`: a run whose subject is an invoice row returns that row whatever its kind), used by `src/lib/automation/executors.ts:388` and `:410-412` (`createLink`, amount `invoice_total`). The DB check `invoices_estimate_shape` (`supabase/migrations/20261015113101_estimates.sql:76-80`) does not stop an estimate from holding `provider_invoice_id` or `hosted_url`.
- Scenario: an owner builds the obvious workflow: "Estimate accepted → Create a payment link (the invoice total) → Send text {{invoice.pay_link}}". The run's subject is the estimate, so `createLink` makes a provider link for the estimate's total and writes `provider_invoice_id` and `hosted_url` onto the estimate. The customer pays it. `payment_record` finds the estimate by `provider_invoice_id` and tries to raise `amount_paid_cents`. The check (`amount_paid_cents = 0` for an estimate) refuses that, so the webhook fails on every retry. The money sits at the provider with no record in the CRM. Meanwhile the accepted estimate's real invoice is open and its reminders ask for the same amount again. The owner's list even shows "Pay link for EST-…" (`invoice-list.tsx`: `hosted_url` on an open/draft row).
- Fix (one guard where callers route through, plus a backstop):
  1. In `createLink`, when `invoice.kind === "estimate"`, use the invoice made from it (`estimate_id = invoice.id`, not void). If none exists, fail `NO_INVOICE` before any provider call. A record wait or branch that reads invoice fields keeps reading the estimate (INVOICE_STATUSES deliberately includes accepted/declined/expired), so `loadInvoice` itself stays as it is.
  2. Add `provider_invoice_id is null and hosted_url is null` to the estimate arm of `invoices_estimate_shape`, so no path can attach a pay link to an estimate.
  3. Integration test: an `estimate.accepted` run with `payment.create_link {invoice_total}` links the made invoice, and the estimate keeps no provider id.

## Important

**I-1. A deal won before acceptance is billed twice: the deposit_on_won link, then the estimate's invoice.**
- Where: `20261015113101_estimates.sql:388-400` (accept always inserts and splits the invoice), `src/app/(public)/e/[token]/answer/route.ts:35` → `openAcceptedInvoice` (opens it and starts reminders). The report's fix (`executors.ts:393`) only covers one order: acceptance first, deposit second.
- Scenario: the customer says yes on the phone. The owner drags the deal to Won, and job-estimate's `deposit_on_won` emails a $900 deposit link (payment_link, opportunity_id = deal). Next day the customer also clicks Accept the estimate. `estimate_decide` sees the deal is not open (no move) but still makes the invoice with its own $900 deposit due today, and the route opens it. Two deposit requests go out; a customer who pays both has overpaid by $900. A deposit link already *paid* gives the same result: the estimate's invoice charges the full total on top.
- Fix: in `estimate_decide`, return `review: true` when the estimate's deal already has a non-void invoice or payment link that was not made from this estimate. On `review`, the route does not call `openAcceptedInvoice`. The invoice stays a draft, and owners and admins are told: "Invoice INV-… from accepted estimate EST-… is a draft: this deal already has a payment request. Check it before sending." The customer page already says "{business} will send your invoice." Add one integration test (deal won first, then accept: one draft invoice, no `invoice.sent`, the notice).

**I-2. The estimate prefix and default validity cannot be set (EN156 carry: "Task 36 … prefix").**
- Where: the columns and grants exist (`20261015113101_estimates.sql:31-35`), but nothing in `src` writes them. `saveInvoiceSettings` (`src/lib/actions/payments.ts:1294`) and the Payments settings form do not offer them.
- Scenario: a roofer whose quotes are "Q-1001" in their old system cannot change "EST-". An owner who wants 14-day quotes cannot change the 30-day default. A further case: an owner who sets the invoice prefix to "EST-" gets a raw 23514 from `payment_settings_estimate_prefix_own`, with no words.
- Fix: add "Estimate number prefix" and "Estimates are valid for (days)" to the invoice settings form and `saveInvoiceSettings` (same validation as the checks: `^[A-Z0-9-]{1,12}$`, 1–365, never the invoice prefix). Refuse an equal prefix in words before the write ("Use a prefix different from the invoice prefix."). Add a unit and an e2e assertion next to the invoice-prefix ones.

**I-3. An estimate's coupon use never moves to its invoice, and it keeps counting after a decline or expiry.**
- Where: `saveInvoiceDraft` records a `coupon_redemptions` row against the estimate (`coupon_redeem`). `estimate_decide` copies `coupon_id` to the new invoice (`20261015113101_estimates.sql:391-396`) but no redemption row. The limit counts every use whose invoice is not void (`20261015062201_invoice_money.sql:237-241`, the settings page count, `payments.ts:335-338`).
- Scenario A: a coupon is limited to one use per contact. The customer declines EST-0004; the owner re-quotes with the same coupon. `coupon_redeem` returns false (the declined estimate's use still counts), and the coupon is dropped from the new draft.
- Scenario B: a coupon is capped at 20 uses and quoted to 40 prospects. Twenty quotes use it up, half of them declined or expired. Customers who accept later still get it (it is copied), so the cap is wrong both ways.
- Scenario C: the made invoice holds a coupon with no use recorded. If the provider failed and the owner opens that draft and saves it, `heldCoupons` does not see it, `coupon_redeem` runs again and may drop it, which changes the total the customer accepted.
- Fix:
  1. In `estimate_decide` (accept): `update public.coupon_redemptions set invoice_id = v_inv where client_id = e.client_id and invoice_id = e.id`, so the one use follows the money.
  2. Count only uses that hold: re-create `coupon_redeem` from its newest body with `i.status not in ('void', 'declined', 'expired')`, and match it in `payments.ts:338` and the settings page count. Add a pgTAP check for both.

## Minor

- **M-1. A long non-Latin reason is refused as a dead link.** `answer/route.ts:9,20`: `MAX_BODY = 4096`, but 500 characters of Spanish with accents, CJK or emoji form-encode to 4.5–6 KB. The customer then gets 404 "This estimate link does not open an estimate." Raise the cap to 8192. Once the token shape passes, answer an oversized body with the 400 "Shorten the reason" page.
- **M-2. The decline note can show the customer's amounts to staff without the money power.** `20261015113101_estimates.sql:378-382` copies the reason into an `activities` note, which every staff member reads. For a status-only client, a reason like "$4,800 is too much" shows an amount to staff without the money power (EN10's intent). For status-only clients, write "Estimate EST-… declined. Their reason is on the estimate." The reason stays on the RLS-guarded invoices row.
- **M-3. The engine's "Send an estimate" step has no integration test** (report concern; it changes money state through `beforeSend`). Add one test covering: a draft is opened once and `estimate.sent` emitted once; a status-only client's text step fails `ESTIMATE_BY_EMAIL` before any send; `NO_ESTIMATE` for a run without one.
- **M-4. Two pgTAP gaps.** Answering after Withdraw (outcome `void`, no invoice). The made invoice carrying `coupon_id/coupon_cents/taxes/tax_inclusive/discount` exactly (today only lines, total, deal and terms are asserted).
- **M-5. The editor hint does not say when the 30 days start.** The default validity is fixed when the draft is saved (`payments.ts:494`), but the hint says "Left blank, it is valid for 30 days" (`invoice-editor.tsx:497`). A draft saved now and sent in three weeks is valid for about nine days. Reword to name the day: "Left blank, it is valid until Nov 14, 2026."
- **M-6. Decline reasons keep invisible text-direction marks.** `answer/route.ts:11` strips `\p{Cc}` only. Bidirectional overrides and other `\p{Cf}` marks (U+202E) pass, so a reason can display reversed in the owner's list. Strip `\p{Cf}` too, keeping ZWJ for emoji.
- **M-7. The owner's list is labelled "Invoices" but now holds estimates.** Name it "Invoices and estimates" when any estimate is listed: the `aria-label` at `invoice-list.tsx:183` and the section heading on the contact and deal pages.

Carries (not this fix round):
- **Copy or extend an estimate:** an expired or declined estimate has no "Make a copy", and an open one cannot be extended, so the owner retypes it (`copyInvoice` refuses non-invoices). Carry to Task 96.
- **Release steps:** add `/e/*` to the go-live Vercel Firewall rate limits (the in-memory limit is per instance, and `answers.clear()` at 10,000 keys can be sprayed). Before applying the migration on staging, check `select count(*) from payment_settings where invoice_prefix = 'EST-'`: the new check fails the migration if any client already uses that prefix.
- **Sweep index:** the hourly sweep scans invoices without an index on kind and status. Add a partial index `(client_id, expires_on) where kind = 'estimate' and status = 'open'` when invoices grow (a ponytail note is enough now).

## Checks that passed

- **Token (EN153/EN154):** `estimateToken` is an HMAC of `e.<client>.<id>` under LINK_TOKEN_SECRET. Only its SHA-256 is stored, through the service-role `estimate_issue_token` and the existing `invoices_guard_token` marker. Authenticated users have only `select` on invoices. An invoice token never opens `/e/` and an estimate token never opens `/i/` (kind filters plus pgTAP). The deterministic one-link-per-estimate trade-off is the 34a M7 ruling; Withdraw kills it.
- **GET never decides; link scanners are safe:** `page.tsx` calls only `estimate_view` (`stable`, no writes). An open estimate past its date shows Expired without writing. Accept and Decline are POST forms to `/e/<token>/answer`; the route exports POST only and answers with a 303 to `/e/<token>`. No-store, noindex and no-referrer apply (`next.config.ts` `/e/:path*`, page metadata, `referrerPolicy` on the logo). The proxy matcher `e(?:/|$)` skips `/e/` and keeps `/estimates`. The admin-client guard allows only `src/app/(public)/e/**`.
- **Once under concurrency:** `estimate_decide` locks the row (`for update`) and only an `open` estimate changes. Two parallel accepts give one invoice, one event and one Stripe call (integration test). Accept against decline: the second answer gets `already`. Accept against Withdraw: `invoice_void` updates only draft/open rows, so it serializes on the same row lock and the loser gets `void` or "paid or closed". Accept after expiry marks it expired, emits once and makes no invoice. Accept after an edit is impossible: only drafts are editable, and a draft's link does not open.
- **Amounts:** the made invoice copies lines, subtotal, discount, coupon, taxes, `tax_inclusive` and total; `invoices_money_guard` re-checks the sum. The split's `first_due` is the client's local acceptance day, then `private.installments_make` runs (a faithful copy of the 085339 body after its money check; `public.invoice_installments_make` keeps the 42501 check and its grants). The deal is won at the estimate's total, never in a funding pipeline; a status-only client's value stays (EN159); CR024 stays quiet. deposit_on_won skips a deal whose invoice came from an accepted estimate (tested).
- **Decline reason:** the route checks ≤ 500 characters and no control characters. The DB trims it, masks it with `redact_text`, cuts it to 500 and enforces `char_length` 1–500. React renders it as text everywhere; no HTML path.
- **Expiry:** `expires_on` defaults to today plus the client's days and is never before today. The sweep (EN190 CTE claim, `skip locked`, client local date, Deleted excluded) and the decide path both emit `estimate.expired` once. The list shows Expired before the sweep runs.
- **Funding:** an estimate can never bill a funding fee (check). `sendEstimate` refuses text for status-only clients, and the engine step does the same (`ESTIMATE_BY_EMAIL`). The stored copy masks the link and, for status-only clients, the amount. Credit repair is refused by `requireMoney` (EN7).
- **Re-created shared functions, compared line by line:** `invoice_number` (20261014070602 plus an estimate branch), `invoices_plan_guard` (103454; only `kind in ('invoice','estimate')` changed), `invoice_installments_make` (085339 → delegating), `engine_invoice_sent` (20261013222233; estimate → `estimate.sent`), `redact_text` and `redact_json` (20261014070602 plus `/e/`). feat/automation-engine has no newer body of any of them: its 34b/35 re-stamps 20261015112612 and 112614 are byte-identical for plan_guard and installments_make, and 48, 69, 71 and 91 do not touch them. Grants are restated, with no overloads. `send_gate`, `call_record`, `health_check`, `payment_effects` and `payment_record` are untouched.
- **Money grant:** no new member-callable definer. The three `estimate_*` functions are service-role only. `sendEstimate`, `estimateLink` and `saveInvoiceDraft` use `requireMoney`. Estimates sit under the invoices RLS (`payment_reader_ids`).
- **Audit:** `estimate.accepted` and `estimate.declined` are audited with labels. Status and money changes go through `audit_money`; Withdraw is audited as `invoice.void`.
- **Accessibility at 375/390:** no sideways scroll. Accept is a 48 px button and "Decline it" is 40 px (both above the WCAG 2.2 24 px minimum). The reason has a label and hint; outcome boxes use `role="status"` with icons hidden; the table has a caption and folds quantity and price under the line; axe passes in the e2e. The built shots match the mocks; the "N" bubble is Next's dev badge. The expired shot's "Issued Oct 15 / Valid until Oct 1" comes from the shot fixture, not a reachable state.
- **Plain words:** good throughout ("Accept the estimate", "You declined this estimate on …", "This estimate was withdrawn.").

## Rulings on deviations

1. **page.tsx plus answer/route.ts instead of one route.ts:** accepted (Next cannot have both at one segment; it matches `/s/[token]/decline`).
2. **/i/-style server-issued token instead of `linkToken("e")`:** accepted; this is what the brief requires (EN153/154). Removing the unused `"e"` kind from links.ts is fine.
3. **One shared template in every pack, installed off:** accepted. One copy is better than three; a business that never sends estimates never starts it.
4. **Follow-ups by email only, with a call task at day 7:** accepted. It keeps the funding offer policy in every pack. The `marketing` purpose follows the lawyer-packet default. Expiry ends the run, which is correct.
5. **Five goals** (adds `estimate.expired` and `invoice.voided`): accepted.
6. **Fixed engine words with no amount:** accepted (EN10 holds in stored copies; nothing staff type reaches the customer).
7. **Team alert inside `estimate_decide`, not a template node:** accepted.
8. **Acceptance opens the invoice with no message:** accepted. The customer is on the page with its link, and `invoice.sent` starts the reminders. This is subject to I-1: a deal with an earlier payment request must not be opened automatically.
9. **Deal won at the estimate's total on acceptance:** accepted (as a paid invoice wins it). Same subject to I-1.

## Rulings on concerns

- **Six shared functions re-created in lane 2:** verified as above. At the cherry-pick, re-stamp 20261015113101 after feat's newest (now 20261015125258_monthly_results, plus any newer such as the uncommitted 20261015130447_contacts_leads_filter in the main checkout). Keep the order and re-check that none of the six changed on feat since this review.
- **seed:packs:** needed at the merge and on staging (13 packs; feat's versions equal the base's, so there is no number clash).
- **Engine step without an integration test:** this becomes M-3.
- **In-memory rate limit:** accepted for now with the go-live firewall carry above.
- **One link per estimate, never rotated:** accepted (34a M7).
- **Deposit due on the acceptance day:** accepted (the owner can change the draft invoice when it is held, I-1).
- **Scoring:** carry `estimate.accepted` to the Merge (34b+35+36) as progress.md says. Expect textual conflicts at the cherry-pick in `src/proxy.ts`, `next.config.ts`, `conditions.ts`, the admin-client guard and the labels tests (feat added `/c/` and score lines); they are mechanical.

## Fix round 1

1. C-1: `createLink` resolves an estimate to its made invoice, else `NO_INVOICE` before the provider. Estimate shape check: no `provider_invoice_id` and no `hosted_url` (new migration). Integration test.
2. I-1: `estimate_decide` flags `review` when the deal already has another non-void invoice or payment link. The route leaves the invoice a draft and tells the owners. Integration test.
3. I-2: settings fields for the estimate prefix and validity days, with an in-words refusal of an equal prefix. Unit and e2e assertions.
4. I-3: the redemption moves to the made invoice on accept. Declined and expired estimates' uses stop counting (`coupon_redeem` re-created from its newest body, plus the two app counts). pgTAP.
5. M-1 to M-7.

All database changes go in a new migration (never edit 20261015113101 now that it is reviewed), made with `npx supabase migration new`, with functions re-created from their newest bodies and grants restated. Re-run test:db, int, unit, e2e estimates+payments+invoices, typecheck, lint and build. Add shots for I-2 (the settings form at 1440 and 390).

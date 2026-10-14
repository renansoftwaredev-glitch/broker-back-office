# Task 26 carries (controller, 2026-10-13)

Connector task: Stripe facts in task-26-verify.md (DIFFERS / NOT FOUND rows win over the brief). Exact values stay in task-26-brief.md. Start after Task 25 is complete (its Stripe client, `new Stripe(...)` pinned to 2026-09-30.endive, mock and webhook patterns are reused).

## Rulings from task-26-verify.md (VERIFIED 35, DIFFERS 5, NOT FOUND 2) — EN168
1. **OAuth stays (EN28):** connect the client's EXISTING Standard account via OAuth (`scope=read_write`); Stripe calls OAuth "not recommended for new platforms" but it is the only path that keeps the client's own account. Record this in the report. Calls use the platform key plus `Stripe-Account`; never store or use per-account tokens.
2. **Callback:** exchange the code once; never retry `/oauth/token` (a second call with the same code revokes the connection). A failed exchange shows plain words and asks to connect again.
3. **Webhook (`@accounts`):** read the connected account from the event's top-level `account`; check `livemode` against the environment; raw body cap, signature on the exact text, event-id dedupe, re-fetch before writing (as Task 25). `account.application.deauthorized`: do not re-fetch (access is gone); mark the connection disconnected from `event.account`; a failed re-fetch for a just-disconnected account is ignored, not retried.
4. **Events:** add `checkout.session.async_payment_succeeded`, `invoice.voided`, `invoice.marked_uncollectible` and `charge.dispute.closed` to the brief's list. A checkout counts as paid only when `payment_status === 'paid'` or on the async success event. A voided or uncollectible invoice stops the overdue sweep and the chaser.
5. **Invoice order:** create the invoice with `collection_method=send_invoice` and `days_until_due` (or `due_date`), then the invoice item with `invoice=<id>`, then finalize; read `hosted_invoice_url` only after finalize. Idempotency keys on each call.
6. **Rate limits:** treat 100 req/s live as shared by all clients (NOT FOUND whether per account); bound every loop and batch the sweep.
7. **Release notes for Renan:** Connect enabled with "Enable onboarding accounts with OAuth"; platform profile; the Connect client id; a connected-accounts webhook destination with the events above, Snapshot payload, version 2026-09-30.endive. Nothing sets an application fee (FR66, PR5).

## Earlier carries
8. **Disconnect (EN99):** reuse the generic `disconnectProvider` Task 27 built; the Stripe disconnect also calls `POST /oauth/deauthorize` and clears the connection in the database (not TypeScript-only; ledger M9).
9. **Task 24 concerns:** the payment provider's connection joins what a published workflow needs; the webhook route adds the provider name to each event before recording; emit `payment.disputed` on `charge.dispute.created`; set Stripe's capabilities truthfully.
10. **EN160a:** createLink (and any path that creates an invoice row from a provider event) looks up by provider and provider invoice id before inserting, so a retry uses no invoice number.
11. **EN160b — Ruling EN169:** a provider's own invoice number is stored in its own column (`provider_number`), never in `number`; our per-client `INV-0001` sequence stays the only `number`, so the unique (client_id, number) index never meets a provider number — why: one number scheme per client — cost: one column.
12. **Task 25 M4:** when a proposal is re-sent as a new version, deactivate the earlier version's payment link (Stripe `active=false`) before the new one is made.
13. **EN141:** the invoice chaser texts first, email as the fallback (send gate and quiet hours apply; DND respected).
14. **ghl-gaps #8:** add a `payment_receipt` template (customer receipt after a payment) to the payment templates this task ships.
15. **Stripe 409/423** are transient (ledger l.165).
16. **Money access (EN10):** Stripe is refused for funding and credit-repair packs (PY001); keep it so; no amounts or links in run vars or history for status-only clients.
17. **Newest bodies:** re-created functions start from their NEWEST body; grants restated; no overloads.
18. **E3 gate** is part of this task (as the plan says): run it fully and record it.
19. **Machine/rules:** LEDGER\pc-context.md; NODE_OPTIONS=--max-old-space-size=4096 for integration and e2e; never call real Stripe (mock only); load `stripe-best-practices`; WCAG; facts-only copy; never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000/3200/563xx.

## From Task 25 re-review (EN171b)
20. **A paid setup fee must never be dropped:** `recordProposalPayment` (platform.ts:402-408) returns silently when the proposal is no longer in the agency's alert client. Record the payment against the proposal's own client whenever that proposal version carries a link Trifecta issued (its stored payment-link id matches the session's link); otherwise log an error with proposal and session ids (codes only) and keep the event retryable. Test both.
21. **Billing status guard in the database:** for a row with `stripe_customer_id` set, a member write that changes `billing_status` is refused (or ignored) in the database, not only in the app.

# Task 24 report: the payment seam (invoices, payments, default provider, manual payments, the numbers)

Status: DONE_WITH_CONCERNS (everything in the brief and carries 1–7 is built and green; the concerns are hand-offs and deviations, below)
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 602d187. Commits (staged by path, one trailer, not pushed):
- 76e6132 feat(payments): invoices, payments, the default provider, manual payments, their effects and the money numbers (SQL)
- dfc6655 feat(payments): the provider seam, the manual provider, payment steps and triggers, invoice conditions and due-date waits
- 6ad894e feat(payments): provider seam, invoices and payments, manual payments, deal effects and the money numbers (the brief's subject: the UI)
- 42a940c test(engine): an invoice due-date wait with no invoice ends the run; payment steps never run for a demo client

## Gate (one run each, after 42a940c, in this checkout)

| Step | Result |
|---|---|
| `npx supabase db reset` (once, mid-task, see TDD) | then `npm run seed:packs` (13 packs) and `npm run demo:seed`, both 0 |
| `npm run test:db` | 84 files, 4460 tests, PASS |
| `npm test` | 181 files, 4622 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 42 files, 406 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (types committed in 76e6132) |
| `npm run build` | success |
| whole e2e (`npx playwright test`; whole suite because tests/e2e/users.ts gained helpers) | 300 passed (19.6 m). The dev-server line "The destination stream errored while writing data" showed, as since Task 13; no test failed |
| `npm run demo:reset` | 0 |

## TDD evidence
- pgTAP `payments.test.sql`: written first; run on a database without the migration (migration moved aside, `db reset`): 50/50 failed. With the migration: 50/50 pass. (A first `supabase migration down` stopped on the vault bucket and left the local db half-reset; `db reset` + `seed:packs` + `demo:seed` repaired it.)
- Unit `tests/unit/payments/capabilities.test.ts` and `tests/unit/actions/payments.test.ts`: written first, RED (the modules did not exist), then GREEN (28 with the admin-client guard).
- Written after the code they test (not seen red): the invoice due-date wait unit tests (step.test.ts), `tests/integration/payments.test.ts` (5), the HQ summary unit test, `tests/e2e/payments.spec.ts` (4) and the e2e/pgTAP guard updates.

## Built, file by file

### SQL: `supabase/migrations/20261013222233_payments.sql` (made with `npx supabase migration new payments`)
- `private.payment_reader_ids()` (stable definer, aal2 through accessible_client_ids, none in Deleted): accessible clients minus funding / credit-repair clients outside `money_client_ids()` (its newest body, 20261012194253). Granted to authenticated only (policies).
- `public.payment_settings`: client_id PK, `default_provider` (8 keys, default manual). Members select (accessible); owners and admins insert (client_id, default_provider) and update (default_provider) by column grants + admin_client_ids policies; `audit_settings`; `set_updated_at`. PY001 `private.refuse_stripe_for_status_only()` (definer, before insert or update) for `pack_key in ('funding','credit-repair')`, the brief's message.
- `public.invoices`: the brief's columns and checks, plus `description` (1–200, what createInvoice's "description" is stored in; reject_sensitive) and `created_by`; `number` defaults to `INV-<id>` (trigger); composite FKs to contacts and opportunities (set null) with indexes (EF28); `unique (client_id, provider, provider_invoice_id)`. PY002 `private.refuse_credit_repair_invoice()` (definer, before insert) for every credit-repair invoice (EN7). `invoice.sent` emitted once when `sent_at` is first set. Members select through payment_reader_ids; no member write.
- `public.payments`: the brief's columns (status not null), plus `note` (1–500, reject_sensitive); FKs to invoices/contacts/deals (set null) with indexes; `(client_id, paid_at)` index. Members select through payment_reader_ids; no member write.
- `private.payment_effects` (postgres-owned, no API role): recomputes the invoice (net of refunds; paid / partially paid / back to open); a newly paid invoice on an open deal outside a business_funding/personal_funding pipeline moves it to its pipeline's first won stage with value = net paid on its paid invoices, plus a stage_change line, inside a subtransaction (a guard's refusal leaves the deal and never rolls the payment back, carry 5); the timeline line `Payment received: $X (Provider)` with `payment_id`; `recovered_by_enrollment_id` = newest non-test run whose subject is the invoice; events payment.received / payment.failed (not for a voided manual payment) / payment.refunded / invoice.paid, subject the invoice (else the contact), `match {provider, kind}`.
- `public.payment_record(client, event jsonb)` (service role only, definer): validates; upsert by (provider, provider payment id) — insert-or-lock, a repeat changes nothing, a status only moves forward, refunds only grow. The event JSON carries `provider` (PaymentEvent has none; the route adds it).
- `public.payment_record_manual(invoice, cents, method, note)` (authenticated, definer): require_client_access, then payment_reader_ids (42501 otherwise), cash/check/other, an invoice that is draft/open/partly paid, at most the amount due; provider manual, recorded_by = auth.uid().
- `public.payment_void_manual(payment)` (authenticated, definer): require_client_admin (CR007 for staff); a succeeded manual payment becomes failed/VOIDED (kept, counted nowhere), the invoice is recomputed, the line `Payment removed: $X (Manual), recorded by mistake`, audit `payment.void` (ids only). The deal is left where it is.
- `public.payment_summary(client, from, to)` (security invoker): collected (net of refunds), recovered, refunded, count, on the client's local days.
- `public.agency_hq_summary` dropped and re-created from its newest body (20261011080303_hq_problems_fixes.sql; later migrations only mention it) + `collected_month_cents` (local month, net of refunds; null for a funding/credit-repair client without the money power, read through `public.client_powers` since an invoker function cannot name schema private). Grants restated.

### pgTAP
- New `payments.test.sql` (50): every brief assertion plus forward-only statuses, partial refund, malformed event, PY001 for exactly the two packs (an hvac-like client may pick Stripe), the settings audit, staff without the grant (no invoice, null HQ cell, no manual payment), G with the grant reads them, member writes refused, void reopens the invoice and writes the line.
- `rls.test.sql` / `access.test.sql`: fixture rows for the three tables; verbs: payment_settings INSERT,SELECT,UPDATE, invoices/payments SELECT. `schema.test.sql`: the three in the read-only branch (EF11). `sensitive_guard.test.sql`: invoices and payments in the guard list. `agency_hq_summary.test.sql` +2 (Chicago month boundary, net of refunds, future and failed payments left out; 0 not null).

### TypeScript
- `src/lib/payments/capabilities.ts`: PAYMENT_PROVIDERS, Capabilities, CAPABILITIES (every row all false: Manual has none; provider tasks fill theirs from Verify first), PROVIDER_NAMES, `providerActions` (Record always, Refund only with refunds).
- `src/lib/payments/provider.ts`: PaymentEvent, PayContext, PaymentProvider, `paymentProvider(key)`, `NO_STRIPE_PACKS = STATUS_ONLY_PACKS`, `paymentProvidersFor`, `paymentRegistry.forClient` (the default, or null when it is not built / not connected / not allowed for the pack: callers fail closed, never fall back).
- `src/lib/payments/providers/manual.ts`: createLink → NO_PAY_LINKS; parseWebhook → null.
- `src/lib/payments/spec.ts`: actions `payment.create_link` (amount deal_value | invoice_total | {cents}, description; idempotent_key; needs payment_provider; on_fail task) and `payment.refund`; triggers payment.received, payment.failed, payment.refunded, invoice.paid, invoice.sent (subjects invoice, contact). Spread into catalog.ts.
- `src/lib/funding/thresholds.ts`: `CREDIT_REPAIR_PROVIDERS = ["authorize_net", "nmi"] as const` with its basis (EF3).
- `executors.ts`: `payment.create_link` (credit-repair → CREDIT_REPAIR_CHARGE_ONLY before any provider call; NO_AMOUNT; NO_PAYMENT_PROVIDER; step key = idempotency key; the link kept as an invoice: an unlinked invoice it was made for takes it, else an upsert of a payment_link invoice; vars.pay_link, which step.ts already drops for status-only runs, EN10); `payment.refund` (the invoice's newest counted payment, through its own provider only when that provider refunds and is the client's provider; NO_INVOICE / NO_PAYMENT / REFUND_NOT_SUPPORTED). `run.ts` Providers.payments (a test's registry).
- `conditions.ts`: CONDITION_FIELDS invoice.status / kind / total_cents / amount_paid_cents / due_on; `loadInvoice` (subject invoice, else the contact's most recent open invoice) and `loadInvoiceById`; `loadFacts` fills `invoice`; INVOICE_WORDS (invoice fields only, so a tag "paid" keeps its spelling).
- `step.ts`: the `record` wait on `invoice.due_on` (carry 4): due day 09:00 in the client's zone [A] + offset; keeps `wait.invoice` and re-reads it by id at every visit (gone NO_INVOICE, paid/closed INVOICE_CLOSED, no due date NO_DUE_DATE, moved later re-arms); the EN116 on-time margin; max_days hard bound (WAIT_MAX). `{{invoice.pay_link}}` reads the run's invoice's hosted_url after vars.pay_link.
- `definition.ts` GOAL_EVENTS + payment.disputed (words in step-card, test-run ×2, gallery). `describe.ts` REASON_TEXT for every new code. `common.ts` CODE_MESSAGES PY001, PY002. `registry.ts` input `pay_amount` and `step-card.tsx` its field (select + dollars). `load.ts` status.payments = the default provider makes links and is connected (false for Manual).
- `src/lib/actions/payments.ts` (`"use server"`, joins ALLOWED, EF13): createInvoice (member session reads the client first; credit repair refused in words; funding needs the money power; Manual default only, written via scopedDb), recordPayment (member session pre-checks status and amount due, then the definer), voidManualPayment, setDefaultProvider (requireClientAdmin; outside paymentProvidersFor → "Connect X first", or PY001's words for Stripe on a status-only client; update-then-insert).

### UI
- `src/components/invoice-list.tsx`: "Invoices" on the contact page (all of the contact's) and the deal page (that deal's only, B21): number, description, status in words, total, due, paid, payments; "Record a payment" opens Amount paid (the amount due filled in) and Paid by (Cash): "Save", then a live-region notice and router.refresh (the invoice shows Paid and the timeline line, no reload). Owners/admins: "Remove" on a manual payment (confirm). "New invoice" (Manual). Funding/credit-repair members without money: "—" with a sentence. Credit repair: "Credit repair billing is not available yet."
- Settings → Payments (`settings/payments/page.tsx` + `payment-settings-form.tsx`): owners and admins only (404 otherwise), options from paymentProvidersFor, a saved provider that can no longer be used is named. Tab after Access and Authorizations/Vault log (EN16); design.spec count 11 → 12 (the count had already reached 11 before this task).
- Dashboard: fifth cell "Collected this month" (payment_summary, local month; "—" for a status-only client's member without money); not a link (no payments list yet); grid 2 columns, 5 from 1280 px.
- HQ: tile "Collected for clients this month" for everyone (nulls left out); staff 4 tiles on one row, owner 6 on two rows of three.

### Tests changed
- Unit: registry (labels, samples, on_fail, delivery), definition (goal events), describe (non-reason codes PY001, PY002, NMI, VOIDED), gallery (trigger sentences), step (invoice waits replace the NOT_BUILT case), hq/summary (+1), payments capabilities (5) and actions (11), admin-client guard.
- Integration: payments.test.ts (5); engine.test.ts (an invoice wait with no invoice exits NO_INVOICE; the Skip test uses the approval step, still NOT_BUILT); demo.test.ts (payment steps never reach a provider for a demo client).
- E2E: payments.spec.ts (4), hq.spec.ts (seeded payment, tile counts), design.spec.ts (12 tabs); users.ts gains seedInvoicedDeals, paymentDefault, seedPayment.

## Deviations
1. `PaymentRegistry.forClient(db, packKey)`: scopedDb cannot read `clients` (no client_id column), and the pack is needed to refuse Stripe for status-only clients; StepContext already holds it.
2. `paymentProvider(key)` returns `PaymentProvider | null` (null while a provider is not built).
3. Extra columns: invoices.description, payments.note; invoice numbers INV-<id>.
4. A voided manual payment is kept (failed, VOIDED), not deleted; the deal is not moved back.
5. "Collected" everywhere is net of refunds.
6. createInvoice works with the Manual default only; another default answers "not connected" until a provider with hosted invoices exists (Task 26).
7. A link made for "invoice_total" attaches to that invoice when it has no provider id (its provider becomes the link's).
8. The dashboard cell is not a link.

## Concerns for later tasks
- Task 26: Stripe fills CAPABILITIES.stripe and BUILT; createInvoice through createInvoice(); connectionProviders should add the payment provider's connection to version needs (not done here); the webhook route adds `provider` to the event JSON for payment_record; payment.disputed has no emitter yet.
- PY001 fires only on payment_settings writes: a client moved onto a status-only pack with Stripe saved keeps the row; the registry refuses it at use and the settings page says so. A trigger on clients.pack_key could clear it.
- Progress l.114 carry (EN10): no amount placeholder exists here, but a status-only client's message body holding `{{invoice.pay_link}}` is readable by staff without the money grant through messages_select (a link, not an amount). Tasks 26/38 should decide.
- The test run (test-run.ts) still says record waits are not available (pre-existing for appointment waits too); the invoice wait is not mirrored there.
- payment.refund is owner/admin-only only through publishing (workflow_publish is owners and admins); no provider can refund yet.
- The recorded amount wait time (09:00 local) and "the contact's most recent open invoice" are [A].

## Final message

DONE_WITH_CONCERNS. Commits 76e6132, dfc6655, 6ad894e, 42a940c. Tests: pgTAP 4460/84 files, unit 4622/181, integration 406/42, e2e 300/300 (whole suite), typecheck/lint clean, build ok, gen:types no diff, demo:reset 0. Concerns: forClient takes the pack key (scopedDb cannot read clients); paymentProvider returns null for unbuilt providers; Task 26 must add the payment connection to version needs, the webhook's `provider` field, payment.disputed and Stripe's capabilities; PY001 is not re-checked when a client moves onto a status-only pack (the registry fails closed); a status-only client's message holding {{invoice.pay_link}} is readable by staff without the money grant (l.114 carry, Tasks 26/38); the test run does not mirror record waits; some tests were written after their code (listed under TDD).

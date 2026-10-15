### Task 37: Subscriptions — reminders, Cancel Subscription, failed-payment retry for every provider (R3; LANE 2, feat/lane2e on 5412db0d)

**Plan text:** docs/superpowers/plans/2026-10-09-automation-engine.md "### Task 37". Build on Tasks 25 (Stripe billing), 26 (Stripe connect), 34b/35/36 (invoices, installments, recurring, estimates), 41 (Authorize.net).
**Changes to the plan:**
- Verify first against live docs (Stripe subscriptions, invoice pay with idempotency, cancel_at_period_end; Authorize.net ARB — does it support off-session retry or cancel? record URLs and dates; decide capabilities from facts).
- Recurring invoices (Task 35) are Trifecta's own scheduler; provider subscriptions are mirrored here — keep them distinct and say so in words on screen.
- Carry from Task 36 re-review 2: reuse an invoice's hosted_url instead of making a second payment_link (payment.retry and createLink).
- `failed_payment` retries never text a funding (status-only) client's customer about money by text (funding offer policy); email only for them; consent/STOP rules through the send gate.
- Design: subscriptions list on the contact page and Get paid, cancel with a confirm in words; mock first (impeccable, Operate mode); screenshots 1440 + 390 into LEDGER\design\built\37\.
**Rules:** integer cents; money grant 42501; audit; idempotency keys per subscription/step; sweep with CTE claim + batch cap on the client's local date (EN190); payment functions from NEWEST bodies (34b, 35, 36 re-created several), grants restated, no overloads; never re-create send_gate, call_record or health_check; migrations via `npx supabase migration new`; packs bumped; plain words; WCAG.

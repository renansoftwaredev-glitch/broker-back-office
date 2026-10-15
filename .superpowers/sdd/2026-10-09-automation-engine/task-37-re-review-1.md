# Task 37 re-review 1 (fix round 1)

Scoped re-review on 2026-10-15 of af765a62 on 6c8ecb58 (lane 2, feat/lane2e), migration 20261015165814_subscriptions_fixes.sql, against
task-37-review.md. This was a read-only review: I ran no tests. Read: task-37-fix-1-report.md, `git diff 6c8ecb58 af765a62`, and the new
390 px screenshot.

## Verdict: Approved

Every review item is addressed. The remaining notes are minor and go in as carries, with no further round.

## Item by item

**I-1 (EN230): ADDRESSED. No path charges while Stripe retries.**
- `stripe.ts` `retryState` is a GET of the invoice, mapped to one of four states:
  - paid → `paid`
  - open with `next_payment_attempt` set → `provider_retrying`
  - open with no next attempt → `chargeable`
  - anything else → `closed`
- `step.ts:799-817`: on a fresh step, `provider_retrying` takes the message path (`RETRY_TEXTS.pay` through sendMessage and the send gate;
  `statusOnly` → email). `paid` and `chargeable` go to the executor.
- `executors.ts:537-556`: the executor reads again before `invoices.pay`, so a race between the two reads ends `PROVIDER_RETRYING`, not a
  charge. `paid` ends `ALREADY_PAID` with no call.
- **Failed first read (concern 1), accepted:** a failed read is treated as `chargeable`, but the executor's own read must still succeed
  before any charge. If that read fails, `onAccount` throws a ProviderError and the step is held or retried. It never charges unread. The
  worst case is no pay-link message that day, which is the safe side.
- **Resume:** the step row's provider decides.
  - The charge is begun with `spec.connector` ("core"), at `step.ts:1094`.
  - A message is begun with its sending provider (or "demo").
  - Nothing rewrites `step_runs.provider` later; the finish SQL sets only status, ref and code.
  - So a step never changes its way half done.
- **Idempotency:** the charge stays under `${stepKey}:pay`.
- **Describe words:** `INVOICE_CLOSED`, `PROVIDER_RETRYING` and `CANCEL_OUT_OF_DATE` all have words (`describe.ts:245, 260, 261`).

**I-2: ADDRESSED.**
- `provider_started_at` comes from Stripe's `start_date`.
- `subscription_from_provider` (`165814:64-72`) emits created only when that start is within 2 days [A]. Otherwise it sets `started_at`
  silently.
- `older_active` (`executors.ts:518-530`) uses `.lt("provider_started_at", …)` ordered by it. A sub with no provider start cancels nothing.
- pgTAP covers the 30-day backfill, the 1-hour emit-once and the 47-hour boundary. The integration test covers the later sibling
  (deviation 2 accepted: `older_active` is TypeScript).
- Accepted nuance: a subscription Stripe backdated, or one whose first event reaches us more than 2 days late, starts no workflow. Both
  are on the safe side for plan_change.

**I-3: ADDRESSED. Deviation 1 (the copy's read time in the key) is accepted.**
- **Keys:** `cancelRequestKey` (`subscriptions.ts`) is sub + way + `next_charge_on` + `synced_at`, and the Stripe key carries the same
  two. An un-cancel at Stripe produces a newer copy (M-1 makes the copy only move forward), so a second cancel gets a new key and is sent.
  The same click or run on the same copy asks Stripe once.
- **Can it send duplicates now? In narrow races only, and none of them matters for money.**
  1. A second caller finds run A's request "sending", re-reads Stripe before A's call has landed, frees the row and sends too.
  2. Two callers hold different copies (a click and a step).

  Neither path charges or refunds:
  - Both ways have the same effect if sent twice. A second `cancel_at_period_end=true` changes nothing. A second DELETE is refused, then
    settled by the re-read in the catch path.
  - `subscription_cancelled_here`'s `where … not s.cancel_at_period_end` and `status <> 'canceled'` let only the first record write the
    audit row and the `subscription.cancelled` event.
  - A's later `finish('done')` meets the row that B set back to "sending" and closes it; B's finish then moves nothing. No error, no
    second audit.
- **Settling from Stripe is right:**
  - `done` + Stripe shows it → record and return true.
  - `unknown` → re-read; when Stripe shows it, done; otherwise free and send.
  - A failure or lost answer → re-read before freeing.
  - The member action never says "cancelled" when nothing changed (`actions/payments.ts:1562-1563`).

**I-4: ADDRESSED.** `subscription_invoice_keep` (`165814:100-102`) returns null for a credit-repair client before the insert, with pgTAP.
Re-created with `create or replace` on the same signature, from its only body (152456), with grants restated.

**I-5: ADDRESSED.** The Plan cell is `min-w-36 break-words` and Amount is `min-w-24`. The new `built/37/payments-subscriptions-390.png`
wraps by word ("Personal training / add-on"), matching the mock.

**Minor items:**
- **M-1: ADDRESSED.** The `synced_at` guard is at `165814:40-42`. The time is taken after the fetch returns (`subscriptionWithEmail`, and
  `mirrorOf` for the cancel answer). `canceled` stays sticky. pgTAP has the out-of-order case.
- **M-2: ADDRESSED.** `invoice.payment_failed` re-fetches the subscription, and `apply()` mirrors it before the keep.
- **M-3: ADDRESSED.** "your next payment … is on {{event.renews_on}}", still with no amount.
- **M-4: ADDRESSED.** `amount_varies`, shown as "Varies".
- **M-5: ADDRESSED.** Both clients now have SMS: the plain client gets one text and no email, the funding client gets one email and no
  text.
- **M-6: ADDRESSED.** The help text, the comment and the start-page sentence say "started before this one, add-ons too".
- **M-7: ADDRESSED.**

**Functions:**
- `subscription_from_provider` is dropped (14 arguments) and re-created (17), so there is no overload; its revoke and grant are restated
  for the new signature.
- `subscription_invoice_keep` is replaced on the same signature, with grants restated.
- Both come from their newest (only) bodies in 152456.
- 152456 is untouched. send_gate, call_record and health_check are untouched.

## Ruling: no pack bump for the M-3 words (deviation 3)

Accepted. No second bump now.
- The versions are lane-2 only: membership 7→8, hvac and funding 8→9, ai-agency 10→11 against feat's current 7, 8, 8, 10.
- They have never been seeded outside lane-2 local databases. The Staging Supabase is linked only from the Staging worktree, and Task 37
  is not merged.
- The lane-2 database is reset at every gate.

Carry to the Task 37 merge: at the cherry-pick, set each of the 13 packs to one past feat's version at that moment (feat moves on: Task 98
and others may bump first). The merge then runs `seed:packs` on a db reset. That guarantees `seed:packs` never meets changed content
under one version. Any database that seeded af765a62's parents needs a reset (the report already says so).

## Minor notes (carries, no re-review)

- **N-1** (`subscriptions.ts`, the `begun === "done"` branch): `CANCEL_OUT_OF_DATE` asks the member to refresh. A refresh only helps if
  the webhook has brought a newer copy, and when the five `customer.subscription.*` events are missing from the Connect endpoint (the
  go-live carry), it never will.
  - Fix: write the re-read copy into the mirror (`keepSubscription(ctx.db, sub.provider, now)`) before throwing, so the next click has a
    new key.
- **N-2** (`goals.ts:95`): "text the customer the day of their next payment" can be read as "texts on the payment day".
  - Fix: "tell the customer by text the day of their next payment, or by email when a text cannot go."
- **N-3:** resume stability has no test (the report says so). Add two integration checks:
  - A charge step begun, then made to fail transiently while Stripe turns to retrying, resumes as the charge and ends `PROVIDER_RETRYING`.
  - A message step stays a message.
- **N-4** (390 px): Amount wraps as "$49.00 a / month".
  - Fix: a non-breaking space inside "a month" in `priceWords`. Also "Varies a month" reads oddly; "Varies, monthly" or "Varies each
    month" reads better.

## Carries and open items
- **Go-live (unchanged), Stripe sandbox checks:**
  - `invoices.retrieve` (`next_payment_attempt`) and `invoices.pay` on a connected renewal.
  - `expand` on DELETE.
  - The five `customer.subscription.*` events on the Connect endpoint.
- **Merge:** keep 20261015165814 right after 20261015152456, both after feat's newest. Re-bump the packs as above. N-1 to N-4 go with the
  next touch of these files, or in the merge.

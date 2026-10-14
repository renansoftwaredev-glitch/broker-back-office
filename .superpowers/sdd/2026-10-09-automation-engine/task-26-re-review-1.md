# Task 26 re-review 1 (fix round 1: 8d8e09a..e5f586b, commits 019fccc and e5f586b; ruling EN184)

### Finding Verdicts

- **I1 — ADDRESSED.**
  - `src/lib/payments/providers/stripe.ts:181-185`: a re-fetch is "nothing to do" only for 403 `account_invalid`, 404 `resource_missing`, or a 401/403 when the connection is already not `connected`. Every other error goes to `stripeFailure`, so the route answers 500 and does not mark the event done (`route.ts:65` is never reached).
  - The route passes the connection's status in (`route.ts:59,64,75`).
  - The event cannot loop forever. A 401/403 for an account that really is gone resolves in one of two ways: 403 `account_invalid` is dropped at once, and anything else is dropped once the deauthorized event marks the row `invalid`. Stripe also stops redelivering after 3 days. A disconnected client (no row) is still marked done (`route.ts:64`).
  - The test redelivers a 403 `permission_error`: the first delivery gives 500 with `stripe_event_seen` false and no payment, the redelivery records it, and a 401 also gives 500.
- **M1 — ADDRESSED.**
  - Only `CONNECTION_MISSING` deletes the draft (`payments.ts:146-149`). It is raised by `connectedAccount` before any Stripe call, so no Stripe object can be orphaned.
  - Any other failure keeps the draft. `keptDraft` (`payments.ts:103-118`) reuses it only when all of these match: status `draft`, the same provider, kind `invoice`, contact, deal, amount, description and due date, and an age under 23 hours. That keeps it inside Stripe's 24-hour key life, and reusing the same row id gives the same `invoice:<client>:<id>:*` keys.
  - It cannot attach a second Stripe invoice:
    - The customer is found by email, or created under the same key.
    - The invoice, item and finalize calls replay on the same keys.
    - The mock now refuses a reused key whose body differs (`mocks/stripe.ts:262`).
    - Both new tests assert exactly one Stripe invoice and the same row.
  - `auto_advance: false` (`stripe.ts:74`) does not affect our path. The app finalizes explicitly, and `hosted_invoice_url` exists after finalize. The pay link and the chaser go through our own send gate, and nothing relied on Stripe's own email.
- **M2 — ADDRESSED.**
  - `packs/overlays/roofing.json` has its own `payment_link_on_complete` on `delivery/final_inspection`, and moves to `delivery/invoiced`, which roofing has. The overlay's workflows replace the base's by key (`merge.ts:26`).
  - The new content test (`content.test.ts:1111-1134`) is meaningful:
    - It walks every pack's merged pipelines and every template's `opportunity.stage_entered` trigger and `move_stage` node.
    - It asserts `checked > 0`, and the report says it failed on roofing first.
    - A second test pins roofing at `final_inspection` and the other three packs at `completed`.
- **M3 — ADDRESSED.** One new integration test covers four cases, each on a client that owns the account:
  - a live-mode event is dropped before any read (no request is made);
  - an `unpaid` session records nothing;
  - `async_payment_succeeded` records the payment and marks the invoice paid;
  - the same event id delivered twice is applied once, with no second re-fetch.
- **M4 — ADDRESSED.**
  - `callback/route.ts:75-92` reads the stored `account_ref` before the upsert. It deauthorizes the old account only after the upsert succeeded and only when the old account differs.
  - A 23505 (`stripe_in_use`) or PY001 returns earlier, so the old account stays.
  - It cannot cut off another client: the partial unique index on `account_ref` means no other client holds the replaced account.
  - The test checks both directions: a different account is deauthorized, and the same account connected again is not.
- **M5 — ADDRESSED.**
  - `route.ts:79` skips a deauthorization whose `event.created` is earlier than the connection's `updated_at` (whole seconds).
  - For a Stripe row, `updated_at` moves only on a reconnect (the callback) or on marking the row `invalid` (step.ts:119, the disconnect, the deauthorization). So the skip either avoids a stale invalidation or skips one that is already in effect.
  - The earlier "deauthorized … holds payment steps" test still covers a fresh event.
- **M6 — ADDRESSED.**
  - `20261014034156_stripe_connection_stop.sql` re-creates `private.refuse_stripe_connection` from its only body (20261014020655) with the same signature, so there is no overload. The revoke is restated, and the trigger is unchanged.
  - The bypass covers only an UPDATE that keeps provider, client and account and sets `invalid`. An insert or a reconnect still raises PY001.
  - pgTAP (plan 18) covers it: mark stopped works, reconnecting raises PY001, the owner's disconnect works, and nothing is left.
  - The migration stamp is newer than every earlier one. Ordering against lane 2's re-stamped Task 31 migrations (EN183) at the cherry-pick is the controller's call.
- **M7, M8 — carried** as ruled (EN184). Not touched, which is correct.

### New Breakage in the Fix Diff

No Critical or Important issues. Two Minor ones, both safe to carry:
- **N1 (Minor), `src/lib/actions/payments.ts:151`:** every failure other than a missing connection or removed access is reported as "Stripe may have made this invoice … Make the invoice again". That includes a permanent refusal: `ProviderError` with `retryable=false`, a 400 `invalid_request_error`, or `idempotency_error`. Such a draft can never finish, and retrying repeats the same refusal. One case can produce an `idempotency_error` by itself:
  - `when` (`stripe.ts:73`) is computed from `Date.now()`.
  - A due date of today, retried late in the day after the first try, flips from `due_date` to `days_until_due: 1`.
  - The reused key then carries different parameters.

  Nothing is lost or duplicated; the result is a stuck draft and misleading words. Carry to Task 34 (invoice tools):
  - Fix `when` at the first try, or derive it from the stored due date alone.
  - Word a non-retryable refusal as "Stripe refused this invoice" and let the owner remove the draft.
- **N2 (Minor, as noted in the report):** a draft that is never finished keeps its INV- number. It is never swept or chased, because the sweep reads `open`/`partially_paid` only. Removal belongs with Task 34's invoice tools, as the implementer marked.

### Out-of-Scope Observations

- `src/app/api/hooks/stripe/connect/route.ts:64`: a paid event delivered after the owner has disconnected Stripe finds no row and is marked done. A payment taken just before the disconnect is never recorded. It cannot be re-fetched once access is gone anyway, but the event's payload (Snapshot) still names the session or invoice. Candidate for the next payments task: record from the Snapshot when the invoice or link is ours and the account was ours.
- A client that connected Stripe with no pack and was later moved onto funding or credit repair can now have its row stopped and removed in SQL (M6). However, the Stripe card is hidden for those packs (`hiddenForPacks`), so the owner has no Disconnect button. This is rare because packs are set at creation. Show the card's Disconnect alone when such a row exists, or handle it in the pack-change path.
- I re-ran no tests. The report's counts (pgTAP 4589/88, unit 4667/184, integration 435/44, e2e 64/64 for the four affected specs) were not verified.

### Verdict

**Approved.** I1 and M1–M6 are addressed with file and line evidence and with tests that fail on the old code. The I1 narrowing neither drops a paid event nor loops one. Draft reuse cannot make a second Stripe invoice. M4 and M5 cannot cut off another client. M6 follows the newest-body rule. N1 and N2 are Minor and go to Task 34.

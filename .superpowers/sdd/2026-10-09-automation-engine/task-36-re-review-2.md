# Task 36 re-review 2 (fix round 2: 5412db0d on 372d43f9)

Reviewer: opus, read-only (git show/diff, greps; no edits or test runs). Scope: N-1 from task-36-re-review-1.md, the "Fix round 2" section of task-36-fix-1-report.md, and the round's diff (`executors.ts`, `describe.ts`, two integration tests).

## Verdict: Approved

N-1 is closed for both cases, the guard sits before any provider call, and nothing else changed. Task 36 is complete. There is one wording correction for the record, and one carry from older behaviour.

## N-1, checked

**Split parent (`src/lib/automation/executors.ts:397-407`):**
- After the estimate is resolved to its invoice, the guard reads `split_plan` and whether any installment exists. Either one gives `ProviderError("INVOICE_IN_PARTS", 400, false, null)`.
- The guard runs before `runDeal`, `payProvider` and `provider.createLink`, so the provider is never asked.
- `classify` (`errors.ts:83-98`) turns a 400 into `permanent`, so the step goes through `fail()` and its `on_fail` (by default a task for the owner) with the words "this invoice is paid in parts; each part has its own Pay button" (`describe.ts:241`).
- The guard covers any `invoice_total` invoice, not only an estimate's. That closes Task 35's "Invoice sent" workflow on a split invoice, and a contact run whose fallback finds a split parent.
- An installment run is still allowed (no plan, no parts), which is correct: each part takes its own link.
- deposit_on_won uses `deal_percent_bp`, not the invoice total, so it is unaffected.
- The test was seen failing first. It asserts no link, `INVOICE_IN_PARTS`, and no provider id or pay link on the made invoice.

**Held draft (`executors.ts:407`):**
- A draft that has an `estimate_id` gives `ProviderError("INVOICE_NOT_SENT", null, false, null)`.
- **reached = false is right.** With status null and `reached` false, `classify` returns `transient`, whatever the delivery. Because `reached` is false, the idempotent-key "unclear" branch (`step.ts:1155`) does not apply. The step holds on the ladder (`TRANSIENT`, released) and never records an unknown outcome. `true` would have marked a call that never happened as possibly sent.
- The guard covers only drafts made from an estimate. Other drafts behave as before.
- The test was seen failing first. It asserts no link, the run waiting with `TRANSIENT`, and no provider id or pay link on the draft.

## Notes (no fix needed for Task 36)

- **M-1 (record only). The report says the wrong thing about how a held draft's step ends.**
  - The report says the step's `on_fail` gives the owner a task when the ladder runs out. It does not. When the transient ladder is used up (about 35 h, `RETRY_LADDER_MS`), the run ends through `stop(ctx, "failed", "INVOICE_NOT_SENT")` (`step.ts:1150-1152`). That is the dead letter, which the owners see through the workflow's problem alerts; no task is created.
  - The safety result is the same: no link and no second request. The owners also already have the I-1 notice for a held invoice.
  - No change is needed. Read the ending as "the run fails and the owners are alerted", not "a task".
- **Carry, older than Task 36 (Task 24 behaviour).** A "payment link for the invoice total" step on an invoice already hosted at a provider makes a second, separate `payment_link` row (`executors.ts`, the `else` branch of the keep-the-link block). That means two payment requests for the same money, though both would be recorded.
  - Since this round, a held draft's step also reaches this branch: the owner checks and sends the held invoice, and the waiting step then makes a link next to the invoice's own Pay page.
  - Suggested fix for a later payments task: reuse the invoice's `hosted_url` when it has one, rather than making a second link.

## Nothing else broken

- No migration, and no schema or signature change.
- send_gate, call_record, health_check, payment_effects and payment_record are untouched.
- The report's results: unit 5169/219, integration 605/66, e2e estimates and invoices 10/10; typecheck, lint and build clean.

## Cherry-pick

Cherry-pick Task 36's eight commits together: 7c0471f7, 1a3e075a, a7e80de5, 5e8f9036, 787ad97d, e36986b8, 372d43f9, 5412db0d. Re-stamp 20261015113101 and then 20261015131633 after feat's newest (20261015130447 at this review), keeping their order. At the pick, re-check that `coupon_redeem` and the six functions re-created in 113101 have not changed on feat. Run seed:packs. The review's carries stay open:
- copy or extend an estimate (Task 96);
- `/e/*` firewall limits;
- the staging check for an existing 'EST-' invoice prefix;
- the sweep index;
- `estimate.accepted` scoring at the merge;
- the hosted-invoice link reuse above.

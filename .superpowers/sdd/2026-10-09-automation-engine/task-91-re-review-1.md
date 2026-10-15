# Task 91 re-review 1: fix round 1 (c4df53f3, b7482699, 6a6456d2 on 2010b21b)

Reviewer, 2026-10-15. This is a scoped, read-only re-review against task-91-review.md and Ruling EN227.
Read: EN227, task-91-fix-1-report.md, task-91-fix-1-package.diff, migration `20261015152741_monthly_results_fixes.sql` in full, and the retaken results-owner-1440 shot.
I diffed the two re-created bodies against their sources myself.

## Verdict: Approved

Every Important and Minor item from the review is addressed as EN227 rules. Nothing regressed.
Four new Minor items remain (N-1 to N-4). None blocks the merge; they are carries.

## Item by item

**I-1 (EN227 a): ADDRESSED.**
- **Newest body.** payment_effects is re-created from its newest body, `20261014070602_invoices_run.sql:307`.
  - I grepped every migration. 20261013222233 and 20261013233401 are older bodies. 112610, 112612 and 112614 say "Not re-created: payment_effects". 94d's `20261015010910_partner_commissions.sql` only mentions it in a comment; its commission path does not live in this function.
  - My diff of old against new body (20261015152741:17–137) shows exactly one change: the `recovered_by_enrollment_id` subquery gains an `exists` on `messages` (lines 104–112), plus the comment.
  - The invoice status and amount, fee lines, deal-won, value_cents (EN159), timeline, `payment.refunded` emit and failure paths are byte-identical.
  - The grants are restated (line 137) and the signature is the same, so there is no overload.
- **The rule.** A message of that invoice's own non-test run counts when it is:
  - out, and sent, delivered or demo;
  - created after `v_inv.sent_at`;
  - created before `coalesce(p.paid_at, p.created_at)`.
- **Partial payments.** Each payment is judged on its own at its own time, so a part paid before any reminder is not recovered and a later part is.
- **Installments and late fees.** They are their own invoices, so their own runs and their own `sent_at` decide.
- **Existing payments.** They keep their flag (see N-3).
- **`results_month`.** It is re-created from 20261015125258. My diff shows only:
  - `recovered` becomes `{cents, payments}`;
  - a separate `installments` `{cents, payments}`;
  - `done.messages_one_to_one` is added;
  - `create or replace`, same signature, grants restated (lines 275–276).
- **Page and email.**
  - The band's "Money recovered" is now that line only: $1,250 against revenue of $1,650 in the seed shot.
  - The panel's note matches the rule.
  - "Deposits and installments collected" is its own block, worded "Collected on schedule, so it is not counted as recovered".
  - The email has two separate lines.
- **Tests.** pgTAP covers three cases: reminder before payment (recovered), a message before `sent_at` with a text after payment (not recovered), and invoice-only (not recovered).

**I-2: ADDRESSED.**
- The intro reads "Your <month> in numbers, from your own records" on the page (`results/page.tsx:41`). The email reads "<client>: your <month> in numbers…" (`month.ts:145`).
- "Done for you" uses `review_replies_auto`, labelled "Review replies posted by a workflow", on the page and in the email (`month.ts:111`).

**I-3 (EN227 c): ADDRESSED.**
- `messages_one_to_one` = `purpose = 'transactional'` (migration, the `done` block).
- `minutes.ts` times only that count.
- "Done for you" still shows all sends.
- "How we count" says marketing sends are not timed.

**I-4: ADDRESSED.**
- **The card.** It says what is missing, by case and by role (`results-panels.tsx`, EmailCard):
  - no alert client: owners get an "Open Connections" link; others get "Ask an owner";
  - an alert client that is not connected: owners get a link to *that* client's Connections; others get "Ask an owner".
- **The chooser.** The heading, the button, the status and the description name the monthly results and say the Sent folder holds every client's numbers (`connections-panel.tsx:50–62`, `google-connect.tsx:87,95`).
- **The engine.** It skips an alert client in Deleted (`run.ts:396–400`, `deleted_at` read in `readClient`), matching `results_email_status`, which now left-joins the alert client `deleted_at is null` (migration :341).
- **Tests.** An integration test covers the Deleted case.

**Minor items: ADDRESSED.**

| Item | What changed |
|---|---|
| M-1 | The claim no longer touches tries (migration :280–294). `done('retry')` counts failures and fails on the third (:307–311). A deferred row keeps its tries (pgTAP). |
| M-2 | `results_email_status` returns the caller's newest row. The card shows the skipped or failed month with words and leaves out `UNSUBSCRIBED`. |
| M-3 | `fromName: agencyName` (`email.ts:61`). |
| M-4 (EN227 d) | "Estimate" chip, aria "An estimate", and the email says "This is an estimate". |
| M-5 | A leads-specific empty state with "Back to Results" (`contacts/page.tsx:149`). |

**Hygiene.**
- `results_email_status` changed its return type, so it is dropped and re-created with its grants restated (:321–349). There is no overload.
- The claim and done functions keep the same signatures, with grants restated.
- send_gate, call_record and health_check are untouched.
- The migration is the newest in the folder, and `database.types.ts` is regenerated.
- The gate counts I reviewed: test:db 5882, unit 5200, int 620, results e2e 6/6. The one invoices.spec:375 timeout passed 8/8 alone and is already carried to Task 92.

## New findings (Minor, none blocking)

**N-1. An immediate "here is your invoice" message still counts as a reminder.**
- **Where:** `20261015152741_monthly_results_fixes.sql:109–112`.
- **What the rule accepts:** any message of the invoice's run created after `sent_at` and before the payment.
- **Failure scenario:**
  - The workflow is "Invoice sent → text the pay link now, remind at 3 days".
  - The text goes seconds after `sent_at`.
  - The customer pays from that text the same day.
  - The payment counts as "recovered after a reminder", though no reminder went.
  - For a payment link (`sent_at` null), any message of its invoice-subject run counts.
- **Why it is Minor:** this meets EN227's letter ("a message about the invoice before the payment"). It is far smaller than the old rule, and the implementer named it in the report.
- **A dead clause:** `m.kind is distinct from 'invoice'` never fires. Engine sends store `p_send ->> 'kind'`, and step.ts:1185 sets none. Only the pgTAP fixture writes kind `invoice`.
- **Fix if the controller wants it:**
  - require a gap, e.g. `m.created_at > coalesce(v_inv.sent_at, v_inv.created_at) + interval '1 hour'` [A];
  - drop the dead clause, or make it real;
  - one pgTAP case.

**N-2. Non-owner staff now see the name of another client.**
- **Where:** `results_email_status` returns `alert_client_name` to any member of this client (migration :336–337). The card shows non-owners "from <client>'s email account".
- **Failure scenario:** a staff member assigned only to client A learns that client X ("Trifecta Funding") exists and sends the agency's mail.
- **Impact:** it is agency-internal and low impact, but it is a cross-client fact outside their assignment.
- **Fix:** return the name only when the caller is an owner. Non-owners read "from the email account the agency chose".

**N-3. Payments recorded before this migration keep the old, looser recovered flag.**
- **Impact:**
  - On a database with history, a comparison month that crosses the deploy mixes the two rules.
  - The Payments page's Task 24 figure has the same mix.
  - It matters only where real payments already exist. Staging has demo data, and production is not live.
- **Fix:** add a one-statement backfill in the next migration that touches payments: re-derive `recovered_by_enrollment_id` with the new subquery for payments with an invoice. Alternatively, rule it unnecessary because no real data predates it.

**N-4. Two skip codes have no words, so M-2's line can read "something went wrong".**
- **Where:** `NO_SENDER` and `NO_ADDRESS` are written by `email.ts:41–42` but are missing from `REASON_TEXT`, so `reasonText` falls back to "something went wrong" (`describe.ts:366`).
- **Failure scenario:** an owner who connected the sender after September's skip sees "Your September 2026 results email could not be sent: something went wrong."
- **Fix:**
  - Add words to `REASON_TEXT`, for example `NO_SENDER`: "no email account was set to send the agency's mail", and `NO_ADDRESS`: "this person has no email address".
  - Add both codes to the describe test's list.

## Carries

- **N-1 to N-4:** a small follow-up, or Task 98 batch 5 (polish). The controller rules on the N-1 gap and the N-3 backfill.
- **Review carries unchanged:**
  - the EN207 platform sender;
  - a Funding HQ month filter (Task 98 batch 3);
  - a digest and a stop-all switch (Renan);
  - admins and business-side staff not getting the email (product note);
  - invoices.spec:375 (Task 92).

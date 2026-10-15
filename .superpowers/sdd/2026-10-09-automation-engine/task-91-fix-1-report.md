# Task 91 fix round 1 report (review I-1 to I-4, M-1 to M-5; Ruling EN227)

**Status: DONE**

Branch `feat/automation-engine`, not pushed. Each commit was staged by path. Nothing under `.superpowers/` or `design/built/` was staged.

## Commits

| Hash | Subject |
|---|---|
| c4df53f3 | fix(db): recovered means a reminder went before the payment; installments on their own line; one-to-one sends counted; a claim uses no try; the email card names the sender and the last failure (I-1, I-3, I-4, M-1, M-2, EN227) |
| b7482699 | fix(results): your month in numbers; recovered only after a reminder, installments on their own line; one-to-one sends timed; workflow review replies; the email card says what is missing; Estimate; agency name on the email; no send from a deleted alert client |
| 6a6456d2 | fix(results): a long client name in the email card's link wraps on a phone (design pass) |

Migration: `supabase/migrations/20261015152741_monthly_results_fixes.sql`. I made it with `npx supabase migration new`; it is the newest in the folder. No committed migration was edited.

The migration does these things:
- **`private.payment_effects`** is re-created from its newest body (`20261014070602_invoices_run.sql`). I checked: no later migration re-creates it.
- **`public.results_month`** is re-created from `20261015125258`.
- **`results_email_claim` and `results_email_done`**: `create or replace`, same signatures.
- **`results_email_status`**: its return type changed, so it is dropped and re-created.

All grants are restated. There are no overloads. `send_gate`, `call_record` and `health_check` are not touched.

I diffed both re-created bodies against their sources. The only changes are the ones listed below.

## Fixes

### I-1 (EN227 a): recovered means a reminder actually went

**Task 24's rule, tightened in `payment_effects`.** `recovered_by_enrollment_id` is now the newest non-test run on the invoice that sent a message meeting all of these:
- direction out;
- status sent, delivered, or demo (a demo client's recorded send);
- not the invoice itself (`kind` is not `invoice`);
- made after the invoice was first sent (`invoices.sent_at`);
- made before the payment (`paid_at`).

A payment made on time, before any reminder, is not recovered. Payments already recorded keep what they hold.

**`results_month`:**
- `recovered` = `{cents, payments}`. The cents are `payment_summary.recovered_cents` (reused); the payments are counted by the same rule.
- `installments` = `{cents, payments}`: deposits and installments collected. This is its own line and is never summed into recovered.

**Page and email:**
- The band's "Money recovered" is that money only: "Paid after a reminder went".
- The panel shows it first, then "Deposits and installments collected" under its own heading: "Collected on schedule, so it is not counted as recovered."
- The note now matches the rule.
- The email has two lines: "Money recovered after a reminder" and "Deposits and installments collected".

### I-2: no credit claimed for work the business or a person did

- **Intro:** the page and the email now say "Your September 2026 in numbers, from your own records." No "What Trifecta did" remains.
- **Review replies:** "Done for you" uses `review_replies_auto`, labelled "Review replies posted by a workflow" ("Posted on Google by a workflow"). This applies on the page and in the email.

### I-3 (EN227 c): only one-to-one sends are timed

- `results_month.done.messages_one_to_one` counts transactional sends.
- `minutes.ts` times that count only: "One-to-one texts and emails sent by workflows", 2 min each.
- "Done for you" still shows all workflow sends.
- "How we count" adds: "Only one-to-one sends (replies, reminders, confirmations) are timed: marketing sends such as a newsletter are not, because nobody writes those one by one."

### I-4: the email card and the alert-client wording

**`results_email_status`** also returns:
- `alert_client_id` and `alert_client_name` (null when no client is chosen or it is in Deleted);
- the caller's newest row for this client: `last_month`, `last_status`, `last_code`.

**The card, by case:**

| Case | Owner sees | Non-owner sees |
|---|---|---|
| No client chosen for agency mail | "Agency mail, these monthly results among it, goes out from one client's email account, and none is chosen yet. In that client's Connections, connect its email, then choose …", with "Open Connections" | "… none is chosen yet. Ask an owner to choose one." |
| Chosen client has no email provider | "Agency mail goes out from <client>'s email account, which is not connected. Connect it to get this by email.", with "Open <client>'s Connections", linking to that client | "… Ask an owner to connect it." |
| Sender connected | The switch; the sentence names the sending account | "The agency's owners get these numbers by email … from <client>'s email account." |
| Demo agency | Unchanged | Unchanged |

**Connections page wording:**
- Heading: "Agency alerts and monthly results".
- Button: "Use this client's email for agency alerts and the monthly results".
- Status after choosing: "Agency alerts and the monthly results now go out from this client's email."
- The description adds that owners get every client's monthly results from it, "so its Sent folder holds every client's numbers".

**Engine:** `readClient` reads `deleted_at`. An alert client in Deleted sends nothing; the row is skipped with `NO_SENDER`.

### Minor fixes (M-1 to M-5)

- **M-1:** `results_email_claim` no longer adds a try. `results_email_done('retry')` counts failures: 15 minutes apart, and the third failure marks it failed. A row left at a tick's deadline keeps its tries.
- **M-2:** the owner's card shows "Your <month> results email could not be sent: <reason in words>" for the newest skipped or failed row. `UNSUBSCRIBED` is not shown.
- **M-3:** the send carries `fromName` = the agency's name.
- **M-4 (EN227 d):** owners see "Estimate" (chip, aria-label "An estimate", and the email's "This is an estimate"). No "[A]" is shown; it stays in code comments.
- **M-5:** the contacts list under the leads filter, when empty, says "No leads came in that month from this source" (or "with no source"), with "Back to Results".

## Tests

### Seen failing first
- **pgTAP `monthly_results.test.sql`** (65 → 73 tests), run against the migration before it was applied: 7 tests failed, then the file stopped on the missing `alert_client_id` column. The failures were the on-time and invoice-kind recovered cases, the new recovered/installments shapes, the one-to-one count, and staff installments. With the migration: 73/73 pass.
- **Unit `tests/unit/results/month.test.ts`:** 3 failed before the code (the shape, the one-to-one minutes, and the email words). Then 12/12 pass.
- **Integration `tests/integration/results-email.test.ts`** (4 → 5 tests). I set aside the run.ts and email.ts changes with a tagged stash and ran it: 2 failed (the alert client in Deleted still sent; no `fromName`). With the changes: 5/5. The tries assertions were updated to M-1's meaning.
- **The design pass's 390 px check**, in the temporary screenshot spec, failed on "Open Summit Business Capital (E2E)'s Connections": the link widened the phone page. Fixed with `cn(...)` so the link wraps (6a6456d2). Retaken: passes.

### Written with or after the code, not seen red
- The `results.spec.ts` changes (6 tests). These cover the new words and numbers; the card cases for no sender, not connected, and staff with no sender; the M-2 failure line; and a 390 px check. That check passed without the fix because the e2e client's name is shorter.
- The M-5 empty state has no test.

### Gate (final tree)

| Step | Result |
|---|---|
| `npx supabase db reset` + `npm run seed:packs` (13) + `npm run demo:seed` | OK |
| `npm run test:db` | **119 files, 5882 tests, PASS** |
| Unit | **222 files, 5200 tests passed** |
| `npm run test:int` | **69 files, 620 tests passed** |
| typecheck | clean |
| lint | 0 errors, 2 warnings, both in other sessions' ledger mock files (`mock-src/98-batch1.mjs`, `mock-src/partners.mjs`) |
| build | compiled; rerun after 6a6456d2 |
| gen:types | no diff (the types were committed in c4df53f3) |
| e2e results + navigation + funding-hq + invoices | 26 passed, 1 failed |
| e2e invoices.spec rerun alone | **8/8 passed** |
| results.spec after 6a6456d2 | **6/6** |
| impeccable detector | `[]` |
| `npm run demo:reset` | done |

The single e2e failure was invoices.spec:375, a timeout on the "First due date" field. It is the same timing failure seen in Task 91's first full run, in a spec this round does not touch.

## Screenshots

Retaken in `LEDGER\design\built\91\`, each at 1440 and 390:
- `results-owner`
- `results-staff-no-money`
- `results-funding-no-sender`
- `results-funding-sender-not-connected` (new)
- `email`
- `email-funding`

They were taken with a temporary spec, deleted and never staged. None scrolls sideways at 390.

## Notes

- **Edge case in the recovered rule:** a workflow that sends the invoice through its own `send_email` step, before `sent_at` is set, is not treated as a reminder (the message is earlier than `sent_at`). If a workflow sends a link email after the invoice was already sent, and the payment follows it, that email counts as the reminder. That is "a message about the invoice before the payment", as the ruling says.
- **Carries from the review are unchanged:** the EN207 platform sender; the Funding HQ month filter (Task 98 batch 3); a cross-client digest and a stop-all switch (Renan); admins and business-side staff not getting the email (product note).

## Final message

DONE. Commits c4df53f3, b7482699, 6a6456d2.

Tests: pgTAP 5882/119 PASS, unit 5200/222, integration 620/69, typecheck clean, lint 0 errors, build OK, gen:types no diff. E2E: results, navigation, funding-hq and invoices gave 26 passed and 1 failed; that failure, invoices.spec:375 (a timing failure this round does not touch), passed in an 8/8 rerun alone. results.spec is 6/6 on the final tree. Shots retaken. demo:reset done.

Concerns: none new. The review's carries stand.

## Fix round 2 (re-review 1: N-1, N-2, N-4; Ruling EN228)

**Status: DONE.** Commit **148558d7** "fix(results): a reminder goes more than an hour after the invoice; the sending client's name for owners only; words for NO_SENDER and NO_ADDRESS (Task 91 fix round 2: N-1, N-2, N-4, EN228)". Not pushed.

Migration: `supabase/migrations/20261015160231_results_recovered_hour.sql`, made with `npx supabase migration new`. It is the newest in the folder.

### N-1 (EN228)
- `private.payment_effects` is re-created from its newest body (`20261015152741_monthly_results_fixes.sql`).
- A message of the invoice's run counts as a reminder only when it went **more than 1 hour [A] after `coalesce(sent_at, created_at)`** and before the payment.
- The `m.kind is distinct from 'invoice'` clause is dropped.
- I diffed the old body against the new: only the comment and those two lines changed. Grants are restated. No overload.
- N-3: no backfill, as the ruling says.

### N-2
- `results_email_status` is re-created with the same return type (`create or replace`), and its grants are restated.
- `alert_client_name` is returned only to an owner; the client id is still returned to every member.
- The card reads "the email account the agency chose" for non-owners. That applies to "sender not connected" and to "owners get it … from …".

### N-4
- `REASON_TEXT` has words for both codes:
  - `NO_SENDER`: "no email account was set to send the agency's mail"
  - `NO_ADDRESS`: "this person has no email address"
- `describe.test.ts` now also scans `src/lib/results`, so a new code there without words fails the test.

### Tests seen failing first
- **pgTAP `monthly_results.test.sql`** (73 → 75 tests), before the migration: 3 failed.
  - #3: the new case. i9's pay-link text went 10 minutes after the invoice, then it was paid, and it still counted as recovered.
  - #43: staff read the sending client's name.
  - #10: the "done" count, because the fixture's message changed from an email to a text. That is a fixture change; I updated the expected count, and the code needed nothing for it.

  Fixture changes: A's invoices are dated May 1, so i8's June 15 reminder is still more than an hour after it. The new owner-name check makes up the second added test. After the migration: 75/75.
- **Unit `describe.test.ts`** "every code … has words" failed on `NO_SENDER` and `NO_ADDRESS` (`src/lib/results/email.ts`) once that folder was scanned. With the words added it passes.
- **E2E:**
  - The seed's invoice is now made 3 days before its reminder.
  - The staff test expects "from the email account the agency chose".
  - These were written with the code, not seen red.

### Gate

| Step | Result |
|---|---|
| `npx supabase db reset` + `seed:packs` (13) + `demo:seed` | OK |
| `npm run test:db` | **119 files, 5884 tests, PASS** |
| Unit | **222 files, 5200 tests passed** |
| `npm run test:int` | **69 files, 620 tests passed** |
| typecheck | clean |
| lint | 0 errors; 2 warnings, both in other sessions' ledger mock files |
| `gen:types` | no diff (the return shape did not change) |
| e2e results.spec | **6/6** |
| `npm run demo:reset` | done |

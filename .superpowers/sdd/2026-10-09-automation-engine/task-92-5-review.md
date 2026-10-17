# Task 92-5 review: invoices and estimates carries (lane 2)

Reviewed: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2i, commits 54b4e3a0..335ec29e on base 2caa3936.
Inputs: task-92-plan.md (rows C88, C89, C91, C92, C97, C98, C101 and the 92-5 parts line), task-92-5-report.md, task-92-5-package.diff.

## Verdicts

- **Spec: compliant.** Every required row is built. C101 (optional) is carried, and carrying it is right (see below).
- **Quality: Needs fixes.** Critical 0, Important 2, Minor 6.

## Spec, row by row

| Row | Verdict | Evidence |
|---|---|---|
| C88 | Met | `notConnected` (payments.ts:80-88) is used at every place where `defaultProvider` returns null: createInvoice, saveInvoiceDraft, copyInvoice, sendInvoice (the late-fee send path), invoiceFee and requestPayment. The integration test checks the exact words on a late fee drafted on Stripe with no connection. The words name the provider and the next step. They pass `claimProblems` (checked: all new strings return `[]`) and name no AI or tool. See M-3 for staff. |
| C89 | Met | The heading reads "New invoice for …", "New estimate for …" or "Change … for …", fed from the contact page, the deal page and Payments' New invoice. The optional sticky total is built below `lg`. See M-6. |
| C91 | Met as written | (a) The coupon update now requires `status = 'draft'` and `provider_tried_at is null`, checks the rows it changed, and frees the use when none changed. (b) A lost answer is followed by a read of `coupon_redemptions`, so a recorded use puts the coupon on. Both new tests failed before the change (mutations M1, M3 and M4 below). But the new freeing step adds a way to lose a use (I-1), and the `provider_tried_at` half of the guard is untested (I-2). |
| C92 | Met | `public.coupon_uses(bigint)` is a SQL, stable, security invoker function with `search_path ''`. Execute is revoked from public and anon and granted to authenticated, which matches the invoker functions here (`payment_summary`, `signed_document_counts`). It counts uses the way `coupon_redeem` does: not on a void invoice or a declined or expired estimate. RLS on both tables uses `payment_reader_ids()`, so an unknown client and another agency's client both return an empty set. That is the same answer and the same work, so there is no oracle. The Settings page no longer embeds uses. |
| C97 | Met | `copyInvoice` copies an estimate in any state into a new draft estimate: kind estimate, `due_on` null, `expires_on` = today plus `estimate_expiry_days`, money from `moneyColumns` in cents, no coupon and no split. `extendEstimate` refuses anything that is not an open estimate, extends from the later of its day and today, and guards the update with `status = 'open'`. Both actions read through the member's session first (`readInvoice` under RLS), so an unknown id and a foreign id give the same NOT_FOUND after the same single read. There is no oracle. |
| C98 | Met | `invoices_estimate_open_idx (client_id, expires_on) where kind = 'estimate' and status = 'open'`. The sweep (`private.estimate_expiry_sweep`, 20261015160232) filters on `i.kind = 'estimate' and i.status = 'open'` literally, so its predicate implies the index's. `EXPLAIN` on 60,000 invoices in a rolled-back transaction (200 open estimates, analyzed) shows `Bitmap Index Scan on invoices_estimate_open_idx`. |
| C101 (optional) | Carried; right call | Enrollments are inserted only by `public.engine_match_events` (newest body in 20261014041844), which is lane 1's engine SQL. `setWorkflowEnabled` calls only `workflow_set_enabled`. Synthetic `invoice.sent` events would also start every other `invoice.sent` workflow of the client again, which would send duplicate messages. Building it with the next engine SQL change, after 92-8, targeted to one workflow, is correct. |

Global constraints:
- The diff does not touch `step.ts`, `run.ts` or the engine SQL.
- The migration only adds an index and a new function. It re-creates no older function.
- Money stays in integer cents.
- No card path changed, so EN230 and EN240 are unaffected.

## Findings

### Critical
None.

### Important

**I-1. C91: the "changed meanwhile" path frees a use that a sent invoice still carries.** At `src/lib/actions/payments.ts:577-582`, when the coupon update changes no row, the code deletes the (invoice, coupon) use without checking whether the invoice now carries that coupon. `coupon_redeem` answers true for an invoice that already has the use (20261015160233:35-37). That means a second save of the same draft can put the same coupon on and send it, and then this path deletes the use it relies on.

Failure scenario (the "lost answer under concurrent sends" case):
1. Tab A saves the draft with coupon X. `coupon_redeem` records use U, but its answer hangs and then is lost (08006).
2. Meanwhile tab B saves the same draft with X. `coupon_redeem` returns true (the use already exists), and B puts X on the invoice. B then sends it at $295.00.
3. A's fallback read finds U, so `used` is true. A's update changes no row, so A deletes U.
4. The sent invoice carries X with no recorded use. The coupon's `max_redemptions` and `limit_per_contact` now undercount by one, so X can be used once more than its limit.

Reproduced with a temporary probe test (removed afterwards). Its proxy ran the real `coupon_redeem`, then simulated B with a superuser update (coupon on at 29,500, then open), then returned 08006. Result: `saveInvoiceDraft` returned "This invoice changed meanwhile…", the invoice was `{status: open, coupon_id: X, total_cents: 29500}`, and **X had 0 uses**. The code before 92-5 never deleted the use here, so this path is new.

Fix (race-free): in the zero-row branch, first read the invoice's `coupon_id`, and delete the use only when it is not `coupon.id`. That value can no longer change, because `saveInvoiceDraft` only writes a draft with no provider try, and removing the draft cascades its uses anyway. Keep the probe as a test.

**I-2. C91: the `provider_tried_at is null` guard on the coupon update is untested.** At `src/lib/actions/payments.ts:575`, mutation M2 removed `.is("provider_tried_at", null)`, and all 37 tests in `invoice-money`, `payments-estimates` and `payments-schedules` still passed. The race test catches only the `status` half, because its fake send sets `status = 'open'`.

The `provider_tried_at` half is the one that matters on Stripe. From `hostInvoice`'s claim (`send.ts:69`) until `markSent` runs after the Stripe call and the message, the row is still `status = 'draft'`, and only `provider_tried_at` shows the send.

Failure scenario if the guard is lost in a refactor:
1. Tab B's send claims the draft and creates the Stripe invoice at $300.00.
2. Tab A's coupon update still matches the row and writes a total of $295.00 with a use counted.
3. The customer pays Stripe $300.00 against a $295.00 invoice.

Fix: add a test whose proxy sets `provider_tried_at = now()` (status left draft) after `coupon_redeem`. Expect "changed meanwhile", no coupon on the row, and the use freed.

### Minor

**M-1. C97: the race guard on `extendEstimate`'s update is untested.** At `src/lib/actions/payments.ts:1084`, mutation M5 removed `.eq("status", "open")` and the test still passed. The test only covers the refusal at the read (line 1079).

Failure scenario if the guard is lost: the customer accepts the estimate, or the hourly sweep expires it, between the extend's read and its write. The accepted or expired estimate's valid-until day then moves, and the member reads "is now valid until …".

Fix: a test that changes the status (accept through `answer()` or a superuser update) inside a proxy on the read, then expects "This estimate changed meanwhile…".

**M-2. C88: the funding-Stripe and not-built branches of `notConnected` are untested.** At `src/lib/actions/payments.ts:85-86`, mutation M9 replaced the PY001 branch with `if (false)` and the tests still passed. No test anywhere names these words.

Failure scenario if the branch is dropped: a funding client whose default is still Stripe (left from before a pack change) is told to "Connect it on the Connections page", but connecting Stripe is refused for that client by PY001.

Fix: one integration case per branch.

**M-3. C88: the words tell staff to do things only owners and admins can do.** At `src/lib/actions/payments.ts:85-87`, the words say "Connect it on the Connections page, or choose another default in Settings → Payments." Settings → Payments returns 404 to anyone but owners and admins (`settings/payments/page.tsx:20`), and on the Connections page only owners and admins can make changes. A staff member who opens the late-fee alert and presses Send reads two steps they cannot take.

Fix: add who can act, as the code already does elsewhere ("An owner or admin can …").

**M-4. C91: a cut-off `coupon_redeem` call can still leave a use counted on a draft without the coupon.** At `src/lib/actions/payments.ts:560-572`, if the client-side call throws while the server is still running `coupon_redeem` (a network cut), the fallback read can run before the commit. It finds nothing, so the coupon stays off (`couponDropped`), and then the use commits. If the member sends without saving again, the coupon counts a use for an invoice sent at full price. The fallback read's own error is also ignored, which gives the same outcome.

The report documents this ("the next save finds the use"). The window is narrow. Recording it so it is not mistaken for closed.

**M-5. Pre-existing, not introduced by 92-5: a send uses the total from its first read.** `sendInvoice` reads the draft once (payments.ts:792):
- **Manual:** there is no claim at all.
- **Stripe:** `hostInvoice` claims `provider_tried_at` but sends `invoice.total_cents` from that earlier read (`src/lib/payments/send.ts:69-77`).

If the coupon update (or any draft save) lands between that read and the claim or `markSent`, the row says $295.00 with a use counted while the message or the Stripe invoice says $300.00.

Two concurrent saves with different new coupons have a related problem. Both uses are recorded, but the last writer's coupon is the one on the invoice. If the invoice is sent before another save, the other coupon keeps a use it does not have.

Suggest a carry:
- the claim returns the row it claimed (`.select(...)`), and the send uses that row;
- or saving a draft and making it at the provider go through one locked SQL path.

**M-6. C89: the sticky total can cover the field that has focus (WCAG 2.4.11).** The bar is at `src/components/invoice-editor.tsx:602`. The dialog is the scroll container (`invoice-editor.tsx:223-227`, `overflow-y-auto`) and has no `scroll-padding-bottom`.

Failure scenario: on a phone, Tab moves to a field below the fold. The browser scrolls that field to the bottom edge of the dialog, under the bar (about 52 px), which is taller than the field. The field is then fully hidden.

This codebase already pads every other sticky bar for this reason: `globals.css:232-236` for `[data-pinned-bar]` (95-1 M10), `globals.css:1045`, and `step-panel.tsx:59` (`[scroll-padding-block:5rem_4.5rem]`). One class on the dialog fixes it, e.g. `max-lg:[scroll-padding-bottom:4.5rem]`.

This was not checked in a browser. The finding follows the code and the codebase's own earlier reviews of the same pattern.

## Checks run

- Baseline: `tests/integration/invoice-money.test.ts` and `payments-estimates.test.ts`, 26/26 passed. `supabase/tests/invoice_carries.test.sql`, 7/7 ok (run through `psql` in `supabase_db_AI_CRM_Platform_Lane2`).
- `claimProblems` over every new string (C88 words, the extend and copy words, the notice, the heading): all `[]`.
- `EXPLAIN` of the sweep's CTE on 60,000 rolled-back invoices: it uses `invoices_estimate_open_idx`.
- Unit and e2e were not run (the app on 3200 was down, and the report's gate covers them). No commit, no push, no `git add`. The worktree was left as found: only the earlier untracked `design/built/33/`.

## Mutations

Code mutations were restored each time with `git checkout -- <file>`. SQL mutations ran inside a `begin … rollback` around the pgTAP file, so the live database never changed (checked afterwards: invoker, `expired` in the body, anon without execute, and the index definition intact).

| # | Mutation | Tests run | Result |
|---|---|---|---|
| M1 | payments.ts:569, lost-answer fallback read skipped (`if (false)`) | invoice-money `-t coupon` | **Caught** (lost-answer test) |
| M2 | payments.ts:575, `.is("provider_tried_at", null)` removed from the coupon update | invoice-money, payments-estimates, payments-schedules (37 tests) | **Survived** → I-2 |
| M3 | payments.ts:579, the use not freed when no row changed | invoice-money `-t coupon` | **Caught** (race test) |
| M4 | payments.ts:577, rows-changed check skipped | invoice-money `-t coupon` | **Caught** (race test) |
| M5 | payments.ts:1084, `.eq("status", "open")` removed from the extend update | payments-estimates `-t extended` | **Survived** → M-1 |
| M6 | payments.ts:1079, status check removed before extend | payments-estimates `-t extended` | **Caught** |
| M7 | payments.ts:1081, extend always counted from its own day | payments-estimates `-t extended` | **Caught** |
| M8 | payments.ts:676, copy always made as kind `invoice` | payments-estimates `-t extended` | **Caught** |
| M9 | payments.ts:85, funding-Stripe words branch disabled | invoice-money, payments-estimates (26 tests) | **Survived** → M-2 |
| M10 | `coupon_uses` counts uses on expired estimates | pgTAP invoice_carries | **Caught** (test 5) |
| M11 | `coupon_uses` made security definer | pgTAP invoice_carries | **Caught** (tests 2, 6, 7) |
| M12 | execute on `coupon_uses` granted to anon | pgTAP invoice_carries | **Caught** (test 3) |
| M13 | index re-made without the `status = 'open'` predicate | pgTAP invoice_carries | **Caught** (test 1) |
| P1 | Probe, not a mutation: lost answer, then another tab saves the same coupon and sends | temporary test in invoice-money | Invoice open with the coupon, **0 uses** → I-1 |

---

# Re-review 1 (fix round 1)

Scope: commits 3c3f75c3..33310e1e on base 335ec29e (lane 2, feat/lane2i). Inputs: task-92-5-fix-1-package.diff and the "Fix round 1" section of task-92-5-report.md.

## Verdict

**Needs fixes.** Critical 0, Important 0, Minor 5.

The review asks for a short fix round 2 with two items: R-4 (concern 2) and R-1 (a test). The other three Minors may be carried.

Every finding from the first review is resolved and pinned by a test. The send claim of Ruling EN250 is right for both Stripe and Manual:
- a save that lands between the send's read and its claim is what goes out (the Stripe amount, the email and the row);
- after the claim, only the coupon the claimed row carries keeps a use.

The fix round broke nothing of the first review's scope. It did add one regression (R-4), and two of its new guards survive mutation (R-1, R-2).

## First-review findings

| Finding | State | Evidence |
|---|---|---|
| I-1 | Resolved | The zero-row branch reads the invoice's `coupon_id`, and frees the use only when the invoice went without this coupon (payments.ts:590-597). My probe is now a test. Mutation N1 is caught. |
| I-2 | Resolved | New test: `provider_tried_at` is set while the status stays draft. Mutation N2 is caught. |
| M-1 | Resolved | New test: the sweep's update lands between the extend's read and its write. Mutation N10 is caught. |
| M-2 | Resolved | One test covers the funding-Stripe words and the not-built words. Mutations N11 and N12 are caught. |
| M-3 | Resolved | Every not-connected string now says "An owner or admin can …". I checked the six new or changed strings with `claimProblems`: all `[]`. |
| M-4 | Resolved, but see R-4 | A failed check is now said in words (mutation N3 is caught). The original risk was a stray use left by "send without saving again". That risk is now also closed by the claim, which frees every stray use at send. This makes the new throw unnecessary, and the throw causes R-4. |
| M-5 | Resolved | `claimDraft` (payments.ts:892-919) is one guarded update that returns `INVOICE_COLUMNS`, and everything after it uses the claimed row. `hostInvoice` claims and returns `SEND_COLUMNS` (send.ts:70-75). Mutations N4, N5 and N6 are caught; N7, N8 and N9 survive (R-1, R-2). |
| M-6 | Resolved | `max-lg:[scroll-padding-bottom:4.5rem]` is on the dialog. Mutation N13 removed it, and the e2e failed at the new check (834 > 791). With the class restored, the same check passed. |

## New findings (all Minor)

**R-1. The claim's own guards are untested.** At `src/lib/actions/payments.ts:899-900`:
- Mutation N7 removed `.is("provider_tried_at", null)` from the claim, and all 55 tests in invoices-run, invoice-money, payments-schedules and payments-estimates still passed.
- Mutation N8 (the status guard) also survived the claim tests.

These guards are what make the claim one-send-at-a-time.

Failure scenario if they are lost: two tabs press Send on one Manual draft.
- Both claims succeed, and the customer gets two emails.
- On Stripe, the second claim rewrites `provider_tried_at` while the first Stripe call is in flight. The second call then carries a due date figured from a different first try, under the same idempotency key. Stripe refuses it, and that tab reads "Stripe refused this invoice …".

No card is charged twice.

Fix now: a test whose proxy claims the draft (sets `provider_tried_at`) between the send's read and its claim. It expects "This invoice changed meanwhile…" and no message.

**R-2. `hostInvoice`'s claimed row is untested.** At `src/lib/payments/send.ts:75`, mutation N9 made `hostInvoice` send its caller's read, and all 55 tests still passed. `sendInvoice` passes the row it already claimed, so `hostInvoice`'s own claim is skipped on that path. The merge matters only for its other callers:
- the engine's repeating send (send.ts:185);
- the accepted estimate's invoice (estimates.ts:88).

Concern 1's "the Stripe amount is safe" rests on this line, and no test pins it.

Failure scenario if it is lost: a member saves the draft the engine is about to host, and Stripe gets the old amount.

Carry, with concern 1.

**R-3. Stray uses are deleted before the send can still be refused and let go.** At `src/lib/actions/payments.ts:912-917`, `claimDraft` deletes uses of every coupon the claimed row does not carry. It does this right after the claim, before `oneOffProblem`, the link and the send. A refusal then releases the claim (lines 846-848 and 878).

Failure scenario:
1. Tab A's save has just recorded coupon X's use, and is about to put X on.
2. Tab B's send claims the draft (still without X), deletes X's use, is refused (the contact has no email), and lets the claim go.
3. A's update then succeeds, because the draft is not tried any more. The draft carries X with no use.
4. A later send keeps no use for X, so X can be used once more than its limit.

The window is the milliseconds between A's `coupon_redeem` answer and A's update. With a lost answer, A's check finds no use and drops the coupon, which is consistent.

Fix: free the stray uses at the point of no return (where `letGo` becomes false: before `makeInstallments` or `hostInvoice`, and before `markSent` for Manual). Carry if not done with R-4.

**R-4 (= concern 2). The M-4 throw loses a new draft's id and can leave the coupon's use on an orphan draft.** At `src/lib/actions/payments.ts:579-580`, the scenario is a new draft, a lost `coupon_redeem` answer, and a failed check:
1. The member reads "Could not put the coupon on the invoice. Please try again."
2. The editor never learns the id, so it sets no `savedId` (invoice-editor.tsx:202-203). Save again makes a second draft.
3. If the use was recorded on the first draft, that draft holds it, because a draft counts toward the limit:
   - with a one-use coupon, the second draft's coupon is refused as used up ("could not be used just now"), however often the member saves;
   - only an owner or admin can remove the first draft.
4. The M-4 test passes `invoice_id: draft.id` by hand, so it does not exercise this.

Before the M-4 change, this path returned `couponDropped` with the id. The claim now frees a stray use at send, and the next save finds a held use. So the old result is safe again and keeps the id.

Fix now: on a failed check, return to `couponDropped`, which is a two-line change. Update the M-4 test to save again through the returned id.

**R-5. The "Mark as sent" words are wrong for a Manual draft claimed by a cut-off send.** At `src/lib/actions/payments.ts:1053`, the refusal reads "Only a Manual invoice can be marked as sent. Send this one instead." for a Manual draft. The UI hides "Mark as sent" once the draft is claimed, but a list loaded before the claim still offers it.

Fix: use the `triedWords` sense ("This invoice is being sent … Send it again to finish it."). Carry with concern 3.

## Rulings on the implementer's concerns

1. **Repeating-invoice send and "Mark as sent" use their first read: carry.**
   - Mark as sent sends no message, so only the repeat rule's money (`keepRepeat`) could differ from the row. That needs an admin's save in another tab inside the milliseconds between its read and its update.
   - The engine's Manual repeat email is built from a draft the engine made moments before.
   - No card amount is at risk: Stripe's amount comes from `hostInvoice`'s claim. That line is untested (R-2), so add its test in the carry.
   - `sendEstimate` (payments.ts:1105-1137) has the same first-read message and no stray-use cleanup. Give all three paths the `claimDraft` treatment in one later task.
2. **The M-4 failure leaves an orphan draft: fix now** (R-4).
   - This fix round introduced it.
   - The claim already makes the throw unnecessary.
   - With a limited coupon, the orphan holds the only use, so the member's retries keep losing the coupon until an owner or admin removes the orphan.
   - The fix returns the earlier safe result, which keeps the draft's id.
3. **A cut-off Manual send leaves the draft claimed: carry (accept as designed).**
   - After a cut-off, the message may already have gone with the claimed values. Locking the draft keeps the row equal to what the customer may hold.
   - "Send it again to finish it" recovers it, and an owner or admin can remove it.
   - Only the Mark-as-sent refusal words need fixing (R-5), with the concern 1 carry.
4. **The C99 Repeat click is lost before the editor finishes loading: carry** (to 92-12's C99 row or the UX track).
   - 92-5 did not cause it.
   - The plan state survives the options load: `setPlan` is functional and keeps `kind`. So a person's choice is never silently reset.
   - A click lost to the shift is visible, because the Repeat fields do not appear. Save is disabled until the options arrive.
   - The root cause is likely the tax-rate and saved-item blocks appearing above "How it is paid" when the options arrive. The root fix is to reserve that space, or to render those blocks with the form, so that a shifted click cannot land on a tax-rate checkbox.

## Mutations (re-review 1)

Code was restored after each mutation with `git checkout -- <file>`. The worktree was left as found: only the earlier untracked `design/built/33/`.

The baseline was invoice-money, invoices-run and payments-estimates: 44 of 44 passed.

| # | Mutation | Tests | Result |
|---|---|---|---|
| N1 | payments.ts:593, use freed even when the invoice carries the coupon | invoice-money (race tests) | **Caught** |
| N2 | payments.ts:585, coupon update without `.is("provider_tried_at", null)` | invoice-money (race tests) | **Caught** |
| N3 | payments.ts:580, failed check swallowed | invoice-money (race tests) | **Caught** |
| N4 | payments.ts:904, the send keeps its first read instead of the claimed row | invoices-run (claim tests) | **Caught** (Stripe and Manual) |
| N5 | payments.ts:913, no stray-use cleanup at the claim | invoices-run | **Caught** (two-coupons test) |
| N6 | payments.ts:908, `release` does nothing | invoices-run | **Caught** (refused Manual send) |
| N7 | payments.ts:900, claim without `.is("provider_tried_at", null)` | invoices-run, invoice-money, payments-schedules, payments-estimates (55) | **Survived** → R-1 |
| N8 | payments.ts:899, claim without `.eq("status", "draft")` | invoices-run (claim tests) | **Survived** → R-1 |
| N9 | send.ts:75, `hostInvoice` sends its caller's read, not its claimed row | the same four files (55) | **Survived** → R-2 |
| N10 | payments.ts:1154, extend update without the status guard | payments-estimates | **Caught** |
| N11 | payments.ts:85, funding-Stripe words branch disabled | invoice-money | **Caught** |
| N12 | payments.ts:86, not-built words branch disabled | invoice-money | **Caught** |
| N13 | invoice-editor.tsx, scroll padding removed | e2e invoices.spec, coupon test (Playwright started the dev server) | **Caught** at the M-6 check (834 > 791). The restored run passed that check. It then stopped at line 340 only because a single test of the serial suite skips test 1's ACME prefix (the page said "INV-0001 was sent by email."). |

Unit tests were not run, and e2e never ran alongside any other suite.

---

# Re-review 2 (fix round 2)

Scope: commits baa54628 and 3235776e on base 33310e1e (lane 2, feat/lane2i). Inputs: task-92-5-fix-2-package.diff and the "Fix round 2" section of task-92-5-report.md. Only R-4 and R-1 are checked, plus anything these two commits break.

## Verdict

**Approved.** Critical 0, Important 0, Minor 0.

## R-4 (concern 2): resolved

At `src/lib/actions/payments.ts:578-583`, when the check after a lost answer fails, the code now logs the error code and leaves `used` false. The draft then comes back with its id and `couponDropped: true`. The editor keeps `savedId` (invoice-editor.tsx:203), so Save again changes that same draft, with no orphan. That save finds the held use and puts the coupon on without a second redeem.

The other paths stay correct:
- **Save and send right away:** the claim frees the stray use (`claimDraft`). The test "two coupons saved on one draft at once…" still passes.
- **Save without the coupon:** the save frees the held use.

The rewritten test pins the case that mattered. It uses a one-use coupon, saves again through the **returned** id, and checks that the client has exactly one invoice, carrying the coupon, with its only use on that invoice.

## R-1: resolved

The new test in `invoices-run.test.ts` puts another tab's work between this send's read and its claim (`savedMeanwhile` runs after `readInvoice`, on the first read of `clients`). It covers two cases:
- another send's claim (`provider_tried_at` set);
- another tab's Mark as sent (open, `sent_at` set, no try).

In both cases this send answers "This invoice changed meanwhile…", leaves the row as the other tab left it, and sends no email. Each claim guard alone now fails the test (Q1, Q2).

## Nothing new broken

- The code change is three lines in one branch, and it only changes what a failed check returns.
- With the R-4 result, a draft that holds an unapplied use and is then marked as sent keeps that use, because Mark as sent has no claim and no stray-use cleanup. This is the carried concern 1 (C134), which gives Mark as sent, the repeating send and `sendEstimate` the `claimDraft` treatment. It is not a new finding, and the path needs a double failure first.
- Baseline before the mutations: invoice-money and invoices-run, 28 of 28 passed.

## Mutations (re-review 2)

Each mutation was restored with `git checkout -- <file>`. The worktree was left as found: only the earlier untracked `design/built/33/`.

| # | Mutation | Tests | Result |
|---|---|---|---|
| Q1 | payments.ts:901, claim without `.is("provider_tried_at", null)` | invoices-run `-t "two sends"` | **Caught** |
| Q2 | payments.ts:900, claim without `.eq("status", "draft")` | invoices-run `-t "two sends"` | **Caught** |
| Q3 | payments.ts:581, a failed check throws again (R-4 undone) | invoice-money `-t "check also fails"` | **Caught** |

Carried as ruled in re-review 1 and not checked here: R-2, R-3 and R-5 with concern 1 (C134), and the Repeat click (C99).

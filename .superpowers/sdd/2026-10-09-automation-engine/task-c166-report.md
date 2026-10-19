# Task C166 report: a lease on the send claim (Ruling EN343, option A) + C164 review m4

**Status: DONE_WITH_CONCERNS.** All three design points and m4 are built test-first. Every new test was seen failing on the old code first.
The gate has two failures that are not this task's. One is the e2e signing axe check, which failed under load and passed alone (Concerns 5). The other is `engine-window.test.ts` (2 tests), which hard-codes Monday 2026-10-19 14:00 UTC. That time
passed today, so the test fails on the base code too (proved below). Everything else is green. Pushed `feat/lane2-c166`.

Branch `feat/lane2-c166` from `origin/feat/automation-engine` 867da391, lane 2 checkout, stack AI_CRM_Platform_Lane2 (563xx, app 3200).
The skip-worktree edits on `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` survived the checkout and were never staged.

## Commits (on 867da391)

| Commit | What |
|---|---|
| 8122476d | migration `20261019193230_invoice_claim_lease.sql` (2 columns, `public.invoice_claim`); `claimDraft` on the RPC with `end()` and `requestId`; `hostInvoice` takes the caller's claim; every send path holds and ends a lease; engine `beforeSend` failure code (m4); tests |

## The five money send paths (all through `claimDraft`)
1. **Send** (`sendInvoice`, actions/payments.ts): every draft is claimed now, including one already made at the provider but not yet
   opened. Before, that draft was not claimed at all, so a second Send emailed it again. The message goes under the claim's request id.
   `finally` ends the lease. `hostInvoice(..., claimed = true)`.
2. **Mark as sent** (`markInvoiceSent`): claims with no request id (it sends no message). `finally` ends the lease.
3. **An estimate's Send** (`sendEstimate`): the same as Send.
4. **The engine's Send an estimate step** (step.ts `beforeSend`): claims with no request id and ends the lease once the estimate is open
   or let go. m4 is below.
5. **The engine's repeating send, the drain** (`sendIssuedInvoice`, send.ts): every draft is claimed (a hosted one too) under
   `requestId(invoice.id)`. If another send holds a live lease, the answer is `held / BEING_SENT` until the lease end
   (`invoice_send_done` with retry_at: not a try, so the owners are not told). The message goes under the claim's request id.
   `finally` ends the lease.

Three callers had no claim of their own: makeInstallments' parts, the accepted estimate's invoice (`openAcceptedInvoice`) and Send's
installments. `hostInvoice` now claims each of these itself, without a request id, and ends the lease when it returns. A caller that
already claimed passes `claimed = true`, so `hostInvoice` never claims a second time under its caller's live lease.

## Per design point
1. **Lease length: 15 minutes.** A send runs inside one server request. The host stops that request at its function time limit. On
   Vercel the highest limit you can set is 800 s (Pro/Enterprise with fluid compute). The default is 300 s, and the engine route stops at
   60 s. Stripe calls time out at 15 s with 1 retry. 900 s outlasts the 800 s ceiling by 100 s, whatever the project's setting, so a
   lease never runs out under a send that is still at Stripe or still emailing. I chose a fixed lease over extending it between
   provider calls: Stripe's `createInvoice` makes up to ~253 calls inside one provider function, so an extension would have to be threaded
   into the provider. Cost: after a process stop, the next Send can finish the draft only after up to 15 minutes. During that time it
   gets "This is being sent right now. Try again in a minute."
2. **Atomic take on the database clock.** `public.invoice_claim` (security definer, `search_path ''`, service_role only, one
   signature):
   - **Fresh claim:** one guarded update sets `provider`, `provider_tried_at = now()`, `claim_until = now() + 15 min` and
     `claim_request_id`, `where status = 'draft' and provider_tried_at is null and (claim_until is null or claim_until < now())`.
   - **Re-take of a tried draft:** a `select … for update` with the same lease guard, then an update with the guard restated.
   - **Not taken:** the answer is `{taken:false, until}` while any lease lives (being sent), else `{taken:false}` (changed meanwhile).
   - `provider_tried_at` now also comes from the database clock (before, it came from the app clock). The 23 h Stripe check (N-3) still
     reads it the same way.
   - pgTAP proves both values equal `now()` and `now() + 15 minutes` inside the transaction, which only the database clock can match.
3. **Manual let-go after a stop.** A lapsed claim is let go to the new send as its own fresh claim (so a refusal can free the draft)
   only when all of these hold:
   - it is Manual or an estimate (nothing reaches a provider);
   - no provider invoice id;
   - **no message row exists for its `claim_request_id`**;
   - no installments were made from it.

   Otherwise the claim is taken again under the same tried time and request id. If the stored request id's message `failed` (it never
   sent), the new send's request id goes instead, so the draft is never stuck on ALREADY_FAILED.
- **Same keys, same request id:** a lapsed lease is finished under the same `provider_tried_at` (Stripe's keys and values) and the stored
  `claim_request_id`. `message_begin` answers the first message, and Resend's key is `trifecta-message-<request id>`, so nothing is
  emailed twice when the first send did send.

**m4:** a `beforeSend` throw in the engine now finishes the step `failed` and runs `on_fail`. The codes are `ESTIMATE_BEING_SENT`
(another send's lease) and `ESTIMATE_NOT_OPENED` (changed meanwhile or a database error). Both have run-log words in describe.ts. The
engine's message row is finished `failed`. A failure to record that still goes up as before.

## Tests (each seen red on the old code first)
- pgTAP `supabase/tests/invoice_claim_lease.test.sql` 30/30: columns, security, grants, no overloads, the fresh claim on the database
  clock, a live lease (busy, both for a tried read and for an untried read), a lapsed re-take keeping the tried time and request id,
  changed meanwhile with and without a live lease, Manual let-go (no message), kept (message sent), kept with the request id swapped (message
  failed), kept (installments), estimate let-go, Mark as sent (no id) let-go, open invoice and another client not claimed.
- Integration, invoices-run:
  - two Sends at once, the second while the first is at Stripe's finalize (new mock hook `stripe.during`): BEING_SENT, 1 email, 1 Stripe
    invoice;
  - two Sends at once, the second while the first is emailing its made invoice: BEING_SENT, 1 email;
  - a send stopped after its email: a live lease refuses, and the lapsed one finishes with no second email and 1 Stripe invoice;
  - a lapsed Manual claim with no message is let go (a refused Send leaves it changeable; editInvoice ok);
  - a lapsed Manual claim whose message went is kept, and the next Send (a new form) finishes it with no second email.
- Integration, payments-schedules: the engine waits for a member's send in flight (queue row held to the lease end, tries 0), then
  finishes it under that send's request id with no email.
- Integration, payments-estimates: the engine step whose open is refused fails with ESTIMATE_NOT_OPENED (no INTERRUPTED, 1 task, the
  draft let go, its message `failed`). One whose draft another send leases fails with ESTIMATE_BEING_SENT.
- Unit `tests/unit/actions/payments.test.ts`: the two Mark as sent tests are updated to the RPC claim and the lease end.

## Deviations
- No `task-c166-brief.md` existed. I worked from the dispatch prompt.
- I did not fix the engine-window date bomb (out of scope; see Concerns 1).

## Concerns
1. **Pre-existing, blocks every lane's gate from today:** `tests/integration/engine-window.test.ts` hard-codes SATURDAY 2026-10-17T15:00Z
   and MONDAY 2026-10-19T14:01Z. The claim compares `next_run_at` with the database's real clock. Since 2026-10-19T14:00Z has now passed,
   the "held until Monday" run is due at once, so 2 of its 5 tests fail:
   - "an email outside the send window waits for it, then sends once";
   - "an internal step is not held by the send window".

   They failed in the full int run, alone (CPU sample unavailable: wmic printed nothing), and alone again with the base engine code
   (step.ts, describe.ts and send.ts checked out from 867da391, then restored): 2 failed / 3 passed each time. A fix is to compute the next
   Saturday and Monday from the real date.
2. When a lease is live, the drain waits until the lease end. If a member's Send stopped, that wait is up to 15 minutes, not 2.
3. The step code `ESTIMATE_NOT_OPENED` also covers a database error on recording the estimate's `sent_at` after it opened. The estimate
   is then open with nothing sent, and the step's task tells the owners. Before this change it was "cut off, outcome unknown".
4. Local `next start` has no function time limit, so the 15-minute bound relies on the host's limit. If a host allows sends longer than
   about 14 minutes, the lease must grow with it.
5. **E2E under load:** signing-fields axe at 375 px found a `color-contrast` violation in the full run and passed alone. That suggests the scan caught the page while it was still rendering. Signing UI is untouched here. Accepting it needs a ruling (EN267/EN291/EN306 pattern).

## Gate (under the lock: exclusive create at 19:41:54Z, re-checked before each suite)
- test:db: 143 files, **6904/6904** passed
- unit: 254 files, **5742/5742** passed
- int (NODE_OPTIONS=--max-old-space-size=4096): 79 files, **804 passed, 2 failed** (1029 s). The 2 failures are engine-window, see
  Concerns 1.
- typecheck: clean
- lint: 0 errors, 2 warnings, both in untracked `.superpowers/.../design/mock-src` files
- build: compiled
- gen:types: no diff
- full e2e: **421 passed, 1 failed**, 0 flaky (37.1 min). The failure was `signing-fields.spec.ts:177` "the field editor and signer page pass axe at 375 px" (axe: `color-contrast`). CPU was 34% after the run. Alone it passed 3/3 (51.8 s), so it is a load/timing failure in an area this task does not touch (Concerns 5)
- demo:reset: done; lock released 20:44:51Z

Focused runs while building: invoices-run, payments-schedules, payments-estimates, invoice-money, payments-authorizenet and payments:
109/109. Unit payments: 22/22.

## Ruling proposals (unnumbered)
- Lease length 15 minutes on the database clock (above). Why: it outlasts Vercel's 800 s function ceiling whatever the project setting.
  Cost: a stopped send can be finished only after up to 15 minutes.
- Accept the e2e signing-fields axe failure as a load failure: it passed alone 3/3, and it is outside this task's area.
- The engine-window test's fixed dates are a pre-existing date bomb. Accept today's 2 failures for this task on the evidence above, and
  queue a one-line test fix (dates computed from the real clock) as its own carry, first in whichever lane takes the lock next.

## C167: the engine-window test's dates (EN348)
- Commit f17cea14 (its own commit), `tests/integration/engine-window.test.ts` only.
- **The new dates:** MONDAY_DAY is the Monday at least 2 days after today's UTC date, and SATURDAY_DAY is the Saturday before it.
  - The instants come from a small Intl-only `wall(date, time, zone)` helper, not the app's `wallClockToIso`, so a bug in the app's time
    helpers still fails these tests:
    - SATURDAY is Saturday 10:00 AM in Chicago;
    - OPENS is Monday 9:00 AM in Chicago;
    - MONDAY is OPENS plus one minute;
    - the Los Angeles opening is Monday 9:00 AM in Los Angeles.
  - Wall-clock times hold across daylight-saving changes (CST from November), where a fixed "14:00 UTC" would not.
- **Same intent:** the same weekdays, the same Mon–Fri 9 to 5 window and the same five tests and assertions. Only the literal times
  became computed ones.
- **Still fails if the window logic breaks:** with `if (false && ctx.def.settings.send_window)` patched in step.ts, 3 of the 5 tests
  failed (the patch was then reverted with `git checkout`).
- **Runs under the lock** (exclusive create 22:06:23Z, after lane 1's R4b-4 released it): engine-window **5/5, 5/5, 5/5**. Typecheck is
  clean. Lint shows 0 errors and the 2 known `.superpowers` warnings.
- Pushed with the fix round at 4d4460aa. The signing-fields axe item is untouched (C168).

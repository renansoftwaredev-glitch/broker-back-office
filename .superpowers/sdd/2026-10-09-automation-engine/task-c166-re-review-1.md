# Task C166 re-review 1: fix round 1 (m1–m5) and C167

**Verdict: Needs fixes.** 0 Critical, 1 Important, 1 Minor.
- m1, m2, m4, m5 and C167 are correct, add no new bug, and each test would fail on the old code.
- m3's fix brings in a new error (I-1): one stopped engine try now gives up the repeating invoice's automatic send within about 4 minutes. Before, it was finished after the lease ran out.
- The fix round is I-1 only: a small SQL function, about 10 lines in run.ts, and one test.

Code: lane 2, feat/lane2-c166, f17cea14 (C167), a35f7a79, d82003fe, 5744a961, 31b2e3b3 and 4d4460aa on 8122476d.

## What I ran
The e2e.lock was free and stayed free (checked before and after each run). I did not create it.
- pgTAP invoice_claim_lease: **35/35**
- int payments-schedules, engine-window and invoices-run: **48/48** (96 s)
- A diff of `invoice_remove_draft` against its newest body (below)

## Per finding

**m1 (a35f7a79): closed.**
- The words "could not be made ready to send, so nothing was sent" now hold for every way in: changed meanwhile, the open refused, a database error, and the `sent_at` write after the open.
- The change is words only. No test asserts the words, and none is needed.

**m2 (d82003fe): closed. Money: safe.**
- **What counts as `failed`:** `messages.status = 'failed'` is written only when nothing reached the customer:
  - `sendOneOff` marks a provider refusal `failed` and a possible send `unknown`;
  - Resend's `failed` is a permanent bounce, `email.failed` or a suppression (resend_fixes.sql);
  - Twilio's `failed` is not sent.
- **So the let-go is sound:** a lapsed Manual or estimate claim whose only message failed can be let go, because nothing went. The rule now matches the request-id swap rule.
- **Stripe is unchanged:** a Stripe draft whose message failed is still kept (new pgTAP "stripe failed": `fresh false`, swapped id).
- **Would fail on the old code:** yes. "manual failed" expected `fresh: false` before, and now expects `true`.

**m4 (31b2e3b3): closed for what the database decides. One residual race is pre-existing (m-1 below).**
- **`invoice_remove_draft`:** re-created from its newest body, 20261015112611. The other definitions are 20261014070602 and 20261014082621, plus a renamed copy, 20261015074739, on 2 old refs. I diffed it against 20261015112611:
  - the only changes are `v_until` and the `claim_until >= now()` refusal after the status check, under the existing `for update`;
  - the signature is the same (no overload);
  - the revoke from public, anon and authenticated and the grant to service_role are restated identically;
  - a null `claim_until` does not raise.
- **The actions:** the action passes the 22023 BEING_SENT words through.
- **Void and Remove check on the database clock:** `.gte("claim_until", "now")` sends `gte.now`. Postgres converts the string 'now' when each execution binds the parameter, so the comparison is against the database's own current time, never the app's.
- **Would fail on the old code:** yes. The integration test "Remove and Void refuse a draft under a live lease": the old Remove and Void both succeed. The pgTAP Remove case fails on the old function too.

**m5 (4d4460aa): closed.**
- `invoices_claim_lease_check` is added in the same ALTER as the columns. Existing rows have `claim_until` null, so the check validates at once.
- Every writer keeps it:
  - `release()` and the CONNECTION_MISSING let-go clear all three columns;
  - `end()` clears only the lease;
  - installments_make sets only the tried time.
- No other writer nulls `provider_tried_at` (grep).
- **Would fail on the old code:** yes, the pgTAP 23514 case.

**m3 (5744a961): closes my scenario, but makes a worse one. See I-1.**
- **What it fixes:** when the engine's own lease meets the next claim, the claim now counts as a try instead of resetting `tries` to 0.
- **Would fail on the old code:** yes. The test expects `tries: 1` and `lease_until < claim_until`; the old code gave `tries: 0`.

**C167 (f17cea14): correct and never expires.**
- **The dates are always ahead:** MONDAY_DAY is the first Monday at least 2 UTC days ahead, so Monday 9:00 AM in Chicago is always at least about 38 h in the future. The tightest case is a run late on a Saturday (UTC).
- **SATURDAY can be in the past on a Saturday.** That is harmless: it was already in the past on the 18th and 19th with the fixed dates, and the test passed then.
- **The arithmetic** steps whole UTC days, so a DST change cannot shift the date. The Intl-only `wall()` finds the instant for each zone across DST. 9:00 AM is never in a DST gap.
- **It still fails when the window logic breaks:** the assertions compare with instants computed apart from the app's time helpers. The implementer's `if (false && …send_window)` patch failed 3 of 5 tests. A wrong opening time would fail the `OPENS` equality.
- engine-window passed 5/5 in my run.

## Findings

### Critical
None.

### Important

**I-1. The engine gives up a repeating invoice about 4 minutes after one stopped try, and never finishes it itself.**
Where: send.ts:302 (an own-lease BeingSent is thrown) → run.ts:366–368 (the catch counts tries) → `invoice_send_done(failed)`.

The engine's lease lasts 15 minutes. Its queue lease lasts 2 minutes, and every claim counts a try.

Failure scenario (one route stop at T, during Stripe):
1. **T:** the claim sets tries to 1. The route stops the try, which leaves the claim's lease until T+15.
2. **About T+2:** the next claim sets tries to 2. It meets its own live lease, BeingSent is thrown, and nothing else happens.
3. **About T+4:** the claim after that sets tries to 3. It throws again, `tries >= INVOICE_SEND_TRIES` holds, and `done(true)` runs. The queue row is deleted, and the owners get "Repeating invoice N was not sent. Open it to send it yourself."

The engine never tries again after T+15. Before m3, it held until the lease ended and then finished the draft under its own request id.

Second case, the same root:
- A member's Send that re-takes a lapsed *engine* claim keeps the engine's request id, because a re-take that is not fresh keeps `claim_request_id`.
- While that member's send is in flight, the engine reads the lease as its own. It counts tries, and can tell the owners "not sent" while the member is sending it.

There is no money risk: nothing is emailed twice or charged twice. The failure is a false give-up and a false notice. My review's m3 suggestion of "report it as a try instead of a hold" caused this. The other suggestion it gave is the right one.

**Fix:**
- On an own-lease BeingSent, **wait until the lease ends without resetting tries**. Add a small `public.invoice_send_wait(p_client_id, p_invoice_id, p_until)` (definer, `search_path ''`, service_role only) that sets only `lease_until = p_until`.
- In the drain:
  - if `row.tries >= INVOICE_SEND_TRIES`, run `done(true)`;
  - otherwise wait until `until`.
- A stop then costs a bounded number of tries, the lapsed lease is finished by the engine, and owners are told only after repeated stops.
- For the second case, telling the member's lease from the engine's needs the holder, not the request id. It is acceptable to leave that case. With the wait, the worst outcome is a wait until the member's lease ends, which ends at once when the member's send returns.

**Tests:**
1. Change the m3 test. With the engine's own lease, run 3 ticks, lapsing the *queue* lease before each. Expect the owners not told, the queue row present, and `lease_until = claim_until`.
2. Then lapse the claim's lease, tick once, and expect the invoice sent with no second email.
3. With the old m3 code, step 1 fails: it reaches `done(true)` at the third tick.

### Minor

**m-1 (residual, pre-existing, now narrower; a carry). Remove and Void check the lease, then call the provider. A Send can claim in between.** payments.ts:726–727 and :755–756
- **Failure scenario:**
  1. Remove of a hosted-but-unopened draft passes `refuseLeased`.
  2. A member's Send claims it.
  3. Remove voids the Stripe invoice.
  4. `invoice_remove_draft` then refuses (lease), so Remove answers BEING_SENT.
  5. The Send emails the link, and the invoice opens on a voided Stripe page.
- Nothing is charged twice. The customer cannot pay until an owner acts. Before C166 the same race had no check at all.
- **Fix (later):** Remove and Void take the lease themselves (a guarded `claim_until = now() + 15 min` on a tried draft) before the provider call, and release it after.

## Fix-round list
1. **I-1 (required):** own-lease wait without resetting tries (`invoice_send_wait`), give up only at `tries >= INVOICE_SEND_TRIES`, and the test above. Run under a free lock: pgTAP invoice_claim_lease (plus a grant/search_path case for the new function) and int payments-schedules.
2. m-1: carry, no fix now.

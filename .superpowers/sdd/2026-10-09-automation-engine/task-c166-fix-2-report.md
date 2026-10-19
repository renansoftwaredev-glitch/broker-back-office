# Task C166 fix round 2 report (re-review I-1)

**Status: DONE_WITH_CONCERNS** (one deviation from the brief, below). `feat/lane2-c166` pushed at 340571cd. C170 (Remove and Void taking
the lease) was left alone.

## Commit
340571cd fix(payments): Task C166 re-review I-1. It holds:
- the new migration `20261019221838_invoice_send_wait.sql`, made with `migration new`. I chose a new migration over editing in place so the
  lane database took it with `migration up`, with no reset;
- send.ts: a new `busy` outcome;
- run.ts: the wait;
- gen:types (3 lines);
- the replaced test and 7 pgTAP cases.

## What changed
- **`public.invoice_send_wait(p_client_id, p_invoice_id, p_until)`:** security definer, `search_path ''`. EXECUTE is revoked from public,
  anon and authenticated and granted to service_role. It sets `lease_until = p_until`, gives the claim's try back
  (`tries = greatest(tries - 1, 0)`) and answers the tries left.
- **The drain (`sendIssuedInvoice`):**
  - BeingSent from the engine's own lease (the stored request id is `requestId(invoice.id)`) answers `busy` until the lease end;
  - a member's lease is still `held` (unchanged).
- **run.ts, on `busy`:**
  - if `row.tries - 1 >= INVOICE_SEND_TRIES`, run `done(true)` (the owners are told);
  - otherwise call `invoice_send_wait(until)`;
  - no other path is changed.

## Deviation: the wait gives the claim's try back
The brief says the function sets only `lease_until`. It can't do only that and also meet the brief's own test:
- `invoice_send_claim` adds 1 to `tries` on every claim;
- the test makes 3 claims while the lease lives;
- the third claim therefore reaches `tries = 3 = INVOICE_SEND_TRIES`, and "give up only when tries >= INVOICE_SEND_TRIES" tells the
  owners.

So the wait also gives back the try its claim just counted. A claim that only waits tried nothing. Every stopped try still counts once
(its own claim), so the owners are told after 3 stopped tries, which is the brief's bound.

Real timeline for one route stop at T:
1. T: the claim sets tries to 1; the try is stopped.
2. About T+2: the claim sets tries to 2, meets its own lease, waits until T+15 and goes back to tries 1.
3. T+15: the claim sets tries to 2, the lease has lapsed, and it finishes under its own request id.

## Tests
- **Replaced the m3 test with the re-review's test** (payments-schedules): "the engine waits for its own lease left by a stopped try, never
  gives up during it, then finishes with no second email".
  - Setup: the engine's own lease plus a `sent` message under its request id (the stopped try's email went).
  - Three ticks, each after lapsing the queue lease: no email, no notifications, the queue row present, `lease_until = claim_until`.
  - Then the claim lease lapses and one more tick runs: the invoice is open with `sent_at` set, no email (no second email), the queue row
    is gone and there are no notifications.
- **Seen red on the m3 code first:** it failed at the notifications check ("expected [ Array(1) ] to deeply equal []"), so the owners were
  told on the third tick.
- **pgTAP invoice_claim_lease (now 42):**
  - invoice_send_wait is security definer;
  - its search path is empty;
  - anon and authenticated cannot execute it, service_role can;
  - it gives the try back (2 → 1);
  - it sets `lease_until`.

## Runs (under the lock: exclusive create at about 22:16Z, released 22:22:10Z)
- pgTAP invoice_claim_lease: **42/42**
- int payments-schedules and invoices-run: **43/43**
- unit tests/unit/automation and actions/payments: **1256/1256**
- typecheck: clean
- lint: 0 errors, 2 warnings (untracked `.superpowers` mock-src)
- gen:types: the new function only
- demo:reset: done

## Left as is
- The re-review's second case: a member's Send that re-took a lapsed engine claim keeps the engine's request id, so the drain reads that
  lease as its own. It now waits (busy) until the member's lease ends, which happens as soon as the member's send returns. Accepted per
  the re-review.
- C170 / m-1 (Remove and Void taking the lease): not touched.

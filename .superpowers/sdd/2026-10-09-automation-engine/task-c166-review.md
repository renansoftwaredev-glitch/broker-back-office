# Task C166 review: a lease on the send claim (EN343 option A, EN347; C164 review m4)

**Verdict: Approved.** 0 Critical, 0 Important, 5 Minor. No money path can now email twice or charge twice through this change, and every lease is ended on every return path or runs out in 15 minutes. The Minor findings are optional. m1 and m2 are a few lines each and worth taking before the merge.

Code: lane 2, feat/lane2-c166 8122476d on 867da391. `git diff 867da391 8122476d` is byte-identical to task-c166-package.diff.
Skills applied: security-review, stripe-best-practices, supabase-postgres-best-practices.

## What I ran
Nothing. At 20:52Z the e2e.lock was held ("lane1 R4b-4 implementer … 2026-10-19T20:45:05Z"), so I ran no unit, pgTAP or integration tests. This review is a static read of the diff and the code it touches: send.ts, actions/payments.ts (Send, Mark as sent, Remove, sendEstimate), estimates.ts (openAcceptedInvoice), step.ts (sendEstimate, sendMessage), run.ts (invoiceSends), the invoice_send_claim and invoice_send_done bodies, message_begin, installments_make and estimate_decide. The implementer's gate stands as recorded under EN348.

## Money paths

**Email twice: no.**
- **Send, Send an estimate, Mark as sent and the drain** each take the claim and lease in one RPC. A second send while the lease lives gets BEING_SENT before anything reaches a provider (payments.ts:839, :1043, :1128; send.ts:297, :299).
- **A hosted draft not yet opened** is now claimed too, which closes C144's case.
- **A lapsed claim** sends under the stored `claim_request_id`, so `message_begin` answers the first message and the Resend key `trifecta-message-<id>` stays the same.
- **The Manual and estimate let-go** happens only when no message row exists for the request id. So a let-go draft sent nothing.
- **The engine's Send an estimate step** ends its lease once the estimate is open and sends under its own step key. That is unchanged: the step sends an open estimate by design.

**Charge twice: no.**
- **Stripe keys** are `invoice:<client>:<id>:…` and do not depend on the tried time. The tried time feeds the body (stripe.ts:76, the due date). A lapsed re-take keeps `provider_tried_at`, so the same keys go with the same body.
- **The fresh let-go**, which gets a new tried time, is limited to `provider = 'manual'` or `kind = 'estimate'` with no `provider_invoice_id`. Neither reaches Stripe.
- **A provider change** on a tried draft is still refused before the claim (Send: payments.ts:828; the drain: PROVIDER_CHANGED).
- **A lease that lapsed under a live send** can only happen past 900 s, beyond Vercel's 800 s ceiling (EN347). Even then, the Stripe re-take runs under the same keys and the same request id.

**Atomic, on the database clock: yes.**
- **A fresh claim** is one guarded UPDATE that sets the tried time, the lease and the request id together.
- **A re-take** is SELECT … FOR UPDATE with the lease guard. Under READ COMMITTED, a concurrent taker that commits first makes the re-checked row fail the guard, so the caller falls through to "being sent".
- **Both comparisons** use `now()`, and pgTAP pins `now()` and `now() + 15 min`.
- **The read after the claim** is guarded by `claim_until = until`. That is EN290's guard in a new form: no save lands on a tried draft, and no other send takes a live lease.

**N-3, the 23 h check (send.ts:170):** it compares the app clock with a database-clock `provider_tried_at`. Strictly, that is not like with like. It is safe all the same:
- the clock skew is seconds, against the 1 h margin;
- Stripe's 24 h window starts at Stripe's first receipt of the key, which comes after `now()` at the claim, so the check stays on the safe side.

No finding.

**Lease ended on every return path: yes.**
- **The callers:** Send, Mark as sent, sendEstimate and the drain all end the lease in `finally`, including `return problem` and every throw. `hostInvoice(claimed=false)` ends its own lease in `finally`. The estimate step ends it in `finally` around the open.
- **Failures inside claimDraft:** if the read after the RPC fails, it ends the lease before it throws. A BeingSent or changed-meanwhile answer takes no lease.
- **Release:** `release()` and the CONNECTION_MISSING let-go clear all three columns. `end()` clears only `claim_until`, and only its own lease (`eq claim_until, until`), so a late `end()` never frees a successor's lease.
- **What remains:** a process stop, or an RPC that commits but whose answer is lost. Both leave the lease to run out in 15 minutes, by design.

**Stranded drafts: none forever.**
- **A failed stored message** swaps in the new request id, so a re-take never ends on ALREADY_FAILED. That covers the engine's id and a member's.
- **A message stuck in `sending` or `unknown`** is answered as "may have gone", and Send then opens the invoice. That is the existing C147 meaning.
- **One narrow kept case** is in m2.

**The drain waits on a live lease without counting a try:** this is bounded at 15 minutes per lease. Only a person sending again and again can renew it, and the next try re-reads `sent_at`. No new infinite loop. See m3 for how the tries reset delays the owners' notice.

**Split payments and accepted estimates: no behaviour change except the lease.**
- **Before:** `hostInvoice` already claimed each installment and the accepted invoice fresh.
- **Now:** it does the same with a lease, without a request id, and `claimed=true` is passed only by the two callers that hold the claim (Send and the drain).
- **A tried-and-hosted accepted invoice:** Send's new claim on it runs `keep()`. That is safe because `estimate_decide` copies `coupon_id` to the invoice and moves the use (20261015160233:129–136), so no use is freed wrongly.
- **One new answer:** a parent Send can meet an installment whose own lease outlives the parent's lease by the seconds between them. It then answers "being sent, try again in a minute". That is acceptable.

**The let-go rule** (manual or estimate, no provider id, no message row for the request id, no installments) is correctly built and indexed. It uses `messages_client_id_request_id_key` and `invoices_installment_key`.

## Database
- **Function:** `public.invoice_claim` is a new function with one signature. pgTAP checks there are no overloads, and no other function is re-created.
- **Security:** security definer, `search_path ''`, all names qualified. EXECUTE is revoked from public, anon and authenticated and granted to service_role. `p_client_id` comes only from ScopedDb (scoped-db.ts:63–64). Another client's draft answers `{taken:false}` with no lease leaked (pgTAP).
- **Columns:** the two are nullable and added with no default, so the table is not rewritten. No new index is needed: every query is by (client_id, id), or by the two existing unique keys above.
- **Order:** the migration stamp 20261019193230 sorts after feat's newest, 20261019192940_phone_numbers_default.

## Rulings on the report's concerns
- **Concern 2** (the drain waits up to 15 minutes after a stopped member send): accepted. It follows from EN347.
- **Concern 3** (ESTIMATE_NOT_OPENED also covers a database error on `sent_at` after the open): **accept the behaviour, fix the words (m1).** Failing the step and opening the owners' task is better than the old INTERRUPTED. But the run-log text "could not be opened" is false in that case, because the estimate is open. A member's Send works on an open estimate, so nothing is stranded.
- **Concern 4** (local `next start` has no time limit): accepted. Production and staging run on Vercel, where 900 s is longer than any function can run. Only a self-hosted deployment would need a longer lease, and the migration header already says so. No change needed.
- **Concern 1 and Concern 5:** already ruled (EN348; C167, C168).

## Findings

### Critical
None.

### Important
None.

### Minor

**m1. ESTIMATE_NOT_OPENED is reported for an estimate that did open.** step.ts:806 and :1321; describe.ts:258
- **Failure scenario:** the open succeeds, then `sent_at` hits a database error. The run log says "changed meanwhile or could not be opened". The estimate is open, and the customer got nothing.
- **Fix (pick one):**
  - Words that hold for every case: "the estimate could not be made ready to send, so nothing was sent".
  - Or log the `sent_at` failure and carry on to the send. The estimate is open, and `sent_at` is only the first-send record.

**m2. A lapsed Manual claim whose message row is `failed` is kept instead of let go.** Migration 20261019193230 line 56
- **Failure scenario:**
  1. A Manual Send's email is refused by the provider (finished `failed`).
  2. The process stops before `release()`.
  3. After the lapse the draft is kept (a row exists), and the request id is swapped.
  4. If the next Send is also refused, `release()` is a no-op. The draft stays tried and cannot be edited, though nothing ever went. It can still be sent or removed.
- **Fix:** let go when no message *that may have gone* exists:
  `and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.request_id = v.claim_request_id and m.status <> 'failed')`.
  Add one pgTAP case: 'manual failed' is let go.
- This makes the let-go rule consistent with the swap rule two lines below it.

**m3. A held BEING_SENT resets the drain's try counter.** run.ts:365 → invoice_send_done:438 (`tries = 0`)
- **Failure scenario:**
  1. The engine's own send is stopped mid-Stripe by the route's 60 s limit, which leaves its 15-minute lease.
  2. The next claim counts a try, gets BEING_SENT (its own dead lease) and resets tries to 0.
  3. Under an outage that alternates stops and throws, the owners' "send it yourself" notice moves back by up to 3 more rounds.
- **Not a regression of the loop itself:** a send that is stopped every time already never reached the `catch` that tells the owners before C166.
- **Fix (optional):** when BEING_SENT and the stored request id is the engine's own (`requestId(invoice.id)`), report it as a try instead of a hold. Or add a small `invoice_send_hold(p_invoice_id, p_until)` that moves `lease_until` without touching `tries`. The payments-schedules test then expects `tries: 1`.

**m4. Remove and Void do not respect a live lease (outside this task; a candidate carry).** payments.ts:716–738, :744
- **Failure scenario:**
  1. An owner removes a draft while a member's Send of it is at Stripe's finalize.
  2. The row is deleted. The Send's `provider_invoice_id` write matches nothing, so the finalized Stripe invoice is orphaned.
  3. The Send then fails on the link.
- **Nothing is charged or emailed,** and the same race existed before C166. The lease now makes this cheap to stop.
- **Fix:** refuse while `claim_until >= now()` with the BEING_SENT words. Do it in `invoice_remove_draft` and in the void action for a draft.

**m5. No constraint ties the lease to a claim.** Migration lines 23–25
- **Gap:** `claim_until` and `claim_request_id` have no check.
- **Fix (optional):** `check (claim_until is null or provider_tried_at is not null)`. Every writer already keeps this rule: release, the CONNECTION_MISSING let-go, end, and installments_make (which sets only the tried time). The constraint would catch a future writer that clears the tried time and leaves a live lease. Without it, that writer would block the draft as "being sent" for 15 minutes.

### Note (no action)
**Drafts tried before this migration have no `claim_request_id`.** If one is Manual, lapses and has no installments, it counts as "no message" and is let go. Before C166 such a draft was re-sent under a new id anyway, so this changes nothing about duplicate emails. Production has not gone live, so no such drafts are expected.

## Fix-round list
No fix round is required to merge. Optional, best before the merge, since lane 2 already holds this branch:
1. m1: the words, or carry on past the `sent_at` failure.
2. m2: `status <> 'failed'` in the let-go check, plus 1 pgTAP case.
3. m3: keep tries on a self-held BEING_SENT (optional).
4. m4: carry. Remove and Void refuse a draft under a live lease.
5. m5: optional check constraint.

Any fix round needs focused runs under a free lock: pgTAP invoice_claim_lease; int invoices-run, payments-schedules and payments-estimates.

# Task C166 fix round 1 report (review m1–m5)

**Status: DONE.** All five Minor findings are fixed, each in its own commit, on `feat/lane2-c166`. Pushed at 4d4460aa.
C167 (f17cea14) came first; see the C167 section of task-c166-report.md.

## Commits
| Commit | Finding | What |
|---|---|---|
| a35f7a79 | m1 | The ESTIMATE_NOT_OPENED words now read "the estimate could not be made ready to send, so nothing was sent". I took the words option, not "log and carry on": a `sent_at` failure after the open still fails the step and opens its task. |
| d82003fe | m2 | `invoice_claim` lets a lapsed Manual or estimate claim go when no message *that may have gone* exists (`m.status <> 'failed'`). pgTAP: "manual failed" is now let go, and a new "stripe failed" case keeps the request-id swap for a Stripe draft. |
| 5744a961 | m3 | A live lease now answers its holder's `request_id`, and `BeingSent` carries it. When the holder is the engine itself (`requestId(invoice.id)`, now exported), the drain throws, so the try is counted and the owners are told after the last one. A member's lease is still a hold with tries 0. pgTAP: busy answers the holder's id. Integration: a new payments-schedules case shows the engine's own lease counts as a try (tries 1). The member case still expects tries 0. |
| 31b2e3b3 | m4 | `invoice_remove_draft` is re-created from its newest body (20261015112611; every branch checked with `git grep`) with its grants restated. It refuses `claim_until >= now()` with "This is being sent right now. Try again in a minute." (22023), and the action passes those words through. Remove and Void (for a draft) also check the lease before the provider is asked, on the database clock: the PostgREST filter `claim_until >= 'now'` makes Postgres compare with its own now(). pgTAP covers Remove refused under a live lease and allowed once it lapsed. Integration: "Remove and Void refuse a draft under a live lease, and work once it lapsed". |
| 4d4460aa | m5 | `invoices_claim_lease_check check (claim_until is null or provider_tried_at is not null)`, with a pgTAP case (23514). |

The migration `20261019193230_invoice_claim_lease.sql` was edited in place: it is unpushed to feat (EN334). The lane 2 database was
reset (`db reset --local`, `seed:packs`, `demo:seed`) to apply the final file. No overloads: `invoice_claim` has 1 signature, and
`invoice_remove_draft` keeps its signature.

## Deviations
- **Test order:** in this round the tests were written with each fix, not run red first. The lock was held by lane 1 and I could not run
  them before the lock came free. Each new case targets the changed line:
  - the "manual failed" let-go answers `fresh: false` on the code before m2;
  - the busy `request_id` is absent without m3;
  - Remove succeeds without m4;
  - the update passes without m5.

## Runs (under the lock, exclusive create 22:06:23Z, released 22:11:41Z)
- pgTAP: invoice_claim_lease (35), invoice_money_fixes, invoices_run, invoices_run_fixes: **110/110**
- int (NODE_OPTIONS=--max-old-space-size=4096): invoices-run, payments-schedules, payments-estimates: **65/65**
- unit: actions/payments plus tests/unit/automation: **1256/1256**
- typecheck: clean. lint: 0 errors, 2 warnings (untracked `.superpowers` mock-src). gen:types: no diff. demo:reset: done.

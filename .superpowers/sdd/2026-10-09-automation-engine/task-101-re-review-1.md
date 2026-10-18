# Task 101 re-review 1 (scoped): fix round 1, feat/lane2w 926c5754 and 10112e92 on cce6d3c4

Reviewer: opus, 2026-10-18. Read-only. I read `task-101-fix-1-package.diff` in full and checked the code in the lane-2 checkout.
**No tests were run.** `Worktrees\e2e.lock` is held again by lane 1 ("R4b-3 fix 2 full gate (rebased)", from 18:24:39). The pass counts
below are the implementer's. Rulings applied: EN331–EN334, and M-4 deferred to the rebase.

**Verdict: Approved.** Every fix-round item closes its failure scenario. No new Critical or Important issue. Two Minor items stay open,
and neither blocks.

## Per item

| Item | Closes the scenario? | New bug? | Notes |
|---|---|---|---|
| **I-1 starvation** | **Yes.** The "event exists" filter now runs in `open_invoices`, before `picked`'s `order by id limit 500` (`…180724…sql`, `candidates` → `open_invoices` → `picked`). The pgTAP case (501 stuck invoices plus 1 more, then 1 event for the newest) is exactly the review's scenario. | None | Also limited to `kind = 'invoice'` (M-7), with the header corrected. |
| **EN332 cap** | **Yes.** `row_number() over (workflow, contact)` + `used` ≤ 10, where `used` is that contact's runs of the workflow in the last 24 h. That is the matcher's RUNS_PER_DAY count exactly (same workflow, contact, `not test`, `started_at > now() - 24h`). pgTAP covers both "at cap, no event" and "25 h later, 1". | None | **Race:** two sweeps at once cannot happen in practice. pg_cron runs one instance of a job at a time, and the function is revoked from every role but its owner. Even if two ran, they compute the same picks from one snapshot, and `on conflict (client_id, source, external_id) do nothing` stops a second event. Residual edge, accepted under EN332: a real invoice.sent run of the same contact in the 30 s between the sweep and the match can still make the matcher refuse one catch-up (RUNS_PER_DAY). Its event then exists and is never sent again. A contact with more than about 20 open invoices gets only ~10 a day for the 2-day window. |
| **I-2 plan change** | **Yes.** `replacedPlan` returns null only when no older plan exists. It cancels only when exactly one older plan has the same product and every `plan_ref` is known. Everything else throws `PLAN_UNCLEAR` (reached = false), and the template's `on_fail: task` turns that into a task. The unit test has 7 cases: none, one, one plus an add-on of another product, Basic → Premium, two of the product, the new plan's product unknown, an older plan's product unknown. Integration: Basic → Premium cancels nothing, makes the task and leaves Basic active. The words in describe.ts, goals.ts and spec.ts are updated. | None | Untouched edge (not this round's scope): a new plan with no `contact_id` or no `provider_started_at` still returns NO_OTHER_SUBSCRIPTION before `replacedPlan` runs. Stripe always gives `start_date`, so this is accepted. |
| **M-1 unread decline** | **Yes.** The trigger returns early on `failure_code like '%DECLINE_UNREAD'`, so the flag is neither set nor cleared. A failed PaymentIntent read gives `STRIPE_DECLINE_UNREAD`. pgTAP: a hard decline, then an unread one; the flag stays set and the row keeps its code. No other code matches on the old strings (grep: only `paymentStateWords`, which checks `VOIDED`). | None | See open item O-1. |
| **M-3 newest attempt** | **Yes.** `declineKind` sorts the unpaid PaymentIntent attempts by `created`, newest first. The unit test checks both list orders and that a paid attempt is ignored. The go-live check (a) Stripe 4 confirms `created` on a real account. | None | |
| **EN333 view guard** | **Yes.** `arm` sets the timer only while `visibilityState === "visible"`, otherwise it waits for the first visibilitychange to visible. The timer is 2 s and is cleared on unmount, so a StrictMode double mount records once. The database is once-only anyway. | None | A tab hidden during the 2 s still counts. That is within EN333's "about 2 s" [A]. No browser test (concern 2): accepted, since the database once-only and the POST-only path are covered by pgTAP. |
| **M-7 payment links** | **Yes.** SQL, header and report agree. | None | |
| **go-live checks** | Done: (a) Stripe 4 and 5, (b) Authorize.net 4. The GoHighLevel note is renumbered to 5. | None | |
| **EN331 (M-5)** | No change, as ruled. | — | |
| **M-4 re-stamp** | Deferred to the rebase, as ruled. | — | Still needed: local feat (0682a755) ends at `20261018184723_call_transcripts_switch`, after Task 101's 1807xx–1810xx. |

## Function bodies and grants

- **Only two bodies changed, both inside their own unpushed migrations (EN334):** `private.invoice_catch_up_sweep` and
  `private.payment_card_unusable`. Their `revoke` lines are unchanged.
- **`engine_match_events` is unchanged by this round.** Only its header comment was touched; no line of the body differs.
- **No newer bodies anywhere.** On origin/feat (9955905e), origin/feat/lane1-r4b3 (6994a837) and local feat (0682a755, R4b-3 rebased),
  the newest bodies of `payment_effects`, `engine_match_events`, `engine_appointment_events`, `client_daily_digest`,
  `subscription_from_provider` and `payment_record` are still 20261015160231, 20261014041844, 20261012224119, 20261013004845,
  20261015162211 and 20261016111104. Task 101's copies remain the newest.
- **Untouched:** `send_gate`, `call_record` and `health_check`.

## Open items (Minor, none blocking)

**O-1 No attempt found still reads as "soft".** `src/lib/payments/providers/stripe.ts`, `declineKind`: `if (!intent) return "soft"`.
- **Scenario.** The card is already flagged. An `invoice.payment_failed` comes in whose expanded `payments` list holds no unpaid
  PaymentIntent attempt (an empty or unexpected shape). It is recorded as `STRIPE_PAYMENT_FAILED`, which clears the flag. That is the same
  M-1 harm on a rarer path.
- **Fix.** Return `"unread"` there; nothing was read. Fold it into the rebase, or carry it.

**O-2 Lock overlap to check (EN268).** The report says lane 2 held the lock from 18:15 to "18:3x". The lock file now shows lane 1 from
18:24:39. Either one lane took the lock while the other held it, or the report's end time is off. That is in addition to the ~18:00 breach
the report already discloses. The controller should check which runs overlapped before trusting either lane's 18:24–18:3x results. The
lane-2 gate in question is test:db 6795/6795, unit 1715/1715 and int 40/40.

## Ruling proposals from the fix report

- Editing the two unpushed migrations in place: already ruled (EN334).
- The 2 s visible delay: already ruled (EN333).
- Concern 3 (plan changes on mirrors kept before Task 101 make a task until the rows sync): accept. It is the intended "never silent".

## Assessment

**Task quality:** Approved

**Reasoning:** I-1, I-2 and M-1 close their failure scenarios with tests that reproduce them. The cap matches the matcher's count and
cannot double up when sweeps overlap. Function bodies stay the newest with grants unchanged. Two Minor items remain: O-1 should be folded
into the rebase, and the O-2 lock overlap needs the controller to check it.

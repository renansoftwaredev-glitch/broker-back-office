# Merge 37 (Ruling EN231): subscriptions from lane 2 onto feat/automation-engine, packs re-bumped, Task 37 re-review N-1 to N-4

**Status: DONE.** Every gate step is green. The full e2e run passed with no failures (381/381).

Main checkout, branch feat/automation-engine, started on **93ad4202** (the Merge 37 brief commit). Only the six listed commits were
cherry-picked, in order, without `-x`. Files were staged by path. Nothing was staged from .superpowers/, .claude/,
docs/design/slogan-options.png, docs/screenshots/, scripts/walkthrough/ or design/built/. The lane-2 worktree and its ports were not
touched. No subagents, no messages to other sessions, nothing pushed.

While this ran, the controller added ledger-only commits on top (166f1985, 45b2dcf4, 2428853a; .superpowers/ only).

## Commits (on 93ad4202)

| New | From | Subject (short) |
|---|---|---|
| 69e959cc | 10ef294b | feat(payments): subscription reminders, Cancel Subscription action, failed-payment retry for every provider. **Conflicts in rls.test.sql, schema.test.sql and registry.test.ts, resolved** |
| 4f9f5ce7 | e824a5ea | feat(payments): subscriptions on the contact page and Payments (part 2). **Conflicts in the contact page.tsx and tests/e2e/users.ts, resolved** |
| 045d4fb6 | 47928246 | test(payments): the demo and pack-template checks know Task 37's steps and templates |
| 1b0930a4 | bbdb9368 | test(e2e): pack version and start-page template count after Task 37's pack bump |
| 377e4abd | 6c8ecb58 | fix(payments): a mirrored plan takes its Stripe product's name |
| 1e2c32a8 | af765a62 | fix(payments): Task 37 fix round 1 (I-1 EN230, I-2 to I-5, M-1 to M-7) |
| **9417eca8** | new | chore(db): Task 37's migrations re-stamped after Merge 36's (`git mv` only) |
| **c5ca53b7** | new | test(e2e): HVAC and funding packs at v9 (Task 37's pack bump; settings.spec) |
| **2592e3a9** | new | fix(payments): Task 37 re-review N-1 to N-4 (Merge 37) |

## Stamp map (9417eca8: `git mv`, content unchanged, order kept)

Feat's newest before the merge: `20261015162206_scoring_estimate_accepted.sql` (Merge 36).

| Old | New |
|---|---|
| 20261015152456_subscriptions.sql | 20261015162210_subscriptions.sql |
| 20261015165814_subscriptions_fixes.sql | 20261015162211_subscriptions_fixes.sql |

`db reset` applied … 162206 → **162210 → 162211**. `git grep` outside .superpowers/ finds the old stamps only in three SQL comments
inside 162211 ("20261015152456_subscriptions.sql is committed…", "As in 20261015152456_subscriptions.sql…"). I left them as they are
because they are committed migration content. No code or test names the old stamps.

## Newest bodies (brief step 2)

No rebuild migration was needed:
- 162210 creates only new objects: the `subscriptions` table and `invoices.subscription_id`, `subscription_from_provider`,
  `subscription_invoice_keep`, `subscription_cancel_begin`, `subscription_cancelled_here`, `private.subscription_sweep` and the
  `subscription-reminders` cron.
- 162211 re-creates only Task 37's own functions:
  - `subscription_from_provider`: dropped at 14 arguments and re-created at 17, so there is no overload; grants restated.
  - `subscription_invoice_keep`: same signature, grants restated.
- Neither file re-creates `payment_effects` or any function feat re-created (Task 91's results_* and payment_effects, Task 36's
  estimate functions, Merge 36's scoring check). send_gate, call_record and health_check are untouched. Task 37 only calls existing
  helpers (payment_reader_ids, has_client_access, require_client_admin, provider_args_ok, provider_request_begin and finish).
- Semantics checked against feat:
  - `subscription_invoice_keep` inserts `kind = 'invoice'`, so a kept renewal never mixes with Task 36's estimates.
  - A paid renewal counts in Task 91's results (kind 'invoice'), and as recovered money when a failed_payment run's subject is that
    invoice. That is intended.

## Packs (brief step 3)

Feat's current versions at the pick were appointment, b2b, consult, credit-repair, law-firm, membership and visit 7; job-estimate,
hvac, plumbing, roofing and funding 8; ai-agency 10. Feat changed no pack file after Merge 36. Lane 2's bump is exactly one past each
of these, so the picked versions stand and no further edit was needed:

| Pack | Version |
|---|---|
| appointment, b2b, consult, credit-repair, law-firm, membership, visit | 8 |
| job-estimate, hvac, plumbing, roofing, funding | 9 |
| ai-agency | 11 |

`seed:packs` on the fresh reset: "Seeded 13 new pack(s); 0 already up to date".

Pack-version e2e expectations:
- design.spec "HVAC pack v9" and the workflows.spec gallery count came with bbdb9368.
- settings.spec `/packs/hvac/8` → `/9` and `/packs/funding/8` → `/9`, in c5ca53b7.

No N-item changes pack content (N-2 is TypeScript start-page words), so no second bump.

## N-1 to N-4 (2592e3a9)

- **N-1** `src/lib/payments/subscriptions.ts`, the `begun === "done"` branch: Stripe's re-read copy is written into the mirror
  (`keepSubscription`) before `CANCEL_OUT_OF_DATE` is thrown. The member's refresh then gives a new `synced_at`, so the next click
  has a new key. New integration test: "a cancel answered on an out-of-date copy writes Stripe's copy first, so the next click is
  sent".
  - Seen failing without the fix: the mirror's `synced_at` did not move.
  - With the fix: the first click gives the refresh sentence with no call, and the second click is sent once (`cancel_at_period_end`
    true).
- **N-2** `src/lib/automation/goals.ts`: the subscription_reminder words are now ", tell the customer by text the day of their next
  payment, or by email when a text cannot go."
- **N-3** `tests/integration/payments-subscriptions.test.ts`, two resume-stability tests, each with a crash after the step's call
  (the step run back to 'started' and the run rewound, as engine.test's crashAfterSend does):
  1. **A charge step resumes as the charge.** Stripe has since turned to retrying (invoice open, next attempt set), so a fresh step
     would message instead. On resume there is no second `invoices/:id/pay` and no email, and the step ends done with
     `PROVIDER_RETRYING`.
  2. **A message step stays a message.** Stripe has since stopped retrying, so a fresh step would charge. On resume there is no pay
     call, the email is still sent once (at most once), and the step ends unknown with `INTERRUPTED`.
  - Mutation check: with `retryPayment` made to ignore the begun step, both tests fail. Restored afterwards.
  - Note: a *transient* failure of the charge does not resume as the charge. `engine_hold` frees the step (`release: true`), so the next
    pass routes again from Stripe's state. That pass ends in a message, or ALREADY_PAID if the call went through. It is still never a
    second charge.
- **N-4** `src/lib/payments/subscription-view.ts` `priceWords`:
  - "a month" is joined by a non-breaking space, so a narrow cell does not split it.
  - A varying price reads "Varies, monthly" (also daily, weekly or yearly), or "Varies, every 2 weeks" when the interval count is above 1.
  - New unit test, seen failing first.
  - e2e payments.spec's regex now matches `a\smonth`.

## Conflicts and resolutions (both sides kept)

- **supabase/tests/rls.test.sql** (10ef294b): the SELECT list keeps feat's `contact_scores`, `score_events` and `connect_invites`, and
  adds `subscriptions`.
- **supabase/tests/schema.test.sql** (10ef294b): the read-only list keeps feat's entries and adds `subscriptions`. The description
  string has feat's text with "coupon_redemptions, recurring_invoices and subscriptions".
- **tests/unit/automation/registry.test.ts** (10ef294b): the sorted list of triggers with help is now `contact.score_changed`,
  `review.received`, `subscription.charge_upcoming`, `subscription.created`. Task 37's comment is kept.
- **contacts/[contactId]/page.tsx** (e824a5ea): the Promise.all destructure is feat's list plus `subscriptions` at the end. The queries
  are feat's three scoring reads, then Task 37's subscriptions read.
- **tests/e2e/users.ts** (e824a5ea): feat's `seedMonthlyResults` and `setAlertClient` are kept, then Task 37's `seedSubscription`.
- Merged by git without conflict: actions/payments.ts, the stripe provider, the connect route, step.ts, executors.ts, describe.ts,
  step-picker.ts, needs.ts, workflows.spec, catalog/packs and database.types.ts.
- **Check:** for each of the 58 files lane 2 changed (5412db0d..af765a62), I compared the +/- lines of feat's 93ad4202..1e2c32a8 by md5.
  54 are identical. The 4 that differ are exactly the resolved ones (page.tsx, rls, schema, registry test), by the kept feat lines
  only. No conflict markers remain.

## gen:types

Run after the build: only line endings changed. `git diff` was empty, with and without --ignore-cr-at-eol. The file was restored and
nothing was committed.

## Gate (lane-1 stack 553xx, NODE_OPTIONS=--max-old-space-size=4096; unit and e2e never together)

All steps ran on 2592e3a9.

| Check | Result |
|---|---|
| `npx supabase db reset`, `seed:packs`, `demo:seed` | OK (13 new packs) |
| test:db | **122 files, 6007 tests, PASS** (5954 + subscriptions 37 + subscriptions_fixes 16) |
| unit (`vitest run`) | **226 files, 5245 tests, all passed**. An earlier full run had 1 load timeout in the untouched what-if.test.ts (35 s); 19/19 alone in 7 s, then the whole suite passed |
| integration (`test:int`) | **71 files, 650 tests, all passed** (payments-subscriptions 17/17) |
| typecheck | clean (exit 0) |
| lint | 0 errors; 2 warnings, both in untracked controller mocks (.superpowers/…/mock-src/98-batch1.mjs `fee`, partners.mjs `CSS`) |
| build | compiled, 34/34 pages |
| gen:types | no diff |
| full e2e (after demo:reset) | **381 passed** (33.7 min), 0 failed, 0 flaky |
| `npm run demo:reset` | done at the end |

## Release notes for staging

1. Push the migrations after 20261015162206, in order: **20261015162210_subscriptions**, then **20261015162211_subscriptions_fixes**.
   The Task 37 reports name the old stamps (152456, 165814); use the new names.
   - New cron job `subscription-reminders` (:17 each hour).
   - No new environment value.
2. Run `npm run seed:packs` (all 13 packs bumped: 8 / 9 / 11). The four new templates install switched off: subscription_reminder,
   failed_payment, payment_recovered, plan_change.
3. On the Stripe Connect webhook endpoint, add these five events: `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`. `invoice.payment_failed` and
   `invoice.paid` are already there.
4. The restricted key needs Subscriptions write, Customers read and Invoices write (pay) on connected accounts.
5. Decide Stripe's own Smart Retries setting for clients who switch on "Failed payment recovery" (Task 37 concern 2).
6. Any database that seeded a lane-2 Task 37 version needs a reset. Staging never did.

## Concerns

1. **Go-live Stripe sandbox checks stay open** (carried from the Task 37 reviews): `invoices.retrieve` (`next_payment_attempt`) and
   `invoices.pay` on a connected renewal, `expand` on DELETE, and the five Connect events.
2. **N-3 as built tests the crash path.** A transient failure of the charge frees the step (engine_hold `release`) and routes it again
   from Stripe's state. This is safe (never a second charge), but it is not "resumes as the charge". See the N-3 note above.
3. **Stale comments:** 162211's SQL comments name 20261015152456. They have no effect on how it runs.
4. what-if.test.ts still times out under full-suite load at times (known, untouched).
5. **Carried, still open:** a crash mid-cancel leaves CANCEL_IN_PROGRESS for that subscription and way; no setup fee in the mirror;
   Authorize.net gets the pay link again (no ARB mirror); the reminder says nothing of the amount, by design.

## Final message

Status: DONE

Commits on feat/automation-engine (from 93ad4202):
- 69e959cc, 4f9f5ce7, 045d4fb6, 1b0930a4, 377e4abd, 1e2c32a8: lane 2's 10ef294b … af765a62, in order.
- 9417eca8: re-stamp with `git mv`, content unchanged (152456 → 162210_subscriptions, 165814 → 162211_subscriptions_fixes).
- c5ca53b7: settings e2e hvac/funding v9.
- 2592e3a9: N-1 to N-4.

Merge notes:
- No newest-body rebuild was needed: Task 37 re-creates only its own functions, and none of feat's.
- Conflicts (rls, schema, registry test, contact page, e2e users.ts) were resolved keeping both sides. 54 of 58 files match lane 2's
  diff exactly; the other 4 differ only by the kept feat lines.
- Packs: lane 2's 8/9/11 are exactly one past feat's 7/8/10. All 13 seeded.

Tests:
- test:db 6007/122 PASS
- unit 5245/226 (one earlier run had the known what-if load timeout)
- integration 650/71
- typecheck clean; lint 0 errors (2 warnings in untracked mocks)
- build 34/34; gen:types no diff
- full e2e 381/381 passed
- demo:reset done

Concerns:
- The Stripe sandbox go-live checks stay open.
- N-3 tests the crash path: a transient charge failure frees the step and routes it again, safely.
- Old stamps remain in 162211's SQL comments.
- Staging pushes 162210 then 162211 after 162206, then seed:packs, then the five customer.subscription.* Connect events.

Not pushed.

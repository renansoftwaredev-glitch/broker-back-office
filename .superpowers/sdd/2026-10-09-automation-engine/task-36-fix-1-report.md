# Task 36 fix round 1 report (lane 2, feat/lane2e)

**Status: DONE.** Review items C-1, I-1, I-2, I-3 and M-1 to M-7 are fixed. Every gate step was run, and the final counts below are all
green.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e, started on 787ad97d.
- Files were staged by path only.
- Nothing was staged from `.superpowers/`, `.claude/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`,
  `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/` or `design/built/`.
- Nothing was pushed. No subagents were used, and no message went to another session.

Not touched:
- send_gate, call_record, health_check, payment_effects and payment_record;
- any committed migration (20261015113101 is unchanged).

## Commits
- e36986b8 fix(db): an estimate never holds a pay link; an acceptance on a deal already billed is held for review; the coupon's use follows the money and declined or expired estimates' uses stop counting; a status-only client's decline note keeps the reason on the estimate (Task 36 fix round 1: C-1, I-1, I-3, M-2, M-4)
- 372d43f9 fix(payments): a payment link for an estimate bills its invoice; an invoice held for review is not opened and the owners are told why; estimate prefix and days in the invoice settings; long reasons in any script, direction marks removed; the valid-until day named; Invoices and estimates (Task 36 fix round 1: C-1, I-1, I-2, I-3, M-1, M-3, M-5, M-6, M-7)

## Migration `20261015131633_estimates_fixes.sql` (new, via `npx supabase migration new`)
- **`invoices_estimate_shape`** is dropped and re-added. The estimate arm now also requires `provider_invoice_id is null and hosted_url is
  null` (C-1 backstop). The rest is as in 113101.
- **`public.coupon_redeem`** is re-created from its newest body (20261015062201_invoice_money.sql). The only change is in both counts: the
  uses counted are those whose invoice is `not in ('void', 'declined', 'expired')` (I-3). Grants are restated: revoked from public, anon
  and service_role, granted to authenticated. There is no overload.
- **`public.estimate_decide`** is re-created from 20261015113101 (its newest body). Grants are restated: service role only. Three
  changes:
  - **I-1:** `review` is true when the estimate's deal already has another non-void invoice or payment link (`estimate_id` is not this
    estimate's). `review` is returned with `accepted`.
  - **I-3:** on accept, the estimate's `coupon_redemptions` row moves to the made invoice.
  - **M-2:** for a status-only client, the decline note reads "Estimate EST-… declined. Their reason is on the estimate." Every other
    client keeps "Their reason: …". The reason itself stays on the invoices row, which RLS guards.

## App
- **C-1, `executors.ts` `createLink`:** for an `invoice_total` amount, an estimate subject resolves to the invoice it made (not void).
  With none, the step fails `NO_INVOICE` before any provider call. `loadInvoice` is unchanged, as the review asks.
- **I-1, `answer/route.ts`:** on `review`, the invoice is not opened. Owners and admins get the alert "Invoice INV-… from accepted
  estimate EST-… is a draft: this deal already has a payment request. Check it before sending." The customer's page says "{business}
  will send your invoice." A provider failure now gives the same kind of alert: "… from accepted estimate EST-… is a draft. Open it to
  send it."
- **I-2, invoice settings:**
  - `saveInvoiceSettings` and its form gain "Estimate number prefix" (same rule as the invoice prefix: upper-cased, `^[A-Z0-9-]{1,12}$`)
    and "Days an estimate is valid" (1–365), in an "Estimates" fieldset.
  - A prefix equal to the invoice prefix is refused in words before the write: "Use a prefix different from the invoice prefix."
  - The settings page reads and passes both values.
- **I-3, app counts:** `couponUses` (`payments.ts`) and the Settings → Coupons "Used N" count now leave out void, declined and expired
  uses, as `coupon_redeem` does.
- **M-1, answer route:**
  - The body cap is 8192 bytes.
  - Once the token's shape passes, an oversized body gets the 400 "Shorten the reason" page, never "Link not active".
  - The 500-character limit counts code points.
- **M-6, answer route:** `\p{Cf}` marks are removed from the reason, except U+200D, so an emoji with a joiner stays whole.
- **M-5, editor:** the valid-until hint names the day: "Left blank, it is valid until Nov 14, 2026. After that its link says it
  expired."
- **M-7, list:** the list's `aria-label` and the contact and deal page section titles read "Invoices and estimates" when any estimate is
  listed, else "Invoices".
- **M-3 and M-4:** new tests only (below).

## Tests (new, and seen failing first)
- **pgTAP `estimates.test.sql`, 55 → 68 tests.** Before the migration, these failed: both shape checks (C-1); both `review` checks (I-1);
  "the coupon's use moves to the invoice the estimate made" and "a declined estimate's use no longer counts toward the coupon's limit"
  (I-3); and the status-only decline note (M-2). The made-invoice money row check (M-4: discount, coupon_id/code/cents, taxes,
  tax_inclusive, total) needed one fixture fix of mine (`t`/`f`). "an answer after Withdraw: outcome void, no invoice" (M-4) passed
  straight away, so it covers behaviour that already worked.
- **Integration `payments-estimates.test.ts`, 7 → 11 tests.**
  - Failed first: "a payment link for an accepted estimate's total links the invoice it made, never the estimate" (C-1, including
    `NO_INVOICE` for a declined one); "an estimate accepted on a deal that already has a payment request leaves its invoice a draft for the
    owners to check" (I-1: draft, no `sent_at`, nothing at Stripe, no `invoice.sent`, the alert's words, page `invoice.open = false`);
    "a long reason in another script…" (M-1 and M-6: 501 CJK characters give 400; 480 accented characters plus U+202E plus 👩‍🔧 are kept
    without the mark).
  - Passed straight away, so they cover behaviour that already worked: "the Send an estimate step sends the contact's draft once, needs
    an estimate, and refuses a funding client's text" (M-3: one email, opened once, one `estimate.sent`, the link opens, `NO_ESTIMATE`,
    `ESTIMATE_BY_EMAIL` with the draft left as it was).
- **Unit `tests/unit/actions/payments.test.ts`:** the settings test failed first on the new fields. It now asserts the saved payload
  (`Q-`, 21), the equal-prefix refusal in words, and the field errors for a bad prefix and 0 days.
- **e2e `invoices.spec.ts`:** in the first test, the owner tries an equal estimate prefix and sees the words, then saves `q-` and 21, and
  the reload shows `Q-` and 21. Written with the code. "Number prefix" now matches exactly, because "Estimate number prefix" also
  contains it. `tests/integration/invoices-run.test.ts` passes the two new settings fields.

## Gate (lane-2 stack; unit and e2e never together)
- `npx supabase db reset` + `npm run seed:packs` (13) + `npm run demo:seed`: done.
- `npm run test:db`: **117 files, 5762 tests, PASS.**
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **66 files, 603 tests, PASS.**
- Unit (`npx vitest run`): **219 files, 5169 tests, PASS** on the final run.
  - The first full run after the reset had 1 timeout in `tests/unit/proposals/what-if.test.ts` (30 s).
  - That test takes 4.4 s alone and passed in the final full run. This task does not touch it.
- `npm run typecheck`: clean.
- `npm run lint`: 0 errors. The 1 warning is in the untracked `.superpowers/…/partners.mjs`, which is not this task's.
- `npm run build`: compiled, 33/33 pages.
- `npm run gen:types`: no diff (no signature changed).
- e2e:
  - **estimates + payments + invoices + funding-money + funding-hq: 31/31 passed.**
  - **workflows + design: 89/89 passed.**
  - Earlier runs had load timeouts and are discarded. During them, the main checkout was running its own full Playwright suite (CPU at
    100%), and failures appeared in specs this round does not change: funding-hq, invoices "the Invoices page", invoices "repeats". I
    waited for that suite to finish, then ran both sets once on an idle machine.
- `npm run demo:reset`: done, after the last e2e run.

## Screenshots (`LEDGER\design\built\36\`)
- `settings-estimates-1440.png` and `settings-estimates-390.png`: the Estimates fieldset with the equal-prefix refusal shown.
- `editor-estimate-valid-until-1440.png` and `editor-estimate-valid-until-390.png`: the hint naming the day.

The temporary spec is kept as `design\mock-src\shots-36-fix-1.spec.ts.txt` (not committed). The impeccable detector reported `[]` on the
round-1 UI files.

## Deviations
- **M-1:** an oversized body (or one with no Content-Length) gets the 400 "Shorten the reason" page once the token's shape passes. A
  malformed token still gets 404.
- **I-1:** the alert after a provider failure is reworded to name the estimate ("Invoice INV-… from accepted estimate EST-… is a draft.
  Open it to send it."), next to the review alert.

## Concerns
- **Migration order at the cherry-pick:** 20261015131633 must follow 20261015113101, and both go after feat's newest (the review names
  20261015125258 and the main checkout's uncommitted 20261015130447). Re-check that `coupon_redeem` and the six functions from 113101 have
  not changed on feat since.
- **Carries from the review, not done this round:**
  - copy or extend an estimate (Task 96);
  - `/e/*` in the go-live firewall rate limits;
  - before staging's migration, check `select count(*) from payment_settings where invoice_prefix = 'EST-'`;
  - a partial index for the expiry sweep when invoices grow;
  - `estimate.accepted` scoring at the merge.
- **What-if timeout:** the 30 s timeout in `what-if.test.ts` showed up only under machine load; it is not this task's.

## Final message
DONE.

Commits: e36986b8, 372d43f9 (on 787ad97d; cherry-pick with Task 36's five; new migration 20261015131633 after 20261015113101).

Tests (after db reset + seed:packs + demo:seed):
- pgTAP: 5762/117 pass.
- Unit: 5169/219 pass.
- Integration: 603/66 pass.
- Typecheck and lint clean (1 warning in an untracked .superpowers mock); build OK; gen:types no diff.
- e2e: estimates+payments+invoices+funding-money+funding-hq 31/31, workflows+design 89/89. Earlier runs were discarded: they hit load
  timeouts while the main checkout ran its own full e2e.
- demo:reset done.

Seen failing first:
- pgTAP: C-1, I-1, I-3, M-2.
- Integration: C-1, I-1, M-1/M-6.
- Unit: I-2.
- The M-3 and M-4 tests passed at once; they cover behaviour that already worked.

Concerns:
- Re-stamp 131633 after 113101 at the cherry-pick.
- The review's carries stay open (copy or extend an estimate, the firewall rule, the staging prefix check, the sweep index, scoring).

## Fix round 2 (task-36-re-review-1.md N-1)

**Status: DONE.** Commit 5412db0d on feat/lane2e (after 372d43f9). Not pushed. No migration.

**What changed:** a new guard in `createLink` (`src/lib/automation/executors.ts`). It runs after the estimate is resolved to its invoice, for any `invoice_total` invoice, and before any provider call.
- **An invoice paid in parts** (it has a `split_plan` or installments) is refused with `INVOICE_IN_PARTS`, a permanent failure.
  - Its words in `REASON_TEXT` (`describe.ts`): "this invoice is paid in parts; each part has its own Pay button".
  - This also closes the same gap Task 35 left on an "Invoice sent" workflow for a split invoice.
- **A draft made from an estimate** (an invoice with `estimate_id` that is still a draft) gives `INVOICE_NOT_SENT`, which is retryable.
  - It is raised as `ProviderError("INVOICE_NOT_SENT", null, false, null)`. I passed `reached = false` because nothing was sent; the review's sketch put `true` there. With `false`, the engine treats it as transient and retries on its ladder, never as an unknown outcome.
  - Words: "the invoice made from the estimate is not sent yet".
  - A draft held for review never opens by itself, so once the ladder runs out the step's on_fail gives the owner a task.

**Tests, both seen failing first** (`tests/integration/payments-estimates.test.ts`). Before the guard, both made a $3,000.00 link.
- "a payment link for an invoice paid in parts is refused before the provider is asked":
  - the estimate names a 30% deposit and 2 payments, and is accepted;
  - no link is made, the step fails `INVOICE_IN_PARTS`;
  - the made invoice holds no provider id and no pay link.
- "a payment link for an accepted estimate's invoice held as a draft waits and asks the provider for nothing":
  - the deal already has an invoice, so I-1 holds the made invoice as a draft;
  - no link is made, the run waits with `TRANSIENT`;
  - the draft holds no provider id and no pay link.

**Gate (lane-2 stack; unit and e2e never together):**
- Unit: **219 files, 5169 tests, PASS.**
- Integration: **66 files, 605 tests, PASS.**
- `npm run typecheck`: clean. `npm run lint`: 0 errors (the 1 warning is in the untracked `.superpowers` mock, not this task's).
- `npm run build`: compiled, 33/33 pages.
- e2e estimates + invoices: **10/10 passed.**
- `npm run demo:reset`: done.
- No migration, so no db reset was needed, and gen:types was not run (nothing in the schema changed).

**Final message:** DONE. Commit 5412db0d.
- Unit 5169/219, integration 605/66, e2e estimates + invoices 10/10: all pass.
- Typecheck and lint clean, build OK, demo:reset done.
- Both new N-1 tests were seen failing first.

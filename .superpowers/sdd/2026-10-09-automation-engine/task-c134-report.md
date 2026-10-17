# Task C134 report: every invoice and estimate send works from the claimed row (lane 2)

**Status: DONE_WITH_CONCERNS.** Every item in the brief is built, each scenario was seen failing first (or, for R-2, is pinned by its mutation), and every gate step passed on its first run. Pushed as `feat/lane2q` (77ab8308). The concerns are at the end, and none of them blocks this task.

Ledger note: this session hit an API usage limit after the code and tests were written, before anything was committed. It resumed on the same uncommitted work at 71731496, then committed, ran the mutations, ran the gate and pushed. Nothing was lost or redone.

- Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2q`, cut from `origin/feat/lane2p` at 71731496 (checked before any work). Lane-2 stack (563xx, app 3200).
- Before any work: `npx supabase db reset`, then `seed:packs` ("Seeded 13 new pack(s)") and `demo:seed`.
- Files were staged by path only. Nothing under `.superpowers/` or `.claude/`, and neither `supabase/config.toml` nor `tests/unit/scripts/demo-safety.test.ts`, was staged. The untracked `design/built/33/` folder was there before and was left alone.
- No migration and no SQL change. `step.ts`, `run.ts`, the send gate's rules and the conversations files were not touched.
- No subagents; no messages to other sessions.

## Commits

| Hash | Subject |
|---|---|
| 53da7ade | fix(payments): Mark as sent, an estimate's Send and the engine's repeating send claim the draft and send the claimed row; stray coupon uses freed at the point of no return (Task C134) |
| 77ab8308 | test(payments): the claim's let-go and point of no return are pinned on every path: Stripe stray uses, a refused Mark as sent, an estimate refused before its message, a claimed Stripe estimate's words (Task C134) |

## What changed

**One claim for every send.** `claimDraft` moved from `actions/payments.ts` to `src/lib/payments/send.ts` (server-only; a `"use server"` file may only export server actions). It is the same guarded update as before (still a draft, `provider_tried_at is null`; it sets `provider` and `provider_tried_at` and returns the row it took, merged over the read). It now takes the columns to return, and it returns three things:
- `invoice`: the claimed row (a draft tried before, by a send cut off, is used as read, as before);
- `release()`: lets the claim go (guarded on the claim's own time and no provider invoice), as before;
- `keep()`: new. It frees every `coupon_redemptions` row of the invoice whose coupon the claimed row does not carry. A failure is logged and stops nothing (see Ruling proposal 2).

`SEND_COLUMNS` and `SendableInvoice` gain `coupon_id`, so the engine path can use `keep()`.

| Path | Before | After | Test |
|---|---|---|---|
| Send (`sendInvoice`), R-3 | Stray uses freed right after the claim, before the refusals that let the claim go | Freed at the point of no return (`noReturn()`): before `makeInstallments`, before `hostInvoice`, and after the message may have gone, before `markSent` (Manual) | invoices-run "a refused send leaves another tab's just-recorded coupon use alone"; "two coupons saved on one draft at once…" now runs on Manual **and** Stripe |
| Mark as sent (`markInvoiceSent`) | No claim; the rule (`keepRepeat`) and the open worked from the first read | Claims the draft on Manual and works from the claimed row. Refusals before the split or the open (a link that cannot be made, a rule that cannot be kept) let the claim go. Stray uses are freed before the split, or before the open | invoices-run "Mark as sent claims the draft: a save between its read and its claim is what the rule keeps; one another send claimed is being sent" |
| Mark as sent, R-5 | A Manual draft claimed by a send read "Only a Manual invoice can be marked as sent. Send this one instead." | "This invoice is being sent, so it cannot be changed. Send it again to finish it." (`triedWords`). A split draft tried before still passes, because a Mark as sent cut off after the split sets `provider_tried_at` (`installments_make`), and this one finishes it. A claim between the read and the claim gets "This invoice changed meanwhile…" | the same test |
| `sendEstimate` | The message (amount, what it is for, valid-until day) came from the first read; no stray-use cleanup | A draft is claimed on its own provider; the message is the claimed row; refusals (before the message, or by the gate) and thrown errors let the claim go; once the message may have gone, stray uses are freed, then it is opened. "Send again" on an open estimate is not claimed (an open estimate is never saved) | payments-estimates "a save between an estimate send's read and its claim is what the email says; a refused send lets it go" |
| A claimed estimate's words | `triedWords` keyed on the provider only, so a claimed Stripe estimate read "Stripe may already have this invoice…" | "This estimate is being sent, so it cannot be changed. Send it again to finish it." for every estimate | the same test (the estimate is on a Stripe client) |
| Engine repeating send (`sendIssuedInvoice`) | Stripe: `hostInvoice` claimed and sent the claimed amount, but the email used the first read. Manual: no claim at all | Claims the draft (Manual and Stripe) on the default provider; this also moves a draft not yet tried onto it, so the separate move update is gone. Stripe: stray uses freed, then `hostInvoice` with the claimed row. Manual: stray uses freed after the message may have gone. A refused or held Manual send lets the claim go. A thrown error keeps the claim; the engine's next try reads it as tried and finishes it under the same keys | payments-schedules "the engine's repeating send works from the row it claimed: Stripe, the email and the row carry a save made meanwhile" |
| `hostInvoice` (accepted estimate's invoice, installments), R-2 | Its own claim (no status guard, provider not set) merged the claimed row | Uses `claimDraft` (adds the `status = 'draft'` guard; sets the provider the caller passes, which is already the row's), and the provider gets the claimed row | payments-estimates "the accepted estimate's invoice: a save between its read and the claim is what Stripe gets" |

Unit: `tests/unit/actions/payments.test.ts` (Mark as sent) now expects two invoice updates, the claim and then the open.

## TDD evidence (seen failing first)

- Mark as sent: failed with the rule's `description: "Lawn care"` and `total_cents: 8000` (the first read). The R-5 part sat behind it and is pinned by mutation P6.
- R-3: failed with `[]` (the other tab's use was deleted by the refused send).
- `sendEstimate`: failed; the email said "for Kitchen remodel, phase 1 and 1 more: $3,000.00, valid until Nov 16, 2026" (the first read). The words part sat behind it and is pinned by mutation P12.
- Engine repeating send: failed; the email said "for Lawn care: $80.00" while Stripe already had $95.00.
- R-2 (accepted estimate's invoice): green from the start, as the review expected (the merge was already there). It is pinned by mutation P1.

## Mutations

Each mutation was applied by a script and restored with `git checkout -- <file>` on the committed source. `git status` was clean (apart from the untracked `design/built/33/`) after every run.

| # | Mutation | Test | Result |
|---|---|---|---|
| P1 | `hostInvoice` sends its caller's read, not the claimed row (**R-2**) | payments-estimates, accepted estimate's invoice | **Caught.** The engine test passes under it, because the engine now claims first and passes the claimed row |
| P2 | engine send keeps its first read (`invoice = claim.invoice` removed) | payments-schedules, engine send | Caught |
| P3 | engine: a refused Manual send keeps the claim | the same | Caught |
| P4 | engine (Stripe): no stray-use cleanup | the same | Caught |
| P5 | Mark as sent marks its first read | invoices-run, Mark as sent | Caught |
| P6 | Mark as sent: the old "Only a Manual invoice…" words for a claimed draft (**R-5**) | the same | Caught |
| P7 | Mark as sent with no claim at all | the same | Caught |
| P8 | Mark as sent: no stray-use cleanup | the same | Caught |
| P9 | `sendEstimate` sends its first read | payments-estimates, estimate send | Caught |
| P10 | `sendEstimate`: no stray-use cleanup | the same | Caught |
| P11 | `sendEstimate`: a refusal before the message keeps the claim | the same | **Survived first** (the test refused only at the gate). Fixed in 77ab8308 (a refusal with no email sender); now caught |
| P12 | `triedWords` without the estimate branch | the same | **Survived first** (the estimate was on Manual). Fixed in 77ab8308 (the estimate is on a Stripe client); now caught |
| P13 | stray uses freed right after the claim (**R-3** undone) | invoices-run, R-3 test | Caught |
| P14 | `sendInvoice` (Stripe): no stray-use cleanup before `hostInvoice` | invoices-run, two coupons | **Survived first** (the test was Manual only). Fixed in 77ab8308 (Manual and Stripe); now caught |
| P15 | `sendInvoice` (Manual): no stray-use cleanup before `markSent` | the same | Caught |
| P16 | Mark as sent: a refusal before the open keeps the claim | invoices-run, Mark as sent (a link that cannot be made) | Caught (added in 77ab8308) |

## Exactly-once

- **One provider invoice per claim.** The provider is called only by `hostInvoice`, under the key `invoice:<client>:<id>` (unchanged). Values are figured from the first try (`provider_tried_at`).
- **A lost answer.** Stripe: "may have made this invoice, so it is kept as a draft" (unchanged). The draft stays claimed, so the next Send, or the engine's next try, reads it as tried, skips the claim and calls Stripe again under the same key. Manual: a send whose answer is unknown is marked sent (`SEND_UNKNOWN` / "not known whether"), never released, never sent twice by the engine (its request id is the invoice's).
- **No release after the point of no return** on any path: `letGo` turns false before `keep()`.
- Stripe idempotency keys are unchanged.

## Gate (lane-2 stack; each step once; unit and e2e never together)

| Step | Result |
|---|---|
| `npm run test:db` | **132 files, 6340 tests, PASS** |
| unit (`npx vitest run`) | **241 files, 5473 tests, all passed** |
| integration (`npm run test:int` config, `--reporter=verbose`, NODE_OPTIONS=--max-old-space-size=4096) | **71 files, 730 tests, all passed** (1028 s) |
| typecheck (`npm run typecheck`) | clean, exit 0 |
| lint | 0 errors; 2 warnings, both in untracked `.superpowers/…/design/mock-src` files (`fee`, `CSS`), as before |
| build | passed, exit 0 |
| gen:types | no diff (no SQL change) |
| e2e invoices + estimates + payments + signing specs (under `e2e.lock`) | `demo:reset` first, then invoices, estimates, payments, signing, signing-fields, signing-handoff, signing-signer, signing-signers and signing-write in one run: **46 passed** (7.0 min). The lock held "C134, lane 2" and the start time; no other lock was present before, and it was deleted after. The dev server logged 23 `ECONNRESET` "aborted" lines (requests cut off when a page navigated away); no test failed |
| `npm run demo:reset` | done after e2e |

## Ruling proposals

1. **Ruling proposal (EN287): one claim for every send.** Every path that sends an invoice or an estimate (Send, Mark as sent, an estimate's Send, the engine's repeating send, `hostInvoice`) claims the draft through `claimDraft` in `payments/send.ts` and works only from the row the claim returned. A refusal before the point of no return lets the claim go. At the point of no return (`keep()`), only the coupon the claimed row carries keeps a use.
2. **Ruling proposal (EN288): a stray use that cannot be freed is logged, not fatal.** At the point of no return a failed delete must not stop the send from being recorded. On Manual the message has already gone, and failing there would leave the draft unopened, so "Send again" would send a second message. A use left over counts its coupon once more than it was used, which is the safe direction: the coupon can be used once fewer, and no discount is given that the invoice does not carry. Before C134, the freeing failure released the claim and threw, which was only safe because it ran before any refusal (the R-3 problem).
3. **Ruling proposal (EN289): a claimed estimate is "being sent" whatever its provider.** An estimate never goes to a provider, so the provider words ("Stripe may already have this invoice…") never apply to it.

## Concerns

1. **A Send of a claimed draft cannot tell "in flight" from "cut off" (pre-existing; not changed).** A draft that is already tried is used as read by every path, so "Send it again to finish it" can recover it. As a result, a second Send (or the engine's next try) that reads the draft *after* another send claimed it does not wait. It sends its own message too, so the customer can get two emails. On Stripe it is still one provider invoice under one key, so no card is charged twice. R-1 covers only a claim that lands between the read and the claim. Closing this would need a lease on the claim (a time after which a claim counts as cut off). I suggest that as a carry, not part of C134.
2. **The engine's "Send an estimate" step (`step.ts`) still works from its read and does not claim.** `step.ts` was out of bounds for this task. It opens a draft estimate with its own guarded update, and it does not free stray uses. Carry it to the next engine change, where it can use `claimDraft`.
3. **`editInvoice` has no `installment_of` guard (pre-existing; found while tracing `hostInvoice`'s callers).** An installment is a draft with lines, so the "Change it in the invoice editor" check refuses it today, and the editor refuses it with `PART_OF_PLAN`. The guard is still missing, so it should be added the next time this file is touched. This was not changed here.
4. **The engine keeps its claim when it throws (by design; say if you want it changed).** A failure that throws (a link that cannot be made, a database error) keeps the Manual claim, and the engine's next try finishes it. If every try fails, the owners are told, and the draft can then be sent, but not changed, until it is sent or removed. This matches the accepted re-review concern 3 for a Manual send that was cut off.
5. **Behaviour change in `keep()` (Ruling proposal 2).** Before, a failure to free a stray use let the claim go and refused the send. Now the failure is logged and the send goes on. This is the reason the review asked to move the freeing to the point of no return.
6. **Line endings.** The edited files were written with LF in the working copy (git stores LF; autocrlf converts on checkout). Content diffs only; no effect on the commits.

---

## Fix round 1 (task-c134-review.md: M-1, M-2, M-3, M-4 as Ruling EN290, N-1, N-2; M-5 and N-3 carried to C147 and C144)

**Status: DONE_WITH_CONCERNS.** Every finding is fixed and tested, and each new test kills its mutation. The gate had three failures, all from machine load and none in code C134 changes; each is explained below with diagnostics. Pushed: `feat/lane2q` 77ab8308..d743013c.

Everything was done on `feat/lane2q` in lane 2 (563xx, app 3200). Files were staged by path only, and nothing under `.superpowers/` or `.claude/` was staged; nor were `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`. There is no SQL change. `step.ts`, `run.ts`, the send gate and the conversations files were not touched.

| Hash | Subject |
|---|---|
| f68a9bac | fix(payments): a claim is let go only before the stray coupon uses are freed, Mark as sent passes its point of no return once open, and a tried draft is used only under the claim it was read with (Task C134 fix round 1) |
| d743013c | test(payments): the engine tests' coupon-use helper is recordUse, not a hook-like name (lint, Task C134 fix round 1) |

### What changed

| Finding | Before | After | Test |
|---|---|---|---|
| **M-2** (reproduced first) | On Stripe, Send and the engine freed the stray uses (`keep()`) before `hostInvoice`. `hostInvoice`'s own let-go then ran after the freeing: on CONNECTION_MISSING it resets `provider_tried_at`, because nothing reached the provider. Another tab's coupon update then matched, and the coupon went on with no use, so it could pass its limit | `letGo` turns false before `hostInvoice`, and `keep()` runs only once `hostInvoice` returned (Send: payments.ts; engine: send.ts). If `hostInvoice` throws, the strays stay, which is the safe direction, and the next send's `keep()` frees them | invoices-run "a Stripe send that finds no connection lets the draft go with another tab's coupon use kept, so the coupon keeps its limit". The provider call is refused with the real `ProviderError("CONNECTION_MISSING")`, then tab A's guarded coupon update goes through. The test expects ONCE5 to keep its one use, and another customer is refused ONCE5. Before the fix: **the use was gone** (`expected [] to deeply equal [{ invoice_id }]`). payments-schedules "the engine's Stripe send that finds no connection lets the draft go with another tab's coupon use kept": the same scenario through the tick, and before the fix the same failure |
| **M-3** | Mark as sent (not split) passed its point of no return before the open. A failed open left a claimed Manual draft with no message sent, and only Send (an email) or Remove could clear it | Not split: `noReturn()` (the let-go turned off, the strays freed) only once the open update succeeded. A failed open lets the claim go. A split one still passes it before `makeInstallments` | unit `payments.test.ts` "Mark as sent lets its claim go when the open fails, and frees stray coupon uses only once it is open". With the open failing, it expects the claim, the open and the release (`provider_tried_at: null`), and no stray delete. On success, the order is: claimed, opened, then strays freed. Before the fix it failed (no release) |
| **M-4** (Ruling EN290) | A tried draft was used as read. If another send's claim was let go and a save landed in between, Stripe billed the old amount | `claimDraft` reads a tried draft again under `status = 'draft'` and `provider_tried_at = <the read's>`. No row means "changed meanwhile". This covers every path, `hostInvoice` too | invoices-run "a send that read the draft under another send's claim stops when that claim was let go and the draft saved meanwhile". It expects "This invoice changed meanwhile…", nothing at Stripe, and the row draft at the saved $999.00. Before the fix: `ok: true`, and Stripe billed $1,250.00 |
| **N-1** | `CHANGED_MEANWHILE` was defined in payments.ts and in send.ts. An estimate's claim race answered "This invoice changed meanwhile…" | One `changedWords(kind)` and `CHANGED_MEANWHILE` in `payments/send.ts`, imported by payments.ts. The claim words follow the row's kind, and Extend uses `changedWords("estimate")` | payments-estimates: another send claims a draft estimate between the send's read and its claim, and the answer is "This estimate changed meanwhile. Reload the page and try again." Before the fix it said "invoice" |
| **M-1** | The R-3 order was pinned only on Send. The reviewer's V2, V3, V4 and V6 survived | Tests only. Each existing refusal case now adds another tab's just-recorded use and expects it kept with the claim let go: estimate (refused by the gate), Mark as sent (link cannot be made) and the engine's Manual send (no email). New: a split Mark as sent refused after the split keeps its claim and its 3 payments, and the next Mark as sent finishes it with the same payments | payments-estimates, invoices-run, payments-schedules (the engine test now uses two small helpers, `nextRepeat` and `recordUse`) |
| **N-2** | The R-3 test stopped at "the use survives" | Tab A's save finishes. KEEP5 goes on through the use it holds ($295.00, `couponDropped: false`), its only use is on that draft, and another customer is refused KEEP5 at its limit of one | invoices-run R-3 test |

### Mutations (fix round 1)

Each mutation was applied by a script on the committed f68a9bac and restored with `git checkout -- <file>`. `git status` was clean after each one. Every result below is an assertion failure, checked from the captured output.

| # | Mutation | Test | Result |
|---|---|---|---|
| W1 (= V2) | `sendEstimate` frees stray uses right after its claim | payments-estimates, estimate send | Caught: `expected [] to deeply equal [{ coupon_id }]` |
| W2 (= V3) | Mark as sent frees stray uses right after its claim | invoices-run, Mark as sent | Caught: the same |
| W3 (= V4) | the engine frees stray uses right after its claim (Manual) | payments-schedules, engine send | Caught: the same |
| W4 (= V6) | Mark as sent's `noReturn` without `letGo = false` | invoices-run, Mark as sent | Caught: the split draft is not still claimed |
| W5 | M-2 undone on Send (`keep()` before `hostInvoice`) | invoices-run, no connection | Caught: the coupon's use is gone |
| W6 | M-2 undone on the engine | payments-schedules, no connection | Caught: the same |
| W7 | Mark as sent never frees strays after the open | unit, Mark as sent open fails | Caught: the order assertion |
| W7b | M-3 undone exactly (`noReturn()` back before the open) | the same | Caught: no release after the failed open |
| W8 | M-4 undone (a tried draft used as read) | invoices-run, claim let go meanwhile | Caught: `ok: true` (Stripe billed) |
| W9 | N-1 undone (the claim's words always "invoice") | payments-estimates, estimate send | Caught: the words |

### Gate (lane-2 stack; each step once; unit and e2e never together)

| Step | Result |
|---|---|
| `npm run test:db` | **132 files, 6340 tests, PASS** |
| unit (`npx vitest run`) | **241 files, 5474 tests, all passed** |
| integration (verbose to a file) | **71 files, 733 tests: 731 passed, 2 failed (2126 s).** Both failures are explained below; neither is in code C134 touches |
| typecheck | clean, exit 0 |
| lint | First run: **1 error, in this round's test**. The helper `useRecorded` in payments-schedules read as a React hook (`react-hooks/rules-of-hooks`). Renamed to `recordUse` (d743013c); lint then gave 0 errors and the 2 old warnings in untracked `.superpowers` mock files. typecheck was clean, and payments-schedules passed 13/13 after the rename |
| build | passed, exit 0 |
| gen:types | no diff |
| e2e invoices, estimates, payments and the six signing specs (under `e2e.lock`) | **1 failed, 6 did not run, 39 passed** (10.0 min). It failed on load, not C134; see finding 3 below |
| `npm run demo:reset` | before e2e, and after the e2e and diagnostic runs (the lock was released first) |

**The two integration failures (findings, not reruns of the gate):**
1. `connectors-ghl-sms` "the poll reads every page up to its bound and goes on from where it stopped": it stored 200 of 1,000 texts. The GHL poll stops at the tick's wall-clock deadline (`automation/polls.ts:16`), so the number of pages it reads in one tick depends on the machine's speed.
   - The machine was at 100% CPU from apps outside this task: TextInputHost about 70%, Defender, the WSL VM, Roblox Studio and Blender. The suite took 2126 s, against 1028 s on this branch's first gate, where the test passed.
   - Diagnostics, run outside the gate:
     - the file alone stored 500;
     - with `send.ts` and `payments.ts` set back to the base 71731496 (then restored), the test still failed, storing 600.
   - So the failure follows the load, not C134. `private.invoice_send_queue` was empty, so no repeating invoice left by the payment tests was taking the tick's time.
2. `connectors-stripe-platform` "an event that fails the same way on every retry answers 200…": it timed out at 30 s. This is a webhook-health test that polls the database through `psql` in docker; C134 does not touch its code. Its file passed 12/12 when run alone right after. The same kind of webhook-health timeout hit `payments-authorizenet` in a pre-gate diagnostic run of this round under the same load; that test uses only `createLink` and the hook route.

`git diff 71731496` touches none of the code or tests of either failing file.

3. **e2e `invoices.spec.ts` test 1** ("an owner gives the contact an address, then makes, changes and sends an invoice…") went over its 30 s whole-test budget. That budget is the Playwright default; this test sets no timeout. It ran out on its last step, the `page.reload` poll for "Invoice N opened" on the timeline. Because the suite is serial, its 6 later tests did not run.
   - Every step before it passed: the edit, Send (C134's path), the email ("Boiler service: $480.00"), and the customer's page with axe.
   - Diagnostics, run outside the gate and under the same lock:
     - the spec alone failed the same way;
     - with the base payments code (71731496, then restored), test 1 failed even earlier, at line 133 ("saved as a draft" focus);
     - on the C134 head with `--timeout=60000` (a command-line flag, no code change), **invoices.spec passed 8/8 in 3.3 min**. That run includes Mark as sent on a copy, the coupon, the split and the repeat.
   - The estimates, payments and six signing specs passed in the gate run (39).

I pushed on this evidence and flag it as concern 1.

### Concerns (fix round 1)

1. **The gate was not fully green because of machine load.**
   - Integration: 731/733.
   - e2e: invoices.spec test 1 went over its 30 s budget, and its 6 serial followers did not run.
   - Each failure is shown above to come from load, not from C134: the diff does not touch its code, the base payments code fails the same way, and invoices.spec passes 8/8 with 60 s.
   - `feat/lane2q` was pushed on that evidence. For clean counts, rerun integration and invoices.spec when the machine is not loaded by other apps; TextInputHost alone used about 70% CPU.
   - invoices.spec test 1 does a great deal within the 30 s default (settings, an address, the editor, a change, Send, the customer's page with axe). A `test.setTimeout(60_000)`, as the repeat test already has, would keep it steady under load. I did not add one, because that is outside C134.
2. **Lint failed once in this round** because of my helper's name. It is fixed in d743013c.
3. **Carried as ruled:** M-5 to C147; N-3, the C144 time limit, and the process-stop part of M-3 to C144.

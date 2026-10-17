# Task C134 review: every invoice and estimate send works from the claimed row (lane 2)

Reviewed: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2q, commits 53da7ade and 77ab8308 on base 71731496.
Inputs: task-c134-brief.md, task-c134-report.md, task-c134-package.diff, task-92-5-review.md (R-2, R-3, R-5, concerns 1 and 3), task-92-5-report.md, progress.md (EN287–EN289, C144–C147).

## Verdicts

- **Spec: met.** All five items of the brief are built, and the R-2 and R-3 tests exist and are real.
- **Quality: Needs fixes (Minor only).** Critical 0, Important 0, Minor 5, Nit 3.
  - Fix now: M-1 (tests only), M-2 (a two-line reorder), M-3 (a small reorder).
  - Carry: M-4 goes with C144, and M-5 goes with C147. The nits go to C142.

## Spec, item by item

| Item | Verdict | Evidence |
|---|---|---|
| 1. Mark as sent | Met | It claims through `claimDraft` on Manual (payments.ts:1032) and marks the claimed row. Its repeat rule is kept from the claimed row; the test shows "Lawn care and edging" at 9500. A Manual draft claimed by a send gets `triedWords`, "This invoice is being sent…" (payments.ts:1030; R-5). A claim made between its read and its claim gets "changed meanwhile". |
| 2. `sendEstimate` | Met | A draft is claimed (payments.ts:1115). The message is built from the claimed row (amount, lines, valid-until day). Refusals and thrown errors let the claim go until the message may have gone. |
| 3. Engine send and accepted estimate | Met | `hostInvoice` now claims through `claimDraft` and sends the merged claimed row (send.ts:117). The R-2 test is real: mutation V1 makes it fail with Stripe at 300000 "Kitchen remodel" instead of 310000. The engine claims first (send.ts:229), so its test does not depend on `hostInvoice`'s merge. |
| 4. R-3 | Met as briefed | Stray uses are freed at `noReturn()`/`keep()`: before `makeInstallments`, before `hostInvoice`, and after the message for Manual. The R-3 test fails with the freeing moved back to the claim (P13). See M-1 and M-2 for what is still open. |
| 5. Exactly once | Met | Every provider call goes through `hostInvoice` under `invoice:<client>:<id>` (suffixes unchanged). The engine's request id is unchanged. A lost Stripe answer keeps the claim (mutation V5 is caught). |

Global constraints:
- No SQL change.
- `step.ts`, `run.ts`, the send gate's rules and the conversations files are untouched.
- Money stays in integer cents.

## The six focus points

### 1. Exactly once on every path

| Path | One provider invoice per claim | A lost answer | Keys | Let-go only before the point of no return |
|---|---|---|---|---|
| Send, Stripe | Yes: `hostInvoice` only | "may have made… kept as a draft". The claim is kept and the next Send uses the same key (V5 caught) | Unchanged | Yes, except `hostInvoice`'s own CONNECTION_MISSING let-go, which runs after `keep()` (M-2) |
| Send, Manual | No provider call | SEND_UNKNOWN: the draft is opened, never let go | The member's request id | Yes, except when the message went but recording it failed (M-5, pre-existing) |
| Mark as sent | No provider call | None to lose | None | Yes, but its point of no return comes before the open, the only step that cannot be undone (M-3) |
| Estimate Send | No provider call | SEND_UNKNOWN: the estimate is opened | The member's request id | Yes (the M-5 case also applies; before C134 there was no claim at all) |
| Engine, Stripe | Yes: same key | A throw goes up, the claim is kept, and the next try uses the same key | Unchanged | M-2, as on Send |
| Engine, Manual | No provider call | SEND_UNKNOWN: the invoice is opened. A throw keeps the claim (C147) and the retry uses the same request id | `requestId(invoice)` | Yes. A held or refused send lets the claim go (P3) |
| Accepted estimate's invoice | Yes: `hostInvoice` per invoice or part | A throw leaves the invoice tried as a draft, the owners are told, and Send finishes it under the same key | Unchanged | The caller frees nothing |
| `hostInvoice` | The claim now adds `status = 'draft'`, so a draft voided meanwhile is no longer made at Stripe (an improvement) | Unchanged | Unchanged | Not applicable |

**Concern 1 is pre-existing and safe to carry as C144.**
- Since 92-5, a draft that is already tried is used as read so that "Send it again to finish it" works. A second Send that reads the draft after another send's claim therefore goes ahead.
- Before C134, the engine's Manual send had no claim at all, so an engine send and a member's Send at the same moment already sent two emails. C134 narrows this: a Send that read the draft before the engine's claim now gets "changed meanwhile".
- The money is safe:
  - On Stripe, the second call carries the same row and the same `provider_tried_at`, so the values are the same under the same key, and Stripe answers with the one invoice.
  - Authorize.net bills the row's balance on our own page when the customer pays (`pay/[token]/route.ts:97`).
- The cost is a second email with the same link and amount.
- C144's time limit should also cover M-4 and N-3.

### 2. The amount

- **Authorize.net** bills the row at payment time: `payLink` carries no amount, and the pay route charges `total_cents - amount_paid_cents`. An open row is never saved, so the amount is always the claimed row's.
- **Stripe** gets `hostInvoice`'s row. On every path that row is now the claimed one: the caller's claimed row, or `hostInvoice`'s own claim merged over the read.
  - The one exception is M-4: a tried draft used as read whose claim was let go and remade meanwhile.
- **R-2's test is real.** V1 makes it fail for the right reason (Stripe got 300000, "Kitchen remodel"). The engine test passes under V1, as the report says.

### 3. EN288: correct

At the point of no return, logging the failure and going on is right:
- On Manual the message has gone. Refusing there would leave the draft unopened, and "Send again" would send a second message.
- A leftover use can only count a coupon once more than it was used. `keep()` deletes only `coupon_id <> claimed.coupon_id`, so it never touches the use of the coupon that goes out.
- Between the claim and any let-go, no save can put a coupon on: the coupon update in `saveInvoiceDraft` needs `provider_tried_at is null` (payments.ts:586). A save that loses this race frees its own use (payments.ts:590-597).

The order on each path:
- Send and the engine on Manual: claim → message → `keep` → open.
- Send on Stripe: claim → `keep` → Stripe.
- Mark as sent: claim → (`keep` → split) → link → `keep` → open.
- Estimate Send: claim → message → `keep` → open.

None of these lets go after `keep`, except `hostInvoice`'s own CONNECTION_MISSING reset (M-2). That reset is the only way a coupon can go over its limit (the R-3 direction).

### 4. The R-3 scenario

The test reproduces it:
1. Another tab's just-recorded KEEP5 use is put on the draft, which does not carry KEEP5.
2. A Send is refused after its claim (no email address).
3. The claim is let go, and the use survives.

With the freeing moved back to the claim (P13), the test fails. It stops at "the use survives", which is enough for the bug (see N-2). The same order is not pinned on the other three paths (M-1).

### 5. Words

The new or changed strings are:
- "This estimate is being sent, so it cannot be changed. Send it again to finish it." (EN289)
- "This invoice is being sent, so it cannot be changed. Send it again to finish it." (R-5)
- "This invoice changed meanwhile. Reload the page and try again."
- The invoice and estimate "link could not be made" strings.

All of them are plain and name no AI or tool. `claimProblems` returns `[]` for each. See N-1 for one wording mismatch.

### 6. Regressions: none found

The baseline, Authorize.net, unit and pgTAP checks below all pass. The tested areas are:
- the editor's Send (Manual and Stripe);
- split plans and installments (Stripe split through `makeInstallments` → `hostInvoice` per part: parts are drafts carrying the parent's provider, so the new status guard holds);
- repeat plans (`keepRepeat` from the claimed row);
- coupons (two coupons, R-4, I-1 and I-2 races);
- late fees (invoice-money, payments-schedules);
- Authorize.net.

The unit test for Mark as sent now expects the claim and then the open.

## Findings

### Critical
None.

### Important
None.

### Minor

**M-1. R-3's order and Mark as sent's "no let-go after the split" are pinned only on Send.** The mutations show the gaps:
- Freeing the stray uses right after the claim survives:
  - on `sendEstimate` (V2, payments-estimates 19/19);
  - on Mark as sent (V3, invoices-run, invoice-money and payments-schedules 42/42);
  - on the engine's Manual send (V4, payments-schedules 12/12).
- Mark as sent letting its claim go after the split (V6: `letGo = false` removed from its `noReturn`) survives 28/28.

If V6 regressed, a Mark as sent that fails after `makeInstallments` would make the split draft editable again with its installments already made. A save could then change the parent's total so that it no longer matches its payments.

Fix (tests only):
- In each of the three existing refusal cases, add another tab's just-recorded stray use, and expect it kept with the claim let go.
- Add a Mark as sent case on a split draft that fails after the split (for example, the link secret blanked), and expect `provider_tried_at` still set and the same installments on the next Mark as sent.

**M-2. `hostInvoice`'s own let-go runs after the caller's `keep()`, so the R-3 direction is still open on Stripe.**

Where:
- payments.ts:862-863 (Send) and send.ts:232-236 (engine) call `keep()` and then `hostInvoice`.
- When the provider call throws CONNECTION_MISSING (the Stripe or Authorize.net connection removed between `defaultProvider`/`forClient` and the call), `hostInvoice` resets `provider_tried_at` (send.ts:134), and the draft can be saved again.

Scenario:
1. Tab A's `coupon_redeem` records coupon Y's use.
2. Send B claims the draft (without Y), and `keep()` deletes Y's use.
3. B's provider call finds no connection, and `hostInvoice` lets the draft go.
4. A's coupon update now matches (`provider_tried_at is null`), so Y goes on with no use. Y can then be used once more than its limit.

This was traced from the code, not reproduced. It needs a disconnect, a coupon save and a send within the same few milliseconds. 92-5 had the same gap, with a wider window.

Fix: on the Stripe branch, set `letGo = false` before `hostInvoice` and call `keep()` after it returns (do the same on the engine path). Stray uses do not change what Stripe bills. If `hostInvoice` throws, the strays stay, which is the safe direction, and the next send's `keep()` frees them.

**M-3. Mark as sent (not split) passes its point of no return too early.**

Where: payments.ts:1052 calls `noReturn()` before the open update. For a draft that is not split, nothing has reached anyone until that update succeeds.

What goes wrong:
- If the open update fails (a database error), the claim is kept, and the draft stays a claimed Manual draft. The same happens if the process stops anywhere after the claim.
- The next Mark as sent reads "This invoice is being sent… Send it again to finish it." Send then emails the customer, which the member chose not to do.
- If the contact has no email address, Send is refused as well (its release is a no-op for a tried draft), so the draft can only be removed.
- Before C134, Mark as sent had no claim, so this state is new.

Fix: for a draft that is not split, keep `letGo` true until the open update succeeds, then call `keep()`. No save can land after the open. The process-stop case goes with C144's time limit.

**M-4. A tried draft is used as read without checking that its claim is still the one read.** This is pre-existing (92-5) and affects every path.

Where: `claimDraft` (send.ts:80) returns the read unchanged when `read.provider_tried_at` is set.

Scenario:
1. Send X reads the draft while send Y holds a claim (T1).
2. Y is refused and lets go.
3. A save lands.
4. X goes on with its stale read: `hostInvoice`'s claim is skipped (the read is tried), so Stripe gets the old amount and triedAt T1. X then writes `provider_invoice_id`, and the invoice opens with the new amount on the row.

The windows are milliseconds: Y's claim-to-refusal, then the save. Two sends and a save must interleave.

Fix: when the read is tried, re-read under `.eq("status", "draft").eq("provider_tried_at", read.provider_tried_at)` and use that row, or answer "changed meanwhile". That is about three lines. Carry with C144 (the same mechanism as its time limit), or fold it into the fix round.

**M-5. A member's send lets its claim go when the message went but recording it failed.** This is pre-existing on Send (92-5) and now also applies to the estimate's Send.

Where:
- `sendOneOff` throws `DbError("record the message")` when `message_finish` fails after the provider accepted (one-off.ts:235).
- `oneOffAction` turns that into an ordinary failure (one-off.ts:268).
- `sendInvoice` (payments.ts:885) and `sendEstimate` (payments.ts:1143) then call `release()`.

What goes wrong: the draft can be changed, and a later Send with a new request id sends a second message with a different amount. The Manual and estimate pages bill the row, so no one is charged a wrong amount; the customer holds two messages.

The engine's send is not affected: it lets the error go up and keeps the claim.

Fix: treat a database failure from the send as "may have gone" (keep the claim, as the engine does), or have `oneOffAction` say which kind of failure it was. Carry with C147.

### Nits

**N-1. Wording.**
- A claim race on `sendEstimate` answers "This invoice changed meanwhile…" (send.ts:58), while Extend says "This estimate changed meanwhile…".
- `CHANGED_MEANWHILE` now exists twice (payments.ts:33, send.ts:58).

Fix: export one constant, and word it by kind, as EN289 does for the "being sent" words. → C142.

**N-2. The R-3 test stops at "the use survives".** Finishing tab A's save would show the end state the ruling protects: KEEP5 goes on through `heldCoupons`, and a second contact is refused KEEP5 at its limit of 1. Optional.

**N-3. Pre-existing (Task 26): Stripe keeps an idempotency key for at least 24 hours.** "Send it again to finish it" more than a day after a lost write (Stripe made the invoice, our write failed) makes a second Stripe invoice. It is finalized but never emailed (`auto_advance` false), and the member holds only one page, so no one is charged twice. A related case: the engine does not refuse a tried draft whose default provider changed between tries, as Send does ("This draft was started on…"). Note both for C144.

## Rulings and carries

- **EN287 (one claim): agree.** All five paths go through `claimDraft` in send.ts.
- **EN288 (logged, the send goes on): agree.** The reasons are in focus point 3. M-2 is the one let-go that comes after `keep()`.
- **EN289 (a claimed estimate is "being sent"): agree.**
- **C144 (time limit on a claim): agree.** Add M-4, the process-stop part of M-3, and N-3.
- **C145 (`step.ts` estimate step): agree.** It is lane 1's file.
- **C146 (`editInvoice` installment guard): agree.** Installments carry lines (`installments_make`, 20261015160232:161-166), so the lines check refuses them today.
- **C147 (engine keeps a claim it threw on): agree,** as in 92-5's re-review ruling 3. Add M-5.

## Checks run (lane-2 stack, 563xx)

- Integration baseline: invoices-run, payments-estimates, payments-schedules and invoice-money, **61/61** (194.7 s). payments-authorizenet, **27/27**.
- Unit: `tests/unit/actions/payments.test.ts` and `tests/unit/payments/*`, 8 files, **76/76**.
- pgTAP, run through `psql` in `supabase_db_AI_CRM_Platform_Lane2`, **258/258**:
  - estimates 69/69
  - invoice_carries 7/7
  - invoice_money 50/50
  - invoice_money_fixes 10/10
  - invoices_run 51/51
  - invoices_run_fixes 14/14
  - payment_schedules 57/57
- typecheck: clean.
- `claimProblems` on the five strings: all `[]`. This ran from a temporary unit file, which was removed afterwards.
- Not run: Playwright (lane 1 may hold the lock), lint, build. No commit, no push, no `git add`. The worktree was left as found: only the earlier untracked `design/built/33/`.

## Mutations

Each mutation was applied by a script and restored with `git checkout -- <file>`. `git status` was clean after each one.

| # | Mutation | Tests | Result |
|---|---|---|---|
| V1 | send.ts:117, `hostInvoice` sends its caller's read (keeps only the claim's time) (R-2, P1) | payments-estimates and payments-schedules, `-t` the accepted-invoice and engine tests | **Caught** by R-2's test (Stripe 300000 "Kitchen remodel"). The engine test passes, as the report says |
| V2 | payments.ts, `sendEstimate` frees stray uses right after its claim | payments-estimates (19) | **Survived** → M-1 |
| V3 | payments.ts, Mark as sent frees stray uses right after its claim | invoices-run, invoice-money, payments-schedules (42) | **Survived** → M-1 |
| V4 | send.ts, the engine frees stray uses right after its claim (Manual) | payments-schedules (12) | **Survived** → M-1 |
| V5 | payments.ts:841, Send's `noReturn` without `letGo = false` (a lost Stripe answer lets the claim go) | invoices-run, payments-schedules (28) | **Caught** ("an invoice whose finalize answer is lost…") |
| V6 | payments.ts:1037, Mark as sent's `noReturn` without `letGo = false` | invoices-run, payments-schedules (28) | **Survived** → M-1 |

---

# Re-review 1 (fix round 1)

Scope: commits f68a9bac and d743013c on base 77ab8308 (lane 2, feat/lane2q; origin matches d743013c). Inputs: task-c134-fix-1-package.diff, the "Fix round 1" section of task-c134-report.md, and Rulings EN290 and EN291.

## Verdict

**Approved.** Critical 0, Important 0, Minor 0, Nit 1.

Every finding ruled "fix" is resolved and pinned:
- M-1, M-2, M-3, M-4 (EN290), N-1 and N-2.
- My four surviving mutations from the first review (V2, V3, V4, V6) now fail.
- Each fix's own undo also fails (W5, W6, W7b, W8).

## 1. M-2: the R-3 direction is closed on Stripe

I re-traced the scenario on the new code:
- **Send:** `letGo = false` comes before `hostInvoice`, and `claim.keep()` runs only after it returns (payments.ts:861-865).
  - When the provider call throws CONNECTION_MISSING, `hostInvoice` lets the draft go (send.ts:134), and `keep()` never runs, so tab A's recorded use stays.
  - Tab A's guarded coupon update then lands with the use it needs.
  - The catch's `release()` does nothing, because `letGo` is already false.
- **Engine:** the claim is set aside (`hosted`), `claim = null`, then `hostInvoice`, then `hosted.keep()` (send.ts:234-239).
- **Split on Stripe:** `noReturn()` still runs before `makeInstallments`. A part's CONNECTION_MISSING lets go only that part. The parent stays claimed (`installments_make` keeps its time through `coalesce`), so no coupon update can land on it.
- **Accepted estimate's invoice:** its caller frees nothing, so a let-go there loses no use.

`keep()` is now never followed by a let-go on any path. The only other let-go after a claim is `release()`, which every path guards with `letGo`.

The two new tests reproduce the scenario:
- On Send, the provider call is refused with the real `ProviderError("CONNECTION_MISSING")` (the words come from `hostInvoice`'s own branch, so the spy took effect).
- On the engine, the same refusal goes through the tick.
- In both, tab A's guarded update goes through, and the one use must remain. On Send, another customer is also refused ONCE5.

On the old order, both tests fail: W5 (Send) and W6 (engine) give `expected [] to deeply equal [{ invoice_id }]`.

## 2. M-3: a failed open no longer leaves a claimed draft with no message

For a draft that is not split, `noReturn()` now runs after the open update has returned a row (payments.ts:1063).

A failed open is let go:
- A database error, or no row changed, leaves `letGo` true, so the catch calls `release()`.
- `keepRepeat`, the link and the open all come before the point of no return, so each of their failures is let go too.
- If the open committed but its answer was lost, `release()` clears `provider_tried_at` on what is now an open invoice. Only drafts are checked for it, so this is harmless. The stray uses then stay, which is the safe direction.

A split draft still passes its point of no return before `makeInstallments`, so its payments are never left under an editable draft. The new case shows this: it is refused after the split, keeps its claim and its 3 payments, and the next Mark as sent finishes it with the same payments.

What can still leave the draft claimed:
- `release()` itself failing (it is logged), which needs two failures in a row;
- the process stopping between the claim and the open.

Both belong to C144's time limit, as ruled.

The unit test pins both orders:
- a failed open gives the claim, the open and the release, with no stray delete;
- a successful one gives claimed, opened, then the strays freed.

W7b (the point of no return moved back before the open) fails it.

## 3. M-4 (EN290): correct on every path, and it cannot starve a retry

`claimDraft` now reads an already-tried draft again under `status = 'draft'` and `provider_tried_at = <the read's value>`. No row means "changed meanwhile".

These are the paths that reach a tried draft:

| Path | Re-read result |
|---|---|
| "Send it again" after a cut-off Send | Its time is unchanged, so it matches |
| Mark as sent finishing a split draft (`installments_make` keeps the time) | Matches |
| An estimate's Send of a claimed draft | Matches |
| The engine's next try after a throw | Matches |
| `hostInvoice` called with a caller's claimed row | Matches |
| `hostInvoice` called with a part cut off before (`installmentsOf` reads it fresh) | Matches |
| Another send's claim that is still held | Matches. That is concern 1 (C144), unchanged |
| A claim let go meanwhile, or let go and made again | No match, so "changed meanwhile" |
| A draft voided or removed after the claim | No match. This is new and better: the engine and Send no longer make it at Stripe |

On starvation:
- Each attempt compares against its own fresh read.
- `provider_tried_at` on a tried draft changes only through `release()` or `hostInvoice`'s CONNECTION_MISSING let-go; `installments_make` keeps it.
- A crash changes nothing, so the next attempt's re-read matches its read.
- The value compared is always one the database returned (the member's read, the claim's `.select`, or `installmentsOf`), and the database compares it as a time, not as text. So a microsecond time set by SQL (`now()` in tests and in `installments_make`) matches as well.

The cut-off retry path is exercised and green: "an invoice whose finalize answer is lost… the next Send finishes the same Stripe invoice", and the split Mark as sent above.

W8 (a tried draft used as read) fails the new test with `ok: true`, and Stripe bills the old amount.

## 4. Mutations

My four survivors from the first review now fail, and so do the fixes' own undos.

Each mutation was applied by a script on d743013c and restored with `git checkout -- <file>`. `git status` was clean after each one. Every failure is an assertion, not a time-out.

| # | Mutation | Test | Result |
|---|---|---|---|
| V2 | `sendEstimate` frees stray uses right after its claim | payments-estimates, estimate send | **Caught** (`expected [] … [{ coupon_id }]`) |
| V3 | Mark as sent frees stray uses right after its claim | invoices-run, Mark as sent | **Caught** (the same) |
| V4 | The engine frees stray uses right after its claim | payments-schedules, engine send | **Caught** (the same) |
| V6 | Mark as sent's `noReturn` without `letGo = false` | invoices-run, Mark as sent | **Caught** (the split draft is no longer claimed) |
| W5 | M-2 undone on Send (`noReturn()` before `hostInvoice`) | invoices-run, no connection | **Caught** (the use is gone) |
| W6 | M-2 undone on the engine (`keep()` before `hostInvoice`) | payments-schedules, no connection | **Caught** (the use is gone) |
| W8 | M-4 undone (a tried draft used as read) | invoices-run, claim let go meanwhile | **Caught** (`ok: true`) |
| W7b | M-3 undone (`noReturn()` before the open) | unit, Mark as sent open fails | **Caught** (no release) |

## 5. Regressions: none

- N-1: one `changedWords(kind)` and `CHANGED_MEANWHILE` now live in send.ts. The claim race on an estimate reads "This estimate changed meanwhile…" (tested), and Extend uses the same words.
- `claimDraft`'s type now requires `kind`. Every caller passes a row that has it.
- N-2: the R-3 test finishes tab A's save. KEEP5 goes on at $295.00 through the use it holds, and another customer is refused KEEP5 at its limit of one.
- The other paths behave as before:
  - the editor's Send;
  - Stripe's lost answer (V5's test is green);
  - split plans and installments;
  - repeat plans;
  - coupon races;
  - late fees;
  - Authorize.net.

**Nit N-4.** `saveInvoiceDraft` still answers "This invoice changed meanwhile…" for an estimate (payments.ts:531 and 597). This is pre-existing and outside the claim race that N-1 named. `changedWords(before.kind)` (or `data.kind`) would match. → C142.

## Checks run (lane-2 stack, 563xx; the machine was at 100% CPU, mostly TextInputHost)

- Integration: invoices-run, payments-estimates, payments-schedules, invoice-money and payments-authorizenet together, **90/91** (453 s).
  - The one failure: payments-authorizenet "health: only a failed check with the client's own Signature Key…" timed out at 30 s. This is the webhook-health load class from EN291.
  - That test file touches nothing C134 changed (it calls only `sendInvoice` and `invoiceFee`).
  - The file alone, right after, passed **27/27**.
- Unit: `tests/unit/actions/payments.test.ts` and `tests/unit/payments/*`, **77/77**.
- pgTAP (no SQL change since 71731496): estimates 69, invoice_carries 7, invoice_money 50, invoice_money_fixes 10, invoices_run 51, invoices_run_fixes 14, payment_schedules 57. **258/258.**
- typecheck: exit 0. eslint on the six touched files: exit 0.
- Not run: Playwright, the full gate. No commit, no push. The worktree was left as found: only the earlier untracked `design/built/33/`.

# Task 24 re-review 1 (fix round 1: 42a940c..703ccea, Ruling EN159)

Read-only. I re-ran no suites. What I checked:
- the fix diff;
- a diff of both re-created function bodies against their only previous bodies, in 20261013222233;
- the opportunity guard triggers, to judge the M2 error codes;
- the report's "## Fix round 1" section, whose counts I take as unverified.

### Finding Verdicts

- **I1 (EN10 timeline amounts, plus EN159 deal values): ADDRESSED.**
  - **What changed:** `supabase/migrations/20261013233401_payments_fixes.sql:77` computes `v_status_only` (pack `funding` or `credit-repair`, the same two as STATUS_ONLY_PACKS).
    - `:126-127`: "Payment received (Manual)" with no amount for those clients.
    - `:183-184`: "Payment removed (Manual), recorded by mistake" with no amount.
    - `:105-107`: the deal still moves to won, but `value_cents` keeps its old value (EN159).
    - Funding pipelines stay untouched, as before (`:98-99`).
  - **Bodies:** a diff against 20261013222233 shows only these changes plus M2. Same signatures, so no overloads. Grants are restated (`:157`; `:192-193`, which matches the original revoke and grant).
  - **Tests:** `supabase/tests/payments.test.sql` adds a deal in a funding client's renewals pipeline. It checks that the deal is won and keeps its value of 1000, that the line has no amount, and that staff S without the grant read zero activities containing `$` for FD but two "Payment received (Manual)" lines. It also checks that the void line on FD has no amount.

- **I2 (EN158 per-client numbering): ADDRESSED.**
  - `:18-22` adds `private.invoice_counters`; no API role has rights on it.
  - `:26-42`: `invoice_number()` is re-created as a security definer, with its revoke restated. It is the same trigger function, so nothing is re-attached and there is no overload.
  - **Concurrency:** `insert … on conflict (client_id) do update set last_number = k.last_number + 1 returning` locks only that client's counter row. Two inserts for the same client queue on that row; first inserts for a new client are serialized by the conflict arbiter.
  - **Refused inserts use no number:** pgTAP checks a 23514 refusal inside `throws_ok`'s savepoint (A's next number is INV-0002) and PY002 (no counter row for CR). PY002's trigger fires after `invoice_number` and rolls the increment back.
  - **Renumbering (`:44-49`):** only rows whose number is still `'INV-'||id` are renumbered, in id order per client, and the counter is seeded from the highest INV-n. No table or function refers to an invoice by its number:
    - payments use `invoice_id`;
    - timeline lines carry no number;
    - `deal_fees.invoice_ref` is free text from staff;
    - the only data affected is the local stack's, and 20261013222233 is not on staging.
  - **Unique index (`:51`):** `(client_id, number)` is created after the renumbering, so the local data cannot conflict. On a fresh database the table is empty.
  - **Other updates:** the e2e comment and the column comment are updated. A third client in another agency also starts at INV-0001.
  - **Prefix:** left to Task 34 (EN156), as the review proposed.

- **M1 (focus, WCAG 2.4.3): ADDRESSED.** `src/components/invoice-list.tsx`:
  - The form focuses "Amount paid" when it opens (`PaymentForm`, `useEffect` and `amountRef`).
  - Cancel returns focus to the invoice's "Record a payment" button, kept in a ref map.
  - Save returns focus to that button after a part payment. After a full payment the button disappears, so focus goes to the notice (`tabIndex=-1`, live region).
  - The notice text and `refocus` are set in the same batched update, so the notice is not empty (and so not hidden by `empty:hidden`) when it receives focus.
  - The hook comes before the `canSee` early return, so the hook order is stable.
  - e2e `tests/e2e/payments.spec.ts:51-64` checks all three with `toBeFocused`.

- **M2 (a silent catch-all in the deal move): ADDRESSED.** `:112-116`: unexpected SQLSTATEs now raise a warning naming the deal id and the code, and the payment still stands (carry 5).
  - **The quiet list `('CR024','CR033','22023')` is broader than needed:**
    - CR024 is correct. `funding_won_guard`, newest body 20261010164225, is the guard this path could meet.
    - CR033 (`lock_funded_figures`) fires only on `update of custom`, which this update never touches.
    - I found no trigger on `opportunities` in this path that raises 22023. That generic code would quietly hide a future bug.
  - This is a nit, not a blocker (see the Verdict).

- **M4 (contact runs miss partly paid invoices): ADDRESSED.** `src/lib/automation/conditions.ts:338-343` now reads `.in("status", ["open","partially_paid"])`. That matches `invoiceOpen`, except for drafts, which were never picked up for a contact's run. The new unit test in `tests/unit/automation/conditions.test.ts` only checks the query's shape, but the change is a single filter, so that is adequate.

- **M3:** carried to the first Authorize.net/NMI task (EN159). **M5:** accepted. Neither is in this round.

### New Breakage in the Fix Diff

- **Minor: a payment-link retry uses up an invoice number.**
  - **Cause:** `createLink` writes through `upsert(…, { onConflict: "client_id,provider,provider_invoice_id", ignoreDuplicates: true })` (`src/lib/automation/executors.ts`), which is `insert … on conflict do nothing`. In Postgres a BEFORE INSERT trigger fires before the conflict check. So when a retry with the same step key finds the row already there, `invoice_number()` has already moved the counter, and that number is committed with no invoice.
  - **Effect:** "a refusal uses no number" (`:11`) still holds; the general no-gaps claim does not.
  - **Exposure:** none today. Manual makes no links and no link-making provider is built.
  - **Fix:** in `createLink`, select by `(provider, provider_invoice_id)` first and insert only when the row is missing. Alternatively, have the trigger return early when a row with that provider id already exists.
  - **Owner:** the first provider task with links (Task 26 or the Authorize.net/NMI task).
- No other breakage found:
  - Locks: the counter row lock is the only new one. Invoices are inserted in single-statement requests, and the payment functions never insert invoices, so there is no lock-order risk.
  - Functions: the re-created bodies match the old ones apart from the intended changes.
  - Grants: unchanged.
  - Tests: the `users.ts` change is one comment line, as the report says. No test elsewhere asserted `INV-<id>`; I grepped for `INV-`.
  - e2e scope: only the invoice list changed, and it was covered by the payments and contacts specs, so not re-running the whole e2e suite is reasonable.

### Out-of-Scope Observations

- **The new unique index can refuse a provider's own invoice number.** If a provider's number equals one of ours (`INV-000n`), the insert fails with 23505. `:13` says this is intended. Tasks 26 and 34 should decide how to handle it, for example by keeping the provider's number in its own column, before any provider issues numbers.
- **"Remove" (owner or admin voiding a manual payment) still drops focus.** The button disappears after the refresh. It was outside M1 as written; Task 34's void and edit work can return focus to the notice in the same way.

### Verdict

**All findings addressed. Task 24 approved.**
- I1, I2, M1, M2 and M4 are addressed. The re-created functions come from their newest bodies with grants restated and no overloads. The counter is safe under concurrency, and a refused insert uses no number.
- One new Minor issue: a payment-link retry burns a number. It cannot happen until a link-making provider exists, so carry it to that provider's task.
- Optional nit: drop CR033 and 22023 from the M2 quiet list.

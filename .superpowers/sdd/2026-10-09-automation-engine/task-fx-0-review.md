# Task FX-0 review: funding fee and bug fixes

Reviewer: fresh, independent. Lane 1, `feat/automation-engine`, c6ad2fd0..36e557db (eca22160, 5bd997cf, 36e557db). Read: brief, progress EN633,
EN640-EN642 and the DONE line, report, package diff, inventory §5-§6, funding spec §3, §9. Each rewritten function was diffed against
its newest earlier body. Bound by EN641 (no C395/C396), EN642 (no gate), "per client, for all loans". Read-only; no tests run.

## Verdict: Approved after fixes

Critical 0, Important 1, Minor 10. Fix I1 before the merge. The Minors can be quick fixes or carries, as marked.

## Important

### I1. A late fee goes on top of the agreed fee (bar b)

- **Where:** `supabase/migrations/20261015112611_invoice_money_fixes.sql:90`, the `where` clause of `private.invoice_late_fees`. FX-0 did
  not touch it.
- **Scenario:**
  - The client has a late-fee policy (`payment_settings.late_fee`, for example $50 after 10 days).
  - A fee invoice for the agreed $1,500 is sent and goes overdue.
  - The nightly run makes a $50 "Late fee on INV-..." draft (`parent_invoice_id` = the fee invoice) and tells the owners it "is ready to
    send".
  - Once it is sent, the client is billed $1,550 on a $1,500 agreement, which the fee consent never names.
  - Each overdue part of a split fee invoice does the same. The parts carry no `deal_fee_id`, so neither this run nor the new CR039
    trigger treats them as fee invoices.
- **Fix:**
  - In a new migration (FX-0's migration is committed), create or replace `invoice_late_fees` from that body and add
    `and i.deal_fee_id is null and not exists (select 1 from public.invoices p where p.client_id = i.client_id and p.id = i.installment_of and p.deal_fee_id is not null)`.
  - Add one pgTAP case: an overdue fee invoice and an overdue part of one get no late-fee draft, while an ordinary invoice still gets one.
  - If Renan wants late fees on funding fees, the fee consent must name them instead. That is bigger, and it is his call.

## Minor

### M1. Fee lines made at the old automatic 10% can still be invoiced

- **Where:** `fee_invoice`, `supabase/migrations/20261015112610_invoice_money.sql:393`. It takes any line that is not void or already
  invoiced.
- **Scenario:**
  - A staging deal was marked funded before FX-0 at the default 10% ($5,000 on $50,000). It is still `to_invoice`, with
    `authorization_id` null.
  - After the push, "Invoice this fee" bills $5,000 that no client agreed to.
- **Fix:**
  - Before the db push, run
    `select client_id, count(*) from deal_fees where authorization_id is null and status = 'to_invoice' group by 1` on each environment.
  - If any of those rows are real, void them, or make `fee_invoice` refuse a line with no consent (one line, CR039).
  - Staging holds test data, so the check alone is enough today.

### M2. One consent sets the fee on every deal of the contact, but the client's line does not say so

- **Where:** `src/lib/vault/link.ts:107` (feeWords), `src/lib/funding/link-copy.ts:83-86`, and the lookup at
  `supabase/migrations/20261107020142_funding_fx0_fixes.sql:351`, which is per contact.
- **Scenario:**
  - Jo agrees to "Our fee: $1,500.00, billed only after you are funded" on deal A's link.
  - Months later deal B is funded and no new consent was asked. Mark funded makes a $1,500 line on B from A's consent.
  - That matches Renan's "per client ... for all loans", but the line Jo read names one fee and no number of loans.
- **Fix:**
  - Say it in the line, for example "Our fee on each loan: ..., billed only after that loan is funded".
  - This is a copy change plus `link.test.ts`. The lookup stays as it is.

### M3. Staff without money access can read each client's fee through the API

- **Where:** `authorizations_select` (`supabase/migrations/20261009172644_authorizations.sql:93`) and `document_requests_select`
  (`supabase/migrations/20261009182838_document_links.sql:112`). Every member of the client can read `scope`, which now holds `fee_cents`
  or `fee_bp`.
- **What it breaks:**
  - The same number used to sit in `client_fee_defaults`, which only money holders can read
    (`supabase/migrations/20261010171544_funding_polish.sql:37`).
  - `supabase/tests/funding_polish.test.sql:163` ("read no default (money rule)") now checks a table nobody uses, and nothing checks
    where the fee now lives.
  - No screen shows the fee: the deal and contact pages select no `scope`.
- **Scenario:** staff S, with no money grant, runs `select scope from authorizations where kind = 'fee_terms'` and reads every client's
  fee.
- **Fix:** keep it as it is and record a ruling: the fee is consent text that the client reads, not a money row. Hiding it would need
  column grants, which are not worth it now.

### M4. C399 paging can drop or repeat one file when files change between pages

- **Where:** `src/lib/data/lenders.ts:181`, with `allRows` at `src/lib/data/load.ts:37` (offset pages).
- **Why:** the order is total (one row per deal for one client), so ties are not the issue. Each page is a separate call, though.
- **Scenario:**
  - A file on page 1 leaves the filter (moved to closed lost) before page 2 is read. Row 1,001 moves up to row 1,000, and nothing reads
    it.
  - Or an older deal enters the filter (a new link on a closed deal). The boundary row comes back twice and is counted twice in the
    tiles, for example the funded sum.
  - This needs more than 1,000 files and a change during the gap.
  - A file added between pages has a higher id and is read on the last page, which is fine.
- **Fix:** use keyset pages: `.gt("opportunity_id", last).order("opportunity_id").limit(1000)` until a page comes back short.

### M5. An upload closes the task after the deal's contact changed, and the task stays done after "replace"

- **Where:** `supabase/migrations/20261107020142_funding_fx0_fixes.sql:658-664` and `:670-672`.
- **Scenario (a), contact changed:**
  - A link is made for contact X on deal A. Later, A's contact changes to Y.
  - X uploads on the old link, and A's "Collect the operating agreement" task is marked done although Y sent nothing.
  - Offers already refuse this case (plans_final_fixes M1).
- **Scenario (b), replace:** staff mark the file "replace" because it is the wrong file, but the task stays done.
- **Fix:**
  - Join `public.opportunities o on o.client_id = l.client_id and o.id = l.opportunity_id and o.contact_id = l.contact_id`.
  - Optionally reopen the task on "replace", or close it on "accepted" instead.
- **Fine:** it never closes a task of another deal.

### M6. A paid amount above the agreed fee is accepted

- **Where:** `fee_update`, `supabase/migrations/20261107020142_funding_fx0_fixes.sql:504`.
- **Scenario:** the fee line is $1,500. Staff billed $3,000 in another tool and record "paid 3,000.00". It is accepted and shows as paid.
- **Fix:** refuse `p_paid_cents > amount_cents` with CR039 (one condition), plus a test.

### M7. A fee invoice can no longer take a discount

- **Where:** trigger `invoices_total_is_fee`, `supabase/migrations/20261107020142_funding_fx0_fixes.sql:518-533`. It refuses any total
  other than the fee, including a lower one.
- **Scenario:** a $200 goodwill coupon on a $1,500 fee draft. Saving gives CR039.
- **Fix:** this follows the brief ("must match"), and mutant M3 shows it is meant. It is still a change to how things work today, so ask
  Renan whether billing less than the agreed fee is allowed.

### M8. Staff without the money grant can no longer get a deal past the package check alone

- **Where:** package_check step 4 (`supabase/migrations/20261011004306_lender_hub_gate.sql`) needs a fee_terms consent in force. The CR007
  refusal and the hidden Fee terms box now keep those staff from asking for one.
- **Scenario:** staff S sends the client link with no Fee terms box. The package check keeps saying "Get the client's acceptance of the
  fee terms" until an owner, an admin or staff with money access sends a fee consent.
- **Fix:** none in code. This follows FR59, but the report does not mention it, so tell Renan.

### M9. Without the lender hub, a deal with no fee line does not stay marked funded

- **Where:** `supabase/migrations/20261107020142_funding_fx0_fixes.sql:319-320`, and `private.lock_funded_figures`, which checks only
  `deal_fees` and `commissions`.
- **Scenario:**
  - Without the hub, "marked" means the deal is won or has a fee line.
  - A deal marked with `no_fee_agreed` and then moved off Funded reads as never marked.
  - Its funded figures unlock (no CR033), and Mark funded runs again in full. If a consent has arrived since, it now makes a fee line.
  - This already happened for SBA and card deals. FX-0 makes it the normal case for deals with no consent.
  - The report's concern 5 ("re-marking never makes a line later") holds only with the hub.
- **Fix:** without the hub, also count `v_deal.custom ? 'funded_on'` as marked, in deal_mark_funded and in lock_funded_figures.

### M10. The spec no longer matches the code

- **Where:** `docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md`. §9.1 still says "the rate defaults to 10% ... editable
  per deal", and §5.6 still describes the gate.
- **Fix:** one line in each, pointing to EN633 and EN642 (or saying that F-1 revision 1.5 replaces them).

## The implementer's concerns

| # | Concern | Ruling | Why |
|---|---|---|---|
| 1 | The reasons field is now optional | Fine as is | EN642. A reason that is given is still checked. |
| 2 | Pre-FX-0 consents name no fee, so Mark funded makes no line | Fine as is; carry | Charging nothing is the safe side of bar (b). Carry: make package_check require a consent that names a fee, so the check and Mark funded agree. Old lines: see M1. |
| 3 | Staff without money access can see the fee | Fine as is, with a ruling | See M3. No screen shows it; the API does. |
| 4 | A late-fee invoice can go beyond the agreed fee | Fix now | See I1. It is a one-clause skip. |
| 5 | A consent revoked after funding leaves its line | Fine as is | The client agreed and was funded. Goes to the lawyer packet. |
| 6 | The "bank" kind includes SBA lenders | Fine as is | With no gate the reason is only a record. Goes to the lawyer packet. |
| 7 | The unused default-fee table stays | Carry | Harmless. Drop `client_fee_defaults`, `client_fee_default_set` and their funding_polish block in a cleanup task. |
| 8 | fee_update keeps `p_rate_bp` | Fine as is | It sends null or the line's own rate, and the types stay unchanged. |

## Tests

**The failing-first evidence is credible.**

- I walked the 57 assertions against c6ad2fd0 and count 38 failures, the same as the report.
- The 9 that pass on the base are shape refusals (a fee key was an unknown key, 22023) and positive controls.
- `fee_of` reads the new columns through `to_jsonb`, so the file runs on the base schema.
- The mutant numbers match the assertion order. For example, M3 (`<`) is killed by #46 ("cannot bill more"): with `<`, a total of
  160,000 gets through.
- M9 is killed by an abort (`deal_fees_terms_check`), which still counts.

**Money paths with no test:**

- a late fee on a fee invoice or on one part of it (I1);
- `fee_invoice` on a line with no consent (M1);
- `fee_update`:
  - a paid amount above the fee (M6);
  - a rate sent on an amount line;
- an update that moves `deal_fee_id` to another fee line;
- Mark funded:
  - re-marked without the hub after `no_fee_agreed` (M9);
  - with `p_fee_bp` on an SBA deal (CR039);
  - after the deal's contact changed;
- `saveInvoiceDraft` on a fee draft with a changed total (CR039 reaches the editor through `dbFailure`, but this is not tested);
- a half-up rounding case on the funded basis (all the fixtures divide evenly).

**Tests that pass for the wrong reason:** none that would hide a bug. Two are weak:

- `funding_polish.test.sql:163` checks the money rule on a table nobody uses (M3).
- `tests/unit/funding/money.test.ts:95` is only a check on the source text.

`plans_final_fixes.test.sql:156`, `:163` and `:169` still pass `small_provider`, but they fail first on PL001 or "already published",
which are the checks they mean to test. They are fine.

## Checked and fine

**The rewritten functions:**

- Each one keeps its newest earlier body except the intended lines:
  - authorization_scope_keys and authorization_scope_valid only add fee keys;
  - document_requests_guard only adds the fee and CR007 block;
  - deal_mark_funded only swaps the default for the consent;
  - fee_update only drops the rate write and adds CR039;
  - offer_publish only drops the gate and adds the two reasons and the lender join (`lender_id` is not null, so the inner join is safe).
- Signatures, security mode, `search_path = ''` and grants are the same as in the earlier migrations.

**The new functions:**

- `fee_invoice_matches_fee` and `checklist_task_received` are definers with `search_path = ''`, and execute is revoked from public,
  anon, authenticated and service_role.
- Trigger names sort after `invoices_money_guard` and `invoices_plan_guard`. No before-trigger that sorts later changes `total_cents`.

**Money paths:**

- CR039 at Mark funded: a typed rate is checked after require_money and the 0-50 range.
- CR039 on fee_update: a rate other than the line's own is refused, null included.
- CR039 on the fee invoice:
  - checked on insert, on an edit of `total_cents` or `deal_fee_id`, by every role;
  - a copy goes through fee_invoice;
  - split parts and late-fee drafts carry no `deal_fee_id`, so splitting a fee invoice still works.
- "Newest in force":
  - `authorization_in_force` orders by `captured_at desc, id desc`;
  - a revocation removes every older grant of that contact and kind;
  - a consent of another contact is never used (the "None deal" test);
  - two consents: the newest wins (tested);
  - authorizations have no expiry.
- Rounding: the same half-up expression as before, whole basis points only, and no overflow (1e11 x 5000).
- Old `deal_fees` rows:
  - they get `basis` net_disbursed, which is how they were figured;
  - rate set and fixed null passes `deal_fees_terms_check`;
  - their amount expression gives the same result;
  - the new FK and reason check pass trivially.

**Roles:**

- The CR007 money check runs in the database trigger.
- It covers every member insert: `document_link_create` is security invoker.
- No service-role, engine or pack path makes a fee request.
- Members still cannot write `deal_fees`.

**Disclosures (EN642):**

- `offers_published_check` is read by nothing else.
- `link_offer_choice` asks for an opened disclosure only when one is attached.
- `offerViews` shows the figures first when no disclosure is attached.
- No test still expects the gate.

**The two reasons:**

- `small_provider` is refused in both the TS action and SQL.
- No saved offer breaks: the reason is stored only at publish, and its words remain for old offers.
- `bank_financer` is checked in both the TS action and SQL.

**The checklist close:**

- It is limited to the link's deal.
- A link with no deal closes nothing.
- The other deal of the same contact is untouched (tested).
- The title forms match `checklistRequests`, conditional ones included.
- The close fires the engine's task.completed event, as a manual close does.

**Removed code:** no reference to the Settings Fees page or DEFAULT_FEE_BP is left.

**Bar (d):** FX-0 adds no texts and no consumer path.

**Migration on staging data:**

- Everything is additive or relaxed.
- `alter column ... set expression` needs PG17. `config.toml` says 17; confirm staging is 17 before `db push`. On an older version the
  push fails cleanly in its transaction.

# Task FX-0 scoped re-review: fix round 1 (EN644)

Reviewer: fresh, independent. Lane 1, local `feat/automation-engine`, 36e557db..0972edbe (5e1f907f, 0972edbe). Read: the first review, EN644
and the fix-round DONE line, the report's "Fix round 1" section, the package diff (checked equal to `git diff 36e557db..0972edbe` outside
`.superpowers`), and the code at head. Each rewritten function was diffed against its newest earlier body. Read-only; one unit file run
(`tests/unit/vault/link.test.ts`: 21/21). No db reset, no suites.

## Verdict: Approved after fixes

Critical 0, Important 1, Minor 2. Fix the Important (small) before the merge gate. The Minors can be quick fixes or carries.

## Important

### I1. The fee invoice still tells the client a late fee is charged

- **Where:**
  - `public.invoice_view`, newest body `supabase/migrations/20261015112614_payment_schedules_fixes.sql:185-189` (the `v_late` condition).
    It has no fee check.
  - `src/app/(public)/i/[token]/page.tsx:228-232` shows it to the client.
  - `src/components/invoice-editor.tsx:547-551` tells staff the same: "If it is paid late, a late fee is charged ... The customer sees
    this on the invoice."
- **Scenario:**
  - The client has a late-fee policy, for example $25 after 0 days.
  - A $1,500 fee invoice is sent. It is the same for each part of a split one: parts are sent, have a due date and no parent late fee.
  - The client's invoice page says "If it is paid late, a late fee is charged: $25 ...". The fee consent names $1,500 and nothing more.
  - After this round the nightly run never makes that late fee. So the page names a charge the consent never names (bar b), and the
    charge is also untrue: the page promises a fee the system will not bill.
  - Staff read the same words in the editor and may add the late fee by hand.
- **Fix:**
  - New migration: create or replace `public.invoice_view` from the 20261015112614 body. Add to the `v_late` condition the same two
    clauses as `invoice_late_fees`: `and i.deal_fee_id is null and not exists (select 1 from public.invoices p where p.client_id =
    i.client_id and p.id = i.installment_of and p.deal_fee_id is not null)`. Restate its grants (revoke from public, anon, authenticated;
    grant to service_role).
  - `invoice-editor.tsx:547`: `options?.lateFee && !invoice?.fee`.
  - Optional, same change: `invoice-plan.tsx:194` ("A late fee, if you charge one, ...") and the Late fees card
    (`invoice-money-settings.tsx:156`) can say late fees are never added to a funding fee's invoice.
  - One pgTAP case in `funding_fx0.test.sql`: `invoice_view` of the sent fee invoice and of one of its parts gives `late_fee` null; the
    ordinary invoice's gives the policy. Kill it with a mutant (one clause removed).

## Minor

### M1. "Replace" then "accepted" leaves the checklist task open

- **Where:** `supabase/migrations/20261107045117_funding_fx0_late_fees.sql:160` and `:174-175` (the trigger fires on `received` and
  `replace` only). `document_request_review` (`20261009215708_document_link_review_reminder.sql:312-316`) allows `replace` to `accepted`
  when the file is stored.
- **Scenario:** staff mark the operating agreement "replace" by mistake, so the task opens again. They then mark the same file
  "accepted". The task stays open, though the file is accepted. Before this round it stayed done.
- **Fix:** close on `accepted` too: `set done_at = case when new.status in ('received', 'accepted') then now() end`, the condition
  `(t.done_at is null) = (new.status <> 'replace')`, and the trigger's `when` on `('received', 'accepted', 'replace')`. One assertion.
  Or carry it: no money, no client effect.

### M2. "Our fee on each loan" misnames a cash advance

- **Where:** `src/lib/funding/link-copy.ts:84` and `:87`.
- **Scenario:** a client takes a merchant cash advance (a funding product here: `src/lib/funding/authorizations.ts:95`). The consent
  they tick says "Our fee on each loan ... billed only after that loan is funded". The rest of the link copy keeps off "loan" on purpose
  so it suits an advance or revenue-based offer (`link-copy.ts:89-90`). This line is the only one that breaks that.
- **Fix:** copy only, for example "Our fee each time you are funded" and "billed only after that funding is paid out to you", plus
  `link.test.ts`. The e2e checks use the LINK_COPY constants, so they follow. Or send it to the lawyer packet.

## The implementer's concerns

| # | Concern | Ruling | Why |
|---|---|---|---|
| 1 | "Replace" reopens by title, so it can reopen a task staff closed by hand | Fine as is | "Replace" means the file is not in, so an open task is the truth. It never reaches another deal or a former contact (same join). Staff can close it again; no money and no client effect. Reopening only what the upload closed would need a new column, which is not worth it. The one real gap is M1. |
| 2 | CR039 shows its general text for a line with no consent | Fine as is | Only pre-FX-0 lines have no consent: `deal_mark_funded` always sets `authorization_id`, and an authorization goes only with its client (which takes the line too). C403 voids such lines before the staging push, and staging has none. If one is ever kept, give the no-consent case its own words then. |
| 3 | M1's check before the staging push | Holds | Already C403. It must count invoiced lines too, not only `to_invoice`: an existing fee invoice made at the old 10% is not touched by the new checks. |

## Did each ruled item meet EN644?

| Item | Met? | Notes |
|---|---|---|
| I1 | Yes for the charge; see I1 above for the page | `invoice_late_fees` is the only code that makes a late fee (the one `late_fee_seq` insert; cron `invoice-late-fees`). Fee invoices and their parts are skipped; ordinary invoices still get theirs (test 54-55). |
| M1 | Yes | CR039 after the earlier refusals, so their words are unchanged. |
| M2 | Yes | Copy and staff hint changed. Wording: M2 above. |
| M3 | Yes | The re-pointed check is live: a fee line exists at that point (the staff deal's 750 line), so 0 means the policy hides it. |
| M4 | Yes | See "Checked and fine". |
| M5 | Yes, both parts | Contact join and reopen on replace. Gap: M1 above. |
| M7 | Yes | `>` only; the boundary is tested one cent above (144,001 on 144,000). |
| M10 | Yes | Both sections start with "Superseded" lines. |

## Tests and mutants

- The 6 of 68 failing-first count checks out: 47, 51, 54, 55, 65 and 68 fail on 36e557db; the other new ones pass there.
- The 10 mutants map to the right assertions. F1 and F2 are real kills: the test file has one client (A), and the fee invoice, the two
  parts and the ordinary invoice are all overdue, sent after `since`, under A's policy, so each clause removed adds a late fee.
- Pass for the wrong reason, but hide nothing: test 66 ("... and only that one") and 67 ("the new upload closes it again") pass on the
  base, because there the task never reopened. They only mean something after 65, which kills F7.
- Missing, not bugs:
  - a page that ends at exactly 1,000 files (the code is right: 1,000 is not short, so one more page is read, comes back empty and ends
    the loop);
  - `invoice_view` on a fee invoice (I1 above);
  - `replace` then `accepted` (M1 above).

## Checked and fine

**Rewritten functions (each against its newest earlier body):**

- `invoice_late_fees` (vs 20261015112611): the same body plus the two clauses. Definer, `search_path = ''`, execute revoked from public,
  anon, authenticated and service_role, as before. Same signature, so the cron job keeps calling it.
- `fee_invoice` (vs 20261015112610; no later body): the same body plus the CR039 check. Definer, `search_path = ''`, the same revoke
  and grant to authenticated.
- `fee_invoice_matches_fee` (vs 20261107020142): only `is distinct from` to `>`. `amount_cents` is never null (`deal_fees_terms_check`
  and a not null base), and `total_cents` is not null, so `>` cannot let a null through. Same revokes.
- `checklist_task_received` (vs 20261107020142): the join, the `case` and the done condition only. Definer, `search_path = ''`, same
  revokes. The trigger keeps its name, so its order is unchanged.

**Bar (b), every path that bills a fee invoice:**

- Late fees: only `invoice_late_fees` makes them; skipped for a fee invoice and each part. A split parent has no due date, so it was
  already skipped.
- Split parts: a part cannot be edited (PART_OF_PLAN) or split again ("Only an invoice of its own"), so the parts add up to the parent,
  which is at most the fee.
- Discount edits: any total up to the fee; above it is CR039 for every writer. A discounted invoice paid in full marks the line paid, and
  a paid line is never invoiced again.
- Re-invoicing: only through `fee_invoice`, and only when the line's own invoice is void; the copy action goes through it too. A line
  cannot go back from invoiced to to_invoice (`deal_fees_guard`), so two live invoices for one fee cannot happen.
- Voids: void needs nothing paid; a split parent is void only when every part is.
- No repeat (`invoices_plan_guard`), no tax (I-4), no processing charge (always 0).
- Members cannot write invoices (select only). A deal with a fee cannot be deleted (CR034), so `deal_fee_id` cannot be nulled by a
  cascade.
- Workflow payment requests and hand-made invoices are staff's own acts; no funding pack template makes one.

**M4 keyset pages:**

- `funding_files` groups by client and deal and the page passes one client, so there is one row per deal id; ids are identities, so ties
  are impossible.
- The order by a unique id is stable. `.gt` on the last id read means a file that joins or leaves moves no other file across a page edge.
- The same 1,000 max_rows assumption as before (`config.toml`; the hosted default).
- Errors go through `dbFailure`, like the other loaders in `lenders.ts`.

**M5 scope:** a link with no deal, no contact or a changed contact closes and reopens nothing; another deal's task is never touched.
Reopening emits nothing; the next close emits `task.completed` again, as a manual reopen and close would.

**Test setups for M1 (bar c):**

- Four pgTAP files: the consent names the same 10% of net disbursed as the line, is captured 6 years ago (no FR26 hold), and is written
  with the triggers off and set back to origin. No assertion in those files counts authorizations.
- `feeConsentId`: service role may insert texts and authorizations (grants checked); the scope is valid; the client cleanup is not held.
- `seedFeeDeal`: the consent is on the spec's own funding client. `seedFeeConsent` now returns the id; the other callers ignore it.
- The gate's whole test:db, unit suite, funding integration and fee e2e specs passed on 0972edbe, per the report.

**Copy:** CR039's app text has no test that pins the old database words; the e2e checks of the fee line use the LINK_COPY constants.

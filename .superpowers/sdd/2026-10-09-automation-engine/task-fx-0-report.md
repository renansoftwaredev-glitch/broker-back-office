# Task FX-0 report: funding compliance and bug fixes

Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`, base c6ad2fd0 (origin feat, AU-1 merged). Backup
`origin/feat/lane1-fx-0`. Rulings applied: EN633 (brief), EN640 (no new state-rule work), EN641 (items 1 and 2 dropped), EN642 (item 7, no
disclosure gate). Package: `LEDGER\task-fx-0-package.diff`.

## Commits

- `eca22160` test(funding): FX-0 failing first: the fee named in the consent, the two reasons, no disclosure gate (EN642), C399, uploads close checklist tasks
- `5bd997cf` fix(funding): FX-0: the fee per client named in its consent, no disclosure gate (EN642), the two reasons, C399, uploads close checklist tasks
- `36e557db` fix(funding): FX-0 gate: the fee consent's amount and percent read as typed ($1,500, 2.5%)

Backup pushed: `origin/feat/lane1-fx-0` = 36e557db (new branch, no force; origin feat c6ad2fd0 is its ancestor). Nothing pushed to feat,
main or staging. 62 files, +1,572 / -415 outside `.superpowers`.

## Items

1. **C395 (MCA state-rule kind mismatch): dropped by Renan (EN641).** No code or test was written for it; the state-rule match in
   offer_publish is unchanged.
2. **C396 (another lender's disclosure): dropped by Renan (EN641).** No code or test; the disclosure-document check is unchanged.
3. **C397, C398 (fee per client): fixed.**
   - The fee consent (fee_terms) now names the fee: `fee_cents` (an amount, 0 to $1,000,000,000), or `fee_bp` (0 to 5000, whole basis
     points) with `fee_basis` (`funded_amount` or `net_disbursed`); one of the two (authorization_scope_keys, authorization_scope_valid).
     A member's fee consent with no fee is refused (22023), and only owners, admins and staff with the money grant may ask for one (CR007,
     FR59) (document_requests_guard). The link panel offers the Fee terms box to money holders only, with "A percent" (and of what) or "An
     amount"; others read "Fee terms are set by owners, admins and staff with money access."
   - The client's link says the fee in one line: "Our fee: 3% of the amount funded, billed only after you are funded" / "$1,500.00, billed
     only after you are funded" (describeScope; a fee it cannot say in full gives no tick).
   - Every automatic percent is gone: deal_mark_funded no longer falls back to the client default or 10%; `deal_fees.rate_bp` has no
     default; the Mark funded fee field, the Settings, Fees page (route, layout, loading, FeeDefaultForm), setClientFeeDefault and
     DEFAULT_FEE_BP are removed. client_fee_defaults and client_fee_default_set stay in the database untouched (nothing reads them; a
     later cleanup can drop them).
   - Mark funded makes the fee line from the newest fee consent in force for the deal's contact: an amount (`fixed_cents`), or the rate of
     the base it names (`base_cents` = funded amount or net disbursed, `basis`), with `authorization_id`. No consent naming a fee: no line,
     fee reason `no_fee_agreed` ("No fee line: no fee consent from the client names a fee, so none is charged."). SBA, cards, lender bars
     the fee and never submitted are as before.
   - A mismatch is refused with **CR039** ("This is not the fee the client agreed to. Their fee consent names the fee; ask for a new one on
     their link to change it."): a rate given to deal_mark_funded that is not the agreed one; a rate change in fee_update (the edit form has
     no rate field; the action sends none); a fee invoice whose total is not the fee line's amount, on insert or on any later edit of the
     draft (trigger invoices_total_is_fee, named to run after the money and plan guards).
   - Fees are billed only after funding: a fee line, and so its invoice, exists only through Mark funded (members cannot write deal_fees,
     FR49, tested in funding_money.test.sql), and the consent the client reads says "billed only after you are funded".
4. **The two no-disclosure reasons: fixed, smallest safe fix.** What exists: lenders.class (bank_sba "Banks and SBA lenders"), set on the
   lender record; nothing records a lender's yearly transaction count. So `bank_financer` holds only when the submission's lender is
   recorded as a bank (offer_publish CR023; publishOffer names it in a field error first), and `small_provider` is refused (offer_publish
   CR023; it is no longer a choice, NO_DISCLOSURE_CHOICES; offers that hold it keep their words). A second person's confirmation was not
   built: it needs a new approval state, screen and tests, which is not the smallest fix. After EN642 the reasons are optional records;
   the state-rule reasons (over_threshold, no_state_rule) are checked as before.
5. **C399 (Funding HQ past 1,000 files): fixed.** The read is `fundingFiles` (src/lib/data/lenders.ts): the same funding_files call,
   ordered by the deal id (one row per deal, a total order), read in pages of 1,000 with `allRows` (moved from src/lib/dashboard/load.ts to
   src/lib/data/load.ts and shared). The "Showing the first 1,000 files" warning is gone.
6. **The smaller bugs:**
   - a. *A stip added to an existing link gives staff a link to send:* **left.** Only a token's hash is stored (EN153), so the existing
     link cannot be shown again; giving one means a new token for that link, which stops the link the client already holds, or a token
     table with one token per send, which is F-1's design (revision 1.2 I2/R3). Neither is small and safe here.
   - b. *Client uploads close their checklist tasks:* **fixed.** When a document request is received, the open checklist task
     (checklist_stage_id set) of the link's deal whose "Collect ..." title the request came from (checklistRequests' form, conditional ones
     too, any case) is done (trigger checklist_task_received). A request staff retitled closes nothing; other deals are untouched.
   - c. *Funding clients do not see the base Sales and Delivery pipelines:* **left.** An overlay cannot remove a base pipeline: it needs a
     pack schema change (a drop list in overlaySchema and mergePack), a pack version bump, and a decision for existing funding clients,
     whose installed Sales and Delivery pipelines may hold deals and have no hide flag. Not small and safe.
   - Deal stages and lender statuses drifting: out of scope (no one-line fix).
7. **EN642, the lender disclosure gate: removed.** offer_publish publishes an offer with no disclosure and no reason
   (offers_published_check dropped; no column dropped), onto the deal's open link or a new one; an attached disclosure is still a stored
   lender disclosure of the offer's deal and is opened first on the link (FR48, unchanged); a reason given must hold (CR023 now reads
   "This disclosure or reason does not fit this offer. Choose another, or leave both blank."). The publish form says "The lender sends its
   disclosure to the client. If you have it, attach it: the client opens it before choosing." with both fields optional.

## Migration

`supabase/migrations/20261107020142_funding_fx0_fixes.sql` (from `npx supabase migration new funding_fx0_fixes`; sorts after feat's newest
20261106200535). Changed functions are create or replace from their newest bodies with grants restated: authorization_scope_keys,
authorization_scope_valid, document_requests_guard, deal_mark_funded, fee_update, offer_publish. New: private.fee_invoice_matches_fee
(trigger invoices_total_is_fee on invoices), private.checklist_task_received (trigger checklist_task_received on document_requests), both
security definer with `search_path = ''` and execute revoked from every API role. Schema: deal_fees + basis (not null, default
net_disbursed), fixed_cents, authorization_id (FK to authorizations, on delete set null, indexed), rate_bp no default and nullable,
amount_cents expression `coalesce(fixed_cents, (base_cents * rate_bp + 5000) / 10000)` (PG17 set expression), deal_fees_terms_check; the
deal_fees audit trigger also audits fixed_cents, basis and authorization_id; commissions_fee_reason_check + no_fee_agreed;
offers_published_check dropped. gen:types: only deal_fees' new columns and FK.

## Tests

Failing first (each run before its fix, against the base code or the old query):
- `supabase/tests/funding_fx0.test.sql` (new) on c6ad2fd0's schema: **38 of 57 failed** (fee consent keys and the CR007/22023 refusals, Mark
  funded's agreed fee and no_fee_agreed, CR039 at Mark funded, fee_update and the fee invoice, small_provider, bank_financer, EN642's
  publish with no disclosure and its link request, the checklist close). The 19 that passed are refusals that already held (a fee key
  was refused as an unknown key) and positive controls. One assertion was then split in two (Invoice this fee, then its total): 58.
- `tests/unit/actions/links.test.ts`: **10 of 66 failed** (the fee scope rules, the fee payload, CR007's words, the allow-list tests with
  a fee); then the money-holder box test, **1 of 67 failed**.
- `tests/unit/vault/link.test.ts`: **1 of 21 failed** (the fee in words on the link).
- `tests/unit/actions/money.test.ts`: **9 of 37 failed** (no rate sent, CR039, no_fee_agreed words, the agreed fee in the section, no
  fee field at Mark funded).
- `tests/unit/funding/offers.test.ts`: **2 of 49 failed** (EN642 publish words; NO_DISCLOSURE_CHOICES and the bank check).
- `tests/integration/funding-hq-files.test.ts` (new), with fundingFiles first written as the page's old single query: **1 of 1 failed**
  (1,000 files read of 1,001).

Own files green (single files, outside the lock): funding_fx0 58/58, submissions 262/262, funding_money 168/168, funding_polish 56/56,
plans_final_fixes 41/41, link_tokens 57/57, document_links 230/230, authorizations 66/66; the 96 pgTAP files that touch the funding,
invoice, task or vault tables all PASS; links 67/67, link 21/21, money (actions) 37/37, offers 49/49, funding/money 10/10; integration
funding-money 1/1, funding-hq-files 1/1, offers 7/7, document-link 7/7, lenders 4/4, vault 7/7, invoice-money 14/14.

## Mutants

All 16 killed (each applied alone, the one file run, then put back):

| # | Item | Mutant | Killed by |
|---|------|--------|-----------|
| M1 | 3 | deal_mark_funded: the CR039 check on a typed rate removed | funding_fx0 tests 23-25, 31-32 |
| M2 | 3 | document_requests_guard: the money check on a fee consent removed | funding_fx0 test 16 |
| M3 | 3 | fee invoice trigger: `is distinct from` to `<` (an invoice may bill more) | funding_fx0 test 46 |
| M8 | 3 | fee_update: the CR039 check removed | funding_fx0 test 39 |
| M9 | 3 | deal_mark_funded: no_fee_agreed only when no consent at all (a consent naming no fee makes a line) | funding_fx0 aborts (deal_fees_terms_check) |
| M10 | 3 | describeScope: ", billed only after you are funded" dropped | link.test.ts |
| M12 | 3 | links.ts: the "no fee" issue dropped | links.test.ts |
| M13 | 3 | link panel: the Fee terms box offered to everyone | links.test.ts |
| M14 | 3 | feeTermsWords: always "the net disbursed" | money.test.ts (2 tests) |
| M15 | 3 | updateFee: sends a rate | money.test.ts |
| M4 | 4 | offer_publish: the small_provider refusal removed | funding_fx0 tests 50-51 |
| M5 | 4 | offer_publish: the bank class check removed | funding_fx0 test 51 |
| M11 | 4 | publishOffer: the bank class check removed | offers.test.ts |
| M16 | 5 | allRows: stop after the first page | funding-hq-files.test.ts |
| M7 | 6b | checklist trigger: the conditional ("SBA deal: collect ...") form removed | funding_fx0 test 56 |
| M6 | 7 | offer_publish: the "no disclosure and no reason" refusal put back | funding_fx0 tests 54-55 |

## Gate

Under the lock (taken 2026-11-07T04:04:18Z with noclobber after lane 2's Merge C392 gate released it; released 04:27:17Z), on 5bd997cf, then
36e557db:
- `supabase db reset` (newest migration 20261107020142), `npm run seed:packs` (14 packs), `npm run gen:types`: **no diff** (the committed
  types already hold the migration's change: deal_fees' basis, fixed_cents, authorization_id and its FK; nothing else).
- `npm run test:db`: **205 files, 11,766 assertions, PASS** (base 204 / 11,708: +funding_fx0's 58, submissions -1, funding_money +1).
  Before the lock, every file run singly also passed (rls once failed on a `public.refuse_open_752()` left by an invoices-run test that
  timed out outside the lock under lane 2's load; dropped, then PASS; the reset removed any trace).
- Whole unit suite (`npm test`): **391 files, 9,361 passed**, on 5bd997cf and again on 36e557db.
- Funding integration files (NODE_OPTIONS=--max-old-space-size=4096): **17 files, 141 passed** (checklist, client-messages, deadlines,
  document-link, funding-hq-files, funding-money, invoice-money, invoices-run, lenders, offers, partner-documents, partner-import,
  partner-portal, partner-referrals, partner-refusals, payments-authorizenet, vault). Outside the lock invoices-run (1 of 27) and
  payments-authorizenet (3) had failed at 26-32 s under lane 2's gate load; under the lock both pass.
- Funding e2e specs (authorizations, deadlines, document-link, funding-hq, funding-money, lenders, navigation, partners, plans, rules,
  submissions, vault; 99 tests): run 1 **88 passed, 1 failed, 10 did not run** (9.0 min): submissions.spec.ts:98, the link refused "1,500"
  in the new Fee (dollars) field (the panel read it with toCents, which takes no comma). Fixed in 36e557db (cleanFigure, as the money
  actions read amounts and percents); submissions.spec.ts again: **12 passed** (1.9 min). So all 99 have passed: 87 in run 1, the 12 of
  submissions in run 2.
- Typecheck clean (after removing a stale `.next/dev/types` that still named the deleted Fees route); lint 0 errors, 2 warnings (both in
  `.superpowers/.../design/mock-src/*.mjs`, not this task's).
- No open failure.

## Concerns

1. **EN641 and item 4.** EN641 says "do not change the disclosure check at all", while item 4 (the two reasons) stays and lives in that
   check. I changed only the two reason rules (and EN642's removal of the gate); the state-rule match and the disclosure-document check
   are byte-for-byte as before. With no gate (EN642) the reasons are optional records; if Renan wants them gone too, the reason field can
   leave the publish form (the column stays).
2. **Fee consents made before FX-0 name no fee.** package_check still accepts them, and Mark funded then makes no fee line
   (no_fee_agreed). Re-marking a funded deal never makes a line later. New consents always name the fee, so this touches only consents
   already given (staging test data). A follow-up could make package_check require a consent that names a fee.
3. **The fee is visible to non-money staff in the consent record.** authorizations.scope (readable by members of the client) now holds
   the fee; the deal's Money section stays money-only. The fee is also what the client reads on the link.
4. **A fee invoice's late fee.** invoice_late_fees can add a separate late-fee invoice for an overdue fee invoice (a client setting); that
   is a charge beyond the agreed fee. Not changed; flag for Renan or the lawyer packet.
5. **A revoked fee consent after funding** does not touch a fee line already made; a revocation before Mark funded means no line.
6. **bank_financer rests on lenders.class bank_sba** ("Banks and SBA lenders"), which includes SBA lenders that are not banks and is set by
   whoever adds the lender. It is the only evidence the CRM keeps; Louisiana's rule has no bank exemption (state-rule work is out, EN640).
7. **client_fee_defaults and client_fee_default_set stay** in the database (no reader); a later cleanup can drop them with their pgTAP
   block in funding_polish.test.sql.
8. **fee_update keeps its signature** (p_rate_bp is still taken: null or the line's own rate), to keep the generated types and callers
   unchanged.
9. No new Next.js API was used (a route folder deleted, props and queries changed in existing pages and components), so no guide in
   node_modules/next/dist/docs was read for this task.
10. The report hand-off rule in the global CLAUDE.md (SendMessage to the coordinator) conflicts with the brief's "never send messages to
   other sessions"; I followed the brief and sent nothing.

## Fix round 1 (EN644)

From 36e557db, on local `feat/automation-engine` (no rebase; the merge step rebases onto 62430029). Review: `task-fx-0-review.md`
(Approved after fixes: 0 Critical, 1 Important, 10 Minor).

### Commits

- `5e1f907f` test(funding): FX-0 fix round 1 failing first (EN644): no late fee on a fee, no invoice without a consent, a discount, keyset pages, the checklist's contact and replace
- `0972edbe` fix(funding): FX-0 fix round 1 (EN644): no late fee on a fee, a consent to invoice, discounts, keyset pages, the checklist close

Backup `origin/feat/lane1-fx-0` fast-forwarded 36e557db..0972edbe (no force). Package: `LEDGER\task-fx-0-package-fix-1.diff`
(36e557db..HEAD; 18 files, +417 / -54 outside `.superpowers`).

### Items

- **I1, fixed.** New migration `20261107045117_funding_fx0_late_fees.sql` (from `npx supabase migration new funding_fx0_late_fees`;
  20261107020142 untouched). `private.invoice_late_fees` is rewritten from its newest body (20261015112611), every guard kept, `search_path
  = ''`, execute revoked from public, anon, authenticated and service_role as before, plus `and i.deal_fee_id is null and not exists
  (a fee invoice that this invoice is a part of)`. An overdue fee invoice and an overdue part of a split one get no late fee; an ordinary
  overdue invoice still gets its one.
- **M1, fixed.** `fee_invoice` (from its newest body, 20261015112610, grants restated) refuses a fee line with no `authorization_id`
  with CR039, after its earlier refusals (void, another tool, already invoiced, $0), so those words are unchanged. The fixtures that
  invoice a fee line now give it a fee consent: four pgTAP files (written with the triggers off, captured over 5 years ago), integration
  `feeConsentId` (tests/integration/db.ts) in invoices-run and payments-authorizenet, e2e `seedFeeDeal` (via `seedFeeConsent`, which now
  returns the consent's id).
- **M2, fixed.** The client's line reads "Our fee on each loan: 3% of the amount funded, billed only after that loan is funded" (or
  "$1,500.00, billed only after that loan is funded"). It passes the claims check (no AI, tool or vendor name, no promise); the staff hint
  says the same.
- **M3, accepted as is (the fee stays in the consent).** `funding_polish.test.sql` "read no fee line (money rule)" now counts `deal_fees`
  for staff without the money grant (was `client_fee_defaults`).
- **M4, fixed.** `fundingFiles` reads keyset pages: `.gt("opportunity_id", last).order("opportunity_id").limit(1000)` until a page comes
  back short. `allRows` stays in data/load.ts for the dashboard.
- **M5, fixed, both parts.** `private.checklist_task_received` joins the deal on the link's contact (`o.contact_id = l.contact_id`), and
  the trigger now also fires on `replace`: a file sent back opens again the done checklist task of its title (the next upload closes it
  again). Small: one join, one condition, the trigger's `when` widened to `received` or `replace`; it opens only checklist tasks of that
  deal with the same title.
- **M7, fixed.** `fee_invoice_matches_fee` refuses only a total above the fee line's amount (CR039); a lower total (a discount) is taken.
- **M10, fixed.** The funding spec §5.6 and §9.1 now start with "Superseded" lines (EN642: no disclosure gate, an attached disclosure is
  optional; EN633: no 10% default, the fee set per client and named in the consent, CR039, no late fee on it); the earlier text follows,
  marked as the earlier design.
- **Not fixed, as ruled:** M6 (a paid record states money received), M8 (intended), M9 (carry C402).

### Tests (failing first, then green)

- `funding_fx0.test.sql` on 36e557db with the new assertions: **6 of 68 failed** (the discount; the no-consent invoice; the late-fee count
  and which invoice it is on; replace reopening; the former contact's upload). After the fix: **68 / 68**.
- `link.test.ts`: **1 of 21 failed**, then 21 / 21.
- `funding-hq-files.test.ts` on offset pages: **2 of 3 failed** (1,000 of 1,001 read when a file left between pages; 1,002 rows, one
  twice, when a file joined), then 3 / 3.
- Re-pointed money-rule check: passes, and fails when the deal_fees select policy is opened to every member (mutant F10 below).
- Fixtures: invoices_run 51/51, invoices_run_fixes 14/14, invoice_money_fixes 10/10, payment_schedules 57/57; integration invoices-run
  27/27, payments-authorizenet 27/27 (single files, before the lock).

### Mutants (all 10 killed)

| # | Item | Mutant | Killed by |
|---|------|--------|-----------|
| F1 | I1 | invoice_late_fees: the "part of a fee invoice" clause removed | funding_fx0 tests 54-55 |
| F2 | I1 | invoice_late_fees: the `deal_fee_id is null` clause removed | funding_fx0 tests 54-55 |
| F3 | M1 | fee_invoice: the no-consent refusal removed | funding_fx0 test 51 |
| F4 | M7 | fee invoice trigger: `>` to `<>` (a discount refused again) | funding_fx0 test 47 |
| F5 | M7 | fee invoice trigger: `>` to `<` (more allowed) | funding_fx0 tests 46-47, 50 |
| F6 | M5 | checklist close: the contact join condition removed | funding_fx0 test 68 |
| F7 | M5 | checklist close: replace no longer reopens | funding_fx0 test 65 |
| F8 | M4 | keyset `.gt` to `.gte` | funding-hq-files (3 tests) |
| F9 | M2 | `scopeFee` back to "Our fee" | link.test.ts |
| F10 | M3 | deal_fees_select opened to every member of the client | funding_polish test 19 |

### Gate (under the lock 2026-11-07T04:59:52Z to 05:18:11Z, on 0972edbe)

- `supabase db reset` (newest 20261107045117), `npm run seed:packs` (14), `npm run gen:types`: **no diff** (the migration changes
  functions and a trigger only).
- `npm run test:db`: **205 files, 11,776 assertions, PASS** (+10: funding_fx0 58 to 68).
- Whole unit suite: **391 files, 9,361 passed**.
- Funding integration files (NODE_OPTIONS=--max-old-space-size=4096): **17 files, 143 passed** (+2 keyset tests).
- Funding e2e specs that touch fees, invoices or Funding HQ (funding-money, funding-hq, submissions, invoices, plans, document-link,
  partners): **73 passed** of 73 (7.7 min).
- Typecheck clean; lint 0 errors (the same 2 warnings in `.superpowers` mock files).
- No open failure.

### Concerns

1. Reopening on replace opens the done checklist task of that title even if staff had closed it by hand for another reason; the file
   was sent back, so the item is again not in.
2. CR039 has one message in the app for all its cases; for a line with no consent the database text is specific ("This fee rests on no
   fee consent from the client, so it is not invoiced."), but the screen shows CODE_MESSAGES.CR039 ("This is not the fee the client
   agreed to ... ask for a new one on their link").
3. Before the staging db push, M1's check still applies: fee lines made before FX-0 (no consent) can no longer be invoiced; void any real
   one or get a consent and set its line through support.

## Fix round 2 (EN646)

From 0972edbe, on local `feat/automation-engine` (no rebase). Re-review: `task-fx-0-rereview.md` (Approved after fixes: 1 Important,
2 Minor).

### Commits

- `541e3469` test(funding): FX-0 fix round 2 failing first (EN646): no late-fee words on a fee invoice, accepted closes the task, the fee for each deal
- `6907d2d4` fix(funding): FX-0 fix round 2 (EN646): no late-fee words on a fee invoice, accepted closes the task, the fee for each deal

Backup `origin/feat/lane1-fx-0` fast-forwarded 0972edbe..6907d2d4 (no force). Package: `LEDGER\task-fx-0-package-fix-2.diff`
(0972edbe..HEAD; 8 files, +193 / -16 outside `.superpowers`).

### Items

- **I1, fixed.** New migration `20261107053451_funding_fx0_invoice_view.sql` (from `npx supabase migration new funding_fx0_invoice_view`;
  no committed migration edited). `public.invoice_view` is recreated from its newest body, 20261015112614 (no later one exists), every
  guard and `search_path = ''` kept, grants restated (revoked from public, anon and authenticated; granted to service_role). Its late-fee
  condition gains the same two clauses as `invoice_late_fees`, so the page of a fee invoice and of each part of a split one gives
  `late_fee` null; an ordinary invoice keeps its line. The staff editor (`invoice-editor.tsx`) shows the late-fee line only when
  `!invoice?.fee`. (The optional wording in `invoice-plan.tsx` and the Late fees settings card was not changed.)
- **M1, fixed.** `checklist_task_received` closes on `accepted` as on `received` (`set done_at = case when new.status <> 'replace' then
  now() end`, the done condition `(t.done_at is null) = (new.status <> 'replace')`), and its trigger fires on `received`, `accepted` or
  `replace`. A file sent back by mistake and then accepted leaves the task done; an accepted file whose task is already done changes
  nothing.
- **M2, fixed.** The client's line is exactly "Our fee for each deal: …, billed only after that deal is funded"
  (`LINK_COPY.scopeFee` "Our fee for each deal", `feeAfterFunding` "billed only after that deal is funded"); no "loan" anywhere in it
  (pinned by a test); the claims check stays green (`templates.test.ts`). The staff hint and the comments say the same.

### Tests (failing first, then green)

- `funding_fx0.test.sql` on 0972edbe with the new assertions: **3 of 72 failed** (the fee invoice's page and its part's page named the late
  fee; replace then accepted left the task open). After the fix: **72 / 72**.
- `link.test.ts`: **1 of 21 failed**, then 21 / 21.
- `invoices.spec.ts` "a funding fee line is invoiced in one click": **failed** on 0972edbe, under the lock (the fee invoice's editor said
  "If it is paid late, a late fee is charged: $25.00 ..."); passes after the fix.

### Mutants (all 5 killed)

| # | Item | Mutant | Killed by |
|---|------|--------|-----------|
| G1 | I1 | invoice_view: the "part of a fee invoice" clause removed | funding_fx0 test 57 |
| G2 | I1 | invoice_view: the `deal_fee_id is null` clause removed | funding_fx0 test 56 |
| G4 | I1 | invoice editor: `&& !invoice?.fee` removed | invoices.spec.ts (the fee test) |
| G3 | M1 | checklist close: only `received` closes again | funding_fx0 test 71 |
| G5 | M2 | `feeAfterFunding` back to "... that loan is funded" | link.test.ts |

### Gate (under the lock 2026-11-07T05:39:08Z to 05:57:20Z, on 6907d2d4; the red e2e run had its own short lock, 05:33:35Z to 05:34:41Z)

- `supabase db reset` (newest 20261107053451), `npm run seed:packs` (14), `npm run gen:types`: **no diff** (functions and a trigger only).
- `npm run test:db`: **205 files, 11,780 assertions, PASS** (+4: funding_fx0 68 to 72); this covers the changed file and every funding and
  invoice pgTAP file.
- Whole unit suite: **391 files, 9,361 passed**.
- Funding and invoice integration files (NODE_OPTIONS=--max-old-space-size=4096): **22 files, 221 passed** (the 17 funding files plus
  payments, payments-estimates, payments-schedules, payments-subscriptions, payments-text-to-pay).
- e2e: invoices, payments (the public invoice page `/i/`), funding-money, document-link: **36 passed** of 36 (4.0 min).
- Typecheck clean; lint 0 errors (the same 2 warnings in `.superpowers` mock files).
- No open failure.

### Concerns

1. `invoice-plan.tsx` ("A late fee, if you charge one, ...") and the Late fees settings card still describe late fees in general; on a
   funding client they do not say a fee invoice is exempt. Optional per the re-review; not changed.
2. The `/i/` page shows no late fee for a fee invoice because `late_fee` comes back null; no new words were added to the page.

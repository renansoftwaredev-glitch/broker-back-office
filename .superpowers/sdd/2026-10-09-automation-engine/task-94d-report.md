# Task 94d report: partner portal, commissions and payouts

**Status: DONE_WITH_CONCERNS**

Lane 2, branch `feat/lane2d`, on 714f008e. Not pushed. I ran `npx supabase db reset`, then `seed:packs` and `demo:seed`, before the work, and `npm run demo:reset` at the end.

| Commit | Subject (short) |
|---|---|
| 526e07f3 | feat(db): partner commissions and payouts: rates, lines from paid fees, reversals, approvals, the payout gate, the partner's earnings |
| 037520d5 | feat(engine): "Partner commission earned" trigger |
| a80d237a | feat(engine): staff Commissions page, the partner's Commission card, the Documents column, the partner's Earnings page and statement |

## Step 1: spec and mockups (before the code)
- **Spec:** new **§11 "Task 94d"** in `design/partner-portal-spec.md`. It covers the data, when a line is made, the functions and the payout gate, and the screens.
- **Mockups:** made with impeccable in Operate mode, in the existing Ink and Brass look.
  - Source: `design/mock-src/partners-94d.mjs`.
  - HTML: `design/mock-staff-commissions.html`, `mock-staff-partner-commission.html`, `mock-partner-earnings.html`, `mock-partner-earnings-empty.html`.
  - PNGs at 1440 and 390 px in `design/mocks/partners/`.
- **Design method:** the project has no PRODUCT.md, so the existing look was extended (as in 94c). Impeccable's interview step was not run, because no subagents or messages were allowed; the brief and the spec gave the direction. The design detector found nothing in any changed UI file (`[]`).

## What was built

### Database: `20261014233331_partner_commissions.sql`
**Tables.** `commission_rules`, `commission_lines` and `payouts`:
- Amounts are integer cents; rates are basis points.
- Only money holders can read them (`money_client_ids`).
- No member can write them directly; only the definers and the fee trigger write.
- Every insert, update and delete is audited by `private.audit_money` (rate, amount, status, payout; the reference is recorded as "changed").
- A payout's reference refuses sensitive numbers (`reject_sensitive`, CR020).

**Fee trigger: `private.commission_from_fee`.** It runs after a `deal_fees` row is inserted or its status changes, and it only reads the fee.
- **When a fee becomes paid:** if the deal's referral (`created` or `claim_approved`) belongs to a partner who **earns commission**, it makes one **pending** line. The amount is:
  - the partner's own rate, or else the program rate;
  - either a percent of `coalesce(paid_cents, amount_cents)`, rounded half up, or a flat amount.
- **Duplicates:** a unique index allows one earned line per referral, so a second event adds nothing.
- **When a fee is voided:** a line not yet paid becomes `void`. A paid line gets a pending **reversal** for minus its amount.
- **Engine event:** each new line emits `partner.commission_earned` with the partner's name and code only. There is no amount, because of EN10.
- **Lender money:** nothing here writes `deal_fees`, `commissions` or `lender_commission_rules`.

**Money definers.** Each one checks the money permission first and answers 42501 "client not found" to anyone without it, including for an unknown id (no oracle):
- `commission_rule_save`, `commission_rule_clear`. A rate for a partner who earns no commission is refused with **PD010**.
- `commission_line_approve` and `commission_line_void`.
- `payout_record`. It locks the partner, then checks the gate (**PD011**), then the lines: they must be this partner's, approved, in no payout yet, and add up to the total the person saw. The total must be above zero. Then it inserts the payout and marks its lines paid.

**Payout gate: `private.partner_on_file`.** It checks three things for the person who signs in now (the 94c carries):
- `agreement`: the agreement the partner needs now (with commission when they earn it, else without), from the program's **current** template, signed by that person's email. This means a revised commission template needs a new signature.
- `w9`: a W-9 signed by that email.
- `tin`: a taxpayer ID on the contact of that email.

**Partner and document reads.**
- `partner_documents_on_file(client)`: what is on file for each partner, with no money in it. Anyone who can reach the client can call it.
- `partner_earnings_read(code, session, month)`: service role only. It returns `earns`, `ready`, `owed_cents`, `paid_year_cents`, the lines (date, business as the partner typed it, kind, amount, status, paid on) and the payouts (date, total, method). No rate, fee, base, deal value or reference.
- `partner_session_read` was re-created from its only body (205810) to add `earns`.

**Grants and pgTAP registries.** Grants are restated and there are no overloads. send_gate, call_record and health_check were not touched. The registries in `access`, `rls`, `schema`, `sensitive_guard` and `partner_portal` were updated for the three new tables and the session key.

**Other database-related files.**
- `audit/labels.ts`: 9 labels for `money.commission_rules|commission_lines|payouts.*`.
- `CODE_MESSAGES`: PD010 and PD011.
- `database.types.ts`: regenerated.

### Engine
- `partner.commission_earned` is registered: the catalog entry (subject the deal; vars `partner` and `partner_code`), the picker under "Money" ("A partner earns a commission"), and the HandCoins icon.
- Nothing else in the engine changed. There is no pack template for this trigger.

### App
**Shared code.**
- `src/lib/partners/commissions.ts`: line words for partners (In review, Approved, Paid, Cancelled, Reversed) and for staff (To approve, …), rate words, what a payout still needs, the payout methods, the partner statement CSV (with a total) and the year-end CSV.
- `src/lib/payments/invoice-list.ts`: the existing CSV cell function is now exported as `csvCell`. Its behaviour is unchanged, and amounts are written raw so that a minus sign is not prefixed as formula text.
- `src/lib/actions/commissions.ts`: `saveCommissionRule`, `clearCommissionRule`, `decideCommissionLine`, `recordPayout`. Inputs are checked with zod, and percents and dollars are read from the digits (never floats).

**Staff screens.**
- **Commissions** (`/clients/<id>/funding/partners/commissions`, money holders only; anyone else sees one line saying so):
  - To approve (Approve / Cancel line).
  - Ready to pay, per partner, with the gate in words and "Record payout of $X".
  - After a payout, a status line from `?paid=<id>`, because the form disappears with its paid lines.
  - Payouts, with the total paid this year.
  - Program rate.
  - Year-end report: a GET form to `commissions/year-end` (CSV, money holders only, 403 otherwise).
- **Partner page:**
  - A **Commission** card for money holders: amount owed, amount paid this year, the gate in words, the rate (its own or the program's), "Set a rate for this partner" / "Use the program rate", the newest 50 lines, and a link to Commissions.
  - **94c carry:** after a change of person, the taxpayer ID row reads "Needs a new W-9: the one on file is from <former email>, not <current email>." and the last 4 and Reveal are hidden.
- **Partners list:** a **Documents** column (review deviation 8) showing "Ready for payouts", "Needs …", or "Agreement signed / not signed" for partners who earn no commission. Money holders also get a "Commissions" button in the header.

**Partner side.**
- A fifth portal link, **Earnings**, shown only to partners who earn commission (`session.earns`). At 390 px it uses five equal columns.
- `/partners/<code>/earnings` shows: what is waiting to be paid, what was paid this year, a statement filtered by month (prints without the navigation), "Download CSV" (`/earnings/statement`, using the session cookie), and the payments made. A note links to Documents while the gate is not met.

## Acceptance

| # | Where proven |
|---|---|
| (1) A 10% rate on a paid fee of $2,500.00 makes one pending line of $250.00, and a double event makes one line | pgTAP (one line; a second update makes nothing; a direct duplicate insert fails with 23505); e2e ($250.00 "To approve" after a seeded paid fee) |
| (2) A flat $300 rate makes $300.00 | pgTAP (the partner's own flat rate; a claim given credit too) |
| (3) A void after payout makes a −$300.00 reversal | pgTAP (`reversal:pending:-30000`; a void before payout cancels the line instead) |
| (4) No money permission: no rule, line or payout, and 42501 from every money definer | pgTAP (staff without the grant read 0 rows and get 42501 from save, approve and payout; another agency's owner gets 42501; aal1 with the grant gets 42501; an unknown line id or another client gets the same 42501) |
| (5) A payout's total equals its lines, and a line is in one payout only | pgTAP (55000 = sum of 2 lines; a second payout of the same line is refused; a wrong total is refused with "The lines changed…") |
| (6) No payout while the agreement or W-9 is missing | pgTAP (PD011 before anything is on file; PD011 with only the agreement and taxpayer ID; PD011 for a partner who earns no commission; PD011 after a change of person); integration (PD010 and PD011 answer 400 within 5 s); e2e (Commission card after a change of person) |
| (7) The partner's page and CSV contain no fee, rate, base or deal value | pgTAP (the JSON keys are exactly what is listed; the JSON text has no rate, fee, base, value, fee or deal amounts, or reference); e2e (Earnings text and the CSV checked for %, fee, rate, base, $2,500 / $25,000 / the deal value, and the reference) |
| (8) Every rate, amount and status change is audited | pgTAP (all six money.* actions present; the rate change keeps old, new and who; 3 approvals; 2 paid lines; the reference audited as "changed") |

## Tests (exact counts, lane-2 stack; unit and e2e were never run at the same time)

| Gate | Result |
|---|---|
| `npm run test:db` | 107 files, **5339** tests, PASS. New `partner_commissions.test.sql`: 81 |
| Unit (`npx vitest run`) | 211 files, **5044** tests, all passed. New `tests/unit/partners/commissions.test.ts`: 6 |
| `npm run test:int` | 56 files, **535** tests, all passed. `partner-refusals.test.ts` gained one test |
| typecheck | clean |
| lint | 0 errors. 1 warning, in the untracked `.superpowers/.../mock-src/partners.mjs` (not app code, not mine) |
| `npm run build` | OK. Lists `/clients/[clientId]/funding/partners/commissions`, `…/year-end`, `/partners/[code]/earnings` and `…/earnings/statement` |
| `gen:types` | no diff (regenerated in 526e07f3; a second run gave line endings only, and the tree is clean) |
| e2e partners + signing ×4 + design | **62/62** passed (partners 4, signing 18, design 40) |
| impeccable detector | `[]` |
| `npm run demo:reset` | done at the end |

**Tests seen failing first**
- `partner_commissions.test.sql` failed before the migration existed: `relation "commission_lines" does not exist`, 0 of 81 run.
- The first run after the migration failed one test ("a flat rate needs its amount": a null slipped through, giving a check-constraint error 23514 instead of 22023). The definer was fixed with `coalesce`.
- `labels.test.ts` failed before the 9 labels were added.
- `registry`, `gallery` and `trigger-picker` failed (6 tests) before the trigger was registered.
- The registry pgTAP files (`access`, `rls`, `schema`, `sensitive_guard`, `partner_portal`) failed (10 tests) until the new tables and the `earns` key were added to them.
- The first e2e run failed twice:
  - an ambiguous label ("Percent of the fee" was used for both the radio and the field; the field is now "Percent");
  - the taxpayer ID check was placed after the new agreement was sent (it now runs right after the change of person).
- **Written after the code, passed on the first run:** the integration PD010/PD011 test, and `commissions.test.ts` (written before the module, but first run only once the module existed).

## Screenshots
Saved to `design/built/94d/`, taken from the real e2e run:
- `staff-commissions-to-approve-1440/390`, `staff-commissions-ready-1440`, `staff-commissions-paid-1440/390`
- `staff-partner-commission-1440/390`, `staff-partner-new-person-1440` (the gate after a change of person), `staff-partner-tin-new-person-1440` (the "Needs a new W-9" row)
- `staff-partners-documents-1440`
- `partner-earnings-1440/390`

**Design pass.** One batched round over the screenshots at both widths. It found one issue, fixed in a80d237a: in the statement's status cell, the "Paid" chip and its date sat on different baselines.

## Deviations
1. **Lines are earned only when a fee is paid.** The review's "or on funded per rule" is not built (EN182 default; the brief says paid). No rule can choose funded.
2. **No amount in `partner.commission_earned`.** The review proposed one "for staff only", but run history is readable by staff without the money grant (EN10). The vars are the partner's name and code.
3. **No pack template for the new trigger.** The brief allows only the trigger registration.
4. **Rules are simplified:** the program rate plus one rate per partner. There is no pipeline, product or start/end date on a rule. A change applies to fees paid from then on.
5. **The payout gate also needs the taxpayer ID** on the current person's contact, in addition to the agreement and the W-9, because the year-end 1099 needs it.
6. **The gate's agreement must come from the program's current commission template.** After a template swap, partners must re-sign before their next payout. This matches the "Send a new one" logic on the staff card. The W-9 counts whatever its template.
7. **Partners see cancelled lines** (as "Cancelled") so their history is complete. The payout reference is never shown to them, only the method.
8. **The review's approvals queue and payout screen are one staff page, Commissions.** It is linked from Partners and from each partner's page.

## Concerns
1. **There is no way to undo a recorded payout.** A wrong payout cannot be corrected in the app; a `payout_void` would be the next step if needed.
2. **A claim given credit after its fee was already paid makes no line**, and neither does switching a partner from No to Yes after a fee was paid. Lines are made only when a fee becomes paid. Staff have no "add a line by hand" yet.
3. **A partner with only approved reversals** (net below zero) cannot be paid; those lines wait until more is earned. The staff page says so.
4. **The Commissions page loads at most 500 open lines and the newest 50 payouts.** The year's total comes from a separate query of that year's payouts (fine at today's volume).
5. **Release order for staging:** push `20261014233331_partner_commissions.sql` after 215625. No pack change, no environment change. Owners set the program rate on Commissions; until then, no lines are made.
6. **1099 threshold and form:** the year-end CSV gives totals and whether a taxpayer ID is on file. The 1099 rules are not assumed; add them to the lawyer and accountant packet.

## Final message

Status: DONE_WITH_CONCERNS

Commits on feat/lane2d (from 714f008e): 526e07f3 (db), 037520d5 (trigger), a80d237a (app). Not pushed.

Tests: test:db 5339/107 PASS (new 81); unit 5044/211; int 535/56; typecheck clean; lint 0 errors (1 warning in an untracked ledger mock); build OK; gen:types no diff; e2e partners + signing ×4 + design 62/62; detector []; demo:reset done.

Concerns:
- A recorded payout cannot be undone.
- No line for a fee paid before a claim is credited or before Earns commission is switched to Yes.
- A partner with only approved reversals (net below zero) waits for more earnings.
- The page loads at most 500 open lines and the newest 50 payouts.
- Staging: push 233331 after 215625.
- 1099 rules go to the accountant/lawyer packet.

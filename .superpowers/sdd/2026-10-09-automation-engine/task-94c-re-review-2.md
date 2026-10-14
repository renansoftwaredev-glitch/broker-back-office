# Task 94c re-review 2: fix round 2

Reviewer, 2026-10-14. Lane 2, `feat/lane2c`, commit c391bb0a on 52624b75. Read-only: `task-94c-fix-2-report.md`,
`task-94c-fix-2-package.diff`, and the lane-2 checkout at c391bb0a. I ran no tests. No migration or database change in this round.

## Verdict: Approved

R1 and R2 are fixed. The new helpers agree with the SQL, the database invariant (one open request per document and person) is still
enforced only by SQL, and the button is owners and admins only. Three Minor notes follow; none blocks.

## Checks

| Check | Result |
|---|---|
| R1: `neededTemplate` matches the SQL exactly | Pass. `src/lib/partners/documents.ts:164` gives: W-9 → `w9_template_id`; agreement → `agreement_template_id` when the partner earns commission, else `unpaid_agreement_template_id`; no program → null. This is the same as the `case` in `partner_document_send` (`20261014215625_partner_fix_round.sql`); null leads to PD003 in both. `sendPartnerDocument` (`src/lib/actions/signing.ts:491-493`) reads `earns_commission`, refuses a W-9 to a No partner with PD009 before reading any file, then hash-checks and takes link days from that template. The integration test proves the no-commission file is the one checked (a broken hash is refused) and that `template_id` on the request is the no-commission template. |
| R2: `canSendAgain` never allows what the SQL refuses | Pass, for the database. `documents.ts:178` returns true when: there is no request; the request closed unsigned; the signer email differs from the current sign-in email; or it is signed and its template differs from the needed one. An open request to the same person returns false, and so does a signed one on the needed template. A second open request to the same person stays impossible: SQL PD004 still refuses whenever the open request's contact is the contact resolved for the current email. The one case where the UI and SQL disagree is Minor 1, where the SQL refuses quickly with PD004. |
| Button is owners and admins only | Pass. `page.tsx:155` `powers.admin && sendable && template && !paused`; the action runs `requireClientAdmin`; the SQL runs `private.require_client_admin`. |
| Nothing new broke | Pass. `CLOSED` moved into the helper unchanged. The staff query adds `template_id` (RLS select as before). The e2e covers: no "Send a new one" while signed; change of person; both rows offer it; sending clears it on that row and names the new email. Unit (11), integration (6) and e2e (4/4) counts are reported. |

## Findings

### Critical
None.

### Important
None.

### Minor

1. **The button can show and then be refused when staff also edited the old contact's email.** `documents.ts:180` compares the signer email
   saved on the request with the sign-in email. The SQL instead checks the stored contact's current `email_key`.
   Failure: an open agreement to dana@old; staff fix the sign-in email to dana@new *and* edit that contact's email to dana@new. The card offers
   "Send a new one". The SQL keeps the same contact, sees its open request and refuses with PD004 ("…still waiting to be signed. Open it to send
   the link again, or void it first."). The answer is fast and clear, and no second open request is made. Carry → Task 92.
2. **A signed agreement offers "Send a new one" whenever its template id no longer equals the program's choice.** `documents.ts:181`.
   This includes:
   - a Yes → No switch (the no-commission version is offered);
   - an owner choosing a revised template;
   - the original template being deleted (`signing_requests.template_id` is set null on delete).

   Failure: after an owner swaps in a lawyer-reviewed template, every partner who signed the old one shows the button. It is only offered,
   never sent on its own, and a newer version is a fair reason to re-sign. Accept; Task 94d's payout gate should decide which signed
   version counts.
3. **An open agreement on the old template after a No → Yes switch shows no button.** Staff must void it on the request page first (the SQL
   refuses a second open one to the same person, consistently). The card does not say so. Carry → Task 92 (a one-line hint when an open
   request is not the needed template).

## Carries (unchanged plus new)
- Task 94d: the payout gate counts only an agreement signed from the commission template and a W-9 signed by the current person; it should
  also decide which signed template versions count (Minor 2). The Taxpayer ID row still shows the former person's value after a change of
  person (re-review 1, Minor 1).
- Task 92: re-review 1 Minor 2 (stale open request), this review's Minors 1 and 3.
- Accepted: re-review 1 Minor 3, this review's Minor 2.

Task 94c is approved for the lane-2 merge. Concern 2 (the `schema.test.sql` conflict with Task 97) and `gen:types` are handled at the merge,
per EN211.

# Task 94c re-review 1: fix round 1

Reviewer, 2026-10-14. Lane 2, `feat/lane2c`, commits 646ca996, 52624b75 on b03dd1ec. Read-only: `task-94c-fix-1.md`,
`task-94c-fix-1-report.md`, `task-94c-fix-1-package.diff`, EN211/EN212/EN212a/EN212b, `design/built/94c/`, and the lane-2 checkout
(function bodies diffed mechanically against their newest earlier bodies, with the error codes masked). I ran no tests.

## Verdict: Changes needed

Every item on the fix-round list is done and correct in SQL. Two new Important gaps sit in the app layer around the new no-commission
agreement and the re-send after a change of person. Both are small.

## Items checked

| Item | Result |
|---|---|
| EN211: six functions from their newest bodies | Pass. Masking the codes, `partner_program_save`, `partner_user_update` and `partner_link_issue` match `20261014173820` exactly. `partner_referral_submit` and `partner_claim_decide` match `20261014203040` exactly. `partner_add` differs only by `p_earns_commission` (insert and audit). The four 94c functions differ only by the intended I2/EN212 changes. |
| Grants restated, no overloads | Pass. All 11 are restated as before: staff functions to `authenticated` (revoked from public, anon, service_role); portal functions to `service_role`; `private.partner_document_state` revoked from all. Three signatures are dropped first: `partner_add` 5→6, `partner_documents_save` 3→4, `partner_document_state` 3→4. The only SQL caller of the dropped `partner_document_state` is `partner_documents_read`, re-created in the same file. TS callers use named arguments, and the new ones have defaults. |
| PD codes everywhere | Pass. `errcode = 'PT…'` remains only in the four committed migrations whose functions are replaced. pgTAP checks every `public`/`private` function. CODE_MESSAGES has PD001–PD009 and no PT entry. `signing.ts:527` uses PD001. The integration test asserts 400 with the code in under 5 s for each code. |
| I2: session-email checks | Pass in SQL. Case: `partner_users.email` is `lower(btrim())` by constraint, compared with `lower(signer.email)` and `contacts.email_key` (`lower(email)`). Whitespace in a contact email does not match, so access fails closed and a fresh contact is made. A partner with no contact: the state query finds no signer and reads `not_sent`/`closed` with no `signer_id`; `tin` is null; `partner_tin_save` gets `none` from the `not exists (… k.id = null …)` branch. The sign route refuses without a `signer_id`. Sam's pgTAP case covers read, save and send. |
| EN212/EN212b | Pass in SQL. `earns_commission` defaults to false (existing rows false; pgTAP). `partner_document_send` raises PD009 for a W-9 before any template lookup. `partner_documents_read` returns `w9` and `tin` null. `partner_tin_save` returns `none`. The sign route handles `!doc`. The Add form preselects No; the partner page shows the setting and edits it (owners and admins, audited). The unpaid starter text (`documents.ts:775-794`) says "does not pay you", with no pay clause and no W-9 or TIN mention (unit test). |
| I1: 390 px nav | Pass. Four equal columns, icon over a short word, the current tab marked (`portal-*-390.png`). Accessible names contain the visible words (WCAG 2.5.3). |
| Minor 1 wording | Pass ("On file. …"). |

## Findings

### Critical
None.

### Important

**R1. Sending the no-commission agreement checks the wrong template, or refuses.**
`src/lib/actions/signing.ts:484-502` (`sendPartnerDocument`) still reads only `agreement_template_id`/`w9_template_id`. The SQL
(`20261014215625_partner_fix_round.sql`, `partner_document_send`) sends `unpaid_agreement_template_id` to a partner who earns no commission.
Failure, two ways:
- An owner picks only "Partner agreement (no commission)", the common case, since every partner starts on No. The staff card shows "Send the agreement" (`page.tsx:136` uses the unpaid id), but the action refuses with PD003 "Choose the templates…".
- With both chosen, the action hash-checks the paid template's file (the M8 `TEMPLATE_CHANGED` guard) and takes `expires_in_days` from it. The unpaid template's file is then sent without its integrity check.

The e2e misses this because "Add the starter documents" sets all three templates.
Fix now: read `earns_commission` and pick the same template the SQL picks (`w9` / `agreement` / `unpaid_agreement`). Add an integration test: with only the unpaid template chosen, a No partner's agreement sends, and the unpaid file is the one checked.

**R2. A signed agreement or W-9 can never be sent again, so a change of person or a switch to Yes has no way forward.**
`page.tsx:137` and `:150`: the Send button shows only when the last request is closed (`CLOSED` = declined, voided, expired, paper asked). A signed request is none of these, and a signed request cannot be voided.
Failure, two ways:
- (a) Dana signed the agreement; staff make Sam the person. Sam's portal reads "Closed: ask … to send you a new one", but the staff card shows "Signed … by dana@…" with no Send button.
- (b) Northgate signed the no-commission agreement ("does not pay you… any payment would need a new written agreement"); an owner switches Earns commission to Yes. The card offers the W-9 but never the agreement with commission. Task 94d would then pay commission against a signed agreement that says no pay.

The SQL already allows both sends: PD004 blocks only an open request to the same contact.
Fix now: also show "Send a new one" when the last request's signer email differs from the current sign-in email, or when its `template_id` differs from the template the partner now needs (`agreement_template_id` vs `unpaid_agreement_template_id`). Add e2e or integration for (a) and (b). Carry to Task 94d: the payout gate counts only a signed agreement from the commission template and a W-9 signed by the current person.

### Minor

1. **The staff Taxpayer ID row reads the stored contact, which can be the former person's.** `page.tsx:60` filters by `partner.contact_id`. After Dana → Sam and before a new send, the card shows Dana's "EIN •••• 6789 On file" for a partner Sam now signs for. The "Signed … by dana@…" line beside it lets staff tell. Carry to Task 94d (with the R2 payout gate).
2. **An open request to the former person stays open after the new one is sent** (`partner_document_send` PD004 now looks at the same contact only). Dana can still sign her old emailed link. This is harmless: it lands on her own contact, and the partner points at Sam's request. Carry to Task 92 (void the stale open request when sending to the new contact).
3. **The no-commission starter's signing page keeps the paid version's title** (`documents.ts:828`: both are "Partner agreement"). The template name tells them apart; the signed PDF does not say "no commission". Accept, or add "(no commission)" to the title in the next touch.

## Fix-round 2 list
1. R1: `sendPartnerDocument` picks the template the SQL picks; integration test with only the unpaid template chosen.
2. R2: "Send a new one" when the signer email or the needed template changed; tests for the change of person and the No → Yes switch.

Carry to Task 94d: R2's payout gate and Minor 1. Carry to Task 92: Minor 2. Minor 3: accept.

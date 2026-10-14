# Task 94c fix round 1 report

**Status: DONE**

Lane 2, branch `feat/lane2c`, on b03dd1ec. Not pushed.

| Commit | Subject |
|---|---|
| 646ca996 | fix(db): partner refusals answer at once (PD codes in six functions), documents and the taxpayer ID follow the person signed in, and Earns commission (default no) with an agreement without pay (Task 94c fix round 1: EN211, I2, EN212, EN212b) |
| 52624b75 | fix(engine): Earns commission (default no) on Add partner and the partner page, the agreement without pay and no W-9 when no, the signer's own email on the staff card, plain "On file" wording, and four portal links that fit a phone (Task 94c fix round 1: EN212, EN212b, I1, I2, minor 1) |

Migration `20261014215625_partner_fix_round.sql` (`npx supabase migration new`). Every function in it was re-created from its newest body, which is named above each function. Grants are restated. There are no overloads: the three changed signatures are dropped first, and pgTAP counts one of each.

## Per item

### 1. EN211 + Minor 7: PT codes
- **Six functions, not five.** The new pgTAP check "no function raises a PT code" covers every function in `public` and `private`. On its first run it found `partner_claim_decide`, which also raises PT006. It is now re-created with the other five:
  - `partner_program_save`
  - `partner_add`
  - `partner_user_update`
  - `partner_link_issue`
  - `partner_referral_submit`
  - `partner_claim_decide`
- **New codes:**

  | Old | New | Meaning |
  |---|---|---|
  | PT001 | PD001 | no program yet |
  | PT002 | PD005 | not a funding client |
  | PT003 | PD006 | email already used |
  | PT004 | PD002 | partner paused |
  | PT005 | PD007 | 3 live sign-in links |
  | PT006 | PD008 | the program's pipeline is missing |
  | (new) | PD009 | no W-9 for a partner who earns no commission |

  CODE_MESSAGES has words for every PD code, and no PT entry is left. `signing.ts:527` now uses `message("PD001")`.
- **Proof:**
  - pgTAP: the live check above returns no function. `partner_portal.test.sql` now expects the PD codes.
  - New integration test `partner-refusals.test.ts` (3 tests). Each refusal is called the way the app calls it, and each must answer **400 with its code in under 5 s**. Covered: PD005, PD001 (on `partner_add` and on `partner_documents_save`), PD006 (on add and on user update), PD003, PD009, PD002 (on send and on link issue), PD007, PD008.
  - Grep: `errcode = 'PT###'` remains only in the four committed migrations whose functions were replaced. In `src`, `tests` and `scripts` it appears only in a comment.

### 2. Review I2: the person signed in
- **`partner_documents_read`** checks that the signer's email equals the session's email. If not, the document reads `closed` and no signer id is returned. The taxpayer ID shows only when the contact's `email_key` equals the session's email. A request with no signer for the current contact also reads `closed`.
  - `private.partner_document_state` was dropped and re-created with a `p_email` parameter.
- **`partner_tin_save`** returns `none` when the contact's email is not the session's.
- **`partner_document_send`** finds or makes the contact of the current sign-in email when the stored contact has another email. The stale contact is never changed. An open request to a former contact does not block the new person's request.
- **Staff card** names the email each request went to, taken from the request's signer: "Sent Oct 14, 2026 to …" or "Signed … by …".
- **pgTAP, Dana → Sam:**
  - Sam reads both documents as closed, with no taxpayer ID and no signer.
  - His taxpayer-ID save onto Dana's contact returns `none`.
  - A new W-9 goes to Sam's own new contact (source Partner), even though Dana's is still open.
  - The partner now points at Sam's contact. Dana's contact is unchanged.
  - Sam reads his W-9 as `to_sign`.

### 3. Review I1: 390 px tab bar
- Below 640 px the portal links are four equal columns: the icon over a short word (Home, Refer, Referrals, Documents). Each link keeps its full name as its accessible name (WCAG 2.5.3). From 640 px the links show as a row, as before.
- e2e, at 390 px on every portal page: every link is in the viewport, the current one has `aria-current="page"`, the page fits 390 px, and axe passes.
- Screenshots: `portal-home-390`, `portal-refer-390`, `portal-referrals-390`, `portal-documents-unpaid-390`, plus `partner-documents-390` and `partner-documents-done-390`.

### 4. Review Minor 1: wording
The staff taxpayer-ID row now reads "On file. Opening it needs a reason and a fresh code, and is logged." It no longer says where the number came from.

### 5. EN212 + EN212b: Earns commission
- **Data:** `partners.earns_commission boolean not null default false`. Existing partners are false; pgTAP checks that every fixture partner starts on no.
- **New `partner_set_commission`:** owners and admins only (staff get CR007); audited as `partner.commission_set` with the before and after values.
- **`partner_add`** takes `p_earns_commission` (default false).
- **Add partner form:** a required Yes/No choice, with No checked (e2e checks it).
- **Partner page:** "Earns commission" shows in Details, and "Change commission" lets owners and admins edit it.
- **When No:**
  - No W-9 is read, saved or sent; the database refuses a send with PD009.
  - The agreement goes from the new `partner_programs.unpaid_agreement_template_id`. `partner_documents_save` was dropped and re-created with a 4th template argument.
  - The partner's Documents page lists the agreement only, and its intro reads "Sign your partner agreement here."
  - The staff card shows the agreement only, with one line explaining why.
- **Starter templates:** there are now three: "Partner agreement (starter)", "Partner agreement, no commission (starter)" and "W-9 tax form (starter)". The no-commission version has no pay clause; a unit test checks that its text never mentions commission, a W-9 or a taxpayer ID. Settings has three selects.
- **Switching to Yes** shows the W-9 step: proven in pgTAP (Meridian) and e2e (Northgate).

## Tests (exact counts, lane-2 stack)
| Gate | Result |
|---|---|
| `npm run test:db` | 105 files, 5217 tests, PASS. `partner_documents.test.sql`: 69 (was 54) |
| Unit (`npx vitest run`) | 206 files, 4993 tests, all passed. `documents.test.ts`: 9 |
| `npm run test:int` | 56 files, 532 tests, all passed. New `partner-refusals.test.ts`: 3 |
| typecheck, lint | clean |
| `npm run build` | compiled |
| `gen:types` | no diff (regenerated in 646ca996) |
| e2e `partners.spec.ts` | 4/4 |
| e2e signing (4 specs) | 18/18 |
| e2e `design.spec.ts` | 40/40 |
| impeccable detector | `[]` |
| `npx supabase db reset`, `seed:packs`, `demo:seed` | done once while applying the changed migration |
| `npm run demo:reset` | done at the end |

Unit and e2e were never run at the same time.

**Tests seen failing first**
- `partner_documents.test.sql`, before the migration: `partner_documents_save(bigint, bigint, bigint, bigint) does not exist`, 0 of 74 planned ran. `partner_portal.test.sql` then expected the PD codes.
- After the first draft of the migration, test 4 ("no function raises a PT code") failed with `have: partner_claim_decide(bigint,bigint,boolean)`. That is how the 6th function was found.
- `partner-refusals.test.ts` was written after the database fix, so it was not seen red against PT codes. The hang it guards against was measured earlier with a probe on `partner_program_save` PT002: 53.8 s, then `fetch failed`. Its first run failed on its own fixture helper (void RPCs read as failures).
- The unit file's first run failed on a parse error in my own edit (a broken `"\n"` string). That was fixed before any assertion ran.

## Screenshots
`design/built/94c/` (refreshed from the final e2e run):
- Partner portal at 390: `portal-home-390`, `portal-refer-390`, `portal-referrals-390`, `portal-documents-unpaid-390`, `partner-documents-390`, `partner-documents-tin-refused-390`, `partner-documents-tin-saved-390`, `partner-documents-done-390`.
- Partner portal at 1440: `partner-documents-1440`, `partner-documents-done-1440`.
- Signing pages: `partner-sign-agreement-390`, `partner-sign-w9-390`.
- Staff: `staff-partners-documents-1440`, `staff-partner-documents-unpaid-1440`, `staff-partner-documents-1440`, `staff-partner-documents-390`.

## Notes
- `partner_add`'s new last argument has a default, so the 94a and 94b callers that pass five arguments still work. `partner_portal.test.ts` passes `earns_commission: false` because the action now requires it.
- A partner switched to No after a W-9 or taxpayer ID exists keeps both in the vault. They are hidden from the portal, not deleted.
- Lawyer packet adds: the no-commission starter agreement (`STARTER_TEXT.unpaid_agreement`).
- Spec §10.5 is added in the ledger: codes, the person signed in, Earns commission, the phone links and the wording.
- Carries from the review are unchanged: Task 92 gets minors 1 (source tracking), 2, 3, 4, 5 and 6 and Concern 3; Task 94d gets deviation 8.
- Release: push `20261014215625_partner_fix_round.sql` after `20261014212145_partner_documents_codes.sql`.

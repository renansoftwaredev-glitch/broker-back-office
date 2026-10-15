# Task 92-6 report: partner data and abuse carries (lane 2)

**Status: DONE_WITH_CONCERNS** (the concerns are small and listed below)

- Checkout: `AI CRM Platform Worktrees\lane2`, branch `feat/lane2f` (base 0bf08266).
- Commit: `09fc4dea` feat(partners): partner data and abuse carries (Task 92-6).
- Stack: `npx supabase db reset`, `seed:packs` and `demo:seed` were run first. Afterwards: `migration up` (local), `gen:types` and `npm run demo:reset`.

## Per-carry outcome

| Carry | Outcome | Where |
|---|---|---|
| C36: link spam uses up the partner's form count | Fixed. Each partner gets 20 an hour on the link and 20 an hour on the form, counted apart. Each address still gets 5 an hour on the link. | `partner_referral_submit` |
| C37: names have no sensitive-number check | Fixed. The app check `findSensitive` now runs on first, last and business names. In the database, three `reject_sensitive` triggers on `referrals` (first_name, last_name, business_name) refuse them with CR020. No function was re-created. | `referral-form.ts`, migration |
| C39: opt-out guard reads across purposes | Fixed. The guard now reads `and x.purpose = 'marketing'`. | `private.referral_consent` |
| C40: `owner_ip` means two things | Fixed. A new column `referrals.submit_ip` holds the submitter's address and is written on link submits. The 5-an-hour limit reads it. `owner_ip` is still replaced by the confirmer's address, as before. The new index `referrals_link_submit_ip_idx` replaces `referrals_link_ip_idx`. Unconfirmed link rows were backfilled. | migration |
| C42: record which TIN the partner gave | Fixed. A new column `partners.tin_value_id` (FK to vault_values, set null on delete) is set by `partner_tin_save`. `partner_documents_read` reads only that value. The portal never replaces a number of the same kind it was not given, and returns `on_file` instead. So a partner whose contact already holds a funding SSN can now give an EIN. Partners with a `partner.tin_saved` audit row were backfilled. | migration |
| C43: no throttle on the Sign route or the TIN action | Fixed. A new function `partner_portal_try` (service role only) keeps a counter on the session row (`partner_sessions.tries`, `tries_from`): 10 Sign or TIN posts per session in 15 minutes. It is called after the Origin and CSRF checks. On the 11th post, the Sign route goes to `?error=busy` ("Too many tries. Wait 15 minutes and try again.") and the TIN form shows the same words. | `documents-portal.ts` `portalTry`, sign route, `document-actions.ts`, documents page `NOTES.busy` |
| C44: SSN shape is 9 digits only | Fixed. The value must also match `^(?!000\|666\|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$`, the same rule as SQL `sensitive_kind`. This applies to both the vault and the portal. ITIN and EIN are unchanged. | `src/lib/vault/files.ts` |
| C45: a TIN can be saved after the W-9 was declined or voided | Fixed. `partner_tin_save` answers `not_ready` unless the W-9 is `to_sign` for this person (`private.partner_document_state`). | migration |
| C46: starter documents duplicate; a failure leaves an orphan | Fixed. Only slots with no live (not archived) template get a starter. Each new template is saved into the program as soon as it is made, so a second press adds nothing, and a failure part way leaves every made template chosen. The next press fills the rest. | `addPartnerStarterDocuments` |
| C47: the partner's contact fires `contact.created` | Fixed. The `engine_contact_created` trigger was re-created with `and new.source is distinct from 'Partner'`. The function is unchanged, and the tag events on insert are skipped with it. | migration |
| C48: a portal upload is logged as "Client link" | Fixed. A new column `vault_access_log.source` (check: `partner_portal`) is set by `partner_tin_save`. `vault_access_page` was re-created with `source` (dropped first because its return type changed; grants restated). The access log shows "Partner portal". Old log rows were not backfilled (see concerns). | migration, `access-log.ts` |
| C49: a former person's open request stays open | Fixed. When the open request belongs to another contact, `partner_document_send` voids it through `public.signing_void` (audited `signing.voided`; reason "Sent again to the partner's new person."). An open request to the same contact still raises PD004. | migration |

Re-created from their newest bodies:
- `private.referral_consent`: newest body in 20261014205813.
- `partner_referral_submit`, `partner_document_send`, `partner_documents_read` and `partner_tin_save`: newest bodies in 20261014215625.
- `vault_access_page`: newest body in 20261010180450.

Each body was copied mechanically, with asserted string replacements, by a script in the scratchpad. Signatures are unchanged except for `vault_access_page`'s return type. Grants are restated and there are no overloads; pgTAP counts one function of each. `send_gate`, `call_record` and `health_check` were not touched.

## Tests

Seen failing first:
- **pgTAP** (`partner_carries.test.sql`): with the migration not yet written, the file stopped at `partner_portal_try` not existing. Run in parts, it showed these failures before the fix:
  - C47: 2 events, wanted 0.
  - C49: status `sent`, wanted `voided`; 0 audit rows, wanted 1.
  - C45: `on_file`, wanted `not_ready`.
  - C42: tin `ssn`, wanted null; `on_file`, wanted `saved`. The `tin_value_id` column did not exist.
  - C40: `{.2,.2}`, wanted `{.1,.2}`; the limit gave `{ok×5}`, wanted `…limited`.
  - C36: the form gave `limited`, wanted `ok`.
  - C37: three "no exception, wanted CR020".
  - C39: an extra `email marketing granted` row.
- **Unit:**
  - `files.test.ts`: 6 SSN cases (000-, 666-, 900-, 999-, group 00, serial 0000) were accepted.
  - `referral-form.test.ts`: the names case failed.
  - `access-log.test.ts`: "Partner portal" failed.
- **Integration** (`partner-documents.test.ts`):
  - C46: a second press returned new ids.
  - C43: the 11th Sign post went to `/s/…` instead of `?error=busy`.

Gate, each run once on the final code:
- `npm run test:db`: 121 files, 5,988 tests, PASS.
- Unit (`vitest run`): 222 files, 5,229 tests passed.
- Integration (`test:int`): 70 files, 634 tests passed. The first full run had 1 failure, in `vault.test.ts`: its staff "replace" step used `987-65-4321`, which C44 now correctly refuses as an SSN shape. I changed the test value to `234-56-7890` (the test checks the permission refusal, not the shape). The file then passed 6/6, and a second full run passed 634/634.
- Typecheck: clean.
- Lint: 0 errors. The 2 warnings are in the untracked `.superpowers/.../design/mock-src`, not mine.
- Build: compiled.
- `gen:types`: no diff on a re-run; the committed types include the new columns and function.
- E2E: partners, design, signing, signing-fields, signing-handoff, signing-signer, signing-signers and signing-write, **71 passed** (6.2 min). The dev server logged "aborted" stream noise; no test failed.
- `npm run demo:reset`: done.

Existing tests changed:
- `partner_referrals.test.sql`: the "20 per partner per hour, form and link together" case now asserts the form alone: 19 more fit and the 21st form post is refused. The rule changed (C36).
- `partner_documents.test.sql`: one description now says Dana's open W-9 is voided (C49).
- `vault.test.ts`: the test value above.

## Deviations
- **C43 counter.** The counter sits on the `partner_sessions` row, not a tries table as the review suggested. It is one atomic update with nothing to trim (marked `ponytail:` in the migration).
- **C42 replace rule.** The portal answers `on_file` for a kind already in the file that the partner did not give. Before, it answered `on_file` whenever any SSN or EIN was on the contact. It never overwrites a staff-held number.
- **C37 database guard.** In SQL this is triggers on `referrals`, not explicit calls in the function. They are not added to `companies.name` or `contacts` names (their wider guard is 92-3's area).

## Concerns
1. **C48 old rows.** Log rows written before this migration still say "Client link". There is no production data yet, and a safe backfill could not tell a client-link save from a portal save on the same value.
2. **Staff copy after a second press (for 92-7).** After a second "Add the starter documents" press, the staff status line still says "were added as templates and chosen" even when nothing was added (`partner-forms.tsx:629`).
3. **Payout gate (for 92-7 or 94d follow-up).** `private.partner_on_file` (the payout gate) and the staff Taxpayer ID card still count any SSN or EIN on the contact. They do not yet use `tin_value_id`. Using `partners.tin_value_id` would show which number the partner gave.
4. **Two presses at once.** Two "Add the starter documents" presses at the same moment could both fill an empty slot (the button is disabled while busy; noted in the code).
5. **Confirmation-email spam (checked, no change).** The double opt-in spam watch item with C36 needs no change. A repeat link post to the same address finds the contact the first post made, so it becomes a claim and sends no second confirmation email. Each address gets at most one confirmation, plus the 5-per-address and 20-per-partner-link hourly limits.
6. **Shared `unknown` bucket (not changed here).** A request with no `x-forwarded-for` still lands in one shared `unknown` per-address bucket. This is the existing go-live item (C13).

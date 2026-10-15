# Task 92-6 review: partner data and abuse carries (lane 2)

- Checkout: `AI CRM Platform Worktrees\lane2`, branch `feat/lane2f`, commit `09fc4dea` on `0bf08266`.
- Migration: `supabase/migrations/20261015180740_partner_carries.sql`.
- Read-only review. Nothing was run, edited or committed.
- Read: the migration, the app diff, the tests, the plan rows, the report, the source reviews (94b review m2 and m9, 94b re-review 1 #1 and #2, 94c review m1 to m6 and concern 3, 94c re-review 1 m2), and Rulings EN209 to EN212b.

**Verdict: Changes needed.** No Critical findings. There are 2 Important findings: the C42 rule can leave a partner unable to sign their W-9, and the C47 skip also hides real leads.

## Checked and clean

- **Function bodies.** Each re-created function was diffed against its newest body. Only the described changes are there:
  - `partner_referral_submit`, `partner_document_send`, `partner_documents_read` and `partner_tin_save`: newest bodies in 20261014215625. No later migration re-creates them; I checked every migration up to 20261015162206.
  - `referral_consent`: from 20261014205813.
  - `vault_access_page`: from 20261010180450. It is dropped and re-created because its return type changed.
  - `engine_contact_created`: the trigger is the original (after insert, for each row, `imported_at is null`) plus the new condition. Its function was not touched.
- **Grants.** Every grant is restated as before:
  - `referral_consent`: no role can run it directly.
  - `partner_document_send` and `vault_access_page`: authenticated only.
  - The 3 portal functions and the new `partner_portal_try`: service_role only.
- **No overloads.** pgTAP counts one function of each (`partner_carries.test.sql:89`).
- **Untouched.** `send_gate` is only called (`:181`). `call_record` and `health_check` do not appear.
- **Lane 1.** Since 0bf08266, lane 1 has added no migration that touches these objects.
- **C36 and C40 (rate limits).**
  - The per-partner count is filtered by `source` and runs under the partner row's `for update` lock, so link spam no longer uses up the form's count.
  - The per-address limit reads `submit_ip`. Only the two inserts write that column, and the confirm step never changes it, so a confirmer's address can no longer clear the submitter's count.
  - The new partial index matches the query.
  - Staff and partners cannot delete referrals (service_role only), so a count cannot be reset.
  - Remaining bypass: a forged or missing `x-forwarded-for` (C13, already on the go-live list).
- **C37 (names).**
  - The app's name check now uses `findSensitive`.
  - The database has 3 `reject_sensitive(col)` triggers. The trigger function is generic (`tg_argv[0]`), and only changed values are checked on update.
  - A refusal raises CR020, which PostgREST returns quickly as a 400 (EN211 does not apply).
- **C39 (consent).** The guard reads only marketing rows, which narrows it. Nothing in this task records consent: C47 and C49 write none, and the backfills touch no consent rows.
- **C42 (which taxpayer ID).**
  - The foreign key is `(client_id, tin_value_id) → vault_values (client_id, id)` with `on delete set null (tin_value_id)`, so the column can never point at another client's value.
  - Staff have no write privilege on `partners` (`20261014205810:105-108`). Only `partner_tin_save` sets the column, always to a value on the partner's own contact.
  - Another partner's value: `partner_users` has a unique `(client_id, email)`, and both read and save require the contact's email to equal the signed-in email. A stale `tin_value_id` (after a change of person) is filtered out by `v.contact_id = x.contact_id`.
- **C43 (portal throttle).**
  - `partner_portal_try` is one atomic `UPDATE … RETURNING`, and the row lock serialises concurrent posts.
  - `RETURNING` reads the new count, and a null `tries_from` starts a fresh window.
  - It runs after the Origin and CSRF checks. A dead session gets null, and the caller then goes to sign-in.
  - Only service_role can run it.
- **C44 (SSN shape).**
  - The regular expression matches the SSN part of SQL `sensitive_kind`.
  - EIN (any 9 digits) and ITIN are unchanged, so no valid EIN is refused.
  - Only the two input paths call `normalizeVaultValue` (`actions/vault.ts:114`, `document-actions.ts:35`). Stored numbers are never checked again.
- **C45 (W-9 must be waiting).** The save reads `partner_document_state(...) = 'to_sign'`, which is the signer row's status. `signing_stop` sets every unsigned signer to `voided` when a request is voided, so a voided or declined W-9 reads `closed`. A save racing a void writes, at worst, one harmless save.
- **C46 (starter documents).**
  - Only empty or archived slots are filled, and the choice is saved after each template is made. A second press adds nothing, a failure part way leaves no unchosen template, and the client's own chosen templates are never overwritten.
  - `partner_documents_save` accepts null slots.
  - Two presses at the same moment: accepted, as the report's concern 4 says. The button is disabled while it works.
- **C48 (log source).** The `source` column has a check constraint. The access log reads "Partner portal". The HQ burst panel counts only opens, and the portal never opens a value. Old rows keep "Client link": accepted, since there is no production data.
- **C49 (former person's request).**
  - The partner row lock serialises sends.
  - `signing_void` needs MFA (aal2), as `signing_create_from_template` already did, so no new refusal appears. It is audited, and its reason is shown only on the staff request page.
  - The former person's portal reads the voided request as `closed`.
- **Partners never see amounts or reasons.**
  - The void reason is staff-only.
  - "On file" and "busy" show no number.
  - Nothing new reaches `partner_earnings_read`.

## Critical

None.

## Important

**I1. C42 leaves a partner with no way to sign the W-9 when their funding file already holds the same kind of number.**
- Where:
  - `20261015180740_partner_carries.sql:329-335`: `v.kind = p_kind` makes the save answer `on_file`.
  - `:280-284`: the read now answers `tin` null.
  - `src/app/(public)/partners/[code]/documents/[kind]/sign/route.ts:27`: the W-9 opens only when `docs.tin !== null`.
  - `supabase/tests/partner_carries.test.sql:160` asserts the `on_file` answer as intended.
- Why there is no way out: `vault_values` allows one value per (contact, kind) (`vault_values_client_contact_kind_key`), and staff cannot set `tin_value_id`.
- Failure:
  1. A past funding client, a sole proprietor with no EIN, becomes a partner. Their contact holds the SSN from the funding application.
  2. The portal asks for a taxpayer ID. They choose SSN and get "A taxpayer ID is already on file. To change it, contact X."
  3. The page still asks for the number, and Sign on the W-9 goes to `?error=closed`.
  4. Staff cannot fix it from any screen: a vault replace keeps `tin_value_id` null.
  5. The W-9 can never be signed, so the partner can never be paid.
- This is a regression: before 92-6, this partner saw "On file (SSN)" and could sign.
- Fix: in `partner_tin_save`, when the only blocker is a same-kind value the partner did not give and `p_last4` equals that value's `last4`, set `tin_value_id` to it.
  - Write a `partner.tin_saved` audit row with `{"kind", "matched": true}` and a `partner_portal` log row with action `confirm`, or reuse `replace`. Do not touch the ciphertext, and return `saved`.
  - When the last 4 digits differ, keep `on_file` and change the wording to "A different SSN is on file for you. Contact X." Say "EIN" when the kind is EIN.
  - A full comparison would be stronger: the app decrypts the stored value and compares it to the typed one. That is heavier; the last-4 rule is enough, because the contact is already matched to the signed-in email.
  - Tests:
    - pgTAP: the SSN on file plus a matching last 4 gives `saved`, the portal reads `tin = 'ssn'`, and the ciphertext is unchanged.
    - pgTAP: a different last 4 gives `on_file`.
    - Integration: the W-9 Sign opens after the match.

**I2. C47 skips `contact.created` for every contact whose source is exactly "Partner", including real leads that staff or imports label that way.**
- Where:
  - `20261015180740_partner_carries.sql:48-50`: `new.source is distinct from 'Partner'`.
  - `contacts.source` is free text: `src/lib/actions/contacts.ts:18` (`source: optionalText(100)`), and leads from other paths carry whatever source they are given.
- Failure:
  1. A broker's staff add a lead that a referral partner sent by phone and type Source "Partner". That is the natural word for it.
  2. The "New contact" speed-to-lead workflow and any "Tag added" workflow on the lead's tags never start.
  3. No error is shown, and the lead waits unseen.
- Fix: mark the partner's own contact with something only the database can set.
  - `partner_document_send` (`:241-245`) calls `perform set_config('trifecta.partner_contact', 'on', true)` just before its insert and `set_config('trifecta.partner_contact', '', true)` right after it.
  - The trigger condition becomes `new.imported_at is null and coalesce(current_setting('trifecta.partner_contact', true), '') <> 'on'`.
  - Tests:
    - pgTAP: a staff insert with `source = 'Partner'` still emits `contact.created`.
    - pgTAP: the partner's contact still emits nothing.

## Minor

**m1. The C42 backfill can record a number the partner never gave.**
- Where: `:36-40`. It picks the newest SSN or EIN on the partner's current contact by `updated_at`.
- Failure: a partner gave an EIN through the portal, and later staff updated the contact's funding SSN. The backfill picks the SSN as "the one the partner gave". The same happens after a change of person (Dana → Sam): the backfill looks at Sam's contact for Dana's save.
- Fix: match the kind in the newest `partner.tin_saved` audit row (`a.new_data ->> 'kind'`; the audit stores it). Or accept, if staging holds no partner taxpayer IDs. There is no production data.

**m2. The SSN shape refusal reads as a length error.**
- Where:
  - `src/lib/partners/document-actions.ts:36`: "Enter the 9 digits of the number."
  - `src/lib/actions/vault.ts:95`: "Enter the 9 digits of the SSN".
- Failure: someone types `912-34-5678`, an ITIN, as an SSN. They typed 9 digits, so being told to "enter the 9 digits" confuses them.
- Fix (copy only):
  - Portal: "That is not a valid SSN. Check the number." An ITIN in the portal stays the lawyer-packet question (plan line 235).
  - Vault: "That is not a valid SSN. An ITIN starts with 9: choose ITIN."

**m3. C49: the former person can finish signing between the read and the void.**
- Where: `:250` reads the open request without a lock, and `signing_void` then raises SG005 "This document can no longer be signed."
- Failure: staff press Send while Dana is finishing her signature. Staff see that error on a send, and a retry works.
- Fix: one word, add `for update` to the `:250` select. Under read committed, Postgres then checks the status again, so a signed request is no longer seen as open.

**m4. The C43 counter starts again at every new sign-in.** Each sign-in deletes the session and makes a new one (`20261014205811:24-25`), so `tries` returns to 0.
- **Accept.** Each new session costs an emailed link and is bounded by `partner_sign_in_tries`. The source review asked for a limit per session.

**m5. A database error from `portalTry` is thrown outside the Sign route's `try`, so the person sees a 500 instead of `?error=retry`.**
- Where: `route.ts:23`, the same as the `partnerDocuments` call on `:24`.
- **Accept.** It matches the existing pattern.

## Rulings on the report

| Item | Ruling |
|---|---|
| Deviation: C43 counter on the session row | Accept. It is atomic and has nothing to trim (m4). |
| Deviation: C42 replace rule | Accept the "never overwrite a staff-held number" rule, but fix its dead end (I1). |
| Deviation: C37 as triggers; not on company or contact names | Accept. The wider guard belongs to 92-3. |
| Concern 1: C48 old rows | Accept (no production data). |
| Concern 2: staff copy after a second press | Carry → 92-7, as the report says. |
| Concern 3: the payout gate and the staff Taxpayer ID card ignore `tin_value_id` | Carry → 92-7 or a 94d follow-up. Once I1 is fixed, they should read `tin_value_id`. |
| Concern 4: two presses at once | Accept. |
| Concern 5: confirmation email spam | Agree. No change needed. |
| Concern 6: shared `unknown` bucket | Already carried (C13). |

## Fix round list

1. I1: the same kind of number already on file with a matching last 4 is linked as the partner's own, with clearer wording when it differs. pgTAP and an integration test.
2. I2: a database-only marker for the partner's contact (a transaction-local setting) in place of `source = 'Partner'`. pgTAP for a staff "Partner" lead.
3. m3: add `for update` to the C49 select.
4. m2: the two SSN refusal messages.
5. m1: the backfill matches the audited kind, or accept it if staging holds no partner taxpayer IDs.

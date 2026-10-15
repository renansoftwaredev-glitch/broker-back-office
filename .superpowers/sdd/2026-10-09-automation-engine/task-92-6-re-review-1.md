# Task 92-6 re-review 1: fix round 1 (lane 2)

- Commit: `a1d99e71` on `09fc4dea`, branch `feat/lane2f`.
- Migration: `supabase/migrations/20261015185740_partner_carries_fixes.sql`.
- Scope: I1, I2, m3 and m2 from `task-92-6-review.md`, plus the functions' bodies, grants and overloads.
- Read-only. Nothing was run.

**Verdict: Approved.** All four fixes hold. There are 2 new minor findings: one is accepted and one goes to the lawyer packet.

## Bodies, grants, overloads
- **Bodies.** `partner_document_send` and `partner_tin_save` were each diffed against their newest body in `20261015180740`. The only changes are the described ones:
  - the two `set_config` calls;
  - `for update`;
  - the `on_file` check narrowed to `tin_value_id`;
  - the new same-kind block.
- **Grants.** Restated as before (`:190-193`): `partner_document_send` is authenticated only, and `partner_tin_save` is service_role only.
- **Overloads.** The signatures are unchanged and both use `create or replace`, so no overload is possible.
- **Untouched:** `send_gate`, `call_record` and `health_check`.
- **Log constraint.** The re-added `vault_access_log_action_check` (`:13-15`) keeps all 8 original actions from `20261009144235_vault.sql:108` and adds `confirm`. No migration had changed it in between. The access log page's list of action words gains "Confirmed as the partner's" (`access-log.ts:51`). No other code reads action values that `confirm` would break.

## I1: the same kind of number on file, matched by its last 4 (`:120-136` of the new body)
- **Who can trigger it.** Only the portal's server action (service_role), and only when every gate passes:
  - a live session on an active partner that earns commission;
  - `contact_id` equal to the contact whose email is the signed-in person's;
  - the W-9 `to_sign` for that person (C45).
  - Each try counts toward the C43 limit of 10.
- **Another person's value.** It cannot be linked:
  - The value must be on `v_partner.contact_id`. The read and the save both require that contact's email to be the session's.
  - `partner_users` emails are unique per client.
  - The composite foreign key keeps the value in the same client.
- **What it reveals.**
  - Before this round, `on_file` already told the partner that a number was on file.
  - Now a mismatch says "A different SSN is on file for you", and a match links the number. So a partner can test guesses of the last 4 digits, at 10 tries per session every 15 minutes.
  - The number belongs to the contact whose email they signed in with, so it is their own. Nothing else is shown: the number is never returned, copied or replaced.
  - See minor n1.
- **Audit and log rows.**
  - A match writes `partners.tin_value_id`, a `vault_access_log` row (`confirm`, source `partner_portal`, no user) and the audit `partner.tin_saved {"kind", "matched": true}`.
  - The vault row and its sealed bytes are untouched. A legal hold does not matter, because nothing changes.
- **The W-9 then certifies which number.** The 1099 number is the stored number, the one in the file. The W-9 text says "The taxpayer identification number I entered in the partner portal is my correct taxpayer identification number" (`src/lib/partners/documents.ts:75`). On a last-4 match, the number the partner typed is thrown away. See minor n2.
- **Last 4 instead of the full number.** I accept the implementer's reason. The service role cannot read `private.vault_secrets`; only `vault_open` (a member, a reason, a fresh MFA code) can. Comparing the full number would mean handing sealed SSNs to the public portal path, which is worse.
- **Wording.** `document-actions.ts:59-64` shows "A different SSN/EIN is on file…" only when nothing has been given (`docs.tin === null`), and the old words otherwise. That is correct.

## I2: the transaction-local marker (`:17-20`, `:67`, `:73`)
- **Nobody else can set it.**
  - `set_config` lives in `pg_catalog`, which the API does not expose (the same reasoning as `trifecta.lender_status`, `20261010033253:7`).
  - PostgREST sets only its own `request.*` settings.
  - No function in this migration sets `trifecta.partner_contact` from caller input.
  - Even if someone could set it, the only effect is skipping events for contacts that person inserts in their own transaction.
- **It does not last past the insert.**
  - It is set to `'on'` just before the single contact `INSERT` and to `''` right after it.
  - `partner_document_send` has no exception handler, so a failed insert rolls back the whole transaction, setting included. A rolled-back subtransaction also undoes `set_config(..., true)`.
  - `coalesce(current_setting(..., true), '')` handles a setting that was never defined.
- **The trigger.** It is the original (after insert, for each row, `imported_at is null`) plus the marker. A staff lead with source "Partner" now emits `contact.created`; pgTAP covers this.

## m3: `for update` on the former request (`:56-57`)
- Under read committed, a request signed while the send waits is checked again and read as not open, so it is not voided.
- No deadlock:
  - The send locks the partner row, then the request.
  - No signing function locks `partners`. I grepped every migration: only `payout_void` locks partner rows, and it does not lock requests.
  - `signing_void` locks the same request again in the same transaction, which is harmless.

## m2: SSN shape messages
- `nineDigits` strips spaces and dashes, then checks for 9 digits (`files.ts:150`).
- **Portal:** "That is not a valid SSN. Check the number." (`document-actions.ts:36-39`).
- **Vault:** "That is not a valid SSN. An ITIN starts with 9: choose ITIN." (`actions/vault.ts:115-117`).
- A wrong length keeps the old words. Both are correct.

## Minor (new)
- **n1. A failed last-4 match leaves no trace for staff.**
  - Where: `20261015185740:127-129` returns `on_file` with no log or audit row.
  - Failure: a person signed in as the partner tries last-4 guesses. Each try needs a valid SSN shape, so up to 40 an hour on one session, and more with fresh sign-ins (m4). Staff see nothing until a match.
  - The number is the signed-in person's own, and a match only links it.
  - **Accept.** If wanted later, write a `failed_attempt` row with source `partner_portal` on a mismatch.
- **n2. On a match, the W-9 certifies "the number I entered", but the number used is the file's.**
  - Where: `documents.ts:75`; `20261015185740:130`.
  - Failure: the partner's typed number differs from the file's number only in its first 5 digits. They certify what they typed, and the 1099 uses the file's number.
  - **Lawyer packet.** This is the existing certification-wording item (T94c m1). A later option: show "•••• 1234 (the number in your file)" on the W-9 page.

## Carries (unchanged)
- The payout gate and the staff Taxpayer ID card should read `tin_value_id`: 92-7 or a 94d follow-up.
- The staff wording after a second starter-documents press: 92-7.
- Accepted: m1, m4, m5.

## Fix round list
None. Approved.

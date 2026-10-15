# Task 92-6 fix round 1 report (lane 2)

**Status: DONE**

- Checkout: `AI CRM Platform Worktrees\lane2`, branch `feat/lane2f`.
- Commit: `a1d99e71` fix(partners): Task 92-6 fix round 1 (I1, I2, m2, m3), on top of `09fc4dea`.
- New migration: `20261015185740_partner_carries_fixes.sql`, made with `npx supabase migration new`. `20261015180740` was not edited.
- Re-created functions: `partner_document_send` and `partner_tin_save`, both from their newest bodies in `20261015180740`. Grants are restated, there are no overloads, and the bodies were copied by an asserting replace script.
- Not touched: `send_gate`, `call_record`, `health_check`.

## Fixes

| Item | What changed |
|---|---|
| I1 | `partner_tin_save` handles a number of the same kind already in the file (one the partner did not give). If its `last4` equals the typed last 4, the function sets `partners.tin_value_id` to that value, logs `vault_access_log` action `confirm` with source `partner_portal`, audits `partner.tin_saved {"kind", "matched": true}` and returns `saved`. The stored number and its sealed bytes are not touched. If the last 4 differ, it still returns `on_file` and replaces nothing. The constraint `vault_access_log_action_check` was re-added with `confirm`, and the access log shows it as "Confirmed as the partner's". |
| I1 portal words | When no number has been given yet, `on_file` now reads "A different SSN is on file for you. To change it, contact {program}." ("EIN" when the kind is EIN). When the partner already gave one, the old words stay ("A taxpayer ID is already on file…"). |
| I2 | The trigger `engine_contact_created` is now `when (new.imported_at is null and coalesce(current_setting('trifecta.partner_contact', true), '') <> 'on')`. `partner_document_send` sets the setting to `'on'` (transaction-local) just before its contact insert and to `''` right after it. |
| m3 | The C49 select now has `for update`, so a request signed in the meantime is no longer seen as open. |
| m2 | An SSN entry with 9 digits but the wrong shape now gets its own message. In the portal: "That is not a valid SSN. Check the number." In the vault: "That is not a valid SSN. An ITIN starts with 9: choose ITIN." A wrong length keeps the old words. The check uses a new helper, `nineDigits`, in `src/lib/vault/files.ts`. |
| m1, m4, m5 | Accepted by the coordinator; not changed. |

## Full number or last 4

Last 4.
- The service role cannot read `private.vault_secrets` (revoked from service_role, with no policy). The only path to the sealed bytes is `vault_open`, which serves members only and needs a reason and an MFA code from the last 5 minutes.
- Comparing the full number would need a new function that hands sealed SSN material to the public portal's server path. That widens access to sealed SSNs, so I did not add one.
- The match only ever links a value on the contact whose email is the signed-in person's own, and it never reveals, copies or replaces the number.

## Tests seen failing first

- **pgTAP** (`partner_carries.test.sql`, plan 34 → 43). Before the migration:
  - I2: a staff lead with source "Partner": have 0, want 1.
  - I1, six failures:
    - a matching last 4 gave `on_file`, want `saved`;
    - the portal read `tin` null, want `ssn`;
    - `tin_value_id` was null;
    - no audit row;
    - no `confirm` log row.
  - The "stored number unchanged" assertion first failed on a test-data escaping slip of mine; after the fix it was valid.
- **Unit** (`tests/unit/actions/vault.test.ts`): the vault message for `912-34-5678` failed.
- **Integration** (`partner-documents.test.ts`, new test, "Rosa"): it failed at the m2 portal message before the app change.
  - The test covers the I1 path end to end: SSN in the file → W-9 sent → a different number gives "A different SSN is on file for you…" → the same number gives `saved` → `tin` `ssn` → W-9 Sign opens a `/s/` link.
- **Written after the change:** one unit assertion for "Confirmed as the partner's" (`access-log.test.ts`).
- **m3** (a race) has no test.

## Gate

Run after `npx supabase db reset`, `seed:packs` and `demo:seed`:

| Check | Result |
|---|---|
| `npm run test:db` | 121 files, 5,997 tests, PASS |
| Unit | 222 files, 5,230 passed |
| Integration (`test:int`) | 70 files, 635 passed |
| Typecheck | clean |
| Lint | 0 errors (2 warnings in the untracked `.superpowers` design folder) |
| Build | compiled |
| `gen:types` | no diff (same hash before and after) |
| E2E: partners, design, signing, signing-fields, signing-handoff, signing-signer, signing-signers, signing-write | 71 passed |
| `npm run demo:reset` | done |

## Concerns

None new. The carries from the review stand:
- the payout gate and the staff Taxpayer ID card should read `tin_value_id` (92-7 or a 94d follow-up);
- the staff copy after a second starter-documents press (92-7).

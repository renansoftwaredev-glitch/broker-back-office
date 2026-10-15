# Task 88 re-review 1: fix round 1

Reviewer, 2026-10-15. Lane 2, `feat/lane2d`, commits f79672e9, e76b4359, 8c792a39 and 23132151 on a0dc93cf. This re-review covers `task-88-review.md` I1–I4 and Minors 1–5 and 7–9. Minor 6 was carried to Task 92 and is not checked here. I also looked for anything the fix broke.

What I read:
- `task-88-fix-1-report.md` and `task-88-fix-1-package.diff`;
- the two new migrations;
- `store.ts` `removeStored`;
- `load.ts` `signingContracts`;
- the foreign keys to `vault_documents` in every signing migration;
- the new pgTAP, integration, e2e and unit tests;
- the re-shot screenshots, including the new `write-signing-box-390.png`.

This re-review is read-only. I ran no tests. Skills used: security-review, and impeccable (critique only).

## Verdict: Approved

I1–I4 and Minors 1–5 and 7–9 are fixed. The new written-files table and the re-created function meet the rules. A refused save cannot delete a file that a template or a sent request uses. I found no regression. Three small Minors are listed below; none blocks the merge, and they can go in a later polish pass.

## Items

| Item | Result |
|---|---|
| **I1** writing survives a switch | `DocumentWriter` is always mounted, with `hidden={way !== "write"}` (signing-field-editor.tsx:486-495). The writer sits outside the `<form>`, so its hidden controls are never submitted. `read()` is called only in write mode. The e2e test types, switches to "Upload a PDF or photos", checks the text is hidden, switches back and finds the text. **Fixed.** |
| **I2** missing-value words | `checkPrefill` (signing.ts:383-392) now says "This document fills in the deal name from the record, and the record has none. Add it to the record first (a deal's values need a send from that deal), or take that value out of the template." It switches to plural for several values. `PREFILL_MISSING` (:310) was reworded the same way for the bulk paths. The integration test checks the exact words for a "Deal name" template sent from a contact with no deal. **Fixed.** |
| **I3** written files kept out of saved contracts | See the next section. **Fixed.** |
| **I4** photo size steps | See the "Photo size steps" section. **Fixed.** |
| **M1** unprintable characters | `winAnsi` moved to document.ts, and pdf.ts re-exports it, so the PDF output is unchanged. `unprintable()` skips whitespace and "?". The writer checks on input and on paste and shows "These characters cannot be printed in the PDF and will show as ?: Ł ź …", at most 12 characters. Covered by unit and e2e tests. **Fixed.** |
| **M2** plain-words limits | A run may be up to `MAX_TEXT` characters, and the 50,000-character total still applies. The line and run limits now have plain-words messages (document.ts:21-37). **Fixed.** |
| **M3** keyboard and screen reader | Covered in the accessibility section. **Fixed.** |
| **M4** colour word | The help now reads "Values from the record (shaded, like Contact first name) are filled in…". **Fixed.** |
| **M5** SSN across runs | See the "SSN check across runs" section. **Fixed.** |
| **M7** compact signing box, 390 px | Each box shows a summary of its kind, its signer and "Says under it: …", with Edit and Done (`aria-expanded`, `aria-controls`, and an accessible name such as "Edit: Signature box for signer 1 (Client)"). A newly added box opens with its settings showing. The 390 px preview adds a line telling the user to turn the phone or use a computer. `write-signing-box-390.png` matches the mock's layout, and the page has no sideways scroll. **Fixed.** |
| **M8** logo blame | Only an `embedPng` failure throws `LOGO` (pdf.ts, `composePdf`), and `compose` blames the logo only for that. Unit-tested. **Fixed.** |
| **M9** double spaces | Each gap now carries the spaces as typed and draws them (`gap: string`), so the drawn text and the tracked `x` match. Unit-tested. **Fixed.** |

## The written-files table (`20261015042924`, `20261015044041`)

- **Shape:**
  - `signing_written_files(document_id pk, client_id, created_at, updated_at)`;
  - a foreign key `(client_id, document_id)` to `vault_documents` with `on delete cascade`;
  - an index on `(client_id, document_id)`;
  - the `set_updated_at` trigger.
- **RLS:**
  - select for `accessible_client_ids()`, so staff can read which files are written ones and filter the same lists;
  - insert for `admin_client_ids()`;
  - no update or delete policy for members.
- **Grants:** everything is revoked from anon, authenticated and service_role. Then authenticated gets SELECT and INSERT, and service_role gets everything. `schema.test.sql` and `rls.test.sql` were updated to match.
- **Tests:** pgTAP checks RLS on, anon reaching nothing, staff unable to insert, and a cross-client insert refused (23503).
- **Function:**
  - `signing_template_save` was re-created with `create or replace` from its newest body (20261015034558). The body is identical except for the added insert at :93-94, `on conflict (document_id) do nothing`.
  - Same signature, so no overload; pgTAP checks there is still exactly one.
  - Grants restated (:99-100).
  - `private.reject_sensitive_lines` has EXECUTE revoked from public, anon, authenticated and service_role. That is correct: a trigger function needs EXECUTE only when the trigger is created, not when it fires.
  - `send_gate`, `call_record` and `health_check` are untouched.
- **The filter:** `signingContracts` (load.ts:195-199) removes written files from the listed ids for every user, including users without the vault power. The integration test proves that neither version is offered.
- **Removing the file after a refused save** (signing.ts:484-507, store.ts `removeStored`):
  - `stored` is set only when this save called `storeText`. A reused file, where `same` was not null, is never a candidate.
  - The delete is limited to `id`, `source = staff` and `class = contract` through `scopedDb`.
  - Neither `signing_requests` (20261013144804:60-61) nor `signing_templates` (20261013203551:44) cascades its foreign key to `vault_documents`. So if any template or request references the file, the delete is refused. This includes a commit the client never heard back about. The error is caught and logged, and the object is removed only after the row delete succeeds.
  - **A file a sent request uses cannot be deleted.**
  - The integration test proves that the file count is unchanged after a refused save, and that the template still points at version 2.

## Photo size steps

- `withinBudget` (photos.ts) tries 2000 px at quality 0.8, then 1600 px at 0.7, then 1300 px at 0.6, against a budget of 9.5 MB. That is under `MAX_CONTRACT_BYTES` (10 MB).
- If none fits, it shows `TOO_BIG` in plain words.
- An unreadable photo stops the first pass with an empty result, and the photo is named before the size is judged.
- Progress is said in the status line.
- A unit test covers the step order, stopping at the first setting that fits, and the refusal.

## SSN check across runs

- `reject_sensitive_lines` joins each line's text runs in order with `string_agg … order by n`, skipping values, and calls `private.sensitive_kind`.
- It is guarded against non-array shapes, and it fires on insert and on `update of content`, which includes the upsert's `do update`.
- pgTAP:
  - an SSN split between bold and plain text is refused (CR020);
  - "Call 555-" + "0100" is kept;
  - "Unit 12" is kept.
- The integration test proves the same refusal through the save action, with no file left behind.

## Accessibility (M3)

- Escape returns focus to the button that opened the panel (`closeMenu`).
- The list buttons have `aria-pressed` from `queryCommandState`.
- The tabs use a roving tabindex with Left, Right, Home and End.
- A value chip carries hidden words " (filled in from the record)". `readLines` stops at `data-merge`, so the words never reach the stored blocks.
- The live region is emptied, then filled 60 ms later, so the same words are said again.
- The e2e test covers the Escape focus and the arrow-key tabs.

## Minor (none blocks the merge)

1. **The written-files filter runs after `.limit(50)`** (load.ts:195-198).
   - Failure: an admin who saves a written template 50 times sees the saved-contracts list empty. Older real uploads past the 50 newest are never reached.
   - Fix: filter in the query. For example, exclude the ids from `signing_written_files` with a `not.in` built from that table, or raise the limit before filtering.
2. **The toolbar's roving tabindex is not moved when Escape closes a panel** (document-writer.tsx `closeMenu`).
   - What happens: focus lands on "Insert a value", which has `tabindex=-1`, while another tool still holds `tabindex=0`. The next Tab out and back returns to that other tool.
   - Fix: set the opener's `tabindex` to 0 and the others to -1 before focusing it, as `onToolbarKey` does.
3. **The unprintable-characters note is not a live region** (document-writer.tsx, the `odd` notice).
   - Screen-reader users are not told when it appears. A polite `role="status"` would announce it as it changes. Keep the text short, because it updates on each input.
   - Separate nit: copying a chip and pasting it back inside the editor now pastes "Contact first name (filled in from the record)" as plain text, where before it pasted only the label. This is rare, and plain-text paste already turned chips into text before this fix.

## Merge notes

- Three migrations need re-stamping, in this order, after feat's newest: `20261015034558`, `20261015042924`, `20261015044041`.
- Superseded written versions stay in the vault, hidden from every list, as the review allowed.
- Minor 6 (`checkPdf` script and action check) stays carried to Task 92.

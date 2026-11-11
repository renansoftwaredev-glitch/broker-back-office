VERDICT: CHANGES REQUIRED

# Task QF-2 review (fresh reviewer, 2026-11-11)

I reviewed lane 1, `feat/automation-engine`, `81500230..3943a121` (the 7 code commits; HEAD is now 480103ff, a ledger-only commit), against the brief, QA-1's C1 to C3 and F2 to F5, and the report.

Most of the work is sound. Both migrations are tenant-safe, the re-created SECURITY DEFINER functions keep their guards and grants, and F2, F4, F5 and C3 are met. Three problems block the merge, all in C1 tags.

## Important

**I1. A new tag splits from a word tag the client already uses. This is the C1 bug again, for every tag that is not a tag option.**
- **Where:** `src/lib/actions/contacts.ts:72`, `src/lib/actions/import.ts:33`, `src/components/tag-picker.tsx:30`. The pages pass only `client.tag_options` to the picker (`contacts/new/page.tsx:20`, `contacts/[contactId]/page.tsx:281`).
- **What is wrong:** `tagKeys` matches only against the client's tag options. The migration leaves word tags that match no option as they are, which is right. The GHL import, the inbound lead webhook and the booking page keep writing tags as typed.
- **Failure case:** a client imported from GHL has 300 contacts tagged "Facebook Lead", which is not an option. Staff add a contact and type "Facebook Lead". The picker offers "Add new tag", and the server stores `facebook_lead`. The Tag filter now lists "Facebook Lead" and "Facebook lead" as two entries, each finding only part of the contacts. A segment or workflow keyed on "Facebook Lead" misses the new contact.
- **This is a regression:** before QF-2, typing "Facebook Lead" stored exactly that and matched the 300. The same happens on Import CSV.
- **Fix:** build `known` as the client's options, then the tags its contacts already use (`client_tags_in_use`, which this task adds). Do this in `createContact` and `importCsvChunk`, and pass the same list to the picker for suggestions. Only a tag no known tag matches becomes a new key. Add one unit test per entry point.

**I2. The tag picker adds the first option when Enter is pressed in an empty field.**
- **Where:** `src/components/tag-picker.tsx:26`, `:60`, `:115`.
- **What is wrong:** focusing the field opens the list, `active` starts at 0, and `aria-activedescendant` points at option 0 straight away. The Enter branch runs when `shown || words`.
- **Failure case:** a keyboard user on Edit contact focuses Tags and presses Enter, meaning to save. "New lead" is added instead and the form is not sent. A second Enter adds the next option. Saving then fires `contact.tag_added` (`engine_contact_tags`), so tag workflows can start and text the customer about a tag nobody chose.
- **WCAG:** this breaks the manual-selection combobox pattern (no active option until the user moves to one) and 3.2.2 / 2.4.3 predictability.
- **Fix:** keep `active` at -1 until ↑/↓ is pressed. Handle Enter only when there is typed text or an option was reached with the arrows; otherwise let Enter submit the form as in any other field. Add a unit or e2e check for Enter in an empty field.

**I3. Edit contact rewrites tags the contact already has and fires tag events on an unrelated save.**
- **Where:** `src/lib/actions/contacts.ts:96`, where `known` is the options first, then the stored tags.
- **What is wrong:** the report says Edit "keeps any tag the contact already has, exactly as stored". It does that only for stored tags that match no option. A stored word tag whose words match an option is rewritten to the option key on every save, because the picker sends every stored chip back.
- **Failure case:** a lead arrives through the inbound webhook tagged "New Lead". Days later staff fix a typo in the name and save. Tags become `new_lead`, and the engine emits `contact.tag_added new_lead` and `tag_removed "New Lead"`. The "new lead" workflow starts and texts the lead. The migration deliberately avoids exactly this ("a corrected spelling is not a tag added").
- **Fix:** on Edit, put the contact's own stored tags first in `known` (`[...stored, ...options]`), so each stored tag comes back verbatim and only newly typed words map to option keys. Flip the "options before the contact's own" unit test and add one for a stored word tag that matches an option.

## Minor (do not block)

**M1. F3: a lost deal marks the stage it left from as done.** `src/components/stage-rail.tsx:36` uses `index <= left` for lost and won alike. A file closed at New Application still reads "New Application (done)". QA-1 asked for "only the stages before the one it left from" on a lost deal. The brief's "up to the stage it left from" allows the current reading, so this is the controller's call. The fix would be `index < left` for a lost deal and `<=` for a won one.

**M2. Migration run time and locking on a large contacts table are not measured** (`20261111061500_contact_tag_keys.sql:31,45,56`).
- `private.tag_words` has `SET search_path`, so Postgres cannot inline it. It runs once per pair of a tag that is not an option and an option, over every contact, twice (once for the count, once for the update).
- `ALTER TABLE contacts DISABLE TRIGGER` holds a SHARE ROW EXCLUSIVE lock, which blocks every contact insert or update (webhooks, booking, imports) until the migration commits.
- Before the release, run the count query read-only on staging and time it. If it is slow, compare inline expressions instead of calling the function.

**M3. F5: the funding confirmation upload says "Dispute letters may also be plain text."** (`src/components/funding/vault-upload.tsx:132`, concern 5). This sentence does not belong in this upload. Show it only when `classes` includes `dispute_letter`.

**M4. Duplicate element ids on the funding deal page.** When the Mark funded panel is open, its `VaultUpload` and the Documents phase's `VaultUpload` both render `id="vault_class"`, `id="vault_file"` and `id="vault-upload-error"`. The phase body is always in the DOM (`hidden`), and `Collapsible` is a `<details>`. With both open, the Documents upload's labels point at the Mark funded inputs, so its file field has no name (WCAG 1.3.1 / 4.1.2). Fix: prefix the ids with `useId()`.

**M5. F4 edge cases for files named by two lenders' agreements, and files on the wrong lender.**
- A file both lenders' agreements name stays untied, then gets tied to whichever agreement is saved first: every save sets `vault_document_id`, so the trigger fires.
- After that, the other lender's agreement form no longer lists the file. Its select falls back to "None yet", so the next save of that agreement silently drops its file link, and its page shows "Signed file: attached".
- A file uploaded on the wrong lender's page can never be untied.
- Carry with concern 3: an untie or move action, and keeping the agreement's current file in its own choices.

**M6. The GHL import re-adds word tags next to the keys the migration made.** `src/lib/sync/import-contacts.ts:73` compares tags as exact strings. After the migration turns "New Lead" into `new_lead`, re-running a GHL import adds "New Lead" back, which recreates two tags that read the same. Add the GHL import to concern 4's carry list. The lasting fix is to map tags inside `import_contacts`, or in the sync's prepare step.

**M7. Leftover filter text becomes a tag.** Someone who types "vi" to filter, then saves without choosing, gets a tag "vi", which the Tag filter then offers. The implementer chose this on purpose ("nothing typed is lost"), and `crm-flow` relies on it. It is the controller's call whether leftover text should be discarded.

## Rulings on the report's concerns

1. **The broad C420 restore lost `progress.md` edits:** this is a process problem, not code. The controller should reconcile `progress.md` against the ledger commits and the handoff before the next dispatch. It does not block the merge.
2. **C3 does not call the dropped function:** fine as is. The scoped DO block is safer than the old backfill.
3. **F4 has no tie or untie button:** carry, together with M5.
4. **Other writers store tags as typed:** the split it causes for tags already in use is I1 and should be fixed now. Add the GHL import to the list (M6). Lower-case new keys and the filter offering old word tags are fine as is.
5. **F5 prefill only after the client chooses:** fine as is. The dispute-letter hint is M3, a cheap fix.
6. **`settings.spec.ts` may conflict with lane 2:** fine as is. Flag it at the lane merge.
7. **Single files run with a game open:** fine as is. The gate runs happened after it closed.

## What I checked

- **Spec.** The 7 items against the brief and QA-1's text:
  - Fully met: C2, C3, F2, F4 and F5.
  - Partly met: C1 (I1, I3) and F3 (M1, the controller's call).
- **Tenant isolation:**
  - `client_tags_in_use` is security invoker. The contacts policy is scoped by client, so a client the member does not reach gives `{}`, with no way to tell it exists.
  - `vault_documents.lender_id` has a composite FK `(client_id, lender_id)` plus the check constraint. Another client's lender and a missing lender both give 23503, so nothing leaks.
  - `lender_agreement_retain` updates only rows `where d.client_id = new.client_id`. The agreement's own composite FK fires first, so another client's file id gives 23503 and nothing else.
- **SECURITY DEFINER functions.**
  - The `vault_document_begin` body matches `20261009144235_vault.sql` line for line, plus `lender_id`. The `search_path` is empty and the grants are as before.
  - I queried the running stack: authenticated may execute; anon and `service_role` may not; the old 8-argument signature is gone.
  - The `lender_agreement_retain` body matches `20261010020151_lenders.sql`. Its 22023 and 5-year retain are kept. `create or replace` kept the ACL (no API role may execute).
- **CR040.** It is raised after the tie attempt and mapped to the file field for both insert and update in `saveAgreement`.
- **Data migrations:**
  - Neither moves `updated_at` on contacts nor fires the engine, and the triggers are re-enabled.
  - A second run finds nothing, an option-tag is never rewritten, and no tag is lost. Two different words cannot merge: only tags whose words are equal map, and each maps to the first option.
  - The vault backfill ties only files named by agreements of exactly one lender.
  - `on delete set null (lender_id)` keeps the file. The partial index `(client_id, lender_id)` serves the FK lookups.
- **App code:**
  - The duplicate check uses the user's own client through RLS, and `email_key` and the E.164 phone match how they are stored.
  - The F3 rail logic for open, won, lost and unknown deals.
  - F5: the upload class and deal match CR025's own check, the prefill comes from `client_choice = 'accepted'`, and `dollarsText` and `toCents` agree on the money format.
  - The F2 link.
  - The C3 DO block is limited to this run's demo client ids, behind `localServiceClient`'s local-only guard.
- **Product rules.** The new words name no tool, vendor or AI. Nothing new shows a lender name on a client-facing page.
- **Tag picker a11y.** Labels, roles, live region, Escape, focus after Remove, and 24 px Remove targets are fine. The Enter problem is I2.
- **Tests:**
  - The 8 changed unit files: 183 passed.
  - `npx tsc --noEmit`: clean.
  - The two new pgTAP files on the already-running lane 1 stack: 38 passed.
  - I read every new e2e assertion. All of them fail without the fix except one: the `pipelines-tasks` "(done) on Financing Pending" check passed before too, but the unit and `funding-deal` checks cover that.
- **Scope.** Nothing outside the brief.
- **Screenshots.** I looked at the after shots `c1-edit-contact-390` and `f5-mark-funded-1440`.

## What I did not check

- I ran no e2e or Playwright, and no whole unit suite.
- I did not run `demo:seed` or `demo:reset`, and did not check the C3 counts myself.
- Migration run time on staging-sized data (M2).
- Colour contrast of the picker, and most screenshots.
- Whether the GHL import is re-run on any real client (M6).
- `progress.md` itself (concern 1).

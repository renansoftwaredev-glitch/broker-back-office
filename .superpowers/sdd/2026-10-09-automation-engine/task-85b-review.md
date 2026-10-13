1. **Spec Compliance:** ✅ Every Interface in the brief is built: the tables, the guards, signing_create recreated (drop + create, with grants restated), the template functions, the service-role engine function, signing_field_fill, signing_complete with SG008, the alert routing, fields.ts, pdf.ts rotation and CropBox, pdf-pages, the editor, the signer page, the template PDF route, the engine step, the codes and the audit labels. The carries are applied too: the ASCII-only email check, the cancel-by-another-actor pgTAP line, pdfjs-dist 6.3.289 in its own commit, and bodies copied from the newest migration.
   I diffed the recreated bodies against the newest ones. signing_complete only adds lines to 20261013200806. private.signing_start is 20261013200806's signing_create minus the caller checks, plus the fields, the hash and the ASCII rule. signing_alert extends 20261013172607.
   The deviations are sound. Deviation 1 (no member-callable token hash) is required by EN153. Deviations 2, 3 and 7–9 are reasonable.
   The pdfjs claim holds. Grepping the package read-only, `isEvalSupported` and `new Function(` each appear 0 times in build/pdf.mjs, pdf.worker.mjs, pdf.worker.min.mjs and the api.d.ts types. Only src/components/pdf-pages.tsx imports pdfjs-dist; it is a `'use client'` file, imports the types only, and loads the package on demand.
   ⚠️ What I could not verify:
   - Test counts (no suites re-run).
   - The Turbopack worker bundle in a production build.
   - Pixel-level placement on real rotated or cropped PDFs. I checked `pagePoint` for 0/90/180/270 by derivation, and it is correct.
   - The keyboard-only e2e flow and axe at 375 px.
   - pdf.js's CropBox-with-MediaBox behaviour against pdf-lib's `getCropBox` on odd files.

   I read the diff in passes: migration, actions, signer route and page, pdf.ts and fields.ts, engine, editor and pages, tests. I made focused checks outside it:
   - signing_open's newest body.
   - vault_client_ids, admin_client_ids and accessible_client_ids are aal2-gated, so there is no aal1 path to template writes.
   - The signing_* select policies; signing_fields matches them.
   - mail.ts goes through signing_message_begin, which is the send gate.
   - step.ts executorFailure and the lost-outcome rules.
   - vault_documents has no sha256 column.
   - The copy.test.ts globs cover the new pages.

2. **Strengths.**
   - There is one shared `private.signing_start` for all three send paths, copied faithfully. Callers keep their own checks:
     - signing_create: aal2, C2 and SG006.
     - signing_create_from_template: aal2, SG006 and template liveness.
     - signing_send_from_template: service_role only, a 32-byte hash, and Deleted is refused with SG005.
   - No member-callable function takes a token hash.
   - Database guards:
     - Templates must point at a stored contract PDF of the client (definer trigger, SG002, rechecked at send).
     - Fields cannot move to another template, request or client.
     - A field's page must exist and its signer must be in range.
     - At most 100 fields, counted under a parent-row lock.
     - Exactly one parent, and the box stays inside the page.
     - A template field holds no value.
   - RLS lets members write template rows only. Request fields are written only by definers. Template and field edits are audited through `when` filters (M18).
   - SG008 is enforced in the database both at fill and at complete. signing_field_fill checks that every key is this signer's own non-prefilled text or checkbox field, and it masks with redact_text.
   - The engine step:
     - Goes through scopedDb to a service-role definer (C2).
     - Uses signing_message_begin for the email gate.
     - Makes no request for a demo client.
     - Maps SG012 to SIGNER_NOT_MEMBER and a gone template to TEMPLATE_GONE.
     - Sets `sent` the moment the request exists.
   - The template PDF route checks the admin power, then vault_open (fresh MFA, logged as `review`). It then unseals, re-hashes against the stored hash, and returns no-store with nosniff.
   - The real defect (the last signer's typed values missing from the signed copy) was found and fixed. stampLast now re-reads the fields after the fill.
   - Each signer is still fully covered in the certificate: name, email, method, signed at and events. SG010 ensures every signer has a signature box on the pages, so the missing signature page loses nothing essential.
   - The editor has a real WCAG 2.5.7 alternative: Add field, arrow keys, number boxes, field buttons named in words, and a live region.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. Signers sign content they were never shown.**
     - Where:
       - src/components/signing-fields-form.tsx (SignerFields, SignerPages).
       - `src/app/(public)/s/[token]/page.tsx:83` passes only `fieldsForSigner(..., link.position)`.
       - The pages drawn are the untouched original.
     - What: a later signer, typically the business countersigner, never sees:
       - the text and checkbox values earlier signers typed;
       - values filled from the record into other signers' fields.
       Yet those values are stamped into the copy the countersigner's signature is applied to. The first signer likewise never sees values filled from the record into the countersigner's fields.
     - Why: the brief's priority is "what the signer sees vs what is stamped". A signature over terms the signer never saw (for example a price or a company name typed by the client) weakens the record of what each person agreed to.
     - Fix: on the signer page, list every field that already holds a value, read-only, as "Filled by signer 1 (Client): Company name, page 2: Acme" and "Filled in from the record: …". Draw those values in the SignerPages overlay on wide screens. Keep their own inputs as they are.

   - **I2. The signed copy can differ silently from what was typed, and the full value is in no signed record.**
     - Where:
       - src/lib/signing/pdf.ts:402 cuts text to the box at 4 pt (the ponytail comment).
       - The certificate (pdf.ts:241–243) lists only "Field filled: <name>, page n, <time>". It never lists the value.
       - redact_text masks values that look like a card or SSN, and the signer is not told.
     - What: a 500-character value in a 30% box, or "$1,000,000" in a narrow box, is cut with no ellipsis. The hashed signed PDF then reads differently from what the signer entered. The only full value lives in a mutable table row.
     - Why: the signed copy is the legal record. Its text must not be shortened without a mark or a full copy elsewhere in it.
     - Fix:
       - Print each field's stored value in full, wrapped, in the certificate's per-signer lines.
       - Mark a cut box value with "…" (or "see certificate").
       - Add a hint under typed text inputs that numbers looking like a card or SSN are masked.

   - **I3. The certificate attributes values filled from the record to the signer.**
     - Where: src/lib/signing/pdf.ts:241–243, with the StampField mapping at `sign/route.ts:272–282`.
     - What: prefilled fields carry `signer_position`, `value` and `filled_at` (the send time, set in signing_put_fields), so the certificate prints them under "Signer n" as "Field filled: …" at the send time. The signer did not fill them, and had often not opened the link yet.
     - Why: it is a factual misstatement in the certificate about the context of the signing (verify-first row 23).
     - Fix: carry `prefill` on StampField. List those values as "Filled in from the record when sent: <name>, page n, <time>", in a request-level block or with that wording. Never count them as the signer's own entries.

   - **I4. Prefill values are trusted from the caller in member-callable RPCs.**
     - Where:
       - supabase/migrations/20261013203551_signing_fields.sql:196 (signing_put_fields takes `p_prefill` as given).
       - Reached from `signing_create_from_template` (line 408, granted to authenticated) and `signing_create`.
     - What: a staff member at aal2 with no vault power can call `signing_create_from_template` directly through PostgREST. They can pass any `p_prefill`, for example `{"opportunity.value": "$1"}`, and so rewrite the content of an owner-approved template. The request is then labelled "From the template".
     - Why: the review checklist names it ("prefill values resolved server-side, … never trusted from the client"). The template path exists precisely so staff send documents whose content an owner or admin fixed (C2). The brief passed values through `p_prefill`; that is the gap, not the implementer's mistake.
     - Fix:
       - Resolve the keys in SQL inside signing_put_fields. The contact, deal, client and first location are all in the database; format the deal value with the same rule as formatMoney.
       - Or have the database check each given value equals the one it derives, and refuse otherwise.
       - Keep `p_prefill` only for the service-role engine path, or drop it.
       - Add a pgTAP line: "a member's own prefill values are not used".

   **Minor**

   - **M1. Initials and the date are computed twice.**
     - Where:
       - `sign/route.ts:272`: TS `initialsOf` and `dateSignedText` for the last signer's stamp.
       - Migration line 589: SQL `regexp_split_to_table`/`upper`/`left(…,5)` for the stored value.
     - What: they can disagree on unusual names: Unicode spaces (JS `\s` against Postgres `\s`), `ß` and other case mappings, and `.slice(0,5)` on UTF-16 units against `left(…,5)` on characters. The stamped copy and the record would then differ.
     - Fix: pick one source. Pass the TS values into signing_complete (new `p_initials`, with the database checking the length and that there are no control characters), or limit both sides to ASCII whitespace and code points.

   - **M2. The derived initials are never shown before signing, and a drawn signature fills the initials box.**
     - Where: signing-fields-form.tsx:16 ("your initials go here when you sign") and pdf.ts drawField.
     - What: the signer never sees the derived initials before signing. With a drawn signature, the full drawing is shrunk into the initials boxes, while the record stores letters ("JD").
     - Fix: show "Your initials: JD" (it can be worked out from the typed name in the page script, or stated as a rule). Consider typed initials always, or record that the drawing was used.

   - **M3. A lost response from the engine send can make a duplicate request.**
     - Where: src/lib/automation/executors.ts:241–269; `_key` is ignored.
     - What: if signing_send_from_template commits but the HTTP reply is lost (a DbError with no SQLSTATE), executorFailure classes it transient. The step runs again and creates a second request. The first request's reminders (Task 84b) would later email the contact a working link too.
     - Fix: pass the step key and store it with a unique `(client_id, engine_key)` on signing_requests, then return the existing id on a repeat.
     - Note: other refusals from signing_start in the engine path ("each person signs once", "the deal is not this contact's", "not an email address") surface as the generic DB_22023. Give them codes with words if cheap.

   - **M4. The canvas can show more than the signed copy.**
     - Where: src/components/pdf-pages.tsx:119.
     - What: `proxy.render({ canvas, viewport })` uses pdf.js's default annotation mode, which paints annotation appearances. The stamped copy deletes `/Annots`, so the canvas may show what the signed copy will not. Markup is refused at send (84a), which narrows this to links and leftovers.
     - Fix: pass `annotationMode: AnnotationMode.DISABLE` (imported from the same dynamic module) so the canvas matches the stamp.

   - **M5. pagePoint's box can differ from pdf.js's.**
     - Where: src/lib/signing/pdf.ts:360/376.
     - What: drawField uses pdf-lib's `getCropBox()` as is. pdf.js displays the CropBox intersected with the MediaBox, with normalised corners. It also ignores /UserUnit. A CropBox larger than the MediaBox, or written in reversed corner order, shifts the boxes.
     - Fix: intersect with `getMediaBox()` and normalise before mapping. Add a test PDF with a CropBox larger than the MediaBox.

   - **M6. Small field boxes fall below the WCAG 2.5.8 pointer target size.**
     - Where: src/components/signing-field-editor.tsx:36.
     - What: at 375 px, a checkbox box (0.04 × 0.03 of the page) or an initials box renders around 13 px, below 24 px. No other control selects a placed field (the number boxes appear only once a field is selected).
     - Fix: a "Placed fields" list of buttons (also a useful overview for screen-reader users), or a minimum hit area via padding or pseudo-element.

   - **M7. The exclusions confirmation is pre-ticked on edit.**
     - Where: signing-field-editor.tsx:396.
     - What: `defaultChecked={!!template}` pre-ticks it when editing, even after the document is changed to another file.
     - Fix: untick it when `documentId` changes, or always require a fresh tick.

   - **M8. The template's hash and page count come from the caller and are not rechecked at send** (the named risk).
     - Where:
       - signing_template_save (migration line 467) stores `p_original_sha256` and `p_page_count` from the caller.
       - Neither send path re-hashes the file.
     - Fail-closed: a stale or wrong hash is caught only at signing (sign route:121–122, SG004), after the email went. A wrong `page_count` lets fields sit on pages that do not exist; drawField skips them silently (`if (page)`), so a signature box could vanish from the copy. vault_documents has no hash to check against, and the action computes both server-side, so only a direct RPC by an admin can do this.
     - Fix:
       - Refuse in `stampSigned` when a field's page is missing, rather than skip it.
       - Optionally re-hash in `sendFromTemplate` (the member path), since the template route already reads the file.

   - **M9. Template saves write many audit rows.**
     - What: each save writes up to 200 audit rows (delete and insert per field), as the report notes.
     - Fix: acceptable now. Diff the fields by content later if audit volume matters.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The access control, the engine/service-role boundary, the guards in the database and the browser-side pdf.js handling are solid and match the brief. But the signed record can mislead in three ways: signers sign values they never saw (I1), the signed copy can silently differ from what was typed (I2), and the certificate attributes values filled from the record to signers (I3). Staff can also rewrite a template's prefilled content through a direct RPC (I4). All four are small, contained fixes.

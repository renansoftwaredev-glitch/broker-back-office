# Task 85b report: Documents & Contracts — fields on any PDF, templates and the Send for signature step

Status: DONE_WITH_CONCERNS (concerns at the end). BASE cf8a728. Branch feat/automation-engine, not pushed.

## Commits

- 9da51eb build(deps): add pdfjs-dist 6.3.289 to draw PDF pages in the browser for the signing field editor (package.json, package-lock.json, `--save-exact`; it brings the optional `@napi-rs/canvas` and its 11 platform packages, Node only, never used; `npm audit`: no advisory for either, the 9 high ones are the existing shadcn/ts-morph chain)
- 2e72104 feat(db): signing templates and fields, sending from a template (members and the engine), the signer's fields, SG008 and SG010
- fda961c feat(signing): fields on any PDF, templates and the Send for signature step
- e4af4b2 test(signing): a workflow sends a template, a member who left fails the step, two signers' fields in the signed copy, the template PDF behind vault_open (also the route fix the test found, below)
- 3d3c4aa test(signing): the signer's hash is read as present (a typecheck fix to the test)
- 7168933 test(signing): fields placed with the keyboard alone and a template saved, sent from the deal in one click, both signers sign and the deal moves to won, axe at 375 px
- cb0f87b test(engine): a demo client's Send a document for signature step makes no request

The brief's single subject was split into these parts (pc-context: commit each green part at once).

## Verify first, row 25 (pdf.js worker in Next 16)

`node_modules/next/dist/docs/01-app/03-api-reference/08-turbopack.md` (Magic Comments) states Turbopack handles `new Worker()` expressions like
webpack. Setup used (src/components/pdf-pages.tsx `loadPdf`): `pdfjs-dist` is imported on demand (`await import("pdfjs-dist")`, never at module
load, so a server render never evaluates it), and `GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs",
import.meta.url), { type: "module" })`, made once per page. `npm run build` bundles it as `.next/static/media/pdf.worker.min.<hash>.mjs`; the e2e
draws both pages of a PDF with it (dev server). Row 24: in 6.3.289 the `isEvalSupported` option no longer exists (`grep -c isEvalSupported` on
`build/pdf.mjs` and `build/pdf.worker.mjs` = 0, and the worker has no `new Function(`): there is no eval path left. It is passed anyway, as the
brief asks, with `enableXfa: false`; no `pdf_viewer`, no text, annotation or scripting layer; canvas only.

## Built, file by file

### Database: supabase/migrations/20261013203551_signing_fields.sql (`npx supabase migration new signing_fields`)
- `public.signing_templates`: name (1–120, no control), title (1–200, no control), document_id (composite FK to vault_documents), original_sha256 and
  page_count (the document as it was when saved: a request copies them; the template PDF route re-hashes against it), roles (jsonb array of 1–10,
  rolesSchema shape), expires_in_days (1–60, 30), remind_every_days (0–14, 3), archived_at. RLS: members select (accessible_client_ids), owners and
  admins insert/update/delete (admin_client_ids). Audited by private.audit_settings (settings.signing_templates.*). Guard trigger
  `private.signing_templates_guard` (definer): a stored contract PDF of the client, else SG002 (I26); a template never changes client.
- `public.signing_fields`: exactly one of request_id / template_id (composite FKs, cascade), signer_position 1–10, kind (6), page ≥ 1, x/y/w/h
  numeric(6,5) inside the page (x + w ≤ 1, y + h ≤ 1, w and h > 0), required, label (≤ 80, no control), prefill (PREFILL_KEYS, text fields only),
  value (≤ 500), filled_at; a template's fields hold no value. RLS: members select; insert/update/delete only `template_id is not null and
  client_id = any(admin_client_ids())`. Audit: `audit_settings` after insert or update `when (new.template_id is not null)` and
  `audit_settings_delete` after delete `when (old.template_id is not null)` (M18). Guard trigger `private.signing_fields_guard` (definer):
  a field never moves; its page ≤ the parent's page_count; its signer ≤ the parent's signers; at most 100 per template or request (the parent
  row is locked, so two saves cannot both pass).
- `signing_requests.template_id` (composite FK, set null; indexed).
- `private.signing_start`: signing_create's newest body (20261013200806_signing_multi_fixes.sql) past its caller checks, shared by every way to
  send (sent_by, template_id, fields, prefill, the first link's hash or a hash nobody holds, extra audit detail). The name+email branch now
  refuses an address that is not ASCII-printable (`^[!-~]+$`, Task 85a re-review carry). `private.signing_put_fields` copies the fields with
  their prefilled values through `private.redact_text`, refuses a required prefilled field with no value (22023) and a signer with no signature
  field whenever there are fields (SG010). `private.signing_template` reads a live template of the client and checks its document (SG002).
- `public.signing_create`: dropped and created with `p_fields jsonb default null, p_prefill jsonb default null` (one signature; pgTAP checks it);
  the member checks as before (aal2, C2 document rule, SG006), then signing_start.
- `public.signing_create_from_template(p_client_id, p_template_id, p_contact_id, p_opportunity_id, p_expires_at, p_prefill, p_remind_every_days,
  p_not_excluded)` (authenticated, aal2, require_client_access). **No p_token_hash** (deviation 1).
- `public.signing_send_from_template(p_client_id, p_template_id, p_contact_id, p_opportunity_id, p_token_hash bytea, p_expires_at, p_prefill,
  p_workflow_id)` (service role only; revoked from public, anon, authenticated): sent_by null, the template's reminders, the server's own first
  link (32-byte hash), a client in Deleted refused (SG005), audit detail with the template and workflow.
- `public.signing_template_save(...)` (security **invoker**, deviation 2): a template and its fields in one transaction, fields replaced whole;
  SG006 unless the exclusions are confirmed, SG010 per signer, 42501 for an archived or unknown template.
- `public.signing_field_fill(p_client_id, p_signer_id, p_values jsonb)` (service role): only that signer's text and checkbox fields that are not
  filled from the record (22023 otherwise), a checkbox is `yes` when ticked, text through `private.redact_text` (≤ 500), SG008 while a required
  one is empty, event `fields_filled` with how many.
- `public.signing_complete` (create or replace, same arguments, from 20261013200806): SG008 while the signer's required text or checkbox fields
  are empty; fills their signature and name (the signed name), initials (first letter of each word, capitals, at most 5) and date_signed
  (`FMMonth FMDD, YYYY` in the client's time zone), filled_at the signing time.
- `private.signing_alert` (create or replace from 20261013172607): a request with no sender (the engine's) alerts the assigned person
  (engine_assigned_member: the deal's owner, else the contact's, while they reach the client), else the client's **owners**, each under a key of
  their own; the sender's own alert is unchanged.

### TypeScript
- src/lib/signing/fields.ts (pure): FIELD_KINDS, FIELD_WORDS, SIGNED_KINDS, MAX_FIELDS = 100, PREFILL_KEYS, fieldSchema (5-decimal rounding that
  never spills over the edge; a prefilled value for text only), fieldsSchema, fieldsForSigner, fieldName ("Initials, page 2"), missingRequired,
  prefillValues (through PLACEHOLDERS' resolvers), missingPrefill, signersWithoutSignature, initialsOf, dateSignedText.
- src/lib/automation/placeholders.ts: `contact.last_name`, `contact.email`, `opportunity.name`, `opportunity.value` (formatMoney) with resolvers;
  PlaceholderContext gains contact.last_name/email and `opportunity`. step.ts `placeholderContext` (now exported) reads them (the deal only when a
  value names it).
- src/lib/signing/pdf.ts: StampInput `fields?: StampField[]`; with fields, each field is drawn in its box (`pagePoint` maps displayed-page
  fractions to the page's own space for /Rotate 0/90/180/270 and the CropBox; text turned with the page so it reads upright; signature and
  initials as the signer's drawing or the typed value in Times Italic; a checkbox's X; text sized to the box, cut at its edge at 4 pt) and the
  signature page is left out; with none, Task 85a's signature page. The certificate lists each signer's "Field filled: <name>, page n, <UTC>".
- src/lib/signing/upload.ts: the browser's contract upload, shared by the send form and the editor.
- src/lib/actions/signing.ts: `sendForSignature` gains `fields?` (checked against the pages and signers, SG010, a dry-run stamp with them,
  prefill resolved); `saveSigningTemplate` (requireClientAdmin; funding title and name through clientCopyProblem, EF7; the PDF read once through
  signing_document_key, checked, hashed, dry-run stamped with its fields; signing_template_save); `archiveSigningTemplate`; `sendFromTemplate`
  (any member who reaches the client; prefill resolved in TS; signing_create_from_template; the server issues the link and emails it). Refusals
  in words (sendRefused).
- src/app/(public)/s/[token]/sign/route.ts: the signer's own text and checkbox fields come with the same form post (`field-<id>`), filled through
  signing_field_fill before signing (SG008 → "Fill every required field first."); the last signer's stamp reads the fields after the fill and
  draws every field. link.ts SIGNER_ERRORS gains SG008.
- src/app/(public)/s/[token]/page.tsx + src/components/signing-fields-form.tsx: the signer's own fields, in page order, inside the sign form
  (works without JavaScript); what signing fills is listed in words; a prefilled value is shown; on screens ≥ 768 px the pages are drawn beside
  with the signer's boxes marked (aria-hidden; the list names them). document/route.ts: `?in=page` (the page drawing's fetch) counts as shown on
  the signing page, like its frame.
- src/components/pdf-pages.tsx: `loadPdf` and `PdfPages` (fetch no-store, at most 100 pages, one canvas per page with aria-hidden and "Page n of N",
  redrawn on resize, a refusal's status and words to the caller).
- src/components/signing-field-editor.tsx: name, title, a saved contract or an upload, signers (role; the contact, a team member, someone else;
  add, move up/down, remove with their fields), link and reminder days, the exclusions tick, Save; the fields section: drag a kind onto a page,
  or "Kind of field to add" / "Who fills it" / "On page" and **Add field** (page centre, focus on the new field); each field is a button named
  "<kind or label> for signer n (role), page p" (colour per signer only repeats it); arrows 1 %, Shift+arrows 10 %, Delete/Backspace removes,
  pointer drag; the selected field's number boxes (page, from left, from top, width, height in %), kind, who fills it, label, filled from the
  record (text), required (text and checkbox), Remove field; live-region announcements; a 401 from the PDF route shows the code form (StepUp).
- Pages: documents/templates/page.tsx (list; New template and Archive for owners and admins; staff told they send templates),
  documents/templates/[templateId]/page.tsx ("new" or an id; owners and admins only), documents/templates/[templateId]/pdf/route.ts (I25:
  client_powers admin, then vault_open 'review' with the member's session, then Storage with the service role, unseal, re-hash against the
  template's hash; `new?document=<id>` for a contract not saved yet; 401/403/409/410 in words; no-store).
- documents/page.tsx: a Templates link. documents/[requestId]/page.tsx: "From the template", each signer's fields filled or not.
- send-for-signature-form.tsx: a "Template" select (when the client has templates): choosing one hides the rest, and Send for signature sends it
  (sendFromTemplate) — one choice and one click from a contact or a deal. Contact and deal pages pass the templates (data/load.ts signingTemplates).
- Engine: catalog.ts action `signing.send` "Send a document for signature" (core, Messages, needs email_provider, at_most_once, defaultOnFail
  task; params template_id, expires_in_days 1–60 (30), remind_every_days 0–14 (3)); registry.ts ParamField input `template` and
  DescribeNames.template; step-card.tsx renders it (archived one reads as gone); load.ts BuilderOptions.templates; workflow-builder.tsx,
  actions/workflows.ts pass template names. executors.ts `signingSend`: the run's contact (NO_CONTACT without), the run's deal when it is a
  deal's run, prefill through placeholderContext + prefillValues (MISSING_VALUE for a required one), NO_EMAIL_SENDER, the server's token,
  `signing_send_from_template` through scopedDb (C2), SG012 → SIGNER_NOT_MEMBER, 22023 template → TEMPLATE_GONE, SG001/2/5/10/11 kept;
  `step.sent` as soon as the request exists; then the step's reminders written to the request, then the request email to signer 1 (a held
  email's reason is the done step's note; the tick retries it).
- describe.ts REASON_TEXT: SG008, SG010, SIGNER_NOT_MEMBER, TEMPLATE_GONE. common.ts CODE_MESSAGES SG008, SG010. audit/labels.ts:
  "a signing template", "a field of a signing template" (Added/Changed/Deleted; an archive is a change).
- tests/unit/admin-client-guard.test.ts: the template PDF route allowed (vault_open first, as 84b's signed route).

## TDD evidence

RED (before the code):
- pgTAP signing_fields.test.sql: planned 37, ran 0 (signing_template_save missing).
- Unit: 4 files failed, 6 tests (fields.test.ts and pdf-pages.test.ts could not import their modules; pdf.test.ts "each field is drawn inside its
  box on its page" (5 pages, not 4), "a field on a 90°-rotated, cropped page is drawn inside its box" (nothing drawn there), the certificate's
  fields; definition.test.ts "Send a document for signature needs an email provider and a template" (no such action)).
- Integration signing-fields.test.ts was written after the code (not RED evidence), but its first run failed 3 of 4: one on a real defect (the
  last signer's own typed values were missing from the signed copy: the route read the fields before filling them; fixed in e4af4b2), two on the
  test (an earlier test's workflow still on; vault_open logs `download`, not `open`).
- E2E signing-fields.spec.ts was written after the UI (not RED evidence); its first run failed on the test's own helper (a button is not found by
  label).

GREEN (the final gate, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`):
- npm run test:db: Files 82, Tests 4393, PASS (signing_fields 37).
- npm test: 179 files, 4582 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 41 files, 401 tests passed (signing-fields 4; signing 14, signing-staff 8,
  signing-signers 6 unchanged; demo.test gained the step's sample: its first full run failed 1 because the new executor had no demo sample).
- typecheck clean; lint clean; gen:types: no diff (line endings only); build OK (the pdf.js worker bundled).
- E2E: signing-fields.spec.ts 3/3. WHOLE suite (users.ts, a shared helper, changed): 296 passed, 0 failed (16.3 min).
- npm run demo:reset: done.

Existing tests changed (behaviour or names changed, each in the file): signing.test.sql (signing_create's new signature), rls.test.sql and
access.test.sql (a contract, a template and a field per client, a field per request), registry.test.ts (the new action's label, sample, task on
failure, at-most-once), describe.test.ts (UPDATE is a trigger operation, not a code), placeholders.test.ts (the four new keys), labels.test.ts
(the two settings tables), copy.test.ts (the three new components read by the M17 grep), admin-client-guard.test.ts, demo.test.ts.

## Deviations, with reasons

1. `signing_create_from_template` takes no `p_token_hash`: Ruling EN153 and link_tokens.test.sql forbid any member-callable function taking a
   token hash. It stores a hash nobody holds and sendFromTemplate issues the link with signing_issue_token (as sendForSignature). The
   service-role `signing_send_from_template` keeps `p_token_hash` as the brief names it.
2. New `public.signing_template_save` (security invoker, so the brief's "owners and admins write" policies decide): the template and its fields
   in one transaction (a failed field insert never leaves a template without fields). Template fields are replaced whole on each save (audited
   as delete + insert rows).
3. `signing_templates` gains `original_sha256` and `page_count` (the request needs both, and the brief's template functions take neither; the
   template PDF route's re-hash checks against it).
4. Prefilled fields: a field with `prefill` is a text field filled when the request is sent and never by the signer; a required one with no value
   for the record refuses the send (the action names the value; the engine step fails MISSING_VALUE; the database raises 22023).
5. With fields, the signed copy has no separate signature page (the brief: "with no fields, Task 85a's signature page"); the certificate still
   lists every signer's signing details and now the fields filled.
6. The engine's no-sender alerts go to the assigned person (engine_assigned_member: the deal's owner, else the contact's), else the client's
   owners (role owner only, as the brief's words; admins are not told).
7. One-off fields (`sendForSignature({ fields })`) are built in the action and database only; the send form offers templates for fields (the
   editor needs a saved template's PDF route). A one-off field placement in the send form is not built.
8. "Send from a template" lives in the send form on the contact and deal pages (the contact is the page's: one choice of template, one click),
   not on the template page (which would need a contact picker over every contact).
9. mail.ts and providers.ts needed no change (the step uses sendSigningRequest and the client's sender as any send does).
10. The template editor drag uses HTML5 drag and drop (pointer); its single-pointer and keyboard alternative is Add field (WCAG 2.5.7). A placed
    field moves with the pointer (pointer events) or the keys.
11. `fields_filled` is not marked in-person in private.signing_event (its list of in-person kinds is unchanged); the certificate's in-person line
    comes from the signed event as before.

## Concerns for later

- Lawyer packet line 10 (from the brief) stands: may a business countersign through a workflow step that sends on its behalf, or must a person
  press Sign each time? Today a person always signs; the step only sends.
- A template's fields are replaced whole on each save: every save writes one audit row per old field (delete) and per new field (insert), up to
  200 rows for a 100-field template.
- A field value too long for its box is cut at the box's edge in the PDF (ponytail comment); the record keeps it whole.
- The editor's page drawing needs a code from the last 5 minutes (vault_open); after that the page asks for a fresh code (StepUp) and draws
  again. Saving needs no fresh code (the action reads the file through signing_document_key, logged).
- The signer page draws its pages only on screens 768 px and wider, as Task 84a's frame; a phone signer reads the field list and opens the
  document.
- The engine step's prefill reads the run's deal only on a deal's run; a contact's run has no deal, so a template with a required deal value
  fails MISSING_VALUE there.
- A template whose contract is later disposed or changed fails at send (SG002), and the template PDF route says the file changed (409).

## Fix round 1 — progress

- Done and committed in ac7c949: I1, I2, I3, I4, M1, M2, M3, M4, M5, M6, M7, M8. Migration 20261013214752_signing_fields_fixes.
- Green so far, after a db reset and the seeds: test:db 83 files and 4408 tests; unit 4588; integration 401; typecheck and lint clean; signing e2e 18/18.
- In progress: npm run build, the gen:types check after the commit, demo:reset, and the full fix-round write-up below.

## Fix round 1 (review I1–I4, M1–M8)

Commit ac7c949 fix(signing): values from the record read by the database, every filled value shown before signing and printed in full,
one request per engine step (Task 85b review I1-I4, M1-M8). New migration 20261013214752_signing_fields_fixes.sql
(`npx supabase migration new signing_fields_fixes`). Every function is re-created from its newest body (20261013203551, or 20261013200806 for
signing_document_key), with its grants restated. Every changed signature was dropped and created again.

Fixes:
- **I1.** The signer page has a new "Already filled in" section. It lists, read-only, every field that holds a value:
  - "Filled in from the record: <field>, page p: <value>";
  - "Filled by signer N (<role>): <field>, page p: <value>".
  On wide screens the values are drawn on the pages too. The signer's own inputs are unchanged. The e2e checks that the countersigner sees
  the client's company name before signing.
- **I2.** The certificate prints each field's stored value in full:
  - "Field filled: <field>, page p, <UTC>: <value>", wrapped;
  - a ticked box reads "ticked".
  A value cut to fit its box ends in "…". Each typed text input has the hint "Numbers that look like a card or Social Security number are
  kept masked."
- **I3.** StampField carries `prefill`. Values from the record go in a request-level block before the signers: "Filled in from the record
  when sent: <field>, page p, <time>: <value>". They are never listed as a signer's own entries.
- **I4.** No signing function takes `p_prefill` any more: signing_create, signing_create_from_template, signing_send_from_template,
  private.signing_start and signing_put_fields are all re-created without it.
  - The new `private.signing_prefill_value` reads each value from the request's contact and deal, the client, and its first location. The
    deal value is written `'$' || to_char(cents/100, 'FM999,999,999,990.00')`, the same as formatMoney.
  - The action still names a missing required value before sending, as a message only; it passes nothing to the database.
- **M1.** signing_complete takes `p_initials text default null` and `p_date_signed text default null`. Each must be 1–20 or 1–40 characters
  with no control characters, else 22023. The signer route makes both once and uses the same strings for the stamp and the call. Without them,
  signing_complete derives them as before.
- **M2.**
  - The signer page shows "Your initials: JD", worked out live from the typed name. Without JavaScript it shows the rule in words.
  - Initials boxes always get the typed initials. A drawn signature goes only in signature boxes.
  - The certificate says "Initials: typed from the signed name" for a signer who drew.
- **M3.**
  - signing_requests has a new `engine_key` column, with `unique (client_id, engine_key)`.
  - signing_send_from_template takes `p_engine_key`, the step key. A repeat of the step returns the request it already made.
  - The executor looks for that request first. If found, the step is done with SIGNING_ALREADY_SENT and nothing more is sent.
  - Other 22023 refusals now get codes with words: TEMPLATE_GONE, MISSING_VALUE, SIGNER_TWICE, DEAL_NOT_CONTACTS, SIGNER_INVALID.
- **M4.** The canvas renders with `annotationMode: AnnotationMode.DISABLE`.
- **M5.** Fields are now placed within the page as pdf.js shows it (`shownBox`): the CropBox with its corners normalised, cut to the
  MediaBox.
- **M6.** The editor has a "Placed fields" list of full-size buttons, "Choose <field>". They wrap at 375 px.
- **M7.** The exclusions tick is never pre-ticked.
- **M8.**
  - stampSigned throws `FIELD_PAGE` for a field on a page the document does not have. The signer route answers "This document's fields do
    not fit its pages. Ask the sender for a new link." (code FIELDS).
  - sendFromTemplate reads the template's file again and checks it against the template's hash. A changed file is refused: "This template's
    document changed since it was saved…". This works because signing_document_key now admits a live template's document.
- **M9.** Not changed (acceptable, per the review).

RED, before the fix:
- pgTAP signing_fields_fixes.test.sql: planned 15, ran 1, which failed ("no signing function takes values to fill in from its caller").
- Unit pdf.test.ts: 5 new tests failed: the cut value and full certificate value, the record block, typed initials with a drawing, CropBox
  larger than MediaBox, and a field on a missing page.
  - The test helper's "Page n" text sat inside the first field boxes, so the earlier placement tests could pass by chance. It was moved clear
    of every box, and they still pass.
- E2E signing-fields.spec.ts test 2 failed: the countersigner did not see "Filled by signer 1 (Client): Company name, page 1: Casey Co LLC".

GREEN, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`:
- npm run test:db: 83 files, 4408 tests, PASS. signing_fields_fixes has 15. signing_fields still has 37: it now uses the new signatures, and
  its masked prefill comes from the contact's name.
- npm test: 179 files, 4588 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 41 files, 401 tests passed.
- typecheck and lint are clean.
- gen:types: no diff after the commit (line endings only). The commit carries the new signatures.
- build: OK.
- Signing e2e (signing-fields, signing, signing-signer, signing-signers): 18/18. The first run had 2 failures:
  - axe at 375 px found horizontal overflow from the new list buttons; fixed by letting them wrap;
  - one more failure did not happen again on the next two runs.
  The whole e2e suite was not re-run: no shared helper changed this round.
- npm run demo:reset: done.

Not covered by a test: the executor's SIGNING_ALREADY_SENT pre-check. Its database side, a repeat returning the same request, is covered in
pgTAP.

Concern: the e2e failure that did not happen again was not identified (the run's output was not kept).

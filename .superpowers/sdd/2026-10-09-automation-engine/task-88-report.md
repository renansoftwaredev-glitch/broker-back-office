# Task 88 report: write your own document, and photo/scan upload (EN176; lane 2, feat/lane2d)

**Status: DONE_WITH_CONCERNS**

## Commits (feat/lane2d, on 71b77912)
- 0cf9c6dc feat(db): written content table, template version, signing_template_save takes the content
- 9512a49c feat(signing): composePdf (server render), writtenSchema, saveSigningTemplate/previewWrittenDocument, photos to PDF
- 6eaebdf4 feat(signing): "Write it here" UI (DocumentWriter), "Or photos or scans of the pages", version on the page
- 2efb622c style(signing): lint fix in document.ts
- a0dc93cf test(db): fixture rows and admin-only listing for the new table in access/rls coverage tests

Migration: `20261015034558_signing_written.sql` (made with `npx supabase migration new`). It needs a re-stamp at merge, after feat's newest migration.

## What was built
- **Database** (`supabase/migrations/20261015034558_signing_written.sql`)
  - `signing_templates.version`: starts at 1 and goes up when the document id or hash changes.
  - `public.signing_template_contents`: one row per template, holding `content` jsonb (at most 1 MB [A], must be an object) and `logo` bytea (a PNG, 8 bytes to 200 KB [A]). Row-level security lets only owners and admins (`admin_client_ids`) read or write it. Grants are explicit. A `reject_sensitive('content')` trigger refuses SSNs and similar values (CR020), and `set_updated_at` keeps the timestamp current. There is no audit trigger, so the document's contents never reach the audit log; the template row's own audit still records each new version.
  - `public.signing_template_save` was re-created from its newest (and only) body in 20261013203551. It gains `p_content jsonb default null, p_logo bytea default null` as its last two arguments. The old signature is dropped, so there is no overload, and the grants are restated. A null `p_content` (an uploaded PDF) deletes any written content.
- **`src/lib/signing/document.ts`** (shared by browser and server): `writtenSchema`. A document is a list of blocks: heading, subheading, paragraph, bulleted and numbered lists (lines of runs: text that is plain, bold or italic, or `{merge}`), signing boxes (signature, initials, date signed, text, each for signer 1–10, with an optional label) and page breaks. Strict objects throughout, so it never holds HTML. Merge keys are limited to `PREFILL_KEYS`: no vault values, SSN, EIN or card. Limits [A]: 50,000 characters, 500 blocks, 100 boxes and values combined.
- **`src/lib/signing/pdf.ts` `composePdf`**: lays the document out on Letter pages with the standard fonts.
  - Words wrap; a word too long for a line is cut. A page break starts a new page, and a signing box never splits across pages.
  - The logo goes at the top left of page 1.
  - Every signing box becomes a field for its signer. Every value chip becomes a required `text` field with that `prefill` key, held in a reserved space on the line [A width per key].
  - More than 100 pages throws SG007. The PDF's metadata names the business.
- **`src/lib/actions/signing.ts`**
  - `saveSigningTemplate` now takes either `document_id + fields` (as before) or `content (+ logo)`. For content, the server renders the PDF, runs `checkPdf`, `checkFields` and `dryRun`, and only then stores the file in the vault through `storeText`. If the result is byte-identical to the template's current file, it keeps that file and the version does not change.
  - Funding clients' written text goes through the same copy rules as the title and name (`clientCopyProblem`).
  - The logo is checked by its bytes (`checkPng`, at most 1200 x 400 pixels and 200 KB).
  - New `previewWrittenDocument` (owners and admins only) returns the rendered PDF and its fields; nothing is stored.
- **`src/lib/signing/photos.ts`** (runs in the browser):
  - Each photo's first bytes are checked; HEIC and non-photos are refused in plain words.
  - Each photo is decoded with `createImageBitmap(..., {imageOrientation: "from-image"})`, so the camera's rotation is applied.
  - It is redrawn on a canvas at most 2000 px on the long side and re-encoded as JPEG at quality 0.8. `stripJpegMetadata` then removes the APP1–APP15 and comment segments again.
  - Each photo is fitted to a Letter page (landscape for a wide photo, 18 pt margin) and the pages are joined with pdf-lib, loaded only when photos are chosen.
  - The result goes through the existing `uploadContract` (encrypted in the browser, under 10 MB, checked as a PDF) and, on save, the server's `checkPdf`.
  - Limits [A]: 1 to 20 photos, each up to 25 MB.
- **UI**
  - `src/components/document-writer.tsx`:
    - The writing area is contenteditable sections between signing boxes and page breaks. Only a whitelist walk reads it back into blocks, and the page is always drawn with createElement/textContent, never innerHTML. Pasting keeps plain text only, and drops are blocked.
    - The toolbar (role toolbar, one tab stop, Left/Right/Home/End move inside it) has: text style, Bold, Italic, bulleted and numbered lists, Insert a value (grouped menu with the "never an SSN…" note), Add a signing box (kind, who fills it, label; it splits the section at the cursor's paragraph), Page break, and Logo.
    - The logo is redrawn in the browser as a PNG of at most 1200 x 400 px and 200 KB.
    - Each signing box is a labelled group ("Signature box for signer 1 (Client)") with move up, move down and remove.
    - Adding, moving and removing are announced in a live region.
    - The Write / Preview pages tabs show the preview at page size with each box and value outlined in its signer's colour.
  - `signing-field-editor.tsx`: a "The document" choice (Upload a PDF or photos / Write it here), the input "Or photos or scans of the pages", and the text "A Word or Google Docs file? Save it as PDF first." on the PDF upload. In write mode, Save sits after the document.
  - The template page loads the written content and logo and shows "Version n. Documents already sent keep the version they were sent with."
  - `pdf-pages.tsx` now accepts bytes as well as an address.
- **Design**: spec `design/signing-88-spec.md`; mocks `design/mock-write-document.html`, `mock-write-signing-box.html`, `mock-write-preview.html`, `mock-photo-upload.html`, with PNGs in `design/mocks/88/` (source `mock-src/signing-88.mjs`).

## New dependencies
None. The work reuses `@pdfme/pdf-lib` 6.2.1, `pdfjs-dist` and the browser's canvas.

**HEIC is not supported.** The upload stack recognises HEIC by its bytes, but Chrome cannot decode it. It is refused with the words: "HEIC photos cannot be read here. On an iPhone, choose the photos in Safari (it sends them as JPG), or set Settings, Camera, Formats to Most Compatible."

## Tests (exact counts, all run in lane 2)
- `npm run test:db`: Files=111, Tests=5530, PASS (new `signing_written.test.sql` has 24 tests; `signing_fields`, `access` and `rls` were updated).
- Unit: 214 files, 5072 tests, all pass (new `document.test.ts` 7 and `photos.test.ts` 5).
- Integration: 544 tests, 542 pass. The 2 failures were in `connectors-stripe-connect.test.ts` (invoice chaser), a file this task does not touch; re-run alone it passed 17/17, so this looks like timing under load. New `signing-write.test.ts` 3/3 passes.
- typecheck: clean. lint: 0 errors, 1 warning that was already there (`.superpowers/.../mock-src/partners.mjs`, unused `CSS`). `next build`: compiled successfully. `gen:types`: no diff.
- E2E: signing.spec, signing-fields, signing-handoff, signing-signer, signing-signers, signing-write (new, 4 tests), partners and design: **69 passed**. Unit and e2e were not run at the same time.
- `npm run demo:reset` was run afterwards.

**Seen failing first:**
- The new unit tests failed with the modules missing.
- `signing_written.test.sql` failed with `signing_template_save(…, jsonb, bytea) does not exist`.
- The new integration test failed with the words drawn one by one (fixed by drawing each run of one font as a single string).
- The first e2e run failed: typing was wiped on re-render (inline ref callback), fixed with a stable `Section` component.
- `access.test.sql` (tests 5, 7, 10, 12) and `rls.test.sql` (tests 7, 12) failed until fixture rows for the new table were added.

## Screenshots
`design/built/88/`: write-document 1440 + 390, write-signing-box 1440, write-preview 1440 + 390, photo-upload 1440 + 390.

## Deviations
1. **Values from the record are filled at send through the existing prefill fields**, not by re-rendering the PDF for each person. Each chip is a reserved space on its line (a light underline) that becomes a required "filled in from the record" text field. Why: one-after-another, hand-off, bulk send, the engine step and the template file-hash check all keep working unchanged.
   - Cost: a long value shrinks to fit its space, down to 4 pt, then is cut with "…". The signing record keeps the whole value.
   - A missing value refuses the send with the existing wording, "…or make that field optional", but written chips cannot be made optional.
2. **Images are converted and re-encoded in the browser, not on the server.** The vault's upload encrypts in the browser, so the server never receives the images. The server checks the resulting PDF with `checkPdf` like any upload. The content check and metadata removal are unit-tested on the pure functions; upright orientation is checked in e2e.
3. **The logo is uploaded in the editor** rather than taken from `payment_settings.logo_url`. Fetching that URL on the server would risk SSRF.
4. **Versioning is a counter on the template.** Requests already hold their own file and hash (`original_document_id`, `original_sha256`), which the integration test proves across a version change. Requests do not store the version number.
5. **Toolbar styles are three:** Text, Heading and Small heading, which become h3 and h4 in the editor to keep the page to one h1. Bold and italic use the browser's `execCommand`, which is deprecated but universally supported.

## Concerns
- `execCommand` (bold, italic, formatBlock, lists, insertText) is deprecated. If a browser drops it, those toolbar buttons stop working; typing, values, boxes and the stored model do not depend on it.
- Characters outside Windows-1252 print as "?". This is the existing `winAnsi` limit, and the preview shows it.
- `signing_template_contents` is not audited on purpose. A content change always produces a new PDF, and that new document id or version is audited on the template row.
- The detector flags the 6 px coloured left border on signer rows in the field editor. That predates this task (Task 85b) and is unchanged.
- Integration had 2 failures in the Stripe invoice chaser under a full run (it passed 17/17 alone).
- Merge: migration 20261015034558 must be re-stamped after feat's newest.

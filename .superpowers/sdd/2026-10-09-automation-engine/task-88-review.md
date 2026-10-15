# Task 88 review: write your own document, and photo/scan upload

Reviewer, 2026-10-15. Lane 2, `feat/lane2d`, commits 0cf9c6dc … a0dc93cf on 71b77912 (5 commits, 18 files, +2283/-71).

What I read:
- the brief, the report, `task-88-package.diff` and Ruling EN176;
- the Task 84a–87 reviews and re-reviews, for the earlier rulings on PDFs, scripts and function bodies;
- the mocks in `design/mocks/88/` and the screenshots in `design/built/88/`;
- the full source in the lane-2 checkout: the migration, `document.ts`, `pdf.ts` (`composePdf`, `winAnsi`, `checkPdf`, `checkPng`), `photos.ts`, `upload.ts`, `actions/signing.ts`, `document-writer.tsx`, `signing-field-editor.tsx`, the template page, `pdf-pages.tsx`, `load.ts` `signingContracts`, `private.reject_sensitive`, and the pgTAP, integration and e2e tests.

Checks I ran:
- I diffed the re-created `signing_template_save` against its newest earlier body.
- I listed every migration that defines it, and every caller of it.

This review is read-only. I ran no tests and made no edits. Skills used: security-review, and impeccable (critique only).

## Verdict: Changes needed

There are no Critical findings. The security core is sound:
- the content is structured;
- nothing is ever set as HTML;
- pasting keeps plain text only;
- a value can only come from `PREFILL_KEYS`;
- row-level security limits the content to owners and admins, and the content is never audited;
- the function was re-created from its newest body, with no overload and its grants restated;
- the template file-hash check still applies;
- a request already sent keeps its own file.

Four Important items need a fix round:
1. switching the document type loses unsaved writing;
2. a missing record value leaves the sender stuck;
3. every saved written version shows up in the "saved contracts" list;
4. 20 photos can go over the 10 MB limit.

## Security checks

| Check | Result |
|---|---|
| Stored XSS: editor | `draw()` (document-writer.tsx:69-112) builds the page with `createElement`/`textContent` only, and `chip()` (:59-66) uses `textContent`. Nothing is set through `innerHTML`/`dangerouslySetInnerHTML`. On load, the page runs `writtenSchema.safeParse` (page.tsx), so content stored by a direct call to the database function that does not match the schema is never drawn. **Pass.** |
| Paste and drop | `onPaste` (:495-498) calls `preventDefault`, then `insertText` with `text/plain`. `onDrop` calls `preventDefault`. Even if markup reached the DOM, `read()`/`readLines()` (:118-196) keep only text, bold, italic, line breaks, lists, headings and `data-merge` chips checked against `isKey`. **Pass.** |
| Preview, signing page | The overlay labels and field labels are React text. pdf.js runs with `isEvalSupported: false`. **Pass.** |
| PDF | `drawText` and `setTitle` go through pdf-lib's encoded strings, so text cannot break out of the content stream. The text goes through `winAnsi` first. `composePdf` adds no annotations, actions or attachments. **Pass.** |
| Merge fields | `mergeRun` is `z.enum(PREFILL_KEYS)` (document.ts:25). Those keys are contact first name, last name and email; deal name and value; business name, address and phone. There is no vault value, SSN, EIN or card. The values are filled at send by the existing `prefillValues`. **Pass.** |
| Photo re-encode skipped by a malicious client | The client could upload any PDF. But an owner or admin can already do that through "Upload a PDF", so the photo path opens no new hole. On save, the server decrypts and runs `checkPdf`: the `%PDF-` bytes, at most 10 MB, 1 to 100 pages, not encrypted, no XFA, and no markup annotations. Any metadata the client chose not to strip only affects that client's own file. **Acceptable.** One part of `checkPdf` is missing; see Minor 6. |
| Logo | The editor redraws the logo as a PNG. On the server, `z.base64` checks the length, `checkPng` checks the magic bytes and that the IHDR is at most 1200 x 400, and the byte length must be at most 200 KB (signing.ts `logoBytes`). The database checks the magic bytes and a size of 8 B to 200 KB (migration:20). `embedPng` decodes the logo to pixels, so PNG text chunks never reach the PDF. Nothing is fetched by URL, so there is no SSRF. **Pass.** |
| Versions and file hash | `version` goes up only when `(document_id, sha256)` changes (migration:71). An unchanged save reuses the current file (signing.ts:479-481). `checkTemplateFile` (:554-562) still compares the stored file's hash on every send path (:594, :649, :792). The integration test proves that a request sent at version 1 signs on its own file after version 2 is saved. **Pass.** |
| RLS, grants, audit, CR020 | Select, insert, update and delete are allowed only for `admin_client_ids()`. Everything is revoked from anon. There is no audit trigger (pgTAP checks this). `reject_sensitive('content')` is in place. **Pass.** One gap: the CR020 check can be split across runs (Minor 5). |
| Database function | `signing_template_save` is defined only in 20261013203551 and in this migration. The new body equals the old one plus the version line and the content block. The old signature is dropped and the grants are restated. pgTAP asserts there is exactly one. The only caller is `signing.ts:483`. **Pass.** |
| send_gate / call_record / health_check | The migration does not touch them. **Pass.** |

## Critical

None.

## Important

**I1. Switching "The document" to "Upload a PDF or photos" throws away everything written that has not been saved.**
- Where: `signing-field-editor.tsx:486` mounts `DocumentWriter` only while `way === "write"`, and the radio at :369 changes `way` with no warning.
- What happens: the writer's text is held only in its contenteditable sections, so unmounting it discards the text.
- Failure:
  1. An admin writes two pages.
  2. They click the other radio card by mistake, perhaps while reading its description.
  3. They click back to "Write it here".
  4. The editor is empty for a new template, or back to the last saved version for an old one.
- Fix: keep `DocumentWriter` mounted and hide it with `hidden={way !== "write"}`, the same way the Fields section is hidden at :498.

**I2. A record value that is missing refuses the send, with words that point to an impossible fix.**
- Where: `signing.ts:385` says "…or make that field optional." A written template's values are always `required: true` (pdf.ts `composePdf`, the `place(... required: true, prefill)` call), and the writer has no way to make them optional.
- Failure: a template uses "Deal name" or "Deal value" and is sent from a contact, not a deal. Every send is refused, and the advice cannot be followed. The same happens with "Last name" for contacts who have no last name. In a bulk send, each of those recipients fails.
- Fix: change the words so they work for both kinds of template. For example: "This document fills in the deal name from the record. Add it to the record (deal values need a send from a deal), or take that value out of the template." Optional values can come later if clients ask for them.

**I3. Every saved version of a written document, and every save refused after the file is stored, appears as a sendable contract in "saved contracts".**
- Where: `saveSigningTemplate` calls `storeText` (signing.ts:481) before the RPC. The RPC can still refuse the save, for example with CR020 for a sensitive number, an archived template (42501), or a duplicate name.
- Effect: `signingContracts` (load.ts:186-199) lists every `class=contract, source=staff, application/pdf` document. That list feeds the template "Document" select and the send form.
- Failure:
  - After 8 edits, the client sees 8 identical "contract-N.pdf" entries next to their real uploads.
  - A save refused for "SSN 123-45-6789" (the integration test at line 183 does exactly this) leaves that PDF stored in the vault and offered as a contract.
- Fix:
  - If the RPC fails, mark the document just stored as deleted.
  - Leave out of `signingContracts` any document that is the `document_id` of a template whose contents row exists.
  - Optionally, delete the previous version's file when no request uses it.

**I4. Twenty photos can make a PDF over 10 MB. The upload then fails with "Use a PDF of 10 MB or less", which is wrong for someone who chose photos.**
- Where: each page is re-encoded at up to 2000 px and quality 0.8 (photos.ts:11-12). A phone photo of a printed page at that size is commonly 0.4–0.8 MB, so 15–20 pages can come to 8–16 MB. `uploadContract` then refuses (upload.ts:18), and the error is shown under the photos input.
- Testing: not verified by a run. The e2e test uses a single synthetic photo.
- Fix: after `imagesToPdf` (photos.ts:115), if the PDF is over about 9.5 MB, rebuild it at a lower size, for example 1600 px and quality 0.7, then 1300 px and 0.6. If it is still too large, say in plain words: "These photos make a file over 10 MB. Choose fewer pages, or photos taken closer to the page." Add a unit check of the budget step.

## Minor

1. **Characters outside Windows-1252 print as "?" without warning in the writer.**
   - Accented Latin letters are fine. é (U+00E9), ñ (U+00F1) and ü (U+00FC) are in 0xA0–0xFF, which `winAnsi` keeps (pdf.ts:25-30), and Helvetica's WinAnsi encoding prints them. Curly quotes, dashes, • and € are in `WIN_ANSI_EXTRA`.
   - ł, ő, ș, Cyrillic, CJK, emoji, ≥ and ✓ become "?", and the user only finds out in the preview.
   - Fix: in `content()` (document-writer.tsx:437), compare each run with `winAnsi(text)`. If any character would be replaced, show "These characters cannot be printed and will show as ?: ł ő" under the editor.
2. **A long unformatted paragraph hits the run limit with zod's default English.**
   - `textRun.text.max(5_000)` has no message (document.ts:20), and neither do `lines.max(1_000)` or `.max(500)` (:29).
   - Failure: a pasted 900-word clause is refused with "Too big: expected string to have <=5000 characters".
   - Fix: add plain-words messages, or raise the run limit to `MAX_TEXT`, since the total is already capped.
3. **Keyboard and screen-reader details.**
   - Escape closes the value and box panels but leaves focus on the removed element (:602, :619). Return focus to the toolbar button.
   - The list buttons have no pressed state. Add `aria-pressed` from `queryCommandState("insertUnorderedList")` and `("insertOrderedList")`.
   - The Write and Preview tabs do not move with the arrow keys.
   - A value chip is read as plain text ("Contact first name") with nothing saying it is filled in from the record. Add a visually hidden " (filled in from the record)" inside the chip; `readLines` reads `data-merge` before the text, so this is safe.
   - The live region does not repeat the same words when they come twice in a row (for example two page breaks in a row).
4. **"Values in brass are filled in from the record" (:538).**
   - "Brass" is an internal colour name, and the sentence relies on colour alone.
   - Use: "Values from the record (shaded, like First name) are filled in for each person you send it to."
5. **The CR020 check runs on each JSON string separately (`private.json_strings`), so a sensitive number split across runs is not caught.**
   - Failure: a number typed with part of it in bold ("123-45-" in bold, then "6789") is stored, and the PDF prints it.
   - Fix: in `signing_template_save`, also run `private.sensitive_kind` on each line's runs joined together.
6. **Carry, not a regression in this task: `checkPdf` does not refuse script or actions.**
   - It does not refuse catalog `/OpenAction`, page or catalog `/AA`, `/Names /JavaScript` or `/Names /EmbeddedFiles` (pdf.ts:56-71).
   - The signer page shows the original file inline in an iframe, in the browser's own PDF viewer.
   - Task 88's own PDFs (`composePdf`, `imagesToPdf`) contain none of these, and a crafted PDF could already be uploaded since Task 84a.
   - Recommend a small hardening task that refuses them as SG007.
7. **Design against the mocks.**
   - Each signing box always shows its full form (Who fills it, Label) inside the page. The mock shows a compact summary ("Label: Your signature" plus the move and remove controls). On a long document this breaks up the page. Show the summary and expand on focus or Edit.
   - The value menu pushes the page down instead of floating like the mock. This is acceptable.
   - At 390 px the preview page is an unreadable thumbnail. Add a line such as "Turn your phone or use a computer to read the pages", or let the user open the page full width.
   - There is no 390 px screenshot of the signing box (`write-signing-box-390.png`) to set beside the mock. Add one.
8. **`compose` reports any `composePdf` failure as "This logo could not be read" whenever a logo is present (signing.ts `compose` catch).** Check whether the error came from `embedPng`, for example by embedding the logo in its own try.
9. **Multiple spaces collapse to one space in the drawn text, but the layout still counts their full width (pdf.ts `units`/drawing loop).**
   - A value box placed after double spaces sits slightly to the right of the text before it.
   - Fix: append the gap's own text instead of `" "`, or collapse spaces in `units`.

## Rulings on the report's concerns

- **`document.execCommand` is deprecated: accepted.**
  - Every engine still implements it, and contenteditable formatting has no replacement.
  - The stored model, typing, values, boxes and the `read()` whitelist do not depend on it.
  - Carry: if a browser drops it, rebuild bold, italic and lists on `beforeinput`.
- **"?" for characters outside the PDF fonts: accepted for launch, with Minor 1.**
  - é, ñ and ü print correctly.
  - Fonts: when a non-Latin-1 client appears, embed a Unicode font with fontkit, as the existing ponytail note says.
- **Missing values cannot be made optional: accepted as a design choice, but the words must change (I2).**
- **Long values are shrunk, down to 4 pt, then cut with "…": accepted.** The signing record and certificate keep the whole value. 4 pt is hard to read, but only very long values reach it.
- **`signing_template_contents` is not audited: accepted.** It matches the brief. The template row's audit records each new document and version.
- **The detector flags the 6 px border on signer rows: accepted.** It predates this task (85b).
- **Integration flake in the Stripe invoice chaser: accepted.** The file is untouched by this task and passes 17/17 alone.
- **The migration needs a re-stamp after feat's newest migration: required at merge.**

## Rulings on the deviations

1. **Values filled at send through prefill fields, not by re-rendering the PDF for each person: accepted.** It keeps the file-hash check, hand-off, bulk send and the engine step unchanged. I2 covers the cost.
2. **Images re-encoded in the browser: accepted.**
   - The vault encrypts in the browser, so the server never sees the images.
   - On save, the server checks the resulting PDF with `checkPdf`.
   - A client that skips the re-encode gains nothing beyond what "Upload a PDF" already allows.
3. **The logo is uploaded in the editor rather than fetched from `payment_settings.logo_url`: accepted.** This is correct, because fetching the URL on the server would risk SSRF.
4. **Versioning is a counter on the template: accepted.** Requests already hold `original_document_id` and `original_sha256`, and the integration test proves it.
5. **Three text styles, with execCommand for bold and italic: accepted.**
- **HEIC is refused in plain words: accepted.** The brief says "else say so", and the words give the iPhone way out.

## WCAG and 390 px

**What passes:**
- The toolbar has `role=toolbar` and one tab stop, and Left, Right, Home and End move inside it (:483-493). It is reachable with the keyboard, and Shift+Tab from the first section reaches it.
- Bold and Italic have `aria-pressed`.
- Each section is a labelled `role=textbox aria-multiline`.
- Each signing box and page break is a labelled group with Move up, Move down and Remove. Adding, moving and removing are said in a live region.
- After adding, focus moves to the new item.
- The colours of the signer headings are at least about 4.5:1 on their tint.
- At 390 px the toolbar wraps to two rows and stays sticky, the text reads at full size, and there is no sideways scroll.

**What fails:** see Minor 3 and Minor 7.

## Fix-round list

1. **I1:** keep `DocumentWriter` mounted and hidden, not unmounted, when "The document" changes. Add an e2e test that types, switches and switches back, and sees the text still there.
2. **I2:** change the missing-value words at signing.ts:385 so they work for written templates and for deal values sent from a contact. Add an integration assertion for a written template with "Deal name" sent from a contact.
3. **I3:** remove the stored file if the RPC fails after `storeText`. Keep written-template files out of `signingContracts`, and optionally delete the superseded version's file when no request uses it. Add an integration test: after two versions and one refused save, the saved-contracts list holds none of them.
4. **I4:** make the photos PDF fit a size budget of about 9.5 MB, stepping down the size and quality, and give a plain-words refusal if it still does not fit. Add a unit test of the budget step.
5. Minors 1–5 and 7–9 are cheap and fit this round: the "?" warning, the zod messages, the focus and ARIA details, the "brass" words, the CR020 check on joined lines, the compact signing box with a 390 px screenshot, the logo-error scope, and the gap width.
6. Minor 6 is a carry: a separate hardening task to refuse script, actions and attached files in `checkPdf`.

# Task F1-2f re-review 1 (fix round 1, EN725; fresh reviewer, 2026-11-09)

Lane 1, local `feat/automation-engine`, cb7ccb10..787c84ee (877e16c7 failing first, e3f50c57 the fix, 787c84ee the footer pin; 13 files,
+264 -27 outside the ledger; HEAD 680d814e adds ledger commits only). Read: EN725, EN726, the report's "Fix round 1 (EN725)" section,
`task-f1-2f-package-fix-1.diff`, every changed file's hunks in full, the new migration and pgTAP file; again `link_authorize`,
`vault_mark_disposed`, the vault removals, `winAnsi` and `wrap` in the signing PDF, and `linkView`'s boxes.

## Verdict

**Ready to merge.** C1, M1, M2 and M3 are closed. The fix round adds no new problem, and the first review's checks still hold. EN726's pin
change adds only `email` and loosens nothing.

## Findings (new or still open)

### Critical

None.

### Important

None.

### Minor

None.

## Each earlier finding

- **C1, closed.** `signedApplicationText` (`src/lib/vault/link.ts:461-471`) splits every line it gets (the document's lines, each box's
  title and body, each scope line, the disclosure) on `\r\n`, `\r` or `\n`, turns every other `\p{Cc}` into a space, and drops blank lines.
  - Against the PDF: `wrap` splits paragraphs on `\r?\n` (`src/lib/signing/pdf.ts:110`), so a multi-line answer gives the same lines in
    both. Two harmless differences: a lone `\r`, which no browser field produces, splits here while the PDF prints it as "?"; and a tab is a
    space here while the PDF prints "?" (`winAnsi` maps every unprintable character to "?", as it already did for any character outside
    Windows-1252). The kept text is the words, not the PDF's glyphs, and neither difference can stop a signature.
  - `link_application_text` is not redefined: its `[[:cntrl:]]` refusal stands as the guard. On the lane 1 database I swept every code
    point. Postgres's `[[:cntrl:]]` matches nothing outside U+0000-001F and U+007F-009F, all of which the TS side replaces, so the route can
    no longer trip it.
  - Tests: the unit case covers CRLF with a trailing blank, a lone CR, a tab in a title, a bell in a body and a newline in a scope value.
    The sign-route case covers a two-line answer with a tab and goes past the text to the permissions. The integration case
    (`funding-signing.test.ts`, "C1: ...") signs end to end with "Buy a second oven.\nHire one\tbaker." and reads back
    "Use of the money: Buy a second oven." and "Hire one baker." through `portalView`.
- **M1, closed.**
  - The text takes every sign box with published words (`boxes`, done or needed), read `order("position")` as `linkView` orders step 5.
    That is exactly the set step 5 shows: `linkView` drops boxes with no words, and an authorization request is only ever `needed` or
    `done`.
  - A done box with no sayable scope gets no scope lines, as the page shows none.
  - Only `needed` boxes go to `link_authorize`. That definer takes the request `for update` and only while `status = 'needed'`, so a
    retry or a second tab cannot record a permission twice.
  - A needed box must still be ticked and have words, so nothing is recorded that the page did not show.
  - The text's box words follow the request's own `authorization_text_id`, so a box agreed on an earlier try keeps the version agreed.
  - Unit and integration cases (a mint that fails once after the permissions, then a retry that signs the same reused request) cover it.
- **M2, closed.**
  - The email order is the connected account's reply-to, then the broker profile's email (read in the same single broker-profile query;
    `intakePage` still takes only `footer` and `phone`).
  - With neither email nor phone, the words are "contact {business} the same way you got this link". That is true for a copied link and for
    an emailed one, and names no channel that may not exist.
  - Keeping version 3 with the unchanged pin is right here. What `signing_consent` records is the SHA-256 of the rendered lines, so the
    record is exactly the text shown, whatever the branch (as version 2 already does with its reply-to address). The pin covers the
    both-contacts branch, which did not change. The changed branch is pinned word for word by the new unit test, and nothing outside test
    stacks has recorded the old fallback (F1-2f is not merged).
  - The page and the record match once lane 2 renders `portalDisclosure(...).lines` (EN724's one-line exception). The usual window remains:
    staff editing the contacts between page load and sign, as with version 2's reply-to.
- **M3, closed.** `private.funding_application_text_disposed` is a security definer with `search_path = ''` and no API role (checked on
  the lane 1 database). It runs after an update of `status` on `vault_documents`, only on the change to `disposed`, and deletes the text of
  any funding application whose original or signed copy that document is.
  - No path leaves the text behind. `vault_mark_disposed` is the only code that marks a document disposed. The removal sweep skips any
    document a signing request points at. Its hard delete runs only for a pending document with no stored object, and the portal original
    is `stored` the moment its request is made (`link_application_sign`), so no request's copy can take that path.
  - No path deletes the text too early. A copy is disposed only once stored and past its date, or under a legal hold never. When only one
    copy is held, the other's disposal takes the text, but the held PDF carries the same words, so nothing is lost.
  - pgTAP covers the original, a separate signed copy, a copy not due and an unrelated document; mutants D1 to D3 are killed.

## EN726

`tests/unit/funding/footer.test.ts:69` changes only the expected read from "legal_name, dba, address, phone" to "legal_name, dba, address,
phone, email". It is still an exact `toEqual` on the one read, and nothing else in the file changed.

## The first review's checks, again

Unchanged and still holding:
- C441's order: kept before any permission, consent or signature; a failure to keep signs nothing.
- The freeze, the SHA-256 tie, the table's privileges and the view's own-contact rule.
- C445's fixed shape, C448's version 2 for `/s/`, C449's guard, C450, C452 and C459.
- No new log line; lane 1 files only; `database.types.ts` unchanged (the new function is in schema private).

## Tests run here

Eight unit files (link, sign-route, disclosure, portal-disclosure, footer, intake-server, offers, email-paths) at 787c84ee's code: 8 files,
**124/124 passed**. One read-only query each for the trigger's form and grants, and for the `[[:cntrl:]]` sweep. No pgTAP, integration,
whole unit, typecheck or lint run here; for those I relied on the report (test:db 40 files 2,286 PASS, integration 126/126, whole unit run
2 with only C451's known timing test failing, then passing alone).

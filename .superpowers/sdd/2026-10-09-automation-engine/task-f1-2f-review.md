# Task F1-2f review (fresh reviewer, 2026-11-09)

Lane 1, local `feat/automation-engine`, base 06fb78c3, F1-2f commits c08a002f to cb7ccb10 (11 commits; 27 files, +1,021 -60 outside the
ledger; HEAD 095f6f04 adds ledger commits only). Read: the brief with C448 to C452, the report with C448's before and after text, the
package; spec 1.7 §12, §13.2, §13.4, §13.5, §17.4, §17.6 R5, §18.2, §18.5, §19, §20, §23; F1-4 review I2, M2, N2; F1-5b review I1 and
concern 2; every changed file in full; the bodies the two migrations re-create (diffed: `link_portal_view` against
`20261109000100_funding_f1_stip_off_link.sql`, `link_preferences_set` against `20261108091750_funding_f1_held_read_fix.sql`; only the
stated changes); `link_authorize`, `private.sensitive_kind`, `private.intake_text`, `businessEmail`, the vault disposal, the application
PDF and step 3's form. EN724's rulings (concerns 1, 2, 4, 5) are taken as given and not counted.

## Verdict

**Fix round needed: one Critical finding (C1), in lane 1's own code, with a small fix.** The kept text refuses any line with a line
break or tab, and the application's own words can hold one (step 3's "What is the money for?" is a textarea), so such an applicant can
never sign. Everything else is Minor. The rest is well built: the text is kept before any permission, consent or signature and frozen once
signed; it is tied to the request's own SHA-256; the table is no API role's; the view gives a client only their own applications; C445
carries exactly the stated figures and no basis amount or commission; version 3 is recorded and hashed like version 2, and version 2 is
unchanged for `/s/`; C449's guard is real; C450 and C452 do what they say; C459's check still means something.

## Findings

### Critical

**C1. An application whose words hold a line break or a tab can no longer be signed: every try ends in "Try again".**
- Where: `supabase/migrations/20261109110024_funding_f1_signed_text.sql:66-68` refuses any line matching `[[:cntrl:]]`;
  `src/lib/vault/link.ts:461` passes the document's lines through as they are (only a box body is split, `:464`);
  `src/app/(public)/d/[token]/sign/route.ts:106-107` throws on that refusal. The lines come from `applicationText`
  (`src/lib/funding/application-pdf.ts:118`, "Use of the money: ..." in one line).
- What is wrong: step 3's "What is the money for?" is a 3-row `<textarea>` (`src/components/funding/apply/fields.tsx:326-334`). Neither
  the step schema (`clean()`, `src/lib/funding/intake.ts:43-48`, trims only the ends) nor `private.intake_text` (btrim only) refuses a line
  break inside it, so "Buy a second oven.\nHire one baker." is stored on the deal as typed. `applicationText` puts it in one line;
  `[[:cntrl:]]` matches `\n`, `\r` and `\t` (checked on the lane 1 database: a line "Use of the money: Buy a second oven.\nHire one
  baker." fails the definer's own test). `link_application_text` raises 22023 "not a text", the route throws, `linkRoute` answers 500
  "Try again", and the next try composes the same text and fails the same way. The PDF handles the same answer (`wrap` splits paragraphs
  on `\r?\n`, `src/lib/signing/pdf.ts:110`), so this worked before F1-2f. The same happens for a tab pasted into any text answer or into an
  authorization text's title or body (`publishAuthorizationText` trims only), and for staff-typed deal or contact fields the document prints.
- Failure: an applicant writes two lines under "What is the money for?" on step 3 and presses Sign and send on step 5. The page says to
  try again, every time. Nothing is signed, staff see nothing but a log line with code 22023, and the file stalls at "Finish your
  application". Every open application that already holds such an answer is stuck the moment this merges. No test types a second line
  (the integration file uses "A second oven").
- Fix (lane 1, `signedApplicationText`): split every line it is given (the document's lines, each box's title and body, each scope value)
  on `\r\n`, `\r` or `\n`, as the PDF does, turn any other control character into a space, and drop blank lines; keep the definer's check as
  it is. Unit cases in `link.test.ts` (a two-line use of funds, a tab in a title and in a body) and one integration case in
  `funding-signing.test.ts` that signs with a two-line "Use of the money" and reads both lines back through `portalView`. A mutant that
  splits only box bodies again must fail.

### Important

None.

### Minor

**M1. The kept text leaves out a box that is already agreed, though step 5 shows it.**
- Where: `src/app/(public)/d/[token]/sign/route.ts:73` and `:103` (the text takes only `needed` boxes); `link_authorize` sets a box to
  `done` (`20261107135809_funding_f1_intake.sql`, its line 54); step 5 shows every sign box, a done one with "Agreed"
  (`src/components/funding/apply/sign-step.tsx:104-140`, fed by `linkView`'s authorizations, `src/lib/vault/link.ts:216-228`).
- What is wrong: the route agrees the boxes before the consent and the signature. If anything after that fails (the signer hash, the
  consent, the stamp; each answers RETRY or 500), the boxes are already done. On the retry `needed` is empty, so the text kept for the
  same unsigned request is written again without them, replacing the first try's text, and then frozen at the signature. A second tab
  that submits while the first is between its permissions and its signature does the same.
- Failure: an applicant ticks both boxes, the first Sign and send fails after the permissions were recorded, and the second succeeds.
  View on What you signed shows the application without the two boxes, though the page showed them (ticked, or "Agreed" after a reload)
  when they signed. The permissions keep their own records, so nothing is lost there, but the "exact text signed" is not exact.
- Fix: build the text's boxes from every sign box step 5 shows (`boxes`, done or needed, in the page's order), each with its words and
  its scope when it has one (a done box's scope can be null, so no `!` there). A unit case where the boxes are already done.

**M2. With neither an email nor a phone, the portal's disclosure points to an email that most likely never came.**
- Where: `src/lib/signing/disclosure.ts:32` (the last fallback, "reply to the email that brought you this link");
  `src/lib/signing/steps.ts:109-116` takes the email only from `businessEmail`, which is empty exactly when no email account is connected
  (`src/lib/signing/mail.ts:25,30`).
- What is wrong: on `/s/` the link always comes by email, so version 2's fallback is true there. A portal link can come from staff's Copy
  link, and with no connected account the portal's own emails cannot go either (they use the client's provider). So when a funding client
  has no connected email and no phone on its broker profile or first location, version 3 tells the applicant to ask for paper, withdraw or
  get a copy by replying to an email they never got. The broker profile's email, which the portal's specialist card already shows
  (`link_portal_view`'s `specialist.email`), is not tried.
- Failure: a new funding client has not connected email or set a phone; staff copy the link to an applicant by text. Step 5's "What this
  means" (once lane 2 shows version 3) gives the applicant no working way to ask for paper or to withdraw, and the recorded consent says it
  did. The other cases are honest: email only, phone only, or both.
- Fix: in `portalDisclosure`, use the broker profile's email when there is no reply-to address (it is read already through
  `loadFundingContact`'s query; add the column). With nothing at all, word the last fallback so it names no channel that may not exist
  (for example "ask {business}"), as a new pinned hash under version 3 before anything records it, or the controller rules the case away.

**M3. The kept text has no retention clock, so it outlives the signed application it copies.**
- Where: `supabase/migrations/20261109110024_funding_f1_signed_text.sql:23-30` (deleted only with its signing request); the vault's
  disposal marks a document `disposed` and never deletes a signing request (`20261009170649_vault_dispose_cursor.sql:84`; signing
  requests reference their documents without a cascade, `20261013144804_signing.sql:60-61`).
- What is wrong: §12 and §18.5 keep the signed application only until 2 years after the deal closes (Safeguards 314.4(c)(6)). The kept
  text is the same application in words: the business's facts, each owner's name, email, phone and share, the stated sales and credit
  range, and "on file, ending 1234". When the PDFs are disposed, this copy stays for as long as the request row does, which is forever.
- Failure: a deal closes; two years later the original and signed PDFs are disposed on time, and the full application is still in
  `private.funding_application_texts`, past the clock the spec sets for it.
- Fix: dispose the text with the application's copies (delete the row when the request's original document is disposed, in the same
  disposal step or a trigger on it), with a pgTAP case; or the controller rules that it lives with the deal and §18.5 gains the row.

## The implementer's concerns, weighed

- 1, 2, 4 and 5: ruled in EN724; not counted.
- 3 (staff-sent applications keep no text): fine. Bar (a) defines step 5's text, and the view gives `text: null` (no View), as for an
  older signature.
- 6 (number over text): fine for this task; `figures` keeps the text rows, and F1-10 can pair them or ask.
- 7 (disclosure contacts): the choice itself is fine; its one gap is M2.

## Checked and fine

- **C441.** The text is kept after the request exists and before `link_authorize`, the signer token, the consent and the signature
  (unit T1 to T3 pin the order and that a failure signs nothing). The definer takes the request's own `original_sha256`, never one the
  caller gives. It refuses another applicant's, another file's, an expired and a signed request; a signed request's text cannot change
  through the definer (status check under `for update`, so a sign that commits first wins) or any direct update (the trigger). Identity
  numbers: the document prints only a 4-digit last 4 (`onFile`), no DOB is printed, and the joined text goes through `sensitive_kind`
  (lines joined by a newline, which no SSN or card pattern crosses). Privileges checked on the lane 1 database: no select, insert, update
  or delete on the table for anon, authenticated or service_role; `link_application_text`, `link_portal_view` and `link_preferences_set`
  are security definers with `search_path=""`, executable by the service role only; the trigger function by no API role. The view lists only
  requests of the link's deal and contact, signed by that contact, and only while the deal is still that contact's.
- **S13, "equivalent".** Holds: an application request has exactly one signer (the portal makes one; the staff send makes one; SG020
  refuses a hand-off or Replace), and `signing_complete` signs the request in the same step, so the signer's `signed` and the request's
  `signed` go together.
- **C445.** `OfferView.stated` has exactly the seven §18.2 figures, built by `offerView` into a fixed shape; `OFFER_COLUMNS` adds only
  `STATED_COLUMNS`; `basis_amount_cents` and anything commission-related are never selected, so they cannot reach the page or its RSC
  payload. `aprBasis` passes only `stated` or `estimate`.
- **C448.** Version 3's words, read against the portal: no "Ask for paper instead", no stopping link, no other signer; paper before
  signing, withdrawal, the email change and the paper copy each go through the named email or phone, which is what the portal can offer;
  "open and save PDF files" fits the done email's copy. Recorded like version 2 (`signing_consent` takes any version from 1; the same
  `disclosureSha256`), the route hashes the same lines it keeps, and the certificate prints the recorded version and hash. Version 2's
  pinned hash is unchanged and `/s/` still calls `consentStep` without a shown text. Portal requests send no request or reminder email, so
  the "Ask for paper instead" line in signing's request emails never reaches a portal signer.
- **C449.** The walk follows static, multi-line and dynamic imports, skips only `import type`, and every client file in the repo starts
  with "use client", so `isClient` misses none. The new test finds the steps, the sign step, the link page and the footer, and asserts the
  walk still reaches `sensitive.ts` and that `claims.ts` still reaches `modules.ts`, so it cannot pass vacuously.
- **C450.** `IntakePage` gains only `phone`, from the same single broker-profile read as the footer.
- **C452.** Null writes nothing for its question, and the calls box moves only with an explicit no to the email question. Nothing
  requires a preferences answer: step 2's held boxes are confirmed by `link_application_answers`, which still skips a box with a later
  choice on file, so a null can neither skip a required answer nor revoke anything. The route still refuses a missing key or a non-boolean.
- **C459.** The worker runs in-process with TMPDIR, TMP and TEMP on a fresh folder, and nothing in the worker's path reads the temp
  folder at load time (the only `tmpdir()` in `src` is the unrelated Overture source), so a temp file the worker writes still fails the test.
- **Security and logs.** The sign and preferences routes log only `linkRoute`'s code; the kept text, the token and the answers are never
  logged.
- **Lane rules.** Lane 1 files only; no screen, e2e file or `.superpowers` file in the commits. `database.types.ts` gains only
  `link_application_text`.

## Not checked

- I ran the seven changed unit files (link, offers, sign-route, disclosure, portal-disclosure, intake-server, email-paths): 7 files,
  **109/109 passed**. No pgTAP, integration, whole unit, typecheck or lint run here; for those I relied on the report's counts.
- C1 was confirmed by reading the path end to end and by one read-only query of the definer's own line test on the lane 1 database, not
  by a full sign run.
- No browser run; lane 2's step 5 as it will show version 3 was not seen.

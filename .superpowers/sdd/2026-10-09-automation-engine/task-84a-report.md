# Task 84a report: Documents & Contracts, the signing core

Status: DONE_WITH_CONCERNS (concerns for 84b at the end). BASE 567c9a5 (bd45159 is the controller's base marker). Branch feat/automation-engine, not pushed.

## Commits

- 97f5abe build(deps): add @pdfme/pdf-lib 6.2.1 for the signing PDFs (package.json, package-lock.json; `--save-exact`; 13 new lock entries: @pdfme/pdf-lib, pako, color, color-string, color-convert, color-name, html-entities, node-html-better-parser, @pdf-lib/standard-fonts, @pdf-lib/upng and their nested pako/color-name; `npm audit` lists no advisory for any of them, the 9 high ones are the existing shadcn/ts-morph chain; no `npm audit fix`)
- 80fb339 feat(signing): signing tables, signer link steps, reminders and expiry in the database
- 28fc76f feat(signing): signer link, PDF stamping and certificate, signing emails and the send action
- 0fff90c test(signing): the signer link end to end against the local stack
- 21ad8f5 test(signing): the signer page in the browser; the PDF's type comes from its route

The brief's single commit subject was split into these parts (pc-context: commit each green part at once).

## Verify first, row 14b

Quoted from 15 U.S.C. §7001(g) (govinfo.gov, USCODE-2023 title 15 §7001; uscode.house.gov's view page answered "Page Not Found" to the fetch): the requirement is satisfied by "the electronic signature of the person authorized to perform those acts". So a notarized or witnessed document needs the notary's own electronic signature, which this module does not provide: EXCLUDED_KINDS gains "needs a notary or witness" (I29), with "power of attorney" and "negotiable instrument (such as a check or a promissory note)" (row 18).

## Built, file by file

### Database: supabase/migrations/20261013144804_signing.sql (made with `npx supabase migration new signing`)
- vault_documents: class check gains 'contract', source check gains 'signing' (constraints dropped and re-added by name). private.vault_retain_until unchanged: it returns null for 'contract' (no else branch), so a contract has no retention date (I9, M16; pinned in vault.test.sql and signing.test.sql).
- public.signing_requests (as the brief; plus a check that status 'signed' goes with signed_at, signed_document_id and signed_sha256), public.signing_signers (as the brief; check that 'signed' goes with signed_at, signed_name, method), public.signing_events (as the brief; append-only for every role: authenticated SELECT, service_role SELECT only). Composite (client_id, id) FKs, each indexed. Members read all three through RLS (accessible_client_ids). private.signing_messages (message_id -> signer_id) so signing_message_finish keeps the brief's signature and still knows the signer.
- Helpers (private, no grants): signing_event, signing_timeline (activity 'system' {"signing_id", "event"}), signing_emit (document.* through private.engine_emit; subject the deal, else the contact; payload {"match": {}, "signing_id": n}), signing_alert (notification_add to sent_by, engine key signing:<id>:<event>, link to the contact page), signing_open (locks the signer FOR UPDATE; SG005 unless status sent/viewed/consented, not expired, client not in Deleted), signing_view.
- public.signing_create (authenticated; require_client_access + aal2): SG001, SG002 (stored PDF contract of this client), SG006, 22023 deal of another contact ("the deal is not this contact's"), 22023 expiry outside 1 day..60 days 1 hour; name and email from the contact (I15); request, signer, sent event, timeline line, audit signing.sent (ids only). No document.sent (M2).
- public.signing_renew (authenticated; NEW, for sendSigningAgain): new token hash and expiry, the contact's current email stored and recorded on a sent event (M10), an expired link reopens; SG005 for signed or paper; SG001; audit signing.link_renewed.
- Service-role definers (revoked from public/anon/authenticated, granted to service_role): signing_viewed, signing_consent (version + 32-byte hash, does the view first if missing), signing_document_begin, signing_complete (SG003 without a consented event; SG005 second completion via the row lock, M9; 90-day copy mode; document.signed; alert; audit signing.signed with actor null), signing_paper_requested (alert "asked for ... on paper", engine key signing:<id>:paper), signing_document_key (C1; logs vault_access_log 'download' each call; member actor must still reach the client), signing_message_begin (send_gate email/transactional/content class 'document'; NO_EMAIL block when the contact is gone; email_blocked with the code on hold/block), signing_message_finish (email_sent; 'reminded' for a reminder; document.sent on the signer's first email_sent; a provider failure is email_blocked with its code), signing_due_reminders, signing_event_note (NEW: opened/downloaded at most once an hour per signer, tamper_detected always + audit signing.tamper_detected).
- Cron signing-expire '17 * * * *' -> private.signing_expire(): open statuses only (I4), clients in Deleted skipped (M5), event + timeline + request status.
- client_restore re-created from 20261012194253_client_trash_grants.sql with one added statement (open signers' last_reminded_at = now()); grants restated.
- private.redact_text re-created from 20261012201958_email_and_alerts.sql with the two /s/ patterns ("[signing link]"); private.redact_json re-created from 20261011050739_engine_events.sql with its quick check widened from [dp] to [dps]; grants restated.

### TypeScript
- src/lib/signing/disclosure.ts (pure): DISCLOSURE_VERSION = 1, disclosureText (6 items; with no reply address item 4 says "reply to the email that brought you this link"), disclosureSha256, CONSENT_LINE (verbatim), EXCLUDED_KINDS (12 kinds).
- src/lib/signing/pdf.ts (pure): winAnsi (also turns U+2000-200A/202F/205F/3000 spaces into a space, since Intl puts U+202F before "PM"), checkPdf (size, %PDF- head, load with { updateMetadata: false, throwOnInvalidObject: true }, encrypted, 1..100 pages, XFA read from the catalog because getForm() silently strips XFA), textToPdf (Letter, wrapped, paged; RangeError("SG007") past 100 pages), certificateLines + stampSigned (flatten, PDFDocument.create + copyPages, page /Annots and /AA dropped, 8 pt footer, signature page typed in Times Italic or the PNG, certificate with the first 50 events), checkPng (magic + IHDR <= 1200 x 400), the ponytail line verbatim. Metadata: Title, Producer = Creator = business, Keywords/Subject empty.
- src/lib/signing/link.ts (server-only): signingLinkPath, resolveSigningLink (one query by hash; open or signed statuses, not expired, client not Deleted; mode open/copy), caller (first x-forwarded-for entry, user agent), signingRoute, SIGNER_ERRORS, signerAnswer (JSON for Accept: application/json, else 303 with ?done= / ?error=), newSigningToken (= newLinkToken).
- src/lib/signing/store.ts (server-only): sha256Hex, bytea, readSealed(db, admin, docId, actor) via signing_document_key, storeSigned (newWrappedKey -> signing_document_begin -> seal(documentContext(id, "contract")) -> upload), putSealed.
- src/lib/signing/mail.ts (server-only): businessEmail (the chosen provider's connected account; its address is the reply address), sendSigningRequest / sendSigningReminder / sendSigningDone, plain text, each with "Ask for paper instead"; the done email has the copy-mode link and the SHA-256 (M11).
- src/lib/actions/signing.ts: sendForSignature (zod; actor from the session; RLS read of the client and contact first; "Connect an email account first"; status-only clients' title and text through clientCopyProblem; text -> textToPdf -> vault_document_begin as the member + server seal + upload + vault_document_complete; upload -> signing_document_key -> readSealed; checkPdf + hash; signing_create; the request email; returns { request_id, emailed } only), sendSigningAgain (signing_renew, 30 days [A], request email).
- Routes under src/app/(public)/s/[token]/: page.tsx, not-found.tsx, document (GET; maxDuration 60), view, consent, sign (maxDuration 60; smallBody 300,000), paper (answers with its own short page, since the link is dead after it).
- src/components/signature-pad.tsx: ViewNotice (POSTs /view on load) and SignaturePad ("Draw instead" shown only once the script runs).
- Modified: next.config.ts (the /s/ header sets), src/proxy.ts (s(?:/|$) excluded), src/lib/vault/files.ts ('contract', "Contract"), src/lib/vault/link.ts (smallBody max, 7 digits), src/lib/automation/redact.ts, src/lib/actions/common.ts (SG001-SG007), src/lib/automation/describe.ts (REASON_TEXT for SG001-3, 5, 6: tests/unit/automation/describe.test.ts requires words for every code an engine migration can raise), src/lib/database.types.ts.

## TDD evidence

RED (before the implementation):
- pgTAP: signing.test.sql planned 62, ran 0; rls 77 and access 36 ran 0 (the fixtures name the new tables); client_trash 111 of 122 (the contract insert hit vault_documents_class_check). vault.test.sql's new line passed at once (it pins today's null, M16).
- Unit: 7 failing (redact, copy grep, next-config, 3 proxy-matcher, files list) and disclosure.test.ts / pdf.test.ts failing to import.
- Integration and e2e were written after the routes and passed on their first run (11/11, then 4/4); they are not RED evidence. The e2e caught a real defect afterwards: see deviation 1.

GREEN (the final gate, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`):
- npm run test:db: Files 76, Tests 4166, PASS.
- npm test: 175 files, 4536 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 38 files, 377 tests passed (signing 11/11).
- typecheck clean; lint clean (0 problems); gen:types: no diff; build OK.
- E2E: signing-signer.spec.ts 4/4. Whole suite (shared helpers and next.config changed): 258 passed, 1 failed, 23 did not run (15.6 min); the failure is plans.spec.ts:93, a sign-in redirect to /login inside loginWithMfa (the known cold MFA sign-in flake), and the 23 not run are the rest of that serial spec; plans.spec.ts alone: 26/26.
- npm run demo:reset afterwards.

## Deviations, with reasons

1. next.config.ts: the /s/:token/document set carries noindex, no-referrer, no-store, frame-ancestors 'self', SAMEORIGIN and nosniff, but NOT Content-Type / Content-Disposition. The e2e showed a config header wins over the route's own: with Content-Type: application/pdf in the config, the 409 "This file has changed since it was signed" text (and the 404) went out typed as a PDF. The route sets both on its PDF answers (checked in the e2e); the 409 is text/plain (checked).
2. Two functions the brief does not name: public.signing_renew (sendSigningAgain needs a definer: member writes are refused on signers) and public.signing_event_note (opened / downloaded once an hour and tamper_detected + its audit need a definer: signing_events is append-only for every role). Plus private.signing_messages to map a message to its signer without changing signing_message_finish's signature.
3. stampSigned's input gains `consent: { version, sha256 }` (the certificate must print the consent version and its hash, and the brief's input type had no field for it); certificateLines is exported for the unit test (the PDF's content streams are compressed, so the text is tested before drawing).
4. signing_events has no request_id column (signer_id only, as the brief lists); the request is one join away.
5. The original pages lose their annotations (links, comments) along with /AA, so no link or comment can carry a script into the signed copy (ponytail comment in pdf.ts).
6. Held request emails: signing_due_reminders treats an open signer with no email_sent as due when it has an email_blocked event or its request is older than 15 minutes [A] (so a sweep never races the send action's own first email), then hourly [A]; a held retry does not count toward the 3 reminders.
7. The page's paper step answers with its own short HTML page (the link is dead after it, so a redirect to the signer page would be a 404).
8. tests/unit/automation/redact.test.ts did not exist; it was created with the one signing case.

## Concerns for 84b / 85a / 85b

- 84b (tick): signing_due_reminders returns (client_id, signer_id) only. The tick must send the REQUEST again when the signer has no email_sent yet (held), else a reminder, and it needs the token: only the hash is stored, so a reminder or a held re-send needs a new token (signing_renew-like, service role) or the tick must carry the link some other way. As built, sendSigningReminder takes a token. This is the main open design point for 84b.
- 84b: with remind_every_days = 0 a held request email is never retried (reminders off excludes the signer from the sweep).
- 84b: the timeline shows signing lines as "System" with no words (body {"signing_id", "event"}); the Documents tab / timeline wording is 84b's.
- 84b: document.sent/viewed/signed payload is {"match": {}, "signing_id": n}; the catalog entries and any match keys are 84b's.
- 84b: a staff download of a signed copy should use readSealed(db, admin, signed_document_id, actor) only after vault_open's checks (EN149); signing_document_key alone admits any member who reaches the client for a document on a request.
- A failed signing_complete after storeSigned leaves a pending 'signing' contract row and its object (rare race: two posts at once); nothing disposes pending rows.
- The signed copy is a new PDF: page rotation of the original is kept by copyPages, but the footer is drawn in unrotated page space (may run sideways on rotated pages).
- winAnsi prints "?" for non-Windows-1252 letters in the PDF (exact text kept in signed_name and events), per the brief's ponytail.
- Legal: wording passes the M17 grep (copy.test.ts reads 14 files); the lawyer packet lines 1-8 stand as written in the brief.

## Fix round 1 (review C1, C2, I1–I4, M1–M7)

Commit 274af0a fix(signing): only the server issues signer links, sending needs the vault power, markup refused and the signed copy carries no hidden objects, opened recorded truly, lost email outcomes never resent (review C1, C2, I1-I4, M1-M7). New migration 20261013154314_signing_fixes.sql (made with `npx supabase migration new signing_fixes`); every changed function is re-created from its body in 20261013144804_signing.sql, with grants restated.

Fixes:
- **C1:** `signing_create` and `signing_renew` no longer take `p_token_hash`. They are dropped and re-created without it, and they store `sha256(extensions.gen_random_bytes(32))`, a hash nobody holds.
  - New service-role `public.signing_issue_token(p_client_id, p_signer_id, p_token_hash, p_expires_at)`. It is revoked from public, anon and authenticated, granted to service_role, applies the same 1 day to 60 days 1 hour bounds, and requires an open link (`signing_open`). There is one active token per signer: issuing replaces the old one.
  - In TypeScript, `issueSigningLink(db, signerId, expiresAt)` in link.ts makes the token. The send and Send again actions call it through scopedDb right after create or renew.
  - EN152's primitive: the reminder email always says "This link replaces the one we sent before."; the Send again request email says it too (`replaces: true`).
- **C2:** `signing_create` accepts the caller's own stored staff upload from the last 24 h [A] that is on no request yet. Any other contract needs the client in `private.vault_client_ids()`.
- **I1:** `checkPdf` returns `{ error: "SG007", markup: true }` for:
  - any page annotation other than Link, Widget or Popup;
  - a catalog `/OCProperties`.
  The action then says "This PDF has notes, stamps, drawings or layers that the signed copy would leave out. Print it to PDF first, then upload it again."
- **I2:** `stampSigned` deletes `/Annots` and `/AA` from each SOURCE page after `flatten()` and before `copyPages`.
- **I3:**
  - The page mounts the iframe only when `matchMedia('(min-width: 768px)')` matches (`DocumentFrame` in signature-pad.tsx, via `useSyncExternalStore`), with a `<noscript>` iframe for desktops without JavaScript.
  - The document route passes `Sec-Fetch-Dest` (iframe or document) to `signing_event_note`'s new `p_dest`. It is kept as `detail.dest`, and the once-an-hour rule now applies per way.
  - The certificate prints one of "Yes, opened it", "Yes, shown on the signing page" or "No". `StampInput.opened` is now `"opened" | "shown" | null`.
- **I4:** mail.ts classifies a send failure with `classify(error, "at_most_once")`.
  - An unknown outcome is passed as `OUTCOME_UNKNOWN`. `signing_message_finish` then sets the message to unknown and writes no event.
  - `signing_due_reminders` excludes any signer with a signing message that is sending or unknown.
  - REASON_TEXT gains `OUTCOME_UNKNOWN`.
- **M1:** `remind_every_days > 0` now applies only to the reminder (emailed) branch.
- **M2:** Names and titles are checked with `/\p{Cc}/u`; the text body allows tab, LF and CR. On a failed `signing_complete`, `removeSigned` deletes the pending signing row (its key cascades) and the object.
- **M3:** `signing_renew` resets the signer to `sent` every time, and resets the request from viewed or expired to sent.
- **M4:**
  - `signing_complete` takes `p_signed_at`, at most 10 minutes old [A]. That time is stored on the signer, the request and the signed event.
  - The route builds one `signedAt` and appends the signing act (IP, user agent) as the last certificate event.
  - The signature page and the certificate print "From IP … , browser".
- **M5:** `sendForSignature` dry-runs `stampSigned` before `signing_create`. If it throws, the sender sees "This PDF could not be prepared for signing. Print it to PDF first, then upload it again."
- **M6:** DELETE on `signing_requests` and `signing_signers` is revoked from service_role. The schema grant matrix has its own branch for them.
- **M7:** `private.signing_expire(p_limit int default 500)` uses `for update skip locked` and returns its count. The cron command is unchanged.

RED, before the fix migration and code:
- **pgTAP:** signing.test.sql planned 74 and ran 0 (`signing_issue_token` missing). schema.test.sql failed 1 of 32 (the grant matrix).
- **Unit:** 3 failed: the certificate's opened wording, markup refused, and no hidden objects.
- **Integration:** 3 failed: a lost outcome, the dry-run refusal, and a member's own hash.
- **E2E:** the 375 px test failed (iframe count 1, expected 0).
- **M5 fixture:** the first fixture (a widget with no page) did not make `stampSigned` throw, because pdf-lib only logs that case. It was replaced by a field whose `/Kids` is a number, which does throw on flatten while `checkPdf` passes.

GREEN, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`:
- `npm run test:db`: 76 files, 4178 tests, PASS. signing.test.sql has 74.
- `npm test`: 175 files, 4538 tests passed.
- `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096): 38 files, 380 tests passed. signing is 14/14.
- typecheck and lint are clean. gen:types shows no diff after the commit; the commit itself carries the changed signatures.
- `npm run build` OK.
- signing-signer.spec.ts 4/4. It now also checks that at 375 px there is no frame and no opened event until the link is used (then opened:document), and that a wide screen shows the frame (opened:iframe).
- `npm run demo:reset` done.
- The whole e2e suite was not re-run in this round: only users.ts gained two helpers and no layout or config changed.

Concerns:
- **84b:**
  - Every reminder or re-send must call `issueSigningLink` (the earlier link dies).
  - `signing_issue_token`'s lower bound (1 day from now) means a reminder near the end of a link extends its expiry to at least a day.
  - Held re-sends follow the same path.
- `signing_document_key`'s member branch still admits anyone who reaches the client for a document on a request. The EN149 staff download in 84b must pass `vault_client_ids()` and the step-up first.
- A message left in sending by a crash between the provider call and finish blocks that signer's reminders for good. This is the at-most-once choice; 84b may want a note on the request page.

# Task 85a report: Documents & Contracts — several signers in order, decline, void, in-person signing

Status: DONE_WITH_CONCERNS (concerns at the end). BASE 84674b3. Branch feat/automation-engine, not pushed.

## Commits

- 19bc26f feat(db): several signers in order, decline, void and in-person signing in the database
- ece67c1 feat(signing): several signers in order, decline, void and in-person signing
- eece7d4 test(signing): several signers in the browser: a countersigner added with the keyboard, Signed 1 of 2, in-person signing, a decline, axe at 375 px

The brief's single subject was split into these parts (pc-context: commit each green part at once). 19bc26f alone leaves the old sign
route unable to sign with a drawing (signing_complete now needs the stored PNG); ece67c1 fixes that. Controller commits (chore(sdd)) sit
between them.

## Built, file by file

### Database: supabase/migrations/20261013190247_signing_multi.sql (`npx supabase migration new signing_multi`)
Every re-created function is copied from its newest body (named in the migration above each), grants restated; changed signatures by drop
+ create (pgTAP checks one signing_create, signing_complete, signing_document_begin, signing_message_finish each).
- signing_signers: position 1..10, `unique (client_id, request_id, position)` (old `(request_id, position)` dropped), token_hash and
  expires_at nullable, status adds waiting/declined/voided; new role, contact_id (composite FK, set null), user_id, declined_reason (<=500),
  in_person_token_hash (unique, 32 bytes), in_person_expires_at, in_person_host, signature_document_id (composite FK to vault_documents,
  indexed). Backfill: existing signers get their request's contact_id.
- signing_requests: status adds partly_signed/declined/voided; voided_reason (<=500); expires_in_days (1..60, default 30; signing_create
  stores the asked length, derived from p_expires_at).
- signing_events.kind adds link_sent, fields_filled, declined, voided, in_person_started (keeps email_unknown).
- private.signing_event (create or replace): the signer's own acts (viewed, opened, consented, signed, declined, paper_requested) carry
  {"in_person": true, "host": <uuid>} while an in-person session lasts.
- private.signing_open (create or replace): SG009 for a waiting signer (so every signer step, issue and email refuses out of turn).
- private.signing_stop (new helper): every link of the request dies; unsigned signers but the actor become voided.
- signing_create (drop + create, + p_signers jsonb default null): null = the contact alone (84a); else 1..10 entries checked in SQL
  (positions 1..n no gap, at most one contact, role 1..60 no control). Contact: SG001 without email. Member: SG012 unless
  `private.client_ids_of(user)` has the client; email from auth.users, name from raw_user_meta_data.full_name (no profile table exists);
  SG001 without email. Name+email: 22023 malformed, SG001 empty email. Position 1 gets a hash nobody holds (C1, issued by the server) and
  p_expires_at, status sent, sent event; the rest waiting, no link, no event. Audit signing.sent gains `signers`.
- signing_renew (create or replace, same args): the signer whose turn it is (first not signed); email from the contact, the member's
  account, else the stored one; a part-signed request goes back to partly_signed.
- signing_document_begin (drop + create, + p_mime default application/pdf, image/png allowed): PNGs named signature-<n>.png.
- signing_complete (drop + create, + p_signature_document_id, p_next_token_hash): SG009 out of turn (signing_open), SG003, method checked;
  drawn needs its pending PNG (stored, C3), typed refuses one. Not last: p_next_token_hash required (32 bytes), signed copy refused; signer
  signed (+ 90-day copy-mode expiry so its link shows "Signed n of N"), signed event, next signer token + expires_in_days + sent +
  link_sent, request partly_signed, audit signing.signed, nothing emitted. Last: signed copy required (PDF), every signed signer's link 90
  days, request signed, document.signed once, alert ("Everyone signed ..." when not the only signer), audit. In-person fields cleared.
- signing_paper_requested (create or replace): ends the request for everyone (signing_stop), link dead.
- signing_decline (new, service role): turn checked, decliner declined + reason through private.redact_text (<=500), others voided, links
  dead, request declined, timeline, document.declined (once, via signing_emit), alert `signing:<id>:declined`, audit signing.declined.
- signing_issue_copy_token (new, service role): a fresh link to the signed copy for a signed signer of a signed request (the done email to
  earlier signers, EN152); SG005 before the last signature.
- signing_void (new, authenticated, aal2, require_client_access): sender or `private.is_client_admin`, else CR007; open statuses
  (sent/viewed/partly_signed/expired) else SG005; voided event on every signer; links dead; reason masked; audit signing.voided.
- signing_in_person_start (new, authenticated, aal2): signing_open (SG009/SG005), SG011 for a member signer, stores a hash nobody holds +
  15 minutes + host = auth.uid(), event in_person_started, audit. Returns the end time.
- signing_in_person_issue (new, service role): the server's token for a started, unexpired session; 22023 otherwise.
- signing_document_key (create or replace): a signer's signature_document_id counts as a document of a request.
- signing_message_begin (create or replace): kinds signing_turn and signing_cancelled; done needs the request signed; cancelled needs a
  stopped request and a signer who had a link (sent/link_sent event). A contact signer goes through the contact's send gate; a member or
  name+email signer is not the contact: only a counsel hold blocks it, and nothing goes once the request's contact is deleted. The message
  row's contact_id is the signer's (null for others).
- signing_message_finish (drop + create, + p_permanent default false): a refusal is decision block when permanent, else hold.
- signing_due_reminders (create or replace): the latest link is the latest sent or link_sent; "emailed" since that link; base time that
  link (not the request's sent_at); one-day guard for reminders only (B1); open request statuses only.
- signing_email_states (create or replace): one row per request, the signer whose turn it is.

### TypeScript
- src/lib/signing/signers.ts (new, pure): MAX_SIGNERS = 10, signerSchema, rolesSchema (positions 1..n no gap, one contact, role in words).
- disclosure.ts: DISCLOSURE_VERSION = 2; item 2 ends "Declining stops this document for everyone who signs it."
- pdf.ts: StampInput `{ original, title, business, timeZone, originalSha256, requestRef, signers: StampSigner[] }`; StampSigner has
  position, role, name, email, method, png?, signedAt, opened, consent, events, inPersonHost?. Signature pages list every signer in order
  (drawing or typed name), new page when the next block would not fit; the certificate lists each signer with consent, opened, method, time,
  "Signed from IP", "Signed in person on the business's device, hosted by ...", and their own first 50 events. New event words.
- store.ts: storeSignature (PNG via signing_document_begin image/png, sealed, uploaded); storeSigned through the same storeFile;
  removeSigned takes several ids.
- link.ts: issueInPersonLink; resolveSigningLink resolves token_hash, then in_person_token_hash (open, unexpired session); refuses the
  emailed link while a session lasts; modes open/between/copy; position, signerCount, signedCount, role, inPerson; SIGNER_ERRORS SG009,
  REASON; endPage (the short page shared by paper, decline and in-person signing).
- mail.ts: p_permanent from classify(); DECLINE line in link emails; sendSigningTurn ("Your turn to sign: <title>"), sendSigningCancelled
  ("Cancelled: <title>", no link), tellStopped (every signer who had a link but the actor; one failure does not stop the rest);
  sendSigningDone takes issue/replaces; remindSigner reads "emailed" since the latest link and sends the turn email again to a later signer.
- state.ts: signingState(status, email, signers) with "Signed n of N" (and its email state), Declined, Voided; SIGNER_WORDS (Waiting,
  Link sent, Opened, Signed, Declined, Stopped, Asked for paper, Expired); filters add declined/voided; waiting includes partly_signed.
- actions/signing.ts: sendForSignature gains signers (rolesSchema) and p_signers; the contact needs an email only when it signs; dry-run
  stamp in the new shape; emailLink picks the signer whose turn it is (turn email after position 1); voidSigning (CR007 in words, tells
  everyone who had a link, returns told); startInPerson (session start, server issue, returns the /s/ path once).
- actions/common.ts SG009/SG011/SG012; automation/describe.ts REASON_TEXT for them; catalog.ts document.declined "Document declined";
  audit/labels.ts the three labels; data/load.ts signingRows counts signers, signingContracts filters application/pdf (B2).
- Routes: decline/route.ts (new; 4 KB; reason <= 500, no control; JSON or its own page), sign/route.ts (turn path and last path as above;
  done emails to every signer, fresh copy links for all but the signer on their own emailed link), document/route.ts (between: the
  original, no note), paper/route.ts (tells the others; endPage), page.tsx (between page; in-person line; "I do not want to sign" details
  with reason and "Decline to sign" beside "Ask for paper instead").
- UI: send-for-signature-form.tsx (Signers fieldset: role, "Who signs" select with This contact / Team member: <email> / Someone else,
  name and email; Add a signer (focus moves to the new role), Move up/Move down (focus follows), Remove; up to 10); signing-buttons.tsx
  (VoidButton: one confirm with reason; InPersonButton: click, then "Open the signing page" in a new tab); signing-events.tsx (who per
  event, "Signed in person, hosted by <email>", new words, Signed n of N in the table); request page (Signers section, Void for sender/
  owners/admins, Sign in person on the current non-member signer, history across signers); contact and deal pages pass the team;
  contact-sections timeline words for declined/voided.

## TDD evidence

RED (before the migration and the code):
- pgTAP signing_signers.test.sql: planned 54, ran 0 (`signing_create(..., jsonb)` missing). schema.test.sql: 3 of 35 failed (new columns,
  nullability, constraints). access.test.sql: ran 0 of 38 (column role missing).
- Unit: signers.test.ts failed to import; pdf.test.ts 8 of 11 failed (new shape); disclosure.test.ts 3 failed.
- Integration signing-signers.test.ts: failed to import (decline route missing).
- E2E signing-signers.spec.ts: the first test timed out waiting for "Add a signer" (1 failed, 4 did not run).

GREEN (the final gate, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`):
- npm run test:db: Files 80, Tests 4339, PASS (signing_signers 67).
- npm test: 176 files, 4563 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 40 files, 396 tests passed (signing-signers 5, signing 14, signing-staff 8).
- typecheck clean; lint clean; gen:types: no diff; build OK.
- E2E: signing-signers.spec.ts 5/5; signing.spec.ts + signing-signer.spec.ts 10/10. Whole suite (users.ts, a shared helper, changed): 293 passed (20.0 min), 0 failed.
- npm run demo:reset: done.

Existing tests changed (behaviour changes, each explained in the file):
- signing.test.sql: signature strings of the re-created functions; 'drawn' without a stored PNG now refused, so the sign line is typed;
  reminders count from the signer's sent event (aged with the request); a paper request kills the link, so signer 6 is kept by id.
- signing_staff.test.sql: Send again's sent event aged 20 minutes (a held request email waits 15 minutes from the signer's latest link).
- signing_staff_fixes.test.sql: the fixture ages the sent event with the request; signer 5 kept by id before the paper request.
- signing-staff.test.ts: the `age` helper ages the signer's sent/link_sent events too (superuser; days > 0 only).
- pdf.test.ts: the new StampInput shape. labels/gallery/registry tests: the new labels and trigger. e2e users.ts: the seeded signer is
  its request's contact signer (contact_id).

## Deviations, with reasons

1. Migration named signing_multi (dispatch instruction) rather than the brief's `<stamp>_signing_signers.sql`.
2. signing_in_person_start takes no p_token_hash: Ruling EN153 and link_tokens.test.sql forbid any member-callable function taking a
   token hash. The member's call stores a hash nobody holds; new service-role signing_in_person_issue sets the server's token.
3. Void, decline and paper: only the actor is recorded as declined / paper_requested; every other signer who had not signed becomes
   voided ("Stopped"), and signers who already signed keep their signed record (the brief says "every signer declined"; that would record
   a decline by people who did not decline, and would break the signed-row check). Every link is dead (token_hash null).
4. The decline route answers a form post with its own short page, not a 303 to ?done=declined: after a decline the link no longer
   resolves, so the signer page would be a 404 (the same reason as Task 84a's paper deviation 7). JSON for fetch as the brief says.
   An in-person signing likewise ends on its own page ("Thank you for signing ... Please hand the device back."): the link is one use.
5. New service-role signing_issue_copy_token: the signed-copy email to earlier signers carries a fresh link (EN152), since only hashes
   are stored.
6. Functions re-created beyond the brief's list, each needed for turns: signing_renew, signing_email_states, private.signing_open,
   private.signing_event; signing_message_finish dropped and re-created with p_permanent (carry: permanent refusal = block).
7. StampSigner keeps 84a's `opened: "opened" | "shown" | null` (the brief says boolean) and holds its own consent and events.
8. A member signer's name comes from auth.users raw_user_meta_data.full_name (there is no profile table); none shown when unset.
9. A signer who is not the contact (member, name+email) is not passed through the contact's send gate (the gate is per contact; DND or
   consent of the contact must not stop a third party); only a counsel hold blocks it, and nothing goes once the request's contact is
   deleted.
10. Reminder timing now counts from the signer's latest link (sent or link_sent), not the request's sent_at (the next signer's turn
    starts when the one before signs). Three pgTAP files and one integration helper were adjusted (above).
11. While an in-person session lasts (15 minutes) the signer's emailed link does not open, so every act in the session is the device in
    hand's (that is what lets private.signing_event mark events in person).

## Concerns for later tasks

- Lawyer packet line 9 (from the brief) stands: is in-person signing on the business's device, with the member recorded as host, enough
  attribution and consent? The host holds the in-person token by design.
- Drawn signatures are stored as vault contracts (signature-<n>.png) on the contact/deal, so they show in the vault list beside the PDFs.
- If stamping fails after storeSignature (e.g. an earlier drawing cannot be read), a pending PNG row and object are left (the same class
  as Task 84a's pending-row concern; nothing disposes pending rows).
- A part-signed request whose current link expired leaves earlier signers' links showing "Signed n of N ..." until Send again.
- Held signed-copy and cancelled emails are not retried by the tick (as 84a's done email).
- Duplicate signers (the same member or email twice) are not refused.
- Members with no email in auth.users cannot be countersigners (SG001).
- Task 85b: `fields_filled` exists as an event kind; the workflow step must pass `signers` (rolesSchema) and meet SG009/SG011/SG012.

## Fix round 1 (review I1, I2, M1–M7, M10)

Commit a260a3e fix(signing): no team member signed for in person, each signer's own signing time, one person once, stops recorded,
drawings bound and read only by the link (Task 85a review I1, I2, M1-M7, M10). New migration 20261013200806_signing_multi_fixes.sql
(`npx supabase migration new signing_multi_fixes`); every function re-created from its body in 20261013190247_signing_multi.sql (the
newest; generated by a script that copies those bodies and applies only the listed changes), grants restated.

Fixes:
- I1: new private.signing_member_email(client, email) (any agency member of the client's agency, case-insensitive). signing_in_person_start
  refuses SG011 when the signer has a user_id or a member's address (a member entered by name and email, a contact who is one, the host
  themself). signing_create refuses a name+email entry with a member's address (SG011; the action says "Choose them as a team member: a
  team member signs from their own email link.").
- I2: resolveSigningLink selects the signer's own signed_at (`signerSignedAt`); the copy page prints it.
- M1: signing_in_person_issue dropped and re-created with p_actor (the session's member only); new service-role signing_in_person_cancel
  (client, signer, actor) clears the session that member started. issueInPersonLink cancels on an issue failure; startInPerson passes the
  session uid and says "The signing page could not be made, so in-person signing was stopped. Try again."
- M2: signing_complete (create or replace) reads the request first; a drawing must match the request's contact and deal and be on no other
  signer.
- M3: rolesSchema refuses the same team member or address twice ("Each person signs once: remove the second <role>"); the action refuses an
  address equal to the contact's when the contact signs; signing_create refuses duplicates after the inserts (22023 'each person signs
  once', mapped to "Each person signs once. Remove the second one."); the form checks it before sending.
- M4: private.signing_stop writes a voided event on every signer it stops; signing_void no longer writes its own (one each, as before).
- M5: signing_document_key counts a signature_document_id only when p_actor is null.
- M6: the last signer's stamping moved to stampLast(); a throw in it or in storing removes this signer's drawing, then rethrows (500).
- M7: signing_message_begin's done and cancelled branches require the client not in Deleted.
- M10: the send form renders for a contact with no email: "This contact (<name>) has no email address" is disabled and signer 1 defaults
  to the first team member (else someone else), role "Signer"; the line above says others sign.
- Not changed: M8 (no change asked), M9 (carry to the reminders tick), M11 (merge note). The report's earlier line "nothing disposes pending
  rows" is wrong: vault_dispose_due / vault_mark_disposed dispose pending rows older than 2 hours (review M6).

RED, before the migration and the code:
- pgTAP signing_multi_fixes.test.sql: planned 17, ran 4 (1, 2 and 4 failed: no SG011 at send or in person, the token went to another
  member), then died on the missing signing_in_person_cancel.
- Unit: signers.test.ts "each person signs once" failed; staff.test.ts 2 failed (issue failure leaves the session; the form shows "Add an
  email address ..." for a contact with no email).
- Integration signing-signers.test.ts 2 failed: `signerSignedAt` missing (NaN), and a failed signed copy left 1 pending drawing.
- signing_signers.test.sql then failed 3 lines on the new signing_in_person_issue signature; they now pass the host.

GREEN, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`:
- npm run test:db: 81 files, 4356 tests, PASS (signing_multi_fixes 17, signing_signers 67).
- npm test: 177 files, 4567 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 40 files, 397 tests passed (signing-signers 6).
- typecheck and lint clean; gen:types no diff after the commit; build OK.
- E2E signing-signers.spec.ts, signing.spec.ts, signing-signer.spec.ts: 15/15. Whole suite not re-run (no shared helper or layout
  changed this round).
- npm run demo:reset done.

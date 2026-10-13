# Task 84b report: Documents & Contracts, the staff side

Status: DONE_WITH_CONCERNS (concerns at the end). BASE 8a9585f (fd5d56a + the controller's base marker). Branch feat/automation-engine, not pushed.

## Commits

- 68073cb feat(db): signing staff side: an unknown email outcome alerts the sender and Send again resumes reminders, the vault power reads older contracts, signing needs a fresh consent, document events once per signer
- 32051b9 feat(signing): reminders and held emails in the engine tick, the document triggers, the staff download of a signed copy, the contract-signed template
- 04d7dbb feat(signing): Documents tab, send for signature from a deal or contact, the request page and the signed copy for staff
- a85b702 test(signing): the staff side in the browser: send from a deal, sign, open the signed copy with a fresh code, staff limits, a held email, axe at 375 px
- 9ba64be test(signing): the Documents link is a route word, and the agency setup page reads its pack version

The brief's single subject was split into these parts (pc-context: commit each green part at once).

## Built, file by file

### Database: supabase/migrations/20261013162311_signing_staff.sql (made with `npx supabase migration new signing_staff`)
The brief said "No migration"; carries item 2 requires this one (N2, N3, N5). Every function is re-created from its newest body, grants restated.
- signing_events.kind gains `email_unknown` (constraint dropped and re-added by name).
- private.signing_emit (only body: 20261013144804) now inserts into private.automation_events itself with external id `signing:<signer>:<sent|viewed|signed>` and `on conflict (client_id, source, external_id) do nothing`, keeping engine_emit's engine.bulk skip and caused_by_enrollment_id. So document.viewed after a Send again and a second view starts nothing new.
- N2: new private.signing_unknown(message, code): message -> unknown with the code, an `email_unknown` event on the signer (so the request page can say "Not known whether the email went"), and an alert to the sender via signing_alert: "We could not confirm the email to <name> went out. Use Send again if they did not get it." (engine key `signing:<request>:unknown:<message>`, so one per message; notification_keys are unique for good). signing_message_finish (from 20261013154314) calls it on OUTCOME_UNKNOWN.
- N2 crash: new private.signing_stuck(p_limit 500): a signing message left `sending` 15 minutes [A] becomes unknown (INTERRUPTED) the same way; `for update skip locked`, Deleted clients skipped. Cron `signing-stuck` '47 * * * *'.
- N2 resume: signing_due_reminders (from 20261013154314) counts a sending/unknown message only when it is not older than the signer's latest `sent` event, so a manual Send again resumes reminders.
- N3: signing_document_key (only body: 20261013144804) also admits a stored contract when p_actor holds the vault power for the client (owner/admin of its agency, or a `vault` grant; client not Deleted), evaluated for p_actor.
- N5: signing_complete (from 20261013154314) raises SG003 unless `s.status = 'consented'`.

### TypeScript
- src/lib/automation/run.ts: after the rounds (while budget remains) `reminders()`: `admin.rpc("signing_due_reminders", { p_limit: REMINDER_BATCH = 20 [A] })`, then per row `remindSigner(scopedDb(admin, client), ...)` with the tick's `providers.email` when given; demo clients send nothing; logs codes and ids only.
- src/lib/signing/mail.ts: `remindSigner` (a reminder when the signer has an email_sent, else the request email again: held retry, M2), each with a fresh token (EN152) whose expiry is the old one or at least a day + 1 min (signing_issue_token's floor). `send()` takes an `issue` hook called only after signing_message_begin let the email go, so a held reminder never kills the link already sent; a failed issue is recorded as LINK_FAILED and nothing goes.
- src/lib/signing/link.ts: `issueSigningHash` split out of `issueSigningLink`.
- src/lib/signing/store.ts: `openSealed` split out of `readSealed` (used by the staff route after vault_open).
- src/app/(app)/clients/[clientId]/documents/[requestId]/signed/route.ts (EN149): request read with the member's session (404 otherwise or not signed), `vault_open('document', signed_document_id, 'review', '')` with the member's session (NO_ACCESS 403 "Ask an owner for the signed copy.", STEP_UP 401, DISPOSED 410, PENDING 409), then Storage with the service role, unseal, re-hash; mismatch or an unsealable file -> `signing_event_note(tamper_detected)` (event + audit signing.tamper_detected) and 409 "This file has changed since it was signed."; 200 with `application/pdf`, `attachment; filename="signed-<id>.pdf"`, `no-store`, nosniff.
- src/lib/automation/catalog.ts: triggers `document.sent` "Document sent for signature", `document.viewed` "Document opened", `document.signed` "Document signed" (core, subjects contact and opportunity).
- registry.ts / needs.ts / load.ts: `esign_provider` and `esign` removed (I16); scripts/seed-demo.ts adjusted.
- describe.ts: REASON_TEXT `LINK_FAILED`.
- src/lib/audit/labels.ts: the four signing.* labels.
- src/lib/data/load.ts: `signingRows` (requests + their signer's sent/email events), `signingContracts` (vault power: all stored staff contracts; else the member's own upload of the last 24 h), `timelineSignings` (titles by id).
- src/components/signing-events.tsx: `signingState` (status in words; "Not sent yet: <reason words>" or "Not known whether the email went" when no email_sent since the latest send), `SigningTable` (title, contact, status, Send again while waiting, sent, signed), `SigningEvents` (time, IP, device), status filters.
- src/components/signing-buttons.tsx: `SendAgainButton` (sendSigningAgain, live region), `SignedCopyButton` (fetch the route; 401 -> the vault's StepUp form inline, then retry; saves as octet-stream download; errors in words).
- src/components/send-for-signature-form.tsx: contact preset ("To <name> (<email>)"), deal select (preset on a deal), title, saved contract / upload a PDF (sealed in the browser, vault class contract) / write the text, link days 1-60 (30), reminders 0-14 (3; 0 off), exclusions tick unticked with EXCLUDED_KINDS listed (passed from the server: disclosure.ts imports node:crypto). Errors by field and by the action's words; status in a live region.
- Pages: documents/page.tsx (Documents tab, status filter as a GET form), documents/[requestId]/page.tsx (status, contact, deal, sent to, sent/signed/link-until, reminders "N of 3 sent", pages, both SHA-256s, Send again, the copy button for the vault power else "Ask an owner for the signed copy.", history). Contact and deal pages: a "Documents for signature" section (list + "Send for signature" form). Contact-sections timeline: signing lines "Document sent for signature: <title>" (viewed, signed, paper, expired) labelled "Document" with "Open the document".
- app-sidebar.tsx: Workspace link "Documents" (FilePenLine) after Workflows.
- client-list.tsx + clients/page.tsx: "N signed documents will be deleted after 30 days. Download them first, or put one on legal hold." (hidden when 0; in the dialog's description).
- packs/overlays/ai-agency.json: `agency_contract_signed` "Contract signed: deal won" (document.signed -> move_stage sales/won, subject opportunity), installed Off as every template. **ai-agency bumped to version 6** (seed:packs refused the v5 edit: "Pack ai-agency v5 changed; bump its version"; EN64).

## TDD evidence

RED:
- pgTAP signing_staff.test.sql: planned 16, ran 0 (SG002 at the first N3 line) before the migration was applied.
- Unit: 13 failing (registry labels + 4 samples, needs "no workflow needs an e-sign provider", labels, copy x2, content x3, admin-client-guard ruling 53).
- Integration signing-staff.test.ts: failed to import (route missing). The reminder/held/workflow cases were written after run.ts; a mutation check (reminders() disabled) made "reminders every 3 days" and "a held request email is retried" fail (2/4).
- E2E signing.spec.ts was written after the UI (deviation); first run failed on a fixture (secret name), then 6/6.

GREEN (final gate after `npx supabase db reset && npm run seed:packs && npm run demo:seed`):
- npm run test:db: 77 files, 4194 tests, PASS (signing 74, signing_staff 16).
- npm test: 175 files, 4545 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 39 files, 384 tests passed (signing 14, signing-staff 4).
- typecheck clean; lint clean; gen:types no diff; build OK.
- Whole e2e: 270 passed, 2 failed, 16 did not run (18.2 min). Both failures were mine: design.spec's link allow-list lacked the route word "documents", and settings.spec hard-coded ai-agency version 5. Fixed (9ba64be); re-run design.spec + settings.spec: design 40/40 with settings 10/11, then settings alone 11/11. The 16 not run were the rest of those two serial specs. The whole suite was not re-run after the fix.
- npm run demo:reset done.

## Deviations, with reasons
1. A migration although the brief says none (carries item 2: N2, N3, N5 SQL).
2. Unknown outcomes write an `email_unknown` event (not only the alert) so the request page can say it; signing.test.sql's I4 line and signing.test.ts's lost-outcome line now expect it, and two signing_document_key lines read as staff without the vault power (N3 changed that rule).
3. ai-agency pack version 6 (v5 was refused by seed:packs). Staging needs seed:packs at the next release.
4. Extra component file signing-buttons.tsx (client buttons) next to the brief's two.
5. e2e tests extra: agency-os.spec (the template installed Off and Ready), workflows.spec gallery counts 9 -> 10, settings.spec version read from the pack.
6. Reminders also run in the kick (whatever budget remains), not only the cron tick.

## Concerns
- The whole e2e suite was not run again after 9ba64be (only the two fixed specs).
- A reminder slot is spent when claimed even if no email sender is connected (NO_EMAIL_SENDER writes no event); held signers retry hourly.
- signing_issue_token's 1-day floor still extends a link near its end when a reminder goes.
- The signed-count on All clients reads one row per signed document (ponytail comment; PostgREST's row cap would undercount past 1,000).
- Alerts still link to the contact page (84a's signing_alert), not the request page.
- The send form's saved-contract list for staff without the vault power shows their own uploads of the last 24 h even if already sent (the database refuses those with SG002).

## Fix round 1 (review I1, I2, M1–M5, M7)

Commit b18b20d fix(signing): reminders counted when they went, email status read in SQL, blocked emails not retried and holds backed off, signed counts in SQL, no reminder in a link's last day, alerts open the request, the tamper audit names the member (review I1, I2, M1-M5, M7). New migration 20261013172607_signing_staff_fixes.sql (`npx supabase migration new signing_staff_fixes`); each function re-created from its newest body, grants restated.

Fixes:
- I1: the request page's "N of 3 sent" counts `reminded` events (signingReminderCount, a head count), never `reminders_sent` (claimed slots). Words in src/lib/signing/state.ts `remindersWords`.
- I2(a): new `public.signing_email_states(p_client_id, p_request_ids[])` (security invoker, so RLS decides; at most 500 ids): per signer, whether an email went since its latest `sent` event, and its latest email event, code and decision. signingRows (Documents tab, contact, deal) and the request page use it; no event list is read through PostgREST any more. Status words moved to the pure src/lib/signing/state.ts.
- I2(b): signing_message_begin (only body, 20261013144804) keeps the gate's `decision` on email_blocked; signing_message_finish (from 20261013162311) marks a provider refusal `decision: failed`. signing_due_reminders (from 20261013162311): the not-yet-emailed branch never retries after a `block`; a hold or failure (or an older event with no decision) retries hourly for 24 tries [A], then daily [A]; the latest outcome and the try count are taken since the signer's latest `sent` event (Send again starts them again). A blocked email reads "Not sent yet: <reason>. It is not tried again until you send it again."
- I2(c): the request history reads the latest 200 events [A] (newest first, shown oldest first) with "Showing the latest 200 events." at the cap.
- M1: new `public.signed_document_counts()` (security invoker, grouped count); clients/page.tsx uses it.
- M2: signing_due_reminders skips any signer whose link ends within a day.
- M3: run.ts claims min(REMINDER_BATCH, floor(time left / 1 s [A])) and starts no send past the deadline.
- M4: private.signing_alert (only body, 20261013144804) links to `/clients/<id>/documents/<request>`.
- M5: signing_event_note (from 20261013154314) dropped and re-created with `p_actor uuid default null`, the audit row's actor; the staff route passes the member (session claims). signing.test.sql's grant lists name the new signature.
- M7: signingContracts drops, for members without the vault power, uploads already used by a request.
- M6 (not asked): left as is.

RED, before the fix:
- pgTAP signing_staff_fixes.test.sql: planned 15, ran 0 (`signing_email_states` missing). After the migration, 2 of 15 failed through the test's own helper (the sweep's claims leaking between checks); the helper now puts the claims back.
- Unit polls.test.ts "the signing reminders claimed fit the tick's budget": failed (p_limit 20 with a 3 s budget).
- Integration signing-staff.test.ts (4 new cases: I1 0 sent with no sender, I2 > 1,000 email_blocked events, I2 a blocked email stops retrying, M7; plus the M5 actor assertion): failed to import (src/lib/signing/state.ts missing), so these were not seen failing one by one. signing.test.ts's M4 link assertion was updated after the migration was applied and passed at once.

GREEN, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`:
- npm run test:db: 78 files, 4209 tests, PASS (signing_staff_fixes 15).
- npm test: 175 files, 4547 tests passed.
- npm run test:int (NODE_OPTIONS=--max-old-space-size=4096): 39 files, 388 tests passed (signing-staff 8, signing 14).
- typecheck and lint clean; gen:types no diff after the commit (the commit carries the two new functions and the new signing_event_note argument); build OK.
- E2E signing.spec, signing-signer.spec, design.spec, settings.spec, agency-os.spec: 69/69. Whole suite not re-run.
- npm run demo:reset done.

Concerns: a provider refusal ("failed") is retried like a hold (backed off); NO_EMAIL_SENDER still writes no event, so such a slot is spent quietly (the page now counts it as not sent); the whole e2e suite was not re-run this round.

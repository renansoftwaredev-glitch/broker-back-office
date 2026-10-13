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

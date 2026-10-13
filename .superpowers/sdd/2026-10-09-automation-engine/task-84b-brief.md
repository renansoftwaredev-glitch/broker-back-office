### Task 84b: Documents & Contracts — staff side

Added 2026-10-13 (Ruling EN122; split from Task 84 by Ruling EN151, applying `esign-plan-review.md`). Runs right after Task 84a; then 85a, 85b; then payments (24). GHL-PARITY row M20 (TAKE), staff half: send a document from a deal or contact, see its status and events, open the signed copy, triggers when sent, viewed or signed, reminders. Estimate [A]: 1 day. No migration.

**Consumes (Task 84a):** tables `signing_requests`, `signing_signers`, `signing_events`; `signing_create`, `signing_due_reminders`, `signing_document_key`, `signing_message_begin`/`finish`; the timeline activity `system` `{"signing_id", "event"}`; actions `sendForSignature`, `sendSigningAgain`; `mail.ts` (`sendSigningReminder`); `store.ts` (`readSealed`, `sha256Hex`); codes SG001–SG007; audit actions `signing.sent`, `signing.signed`, `signing.link_renewed`, `signing.tamper_detected`; the emitted events `document.sent`, `document.viewed`, `document.signed`; the product rule (M17).

**Renan first:** nothing. Lawyer lines 1–8 are in Task 84a; lines 4 (retention) and 8 (notary) bear on this brief's delete-dialog line and exclusions tick.

**Verify first (rows carried from Task 84a; no new source):**

| # | Fact | Source | Status | Build requirement it creates here |
|---|------|--------|--------|------|
| 12 | Retained record "accurately reflects" and "remains accessible" | §7001(d)(1); UETA §12(a) | VERIFIED (84a) | The staff download re-hashes the signed copy; a mismatch is refused (409) and audited |
| 14, 14b, 18 | Excluded documents; notarization needs a notary's e-signature | §7003; §7001(g); N.Y. State Tech. Law §307 | VERIFIED / VERIFY FIRST (84a) | The send form's exclusions tick lists `EXCLUDED_KINDS` in words, unticked |

**Used by:** members on the deal, the contact and the Documents tab; workflows (`document.sent`, `document.viewed`, `document.signed`); the agency overlay's Contract out stage (`agency_contract_signed`); Tasks 85a and 85b extend the send form and the request page. Plan Task 64 (DocuSign and Dropbox Sign as e-sign providers) is dropped with Task 52 (Ruling EN150), so the `esign_provider` need goes (I16).

**Files:**
- Create: `"src/app/(app)/clients/[clientId]/documents/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx"`, `"src/app/(app)/clients/[clientId]/documents/[requestId]/signed/route.ts"`, `src/components/{send-for-signature-form,signing-events}.tsx`, `tests/integration/signing-staff.test.ts`, `tests/e2e/signing.spec.ts`
- Modify (I11): `src/components/app-sidebar.tsx` (the Documents link) and `tests/e2e/design.spec.ts:444` (Workspace link count 5 → 6); `src/lib/automation/{catalog,describe,run,needs,load}.ts` (triggers; reminders per tick; drop the unused `esign_provider` need); `src/lib/automation/registry.ts` (the `Needs` type holds `esign_provider`) and `tests/unit/automation/needs.test.ts:117`; `tests/unit/admin-client-guard.test.ts` (ALLOWED: the `signed` route; `ENGINE_DIRECT_CALLS`: `src/lib/automation/run.ts: rpc signing_due_reminders`, the cross-client claim; ruling 53); `src/components/client-list.tsx` (the delete dialog's "N signed documents…" line); `src/lib/audit/labels.ts` (labels for `signing.*`); `src/components/contact-sections.tsx` (timeline); `"src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx"` and `"src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx"` (the "Send for signature" button and the deal's signing status); `packs/overlays/ai-agency.json`; `tests/unit/packs/content.test.ts`; `tests/unit/signing/copy.test.ts` (adds the staff screens to the grep)

**Interfaces:**
- Screens (server components read `signing_requests`, `signing_signers` and `signing_events` through RLS with the user's client):
  - Documents tab per client (sidebar link "Documents"): list of title, contact, status in words, sent, signed; filter by status. A request whose request email was held or blocked shows "Not sent yet: <reason in words>" with "Send again" (M2).
  - "Send for signature" (`send-for-signature-form.tsx`, on the deal and the contact; the deal and contact are preset): contact, deal, title, "Choose a saved contract" / "Upload a PDF" (vault upload, class `contract`) / "Write the text", expires in (1–60 days, default 30 [A]), reminders (every 0–14 days, default 3 [A]; 0 = off), the exclusions tick (unticked, `EXCLUDED_KINDS` in words). Calls `sendForSignature`. Errors shown by code message; status in a live region.
  - Request page (`documents/[requestId]`): events with time, IP, device (`signing-events.tsx`); the signed copy's SHA-256 (M11); "Send again" (`sendSigningAgain`); "Download signed copy" for owners, admins and staff with the vault grant; other staff see "Ask an owner for the signed copy" (Ruling EN149, I10).
  - Contact timeline (`contact-sections.tsx`): the `system` activity `{"signing_id", "event"}` reads "Document sent for signature: <title>" (and viewed, signed, paper, expired) with a link to the request page.
- Staff download `GET /clients/[clientId]/documents/[requestId]/signed` (Ruling EN149): `vault_open` (owners, admins and staff with the vault grant; fresh MFA within 5 minutes; reason 'review'), re-hash against `signed_sha256`, mismatch → 409 "This file has changed since it was signed." + `tamper_detected` + audit `signing.tamper_detected`; stream with `Cache-Control: no-store`, `Content-Disposition: attachment`.
- Triggers (`catalog.ts`, `describe.ts`, `load.ts`; `connector: "core"`, `subjects: ["contact","opportunity"]`, subject = the deal if any): `document.sent` "Document sent for signature", `document.viewed` "Document opened", `document.signed` "Document signed"; external id `signing:<signer>:<event>`.
- Needs: `esign_provider` leaves the `Needs` type (`registry.ts`) and `needs.ts`; `needs.test.ts:117` updated (I11, I16).
- Reminders per tick (`run.ts`): `signing_due_reminders(p_limit)` with the service client (listed in `ENGINE_DIRECT_CALLS`), then `sendSigningReminder` per row through `scopedDb`; increments `reminders_sent`, event `reminded`. A held request email is retried the same way (Task 84a, M2).
- Overlay (`packs/overlays/ai-agency.json`, I30): `agency_contract_signed` (installed Off, Task 17): trigger `document.signed` → `move_stage` `{ pipeline_key: 'sales', stage_key: 'won' }`.
- Delete dialog (`client-list.tsx`): "N signed documents will be deleted after 30 days. Download them first, or put one on legal hold." (count of the client's `signed` requests; hidden when 0).
- Audit labels (`labels.ts`): `signing.sent` "Sent a document for signature", `signing.signed` "Document signed", `signing.link_renewed` "Sent a signing link again", `signing.tamper_detected` "Signed file failed its check".
- **Usability acceptance:** from a deal, a member sends a saved PDF in one form and one click; the deal shows "Signed" within a tick; the signed copy opens from the deal for owners, admins and staff with the vault grant (fresh MFA, reason 'review'); other staff see "Ask an owner for the signed copy" (EN149, I10); a request that was not emailed says so in words with Send again; every screen works at 375 px, keyboard only, one h1, status messages in a live region, AA contrast.

- [ ] **Step 1: Write the failing tests.**
  - Unit: `content.test.ts` `agency_contract_signed moves to sales/won and installs Off`; `needs.test.ts` `no workflow needs an e-sign provider`; `copy.test.ts` (extended) `no staff signing screen promises legal effect`.
  - Integration `signing-staff.test.ts` (fake email): `reminders every 3 days, at most 3, none after signing`, `a held request email is retried on the next tick`, `the staff download re-hashes and refuses a tampered copy (409, audited)`, `document.signed starts a workflow that moves the deal to won`.
  - E2E `signing.spec.ts`: `an owner sends a PDF from a deal and the contact signs with a typed name`, `the deal shows Signed within a tick and the owner opens the signed copy with fresh MFA`, `staff without the vault grant see the status but not the copy`, `staff not assigned to the client cannot see its documents`, `a request that was not emailed shows Not sent yet with Send again`, `the Documents tab, send form and request page pass axe at 375 px`; `design.spec.ts` link count 6.
- [ ] **Step 2: Guards:** `admin-client-guard.test.ts` ALLOWED and `ENGINE_DIRECT_CALLS` lines as above (no new tables).
- [ ] **Step 3: Run** the unit files, `npm run test:int -- tests/integration/signing-staff.test.ts`, `npx playwright test tests/e2e/signing.spec.ts tests/e2e/design.spec.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; re-seed packs.
- [ ] **Step 5: Run** the same plus Task 84a's signing tests, then `npm run typecheck && npm run lint`, and `npm run demo:seed`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files by path, then `git commit -m "feat(signing): Documents tab, send for signature from a deal or contact, reminders and the document triggers"`.

**Lawyer packet:** no new lines (Task 84a holds 1–8).

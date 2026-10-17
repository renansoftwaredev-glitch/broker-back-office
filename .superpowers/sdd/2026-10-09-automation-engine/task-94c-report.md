# Task 94c report: partner portal, agreement and W-9

**Status: DONE_WITH_CONCERNS**

Lane 2, branch `feat/lane2c`, on top of 5007352f (Task 94b fix round 1). Not pushed.

| Commit | Subject |
|---|---|
| 7929cddf | feat(db): partner agreement and W-9: the program's templates, sending them to the partner's contact, the partner's view, and the taxpayer ID in the vault (Task 94c) |
| cdb033c4 | fix(db): the partner document refusals use PD codes, since PostgREST answers a PT code with that number as the HTTP status (Task 94c) |
| b03dd1ec | feat(engine): partner agreement and W-9: starter templates, sending from the partner's page, the partner's Documents page with the taxpayer ID sealed into the vault, and the staff Documents card (Task 94c) |

## Step 1: spec and mockups (before the code)
- Spec: new **§10 "Task 94c"** in `design/partner-portal-spec.md` (data, functions, screens, lawyer packet). Updated after the build to the shipped names (PD codes, the "Partner agreement and W-9" section on Partners).
- Mockups (impeccable, Operate mode, the incumbent Ink and Brass world): `design/mock-partner-documents.html`, `mock-partner-documents-done.html`, `mock-staff-partner-documents.html`; PNGs at 1440 and 390 in `design/mocks/partners/`; source `design/mock-src/partners-94c.mjs`.
- Impeccable had no PRODUCT.md, so the incumbent world was refined. Its interview step was not run (no channel to Renan; no subagents allowed); the brief and spec were the direction. Detector over every changed UI file: `[]`.

## What was built

### Database
`20261014210405_partner_documents.sql`
- `partner_programs.agreement_template_id`, `w9_template_id` (composite FKs to `signing_templates`, set null; indexed).
- `partners.contact_id` (the e-sign signer), `agreement_request_id`, `w9_request_id` (composite FKs to `signing_requests`, set null; indexed). State is read from the request and its signer, never stored twice.
- `partner_documents_save` (owners and admins; each id a live template of this client, else 22023; audited `partner.documents_set`).
- `partner_document_send` (owners and admins, MFA): finds the contact by the sign-in person's email or makes one (source "Partner", tag `partner`; an existing contact is never changed), then calls **`signing_create_from_template` as it is** (no signing function re-created), records the request, audits `partner.document_sent` (kind and request id).
- `partner_documents_read` (service role): the session's own partner only; each document's state (`not_sent`, `to_sign`, `signed`, `closed`) with the signed date, the signer id and link end for the server, and `tin` = `ssn`/`ein`/null (never a digit).
- `partner_tin_save` (service role): session's own partner, only onto their contact, only after the W-9 was sent (`not_ready`), only once (`on_file`; staff with the vault power replace it on the contact, FR20); writes `vault_values` + `private.vault_secrets` + the `upload` access-log row (user null), the same writes `vault_value_set` makes; audits `partner.tin_saved` with `{"kind": ...}` only. No engine event, message, timeline entry or alert.
- No vault function re-created; no send_gate / call_record / health_check; no overloads; grants explicit.

`20261014212145_partner_documents_codes.sql`: re-creates the two staff functions above from their only bodies with codes PD001–PD004 (see Concern 1); grants restated.

`audit/labels.ts` (3 labels), `CODE_MESSAGES` PD001–PD004, `database.types.ts` regenerated.

### App
- `src/lib/partners/documents.ts`: the **starter partner agreement and substitute W-9** (plain words, first line "TEMPLATE - have your lawyer review this before you use it."), built with `textToPdf` plus a signing page with fields at known places (agreement: business name, title, name, signature, date; W-9: name on return, business name, tax classification, exemption codes, address, city/state/ZIP, backup-withholding tick, name, signature, date). No field asks for the taxpayer ID.
- `actions/signing.ts`: `sendPartnerDocument` (owner/admin; the template file is re-checked against its hash, shared with `sendFromTemplate` through a new private `checkTemplateFile`; then `partner_document_send`; then the server issues the link and emails it, as every send) and `addPartnerStarterDocuments` (stores both PDFs through the existing typed-document path and `saveSigningTemplate`, then chooses them). `actions/partners.ts`: `savePartnerDocuments`.
- Partner side: `/partners/<code>/documents` (fourth portal link "Documents"): each document's word; "Sign the agreement" / "Sign the W-9" post to `/documents/<kind>/sign` (Origin + CSRF; issues a fresh signer link with `issueSigningLink`, then 303 to `/s/<token>`; the W-9 waits for the taxpayer ID); W-9 step 1 `TinForm` (server action `saveTaxpayerId`: Origin + CSRF, `normalizeVaultValue`, sealed server-side under `valueContext(client, contact, kind)` with a fresh data key, only ciphertext/wrapped key/last 4 sent; a refused number is never returned or re-filled; errors log a code only). Home shows "You have N documents to sign" with a link.
- Staff side: partner page "Documents" card (state words with dates, link to the request page where the signed copy opens from the vault, Send / Send a new one for owners and admins, "EIN •••• 6789" with Reveal through the existing `VaultOpenDialog` for those with the vault power). Partners page: "Partner agreement and W-9" section (two selects, "Add the starter documents").

## Acceptance
| # | Where proven |
|---|---|
| (1) Signed agreement and W-9 stored as vault `contract`, shown as signed | pgTAP (signed copy class `contract`; read state `signed`); integration (signed through `/s/`, copy `contract`/`stored`); e2e (partner and staff see Signed) |
| (2) TIN encrypted; staff see last 4; opening needs MFA + reason, logged | pgTAP (value + secret rows, staff read last4 but `private.vault_secrets` is 42501, NO_ACCESS for staff without grant, STEP_UP, REASON, then reveal; log `upload,NO_ACCESS,STEP_UP,REASON,reveal`); integration (`openVaultItem` returns the number; log `upload` by portal then `reveal` by the owner); e2e (staff page `EIN •••• 6789`, page HTML without the number, Reveal dialog shows it) |
| (3) TIN never in a signing field, event, message, log | pgTAP (no audit row, engine event, activity, notification or message holds the last 4 or the sealed bytes); integration (console spied: no digits; emails, audit, activities, notifications, messages: none; an SSN typed into a W-9 field is not kept); unit (no starter field label asks for it); e2e (no digits in URL or page HTML before/after save or on the signing page) |
| (4) Partner sees "Sign now" until signed | pgTAP (`to_sign` → `signed`, voided → `closed`); integration; e2e (buttons "Sign the agreement" / "Sign the W-9" until signed) |

Partners never see amounts, fees or rates: e2e checks the Documents page text for `$`, `%`, fee, rate.

## Tests (exact counts, lane-2 stack)
| Gate | Result |
|---|---|
| `npm run test:db` | 105 files, 5202 tests, PASS. New `partner_documents.test.sql`: 54 |
| Unit (`npx vitest run`) | 206 files, 4991 tests, all passed. New `tests/unit/partners/documents.test.ts`: 6 |
| `npm run test:int` | 55 files, 529 tests, all passed. New `partner-documents.test.ts`: 4 |
| typecheck, lint | clean |
| `npm run build` | compiled; `/partners/[code]/documents` and `/documents/[kind]/sign` listed |
| `gen:types` | no diff (regenerated in 7929cddf) |
| e2e `partners.spec.ts` | 4/4 (new test included) |
| e2e signing (`signing`, `signing-signer`, `signing-signers`, `signing-fields`) | 18/18 |
| e2e `design.spec.ts` | 40/40 |
| impeccable detector | `[]` |
| `npm run demo:reset` | done at the end |

Unit and e2e were never run at the same time. No `db reset` was run (migrations applied with `supabase migration up`).

**Tests seen failing first**
- `partner_documents.test.sql` failed before its migration (`partner_document_send ... does not exist`, 0 of 52 run).
- `labels.test.ts` failed before the three labels were added.
- The integration test's PD008 step failed (about a minute, then `fetch failed`): that is how Concern 1 was found. A probe on 94a's `partner_program_save` gave the same (54 s, `assert(statusCode >= 100)`). It passed after the PD-code migration; the new pgTAP check "none raises a PT code" was added with it (written after the failure, not seen red on its own).
- Mutation check: with the TIN action's Origin/CSRF check disabled (`false &&`), the integration W-9 test failed; restored, grep shows no `false &&`.
- `documents.test.ts` was written before `documents.ts`; its first run (after the module existed) failed on labels over 80 characters, fixed.
- Written after the code: the e2e test (passed first run).

## Screenshots
`design/built/94c/` (from the real e2e run): `partner-documents-1440/390`, `partner-documents-tin-refused-390`, `partner-documents-tin-saved-390`, `partner-sign-agreement-390`, `partner-sign-w9-390`, `partner-documents-done-1440/390`, `staff-partners-documents-1440`, `staff-partner-documents-1440/390`.
Design pass, one batched round: at 390 the staff document rows put their link in different places; rows now stack the same way (in b03dd1ec).

## Deviations
1. **Codes PD001–PD004, not PT007/PT008** (see Concern 1). Fixed through a second migration, since the first was already committed.
2. **The partner's "Sign" button issues a fresh signer link** (the emailed one then stops working, EN152) instead of reusing it: only hashes are stored, so the portal cannot rebuild the emailed link. A link with less than a day left gets a day (signing_issue_token's minimum).
3. **The W-9 waits for the taxpayer ID**: "Sign the W-9" shows only once a TIN is on file, so the signed certification refers to a number already given.
4. **The TIN can be saved only once by the partner**, and only after the W-9 was sent (the contact must exist). Changes go through staff with the vault power on the contact (FR20).
5. **Staff actions are owners and admins only** (as every partner change); assigned staff read.
6. **The partner's contact is created at the first send**, not at partner add (existing partners need it too). It gets source "Partner" and tag `partner`; no consent row.
7. **The settings live in their own collapsible "Partner agreement and W-9"** on Partners, not inside Program settings.
8. **No "Documents" column on the Partners list** (review §4.4 mentions it; not in 94c's acceptance).

## Concerns
1. **Every PT00x refusal in 94a and 94b hangs and then fails** (PT001 start the program first, PT002 not funding, PT003 email already used, PT004 paused, PT005 3 live links, PT006 pipeline missing). PostgREST reads SQLSTATE `PT` + three digits as the HTTP status to answer with (PT402 → 402), so these answer with status 1–6; the client waits about 54 s, then gets "fetch failed" and the user sees a generic error instead of the words in CODE_MESSAGES. Probe: `partner_program_save` on a non-funding client → 53.8 s, `fetch failed`, cause `assert(statusCode >= 100)`. Reachable by staff today: adding a partner with a used email (PT003), sending a link to a paused partner or a 4th live link (PT004/PT005). 94c's own functions now use PD codes. **Fix needed** (a small migration re-creating `partner_program_save`, `partner_add`, `partner_user_update`, `partner_link_issue`, `partner_referral_submit` from their newest bodies with non-PT codes, plus CODE_MESSAGES and pgTAP): a decision for the controller (outside 94c's scope).
2. **Merge with lane 1:** `git merge-tree` against feat/automation-engine (8d220dc0, Task 97) conflicts in `supabase/tests/schema.test.sql`. 94c does not touch that file; the conflict is 94b against Task 97's `20261014205808_workflow_folders.sql`. `common.ts` and `database.types.ts` auto-merge; regenerate types after the merge.
3. **The vault access log shows the portal's TIN upload as "Client link"** (`vaultActor(null)`), the wording of the document link. Accurate that no team member did it; a "Partner portal" label needs the log to know the source. Small follow-up.
4. **A partner whose sign-in email changes later** keeps the old contact as signer: new documents go to the contact's email, not the new sign-in email. Staff can edit the contact.
5. **The starter templates name the partner's contact as the only signer**; the client does not countersign. Whether a countersignature is wanted is for the lawyer review.
6. **No platform sender (EN207):** with no email connected, `sendPartnerDocument` refuses ("Connect an email account first"); the partner can still sign from the portal only after a send, so documents need a connected email.
7. The TIN form's React action form logs a dev-only hydration note (`method="post"` vs `POST`), the same as 94b's referral form. No user effect.
8. On a 390 px phone the fourth portal link "Documents" is past the edge of the scrolling tab bar; Home links to it when something is waiting.

## Lawyer packet (add)
- **Starter partner agreement** (`src/lib/partners/documents.ts`, `STARTER_TEXT.agreement`): placeholder wording only; review every clause (referrals, consent and no texting, no promises to owners, commissions earned on collected fees and clawed back on refunds, payment after agreement and W-9, independent contractor, confidentiality, termination) and whether the client should countersign.
- **Substitute Form W-9** (`STARTER_TEXT.w9`): the TIN is collected in a separate encrypted portal form and is not printed on the signed certification, which says "the taxpayer identification number I entered in the partner portal". Is that an acceptable substitute W-9? Must the certification match the IRS form word for word, and should the signed copy show the masked TIN? Is the e-signature acceptable for the W-9 certification (IRS electronic-submission rules)? ITIN holders: the form offers SSN or EIN only.

## Release notes
- Migrations to push, in order after 94b's: `20261014210405_partner_documents.sql`, `20261014212145_partner_documents_codes.sql`.
- No pack change, no environment change, no cron job. Owners add the starter documents (or choose their own templates) per client.

1. **Spec Compliance:** ❌. The flows, tables, routes, codes, headers, copy rule and tests are all built. But four requirements are not met: only the server may know the signer's token (EN148's premise); vault grants must hold; the signed PDF must be flat with no script or attachment left (I8); and "opened" must be recorded accurately (I14). Details under Critical and Important.
   ⚠️ Not verified:
   - I did not re-run any suite. The implementer reports 4166 / 4536 / 377 / 4-of-4 passing; I took those numbers on trust.
   - I did not load the page in a real mobile browser. Finding I3 rests on how browsers load a CSS-hidden iframe.
   - Whether `getForm().flatten()` can throw on real-world forms (M5).
   - Optional-content layers (I1) are reasoned, not run.
   - The legal sufficiency of the disclosure and consent design (that is lawyer packet lines 1–3).

   Focused checks I ran (read-only):
   - Re-created bodies against their newest versions: `client_restore` adds only one statement; `redact_text` adds only the two `/s/` patterns; `redact_json` widens only `[dp]` to `[dps]`.
   - Lockfile: `@pdfme/pdf-lib` is 6.2.1 and has its integrity hash.
   - `@pdf-lib/upng` inflates into a buffer sized from IHDR, so a drawn PNG is bounded.
   - `vault_open` needs `private.vault_client_ids()`, a reason and a fresh step-up.
   - A scratch script ran `stampSigned` on a PDF with a JavaScript link action, a file attachment and a FreeText annotation (details under I1 and I2).

2. **Strengths.**
   - The token is checked first, by its hash only. A malformed, unknown, expired, paper, Deleted-client or signed-past-90-days token all answer the same 404.
   - Every service step re-checks the signer under a row lock (`signing_open`), so a second completion gets SG005 (M9).
   - The consent rule is enforced twice, in the route and in the database (SG003). The one-post no-JS sign path works, and the consent box starts unticked.
   - The sign route re-hashes the original (SG004). A download re-hashes the signed copy, and a mismatch gives a 409 in plain words, plus a `tamper_detected` event and an audit row.
   - `signing_events` is append-only through grants. `CODE_MESSAGES` and `SIGNER_ERRORS` keep the database's text away from users.
   - Logs carry codes only. The stored request email masks the link (the integration test checks this). Audit rows hold ids only.
   - The send gate is used for every signing email, and `document.sent` is emitted on the first `email_sent` (M2).
   - Bodies are bounded: `smallBody`, with 300 KB on `sign` and 4 KB elsewhere.
   - PDF parsing is capped: 10 MB, 1–100 pages, encrypted and XFA refused, and XFA is read from the catalog (a good catch, since `getForm()` hides it).
   - PDF metadata names the business only, never a tool.
   - The disclosure is versioned and hashed, and a test pins the hash. The M17 wording grep is in place.
   - Delete client is handled: links resolve to nothing, the expiry job and reminders skip Deleted clients, and Restore resets reminder timing. `client_restore`, `redact_text` and `redact_json` were copied from their newest bodies, with grants restated.
   - Deviation 1 (no Content-Type in `next.config`) is correct. A config header would have typed the 409 text as a PDF, and the e2e test proves the route sets both headers.
   - The other deviations are justified: `signing_renew`, `signing_event_note`, `private.signing_messages`, the `consent` field and the paper page.

3. **Issues**

   **Critical**

   - **C1. A member chooses the signer's token, so staff can sign as the contact.**
     - Where: `supabase/migrations/20261013144804_signing.sql:221` (`signing_create`, `p_token_hash`) and `:280` (`signing_renew`). Both are granted to `authenticated` (`:276`, `:316`).
     - What: any member who reaches the client (aal2) can call either RPC from the browser with the SHA-256 of a token they made up. `signing.test.sql` does exactly this (`sha256('tok-n')`). They then hold a working `/s/<token>` link and can view, consent and sign as the contact.
     - Why it is hidden: their IP is recorded, but the certificate reads like a real signing. With `signing_renew` the first link even went by email, and the renew adds only a "Link sent" line.
     - Why it matters: this defeats UETA §9 attribution, which rests on the link reaching only the signer's address. EN148's "only the hash is stored" assumes nobody but the server ever sees the token.
     - Fix:
       - Remove `p_token_hash` from both authenticated functions. They store a hash nobody holds, `sha256(gen_random_bytes(32))`, so the link stays dead until it is issued.
       - Add a service-role definer, `signing_issue_token(p_client_id, p_signer_id, p_token_hash, p_expires_at)`. The action calls it through `scopedDb` right after `signing_create` or `signing_renew`.
       - Add a pgTAP line proving `authenticated` cannot set a token hash.
       - The same function is the primitive 84b needs for reminders and held re-sends (see the end of this review).

   - **C2. `signing_create` accepts any stored contract of the client, which bypasses the vault grant.**
     - Where: `20261013144804_signing.sql:243-246`.
     - What: SG002 only checks class, status, client and mime. Assigned staff without the `vault` client grant can name any contract: an admin's upload, or another contact's signed copy (source `signing`). With C1's self-made token, or by setting the contact's email to their own, they read it from `/s/<token>/document`.
     - Why it matters: the read skips `vault_open`'s grant, reason and step-up, and is logged with `user_id` null. The fixture shows it: S, who holds no vault grant, sends M's `contract-1.pdf`. The action enforces the own-upload rule through `readSealed(..., userId)`, but the RPC itself does not.
     - Fix: `signing_create` should apply `signing_document_key`'s rule. Allow the caller's own stored staff upload from the last 24 hours that is on no request, or require the caller to be in `private.vault_client_ids()` for any other contract. Add a pgTAP line: S without a grant cannot send M's contract.

   **Important**

   - **I1. The signed copy drops what the signer saw in annotations.**
     - Where: `src/lib/signing/pdf.ts:193-197`.
     - What: `/Annots` is deleted from every original page. FreeText (the macOS Preview text tool), stamps, ink, highlights and comments are visible in the iframe but missing from the signed copy.
     - Verified: a FreeText annotation reading "PRICE $5,000" on the original page is absent from the stamped page's annotations.
     - Why it matters: the record no longer "accurately reflects" what was agreed (§7001(d)). This is the implementer's named risk, and it is real.
     - Also likely (reasoned, not run): `copyPages` does not carry the catalog's `/OCProperties`, so optional-content layers hidden on screen may print in the copy.
     - Fix, simplest: `checkPdf` refuses a PDF whose pages carry annotations other than Link, Widget or Popup, or whose catalog has `/OCProperties`. It returns SG007 with "Print it to PDF first". Alternative: draw each annotation's `/AP /N` appearance into the page before dropping it.

   - **I2. Scripts, attachments and annotations survive in the signed file as orphaned objects.**
     - Where: `pdf.ts:194-196` and `tests/unit/signing/pdf.test.ts:110-111`.
     - What: `/Annots` and `/AA` are deleted after `copyPages`, but the copier has already brought every object they reached into the new document, and `save()` writes all of them.
     - Verified: `enumerateIndirectObjects()` on the stamped output still holds the `/S /JavaScript` action, the FileAttachment annotation, its Filespec, the EmbeddedFile stream and the FreeText annotation (5 objects).
     - Why it matters: they are unreachable, so no reader runs them. But I8 says no script or attachment survives, and the sealed contract carries a hidden payload. The unit test greps `latin1` bytes, and `save()` compresses object streams, so that test cannot fail.
     - Fix: on the source, delete `Annots` and `AA` from each page after `flatten()` and before `copyPages`. Have the test enumerate the output's indirect objects, using a link annotation with an indirect JavaScript action plus a file attachment.

   - **I3. "Opened the document before signing: Yes" is wrong on phones.**
     - Where: `src/app/(public)/s/[token]/page.tsx:77`.
     - What: below 768 px the iframe is `hidden` (`display:none`), but browsers still load an eager iframe. So `/document` is fetched and `opened` is recorded on every mobile page load, even if the signer never taps "Open the document". The certificate and lawyer line 2 (I14, row 9) rely on this fact.
     - Fix:
       - Mount the iframe only when `matchMedia('(min-width: 768px)')` matches, with a `<noscript>` iframe for no-JS desktops.
       - Record `Sec-Fetch-Dest` (`iframe` or `document`) in the `opened` event's detail, so the certificate can say "shown on the page" or "opened".
       - Add an e2e check at 375 px that no `opened` event is written until the link is used.

   - **I4. A lost send outcome is treated as a failure and made due again.**
     - Where: `src/lib/signing/mail.ts:39-43` and `20261013144804_signing.sql:578-582`.
     - What: any exception from the provider becomes `failed` and `email_blocked`, including a timeout or 5xx where the email may have gone. A crash after the provider call leaves the message in `sending` with no event. `signing_due_reminders` makes both due again: hourly after `email_blocked`, and after 15 minutes when there is no event. The 84b tick will then re-send the request, and with hash-only tokens it will kill a link that may already have arrived.
     - Why it matters: this breaks the rule that a message is never re-sent automatically after a lost outcome. `src/lib/automation/errors.ts` already has `classify(error, "at_most_once")` for this.
     - Fix: on an `unknown` class, leave the message in `sending` (or record a distinct code). Exclude from the held branch any signer with a `sending` or unknown-outcome message, through `private.signing_messages`.

   **Minor**

   - **M1. With reminders off, a held request email is never retried.** `signing_due_reminders` has `r.remind_every_days > 0` in the shared WHERE (`:577`), so with reminders off a held request email (M2) is never retried. Move the condition into the emailed branch.
   - **M2. A failed signing leaves a pending copy behind.** Any `signing_complete` failure after `storeSigned` leaves a pending `signing` contract row and its Storage object. This is not only the named race. The route's name check (`CONTROL`, C0 controls and DEL only) is looser than Postgres `[[:cntrl:]]`, which may also cover C1 controls depending on the locale. Fix: test names with `/\p{Cc}/u`, and on a failed complete remove the object and the pending row (service-role helper), or leave it to an 84b sweep.
   - **M3. Send again carries over the old consent.** `signing_renew` keeps `viewed` / `consented` when the email changes (`:305`). A new address inherits the previous recipient's consent, and the sign route then skips recording a fresh one (`sign/route.ts:44`). Reset the status to `sent` on renew, at least when the email changes.
   - **M4. The certificate leaves out the signing act itself.** Events are read before `signing_complete`, so the `signed` event's IP and user agent are not printed, and "Signed at" comes from the route's clock rather than the stored `signed_at`. Print `who` on the signature and certificate pages, and pass one timestamp to both.
   - **M5. A broken form is found only when the signer presses Sign (⚠️ not verified).** `checkPdf` does not prove that `stampSigned` can process the file. If `flatten()` throws on a broken form (a widget with no page, or a value the standard font cannot encode), the signer gets RETRY forever. Fix: dry-run `stampSigned` in `sendForSignature`; the bytes are already in hand.
   - **M6. The service role can still delete signing events by cascade.** `service_role` keeps DELETE on `signing_requests` and `signing_signers` (`:128`), and that cascades to `signing_events`. Nothing in 84a deletes them (the purge runs as the owner), so revoke it.
   - **M7. The expiry job's loop has no limit.** `signing_expire` takes every overdue row in one run, against carry 4 ("every loop bounded"). Add a limit.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The signing core is well built, but because members choose the token hash, staff can sign as the contact and read contracts without the vault grant (C1, C2). The signed copy can also differ from what the signer saw, keeps hidden script and attachment objects, and records "opened" on every phone page load (I1–I3). All of these are small fixes, and with them the record can be trusted.

**For 84b (interfaces):** C1's fix (a service-role `signing_issue_token`) is the primitive that send-again, held re-sends and reminders all need, so 84b does not have to rework 84a. One choice is left to 84b: since only hashes are stored, every reminder needs a new token, which kills the earlier emailed link. Either the reminder says "use this newest link", or reminders are limited to signers who have not opened the link. `signing_document_key`'s member branch admits anyone who reaches the client; the EN149 staff download must first pass `vault_client_ids()` and the step-up, which is the same root as C2. Fix M1 now rather than in 84b.

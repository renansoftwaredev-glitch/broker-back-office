### Finding Verdicts

All 13 findings (C1, C2, I1–I4, M1–M7) are ADDRESSED. I read the fix diff (21ad8f5..274af0a) once. HEAD 30caaac only adds the package commit, so the code is the same.

Checks I ran, all read-only:
- Every re-created SQL body diffed against its original in `20261013144804_signing.sql`.
- One SELECT on the local database, listing the signing functions' execute grants and the table delete grants.
- The two scratch `stampSigned` scripts:
  - The first is round one's script, re-run: 0 orphaned objects now (5 before).
  - The second is a new check: a filled text field, a checked checkbox and a Link carrying an indirect JavaScript action.

**C1 (only the server issues a signer link): ADDRESSED**
- Where:
  - `supabase/migrations/20261013154314_signing_fixes.sql:75` and `:118`: `signing_create` and `signing_renew` were dropped and re-created without `p_token_hash`, and both now store `sha256(extensions.gen_random_bytes(32))`.
  - `:133-149`: `signing_issue_token` is a security definer that calls `signing_open`, checks the hash is 32 bytes, keeps the 1 day to 60 days 1 hour bounds, is revoked from public, anon and authenticated, and is granted to service_role only.
  - `src/lib/signing/link.ts:19` (`issueSigningLink`) and `src/lib/actions/signing.ts:173` call it through `scopedDb`.
- Local database: the old overloads are gone. Of all public `signing_*` functions, only `signing_create(…, timestamptz, int, boolean)` and `signing_renew(bigint, bigint, timestamptz)` are executable by `authenticated`, and neither takes a hash. Members still read `token_hash` through the table grant, which I12 allows.
- Tests:
  - pgTAP: `to_regprocedure` of the old signatures is null; `authenticated` gets 42501 from `signing_issue_token` and from a direct UPDATE; a member-only create leaves a hash nobody holds.
  - Integration: a member's own hash does not resolve.

**C2 (sending another person's contract needs the vault power): ADDRESSED**
- Where: `signing_fixes.sql:48-55`.
- The rule: the caller's own stored staff upload from the last 24 hours that is on no request, or the client is in `private.vault_client_ids()` (owners, admins, or a `vault` grant; aal2 is already enforced).
- pgTAP: S without a grant now sends only `ca2`, their own upload, and gets SG002 for M's `ca3`.
- It matches `signing_document_key`'s own-upload criteria (source `staff`, `uploaded_by`, 24 h, stored). It is stricter in one way, "on no request", which is the brief's wording. See N3 for the gap in the other direction.

**I1 (markup refused at send): ADDRESSED**
- Where: `src/lib/signing/pdf.ts:34-48`, `checkPdf` lines `:58-60`.
- Every page annotation other than Link, Widget or Popup is refused, and so is a catalog `/OCProperties`. The sender gets plain words (`actions/signing.ts`, MARKUP).
- Unit test: FreeText, Stamp, Ink, Highlight and FileAttachment are refused; Link, Widget and Popup pass; OCProperties is refused.
- Allowed types still render, per my scratch check:
  - The checked PDF passes `checkPdf`.
  - In the signed copy, page 1 draws 2 flattened field appearances (`/FlatWidget-*` form XObjects), and the text field's value is in its content streams.
  - No `/Annot`, `/JavaScript` or field dict is left anywhere in the file.
  - A Link's border or highlight (normally invisible) is not reproduced, which is acceptable.

**I2 (no orphaned objects in the signed copy): ADDRESSED**
- Where: `pdf.ts:217-221`. `/Annots` and `/AA` are deleted from the source pages after `flatten()` and before `copyPages`.
- Round one's script now finds 0 orphaned objects (5 before).
- The new unit test enumerates the indirect objects instead of grepping compressed bytes.

**I3 ("opened" recorded truly): ADDRESSED**
- Where:
  - `src/components/signature-pad.tsx:31`: `DocumentFrame` mounts the iframe only when `matchMedia('(min-width: 768px)')` matches.
  - `page.tsx:78-81`, with a `<noscript>` fallback.
  - `document/route.ts:22`: `Sec-Fetch-Dest` goes to `signing_event_note(…, p_dest)` (`signing_fixes.sql:202`), kept as `detail.dest` and deduplicated per way.
  - `sign/route.ts:20` (`seen`) and `pdf.ts:192`: the certificate prints "Yes, opened it", "Yes, shown on the signing page" or "No".
- The 375 px page still leads with "Open the document" (`page.tsx:75`, `md:hidden`). The e2e test checks there is no frame, no `opened` until the link is clicked, then `opened:document`, and `opened:iframe` on a wide screen. One residual edge is N1.

**I4 (a lost outcome is never re-sent): ADDRESSED for re-sending; one gap in what the owner sees (N2)**
- Where:
  - `src/lib/signing/mail.ts:44`: `classify(caught, "at_most_once") === "unknown"` gives `OUTCOME_UNKNOWN`.
  - `signing_fixes.sql:252-254`: the message is set to `unknown` and no event is written.
  - `:288`: any signer with a `sending` or `unknown` signing message is excluded from the sweep. This also covers a crash that leaves a message in `sending`.
- `messages.status` already allows `unknown` (`20261011050735_send_gate.sql:29`).
- Tests: pgTAP, and an integration test where "socket hang up" leaves the message unknown, with no event and the signer not due.

**M1 (held email retried with reminders off): ADDRESSED.** `signing_fixes.sql:290`: `remind_every_days > 0` now sits in the reminder branch only. pgTAP: a held signer with `remind_every_days = 0` is due.

**M2 (no stranded pending copy): ADDRESSED**
- `sign/route.ts:13` uses `/\p{Cc}/u`; the action does too, with tab, LF and CR allowed in the body.
- `sign/route.ts:102` calls `removeSigned` (`store.ts:44`). It deletes only `status = 'pending'` and `source = 'signing'` rows (the key cascades through the `vault_secrets` foreign key), so a signing that actually committed is never removed, and the hold guard does not apply because a new copy carries no legal hold. Then it removes the object.
- No test exercises `removeSigned` (N4).

**M3 (Send again asks for consent again): ADDRESSED**
- `signing_fixes.sql:118`: renew sets status `sent`. The request goes from viewed or expired to sent. The route then needs `consent=on` again.
- pgTAP: consent, then renew, gives `sent`.
- The database check stays weaker than the route's (N5).

**M4 (one signing time, and the act's IP on the certificate): ADDRESSED**
- `signing_fixes.sql:164`: `p_signed_at` is bounded to between 10 minutes ago and 1 minute from now. It is stored on the signer, the request and the `signed` event.
- `sign/route.ts:99`: one `signedAt`, with the signing act appended as the last certificate event.
- `pdf.ts:207` (`signedFrom`): "Signed from IP …, browser" on both the signature page and the certificate.
- Tested in pgTAP and unit tests.

**M5 (a broken form found at send, not at signing): ADDRESSED.** `actions/signing.ts:127` dry-runs `stampSigned` before `signing_create`. The integration test uses a `/Kids` number fixture, the file is refused, and no request row is written.

**M6 (no cascade delete of events): ADDRESSED.** `signing_fixes.sql:19`. The local database shows `service_role` DELETE as false on `signing_requests` and `signing_signers`. The schema matrix and pgTAP were updated.

**M7 (bounded expiry run): ADDRESSED.** `signing_fixes.sql:313-325`: a limit (500 by default) with `for update skip locked`. It returns its count, and `signing_expire(1)` returns 1 in pgTAP. The cron command is unchanged and uses the default.

### New Breakage in the Fix Diff

No Critical or Important problems were introduced. The newest-body rule holds:
- I diffed all 7 re-created functions (`signing_create`, `signing_renew`, `signing_complete`, `signing_event_note`, `signing_message_finish`, `signing_due_reminders`, `signing_expire`) against `20261013144804_signing.sql`, their only earlier body; nothing changed in between.
- Each differs only by its intended change, and each has its grants restated.
- `cron.schedule` re-runs under the same name.

Minor:
- **N1. A no-JS phone can still record "shown on the signing page".** `page.tsx:79-81`: the `<noscript>` iframe is `hidden md:block`. On a phone with JavaScript off it still loads, while hidden, and records `opened:iframe`, so the certificate says "shown on the signing page" when it was not. This is rare.
  - Fix: accept it and say so in a ponytail comment, or have the no-JS fallback use only the link (no frame).
- **N2. A lost outcome stalls reminders silently.**
  - What: on `OUTCOME_UNKNOWN` (`signing_fixes.sql:252`), or a crash leaving `sending`, no event or alert is written, and `:288` then blocks reminders for that signer for good. It also keeps blocking after a later successful Send again, because the old `unknown` row still matches.
  - How far the owner sees it:
    - The first send returns `emailed: false`.
    - A tick-sent reminder, or a crash, is silent until the link expires (60 days at most). So it is not "forever", but the owner is not told.
  - Fix:
    - In the unknown branch, call `private.signing_alert(r, '… could not confirm the email to … went out. Use Send again if they did not get it.', 'unknown')`.
    - In `:288`, ignore unknown or sending messages older than the signer's latest `sent` event, so a manual Send again resumes reminders.
    - 84b's request page should show "not known whether the email went".
- **N3. `signing_document_key` does not match C2's vault-power allowance.**
  - What: `signing_create` lets a vault-power member send any stored contract. But the action first calls `readSealed(…, userId)`, and `signing_document_key` (`20261013144804_signing.sql`, the `v_on_request` or own-fresh-upload rule) refuses an older contract that is on no request. So an owner re-sending a 3-day-old contract that was never sent gets SG002.
  - Why it is Minor: it is not a security hole.
  - Fix: let `signing_document_key` admit `p_actor` when the client is among that actor's vault clients (admin, or a `vault` grant, evaluated for `p_actor`, since the service role has no `auth.uid()`). Or record that re-sending an unsent older contract needs a fresh upload.
- **N4. `removeSigned` has no test.** Fix: an integration line that forces `signing_complete` to fail (for example, the signer signed in between) and checks that the pending row and the object are gone.
- **N5. Old consent still satisfies the database check after renew.** `signing_fixes.sql:167`: `signing_complete`'s SG003 still accepts any `consented` event, including one from before a renew. Only the route enforces fresh consent after Send again. Fix: require `s.status = 'consented'` (`signing_consent` always sets it before signing).
- **N6. Some content viewers show can still be dropped (cosmetic or rare).**
  - A Widget that is not in the AcroForm field tree is not flattened, so it is dropped.
  - A Link's visible border is dropped.
  - Fix: `hasMarkup` could also refuse a Widget that `getForm()` does not know.

### Out-of-Scope Observations

- The C1 pattern, a member's own session passing `p_token_hash` to a member-callable definer, also exists outside signing:
  - document links (`src/lib/actions/links.ts:211`);
  - offers and stip links (`src/lib/actions/offers.ts:155`, `:291`), whose link can record `link_offer_choice` "accepted".
  - Where the link records a client's own act, as the offer acceptance does, a staff member who chose the token can act as the client. Worth its own task to apply the same service-role issue step. I did not verify each function's grants.
- Not re-running the whole e2e suite is acceptable this round:
  - The changed UI files (`page.tsx`, `signature-pad.tsx`) and the `src/lib/signing/*` modules are imported only by the `/s/` routes and `actions/signing.ts`.
  - `next.config.ts` and `proxy.ts` did not change.
  - `users.ts` only gained a helper.
  - `describe.ts` gained one REASON_TEXT key, which the unit suite covers.
  - The full db, unit and integration suites and `signing-signer.spec.ts` (4/4) were reported green.
  - Run the full e2e before merge as usual.

### Verdict

**Task quality:** Approved
**Reasoning:** All 13 findings are fixed with file evidence and tests. Members can no longer set or know a signer token. Sending is held to the vault rule. The signed copy keeps what the signer saw (markup is refused) and carries no hidden objects. "Opened" is recorded truly, and lost outcomes are never re-sent. The leftovers (N1–N6) are Minor; carry N2 and N3 into 84b, where the owner screens and the tick are built.

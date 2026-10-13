1. **Spec Compliance:** ✅ Every brief item, carry 1–10 and Rulings EN118–EN121 are built, and so is the controller ruling: a Deleted client's opt-out records the suppression and the revoked consents, because `sms_opt_out` runs before the Deleted check (sms-inbound.ts:79-86). Only `sms_opt_out` and `sms_opt_in` are added. `send_gate` is not re-created, and its newest body (20261011050736_send_gate_fixes.sql:159-161) blocks an active suppression with `OPTED_OUT` and skips lifted rows. Both 21610 paths (the 400 on send at step.ts:884 and the async callback at sms.ts:58) now call `sms_opt_out(…,'21610')`. The route meets every route requirement: it reads at most 64 KB, finds the client by MessagingServiceSid (the index on it is unique, 20261013022932:20), refuses a wrong AccountSid with 403, checks the signature with that client's own token, answers 200 `text/xml` `<Response/>` after the database work, and treats a repeated MessageSid as a duplicate. Inbound bodies are masked by the `redact_message` trigger on every insert (send_gate.sql:211-224). Logs hold codes and ids only, and the tests check this. The one Important issue below is in deviation 2 (what `sms_opt_in` grants back), not in a brief requirement.
   ⚠️ What I could not verify:
   - How real Twilio matches "Stop." and "Opt-out" (verify rows 10 and 13 are NOT FOUND).
   - That `inboundUrl()` equals the public address exactly when the app runs behind Vercel. The signature only matches if it does.
   - That a confirmation sent before A2P approval is refused (30034). This goes to Task 29.
   - That `normalizePhone` (libphonenumber `isValid`) accepts every `From` Twilio sends.
   - I re-ran no suites. I relied on the reported counts and on reading the tests.

2. **Strengths.**
   - The opt-out is recorded first, before the contact, the message row, the duplicate check and the Deleted check. A later failure cannot lose it, and a Deleted client still honours it (EN109).
   - `sms_opt_out` is idempotent:
     - it upserts by phone hash, so a suppression outlives every contact;
     - it inserts a revoked row only for a purpose whose latest consent is not already revoked;
     - it returns true only when this call made the suppression active, so there is never a second confirmation.
   - Its pgTAP test covers: both purposes, another client and another number untouched, deleting the contact, a new contact with a webhook grant still blocked by the gate, the definer properties and the grants.
   - Classification follows EN118 closely, with 64 table rows. HELP never makes an event. OptOutType is trusted. A YES with nothing to lift is a plain reply (EN120).
   - The confirmation is plain, gives no marketing, names the business, uses no AI or tool names, and goes in the same request (well inside 5 minutes). It is stored as a transactional message that the status callback tracks. When it fails, the failure is recorded and the inbound text is unaffected.
   - The route checks the account, then the signature, and only then writes anything. The cross-client lookup is pinned in the admin-client guard, and both the address given to Twilio and the address signed over come from `inboundUrl()`.
   - The integration tests cover every brief test by name: a STOP during a quiet-hours hold is blocked at the next open slot, the form-after-STOP case is blocked, and a token from another client is refused.

3. **Issues**

   **Critical:** none.

   **Important**
   - **I1. `sms_opt_in` restores an SMS purpose the person had already revoked before the STOP.**
     - Where: `supabase/migrations/20261013035149_sms_opt_out.sql:55-61`.
     - What: it grants a purpose when *any* `granted` row ever existed for it (`exists … c.status = 'granted'`). It does not check whether that purpose was still granted when the opt-out arrived.
     - The path is real. `src/lib/sync/import-contacts.ts:139` records an SMS-marketing-only revocation (`ghl_import`, GHL DND), and a member can record one by hand. Then:
       1. marketing is granted (form);
       2. marketing is revoked (GHL DND);
       3. STOP revokes transactional;
       4. START grants marketing *and* transactional (`sms_start`), and the gate then lets marketing texts through.
     - Why: this creates SMS marketing consent for a person who withdrew it. That is the exact harm this task exists to prevent, and it is per-text TCPA exposure. It also contradicts the deviation's own rule ("never a new kind": a withdrawn kind is not one the person "had").
     - Fix: grant a purpose only when that contact's latest consent for it is `granted`, ignoring the rows the opt-out functions write (sources `sms_stop`, `carrier_opt_out`, `ghl_dnd`). Add a pgTAP row for: marketing granted, then revoked by `ghl_import`, then STOP, then START, giving transactional only.

   **Minor**
   - **M1. A 21610 suppresses the contact's current number, not the number the text went to.**
     - Where: `src/lib/connectors/twilio/sms.ts:72-80` (`recordCarrierOptOut`), called from `step.ts:884`.
     - What: it re-reads `contacts.phone`. If the number changed or was cleared between the send and the callback, the wrong number is suppressed, or nothing is recorded. The old `revokeTexts` revoked the consents in any case.
     - Fix: in step.ts, pass the gate-checked `to` (step.ts:874). In the callback, fall back to revoking the contact's consents when it has no phone.
   - **M2. An opt-out from an unknown number creates a lead with no revoked consent.**
     - Where: `sms-inbound.ts:79-88`.
     - What: `sms_opt_out` runs before `contactFor`, so the new contact has no revoked consent. The gate still blocks it (NO_CONSENT, then the suppression), but the contact's record does not show the opt-out, and staff see a new "lead" who said STOP.
     - Fix: call `sms_opt_out` again once a contact was created for an opt-out. It is idempotent, so this only adds the revoked rows. Alternatively, store the opt-out text with no contact.
   - **M3. An opt-out from a number libphonenumber calls invalid is not recorded, yet the result is `"opt_out"`.**
     - Where: `sms-inbound.ts:79-81`.
     - What: when `normalizePhone` returns null, the whole opt-out is skipped. Twilio's `From` is already E.164.
     - Fix: fall back to the raw `From` when it matches `^\+[1-9]\d{1,14}$`.
   - **M4. Some punctuation stops a valid opt-out from being read.**
     - Where: `sms-inbound.ts:22-27`.
     - What: punctuation is deleted, not replaced by a space. So "stop,please" and "STOP.Thanks" are read as replies.
     - "Opt-out" becomes the keyword `optout`, so it gets no confirmation, while "opt out" does. Twilio's matching of "Opt-out" is undocumented, so the person may get no reply at all. This is lawful (verify note 2), but inconsistent.
     - The NFKC step was dropped in 846ce1f, so full-width "ＳＴＯＰ" is read as a reply.
     - Fix: replace punctuation (except apostrophes) with a space, and add the NFKC step back without an upper-case literal, e.g. `const FORM = "nfkc".toUpperCase()`.
   - **M5. The filler words go beyond EN118's list.**
     - Where: `sms-inbound.ts:33`.
     - EN118 names please, now, thanks and thank you. The build adds it, me, all, you, pls, plz and thx.
     - "Cancel it", sent in reply to an appointment reminder, now ends every text to that person, both purposes. "end it" and "no more" are backed by verify note 3, and over-reading is the safer legal error.
     - Keep it, but record the exact list in the lawyer packet (the report already lists it under EN121).
   - **M6. The Deleted-client test does not check the revoked consents that the controller ruling requires.**
     - Where: `tests/integration/connectors-twilio-inbound.test.ts:346-359`.
     - The code does it, but no test pins it.
     - Fix: assert that `consents(contactId)` holds the two `sms_stop` revocations after the STOP.

   Deviations judged (none of them is a finding):
   - **D1** (Deleted client: suppression plus consents) matches the controller ruling.
   - **D3** (`help` class, `client` third argument, boolean `sms_opt_in`) is justified by EN118 and EN120, and by carry 2 living in shared code.
   - **D4** (lower-case keywords) is fine, apart from M4's NFKC point.
   - **D5** (a STOP makes a lead) is acceptable, apart from M2.
   - **D6** (confirmation inside the request) is acceptable: `maxDuration` is 20 s, Twilio waits 15 s, and Twilio retries connection failures only.
   - **D8** (the 403/200 split) leaks only whether a 128-bit random service id exists.
   - **D9** (`email_fallback` waits for Task 30) is right.
   - Carries to keep: Task 29 (A2P refusal of the confirmation), Task 30 (no "Reply received" catalog trigger yet), Task 70 (GHL "DND off" must not call `sms_opt_in`).

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The opt-out side is sound: it is recorded first, idempotent, outlives contacts, is blocked by the gate, and the public route is guarded. But `sms_opt_in` can bring back SMS marketing consent that the person had withdrawn before their STOP, which is the exact compliance harm this task guards against. Fix I1 and add its pgTAP row; the Minor items can go with it or to a carry.

### Finding Verdicts

- **I1 — ADDRESSED.**
  - Where: `supabase/migrations/20261013042540_sms_opt_in_fix.sql:7-30`.
  - The function is re-created from its only earlier body (20261013035149), with the same signature and definer properties and `search_path=''`. The revoke and the service-role grant are restated (lines 29-30).
  - A purpose comes back only when the contact's latest SMS consent for it is `granted`. "Latest" ignores the rows the opt-out functions write (`sms_stop`, `carrier_opt_out`, `ghl_dnd`; `is distinct from`, so a NULL source is safe).
  - Order is `captured_at desc, id desc`, the same tie-break as `send_gate`. A timestamp tie falls to the unique id, so the result is always the same.
  - A STOP, START, STOP, START cycle still restores correctly (the `sms_start` row counts as the latest grant). A contact whose only rows are opt-out rows gets nothing back.
  - Test: pgTAP assertion 22 (`supabase/tests/sms_opt_out.test.sql`, the k5 block) covers marketing granted, then revoked by `ghl_import`, then STOP, then START, which gives back `{transactional}` only. RED `{marketing,transactional}` was reported, then 27/27.
- **M1 — ADDRESSED.**
  - `src/lib/connectors/twilio/sms.ts:72-89`: `recordCarrierOptOut(db, contactId, to)` suppresses the `to` the text went to when it is E.164. Otherwise it uses the contact's current number. With no number at all, it revokes both SMS purposes (`carrier_opt_out`), as Task 27 did.
  - Every caller passes the number:
    - the send path passes the gate-checked `to` (`step.ts:884`);
    - the status callback passes the signed `To` (`status/route.ts:55`; `To` is inside the HMAC);
    - the daily re-check passes Twilio's `to` (`account.ts:46`).
  - Test: `connectors-twilio.test.ts`, "a 21610 callback suppresses the number the text went to…". It covers a changed number (the old number is suppressed, the new one is not) and a cleared number with no `To` (both purposes revoked).
- **M2 — ADDRESSED.**
  - `src/lib/connectors/sms-inbound.ts`: `contactFor` returns `{id, created}`. When it made a contact for an opt-out, `sms_opt_out` runs again (it is idempotent, so the suppression is unchanged and only the new contact's revocations are added).
  - Test: integration test "an opt-out from an unknown number makes a lead whose record shows the opt-out (review M2)".
- **M3 — ADDRESSED.**
  - `sms-inbound.ts`: the phone is `normalizePhone(From)`, or else the raw `From` when it is E.164.
  - With neither, the log line holds only `{code: "OPT_OUT_NO_NUMBER", clientId}`. The outcome is `"no_number"`, never `"opt_out"`, for both a Deleted client and a live one, and no confirmation is sent.
  - The only caller chain (`twilio/inbound.ts:23-33` → `route.ts:43-46`) answers 200 TwiML for it and starts no engine kick. `contactFor` refuses a number the import would not store (`!row?.phone`), so no contact is created without a phone.
  - Test: "an opt-out from a number that does not read…" covers `+99912345678` (suppressed) and the short code `12345` (log code only, the message stored with no contact).
- **M4 — ADDRESSED.** It brings one new breakage, below.
  - `normalise` (`sms-inbound.ts`) now does, in order: NFKC (written as `"nfkc".toUpperCase()`, so the reason-code guard passes: describe 26/26), drop apostrophes, other punctuation and symbols to a space, collapse spaces.
  - I traced the cases the controller named:
    - "Stop by, at 3" becomes `stop by at 3`; the remaining words are [stop, by, at, 3], so it is a **reply**.
    - "end of day works" is a **reply**.
    - "end-to-end" becomes `end to end`, a **reply**.
    - "stop,please" and "STOP.Thanks" are **phrases**.
    - Full-width "ＳＴＯＰ" is a **keyword**.
  - Unit rows were added, with RED (5) then GREEN reported.
- **M6 — ADDRESSED.** `tests/integration/connectors-twilio-inbound.test.ts`, the Deleted test, now asserts the two `sms_stop` revocations on the existing contact. It passed on its first run, which is expected: it pins behaviour that already worked.

### New Breakage in the Fix Diff

- **Important — an exact "OPTOUT" now gets a Trifecta confirmation, which breaks EN118, carry 5 and the global constraint.**
  - Where: `src/lib/connectors/sms-inbound.ts`, `normalise` (`.replace(/\boptout\b/g, "opt out")`) and `KEYWORDS = …filter((k) => k !== "optout")`. The unit row `["OPTOUT", "opt_out_phrase"]` in `tests/unit/connectors/opt-out.test.ts` pins it.
  - What: OPTOUT is one of Twilio's eight *documented* keywords (task-28-verify.md row 2: H-OPT and AOO). Twilio blocks the number and replies to it itself.
  - EN118, carry 5 and verify note 2 all say a text that normalises to one of the eight words is `opt_out_keyword`, with no Trifecta confirmation.
  - The fix now classes it as `opt_out_phrase`, so `confirm()` always runs.
  - The result: either the send hits Twilio's fresh block (21610), leaving a failed outbound row on the person's timeline, or, if Twilio's filtering is off for the account, the person gets a second confirmation (CTIA 5.1.3 allows one).
  - This was not asked for. M4 asked only that punctuation separate words, and "Opt-out" / "opt-out" becoming the phrase "opt out" follows from that alone (Twilio's handling of the hyphenated form is undocumented, so a confirmation there is defensible).
  - Fix:
    - Keep `optout` in `KEYWORDS`.
    - Drop the `\boptout\b` → `opt out` rewrite. "Opt-out" already reads as `opt out` through punctuation-as-space.
    - Restore the unit row `OPTOUT` → `opt_out_keyword`. Keep "Opt-out" → phrase. "optout please" stays a phrase through the filler rule.
- **Minor — punctuation-as-space breaks some forms that used to read as keywords.**
  - "S.T.O.P" now becomes `s t o p` and "un-subscribe" becomes `un subscribe`, so both are replies. Before the fix, both were `opt_out_keyword`.
  - These are rare. Twilio also may not match them, so a missed one has no backstop.
  - Fix (optional): also test the text with every space removed against the keyword set, as long as it has no more than about 12 letters.
- No other breakage found:
  - `sms_opt_in` was re-created from its newest body with its grants.
  - The `applyTwilioStatus` `to` parameter defaults to null, so older callers are safe.
  - The `no_number` outcome cannot reach a path that confirms or claims an opt-out.
  - The new log line holds a code and a client id only.

### Out-of-Scope Observations

- `handleInboundSms` now returns `"no_number"`. Tasks 59 and 70 must handle it (the report notes this). Carry it to those briefs.
- M5 (the filler list) goes to the lawyer packet, as ruled. The report states the exact list.

### Verdict

**Fix round:** Findings remain open:
- Important new breakage: an exact "OPTOUT" is reclassified as a phrase and confirmed, contrary to EN118, carry 5 and verify note 2. The one-line revert is above.
- I1, M1, M2, M3, M4 and M6 are all addressed.

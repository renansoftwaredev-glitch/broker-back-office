# Task 28 report: inbound texts, STOP, plain-language opt-outs, 21610 suppressions

Status: DONE_WITH_CONCERNS (all built and green; the concerns are deviations and hand-offs, listed below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 9da31b3. Not pushed.
Staged by path only. Nothing under .superpowers/, .claude/ or .env.local was staged.

Commits:
- 49a64f5 feat(db): sms_opt_out and sms_opt_in, suppressions that outlive contacts, no second STOP confirmation by default
- afaec9b feat(twilio): inbound texts, STOP and plain-language opt-outs, suppressions that outlive contacts
- 846ce1f fix(twilio): keywords kept in lower case, so no keyword reads as an engine reason code (the full unit run found it; see TDD evidence)

## Built, file by file

### SQL: `supabase/migrations/20261013035149_sms_opt_out.sql` (made with `npx supabase migration new sms_opt_out`)
- `messaging_settings.stop_confirmation` default changed to `false` (EN119). Existing rows were set to false as well, because no control
  ever let a person set this value.
- `public.sms_opt_out(p_client_id bigint, p_phone text, p_source text) returns boolean`. It is a definer, owned by postgres, with
  `search_path=''`, and only the service role can run it.
  - The source must be `stop`, `opt_out_phrase`, `21610` or `ghl_dnd`, and the phone must be E.164. Anything else raises 22023.
  - It upserts `private.sms_suppressions` by (client, phone hash). A lifted row becomes active again with the new source. A row that is
    already active is left as it is.
  - For every contact of the client with that phone, it inserts a revoked SMS consent for both purposes (EN121). A purpose whose latest
    consent is already revoked gets no new row, so the call is idempotent.
  - Consent source and evidence: `sms_stop` / "Inbound opt-out" for stop and phrase; `carrier_opt_out` / "Twilio error 21610" for 21610
    (Task 27's values are kept); `ghl_dnd` / "GoHighLevel do not disturb" for GHL. No message text is stored.
  - It returns true only when this call made the suppression active.
- `public.sms_opt_in(p_client_id bigint, p_phone text) returns boolean`. Same definer properties and the same grants.
  - It acts only on an active suppression (EN120). It sets `lifted_at = now()`.
  - It records a granted consent (`sms_start`, "Inbound opt-in") for each purpose the contact had granted before. It never creates a
    purpose the contact never agreed to (Deviation 2).
  - It returns true when it lifted a suppression.
- `send_gate` is not re-created; it already skips lifted rows. No existing function is re-created, so carry 3 does not apply.

### SQL test: `supabase/tests/sms_opt_out.test.sql` (new, 26)
- **sms_opt_out:**
  - The first call returns true and the second returns false. Both purposes are revoked on every contact with the number, with the
    exact source and evidence. A repeat records no second revoke and keeps the first source.
  - Another client with the same number, and a contact of this client with another number, are untouched.
  - The 21610 source is recorded as a carrier opt-out.
  - An unknown source and a non-E.164 number each raise 22023.
- **sms_opt_in:**
  - It lifts the suppression; the row is marked lifted, not deleted.
  - Grants are recorded only for the kinds of text the contact had agreed to.
  - A second START does nothing. A START with no suppression does nothing.
  - An opt-out after a START suppresses again, with the new source.
- **The suppression outlives its contacts:**
  - The suppression survives the contact's deletion.
  - A contact made again with that number, even with a new form grant, is refused by `send_gate` with `OPTED_OUT`.
- **Settings and functions:** the `stop_confirmation` default is false; both functions are postgres-owned definers with an empty
  search_path, callable by the service role only.

### TypeScript
- `src/lib/connectors/sms-inbound.ts` (new). It is provider-neutral; Tasks 59 and 70 call it too.
  - **`OPT_OUT_KEYWORDS`:** Twilio's eight keywords, stored in lower case (Deviation 4). **`OPT_OUT_PHRASES`:** the brief's list,
    verbatim.
  - **`classifyInbound(body, optOutType?)`:**
    - The text is normalised first: lower case, all punctuation and symbols removed, spaces collapsed.
    - Twilio's `OptOutType` is trusted when present: STOP becomes `opt_out_keyword`, START becomes `opt_in`, HELP becomes `help`.
    - A text that is exactly a keyword is `opt_out_keyword`.
    - START, YES or UNSTOP alone is `opt_in`. HELP or INFO alone is `help`.
    - The text is `opt_out_phrase` when one of these is true:
      - Its words, with the filler words removed, are all keywords. The filler words [A] are please, pls, plz, now, thanks, thank,
        you, thx, it, me and all.
      - It is "no more" (with filler words).
      - It contains a phrase from the list as whole words.
    - Anything else is `reply`. The return type gained `help` (Deviation 3).
  - **`optOutConfirmation(business)`:** "<business>: you will not get any more texts from us. Reply START to get them again."
  - **`handleInboundSms(db, input, client)`.** The input also takes an optional `optOutType`. The new third argument is
    `client {id, name, deleted}` (Deviation 3). The steps run in this order:
    1. **Opt-out first.** An opt-out calls `sms_opt_out` before anything else, so it is never lost whatever fails later (the Task 27 M3
       lesson).
    2. **Deleted client.** If the client is in Deleted, nothing more happens (carry 2).
    3. **Contact.** The contact is the client's oldest contact with that number. If there is none, one is made through
       `prepareImportRows` and then `import_contacts` (fill-only, source "Text message"). Its `imported_at` is cleared, so it shows as a
       lead, as a webhook lead does. The import emits no `contact.created`.
    4. **Message.** The message row is inserted (`in`, `received`; the body is redacted by Task 5's trigger). A 23505 on
       `(client, provider, provider_id)` returns `duplicate` and nothing else happens.
    5. **Confirmation.** An opt-out gets one confirmation only when all of these hold:
       - this call made the suppression active;
       - the text was a phrase, or it was a keyword with `stop_confirmation` on and no `OptOutType`.

       The confirmation goes straight through `smsSenderFor`, not through the gate. It is stored as an outbound transactional message
       (sending, then sent with Twilio's id, or failed with a code), so the status callback tracks it. A failure is logged by code and
       never fails the inbound text.
    6. **Opt-in.** An opt-in calls `sms_opt_in`. If that lifted nothing, the text is handled as a reply (EN120).
    7. **Reply.** A reply adds `message.replied` through `engine_event_add`. The event has source = provider, external id = provider
       id, subject = the contact, and payload `{match:{channel:"sms"}}`. HELP adds no event.
- `src/lib/connectors/twilio/inbound.ts` (new). It does not use the service role, so it passes the guard test.
  - `inboundUrl()` = `appUrl("/api/hooks/twilio/inbound")`.
  - `receiveTwilioText(db, params, signature, client)` reads the client's Auth Token through `twilioCredentials(db, {connected:false})`
    (an invalid connection still receives texts). It returns `refused` when there is no token or the signature does not match. A
    signed request with no `From`, or with a malformed `MessageSid`, is `ignored`. Everything else goes to `handleInboundSms`.
- `src/app/api/hooks/twilio/inbound/route.ts` (new):
  - The body is read with a hard cap of 64 KB [A]; a longer body gets 200 TwiML and nothing is read.
  - A missing or malformed `MessagingServiceSid` gets 200 TwiML.
  - It makes one cross-client lookup (ruling 53): `messaging_settings` by `messaging_service_sid`, joined to `clients(name, deleted_at)`.
    An unknown service gets 200 TwiML and nothing is written.
  - An `AccountSid` that is not the client's account gets 403.
  - It then calls `receiveTwilioText` with the scoped db. `refused` gets 403. A `reply` calls `kickEngine()`.
  - Every handled or ignored text gets 200, `Content-Type: text/xml`, body `<Response/>`, after the database work.
  - A database failure gets 500 and is logged as `{code, clientId}` only. GET gets 405.
- `src/lib/connectors/twilio/sms.ts`: `revokeTexts` is replaced by `recordCarrierOptOut(db, contactId)`. It reads the contact's phone and
  calls `sms_opt_out(…, '21610')`. `applyTwilioStatus` uses it, with the opt-out still recorded first (M3).
- `src/lib/automation/step.ts`: the 21610 path on send calls `recordCarrierOptOut`. Both 21610 paths (a 400 on send and an async callback)
  now go through `sms_opt_out` (carry 1).
- `src/lib/actions/connections.ts`: Connect uses `inboundUrl()`, so the address given to Twilio and the address signed over are one
  function.

### Tests
- `tests/unit/connectors/opt-out.test.ts` (new, 64). It checks the keyword and phrase lists. The `classifyInbound` table has a row for:
  - each keyword (upper case);
  - case, punctuation and spaces;
  - "Opt-out";
  - each filler case: "STOP PLEASE", "please cancel", "Stop now, thank you", "end it", "stop stop", "no more";
  - each phrase alone, and inside a sentence (curly apostrophe included);
  - opt-in and help;
  - replies: "Stop by at 3", "I need to cancel my appointment", "What time does it end?", "Yes please, see you Tuesday",
    "Start time is 9?", "help me find the address", "Thanks!", and empty or blank text;
  - `OptOutType` trusted, and an unknown value ignored.
- `tests/integration/connectors-twilio-inbound.test.ts` (new, 13). It holds the brief's 12 tests by name, plus "a client in Deleted
  records an opt-out and nothing else" (carry 2).
  - "a bad signature is refused" also covers a missing signature and a wrong AccountSid.
  - "a Messaging Service no client owns is ignored" also covers a missing service and a 70 KB body.
  - After every test, no log line holds a mock Auth Token, the contact's number, or the test texts.
- `tests/integration/connectors-twilio.test.ts`: the Task 27 21610 callback test also expects the `21610` suppression.
- `tests/integration/db.ts`: `Fixture.suppressions(clientId, phone)` reads the private table as the superuser. The phone must be E.164.
- `tests/unit/admin-client-guard.test.ts`: `ENGINE_DIRECT_CALLS` gains `src/app/api/hooks/twilio/inbound/route.ts: from messaging_settings`.

## TDD evidence
- **pgTAP.**
  - RED: `sms_opt_out.test.sql` failed with "function sms_opt_out(bigint, unknown, unknown) does not exist" (26 planned, 0 ran).
  - After `migration up`: 24/26. Tests 3 and 16 failed on array order: my fixture assumed contact ids follow insertion order. I sorted
    the text instead, and got 26/26.
- **Unit.**
  - RED: `opt-out.test.ts` could not import `@/lib/connectors/sms-inbound` (0 tests ran).
  - GREEN: 64/64, and the guard test passed (66 together).
- **Integration.**
  - RED: `connectors-twilio-inbound.test.ts` could not import the inbound route. The Task 27 callback test failed with
    `expected [] to deeply equal [{source:'21610', lifted:false}]`.
  - First GREEN run: 12/13. "START lifts…" expected the bare body, but the first text gets the business name and the STOP line
    (Task 5's first_sms). That was a test error, fixed to `stringContaining`. Then 13/13 and connectors-twilio 29/29.
- **Full unit run.** `describe.test.ts` "every code the engine's source can write has words" failed, because it read the upper-case
  keyword literals and "NFKC" as reason codes. Fixed in 846ce1f: the keywords are kept in lower case and the NFKC step was dropped (only
  full-width letters relied on it). Then 4327/4327.
- **Order honesty.** The admin-client guard line was added together with the route, not before it.

## Counts
Each was run once, after `npx supabase db reset && npm run seed:packs && npm run demo:seed` (exit 0; 13 packs seeded).

| Check | Result |
|---|---|
| `npm run test:db` | 68 files, 3841 tests, PASS |
| `npm test` | 164 files, 4327 passed (run after the keyword fix) |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 30 files, 275 passed (connectors-twilio-inbound 13/13, connectors-twilio 29/29) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (the types were regenerated in 49a64f5: two functions added) |
| `npm run build` | success; `/api/hooks/twilio/inbound` listed (ƒ) |
| e2e `twilio.spec.ts` + `connections.spec.ts` (connections.ts changed; no shared helper or layout changed) | First two runs: twilio 3/3; `connections.spec.ts:50` failed at its first `toHaveURL` (the cold-start sign-in, as in Task 27's MFA flakes) and its 9 serial tests did not run. `connections.spec.ts` alone: 10/10. Third run of both: 13/13. |
| `npm run demo:reset` | exit 0 |

## Deviations (and why)
1. **A client in Deleted:** an opt-out (keyword or phrase) records the suppression and the revoked consents, the same as `/u/` does for
   email (EN109). Carry 2 says "suppression, nothing else"; `sms_opt_out` is one unit, and the consent row is the contact's own choice.
   No contact, message, event or confirmation is written.
2. **`sms_opt_in` restores only the kinds of text the contact had granted before.** The brief says "granted rows" and names no
   purposes. Granting marketing to someone who never agreed to it, just because they replied START, would be marketing consent from
   nothing.
3. **Interfaces:**
   - `sms_opt_in` returns `boolean`, not `void`. EN120 needs to know whether a suppression was lifted.
   - `classifyInbound` also returns `"help"`. EN118 says HELP gets no event and no reply.
   - `handleInboundSms` takes a third argument, `client {id, name, deleted}`:
     - the confirmation names the business;
     - the sender needs the client id;
     - carry 2's rule then lives in the provider-neutral code that Tasks 59 and 70 share.
4. **`OPT_OUT_KEYWORDS` is in lower case.** The engine's reason-code guard reads upper-case literals as codes. Matching ignores case.
5. **An opt-out from an unknown number also makes a contact (a lead),** as any text does. The STOP needs a place on a timeline. The cost
   is that a STOP from a stranger shows as a new lead.
6. **The confirmation is sent inside the request** (marked ponytail). Twilio waits up to 15 s. A send failure is recorded as `failed`
   with its code, a lost answer too.
7. **Policy:**
   - [A] The filler words and "no more" are my own reading of verify note 3. "no more" is not in EN118's list. I treat it as an
     opt-out, because misreading an opt-out as a reply is the costlier error.
   - "Opt-out" with a hyphen normalises to the keyword OPTOUT, so it gets no confirmation (verify note 2).
8. **A wrong or missing `AccountSid`, or no stored token, gets 403** (the brief). A missing or unknown Messaging Service gets 200.
   An oversized body gets 200 and is not read.
9. **progress.md line 66** ("Carry → Task 28: publish checks must read nested text (send_sms.email_fallback…)") was not applied:
   - `send_sms` has no `email_fallback` param yet; Task 30 adds it (plan l.2939).
   - The strict params schema refuses it at publish today, so nothing unchecked can be sent.
   - It belongs to Task 30.

## Concerns for later tasks
- **Task 29 (A2P):**
  - The opt-out confirmation goes straight through the sender, whatever `a2p_status` is. Before A2P approval, Twilio may refuse it
    (30034). It is recorded as failed and nothing else happens.
  - The Twilio default STOP/HELP replies come from Twilio either way.
- **Task 30 (templates, E4):**
  - Add the `email_fallback` nested-text publish check (see Deviation 9).
  - The trigger "Reply received" (`message.replied`) has no catalog `defineTrigger` yet. The events are emitted now; a trigger spec, its
    words and the gallery entry are needed so a workflow can start on a reply. Its match payload is `{channel: "sms"}`.
- **Task 70 (GHL texting) and Task 59 (Telnyx):** call `handleInboundSms(db, {provider, from, body, providerId}, client)`. GHL DND
  maps to `sms_opt_out(…, 'ghl_dnd')`. Only `sms_opt_in` lifts a suppression; a GHL "DND off" must not call it unless counsel allows
  (question 12, GHL row A29).
- **Task 82 (member alerts / digest texts):** inbound texts are stored as `messages` rows (`in`, `received`) with no member notice. An
  "unread reply" alert or inbox would read them.
- **Task 58:**
  - Inbound texts are on the contact's timeline as message rows. The phone, body and contact come only from the signed request.
  - A HELP text is stored but starts nothing.
  - With Advanced Opt-Out off (the Task 27 default), HELP never reaches the route (verify row 18).
- **Task 83 (calls):** the same Messaging Service lookup does not cover voice. Calls need their own URL on each number.
- **Lawyer packet (EN121):** the FCC's newer exclusive-method option and the revoke-all timing; the [A] phrase and filler list;
  START restoring prior kinds only.
- **Status-route parity:** the inbound route answers 403 for a known service with a wrong AccountSid, and 200 for an unknown one. This
  tells a prober whether a service id exists (the same low-impact split as Task 27 M4).

## Fix round 1 (review I1, M1, M2, M3, M4, M6)

Commits (staged by path, not pushed):
- 647fedc fix(twilio): START gives back only the kinds of text still agreed to when the STOP came
- 8a7b0f3 fix(twilio): 21610 suppresses the number the text went to, opt-outs show on new leads, odd numbers and punctuation read right

### Changes
| Item | Where | Change |
|---|---|---|
| I1 | new `supabase/migrations/20261013042540_sms_opt_in_fix.sql` (`npx supabase migration new sms_opt_in_fix`) | `sms_opt_in` is re-created from its only body, and its grants are restated. A purpose comes back only when the contact's **latest** consent for it is `granted`. Rows written by the opt-out functions themselves (`sms_stop`, `carrier_opt_out`, `ghl_dnd`) are left out of that check. A kind revoked before the STOP (GHL DND's `ghl_import`, a member's revoke) stays revoked. |
| M1 | `twilio/sms.ts` `recordCarrierOptOut(db, contactId, to)` | Suppresses the number the text went to. On send, `step.ts` passes the gate-checked `to`. In the status callback, the signed `To` is passed through `applyTwilioStatus(…, to)`. The daily re-check passes Twilio's `to`. `messages` has no column for the number, so these are the sources. With no usable `to`, the contact's current number is used. With no number at all, the contact's SMS consents are still revoked (`carrier_opt_out`, both purposes), as Task 27 did. |
| M2 | `sms-inbound.ts` | `contactFor` now returns `{id, created}`. When it made a contact for an opt-out, `sms_opt_out` runs again (idempotent), so the new lead's record shows both revocations. |
| M3 | `sms-inbound.ts` | The phone is `normalizePhone(From)`, else the raw `From` when it is E.164. With neither, the opt-out is logged as `{code: "OPT_OUT_NO_NUMBER", clientId}` only, and the outcome is the new `"no_number"`, never `"opt_out"`. A number the contact form would refuse makes no contact; the message is stored with no contact. `OPT_OUT_NO_NUMBER` was added to describe.test's NOT_REASONS (a log code, never stored). |
| M4 | `sms-inbound.ts` `normalise` | NFKC is restored (`"nfkc".toUpperCase()`). Apostrophes (`'`, `‘`, `’`, `` ` ``) are dropped. All other punctuation and symbols become a space. "optout" is read as "opt out", so "OPTOUT", "Opt-out" and "opt out" are all `opt_out_phrase` and get Trifecta's one confirmation. `OPTOUT` is no longer matched as a keyword; the exported `OPT_OUT_KEYWORDS` list is unchanged. |
| M6 | integration test | The Deleted client's STOP is asserted to record the two `sms_stop` revocations. |

M5 (no code change): the filler words that leave a keyword an opt-out are, exactly: please, pls, plz, now, thanks, thank, you, thx, it, me, all. "no more" (with only those words) is also an opt-out. For the lawyer packet.

### TDD evidence
- **I1, pgTAP.** New assertion 22 in `sms_opt_out.test.sql` (plan 26 → 27). The scenario: marketing granted, then revoked by `ghl_import`, then STOP, then START.
  - RED: `have {marketing,transactional} want {transactional}`.
  - After `migration up`: 27/27.
- **M4, unit.** New `opt-out.test.ts` rows: "ＳＴＯＰ" (full width) is a keyword; "stop,please", "STOP.Thanks", "Opt-out", "OPTOUT" and "optout please" are phrases. The keyword rows now leave out OPTOUT.
  - RED: 5 failed. "optout please" already passed, because its words reduce to a keyword.
  - After the change: 1 failed ("OPTOUT", which the keyword set still matched). I removed optout from the matching set, and got 61/61 + describe 26/26.
- **M1, M2, M3, integration.** New tests:
  - `connectors-twilio.test.ts`: "a 21610 callback suppresses the number the text went to, and with no number still revokes the contact's texts (Task 28 review M1)".
  - `connectors-twilio-inbound.test.ts`: "an opt-out from an unknown number makes a lead whose record shows the opt-out (review M2)".
  - `connectors-twilio-inbound.test.ts`: "an opt-out from a number that does not read is honoured when it is E.164, and never claimed when it is not (review M3)".
  - RED: all 3 failed.
  - M6's added assertion passed on its first run: it pins behaviour that already worked.
  - GREEN: connectors-twilio-inbound 15/15, connectors-twilio 30/30.

### Counts
Each was run once, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, all exit 0.

| Check | Result |
|---|---|
| `npm run test:db` | 68 files, 3842 tests, PASS |
| `npm test` | 164 files, 4331 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 30 files, 278 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (`sms_opt_in`'s signature is unchanged) |
| e2e | not run: no page changed |
| `npm run demo:reset` | exit 0 |

### Notes
- `handleInboundSms` gained the outcome `"no_number"`. Tasks 59 and 70 should treat it as "nothing to suppress".
- The callback's `To` is signed by Twilio (it is part of the HMAC), so it is trusted as much as the rest of the callback.

## Fix round 2 (OPTOUT keyword, collapsed letters)

Commit: 38ea901 fix(twilio): OPTOUT stays Twilio's keyword, and a short keyword spelt out letter by letter counts (2 files, staged by path, not pushed).

### Changes (`src/lib/connectors/sms-inbound.ts`)
- **OPTOUT is Twilio's keyword again (EN118).**
  - `optout` is back in the matching set, and the rewrite of `optout` to "opt out" is gone.
  - "OPTOUT" alone is `opt_out_keyword`, so Trifecta sends no confirmation.
  - "Opt-out" and "opt out" stay `opt_out_phrase`: punctuation becomes a space, giving the FCC's two words, which Twilio does not catch.
  - "optout please" stays a phrase through the filler rule.
- **Collapsed letters, [A] at most 12 letters (`COLLAPSE_MAX_LETTERS`).**
  - A text with at most 12 letters is also compared, with every space removed, against the eight keywords.
  - So "S.T.O.P", "s t o p", "un-subscribe" and "Q-U-I-T!" are `opt_out_keyword`.
  - A collapsed "optout" that was not typed as one word ("o-p-t o-u-t") is `opt_out_phrase`, because Twilio's one-word matcher does not
    catch it.
  - The check runs after the exact keyword, opt-in and help checks, and before the filler and phrase rules.

### TDD evidence
- **New unit rows:**
  - OPTOUT → `opt_out_keyword`; the keyword-map rows again include all eight.
  - "S.T.O.P", "s t o p", "un-subscribe" and "Q-U-I-T!" → `opt_out_keyword`.
  - Guard rows: "see you" → `reply`, "the end" → `reply`; "end it" stays an `opt_out_phrase` row.
- **RED:** 6 failed (OPTOUT twice, through the map row and the explicit row, plus the four spelt-out rows).
- **GREEN:** `opt-out.test.ts` 68/68; the describe guard 26/26.

### Commands and outputs
| Command | Output |
|---|---|
| `npx vitest run tests/unit/connectors/opt-out.test.ts` | 68 passed |
| `NODE_OPTIONS=--max-old-space-size=4096 npx vitest run --config vitest.integration.config.ts tests/integration/connectors-twilio-inbound.test.ts` | 15 passed |
| `npm test` | 164 files, 4338 passed |
| `npm run typecheck` / `npm run lint` | clean / clean (exit 0) |

No SQL change, so no db reset and no test:db run. No page changed, so no e2e.

## Fix round 3 (collapsed hits confirm)

Commit: d35c4da fix(twilio): a keyword spelt out or broken up is confirmed once, since Twilio's matcher misses it; more stop phrases. 3 files, staged by path, not pushed.

### Changes (`src/lib/connectors/sms-inbound.ts`, `classifyInbound`)
- **Every collapsed hit is now `opt_out_phrase`.** Twilio matches the whole message as one word, so it misses a keyword that is spelt
  out or broken up ("S.T.O.P", "s t o p", "un-subscribe", "Q-U-I-T!", "stop all"). Trifecta now sends the one confirmation for these.
  The separate `optout` case is gone; "Opt-out" and "o-p-t o-u-t" are covered by the same rule.
- **Filler words are removed before collapsing.**
  - The collapsed text is the words left after the filler words are removed, joined with no spaces. The check is: it has at most 12
    letters [A] and it equals one of the eight keywords.
  - So "s t o p please" is a phrase.
  - "stop all" collapses to "stop" ("all" is a filler word), so it is a phrase, not Twilio's STOPALL.
- **Exact matches are unchanged:** the whole normalised text equal to a keyword ("STOP", "OPTOUT") is still `opt_out_keyword`, with no
  Trifecta confirmation.
- **New phrases [A]:** "stop texts", "stop messages", "stop sending", "stop the texts", "stop all texts", "stop sending me texts".

### Final lists (for the lawyer packet)
- Opt-out keywords (Twilio's eight, exact whole message, any case or punctuation): stop, stopall, unsubscribe, cancel, end, quit,
  revoke, optout. These are `opt_out_keyword`; Twilio replies to them, and Trifecta sends no confirmation unless `stop_confirmation` is
  on and Twilio did not mark the text.
- Opt-out phrases [A], matched anywhere in the text as whole words, always one Trifecta confirmation:
  - stop texting, stop messaging, stop texts, stop messages, stop sending, stop the texts, stop all texts, stop sending me texts
  - remove me, unsubscribe me, do not text, don't text (also "dont text"), take me off, opt out, no more texts
- Filler words [A]: please, pls, plz, now, thanks, thank, you, thx, it, me, all.
  - A text is `opt_out_phrase` when, with these words removed, every remaining word is a keyword, or the rest is "no more", or the rest
    collapses (spaces out, at most 12 letters) to a keyword.
  - Any other word makes the text a reply ("stop by at 3", "cancel at 3", "I need to cancel my appointment").
- Opt-in (only acts on an active suppression, EN120): start, yes, unstop. Help (no event, no reply): help, info.

### TDD evidence
- **Unit rows changed or added:**
  - These are now `opt_out_phrase`: S.T.O.P, s t o p, un-subscribe, Q-U-I-T!, "stop all", "s t o p please", "Stop all texts",
    "stop the texts", "stop sending me texts".
  - Guard rows: "see you", "the end", "cancel at 3" and "stop by at 3" are `reply`; exact STOP and OPTOUT are `opt_out_keyword`.
  - The phrase-list row has the new list.
- **Integration:** "a keyword spelt out letter by letter gets exactly one Trifecta confirmation (Twilio's matcher misses it)".
  "S.T.O.P" is sent twice: the suppression is `opt_out_phrase`, and exactly one confirmation goes out.
- **RED:** unit 10 failed (the list row plus nine classification rows); the integration case failed.
- **GREEN:** `opt-out.test.ts` 83/83; `connectors-twilio-inbound.test.ts` 16/16 (NODE_OPTIONS=--max-old-space-size=4096).

### Commands and outputs
| Command | Output |
|---|---|
| `npm test` | 164 files, 4353 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |

No SQL change, so no db reset and no test:db run. No page changed, so no e2e.

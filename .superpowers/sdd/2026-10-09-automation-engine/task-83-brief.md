### Task 83: Calls on the client's Twilio numbers: forwarding, voicemail, missed calls and text-back

Added 2026-10-10 (PR11; EN28 14). Runs after the E4 gate (Task 30); the E5 gate (Task 33) covers it. GHL includes inbound calls with per-number forwarding, a ring time that falls through to voicemail, a voicemail greeting, and missed-call text-back (a checkbox and a message; every missed call; do-not-disturb respected; GHL advises a 20-minute wait against repeats), with minutes billed as usage (research §4; https://help.gohighlevel.com/support/solutions/articles/48001229976-phone-number-settings-explained ; https://help.gohighlevel.com/support/solutions/articles/48001239140-where-and-how-to-configure-the-missed-call-text-back-feature). Here the numbers are the client's own (Task 27) and Twilio bills the minutes to the client (FR66). Call recording is not built: it waits for counsel on consent notices (EN28 14; lawyer question 9). Voicemail is the caller choosing to leave a message after a greeting that says so; the audio stays in the client's Twilio account and Trifecta keeps its id only. Calling out from the app is not in this task (the inbox, #3).

**Renan first:** an answer to lawyer question 1 (may a business text someone who called and was not answered, and on what consent?). Until then gate 1 (`TEXT_BACK_BLOCKED`, Task 5) and the publish check `CALL_TRIGGER_SMS` (Task 2) block every text after a call. **Without an answer**, this task ships everything but the text: the missed-call template makes an app alert and a call-back task, and the report says the text waits. **With "allow"**, Step 4 adds the text.

**Verify first:** https://www.twilio.com/docs/voice/twiml/dial (several `<Number>`s ringing at once, `timeout`, `action` with `DialCallStatus`, and whether a forwarded call may show the caller's number); https://www.twilio.com/docs/voice/twiml/record (`maxLength`, `playBeep`, `action`); https://www.twilio.com/docs/voice/twiml/say; https://www.twilio.com/docs/voice/api/call-resource (status callback values); https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource (`VoiceUrl`, `VoiceMethod` and `StatusCallback` on a number); https://www.twilio.com/docs/voice/api/recording (the `.mp3` media address and that it needs the account's credentials); voice webhooks are signed like messaging ones (Task 27).

**Used by:** calls on the contact's timeline ("Missed call, voicemail 0:42", "Call, 3 min, answered"); trigger "Missed call" (`call.missed`); the template `missed_call_text_back`; the call settings of each number on the Twilio card.

**Files:**
- Create: `supabase/migrations/<stamp>_calls.sql`, `supabase/tests/calls.test.sql`, `src/lib/connectors/twilio/voice.ts`, `src/app/api/hooks/twilio/voice/[step]/route.ts`, `"src/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts"`, `src/components/phone-number-settings.tsx`, `tests/unit/connectors/twilio-voice.test.ts`, `tests/integration/connectors-twilio-voice.test.ts`, `tests/e2e/calls.spec.ts`
- Modify: `src/lib/connectors/twilio/numbers.ts` (`setNumberVoice`), `src/lib/actions/connections.ts` (`saveNumberCalls`), `src/components/twilio-card.tsx`, `src/lib/automation/{catalog,describe}.ts`, `src/components/contact-sections.tsx` (call entries on the timeline), `packs/shared/workflows.json` (`missed_call_text_back`), `tests/unit/packs/content.test.ts`, `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`; with Renan's "allow" only: `supabase/migrations/<stamp>_text_back.sql`, `supabase/tests/text_back.test.sql`, `src/lib/automation/publish-check.ts`, `tests/unit/automation/publish-check.test.ts`

**Interfaces:**
- Produces (SQL, migration `calls`):
  - `public.calls`: client conventions; `contact_id` (FK set null), `phone_number_id bigint` (FK to `phone_numbers`, set null), `provider text not null`, `provider_call_id text not null`, `direction text not null check (direction in ('in','out'))`, `started_at timestamptz`, `duration_seconds int`, `answered boolean`, `source text`, `keyword text`, `landing_page text check (landing_page is null or char_length(landing_page) <= 2000)`, `outcome text`, `voicemail_ref text` (the `RE…` id), `voicemail_seconds int`; `unique (client_id, provider, provider_call_id)`; indexes for its foreign keys (EF28); members select; written only by `call_record`. `source`, `keyword`, `landing_page` and `outcome` are Task 51's (CallRail) and Task 57's (Retell), which write their calls here too. Guards: verbs `'SELECT'`, the read-only grant branch (EF11), rows for A, B, C in `access.test.sql`.
  - `phone_numbers` gains `voice_on boolean not null default false`, `forward_to text[] not null default '{}' check (array_to_string(forward_to, ',') ~ '^(\+[1-9][0-9]{1,14}(,\+[1-9][0-9]{1,14}){0,2})?$')` (up to 3 numbers ringing at once [A]; GHL rings up to 6 users), `ring_seconds int not null default 20 check (ring_seconds between 10 and 60)` (GHL's brief ring [A]), `voicemail_greeting text check (voicemail_greeting is null or char_length(voicemail_greeting) between 1 and 300)`.
  - `public.call_record(p_client_id bigint, p_call jsonb) returns bigint` (service role; definer, since it writes `private.automation_events`, EF12): upserts the row by `(provider, provider_call_id)` with the fields given; writes one timeline activity `call` (`{"call_id": id}`) on the first write; the first time a call with a contact becomes `answered = false`, emits `call.missed` once (external id `call:<provider_call_id>`, subject the contact, `payload.match {"provider": <provider>}`); a call with no contact emits nothing.
  - Cron `calls-trim` at `'53 3 * * *'`: deletes calls older than 13 months (Decision 5's window), except a status-only client's, kept 5 years like its texts (EN2).
- Produces (TS, `src/lib/connectors/twilio/voice.ts`): `voiceAnswer(n: Tables<"phone_numbers">, business: string, afterUrl: string, recordedUrl: string): string` (TwiML: with forward numbers, `<Dial timeout="<ring_seconds>" action="<afterUrl>">` with one `<Number>` each, all ringing at once; with none, the voicemail TwiML at once); `voicemailTwiml(greeting: string, recordedUrl: string): string` (`<Say>` the greeting, by default "You've reached <business>. We can't answer right now. Please leave a message after the tone.", then `<Record maxLength="120" playBeep="true" action="<recordedUrl>">` [A]); every value XML-escaped. `setNumberVoice(db, number, on: boolean)` sets or clears the number's `VoiceUrl` (`appUrl("/api/hooks/twilio/voice/in")`) and `StatusCallback` (`appUrl("/api/hooks/twilio/voice/status")`) in the client's account (EF14).
- Route `POST /api/hooks/twilio/voice/[step]` (`step` in `in`, `after`, `recorded`, `status`; no-store; raw body): finds the client by the called number (`To`, a `phone_numbers` row with `voice_on`; else 403) and checks that `AccountSid` is that client's account (else 403, nothing written); verifies `X-Twilio-Signature` with that client's token; then:
  - `in`: finds the caller's contact by phone, or creates one through `prepareImportRows` (EF19; source "Phone call"; it stays a lead); `call_record` (direction `in`); answers `voiceAnswer`. A withheld caller (`From` not E.164) gets the same answer, a call row with no contact, and starts nothing.
  - `after`: `DialCallStatus = completed` → `answered true`; otherwise `answered false` (which emits `call.missed`) and the voicemail TwiML.
  - `recorded`: stores `voicemail_ref` and `voicemail_seconds`; answers `<Hangup/>`.
  - `status`: stores the final duration; a call that ended without reaching `after` (no forward number, and the caller hung up during the greeting) is `answered false`.
- Voicemail route `GET /clients/[clientId]/calls/[callId]/voicemail` (behind the proxy; the call row read with the member's RLS client, else 404): fetches the recording's `.mp3` from the client's Twilio account with its token and streams it with `Cache-Control: no-store`; nothing is stored in Trifecta.
- `saveNumberCalls(input: { client_id: number; phone_number_id: number; voice_on: boolean; forward_to: string[]; ring_seconds: number; voicemail_greeting: string | null })` (`requireClientAdmin` first; zod checks each forward number is E.164; the service role for the row and the Twilio call): `setNumberVoice`, then the row; audit `messaging.number_calls_set` (ids only). Before the first switch-on the screen says: "Calls to this number will come to Trifecta. Whatever answered them before stops."
- Trigger `call.missed` "Missed call" (connector `twilio`, subjects `["contact"]`, `call: true`, so gate 1 and `CALL_TRIGGER_SMS` apply to it).
- Template `missed_call_text_back` "Answer a missed call" (shared, installed Off): trigger `call.missed`; reentry "after the last run ends"; nodes: `internal_notice` (`to: "assigned"`, channels `["in_app"]`, "Missed call from {{contact.first_name}}") → task "Call back {{contact.first_name}}" → wait 20 minutes (one answer per caller per 20 minutes, GHL's advice). With Renan's "allow" (Step 4), a `send_sms` step comes first: transactional, "Sorry we missed your call at {{business.name}}. How can we help?" (the content gate adds the opt-out line), and a block falls through to the alert and the task.
- Card: each number gains "Take calls here", "Forward to" (up to 3 numbers), "Ring for" (seconds) and "Voicemail greeting"; the lines "Calls and voicemail are billed by Twilio to your Twilio account." and "Call recording is not offered yet." Staff see the settings in words.
- **Usability acceptance:** an owner turns calls on for a number, adds a forward number and keeps the default greeting in one form with one "Save"; a member plays a voicemail from the contact's timeline with one click; the card says who bills the minutes.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/calls.test.sql (guard block; client A with a phone_numbers row; S staff assigned to A; pg_temp.rec(sid, answered) calls call_record as service_role for contact k)
select is(pg_temp.rec('CA1', null), pg_temp.rec('CA1', null), 'the same call twice is stored once');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 0::bigint, 'a call in progress emits nothing');
select lives_ok($$select pg_temp.rec('CA1', false)$$, 'the call ends unanswered');
select lives_ok($$select pg_temp.rec('CA1', false)$$, 'the same end again');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'an unanswered call emits call.missed once');
select lives_ok($$select pg_temp.rec('CA2', true)$$, 'an answered call');
select is((select count(*) from private.automation_events where kind = 'call.missed'), 1::bigint, 'an answered call emits nothing');
select is((select count(*) from calls), 2::bigint, 'staff read their client''s calls');   -- S, aal2
select throws_ok($$update phone_numbers set forward_to = '{+13125550100}'$$, '42501', null, 'members cannot change call settings');   -- S
select throws_ok($$update phone_numbers set forward_to = '{+13125550100,+13125550101,+13125550102,+13125550103}'$$, '23514', null, 'a fourth forward number is refused');   -- superuser
select is((select count(*) from cron.job where jobname = 'calls-trim'), 1::bigint, 'old calls are trimmed daily');
```

```ts
// tests/unit/connectors/twilio-voice.test.ts
test("voiceAnswer rings every forward number at once for ring_seconds", ...)
test("no forward number goes straight to the greeting and the recording", ...)
test("a greeting with < and & is escaped", ...)
// tests/integration/connectors-twilio-voice.test.ts (mock Twilio)
test("an answered forwarded call is on the timeline and starts nothing", ...)
test("an unanswered call plays the greeting, keeps the voicemail id and emits call.missed once", ...)
test("a missed call from an unknown number creates a contact through prepareImportRows", ...)
test("a withheld caller is logged and starts nothing", ...)
test("a voice webhook signed with another client's token is refused", ...)
test("a call to a number Trifecta does not manage is refused", ...)
test("switching calls on sets the number's voice address in the client's account, and off clears it", ...)
test("the missed-call template makes one app alert and one call-back task, sends no text, and a second missed call within 20 minutes starts nothing", ...)
// tests/e2e/calls.spec.ts (Twilio mock)
test("an owner turns calls on for a number with a forward number and the default greeting", ...)
test("a member plays a voicemail from the contact's timeline", ...)
test("the voicemail address answers 404 to a member of another agency", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/connectors/twilio-voice.test.ts tests/unit/packs`, `npm run test:int -- tests/integration/connectors-twilio-voice.test.ts`, `npx playwright test tests/e2e/calls.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards for `calls`; re-seed.
- [ ] **Step 4 (only with Renan's "allow" on lawyer question 1):** migration `text_back`: re-create `private.send_gate` from its newest body (EF17) and change gate 1 only: it lets through a `transactional` text in a workflow whose `trigger_kinds` are all `call.missed`; gate 2a and every other gate stay exactly as they are. `call_record` (re-created from its body here) inserts, for the caller of an unanswered call, the `granted` transactional SMS consent the ruling names, unless the caller's latest SMS consent is `revoked`. `CALL_TRIGGER_SMS` exempts the same case. The template gains its `send_sms` step. Tests: pgTAP `text_back.test.sql`: `a transactional text after call.missed passes gate 1`, `a marketing text after call.missed is still blocked`, `a text after call.ended is still blocked`, `a funding client's text after call.missed is still blocked by gate 2a (SMS_PROVIDER_NOT_ALLOWED)`, `a caller who texted STOP gets no consent row and no text`; unit `CALL_TRIGGER_SMS allows a transactional text after call.missed only`; integration `a missed call gets one text back, and a second missed call within 20 minutes gets none`. Without "allow", skip this step and say so in the report.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** the task's files, then `git commit -m "feat(twilio): calls on the client's numbers: forwarding, voicemail, missed calls and the missed-call template"`.

---


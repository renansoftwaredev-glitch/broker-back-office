# Task 83 report: calls on the client's own Twilio numbers (forwarding, voicemail, missed calls; no text-back)

Status: DONE_WITH_CONCERNS. Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE
199a02e. Not pushed. Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged.

Commits (mine; the controller's chore(sdd)/docs(plan) commits landed in between):
- 438e6c0 feat(db): calls on the client's numbers, call_record with call.missed once, number call settings, daily trim, and texts blocked in runs a call started (EN32b)
- a0c4edc feat(twilio): calls on the client's numbers: signed voice route, forwarding and voicemail, call.missed, number call settings, voicemail playback and the missed-call template
- fd0c4b6 feat(twilio): each number's call settings on the Twilio card, and calls with a playable voicemail on the contact's timeline
- 0db7bc8 test(twilio): calls e2e: an owner turns calls on in one form, staff read it in words, a member plays a voicemail, another agency gets 404
- a413daf fix(twilio): a switch-on the database cannot save puts the number's earlier call setup back, and the card says when Twilio changed a number's calls (EN143)
- 2cb071a test(packs): applying a pack installs the missed-call template too, switched off
- 7e0162b test(workflows): the gallery lists nine templates with the missed-call template

## Lawyer question 1: parked, so NO text after a call

Step 4 was not built. Gate 1 (`TEXT_BACK_BLOCKED`) and the publish check `CALL_TRIGGER_SMS` are unchanged for texting; `call.missed` is a
call trigger (`call: true`), so both apply to it. The `missed_call_text_back` template ("Answer a missed call") makes an alert in the app and
a call-back task only. **The missed-call text waits for counsel** (Step 4 of the brief: migration `text_back`, the consent row, the
CALL_TRIGGER_SMS exemption, the `send_sms` step).

## Built, file by file

### SQL: `supabase/migrations/20261013131014_calls.sql` (`npx supabase migration new calls`)
- `public.calls` as the brief: client conventions, composite FKs `(client_id, contact_id)` and `(client_id, phone_number_id)` both
  `on delete set null (<column>)`, `unique (client_id, provider, provider_call_id)`, FK indexes, set_updated_at. Checks: provider
  `^[a-z][a-z0-9_]{0,31}$`, call id 1-100, direction in/out, durations >= 0, source/keyword/outcome <= 200, landing_page <= 2000,
  voicemail_ref 1-100. RLS: members select through `accessible_client_ids()`; grants: authenticated select, service_role full (the grant
  matrix's read-only branch).
- `phone_numbers` + `voice_on`, `forward_to` (the brief's check verbatim, plus no null element and one dimension), `ring_seconds` (10-60,
  default 20), `voicemail_greeting` (1-300).
- `private.number_voice_before (phone_number_id pk -> phone_numbers on delete cascade, before jsonb object)`: what answered the number before
  Trifecta (EN143). Private, no API role: a voice address can hold a credential (EN59's rule for outbound URLs).
- `public.call_record(p_client_id, p_call jsonb) returns bigint` (definer, service_role only): keys missing or JSON null are "not given";
  inserts only when `direction` is given (Postgres checks NOT NULL before ON CONFLICT), then locks the row and updates the given fields;
  `answered` once true stays true (EN144: callbacks in any order); first write with a contact adds one activity `call` `{"call_id": id}`;
  the first time a call with a contact goes from unknown to `answered = false`, `engine_event_add('call.missed', provider, 'call:<id>',
  'contact', …, {"match": {"provider": …}, "vars": {"caller": first name, else phone}})`; Deleted client → null, nothing written (EN100);
  22023 without provider/id, or a new call without direction.
- `public.number_calls_set(p_client_id, p_phone_number_id, p_voice_on, p_forward_to, p_ring_seconds, p_greeting, p_before, p_actor)`
  (definer, service_role only): updates the row (P0002 when not this client's), keeps `p_before` on switch-on only if none is kept yet,
  deletes it on switch-off, audits `messaging.number_calls_set` (object phone_number, ids only, actor the member).
- `public.number_voice_before(p_client_id, p_phone_number_id) returns jsonb` (definer, stable, service_role only).
- `private.calls_trim()` + cron `calls-trim` `'53 3 * * *'`: 13 months, a status-only client's 5 years (same rule as messages).
- **EN32b** (progress line 361, Task 83 owns it): `enrollments.from_call boolean not null default false`; `private.enrollment_from_call()`
  (definer, no API role) as a BEFORE INSERT trigger when `caused_by_event_id` is set: true when the causing event was made by a run whose
  workflow has a `call.%` trigger kind or that itself carries the call (so "Add to another workflow" chains inherit it; set at insert,
  while the event still exists — events go 7 days after matching).
- `private.send_gate` re-created from its NEWEST body (20261013100629_resend.sql) with two changes, revoke restated: gate 1 also blocks a
  text when a live run (active/paused/failed) of that workflow for that contact has `from_call`; `p_channel` accepts `'voice'` (Task 28b's
  carry) and check 4b reads `p_channel = 'email'` instead of "not a text", so a voice check meets holds, Do not disturb on calls, consents
  and closed days only. Nothing calls the gate with voice yet (no outbound calls in this task).

### SQL tests
- `supabase/tests/calls.test.sql` (new, 48): the brief's 11 by name, plus: event payload (source, external id, subject, match, caller),
  one timeline line, answered stays answered, no-contact call emits nothing and adds no line, later callback keeps other fields, caller
  named by number, 22023, another client's number 23503, Deleted client null and nothing written, staff/aal1/another agency reads,
  members cannot insert calls or call call_record, forward_to E.164/null/4th refused, ring 61 and greeting 301 refused, defaults,
  number_calls_set saves/keeps the first before/audit/off lets go/another client's number P0002 and not read/members 42501/private table
  invisible, definers postgres-owned with empty search_path, execute grants, trim schedule and rule, EN32b inheritance + gate 1 block +
  ended run texts again, voice accepted with DND.
- Guards: `rls.test.sql` (calls fixture per client; verbs `SELECT`), `schema.test.sql` (read-only grant branch + description),
  `access.test.sql` (fixture rows for A, B, C). Plan counts unchanged.

### TypeScript
- `src/lib/connectors/twilio/voice.ts` (server-only): `VOICE_STEPS` (`in, after, recorded, recording, status, fallback`), `voiceStepUrl`
  (appUrl, EF14), `voiceUrls`, `VOICE = "Polly.Joanna"` (EN145: named standard voice), `defaultGreeting(business)` (brief verbatim),
  `VOICEMAIL_NOTICE`, `voicemailTwiml(greeting, urls)` (`<Say>` greeting, then the notice unless the greeting already holds it, then
  `<Record maxLength="120" playBeep="true" action=recorded recordingStatusCallback=recording/><Hangup/>`), `voiceAnswer(n, business,
  urls)` (`<Dial timeout=ring action=after>` with one `<Number>` each; none → voicemail at once; no callerId), every value XML-escaped;
  `setNumberVoice(auth, sid, on, before)` (on: reads the number, refuses `voice_application_sid`/`trunk_sid` as TWILIO_VOICE_ELSEWHERE,
  returns the earlier VoiceUrl/Method, fallback and StatusCallback (null when already ours), sets VoiceUrl=in, VoiceFallbackUrl=fallback,
  StatusCallback=status, all POST; off: puts `before` back, blank only when it was blank); `voicemailAudio(auth, RE)` (the `.mp3` with
  Basic auth through providerFetch, 20 s [A] for headers and body, 404 → "processing", content-length or streamed bytes over 10 MB [A] →
  TWILIO_VOICEMAIL_TOO_LARGE).
- `src/app/api/hooks/twilio/voice/[step]/route.ts`: 404 for an unknown step; `fallback` answers a plain apology with no reads; else body
  capped at 64 KB (403 above), `To` must be E.164, one cross-client lookup `phone_numbers` by e164 (exactly one row; `in` needs voice_on;
  else 403), Deleted client → `in` says "This number is not taking calls right now." and nothing is written (carry 3), then scopedDb:
  `twilio_account_sid` must equal AccountSid (403), the client's token (403 if none), signature over `voiceStepUrl(step)` + every field
  (403). Steps as the brief, with EN142 (RE id from `recording` only; `recorded` answers `<Hangup/>` and writes nothing) and EN144 (`status`
  for an ended call writes duration + `answered: false`, which only fills an unknown). kickEngine after a possible miss. Logs
  `{ code, clientId, step }` only. GET 405. `maxDuration` 20.
- `src/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts`: ids by regex else 404; the call read with the member's session
  (RLS: access + aal2) else 404 without asking Twilio; then the token through `scopedDb(createAdminSupabase(), clientId)`; streams
  `audio/mpeg`, `no-store`, `nosniff`, inline. Words: 503 "The voicemail is still being processed. Try again in a minute." (Ruling EN142),
  409 "Connect Twilio again to play this voicemail.", 502 for too large / failure. No Twilio URL or credential leaves.
- `src/lib/actions/connections.ts`: `saveNumberCalls` (twilioAdmin = requireClientAdmin + pack refusal; zod: blanks dropped, each forward
  number E.164, at most 3, unique; ring 10-60 "Ring for 10 to 60 seconds."; greeting <= 300, blank → null): while on (or when switching
  off) Twilio first (`setNumberVoice`), words for app/trunk (Ruling EN143's sentence verbatim) and a number gone; then `number_calls_set`;
  if that fails after a switch-on, the earlier setup is put back in Twilio (found in self-review). `attachTwilioNumbers` reads each
  attached number's `voice_url` again and returns `voice_changed` when it changed (EN143's read-back). `disconnectProvider` puts back the
  calls of numbers taking calls (at most 20 [A], best effort, logged by code) before the connection goes (its rows go with it).
- `src/lib/connectors/sms-inbound.ts`: `contactFor` exported with a `source` parameter (the voice route passes "Phone call"; texts keep
  "Text message"); same import path (prepareImportRows → import_contacts, fill only, imported_at cleared: a lead, no Contact created run).
- `src/lib/connectors/twilio/spec.ts`: `CALLS_BILLED` and `NO_RECORDING` (brief verbatim), `CALLS_WARNING` (brief verbatim),
  `VOICE_ELSEWHERE_WORDS`, `FORWARD_MAX = 3`, `NumberCalls`, `callsSentence` (staff words). `numbers.ts`: `Incoming.voice_url`.
- `src/lib/automation/catalog.ts`: trigger `call.missed` "Missed call", subjects contact, `call: true`, `vars: ["caller"]`, "A call to one
  of your numbers is not answered". `effects.ts`: the EN32b TODO replaced by what now holds.
- `packs/shared/workflows.json`: `missed_call_text_back` "Answer a missed call": trigger call.missed, reentry after_end; internal_notice
  `{to: "assigned", channels: ["in_app"], message: "Missed call from {{event.caller}}"}` → create_task "Call back {{event.caller}}" → wait 20
  minutes. Installed switched off like every template.
- UI: `src/components/phone-number-settings.tsx` (one fieldset per number "Calls to <number>": "Take calls here", "Forward to, number
  1-3", "Ring for (seconds)", "Voicemail greeting" (hint shows the usual greeting and that an own greeting always ends with the notice),
  the warning before the first switch-on, help that a forward phone's own voicemail counts as answered (EN144), one "Save call settings",
  error/status regions; staff get `callsSentence`). `connections-panel.tsx`: the two lines on the Twilio card and the per-number settings
  (form only for owners/admins while connected). Connections page reads the call columns and passes the client name. `twilio-card.tsx`:
  the voice-changed sentence after "Use these numbers". `contact-sections.tsx` + `load.ts` `timelineCalls` + the contact page: "Call, 3 min,
  answered", "Call, 45 sec, answered", "Missed call, voicemail 0:42" with `<audio controls preload="none" src=/clients/…/voicemail
  aria-label="Voicemail, 0:42">`, "Missed call", "Call in progress", "Call older than 13 months".

### Tests
- Unit `tests/unit/connectors/twilio-voice.test.ts` (4: the brief's 3 + own greeting gets the notice); `twilio-card.test.ts` (+3: forms and
  warning, staff words, timeline lines and the audio); `packs/content.test.ts` (SHARED_KEYS + the template's shape, no send step);
  `registry.test.ts` (EN32b pin replaced by "call.missed is the only call trigger …", label/sample lists); `gallery.test.ts` (template and
  trigger lists); `describe.test.ts` (NOT_REASONS: TWILIO_VOICE_ELSEWHERE, TWILIO_VOICEMAIL_TOO_LARGE, P0002);
  `admin-client-guard.test.ts` (voicemail route allowed with a glob, ENGINE_DIRECT_CALLS += voice route `from phone_numbers`, a test that
  the route reads the call as the member before the service role, through scopedDb only); `step.test.ts` fixture `from_call`.
- Integration `tests/integration/connectors-twilio-voice.test.ts` (15): the brief's 8 by name, plus: app/trunk refused; a DB refusal after
  switch-on puts the old setup back; a greeting-only call is missed from `status` alone; Deleted client; voicemail route (503 processing,
  stream + headers, mock asked with the client's own account, 502 too large, 404 other agency / other client / unknown id with Twilio not
  asked); attach read-back; Disconnect puts calls back. After each test: no log line holds a token, the caller's number or a recording
  address. `mocks/twilio.ts`: number voice fields and their POST, `Recordings/{RE}.mp3` (completed only), `recordings`, `voiceOnAttach`.
  `db.ts`: `missedCalls`, `refuseNumberChanges`. `pack-templates.test.ts`: the installed list includes the new template.
- e2e `tests/e2e/calls.spec.ts` (4): the brief's 3 + "staff see the call settings in words"; axe on the card and the contact page, 375 px.
  `tests/e2e/users.ts`: `seedVoicemail`.

## TDD evidence
- pgTAP RED: calls.test.sql aborted "function public.call_record(bigint, jsonb) does not exist" (planned 47, ran 0). After the migration:
  two test-file fixes (a `default` with a subquery; reading private as service_role), and one migration fix (a later callback with no
  direction hit NOT NULL before ON CONFLICT) → 46/46, plan raised to 48 with the definer/grant checks → 48/48. Guards RED with the table in
  place: access 4 (tests 5, 7, 10, 12), rls 3 (7, 12, 68), schema 1 (29) → GREEN.
- Unit RED: twilio-voice.test.ts could not import voice.ts (0 ran); registry EN32b test 1 failed; content.test 2 failed. Adding the trigger
  then failed the existing list tests (gallery 4, registry 3, describe 1, guard 2), updated to the new lists.
- Integration RED: could not import the voicemail route (0 ran). GREEN 14/14 on the first run after the code. The 15th (DB refusal after
  switch-on) was written in self-review: with the fix disabled it failed (1 failed), with it 15/15.
- e2e RED: written before the UI; first run failed (the Save button sat outside the fieldset the spec reads as the group) → moved inside → 4/4.
- Order honesty: the card/timeline unit tests (twilio-card.test.ts +3) were written after the UI; the guard and list updates after the code
  made them fail.

## Counts (after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, exit 0)

| Check | Result |
|---|---|
| `npm run test:db` | 75 files, 4102 tests, PASS |
| `npm test` | 171 files, 4511 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 37 files, 363 passed (first full run 362 passed / 1 failed: pack-templates.test.ts listed the installed templates without the new one; fixed in 2cb071a, then the full run above) |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff (line endings only) |
| `npm run build` | success; `/api/hooks/twilio/voice/[step]` and `/clients/[clientId]/calls/[callId]/voicemail` listed (ƒ) |
| whole e2e (tests/e2e/users.ts changed) | 278 tests: 274 passed, 1 failed, 3 did not run (20.1 m). The failure: workflows.spec.ts:1349 counted 8 gallery templates (now 9); the 3 not run were the rest of that serial file. Fixed in 7e0162b; workflows.spec.ts alone 39/39. calls.spec 4/4, twilio.spec 3/3, connections, contact and every other spec passed in the whole run. |
| `npm run demo:reset` | exit 0 |

## Deviations (and why)
1. **No text-back** (carry 1): Step 4 skipped; the report says the text waits for counsel.
2. **Template words use `{{event.caller}}`**, not `{{contact.first_name}}`: a missed call usually comes from a new contact with no name, and
   an empty placeholder fails the step (MISSING_VALUE). call_record puts the first name, else the number, in `payload.vars.caller`.
3. **Trigger connector `core`**, not `twilio`: Twilio is a card, not a step connector (`CONNECTOR_KEYS` has no `twilio`; Task 27 deviation 4).
4. **Recording id from a sixth step `recording`** (Ruling EN142); `recorded` stores nothing. **`fallback`** is a seventh address (EN145),
   set as the number's VoiceFallbackUrl; it reads and writes nothing.
5. **`voiceAnswer`/`voicemailTwiml` take a `urls` object** (after, recorded, recording) instead of two strings, for the recording callback.
   `setNumberVoice` takes the account auth and the PN SID (not `db`): the action owns the database side.
6. **Earlier voice settings in a private table** with two definers (`number_calls_set`, `number_voice_before`) rather than a phone_numbers
   column, so members never read an address that may hold a credential; the audit goes through the same definer.
7. **Answered is sticky** in call_record: once true, a late `status` cannot make a call missed.
8. **EN32b built here** (progress line 361): `enrollments.from_call` + trigger + gate 1 check; `send_gate` accepts `voice` (Task 28b's carry,
   since the gate was re-created).
9. **Pack versions not bumped**: the template was added to version 4 in place, as Task 30's fix rounds did; seed:packs needs a db reset on a
   database that already holds v4. Bump if v4 has reached any shared database.
10. Every save while calls are on re-asserts Trifecta's addresses at Twilio (self-healing after a Console edit); the first kept setup stays.

## Concerns for later
- **Go-live (verify row 57)**: Twilio's media page documents API keys for recording media; the Auth Token is what the app holds. Confirm on
  a real account that the voicemail route plays with the Auth Token.
- **Order race**: if Twilio's end-of-call `status` arrives before the Dial's `after` for an answered call, call.missed fires (the row
  then becomes answered). Twilio requests `after` before the call ends, so this should be rare; not covered by a test.
- A forward phone's own voicemail answering reads as answered (verify row 10); the form says so.
- Blank `voice_url` restore: a number whose earlier VoiceUrl was blank gets blank back; Twilio's pages disagree on what that does (row 53).
- `restoreCalls` runs before `connection_disconnect`; if the disconnect is then refused, Twilio already has the old setup while the rows
  still say calls are on (the owner saves again).
- A2P/CallRail/Retell (Tasks 51, 57) write `calls` through `call_record` with their own `provider`; source/keyword/landing_page/outcome
  are stored but not shown yet.
- The 15 s budget is met by a few database calls per request; nothing bounds a very slow database (Twilio then uses the fallback for `in`).

Status: DONE_WITH_CONCERNS (all built and green; the text-back waits for counsel; go-live must confirm the Auth Token plays recording media; concerns above).

## Fix round 1 (review C1, I1, M1, M2, M4, M6)

Commit: `cf83a7d fix(twilio): recording and forward-leg callbacks find their call by its id, each forward phone reports its answer, a refused
disconnect leaves Twilio alone, and the voicemail has a plain link (review C1, I1, M4, M6)`. Staged by path, not pushed. No SQL changed, so
no `calls_fixes` migration was made and send_gate was not re-created.

### Twilio's <Number> page (I1, read first: https://www.twilio.com/docs/voice/twiml/number)
- statusCallbackEvent: you can "subscribe to receive webhooks for the different call progress events" (initiated, ringing, answered,
  completed); with none given, "the `completed` event will be sent by default."
- statusCallback: "a URL for Twilio to send webhook requests to on each event specified in the `statusCallbackEvent` attribute";
  statusCallbackMethod: "The default is `POST`."
- The request carries "all parameters passed in a synchronous request to retrieve TwiML" plus CallSid, ParentCallSid ("A unique
  identifier for the parent call"), CallStatus, CallDuration, Timestamp, CallbackSource, SequenceNumber.
- So the page supports the reviewer's fix. It does not say outright that the dialed leg's ParentCallSid is the inbound call's CallSid, nor
  which CallStatus the "answered" event carries; the code reads CallStatus `in-progress` (the value an answered call has). Carry to
  go-live: check one answered forward on a real account.

### Changes
| Item | Where | Change |
|---|---|---|
| C1 | `voice/[step]/route.ts` | Steps whose request has no called number find the client by the call `in` recorded: `recording` by `CallSid`, `leg` by `ParentCallSid` (`calls`, provider twilio, exactly one row; else 403). The AccountSid match and the signature with that client's own token follow, as for every step. ENGINE_DIRECT_CALLS += `from calls`. |
| I1 | `voice.ts`, route | Each `<Number>` gets `statusCallbackEvent="answered" statusCallback="<appUrl voice/leg>"`. The new `leg` step records `answered: true` on the parent call when CallStatus is `in-progress`. Because answered stays answered in call_record, a later `status` (with or without the Dial's action) cannot make it missed. No delayed decision was needed. |
| M1 | not changed | The gate was not re-created in this round, so there is no new `ponytail:` comment. Ceiling: gate 1 checks live runs of the workflow by contact. A `from_call` run on one deal or appointment also blocks texts in a sibling run of the same workflow for the same contact (it over-blocks, fail-safe). Upgrade: pass the run id to the gate. Put the comment in the next migration that re-creates send_gate. |
| M2 | report only | EN32b's `from_call` follows every event a call-started run causes, not only "Add to another workflow". A tag, field or deal step in a call workflow that starts another workflow also marks that run, and its texts are blocked. This fits the parked lawyer question 1 (no text after a call). |
| M4 | `contact-sections.tsx` | Beside the player, a plain link "Open the voicemail" (the same route, which shows its words, such as "still being processed") and the line "A new voicemail can take a minute to be ready." |
| M6 | `connections.ts` | `callsToRestore` reads, before the disconnect, the numbers taking calls, what was kept for each and the token. `connection_disconnect` runs next, and only after it succeeds does `restoreCalls` put each number's earlier setup back. A refused disconnect changes nothing at Twilio. |

### Tests (RED first)
- Integration RED, `connectors-twilio-voice.test.ts`: 5 failed / 13 passed (18):
  - the two old tests, now sending only verify row 27's recording fields (no To);
  - the new "a recording request without To stores the RE id …" (C1: also another token, another AccountSid, an unknown call → 403);
  - the new "each forward number reports its answer, so a caller who hangs up first is not a missed call" (I1): leg then status with no Dial action → answered, no call.missed; leg, then status before `after` → no call.missed; a leg with another token or an unknown parent → 403;
  - the new "a refused disconnect changes nothing at Twilio" (M6). The refusal comes from a test trigger on connections, `Fixture.refuseDisconnect`. An aal1 session cannot reach this point: requireClientAdmin already refuses it before any Twilio call.
- Integration GREEN: 18/18. One older test was updated for the new `<Number>` attributes.
- Unit RED: 2 failed. twilio-voice.test.ts expects the attributes on each `<Number>`; twilio-card.test.ts expects the link and the line. GREEN after the code.
- e2e: `calls.spec.ts` now also checks the "Open the voicemail" link and the line.

### Counts (after `npx supabase db reset && npm run seed:packs && npm run demo:seed`)
| Check | Result |
|---|---|
| `npm run test:db` | 75 files, 4102 tests, PASS |
| `npm test` | 171 files, 4511 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 37 files, 366 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff (line endings only) |
| `npx playwright test tests/e2e/calls.spec.ts tests/e2e/twilio.spec.ts tests/e2e/connections.spec.ts` | 17 passed |
| `npm run demo:reset` | exit 0 |

Not done: the review's optional REST fallback that lists recordings by CallSid when the recording callback never arrives. M3 (voice quiet hours, a Carry for outbound calls) and M5 (pack v4 edited in place) were not in this round's list.

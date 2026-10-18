# Task R4b-1 report: calls out by ring-my-phone, My calls, calls in the thread, outcomes and After a call (lane 1)

**Status: DONE_WITH_CONCERNS.** The gate ran once, in order, under one EN292 lock ("Task R4b-1, lane 1", 18:20:45 to 18:54), after waiting for
Release 5's and lane 2's suites to release it. Every step passed. The concerns are at the end; the first one (a cell's voicemail picking up)
matters before go-live.

## Commits (branch feat/automation-engine, from 82e8507d, not pushed)

| Hash | Part | Subject (short) |
|---|---|---|
| 06d2e4ce | data | feat(calls): each person's call settings, call_start through the voice gate, call_connect once under the lock, the end through call_record, outcomes that fire call.outcome once per change for 15 minutes, texts After a call under the normal consent rules |
| 0c2c3695 | engine | feat(automation): the After a call trigger (call.outcome) and call.duration_seconds as a condition; call.missed names its call; outcome, cell and masking words |
| f3f8c40a | server | feat(calls): ring-my-phone: My calls action, startCall, voice/out, the status step for calls out, outcomes, demo agencies never reach the provider |
| 2067bff3 | screens | feat(calls): Settings, My calls; Call on the thread header, the contact page and the deal page; calls in the thread with who made them, where they stand, outcome buttons and Call back; calls out on the timeline |
| d2cd9dce | e2e | test(calls): the whole flow in the browser, axe, 390 |

One migration: `20261017212339_calls_outbound.sql` (made with `npx supabase migration new calls_outbound </dev/null`). It was changed once
after its first commit (06d2e4ce), inside 0c2c3695, to put the call's id in call.missed's vars. Both commits are unpushed and the migration
has run nowhere shared. No new dependency. Nothing staged under `.superpowers/`, `docs/design/slogan-options.png`, `docs/screenshots/` or
`scripts/walkthrough/`. The temporary screenshot spec was never staged; it is kept as `design\mock-src\shots-r4b1.spec.ts.txt`.

## Twilio's pages checked (verify first)

| Page | What it says that the code uses |
|---|---|
| https://www.twilio.com/docs/voice/api/call-resource | Calls create `POST /2010-04-01/Accounts/{AccountSid}/Calls.json`. `To` and `From` are required, and a phone `From` "must be a Twilio number or a Verified outgoing caller id for your account". `Url` is the absolute TwiML address. `Method` and `StatusCallbackMethod` default to POST. With no `StatusCallbackEvent`, only `completed` is sent. `Timeout` defaults to 60, its maximum is 600, and Twilio may add about 5 seconds. The sid matches `^CA[0-9a-fA-F]{32}$`. The page states no success status (the mock answers 201, as for Messages). |
| https://www.twilio.com/docs/voice/twiml/dial | `callerId` is "any incoming phone number you have purchased from Twilio" or a verified one. `record` values: `record-from-answer-dual` and the others, default `do-not-record`. `recordingStatusCallback`, its method (POST by default) and its event (`completed` by default). With no `action`, Twilio moves to the next verb, and "If there is no further verb, Twilio will end the phone call." |
| https://www.twilio.com/docs/voice/twiml/number | `url` returns TwiML "to be run on the called party's end", "after they answer, but before the parties are connected". It allows only `<Play>`, `<Say>`, `<Gather>` and `<Hangup>`, never `<Dial>`. Its method defaults to POST. `statusCallbackEvent` takes initiated, ringing, answered or completed. The page does not list the url request's own parameters. |
| https://www.twilio.com/docs/voice/twiml | The parameters of a voice request: CallSid, AccountSid, From, To, CallStatus, ApiVersion, Direction (`outbound-api` for a REST call, `outbound-dial` for a `<Dial>` leg) and ParentCallSid on a child leg. A StatusCallback adds `CallDuration`. |
| https://www.twilio.com/docs/usage/security | The signature covers the whole URL "through the end of the query string", then the POST parameters sorted, under the Auth Token. For HTTPS voice callbacks the port is dropped before signing. |

## Built, file by file

### Data (`supabase/migrations/20261017212339_calls_outbound.sql`)

- **`public.user_call_settings`**: user_id (the primary key, → auth.users on delete cascade, default auth.uid()), mode (`phone`, `browser` or `both`; `phone` by default), cell_e164, created_at, updated_at with its trigger.
  - The cell is checked as US or Canada E.164: `^\+1[2-9][0-9]{2}[2-9][0-9]{6}$`.
  - RLS: four policies (select, insert, update with a with-check, delete), each `user_id = auth.uid()` and aal2.
  - Grants: authenticated has select and delete, plus insert and update on (user_id, mode, cell_e164) only; the service role has all.
- **`calls`** gains:
  - `placed_by` and `outcome_by` (uuid, no foreign key: a call outlives its maker's account, as a note's author does, EN300);
  - `status`, which is null for a call in, else `demo`, `ringing_agent`, `connecting`, `ended` or `not_connected`;
  - `out_key_sha256`, the hash of the call's random address key, never the key itself;
  - `outcome_at`;
  - a check `calls_outcome_choice` on the existing `outcome` column: the five outcomes only.
- **`public.call_start(p_client_id, p_contact_id, p_phone_number_id, p_key_sha256) → jsonb`** (definer, for members). The checks run in this order:
  1. Reach, through `accessible_client_ids()` (membership and aal2): an unknown contact, another client's, an unassigned member's or one before MFA all get the same CL001.
  2. The contact has a phone: CL003 otherwise.
  3. The key is a sha-256 hash: 22023 otherwise.
  4. The caller's own cell, mode phone or both: CL002 otherwise. A demo agency needs none.
  5. The client's Twilio number: CL004 otherwise. A demo agency needs none.
  6. The send gate from its newest body, `private.send_gate(..., 'voice', 'transactional', null, 'call', null, false, now())`. This covers the owner's pause, Do not disturb on calls, a revoked call consent and a closed day. A refusal returns `{refused, until}` and writes nothing.
  - Then the call is written: the `calls` row (direction out, placed_by, status `ringing_agent`, or `demo` with provider `demo` and no number or key), with a `pending-<uuid>` provider id until Twilio's sid arrives, and one timeline line.
  - It returns `{call_id, demo, cell}`.
- **`public.call_connect(p_client_id, p_call_id, p_call_sid) → jsonb`** (service role only).
  - It locks the row (`for update`) and moves it from `ringing_agent` to `connecting` once, setting Twilio's sid.
  - It returns `{to, first_name, from, record_calls, record_notice}`.
  - It returns null for an unknown call, another client's call, a replay or a call already connected, another call's sid, or a contact, number or phone gone meanwhile.
- **`public.call_record`** is re-created from its newest body (20261014131506) with three changes:
  - call.missed and the missed-call consent apply only to `direction = 'in'`. Before this, a call out that nobody answered would have fired call.missed and the text-back.
  - `ended: true` closes a call out: `connecting` becomes `ended`, and `ringing_agent` becomes `not_connected`.
  - call.missed's vars carry `call_id`.
  - Grants are restated.
- **`private.call_preview`** is re-created from 20261017031025: "Demo call" and "Call, not connected" come first. `callPreview` in TS says the same.
- **`public.call_outcome_set(p_call_id, p_outcome)`** (definer, for members):
  - Reach comes first: CL005 for another client's call, an unknown id, unassigned staff or aal1.
  - The outcome must be one of the five (22023 otherwise).
  - The call must be a call out, or an answered call in, with a contact: CL006 otherwise.
  - The same outcome again does nothing.
  - After 15 minutes [A] from the first choice it refuses with CL007.
  - Each change sets outcome, outcome_by and outcome_at (the first choice's time is kept), and fires one `call.outcome` through `private.engine_emit`: the subject is the contact, match `{outcome, direction}`, vars `{caller, call_id, outcome}` (the outcome in words).
- **`private.send_gate`** is re-created from its newest body (20261014131504) with one change to gate 1: `t.kind like 'call.%' and t.kind <> 'call.outcome'`.
  - An After a call workflow's texts meet gates 2 to 7 like any other: consent for their purpose, STOP, DND, A2P, quiet hours and caps.
  - A workflow with Missed call among its triggers is still blocked, so the missed-call exception does not extend to it.
  - The Task 83 review M1 `ponytail:` comment, which was owed to the next re-creation, is added. The revoke is restated.
- **`private.enrollment_from_call`** is re-created from 20261013131014 with the same exclusion: a run added by an After a call run carries no call.

### Engine and words

- `src/lib/automation/catalog.ts`: the trigger **`call.outcome`** "After a call".
  - Subject: contact. Params `{outcome?, direction?}`. Vars: caller, outcome.
  - Its help says that changing the outcome within 15 minutes starts it again.
  - Its choices are two optional selects. There is no `call` flag, so the publish check (CALL_TRIGGER_SMS) lets its texts publish, as gate 1 now does.
- `src/lib/automation/registry.ts` OPTION_WORDS: the five outcomes, "Calls made" and "Calls answered". `trigger-picker.ts`: "After a call" under Calls and messages. `workflow-icons.tsx`: PhoneCall.
- `src/lib/automation/conditions.ts`: the condition field **`call.duration_seconds`** "Call length (seconds)".
  - Its record is `call`; `loadFacts` reads the call named by `run.vars.call_id`, so it holds on runs that Missed call or After a call started, and only "is empty" holds on any other run.
  - The builder's field menu has a "Call" group (`step-card.tsx`).
- `src/lib/calls/words.ts` (pure):
  - OUTCOMES and OUTCOME_KEYS;
  - outcomeOffered and outcomeLocked;
  - `cellE164`, which is normalizePhone limited to US and Canada;
  - placedWords, callStateWords and callRefusal (the gate's reasons in words; a closed day names when calls can start again, in the client's zone);
  - MY_CALLS_WORDS, including the brief's sentence verbatim.
- `src/lib/contacts/phone.ts`: `maskPhone` keeps the country code and the last four digits (`+1******0190`).
- `src/lib/actions/common.ts`: CL001 to CL007 in words.

### Server

- `src/lib/connectors/twilio/voice.ts`:
  - `outUrl(callId, key, part?)` and `outStatusUrl(callId, key)` build every address through `appUrl` (EF14).
  - `RING_AGENT_SECONDS = 25` [A].
  - `outboundTwiml` says "Connecting you to <first name>." ("your contact" when there is none), then, if the number records, the notice. Then `<Dial callerId=the business number>` with one `<Number statusCallbackEvent="answered" statusCallback=leg>`. With recording on, the Dial records (`record-from-answer-dual` to `recording`, Task 93's attributes) and the `<Number url=…&part=notice>` makes the contact hear the notice before the two are connected.
  - `ringAgent` makes the Calls create request: To, From, Url, Method, StatusCallback, StatusCallbackMethod, Timeout.
- `src/app/api/hooks/twilio/voice/out/route.ts` (new; route list: no proxy):
  - The id and key are checked by format, and the body is capped at 64 KB.
  - Then one cross-client lookup of the call out by id (pinned in ENGINE_DIRECT_CALLS).
  - The key's hash is compared in constant time (`keyMatches`).
  - A client in Deleted, no account or another AccountSid gets **404**, after that same one lookup, so nothing tells whether a call exists.
  - The token is read from Vault through scopedDb, and the signature is checked over `outUrl(...)`: **403** when it fails. A signed failure counts toward webhooks failing.
  - `call_connect` follows: null gives **404**, never a second dial.
  - `part=notice` answers the number's notice only while the call is connecting.
  - Logs hold codes and ids only.
- `src/app/api/hooks/twilio/voice/[step]/route.ts`, the `status` step: a request with `?call=&k=` is a call out's end.
  - The call is found by id, and the key's hash is compared. Junk and a wrong key get the same empty 200.
  - The signature is checked over `outStatusUrl`.
  - A `pending-` provider id is replaced by the CallSid; another call's sid changes nothing.
  - Then `call_record({duration_seconds, answered: false, ended: true})`, which is Task 83's own path; it is not a fork. Answered stays answered once the `leg` step marked it.
  - Without `call`, the inbound status step is unchanged.
- `src/lib/actions/calls.ts` (new; added to ruling 54's ALLOWED with its reason):
  - `saveMyCalls` upserts the person's own row (mode phone) under RLS and refuses a non-US or Canada cell on its field.
  - `startCall` runs as the member's session first:
    - It reads the client's timezone and numbers and the contact's last texted number.
    - It picks the number this contact last texted with, else the first.
    - It calls `call_start` with sha-256(the 24-byte random key).
    - A gate refusal comes back in words.
    - A demo call returns "demo".
    - Otherwise `twilioCredentials` (through scopedDb), then `ringAgent`, then the sid is recorded on the still-pending row.
  - When the provider refuses (an HTTP answer) or nothing was sent, the call is marked `not_connected` and the person reads why. When the answer was lost (reached, no status), the call is left ringing and the person reads "We could not confirm…".
  - The log line holds the code, the ids and `maskPhone(cell)`.
  - `setCallOutcome` calls `call_outcome_set`, then `kickEngine()` and `refresh()`.

### Screens

- **Settings, My calls** (`/clients/<id>/settings/my-calls`, under "Messages and connections", for every member):
  - The intro says the settings are the person's own on every client.
  - "How I take calls: My phone", with the brief's explanation. Only My phone is offered (EN309).
  - "My cell number" (`type=tel`, autocomplete tel), its hint, Save, and a status line.
- **Call button** (`src/components/calls.tsx`, `CallButton`):
  - The visible label is "Call"; the accessible name is "Call (312) 555-0111", so the button names its number.
  - What happened goes in a polite status line ("Calling your phone ending 0190. Answer it, and we connect you." or "Demo: not called."); a refusal goes in an alert.
  - When the person cannot call, a plain line says what is missing, with "Open My calls" or "Open Connections". An owner or admin reads "To call, connect a texting and calling number in Connections."; staff read "An owner or admin can connect one in Connections."
  - It is on the thread header, the contact page (beside the phone) and the deal page (beside the contact).
  - `src/lib/calls/ready.ts` reads, with the member's session: the agency's demo flag, the Twilio connection and number, and the person's own row.
- **Thread** (`thread.tsx`): each call entry shows:
  - the preview pill;
  - "Outgoing call by you" (or the maker's email, or "someone no longer on this client"), or "Incoming call";
  - where it stands, as callStateWords;
  - the players as before;
  - **outcome buttons** (`CallOutcome`): a `role=group` named "Outcome of this call", with the chosen button `aria-pressed`, a polite "Outcome saved: Booked.", and the 15-minute lock to a plain "Outcome: Booked";
  - **Call back**, shown only when the person can call.
- **Contact timeline** (`contact-sections.tsx`, `load.ts` timelineCalls): calls out read "Outgoing call, 4 min, answered", "Outgoing call, no answer", "Outgoing call, not connected" and "Demo call: not called", and are never "Missed call".

### Tests

- **pgTAP** `supabase/tests/calls_outbound.test.sql` (69). It covers:
  - RLS on the settings: own row only; never a row for someone else; no reading, changing or deleting another's; nothing at aal1; anon 42501; bad cells and modes refused.
  - call_start: the row, the key's hash, the timeline line and the conversation preview; staff use their own cell; CL001 for unassigned staff, aal1, another agency and an unknown contact; CL003, CL004, CL002 and 22023; DND, OPTED_OUT, CLOSED_DAY and COUNSEL_HOLD refused and nothing written; the demo agency.
  - call_connect: members get 42501; the dial facts; a replay, another client's call, an unknown call and a bad sid get null or 22023; connecting once with the sid.
  - The end: ended with its length and "Call, 4 min"; not_connected with "Call, not connected"; no call.missed and no consent for a call out; a call in as before.
  - Outcomes: the stored outcome and who chose it; one event with match and vars on the contact; the same outcome fires nothing; a change fires once more and keeps the window's start; CL007 after 16 minutes, with nothing fired; 22023; CL005 for unassigned staff, aal1, another agency and an unknown call; CL006 for a missed call in; an answered call in can have one; members cannot update `outcome` directly.
  - The gate: After a call with no consent gives NO_CONSENT; with consent it sends; marketing with no marketing consent gives NO_CONSENT; Missed call plus After a call gives TEXT_BACK_BLOCKED; the missed-call reply still goes. EN32b: a run added by After a call carries nothing, one added by Missed call carries the call.
  - Pins: each definer is postgres-owned with an empty search_path; the gate and the preview are invokers; the grants are exact.
- Other pgTAP files:
  - `rls.test.sql`: the settings fixture rows, left out of the client_id sweep (as conversation_stars are).
  - `schema.test.sql`: user_call_settings in the column-grant row of the grant matrix.
  - `calls.test.sql`: call.missed's payload pin now holds call_id.
- **Unit**:
  - `tests/unit/calls/words.test.ts` (9): the outcomes, offered, locked at 15 minutes, US and Canada cells, masking, who made the call, state words, refusals including a closed day in Chicago, and claimProblems plus no provider name over the words.
  - `twilio-voice.test.ts` (+4): outbound TwiML with and without recording, no name and escaping, the addresses.
  - `conditions.test.ts` (+1): call.duration_seconds.
  - `conversations/words.test.ts` (+5): outbound previews.
  - `twilio-card.test.ts`: outbound timeline lines.
  - Updated pins: registry (labels, help list, samples, and "call.missed is the only call trigger … After a call is not one"), gallery, describe (CL001 to CL007 as CODE_MESSAGES codes), nav (my-calls), proxy-matcher (`/api/hooks/twilio/voice/out`: false), admin-client-guard (ALLOWED calls.ts; ENGINE_DIRECT_CALLS for the out route and the step route's second `from calls`), and the scoring and test-run facts with `call: null`.
- **Integration** `tests/integration/calls-outbound.test.ts` (7, against the Twilio mock):
  - My calls: own row only, E.164, and a refusal on the field.
  - startCall: the mock receives exactly To (the cell), From (the number), Url, Method, StatusCallback (the step with call and key), StatusCallbackMethod and Timeout 25, from the client's own account. The row is ringing, and only the key's hash is kept.
  - voice/out: 403 for a bad or missing signature; 404 for a wrong key, an unknown id or another account; 200 with the exact TwiML; a replay gets 404. Then leg, then status: ended, answered, 185 seconds, no call.missed, and the preview "Call, 4 min".
  - A cell nobody answers: not connected, no missed call, and a late Url request gets 404.
  - Recording: the person and the contact both hear the notice; part=notice is 404 before the person answers.
  - Twilio's 21215: not connected, the failed words, and the masked cell in the log. DND: refused and nothing written.
  - A demo agency: no request to the mock, status demo.
  - An outcome: "no_answer" starts nothing; changed to Booked, the workflow runs and its branch on call.duration_seconds ≥ 60 tags the contact; an unknown call gets CL005's words.
  - After each test, no log line holds a token, the cell, the contact's number or a key.
  - The mock gains `POST …/Calls.json` (21201, 21210, 21205, `failCall`).
- **e2e** `tests/e2e/calls-out.spec.ts` (1 serial test):
  - With no cell, the contact page names what is missing and links to My calls.
  - My calls refuses a UK number, then saves a cell.
  - "Call (312) 555-0111" on the contact page gives the polite status, and the mock has the call.
  - Twilio's signed answer dials, and a replay gets 404; the leg and the end follow.
  - The thread shows "Call, 4 min" and "Outgoing call by you, answered", the outcome group with its five buttons, and Booked pressed and said. The header's Call and the entry's "Call back" are named with the number.
  - The After a call workflow tags Ann: the engine's kick, polled.
  - axe at each step, and no sideways scroll at 390 on My calls and the thread.
  - `tests/e2e/users.ts`: seedCallingClient, seedOutcomeWorkflow, contactTags and conversationOf. `navigation.spec.ts`: the settings list gains my-calls.

## TDD evidence

- **Unit, seen failing first:**
  - `calls/words.test.ts` could not import its module.
  - `twilio-voice.test.ts`: 4 failed (`outboundTwiml`, `outUrl` not functions).
  - `conditions.test.ts`: the call fact did not exist.
  - Then 39/39 green.
  - Adding the trigger then failed 6 pins (registry 4, gallery 1, describe 1), which were updated to the new lists.
- **pgTAP:** written after the migration, so not seen failing first. Each of four mutations was killed, then restored (69/69 after):
  - call_record without the direction check failed tests 41 to 43 (a call out became a missed call, with consent);
  - gate 1 without the call.outcome exclusion failed 61 to 63;
  - call_connect without the status check failed 32 (the replay dialed again);
  - call_outcome_set without the 15-minute check failed 50 and 51.
  - The call_id in call.missed's vars made calls.test's payload pin fail until it was updated.
- **Integration:** written after the code; 7/7 on the first run. Two mutations were each killed, then restored:
  - the out route without the key check: 1 failed;
  - the status step signing over the plain step address: 3 failed.
- **e2e:** written after the screens; it passed in the gate run and was not seen failing first.

## Gate (each once, in order, under one EN292 lock)

| Step | Result |
|---|---|
| `npx supabase db reset` → `npm run seed:packs` → `npm run demo:seed` | reset; "Seeded 13 new pack(s)"; demo seeded |
| `npm run test:db` | **136 files, 6666 tests, PASS** |
| `npm test` (unit) | **246 files, 5607 passed** |
| `npm run test:int` (verbose, `LEDGER\task-r4b-1-int.log`) | **75 files, 754 passed** (1024 s) |
| `npm run typecheck` | It first failed on a type cast in the new e2e helper (`users.ts` seedOutcomeWorkflow); this was fixed before the build and e2e. Clean after. |
| `npm run lint` | **0 errors**, 2 warnings (the old ledger mock sources, as before) |
| `npm run build` | compiled; `ƒ /api/hooks/twilio/voice/out` and `ƒ /clients/[clientId]/settings/my-calls` listed |
| `npm run gen:types` | no diff |
| e2e conversations + calls + calls-out + settings + navigation | **45 passed** (5.8 min) |
| `npm run demo:reset` | done (after the screenshots) |

The CPU was at about 59% before the gate (other lanes' suites). No file failed, so none was re-run alone.

## Screenshots (`LEDGER\design\built\r4b-1\`)

These were taken on the seeded demo's Northside Heating & Air (Demo), Terrence Sandoval, signed in as a temporary admin of the demo agency
(removed after). A demo Call is recorded "Demo: not called".

- `r4b-1-my-calls-1440.png` and `-390.png`;
- `r4b-1-contact-call-1440.png` (Call beside the phone, the status line) and `-390.png`;
- `r4b-1-thread-outcome-1440.png` (the header's Call, the call entry with Booked pressed, "Outcome saved: Booked.", Call back) and `-390.png`.

The spec ran axe and checked the page width at each size. Its first run failed axe's color-contrast on the outcome button just pressed,
measured while its color was still changing. With the mouse moved off and 500 ms waited, axe passed: the settled colors are the default
button's.

## Deviations (and why)

1. **The contact hears the recording notice too.** The brief's TwiML says the notice to the person who answered their cell, which is only the caller's side. On a number that records, the `<Number url>` also says it to the contact after they answer and before the two are connected. Twilio's `<Number>` page allows only `<Say>`/`<Play>` there. Without it, the recorded contact was never told.
2. **StatusCallback is Task 83's voice `status` step with `?call=<id>&k=<key>`.** The `/api/hooks/twilio/status` route is for texts (`?m=`). A call out's To is the person's cell, which no number lookup finds, so the step finds the call by our id and key instead. It records through the same `call_record`.
3. **The path key is per call:** 24 random bytes in the addresses Twilio gets, with only the sha-256 kept (`calls.out_key_sha256`, which members can read but which is useless to them). A wrong key and an unknown id get the same answer as no call.
4. **Preview words.** R4a-1's "Call, 3 min" and "Missed call" are kept; the brief writes "Call · 3 min". Added: "Demo call" and "Call, not connected".
5. **The 15 minutes count from the first choice.** `outcome_at` keeps that time; `outcome_by` is whoever chose last. Otherwise a change every 14 minutes would never lock.
6. **`calls.outcome` already existed** (free text for CallRail and Retell). It now has a check for the five outcomes (`calls_outcome_choice`); no row held one.
7. **After a call is no call trigger for gate 1, the publish check or EN32b's inheritance.** Its texts meet the normal consent rules, as the brief asks.
8. **A demo agency's Call needs no cell and no number** (EN283: as if connected). The gate still runs (CL001 and CL003 too).
9. **Outcome buttons show on any call out** (also not connected or demo) and on answered calls in, as "after an outgoing or answered call" reads.
10. **My calls lives under each client's Settings** (Messages and connections): the app has no settings outside a client. It is the person's own row, so it is the same on every client.

## Ruling proposals (unnumbered)

- The contact hears the number's recording notice on a call out (`<Number url>`), not only the person who made it. Cost: one more signed request per recorded call.
- A call out's addresses carry a per-call random key; only its sha-256 is stored. Cost: one column.
- An outcome's 15 minutes run from its first choice. Cost: none.
- `calls.outcome` holds the five outcomes only (a check). Cost: CallRail and Retell (Tasks 51, 57) must map their outcomes to these five or use another column.
- After a call (call.outcome) is no call trigger for gate 1, CALL_TRIGGER_SMS or EN32b's from_call. Cost: its texts depend on consent alone. A contact who once missed-called has a transactional SMS consent (source missed_call, Task 93), so an After a call transactional text reaches them too. This is the existing lawyer item M4, now wider.
- A manual call is refused on a closed day, as the brief's voice gate says, although a member's own text is not (EN187, `send_anyway`). Cost: no calls on a closed day, even for a booked customer.

## Concerns

1. **Before go-live, the cell's own voicemail.** If the person's cell goes to voicemail, Twilio counts it as answered, runs the Url and dials the contact into that voicemail. The usual fix is a "Press 1 to connect" `<Gather>` before the Dial, or Twilio's MachineDetection. Neither is in this task.
2. **A call out whose callbacks never come** stays "Call in progress" or "starting" (for example, when the app's address is unreachable). Nothing sweeps it. Twilio's status callback is the only close.
3. **Quiet hours do not apply to calls.** The carry at progress line 875 (Task 83 review M3: "voice must meet quiet hours (TCPA 8 am–9 pm)") is not built, because the brief names only DND and closed days. For the lawyer packet, with the brief's note that manual calls need no prior consent.
4. **Lawyer packet**:
   - manual calls with no prior consent;
   - whether "This call may be recorded." said to both parties is enough in all-party states;
   - the missed_call consent now also lets After a call transactional texts through (M4, wider).
5. **Unverified on real Twilio:**
   - `callerId` on the outbound-api call's `<Dial>`;
   - the parameters of the `<Number url>` request;
   - the CallStatus of the dialed leg's "answered" event (Task 83's own carry);
   - the signature for an HTTPS address (the port is dropped).
6. The `[step]` route's `leg` and `recording` steps still send `direction: "in"` for a call out (Task 83's `call` object). call_record's insert conflicts and the direction is never updated, so it is harmless, but it is easy to break.
7. The gate's calls-out e2e runs axe right after pressing Booked. It passed, but it can catch the same color change the screenshot spec caught (a `page.mouse.move` plus a short wait would make it steady).
8. Words: a demo call's thread line reads "Outgoing call by you, Demo: not called", with a capital D in the middle of the line.
9. Lane 2 overlap: one line in `src/lib/nav.ts` (the settings list), `tests/e2e/navigation.spec.ts` (that list), and `rls.test.sql`/`schema.test.sql` (the new table). None of lane 2's hands-off files changed: Connections got no change at all; the Call button links to it.
10. Saving a cell writes no audit line, since the row is the person's own.

## Fix round 1 (review `task-r4b-1-review.md`: I-1, I-2, M-1 to M-5, N-1 to N-5; Rulings EN310 to EN313)

**Commits** (unpushed):
- 5050a092 fix(calls): data;
- 59817d26 fix(calls): the press-1 step, Call anyway, the code and the words;
- 82048506 test(calls): e2e.

The unpushed migration `20261017212339_calls_outbound.sql` is edited in place, as the dispatch allowed. `call_start`,
`call_outcome_set`, `send_gate` and `calls_trim` are each re-created from their newest bodies, with grants restated. `call_start` takes a
fifth argument, `p_anyway boolean default false`. Its grants are restated on the new signature, and it has no overload.

| # | Done | How |
|---|---|---|
| I-1 / EN310 | Done | **The person's cell answering is no longer the contact's dial.** The call's Url (no part) answers only while the call still rings the person: `<Gather numDigits="1" timeout="8" action=outUrl(...,'connect') method="POST"><Say>Press 1 to call Ann.</Say></Gather><Hangup/>`. It dials and writes nothing. `part=connect` checks the signature over its own address. `Digits=1` runs `call_connect` (once, under the lock) and answers the existing Dial; any other digit, or none, answers `<Hangup/>`. A voicemail, a decline or no press reaches the Gather's timeout, which falls to the Hangup (Twilio's `<Gather>` page: `actionOnEmptyResult` defaults to false). The end then comes to the status step as `not_connected`, through the existing mapping. The contact is never dialed and never hears the person's greeting. A replay of connect gets 404; the Url after connecting also gets 404. The words say "Answer and press 1" (MY_CALLS_WORDS and the status line). Page checked: https://www.twilio.com/docs/voice/twiml/gather. |
| I-2 / EN311 | Done | In `send_gate`'s gate 3, the consent lookup skips `source = 'missed_call'` when the workflow's triggers include `call.outcome`. The diff against the round-0 body is that clause and its comment only. The reviewer's probe is in pgTAP: After with only the missed-call consent gives NO_CONSENT; Missed with only it sends; After with a form consent sends. |
| M-1 | Done | `call_start` takes a per-person advisory lock (`pg_advisory_xact_lock(hashtextextended('call_start:' || uid))`) right after the reach check. It refuses with **CL008** ("You already have a call ringing. Finish it first.") while the person has a call out in `ringing_agent` or `connecting` created in the last 45 s [A]. pgTAP: a second call to the same contact and to another contact are both refused; after 46 s, calls go again. Integration: two presses in a row ring the cell once. |
| M-2 | Done | `private.calls_trim` (the 03:53 cron) first sets every call out still `ringing_agent` or `connecting` 2 hours [A] after it began to `not_connected` (answered false when unknown), then trims as before. pgTAP: two 3-hour-old calls are closed and a 1-hour-old one is left. |
| M-3 | Done | Outcome buttons show only on a finished call: a call out that is `ended`, `not_connected` or `demo`, or a call in that was answered and has its length. A first outcome can be chosen until a day [A] after the call's end (its start plus its length). An outcome already chosen stays shown, as a line once locked; the 15-minute change window is unchanged. `call_outcome_set` holds the same rule (CL006, with new words) so a crafted request cannot start a workflow late. pgTAP: a ringing call out, an answered call in with no length yet, and a call that ended 25 h ago are all refused. Unit: the edges at exactly 24 h. |
| M-4 / EN312 | Done | `call_start` passes `p_anyway` to the gate as `send_anyway`, which skips only the closed-day hold (EN187). Without it, a closed day returns `{ask, closed}`. The Call button says "<Business> is closed today. Call anyway?" with **Call anyway** (focused) and Cancel. DND still blocks with "Call anyway" (pgTAP and integration). |
| M-5 / EN313 | Done | Without `p_anyway`, `call_start` reads the contact's quiet hours: the client's texting window in the contact's zone, through `private.quiet_until`, which checks both coasts when the zone is not set. It asks "It's 9:15 PM for Ann. Call anyway?" with their local time (`to_char` in their zone). When their zone is not set: "It may be late for Ann, whose time zone is not set. Call anyway?". A closed day in their quiet hours asks once for both. The lawyer packet note on TCPA hours stays. |
| N-1 | Done | The by-call steps (`leg`, `recording`) send no `direction` to `call_record`. They only ever update the row `in` or a call out made. |
| N-2 | Done | The thread line reads "Outgoing call by you, demo: not called". |
| N-3 | Done | `calls-out.spec` moves the mouse off and waits 500 ms before axe after Booked. |
| N-4 | Done | The condition reads "Call length, ringing included (seconds)". The trigger's help ends "A call's length counts the time it rang too." and says the outcome is chosen once the call has ended. |
| N-5 | Done | The Call button's and the outcome's status lines are always in the page (no `empty:hidden`). The other five places go to C142 (p), as the dispatch says. |

**Tests and evidence:**
- pgTAP `calls_outbound.test.sql` grew from 69 to **83**. It covers CL008 twice, the closed-day question, the closed day plus quiet hours with the person's local time, quiet hours alone, Call anyway past a closed day, never past DND, M-3 three ways, EN311 three ways, and M-2. The contacts live in a zone where it is afternoon at run time, so no question is asked unless a test wants one; one of ten zones always qualifies.
  - The test of a contact with no zone was left out: no test can tell whether both coasts are open without the risk of writing a call.
  - Four mutations, each killed and then restored (83/83 after):
    - without EN311's clause, test 76 failed;
    - without the CL008 check, 15 and 16 failed;
    - without the trim's update, 80 failed;
    - without the 24 h rule, 68 failed.
- Unit:
  - `calls/words.test.ts`: the outcome window (8 cases with the 24 h edges), `askWords` (5), "demo: not called", and claimProblems over the new words.
  - `twilio-voice.test.ts`: `pressOneTwiml` (TwiML, no name, escaping) and `outUrl(...,'connect')`.
  - Pins updated: conditions label, registry help, describe CL006 and CL008.
  - These were written with the code, not seen failing first.
- Integration `calls-outbound.test.ts` grew from 7 to **10**:
  - The main flow now runs press 1 (asked twice, nothing written), a bad signature on connect (403), Digits 1 (the Dial), then a replay of connect and of the Url (404).
  - New: a voicemail, another key or no digit hangs up and ends `not_connected` with no dial.
  - New: one ringing call per person, where the cell rings once.
  - New: the closed-day and quiet-hours questions with the person's hour, Call anyway rings, and never past DND.
  - Mutation: without the `Digits !== "1"` rule, the voicemail test failed; then restored.
- e2e `calls-out.spec.ts`: press 1 then the Dial, and a replay of connect gets 404. Ann lives where it is afternoon (seedCallingClient), and axe runs after the colors settle.
- A throwaway claimProblems check over CL006, CL008, the press-1, Call anyway and Cancel words, the trigger help and the condition label passed and was deleted.

**Gate** (each once, under one EN292 lock, "Task R4b-1 fix round 1, lane 1", 19:45 to 20:19):

| Step | Result |
|---|---|
| db reset → seed:packs → demo:seed | reset; 13 packs; demo seeded |
| test:db | **136 files, 6680 tests, PASS** |
| unit | **246 files, 5610 passed** |
| int (verbose, `LEDGER\task-r4b-1-fix-1-int.log`) | **75 files, 757 passed** (1049 s) |
| typecheck | clean |
| lint | 0 errors, 2 warnings (the old ledger mock sources) |
| build | compiled |
| gen:types | no diff |
| e2e conversations, calls, calls-out, settings, navigation | **39 passed, 1 failed, 5 did not run** (5.2 min). The failure was R4a-3's note test, `conversations.spec.ts:670`: the typed words arrived out of order ("...bout the rattle, pleasea", one keystroke landing after the @ picker inserted the mention). This round changes nothing in the composer or notes. The 5 that did not run were the rest of that serial block. CPU was 71%. **conversations.spec.ts alone: 16/16.** calls-out, calls, settings and navigation all passed in the gate run. |
| demo:reset | done (after the screenshots) |

**Screenshots** were retaken in `LEDGER\design\built\r4b-1\` with the new words. One was added: `r4b-1-contact-ask-1440.png`, taken at 20:19 Eastern. Terrence has no zone, so the demo asks "It may be late for Terrence, whose time zone is not set. Call anyway?", with Call anyway and Cancel. The spec now presses Call anyway when asked.

**Concerns:**
- **The quiet-hours question uses the client's texting window**, 9:00 to 20:00 at most, with Sundays from 12:00. TCPA's hours for calls are 8 am to 9 pm, so calls between 8 and 9 am, or 8 and 9 pm, also ask. That is the stricter side; the lawyer packet note stays.
- **A contact with no zone is asked when either coast is outside the window.** The words then say the zone is not set rather than naming a time.
- **CL008 holds 45 s from the call's start**, not from its end. A person whose first call is still connecting after 45 s, while on the phone, can start a second one; the provider would ring their busy cell.
- **Unverified on real Twilio:** Gather's `Digits` on a real call (the review's go-live check), the earlier checks, and the press-1 timeout of 8 s [A].
- **The R4a-3 note test's keystroke race** (`conversations.spec.ts:670`) appeared once under load. It is not this task's code; flagged for C142 if it recurs.

## Fix round 2 (re-review at the end of `task-r4b-1-review.md`: I-3, M-6, M-7, N-8, N-9)

**Commits** (unpushed):
- e9377c7b fix(calls): data;
- 28865b49 fix(calls): the question's words.

The unpushed migration `20261017212339_calls_outbound.sql` is edited in place again. `call_start`, `send_gate` and `calls_trim` are each re-created from their newest bodies, with grants restated, and no signature changed.

| # | Done | How |
|---|---|---|
| I-3 | Done | The EN311 clause reads `not (coalesce(c.source, '') = 'missed_call' and exists (...After a call...))`, so a consent with no source counts as any consent does. pgTAP has the re-review's two probes. Granted on a form, then revoked by staff with no source: After a call gives **OPTED_OUT**. A staff grant with no source: After a call **sends**, with the other gates passing at the fixture's Wednesday noon. A mutation back to `c.source = 'missed_call'` failed both; then it was restored. |
| M-6 | Done | `call_start` returns `why` with the local time when the contact's zone is known: `after` from the window's end, `sunday` on a Sunday before it opens, else `before`. `askWords` says, for example, "It's 8:30 AM for Ann, before calling hours. Call anyway?", "It's 9:15 PM for Ann, after calling hours. Call anyway?" and "It's 10:00 AM for Ann, on a Sunday morning. Call anyway?". With no zone: "We don't know Ann's time zone. Call anyway?". A closed day as well: "<Business> is closed today, and we don't know Ann's time zone. Call anyway?". Unit tests cover 9 cases. pgTAP checks `why` against the quiet zone's own hour. The integration test checks the reason's words. |
| M-7 | Done | `create index calls_out_live_idx on public.calls (placed_by, created_at) where direction = 'out' and status in ('ringing_agent', 'connecting')`. **EXPLAIN** (a rolled-back run with 20,000 calls, 10 of them live, after ANALYZE, without forcing anything) gave `Index Only Scan using calls_out_live_idx on calls x`, Index Cond `placed_by = … AND created_at > (now() - '00:00:45')`, Heap Fetches 0, Execution Time 0.017 ms. pgTAP pins the index definition and that the check's plan names it (with seq scan off, since the fixture holds a few rows). |
| N-8 | Done | `calls_trim` ends a call out that reached `connecting` 2 hours [A] after it began (answered false when unknown, so the preview stops reading "in progress"). It closes one still `ringing_agent` after 4 hours [A] as `not_connected`. pgTAP covers five rows: ringing at 5 h is closed; connecting at 3 h, answered or not, is ended; ringing at 3 h and connecting at 1 h are left. A mutation back to `not_connected` failed it; then it was restored. |
| N-9 | Done | The quiet-hours check runs only when the client has a texting window (`messaging_settings` found), and catches only `sqlstate 'ZN001'` (a number whose zone cannot be told, with none set). Any other error is raised. pgTAP: a UK number with no zone is asked nothing and rings. |

**Tests (each once):**
- pgTAP `calls_outbound` 89/89 (83 before), `calls` and `text_back` pass.
- Unit, 10 files (calls/words, twilio-voice, twilio-card, conditions, describe, registry, proxy-matcher, admin-client-guard, conversations/words, nav): **469 passed**.
- Integration `calls-outbound` and `connectors-twilio-voice`: **37 passed**.
- typecheck clean; lint 0 errors, 2 warnings (the old ledger mock sources).
- e2e `calls-out.spec.ts` alone, under the lock ("Task R4b-1 fix round 2, lane 1", 21:05 to 21:07): **1 passed**. demo:reset done after.

**Concerns:**
- "Calling hours" are the client's texting window, which ends at 8 pm at the latest. A call between 8 and 9 pm is therefore asked "after calling hours", although TCPA's hours for calls end at 9 pm. The question is the stricter side, and the lawyer packet note stays.
- A contact whose number's zone cannot be told (outside North America) and who has no zone set is never asked; the person calls without a question.

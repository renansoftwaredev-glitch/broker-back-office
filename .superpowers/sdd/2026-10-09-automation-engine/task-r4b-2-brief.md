### Task R4b-2: Calls in the browser — the dialer, tokens, TwiML App provisioning, incoming calls to the browser (Ruling EN257; LANE 1)

**Spec:** `docs/superpowers/specs/2026-10-16-conversations-design.md`, "R4b — calls", item 1 ("Browser") and "Taking a call". The GHL rows are F6 (part), F8 and F13 "Better". Renan: the Call button works both ways and each person picks. R4b-1 shipped ring-my-phone (EN309–EN313); this task adds the browser and makes **Browser**, **My phone** and **Both** real in Settings → My calls.

**Builds on R4b-1:** `user_call_settings`, `call_start` (single signature, `p_anyway`), `call_connect` (once, under a row lock), the `voice/out` route (signature, per-call key hash, then the client's own token from Vault), outcomes and the thread entries. Read `task-r4b-1-report.md` and `task-r4b-1-review.md` first.

**1. The one new dependency (spec):** `@twilio/voice-sdk`.
- Pin an exact version at least two weeks old. 2.18.5 (2026-09-10) qualifies; check npm again and record it in the report.
- Load it only on the client and only when a call starts or the device registers, with a dynamic import, so pages without calls do not pay for it.
- No server-side Twilio library: mint the access token with Node's `crypto`, as an HS256 JWT in the exact shape Twilio's docs give (`grants.voice.outgoing.application_sid`, `incoming.allow`, identity, `iss` = API key SID, `sub` = Account SID, `exp` ≤ 1 h). Verify the shape on Twilio's docs and record the URL.

**2. Provisioning (once per client, on first need):**
- Through the client's own Twilio account (PR1), create one API Key (`POST /2010-04-01/Accounts/{Sid}/Keys.json`) and one TwiML App (`/Applications.json`) whose Voice URL is `appUrl('/api/hooks/twilio/voice/out')` with POST.
- Store `{api_key_sid, api_key_secret, app_sid}` in Vault (`conn_twilio_<client>_voice`), read for one call and never logged.
- Re-provision if Twilio says the key or app is gone.
- Disconnect (Task 26's `disconnectProvider`) deletes both at Twilio when it can, and the Vault secret always; `afterDisconnect` says so.
- Exactly once: two people pressing Call at once on a new client make one key and one app (advisory lock per client, then re-read Vault).

**3. Tokens:** a server action `voiceToken(clientId)`.
- It requires membership of the client, aal2, and the person's mode is browser or both.
- Identity `u<user uuid>-c<client id>`, TTL 1 h [A]. `incoming.allow` is true only when the person's mode includes Browser.
- The token never goes in a URL or a log.

**4. Calling from the browser:**
- The Call button asks "how" only when the person's mode is Both: **This browser** / **My phone**. It remembers the last choice per device, in localStorage behind try/catch.
- Browser flow (no raw number from the browser is ever dialled):
  1. `startCall(…, way: 'browser')`: the same `call_start` gates (DND, closed day and quiet hours via "Call anyway", the one-ringing-call rule) create the `calls` row.
  2. It returns `{callId, key}` (key = the per-call random key; only its hash is stored, as R4b-1).
  3. `device.connect({ params: { call: callId, k: key } })`.
  4. The TwiML App POSTs to `voice/out` with those params. The route verifies the Twilio signature with the client's token and the call key's hash, runs `call_connect` (once), then answers `<Dial callerId=client number record=…><Number url=notice?>contact</Number></Dial>`.
  5. **No Gather** on the browser path: the person is already there (EN310 is for ring-my-phone only).
  - A replay, a wrong key, an unknown call or a `To` param gets 404 and no dial. Test each.
- Controls: **Mute**, **Keypad** (DTMF) and **Hang up**, plus a timer.
  - Mic permission errors say in words how to allow the microphone.
  - No mic, or a denied permission, falls back to offering My phone.
- `Permissions-Policy`: allow `microphone=(self)` and keep everything else as it is. CSP `connect-src`/`media-src`: add exactly the Twilio Voice SDK hosts its docs list (wss and https). Verify the list on Twilio's docs and pin it in the CSP unit test. Nothing wider.

**5. Incoming calls to the browser:**
- Today's inbound `<Dial>` (Task 83) also rings `<Client>` for every team member assigned to this client whose mode includes Browser, alongside the forward numbers, up to 10 [A] identities.
- A member who has the app open has a registered `Device`, so it rings; one who does not just isn't rung. Register the Device in the app shell only for members with Browser mode, refresh the token before it expires, and unregister on sign-out.
- The pop-up shows the caller's name and number, the contact card, the open deal and its stage, with **Answer** and **Decline**.
  - It is an `alertdialog` with focus on Answer, and the ring is announced.
  - Answering in one tab stops the ring in the person's other tabs.
- If nobody answers, the call goes to voicemail as today. One call row per call: the answered leg sets who answered (`answered_by`).
- Recording and the notice follow the number's setting, as for forwards.
- Demo agencies never register a Device and never provision. Their Call button uses the demo path ("demo: not called").

**6. Settings → My calls:** Browser, My phone and Both are all offered (EN309 lifted). Choosing Browser or Both checks the microphone once and explains.

**Data:** one migration (`npx supabase migration new calls_browser </dev/null`):
- `calls.answered_by` (uuid, null) if needed, and `calls.way` ('phone'|'browser');
- the `call_start` arm for `way` (re-created from its NEWEST body, one signature, grants restated);
- the inbound TwiML builder's member list (a definer read: the assigned members with Browser mode for a client; service role only).

**Rules:**
- The client's own Twilio account only. Secrets only in Vault. Every address through `appUrl`. Twilio mocked: integration through the mock server (add Keys.json and Applications.json there); e2e with the SDK mocked by a test-only shim that production refuses, as the other mocks do.
- The `/api` route-list test (EN285) lists any new route.
- The admin-client guard pins any new service-role use, with a reason.
- No AI or tool names in client-facing words. Settings can say "calls in this browser". The Connections page names the provider.
- WCAG: the dialer's buttons are named ("Mute", "Unmute", "Hang up", digits), the call timer is not announced every second, and the incoming dialog traps focus and returns it.
- Hands off lane 2's files (Task 98-4: agency/offer, clients list, audit log, state rules, settings pipelines/fields/connections), except a one-line link if needed.

**Tests:**
- Unit: the JWT shape and expiry (against a fixture built from Twilio's docs), the CSP host list, and the inbound TwiML with `<Client>` identities.
- pgTAP: the member-list read (only assigned Browser-mode members of that client; service role only) and the `call_start` `way` arm.
- Integration against the mock:
  - provisioning makes one key and one app under two concurrent first calls;
  - `voice/out` with the browser params dials once; a replay, a wrong key or a `To` param never dials;
  - inbound `<Dial>` includes the right `<Client>`s;
  - Disconnect deletes the key and app.
- e2e (SDK shimmed): Both asks how; a browser call shows the dialer with Mute, Keypad and Hang up; an incoming call shows the pop-up with the deal, and Answer and Decline work; axe; 390 with no sideways scroll.

**Gate, run each once:**
- db reset, then seed:packs, then demo:seed
- test:db
- unit
- int (verbose to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for conversations, calls, calls-out, settings and navigation, plus csp
- demo:reset

Every full suite takes the EN292 lock.

**Report:** LEDGER\task-r4b-2-report.md, with:
- the Twilio doc URLs checked (Access Token, Voice SDK hosts, Keys, Applications, `<Client>`);
- the SDK version and date;
- screenshots at 1440 and 390 in LEDGER\design\built\r4b-2\;
- the commits and the counts;
- what still needs a real-Twilio check.

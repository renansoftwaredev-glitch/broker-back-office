1. **Spec Compliance:** ❌. One requirement fails on a real Twilio account: the voicemail id is never stored (C1), so the "voicemail 0:42" timeline line and voicemail playback never appear outside the mocks. Everything else in the brief and carries 1–10 is built. That includes no text after a call, EN142–EN145, the Deleted-client answer, privacy in logs and the access-checked, size-capped and time-limited voicemail route.
   ⚠️ Could not verify:
   - That Twilio's media endpoint accepts the Auth Token (verify row 57). This stays a go-live check.
   - That `<Number statusCallbackEvent>` behaves as I1's fix assumes. It is not in task-83-verify.md, so check the NUM page first.
   - That pack v4 has reached no shared or staging database (the template was added to v4 in place).
   - How often Twilio sends the Dial `action` when the caller hangs up (row 17, NOT FOUND).

   I read the diff in four passes: the migration and the send gate; the voice route and voice.ts; the actions, UI and loaders; then the tests. Checks outside the diff, one per named risk:
   - Diffed `send_gate` against `20261013100629_resend.sql`. Nothing later redefines it.
   - Read the `enrollments_one_live` index and the `after_end` re-entry rule.
   - Read the recording-callback rows in task-83-verify.md.
   - Read `providerFetch`'s timeout and logging.
   - Read how the integration test sends the recording callback.

2. **Strengths.**
   - `send_gate` is copied from its newest body (`20261013100629_resend.sql`) with exactly three changes:
     - `'voice'` is accepted;
     - gate 1 also checks for a live `from_call` run;
     - check 4b reads `p_channel = 'email'`.

     The revoke is restated as in resend.sql, and every other gate is identical.
   - The stricter gate 1 cannot reach texts in runs that a call did not start. It looks only at a live run (active, paused or failed) of the same workflow for the same contact. `enrollments_one_live` allows one live run per (workflow, subject), so for contact-subject workflows that run is the current one. It applies only when `p_channel = 'sms'`, and the pgTAP test shows a later run texts again once the call run ends.
   - `call_record` is idempotent by `(client_id, provider, provider_call_id)` and builds the row from whichever callback arrives (EN144):
     - it locks the row;
     - "answered" stays true once set;
     - `call.missed` fires only on null → false with a contact;
     - the timeline line is written once;
     - a Deleted client gets null and nothing written.
   - The definers are postgres-owned with an empty `search_path`, and only the service role may run them; the pgTAP file checks both. The earlier voice address is kept in a private table with no API role (EN143/EN59), and the audit uses ids only.
   - The voice route is careful:
     - the body is capped at 64 KB;
     - exactly one number must match;
     - the AccountSid must match before the signature is checked against that client's own token;
     - every refusal is a uniform 403;
     - logs hold only `{code, clientId, step}`;
     - TwiML is XML-escaped and uses a named standard voice;
     - `voiceFallbackUrl` is set for the inbound step only, and there is no `callerId` or `answerOnBridge` promise.
   - The voicemail route reads the call with the member's own session, so RLS (access plus aal2) decides, and returns 404 before Twilio is asked. Downloads stop at 10 MB and 20 s, and the fetch's signal covers the body too. Responses are no-store and nosniff, never redirect, and expose no Twilio URL. The "still being processed" words follow EN142.
   - `setNumberVoice` refuses numbers on an app or trunk with the ruling's sentence and restores the earlier setup rather than blanking it. If the database refuses after a switch-on, the old setup is put back. Attaching a number reads `voice_url` back (EN143).
   - Carry 1 is honoured: no `send_sms` step, `call: true` on the trigger, and `publish-check.ts` untouched. The template's after_end re-entry plus the 20-minute wait gives one alert per caller per 20 minutes, and an integration test proves it.
   - The `{{event.caller}}` deviation is right: a new caller has no first name, and an empty placeholder would fail the step. The `core` connector deviation is right too, since Twilio is a card and not a step connector.

3. **Issues**

   **Critical**

   - **C1. The recording callback is always refused, so no voicemail is ever stored on a real account.**
     - Where: `src/app/api/hooks/twilio/voice/[step]/route.ts:50` (`if (!E164.test(params.To ?? "")) return refused();`), which runs before the `recording` step (`:102-106`).
     - What: Twilio's `recordingStatusCallback` does not send `To`. It sends AccountSid, CallSid, RecordingSid, RecordingUrl, RecordingStatus, RecordingDuration, RecordingChannels and RecordingSource (task-83-verify.md row 27). The route finds the client only by `To`, so every real recording callback gets a 403 and `voicemail_ref` stays null.
     - Effect: no "Missed call, voicemail 0:42" line and no playback. The brief's usability acceptance ("a member plays a voicemail with one click") fails in production.
     - Why the tests pass: they add a `To` that Twilio never sends (`tests/integration/connectors-twilio-voice.test.ts:217` and `:329`), and the e2e seeds `voicemail_ref` directly.
     - Fix: for steps whose request has no `To` (at least `recording`), find the client by the call instead: `calls` where `provider = 'twilio'` and `provider_call_id = CallSid`, exactly one row. Then keep the same AccountSid and signature checks against that client.
     - Test fix: send only the fields in row 27, and add a test that a `recording` request without `To` stores the RE id.
     - Optional: a REST fallback that lists recordings by CallSid (verify item 1), for a callback that never arrives.

   **Important**

   - **I1. A call that was answered can raise a false missed-call alert. The cause is likely the common case where the caller hangs up first, not a rare race.**
     - Where: `route.ts:107-112` (`status` always sends `answered: false`) together with `supabase/migrations/20261013131014_calls.sql:120,133`.
     - When the forward phone hangs up first, the order is safe. The Dial ends, `after` runs and returns `<Hangup/>`, and only then does the call end and `status` arrive.
     - When the caller hangs up first, which is very common, the session ends at once. Two outcomes are possible:
       - Twilio does not send `action` at all (row 17 is NOT FOUND). Then every such answered call is recorded as missed.
       - Twilio sends `action` and `status` together. Then the two requests race through the same lookup, signature check and `call_record` path, and the row lock serialises them in either order. If `status` wins, `call.missed` fires; the later `after` flips the row to answered, but the alert and call-back task are already made.
     - Today the cost is a false alert and a false task. Once text-back is allowed, it would text a caller who was answered.
     - EN144 asks for "final status plus DialCallStatus when present"; the current code decides from `status` alone whenever `status` lands first.
     - Cheap fix: mark the call answered when the forward phone picks up. Add `statusCallbackEvent="answered" statusCallback="<voice/leg>"` to each `<Number>` in `voiceAnswer` (`voice.ts:53`). Add a `leg` step that finds the parent call by `ParentCallSid`, using C1's lookup by call id, then checks AccountSid and the signature and calls `call_record({answered: true})`. The answer arrives seconds or minutes before the end, so only a call that ends within milliseconds of being answered could still race.
     - Verify `<Number statusCallbackEvent>` on the NUM page first; it is not in task-83-verify.md. Add an integration test: answered leg, then `status` before `after`, then expect no `call.missed`.

   **Minor**

   - **M1. Gate 1 can block other runs of the same workflow when the subject is not a contact.**
     - Where: `20261013131014_calls.sql:258-262`.
     - For workflows whose subject is an opportunity, appointment or invoice, several live runs of one workflow can share a contact. A `from_call` run on deal X then blocks texts in a sibling run on deal Y for the same contact.
     - This fails safe (it over-blocks) and is rare. A `ponytail:` comment naming the ceiling is enough until the gate receives the run id.
   - **M2. EN32b reaches further than the report says.**
     - Where: `20261013131014_calls.sql:204-216`.
     - The inheritance follows every event a call-started run causes, not only "Add to another workflow". A tag, field or deal step in a call workflow also marks downstream runs as `from_call`.
     - This fits the parked lawyer question, so no code change is needed. Say it in the report and in the plan's EN32b line so a later task does not mistake it for a bug.
   - **M3. The gate now takes `'voice'`, but quiet hours apply to texts only.**
     - Where: `20261013131014_calls.sql:321`, where `quiet_until` runs only when `v_sms`.
     - Telemarketing quiet hours (TCPA 8 am to 9 pm) apply to calls too. Nothing calls the gate with `voice` yet.
     - Add a Carry for the outbound-call task (inbox #3): voice must meet quiet hours, and perhaps a voice consent rule.
   - **M4. Members never see the voicemail error words.**
     - Where: `src/components/contact-sections.tsx` (the `<audio src=…>` element).
     - The `<audio>` element shows nothing for a 503, 409 or 502, so "The voicemail is still being processed. Try again in a minute." never reaches the member; the player just fails silently.
     - Fix: add a plain link beside the player ("Open the voicemail"), or a short line saying a new voicemail can take a minute.
   - **M5. Pack v4 was edited in place.**
     - Where: `packs/shared/workflows.json`.
     - This is acceptable only if v4 has reached no shared or staging database (⚠️ above). If it has, bump the version.
   - **M6. Disconnect puts Twilio's calls back before the disconnect is allowed.**
     - Where: `src/lib/actions/connections.ts`, `disconnectProvider`.
     - `restoreCalls` runs before `connection_disconnect`. If that rpc refuses (for example aal1), Twilio already has the old setup while the rows still say calls are on. The implementer named this.
     - Fix: move `restoreCalls` after a successful disconnect. The kept setup must be read first, since the rows go with the connection.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The SQL, the re-created gate, the privacy measures and the access control are sound. But on a real Twilio account no voicemail id is ever stored (C1), and the missed-call signal depends on callback order in the common case where the caller hangs up first (I1). Both fixes are small and can share one lookup of the call by its Twilio id.

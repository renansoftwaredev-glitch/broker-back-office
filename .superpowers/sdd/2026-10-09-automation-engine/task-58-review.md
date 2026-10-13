1. **Spec Compliance:** ❌. One carry is not met. Carry 8 says "a retry after 24 h is not attempted". The guard for that runs only when a transient failure is being classified. It does not run at send time, so a step can still send again under an expired key (Critical 1). The `connection.connected` audit in the brief is missing from the usual connect flow (Important 1). Everything else in the brief, the carries and EN137–EN140 is built or was changed for a good reason, and I accept the report's deviations 1–10: account_ref holds the From address, there is no PRESETS.resend and no secret paste, the key comes from the step, `undelivered` is new, and the bounce block is an address suppression.
   ⚠️ Not verified:
   - I did not re-run any suite, so the report's pass counts are its own.
   - Real Resend behaviour is untested. Unknowns: what Resend answers for a wrong key (401, 403 `invalid_api_key` or 400), the shape of `capabilities.sending` on a `partially_verified` domain, and when the monthly quota resets. The last two are marked [A].
   - I did not run the e2e or axe checks.
   - I read the diff in passes: the migration and pgTAP first, then the engine (step, errors, webhooks), the connector and route, the actions, the UI, and last the tests. Outside the diff I made one focused check per named risk.

2. **Strengths.**
   - **send_gate.** It was re-made from its newest body (20261013045153_contact_dnd.sql). I diffed the two bodies: the only changes are `v_email`, the email added to the existing select, and check 4b. The revoke is restated.
   - **resend_event.** It is a postgres-owned definer with `search_path=''`, executable by service_role only. It writes nothing for a Deleted client (EN100). It locks the message by client, provider and provider_id, so another client's email reads as `unknown`. It dedupes on the svix-id through `engine_event_add` before any write. Status only moves forward. `private.email_suppressions` and `email_hash` are closed to every API role. The pgTAP test covers each of these points (24 tests).
   - **Webhook route.** Body reading is capped at 64 KB, using content-length and a streamed count. The public id is checked by shape, the endpoint must be `preset 'resend'` and inbound, and a Deleted client gets 200 with nothing written. The Svix signature (`svix-*` aliases, the base64-decoded `whsec_` key, 5-minute window, injectable clock, constant-time compare) is checked against this endpoint's own Vault secret before any parse or write. Logs hold only a code and the client id. Responses are `no-store`.
   - **Secrets.** The key goes to Vault only and is read per call. It never appears in the answer, logs or errors (`resendFailed` logs only the code), and the integration test checks the console for the key and the signing secret after every test. The audit payload is provider only.
   - **Resend errors.** They are mapped by error name: EN137 key words, three kinds of 429, 409 in-flight treated as not reached, and 409 reused key treated as final.
   - **Shared rate-limit release (the named risk).** For Gmail, Twilio and GHL the answer is no: it cannot re-send a message whose outcome was unknown or already sent.
     - `engine_hold` with `p_release` deletes only a step_run that is `started` under the current lease (EN38), so only the try that was just refused is freed.
     - The rate_limit class comes from a received 429. `providerFetch` never retries inside a call, so a 429 means that request was refused.
     - The `RATE_LIMIT` reason was already freed by itself before this change, so Twilio's and GHL's 429s behave as before. Only `GMAIL_DAILY_LIMIT` and the two Resend quota codes change, and those are refusals too.
     - Earlier unknown outcomes are finished `unknown` (not `started`), so they are never freed.
     - The fix is real: before it, a Gmail daily-limit hold left the step begun, and the next claim marked it interrupted.
     - The one exception is Resend: release combined with the 24-hour key life leads to Critical 1.
   - **Idempotency key per step.** Using `trifecta-step-<run>-<node>-<visit>` instead of the message id is right: a refused try is released, so the next try makes a new message row. Unsubscribe link tokens are fixed per contact (`linkToken` is ids plus an HMAC), so the body repeats exactly across tries. Staff notices and the digest pass no key, so no two recipients share one.
   - **UI.** Records are shown exactly as returned, each with its own Copy button and a live-region confirmation. The key field is a password field that is cleared after every try. The disconnect confirm handles focus. Resend endpoints are hidden from Webhooks and refused by `/api/hooks/in/` and by `adminEndpoint`.

3. **Issues**

   **Critical**
   - **C1. A Resend send can go out twice after 24 hours.** In `src/lib/automation/step.ts`, the 24-hour check (line 805) runs only inside the `transient` branch of `providerFailed`, when the next ladder rung is computed. The send itself (line 904) uses the same step key with no check of how old that key is.
     - **How it happens:** after a reached, unclear try (timeout, 5xx, `RESEND_NETWORK`, or `RESEND_ANSWER_INVALID` on a 200), the step is released. The next try runs the send window, the gate and the provider again. Any of these holds can push it past 24 hours, after which it sends under the same key with no further check:
       - a `SEND_WINDOW` hold (try 1 times out at 16:59 on a Friday, the window opens again Monday at 09:00);
       - a gate `CLOSED_DAY` hold;
       - a `CONNECTION_INVALID` wait of up to 72 hours after a 401 or 403;
       - the rate_limit ladder (rungs up to 24 hours);
       - a `RESEND_MONTHLY_QUOTA` hold (weeks), which is now released.
     - **Result:** Resend has dropped the key by then (verify rows 22–23). If try 1 was delivered, the contact gets the email twice. This breaks carry 8 and the "never re-sent automatically on a lost outcome" rule.
     - **Fix:** check at send time, not when the failure is classified.
       - Record when the step's key was first used on a try that reached Resend. Today `first_failed_at` is set only for TRANSIENT, CONNECTION_INVALID and GATE_ERROR. Use a field that is set whenever a reached try fails under `idempotent_key`, for example `wait.key_first_at` written by the transient hold.
       - In `sendMessage`, before `email.send` for Resend: if that time is more than `IDEMPOTENCY_KEY_MS` minus a margin ago, finish the step `unknown` and move to the next node instead of sending.
       - Add a unit test: a reached 500, then a SEND_WINDOW or CLOSED_DAY hold of more than 24 hours, then the next claim. Expect no `email.send` call and the step finished `unknown`.

   **Important**
   - **I1. The usual connect flow is never audited.** In `src/lib/actions/connections.ts:1213`, the brief asks for the `connection.connected` audit (provider only). The trigger `connection_connected_audit` (20261012050308) fires only when an update writes `connected_by` and the status is `connected`.
     - `connectResend` writes `connected_by`, but a new domain is `pending` at that point, so nothing is audited.
     - `checkResendDomain` moves the connection to `connected` without writing `connected_by`, so nothing is audited there either.
     - **Result:** the normal first connect (Connect, then Check again until Verified) leaves no audit row. Only a reconnect to an already verified domain is audited.
     - **Fix:** in `checkResendDomain`, when the stored status was not `connected` and `view.sendable` is true, add `connected_by: userId` to that update. Add one integration assertion that the audit row exists after the pending-to-verified path.

   **Minor**
   - **M1. A reused key is marked failed instead of unknown.** In `src/lib/connectors/resend/client.ts:26`, `RESEND_KEY_REUSED` (409 `invalid_idempotent_request`) has a 4xx status, so it is classified `permanent`: the step is `failed` and the step's on_fail path runs (a task or a stop). The run log's own words for it (describe.ts:168) say "may have gone out". Fix: finish it `unknown` and move to the next node, as for any lost outcome.
   - **M2. Some 403 keys get the wrong message.** In `src/lib/connectors/resend/spec.ts:27` and `client.ts:24`, EN137 says any 403 should read "This key is turned off in Resend." A 403 with a name other than `restricted_api_key` or `suspended_api_key` (for example `invalid_api_key`) falls through to "Resend did not answer. Try again in a minute." That is misleading for a bad key. Fix: `if (status === 403) return "This key is turned off in Resend."` in `keyWords`. The `validation_error` case is already handled before this, as `RESEND_DOMAIN_TAKEN` and `RESEND_DOMAIN_NOT_VERIFIED`.
   - **M3. Events for unmatched emails are dropped.** In `supabase/migrations/20261013100629_resend.sql:199`, an event whose email id matches no message answers 200 and records nothing. This happens when the step ended `unknown` (no provider_id) or the message row was removed by retention. A spam complaint about such an email then does not revoke marketing consent. Fix: for `email.complained`, when no message matches, also match the contact by `p_to` (or its hash) within the client.
   - **M4. The Resend route ignores the enabled flag.** `src/app/api/hooks/resend/[publicId]/route.ts:26` does not read the endpoint's `enabled` flag, which `/api/hooks/in/` does. Today no page can switch it off, so this does no harm now; reading `enabled` keeps the two routes consistent.
   - **M5. Known, acknowledged limits.** The domain list reads only its first page. `dmarcProblem` cannot fire while the From address must be on the verified domain. Both are noted in the report, and both are fine for now.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The connector, the webhook security, the secret handling and the SQL are solid, and the shared release fix is safe for Gmail, Twilio and GHL. But the 24-hour key guard is checked only on the failure path, so holds that are common in normal use (send windows, closed days, reconnects, quotas) can make Resend send the same email twice. The usual connect flow also writes no `connection.connected` audit.

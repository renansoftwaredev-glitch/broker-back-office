# Task R4b-2 review: calls in the browser (the dialer, tokens, the calling key and app, calls in to the browser) (lane 1)

Package `846b337e..d6221120` (5 commits, feat/automation-engine, unpushed). Migration `20261018012623_calls_browser.sql`.
Reviewer: opus, 2026-10-17. No code edited, nothing committed. No Playwright (EN292: lane 2 holds the lock); focused runs only.

**Spec: MET, except one point the brief itself got wrong (I-1).** The brief prescribes the identity `u<user uuid>-c<client id>` and asks
for the token "in the exact shape Twilio's docs give". Twilio's docs allow only letters, digits and underscores in a Voice identity. A
hyphen breaks calls in and out. Everything else in the brief is built.
**Quality: Needs fixes** (0 Critical, 1 Important, 7 Minor, 9 Nit).

## What I ran (553xx, HEAD d6221120)

- **pgTAP:** `calls_browser`, `calls_outbound` and `calls` pass, **186/186** across the 3 files.
- **Unit**, 10 files, **182/182**:
  - `tests/unit/calls/*`;
  - `twilio-voice`, `twilio-card` and `next-config`;
  - `admin-client-guard`, `describe` and `proxy-matcher`.
- **Integration:**
  - `calls-browser` and `calls-outbound`: passed (18 tests).
  - `connectors-twilio`: the first run failed in setup (the CLI), and two runs alone gave 32/34. The same two Task 89/92 health-count tests failed both times, on a 5 s poll at 99% CPU; they passed in the gate. They are not this task's code (see the end).
- **The live catalog:**
  - `call_start(bigint,bigint,bigint,text,boolean,text)` is the only `call_start`. It is a definer owned by postgres, with `search_path=""`. EXECUTE goes to postgres and authenticated only.
  - `call_browser_members`, `call_voice_claim` and `call_voice_store` are definers owned by postgres, with `search_path=""`. EXECUTE goes to postgres and service_role only.
  - `private.twilio_disconnected` is a definer with `search_path=""`, and only postgres can execute it.
  - `private.voice_leases` has RLS on and no ACL, so no API role can reach it.
  - `calls.way` and `calls.answered_by` are nullable. The newest migration applied is 20261018012623.
- **Newest bodies, each extracted and diffed:**
  - `call_start` against 20261017212339. Only the intended lines differ: the `p_way` parameter, the 22023 check, the phone/browser branch with CL009, the `way` column in the insert, and the cell only in the phone answer. The reach, the CL008 lock and window, CL003, the key check, CL004, the gate, "Call anyway", the ask and the demo paths are byte-identical.
  - `private.twilio_disconnected` against 20261013071004 (its newest body; nothing later re-creates it). The only change is the 3 added lines.
- **A probe, rolled back.** I made a client with a Twilio connection, a `conn_twilio_voice_<client>` secret and a lease, then deleted the client: 0 secrets and 0 leases were left. So the purge's cascade drops the new secret through `twilio_disconnected`.
- **Twilio pages read again:**
  - https://www.twilio.com/docs/iam/access-tokens
  - https://www.twilio.com/docs/voice/sdks/javascript/twiliodevice
  - https://www.twilio.com/docs/voice/sdks/javascript/twiliocall
- **The installed SDK** (2.18.5): I read `regions.js`, `constants.js`, `device.js` and `peerconnection.js`. `npm view @twilio/voice-sdk time` gives 2.18.5 on 2026-09-10T23:05Z, 37 days old.

## Focus answers

### 1. Toll fraud: holds. Nothing makes Twilio dial a number the browser chose.

- **What the browser can send.** The TwiML App's Voice URL is `voice/out` with no query. The browser path takes `call` and `k` from the form only. The answer can only be the `<Dial>` that `call_connect` returns, and that dials the contact's stored phone. No form field is ever used as a number.
- **The checks, in order (`voice/out/route.ts` 58–125):**
  1. The id and key are checked by format.
  2. One lookup of the call out by id.
  3. The key's sha-256 is compared in constant time.
  4. The client must not be in Deleted, and the AccountSid must match. Each of these refusals is the same 404, and nothing has been read yet.
  5. The call's `way` must be `browser`.
  6. `From` must parse as `client:u<placed_by>-c<client_id>`.
  7. Any non-empty `To` gets 404.
  8. Only then is the client's own Auth Token read, and the signature checked over `browserAppUrls().voice`. A bad signature gets 403.
  9. Then `call_connect` runs once, under the row lock. A replay gets null, so 404.
- **The cross-paths are closed:**
  - A phone call's key cannot use the browser path (`way !== "browser"`).
  - A browser call's key cannot use the press-1 path (`!browser && part !== "notice" && way !== "phone"`).
  - `notice` is allowed for either way, and it still needs `connecting` and a Twilio signature over that call's own address.
- **Tokens.** Twilio itself refuses an expired token or another account's token, so neither reaches the route. Another person's valid token on the same client carries their identity in `From`, so it gets 404 (tested). A token for another client points at that client's App and account, so the AccountSid and identity checks refuse it.
- **The integration test covers:**
  - 403 for a bad signature;
  - 404 for a `To`, a wrong key, another person's identity and an unknown id, with the row still `ringing_agent` after all of them;
  - 200 with the exact Dial, then a replay gets 404;
  - a phone call's key through the browser path gets 404;
  - after `browserCallFailed`, Twilio's request gets 404.
- **The App's StatusCallback** (`status?way=browser`) can only close a browser call out found by its CallSid, and it is signed over that address.
- **What is not new.** The contact's number may be any E.164 a member saved (R4b-1 already dials it). Twilio's geo permissions on the client's own account bound it, as before.

### 2. Tokens: right shape except the identity (I-1)

- **Header:** `{typ:"JWT", alg:"HS256", cty:"twilio-fpa;v=1"}`, exactly as the page says.
- **Payload:**
  - `jti` is `SK…-<16 hex>`, `iss` the key SID, `sub` the Account SID, then `iat`, and `exp = iat + 3600`.
  - The grants are `identity`, plus `voice.incoming.allow` and `voice.outgoing.application_sid`. That is the page's nesting, without the mobile-only `push_credential_sid`.
- **The signature** is HMAC-SHA256 with the API key's secret, base64url with no padding. The unit test pins it, and the integration test verifies each token with the stored secret.
- **The identity is wrong (I-1).** Both Twilio pages say: "The `identity` may only contain alpha-numeric and underscore characters. Other characters, including spaces, or exceeding the maximum number of characters, will result in not being able to place or receive calls" (121 at most). `u<uuid>-c<id>` has five hyphens. The mock and the stand-in cannot catch this.
- **The gate** (`voiceToken`), in order:
  1. The client read with the member's own session. `clients_select` is `accessible_client_ids()`, which means membership, aal2 and not Deleted.
  2. The person's own `user_call_settings` row (RLS and aal2) must be browser or both.
  3. A demo agency is refused.
  4. Only then come the client's credentials and the key and app through scopedDb.
  - The integration test proves the three refusals reach neither Twilio nor Vault.
- **`incoming.allow`** is `takesBrowserCalls(mode)`. That is always true at that point, because other modes are refused before minting. So it is true only for Browser and Both, as asked.
- **Never in a URL or a log.** The token is the server action's answer body and stays in the provider's closure. It is never put in storage or an address. The one log line holds `{code, clientId}`. The integration test checks after each test that no log holds a token, a key secret, an Auth Token or a call key.
- **Two Twilio checks per token: acceptable** (see ruling 4). A token is made:
  - once per tab when the client's layout mounts (not on each page of that client; the layout persists);
  - once an hour (`tokenWillExpire`);
  - for a first call with no Device yet.
  The GETs are free. The only cost is a few hundred ms before registration. They are also the only way to notice a key deleted in the Console. M-3 uses the same GET to fix a stale Voice URL.

### 3. Provisioning: one key and one app per client holds; one race at Disconnect (M-1)

- **`call_voice_claim`:**
  - It takes `pg_advisory_xact_lock(hashtextextended('call_voice:'||client,0))`.
  - It drops a gone key's secret only when `api_key_sid` matches `p_gone`, so another request's newer pair is never dropped.
  - It re-reads Vault and answers `ready` when the secret is there, and `busy` while another request's lease is live.
  - Otherwise it upserts the lease and answers `mine`.
- **`call_voice_store`** takes the same lock. It stores only while the caller holds the lease and the client still has a Twilio connection, then deletes the lease.
- **A request whose lease ran out** (more than 60 s at Twilio) and was taken over is refused at store. It then deletes its own key and app at Twilio. So under concurrency there is exactly one stored pair, and at worst a short-lived extra pair is deleted.
- **Proof:** the integration test (two concurrent tokens give 1 key, 1 app and 2 POSTs) and pgTAP (mine, busy, the holder again, holder-only store, an expired lease taken over, no store without a connection).
- **Secrets:**
  - The pair is stored through `connection_secret_store` and read through `connection_secret_read` (Vault), once per token, never cached or logged.
  - The key secret comes only from Twilio's create answer.
  - `make()` deletes the key if the app create fails.
- **Re-provisioning:**
  - Only a 404 counts as gone. Any other failure keeps the pair.
  - A gone pair has its remains deleted at Twilio, the secret dropped by `p_gone`, and a new pair made. The integration test covers this.
- **Disconnect:**
  - `tellProvider('twilio')` → `removeVoiceApp` deletes both at Twilio, best effort; a 404 counts as done.
  - Then `connection_disconnect` deletes the row. `twilio_disconnected` drops the voice secret and lease in the same transaction, so Vault always loses it.
  - The integration and pgTAP tests cover both parts.
- **The Vault name `conn_twilio_voice_<client>` is consistent:**
  - it passes `connection_secret_name_check` (`^conn_[a-z][a-z0-9_]{0,39}_<id>$`);
  - no provider is named `twilio_voice`, so it cannot collide with `delete_connection_secret`'s `conn_<provider>_<id>`;
  - the purge cascades `clients → connections`, which fires `twilio_disconnected` as postgres (my probe above).
  - Go-live §4's block does not include a Twilio connection or this name, so the hosted check does not exercise the new delete (N-5).
- **The gap (M-1).** `twilio_disconnected` does not take the `call_voice:` lock. A store can commit its secret after the trigger's delete ran in a concurrent transaction. The secret then stays with no connection row, and a later purge never removes it (details below).

### 4. Calls in

- **`call_browser_members`:**
  - Its reach rule is `private.client_ids_of`, read from the client's side: the agency's owners and admins, and its assigned staff (assignments cascade with membership). A client in Deleted gets nobody.
  - It is filtered to browser or both, ordered by user id, limited to 10, and executable by service_role only.
  - pgTAP covers: unassigned and phone-only people left out, another client and agency, the cap, Deleted, and 42501 for members.
- **The Dial.** `voiceAnswer` caps the `<Client>` nouns at `10 − forward numbers`, so the Dial has 10 nouns at most. Each `<Client>` has `statusCallbackEvent="answered"`, an escaped `<Identity>` and the numeric `contact` parameter. With no forward number and no browser, the caller still goes to voicemail (tested).
- **`answered_by`** is set once (`is answered_by null`), from the leg's `To` = `client:u…-c<this client>`. Recording and the notice follow the number's setting, as for forwards.
- **"Rung only on the client whose pages they have open": right for now, with the cost stated, but the words promise more (M-5).**
  - Each client is its own Twilio account (PR1), and a Device is registered against one account's token.
  - Ringing an agency owner for every client would need one Device, one socket and one token (two GETs) per client.
  - So per client is the only cheap design. An owner working in client A is not rung for client B; B's forward numbers and voicemail still take the call.
  - This is a deviation from the brief's "register in the app shell" (deviation 10) and needs Renan's ruling.
  - The settings words say calls ring "while the app is open", which is not true (M-5).

### 5. CSP and Permissions-Policy: holds

- `connect-src` gains exactly the 9 `wss://voice-js.<edge>.twilio.com` hosts (roaming plus the 8 edges), `https://eventgw.twilio.com`, `https://eventgw.{au1,ie1,us1}.twilio.com` and `https://sdk.twilio.com`.
- `media-src 'self' https://sdk.twilio.com` covers the SDK's `new Audio(soundUrl)` fallback.
- **Checked against the installed SDK:**
  - `createChunderEdgeURI` = `voice-js.${edge}.twilio.com`;
  - `createEventGatewayURI` = `eventgw.${region}.twilio.com`;
  - `SOUNDS_BASE_URL` = `https://sdk.twilio.com/js/client/sounds/releases/1.0.0`;
  - remote audio uses `srcObject` (CSP does not apply);
  - the `-ix` edges are for Interconnect customers only.
- Only the app's pages get these hosts; the private links are unchanged.
- `Permissions-Policy: microphone=(self)` is the only new header. The unit test pins the list, `media-src` and the header.

### 6. SQL: holds (see What I ran)

- The definers have `search_path=''` and the grants are restated. There is one `call_start`.
- The R4b-1 gates apply to the browser path, because the way branch sits between CL003 and CL004 and everything after it is unchanged:
  - DND, the owner's pause and a revoked call consent are refused by `send_gate`;
  - EN312 "Call anyway" skips only the closed day;
  - the EN313 ask works, and the CallButton keeps `way` for "Call anyway";
  - the CL008 lock and 45 s window run before the way branch, so they apply to browser calls (pgTAP).
- `browserCallFailed` changes `answered` from null to false, so the preview trigger fires and the thread does not stay on "starting".

### 7. The dependency: holds

- `"@twilio/voice-sdk": "2.18.5"` is exact (`.npmrc` save-exact), 37 days old and the newest.
- It is loaded only by `loadDevice()` (`await import(...)`), inside `ensure()`. That runs on registration, or on the first browser call.
- The stand-in is read only when `process.env.NODE_ENV !== "production"`. Next inlines that at build time, and the report's grep of `.next/static` found no `__voiceShim`.
- `src` never imports `tests/e2e/voice-shim.ts`, and the unit test pins both branches.

### 8. The UI: mostly holds; see M-2, M-4, M-7 and the Nits

- **Dialer:**
  - The section is named "Call in this browser".
  - The buttons are "Mute"/"Unmute", "Keypad" (`aria-expanded`, `aria-controls`), "Hang up", and 12 digits named by the digit. The icons are `aria-hidden`.
  - The timer is `role="timer"` (implicit `aria-live="off"`), so it is never announced each second.
- **The incoming pop-up:**
  - It is a native modal `<dialog role="alertdialog">`, labelled and described.
  - `showModal()` makes the page inert, which is the trap. Focus starts on Answer, and focus goes back to where it was on close.
  - Escape declines.
  - The ring is said once in a polite sr-only status.
- **Both asks how.** A labelled group; the last choice on this device is first and focused, kept in localStorage behind try/catch.
- **390.** The call-how and My calls screenshots fit. The dialer fits, but it covers the bottom of the page, including the sticky "Send a message" bar (M-7).
- **The stale line.** "Calling (312) 555-0111 in this browser." stays after the call ends (M-4). The incoming-390 screenshot still shows it under the pop-up.

## Findings

### Important

**I-1: The browser identity has hyphens, which Twilio does not allow** (`src/lib/calls/token.ts` `voiceIdentity` and `ADDRESS`).
- Twilio's Access Token page: "Voice tokens may only contain alpha-numeric and underscore characters."
- The Device page: "The `identity` may only contain alpha-numeric and underscore characters. Other characters, including spaces, or exceeding the maximum number of characters, will result in not being able to place or receive calls" (121 at most).
- `u<uuid>-c<id>` holds five hyphens. On real Twilio, calls in and out in the browser may both fail. The mock and the stand-in cannot show it, and the report's concern 1 does not list it.
- The brief prescribed this form, so this is a brief defect too. It needs a one-line ruling note.
- **Fix (about 6 lines plus tests):**
  - `voiceIdentity = (u, c) => \`u${u.replaceAll("-", "")}_c${c}\`` (53 characters at most).
  - `ADDRESS = /^client:u([0-9a-f]{32})_c([1-9][0-9]{0,17})$/`. `identityOf` puts the hyphens back (8-4-4-4-12) before comparing with `placed_by`, and with `answered_by`'s uuid.
  - Update the unit test (`token.test.ts`, plus a pin that the identity matches `^[A-Za-z0-9_]{1,121}$`), the integration test (`browserFields`, `Caller`, the `client()` Dial expectation, the leg's `To`) and the e2e stand-in's From.
  - Add it to the go-live checks: a real call each way with this identity.

### Minor

**M-1: A Disconnect racing a first provisioning can leave the voice secret in Vault for good** (`twilio_disconnected`, `call_voice_store`).
- The store checks "the client still has a Twilio connection" under the `call_voice:` lock. The connection delete's trigger does not take that lock. Under READ COMMITTED this can happen:
  1. The store sees the row.
  2. Disconnect deletes the row, and its trigger deletes no secret (none is committed yet).
  3. Both commit.
- The result is a `conn_twilio_voice_<client>` with no connection row. The purge then removes nothing for it, because only the connection delete removes that name. The key and app also stay in the client's account, because `removeVoiceApp` read Vault before them.
- **Fix:** one line in `twilio_disconnected` (the migration is unpushed, so an in-place edit is allowed): `perform pg_advisory_xact_lock(hashtextextended('call_voice:' || old.client_id, 0));` before its `delete from vault.secrets`.
  - Either the store commits first, and the trigger's next statement sees and deletes the secret;
  - or the store waits for the Disconnect's commit, then finds no connection and refuses, and the app deletes its pair.
- A Twilio-side orphan from a provisioning between `tellProvider` and the row delete stays possible. That is acceptable: the secret is gone.

**M-2: Leaving the client's pages ends a live browser call with no warning** (`phone.tsx` 105–109, the client layout).
- PhoneProvider lives in `clients/[clientId]/layout.tsx`, and its cleanup calls `device.destroy()`. Any in-app navigation to agency pages or another client hangs up the call. `closeProtection` covers only a reload or closing the tab.
- **Fix, smallest:** while `live`, the dialer says "Leaving this business's pages ends the call."
- **Better (carry):** lift the provider to the `(app)` layout and keep a live call's Device until it ends.

**M-3: The App's Voice URL and StatusCallback never follow an APP_URL change** (report concern 2).
- Every token already GETs the App (`present`). Compare the answer's `voice_url` and `status_callback` with `browserAppUrls()`. When they differ, POST the two fields to `Applications/{AP}.json`. That is about 8 lines and one integration case.
- Otherwise a domain change sends every browser call to the old domain until someone disconnects.

**M-4: The Call button's "Calling … in this browser." stays after the call ends** (report concern 3), and it is announced twice at the start.
- The provider's sr-only status says "Calling (312) 555-0111." at the same moment.
- **Fix:**
  - `connect` takes an `onEnd`, and the CallButton clears its line (or sets "Call ended.");
  - drop the provider's "Calling …" or the button's, so one region speaks.

**M-5: The words promise calls ring "while the app is open"** (`CALL_MODES` Browser and Both, `MY_CALLS_WORDS.savedBrowser`).
- They ring only while that business's pages are open (deviation 10).
- **Fix:** "…ring here while this business is open in the app."

**M-6: Decline (and Escape) call `call.reject()`.**
- Twilio's Call page: reject "will cause a hangup to be issued to the dialing party". Whether one person's reject ends a Dial that also rings colleagues and forward numbers is not documented. If it does, one Decline sends the caller to voicemail for everyone.
- **Fix:** add it to the go-live checks. If it ends the Dial, use `ignore()` when the call rings anyone else; the SDK already ignores calls in while a call is live.

**M-7: At 390 the dialer covers the bottom of every page, including the sticky "Send a message" bar** (compare `r4b-2-dialer-390.png` with `r4b-2-incoming-390.png`).
- With the keypad open it covers about 40% of the viewport. A focused control under it is fully hidden (WCAG 2.4.11).
- **Fix:** while a call is live, add bottom padding equal to the dialer's height, and sit the dialer above the sticky bar.

### Nit

**N-1.** `follow` treats a Call `error` as the end, which hides the dialer. Twilio does not say every error ends the call. If one does not, the person has no Hang up. Hide on `disconnect`/`cancel`/`reject` only, or check `call.status() === "closed"` on `error`.

**N-2.** Answer with a blocked microphone fails as "Call ended." with no reason. On `accept`'s error, say `micBlocked`.

**N-3.** "Call how?" Cancel leaves focus on the body. Send focus back to the Call button, and let Escape cancel.

**N-4.** A failed `make()` keeps its 60 s lease, so every token for that client gets TWILIO_VOICE_BUSY for up to a minute. Let the lease go on failure (store, or a small release under the same lock).

**N-5.** Go-live §4's block should also insert a Twilio connection and a `conn_twilio_voice_<client>` secret and expect both gone. This release adds a vault delete in a trigger (§9 says to re-run §4 after such a release).

**N-6.** The cap of 10 picks by user id. In an agency with many owners and admins in Browser mode, assigned staff can be left out. Order assigned staff first.

**N-7.** `browserCallFailed` is fire-and-forget. "Call from my phone" pressed at once after a connect failure can race it and get CL008. Await it in `connect`'s catch.

**N-8.** The purge drops the voice secret but leaves the key and app in the client's Twilio account. That is harmless, since nobody holds the secret. Note it in the report or go-live.

**N-9 (report concern 7).** The focused spec ran outside the lock for about two minutes while lane 2's e2e held it. Ask lane 2 whether its 21:54 run had any unexplained failure.

## The report's concerns: verdicts

1. **Nothing has run against real Twilio.** Agree, as go-live checks. Add these:
   - the identity form after I-1;
   - Decline (reject) while others ring (M-6);
   - `incoming.allow:false` is never minted, so it needs no check.
2. **The App's address is fixed at creation.** Fix now, cheaply (M-3).
3. **The stale "Calling … in this browser."** Fix now (M-4).
4. **`answered_by` not shown.** Accept as a carry (the thread and timeline task).
5. **Extra reads on client pages.** Accept. The layout persists across a client's pages, so the reads run on a full load or a refresh, not on every navigation.
6. **Lane 2 overlap.** Accept, one line each. Note it for the cherry-pick.
7. **The spec ran outside the lock.** A process note (N-9). No code impact.
8. **The composer typing races.** Not this task's code. Agree to add the `/` picker race to the watch list.
9. **Lawyer packet.** Agree, unchanged.

## The report's deviations: verdicts

1. **`conn_twilio_voice_<client>`.** Accept. It is consistent with the name check, Disconnect and the purge (probe), plus N-5.
2. **The advisory lock plus a 60 s lease.** Accept: a transaction lock cannot span the Twilio requests. M-1 closes the Disconnect gap.
3. **A browser call ends through the App's StatusCallback.** Accept, as a go-live check.
4. **Ten nouns in all.** Accept: it is the conservative reading of an ambiguous page.
5. **voice/out checks the person.** Accept. It is stronger than the brief.
6. **Only a non-empty `To` is refused.** Accept. An empty one carries nothing to dial; keep it as a go-live check.
7. **The person hears no notice.** Accept, as the brief's TwiML. The contact still hears it.
8. **Every token checks the key and app.** Accept. Use the same GET for M-3.
9. **Both asks only when both ways work.** Accept.
10. **Registered for the open client only.** Accept for now (Renan rules), with the M-5 words. The brief said "app shell".
11. **Owners and admins count as members.** Accept. It is the reach rule, and they ring only where their pages are open.
12. **`browserCallFailed`.** Accept: own call, still `ringing_agent` only, and a later request from Twilio gets 404.
13. **Escape declines.** Accept, subject to M-6.
14. **The status line only where calls ring.** Accept.

## Ruling proposals: verdicts

- **Lease plus advisory lock:** accept, with M-1's one line.
- **End through the App's StatusCallback:** accept. Stuck rows are closed by `browserCallFailed` or the nightly close.
- **Ring only on the open client:** accept, with the cost stated to Renan and the M-5 words. A later option: register for a small number of assigned clients in the app shell.
- **Two Twilio checks per token:** accept.
- **Owners and admins rung:** accept.

## The connectors-twilio integration runs

- **First run, together with the other two files:** the file failed in its setup. `Fixture.pendingEvents` → `supabase db query --local` exited non-zero at "Connecting to local database…", so the 34 tests were skipped. That is the CLI, not the code.
- **Second and third runs, alone:** 32 passed and 2 failed, the same 2 both times. The file took 314 s, and CPU was at 99% (lane 2 at work).
- **The two failures:**
  - Task 89's "five well-signed status callbacks…": `appFailures(5)` was 4.
  - Task 92's "a status callback that fails the same way…": `webhookFailures("twilio","app",1)` was 0.
  - Both read `private.webhook_health`, which the routes write in `after()`. The helper waits only 5 s (`POLL_MS`). The tests took 28 s and 52 s here, against 8 s and 9 s in the gate log, where both passed (`task-r4b-2-int.log` lines 128 and 138).
- **Why I do not count them against this task.** These are the texts' status callbacks. The task does not change that route or `noteWebhook`; it changes one line of the file (the disconnect words), and its one change to `twilioCall` is a DELETE branch those callbacks never take.
- I read them as load-induced timing, not a regression. They could be re-run once on a quiet machine to confirm.

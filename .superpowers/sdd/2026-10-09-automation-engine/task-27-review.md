1. **Spec Compliance:** ✅ (with one Important gap the brief itself creates; see I1)

The brief, carries 1–15, EN111–EN115 and the mid-task 21610 / no-AccountSid / Deleted carry are all built: the client's own account only (no parent, subaccount or credential env var); zod shapes; `requireClientAdmin` first, with aal2 enforced by RLS on `clients` (`accessible_client_ids()` requires aal2, so an aal1 session gets ADMIN_ONLY); the token only in Vault; trial refused; one TWILIO_ACCOUNT_INACTIVE; 21608 held; the service created or reused with `UseInboundWebhookOnNumber=false`; "used elsewhere" read from each service's PhoneNumbers, with 21712/21710 handled; the buy searches with ExcludeAllAddressRequired, refuses an address-required number, needs a second click, re-reads the price and buys nothing on Pricing 401/403; the send at most once (`unknown` on a lost outcome, and the test shows no re-send); StatusCallback carries only our id; the status route checks the AccountSid against the message's client (else 403), checks the signature with that client's token in constant time, requires MessageSid to match, moves forward only, and answers 200 for stale or ignored callbacks; the stuck-at-sent poll; the SEC test vector; disconnect via the trigger and `connection_disconnect`; the card is hidden for funding and credit-repair; staff see words only; `phone_numbers` is select-only for members. I read the diff in four passes (UI/route/actions, engine/connectors, SQL/pgTAP, tests/mock/guard).

⚠️ Not verified (no suites re-run, per the dispatch): the reported counts (test:db 3815, unit 4269, int 258, e2e twilio 2/2 and connections 10/10). The whole-e2e gate had 2 MFA sign-in timeouts (vault.spec, workflows.spec) that passed on re-run. Both are in specs this task does not touch, and the failure was before any page loaded, so I accept them as flaky. I also could not verify Twilio's live behaviour beyond task-27-verify.md, for example that Account SID + Auth Token can read the Pricing API (row 42 NOT FOUND; the 401/403 path covers it).

Outside-diff checks (one per named risk):
- Risk: the actions use the service role without MFA. Check: `begin` and `requireClientAdmin` (src/lib/actions/common.ts:125, :259) read through the member's session, and `private.accessible_client_ids()` (20261009064258_client_assignments.sql:61) requires `aal = 'aal2'`, so an aal1 member is refused before `createAdminSupabase()`. Safe.
- Risk: `TWILIO_BASE_URL` sends credentials elsewhere in production. Check: grepped `src` for `BASE_URL`. It follows the existing `GOOGLE_BASE_URL` / `GHL_BASE_URL` pattern (also unguarded), it is operator-controlled, and only someone who can also read the service-role key can set it. Acceptable; hardening is in M5.
- Risk: the admin-client guard misses a new service-role use. Check: the guard pins exactly one `createAdminSupabase()` in connections.ts, going straight into `scopedDb`. All six Twilio actions reach it only through `twilioAdmin`, which runs `requireClientAdmin` first. `disconnectProvider` uses the member's session. The route's one direct read (`from messages`) is pinned in ENGINE_DIRECT_CALLS. No `src/lib/connectors/twilio/*` file imports the admin client. Covered.
- Risk: a client with no Twilio connection now holds forever, or a funding client texts through Twilio. Check: the send gate (20261011050736_send_gate_fixes.sql:133, :164) blocks status-only clients unless `sms_provider = 'ghl'`, and blocks every text unless A2P is approved with `a2p_provider = sms_provider`; the disconnect trigger resets a Twilio A2P to not_started. TWILIO_NOT_CONNECTED (auth class) is then bounded by AUTH_WAIT_MS (72 h). Safe.
- Risk: the poll restores an "active again" account. Check: `engine_claim_polls` (newest body, 20261012170749_client_trash.sql) claims only `status = 'connected'`, so an invalid connection is never polled again and only Check again restores it. That meets the intent; the brief's "poll: active again → connected" clause cannot run (M8).
- Re-created SQL functions: none. The migration only adds `private.twilio_disconnected`, `public.connection_disconnect` and `public.twilio_number_bought`, each a postgres-owned definer with `search_path=''` and explicit revokes and grants (pgTAP-pinned).

2. **Strengths.**
- The security path in the status route is correct and in the right order. Unknown message, bad id, Deleted client or no AccountSid answer 200 and write nothing. An AccountSid that differs answers 403 before the token is read. The signature is checked over `statusCallbackUrl(m)` (the address we gave Twilio, not the proxied request URL) with every received field, using `timingSafeEqual`. The MessageSid must equal the stored provider id. The body is capped at 16 KB with a streaming cutoff. Logs carry `{code, clientId}` only.
- The token never leaves Vault except as the Basic-auth password. The integration `afterEach` asserts that no console.error line holds any mock account's token. The audit rows and the form bodies are checked too, and the e2e checks that the page source never contains the token.
- Every path segment built from input is regex-checked first: PN, MG, SM/MM and AC SIDs, the area code, E.164, and the message id. There is no path injection into Twilio URLs.
- At-most-once sending is real. Twilio errors map to TWILIO_<code>. 401/20003/20005/30002 and 21608 become auth-class holds (`asHold`). A lost 5xx is `unknown` and never re-sent (tested). A lost buy says "Not sure it was bought" and is never retried (tested, and the mock really buys on a 500).
- Forward-only status with an optimistic `eq("status", previous)` guard. 21610 revokes both SMS purposes on send and on a callback, and a failure to revoke on send is logged without hiding the step's outcome (7533f59).
- SQL: `connection_disconnect` runs require_client_admin, then aal2, then the delete (the triggers remove the secret and, for Twilio, the numbers, the ids and the Twilio-only A2P state in the same transaction), then one audit row with the provider only. Its pgTAP covers staff CR007, another agency, no MFA, nothing deleted on a refusal, the audit row's shape, the second call returning false, a shared account left intact, another provider's delete leaving the numbers, and the GHL A2P state kept. The rls, schema and access guards are extended for `phone_numbers`.
- The mock is faithful to verify.md (error bodies, 21704/21710/21712, `use_inbound_webhook_on_number` true when unset, a non-active account answering 20005), and it is bounded (64 KB reads; port 0 restores TWILIO_BASE_URL on close).

3. **Issues**

**Critical:** none.

**Important**

I1. Disconnect followed by Connect strands the client's numbers on an orphaned "Trifecta <id>" service, and the app then calls them "used elsewhere".
- Where: src/lib/connectors/twilio/numbers.ts:21-31 (`ensureService`), with src/lib/actions/connections.ts:~371-376 and the trigger at supabase/migrations/20261013022932_twilio_own_account.sql:57.
- What: the disconnect trigger nulls `messaging_service_sid` and `twilio_account_sid`, as the brief says. On the next Connect, `was` is null, so `sameAccount` is false, `ensureService(..., null)` runs and a second "Trifecta <id>" service is created. The old service still holds every number the client had attached. `listNumbers` then shows them as "used elsewhere", and `attachTwilioNumbers` gets 21712 for each one, so nothing can be attached.
- Why it matters: this is the natural flow the card invites ("Disconnected… Change it in your Twilio Console too", then connect again). Afterwards the client cannot text from its own numbers without manual work in Twilio's Console, and the UI gives no way out. Inbound texts to those numbers (Task 28) would also arrive with a MessagingServiceSid no client maps to. The brief's "reuse the stored service" can never fire after a Disconnect, so this is a gap in the spec, not an implementer error. It is still needed before the task can be trusted.
- Fix: when there is no usable stored SID, look in the account's `/v1/Services` (already read by `serviceMembers`) for one named exactly `Trifecta <client id>`. Reuse it with the same settings POST; create a new one only when none exists. This also fixes the reported "concurrent Connect presses make two services" concern for the next press. Add an integration test for connect → attach → disconnect → connect: one service, and the number is still "texting through Trifecta".

**Minor**

M1. connections.ts:365-376: the row and the Vault token are written before `ensureService`. If a Connect to a different account fails at Twilio, the old connection stays `connected` with the old account and service ids but the new token. The next send then gets a 401 and is held, and every callback for old messages gets a 403 until a successful Connect. Fix: read settings, then `ensureService`, then upsert the row, store the secret, save the settings and mark the connection connected. That way nothing is written unless Twilio has accepted everything (it can be done in the same change as I1).

M2. account.ts:38-41 (`recheckStuck`): one failing message fetch throws out of the whole poll. A typical case is a 404 for a message sent under a previous account after a reconnect to a different one. The same message is first by id every day, so the re-check stays blocked for up to 48 h, and a 20005 there is stored unmapped (not through `asHold`). Fix: catch errors per message, skip 404s, and pass others through `asHold`.

M3. sms.ts:61 together with the route: on a callback, the message is moved to `failed` before `revokeTexts`. If the consent insert fails, the route answers 500, Twilio does not retry (verify row 57) and the opt-out is lost. Fix: record the revoke first (an insert is safe to repeat), or catch the failure and log it as step.ts does, so a later sync or an inbound STOP covers it.

M4. route.ts:35-49: the 200 versus 403 split tells an unauthenticated caller whether a message id exists and whether its client is Deleted. The ids are sequential and nothing else leaks, so the impact is low. Fix (optional): answer 403, or a uniform 200, for "found but AccountSid differs" and for "not found".

M5. client.ts:15: `TWILIO_BASE_URL` is unguarded, as are the Google and GHL overrides. For defense in depth, ignore it (or refuse a non-loopback host) when `NODE_ENV === "production"`. Worth doing for all three overrides at once.

M6. twilio-card.tsx:
- Pressing "Use these numbers" with nothing ticked shows "Check the highlighted fields." but nothing is highlighted, because `fieldErrors.provider_refs` is never rendered.
- The Disconnect button unmounts when it is pressed (line 86), so keyboard focus falls to `<body>` (WCAG 2.4.3). Move focus to the confirm prompt or the "Yes" button.
- Check again and Disconnect do not point `aria-describedby` at their `FormError` (line 97).

M7. The server actions do not refuse funding or credit-repair clients; only the card is hidden. The gate still blocks their texts, so the only effect is a stored, useless connection. Optionally refuse in `twilioAdmin` using the pack. spec.ts:19 could also reuse `STATUS_ONLY_PACKS` (content.ts:12) instead of repeating the list.

M8. Note only: the daily poll can never "restore" a connection, because `engine_claim_polls` claims connected rows only. Check again is the only way back to connected. Say so in the account.ts comment so Task 29 does not count on the poll.

M9. Forward note for Task 26: `connection_disconnect` is executable by `authenticated` for any provider. A Stripe deauthorize done only in TypeScript can be skipped by calling the RPC directly. Task 26 must refuse `stripe` in SQL until it is deauthorized, or move the delete behind the deauthorize.

Deviations, judged:
- (1) One TWILIO_ACCOUNT_INACTIVE: correct per EN111.
- (2) `connection_disconnect` with its audit row: correct per carry 2, and the SQL is sound.
- (3) The service-role `twilio_number_bought` with `p_actor`: acceptable. It is service_role only (pgTAP-pinned) and is called only after `requireClientAdmin`, with the session's userId.
- (4) Twilio as a card key: acceptable.
- (5) The first daily check 24 h after Connect: acceptable, because the account was just read.
- (6) `TWILIO_BASE_URL`: acceptable as the house pattern (see M5).

Concerns, judged:
- The inbound route 404s until Task 28: acceptable on this branch, but Task 28 must land before release, because `UseInboundWebhookOnNumber=false` sends replies and STOP for attached numbers to that route.
- 21608 retried on Check again: acceptable. It is bounded by AUTH_WAIT_MS, and A2P approval (a gate precondition) needs an approved profile anyway.
- 21704 fails the step permanently: acceptable for now. It matches the existing CONNECTION_MISSING rule, and the gate already requires approved A2P. A "connected but no number" need in `needs.ts` is a good later addition.
- `phone_numbers` allowing only `twilio`: as the brief says.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The security core is correct and well tested: the token stays in Vault, the signature is checked with the right client's token after the AccountSid match, MFA is enforced through RLS, and sends are at most once. However, Disconnect followed by Connect leaves the client's numbers stuck on an orphaned Messaging Service (I1), which breaks the card's own reconnect flow, and it needs the small find-by-name fix plus a test before the task is approved.

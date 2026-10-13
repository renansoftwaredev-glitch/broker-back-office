# Task 27 report: Twilio on the client's own account, its numbers, "Send text", signed status callbacks

Status: DONE_WITH_CONCERNS (all built and green; concerns are hand-offs and product calls, below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE dad5b25 (da89a66 at start). Not pushed.
Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged.

Commits:
- f634de5 feat(db): the client's own Twilio account, its phone numbers, and disconnect for every connection
- 50b40d5 feat(twilio): the client's own Twilio account and numbers, Send text at most once, signed status callbacks
- a2f5434 feat(twilio): the Twilio card: connect with two values, Check again, Disconnect, tick numbers, find and buy one at Twilio's price
- 998dd70 test(twilio): the Google card's unit test renders the panel with the Twilio controls' router mocked
- 7533f59 fix(twilio): a 21610 opt-out that cannot be recorded is logged, and the send's outcome is still recorded (self-review; after the gate: unit and integration re-run, below)

## Built, file by file

### SQL: `supabase/migrations/20261013022932_twilio_own_account.sql` (`npx supabase migration new twilio_own_account`)
- `messaging_settings.twilio_subaccount_sid` renamed `twilio_account_sid`; check `^AC[0-9a-f]{32}$`; index `(twilio_account_sid)`; unique index
  on `messaging_service_sid`. No member grant added (Task 5's column grants untouched).
- `public.phone_numbers` (client conventions: identity id, client_id cascade, created/updated_at with set_updated_at, `unique (client_id, id)`,
  index on client_id; `provider = 'twilio'`, `e164 ~ '^\+[1-9][0-9]{1,14}$'`, `provider_ref` (PN SID), `bought_in_app` default false,
  `unique (provider, provider_ref)`). RLS on; authenticated select on `accessible_client_ids()`; service_role full; nothing else.
- `private.twilio_disconnected()` (definer, postgres-owned, `search_path=''`, no API role) + trigger `after delete on connections when
  (old.provider = 'twilio')`: deletes the client's phone_numbers, nulls `twilio_account_sid` and `messaging_service_sid`, sets
  `a2p_status = 'not_started'` only where `a2p_provider = 'twilio'`. The Auth Token goes with Task 5's delete trigger in the same transaction.
- `public.connection_disconnect(p_client_id, p_provider) returns boolean` (Task 26's interface, carry 2 / EN99): definer;
  `private.require_client_admin` then aal2; deletes the row (the triggers delete the secret, and for Twilio the numbers and ids); audit
  `connection.disconnected` (object connection, after `{"provider": …}` only, actor auth.uid()); true when a row went. Execute: authenticated.
- `public.twilio_number_bought(p_client_id, p_e164, p_provider_ref, p_actor) returns bigint` (definer, service_role only): inserts the row
  with `bought_in_app true` and audits `messaging.number_bought` (object phone_number, its id; no after; the member as actor). See Deviation 3.
- No existing function re-created.

### SQL tests
- `supabase/tests/twilio_own_account.test.sql` (new, 36): the brief's nine by name and value; plus: the index; no member insert/update
  privilege on the two columns; one number per client (23505); E.164 and provider checks; bought_in_app default; another agency reads no
  numbers; another client on the same account keeps its ids and numbers; another provider's delete leaves the numbers; a GHL A2P
  registration stays; connection_disconnect: staff CR007, another agency 42501, no MFA 42501, nothing deleted on a refusal, admin true,
  secret and numbers gone, audit row (action, actor, object, `{"provider": "twilio"}`), second call false; twilio_number_bought row and audit,
  members 42501; definers / owner / search_path; execute grants.
- Guards: `rls.test.sql` (phone_numbers fixture per client; verbs `SELECT`), `schema.test.sql` (read-only grant branch + description),
  `access.test.sql` (fixture rows for A, B, C). Plan counts unchanged.

### TypeScript
- `src/lib/connectors/sms.ts`: `SmsSender` (moved from run.ts, unchanged; run.ts re-exports the type), `smsSenderFor(db, settings)`:
  `twilio` (also the column default) → `twilioSender(db)`, else null (GHL Task 70, Telnyx Task 59).
- `src/lib/connectors/twilio/spec.ts` (no server imports): `ACCOUNT_SID`, `AUTH_TOKEN`, `twilioCard` ("Twilio texting", does, outsideWait,
  `billedBy` "Texts and numbers are billed by Twilio to your Twilio account.", `hiddenForPacks: ["funding", "credit-repair"]`,
  `afterDisconnect` "Disconnected. We deleted the saved Auth Token. Change it in your Twilio Console too."), `INACTIVE_WORDS` (EN111's one
  sentence), `TWILIO_INVALID_WORDS`, `NUMBER_WARNING` (the brief's sentence verbatim), `buyLabel(price)`, `TwilioNumber`, state words.
- `src/lib/connectors/twilio/client.ts` (server-only): `twilioUrl` (TWILIO_BASE_URL at call time, else Twilio's three hosts), `twilioError`
  (Twilio's error body code → `TWILIO_<code>`), `inactiveCode` / `asHold` (HTTP 401, 20003, 20005, 30002 → `TWILIO_ACCOUNT_INACTIVE`; 21608
  stays `TWILIO_21608`; both re-thrown with status 401 so the engine classes them auth: connection marked, step held CONNECTION_INVALID),
  `twilioCall` (Basic auth with the client's SID and token through `providerFetch`; JSON answer or `TWILIO_ANSWER_INVALID`),
  `twilioCredentials(db)` (connection + settings + `connection_secret_read`, per call; not connected → `TWILIO_NOT_CONNECTED` 401 not reached).
- `src/lib/connectors/twilio/signature.ts`: `twilioSignature(authToken, url, params)` (URL + sorted name/value pairs, HMAC-SHA1, base64),
  `twilioSignatureMatches(…, header)` (`timingSafeEqual`, false for no token / no header / other length).
- `src/lib/connectors/twilio/sms.ts`: `statusCallbackUrl(id)` = `appUrl("/api/hooks/twilio/status?m=<id>")` (EF14);
  `twilioSender(db)`: POST `/2010-04-01/Accounts/{sid}/Messages.json` with exactly `MessagingServiceSid`, `To`, `Body`, `StatusCallback`;
  no APP_URL → `APP_URL_MISSING` not reached; `applyTwilioStatus(db, message, status, errorCode)`: forward only (sending → sent →
  delivered | failed; Twilio's undelivered/failed → failed with `TWILIO_<ErrorCode>`), conditional on the status read; 21610 also records
  the revoked consent; `revokeTexts(db, contact)`: two revoked SMS consents (marketing, transactional), source `carrier_opt_out`.
- `src/lib/connectors/twilio/account.ts`: `readAccount`, `accountProblem`, `twilioAccountPoll` (PollSpec provider `twilio`, everyMs 24 h,
  jitter 1 h): reads the account (401/20003/20005/suspended/closed → `TWILIO_ACCOUNT_INACTIVE`, auth → run.ts marks the connection
  invalid); then EN115's re-check of texts still at `sent` 24–72 h [A] after sending, at most 50 [A] per poll, stopping at the deadline.
- `src/lib/connectors/twilio/numbers.ts`: `ensureService` (stored service updated with `InboundRequestUrl`, `InboundMethod=POST`,
  `UseInboundWebhookOnNumber=false` (carry 10); 404 → new "Trifecta <client id>" with the same settings), `listNumbers` (IncomingPhoneNumbers
  + every Messaging Service's PhoneNumbers, EN113: ours / elsewhere (another service, or its own SmsUrl or SMS app) / free), `readNumber`,
  `attachNumber` (21710 = attached, 21712 = elsewhere), `findLocal` (`AreaCode`, `SmsEnabled`, `ExcludeAllAddressRequired=true`,
  `PageSize=1`; `address_requirements` not `none` → refused, EN114), `localPrice` (Pricing API `current_price` for `local`; 401/403 → null),
  `buyNumber` (POST `PhoneNumber`).
- `src/app/api/hooks/twilio/status/route.ts`: body capped at 16 KB; `m` must be a positive id (else 200); one ruling-53 lookup
  (`admin.from("messages")` with `clients(deleted_at)`, pinned in the guard test); unknown message, Deleted client or no AccountSid → 200,
  nothing written; then scopedDb: the client's `twilio_account_sid` must equal AccountSid (else 403), its token from Vault, the signature
  over `statusCallbackUrl(m)` and every form field (else 403); MessageSid must equal the stored provider id (else 200, nothing written);
  `applyTwilioStatus`; ErrorCode 30002 also marks the connection invalid `TWILIO_ACCOUNT_INACTIVE` (EN111). 500 on a database failure,
  logged `{ code, clientId }` only. GET 405.
- `src/lib/actions/connections.ts` (joins the admin-client ALLOWED list, EF13; one `createAdminSupabase()`, straight into `scopedDb` after
  `requireClientAdmin`): `connectTwilio` (zod shapes; demo client → EN004; APP_URL needed; GET account: 401 → the brief's "did not accept"
  sentence, `type` not Full → the trial sentence, `status` not active → "This Twilio account is <status>. Fix it in Twilio first."; then
  row (pending, secret name) → Vault → service → settings (upsert) → connected with `connected_by` (Task 20's audit trigger writes
  `connection.connected`) and `next_poll_at` = now + 24 h → `engine_connection_restored`; a different account than before clears the old
  numbers and a Twilio A2P state), `checkTwilio`, `listTwilioNumbers`, `attachTwilioNumbers` (1–10 PN SIDs; 23505 on our insert = another
  Trifecta client on the shared account holds it → elsewhere), `findTwilioNumber` (area code `^[2-9][0-9]{2}$`), `buyTwilioNumber` (price
  read again, must equal the one shown; 4xx → "Twilio did not sell this number…"; not reached → "nothing was bought"; reached and unclear →
  "Not sure it was bought: refresh the list before trying again", never retried; then `twilio_number_bought`, then attach),
  `disconnectProvider` (generic: providers whose card has `afterDisconnect`; member session → `connection_disconnect`; answers the card's
  sentence).
- `src/lib/automation/step.ts`: the text sender is the handed-in one, else `smsSenderFor(ctx.db, settings)`; a send failing with
  `TWILIO_21610` records the revoked consent before the permanent failure (carry 15). `run.ts`: `SmsSender` re-exported from its new home.
  `polls.ts`: `POLLS += twilioAccountPoll`. `providers.ts`: comment. `errors.ts`: PERMANENT_CODES += `TWILIO_21211`, `TWILIO_21614`
  (21610 was there). `catalog.ts`: `ConnectorCard` gains `hiddenForPacks?`, `afterDisconnect?`, key `"twilio"`; `twilioCard` appended.
  `describe.ts`: REASON_TEXT for the new codes (no provider name in them, as describe.test requires). `src/lib/audit/labels.ts`:
  `connection.disconnected` "Disconnected an outside account", `messaging.number_bought` "Bought a phone number".
- UI: `src/components/twilio-card.tsx` (client): Account SID + Auth Token (password, cleared after every try) + "Connect"/"Connect again";
  "Check again"; "Disconnect" → "Yes, disconnect Twilio" / "Cancel"; the account's numbers loaded once on mount (ticks; ours shown ticked and
  disabled; the warning; "Use these numbers"); "Find a number" (area code) → the number and price → `buyLabel(price)` button. Every form
  `method="post"`, errors in `role="alert"`, results in `role="status"`. `connections-panel.tsx`: cards filtered by `hiddenForPacks`, Google
  and Twilio invalid words merged, "Numbers texting through Trifecta: …" for every member, the controls for owners and admins only. The
  Connections page reads `phone_numbers` and passes the pack.

### Tests
- `tests/unit/connectors/twilio-signature.test.ts` (3): the brief's two (SEC vector: token `12345`, `https://example.com/myapp.php?foo=1&bar=2`,
  `L/OH5YylLD5NRKLltdqwSvS0BnU=`; changed parameter, extra parameter, URL, token, no/empty/longer header) + case-sensitive byte-order sort.
- `tests/unit/connectors/twilio-card.test.ts` (4): billing words + fields + Connect for admins; staff words only; invalid codes in words;
  hidden for funding and credit-repair; the card's afterDisconnect.
- `tests/unit/admin-client-guard.test.ts`: ALLOWED += connections.ts; the Google test no longer asserts connections.ts is service-role free;
  new Twilio test (route on the list; connections.ts on it with exactly one `createAdminSupabase()` straight into scopedDb; no twilio connector
  file reaches the service role); ENGINE_DIRECT_CALLS += `src/app/api/hooks/twilio/status/route.ts: from messages`.
- `errors.test.ts` (PERMANENT_CODES set), `labels.test.ts` (two codes, Settings count 30 → 31), `google-oauth.test.ts` (router mocked: the
  panel now renders the Twilio controls for admins).
- `tests/integration/mocks/twilio.ts`: one server for api/messaging/pricing paths with Twilio's error bodies, Basic auth per account, Trial/
  Full and active/suspended/closed accounts (a non-active account answers 20005 on everything but the account fetch), services with
  `use_inbound_webhook_on_number` (true when unset, row 24), 21704/21710/21712, address requirements, Pricing status override, `failSend` /
  `failBuy` (a lost buy still buys at Twilio), every request recorded with its account and form. Port 0 sets TWILIO_BASE_URL until closed;
  bodies read with a 64 KB bound; nothing streams.
- `tests/integration/connectors-twilio.test.ts` (25): the brief's 17 by name (one renamed, Deviation 6) plus: lost buy / unreadable price /
  address-required / no number; an undelivered callback with 30034; a callback with ErrorCode 21610 (controller carry); unknown message,
  `m=abc`, no AccountSid, Deleted client → 200 and nothing written (controller carry); 21610 on send; 21608 holds (EN112); the daily poll
  moves a text stuck at sent (EN115); Disconnect. After every test: no log line holds any mock account's Auth Token.
- `vitest.integration.config.ts`: `TWILIO_BASE_URL: "http://127.0.0.1:9"` beside GHL's and Google's, so no integration test reaches Twilio.
- e2e: `tests/e2e/twilio.spec.ts` (2, the brief's): owner pastes two values, Connect, card Connected + billing words, token field empty,
  one Messaging Service; tick + "Use these numbers"; Find a number 312 → "Buy this number for $1.15 a month, billed by Twilio to your Twilio
  account" → bought in the client's account; no token in the page; axe; 375 px no sideways scroll. Staff: words, numbers line, no button,
  no field. `tests/e2e/app-url.ts`: `TWILIO_MOCK_PORT` (default 4697), `TWILIO_MOCK_URL`; `playwright.config.ts`: the app gets
  `TWILIO_BASE_URL` = the mock; `connections.spec.ts`: staff now see 4 cards.

## TDD evidence
- pgTAP RED: `twilio_own_account.test.sql` aborted at line 50 `column "twilio_account_sid" of relation "messaging_settings" does not exist`
  (planned 36, ran 0). After `npx supabase migration up --local`: 35/36, test 21 failed (`caught 42501, wanted CR007`): a fixture error of
  mine (staff was not assigned to A2); assigned → 36/36, rls/schema/access PASS.
- Unit RED: `twilio-signature.test.ts` could not import the module (0 tests ran). GREEN 3/3.
- Integration RED: `connectors-twilio.test.ts` could not import the status route (0 ran). First GREEN run: 19/25; the 6 failures were test
  errors (global request counts across tests, a "bad signature" case that signed the URL it posted to, `wait.code` read where the code lives
  in the history line, the first rather than the newest message after a held retry); fixed in the tests → 25/25.
- Order honesty: the guard/describe/labels/errors unit tests were updated after the code made them fail; `twilio-card.test.ts` and the e2e
  spec were written after the card (e2e passed on first run).

## Counts (one run each, after a fresh `npx supabase db reset && npm run seed:packs && npm run demo:seed`, exit 0)

| Check | Result |
|---|---|
| `npm run test:db` | 67 files, 3815 tests, PASS |
| `npm test` | 163 files, 4269 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 29 files, 258 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (line endings only) |
| `npm run build` | success; `/api/hooks/twilio/status` listed (ƒ) |
| whole e2e (`npx playwright test`; playwright.config.ts and app-url.ts changed) | 264 tests: 230 passed, 2 failed, 32 did not run (13.1 m). Both failures were the MFA sign-in step (`/mfa` never went to `/hq`, helpers.ts:82) in vault.spec.ts:159 and workflows.spec.ts:227; the rest of workflows.spec did not run after its serial failure. Neither touches the Connections page. Re-run: `vault.spec.ts + workflows.spec.ts` 39 passed, 1 failed (vault.spec.ts:46, `AuthRetryableFetchError: Processing this request timed out` from local Supabase Auth in `enrollTotp`, before any page); `vault.spec.ts` alone 4/4 passed. So workflows.spec 38/38 and vault.spec 4/4 green on re-run. twilio.spec 2/2 and connections.spec 10/10 passed in the whole run and alone. |
| after 7533f59 (step.ts self-review fix) | `npm test` 163 files / 4269 passed; `npm run test:int` 29 files / 258 passed; typecheck clean |
| `npm run demo:reset` | exit 0 (after the e2e) |

## Deviations (and why)
1. **EN111 over the brief's codes**: one code `TWILIO_ACCOUNT_INACTIVE` and one sentence for 401/20003, 20005, suspended, closed and async
   30002; the brief's `TWILIO_HTTP_401` / `TWILIO_ACCOUNT_SUSPENDED` / `TWILIO_ACCOUNT_CLOSED` and the "Add funds" wording are not used. A 401 on
   **connect** keeps the brief's "did not accept these two values".
2. **The empty-balance test** is "an account Twilio stopped (20005) holds the step, and Check again resumes it" (EN111: no balance-only code).
3. **`twilio_number_bought` (new definer)**: phone_numbers has no actor column and audit_log is written only by postgres-owned definers, so the
   buy's row and its `messaging.number_bought` audit (actor = the member) go through one service-role function. `connection_disconnect` is
   Task 26's SQL interface, built here with its audit (carry 2); Task 26 adds only the Stripe deauthorize step.
4. **`disconnectProvider.provider` is a string** limited to cards that have `afterDisconnect` (today: twilio), not `ConnectorKey`: Twilio is
   a card, not a step connector (`CONNECTOR_KEYS` unchanged, so no builder/needs words were needed); `ConnectorCard.key` gains `"twilio"`.
   The Google card got no Disconnect button (Task 26 adds its `afterDisconnect`; the button appears for any card that has one).
5. **First daily check is 24 h after Connect / Check again** (`next_poll_at` = now + everyMs, not `firstPollAt`): the account was just read;
   polling at once would race the first send in the same tick.
6. **`TWILIO_BASE_URL`** (test-only host override, read at call time, like `GOOGLE_BASE_URL`): it carries no credential and is unset in
   production. The brief's "no TWILIO_* variable for client traffic" is about credentials; flagging in case it is read literally.
7. **Card and messages**: `outsideWait` and the "change the Auth Token → connect again" line are mine (verify note 2: rows 12–13 say a
   rotated token or a Shared Key makes every callback fail 403; the card says it as a static line, nothing is recorded per callback).
8. **Callback with no AccountSid → 200** (controller carry), not 403; an AccountSid that differs → 403 (brief).
9. **`executors.ts` not modified**: "Send text" is the core `send_sms` path in step.ts; no executor was needed.
10. **21610 revokes both SMS purposes** (marketing and transactional), on send and on a callback (carry 15 + controller carry); Twilio blocks
    every text from that sender, so one purpose alone would let transactional texts meet 21610 again.
11. Numbers listing reads one page (1000) of numbers and services and walks at most 100 services (ponytail; noted in code).
12. Extra files beyond the brief's list: describe.ts, run.ts, step.ts (sender + 21610), audit labels + test, the Connections page,
    errors.test.ts, google-oauth.test.ts, vitest.integration.config.ts, playwright.config.ts, app-url.ts, connections.spec.ts,
    twilio-card.test.ts.

## Concerns for later tasks
- **Task 28 (inbound, STOP)**: services are created with `InboundRequestUrl = appUrl("/api/hooks/twilio/inbound")` and
  `UseInboundWebhookOnNumber=false`; that route does not exist yet, so inbound texts and STOP replies 404 until Task 28. It must verify the
  signature with the client's token (find the client by `To` = phone_numbers.e164 or by `MessagingServiceSid` = messaging_settings, unique),
  upsert `private.sms_suppressions` (Task 5 concern 4) and keep the consent rule here (`carrier_opt_out` rows) consistent with STOP.
  `revokeTexts` is exported from `connectors/twilio/sms.ts` for reuse.
- **Task 29 (A2P)**: disconnect (and connecting a different account) resets `a2p_status` only where `a2p_provider = 'twilio'`; Task 29's poll
  must read the registration again after a reconnect. 21608 holds the step and marks the connection `invalid` with `TWILIO_21608`; Check
  again restores it, and a still-unapproved account holds again on the next send (a loop of at most one send per Check again). Twilio's
  20,000/day cap for net-new upgrades (row 61) is not surfaced.
- **Task 26 (Stripe disconnect)**: reuse `disconnectProvider` / `connection_disconnect`; add Stripe's deauthorize before the SQL call and
  `afterDisconnect` on the Stripe and Google cards (the Disconnect button appears only inside the Twilio controls today; Task 26 needs a
  generic button for other cards). `disconnectSchema` takes any card with `afterDisconnect`.
- **Task 83 (calls)**: the same connection and numbers; `phone_numbers.provider` allows only `twilio`; calls through the client's service
  numbers will need voice URLs on the numbers (the service setting only covers SMS).
- **Sends with no numbers on the service**: Twilio answers 21704 (permanent 4xx → the step fails with a task). Not held; the Workflows list
  still reads texting as ready once Twilio is connected. A "connected but no number" need could be added to `needs.ts`.
- **Concurrent Connect presses** can each make a service (sequential presses reuse it). Unique index on `messaging_service_sid` keeps the
  database consistent; an extra service would stay in the client's Twilio account.
- **Callback race**: a status callback that arrives before `engine_finish` stores the provider id is ignored (200); the next callback or the
  daily re-check (24–72 h) moves the message.
- **Price per number type**: Twilio prices a US local number per type, not per number (row 41); the buy compares that price.

## Fix round 1 (review I1, M1, M2, M3, M6, M8)

Commit: `9ba7f86 fix(twilio): reconnect finds the client's own service and numbers, nothing is written until Twilio accepts, one bad text never blocks the re-check, opt-out recorded first, card words and focus` (9 files, staged by path, not pushed). No SQL change, so no new migration and no test:db run.

### Changes
| Item | Where | Change |
|---|---|---|
| I1 | `numbers.ts` `ensureService` | Reuses the stored service if it still exists. If not, it looks in the account's `/v1/Services` (one page of 1000) for exactly `Trifecta <client id>` and reuses that one with the same settings POST (`InboundRequestUrl`, `InboundMethod=POST`, `UseInboundWebhookOnNumber=false`). Only when neither exists does it create one. New `serviceNumbers(auth, sid)`. |
| I1 | `connections.ts` `connectTwilio` | After the settings save, each number already on the client's service that has no phone_numbers row of this client gets one; 23505 (another Trifecta client holds it) is skipped. After a reconnect, the card, the list ("texting through Trifecta") and Task 28's inbound lookup all see the numbers again. |
| M1 | `connections.ts` `connectTwilio` | New order: account check, then settings read, `ensureService` and `serviceNumbers` (every Twilio call), then the row, Vault, the clearing for a different account, settings, numbers, and the status update to connected. A Twilio failure writes nothing. |
| M2 | `account.ts` `recheckStuck` | Each text is checked on its own. 404 is skipped silently. `TWILIO_ACCOUNT_INACTIVE` (through `asHold`) still stops the poll, which marks the connection. Any other failure is logged `{ code, messageId }` and the loop goes on. |
| M3 | `sms.ts` `applyTwilioStatus` | For 21610 the revoked consent is recorded before the message is moved. If recording fails, the function throws and the route answers 500 with the message still at `sent`, so a later callback or the daily re-check can record both. step.ts's send path is unchanged (it logs and records the outcome). |
| M6 | `twilio-card.tsx` | "Use these numbers" with nothing ticked says "Tick at least one number." (client check; the server's field message is shown if it comes). Disconnect moves focus to "Yes, disconnect Twilio", Cancel moves it back to Disconnect, and after a disconnect the sentence stays in a status region in `TwilioControls` with focus on the Account SID field (WCAG 2.4.3). Check again, Disconnect and Yes point `aria-describedby` at the error. The zod message gains its period. |
| M8 | `account.ts` comment | `engine_claim_polls` claims connected rows only. The poll never restores a connection; only Check again or a new Connect does. Task 29 must not count on it. |

### Tests (RED first)
- `connectors-twilio.test.ts` +4. Supporting test changes: `mocks/twilio.ts` adds `failService`; `db.ts` adds `Fixture.refuseConsents`.

| Test | Covers |
|---|---|
| "connecting again after a Disconnect finds the client's own Messaging Service, so its numbers keep texting (review I1)" | One service after reconnect; the number is ours in Trifecta and on the list; a text goes through that service. |
| "a Connect to another account that fails at Twilio leaves the previous connection as it was (review M1)" | Connection, settings, numbers and the Vault token are all unchanged. |
| "one text Twilio no longer knows does not stop the daily re-check of the others (review M2)" | A 404 text is first by id; the next one still moves to delivered; the connection stays connected. |
| "a 21610 callback whose opt-out cannot be recorded answers 500 and leaves the message for a retry (review M3)" | 500 and the message stays `sent`; the next callback records both. |

- RED: `NODE_OPTIONS=--max-old-space-size=4096 npx vitest run --config vitest.integration.config.ts tests/integration/connectors-twilio.test.ts` gave 4 failed / 25 passed, the four new tests. GREEN: 29/29.
- `tests/e2e/twilio.spec.ts` changed in two places:
  - Test 1 now also presses "Use these numbers" with nothing ticked and expects the alert.
  - New test: "an owner disconnects Twilio with a confirm, keyboard focus stays on the card, and the card says what to change in Twilio".
- e2e RED: the spec was run against the previous card (`git show HEAD:src/components/twilio-card.tsx`, the new file kept aside and restored). Test 1 failed on "Tick at least one number." and the serial disconnect test did not run. Order honesty: the card change was written before the e2e assertions.

### Commands and outputs
| Command | Output |
|---|---|
| `npm test` | 163 files, 4269 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 29 files, 262 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff |
| `npx playwright test tests/e2e/twilio.spec.ts tests/e2e/connections.spec.ts` | 13 passed |
| `npm run demo:reset` | exit 0 |

### Not done (review items not in this round's list)
- M4: the route's 200/403 split.
- M5: TWILIO_BASE_URL guard in production.
- M7: refusing funding/credit-repair in the actions.
- M9: a Task 26 note.

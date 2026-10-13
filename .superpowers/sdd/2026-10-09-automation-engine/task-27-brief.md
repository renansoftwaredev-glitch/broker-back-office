### Task 27: Twilio: the client's own account, its numbers, "Send text", status callbacks

Amended 2026-10-10 (PR2; FR66, EN28 1, 4–7, 16): each client connects **its own** upgraded Twilio account and pays Twilio directly. Trifecta has no parent account, no subaccounts, no Trust Hub profile and no `TWILIO_*` variable for client traffic, so it holds no wallet and meters nothing. GHL supports a client's own Twilio only through a support form, credentials typed by the agency, numbers bought in Twilio's Console and A2P done outside GHL (research §1); here it is two pasted values, one button, and numbers chosen or bought in the app.

**Renan first:** nothing for clients: each client's owner (or Renan, sitting with the client) pastes the client's Account SID and Auth Token; Claude never enters them. Trifecta's own alert texts (Task 82) go through the agency alert client's own Twilio account, connected through this same card. Tests use the Twilio mock only.

**Verify first:** https://www.twilio.com/docs/usage/webhooks/webhooks-security: callbacks for resources in an account are signed with **that account's** Auth Token (expected), an API key cannot check a signature (so the Auth Token is what the client pastes, EN28 1), and the algorithm (HMAC-SHA1 over the full URL plus sorted POST parameters, base64) with the page's own example as the unit-test vector; https://www.twilio.com/docs/iam/api/account: the Account resource's `status` (`active`, `suspended`, `closed`) and `type` (`Trial`, `Full`); https://www.twilio.com/docs/messaging/services/api: creating a Messaging Service with `FriendlyName` and `InboundRequestUrl`, adding a number to it, and whether a number can sit on only one service; https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource and https://www.twilio.com/docs/phone-numbers/api/availablephonenumberlocal-resource: listing the account's numbers, searching local numbers by area code, buying one; https://www.twilio.com/docs/phone-numbers/pricing (Pricing API, `PhoneNumbers/Countries/US`): a local number's monthly price; https://www.twilio.com/docs/api/errors: the code Twilio returns when the account's balance is empty; https://www.twilio.com/docs/messaging/api/message-resource: whether create accepts an idempotency key (without one, sends stay at most once and a lost outcome is `unknown`), the `StatusCallback` parameter, and the status values.

**Used by:** action "Send text" (every SMS path, Task 30); delivery status on the timeline; the Twilio card (connect, numbers, health); A2P (Task 29) and calls (Task 83) on the same connection and numbers.

**Files:**
- Create: `supabase/migrations/<stamp>_twilio_own_account.sql`, `supabase/tests/twilio_own_account.test.sql`, `src/lib/connectors/sms.ts`, `src/lib/connectors/twilio/{spec,client,signature,sms,account,numbers}.ts`, `src/app/api/hooks/twilio/status/route.ts`, `src/components/twilio-card.tsx`, `tests/unit/connectors/twilio-signature.test.ts`, `tests/integration/mocks/twilio.ts`, `tests/integration/connectors-twilio.test.ts`, `tests/e2e/twilio.spec.ts`
- Modify: `src/lib/automation/{catalog,executors,providers,polls}.ts`, `src/lib/actions/connections.ts` (`connectTwilio`, `checkTwilio`, `listTwilioNumbers`, `attachTwilioNumbers`, `findTwilioNumber`, `buyTwilioNumber`), `src/components/connections-panel.tsx`, `tests/unit/admin-client-guard.test.ts`, `src/lib/automation/errors.ts` (`PERMANENT_CODES` += `TWILIO_21610`, `TWILIO_21211`, `TWILIO_21614`), `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL, migration `twilio_own_account`; Task 5's migration is never edited):
  - `alter table public.messaging_settings rename column twilio_subaccount_sid to twilio_account_sid`, with `check (twilio_account_sid is null or twilio_account_sid ~ '^AC[0-9a-f]{32}$')`, an index `(twilio_account_sid)`, and a unique index on `messaging_service_sid` (one Messaging Service per Trifecta client; two clients may share one Twilio account, EN28 6). Neither column has a member grant (Task 5).
  - `public.phone_numbers`: client conventions; `provider text not null check (provider = 'twilio')`, `e164 text not null check (e164 ~ '^\+[1-9][0-9]{1,14}$')`, `provider_ref text not null` (the `PN…` SID), `bought_in_app boolean not null default false`; `unique (provider, provider_ref)` (a number belongs to one client); members select; written by the service role after an access check. Guards: verbs `'SELECT'`, the read-only grant branch (EF11), rows for A, B, C in `access.test.sql`.
  - `private.twilio_disconnected()` (definer), `after delete` on `connections` when `old.provider = 'twilio'`: deletes the client's `phone_numbers` rows, sets `twilio_account_sid` and `messaging_service_sid` to null, and sets `a2p_status = 'not_started'` where `a2p_provider = 'twilio'` (the registration belongs to the account; Task 29's poll reads it again after a reconnect). The Auth Token goes with Task 5's delete trigger, in the same transaction.
- Produces (TS):
  - `type SmsSender = { send(input: { clientId: number; to: string; body: string; messageId: number }): Promise<{ providerId: string }> }`; `smsSenderFor(db, settings): SmsSender | null` (`twilio` here, `ghl` in Task 70, `telnyx` in Task 59; the gate, not the sender, decides which provider a status-only client may use); `twilioSignature(authToken: string, url: string, params: Record<string, string>): string`, `twilioSignatureMatches(…, header: string | null): boolean` (constant time).
  - `connectTwilio(input: { client_id: number; account_sid: string; auth_token: string })` (owners and admins, `requireClientAdmin` first; zod: `account_sid` `^AC[0-9a-f]{32}$`, `auth_token` `^[0-9a-f]{32}$`): `GET /2010-04-01/Accounts/{sid}.json` with those two values; 401 → "Twilio did not accept these two values. Copy them again from your Twilio Console home page."; `type = 'Trial'` → "Upgrade your Twilio account first: trial accounts cannot register for business texting." (EN28 7); `status <> 'active'` → "This Twilio account is <status>. Fix it in Twilio first."; then `connection_secret_store(client, 'conn_twilio_<client id>', auth_token)`; upserts `connections` (`provider 'twilio'`, `status 'connected'`, `account_ref` = the account SID, `vault_secret_name`); reuses the client's stored Messaging Service when it still exists in that account, else creates "Trifecta <client id>" with `InboundRequestUrl = appUrl("/api/hooks/twilio/inbound")` (EF14; each message sets its own status address); saves `twilio_account_sid` and `messaging_service_sid`; `engine_connection_restored(client, 'twilio')`; audit `connection.connected` (provider only; `p_actor` = the member, EF29). The token is never returned, logged or kept outside Vault. These columns have no member grant, so the writes use the service role after `requireClientAdmin`, and `src/lib/actions/connections.ts` joins the admin-client `ALLOWED` list here (EF13). The routes' lookups below (by message id, Messaging Service SID or number) are ruling 53's lookups of a client by account.
  - `checkTwilio({ client_id })` ("Check again"): reads the Account with the stored token; `active` → `connected` and `engine_connection_restored`; otherwise the same words as connect.
  - Numbers (EN28 4, 5): `listTwilioNumbers({ client_id })` lists the account's numbers (number, name, and "texting through Trifecta" or "used elsewhere": on another Messaging Service or with its own SMS address); `attachTwilioNumbers({ client_id, provider_refs: string[] /* 1–10 */ })` adds only the ticked numbers to the client's Messaging Service and inserts their `phone_numbers` rows, after the screen says: "Texts to these numbers will come to Trifecta. Whatever they were set up for before (another app, an old GoHighLevel setup) stops getting them." `findTwilioNumber({ client_id, area_code })` (three digits) returns the first available local number there and Twilio's monthly price from the Pricing API; `buyTwilioNumber({ client_id, e164, monthly_price: string })` (an explicit second click on "Buy this number for $<price> a month, billed by Twilio to your Twilio account"): re-reads the price and buys nothing when it differs from the one shown ("The price changed: check it again"); buys the number **in the client's account**, attaches it to the client's service, inserts the row with `bought_in_app true`; audit `messaging.number_bought` (ids only); at most once: a lost outcome shows "Not sure it was bought: refresh the list before trying again" and is never retried.
  - `twilioSender(db): SmsSender`: reads `twilio_account_sid` and the token (`connection_secret_read`, for this call only); POST `/Accounts/{sid}/Messages.json` with `MessagingServiceSid`, `To`, `Body`, `StatusCallback = appUrl("/api/hooks/twilio/status?m=<message id>")` (EF14: our id only, no contact data); delivery at most once; `mapError` → `TWILIO_<code>`; 401 → auth (connection `invalid`, steps held `CONNECTION_INVALID`, Task 9); the empty-balance code from Verify first is auth class too, with `last_error_code` naming it, so the step is held, not failed, and the card says "Add funds to your Twilio account, then press Check again".
  - Health: `PollSpec` `twilio_account` (`everyMs` 24 h) reads the Account; 401, `suspended` or `closed` → `invalid` with `TWILIO_HTTP_401`, `TWILIO_ACCOUNT_SUSPENDED` or `TWILIO_ACCOUNT_CLOSED`, and the card says what to fix in words; `active` again → `connected` and `engine_connection_restored`.
  - Card (`CONNECTOR_CARDS` "Twilio texting", `hiddenForPacks: ["funding", "credit-repair"]`, since gate 2a sends their texts through GHL only): the Account SID and Auth Token fields and "Connect" (owners and admins); `billedBy` "Texts and numbers are billed by Twilio to your Twilio account."; `afterDisconnect` "Disconnected. We deleted the saved Auth Token. Change it in your Twilio Console too." ("Disconnect" is Task 26's `disconnectProvider`; the Messaging Service and the numbers stay in the client's account, which owns them); the numbers with ticks and "Use these numbers", and "Find a number". Staff see the state in words, never the token field or a button.
- Status route `POST /api/hooks/twilio/status?m=<id>`: reads the raw body; finds message `m` (service role, its client id only); that client's `twilio_account_sid` must equal the form's `AccountSid` (else 403, nothing written); verifies `X-Twilio-Signature` with **that client's** token; updates the message only when `MessageSid` matches its stored provider id (a forged id changes nothing); `delivered`, `undelivered`/`failed` (+ `TWILIO_<ErrorCode>`); 30034 (unregistered) is recorded as the reason.
- **Usability acceptance:** an owner connects Twilio in 2 steps (paste the Account SID and the Auth Token, press "Connect"); the card says who bills the texts; adding numbers is one tick each and "Use these numbers", or "Find a number", read the price, "Buy this number".

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/twilio_own_account.test.sql (guard block; clients A and B with messaging rows; A has a twilio connection with its secret conn_twilio_<A> in Vault and one phone_numbers row; S staff assigned to A)
select has_column('public', 'messaging_settings', 'twilio_account_sid', 'the client''s own account SID replaces the subaccount column');
select hasnt_column('public', 'messaging_settings', 'twilio_subaccount_sid', 'no subaccount column is left');
select throws_ok($$update messaging_settings set messaging_service_sid = 'MG' || repeat('0', 32) where client_id in ((select a from fx), (select b from fx))$$, '23505', null, 'one Messaging Service belongs to one client');   -- superuser
select throws_ok($$update messaging_settings set twilio_account_sid = 'AC123' where client_id = (select a from fx)$$, '23514', null, 'an account SID has Twilio''s shape');
select is((select count(*) from phone_numbers), 1::bigint, 'staff read their client''s numbers');   -- S, aal2
select throws_ok($$insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'twilio', '+13125550199', 'PN' || repeat('1', 32) from fx$$, '42501', null, 'members cannot add a number');   -- S
-- superuser: delete A's twilio connection
select is((select count(*) from vault.secrets where name = 'conn_twilio_' || (select a from fx)), 0::bigint, 'disconnecting deletes the Auth Token');
select is((select count(*) from phone_numbers where client_id = (select a from fx)), 0::bigint, 'and the client''s numbers in Trifecta');
select is((select row(twilio_account_sid, messaging_service_sid, a2p_status)::text from messaging_settings where client_id = (select a from fx)), '(,,not_started)', 'and its account, its service and its Twilio A2P state');
```

```ts
// tests/unit/connectors/twilio-signature.test.ts
test("twilioSignature matches Twilio's documented example", ...)
test("a changed parameter or URL fails", ...)
// tests/integration/connectors-twilio.test.ts (mock Twilio with two accounts, one Full and one Trial)
test("connect refuses a trial or suspended Twilio account and stores nothing", ...)
test("the auth token is stored in Vault and never returned or logged", ...)
test("connect makes one Messaging Service in the client's account, even when pressed twice", ...)
test("two clients on one Twilio account get one Messaging Service each", ...)
test("attaching ticked numbers adds only those numbers to the client's service", ...)
test("buying a number needs an explicit confirm, and a changed price buys nothing", ...)
test("a text goes out through the client's messaging service with only our message id in the callback URL", ...)
test("a status callback with a bad signature is refused", ...)
test("a callback signed with another client's token is refused", ...)
test("a callback whose AccountSid is not the message's client's account is refused", ...)
test("a callback whose MessageSid does not match the message changes nothing", ...)
test("a delivered callback marks the message delivered", ...)
test("a lost send outcome is unknown and never re-sent", ...)
test("a 401 from Twilio holds the step and marks the connection invalid; a new token resumes it", ...)
test("an empty Twilio balance holds the step with Add funds, and Check again resumes it", ...)
test("the daily check marks a suspended account invalid", ...)
test("a held quiet-hours send goes at the open slot", ...)   // spec §13 integration
// tests/e2e/twilio.spec.ts (Twilio mock on TWILIO_MOCK_PORT)
test("an owner connects Twilio with two values and one button, and the card says Twilio bills the texts", ...)
test("staff see the Twilio card in words with no token field and no buttons", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/connectors/twilio-signature.test.ts tests/unit/admin-client-guard.test.ts`, `npm run test:int -- tests/integration/connectors-twilio.test.ts`, `npx playwright test tests/e2e/twilio.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the guards for `phone_numbers`.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(twilio): the client's own Twilio account and numbers, Send text at most once, signed status callbacks"`.

---


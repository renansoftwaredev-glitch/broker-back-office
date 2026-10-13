### Task 70: GoHighLevel texting: the client's connected GHL account as an SMS provider

Runs after Task 29, so the E4 gate (Task 30) covers it. Spec "Scope addition: texting through the connected GHL account" (Renan, 2026-10-09), amended by EN28 13 (PR9): a client can text through its own connected GHL account, billed by GHL, once **that client's own GHL location shows its own approved campaign**; a brand and campaign belong to one business's EIN, so Trifecta's own approval never covers a client's location (research §2). Carriers refuse credit repair (30950) and loan marketing (30942) on every 10DLC provider, GHL included, and those rejections cannot be resubmitted (research §2), so funding and credit status, document, stip and appointment texts are registered as informational, with the direct-lending flag where it applies; counsel question F23 stays parked (EN28 12). Every text still passes the whole send gate; for funding and credit-repair clients this is the only provider gate 2a accepts, and only for status, document, stip and appointment texts (F rule 14). GHL-PARITY E18 (non-native providers) and A28 (STOP sets DND) apply.

**Renan first:** nothing new for Trifecta. Per client, its GHL admin adds the Conversations permission that Verify first names to the private integration token the core CRM already stores (GHL: Settings → Private Integrations), and, if Verify first chooses the webhook path, adds a GHL workflow "Customer replied (SMS)" → "Webhook" with the address and header key Trifecta shows. Whether each funding status text fits the approved GHL campaign is counsel's question (F Appendix A item 23); until answered, the four content classes are the allowed set. The client's GHL location must show its own approved texting campaign (in GHL: Settings → Phone System → Trust Center).

**Verify first** (https://marketplace.gohighlevel.com/docs/, read for this task, findings in the report): the send-message endpoint (expected `POST /conversations/messages` with `type: "SMS"`, `contactId`, `message`), its response (the message id), the scope it needs and whether a private integration token may hold it; any idempotency mechanism (none assumed: delivery stays at most once); the contact fields `dnd` and `dndSettings.SMS.status` (`src/lib/ghl/types.ts` already reads them); the rate limits (GHL-PARITY Q1 gives 100 requests per 10 seconds and 200,000 a day, partly third-party: confirm; the core client's throttle already applies per location); whether the location's A2P (10DLC) brand and campaign status can be read through the API; how replies and STOP reach Trifecta without a key in a URL (a webhook from a GHL workflow with a custom header, or a poll of conversations every 5 minutes [A]); whether GHL adds its own opt-out line to outbound texts (then the content gate's "Reply STOP to opt out." is not added twice). Anything the pages do not confirm is not built on; the task follows the page, records the change, or stops BLOCKED.

**Used by:** "Send text" for every client whose `messaging_settings.sms_provider = 'ghl'` (every SMS path of every template, Task 30); funding and credit status texts (Task 72); replies and STOP from GHL (consent revoked, suppression, `message.replied`).

**Files:**
- Create: `src/lib/connectors/ghl-sms/spec.ts`, `src/lib/connectors/ghl-sms/sms.ts`, `src/lib/connectors/ghl-sms/inbound.ts`, `src/app/api/hooks/ghl/[publicId]/route.ts`, `supabase/migrations/<stamp>_ghl_sms.sql`, `supabase/tests/ghl_sms.test.sql`, `tests/unit/connectors/ghl-sms.test.ts`, `tests/integration/connectors-ghl-sms.test.ts`, `tests/e2e/ghl-texting.spec.ts`
- Modify: `src/lib/ghl/client.ts` and `src/lib/ghl/types.ts` (`sendSms`), `tests/e2e/mock-ghl.ts` (the conversations path; its port is `GHL_MOCK_PORT` from `tests/e2e/app-url.ts`, and the integration test points `GHL_BASE_URL` at `GHL_MOCK_URL`; EN6), `src/lib/connectors/sms.ts` (`ghl` branch), `src/lib/automation/{registry,catalog,describe}.ts`, `src/lib/automation/webhooks.ts` (`PRESETS.ghl_sms`), `src/lib/automation/polls.ts` (only if Verify first chooses polling), `src/lib/automation/needs.ts` ("Turn on GoHighLevel texting"), `src/lib/actions/connections.ts` (`enableGhlTexting`, `disableGhlTexting`, `confirmGhlA2p`), `src/components/sending-rules-form.tsx` ("Text through"), `tests/unit/admin-client-guard.test.ts` (allow `src/app/api/hooks/ghl/**`), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `ghl_connections` (`client_id`, `ghl_location_id`, `status`), `public.ghl_token_read(p_client_id bigint)` (Vault `ghl_token_<client id>`, service role), `createGhlClient` with `upsertContact`, `getContact`, its throttle and `GhlAuthError` / `GhlRateLimitError` / `GhlRequestError` (`src/lib/ghl/*`), `sync_map` (`record_type 'contact'`); `SmsSender`, `smsSenderFor` (Task 27); `handleInboundSms`, `sms_opt_out` (Task 28); `webhook_endpoints`, `keyMatches`, `readPath` (Task 11); `engine_connection_restored` (Task 7); gate 2a and gate 5 (Task 5).
- Produces:
  - `createGhlClient(...).sendSms(input: { contactId: string; message: string }): Promise<{ messageId: string }>`: tried once, never retried (a create, like the client's other creates).
  - `ghlSmsSender(db: ScopedDb): SmsSender` (`src/lib/connectors/ghl-sms/sms.ts`): needs `ghl_connections.status = 'connected'` and a `connections` row `provider 'ghl'`, `status 'connected'` (else `ProviderError("GHL_TEXTING_OFF", 401, false, null)`, auth class); reads the token with `ghl_token_read` for this call only; finds the GHL contact id in `sync_map`, else `upsertContact` by phone and first name (GHL matches an existing contact) and inserts the `sync_map` row `on conflict do nothing`; reads the GHL contact, and when `dnd` is true or `dndSettings.SMS.status === "active"` calls `sms_opt_out(client, phone, 'ghl_dnd')` and throws `ProviderError("GHL_DND", 400, false, null)` (permanent, in `PERMANENT_CODES`; the step's email fallback or `on_fail` applies, and the gate blocks the number from then on); then `sendSms`. Error map, exported as `toProviderError(error: unknown): ProviderError`: `GhlAuthError` → `GHL_HTTP_401` (auth: the `connections` row turns `invalid`, held `CONNECTION_INVALID` as Task 9 does); `GhlRateLimitError` → `GHL_HTTP_429` with its `retryAfterMs`; `GhlRequestError` with status 0 and `repeatable` false (sent, then lost) → `GHL_TIMEOUT`, reached (an `unknown` outcome on a send, never re-sent); status 0 and `repeatable` true (never sent) → `GHL_UNREACHABLE`, not reached (transient); 5xx → `GHL_HTTP_<status>`, reached (`unknown` on a send); other 4xx → `GHL_HTTP_<status>`, permanent. Only the code is kept: the error's message text is never stored or logged. Delivery `at_most_once`. `REASON_TEXT` gains `GHL_DND` "they are on do-not-disturb in GoHighLevel" and `GHL_TEXTING_OFF` "GoHighLevel texting is off for this client".
  - `smsSenderFor` returns `ghlSmsSender` for `sms_provider = 'ghl'`; `CONNECTOR_KEYS` gains `"ghl"` (the same key as its `connections.provider`); `CONNECTOR_CARDS` gains "GoHighLevel texting" ("Send texts through this client's GoHighLevel account, once its own texting registration is approved there.", outsideWait "Needs the GoHighLevel connection with the Conversations permission, and this account's own approved texting campaign", billedBy "Texts are billed by GoHighLevel to your GoHighLevel account."); `workflowNeeds` says "Turn on GoHighLevel texting" when the client texts through GHL and it is off. No new executor line: "Send text" already goes through `smsSenderFor`.
  - Migration `ghl_sms`: `public.ghl_a2p_confirm(p_client_id bigint, p_approved boolean) returns void` (definer; `require_client_admin` then aal2; sets `a2p_status` to `approved` or `not_started` with `a2p_provider = 'ghl'`; audit `messaging.ghl_a2p_confirmed`). It exists only if Verify first finds no API for the location's A2P status; otherwise a daily `PollSpec` writes the same columns from GHL and this function is not created.
  - Actions (`"use server"`, `requireClientAdmin` first): `enableGhlTexting(input: { client_id: number }): Promise<ActionResult<{ address: string | null; key: string | null }>>`: refuses unless `ghl_connections.status = 'connected'` ("Connect GoHighLevel first, in Settings → GHL"); checks the Conversations permission with the read Verify first names; upserts `connections` (`provider 'ghl'`, `status 'connected'`, `account_ref` = the location id, `vault_secret_name` null: the core token is never copied, and deleting this row deletes no secret); on the webhook path creates the inbound endpoint (`preset 'ghl_sms'`, `auth_mode 'header_key'`, `header_name 'x-trifecta-key'`) and returns its address and key once; `engine_connection_restored(client, 'ghl')`; audit `connection.connected` (provider only; `p_actor` = the member, EF29; the token read uses the service role from `connections.ts`, on the allow-list since Task 27). `disableGhlTexting({ client_id })` deletes that row and the endpoint. `confirmGhlA2p({ client_id, approved })` calls `ghl_a2p_confirm`; its checkbox reads "This client's own GoHighLevel account shows an approved texting campaign" (EN28 13: Trifecta's own approval does not count).
  - Route `POST /api/hooks/ghl/[publicId]` (no-store; raw body ≤ 262,144 bytes; the endpoint must have `preset 'ghl_sms'`): `keyMatches` on `x-trifecta-key` (401 otherwise, nothing written) → the fields Verify first names (phone, body, message id) → `normalizePhone` → `handleInboundSms(db, { provider: "ghl", ... })` → 200; writes the endpoint's `last_delivery_at`, `last_status`. On the polling path the same `handleInboundSms` runs from a `PollSpec` instead.
  - "Text through" select on the Sending rules card: "Twilio" and "GoHighLevel" (Task 59 adds "Telnyx"); a status-only client sees "GoHighLevel" only, with the line "Funding and credit texts go through GoHighLevel only, and only for status, document, stip and appointment messages."
- **Usability acceptance:** an owner turns on GoHighLevel texting from the Connections page in 2 clicks ("Text through GoHighLevel", then "Turn on"), copies the reply-hook address and key with one Copy button each, and the card says in one sentence what is still missing ("Add the Conversations permission to the GoHighLevel key", "Set up the reply webhook in GoHighLevel"); a funding or credit client's owner is never offered Twilio.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/connectors/ghl-sms.test.ts
test.each([
  [new GhlAuthError(401), "GHL_HTTP_401", "auth"],
  [new GhlRateLimitError(5_000), "GHL_HTTP_429", "rate_limit"],
  [new GhlRequestError(0, "", undefined, false), "GHL_TIMEOUT", "unknown"],
  [new GhlRequestError(0, "", undefined, true), "GHL_UNREACHABLE", "transient"],
  [new GhlRequestError(422, "bad"), "GHL_HTTP_422", "permanent"],
])("a GHL error %o maps to %s and its engine class %s", ...)   // classify(toProviderError(e), "at_most_once")
// tests/integration/connectors-ghl-sms.test.ts (tests/e2e/mock-ghl.ts; Twilio mock answers 404 to everything)
test("a client set to GHL sends the text through GHL and nothing through Twilio", ...)
test("turning on GHL texting opens no text until this client's own GHL campaign is confirmed or read as approved", ...)
test("a contact with no GHL id is upserted once, mapped, then texted", ...)
test("a contact on SMS DND in GHL is not texted, is suppressed, and the step falls back to email", ...)   // Review Focus 1
test("a lost send outcome is unknown and never re-sent", ...)
test("a 401 marks GHL texting invalid and holds the step; turning it on again resumes it", ...)
test("an inbound STOP through the GHL hook suppresses the number and blocks the queued text", ...)
test("a reply through the GHL hook ends a run set to stop on reply", ...)
test("a wrong header key is refused and nothing is written", ...)
test("turning GHL texting off leaves the GHL sync token in Vault", ...)
test("no log line carries the token, the phone or the text", ...)
// tests/e2e/ghl-texting.spec.ts
test("an owner turns on GHL texting in 2 clicks and copies the reply hook address and key", ...)
test("a credit-repair client's Text through offers GoHighLevel only", ...)
```

```sql
-- supabase/tests/ghl_sms.test.sql (only when ghl_a2p_confirm is created; guard block; S assigned to A, D admin)
select throws_ok($$select ghl_a2p_confirm((select a from fx), true)$$, 'CR007', null, 'staff cannot confirm A2P');
select lives_ok($$select ghl_a2p_confirm((select a from fx), true)$$, 'an admin confirms GHL A2P');   -- D
select is((select a2p_status || ':' || a2p_provider from messaging_settings where client_id = (select a from fx)), 'approved:ghl', 'the approval belongs to GHL only');
select is((select action from audit_log order by id desc limit 1), 'messaging.ghl_a2p_confirmed', 'it is audited');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/connectors/ghl-sms.test.ts`, `npm run test:int -- tests/integration/connectors-ghl-sms.test.ts`, `npx supabase db reset && npm run test:db`, `npx playwright test tests/e2e/ghl-texting.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, by the Verify first findings.
- [ ] **Step 4: Run** the same, plus `npm run test:int -- tests/integration/worker.test.ts` (the GHL sync still passes with the client change), then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(ghl): text through the client's GoHighLevel account behind the send gate; replies and STOP from GHL"`.

---


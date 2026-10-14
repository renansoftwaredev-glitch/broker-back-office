# Task 41 report: Authorize.net through its hosted payment page (lane 1)

**Status: DONE_WITH_CONCERNS.** Every gate step is green. The concerns are things only a real Authorize.net sandbox can confirm, plus a few design calls for the reviewer.

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, on 0ad7ec0. Files were staged by path only. Nothing under .superpowers/, .claude/, docs/design/slogan-options.png, docs/screenshots/ or scripts/walkthrough/ was staged. Not pushed. send_gate and call_record were not touched, and no committed migration was edited.

## Commits
- 3cebf9e feat(db): provider notifications applied once, refunds counted once, refunds and voids sent at most once (Task 41, part 1)
- 20d304c feat(payments): Authorize.net provider through its hosted payment page (the brief's subject)
- 2edaabb test(e2e): an owner connects Authorize.net for a funding client; the pay page holds no card field and posts a fresh token (Task 41)

## Built, file by file

### SQL: `supabase/migrations/20261014090131_authorize_net.sql`
Made with `npx supabase migration new`. No existing function is re-created.

**Tables** (no API role reaches either):
- `private.provider_events` (client, provider, event id; index on `received_at`).
- `private.provider_requests` (client, provider, request key, status `sending` / `done` / `failed` / `unknown`).

**Functions.** All are service-role only, take `p_client_id` first so they go through scopedDb, and have every grant stated explicitly:
- `public.provider_event_seen` and `public.provider_event_done`: a notificationId is applied once per client (row 38). Ids older than 30 days are purged [A], except refund keys.
- `public.payment_refund_once(client, provider, refund id, payment ref, cents, at)`:
  - A refund transaction is added to its payment's refunds once, in one transaction with its `refund:<id>` key.
  - Refunds are capped at the payment's amount and go through `payment_record`.
  - It returns null (writes nothing) when the payment is not this client's.
  - Reason: Authorize.net's refund events carry only the refund's own amount (row 34).
- `public.provider_request_begin` and `public.provider_request_finish`: our own refund or void is sent at most once (row 46: there is no idempotency key).
  - `go`: a new request, or one that was refused earlier.
  - `done`: already sent and accepted.
  - `unknown`: one being sent now, or one whose outcome was lost. It is never sent again by itself.
- `private.provider_args_ok`: an immutable check helper; execute revoked from public, anon and authenticated.

**pgTAP:** `supabase/tests/authorize_net.test.sql` (24 tests: dedupe per client, refunds once and capped, foreign payments ignored, request states, grants).

### TypeScript
**`src/lib/payments/providers/authorizenet.ts`** (server-only). The money logic:
- **Hosts.**
  - `AUTHORIZENET_SANDBOX=true` selects the apitest/test hosts; otherwise production is used.
  - `AUTHORIZENET_BASE_URL` (tests only) points at the mock.
- **API calls** (`anetCall` / `anetRequest`):
  - JSON is built in the reference's element order, with merchantAuthentication first (row 21).
  - A leading byte-order mark is stripped from answers.
  - `messages.resultCode` Error becomes `ANET_<E-code>`: E00007 and E00008 are 401 (auth), E00011 is 403, E00001 is 503, anything else is 400. A transaction's own error becomes `ANET_TX_<code>` (400).
- **Webhook REST:** HTTP Basic (row 26).
- **`checkKeys`:** runs `authenticateTestRequest` and then `getUnsettledTransactionListRequest`, which catches E00011 (row 47).
- **Credentials:**
  - `anetCredentials` reads the two keys from Vault as JSON. The API Login ID is the connection's `account_ref`.
  - A missing or pending connection is `CONNECTION_MISSING`. A stopped connection is auth (401), so the step holds.
- **Webhook in the client's account:**
  - `ensureAnetWebhook` makes our webhook, or switches the existing one back on with our events.
  - `removeAnetWebhook` removes it on Disconnect.
  - `anetHookUrl(id)` is `/api/hooks/authorizenet/<connection id>`.
- **Our reference:** `anetRef(client, key)` is `T` plus 19 hex characters (20 in all, row 3), the same on every retry of a key.
- **The /pay/ token:**
  - `payToken` / `readPayToken`: base64url of `<client>.<ref>`, a dot, then HMAC-SHA256 under LINK_TOKEN_SECRET.
  - The server makes it (EN153). It is compared in constant time.
- **The hosted page:** `hostedPageRequest` / `hostedPageToken` send:
  - authCaptureTransaction for the amount due, with `refId` and `order.invoiceNumber` set to our reference;
  - the customer's email when there is one;
  - `showBankAccount: false` (row 11);
  - `merchantName` set to the business name only (row 12);
  - a return URL of `/pay/<token>?done=1` and a cancel URL of `/pay/<token>`.
- **`transactionDetails`:** runs getTransactionDetails and keeps only the masked last four digits of the card. E00040 (not found) is null.
- **`notificationEffect`:**
  - Paid only when the transaction is captured (`capturedPendingSettlement` or `settledSuccessfully`) and either responseCode is 1 or the event is `fraud.approved`.
  - A held payment waits.
  - A decline, an error or `fraud.declined` is a failed payment.
  - A refund is matched to its original through `refTransId`; a void through the voided transaction's own id.
  - Every payment needs our reference in `order.invoiceNumber` (rows 33–35).
- **`anetSignatureOk`:** checks `sha512=<128 hex>`, HMAC-SHA512 over the raw body with the Signature Key as a plain string, in either case and in constant time (row 30, EN192 3).
- **The provider object:**
  - `createLink` and `createInvoice` return our `/pay/` URL with nothing sent to Authorize.net. A connection is required, and the APP_URL must be https: `APP_URL_NOT_HTTPS` otherwise, because `invoices.hosted_url` takes https only.
  - `voidInvoice` and `deactivateLink` do nothing, because our page stops at once.
  - `refund` reads the live status first. Before settlement it voids the whole amount only (a partial amount is `ANET_PARTIAL_BEFORE_SETTLEMENT`). After settlement it refunds, with the last four digits and `XXXX`. Anything else is `ANET_NOT_REFUNDABLE`. Each request is sent once through `provider_request_*`, and a lost answer is `ANET_OUTCOME_UNKNOWN`, which errors.ts puts in LOST_CODES.
  - `parseWebhook` checks the signature only.

**Other TypeScript changes:**
- `src/lib/connectors/authorizenet/spec.ts`:
  - `authorizeNetCard` covers what it does, the "disputes are not tracked" sentence, the First line (rows 24, 27, 47, 16), the fee line and the after-Disconnect sentence. The card is shown to every pack.
  - Also here: the input regexes (Login ID up to 25 characters, Transaction Key 16, Signature Key letters and digits up to 256 [A]), `ANET_INVALID_WORDS` and `ANET_EVENTS`.
- `src/app/api/hooks/authorizenet/[connectionId]/route.ts`, in order:
  1. Reads the body with a 1 MB cap.
  2. Finds the connection by id, the one cross-client lookup (ruling 53). Not Authorize.net is 404; a client in Deleted is 200.
  3. Checks the signature with that connection's own Signature Key (401 on failure).
  4. Answers 200 for a notification already seen.
  5. Re-fetches the transaction and applies its effect:
     - a payment only when it is for an invoice or link of ours (EN160a);
     - a refund through `payment_refund_once`;
     - a void as a full refund of a payment we recorded.
  6. Marks the notification done and answers 200. A failure answers 500, so Authorize.net retries.
  - Logs hold codes and ids only. There is a TODO for Task 89's `watched()`, which is not on this branch (carry 10).
- `src/app/(public)/pay/[token]/route.ts`:
  - **GET** shows the business, what the payment is for, the amount due and one "Pay $X" button. It has no input at all. With `?done` it thanks the customer and says the payment is being confirmed; it never marks anything paid.
  - **POST** asks for a fresh hosted token at click time. It answers with a form that posts only the hidden `token` to Authorize.net's page, sent by a one-line script, with a button for browsers without JavaScript.
  - A paid invoice says so. Not open, a changed token or a client in Deleted gets the same 404 words. A refusal from Authorize.net gets a 503 page that names the business.
  - Every answer sends no-store, noindex, no-referrer, frame-ancestors 'none' and DENY.
  - Logs never hold the token.
- `src/lib/actions/connections.ts`:
  - `connectAuthorizeNet`, in order:
    - owner or admin check, a refusal for demo agencies, and an APP_URL check;
    - the keys checked; a refusal is in words and stores nothing;
    - a pending row, then the keys in Vault;
    - the webhook made, or the address to add by hand in the answer;
    - the connection marked connected;
    - Authorize.net becomes the default provider when the default was Manual;
    - held runs woken.
  - Disconnect (`tellProvider`) removes our webhook as a best effort.
- `src/components/connection-controls.tsx` (`AuthorizeNetConnect`) and `connections-panel.tsx`:
  - The form has three labelled fields; the two keys are password fields, cleared after every try.
  - The status message takes focus and gives the by-hand webhook step when one is needed.
  - Disconnect has a confirm question. Invalid states have their own words.
- `src/lib/payments/capabilities.ts`: authorize_net = links, invoices, refunds, partial refunds. `provider.ts`: BUILT gains `authorize_net`. `catalog.ts`: the card.
- `src/lib/automation/errors.ts`: `ANET_OUTCOME_UNKNOWN` added to LOST_CODES. `describe.ts`: words for the new reason codes.
- `src/proxy.ts`: `/pay/` skips the proxy.

### Tests
- **Unit:**
  - `tests/unit/payments/authorizenet.test.ts` (12): reference, token, signature, effects, hosted request order, capabilities, card.
  - `proxy-matcher.test.ts` (+4 paths).
  - `admin-client-guard.test.ts`: `src/app/(public)/pay/**` is on the allow-list, and the webhook route's `from connections` is pinned (ruling 53).
- **Integration:** `tests/integration/payments-authorizenet.test.ts` (10) and the mock `tests/integration/mocks/authorizenet.ts`. The ten cover:
  - connect: keys checked, Vault only, webhook, default;
  - refusals: wrong keys, the Details switch off, staff, and a refused webhook giving the address to add by hand;
  - one link per step key with nothing sent;
  - **"the pay page makes a fresh hosted token at click time and contains no card input"**;
  - a signed payment recorded once on our reference, with bad signature, unknown connection, foreign sale, ignored event and failed re-fetch cases;
  - held payment, its approval and decline, and a declined card;
  - void and refund each sent once, a partial refund before settlement refused, a lost answer left unknown, and the webhook counting each refund once;
  - a funding fee invoiced, sent with its /i/ link and paid, which marks the fee paid;
  - **the invoice chaser end to end with Authorize.net as the default** (GHL row M2's Better test);
  - Disconnect removing the keys and the webhook.
- **E2E:**
  - `payments.spec.ts` +1: an owner connects Authorize.net on a funding client in one form (axe passes); it becomes the default; the customer's pay page names the business only, has no input, passes axe, and its Pay button posts a fresh token to the mock form.
  - `connections.spec.ts`: 7 cards became 8.
  - `playwright.config.ts` / `app-url.ts`: the Authorize.net mock on port 4694 (`AUTHORIZENET_BASE_URL`).
  - `users.ts`: `seedProviderInvoice`.

## Gate (each run once, in this checkout; migration applied with `supabase migration up`, no db reset)
| Step | Result |
|---|---|
| `npm run test:db` | 96 files, 4802 tests, PASS |
| unit (`npx vitest run`) | 190 files, 4748 tests, PASS |
| `npm run test:int` (NODE_OPTIONS 4096) | 49 files, 488 tests, PASS (353 s) |
| typecheck / lint | clean / clean |
| build | compiled, 30/30 pages (`/pay/[token]`, `/api/hooks/authorizenet/[connectionId]` listed) |
| gen:types | no diff (types committed in 3cebf9e) |
| e2e payments + invoices + connections + funding-money + funding-hq | 36 passed (2.5 min) |
| `npm run demo:reset` | done |

The whole e2e suite was not run. `users.ts` only gained one new export, and `playwright.config.ts` only gained one env value.

## Seen failing first
- **pgTAP `authorize_net.test.sql`:** planned 24 and ran 0, because the functions did not exist yet. After the migration, 24/24 passed.
- **Unit:** `authorizenet.test.ts` failed on import before the module existed. The 2 new `/pay/` proxy cases failed before `proxy.ts` changed.
- **Found by the suite and fixed:**
  - `describe.test` caught the missing words for `ANET_OUTCOME_UNKNOWN`, and "API" inside a reason sentence.
  - The integration run caught `invoices.hosted_url`'s https check: with an http APP_URL the link could not be kept. This led to `APP_URL_NOT_HTTPS` and https in the tests.
- **Mutant:** with the refund's "done" guard removed, the refund test failed. It was restored.
- **Written after the code (not seen red):** the integration tests and the e2e test. The e2e test's first failure was my own test bug (axe needs a browser context).

## Untested (mocks only; never called real Authorize.net)
- **The webhook signature format** (row 30 NOT FOUND, third-party consensus): the `sha512=` prefix, upper-case hex, and the key used as a plain string.
- **The BOM, and the shapes of real answers:** the webhook REST list and PUT bodies, and `transactionResponse`.
- **Whether `void.created`'s `payload.id` is the voided transaction:** assumed, because the void response returns the original transId.
- **What getTransactionDetails reports after `fraud.approved`:** the code pays on captured plus `fraud.approved` whatever the responseCode.
- **The 24-hour Signature Key overlap** (row 18).
- **E00011's real wording**, and **Authorize.net's own hosted page**.
- **Deferred (EN7):** "a credit-repair client invoices a payable charge through Authorize.net and the charge becomes paid". It waits for credit repair (carry in F's task-30-carries.md).

## Concerns
1. **Confirm with one real sandbox notification before going live** (EN192 3): the signature scheme, the BOM, and the void payload id.
2. **Paying twice:** two tabs or two clicks can produce two payments once Authorize.net's 120-second duplicate window has passed. Both are recorded, and the invoice shows overpaid.
3. **A just-voided invoice can still be paid:** voiding or closing an invoice here stops our page at once, but a hosted page the customer already opened stays usable for up to 15 minutes (row 2). A payment made there is recorded on the voided invoice.
4. **The receipt shows our reference:** Authorize.net's page and receipt show our 20-character reference (`T…`) as the invoice number, not `INV-0001`. Our number is not known when a link is made (EN160a).
5. **Pay links in stored copies:** `/pay/` links are masked in stored message copies only for status-only clients ([payment link], the existing path). For other clients they stay readable, as Stripe's links do. EN14 lists `/d/` and `/p/`; a ruling could add `/pay/` to `redact_text`.
6. **https is required:** APP_URL must be https to make Authorize.net links. Local http dev answers `APP_URL_NOT_HTTPS`, and the e2e test seeds the invoice directly.
7. **Sandbox or live is per deployment** (`AUTHORIZENET_SANDBOX`), not per client.
8. **The default is changed on connect:** connecting makes Authorize.net the default when the default was Manual. This is my call, matching how Resend picks the email sender, and is untested beyond funding and plain clients.
9. **Reconnecting with a different account:** the old account's webhook stays at the same address. Its posts fail our signature check (401), and Authorize.net then switches it off.
10. **Disputes are not tracked:** Authorize.net sends no dispute events. The card says so.
11. **Task 89:** the webhook route carries a TODO for `watched()`, which is not on this branch.
12. **Migration ordering:** 20261014090131 is newer than lane 2's migrations. Order it at the cherry-pick.

## Release notes for Renan
1. **Database:** apply migration 20261014090131. No pack change, no seed.
2. **Environment:**
   - staging (sandbox accounts): `AUTHORIZENET_SANDBOX=true`;
   - production: leave it unset;
   - both: APP_URL must be https and LINK_TOKEN_SECRET must be set.
3. **Per client, in Authorize.net:**
   - Open Account, Settings, Security Settings, General Security Settings, API Credentials and Keys (in the new interface: Account, Account and API Settings, API Credentials and Keys).
   - Copy the API Login ID, and make a Transaction Key and a Signature Key. **The Signature Key must exist before webhooks work.**
4. **A new Transaction Key ends the old one after 24 hours.** Your GoHighLevel connection to Authorize.net breaks unless GoHighLevel gets the new key the same day. Otherwise keep GoHighLevel until the cutover.
5. **Two account settings:**
   - Keep "Authorized API IP Addresses" off.
   - If connecting says "Transaction Details API" (error E00011), turn that switch on.
6. **The webhook is made automatically on Connect.** If Authorize.net refuses, the card shows the address to add under Account, Webhooks, with every payment event, set to active.
7. **Payment form:** fields marked required under Account, Payment Form can cause errors on the hosted page (row 10). Keep them off.
8. **Before going live:** run one sandbox payment and check that the webhook is accepted. This confirms the signature format.
9. **Disputes:** watch for them in Authorize.net; the app does not track them.

## Final message
DONE_WITH_CONCERNS. Commits 3cebf9e, 20d304c, 2edaabb.

Tests:
- pgTAP 4802 (96 files), unit 4748 (190 files), integration 488 (49 files);
- typecheck and lint clean, build OK, gen:types no diff;
- e2e payments, invoices, connections, funding-money and funding-hq: 36/36;
- demo:reset done.

Concerns:
- Only one real sandbox notification can confirm the signature format, the BOM and the void payload id.
- A second payment is possible after the 120-second duplicate window, and a hosted page opened before a void stays usable for 15 minutes.
- The receipt shows our `T…` reference, not INV-number.
- `/pay/` links are masked in stored copies only for status-only clients.
- https APP_URL is required to make links.
- Sandbox or live is set per deployment.
- Connect makes Authorize.net the default when it was Manual.
- No dispute tracking.
- A Task 89 `watched()` TODO is in the webhook route.
- Order migration 20261014090131 at the cherry-pick.
- The credit-repair charge test is deferred (EN7).

Release notes for Renan are in this report.

# Task 26 report: Stripe Connect for clients, Disconnect for every connection, the overdue sweep, the invoice chaser, the E3 gate

**Status: DONE_WITH_CONCERNS** (every gate step green after the fixes below; concerns are setup and product calls, listed at the end)

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine. Not pushed. Staged by path only; nothing under .superpowers/, .claude/, docs/design/slogan-options.png, docs/screenshots/ or scripts/walkthrough/ staged.

## Commits
- f17e73c feat(db): Stripe told first on disconnect, PY001 on connections, one client per Stripe account, provider numbers, the overdue sweep, disputes and voids from the provider, billing status guard (Task 26, part 1)
- 14feec4 feat(stripe): Connect payments on the client's own account with no platform fee, disconnect for every connection, overdue sweep, invoice chaser and payment link on job complete (the brief's subject)
- 76ab3b2 test(e2e): Stripe as default with its pay link, no Stripe for funding or credit repair, Disconnect Google; the e2e app calls a Stripe mock
- 1abe659 test: a pack applied to a client installs the invoice chaser, the payment receipt and the payment link when a job is done
- 8d8e09a test(e2e): the Stripe card and the three payment templates in the counts; the move's status line found beside the owner picker's; Connect Stripe in a transition (E3 gate)

Other sessions' chore(sdd) commits are interleaved on the branch; I did not touch them.

## Verify-first outcome (EN168)
OAuth stays for existing **Standard** accounts (verify row 1): it is the only documented way for a client to connect the Stripe account it already has. Stripe's own page says "OAuth isn't recommended for new Connect platforms" (row 2); recorded here as ruled. Accounts v2 was not used. If Renan ever prefers new accounts made by Trifecta, the v2 settings are (row 6): `POST /v2/core/accounts` with `dashboard: "full"`, `defaults.responsibilities.fees_collector: "stripe"`, `defaults.responsibilities.losses_collector: "stripe"`, `configuration.merchant.capabilities.card_payments.requested: true`; that always makes a new account, never attaches an existing one.

## Built, file by file

### SQL (`npx supabase migration new`; no committed migration edited)
- `20261014020653_connection_disconnect.sql`: `public.connection_disconnect` re-created from its only body (20261013022932), grants restated. New: a `stripe` row still `connected` with an account raises **PY003** ("Disconnect Stripe from its card, so Stripe is told first."), so a member calling the RPC directly cannot skip Stripe's deauthorize (Task 27 review M9). Rows of any other provider go whatever their status (a pending row and its Vault secret too: Task 20's carry).
- `20261014020655_invoice_sweep.sql`:
  - `private.refuse_stripe_connection()` (definer) + `before insert or update` trigger on `connections`: PY001 for `stripe` on a funding or credit-repair client.
  - Partial unique index `connections (account_ref) where provider = 'stripe'`: one Stripe account belongs to one client, so a Connect event finds one client.
  - `invoices.provider_number` (EN169); `private.invoice_number` re-created from its newest body (20261013233401): it now always numbers (`INV-0001` is the only `number`).
  - `private.invoice_overdue_sweep(p_limit int default 1000)`, cron `invoice-overdue-sweep` at `'5 * * * *'`: open or partly paid invoices (kind `invoice`) of clients not in Deleted, due before the client's local today, emit `invoice.overdue` once per invoice per local day (source `sweep`, external id `overdue:<id>:<local date>`), skipping today's already emitted before the limit. No API role executes it.
  - `public.payment_disputed(client, provider, provider_payment_id)` (service role, definer): a known payment's dispute emits `payment.disputed` (subject its invoice) and the timeline line "Payment disputed (Stripe)" with no amount.
  - `public.invoice_closed_by_provider(client, provider, provider_invoice_id, status)` (service role, definer): void / uncollectible at the provider closes an open invoice here and emits `invoice.voided` once (the chaser's goal; the sweep stops).
  - `private.client_billing_stripe_guard` re-created from its newest body (20261014013557): a member's write that changes `billing_status` on a row already linked to a Stripe customer raises 42501 (carry 21, EN174).
- pgTAP: `supabase/tests/connection_disconnect.test.sql` (14: the brief's six, a pending row and its secret, PY003 and the refusal deleting nothing, disconnect after the server marks it, one audit row per disconnect); `supabase/tests/invoice_sweep.test.sql` (31: once per local day across UTC+14 / UTC-11 clients, never today / paid / void / payment link / Deleted, external id, cron schedule, no API role; PY001 insert and update for both packs, other clients allowed, one account per client; provider_number; disputes; void/uncollectible once; service role only; billing status guard).

### TypeScript
- `src/lib/payments/providers/stripe.ts` (server-only): `stripeProvider` — `createLink` (Payment Link with inline `price_data`, `completed_sessions.limit 1`), `createInvoice` (customer found by lower-cased email or made; invoice `send_invoice` with `due_date` or `days_until_due`, then the item with `invoice=<id>`, then finalize, then `hosted_invoice_url`; EN168 row 33), `refund` (PaymentIntent, partial amounts), `parseWebhook` (the interface's reader). Every call carries `stripeAccount` (Stripe-Account) and an `Idempotency-Key` = step key + suffix (`:link`, `:customer`, `:invoice`, `:item`, `:finalize`, `:refund`). No call sets any application fee. `connectedAccount()`: missing/pending → `CONNECTION_MISSING`; invalid → `STRIPE_DEAUTHORIZED` 401 (auth: the step holds `CONNECTION_INVALID`). A 401 / 403 `account_invalid` from Stripe is `STRIPE_DEAUTHORIZED` too. `connectEffects()`: re-fetches on the event's account (session paid only on `payment_status === "paid"`; invoice.paid via its `payments` list; invoice.payment_failed while open; voided / uncollectible; charge.refunded by the re-fetched charge's `amount_refunded`; dispute by its PaymentIntent); deauthorized is not re-fetched; a 401/403/404 re-fetch is "nothing to do", never a retry. Payments are keyed on the PaymentIntent id.
- `src/lib/connectors/stripe/connect.ts` (server-only): `stripeConnectConfigured`, `stripeAuthorizeUrl` (`response_type=code`, `client_id`, `scope=read_write`, `state`, `redirect_uri`), `exchangeStripeCode` (SDK `oauth.token` with `maxNetworkRetries: 0`: never retried, row 11; only `stripe_user_id` kept), `deauthorizeStripe` (`invalid_client` = already gone).
- `src/lib/connectors/stripe/spec.ts`: `stripeCard` (does, outsideWait per row 3, `billedBy` and `afterDisconnect` verbatim from the brief, `hiddenForPacks: ["funding", "credit-repair"]`), `STRIPE_INVALID_WORDS`, `CONNECT_EVENTS`, `stripeReturnNotice`.
- `src/app/api/oauth/stripe/callback/route.ts`: state consumed first (member session), Stripe's refusal → `stripe_denied`, funding/credit-repair → `stripe_not_allowed` before the code is used, code exchanged once → `stripe_failed` on failure, row upserted for that client only (PY001 → `stripe_not_allowed`, 23505 → `stripe_in_use`), `engine_connection_restored`, 303 no-store.
- `src/app/api/hooks/stripe/connect/route.ts`: 503 unset, 1 MB cap (413), signature on the exact text (400), livemode must match the key's mode, `event.account` must be one client's stripe `account_ref` (else 200, nothing written), event-id dedupe (Task 25's `stripe_event_seen/done`), deauthorized → connection `invalid` / `STRIPE_DEAUTHORIZED`; payments recorded through `payment_record` with `provider: "stripe"` only for an invoice/link Trifecta made or a refund of a payment it recorded; disputes and voids through the two new functions; 500 on failure.
- `src/lib/actions/connections.ts`: `startStripeConnect` (requireClientAdmin, PY001 words for funding/credit-repair before any state, not-set-up and no-APP_URL words, `oauth_state_create(provider 'stripe', ['read_write'])`, redirect). `disconnectProvider` now tells the provider first (`tellProvider`): Stripe → deauthorize (a failure logged as a code; the delete still happens), then the row marked `invalid` / `STRIPE_DISCONNECTING` by the service role, then the member's `connection_disconnect`; Google → the refresh token revoked at Google's `/revoke` (Task 20's carry; best effort).
- `src/lib/connectors/google/oauth.ts` `revokeGoogle`; `google/spec.ts` gives the Google card its `afterDisconnect` sentence (the brief's).
- `src/lib/payments/{capabilities,provider}.ts`: Stripe = links, invoices, refunds, partial refunds (the rest false until built); `BUILT.stripe`; the registry counts `invalid` connections so a stopped account holds instead of failing.
- `src/lib/automation/executors.ts`: payment steps name the provider's connection on the step (auth → that connection, `CONNECTION_INVALID` hold); none usable → `CONNECTION_MISSING`; createLink looks the invoice up by provider and provider id before inserting (EN160a).
- `src/lib/automation/needs.ts` + `src/lib/actions/workflows.ts`: a text using `{{invoice.pay_link}}` needs a payment provider; a published version's needs include the default provider's connection (carry 9).
- `src/lib/payments/spec.ts`: triggers `invoice.overdue` and `invoice.voided`; `definition.ts` GOAL_EVENTS + `invoice.voided` (words in step-card, gallery, test-run). `placeholders.ts` + `conditions.ts`: `{{invoice.number}}`.
- `src/lib/actions/payments.ts` `createInvoice`: with a provider that hosts invoices, a draft row, then the provider's invoice (key `invoice:<client>:<id>`), then the row opens with `hosted_url` and `provider_number`; any failure removes the draft and says so in words.
- UI: `src/components/connection-controls.tsx` (`StripeConnect`, generic `DisconnectControl` with confirm, focus to "Yes, disconnect …", the sentence after in a focused live region); `connections-panel.tsx` (Stripe card, Disconnect on Google and Stripe, Stripe invalid words); Connections page shows the Stripe return notices; `invoice-list.tsx` shows "Pay link for INV-…" (https only, new tab announced) and the provider's own number.
- Carry 12 (M4) and 20: `src/lib/connectors/stripe/platform.ts` — `setupFeeLink` returns `{id, url}`; the pay action stores `link_id`; `retireSetupFeeLink` turns off the newest earlier version's link (only one whose metadata names this proposal) before a new version is sent (`OLD_LINK_ON` words if Stripe cannot); a paid session is recorded on the proposal's own client whenever one of its versions offered that link, else logged `STRIPE_LINK_UNKNOWN` and thrown (500, retryable).
- Templates (no pack version bump, as Task 83; local db reset + seed:packs): `packs/shared/workflows.json` `invoice_chaser` (texts first with email fallbacks per EN141 on days 1/7/14, task day 30, reentry never, goals payment.received, payment.disputed, message.replied, invoice.voided) and `payment_receipt` (ghl-gaps #8; no amount); `packs/base/job-estimate.json` `payment_link_on_complete` (delivery/completed → link for deal value → email → move to delivery/invoiced → wait payment.received 7 days → task).

### Tests changed or added
- `tests/integration/connectors-stripe-connect.test.ts` (12): the brief's ten names plus "connecting Stripe keeps only the account id, exchanges the code once, and makes invoices with their pay link on that account" and "disconnecting Google revokes its saved access at Google and deletes it".
- `tests/integration/connectors-stripe-platform.test.ts`: +2 (carry 20; carry 12), one expectation updated (`link_id`). `pack-templates.test.ts` updated list.
- Mocks: `mocks/stripe.ts` (Stripe-Account per request, objects per account, customers, invoices/items/finalize, payment link get/update, refunds, charges, disputes, `/oauth/token` once, `/oauth/deauthorize`, fixed port/key for e2e); `mocks/google.ts` (`POST /revoke`, `revocations`).
- Unit: `tests/unit/connectors/stripe-card.test.ts` (7, new); content.test (+3 template tests, lists), capabilities, gallery, registry, placeholders, definition, describe, admin-client-guard (ruling 53 pins for the Connect route).
- E2E: `payments.spec.ts` +3 (the brief's three); connections/workflows counts; funding-money locator (see E3 gate).

## Test results (exact)
- `npm run test:db`: **88 files, 4585 tests, PASS**.
- Unit: **184 files, 4665 tests pass**.
- Integration (NODE_OPTIONS 4096): **44 files, 429 tests pass** (427.8 s). The first full run had 1 failure: pack-templates' installed-template list (fixed).
- typecheck clean; lint clean (two unused-symbol warnings removed); build OK (after the last change); gen:types: no diff (types committed in f17e73c).
- `npx supabase db reset` (local) + `npm run seed:packs` (13 packs) + `npm run demo:seed` before the e2e runs; `npm run demo:reset` at the end: done.

## E3 gate (whole e2e suite)
- Whole suite, one run: **307 tests: 288 passed, 3 failed, 16 did not run** (19.3 min). Failures:
  1. `connections.spec.ts:239` expected 6 cards; the Stripe card is the 7th (test update).
  2. `workflows.spec.ts:1235` gallery headings and counts (Job / estimate business category, 11 → 14 templates) (test update).
  3. `funding-money.spec.ts:92` strict-mode: the Details region now has two status lines, the owner picker's (Task 86, cherry-picked as 538d8da) and the move's. **Not caused by Task 26**; fixed in the test by finding the move's line by its words (also line 313, same cause).
  The 16 not run were the serial tests after those three.
- Rerun of connections + workflows + funding-money + payments after the fixes: 56 passed, 1 failed (funding-money:305, the same Task 86 cause on its second locator), 7 not run; after that fix, funding-money alone **8/8 passed**. So every one of the 307 tests passed in its last run: 288 in the whole run, the rest in the reruns. A whole-suite re-run after the fixes was not done.
- Earlier, payments.spec alone: 7/7.

## TDD evidence (honest)
- Seen failing first: both pgTAP files (connection_disconnect: 3 of 14 failed on PY003 before the migration; invoice_sweep: the sweep function missing, 31 planned, 0 ran). A test-ordering bug in my own test (status array order) was fixed.
- Written after the code (not seen red): the 12 Connect integration tests, the carry 12/20 platform tests, the unit card tests, the content tests and the e2e. To check the integration tests detect breakage I removed the route's "only what Trifecta made" guard: the refund test failed; restored. The carry-20 test fails on the old code by construction (it changes the alert client before the event).

## Deviations (with reasons)
1. M9 is closed in SQL by status: `connection_disconnect` refuses a still-`connected` stripe row (PY003); the server marks it `invalid` / `STRIPE_DISCONNECTING` after its deauthorize attempt. A Stripe failure still deletes locally, as the brief says.
2. `payment_intent.succeeded` / `payment_intent.payment_failed` and `charge.dispute.closed` are accepted and change nothing: the session and invoice events carry the invoice they pay; nothing in the brief says what a closed dispute changes.
3. A Connect payment is recorded only for an invoice or link Trifecta made (or a refund of a payment it recorded): the client's other Stripe sales would otherwise become orphan payments.
4. Card fee words come from the brief verbatim; the card's "First:" line comes from verify row 3.
5. `createInvoice` with Stripe inserts a draft first, so the provider key is the row's; a failed Stripe call removes the draft (an INV- number gap, marked `ponytail:`).
6. The trigger's `{ stage_key: "completed" }` needs its pipeline (EN17), so it is `{ pipeline_key: "delivery", stage_key: "completed" }`. "kind: chase" is not an email param in the schema; the chase steps are transactional texts with email fallbacks (EN141).
7. A due date already past gets Stripe `days_until_due: 1`, none gets 30 [A]: Stripe takes only future due dates.
8. Disconnect UI: one generic `DisconnectControl` for Google and Stripe (Twilio and Resend keep their own).
9. `payProvider` now fails `CONNECTION_MISSING` (not `NO_PAYMENT_PROVIDER`) when the default provider is not usable, as the brief names.
10. Google revoke on disconnect (Task 20's carry in progress.md l.504) is done best effort.
11. `playwright.config.ts`: the e2e app now has a test-only Stripe key and Connect client id pointing at the mock on 4695 (needed for the "Stripe as default" e2e). No e2e agency has an alert client, so Task 25's "Pay the setup fee" box stays hidden.

## Concerns for later
1. `apply_pack` (SQL) still maps `payment_provider` to no connection, so an installed-template version does not list the Stripe connection until it is published again from the builder (TS publish does).
2. The chaser's texts use `{{invoice.pay_link}}`: an invoice with no pay link (Manual) fails that step into its task. The Workflows list says "Connect a payment provider" until one makes links.
3. Roofing's delivery pipeline has no `completed` stage, so `payment_link_on_complete` never starts there; HVAC's overlay pipelines may not include `delivery` either (it inherits the base's when merged). Check per pack.
4. A Stripe account already connected to another Trifecta client: the callback answers `stripe_in_use` but the account stays authorized at Stripe (it was already, for the other client).
5. Reconnecting a client with a different Stripe account replaces `account_ref`; the old account is not deauthorized.
6. Customer email lookup lower-cases emails; a customer made in the client's own Stripe with other casing is not found (a second customer is made).
7. Rate limits (row 31 NOT FOUND): treated as shared; the sweep is bounded to 1,000 per hour; per event at most 2 Stripe reads.
8. funding-money e2e needed a locator fix caused by Task 86's owner picker; any other spec reading `region Details → status` may need the same.
9. The whole e2e suite was not re-run end to end after the fixes (the affected specs were).

## Release notes for Renan's Stripe Connect setup
1. In Trifecta's Stripe account (sandbox first, then live): Connect → enable it and complete the **platform profile** (brand name, icon, colour).
2. Connect → OAuth settings: switch on **"Enable onboarding accounts with OAuth"**; add the redirect URI `https://<app>/api/oauth/stripe/callback` (live must be HTTPS and match exactly); copy the **client id** (`ca_…`, one for test, one for live) into `STRIPE_CONNECT_CLIENT_ID`. The app asks for `scope=read_write`.
3. Webhooks → add a destination for **Connected accounts** (`@accounts`) at `https://<app>/api/hooks/stripe/connect`, payload **Snapshot**, API version **2026-09-30.endive**, events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `account.application.deauthorized`. Put its `whsec_…` in `STRIPE_CONNECT_WEBHOOK_SECRET`. A live URL also gets test events; the app drops those whose mode is not the key's.
4. The platform key (`STRIPE_SECRET_KEY`, Task 25's restricted key) needs, on connected accounts: write Payment Links, Products/Prices (inline price), Customers, Invoices, Invoice items, Refunds; read Checkout Sessions, Charges, Disputes, Invoices. Test in the sandbox and add any permission that answers 403 in the request log.
5. **No application fee anywhere**: leave the platform pricing tool unconfigured; no code sets `application_fee_amount` or `application_fee_percent`. Clients pay Stripe's fees to Stripe on their own accounts (direct charges).
6. A client whose Stripe account was created by another platform (for example through another app's onboarding) is asked by Stripe to make a new account (verify row 3).
7. Release: apply migrations 20261014020653 and 20261014020655 with the normal process; run `npm run seed:packs` (the shared templates and job-estimate changed in place; no pack version bump, as Task 83 did).

## Final message
DONE_WITH_CONCERNS. Commits f17e73c, 14feec4, 76ab3b2, 1abe659, 8d8e09a. Tests: pgTAP 4585/88, unit 4665/184, integration 429/44, typecheck/lint clean, build OK, gen:types no diff; E3 whole e2e 307: 288 passed, 3 failed (two count updates for the new card and templates, one Task 86 locator collision in funding-money), 16 not run; after fixes connections+workflows+payments passed and funding-money 8/8 (whole suite not re-run end to end); demo:reset done. Concerns: apply_pack's version needs omit the payment connection; the chaser fails into a task on invoices with no pay link; payment_link_on_complete needs a delivery/completed stage (not in roofing); stripe_in_use and account changes leave the other account authorized at Stripe; e2e app now uses a Stripe mock key. Release notes for Renan's Connect setup are in this report.

## Fix round 1 (review I1, M1–M6)

**Status: DONE** (Ruling EN184; M7 and M8 carried as ruled, not touched)

**Commits:**
- 019fccc fix(db): a Stripe connection of a client moved onto funding or credit repair can still be marked stopped and removed (M6)
- e5f586b fix(stripe): a refused re-fetch is retried unless the account is gone; an unclear hosted invoice is kept and finished, never sent by Stripe; the replaced account is let go; a late deauthorization is skipped; roofing's payment link starts at its final inspection (I1, M1–M5)

**Fixes:**
- **I1** (`src/lib/payments/providers/stripe.ts`, the Connect route): `connectEffects(stripe, event, account, stopped)` returns "nothing to do" only for 403 `account_invalid`, 404 `resource_missing`, or a 401/403 when the client's connection is already not `connected`. Every other re-fetch error goes through `stripeFailure`: the route answers 500, the event is not marked done, and Stripe sends it again. The route now reads the connection's `status` and `updated_at`.
  - Test: "a paid session whose re-fetch is refused for a permission answers 500 and is recorded when Stripe sends it again". It covers a 403 `permission_error`: 500, `stripe_event_seen` false, no payment, then a redelivery records it. A 401 also gives 500.
- **M1** (`src/lib/actions/payments.ts`, provider): only `CONNECTION_MISSING`, which is raised before any Stripe call, removes the draft. Any other failure keeps the draft row with its keys (`invoice:<client>:<id>`). The words are: "Stripe may have made this invoice, so it is kept as a draft. Select Make the invoice again with the same details to finish it." For a removed access the words say to connect again first.
  - The next "Make the invoice" with the same contact, deal, amount, description and due date reuses a draft under 23 hours old [A]. Stripe then answers the same objects, so one invoice exists.
  - `auto_advance: false` is set on create, so Stripe never finalizes or emails the invoice by itself.
  - Tests:
    - "an invoice whose finalize answer is lost is kept as a draft, and the next try finishes the same Stripe invoice". The mock finalizes, then answers 500 twice: the SDK try and its one retry.
    - "a database error after Stripe finished keeps the draft, and the next try opens it with the one Stripe invoice". A temporary trigger refuses the row's open write.
  - Both assert one Stripe invoice. The mock gained `failOn` (path-targeted answers, or `lose`: done, then answered 500).
- **M2** (`packs/overlays/roofing.json`): roofing gets its own `payment_link_on_complete`, keyed on `delivery/final_inspection` (roofing's delivery pipeline has no `completed`). The rest is as the base: it moves to `delivery/invoiced`, which roofing has.
  - New content test: "every template's trigger stage and move-to stage exist in its pack's pipelines" (merged pipelines; it failed on roofing first).
  - A second new test pins roofing at `final_inspection` and the other job-estimate packs at `completed`.
  - No pack version bump, as before; the local database was reset and re-seeded.
- **M3** (integration): "a Connect event is applied once, only when paid, and never across modes".
  - A live-mode event for a connected client's account is dropped before any read.
  - An `unpaid` session records nothing.
  - `checkout.session.async_payment_succeeded` records it.
  - The same event id delivered twice is applied once, with no second re-fetch.
  - The old livemode line, which never reached that branch, was replaced. It passed on its first run, since the behaviour was already built; it is a coverage test.
- **M4** (callback): before the upsert, the callback reads the client's stored `account_ref`. If a different account replaced it, `deauthorizeStripe(old)` runs as a best effort; a failure is logged as a code.
  - Test: "connecting a different Stripe account deauthorizes the one it replaces". Connecting the same account again sends no deauthorize.
- **M5** (route): `account.application.deauthorized` is skipped when the connection's `updated_at`, in whole seconds, is later than `event.created`.
  - Test: "a deauthorized event older than the connection's last save is skipped".
- **M6** (`20261014034156_stripe_connection_stop.sql`, made with `npx supabase migration new`): `private.refuse_stripe_connection` is re-created from its only body (20261014020655), grants restated. An UPDATE that keeps provider, client and account and sets status `invalid` goes through; PY001 still refuses an insert or a reconnect.
  - pgTAP `connection_disconnect.test.sql`, plan 14 → 18: a client moved onto funding after connecting can be marked `STRIPE_DISCONNECTING` (this failed first), cannot be set `connected` again (PY001), and is disconnected by the owner, leaving no row.

**TDD:**
- Seen failing first: the M6 pgTAP case (15 of 18), and the I1, M1 (both), M4 and M5 integration tests (5 failed of 18 before the code). The M2 stage test failed on roofing.
- One test bug of mine was fixed: `superuserExec` runs one statement per call.

**Tests (exact):**
- Local `npx supabase db reset` + `npm run seed:packs` (13 packs) + `npm run demo:seed` after the roofing change.
- test:db: **88 files, 4589 tests, PASS**.
- Unit: **184 files, 4667 tests pass**.
- Integration (NODE_OPTIONS 4096): **44 files, 435 tests pass**. connectors-stripe-connect has 18.
- typecheck clean, lint clean, build OK, gen:types no diff.
- E2E connections + payments + workflows + funding-money: **64/64 passed** (5.7 min).
- `npm run demo:reset`: done.

**Notes:**
- Migration 20261014034156 is newer than 20261014020655; lane 2's re-stamped Task 31 migrations (EN183) may need ordering against it at the cherry-pick.
- A draft that is never finished stays a draft, with its INV- number (marked `ponytail:`); removing it fits Task 34's invoice tools.
- After 23 hours a retry makes a new row with new keys. Stripe's keys last 24 hours (verify row 39).

## Final message (fix round 1)
DONE. Commits 019fccc, e5f586b. Tests: pgTAP 4589/88, unit 4667/184, integration 435/44, typecheck/lint clean, build OK, gen:types no diff, e2e connections+payments+workflows+funding-money 64/64, demo:reset done. Concerns: new migration 20261014034156 must be ordered against lane 2's re-stamped Task 31 migrations at the cherry-pick; a hosted-invoice draft never finished stays a draft (removal fits Task 34); M7 and M8 carried as ruled.

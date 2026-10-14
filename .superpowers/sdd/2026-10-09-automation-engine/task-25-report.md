# Task 25 report: Stripe agency billing, AI add-on, agency dunning, proposal "pay" (implementer, 2026-10-13)

**Status: DONE_WITH_CONCERNS** (all gates green; concerns are below and are design or setup questions, not failing tests)

## Commits (branch feat/automation-engine)
- ac3ee7c fix(signing): a racing repeat of one engine signing step emails nothing (SG013), initials cut by code points (Task 85b N1, N2; EN155)
- 0071526 feat(stripe): billing columns, billing_from_stripe and event ids; status words, AI add-on, Stripe client; proposal pay action (Task 25, part 1)
- 087464a feat(stripe): agency billing status and AI add-on from Stripe, agency dunning, proposal pay button
- 3283425 test(e2e): the public proposal shows Pay the setup fee (Task 25)
- 4207500 test(db): the Stripe event-id prune check reads only its own ids (Task 25)
- 6a587ec test: ruling 53 pins the Stripe platform webhook's cross-client calls (Task 25)
- 14a4088 test: a demo client's dunning step calls no Stripe (Task 25)
- ac5b4b7 test(e2e): the gallery shows the agency dunning template (Task 25)
- 330d825 test(e2e): the gallery's AI agency category lists the dunning template (Task 25)

(0ae2197, 28bb584 and dd12f44 are another lane's chore(sdd) commits on the same branch. I did not touch them.)

## Carry item 1 (EN155, Task 85b minors)
- **N1:** new migration `20261013235800_signing_repeat_code.sql` re-creates `signing_send_from_template` (same signature, from the newest body in 20261013214752, grants restated). A repeat of the step's key now raises **SG013** "This step already sent the document." instead of returning the existing id. In `executors.ts`, the `signingSend` executor maps SG013 to a re-read of the step's request and returns `SIGNING_ALREADY_SENT` without emailing. The pgTAP assertion in `signing_fields_fixes.test.sql` now expects SG013. The new integration test in `signing-fields.test.ts` runs the step twice with the same key: once with the pre-check forced to miss (a racing executor), once with the real pre-check. It asserts one request and no second email. SG013 is listed in describe.test's NOT_REASONS.
- **N2:** `initialsOf` (fields.ts) now cuts by code points: `Array.from(...).slice(0, 5).join("")`. The sign route's fallback is now `Array.from(name).slice(0, 1).join("")`. New unit cases cover an astral fifth initial ("ABCD😀") and astral first letters.
- **N3:** the whole e2e suite was run (see below). All 18 signing e2e tests passed on the first full run; no signing failure was seen.

## What was built (file by file)
- `package.json`, `package-lock.json`: `stripe` 23.0.0 (exact).
- `supabase/migrations/20261014000707_stripe_billing.sql`:
  - New `client_billing` columns:
    - `stripe_customer_id` (unique, `^cus_` check)
    - `stripe_subscription_id` (unique, `^sub_` check)
    - `billing_contact_id` (FK contacts, set null, indexed per EF28)
    - `ai_addon` (`growth` | `unlimited` | null)
  - Invoker guard trigger `private.client_billing_stripe_guard`: a member's write of `stripe_subscription_id` or `ai_addon` is refused with 42501.
  - `private.stripe_events` holds event ids, pruned after 30 days [A]. Service-role functions `stripe_event_seen` / `stripe_event_done` read and mark them.
  - `public.billing_from_stripe(p_customer_id, p_subscription_id, p_status, p_ai_addon, p_failed_invoice_id, p_attempt)`, service role:
    - writes the four words; null status means no change (EN163)
    - writes the add-on, which is null once canceled
    - changes nothing for a client in Deleted (EN100) or for an older subscription of the same customer that ends
    - on past_due from a failed invoice, emits `agency.payment_failed` in the alert client for the billing contact through `engine_event_add`, keyed `<invoice>:<attempt>` (verify row 7, EN163). The vars hold `stripe_invoice_id` only (carry 7).
  - `public.billing_contact_pays(p_client_id, p_contact_id, p_customer_id)`, service role: the dunning step's check.
- `supabase/tests/stripe_billing.test.sql` (33 tests): columns, guard, grants, mapping, dunning once per attempt, nothing from client_billing in the event, Deleted, bad input, `billing_contact_pays`, event ids and prune.
- `src/lib/connectors/stripe/spec.ts`:
  - `STRIPE_API_VERSION = "2026-09-30.endive"` (EN161), `PLATFORM_EVENTS`
  - `stripeStatusWord` (including incomplete → null), `stripeAddon` (unlimited wins; other values are ignored)
  - `addonWords`, `PROVIDERS_LINE`, `CUSTOMER_ID`, `isAiAddon`
  - the action `stripe.invoice_pay_link` "Get the failed invoice's pay link" and the trigger `agency.payment_failed` "Agency subscription payment failed"
- `src/lib/connectors/stripe/client.ts`:
  - `stripeClient()`: one `new Stripe(key, { apiVersion, host/port/protocol from STRIPE_BASE_URL, maxNetworkRetries: 1, timeout: 15 s })`. It is made again only when the key or the base address changes.
  - `stripeFailure()`: 409 `idempotency_key_in_use` → `STRIPE_KEY_IN_USE`, 423 → `STRIPE_LOCKED` (both transient), otherwise `STRIPE_HTTP_<status>` or `STRIPE_NETWORK`.
- `src/lib/connectors/stripe/platform.ts`:
  - `applyPlatformEvent` re-fetches the object for every event type:
    - subscription events: the subscription; if `items.has_more`, every item is read, at most 10 pages.
    - invoice events: the invoice, then its subscription read from `parent.subscription_details.subscription`. Dunning starts only when the re-fetched invoice is still `open`.
    - Checkout Session `completed` and `async_payment_succeeded`: the session; the payment is recorded only when `payment_status === "paid"` (EN162).
  - Proposal payment recording:
    - It finds or makes the invoice by provider and link id before inserting (carry 6, EN160a).
    - It then calls the newest `payment_record` with `providerPaymentId` = session id. The invoice becomes paid and the deal moves to won.
    - Funding and credit-repair clients are skipped (`NO_STRIPE_PACKS`).
  - `setupFeeLink` makes a Payment Link with an inline `price_data` (one-time, nothing metered), `restrictions.completed_sessions.limit = 1`, `metadata.proposal_id`, and one key `proposal:<id>:v<n>:link` (EN162).
- `src/app/api/hooks/stripe/platform/route.ts`:
  - Answers 503 when the key or the webhook secret is missing.
  - Reads the raw body with a 1 MB cap and answers 413 above it (carry 3; `readEvent` in resend/webhook.ts now takes a `max`).
  - Runs `constructEvent` on that exact text with the SDK's default 5-minute tolerance; a bad or missing signature gets 400.
  - Answers 200 for an event id already seen. Otherwise it applies the event, marks it done and answers 200; a failure answers 500.
  - Logs hold codes and ids only.
- `src/lib/automation/executors.ts`: the `stripe.invoice_pay_link` executor.
  - Takes the invoice id from `vars.stripe_invoice_id`, re-reads the invoice from Stripe and checks `billing_contact_pays`. Anything else ends in `STRIPE_AGENCY_ONLY`.
  - Writes `vars.pay_link = hosted_invoice_url` (EN164).
- `errors.ts`: `TRANSIENT_CODES` (STRIPE_KEY_IN_USE, STRIPE_LOCKED) are checked before the 4xx rule (carry 4). `STRIPE_NOT_SET_UP` is permanent.
- `describe.ts`: words for every STRIPE_ code. `catalog.ts`: spreads `stripeActions` and `stripeTriggers`. `definition.ts`: `agency.payment_failed` added to GOAL_EVENTS.
- `packs/overlays/ai-agency.json` is now **version 7** with template `agency_dunning`, "Client payment failed: pay link, then a call":
  1. `stripe.invoice_pay_link`
  2. a transactional email, "Your payment did not go through", with `{{invoice.pay_link}}`
  3. a wait for `agency.payment_failed`, 14,400 minutes (10 days [A]); on timeout, exit
  4. a task, "Second failed payment: call them"
  - Re-entry is `after_end`.
- `src/lib/proposals/build.ts`: the `Action` type is exported and has kind `pay` (EF46). `BuildInput.payUrl` puts "Pay the setup fee" first, on a proposal with options only.
- `src/components/proposal-view.tsx` renders the `pay` link (https only).
- `src/lib/actions/proposals.ts`: `sendProposal({ take_payment })` makes the link for Option A's `setup_all` before the snapshot freezes, using next version = max version + 1. When the link cannot be made, nothing is sent and the owner sees words:
  - not set up / funding pack / no setup fee: an untick-and-send message
  - busy (409/423): try again in a moment
  - any other failure: try again, or untick
- `src/components/proposal-editor.tsx`, plus the editor page passing `cardPayments={stripeConfigured()}`: one checkbox, "Add a 'Pay the setup fee' button ($2,500.00)", with a hint. It shows only when Stripe is set up and Option A has a setup fee.
- `src/components/billing-form.tsx`, `src/lib/actions/billing.ts`, and the billing page:
  - a "Stripe customer ID" field, validated `cus_…`; a 23505 conflict becomes a field error
  - "Billing contact": a select of the alert client's contacts, newest 500 plus the one linked now, checked to be the alert client's
  - the AI add-on in words, with "(from the client's Stripe subscription)"
  - the providers line
- Config:
  - `vitest.integration.config.ts` pins `STRIPE_BASE_URL` to a dead port and blanks the key and the secret unless the mock sets them.
  - `playwright.config.ts` does the same for the e2e app, so no e2e run can reach Stripe.
- Tests:
  - `tests/unit/connectors/stripe-status.test.ts`
  - `build.test.ts`: "the pay action appears only when a link was made"
  - `errors.test.ts`: the transient cases
  - `billing.test.ts`: customer and contact
  - registry, gallery, definition and content lists; `content.test.ts`: an `agency_dunning` test
  - `admin-client-guard.test.ts`: the ruling 53 scan now covers `src/lib/connectors/stripe/**` and pins the route's `stripe_event_seen` / `stripe_event_done` / hand-off and platform.ts's `from proposals` / `rpc billing_from_stripe` / hand-offs, each with a reason
  - `tests/integration/mocks/stripe.ts`
  - `tests/integration/connectors-stripe-platform.test.ts` (7 tests, the brief's names)
  - `demo.test.ts`: executor sample
  - `tests/e2e/proposals.spec.ts`: "the public proposal shows Pay the setup fee"
  - `workflows.spec.ts`: gallery counts 10 → 11 and the AI agency list

## Test results (exact)
- `npm run test:db`: 85 files, **4505 tests, all pass**. The first run had 1 failure, test 33 of the new file: the prune check read integration-run event ids. It was fixed to read only its own ids (4207500).
- Unit (`npm test`): **182 files, 4636 tests pass**. The first full run had 1 failure: admin-client-guard's ruling 53 scan flagged the new route's service-role calls. They were pinned with reasons (6a587ec).
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **43 files, 414 tests pass**. The first full run had 1 failure: demo.test's EXECUTOR_SAMPLES lacked the new executor. It was added (14a4088), and the demo short-circuit was confirmed: no Stripe call for a demo client.
- typecheck: clean. lint: clean. build: OK. gen:types: no diff.
- E2E, whole suite (NODE_OPTIONS 4096): **301 tests: 295 passed, 2 failed, 4 did not run** (21.2 min). The failures:
  1. `workflows.spec.ts:1349` (gallery at 375 px): counts and the AI agency list did not include the new template. This was a real test update, fixed in ac5b4b7 and 330d825. The 4 "did not run" tests were the serial tests after it.
  2. `settings.spec.ts:336` (AI agency setup): it expected no version switcher, but the local database held ai-agency v6 and v7 after `seed:packs`. This is environmental: a fresh database seeds only v7.
- After the fixes I reset the local database (`npx supabase db reset`, local only), then ran `npm run seed:packs` and `npm run demo:seed`. Reruns:
  - `workflows.spec.ts`: **39/39 passed**
  - `settings.spec.ts`: **11/11 passed**. The first rerun had test 49 time out in "Creating…" on the fresh dev server; a second run passed. I treat it as a timing flake.
  - Earlier, a combined settings+workflows rerun had `workflows.spec.ts:1097` (folders) time out once; the next full workflows run passed it. I also treat it as a flake.
- `npm run demo:reset`: done at the end.

## TDD evidence (what failed first)
- Failed before the code: N2 unit (`ABCD\uD83D`); N1 integration (no SIGNING_ALREADY_SENT, a second email); stripe-status unit (module missing); build "pay action" (no pay kind); errors classify (3 transient cases); registry, gallery, definition and describe lists after the catalog change.
- Written after the code:
  - `stripe_billing.test.sql` and `billing.test.ts`'s new test passed on their first run.
  - `connectors-stripe-platform.test.ts` passed 7/7 on its first run. To check that it detects breakage, I ran two mutations, then restored the code: dropping the event-id dedupe made "a duplicate event changes nothing twice" fail, and dropping the `payment_status === "paid"` gate made the proposal test fail.
  - The e2e pay test came after the view change.

## Deviations (with reasons)
- `billing_from_stripe` takes 6 arguments, not the brief's 3. It needs the subscription id to write `stripe_subscription_id`, and the failed invoice and attempt to key dunning once per attempt (EN163, verify row 7). It takes the billing word, not Stripe's raw status: `stripeStatusWord` is the one mapping, and the SQL accepts only the four words or null.
- **A "Stripe customer ID" field was added to the billing form.** The brief does not say how a client is linked to its Stripe customer; without a link no event can find the client. Owners and admins paste the `cus_…` id.
- The action is `stripe.invoice_pay_link` (EN164), not `stripe.billing_portal_link`. The dunning run gets `stripe_invoice_id` through the event's vars. The step re-reads the invoice and checks that this contact pays for that customer in this alert client.
- No Price object is created: the Payment Link uses inline `price_data` (EN162), so there is a single key `proposal:<id>:v<n>:link` and no `:price` key.
- The webhook also re-fetches Checkout Sessions, not only subscriptions and invoices, so a session event's paid state is read from Stripe itself. This needs Checkout Sessions read on the key.

## Untested / concerns
1. The editor checkbox ("Add a 'Pay the setup fee' button") has no e2e test. e2e runs with no Stripe key on purpose, so the checkbox is hidden there. The server side (`sendProposal` with take_payment, 409 handling, link fields) is covered by integration.
2. **Idempotency edge:** if a send with take payment fails after the link is made (for example a PR002 date refusal), and Option A's setup fee is then changed before resending the same version, Stripe refuses the key with other parameters for 24 h. The owner sees "The payment link could not be made". The key is the ruled `proposal:<id>:v<n>:link`; adding the amount to the key would remove this edge.
3. Two Checkout events racing past the invoice lookup can each take an invoice number; the second insert is ignored, leaving a gap only. It is rare and marked with a `ponytail:` comment.
4. The new step "Get the failed invoice's pay link" shows in every client's step list. It refuses outside the agency's alert client (`STRIPE_AGENCY_ONLY`); there is no per-pack hiding for actions yet.
5. Billing status is still editable on the form, as before. The next Stripe event overwrites it.
6. Linking a customer id does not pull the subscription at once. The status and add-on appear on the next subscription or invoice event. There is no "check Stripe now" button.
7. The local database now has ai-agency v7 only, after the reset. Staging gets v7 through `seed:packs` at release. `settings.spec.ts:336` assumes a single version of ai-agency and will see a switcher wherever v6 and v7 coexist (pre-existing test assumption).
8. A dev-server warning seen during e2e: "could not record a proposal view { code: '40P01' }" once. This is in the existing proposal view recording path, not new code; worth watching.

## Release notes for Renan's Stripe setup
1. Use a **sandbox** for development, the Stripe default. Configure live separately before launch; the portal and webhooks are per mode.
2. Make a **restricted key** (`rk_…`) as `STRIPE_SECRET_KEY` with write access to Customers, Prices, **Products** (the payment link's inline price makes a Product), Payment Links, Invoices and Subscriptions. Also give it read access to **Checkout Sessions**, Subscription items (it falls under Subscriptions), Invoices and Subscriptions. Test the key in the sandbox and add any permission that returns 403 in the request log (EN164, verify rows 30–31).
3. Add a webhook destination at `https://<app>/api/hooks/stripe/platform`:
   - scope: "Your account" (`@self`)
   - payload: **Snapshot**, not Thin
   - API version: **2026-09-30.endive**, the same as the SDK (EN161)
   - events: `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`
   - put its `whsec_…` secret in `STRIPE_WEBHOOK_SECRET`
4. **Switch off Stripe's own failed-payment customer emails** (Billing → Revenue recovery → customer emails), or clients get two emails (EN164). Turning on the customer portal is optional now; the dunning email uses the invoice's own pay page (`hosted_invoice_url`). Cancel and downgrade stay in Stripe's portal (carry 9).
5. Package prices are flat recurring prices; nothing metered (FR66). Make two flat monthly AI add-on prices with metadata `trifecta_addon = ai_growth` and `trifecta_addon = ai_unlimited`, and add one to a client's subscription when it buys AI. The amounts are Renan's Stripe data; the app shows only "AI add-on: Growth / Unlimited / No AI add-on".
6. For each client:
   - On Billing settings, paste the client's **Stripe customer ID** (`cus_…`) and choose the **Billing contact** (a contact in the agency's own client for alerts, which must be chosen on its Connections page first).
   - In the agency's own client, install and turn on the template "Client payment failed: pay link, then a call". Templates install switched off.
7. Run `npm run seed:packs` on staging for ai-agency v7, and apply the two migrations (20261013235800, 20261014000707) with the normal release process.

## Fix round 1 (review I1, M1, M2, M3, M5, M7)

**Status: DONE**

**Commits:**
- bca9f74 fix(stripe): relinking the Stripe customer clears the old subscription and add-on, dunning email says pay the invoice, version-proof setup e2e (M1, M2, M7)
- a25947f fix(billing): a client linked to Stripe shows Stripe's billing status and a save never writes it (I1)
- 8a56f48 test: no unused binding in the billing status test (I1)
- 29ce774 fix(stripe): setup-fee link key carries the amount; payment only on the agency's own client's proposals (M3, M5; EN167)

(Other lanes' chore(sdd) commits are interleaved; I did not touch them.)

**Fixes:**
- **I1 (billing status for linked clients):** `saveClientBilling` reads the stored row first. When it has a `stripe_customer_id`, the upsert leaves `billing_status` out, whatever is posted; `billing_status` is now optional in the schema. On the billing form, a linked client sees "Billing status: <word> (from the client's Stripe subscription)" as text, with no select, and the status is not sent.
  - Test: a new unit test in `billing.test.ts` (linked client: a posted status and a missing status both leave it out; unlinked client: written as before). It failed first.
- **M1 (dunning wording):** the email now says "You can pay the invoice here: {{invoice.pay_link}}". ai-agency v7 is edited in place because it is local only; the local database was reset and reseeded.
  - Test: the content test checks the sentence and that the template never says "card".
- **M2 (relinking the customer):** migration `20261014013557_stripe_customer_relink.sql` re-creates `private.client_billing_stripe_guard` from its only body, with the grant restated. A change or clear of `stripe_customer_id` now sets `stripe_subscription_id` and `ai_addon` to null. A member still cannot set either column; the check runs before the clearing.
  - Test: 4 new pgTAP cases (relink clears; the new customer's canceled first event is written; clearing the customer clears; a member cannot set the add-on together with a new customer). The plan is now 37. Three failed first.
- **M3 (link key carries the amount, EN162 as amended by EN167):** the Payment Link key is now `proposal:<id>:v<n>:<cents>:link`.
  - Test: an orphan link is made for v1 at $1,999.00 (an earlier failed send), then the send at $2,500.00 makes a new link with the new key, and the proposal shows that link. It failed first, with "The payment link could not be made".
- **M5 (agency's own client only):** `sendProposal` with take_payment refuses any proposal outside the agency's own client for alerts, before Stripe is called and before anything is sent. The refusal reads "Card payments go to the agency's own account, so they are offered only on proposals made in the agency's own client. Untick the payment button to send without it." The editor shows the checkbox only there (`cardPayments = stripeConfigured() && agency.alert_client_id === clientId`). The webhook also records a setup-fee payment only for a proposal in the alert client, as a second check.
  - Test: a new integration test, "a proposal of any client but the agency's own gets no Trifecta payment link" (no Stripe request, no version). The paid-proposal test now runs in the alert client. It failed first.
- **M7 (version-proof setup e2e):** `settings.spec.ts` (the "no switcher" line) accepts any number of ai-agency versions. With several, it checks that the switcher marks this version with `aria-current`.

**Tests (exact):**
- Local database reset, `npm run seed:packs` and `npm run demo:seed` before the gate, needed for the v7 wording change.
- test:db: 85 files, **4509 tests, all pass**.
- unit: 182 files, **4637 tests pass**.
- integration: 43 files, **415 tests pass**.
- typecheck, lint: clean. build: OK. gen:types: no diff.
- e2e for the changed screens plus settings and proposals (settings, proposals, agency-os, hq, plans, workflows): **107/107 passed**.
- `npm run demo:reset`: done.

**Untested:** M7 with two ai-agency versions in the database. The local database now holds v7 only, so only the one-version branch ran.

**Carried as ruled (EN167):** M4 to Task 26 (a superseded version's link stays payable), M6 to polish (button wording), and concerns 1, 3, 4 and 6.

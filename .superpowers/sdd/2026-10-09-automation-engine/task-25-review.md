# Task 25 review (reviewer, 2026-10-13): diff 8172e09..330d825

1. **Spec Compliance:** ✅ (brief as amended by carries 1–11 and EN161–EN164)
   ⚠️ Not verified by me:
   - The suites and counts in the report. I re-ran nothing.
   - That Stripe's hosted invoice page saves the new card for the subscription (see M1).
   - Real Stripe behaviour of `subscriptions.retrieve` items and `price.metadata` under endive. The mock follows verify rows 38–39.
   - The new editor checkbox in a browser: it has no e2e test, because e2e runs with no key.

2. **Strengths**
   - Webhook route (`src/app/api/hooks/stripe/platform/route.ts:44-73`):
     - answers 503 when Stripe is not set up
     - caps the body at 1 MB, by `content-length` and again while streaming, before anything parses it (413)
     - runs `constructEvent` on that exact text and answers 400 with nothing written. The test covers another secret, no header, a changed body and an over-size body; it also checks that no Stripe request was made and no event id was stored.
     - dedupes on the event id, which is marked done only after the event applies
     - logs codes and ids only
   - Every event re-fetches its object (`platform.ts:33-58`). Work per event is bounded (1 + 10 item pages). Every one-shot effect is keyed on the object, not the event: dunning on `<invoice>:<attempt>` through `engine_event_add`'s external id; the payment on the Checkout Session id; the invoice found by provider and link id before an insert (EN160a). The invoice lookup uses the newest `payment_record` / `payment_effects` (20261013233401).
   - The version is pinned to `2026-09-30.endive` with `new Stripe(key, {apiVersion, host, port, protocol})`, `stripe` 23.0.0 exact, and the lockfile is committed (0071526).
   - Status mapping matches EN163: `incomplete` → null, no change; `incomplete_expired` → canceled. The SQL accepts only the four words.
   - Proposal link (EN162): `price_data`, `completed_sessions.limit 1`, one key per version. A payment is recorded only when the session is `paid`, including `async_payment_succeeded`.
   - Nothing is metered. The "no price Trifecta creates is metered" test reads every inline `price_data`.
   - 409 `idempotency_key_in_use` and 423 are classed transient before the 4xx rule (`errors.ts` TRANSIENT_CODES).
   - Access:
     - `client_billing` stays under `admin_client_ids()` RLS.
     - The new invoker guard stops members from writing `stripe_subscription_id` and `ai_addon` (42501). It is tested.
     - The dunning event carries only `stripe_invoice_id`. pgTAP and the integration test check that no `cus_`, `sub_`, status or add-on value reaches vars or the email.
     - The pay-link step checks `billing_contact_pays` through the scoped client id, so it works only in the alert client and only for that client's billing contact. Tested both ways.
   - The new functions are all `search_path=''`, service role only, and tested as such. The signing function was re-created from the newest body (20261013214752): I diffed it, and only the repeat branch changed. Grants are restated, with no overload.
   - N1 is correct: SG013 → `SIGNING_ALREADY_SENT`, with no email. The racing-executor test forces the pre-check to miss. A truly simultaneous pair loses on the unique key (23505 → DbError → retry → pre-check hit), so it still sends no second email.
   - N2 is correct: `Array.from` on the joined initials and on the sign route's fallback, with astral unit cases. SQL `left()` already counts code points.
   - e2e cannot reach Stripe: `playwright.config.ts` and `vitest.integration.config.ts` point at a dead port and use blank keys.

3. **Issues**

   **Critical:** none.

   **Important**
   - **I1. A billing-form save overwrites the status Stripe wrote** (`src/components/billing-form.tsx:50,64`; `src/lib/actions/billing.ts:128`). This is concern 5, judged **fix now**.
     - Problem: the form always sends `billing_status` as the page loaded it. If Stripe moves a client to `past_due` while an owner has the page open, any save puts back `active` and clears HQ's "Payment problem". Saves include linking the customer, choosing the billing contact, or editing notes.
     - Why it matters: with a linked customer, Stripe sends nothing more until its next retry, days later. That defeats this task's point: the billing status stays current.
     - Fix: when the row has a `stripe_customer_id`, show the status as text, "(from the client's Stripe subscription)", as the add-on is. The action leaves `billing_status` out of the upsert; decide this server-side from the stored row, not from the input. Add one unit or integration test.

   **Minor**
   - **M1. The dunning email promises a card update** (`packs/overlays/ai-agency.json:218`). **Fix now.**
     - Problem: the body reads "You can pay the invoice and update your card here".
     - Why it matters: verify row 44 says only that the page lets customers "view and pay" an invoice. The new card becomes the subscription's default only if the subscription is set to save it (`payment_settings.save_default_payment_method`). That is not set or checked here. Client-facing copy is facts only.
     - Fix: say "You can pay the invoice here: …". Or add a release note that Renan sets `save_default_payment_method: on_subscription` and verify it. v7 is local only, so the JSON can still change.
   - **M2. Changing or clearing the Stripe customer keeps Stripe's columns** (`supabase/migrations/20261014000707_stripe_billing.sql:30-36`; `billing.ts:131`). **Fix now.**
     - Problem: relinking or clearing `stripe_customer_id` keeps the old `stripe_subscription_id` and `ai_addon`, and the guard stops an admin from clearing them. A client unlinked from a wrong customer keeps "AI add-on: Unlimited" indefinitely, and Task 33 reads that column to allow AI spend on Trifecta's key.
     - Second effect: a canceled first event from the new customer is skipped as "an older subscription" (line 117).
     - Fix: a new migration in which the guard trigger sets `new.stripe_subscription_id = null, new.ai_addon = null` when `stripe_customer_id` changes. Add one pgTAP case.
   - **M3. Idempotency key without the amount** (`src/lib/connectors/stripe/platform.ts:146`). This is concern 2, judged **fix now; controller amends EN162**.
     - Problem: a failed send can leave a link made (for example after PR002). If the owner then changes Option A's fee and sends again within 24 h, the owner gets "could not be made" for a day (verify row 36).
     - Fix: `proposal:<id>:v<n>:<cents>:link` removes this, and the orphan link is never shown. One line and one integration case.
   - **M4. Earlier versions' links stay payable** (`setupFeeLink`; `proposals.ts:94-108`). **Carry.**
     - Problem: each version gets its own link, each payable once. A prospect holding v1's Stripe page can pay it after v2 is sent, or pay both.
     - Fix: on a new paid version, set the previous version's link to `active: false`. Or carry to the proposal follow-up task.
   - **M5. Any ai-agency client can take payment to Trifecta's account** (`src/lib/actions/proposals.ts:96`). **Carry, controller decides.**
     - Problem: `take_payment` is allowed in any ai-agency client. PL6 says that pack can be sold to marketing agencies, so a proposal made inside a sold client's account would send its prospect's money to Trifecta's account and record it in that client's books.
     - Mitigation today: only agency owners and admins reach the editor, and proposals are Trifecta-branded.
     - Fix: limit it to the agency's alert or internal client.
   - **M6. The public button does not name the option** (`src/lib/proposals/build.ts:374`). **Carry; brief wording.**
     - Problem: "Pay the setup fee" always charges Option A. When Option B is recommended or chosen, the button is ambiguous. "Numbers labelled" suggests "Pay Option A's setup fee".
   - **M7. `settings.spec.ts:343` is not version-proof.** **Fix now (one line).** See the e2e judgement below.

4. **Deviations**
   - **Stripe customer id field: accepted.** Without it no event can find a client. It is validated `cus_…`, unique, owners and admins only, and a 23505 conflict becomes words. M2 is its one gap.
   - **`billing_from_stripe` with 6 arguments: accepted.**
     - It is a new function, so there is no overload.
     - The subscription id and the invoice and attempt are needed for the subscription column and for EN163's dunning key.
     - Taking the word instead of Stripe's raw status keeps one mapping (`stripeStatusWord`). The SQL refuses anything else.
   - **The other three: accepted.** `stripe.invoice_pay_link` and `price_data` with no `:price` key are what EN164 and EN162 rule. The Checkout Session re-fetch matches the re-fetch rule; Checkout Sessions read is in the release notes.

5. **Concerns** (the report lists 8)

   | # | Concern | Judgement |
   |---|---|---|
   | 1 | Editor checkbox has no e2e | Carry. Integration covers the server; add one check to the release sandbox smoke test. |
   | 2 | Idempotency key without the amount | Fix now (M3). |
   | 3 | Invoice-number gap on a race | Carry (accepted). It is marked `ponytail:`, leaves only a gap, and records no double payment. |
   | 4 | The pay-link step shows in every client | Carry to per-pack action hiding. It is refused safely at run time (`STRIPE_AGENCY_ONLY`). |
   | 5 | Billing status still editable | Fix now (I1). |
   | 6 | No immediate pull after linking | Carry. Covered by M2's clearing and the next event; a "check Stripe now" button is optional later. |
   | 7 | ai-agency v6 and v7 | See the e2e judgement. |
   | 8 | 40P01 on proposal view recording | Carry, outside this diff. Log it for the proposal-view owner. |

6. **E2E judgement**
   - **The failure is purely environmental.** The pack page shows the "Versions" navigation only when `versions.length > 1` (`src/app/(app)/packs/[key]/[version]/page.tsx:46`). My read-only select on the engine stack (55322) now returns ai-agency version 7 only, so the db reset removed the v6 row and the test passes there.
   - **It should be made version-proof now.**
     - It fails on any database that kept an earlier version: every developer database after any pack bump, and staging after `seed:packs` (v6 and v7 together). N3-style whole-suite runs would keep tripping on it.
     - Fix: delete the count-0 line, or assert that when the navigation exists its `aria-current` item is `Version ${pack.version}`.

**Assessment**

**Task quality:** Needs fixes

**Reasoning:** The Stripe integration is sound: the webhook route, the re-fetch, the dedupe keys, EN161–EN164, the access rules, and N1/N2 are correct and tested. I1 must be fixed first, because a billing-form save can silently undo the status Stripe wrote, which is the task's core output. M1, M2, M3 and M7 are small and belong in the same fix round; M4, M5 and M6 can be carried.

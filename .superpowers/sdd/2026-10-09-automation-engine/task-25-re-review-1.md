# Task 25 re-review 1 (reviewer, 2026-10-13): fix diff 330d825..29ce774 (bca9f74, a25947f, 8a56f48, 29ce774), ruling EN167

### Finding Verdicts

All six ruled-in findings are **ADDRESSED**.

- **I1 (a billing save overwrote Stripe's status): ADDRESSED.**
  - **Server:** `src/lib/actions/billing.ts:284-286` reads the stored row's `stripe_customer_id` (under the owner/admin RLS). The upsert writes `billing_status` only when that row is not linked and a status was sent (`billing.ts:299`). The decision comes from the stored row, never the input.
  - **Form:** `src/components/billing-form.tsx:180,199-209` shows the status as text, "(from the client's Stripe subscription)", for a linked client and sends no status. `settings/billing/page.tsx:121` passes `stripeLinked`.
  - **Every save path:** `saveClientBilling` is the app's only write of `billing_status`. `git grep` at 29ce774 finds no other app writer; the only SQL writer is `billing_from_stripe`.
  - **Test:** `tests/unit/actions/billing.test.ts:712-726` covers a linked client with a posted status and with none, and an unlinked client.
- **M1 (dunning copy promised a card update): ADDRESSED.**
  - `packs/overlays/ai-agency.json:218` now reads "You can pay the invoice here: {{invoice.pay_link}}".
  - `tests/unit/packs/content.test.ts:743,748` pins the sentence and checks that no "card" appears in the template.
- **M2 (relinking kept Stripe's columns): ADDRESSED.**
  - `supabase/migrations/20261014013557_stripe_customer_relink.sql`:
    - It re-creates `private.client_billing_stripe_guard()` from its only body (20261014000707:30-43) with the same signature: no overload, and the trigger binding is kept.
    - The member check runs first, unchanged. A change of `stripe_customer_id` then clears `stripe_subscription_id` and `ai_addon` (lines 17-20).
    - The revoke is restated, as in the original; the original granted nothing.
  - The clearing also covers the upsert's ON CONFLICT update, which is the form's path.
  - **Test:** `supabase/tests/stripe_billing.test.sql:509-531` covers four cases: a relink clears; the new customer's canceled first event is written; clearing the customer clears; a member cannot set the add-on together with a new customer.
- **M3 (link key without the amount): ADDRESSED.**
  - `src/lib/connectors/stripe/platform.ts:445`: the key is `proposal:${proposalId}:v${version}:${cents}:link` (EN167).
  - Retries stay idempotent: a repeat of the same send has the same id, version and amount, so it gets the same key, the same Stripe answer and the same link. The 409 retry case still passes (`connectors-stripe-platform.test.ts:657-665`).
  - **Test:** `connectors-stripe-platform.test.ts:655-683` makes an orphan link at $1,999.00, then sends at $2,500.00. It checks the new key, a second link, and that the proposal carries the new link.
- **M5 (payment only for the agency's own client): ADDRESSED.**
  - **Server:** `src/lib/actions/proposals.ts:369` refuses `take_payment` unless `agencies.alert_client_id === proposal.client_id`. This runs before any Stripe call and before `proposal_send`; a null alert client is refused too.
  - **Webhook:** `platform.ts:396,402-408` records a payment only for a proposal in the alert client.
  - **Editor:** `proposal/page.tsx:62,93` shows the checkbox only there.
  - **Test:** `connectors-stripe-platform.test.ts:634-645` checks that another client gets the words, makes no Stripe request and stores no version. The paid test now runs in the alert client.
- **M7 (`settings.spec.ts` not version-proof): ADDRESSED.**
  - `tests/e2e/settings.spec.ts:551-553` asserts the switcher only when it is present, and then checks its `aria-current` item reads `Version ${pack.version}`.
  - The multi-version branch is untested locally, as the report says. I judged it from the source: the page renders the navigation only when `versions.length > 1`, and the current version is `<span aria-current="page">Version {v.version}</span>` (`src/app/(app)/packs/[key]/[version]/page.tsx:46-52`). The assertion matches that markup exactly. The count runs after the page's headings are already visible (server-rendered), so it does not race.
  - I could not run it with two versions: that needs a write to the local database, and this review is read-only.

### New Breakage in the Fix Diff
- **None found.**
- I1 has a harmless edge. A save that links a customer for the first time still writes the posted status: the stored row was unlinked, and the next Stripe event corrects it. A save that unlinks leaves Stripe's last status in place, and the select returns on the next load. Both are acceptable.
- The other changes match their findings, and the carried items (M4, M6, concerns 1, 3, 4 and 6) are untouched.

### Out-of-Scope Observations
1. **A payment can be dropped silently.** `recordProposalPayment` returns with no log when the proposal is no longer in the alert client, for example after the agency chooses another alert client while a sent link is still open (`platform.ts:402-408`). The event is then marked done, so a paid setup fee is taken by Stripe and never recorded. Suggest a `console.error` with the proposal and session ids, codes only. This could go with M4's Task 26 carry.
2. **I1 is enforced in the app only.** An owner or admin calling PostgREST directly can still update `billing_status` on a linked row; RLS allows it. A guard clause (refuse a member's change of `billing_status` when `stripe_customer_id` is not null) would close it in the database. This is defense in depth only: those roles are trusted and the app never does it.

### Verdict
**Task quality: Approved.** I1, M1, M2, M3, M5 and M7 are addressed with tests (M7's multi-version branch judged from the source), and the fix diff breaks nothing. The two observations are optional carries.

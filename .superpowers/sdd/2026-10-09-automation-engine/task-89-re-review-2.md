# Task 89 re-review 2: fix round 2 (feat/lane2 36daa6a..d215182; EN186)

Scope: I2-a, N1, N2, N3 and the M4 wording in the security file, plus new breakage in the fix diff. Read-only. No suites re-run and no focused test was needed: every point below can be read from the code and the test diff.

### Finding Verdicts

- **I2-a (failures during processing could not raise the alert): ADDRESSED.**
  - **Function change:** `webhook_outcome(..., false)` now clears only its own account (`20261014052825_release_safety_review_fixes_2.sql:28`, `w.account = p_account`).
  - **App streak:** `watched()` now owns the provider's `app` streak. A 500 or a thrown error adds 1, a 2xx clears it, and any other answer leaves it alone (`src/lib/monitoring/webhooks.ts:31-32`).
  - **Tests are meaningful, and both would have failed on 36daa6a** (the accepted-signature call cleared `app` before each 500, so the streak stayed at 1 or below):
    - **Stripe:** five validly signed `invoice.paid` deliveries through the real `stripe/platform` route. The invoice re-fetch goes to the closed `STRIPE_BASE_URL` port set in `vitest.integration.config.ts`, so each answers 500. The `app` streak reaches 5 while `platform` stays at 0, and the owner reads the "failed inside the app" problem (`tests/integration/release-safety.test.ts`, new test after l.547).
    - **Twilio:** five well-signed status callbacks whose `applyTwilioStatus` throws, followed by a 2xx that clears the streak (`tests/integration/connectors-twilio.test.ts`, new test after l.466).
  - **pgTAP:** a new assertion checks that an account's accepted delivery leaves `app` at 1.
- **N1 (Stripe overclaim): ADDRESSED.** `webhooks.ts:3-5` and go-live l.434 now say that Twilio's and Resend's alert cannot be raised from outside, that Stripe's can (any made-up `stripe-signature` header), and how to tell.
- **N2 (cooldown from the last resolution): ADDRESSED.**
  - The new column `health_problems.alerted_at` is set only when an alert is sent (052825:120).
  - The cooldown checks the key's newest `alerted_at` (052825:119).
  - pgTAP covers both cases: flapping (alerted 7 hours ago, cleared a moment ago, alerts again) and a real failure after a long forged Stripe episode.
- **N3 (orphan streak rows): ADDRESSED.**
  - `health_check` first deletes Twilio and Resend rows (never `app` or Stripe) that have no `connections` row for that client and provider (052825:48-50).
  - Purge cascades connections and disconnect removes the connection row, so both paths clean up.
  - pgTAP covers a missing client, another client with no connection, and a removed Twilio connection, and checks that no problem stays open for any of them.
- **Security file M4 wording: ADDRESSED.** `task-89-security.md` l.43 onward states the final behaviour, including the Stripe residual, the `app` streak cleared only by a 2xx answer, and the cooldown counted from the last alert.

### New Breakage in the Fix Diff

**Checked, no breakage**

- **`webhook_outcome`** is re-created from 050613's body with one line changed. **`health_check`** is re-created from 050613's body with only the orphan delete, the cooldown and the `alerted_at` update changed. Both keep the same signatures (`create or replace`, no overloads), and their grants are restated (052825:32-33 and the closing `revoke`).
- **Orphan cleanup cannot touch Stripe or `app` rows** (the filter is `provider in ('twilio','resend') and account <> 'app'`).
- **It also cannot delete the row of a client that still has the connection.**
  - Every counted Twilio refusal or acceptance already requires that client's Twilio connection or settings.
  - Resend's connection is `connections.provider = 'resend'` (`src/lib/connectors/resend/client.ts:76`).
  - A client in Deleted keeps its connections until purge, so its row stays.
- **The `vi.mock` switch cannot leak into other tests.**
  - Vitest isolates modules per file by default, the integration config sets nothing that changes this, and `fileParallelism: false` runs files one at a time.
  - Inside `connectors-twilio.test.ts` the mock spreads the real module, so the switch defaults to off. It is reset in a `finally`, and only the status-route test turns it on.
- **`alerted_at` backfill:** the migration sets `alerted_at = opened_at` for existing rows. This only matters for lane-2 local data. On staging, all five migrations apply together onto an empty table.

**Minor**

- **R2-1. An anonymous junk post can reset the Twilio `app` streak.**
  - `watched()` clears `app` on any 2xx. The Twilio routes answer 200 before any check for a post with a malformed or unknown Messaging Service SID (`twilio/inbound/route.ts:29,39`) or a bad `m` (`twilio/status/route.ts:28`).
  - So one anonymous POST between real failures resets "Twilio webhooks failed inside the app". Real Twilio traffic does not take those paths, so this only matters when someone is deliberately hiding an outage.
  - Fix: clear `app` only when the route reached its accepted-and-handled point. For example, the routes call `noteWebhook(provider, "app", false)` at their success returns instead of `watched()` clearing on any 2xx.
- **R2-2. A problem held back by the cooldown never alerts, even after the cooldown ends.**
  - Alerts are sent only when a problem opens (`continue when not v_new`, 052825 before l.119). A key reopened within 6 hours of its last alert stays open with `alerted_at` null and never alerts while it remains open.
  - Example: a forged Stripe episode alerts, then a real secret mismatch starts 2 hours later. It shows on HQ but never sends an alert.
  - Fix: on each check, also alert open rows with `alerted_at is null` whose key has not alerted in the last 6 hours.

### Out-of-Scope Observations

- Five lane-2 migrations now need re-stamping at the cherry-pick (M2): 033352, 035944, 041833, 050613, 052825. The `stripe/connect/route.ts` conflict (M1) is unchanged; fix round 2 did not touch that route.
- The Stripe real-route test leaves `private.stripe_events` rows for `evt_<stamp>0-4` behind (no cleanup). This is harmless test residue.

### Verdict

**Approved.** I2-a, N1, N2, N3 and the security file's M4 wording are all addressed with meaningful tests, and the fix introduces no Critical or Important breakage. R2-1 and R2-2 are Minor follow-ups.

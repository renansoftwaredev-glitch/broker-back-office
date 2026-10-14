# Task 89 re-review 1: fix round 1 (feat/lane2 214e1e2..36daa6a; EN185)

Scope: the findings ruled in (I1, I2, M3–M8) plus new breakage in the fix diff. M1 and M2 are left to the controller (four lane-2 migrations now, including `20261014050613`). Read-only. No suites re-run and no focused test: the I2-a defect below follows directly from the call order in the code.

### Finding Verdicts

- **I1 (only the first owner was alerted): ADDRESSED.**
  - `supabase/migrations/20261014050613_release_safety_review_fixes.sql:132` now keys each alert `'health:' || v_id || ':' || v_to.user_id`, the same pattern the signing and reviews alerts use.
  - pgTAP adds a second owner (M3) to the alert client's agency, and asserts that both owners get each alert and that alerts stay deduped.
  - go-live l.485 now says "each of the agency's owners".

- **I2 (anyone could raise "webhooks failing"; wrong what-to-do): ADDRESSED, with the defects listed under New Breakage.**
  - **Refusals now count only after the account is known.**
    - Twilio status and voice count a refusal only after the client's own AccountSid matched and a present signature failed (`twilio/status/route.ts:52-55`, `twilio/voice/[step]/route.ts:101-104`).
    - Twilio inbound counts only `"forged"`, which means signed and mismatched (`src/lib/connectors/twilio/inbound.ts:32`, `inbound/route.ts:46`).
    - Resend counts only `BAD_SIGNATURE`. Missing headers and stale deliveries do not count (`lib/connectors/resend/webhook.ts:53-55`; codes in `lib/automation/webhooks.ts:36-45`).
    - Stripe counts only a present header that fails `constructEvent`.
  - **Things that used to count no longer do.** Unsigned posts, another account's AccountSid, the empty voice POST, and a 503 "not set up yet" are all excluded (`lib/monitoring/webhooks.ts:25`).
  - **Streaks are per account,** and one client's good delivery no longer clears another client's streak.
  - **Each provider has its own what-to-do** (050613 l.92-103: app, Stripe, Twilio, Resend branches). Twilio now points to the client's Twilio card and Resend to its Resend card; neither mentions Vercel any more. go-live l.434 is rewritten to match.
  - **6-hour cooldown** at 050613:125.
  - **Twilio residual: acceptable.** Forging a counted refusal needs the client's AccountSid plus its Messaging Service SID, a message id, or its number. One real delivery clears it, and the cooldown limits re-alerts.

- **M3 (§11 (f) misses the pinned test): ADDRESSED.** go-live l.470 tells the release pull request to update the pinned line in `tests/unit/proposals/modules.test.ts`.
- **M4 (no checks after a restore): ADDRESSED.** l.462-464 add `migration list`, the (b) job check and `seed:packs`.
- **M5 (VAULT_KEK_V2 wording): ADDRESSED.** l.366 gives it its own row: "Not read by the app yet; a rotation will need it in production".
- **M6 (browser capture can be flooded): ADDRESSED.** l.487 explains the flood, the separate server count and the Firewall guard.
- **M7 (stack filter too loose): ADDRESSED.** `src/lib/monitoring/scrub.ts:40` keeps only frame-shaped lines, with unit tests.
- **M8 (formatting): ADDRESSED.** `hq-health.tsx` is prettier-formatted, and its markup and roles are unchanged.

### New Breakage in the Fix Diff

**Important**

- **I2-a. "Webhooks failed inside the app" can no longer reach 5 for failures during processing.**
  - **The cause.** The routes report a delivery as accepted right after the signature check, before they process it:
    - `stripe/platform/route.ts:37` comes before `applyPlatformEvent` at l.44;
    - `stripe/connect/route.ts:50` comes before `apply` at l.67;
    - `twilio/status/route.ts:56` comes before the message read and `applyTwilioStatus` at l.62;
    - `twilio/voice/[step]/route.ts:105` comes before `call_record`;
    - Resend's `onCheck(true)` at `webhook.ts:55` comes before the event is applied.

    `webhook_outcome(..., false)` clears both the account's streak and the provider's `app` streak (050613:37: `w.account in (p_account, 'app')`). When processing then throws, `watched()` adds 1 to `app` (`webhooks.ts:25,28`).
  - **The effect.** Each failing delivery resets the streak to 0 and then adds 1. If the two `after()` writes race, it can end at 0 instead. Either way the `app` streak never passes 1, so a database outage or a bug in event handling raises nothing for Stripe (both endpoints), Twilio status, Twilio voice or Resend. Round 0 raised that alert after 5 failed deliveries. Only failures before the signature check, and Twilio inbound (noted after processing), still count.
  - **Why tests miss it.** The integration test only covers synthetic handlers that never call `noteWebhook(false)` first (`tests/integration/release-safety.test.ts:97-105`).
  - **Fix:**
    - stop clearing `app` from the per-account call (`w.account = p_account`);
    - have `watched()` clear `app` only on a 2xx answer (`noteWebhook(provider, "app", false)`);
    - add an integration test that drives a real route (for example Stripe platform with a valid signature and a failing database step) 5 times and expects the `app` problem.

**Minor**

- **N1. The comment and go-live overclaim for Stripe.**
  - `src/lib/monitoring/webhooks.ts:3` and go-live l.434 say "nobody can raise the alert from outside". That is true for Twilio and Resend. For Stripe, any POST that carries a non-empty `stripe-signature` header (for example `t=1,v1=0`) fails `constructEvent` and counts. So the Stripe alert still needs no knowledge at all to trigger.
  - This matches the EN185 wording: the endpoint is the account, and its secret check failed. The what-to-do covers it: "If Stripe shows them delivered … nothing to do".
  - Fix: correct the two sentences. For example: "Twilio and Resend cannot be raised from outside; Stripe's can, and its what-to-do says how to tell".
- **N2. The cooldown runs from the last resolution, not the last alert.**
  - 050613:125 skips the alert whenever the same key resolved within the last 6 hours. A problem that keeps flapping with gaps under 6 hours therefore alerts once and never again.
  - A real failure that opens within 6 hours of a forged Stripe episode clearing also gets no alert. HQ still shows it, but alerts are sent only when a problem opens.
  - Fix: compare against the time the key last alerted (for example the newest `opened_at` of a row that did alert), not `resolved_at`.
- **N3. Per-account rows are never removed.**
  - Rows exist only for identified accounts: at most the clients plus `platform`, `connect` and `app`. So the table is bounded.
  - But rows outlive their client. Purge has no foreign key or cleanup for them, and a Twilio or Resend disconnect leaves them too. A streak of 5 or more for a purged or disconnected client stays open forever as "…for a client failed their signature check" (the `coalesce(..., 'a client')` at 050613 l.89), and nothing can clear it.
  - Fix: in `health_check`, skip or delete rows whose client is gone or no longer has that connection.

**Checked, no breakage**

- **`webhook_outcome`:** the old `(text, integer)` is dropped and the new `(text, text, boolean)` created, so there is no overload. Grants are restated (050613:41-42). The only app caller is `recordWebhookOutcome` (`record.ts:36`), and the generated types are updated. pgTAP and the integration helpers use the new arguments.
- **`private.webhook_health`:**
  - The migration deletes its rows first, which is safe because nothing hosted holds them.
  - The primary key is now `(provider, account)`.
  - The `account` column has a pattern check, and its default is dropped once it is added.
- **`health_check`:**
  - It is re-created from 041833's body. Only the webhook branch, the cooldown and the key change. Its grants are restated.
  - The new keys (`webhook_failing:twilio.123`) match the `health_problems.key` check.
- **Status codes are unchanged:** Stripe still answers 400 (missing or bad signature) and Twilio 403 (refusals, with `"forged"` now also 403). Resend's 401 path is unchanged and every success path is the same.

### Out-of-Scope Observations

- `task-89-security.md` M4 still has the round-0 wording, as the implementer notes. Update it when I2-a and N1 land.
- The cherry-pick conflict (M1) is unchanged: a 3-way merge of 36daa6a against the engine branch still conflicts in one hunk of `stripe/connect/route.ts`, the `export const POST` lines next to the main lane's changed `apply` signature. The new `noteWebhook` lines and `database.types.ts` merge cleanly.

### Verdict

**Needs fixes.** I1 and M3 to M8 are addressed, and I2's ruled design is in place. But the fix brought in I2-a: failures while processing a delivery no longer reach the "webhooks failed inside the app" alert for Stripe, Twilio status and voice, or Resend, a regression from round 0. The fix is to clear the `app` streak only on a 2xx answer, plus a real-route test. N1–N3 are Minor.

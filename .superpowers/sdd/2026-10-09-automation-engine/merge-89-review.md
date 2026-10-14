# Merge task review (Ruling EN194): Task 89 onto feat/automation-engine (f0a16a9..3f5358d, plus conflict spot-checks at HEAD)

Read-only. No suites re-run; no focused test was needed (every point below is read from the code, the migrations and git objects).

## What was checked, and how

- **Re-stamped migrations (44edae4):** the five files are 100% renames, and their blob hashes at HEAD equal lane 2's (5272b54 and 00f297e): b7d01cd, 3eacb39, 3ca09fd, c554bbe, 2e50a59. No old-stamp copies remain. Order at HEAD: `090131_authorize_net` → `090200`…`090204` → `095729_authorize_net_webhook_health`, nothing in between. None of the main lane's 055449–090131 migrations touches `notification_add`, `health_problems`, `webhook_health` or `cron_interval`.
- **health_check (095729:32-137):** I extracted the body from 090204 and diffed it against 095729's. The only changes are these four:
  - the orphan delete's provider list (`'authorize_net'` added) and its comment;
  - the `case` that writes "Authorize.net" in place of `initcap` in both word branches;
  - the new `authorize_net` "what to do" branch.
  - `create or replace` keeps the same signature (no overload), and the closing `revoke … from public, anon, authenticated, service_role` matches 090204's.
- **webhook_outcome (095729:10-29):** its diff against 090204's body is one line, the provider list. It is `create or replace` on `(text, text, boolean)`, the same signature as 090203/090204, so there is no overload, and its revoke and grant are restated.
- **webhook_health check:** the inline column check from 090200:84 has the auto name `webhook_health_provider_check`, and 090203 changed only the primary key and the account column. The drop and add at 095729:7-8 keep stripe, twilio and resend, so no other provider breaks.
- **Authorize.net route:**
  - `noteWebhook(…, true)` sits at route.ts:55. It runs only after these steps: the connection is found and is `authorize_net`, the client is not Deleted, the header has the right shape, `anetCredentials` read this connection's own keys (l.53), and `anetSignatureOk` failed.
  - `noteWebhook(…, false)` at l.58 runs right after a good signature.
  - `POST = watched("authorize_net", receive)` is at l.114.
  - The integration test covers no header, a misshapen header and an unknown connection (each 0), three forged signatures (3), a clear, and the `app` 500 and 200 pair.
- **testBase (a931f13):** `hosts()` is the only reader of `AUTHORIZENET_BASE_URL` in src. `testBase` trims the value and strips trailing slashes as the old code did. Outside production it behaves the same as before. In production a non-vendor value throws `TEST_OVERRIDE_IN_PRODUCTION`, and a vendor origin is ignored (the code falls back to the `AUTHORIZENET_SANDBOX` choice). The four vendor origins are correct. `overrideProblems()` picks up the new name automatically.
- **Conflict files, at HEAD:**
  - **Method:** I compared lane 2's own changes (merge-base bce3356..5272b54) with HEAD's changes against d1b35a6, line by line.
  - **Identical:** the `stripe/connect` route and `admin-client-guard.test.ts`.
  - **The other three (proxy.ts, rls.test.sql, schema.test.sql):** these differ only in that the replaced line still carries main's additions:
    - proxy.ts:63 keeps `i(?:/|$)` and `pay(?:/|$)` and adds `api/errors$`, with the backslashes still doubled;
    - the rls SELECT-only list keeps `client_messages` and adds `app_errors, health_problems`;
    - schema.test.sql's grant list and description string get the same union.
  - **Stripe connect at HEAD:** it keeps `PAID_EVENTS` and `snapshotPayments` in the orphan path (l.71-73) and in `apply()`'s stopped-connection snapshot (l.100-101), plus `noteWebhook` at l.50 and l.53 and `watched` at l.96.
- **Nothing lost from either lane:**
  - Every other lane-2 file's hunks were reproduced exactly (d1b35a6..f0a16a9 against bce3356..5272b54, migrations excluded).
  - Every deletion in d1b35a6..HEAD is a line that lane 2 itself replaced.
  - `git grep` finds no conflict markers in src, tests, supabase or docs.

## Critical

None.

## Important

None.

## Minor

- **M1. An anonymous post can raise "Authorize.net webhooks failed inside the app"** (`src/app/api/hooks/authorizenet/[connectionId]/route.ts:53`, `src/lib/payments/providers/authorizenet.ts:110`).
  - **What happens:** a POST with a well-shaped made-up `X-ANET-Signature` to the id of a connection that is still `pending` makes `anetCredentials` throw CONNECTION_MISSING. That gives a 500, and `watched()` counts it under `authorize_net.app`. Five such posts raise the problem, and its what-to-do says "Read Errors below … and fix what fails".
  - **When a connection is `pending`:** while a connect is in progress (connections.ts:1800 to 1811), or after a connect that failed between the upsert and the final update.
  - **Who can do it:** the ids are small sequential integers, and the existing test at payments-authorizenet.test.ts around l.300 shows this path answering 500.
  - **Weight:** this is the same class as the report's concern 1, but it hits the `app` streak, which Task 89 meant to be failures only the app causes. Real Authorize.net traffic never reaches a pending connection with a valid signature. The 500 itself is Task 41 behaviour; the merge made it count.
  - **Fix (Task 92 candidate, with concern 1):** treat a pending connection, or keys that are missing, like an unknown one (404) before the Vault read. Alternatively, catch CONNECTION_MISSING and answer 404 or 401 without a 500.
- **M2. Authorize.net's signature streak can be forged.** This is the report's concern 1, confirmed.
  - Unlike Stripe's alert, the forged one names a specific client and suggests reconnecting.
  - The what-to-do does say to check Authorize.net's own delivery list first, and docs/go-live.md 11 (d) and the webhooks.ts header state the residual.
  - Acceptable as documented. It is worth a per-connection random path token in Task 92, as the report proposes.
- **M3. Inherited R2-1 and R2-2 now also apply to Authorize.net.**
  - **R2-1:** a 200 to a Deleted client's connection clears the `app` streak (route.ts l.47 area, before the signature check).
  - **R2-2:** a problem held back by the cooldown never alerts.
  - No new action at the merge; carry both with Task 89's follow-ups.
- **M4. Migration header comments still name the parents' old stamps.** The report says so. This is correct as-is, since committed migration content must not change. Nothing to do.

## Verdict

**Approved.** Each item was checked as follows:

- **Re-stamps:** content-identical (same blobs) and in the right order after 090131.
- **health_check and webhook_outcome:** both re-created from 090204's newest bodies, with only the intended changes, the same signatures and their grants restated.
- **Provider check:** extended without dropping a provider.
- **Authorize.net refusal:** counted only after this connection's own Signature Key check fails.
- **AUTHORIZENET_BASE_URL:** refused in production through `testBase`.
- **Conflict resolutions:** they keep both lanes' behaviour (Stripe `PAID_EVENTS`/snapshot plus `watched()`, and the proxy's `i/`, `pay/` and `api/errors$`).

The findings are Minor and can go to Task 92: M1 and M2 are forgeable health alerts, and M3 is inherited.

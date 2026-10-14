# Merge task (Ruling EN194): Task 89 onto feat/automation-engine

**Status: DONE_WITH_CONCERNS.** The concerns are minor (listed below).

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine. The base was d1b35a6 and HEAD is now 3f5358d. Not pushed. Files were staged by path only. Nothing under .superpowers/, .claude/ or the other excluded paths was staged. No committed migration's content was edited. Lane 2's folder was not touched.

## New commits

Cherry-picks, in order (old lane-2 id → new id):

- bfd903c → **02fd084**: test-only overrides refused in production
- 1bb47c4 → **8f66e0d**: error capture, health check, HQ Health and Errors
- 1825a2e → **8ac14cf**: go-live section 11
- 44f27d5 → **5166f11**: S1
- f33ef1c → **87992a6**: S2
- 341e532 → **c827a0b**: 11 (d) docs
- 73d9ade → **1adcd95**: review I1, I2, M3–M8
- 00f297e → **89119ae**: re-review I2-a, N1–N3
- 5272b54 → **f0a16a9**: lane 2's own re-stamp (rename only)

This task's own commits:

- **44edae4** chore(db): Task 89 migrations re-stamped after the engine branch's newest.
- **a931f13** fix(release): AUTHORIZENET_BASE_URL is now a test-only override that is refused in production. The release checklist now lists Authorize.net's variables and the two jobs added since Task 89.
- **3f5358d** feat(release): the Authorize.net webhook reports to the health check (C8). Adds migration `20261014095729_authorize_net_webhook_health`.

## Conflicts and how each was resolved (both sides kept every time)

- **1bb47c4, `src/app/api/hooks/stripe/connect/route.ts`**:
  - Imports: main's `connectEffects, PAID_EVENTS, snapshotPayments` plus Task 89's `watched`.
  - The rest merged by itself. `receive()` and `export const POST = watched("stripe", receive)` are in place, and main's `apply(..., connection)` stopped-connection snapshot logic is unchanged.
- **1bb47c4, `src/proxy.ts`**: one matcher that holds main's `i(?:/|$)` and `pay(?:/|$)` and Task 89's `api/errors$`. The doubled backslashes are kept.
- **1bb47c4, `supabase/tests/rls.test.sql`**: the SELECT-only list has `client_messages` (main) plus `app_errors` and `health_problems` (89). Task 89's fixture inserts and the `not in` list merged by themselves. No plan change: neither side changed the plan count.
- **1bb47c4, `supabase/tests/schema.test.sql`**: the same union in the grant list. The description string is merged too ("review_settings, client_messages, app_errors and health_problems"). No plan change.
- **1bb47c4, `tests/unit/admin-client-guard.test.ts`**: the allow-list has main's `src/app/(public)/i/**` and `src/app/(public)/pay/**` plus Task 89's `src/lib/monitoring/record.ts`.
- **73d9ade, `stripe/connect/route.ts`**: imports `noteWebhook, watched` plus main's three payment imports. Task 89's `noteWebhook("stripe","connect", true/false)` calls merged by themselves.
- **One mistake, corrected:** on my first pass through 73d9ade, my scripted resolution missed the markers, and that commit was made with conflict markers in the imports. I ran `git reset --hard c827a0b` (my own commits only, not pushed), picked 73d9ade again and resolved it by hand. The final history has no markers; a grep of src, tests, supabase and docs confirms it.

## Semantic merges (no textual conflict, needed for both sides to work together)

- **AUTHORIZENET_BASE_URL (a931f13):** Task 41 read this override straight from `process.env`. Task 89's rule is that every test-only base URL goes through `testBase()` and is refused in production.
  - `authorizenet.ts` `hosts()` now uses `testBase("AUTHORIZENET_BASE_URL")`.
  - `TEST_OVERRIDES` gained Authorize.net's four vendor origins (api, accept, apitest and test).
  - `describe.test.ts` NOT_REASONS gained the name.
- **Release checklist (a931f13):**
  - go-live 11 (a) and `.env.example` now list `AUTHORIZENET_SANDBOX` and `AUTHORIZENET_BASE_URL` (Task 89's env-checklist test requires it), and `ANET_MOCK_PORT`.
  - 11 (b) gained the main lane's `client-messages-trim` and `messages-stuck` jobs.

## Re-stamped migrations (44edae4, `git mv`, content unchanged, order kept)

Feat's newest was `20261014090131_authorize_net`.

| Old name | New name |
| --- | --- |
| `20261014054600_release_safety.sql` | `20261014090200_release_safety.sql` |
| `20261014054601_release_safety_fixes.sql` | `20261014090201_release_safety_fixes.sql` |
| `20261014054602_release_safety_stripe_refusal.sql` | `20261014090202_release_safety_stripe_refusal.sql` |
| `20261014054603_release_safety_review_fixes.sql` | `20261014090203_release_safety_review_fixes.sql` |
| `20261014054604_release_safety_review_fixes_2.sql` | `20261014090204_release_safety_review_fixes_2.sql` |

Then the new `20261014095729_authorize_net_webhook_health.sql`. Task 89's migrations touch only their own objects (app_errors, health_problems, webhook_health, webhook_outcome, health_check, cron_interval, app_errors_trim). There is no overlap with the main lane's 055449 to 090131 migrations. The header comments still name the old stamps of their parents (left as is, since content may not change).

## Task 41 C8 (3f5358d)

- **Provider key:** `authorize_net`, the same as `connections.provider`. The account is the client's id, as for Twilio and Resend.
- **The route** (`src/app/api/hooks/authorizenet/[connectionId]/route.ts`):
  - `receive()` is wrapped by `export const POST = watched("authorize_net", receive)`.
  - `noteWebhook(..., true)` runs only after the connection is found and `anetSignatureOk` fails with that connection's own Signature Key.
  - `noteWebhook(..., false)` runs right after a good signature.
  - These never count: a missing or misshapen header (401 before the Vault read), an unknown connection (404), and a client in Deleted (200).
  - The TODO is removed.
- **The migration:**
  - The `webhook_health` provider check and `webhook_outcome` now accept `authorize_net`.
  - `health_check` is re-created from its newest body (090204), grants restated, with four changes:
    - the orphan-streak cleanup includes `authorize_net`;
    - the words say "Authorize.net" (initcap would give "Authorize_Net");
    - Authorize.net has its own "what to do": check deliveries under Account, Webhooks; if they failed, connect again on the client's Authorize.net card with the current keys; if Authorize.net shows them delivered, ignore them;
    - nothing else changed.
- **Code types and docs:** `WebhookProvider` gained `authorize_net`. The webhooks.ts header and go-live 11 (d) say that Authorize.net's alert can be raised from outside, like Stripe's (see concern 1).
- **Tests:**
  - New pgTAP `authorize_net_health.test.sql` (9 tests): an outcome is recorded; a streak of 5; another spelling refused; the words and what to do; one good delivery clears it; the "inside the app" words; orphan streaks for a client with no connection and for a disconnected one.
  - New integration test in `payments-authorizenet.test.ts`: unsigned, misshapen and unknown-connection posts count 0; three forged signatures count 3 for the client; a signed delivery clears it; a 503 re-fetch gives 500 and counts under `app` (the client stays at 0); the redelivery's 200 clears `app`.

## Gate

The database was reset first (`npx supabase db reset`, engine stack 553xx), then `seed:packs` (13 packs), then `demo:seed`.

| Check | Result |
| --- | --- |
| `gen:types` | no content change (line endings only; nothing to commit) |
| test:db | **98 files, 4880 tests, PASS** (= 4802 + release_safety 69 + authorize_net_health 9) |
| unit | **193 files, 4779 tests, passed** |
| integration (`npm run test:int`, NODE_OPTIONS 4096) | **50 files, 498 tests, passed** (406 s) |
| typecheck, lint | clean |
| build | OK (`/api/errors` and `/api/hooks/authorizenet/[connectionId]` listed) |
| e2e hq, payments, invoices, connections, twilio, resend, calls | **41/41** |
| whole e2e suite once | **318 passed** of 318 (17.1 min) |

`npm run demo:reset` is done. The tree is clean apart from untracked files.

## Untested and concerns

1. **Authorize.net's health alert can be forged.** The webhook address carries only the connection's number, which is a small sequential integer. Anyone can post a well-shaped `X-ANET-Signature` and count refusals for a client. This matches Stripe's residual, not the Twilio/Resend guarantee. The what-to-do tells the owner how to check, and the 6-hour cooldown limits re-alerts. A random per-connection path token would close it (a Task 92 candidate, alongside the C5 /pay/ throttle).
2. **One flaky integration test.** In a first focused run of `payments-authorizenet` together with `release-safety`, the pay-page test (around l.238, the void-invoice POST) failed once. It then passed alone (13/13), together with release-safety (19/19), and in the full integration run. I did not capture the failure text.
3. **Inherited minor R2-1:** an anonymous post that gets 200 (here, a connection whose client is in Deleted) clears the Authorize.net `app` streak. This is the same behaviour as the routes Task 89 already wraps.
4. **Release notes.** The stamps Task 89's report names (033352 …) are now 090200 to 090204, plus 095729. A db push applies all six, with the health-check and app-errors-trim jobs.
5. **Not covered by any test:** a real Authorize.net sandbox delivery through the health path. The release sandbox check (C7) still stands.

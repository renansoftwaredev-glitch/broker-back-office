# Task 92-1 report: webhook hardening (C05, C06, C07, C79, C80, C81, plus "no oracle")

**Status:** DONE_WITH_CONCERNS
**Checkout:** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2g` (has Merge 37).
**Commit:** `032a0fbe` feat(security): webhook hardening (Task 92-1: C05, C06, C07, C79, C80, C81). Not pushed.
**Migrations:** none. `connections.hook_key` (unique, `^[A-Za-z0-9_-]{32}$`) already exists from Task 48 fix round 1 (`20261015070723_calendly_hook_key.sql`); Authorize.net now uses the same column. No SQL function was re-created, so nothing lane 1 is changing was touched.

## 1. The leftover: continued, not stashed

The previous implementer's uncommitted work was sound and on track, so I **continued it** (no `92-1-leftover` stash). It had:
- the Authorize.net route renamed `[connectionId]` → `[hookKey]`, found by `hook_key`; pending and keyless connections no longer reach a 500 (C05);
- Stripe platform/connect moved under `[hookKey]` with `STRIPE_WEBHOOK_PATH_KEY` (constant-time compare, 404 for another key, 503 when unset) (C06);
- `failedInside()`/`retryRepeats()` in `monitoring/webhooks.ts` and C81 on the Authorize.net, Calendly, Stripe ×2, Resend and webhooks-in routes;
- Authorize.net `handled()` + `watched(..., false)` (C07, R2-1);
- the Calendly connect lease (C79) and the `status: "canceled"` skip (C80);
- tests for all of it, `.env.example`, and the Stripe lines of `docs/go-live.md`.

Its typecheck was clean once the stale `.next/dev/types` (left by an earlier dev server) was removed.

What I added on top:
1. **One answer per route ("no oracle")** for unknown, pending, keyless and deleted targets, on all nine hook routes (section 2). The leftover still answered 404 for unknown/pending/keyless Authorize.net and 200 for Deleted, and the other routes differed too.
2. **Moving pre-Task-92 Authorize.net connections.** A connection with no `hook_key` keeps its webhook at the numbered address. Connecting again now makes the new-address webhook and removes the numbered one. Disconnect also removes the numbered one (`anetHookUrlOf`, with a `ponytail:` note to drop the fallback later).
3. **R2-1 for Resend.** `watched("resend", …, false)`; only the route's own 200 to a well-signed delivery clears the `app` streak.
4. **C81 on the three Twilio routes**, each with its own TwiML for the 200.
5. **docs/go-live.md 11 (d):** Authorize.net and Calendly lines, the C80 click-through, and the one-time address-change table and steps (section 4).

## 2. The one answer per route

Each route below answers the same way for every target that is not live, whatever the post holds (signed, forged or unsigned). Nothing is written, and nothing is counted toward health or the lockout. Only a live target refuses a bad signature (401/403).

| Route | Not live (all get the same answer) | Answer |
|---|---|---|
| `authorizenet/[hookKey]` | key of the wrong shape (old numbered address too), unknown key, `pending`, no `vault_secret_name`/`account_ref`, client in Deleted, keys missing from Vault (CONNECTION_MISSING) | 200, empty |
| `calendly/[hookKey]` | wrong shape, unknown, `pending`, no `vault_secret_name`, Deleted, token missing from Vault | 200, empty |
| `resend/[publicId]` | wrong shape, unknown, another kind of endpoint (preset/direction), switched off, Deleted, secret missing from Vault | 200, empty |
| `in/[publicId]` | wrong shape, unknown, switched off, Deleted (`webhook_endpoint_resolve`), **secret missing (new: was 401)** | 404 `{"error":"Not found"}` |
| `twilio/inbound` | no client for the service, no `twilio_account_sid`, no token (`keyless` outcome, new), client in Deleted (also with a wrong AccountSid or signature; a signed STOP is still recorded, EN109) | 200 `<Response/>` |
| `twilio/status` | unknown message, Deleted, no AccountSid, **no account / no token row / token missing from Vault (new: were 403)** | 200, empty |
| `twilio/voice/[step]` | **unknown number, calls switched off, call no step recorded, no account / no token (new: were 403)**, Deleted | 200 TwiML: "This number is not taking calls right now." for `in`, empty `<Response></Response>` otherwise |
| `stripe/platform`, `stripe/connect` | no per-target lookup before the signature. A wrong path key is 404 and unset is 503 (a global key, not a target). After the signature, an unknown account or a client in Deleted is 200 (unchanged) | — |

**Why 200, not 404, for Authorize.net, Calendly and Resend.** EN100 requires 200 for a client in Deleted: a non-2xx burns the provider's retries and then switches the webhook off, which breaks a restore within 30 days. One answer for all four states therefore has to be 200. `in/[publicId]` was already 404 for Deleted, so it stays 404.

**Accepted residuals** (each needs the 192-bit key, or the 128-bit Messaging Service SID or the client's AccountSid):
- **Secret gone from Vault.** A secret removed from Vault while its row still names it is found only when read. That read happens after the cheap checks: the signature shape (Authorize.net, Calendly; Task 41 review M5 keeps "no right-shaped signature, no Vault read") or the AccountSid (Twilio). An unsigned post to such a target gets 401/403. No app path creates that state: Disconnect deletes the row, its secret and Twilio's account ids together.
- **Twilio AccountSid mismatch on a live target** stays 403, as before and as the Task 89 tests require. On `twilio/status` the target is our sequential message id, so anyone can learn that message N of a live client exists. Forging a health alert still needs the client's AccountSid.
- **Twilio `pending` connection with a token** is processed, not answered as unknown. "An invalid connection still receives": opt-outs must never be lost.

## 3. File by file

- `src/app/api/hooks/authorizenet/[hookKey]/route.ts` (renamed): lookup by `hook_key`; `nothingHere()` (200) for every not-live case, including CONNECTION_MISSING after the Vault read; `handled()` clears `app`; `failedInside`; `watched(…, false)`.
- `src/app/api/hooks/calendly/[hookKey]/route.ts`: selects `status, vault_secret_name`; `nothingHere()` for wrong shape, unknown, pending, keyless, Deleted, Vault miss; `failedInside`.
- `src/app/api/hooks/resend/[publicId]/route.ts`: `nothingHere()`; clears `app` only on a matched 200; `watched(…, false)`; `failedInside`.
- `src/lib/connectors/resend/webhook.ts`: `receiveResendEvent` returns `null` when the endpoint has no secret.
- `src/app/api/hooks/in/[publicId]/route.ts`: no secret → NOT_FOUND; C81 `failedBy` (200, card still shows 500).
- `src/app/api/hooks/stripe/{platform,connect}/[hookKey]/route.ts` (moved): path key check before anything is read; `failedInside`.
- `src/lib/connectors/stripe/client.ts`: `stripePathKeyMatches()` (32–128 of `[A-Za-z0-9_-]`, else null → 503).
- `src/app/api/hooks/twilio/inbound/route.ts`, `src/lib/connectors/twilio/inbound.ts`: new `"keyless"` outcome; Deleted never refuses; `failedInside` with `<Response/>`.
- `src/app/api/hooks/twilio/status/route.ts`: keyless → 200 before the AccountSid check; Vault miss → 200; `failedInside`.
- `src/app/api/hooks/twilio/voice/[step]/route.ts`: `plain(step)` for every not-live case; reads `connections.vault_secret_name` beside the account; C81 answers 200 with the fallback's words for `in`/`after`.
- `src/lib/monitoring/webhooks.ts`: `retryRepeats` (`^DB_2[23]…$`), `failedInside` (a WeakSet marks a 200 that hides a failure, so `watched()` still counts it); header updated.
- `src/lib/payments/providers/authorizenet.ts`: `anetConnection` reads `hook_key`; `anetHookUrl(hookKey)`; `anetHookUrlOf(row)` (key, or the numbered fallback).
- `src/lib/actions/connections.ts`: Authorize.net connect makes or keeps `hook_key` and removes the old-account or numbered webhook after a successful save; Disconnect removes `anetHookUrlOf(row)`; Calendly connect lease (C79).
- `src/lib/connectors/calendly/webhook.ts`: `invitee.created` with `status: "canceled"` → nothing (C80).
- `src/lib/payments/providers/stripe.ts`: comment path only.
- `docs/go-live.md`, `.env.example`: section 4.
- Tests: `tests/unit/monitoring/webhooks.test.ts` (new), `tests/unit/connectors/calendly.test.ts`, `tests/unit/admin-client-guard.test.ts` (paths), and integration in `payments-authorizenet`, `connectors-calendly`, `connectors-resend`, `hooks`, `connectors-twilio-inbound`, `connectors-twilio`, `connectors-twilio-voice`, `connectors-stripe-platform`, `connectors-stripe-connect`, `payments-subscriptions`, `release-safety`. New tests:
  - "one answer for an unknown, pending, keyless or deleted …" (Authorize.net, Calendly, Resend);
  - "an endpoint with no secret, or of a client in Deleted, answers 404 …" (webhooks in);
  - Twilio one-answer tests for inbound, status and voice;
  - the numbered-address move (connect and Disconnect);
  - C81 tests for Twilio status, inbound and voice.

## 4. Release carry: webhook addresses that change (Renan)

| Provider | Old | New |
|---|---|---|
| Stripe "Your account" destination | `https://<app>/api/hooks/stripe/platform` | `https://<app>/api/hooks/stripe/platform/<STRIPE_WEBHOOK_PATH_KEY>` |
| Stripe "Connected accounts" destination | `https://<app>/api/hooks/stripe/connect` | `https://<app>/api/hooks/stripe/connect/<STRIPE_WEBHOOK_PATH_KEY>` |
| Authorize.net, each client's "Trifecta payments" webhook | `https://<app>/api/hooks/authorizenet/<connection number>` | `https://<app>/api/hooks/authorizenet/<connection's random key>` |
| Calendly, Twilio, Resend, webhooks in | unchanged | unchanged |

What Renan must do (also in `docs/go-live.md` 11 (d)):
1. **Before the deploy:** make a hex value (PowerShell block in 11 (a)) and set it as `STRIPE_WEBHOOK_PATH_KEY` in Vercel on staging (later production). Then deploy.
2. **Stripe**, in test mode and again in live mode: Developers → Webhooks → **Edit destination** on both destinations, using the new addresses above. The signing secrets stay the same. Resend any delivery that failed after the deploy (they got 404).
3. **Authorize.net:** on every client whose card says Connected (staging sandbox accounts), press **Connect** again with its current three keys. The app makes the new-address webhook and removes the numbered one. Until then, notifications get 200 and are not recorded: compare that client's Authorize.net transactions from the deploy to the reconnect with the payments in the app, and add any missing one by hand. Check that Account → Webhooks shows one Active "Trifecta payments" webhook ending in a 32-character key.
4. **Calendly:** nothing to change. Click through once on a real paid account to see whether a retried `invitee.created` after a cancel carries `status: "canceled"` (C80).

## 5. Deviations

- **C79 is a row lease, not a Postgres advisory lock.** Connect calls Calendly over HTTP between its database steps. A transaction-scoped advisory lock ends with each PostgREST request, and a session lock is unsafe on a pooled connection. So connect takes the connection's own `poll_locked_until` lease (120 s, the same lease the daily check uses):
  - The lease is taken in one conditional UPDATE, only when it is free or has run out.
  - A second press gets "Calendly is being connected or checked right now. Try again in a minute." before anything reaches Calendly.
  - `finally` releases only this connect's own lease.
- **No migration.** The column already existed (above).
- **Changed answers from existing tests:**
  - Authorize.net: unknown and Disconnected addresses 404 → 200.
  - Calendly: unknown, wrong-shape and Disconnected 404 → 200.
  - Resend: unknown 404 → 200.
  - Twilio voice: unmanaged or calls-off number, and unknown-call recording/leg, 403 → 200 plain TwiML.

## 6. TDD evidence

New and changed tests were written first. Run before the route changes: 7 files, **21 failed**. Examples: Authorize.net "one answer" and "numbered address" tests; Calendly "abc: expected [404,…] to equal [200,…]"; Resend "bad id: expected 404 …"; Twilio inbound "expected 403 to be 200"; status "expected [403,''] …"; voice "expected {status:403 …}"; the three Twilio C81 tests "expected 500 to be 200"; webhooks-in "expected 401 … 404". After the change, the same 7 files: **145/145 passed**.

## 7. Gate (each run once, lane-2 stack)

| Check | Result |
|---|---|
| `npm run test:db` | PASS: 123 files, 6065 tests |
| Unit (`npx vitest run`) | 5322 passed, 1 failed, of 5323 (229 files). The failure was `tests/unit/proposals/what-if.test.ts` "browser's math reproduces every sent figure" timing out at 30 s while test:db, typecheck and lint ran alongside it. It is unrelated to this task. Re-run alone: 19/19 passed in 5 s |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 671/671 passed, 71 files |
| Typecheck | clean |
| Lint | 0 errors, 2 warnings, both in untracked `.superpowers/.../design/mock-src/*.mjs` (not this task's) |
| e2e: connections, payments, calls, twilio, resend, client-trash | 36/36 passed (no re-run needed). The web server logged `Error: aborted` lines (aborted client requests); no test failed |
| `npm run demo:reset` | done |

## 8. Concerns for later tasks

- **Authorize.net gap.** Pre-Task-92 Authorize.net connections receive nothing until connected again (section 4, step 3). Payments in that gap are not recorded; C03 reconciliation (92-4) would recover them.
- **Members can read `hook_key`.** Any member of a client can read `connections.hook_key`, as for Calendly since Task 48, so an insider could post forged Authorize.net refusals for their own client. Accepted as Calendly's was.
- **Calendly connect during the daily check.** It is refused for up to about a minute (shared lease); the words say so.
- **Stripe addresses.** Until Stripe's two addresses are edited, Stripe gets 404 and retries. A wrong or missing `STRIPE_WEBHOOK_PATH_KEY` means 503 for every Stripe event.
- **No changes to health-check SQL words.** The SQL `health_check` what-to-do texts were not re-created, so they still say to check the provider's dashboard; docs/go-live.md 11 (d) holds the Task 92 words. A later SQL change to those texts can add "the address has leaked" wording.
- **Ordering.** 92-4 must run after this (it shares `connections.ts` and the Authorize.net provider); it must not be run beside it.

## Fix round 1 (review `task-92-1-review.md`, Ruling EN236)

**Status:** DONE. **Commit:** `39bb74ce` fix(security): Task 92-1 fix round 1 (I1, m1, m2, m4, m5, m7, m8; EN236). Not pushed.
**Migration:** `20261016015223_connections_hook_key_hidden.sql` (made with `npx supabase migration new`, applied with `migration up --local`). It holds grants only and re-creates no function. `gen:types` produced no change.

### What changed, finding by finding

**I1 and m1 (Ruling EN236).** A Twilio request whose AccountSid is not the client's account now gets the same answer as an unknown target:
- **voice:** `plain(step)`, which is "not taking calls" for `in` and an empty TwiML for any other step;
- **status:** `ok()`, the 200 of an unknown message;
- **inbound:** `twiml()`, the answer for a service no client owns.

Only a request that names the client's own AccountSid and fails the signature check gets 403 and is counted. Expectations changed by EN236:
- `connectors-twilio-voice` (the recording with another AccountSid, and `in` with another AccountSid);
- `connectors-twilio` ("a callback whose AccountSid is not the message's client's account..." now compares against an unknown message id);
- `connectors-twilio-inbound` (two lines).

New test: "a live client's number with another AccountSid answers exactly as an unknown number does". For steps `in`, `status` and `after`, signed and unsigned, it compares status, sorted headers and body byte for byte. It also checks that no call is written and nothing is counted.

**m2.** I took the smaller of the review's two options: column grants, not Vault storage.
- The migration revokes the table-wide `select` on `public.connections` from `authenticated` and grants `select` on the other 14 columns.
- The service role still reads `hook_key`. Every member read in the app already names its columns (`provider, status, last_error_code, scopes, account_ref`, plus `client_id` in HQ), so no app code changed.
- New pgTAP file `supabase/tests/connections_hook_key.test.sql` (8 tests):
  - the column privilege;
  - an owner and assigned staff still see the row and every other column;
  - `select hook_key` and `select *` are refused with 42501;
  - the service role reads the key.
- `supabase/tests/schema.test.sql`: in the grant matrix, `connections` moved out of the "authenticated read-only" list into its own column-grant case, as `webhook_endpoints` has.
- Red check: with the old table grant put back inside the test's transaction, 4 of the 8 tests failed; after the migration, 8/8 passed.

**m3: needs Renan's decision, no code change.** A SQLSTATE 22/23 failure on a money route (Stripe, Authorize.net) answers 200. The only traces are one log line and +1 on the "app" streak, and the next good delivery clears that streak. A payment can therefore go unrecorded with no lasting alert. Options:
- a lasting alert when it happens;
- a dead-letter list of event ids that can be replayed.

92-4's C03 reconciliation covers Authorize.net only.

**m4.** `docs/go-live.md` 11 (d):
- **Step 0, release gate.** `select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;` must be 0 on any deployment that takes real payments. If it is not, do not deploy until the grace path described in the review exists. On staging, step 3 is the fix.
- **Step 1.** Live mode retries a 404 for up to 3 days; test mode retries only for hours. Do step 2 in the same sitting.
- **Step 2.**
  - New check: on each Stripe destination, resend a recent delivery and see it answered 200. The doc says what 404, 503 and 400 mean.
  - Resending failed deliveries is required on staging (test mode).
- **Step 3.** The step 0 query returning 0 is part of the check.

**m5.** One test per surviving mutant, each confirmed by applying the mutant and watching the test fail, then reverting:
- **M2:** the Authorize.net "pending" fixture now has an `account_ref` and a secret name. Without the route's own pending check, the unsigned post gets 401. Failed with the mutant: 1 failed.
- **M13:** Calendly "token gone from Vault". A connected row whose Vault token was deleted gets the one answer (200, empty) to a right-shaped forged signature, 125 times, and is never locked out. Failed with `refuse()`: 1 failed.
- **M19:** the Twilio inbound one-answer test seeds `twilio/app = 1` and asserts it is still 1 after every post, including signed posts to the keyless client. Failed without the `keyless` short-circuit: 1 failed.
- **M20:** Stripe platform. A trigger on `client_billing` first fails with 40001 (answer 500), then with 23514 (answer 200, `DB_23514` logged, `app` at 2). Failed with `reply(500)`: 1 failed.

Also added C81 route tests for Stripe connect (a trigger on the `payments` insert) and Resend (a trigger on the `messages` update). Both check 40001 → 500, then 23514 → 200 with the code logged, `app` at 2, and nothing written.

**m6: accepted, no change.** On a first connect, a `pending` row answers 200 and drops the post during the under-a-second gap between the provider's webhook existing and the "connected" update.

**m7.**
- Webhooks in, comment and test: an endpoint whose secret is gone answers the unknown-address 404 but is found, so its own card records `last_status = 404`. No sender can see that.
- `hooks.test.ts` asserts the 404 on the card.

**m8.** In `connectCalendly`, the `named` update now ends with `.select("id")`. When no row comes back (a Disconnect in another tab since the lease was taken), it stops with the busy words before anything reaches Calendly or Vault.
- New test: a trigger plays that Disconnect right after the lease update. The connect answers busy, makes no `webhook_subscriptions` call and no webhook, and leaves no row and no Vault secret. Its `finally` deletes any secret an unfixed connect would leave.

### TDD evidence

- I wrote the route tests first. With this round's route and `connections.ts` changes stashed, 4 files had **8 failures**: the m8 connect, the status AccountSid test, the voice recording/`in`/probe tests (×3), and the inbound tests (×3).
- After the changes, all passed.
- For the four mutants, see m5 above.

### Gate (lane-2 stack)

| Check | Result |
|---|---|
| Typecheck | clean |
| Lint | 0 errors, 2 warnings (the same untracked `.superpowers/.../mock-src/*.mjs` files; not ours) |
| Unit | 5324/5324, 229 files |
| `npm run test:db` | **First run: FAIL, 4 tests.** `schema.test.sql` #29 (the grant matrix still listed `connections` as table-wide read; fixed) and `send_gate.test.sql` #115, #118, #120. Those three count every `conn_%` Vault secret and found 1 orphan, `conn_calendly_3285`. My red-check run of the new m8 test against the unfixed connect created it: that is exactly the m8 bug. I deleted that local test secret, and the m8 test now cleans up in `finally`. **Re-run: PASS, 124 files, 6073 tests.** |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 676/676, 71 files |
| e2e: connections, payments, calls, twilio, resend, client-trash | 36/36, no re-run. The server log shows React's existing `WorkflowList` key warning (C67). |
| `npm run demo:reset` | done |

### Still open

- **m3** (above): needs Renan's decision.
- **Accepted residuals:**
  - Keys missing from Vault while the row still names them are found only after the cheap checks.
  - A replayed, correctly signed Authorize.net body clears the "app" streak; it needs the 192-bit address and a captured body.
- **Not verified:**
  - the Calendly retry click-through (C80);
  - the Stripe "Edit destination" behaviour, now covered by the doc's "one delivery shows 200" check;
  - the hook_key null count on staging, now the step 0 gate.

## Fix round 2 (Ruling EN240: review m3)

**Status:** DONE. **Commit:** `eee65a8a` fix(security): Task 92-1 fix round 2 (EN240): lasting Health alert for webhook failures a retry repeats. Not pushed.
**Migration:** `20261016023446_webhook_failure_alerts.sql`, made with `npx supabase migration new` and applied with `migration up --local`. It adds new functions and one trigger only. `health_check`, `send_gate` and `call_record` are not re-created, and no other existing function is either. I also checked that the file applies on its own: in one transaction I dropped its objects, re-ran the file, then rolled back. `gen:types` adds the two new RPCs.

### Design: no new table

I reused the path that Agency HQ's System health already reads:
- `public.health_problems` gives the plain words and the "What to do";
- `public.app_errors` gives how often (the Errors table);
- the team alert goes through `notification_add` to each owner of the agency's alert client, exactly as `health_check` sends it.

**Why a trigger.** `health_check` closes every open problem it did not find in its run, so a row it does not produce would be closed within 15 minutes. Changing that would mean re-creating `health_check`, which EN240 forbids. Instead, a `BEFORE UPDATE` trigger on `health_problems` (`private.health_problems_keep_manual`) skips any update that would close a `payment_unrecorded:` or `webhook_repeat:` row, unless that update comes from `public.health_problem_done`. That function sets a transaction-local flag. `health_check` itself is untouched.

**`public.webhook_failure_record(provider, client, event, code)`** (service role only):
- **Inputs:**
  - provider: `stripe`, `authorize_net`, `twilio`, `resend`, `calendly` or `hooks_in`;
  - code: `^[A-Za-z0-9_.-]{1,64}$`;
  - event id: `^[A-Za-z0-9_.:-]{1,255}$` or null.
  - Anything else gets 22023. No payload, card or bank data is accepted or kept.
- **Errors:** every failure counts in `app_errors` as `kind webhook`, `name WebhookNotRecorded`, with route `/api/hooks/<provider>`. There is one row per provider, code and clock hour [A].
- **Money (Stripe, Authorize.net):**
  - One Health problem opens at once for each notification. The key is `payment_unrecorded:<provider>.<md5(event|client)>`.
  - Words: "A payment notification from Stripe for <client> could not be recorded (code 23514)." With no client (the Stripe platform route), "for Trifecta's own account".
  - What to do: "Open <client>, Payments, and check the payment by hand against Stripe (notification evt_…): record it if it is missing. Then press Mark done here." The platform version points to Stripe → Developers → Events.
  - Alerts: the owners are alerted once when it opens. The same failure again only refreshes `seen_at`: no second row and no second alert.
- **Any other provider:** a problem `webhook_repeat:<provider>.<code>` opens only when the same code passes 3 within the clock hour [A]. Its words keep the count, for example "Incoming webhooks could not be saved 4 times within an hour, the same way each time (code 23514)."

**`public.health_problem_done(id)`** (authenticated):
- An owner or admin with MFA (`agency_ids_with_role(['owner','admin'])`); anyone else gets CR007.
- It closes only the two manual kinds and returns false for a problem the health check owns.
- It is audited as `health.problem_done`.

**App side:**
- `src/lib/monitoring/webhooks.ts`: `failedInside(code, reply, at)` now takes `{ provider, clientId?, event? }`. For a code a retry would repeat, it records the failure after the answer (`noteFailure`, written the same way as `noteWebhook`). An event id of another shape is passed as null.
- `src/lib/monitoring/record.ts`: `recordWebhookFailure` never throws.
- Every hook route passes its provider, its client and, for money, the provider's event id:
  - Authorize.net: the `notificationId`;
  - Stripe: the `evt_` id; the connect route now tracks the client it is writing for;
  - webhooks in: through `failedBy`.

**Agency HQ (`src/components/hq-health.tsx`, now a client component):**
- Each manual problem has a **Mark done** button, whose name is "Mark done: <words>". It calls the `markHealthProblemDone` action in `src/lib/actions/alerts.ts`.
- A status line outside the details says "Marked done: …", and focus moves to the summary, so both survive the refresh that removes the problem.
- `loadHealth` now reads `key`.
- `docs/go-live.md` 11 (h) describes the two kinds and Mark done.

**Who can mark done:** only owners can see Health today (the existing `health_problems_select` policy), so in practice an owner presses Mark done. The function accepts admins too, as EN240 says. Showing Health to admins is a separate decision; I did not change that policy.

### Tests

**pgTAP: `supabase/tests/webhook_failure_alerts.test.sql`** (25 tests). Before the migration: 25/25 failed, with "function … does not exist". After: PASS. It covers:
- one problem per money notification, with its words and what to do;
- one owner alert;
- the same failure again: no duplicate problem and no second alert;
- the Errors count;
- Authorize.net problems, and platform problems with no client;
- `health_check`, or any other update, leaves the problems open;
- non-money: nothing at 3, one problem at 4 and 5, with the words keeping the count;
- refusals: unknown provider, malformed event id, and members (42501);
- Mark done: staff and an owner without MFA get CR007; an owner and an admin each close one; a health-check problem is not closed by hand;
- the audit.

**Integration** (the tests EN240 asks for):
- **Stripe connect:**
  - A 23514 answers 200 and writes exactly one alert row, `payment_unrecorded:stripe.<md5>`, with the exact words and what to do. The row holds no session id or payment id.
  - `loadHealth()` as an owner shows it.
  - The same failure again (a resend) still leaves exactly that one row.
  - `health_check` leaves it open.
  - `markHealthProblemDone` as the owner returns `done: true` and the row goes; calling it again returns `done: false`.
  - The 40001 (contention) delivery opens nothing.
- **Stripe platform:** one problem, for Trifecta's own account.
- **Authorize.net:** one problem naming the client and its `notificationId`.
- **Webhooks in, through the real route:** after three 23514 failures nothing opens; at four, "Incoming webhooks could not be saved 4 times within an hour…".
- Every C81 test now removes its rows (`clearWebhookFailures()` in `tests/integration/db.ts`), so none stays open on System health. `tests/e2e/hq.spec.ts` counts the open problems.
- Red check: with `src/lib/monitoring/webhooks.ts` set back to the committed version, the Stripe connect test failed.

**Unit:** `tests/unit/monitoring/webhooks.test.ts`, new test "only a failure that a retry repeats is recorded for Health, and an event id of another shape is left out".

**e2e:** `tests/e2e/hq.spec.ts`, new test "owner: a payment problem stays until Mark done". It checks the "What to do", the button's name, the status line, that the row goes, and that focus lands on the summary.

### Gate (lane-2 stack)

| Check | Result |
|---|---|
| Typecheck | clean |
| Lint | 0 errors, 2 warnings (the same untracked `.superpowers/.../mock-src/*.mjs` files; not ours) |
| Unit | **First run: 1 failed.** `describe.test.ts` "every code the engine's source can write has words" read `HH24` in the migration's `to_char` format as a failure code. The hour bucket is now `extract(epoch from date_trunc('hour', now()))`. **Re-run: 5326/5326** (229 files). |
| `npm run test:db` | **First run: 1 failed:** `rls.test.sql` #75, "no function in public is executable by anon". The cause was a leftover `public.test_connect_fail_5315()` and its trigger, from my red-check run. With the recording switched off, that test polled for a problem that never came: 50 tries, each a CLI query, ran past the test timeout, and its `finally` never dropped them. I dropped both (local test objects). **Re-run: PASS, 125 files, 6098 tests.** |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 675/676 on the full run. The failure was `partner-referrals.test.ts` "the form: stored, the partner is told…": the random confirm token in the email, `…esMsLD…`, matched the test's `/sms/i` check. That is a random-token flake in Task 94b's test, not this change. Re-run of that file: 5/5. |
| e2e: connections, payments, calls, twilio, resend, client-trash, hq | 46/46, no re-run. |
| `npm run demo:reset` | done |
| Leftovers | none: 0 open problems, 0 `WebhookNotRecorded` rows, 0 orphan `conn_` secrets, 0 `public.test_*` functions |

### Concerns

- **New flake for 92-12:** `tests/integration/partner-referrals.test.ts:165` matches `/\btext|sms|rate|approv|AI\b/i` against an email that carries a random token. About 1 in 50 runs fails; it should match only the words outside the link. Same class as C95.
- **Admins and Health:** they can mark these problems done in the database but cannot see Health (owners only, Task 89). The policy is unchanged; widening it is Renan's call.
- **Clock-hour buckets:** "more than 3 within an hour" counts per clock hour [A], so 3 failures at :59 and 3 at :01 open nothing.
- **Many failing payments:** each money failure is its own problem and its own owner alert, so a systemic bug that fails every payment gives one problem per payment. That is deliberate: each needs a check by hand.

## Fix round 3 (re-review 1: R1-I1, R1-m1, R1-m2, R1-m3, R1-m4)

**Status:** DONE. **Commit:** `0ba813a6` fix(security): Task 92-1 fix round 3 (re-review R1-I1, R1-m1..m4). Not pushed.
**Migration:** `20261016033709_webhook_alert_kinds.sql`, made with `npx supabase migration new` and applied with `migration up --local`. It does two things:
- It re-creates `public.webhook_failure_record` from its newest body (`20261016023446`) with a fifth argument, `p_kind`. The four-argument function is dropped first, so there is no overload, and the grants are restated.
- It adds a new `public.connection_secret_drop`.

No other function is re-created. `gen:types` updated the two RPCs.

### What changed, finding by finding

**R1-I1 (Twilio voice timing).** `src/app/api/hooks/twilio/voice/[step]/route.ts`:
- The first lookup now reads the client's Twilio account with the number or call, as `clients(name, deleted_at, messaging_settings(twilio_account_sid))` embedded in the `phone_numbers` and `calls` selects.
- Every request that does not reach a live client of that account gets `plain(step)` straight after that one request:
  - an unknown number or call;
  - a number with calls switched off (`in`);
  - a client in Deleted;
  - a client with no Twilio account;
  - another account's AccountSid.
- The connection's `vault_secret_name` is read only after the AccountSid matches, which needs the client's AccountSid.
- Test, "a live number with another AccountSid makes the same one database request as an unknown number": it counts PostgREST requests (`/rest/v1/`) through a `vi.spyOn(globalThis, "fetch")` seam. supabase-js calls the global fetch for each request.
  - It covers steps `in`, `status`, `after` and `recording`.
  - Result: exactly 1 request for both paths. The old route made 2 against 1.

**R1-m1 (Twilio status).** The `messages` lookup embeds `clients(deleted_at, messaging_settings(twilio_account_sid))`.
- These are all answered `ok()` straight after it: an unknown message, Deleted, no AccountSid, no account, a mismatch.
- The token's name is read only after a match.
- Test: "a callback with another AccountSid makes the same one database request as one for an unknown message", 1 against 1.

**R1-m2 (Calendly Connect/Disconnect race).** `src/lib/actions/connections.ts`:
- **One lease for both.** The lease is now one helper, `calendlyLease`. It takes the lease in one conditional UPDATE and returns `"busy"` or `"none"` otherwise. Connect and Disconnect both use it.
- **Disconnect.** For Calendly, Disconnect takes the lease before `tellProvider` and `connection_disconnect`, and is refused with "Calendly is being connected or checked right now. Try again in a minute." while a connect or the daily check holds it. If it did not delete the row, its `finally` releases its own lease.
- **Connect after the Calendly call.** The `connected` update now has `.select("id")`. When no row comes back (the row went while Calendly answered: a Disconnect that found the lease run out), the connect:
  - drops the token it just stored, through `connection_secret_drop`;
  - removes the webhook it just made at Calendly (best effort);
  - answers "Calendly was disconnected while it was being connected. Press Connect again."
- **`public.connection_secret_drop(client, name)`** (service role only):
  - the same name check as `connection_secret_store` (`private.connection_secret_name_check`) and the same per-name advisory lock;
  - it deletes the secret only when no connection names it.
  - New pgTAP `supabase/tests/connection_secret_drop.test.sql` (6 tests): drops an orphan; keeps a named one; another client's name gets 22023; members get 42501.
- **Tests:**
  - "Disconnect is refused while a connect holds the lease, and goes through once it is free".
  - "a connect whose row was disconnected while Calendly answered leaves no token and says to connect again". A trigger after the `hook_key` update deletes the row, as the reviewer asked. The test checks no row, no Vault secret, no webhook at the mock, and that the next connect works.
  - The round-1 m8 test, with a trigger on the lease update, still passes. `calendlyLease` returns its row and the `named` guard answers busy.

**R1-m3 (tests).** `tests/integration/db.ts`:
- `webhookFailures` and `webhookFailureProblems` now poll against a 5-second deadline (`POLL_MS`) instead of 50 tries.
- New `trackTestTrigger(fn, table)` and `dropTestTriggers()`. Each of the 11 test triggers registers itself before it is made, and each of the 9 files that make one calls `dropTestTriggers()` in its `afterEach`. That `afterEach` runs even when a test times out before its own `finally`.
- The voice request-count test waits 500 ms after the call it sets up, so that call's health write (made after its answer) is not counted.

**R1-m4 (words).**
- `webhook_failure_record(..., p_kind)`, where `p_kind` is one of `payment`, `subscription`, `dispute`, `deauthorize`, `other`, or null for providers that are not money. Anything else gets 22023.
- The words by kind:
  - "A payment notification from Stripe for X…", with "check the payment by hand…, record it if it is missing";
  - "A subscription update from Stripe for X…", with "check the subscription by hand…, change it in the app if it differs";
  - "A dispute notice from Stripe for X…", with "open the dispute in X's own Stripe account… and answer it there before its deadline";
  - "A Stripe disconnect notice for X…", with "Open X, Settings, Connections: if the Stripe card still says Connected…";
  - "A notification from Stripe for X…" (any other kind), with "check what Stripe's notification … names, by hand".
- Trifecta's own account (platform, no client) keeps its Stripe Events "what to do", with the words of its kind.
- **Who sets the kind:**
  - Authorize.net always passes `payment`: it acts only on `net.authorize.payment.*`.
  - Both Stripe routes pass `stripeNoticeKind(event.type)`, a new function in `src/lib/monitoring/webhooks.ts`:
    - checkout sessions, payment intents, `invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed` and refunds are payments;
    - `customer.subscription.*` is a subscription;
    - `charge.dispute.*` is a dispute;
    - `account.application.deauthorized` is deauthorize;
    - anything else is other.
- `docs/go-live.md` 11 (h) is worded to match.
- **Tests:**
  - pgTAP `webhook_failure_alerts.test.sql` now has 35 tests: 10 new for the kinds and the refused kind, and the existing calls pass a kind.
  - Unit test: "a Stripe event is a payment, subscription, dispute or disconnect notice, or another notification".
  - Integration test: "a deauthorization that fails the same way every time leaves a Stripe disconnect notice problem" (a trigger on the connections update to `STRIPE_DEAUTHORIZED`).
  - The Stripe platform test now expects "A subscription update from Stripe for Trifecta's own account…".

### TDD evidence

- **pgTAP, before the migration:** `webhook_failure_alerts` failed 5 of 5 run (the 5-argument function did not exist), and `connection_secret_drop` stopped after 1. After the migration: PASS.
- **Integration:** with the voice route, the status route and `connections.ts` set back to `HEAD`, 4 failed:
  - the voice request count, `[in, 2, 1]` against `[in, 1, 1]`;
  - the status request count;
  - Disconnect refused while the lease is held;
  - the mid-connect race.
  - With the changes: all passed.
- **Unit:** the kind mapping failed once against a too-loose pattern (`invoice.paidx.y` matched as a payment). The pattern is now anchored.

### Gate (lane-2 stack)

| Check | Result |
|---|---|
| Typecheck | clean |
| Lint | 0 errors, 2 warnings (the same untracked `.superpowers/.../mock-src/*.mjs` files; not ours) |
| Unit | 5328/5328, 229 files |
| `npm run test:db` | PASS: 126 files, 6114 tests |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 681/681, 71 files |
| e2e: connections, payments, calls, twilio, resend, client-trash, hq | 46/46, no re-run |
| `npm run demo:reset` | done |
| Leftovers | 0 `public.test_*` functions, 0 open health problems, 0 orphan `conn_` secrets |

### Concerns

- **Calendly Disconnect waits behind the daily check.** It now shares the lease with the daily check, so pressing Disconnect while that check runs (a few seconds once a day) is refused with "Try again in a minute."
- **Request count is not equal timing.** The tests make the two paths' PostgREST request counts equal (1 and 1). Query plans still differ slightly: an index hit against a miss, and the embedded join only when a row exists. That difference is far below one network round trip; I did not measure it.
- **Carried from the re-review's observation:** scope `health_problems` and Mark done by agency if a second real agency is ever created.

## Fix round 4 (re-review 2: R2-m1)

**Status:** DONE. **Commit:** `a508cf63` fix(security): Task 92-1 fix round 4 (re-review 2 R2-m1): connection_secret_drop takes only a Calendly token name. Not pushed.

**The problem.** `public.connection_secret_drop` (from `20261016033709_webhook_alert_kinds.sql`) accepted any name that `private.connection_secret_name_check` accepts. That includes `conn_hook_<id>`, the secret of a "Webhooks in" endpoint. No connection row ever names that secret, so the function's "only when no connection names it" guard did not protect it: a live endpoint's secret could be deleted.

**The fix.** New migration `20261016043443_connection_secret_drop_calendly_only.sql`, made with `npx supabase migration new`.
- It re-creates the function from its newest body. The only change is a new check after `connection_secret_name_check`: the name must be exactly `'conn_calendly_' || p_client_id`, otherwise 22023 ("not a connection secret this function drops").
- The grants are restated as they were: revoked from public, anon and authenticated; granted to service_role.
- No other function is touched. `gen:types` gave no change: the signature is the same.

**Test.** `supabase/tests/connection_secret_drop.test.sql` now has 9 tests (3 new):
- a "Webhooks in" endpoint of the same client has its secret stored as `conn_hook_<id>`;
- `connection_secret_drop` with that name gets 22023;
- the secret still reads back ("survives");
- another provider's name (`conn_twilio_<client>`) also gets 22023.

**Failed against the old body: yes.** Before the migration, 3 of the 9 failed:
- #6 "a webhook endpoint's secret is refused": no exception was raised.
- #7 "... and survives": have NULL, the secret was deleted.
- #8 "so is another provider's secret": no exception.

After the migration: PASS.

**Gate (lane-2 stack, each once):**
- typecheck: clean;
- lint: 0 errors, 2 warnings (the same untracked `.superpowers/.../mock-src/*.mjs` files);
- unit: 5328/5328 (229 files);
- `npm run test:db`: PASS, 126 files, 6117 tests.

The app code did not change: the Calendly connect only ever passes `conn_calendly_<client>`.

# Task 89 report: release safety (lane 2; EN178, R1a)

**Status: DONE_WITH_CONCERNS** (all five parts built and green; the whole e2e run had 4 failures that are not Task 89's, below).

Checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2`. Not pushed. Staged by path only.

## Step 0: lane 2 brought up to date

- `git rebase feat/automation-engine` (head 17eb59b). Task 86's lane-2 commits dropped out as already applied (538d8da, 182d4f1). Task 31's
  commits replayed with conflicts in `errors.ts`, `executors.ts`, `connections.ts` (action), the Connections page, `errors.test.ts`,
  `gallery.test.ts`, `registry.test.ts`; each resolved keeping both sides (Stripe's codes, actions, triggers and imports and Task 31's GBP
  ones; `startStripeConnect` and the GBP location actions both kept).
- **Task 31's new commit ids: 9f8002f** (was 5a1cd1a, "reviews polled every 30 minutes…") and **bef236d** (was 97b43b8, fix round 1).
- EN183 M2 re-stamp, `git mv`, content unchanged: `20261014020005_reviews.sql` → `20261014031600_reviews.sql`,
  `20261014024745_reviews_fixes.sql` → `20261014031601_reviews_fixes.sql` (after the branch's newest, 20261014020655_invoice_sweep). No
  function overlap with the main lane's 013557/020653/020655 migrations (checked). The fixes migration's header comment still names the old
  file name of its parent (left as is: content unchanged per the brief).
- `npm install` was needed (the branch added `stripe` 23.0.0; lane 2's node_modules lacked it; lockfile unchanged).
- After `db reset`, `seed:packs`, `demo:seed`: gen:types no diff (line endings only), typecheck and lint clean, test:db 4632/89 files,
  unit 4689/186 files, integration 438/45 files, all passing. **330c040** chore(lane2): rebase onto the engine branch; Task 31 migrations
  re-stamped (EN183 M2). `demo:reset` after.

## Commits (Task 89)

| Commit | What |
| --- | --- |
| d903979 | feat(release): test-only base-URL overrides refused in production (part 2) |
| 9225997 | feat(release): error capture, webhook outcomes, 15-minute health check, HQ Health and Errors (parts 3-4), migration `20261014033352_release_safety` |
| 3d55346 | docs(release): go-live section 11 and `.env.example` (part 1) |
| deca26c | fix(release): error caps per source (security S1), migration `20261014035944_release_safety_fixes` |
| a96d85f | fix(release): a Stripe 400 counts as a refused webhook (security S2), migration `20261014041833_release_safety_stripe_refusal` |
| 214e1e2 | docs(release): each provider's refusal answer in 11 (d) |

## What was built, file by file

**Part 1, go-live checklist.** `docs/go-live.md` new section 11 "Every release" (a) every environment variable the code reads, what it
is, where to get it, which are test-only (never in production), PowerShell to make a random secret; (b) all 15 pg_cron jobs with schedule,
meaning, and the query that checks each one's last run; (c) `seed:packs` after every push, with its check; (d) Stripe (platform webhook,
Connect, restricted key permissions, failed-payment emails off), Twilio, Resend (per-client accounts, set by the app), Google (APIs, consent
screen, redirect, test-user limits), naming the task reports; (e) rollback: `supabase db dump` (roles, schema, data) from the Staging
folder into `Desktop\AI CRM Platform Backups\staging-db\<stamp>` before each push, the psql restore, and Vercel's Instant Rollback / Promote;
(f) how to flip a module in `src/lib/proposals/modules.ts`; (g) the lane-2 re-stamp rule (EN170, EN183, and against staging after the first
release); (h) Health and Errors, the alert client. Section 6 points to 11 (a). `.env.example` now lists every variable (LINK_TOKEN_SECRET,
Google, Stripe and the six test-only overrides added). `tests/unit/docs/env-checklist.test.ts` fails when the code reads a variable that is
missing from 11 (a) or from `.env.example`.

**Part 2, overrides refused in production.** `src/lib/connectors/test-override.ts`: `testBase(name)` (used by Google OAuth/Gmail/Calendar/
GBP via `googleUrl`, Twilio `twilioUrl`, A2P site read, Resend `resendUrl`, Stripe `stripeClient`, GHL client). In production (NODE_ENV or
VERCEL_ENV) a value that is not exactly the vendor's own origin logs one plain line naming the variable (never its value) and throws
`ProviderError("TEST_OVERRIDE_IN_PRODUCTION")`, added to PERMANENT_CODES and REASON_TEXT. `overrideProblems()` is logged at server start
(`src/instrumentation.ts` register).

**Part 3, error monitoring (dependency-free; no hosted service needed: client errors are captured).** `src/instrumentation.ts`
`onRequestError` (Node.js runtime) → `src/lib/monitoring/record.ts` → `public.app_error_record`. `src/instrumentation-client.ts` (window
`error` and `unhandledrejection`) and both `error.tsx` boundaries (errors without a digest) → `src/lib/monitoring/browser.ts` (5 reports a
page load) → `POST /api/errors` (`src/app/api/errors/route.ts`: same origin, 8 KB, 204 whatever it keeps; excluded from the proxy so public
link pages report too). `src/lib/monitoring/scrub.ts` keeps a route pattern, class name, plain code, digest and stack frames with origins,
queries, numbers, tokens and email addresses removed; never the message, request, headers or body. The database scrubs again
(`private.redact_text`, email pattern). One row per fingerprint with a count; at most 60 new rows a minute and 1,000 in all per source; daily
`app-errors-trim` (30 days; newest 500 per source). Owners read it (RLS: `agency_ids_with_role(['owner'])`, aal2).

**Part 4, health alert.** `private.health_check()` on job `health-check` every 15 minutes: a pg_cron job whose last run failed; a job not
run within twice its schedule (`private.cron_interval` reads the schedules this app uses; a job with no history counts as late only once the
check has watched that long); a provider's webhooks failing 5 times in a row (`private.webhook_health`, written by `public.webhook_outcome`
from `src/lib/monitoring/webhooks.ts` `watched()`, wrapped around the Stripe ×2, Twilio ×3 and Resend routes; 5xx, a thrown error, 401/403,
and Stripe's 400 count); the engine behind (a run the claim would take, due over 10 minutes ago; checked only once Vault holds
`engine_url`). One open `public.health_problems` row per key; when one opens, one Task 82 alert (`notification_add`, engine key
`health:<id>`) for each owner of each agency with an alert client; resolved when the check stops finding it. HQ (`src/app/(app)/hq/page.tsx`,
`src/components/hq-health.tsx`, `src/lib/hq/health.ts`) shows owners "Health" (each problem in words with "What to do") under the numbers and
"Errors" (last seen UTC, page, server/browser, kind and code, times) at the bottom; staff and admins see neither.

**Part 5, security review.** `task-89-security.md`: no Critical; S1 and S2 (Important, Task 89's own) fixed; the override carry closed;
nine Minors listed with owners (headers, CSP, a GET that logs a vault open, health spoofing, rate limits, `shadcn` in dependencies, platform
rows visible to every agency's owners, local alerts, dump handling).

## Tests

TDD evidence (seen failing first): `test-override.test.ts` (module missing, then the permanent-code test); `scrub.test.ts` (module
missing); pgTAP S1 (tests 23-25, 27 failed before `release_safety_fixes`) and S2 (test 33 failed before `release_safety_stripe_refusal`).
The first pgTAP and integration files were written right after the first migration, not before it; their first failures were test-side
(fixture runid privilege, digits in flood routes, alert repeats).

Final gate (after `db reset` + `seed:packs` + `demo:seed`):
- test:db: **4687 tests, 90 files, PASS** (release_safety.test.sql 55; rls and schema guards updated for the two new tables).
- unit: **4718 passed, 189 files**.
- integration: **441 passed, 1 failed of 442, 46 files** in the full run; the failure (`connectors-ghl-sms` "the poll reads every page…",
  37 s) passed alone 19/19, a load timeout; `release-safety.test.ts` 4/4 (also after S2).
- typecheck, lint clean; build OK (`/api/errors` listed; no Edge warnings after limiting instrumentation to Node.js).
- gen:types: no diff.
- e2e: `hq.spec.ts` **9/9** (new: owner sees Health with what to do and a browser error in Errors with no email; staff see neither).
  Whole suite once: **285 passed, 4 failed, 21 did not run (310)**. The failures are not Task 89's: `connections.spec:239` expects 6 cards
  and sees 7 (Task 26's Stripe card), `workflows.spec:1235` expects two gallery headings and sees "Job / estimate business" too (Task 26's
  templates), `funding-money.spec:92` a status-locator collision (Task 86's owner form, named in Task 26's report); the main lane's working
  tree holds edits to exactly these three specs. `proposals.spec:415` failed in the run and passed alone 16/16. The 21 not run follow the
  failures in their serial blocks.
- `npm run demo:reset` done.

Untested: Vercel production behaviour of `after()` in the wrapped routes and of `instrumentation-client` on a real deployment; the `db dump`
and restore commands (documented from Supabase's CLI guide, not run against staging); a real cron failure on a hosted project.

## Concerns

1. The three main-lane e2e failures above need the main lane's pending spec edits (Task 26), then a whole run on the merged branch.
2. Stripe route files got a two-line wrapper (`watched`) while Task 26 is on the main lane: a cherry-pick may conflict there (the `POST`
   export line only).
3. Health alerts go only to agencies with an alert client; without one, problems show on HQ only (documented in 11 (h)).
4. Locally the real `health-check` job runs every 15 minutes; forged-signature integration tests can open a "Twilio webhooks failing"
   problem on a lane's stack (shows on that stack's HQ; resolves with the next good delivery).
5. `describe.test.ts`'s code scan failed after d903979 alone (new code and variable names); fixed in 9225997. Bisecting onto d903979 shows it.

## Release notes for Renan

- Vercel: check Production has none of `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`,
  `A2P_SITE_BASE_URL`; add `LINK_TOKEN_SECRET` if missing (go-live 11 (a)).
- Database push applies `20261014033352_release_safety`, `20261014035944_release_safety_fixes`, `20261014041833_release_safety_stripe_refusal`
  (plus Task 31's re-stamped `20261014031600`/`031601`); check jobs `health-check` (`*/15 * * * *`) and `app-errors-trim` (`13 4 * * *`).
- Before each push, the pg_dump copy of 11 (e). Choose the agency's alert client on its Connections page to get health alerts.
- Optional (plan permitting): Vercel Firewall rule on `/api/errors`.
- Account step: none required; no hosted error service was needed.

## Fix round 1 (review I1, I2, M3–M8)

**Status: DONE.** One commit, **36daa6a**, on feat/lane2. It adds migration `20261014050613_release_safety_review_fixes` (made with `migration new`; no committed migration was edited). Not pushed. M1 and M2 are left to the controller (EN185).

- **I1. Every owner now gets the alert.** The alert's key is now `'health:' || id || ':' || user_id`. pgTAP has a second owner (M3) in the alert client's agency and checks that both owners get each alert, still deduped. The integration test checks the same with a second owner.
- **I2. Webhook refusals can no longer be raised from outside.**
  - **Routes now report refusals themselves.** The new `noteWebhook(provider, account, refused)` in `src/lib/monitoring/webhooks.ts` is called only where the route knows the account and a real check against its own secret failed:
    - **Stripe:** a present `stripe-signature` that fails `constructEvent`. The account is `platform` or `connect`.
    - **Twilio status and voice:** the client's own AccountSid matched, then a present signature failed against the client's Auth Token. The account is the client id.
    - **Twilio inbound:** `receiveTwilioText` now returns `"forged"` for a signed mismatch.
    - **Resend:** `receiveResendEvent` gets an `onCheck` callback. It counts only `BAD_SIGNATURE`; stale and unsigned deliveries don't count.
  - **What never counts:** anonymous junk, unsigned posts, another account's AccountSid, and 503 "not set up yet". An accepted delivery clears its own account's streak and the provider's `app` streak, never another client's.
  - **App failures:** `watched()` now counts only a 500 or a thrown error, under the provider's `app` account.
  - **Database changes:**
    - `private.webhook_health` now has one row per provider and account.
    - `webhook_outcome(provider, status)` was dropped and replaced by `webhook_outcome(provider, account, refused)`.
    - `health_check` was re-created from its newest body. Its words name the account (the client name for Twilio and Resend).
  - **Per-provider "what to do":**
    - **Stripe:** points at `STRIPE_WEBHOOK_SECRET` / `STRIPE_CONNECT_WEBHOOK_SECRET` in Vercel, and says that if Stripe shows its deliveries succeeded, these posts did not come from Stripe.
    - **Twilio:** connect again with the current Auth Token on the client's Twilio card.
    - **Resend:** connect again on the card; the app manages the secret.
    - **App failures:** read Errors.
  - **Cooldown:** a problem that cleared less than 6 hours ago [A] opens again on Agency HQ without a new alert.
  - **go-live 11 (d) and (h):** rewritten to match.
- **M3.** §11 (f) now says to update the pinned module entry in `tests/unit/proposals/modules.test.ts`.
- **M4.** §11 (e) now lists three checks after a restore: `migration list`, the (b) job check, and (c) `seed:packs`.
- **M5.** `VAULT_KEK_V2` has its own row: "Not read by the app yet; a key rotation will need it in production".
- **M6.** §11 (h) says anyone can fill the browser part of Errors, that server errors are counted separately, and that the Firewall rule is the guard.
- **M7.** The scrubber keeps only frame-shaped lines (`/^at\s.*:\d+:\d+\)?$/` or `fn@url:line:col`).
- **M8.** `hq-health.tsx` is formatted with prettier (print width 150).

**Tests seen failing first:**
- pgTAP: the new `webhook_outcome(text, text, boolean)` did not exist before the migration, so 26 of 55 tests did not run.
- Unit: three scrub tests failed on a message line that starts with "at" before the M7 filter.

**Tests added:**
- **pgTAP:** per-account streaks, another client's delivery leaves the streak alone, the app streak cleared by an accepted delivery, two owners, the cooldown (no alert within 6 hours, an alert after), and each provider's words and "what to do".
- **Integration:**
  - **Stripe, end to end:** 5 unsigned posts count 0; 5 bad signatures count 5 and raise one problem with Stripe's "what to do" and one alert per owner.
  - **`watched()`:** a 503 is not counted; a 500 or a thrown error is; an accepted delivery clears it.
  - **Twilio status, inbound and voice:** only signed refusals count; another AccountSid and unsigned posts do not; a real delivery clears the streak.
  - **Resend:** a wrong secret counts; stale and unsigned deliveries do not.
  - **Stripe platform:** the wrong secret and the changed body count.

**Gate (after `db reset` + `seed:packs` + `demo:seed`):**

| Check | Result |
| --- | --- |
| test:db | 4696 tests, 90 files, PASS (release_safety 64) |
| unit | 4718 passed, 189 files |
| integration | 443 passed, 46 files (no failures) |
| typecheck, lint | clean |
| build | OK |
| gen:types | the new `webhook_outcome` arguments, committed; no further diff |
| e2e `hq.spec` | 9/9 |
| e2e twilio, resend, calls, payments (they use the changed webhook routes) | 15/15 |

`npm run demo:reset` is done.

**Concerns:**
- **Twilio forgery remains possible.** A Twilio refusal can still be forged by someone who knows a client's AccountSid and a message id, the Messaging Service SID or a number. Such a post counts toward that client's streak; one real delivery clears it, and the cooldown limits re-alerts to one every 6 hours.
- **Security file not updated.** `task-89-security.md` M4 still has the earlier wording; this round supersedes it.
- **M2 release-note stamps.** The release notes name stamps that the controller re-stamps at the cherry-pick (M2), and this round adds a fourth lane-2 migration (`20261014050613`).

## Fix round 2 (re-review I2-a, N1–N3)

**Status: DONE.** One commit, **d215182**, on feat/lane2. It adds migration `20261014052825_release_safety_review_fixes_2` (made with `migration new`; no committed migration was edited; `webhook_outcome` and `health_check` were re-created from their newest bodies with grants restated). Not pushed. There are now five lane-2 migrations to re-stamp at the cherry-pick (M2): 033352, 035944, 041833, 050613, 052825.

- **I2-a. Failures inside the app now raise the alert again.**
  - An account's accepted call happens before processing, so `webhook_outcome(..., false)` now clears only its own account (`w.account = p_account`).
  - `watched()` handles the provider's `app` streak: a 2xx answer clears it, a 500 or a thrown error adds 1, and any other answer (a refusal, a 503 "not set up yet") leaves it alone.
  - Real-route integration tests: five well-signed Stripe platform deliveries that fail while being processed (the invoice re-fetch hits a closed port) answer 500 and raise "Stripe webhooks failed inside the app 5 times in a row". Five well-signed Twilio status callbacks whose database step fails (a `vi.mock` switch around `applyTwilioStatus`) raise the Twilio one, and the next 2xx clears it.
- **N1. Stripe wording corrected.** `webhooks.ts` and go-live 11 (d) now say Twilio's and Resend's alert cannot be raised from outside. Stripe's can (any non-empty `stripe-signature` header counts), and its "what to do" says how to tell: Stripe's dashboard shows its own deliveries.
- **N2. Cooldown runs from the last alert.** A new column, `health_problems.alerted_at`, is set when a problem sends its alert. The 6-hour cooldown now runs from the key's last alert, not from when it last cleared. pgTAP covers both cases:
  - Flapping: the last alert went out 7 hours ago and the problem cleared a moment ago; it alerts again.
  - A real failure after a long forged Stripe episode (alert 9 hours ago, cleared a minute ago): it alerts.
- **N3. Orphan streaks removed.** `health_check` first deletes Twilio and Resend streak rows whose client is gone or whose connection was removed. pgTAP covers three cases: no client, another client's row with no connection, and a deleted Twilio connection. No problem stays open for them.
- **Security file.** M4 in `task-89-security.md` is rewritten to the final behaviour, including the Stripe residual (a forged Stripe episode can alert at most once every 6 hours; the Firewall rule limits it).

**Tests seen failing first:** pgTAP before the migration: test 34 (an account's accepted delivery left the `app` streak at 0, wanted 1) and the missing `alerted_at` column. The real-route integration tests were written with the fix and were not run against the old code.

**Gate (after `db reset` + `seed:packs` + `demo:seed`):**

| Check | Result |
| --- | --- |
| test:db | 4701 tests, 90 files, PASS (release_safety 69) |
| unit | 4718 passed |
| integration | 445 passed, 46 files |
| typecheck, lint | clean |
| build | OK |
| gen:types | `health_problems.alerted_at` committed; no further diff |
| e2e hq, twilio, resend, calls, payments | 24/24 |

`npm run demo:reset` is done.

**Concerns:**
- The cherry-pick conflict in `stripe/connect/route.ts` (M1) is unchanged.
- The Twilio real-route test mocks one module function inside `connectors-twilio.test.ts` behind a switch that is off for every other test.

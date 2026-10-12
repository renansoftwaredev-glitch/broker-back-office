# Task 20 review: Google connection, the poll seam (5a7c3b6..4b5c5e3)

**Spec Compliance:** ❌, for one reason only. A binding Global Constraint is missed in run.ts (I1): service-role code reaches the database only through `scopedDb`, apart from the claim functions. Everything else the task asked for is met: the brief's Interfaces, the verify file, carries 1–12, EN87 and EN88.
- The state is session-bound and single use. It lasts 10 minutes, only its SHA-256 is stored, staff get CR007, a member who cannot reach the client gets 42501, and aal2 is checked.
- The callback sits behind the proxy. It reads the state with the member's RLS client and uses `scopedDb` after that. `redirect_uri` comes from `appUrl`.
- The refresh token is kept only in Vault as `conn_google_<id>`. The access token lives in memory for one tick.
- `invalid_grant` becomes GOOGLE_AUTH_REVOKED, a missing refresh token becomes GOOGLE_NO_REFRESH_TOKEN, and a missing client id or secret fails closed.
- Polls are claimed by service-role definers with a 120 s lease, and a stale lock cannot save a cursor.
- The card names its uses, says who bills, and shows "Google stopped this connection. Connect again." when Google ends the connection.
- The two-click e2e exists.
- The brief's named tests (unit, integration, pgTAP) are all present by name.

⚠️ Could not verify:
- Google's quota pages ("All standard use of the Gmail API is available at no additional cost", and the same for Calendar). I have only the report's quotes and URLs; I did not fetch the pages.
- All suite counts and the e2e runs (connections.spec 9/9, the whole-suite 249/1/3, workflows.spec 35/35 run alone) come from the report. I did not re-run any suite.
- Whether the migration was made with `npx supabase migration new`. The stamp and name look right.
- The report's SQL and step.ts mutant runs. I read the tests that would catch each mutant instead (below).

## Named-risk checks run

1. **OAuth state (Review Focus 4).**
   - **`oauth_state_create`** (migration :33-58). `private.require_client_admin` runs first. Its body (20261009064258_client_assignments.sql:117-126) gives 42501 for a member who cannot reach the client and CR007 for staff. Then come aal2, the key checks, and the demo refusal (EN004). It stores `sha256(state)`, with `user_id = auth.uid()`, and `expires_at = now() + 10 minutes`. The state is 32 random bytes in base64url. The only thing that runs before the access check is the random-bytes initializer in `declare`, which is harmless.
   - **`oauth_state_consume`** (:64-82). It does `delete … where hash and user_id = auth.uid() returning`, so the state is single use, even with two calls at once. A foreign caller finds no row and leaves the state alone. An expired state, a caller without aal2 now, or a caller who is no longer owner or admin spends the state and gets nothing.
   - **Live grants** (read-only `pg_proc` select): both functions are definers with `search_path=""`, and execute is granted to postgres and authenticated only. pgTAP covers CR007, 42501, aal1, EN004, another user (an admin of the same agency and an owner of another agency), single use, expiry, the demoted admin, and that only the hash is stored.
2. **The `<client id>.<state>` prefix.**
   - In route.ts, `clientHint` is used only by `back()` on a refusal, before the state is consumed. Every step after `oauth_state_consume` uses `asked.client_id`, the client stored with the state, which was checked by `require_client_admin` at create and `is_client_admin` at consume.
   - The prefix is digits only (`parseStateParam` regex), and the redirect is a relative path on the app's own origin.
   - So a forged prefix can only choose which of the member's own pages says "expired or already used". It cannot finish another client's connection, and an owner of A cannot connect Google to B.
3. **Callback route.**
   - src/proxy.ts's matcher does not exclude `/api/oauth/`, and proxy-matcher.test pins this path as gated.
   - The proxy sends a missing session to `/login` and aal1 to `/mfa`, with **no `next` parameter**, so a Google `code` never ends up in an app address.
   - The route calls `getUser` itself too. ALLOWED has `src/app/api/oauth/**`, and the guard test asserts that connections.ts and oauth.ts never reach the service role.
   - Every refusal (state, denied, no code, exchange failure, no refresh token, scopes) returns before any store, with a 303 and `no-store`.
   - Logs carry `{ code, clientId }` only.
   - `providerFetch` (src/lib/connectors/http.ts) never puts a URL, body or header into an error. Errors are codes only.
4. **Tokens.**
   - The refresh token is written only through `connection_secret_store('conn_google_<id>')`. It is read back through `connection_secret_read` with the row's own `vault_secret_name`, which the table check ties to `conn_google_<client>`.
   - The access token is cached in a WeakMap per `ScopedDb` handle. runEngine makes one handle per run per tick, so a token never outlives the tick.
   - Missing values throw `GOOGLE_NOT_SET_UP` at call time, in both the action (no state, no redirect) and the library.
5. **Polls.**
   - Live proacl for `engine_claim_polls` and `engine_poll_done`: postgres and service_role only.
   - The claim requires a connected connection that is due, a lease that is free or has run out, and a non-demo agency. It uses `for update skip locked` and sets the lease to `now() + 120 s`.
   - `engine_poll_done` saves only when `poll_locked_until = p_lock and p_lock > now()`. The code must match `^[A-Z0-9_]{1,64}$`, and a failed poll keeps its cursor.
   - **Finding I1:** run.ts:139 calls `engine_poll_done` on `admin` directly.
6. **step.ts: the hold key changed from "gmail" to "google".** Every reader agrees after the change:
   - `engine_hold` writes `wait.provider` from `p_detail.provider` (newest body 20261010213747_engine_steps_lease.sql:144).
   - `engine_connection_restored` matches `wait ->> 'provider'` (20261010205103_engine_steps.sql:619-631, never re-created).
   - `providerFailed` marks `connections` invalid using the same name (step.ts:606).
   - The callback restores `'google'`.
   - `connectionProviders` (needs.ts:105-110) maps gmail to google, and it feeds `workflow_publish`'s needs, the Workflows list (load.ts:60-64) and HQ's connection problem (hq_problems_fixes.sql:218-223, `k.provider = any(v.needs)`).
   - Executors pass `spec.connector` (step.ts:574), which is "google" for Google actions.
   - Texts are unchanged: sms_provider maps to itself.
   - `messages.provider` still records the sender, "gmail".
   - Before the fix, no reader except the hold used "gmail". The fix is right and needed, and the integration test catches the old line.
7. **connection.connected audit trigger.**
   - It is a definer with `search_path=''`. Execute is revoked from public, anon, authenticated and service_role (live proacl: postgres only). The trigger fires `after insert or update of connected_by`.
   - It calls `private.audit` with the right argument order (20261009070917_audit_log.sql:74). The action matches the name pattern, and `after` holds `{"provider": …}` only, with no scopes, account or secret.
   - No double audit: the only triggers on `connections` are `delete_connection_secret`, `set_updated_at` and this one, with no `audit_settings`. No other code path writes `connected_by` (grep of migrations and src).
   - The foreign key's `on delete set null` fires the trigger with `connected_by` null, so no row is written.
   - The Audit log has no words for this action (M4).
8. **Mock (tests/integration/mocks/google.ts).**
   - It serves `GET /o/oauth2/v2/auth` and `POST /token` with Google's form bodies and error shapes. Anything else gets a 404.
   - It listens on port 0 and points `GOOGLE_BASE_URL` at itself, restoring the old value on close. oauth.ts reads `GOOGLE_BASE_URL`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` at call time.
   - The integration config defaults `GOOGLE_BASE_URL` to `127.0.0.1:9`, so nothing reaches Google.
   - The e2e reads `GOOGLE_MOCK_PORT` (default 4698) the way GHL does.
9. **Words on the card and page.**
   - The page is for agency members; nothing reaches a client's customer. No AI or tool names appear apart from the provider's own (Google, Gmail, Google Calendar).
   - "Google does not charge for this." is sourced to the Gmail and Calendar quota pages (report lines 44-48; comment at spec.ts:38-40). Charges for going over quota would land on Trifecta's Cloud project, not on the client, so the line is true for the client.
   - Every return notice is in words with no codes, and the unit test pins this.
   - See M1 for the present-tense "Sends…".

**Controller's items for my judgement:**
- **The `<client id>.<state>` prefix:** accept (check 2).
- **The audit trigger:** accept (check 7; label M4).
- **Demo clients:** accept. Demo clients are refused with EN004 in pgTAP and in the integration test, and are never polled, also with a hand-made due connection.
- **`?error=scopes`:** accept. This is Google's own "Step 6: verify which scopes were granted". `connections.scopes` stores only our scopes that Google granted.
- **The step.ts change:** accept (check 6).

## Strengths
- **The state design is tight.** It is bound by hash and `user_id` inside one `delete … returning`. A foreign attempt does not spend it. A demoted admin or a session without MFA spends it and gets nothing. The pgTAP file has 54 tests, and the mutants in the report line up with them.
- **Secret hygiene is tested where it matters.** The unit test serializes the whole error object and checks it holds no token, secret or Google text. Every integration test fails if a log line holds a refresh token, an access token, a `4/` code or the client secret.
- **The callback's order is correct.** It consumes the state, then reads Google's error, then exchanges the code, then checks the scopes. Nothing is stored before all four pass, every answer is a 303 with no-store, and the replayed-answer e2e proves no second exchange happens.
- **The step.ts hold-key fix is a genuine catch.** Without it, Task 21's revoked Gmail token would never show on the Google card, never flag HQ, and never wake on reconnect. Every reader now agrees (check 6).
- **The poll seam is lease-correct.** The claim, the mark-invalid update and the done call are each guarded by the lease. A failed poll keeps its cursor. A poll's auth failure marks the connection invalid, which stops polling until the owner reconnects. Polls never run inside the kick's 8 s.
- **EN87 and EN88 are each proven twice.** Unit and integration tests cover a missing refresh token and missing keys. A test also checks that the keys are read at call time.
- **The e2e proves the two-click bar against the mock.** It also checks the authorization request's parameters and that the code and state never stay in the app's address, and it runs axe.

## Issues

### Critical
None.

### Important

**I1. run.ts:139 calls `engine_poll_done` on the service-role client directly, not through `scopedDb`.**
- **What:** `poll()` already holds `db = scopedDb(admin, connection.client_id)` (run.ts:121). It still calls `admin.rpc("engine_poll_done", { p_client_id: connection.client_id, … })` and passes the client id by hand.
- **Why:** The Global Constraints (plan l.178, ruling 9 / ruling 53, EF13) allow direct service-role calls only for the cross-client claim functions, which include `engine_claim_polls` but not `engine_poll_done`, and for a route's lookup of its client. "Everything after the lookup goes through `scopedDb`."
  - run.ts's own header (l.5) still claims exactly that, so the comment is now false.
  - EN93's fix wave will add a guard test over run.ts's service-role calls, which this call would trip or force an exception into.
  - Today's behaviour is correct, because the function filters on the client, the id and the lock. The rule exists so that a later edit cannot drop the client id.
- **Fix:** Use `await db.rpc("engine_poll_done", { p_connection_id, p_lock, p_next_poll_at, p_cursor, p_error_code })`. `scopedDb.rpc` adds `p_client_id`, and `engine_poll_done` takes one, so it is a `ScopedFunction`. Keep the null casts the generated types need. The poll integration test covers the change unchanged.

### Minor

**M1. spec.ts:41 says the card already "Sends workflow emails…" before any Gmail sender exists (Task 21), and connecting Google turns the Workflows list "Ready".**
- With `email_provider = 'gmail'` and Google connected, load.ts:64 reports email as working. `liveProviders()` has no email sender yet, so sends fail with CONNECTION_MISSING and create a task.
- This is the planned build order, so it is no defect inside this task. But EN92 releases feat to staging after Task 20, so this card and this Ready state would ship.
- **Fix (release-scope, for the controller):** either leave `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` unset on staging until Task 21 ships (Connect then fails closed in words, EN88) and say so in go-live, or word the card in the future tense until Task 21.

**M2. route.ts:76-91 stores the secret before the row is written.**
- **What:** The refresh token is stored in Vault first, then the connection is upserted. If the upsert fails (a database error), `conn_google_<id>` stays in Vault with no connection row.
- **Why:** The m4 delete trigger removes a secret only when a row is deleted, so an orphan secret is never removed: not by Disconnect (Task 26) and not by a client delete. The owner also cannot see it or revoke it.
- **Fix:** Upsert the row first with `vault_secret_name` set, then store the secret and mark the row connected. A failure then leaves a row whose delete removes the secret. Alternatively, do the store and the upsert in one definer.

**M3. Refresh-token errors are not all mapped.**
- **What:** oauth.ts:75-79 maps only `invalid_grant`, `invalid_client` and `unauthorized_client`. Verify row 5a also names `admin_policy_enforced` (a Workspace admin restricted the scope) as a reason a refresh token stops working.
- **Why:** That case falls through to `GOOGLE_HTTP_400`. The step then fails permanently with a code that has no entry in REASON_TEXT, so the run log has no plain words for it.
- **Fix:** Map it to its own code with words ("Your Google Workspace admin blocked this app") and decide whether it is permanent or the auth class.

**M4. The new action `connection.connected` has no label.**
- **What:** The action is missing from `AUDIT_LABELS` (src/lib/audit/labels.ts:21) and from the labels test's CODES list ("every action code the database writes today", tests/unit/audit/labels.test.ts:8). `SETTINGS_ACTION` (labels.ts:87) leaves out `connection.`.
- **Why:** The Audit log shows the raw code, and the entry is missing under the Settings filter. `ghl.connection_saved` sits under that filter.
- **Fix:** Add a label such as "Connected an outside account" (or "Connected Google" by provider), add the code to the test, and add `connection` to `SETTINGS_ACTION`.

**M5. `engine_poll_done` clears another failure's code.**
- **What:** It sets `last_error_code = p_error_code` unconditionally (migration :133). A successful poll that finishes after a send has marked the connection invalid (GOOGLE_AUTH_REVOKED) clears that code.
- **Why:** The card then says "Needs reconnecting" instead of "Google stopped this connection. Connect again." This is a narrow race.
- **Fix:** In a new migration, keep the stored code while `status = 'invalid'`.

**M6. `PollContext` (polls.ts:9) gives a poll no deadline.**
- **What:** A poll starts only with more than 10 s of budget left, but nothing bounds it once it is running. A multi-page Calendar sync (Task 22) could run past the tick and the function's 60 s limit.
- **Why:** Nothing is corrupted: the lease runs out and the cursor is not saved. But the tick overruns.
- **Fix:** Pass `deadline` (the tick's) in `PollContext` so that a spec can hand it to `providerFetch({ deadline })`. Note it for Task 22.

**M7. Noise in the reported gate.**
- **What:** The whole e2e run had one failure, workflows.spec.ts:1189, a click before hydration that passed when the spec ran alone. The dev server printed "The destination stream errored while writing data" (pre-existing).
- **Why:** These are not caused by Task 20, but they are noise in the gate's output.
- **Fix:** The flake is already in EN93's fix wave. The dev-server line stays a parked item.

## Assessment

**Task quality:** Needs fixes

**Reasoning:** The security core is correct and well tested: the session-bound single-use state, the prefix that authorizes nothing, the token handling, the lease guards, and the hold-key fix. One binding rule is missed: run.ts sends a per-client function through the raw service-role client instead of `scopedDb` (I1). That is a one-line fix and should land before Task 20 is closed. The minors can ride with it or wait, but M1 needs a release decision under EN92.

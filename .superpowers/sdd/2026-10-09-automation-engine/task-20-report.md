# Task 20 report: Google connection (one OAuth app), the poll seam

Status: DONE_WITH_CONCERNS (everything in the brief and the carries is built and green; the concerns are hand-offs to Tasks 21, 22, 26,
31, 69 and three notes for Renan, plus Deviation 1, a 3-line step.ts fix outside the brief's file list that needs a nod)
Checkout /home/user/trifecta-crm, branch feat/automation-engine, BASE 5a7c3b6 (tree clean at start).
Commits (staged by path, cloud-context trailer, not pushed), on top of the controller's ledger-only bb8b56a..4bc5198:
- 3644915 feat(google): one OAuth app, session-bound single-use state, refresh token in Vault, poll seam
- 1076210 test(google): connect Google in two clicks end to end against a Google mock
- 4b5c5e3 style(engine): wrap runEngine's header comment after the poll step (comment only)

## Gate (one run after 1076210, in this checkout; 4b5c5e3 is a comment-only change after it)

| Step | Result |
|---|---|
| `npx supabase db reset` | 0 (the new migration applies from scratch) |
| `npm run seed:packs` / `npm run demo:seed` | 0 / 0 (demo seed: HQ check and webhook check lines printed as usual) |
| `npm run test:db` | 60 files, 3497 tests, PASS (3443 + 54) |
| `npm test` | 154 files, 4148 passed (4116 + 32) |
| `npm run test:int` | 23 files, 192 passed (183 + 9) |
| `npm run gen:types` | committed in 3644915 (additive: engine_claim_polls, engine_poll_done, oauth_state_consume, oauth_state_create); no change after the fresh reset |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| whole e2e (`npx playwright test`, Chromium 156; whole suite because playwright.config.ts changed) | 253 tests: 249 passed, 1 failed, 3 did not run (26.8 m). The failure: workflows.spec.ts:1189 (the template gallery's offline "Add", Task 80) — the snapshot shows no message at all after the click, and the call log shows the click landing as the `?q=lead` search navigation finished: a click before hydration (the spec does not wait for `hydrated(page)` after that navigation). No gallery file changed here. Re-run alone: `npx playwright test tests/e2e/workflows.spec.ts` → 35 passed (4.5 m), the failed test and the 3 skipped ones included. connections.spec.ts (9, the new Google test included) passed in the whole run. |
| `npm run demo:reset` | 0 after the gate, and again after the workflows re-run |
| after 4b5c5e3 (comment only) | `tsc --noEmit` clean, eslint on run.ts clean, `npx vitest run tests/unit/automation` 23 files / 902 passed |

Nothing left running on 3100, 4698 or 4699; no dev server or background process of mine.

## Log (as written during the task)

- Read: cloud-context.md, dispatch-common.md, task-20-brief.md, task-20-verify.md, task-20-carries.md, the plan's connector section,
  Global Constraints and amendment index, task-9/10/12/14/19 reports with fix rounds, progress.md (EN6, EN28, EN87, EN88, the GLOBAL
  CARRY lines, Carry → Task 20), preflight.md T20 rows; the shipped code (registry, catalog, run, step, errors, http, scopedDb, app-url,
  connections actions, panel, page, proxy, admin guard) and SQL (connections, connection_secret_store/read, engine_connection_restored,
  webhook_endpoint_create, the access helpers); node_modules/next/dist/docs: route handlers (15-route-handlers.md, route.md), redirect.md,
  unstable_rethrow.md, 07-mutating-data.md, proxy matcher (src/proxy.ts already gates /api/oauth/**).
- Official pages read with curl through the session proxy (2026-10-12), beyond the verify file:
  - https://developers.google.com/identity/protocols/oauth2/web-server (last updated 2026-09-14): authorization endpoint
    `https://accounts.google.com/o/oauth2/v2/auth`; token endpoint `https://oauth2.googleapis.com/token` (form body client_id,
    client_secret, code, redirect_uri, grant_type=authorization_code; refresh: client_id, client_secret, refresh_token,
    grant_type=refresh_token); a denied request comes back as `?error=access_denied`; the token answer's `scope` is space-delimited;
    "Step 6: Check which scopes users granted ... users may not grant your app access to all of them. Your app must verify which scopes
    were actually granted"; code exchange `invalid_grant`: "The supplied authorization code is invalid or in the wrong format."
  - https://developers.google.com/workspace/gmail/api/reference/quota (last updated 2026-09-10): "All standard use of the Gmail API is
    available at no additional cost. Exceeding the quota request limits is planned to incur charges to your Google Cloud billing account
    later in 2026."
  - https://developers.google.com/workspace/calendar/api/guides/quota (last updated 2026-09-11): "All standard use of the Google Calendar
    API is available at no additional cost." (same overage sentence)
- Found while reading (fixed in this task, see Deviations): step.ts holds a failed email send for the `messaging_settings.email_provider`
  value ("gmail") and marks the connection of that name invalid, but the Google connection's provider is "google" (needs.ts
  connectionProviders maps gmail → google). So a Gmail auth failure would never mark the Google card invalid, and reconnecting Google
  (engine_connection_restored(client, 'google')) would never wake the held runs.
- RED (tests written first, 05:02-05:03 UTC):
  - unit: `npx vitest run` on the 5 touched files → google-oauth.test.ts could not import `@/lib/connectors/google/oauth`; 7 failed
    (startGoogleConnect not a function ×5, CONNECTOR_KEYS without google, the callback route not on disk); proxy row passed at once (the
    matcher already gates /api/oauth/**: a pin).
  - integration: `npm run test:int -- tests/integration/connectors-google.test.ts` → could not import the callback route (0 ran).
  - pgTAP: `npx supabase test db supabase/tests/oauth_states.test.sql` → `relation "private.oauth_states" does not exist` (0 of 54 ran).
- GREEN: migration applied with `npx supabase migration up --local`; pgTAP 54/54 (after granting update on fx to the test roles); unit
  305/305 on the touched files; integration 9/9 (after two test fixes: the Vault read helper allowed no null; the mock's granted scopes
  were one Google account for the whole file, so the "nothing ticked" test now signs in as a new account).
- Mutants (each alone, then restored; the real bodies re-applied from the migration and the file passing again):
  - SQL, against oauth_states.test.sql: consume not bound to auth.uid() → tests 14, 16, 20; poll_done without `p_lock > now()` → 44-47;
    claim without the demo exclusion → 36; create without the demo refusal → 3 (and the plan aborts); consume without the expiry → 21;
    consume without the admin re-check → 27.
  - step.ts holding a send for "gmail" again (the pre-task line) → integration "reconnecting resumes runs held for Google" fails
    (`wait.provider` "gmail", not "google").
- Full suites after part 1: `npm test` 154 files / 4148 passed; `npm run test:int` 23 files / 192 passed; `npm run test:db` 60 files /
  3497 tests PASS; `npm run typecheck` clean; `npm run lint` clean.
- Commit 3644915 (part 1, the brief's subject). The controller's ledger-only commits bb8b56a..4bc5198 landed on the branch meanwhile;
  3644915 sits on 4bc5198.
- e2e (part 2, written after the code: it proves the usability acceptance end to end): `npx playwright test tests/e2e/connections.spec.ts`
  → 9 passed (1.1 m), Chromium 156, the new two-click Google test included (the one dev-server line "The destination stream errored while
  writing data" is the known pre-existing one, Task 13/14 notes). Commit for part 2 follows; the whole e2e suite runs next because
  playwright.config.ts (shared) changed.

## Built, file by file

### `supabase/migrations/20261012050308_oauth_and_polls.sql` (made with `npx supabase migration new oauth_and_polls`)
- `private.oauth_states (state_sha256 bytea pk, 32 bytes; user_id uuid not null → auth.users on delete cascade; client_id bigint not null →
  clients on delete cascade; provider text (key pattern); scopes text[] (1-10); expires_at timestamptz; created_at)`; an index on each
  foreign key and on `expires_at`; RLS on, no policy; revoked from public, anon, authenticated, service_role.
- `public.oauth_state_create(p_client_id, p_provider, p_scopes) returns text`: definer, `search_path=''`; `private.require_client_admin`
  first (staff CR007, no reach 42501), then aal2 (42501); provider a key; scopes 1-10 of the app's own keys (`gmail`, `calendar`, `gbp`; a
  scope address is refused, 22023); a client of a demo agency → `EN004` "A demo client never connects to an outside account."; clears
  expired states; stores `sha256(state)` with the member, client, provider, scopes and `now() + 10 minutes`; returns the state: 32 random
  bytes (`extensions.gen_random_bytes`) in base64url, 43 characters, no padding. Execute: authenticated only.
- `public.oauth_state_consume(p_state) returns table (client_id, provider, scopes)`: definer; a malformed state → nothing (no error);
  deletes the row matching `sha256(p_state)` **and** `user_id = auth.uid()` (someone else's attempt finds nothing and leaves the state);
  answers only when not expired, aal2 now, and `private.is_client_admin(client)` still true (a member demoted since, or without MFA now,
  spends it and gets nothing). The lookup is by hash: no secret is compared in TypeScript, so carry 5's `bearerMatches` has nothing to do
  here. Execute: authenticated only.
- `public.engine_claim_polls(p_limit) returns setof public.connections`: definer, service_role only; `connected`, `next_poll_at <= now()`,
  lease free or run out, agency not `is_demo`; oldest due first, at most 50, `for update of x skip locked`; `poll_locked_until = now() +
  120 s`.
- `public.engine_poll_done(p_client_id, p_connection_id, p_lock, p_next_poll_at, p_cursor, p_error_code) returns boolean`: definer,
  service_role only; `p_error_code` must be `^[A-Z0-9_]{1,64}$` (words → 22023), cursor at most 4,096 characters; updates only where
  `client_id`, `id`, `poll_locked_until = p_lock` **and** `p_lock > now()` (a stale lease saves nothing); frees the lease, sets
  `next_poll_at`, the cursor (kept when the poll failed) and `last_error_code` (the code, or null on success).
- `private.connection_connected_audit()` + trigger `connection_connected_audit` (`after insert or update of connected_by`): writes
  `connection.connected` (object `connection`, its id, after `{"provider": …}`, actor = `connected_by`, EF29) while the row is connected.
  The connect code always writes `connected_by`; the engine never does, so marking a connection invalid or polling is never audited as a
  connect. Definer, executable by no API role.

### `src/lib/connectors/google/spec.ts` (no server imports)
`GOOGLE_SCOPES` (the brief's three addresses), `GoogleScopeKey`, `GOOGLE_SCOPE_KEYS`, `GOOGLE_CONNECT_SCOPES = ["gmail", "calendar"]`,
`knownScopes(granted)`, `allowedLine(scopes)` ("Allowed: send email from Gmail, add events to Google Calendar."), `googleCard` (the
CONNECTOR_CARDS entry: label "Google", does "Sends workflow emails from the client's Gmail and adds appointments to its Google Calendar.",
`outsideWait: null`, `billedBy: "Google does not charge for this."`), `INVALID_WORDS` (GOOGLE_AUTH_REVOKED and GOOGLE_NOT_CONNECTED →
"Google stopped this connection. Connect again."), `googleActions = []`, `googleTriggers = []` (Tasks 21, 22, 31 fill them),
`googleReturnNotice(query)` (the words for `?connected=google` and the five `?error=` kinds; any other value → null).

### `src/lib/connectors/google/oauth.ts` (`server-only`)
- `googleUrl(origin, path)`: `GOOGLE_BASE_URL` (read at call time) or Google's real host, then Google's own path.
- `googleConfigured()`, `googleRedirectUri()` (= `appUrl("/api/oauth/google/callback")`, EF14; throws APP_URL_MISSING), `GOOGLE_CALLBACK_PATH`.
- `googleAuthUrl(state, scopes)`: `https://accounts.google.com/o/oauth2/v2/auth?client_id&redirect_uri&response_type=code&scope (spaces
  as %20)&access_type=offline&prompt=consent&include_granted_scopes=true&state` (EN87). The client id is read when called; a missing id or
  secret → `ProviderError("GOOGLE_NOT_SET_UP")` (EN88). The secret never goes into an address.
- `stateParam(clientId, state)` = `"<client id>.<state>"`; `parseStateParam(value)` → `{ clientHint, state }` or nulls (Deviation 2).
- `exchangeGoogleCode(code, redirectUri)`: POST `https://oauth2.googleapis.com/token` (form: grant_type=authorization_code, code,
  redirect_uri, client_id, client_secret) through `providerFetch("google", …)`; `invalid_grant` → `GOOGLE_CODE_INVALID`;
  `invalid_client`/`unauthorized_client` → `GOOGLE_CLIENT_INVALID`; an answer that does not parse → `GOOGLE_ANSWER_INVALID`; no
  `refresh_token` → `GOOGLE_NO_REFRESH_TOKEN` (EN87); returns `{ refreshToken, scopes }` (Google's `scope`, split).
- `googleAccessToken(db: ScopedDb)`: reads the client's `connections` row for `google` (status, `vault_secret_name`) through `db`, then
  `connection_secret_read(vault_secret_name)` (= `conn_google_<client id>` by the table's own check), then the refresh-token grant. A
  `WeakMap` keyed by the `db` handle holds the promise: one exchange per handle, nothing kept once the tick drops its handles (runEngine
  makes one `scopedDb` per run per tick); a failed exchange is dropped. Every failure is `reached: false` (nothing of the step was sent
  yet): `invalid_grant` → `ProviderError("GOOGLE_AUTH_REVOKED", 401, false, null)` (class auth → the CONNECTION_INVALID hold and the
  card's "stopped" sentence); no connection, not connected or no secret → `GOOGLE_NOT_CONNECTED` (401, auth); `invalid_client` →
  `GOOGLE_CLIENT_INVALID` with status null (transient: the app's own setup, so it marks no client's connection); `GOOGLE_HTTP_n` and
  `GOOGLE_TIMEOUT` keep their status but are not reached (the ladder, never "unknown" for a send). No token, code, secret or Google text
  is in any error (the unit test checks the whole error object).

### `src/lib/automation/polls.ts`
`PollContext`, `PollSpec` (the brief's shape), `POLLS: PollSpec[] = []`, `pollSpec(provider)`, `firstPollAt(provider, now)` (now when a
spec exists, else null), `POLL_MIN_BUDGET_MS = 10_000`, `POLL_BATCH = 10`.

### `src/lib/automation/run.ts` (step 3)
Each round: match, schedules, then (while more than 10 s of the budget is left, so never in the kick's 8 s) `engine_claim_polls(10)` and
every claimed connection's `poll()` at once, then the run claim. `poll()`: the provider's spec (none → `next_poll_at` null, not polled
again); `spec.run({ db: scopedDb(admin, client), connection, now, providers })`; a failure → its code (`failureCode`, checked against the
code pattern, else UNEXPECTED), logged `{ code, connectionId, clientId }`; an auth-class failure also marks the connection `invalid` with
that code, guarded by the lease (`eq poll_locked_until`); then `engine_poll_done` with `next = now + everyMs`. A round that polled goes
on (a poll may queue events). One poll never fails the tick.

### `src/app/api/oauth/google/callback/route.ts` (behind the proxy; ruling 53's `src/app/api/oauth/**` glob)
Session (`getUser`; none → /login), `parseStateParam`, `oauth_state_consume` with the member's own RLS client (refused → `?error=state`,
to the client's page when the state named one, else `/clients`), Google's `error` → `?error=denied`, `exchangeGoogleCode(code,
googleRedirectUri())` (no refresh token → `?error=no_refresh_token`, other → `?error=google`), at least one asked-for scope granted
(else `?error=scopes`), then through `scopedDb(createAdminSupabase(), client)`: `connection_secret_store('conn_google_<id>')`, upsert
`connections` on `client_id,provider` (`provider 'google'`, `status 'connected'`, the granted scopes of ours, `vault_secret_name`,
`last_error_code` null, `connected_by` = the member, `next_poll_at` = `firstPollAt('google')`), `engine_connection_restored(client,
'google')`; 303 to `/clients/<id>/settings/connections?connected=google`. Every answer is a 303 with `Cache-Control: no-store`; logs are
`{ code, clientId }` only. Nothing is stored before steps 1-4 pass.

### `src/lib/actions/connections.ts`: `startGoogleConnect({ client_id, scopes }): Promise<ActionResult<never>>`
zod (1-3 known keys, deduped), `requireClientAdmin` (ADMIN_ONLY), `googleConfigured()` else "Google is not set up yet, so it cannot be
connected. Ask whoever runs the app." (EN88), `googleRedirectUri()` else "This app's web address is not set up yet, so Google cannot be
connected. Ask whoever runs the app." (EF14), `oauth_state_create` (dbFailure + CODE_MESSAGES: CR007, EN004), then, outside the
`attempt` try, `redirect(googleAuthUrl(stateParam(client, state), the scope addresses))`. Only the member's own session: no admin client
(the guard test pins it), so `connections.ts` does not join ALLOWED.

### UI
- `src/components/google-connect.tsx` (client): `<form method="post">` with one button, "Connect Google" ("Connect Google again" once a
  connection row exists; "Opening Google…" while pending); the action runs in `startTransition`; its redirect is rethrown with
  `unstable_rethrow` (Next finishes the hard navigation to Google, per redirect.md / unstable_rethrow.md); a refusal shows in a `FormError`
  (`role="alert"`).
- `src/components/connections-panel.tsx`: takes `clientId` and `admin`; an invalid connection reads `INVALID_WORDS` ("Google stopped this
  connection. Connect again.") else "Needs reconnecting"; a connected Google shows its "Allowed:" line; the card's `billedBy`; the Connect
  button for owners and admins only.
- `src/app/(app)/clients/[clientId]/settings/connections/page.tsx`: reads `last_error_code, scopes` too; `googleReturnNotice(searchParams)`
  at the top (`role="status"` "Google connected.", `role="alert"` for an error); passes `clientId` and `admin`.

### Wiring and words
- `registry.ts` `CONNECTOR_KEYS` + `"google"`; `catalog.ts` `...googleActions`, `...googleTriggers`, `googleCard` last in
  `CONNECTOR_CARDS`, `ConnectorCard.billedBy?`; `needs.ts` `CONNECTOR_WORDS.google` ("Connect Google for this client first");
  `step-card.tsx` `CONNECTOR_SUFFIX.google` ("(connect Google first)") (both are `Record<ConnectorKey…>`, so the type needs them).
- `describe.ts` REASON_TEXT: GOOGLE_AUTH_REVOKED, GOOGLE_NOT_CONNECTED, GOOGLE_NOT_SET_UP, GOOGLE_CLIENT_INVALID, GOOGLE_ANSWER_INVALID,
  GOOGLE_NO_REFRESH_TOKEN, GOOGLE_CODE_INVALID, EN004 (describe.test's source scan needs words for every code literal).
- `common.ts` CODE_MESSAGES `EN004`.
- `step.ts`: Deviation 1.
- `src/lib/database.types.ts`: regenerated, additive (the four functions); no further change after the gate's fresh reset.

### Tests
- `supabase/tests/oauth_states.test.sql` (new, 54): the brief's four (staff CR007; another user 0; its owner once; single use) plus: no
  reach 42501, demo EN004, no MFA 42501, bad provider and scope 22023, nothing stored on a refusal; the state's shape; only the hash
  stored, with member, client, provider and scopes; 10 minutes; an admin's own state; staff of the client cannot consume; a foreign
  attempt does not spend it; expired refused and spent; a no-MFA attempt refused and spent; malformed and null refused; a demoted admin
  refused; a new start clears expired states; grants, definer and search_path; no API role reads the table; the audit (provider and member
  only; invalid is not a connect; a reconnect audits again, with who); polls: only connected, due, non-demo claimed with a 120 s lease; a
  leased one not claimed again; a wrong lock or another client's id saves nothing; the holder saves its cursor and next time and frees the
  lease; a freed lease cannot save again; a stale lock cannot save; a run-out lease is claimed again; a failed poll keeps its cursor and
  stores the code; words refused as a code; batch at least 1; a refused call changes nothing; members cannot claim; only service_role
  executes; definers with an empty search_path; the audit trigger's function is a definer no API role calls.
- `tests/unit/connectors/google-oauth.test.ts` (new, 23): the brief's two by name, plus the scopes, one exchange per handle, a failed
  exchange not kept, token-endpoint failures not reached, invalid_client on the ladder, GOOGLE_NOT_CONNECTED ×4, the code exchange's form
  and answer, EN87, a refused code, an unreadable answer, EN88 (call-time env, nothing sent when missing), APP_URL_MISSING, GOOGLE_BASE_URL
  read at call time, the state param, the return words, and the card (uses, billing, Connect for admins only, Allowed line, the plain
  "stopped" sentence, never the code).
- `tests/unit/actions/connections.test.ts` (+5): a state, then Google's page; EN88 fails closed (both values) with no state and no
  redirect; no APP_URL; staff, EN004 and CR007 in words; unknown or no scopes refused.
- `tests/unit/admin-client-guard.test.ts` (+1): the callback route exists and is on the list; `connections.ts` and `oauth.ts` never reach
  the service role. `tests/unit/proxy-matcher.test.ts` (+1 row): `/api/oauth/google/callback` goes through the proxy.
  `tests/unit/automation/registry.test.ts`: CONNECTOR_KEYS ends with google.
- `tests/integration/mocks/google.ts` (new): Google's sign-in page and token endpoint on one server (`GET /o/oauth2/v2/auth`, `POST /token`,
  404 for anything else), Google's paths and form bodies; consent `allow` (302 back with code, state, scope), `deny`
  (`error=access_denied`) or `page` (Google's Allow and Cancel as buttons, for e2e); codes used once, bound to their `redirect_uri`;
  refresh tokens that can be revoked (`invalid_grant`, "Token has been expired or revoked."); `omitRefreshToken`; `grant` (what the person
  leaves ticked); `include_granted_scopes` per Google account (`newAccount()`); every authorization and token request recorded (the secret
  replaced by `<secret>` once checked). On port 0 it points `GOOGLE_BASE_URL` at itself until closed.
- `tests/integration/connectors-google.test.ts` (new, 9): the brief's five by name, plus EN87, Cancel and nothing left ticked, EN88, and
  the demo agency (refused in words, no state, no redirect; a hand-made due connection never polled). After every test: no log line holds
  a token, a code or the secret.
- `tests/integration/db.ts`: `Fixture.oauthStates(userId)`, `Fixture.expireOauthStates(userId)` (superuser reads of the private table).
- `tests/integration/engine.test.ts`: Task 9's reconnect test uses the `google` connection (Deviation 1).
- `vitest.integration.config.ts`: `GOOGLE_BASE_URL: "http://127.0.0.1:9"` beside GHL's, so no integration test can reach Google.
- e2e: `playwright.config.ts` starts the app with `GOOGLE_BASE_URL` = the mock and a test-only client id and secret; `tests/e2e/app-url.ts`
  `GOOGLE_MOCK_PORT` (default 4698, from the environment like GHL_MOCK_PORT), `GOOGLE_MOCK_URL`, `GOOGLE_TEST_CLIENT`;
  `tests/e2e/connections.spec.ts`: new "an owner connects Google in two clicks and lands back on the page with Google connected" (click 1
  "Connect Google", click 2 Google's Allow on the mock's page; "Google connected." in a status region; the card's Connected and Allowed
  lines; the authorization request's offline, consent, include_granted_scopes, scopes and redirect_uri; one code exchange; no code or
  state left in the app's address; axe; the same answer replayed → "That Google sign-in expired or was already used, so nothing was
  saved." and no second exchange); the staff test now counts three cards, reads Google's in words and finds no button in the cards.

## Official facts relied on (task-20-verify.md rows, plus the pages read in this task)
- Row 4a: `access_type=offline` makes Google return a refresh token → every auth URL sends it.
- Row 4b (NOT FOUND that `prompt=consent` always re-issues one) and row 4c (the refresh token comes "the first time") → EN87: `prompt=consent`
  is still sent, and a token answer without `refresh_token` is `GOOGLE_NO_REFRESH_TOKEN`, nothing stored, the owner asked to connect again.
- Row 4d: `include_granted_scopes=true` → sent on every connect, so Task 31's `gbp` can be added later without losing gmail and calendar.
- Row 5a: `invalid_grant` on refresh = revoked, 6 months unused, a password change with Gmail scopes, the 100-tokens-per-account limit →
  `GOOGLE_AUTH_REVOKED` (401, auth → CONNECTION_INVALID hold, "Google stopped this connection. Connect again.").
- Row 5b: Testing-status refresh tokens expire after 7 days → the same path; manual tests in Testing will meet it weekly (expected).
- Row 1: `gmail.send` Sensitive. Rows 2 and 3a: the class of `calendar.events` and `business.manage` is NOT FOUND on any page (the Data
  access picker shows it); the code comment says so and names no class.
- Row 6b (DIFFERS): the brief's "the 100-user cap is for life" is two limits: at most 100 test users while the app is in Testing (each
  "consumes a project's test user quota once added"; Google does not say a removed user frees the slot), and a separate OAuth user cap for
  an unverified app (100 new users through the unverified-app screen, "over the entire lifetime of the project ... cannot be reset").
  Nothing in code repeats the brief's sentence; this report uses the two-limit wording.
- Row 8f: localhost redirect URIs are allowed for Web clients → `http://localhost:3100/api/oauth/google/callback` works for manual tests.
- Web-server page (read here, 2026-10-12): the two endpoints, the token request bodies, `?error=access_denied`, the space-delimited
  `scope` in the token answer, and "Step 6: Check which scopes users granted ... users may not grant your app access to all of them. Your
  app must verify which scopes were actually granted" → the callback keeps only the granted scopes and refuses a connect with none of ours
  (`?error=scopes`); the card's "Allowed:" line shows what was granted.
- Gmail and Calendar quota pages (read here): "All standard use of the Gmail API is available at no additional cost" and the same for the
  Calendar API → the card's "Google does not charge for this." Both pages add: "Exceeding the quota request limits is planned to incur
  charges to your Google Cloud billing account later in 2026" (see concern for Renan).

## Deviations (and why)
1. **step.ts, a send's hold names its connection, not its sender** (3 lines; not in the brief's file list). A failed send passed
   `messaging_settings.email_provider` ("gmail") to `providerFailed`, which marks the connection of that name invalid and holds the run
   with `wait.provider` = that name. The Google connection's provider is "google" (needs.ts `connectionProviders` maps gmail → google, as
   publish and the Workflows list already read it). Unfixed, a revoked Gmail token would never show on the Google card and reconnecting
   Google (`engine_connection_restored(client, 'google')`) would never wake the held runs: the brief's "Used by" line and its test
   "reconnecting resumes runs held for Google" would fail through Task 21. Now `providerFailed` gets
   `connectionProviders([email_provider | sms_provider], settings)[0]` (texts are unchanged: their sender name is the connection name).
   `messages.provider` (engine_begin's `p_provider`) still records the sender, "gmail". Task 9's own reconnect test used a connection
   named "gmail" (which no connect path makes); it now uses "google". Mutant reverting the line → the integration test fails.
2. **The state Google carries is `"<client id>.<state>"`.** The SQL is exactly the brief's (the state is 32 random bytes in base64url, only
   its hash stored). The route adds the client id in front so that a refused state (used, expired, foreign) can still send the owner back
   to that client's Connections page with `?error=state` and the words, instead of a page that cannot say anything. The prefix authorizes
   nothing: the client comes from `oauth_state_consume`; a forged prefix only chooses which internal page shows "expired or already used"
   (the page checks access as usual). A state param with no readable prefix goes to `/clients?error=state` (no words there).
3. **`oauth_state_consume` also re-checks aal2 and owner/admin** (the brief: bound to `auth.uid()`, single use, 10 minutes). A member
   demoted between the click and Google's answer cannot finish; the state is spent.
4. **Demo agencies (carry 10)**: `oauth_state_create` refuses a demo client (`EN004`, words in CODE_MESSAGES) and `engine_claim_polls`
   skips demo agencies, so the connect flow and polls cannot run for a demo client; tests prove both. Task 20 adds no executor, so
   EXECUTOR_SAMPLES in demo.test.ts is unchanged (demo.test.ts passes).
5. **`connection.connected` audit trigger** (not in the brief): the plan's later connect paths (Tasks 27, 58, 70) audit
   `connection.connected` (provider only, the member as actor, EF29); this is the first, so one trigger writes it for every connect that
   writes `connected_by` — later tasks must not write a second one.
6. **Env name `GOOGLE_BASE_URL`** (carry 11 allows "the env names you choose"): the plan's connector rule is one `<PROVIDER>_BASE_URL` per
   provider. Set, every Google address (sign-in page, token endpoint, and later Gmail and Calendar) is that host with Google's own paths;
   unset, each address keeps its real host. Read at call time.
7. **The granted-scope check** (`?error=scopes`) and storing only our granted scope addresses in `connections.scopes` (the state keeps
   the keys asked for): Google's Step 6 (above).
8. **A poll's auth failure marks the connection invalid** (lease-guarded update before `engine_poll_done`), so the card shows the same
   "Google stopped this connection" and polling stops until the owner reconnects. Polls are not started with 10 s or less of the budget
   left (never in the kick). `engine_poll_done` sets `last_error_code` to the code, or clears it on success.
9. **`ConnectorCard.billedBy`** added (the connector rules name `billedBy`; optional, so the webhook cards need nothing).
10. **One mock for integration and e2e**: `tests/integration/mocks/google.ts` (the carry's file); the e2e spec starts it on
    `GOOGLE_MOCK_PORT` with its consent page. playwright.config.ts gives the app the mock's address and a test-only client id and secret.
11. **Two commits**: 3644915 with the brief's subject (code, SQL, unit, integration, pgTAP), then 1076210 `test(google): …` (e2e
    wiring), so each part was committed as soon as it was green.
12. **Files beyond the brief's list**: step.ts, needs.ts, describe.ts, common.ts, step-card.tsx, the Connections page, google-connect.tsx,
    the actions unit test, proxy-matcher.test.ts, tests/integration/db.ts, engine.test.ts, vitest.integration.config.ts,
    playwright.config.ts, tests/e2e/app-url.ts, tests/e2e/connections.spec.ts. `connections-panel.tsx` did change (the Connect button, the
    words for a stopped connection, the Allowed and billing lines). No proxy change: `/api/oauth/**` was already behind it.
13. Codes added: GOOGLE_AUTH_REVOKED, GOOGLE_NOT_CONNECTED, GOOGLE_NOT_SET_UP, GOOGLE_CLIENT_INVALID, GOOGLE_ANSWER_INVALID,
    GOOGLE_NO_REFRESH_TOKEN, GOOGLE_CODE_INVALID, EN004 (all with words).

## Concerns for later tasks
- **Task 21 (Gmail email provider).** `EmailSender.send` gets only `clientId`: build `scopedDb(admin, clientId)` and call
  `googleAccessToken(db)`; to reuse one exchange for several sends in a tick, keep one handle per client per tick (the cache is per
  handle). Check the connection's `scopes` includes `GOOGLE_SCOPES.gmail` before sending (granular consent can leave it out); missing →
  an auth-class code (it waits for a reconnect) with words. `messaging_settings.email_provider = 'gmail'` now holds and wakes runs under
  the "google" connection (Deviation 1). Add the sender to `liveProviders()`; the demo path (step.ts) already covers sends.
- **Task 22 (Calendar).** Register its `PollSpec` for "google". Connections made before it have `next_poll_at` null (no spec existed at
  connect time): its migration should set `next_poll_at = now()` for connected Google connections (and new connects get it from
  `firstPollAt`). A reconnect keeps `poll_cursor`, even if the owner signed in with another Google account: handle a 410/invalid sync
  token with a full sync. A poll must finish well inside its 120 s lease; `POLL_BATCH` is 10 per round.
- **Task 31 (Business Profile).** `GOOGLE_CONNECT_SCOPES` asks for gmail and calendar only; Task 31 asks for `gbp` from its own button
  (include_granted_scopes keeps the others). The Business Profile API needs its own access approval per Cloud project (verify row 3b):
  its card's `outsideWait` should say so. The class of `business.manage` is unknown (row 3a).
- **Task 69 (invite links).** Preflight: it makes `oauth_states.user_id` nullable. Its `/c/callback/google` can reuse
  `exchangeGoogleCode`, the granted-scope check and the store + upsert + restored steps (worth moving the callback's step 5 into a shared
  function then). The audit trigger only fires when `connected_by` is set, so an invite's connect needs its own
  `connection.connected_by_invite` audit, as the plan says. `parseStateParam`'s client prefix is the callback's own convention.
- **Task 26 (disconnect).** Deleting the row deletes the Vault secret (Task 5's trigger). The refresh token stays valid at Google until it
  is revoked there or expires; the "what to change at the provider" sentence can point the owner to their Google Account's third-party
  access page. Each reconnect makes a new refresh token and keeps the older ones alive at Google (Google drops the oldest past 100 per
  account per client id, verify row 5a).
- **For Renan.** (1) Two limits, not one: while the app is in Testing, at most 100 test users (a test user uses quota once added); and a
  separate, lifetime OAuth user cap for an unverified app (100 new users through the unverified-app screen). Keep the test-user list to
  your own accounts. (2) In Testing, every refresh token dies after 7 days: manual tests will show "Google stopped this connection.
  Connect again." weekly; that is Google's documented behaviour. (3) Google's quota pages say exceeding the quota "is planned to incur
  charges to your Google Cloud billing account later in 2026": that would bill Trifecta's Cloud project (the one OAuth app), not the
  client. Standard use is free. Worth watching the project's quota once clients send through Gmail. (4) EN88: two projects (dev now,
  production with the live domain before verification); only `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` change between them.
- **Small.** `connections.updated_at` moves on every poll claim and finish (the shared `set_updated_at` trigger); nothing reads it today.
  The card cannot say which Google account is connected (no `email` scope is asked); add `openid email` later if owners need it. A state
  param with no client prefix lands on `/clients?error=state`, which shows no words.
- **e2e timing (not this task's code).** workflows.spec.ts:1209-1238 clicks the gallery's Add (with the offline route) right after the
  GET search navigation without `await hydrated(page)`; under load the click can land before React attaches its handler, so no "not
  added" message appears (gate run above; passes alone). One `await hydrated(page)` after the `toHaveURL(...?q=lead&category=$)` line
  would close it; left for the controller (EN93's fix wave or Task 80's owner), not changed here.

## Fix round 1

Commit: `435f573 fix(google): polls save through the scoped client; the card says what works today; no orphan secret` (20 files, staged
by path, cloud-context trailer, not pushed; on the controller's e9d25bc). Earlier commits untouched. Review: task-20-review.md; rulings in
progress.md (M1 release scope; the four additions and step.ts accepted).

### Changes

| Item | Where | Change |
|---|---|---|
| I1 | `run.ts` `poll()` | `engine_poll_done` goes through the poll's `scopedDb` (`db.rpc`, which adds `p_client_id`), not the raw service-role client. The header (l.5-7) lists the ruling 53 calls again: engine_match_round, engine_fire_schedules, engine_claim_polls, engine_claim, and the run's client's own row. |
| M1 (ruling) | `needs.ts`, `load.ts`, `step-card.tsx`, `spec.ts` | `EMAIL_SENDERS_BUILT` (empty; Task 21 adds "gmail" with its sender, Tasks 53/58 theirs), `emailReady(sending, connected)` (chosen + built + connection live) for `clientFacts.status.email`, and `emailSenderWait(sending, connected)`. A Google-connected client with Gmail chosen is not Ready: the Workflows list says "Sending email through Gmail arrives with a later update" (not "Connect Google…", since it is connected); the builder's add menu says the same in brackets; the test run stops the email with CONNECTION_MISSING, as the engine does. Not connected: "Connect Google to send email", as before (EN55). The Google card: "Connects the client's own Google account. Sending workflow emails through Gmail and adding appointments to Google Calendar arrive with a later update." (no dates; Calendar is not built either, Task 22). |
| M2 | callback route | Writes in this order: upsert the row with only `provider` and `vault_secret_name` (a new row is `pending`, an existing one keeps its status), then `connection_secret_store`, then update the row to connected with scopes, `last_error_code` null, `connected_by` (the audit trigger's actor) and `next_poll_at`. A failure at any step leaves no secret without a row whose delete removes it; a `pending` row is never used by a step (googleAccessToken wants `connected`). |
| M3 | `oauth.ts`, `spec.ts`, `describe.ts`, route | `admin_policy_enforced` → `GOOGLE_ADMIN_BLOCKED` (on refresh: `ProviderError(…, 403, false, null)`, auth: the step waits for a reconnect and the card says why). Words: REASON_TEXT "the client's Google Workspace admin blocked this app"; card "The client's Google Workspace admin blocked this app. Ask them to allow it, then connect again."; at connect time `?error=admin` → "Google was not connected: the client's Google Workspace admin does not allow this app, so nothing was saved. Ask them to allow it, then select Connect Google again." |
| M4 | `src/lib/audit/labels.ts` | `connection.connected` → "Connected an outside account"; `SETTINGS_ACTION` = `/^(settings|client|ghl|connection)\./` (the Audit log's Settings filter). |
| M5 | `supabase/migrations/20261012061651_engine_poll_done_keeps_invalid.sql` (made with `migration new`) | `engine_poll_done` re-created from its only body (20261012050308); the diff is one line: `last_error_code = case when c.status = 'invalid' then c.last_error_code else p_error_code end`. Same signature; revoke and grant restated. |

### Tests (red first)
- `tests/unit/automation/polls.test.ts` (new, 3): runEngine with a fake service-role client and a spied `scopedDb`: the poll's
  `engine_poll_done` goes through the scoped client of client 7 with the expected arguments; an auth failure marks the connection
  through the scoped client under the lease (filters client_id, id, poll_locked_until) and keeps the cursor; a source check pins run.ts's
  direct `admin.rpc` calls to the four claims and `admin.from` to `clients`.
- `needs.test.ts` (+1), `load.test.ts` (+1): a Google-connected client with Gmail chosen and an email step gets "Sending email through
  Gmail arrives with a later update", not Ready; not connected still says "Connect Google to send email".
- `tests/unit/actions/workflows.test.ts` (+1, fixture): the test run's email for a Google-connected, non-demo client stops with
  CONNECTION_MISSING before the gate; the shared fixture now uses a demo agency so the other test-run tests still reach the gate.
- `google-oauth.test.ts` (+1, 3 changed): GOOGLE_ADMIN_BLOCKED (403, auth, words; at connect time too); the `admin` notice; the card's
  new sentence (no "Sends"); the admin-block card sentence.
- `labels.test.ts`: `connection.connected` in CODES; Settings filter count 27 → 28, with the label and the filter asserted.
- `oauth_states.test.sql` (54 → 56): a poll that ends after the connection was marked invalid frees its lease and keeps
  `GOOGLE_AUTH_REVOKED` (and saves its cursor).
- `connectors-google.test.ts` (9 → 10): "a connection that cannot be saved leaves no secret behind (fix round 1, M2)": a test-only trigger
  (`Fixture.refuseConnected`, in schema private, dropped in `finally`) refuses the connected write; the callback answers `?error=google`
  and logs `{ code: "DB_P0001", clientId }`; the row exists `pending` with the secret's name and no actor; deleting it removes the
  secret; the next connect works.
- `tests/e2e/connections.spec.ts`: the card's new sentence.
- RED (before any code change): unit 11 failed / 39 passed across the five files (labels ×2, needs, load, polls ×3, google-oauth ×4);
  pgTAP test 49 failed ("keeps the code that stopped the connection"); the M2 integration test failed with the row `null` while the token
  sat in Vault, which is the orphan the review describes. That RED run left one real orphan, `conn_google_748`, in the local Vault; it made
  send_gate.test.sql's Vault counts fail (110, 113, 115) until I deleted it (a local test leftover, removed by name, only if no row
  names it). No orphan remains (query: 0).

### Commands and outputs (in this checkout)

| Command | Output |
|---|---|
| `npx supabase migration up --local` | applied 20261012061651_engine_poll_done_keeps_invalid.sql |
| `npx supabase test db supabase/tests/oauth_states.test.sql` | 56/56 PASS |
| `npm run test:db` | 60 files, 3499 tests, PASS (after removing the RED run's orphan secret) |
| `npm test` | 155 files, 4155 passed |
| `npm run test:int -- tests/integration/connectors-google.test.ts` | 10 passed |
| `npm run test:int` (tests/integration/db.ts changed) | 23 files, 193 passed |
| `npm run gen:types` | no change (same signatures) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/connections.spec.ts` | 9 passed (1.1 m), Chromium 156 |
| `npm run demo:reset` | 0 |

### Notes
- The run log still words a send that has no sender as "nothing is connected to send this" (CONNECTION_MISSING), now also for a
  Google-connected client until Task 21. Task 21 removes the case by registering the sender (and adds "gmail" to `EMAIL_SENDERS_BUILT`;
  with the card's second sentence, that is the M1 ruling's two-sentence change).
- M6 (no deadline in `PollContext`) is a carry to Task 22 by ruling; not changed here.

### Task 20: Google connection (one OAuth app), the poll seam

**Renan first:** a Google Cloud project "Trifecta" with the Gmail API and Google Calendar API enabled, an OAuth client (Web) with redirect `https://<app>/api/oauth/google/callback` (and `<APP_URL>/api/oauth/google/callback` of each checkout used for manual tests, e.g. `http://localhost:3100/api/oauth/google/callback` in the engine worktree; integration tests use the mock; EN6), the consent screen with the live domain, privacy policy and terms, scopes `gmail.send` and `calendar.events`, and Renan's own accounts as test users (keep it to a few: the 100-user cap is for life); `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel and `.env.local`. Then submit verification (see "For Renan").

**Verify first:** https://developers.google.com/workspace/gmail/api/auth/scopes: `gmail.send` is Sensitive, not Restricted; the Cloud Console Data access picker: the class of `calendar.events`; https://developers.google.com/identity/protocols/oauth2/web-server: `access_type=offline`, `prompt=consent`, the refresh token returned on first consent, and incremental authorization (`include_granted_scopes`).

**Used by:** the email provider (Task 21), Calendar (Task 22), Business Profile (Task 31); runs held with `CONNECTION_INVALID` resume on reconnect.

**Files:**
- Create: `src/lib/connectors/google/spec.ts`, `src/lib/connectors/google/oauth.ts`, `src/lib/automation/polls.ts`, `src/app/api/oauth/google/callback/route.ts`, `supabase/migrations/<stamp>_oauth_and_polls.sql`, `supabase/tests/oauth_states.test.sql`, `tests/unit/connectors/google-oauth.test.ts`, `tests/integration/mocks/google.ts`, `tests/integration/connectors-google.test.ts`
- Modify: `src/lib/automation/{registry,catalog,run}.ts`, `src/lib/actions/connections.ts` (`startGoogleConnect`), `src/components/connections-panel.tsx` (no change if the card list drives it), `tests/unit/admin-client-guard.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `private.oauth_states (state_sha256 bytea primary key, user_id uuid not null, client_id bigint not null, provider text not null, scopes text[] not null, expires_at timestamptz not null)`; `public.oauth_state_create(p_client_id bigint, p_provider text, p_scopes text[]) returns text` (definer; `private.require_client_admin(p_client_id)` then aal2; 32 random bytes base64url; stores the hash; 10 minutes); `public.oauth_state_consume(p_state text) returns table (client_id bigint, provider text, scopes text[])` (definer, authenticated: matches the hash, `user_id = auth.uid()`, not expired; deletes the row: single use, bound to the session); `public.engine_claim_polls(p_limit int) returns setof public.connections` (service role: connected, `next_poll_at <= now()`, poll lease free → `poll_locked_until = now() + 120 s`); `public.engine_poll_done(p_client_id bigint, p_connection_id bigint, p_lock timestamptz, p_next_poll_at timestamptz, p_cursor text, p_error_code text) returns boolean`.
- Produces (TS): `googleAuthUrl(state: string, scopes: string[]): string` (`redirect_uri` = `appUrl("/api/oauth/google/callback")`, EF14); `exchangeGoogleCode(code: string, redirectUri: string): Promise<{ refreshToken: string; scopes: string[] }>`; `googleAccessToken(db: ScopedDb): Promise<string>` (reads `conn_google_<client>` from Vault, exchanges it, keeps the access token in memory for the tick only; `invalid_grant` → `ProviderError("GOOGLE_AUTH_REVOKED", 401, …)`); `GOOGLE_SCOPES = { gmail: "https://www.googleapis.com/auth/gmail.send", calendar: "https://www.googleapis.com/auth/calendar.events", gbp: "https://www.googleapis.com/auth/business.manage" }`. `polls.ts`: `type PollSpec = { provider: string; everyMs: number; run(ctx: { db: ScopedDb; connection: Tables<"connections">; now: number; providers: Providers }): Promise<{ cursor: string | null }> }`, `POLLS: PollSpec[]` (tasks add theirs); `runEngine` step 3 runs due polls through `engine_claim_polls` and `engine_poll_done`.
- Produces (route `GET /api/oauth/google/callback`, **behind** the proxy so the session is checked): `oauth_state_consume` with the user's RLS client → exchange the code (service role, `scopedDb`) → `connection_secret_store('conn_google_<id>')` → upsert `connections` (`provider 'google'`, `status 'connected'`, `scopes`) → `engine_connection_restored(client, 'google')` → redirect to `/clients/<id>/settings/connections?connected=google`. An unknown, used, expired or foreign state → redirect with `?error=state` and nothing stored.
- `startGoogleConnect(input: { client_id: number; scopes: ("gmail" | "calendar" | "gbp")[] })`: `oauth_state_create`, then `redirect(googleAuthUrl(...))`.
- **Usability acceptance:** an owner connects Google in 2 clicks from the Connections page ("Connect Google", then Google's own Allow), lands back on the page with "Google connected", and the card lists what it will be used for.

- [ ] **Step 1: Write the failing tests.**

```ts
// google-oauth.test.ts
test("the auth URL asks for offline access, consent, the chosen scopes and the state", ...)
test("an invalid_grant answer becomes GOOGLE_AUTH_REVOKED (auth) and the error holds no token", ...)
// connectors-google.test.ts (mock Google token endpoint)
test("the callback stores the refresh token in Vault and marks the connection connected", ...)
test("a state made by another user is refused and nothing is stored", ...)   // Review Focus 4
test("a used state is refused the second time; an expired one too", ...)
test("reconnecting resumes runs held for Google", ...)
test("a poll runs on its interval and saves its cursor under a lease", ...)  // a test PollSpec registered in the test
```

```sql
-- oauth_states.test.sql
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, 'CR007', null, 'staff cannot start a connection');   -- S, assigned to A
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'another user cannot consume a state');
select is((select count(*) from oauth_state_consume((select st from fx))), 1::bigint, 'its owner can, once');
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'a state is single use');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/connectors/google-oauth.test.ts`, `npm run test:int -- tests/integration/connectors-google.test.ts`, `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(google): one OAuth app, session-bound single-use state, refresh token in Vault, poll seam"`.

---


# Task 69 report: connect invite links (lane 1, feat/automation-engine)

Status: DONE_WITH_CONCERNS

## Commits (on 21528681; staged by path, not pushed)
- 9bef9ef0 feat(db): connect invites: one open invite per client and provider, a server-issued token hash, 7 days, used once; states bound to an invite (Task 69)
- a9545c99 feat(connections): one-time invite links so clients connect Google and Stripe without sharing passwords (Task 69)
- 5e116552 feat(connections): "Send an invite link" on the Google and Stripe cards, with the invite's state in words and Cancel (Task 69)
- 0615c601 test(connections): the /c/ private-link headers and the invite callback's log codes (Task 69)

## Gate (one run after 0615c601, this checkout)
| Step | Result |
|---|---|
| `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed` | 0 / 0 (13 packs) / 0 |
| `npm run test:db` | 115 files, 5677 tests, PASS |
| `npm test` (unit) | 219 files, 5164 passed |
| `npm run test:int` | 66 files, 595 passed |
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors; 1 warning, pre-existing, in `.superpowers/.../mock-src/partners.mjs` (not mine) |
| `npm run build` | compiled; routes `/c/[token]`, `/c/[token]/start`, `/c/callback/[provider]`, `/c/done` |
| `npm run gen:types` | no diff (types committed in 9bef9ef0) |
| e2e `connect-invites` + `connections` + `design` + `navigation` | 64 passed (4.4 m) |
| `npm run demo:reset` | done after the e2e |
Unit and e2e never ran at the same time. Nothing left running on 3100 or the mock ports.

## Tests seen failing first (RED)
- pgTAP `connect_invites.test.sql` before the migration body: 7 of 58 ran, all failed (`function connect_invite_create(...) does not exist`).
- Guards after the migration, before their edits: rls.test.sql tests 7, 12, 68; schema.test.sql 29 (grant matrix); access.test.sql 5, 7, 10, 12.
- Unit: proxy-matcher 4 failed (`/c/tok`, `/c/tok/start`, `/c/callback/google`, `/c/callback/stripe`), admin-client-guard 1 failed (the /c/ files not on disk).
- Integration `connect-invites.test.ts`: could not import the callback route (0 ran).
- After the code: next-config.test.ts (the new `/c/:path*` header entry) and describe.test.ts (three new log codes) failed in the full unit run; both updated in 0615c601.
- e2e written after the code (it proves the usability acceptance); its first runs failed on two locators (two status regions on the card; the dev overlay's button), fixed in the spec.

## Built, file by file
- `supabase/migrations/20261015091446_connect_invites.sql` (via `npx supabase migration new`):
  - `public.connect_invites` (client conventions, provider key, scopes, `token_sha256` 32 bytes unique, `expires_at`, `used_at`, `revoked_at`, `account_ref`, `created_by` default auth.uid() with its index); partial unique index: one open invite per client+provider; authenticated SELECT only, policy on `admin_client_ids()` (staff read none); service role full.
  - `private.oauth_states`: `invite_id` (→ connect_invites, cascade, indexed), `user_id` nullable, check `(user_id is null) <> (invite_id is null)`. `oauth_state_consume` untouched (its `user_id = auth.uid()` never matches an invite state; pgTAP proves it).
  - Member functions (definer, `search_path=''`, require_client_admin then aal2, never a demo client EN004): `connect_invite_create(p_client_id, p_provider, p_scopes)` (7 days, a hash nobody holds, cancels the open one, audits `connection.invite_created`), `connect_invite_revoke(p_id)` (audits `connection.invite_revoked`).
  - Service-role functions: `connect_invite_issue_token(p_client_id, p_invite_id, p_token_sha256)` (EN153), `connect_invite_resolve(p_token_sha256)` (open invites of live, non-demo clients: id, client, provider, scopes, business name), `connect_invite_state(p_invite_id)` (10 minutes; replaces the invite's earlier state), `connect_invite_finish(p_state)` (takes the state once, marks the invite used: first callback wins), `connect_invite_connected(p_client_id, p_invite_id, p_account_ref)` (once; audits `connection.connected_by_invite`, no actor). Grants restated; no overloads (pgTAP counts 7 bodies). send_gate, call_record and health_check not touched.
- `supabase/tests/connect_invites.test.sql` (61 tests); `rls`, `schema`, `access` guards: fixture rows for every client, verbs `SELECT`, the read-only grant branch, `connect_invites` in `pg_temp.admin_only()`.
- `src/lib/connectors/invites.ts`: `INVITE_STARTERS` (google: gmail, calendar, gbp; stripe: read_write, OAuth per Task 26), `resolveInvite`, the /c/ response helpers (no-store, noindex), the per-caller miss counter (reuses the webhooks' counter), and `storeGoogleConnection` / `storeStripeConnection`, now shared by the owner's own callbacks and the invite's.
- `src/app/api/oauth/{google,stripe}/callback/route.ts`: steps 4–5 call the shared store functions (behaviour and log lines unchanged; a Stripe row refused with PY001 after the code was used now also lets the account go at Stripe).
- `src/lib/connectors/google/oauth.ts`, `src/lib/connectors/stripe/connect.ts`: `googleAuthUrl` / `stripeAuthorizeUrl` take the redirect (default: the owner's callback).
- Public: `src/app/(public)/c/layout.tsx` (Trifecta logo, one card, noindex metadata), `c/[token]/page.tsx` (h1 "Connect <business>'s <provider>", one sentence, one POST button "Continue to <provider>", two facts), `c/[token]/start/route.ts` (POST), `c/callback/[provider]/route.ts` (GET), `c/done/page.tsx` (connected / not connected / could not connect), `c/not-found.tsx` ("This link is no longer active" / "Ask for a new one."); `src/components/connect-invite-page.tsx`.
- `src/lib/actions/connections.ts`: `createConnectInvite` (refusals as the owner's Connect: PY001 for funding/credit-repair Stripe, provider not set up, no APP_URL; member session creates, server issues the token through scopedDb, the invite is cancelled if issuing fails), `revokeConnectInvite`.
- Card: `src/components/connect-invite.tsx` (client), `connections-panel.tsx`, the Connections page (loads the newest invite per provider, words in the client's zone): "Or send the client a link to connect their own Google account. No password is shared." → "Send an invite link" → link field (focused) + Copy, "Shown only this once…"; later "Invite sent on Oct 15, not used yet. It works until Oct 22." with "Send a new invite link" and "Cancel the invite"; "Connected through the invite on Oct 15 (owner@…)."; "The invite was opened on … but did not connect. Send a new one."; "The invite sent on … ran out without being used."
- `src/proxy.ts` (+ `c(?:/|$)`), `next.config.ts` (`/c/:path*` private-link headers), `src/lib/automation/webhooks.ts` (the refusal map drops minute-old entries past 10,000), `docs/go-live.md` (redirects, §6 Firewall rule and curl checks for `/c/*`, log note).
- Tests: `tests/integration/connect-invites.test.ts` (6), `tests/e2e/connect-invites.spec.ts` (2, axe at 375 and on the card), unit edits in proxy-matcher, admin-client-guard, next-config, describe.

## Screenshots (LEDGER\design\built\69\)
invite-page-375, invite-page-390, invite-page-1440, invite-connected-375, invite-gone-375, connections-invite-before-1440, connections-invite-link-1440, connections-invite-link-390, connections-invite-open-390, connections-invite-used-1440. Mock first: `LEDGER\design\mock-connect-invite.html`. Impeccable detector on the changed UI files: no findings.

## Deviations
1. EN153/154 over the plan's signature: `connect_invite_create` takes no token hash; the server issues it with `connect_invite_issue_token` (service role), and a failed issue cancels the invite.
2. `connect_invite_finish(p_state)` takes no account: the state is taken and the invite marked used before the code is used (a Stripe code used twice revokes the connection, Task 26 row 11); the account is noted after with `connect_invite_connected`, which writes the `connection.connected_by_invite` audit.
3. The page is `c/[token]/page.tsx` plus `c/[token]/start/route.ts` (POST), not one `route.ts`, so the page carries the app's fonts and brand; `/c/done` shows the result and takes the code out of the address bar. Route misses answer the plan's 404 text "This link is no longer active. Ask for a new one."; the page's 404 is the branded version of it.
4. A Cancel on the provider's page consumes nothing: the invite stays open and `/c/done?result=cancelled` says to open the link again.
5. The invite's connection writes `connected_by = null` (no member connected it); the invite audit covers it.
6. Rate limit: in-app "Too many tries" (429 on the routes, words on the page) after 120 dead links a minute per caller address, plus the Vercel Firewall rule in go-live §6 (the shared guard). One live state per invite bounds what a link holder can store.
7. The Google invite asks for gmail, calendar and business.manage (everything the Google connectors use today); the owner's own Connect still asks for gmail and calendar only.
8. Out of scope, as the brief says: Calendly (a pasted token), Twilio, Resend, Authorize.net (pasted keys) get no invite.

## Concerns
- business.manage in the Google invite: until Google approves Business Profile access and the scope is on the consent screen, the client may see Google's unverified-app warning. If Renan prefers, drop `gbp` from `INVITE_STARTERS.google.scopes` (one line).
- A state brought to the wrong provider's callback (only by tampering) spends the invite; the owner sends a new one.
- The state is bound to the invite, not to the browser: whoever holds the link (or the provider page it leads to) can connect. Same as the link itself being the credential.
- An invite whose code exchange fails after the state is taken is spent ("could not connect"; the card says to send a new one).
- The in-app counter is per server instance (ponytail note in code); the Firewall rule is the real guard.
- The host's request log holds `/c/` tokens like `/d/` and `/p/` (FR57 note extended in go-live).

## Renan's release steps (when this task ships to production, before the first real invite)
1. Google Cloud Console → APIs & Services → Credentials → the app's OAuth client (Web) → Authorized redirect URIs → add `https://trifecta-crm.vercel.app/c/callback/google` (keep `https://trifecta-crm.vercel.app/api/oauth/google/callback`). For manual tests on a checkout (EN6): `http://localhost:3100/c/callback/google` (lane 1), `http://localhost:3200/c/callback/google` (lane 2), `http://localhost:3000/c/callback/google` (main checkout), only for checkouts actually used.
2. Stripe Dashboard → Connect → Settings → OAuth → Redirects → add `https://trifecta-crm.vercel.app/c/callback/stripe` (in live mode, and again in test mode; keep `/api/oauth/stripe/callback`). For manual tests in test mode: `http://localhost:3100/c/callback/stripe` (and 3200 / 3000 as above).
3. Vercel → Firewall: a rate-limit rule on `/c/*` (for example 60 requests a minute per IP), then the curl checks in docs/go-live.md §6.
4. Optional: decide on the Business Profile scope in the Google invite (concern 1).

## Final message
DONE_WITH_CONCERNS. I built Task 69 (connect invite links for Google and Stripe) in four commits: 9bef9ef0, a9545c99, 5e116552 and 0615c601. Nothing is pushed.

Tests: after a db reset, seed:packs and demo:seed, every check passed.
- test:db: 5677 tests in 115 files
- unit: 5164 tests in 219 files
- integration: 595 tests in 66 files
- e2e (connect-invites, connections, design, navigation): 64 passed
- typecheck and build: clean
- lint: 0 errors, one warning that was already there
- gen:types: no diff
- demo:reset: run afterwards

Concerns:
1. The Google invite also asks for the Business Profile permission. Until Google approves that access, the client may see Google's "unverified app" warning. Dropping it is a one-line change.
2. If a state is taken to the wrong provider's callback, which only happens through tampering, the invite is used up.
3. The state is tied to the invite, not to the client's browser. Anyone who holds the link can connect, the same as with any link.
4. If the provider's code exchange fails after the state is taken, the invite is used up and the owner has to send a new one.
5. The in-app rate limit counts per server instance. The Vercel Firewall rule on /c/* is the real guard.

Deviations: these are listed in the report. The main ones are the server-issued token (EN153), a finish step that takes no account (the account is noted after with connect_invite_connected), and a page plus a POST route instead of a single route.ts.

Renan's release steps:
1. In the Google OAuth client, add `https://trifecta-crm.vercel.app/c/callback/google`. For manual tests, also add `http://localhost:3100/c/callback/google`, and the 3200 and 3000 versions if those checkouts are used.
2. In Stripe Connect OAuth Redirects, add `https://trifecta-crm.vercel.app/c/callback/stripe` in both live and test mode. Add `http://localhost:3100/c/callback/stripe` in test mode for manual tests.
3. Add a Vercel Firewall rule on `/c/*`.

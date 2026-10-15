# Task 69 review: connect invite links (9bef9ef0, a9545c99, 5e116552, 0615c601 on 21528681)

Reviewer: opus, read-only (security-review + impeccable critique). No tests run; the report's gate is taken as reported.

## Verdict: Changes needed (0 Critical, 3 Important, 6 Minor)

The security core is sound. The token is server-issued and only its hash is stored. Each invite works once, for 7 days, with one open invite per client and provider. States are bound to the invite, and the client is always taken from the invite. No redirect or open redirect is caller-controlled. The routes are no-store and noindex, and the proxy matcher excludes them. The fixes below are about the client's experience when something goes wrong, and least privilege for Google.

## Security checks (all pass)

- **Token and hash-only storage (deviation 1).** `connect_invite_create` stores `sha256(gen_random_bytes(32))` (migration:81). Nobody ever holds the preimage of that placeholder, so `connect_invite_resolve` cannot match it: resolving it would need a SHA-256 preimage. There is no window. `connect_invite_issue_token` is service-role only (:226-231). It re-keys only an open, unexpired invite of the named client (:126-127), so the 84c M1 revive bug is avoided. A failed issue cancels the invite (EN154, connections.ts `createConnectInvite`). The raw token leaves only in the action's return value, and no log carries it.
- **Used once.** `connect_invite_finish` deletes the state (`delete … returning`, so two callbacks cannot both take it), then marks the invite used with `used_at is null` in the update (:185-196). The first callback wins.
- **7 days.** `now() + interval '7 days'` (:81). Resolve, state and finish each re-check `expires_at > now()`.
- **One open invite per client and provider.** Create revokes the open invite, including an expired one (:78-79), and the partial unique index (:35) backs it up. If two admins create at the same moment, one gets a 23505 generic error and a retry works. That is acceptable.
- **OAuth state binding.** Invite states have `user_id` null (check :51). `oauth_state_consume` (20261012050308:73) deletes only where `user_id = auth.uid()`, so a member's session can never consume an invite state. `connect_invite_finish` deletes only where `invite_id is not null`, so a member's state brought to /c/callback is neither consumed nor matched. Invite states last 10 minutes, and each new one replaces the invite's earlier state (:167).
- **Storing into the right client.** The callback takes `client_id` only from the invite row that `finish` returns, then works through `scopedDb(admin, clientId)`, and every write is scoped by client (callback route:47-64). Someone holding client A's link cannot reach client B. A Stripe account already used by B is refused as `in_use` and is not deauthorized, so B keeps it.
- **Open redirect.** None. `redirectUri` is `appUrl("/c/callback/<provider>")`, and `provider` is checked with `Object.hasOwn(INVITE_STARTERS, …)` before any use. `/c/done` takes only its own enum values. The provider URLs are built on the server.
- **CSRF on the POST.** No cookie or session gives ambient authority, so the token is the whole credential and classic CSRF does not apply. A cross-site auto-POST needs the token, and all it can do is replace that invite's in-flight state (see I3 for the words the client then sees). Accepted.
- **account_ref and audit.** account_ref holds the Google address or the Stripe account id, capped at 320 characters, and no secret. The three audit actions carry the invite id and `{provider}` only. Logs carry a code and the client id, never the token, state or code.
- **no-store and noindex.** The routes send `Cache-Control: no-store` and `X-Robots-Tag: noindex`. `next.config.ts` applies `PRIVATE_LINK` to `/c/:path*`, which includes `Referrer-Policy: no-referrer`, so Google and Stripe never see the token URL. Layout metadata sets `robots: {index:false}`, and the title does not name the business.
- **Proxy matcher.** `c(?:/|$)` excludes `/c` and `/c/…` but not `/clients` or `/cx`. The unit test covers it.
- **Newest bodies, grants, overloads.** `oauth_state_create` and `oauth_state_consume` are not re-created. The Google and Stripe code reuses the newest Task 20 and Task 26 callback bodies, now moved into `storeGoogleConnection` and `storeStripeConnection` with behaviour unchanged. The 7 new functions have no overloads and restate their grants. The migration does not touch send_gate, call_record or health_check.
- **Rate limits.** Misses count per caller address (`hookRefused`), the map is pruned past 10,000 entries, and the Firewall rule is in go-live §6. The token has 256 bits, so brute force is not a concern.

## Important

**I1. A failed connect spends the invite, and the client is told "Something went wrong on our side" even when the client caused it (concern 4).**
- Where: `src/app/(public)/c/callback/[provider]/route.ts:47` (`connect_invite_finish` marks the invite used before the exchange) and `:69-71` (`done("failed")`), and `src/app/(public)/c/done/page.tsx:11`.
- Failure scenario: Google lets the person untick permissions. The client unticks Gmail and Calendar and presses Allow. `storeGoogleConnection` returns `"scopes"`, the finish step throws `GOOGLE_SCOPES_REFUSED`, the invite is now used, and the page says "Something went wrong on our side. Ask for a new link." The same happens for `GOOGLE_NO_REFRESH_TOKEN`, a Stripe account already used by another client, or a short outage at the provider. The owner must send a new link each time, which breaks the acceptance criterion that the client connects with one button.
- **Ruling on concern 4: the invite reopens.**
  1. Add a service-role `connect_invite_reopen(p_client_id, p_invite_id)`. It sets `used_at = null` where the invite is the client's, `used_at is not null`, `account_ref is null`, `revoked_at is null`, `expires_at > now()`, and no other open invite exists for that client and provider (the unique index). Grants go to service_role only, with the restated revoke.
  2. In the callback's catch, call it, then redirect to `done("failed")`.
  3. The failed words become "<Provider> could not be connected. Open the link you were sent to try again." For `GOOGLE_SCOPES_REFUSED`, use a separate result such as `?result=scopes`: "Google was not allowed to do anything. Open the link again and leave the boxes ticked."
- This is safe: first-callback-wins still holds because the state is already gone, and the link's life stays within the original 7 days.
- Tests: an integration test where a scopes-refused callback leaves the invite open, a second try connects, and a reopen never makes two open invites. Add pgTAP for the reopen guards.

**I2. Every Google invite asks for Business Profile (`business.manage`) (concern 1, deviation 7).**
- Where: `src/lib/connectors/invites.ts:59-61` (`scopes: [...GOOGLE_SCOPE_KEYS]` and the `uses` sentence).
- Failure scenario: the invite button sits on the Google card, whose own Connect asks for Gmail and Calendar only (`GOOGLE_CONNECT_SCOPES`). Business Profile has its own card and its own Connect (`business-profile.tsx:56`, `["gbp"]`). Every client who gets an invite is therefore asked for a third, sensitive scope that most of them do not use. Until Google approves Business Profile access and the scope is on the verified consent screen, the one page meant to build trust shows Google's unverified-app warning. This also breaks least privilege.
- **Ruling: the invite asks for exactly what the Google card's Connect asks for.** Set `scopes: [...GOOGLE_CONNECT_SCOPES]`, and change `uses` to "send email from your Gmail and add events to your Google Calendar".
- There is no owner choice for now (YAGNI). When Business Profile access is approved, a follow-up adds the Business Profile choice. Either the invite carries the chosen parts, or the Business Profile card gets its own invite. That needs an answer to "one open invite per client+provider", because both are `google`.
- Update the e2e and integration expectations and the 375 screenshot.

**I3. A dead state at the callback tells the client the link is dead when it still works, on an unbranded plain-text page.**
- Where: `src/app/(public)/c/callback/[provider]/route.ts:53-55` (`inviteText(404, INVITE_GONE)`).
- Failure scenario 1: Stripe's OAuth flow for a client without a Stripe account includes creating that account, which often takes more than 10 minutes. On return the state has expired, and `finish` returns nothing. The invite is still open, but the client sees a bare text page: "This link is no longer active. Ask for a new one."
- Failure scenario 2: the client opened the link in two tabs, so the second state replaced the first. The same thing happens.
- Fix: when `finish` returns no row and the shape was valid, keep counting the miss, then redirect with `inviteRedirect` to a branded `/c/done?result=retry&provider=…`: "<Provider> is not connected. This try took too long or was started again somewhere else. Open the link you were sent once more. If it says the link is no longer active, ask for a new one."
- Keep the 404 text for a bad provider or malformed state. Keep the 10-minute state, the same as Tasks 20 and 26.
- Test: an integration test where an expired invite state redirects to `result=retry` and the invite stays open.

## Minor

**M1. A state taken to the wrong provider's callback spends the invite (concern 2).**
- Where: `connect_invite_finish` (migration:185-187) deletes the state before the route compares providers (route:53).
- Ruling: do not spend it. Add `p_provider text` to `connect_invite_finish`, with `and x.provider = p_provider` in the delete. Do this in the task's own migration, which is not pushed, so it stays one body with no overload. The route passes `provider`, and pgTAP adds "a state for another provider is not taken".

**M2. If `connect_invite_connected` fails after a successful connect, the card is wrong and the audit has a gap.**
- Where: callback route:73-74 logs the failure and returns "connected", and the connections page.tsx:39 then says "The invite was opened on … but did not connect. Send a new one." while the card shows Connected.
- The audit gap: the `connection_connected_audit` trigger writes only when `connected_by is not null` (20261012050308:154), so the connection itself gets no audit row.
- Fix: retry the RPC once. In page.tsx:39, when the provider's connection is `connected`, say "Connected through the invite on <date>." The failure is rare (a DB error only), so this is Minor.

**M3. The start route's user-facing answers are unbranded plain text.**
- Where: `src/app/(public)/c/[token]/start/route.ts:44` (404) and `:52` (503 "Google cannot be connected right now"), plus 500s.
- The client sees these right after pressing the button. They should be a 303 to `/c/done` with a result, or a branded page, matching I3. The 429 can stay as text.

**M4. Heading possessive.** `src/app/(public)/c/[token]/page.tsx:25`: "Connect Acme Dentists's Google" reads wrong for names ending in s. Use "Connect Google for <business>", or "Connect <business> to Google".

**M5. The card has a blank band.** `src/components/connect-invite.tsx:88`: the empty `role="status"` paragraph has `min-h-5`, which leaves a gap above Disconnect (`connections-invite-used-1440.png`). Drop `min-h-5`. The live region still announces, because the element exists before its text changes.

**M6. A failed issue plus a failed revoke leaves a dead invite on the card.**
- Where: connections.ts `createConnectInvite`. If issuing the token fails and the member's `connect_invite_revoke` also fails (for example, aal dropped), the card shows "Invite sent …, not used yet" for a link nobody ever saw.
- The link is harmless (no preimage). Optional fix: revoke through `clientDb` (service role) instead of the member session.

## Rulings on concerns and deviations

- **Concern 1 (Business Profile scope):** drop it now (I2). The owner does not choose yet; a Business Profile choice comes when Google approves access.
- **Concern 2 (wrong-provider state):** fix it, Minor (M1).
- **Concern 3 (state bound to the invite, not the browser):** accepted.
  - The `/c/` link is already the bearer credential. A cookie bound to the browser would only stop the provider-URL forwarding variant, which needs the link anyway.
  - Residual risk, for the lawyer packet and not for code: an agency names the business on the page, so a malicious agency could use a misleading client name to get a stranger to connect. `connection.invite_created` records which member made it.
- **Concern 4 (failed exchange spends the invite):** the invite reopens (I1).
- **Concern 5 (per-instance counter):** accepted. It is the same as the webhooks, the Firewall rule is the shared guard, and the token entropy makes guessing moot.
- **Deviation 1 (server-issued token, EN153/154):** accepted. There is no resolvable placeholder window (see the security checks).
- **Deviation 2 (finish takes no account, then connect_invite_connected):** accepted. A Stripe code used twice revokes the connection, so the invite must be taken first. See M2 for the audit gap.
- **Deviation 3 (page + POST route + /c/done):** accepted. GET has no side effects, so link scanners are safe, and the code is removed from the address bar. The plain-text answers should become branded (I3, M3).
- **Deviation 4 (Cancel consumes nothing):** accepted. The cancel branch reads no database, so it is harmless to anyone who types it.
- **Deviation 5 (`connected_by = null`):** accepted, with M2.
- **Deviation 6 (rate limit):** accepted.
- **Deviation 7 (Google asks for gmail, calendar and gbp):** overruled (I2).
- **Deviation 8 (Calendly, Twilio, Resend and Authorize.net get no invite):** accepted, as the brief says.

## Design (impeccable critique, Operate mode)

- **Public page (375, 390, 1440).** One card, the Trifecta logo only, an h1 naming the business and the provider, one sentence, one full-width 44 px button, and two facts. The order is right, the words are plain, and the body sits on the light page background with good contrast. The gone, connected and not-connected pages are consistent.
- **Card (390, 1440).** The invite sits under a divider as a secondary action to Connect, which is the right hierarchy. The link field is labelled and focused, Copy falls back to select, the status is announced, and Cancel appears only while the invite is open.
- **Brand.** Trifecta only, with no agency or GoHighLevel naming. The client business is named.
- **Open UI points:** I3 and M3 (unbranded text answers), M4, and M5. The axe checks at 375 and on the card pass, per the report.

## Fix-round list

1. I1: `connect_invite_reopen` (service role), called in the callback's catch, with new words on /c/done and a separate `scopes` result. Add pgTAP and integration tests.
2. I2: Google invite scopes = `GOOGLE_CONNECT_SCOPES`, the `uses` sentence without Business Profile, updated tests, and a new invite-page-375 screenshot.
3. I3: a dead state at the callback becomes a 303 to a branded `/c/done?result=retry` that says the link may still work, plus an integration test.
4. M1: `connect_invite_finish(p_state, p_provider)` does not take another provider's state (in the task's own unpushed migration, one body), with pgTAP and the route change.
5. M2: retry `connect_invite_connected` once, and the card's words when the connection is connected.
6. M3: the start route's 404, 503 and 500 become branded answers.
7. M4: heading wording. M5: drop `min-h-5`. M6 (optional): revoke a failed-issue invite through the service role.
8. Re-run the gate: db reset, test:db, unit, int, connect-invites and connections e2e, typecheck, lint, build and gen:types. Then refresh the screenshots in `design\built\69\`.

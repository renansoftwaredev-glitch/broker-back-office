# QA-2 agent 3, sec-leaks: secrets, data leaks and configuration (2026-11-11)

Saved by the controller from the agent's hand-back (the harness refused the agent's write).

**Target:**
- The production build of release/r8 (a5d1de2f) on http://localhost:3300 (release-1, stack 573xx) and its `.next` output.
- Staging https://trifecta-crm.vercel.app, look-only: GET requests and one OPTIONS request to public pages, reading headers and HTML. No sign-in, no write.
- The C487 log line, read on main (8ca795f0).

**Harness:** a Playwright spec in this agent's scratchpad that uses release-1's e2e helpers. Test members: `e2e-qa2-leaks-admin`, `-staff` and `-brute`. Bursts went only to the local build and local Auth.

## Summary

| Severity | Count | Findings |
| --- | --- | --- |
| Critical | 0 | |
| High | 0 | |
| Medium | 4 | SL1, SL2, SL3, SL4 |
| Low | 4 | SL5, SL6, SL7, SL8 |
| Info | 5 | SL9, SL10, SL11, SL12, SL13 |

What passed:
- No secret, key or server-only variable name reaches a browser bundle or page payload, locally or on staging.
- Staff without the money grant get no fee, commission or invoice fields in any payload, and no payload names a client they are not assigned to.
- Error answers show no stack trace, file path or SQL.
- Every webhook and worker refuses unsigned posts and wrong secrets.
- Production dependencies have no known advisory.

What needs work:
- **SL1:** one XSS would reach the whole account.
- **SL2:** sessions never end on their own.
- **SL3:** the backups have never been restored, and the files in Storage are not backed up.
- **SL4:** a stranger can use up a public form's daily cap for everyone.

## Findings

### SL1. Medium: one XSS would be a full account takeover, second factor included

**What:** the Content-Security-Policy allows inline scripts on every page, and page scripts can read the Supabase session cookie. That cookie holds the aal2 access token and the refresh token. Any script injection could read it and send it out through an image request (`img-src https:`). The thief would then hold a full session without the password or the authenticator. I found no injection point; agent 2 tests for those.

**Steps:**
1. `curl -I https://trifecta-crm.vercel.app/login` shows `script-src 'self' 'unsafe-inline'`.
2. Sign in as any member on localhost:3300 and read the cookies (harness `beforeAll`, `context.cookies()`).

**Evidence:**
- Cookie `sb-127-auth-token`, the same for admin and staff: `httpOnly: false`, `secure: false`, `sameSite: Lax`, expires in 400 days, about 2,950 bytes.
- @supabase/ssr sets neither HttpOnly nor Secure by default (`node_modules/@supabase/ssr/dist/main/utils/constants.js:4-11`), and the app passes no `cookieOptions`.
- Staging sends the same CSP.

**Fix:**
- Move `script-src` to a per-request nonce from the proxy (`script-src 'self' 'nonce-…' 'strict-dynamic'`). The comment at next.config.ts:7-8 already plans this. Keep `'unsafe-inline'` only on the static link pages if they cannot render per request.
- Give every Supabase client `cookieOptions: { secure: true, sameSite: "lax", maxAge: <the session time-box, see SL2> }` in production.
- HttpOnly cannot be turned on while the login, MFA, sign-out and contact-import pages use the browser client. Moving sign-in and MFA to server actions would allow it later.

**Where:** next.config.ts:24; src/proxy.ts:13; src/lib/supabase/server.ts:15; src/lib/supabase/browser.ts:12.

### SL2. Medium: a session never ends on its own

**What:** a signed-in session lasts until someone signs out on that same device.
- The cookie lives 400 days.
- Supabase refresh tokens never expire unless a session time-box is set.
- The app's Sign out ends only the current device's session, and there is no "sign out everywhere".

So a member who leaves a session open on a shared or lost computer, or whose cookie is stolen (SL1), keeps access to client data with no time limit. After a step-up that includes bank statements.

**Steps:**
- Sign in (harness) and read the cookie's expiry: 400 days.
- src/components/sign-out-button.tsx:25 calls `signOut({ scope: "local" })`.
- The local `supabase/config.toml` has no `[auth.sessions]` section, so no time-box and no inactivity timeout.

**Evidence:** as in SL1. The `[auth]` block of config.toml sets `jwt_expiry = 3600` and turns on refresh-token rotation, and nothing else limits a session. The vault's step-up limits vault opens only.

**Fix:**
- Supabase (Pro): set a session time-box and an inactivity timeout (Renan's settings 3).
- In the app, set the cookie `maxAge` equal to the time-box.
- Add "Sign out of all devices" (`signOut({ scope: "global" })`) to the member's own menu.
- Agent 1 checks a removed member's live session.

**Where:** src/components/sign-out-button.tsx:25; src/lib/supabase/server.ts:15; supabase/config.toml `[auth]`.

### SL3. Medium: backups have never been restored, and the files in Storage are not backed up at all

**What:** go-live §11(e) says Supabase Free keeps no backups, so the hand-made `db dump` before each push is the only way back.
- Those copies sit only on this PC, unencrypted, next to the working folders.
- The ledger records no restore of any of them, so nobody knows whether they work.
- The vault bucket's files (bank statements, IDs, signed PDFs) are not in the dump.
- Losing `VAULT_KEK_V1` loses every vault item.

**Steps:** list `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\` (names and sizes only), then search the ledger for a restore drill.

**Evidence:**
- 8 dump folders. The newest, `20261110-2241`, holds `data.sql` (5.0 MB), `schema.sql` (2.8 MB) and `roles.sql`.
- `20261019-0936` holds only `roles.sql`: an incomplete copy kept beside the good ones.
- No ledger file mentions a restore drill or a restored copy.
- go-live §11(e): "Files in Storage (the vault bucket) are not in the copy."

**Fix (before the first real client):**
- Supabase Pro with daily backups, and Point in Time Recovery on production.
- Restore the newest dump once into a throwaway project, following go-live §11(e), and write down the result.
- Copy the dumps, and an offline copy of the KEK, to a second encrypted place (a BitLocker drive or an encrypted cloud folder).
- Add a script that copies the vault bucket's files. They are already sealed, so the copy stays encrypted.
- Delete incomplete dump folders.

**Where:** docs/go-live.md §11(e); src/lib/vault/server.ts:14,27 (the KEK).

### SL4. Medium: a stranger can block a business's online application form for a day

**What:** the application's send route counts every try, refused ones included, before it checks the answers. Two caps apply:
- 5 tries an hour per address.
- 200 tries a day per client, on top of that.

Someone with 40 addresses (a cheap proxy list) sends 200 junk posts. For up to 24 hours every real applicant then sees "Too many tries. Please call us". The booking page's partial-lead cap (50 a day per calendar) can be used up the same way.

**Steps (local):**
1. POST `/apply/trifecta-funding-demo/send` 7 times, with `Origin: http://localhost:3300`, an invalid email and `X-Forwarded-For: 198.51.100.77`.
2. Then post once each from 3 other addresses.

**Evidence:**
- Same address: `400` five times, then `303 /apply/trifecta-funding-demo?busy=1` twice.
- New addresses: `400` three times; each has its own budget.
- 8 rows were counted in `private.funding_intake_hits` (removed afterwards).
- The per-client count is at supabase/migrations/20261107135809_funding_f1_intake.sql:668 (`>= 200`). It counts every row of the last day, valid or not.
- The try is taken before the schema check (src/lib/funding/intake-server.ts:68-77).
- Booking's cap: supabase/migrations/20261025001057_booking_after.sql:225.

**Fix:**
- Count refused tries toward the per-address cap only.
- Make the per-client cap count only valid submissions, or have it alert the owners instead of closing the form.
- Add Vercel Firewall rate limiting and Bot Protection on `/apply/*` and `/b/*` (Renan's settings 12).
- A Turnstile check on the send would stop scripted posts outright.

**Where:** supabase/migrations/20261107135809_funding_f1_intake.sql:654-674; src/lib/funding/intake-server.ts:64-77.

### SL5. Low: sign-in and the second factor rely only on Supabase's per-address limits, and leaked-password protection is off

**What:** the app has no per-account lockout. Sign-in, password reset and MFA go from the browser straight to Supabase Auth, which limits by address only.
- Locally, 30 wrong passwords followed by the right one still signed in.
- 20 wrong TOTP codes on one session followed by the right code still gave aal2.
- Hosted limits (about 30 sign-ins per 5 minutes per address) slow down one address, not a botnet.
- Staging's advisors report leaked-password protection off.

**Evidence (harness `bursts`):**
- Sign-in: `400 invalid_credentials` ×30, then the right password signed in.
- MFA: `422 mfa_verification_failed` ×20, then `aal2`.
- Password reset: first `200`, then `429 over_email_send_rate_limit` ×4 (one per second per user).
- An address with no account answers `200` like a real one, so accounts cannot be enumerated (pass).
- Local Auth runs with test limits of 1000 (`[auth.rate_limit]` in config.toml). The local numbers therefore show that there is no lockout; they say nothing about the hosted limits.
- advisors-staging.md: leaked-password protection off.

**Fix:**
- Turn on leaked-password protection (Renan's settings 2).
- Add Auth hooks that refuse after a number of failures per account: Authentication → Hooks → "Password verification attempt" and "MFA verification attempt". For example, 10 failures in 15 minutes locks that account for 15 minutes. Check that the plan includes these hooks.
- Optionally, CAPTCHA (Turnstile) on sign-in and reset; the login page must then send a `captchaToken`.

**Where:** src/app/(auth)/login/page.tsx:33,57; Supabase Auth settings.

### SL6. Low: app pages lack three standard headers

**What:** the app's own pages and routes send no `X-Content-Type-Options: nosniff` and no `Referrer-Policy`, and the CSP has no `form-action`. The link pages do set a referrer policy, and only the signer's PDF sends nosniff.

**Evidence:**
- `curl -I https://trifecta-crm.vercel.app/login` and `/manifest.webmanifest` return neither header.
- HSTS (`max-age=63072000; includeSubDomains; preload`) is present; Vercel adds it.
- The same on localhost:3300 for `/login`, `/hq` and `/api/nope`.

**Fix:**
- Add `{ key: "X-Content-Type-Options", value: "nosniff" }` and `{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }` to `APP`.
- Add `form-action 'self'` to the policy.
- The pay page's form posts to Authorize.net's hosted form, so its policy needs `form-action 'self' https://accept.authorize.net https://test.authorize.net`. Check those hosts against the connector before shipping.

**Where:** next.config.ts:21-43.

### SL7. Low: anyone can fill the browser half of Agency HQ's Errors list

**What:** `/api/errors` checks that the `Origin` header matches the app. Browsers on other sites cannot fake that header, but a script (curl) can.
- 30 posts made 30 rows on HQ's Errors.
- The caps are 60 new rows a minute and 1,000 in all per source. A few minutes of junk fills the browser list (1,000 rows at 60 a minute takes about 17 minutes), and real browser errors then stop being recorded until the daily trim.
- Server errors are counted separately and are still recorded.
- go-live §11(h) already names the Firewall rule as the guard.

**Evidence (harness `bursts (a)`):** `204` ×30, `rowsKept: 30` (removed afterwards). With no Origin: 403. With `Origin: https://evil.example.com`: 403.

**Fix:** the Vercel Firewall rule on `/api/errors` (Renan's settings 12). Optionally, drop browser reports whose route is not one of the app's route patterns.

**Where:** src/app/api/errors/route.ts:15; supabase/migrations/20261014090201_release_safety_fixes.sql:30-31.

### SL8. Low: 19 advisories in the development tools, none in production

**Evidence:**
- `npm audit --omit=dev`: 0.
- Full `npm audit`: 6 high, 12 moderate, 1 low, all in development packages:
  - `shadcn` 4.21.4, via `@shadcn/registry`: zod < 4.6.6 (memory), deepmerge (prototype pollution), minimatch (ReDoS).
  - `undici` 7.30.0: EventSource memory, SRI bypass.
  - `systeminformation` < 5.33.16: Windows command injection.
  - `body-parser` < 2.4.0: DoS.
  - Also typescript-eslint's minimatch, `fast-uri`, `ip-address` and `qs`.
- These run on Renan's PC and in CI, not on Vercel. `systeminformation` is the one that matters on Windows.

**Fix:**
- Run `npm audit fix` and move to shadcn 4.23.0 on the next branch.
- Take the production patch releases too (none has an advisory): next 16.4.2 → 16.4.6, react and react-dom 19.3.0 → 19.3.1, pdfjs-dist 6.3.289 → 6.5.438, @supabase/supabase-js 2.117.3 → 2.119.0, stripe 23.0.0 → 23.1.0.

**Where:** package.json, package-lock.json.

### SL9. Info: staging's functions run in Washington, the database in Oregon

**Evidence:** every staging function answer carries `X-Vercel-Id: iad1::iad1::…` (edge iad1, function iad1): `/login`, `/api/nope` and `/d/<43 Z>`. go-live §6 asks for Function Region `pdx1`, next to the database in us-west-2, and lists that as still to be confirmed. Each database round trip currently crosses the country. Agent 4 (perf) owns the measured cost.

Controller's note: the Vercel runtime log line for the C454 read (2026-11-11 06:04Z) showed `region=pdx1` for `/api/statement-worker`, while the deployment record lists `regions: ["iad1"]` and these page answers show iad1. The two disagree; perf (agent 4) and Renan's settings 10 settle it.

**Fix:** Renan's settings 10.

### SL10. Info: the vault's master key cannot be rotated yet, and server secrets are plain project variables

**Evidence:**
- src/lib/vault/server.ts:14 reads only `VAULT_KEK_V1`; go-live §11(a) says `VAULT_KEK_V2` is "Not read by the app yet".
- The service role key, `WORKER_SECRET`, `LINK_TOKEN_SECRET`, `VAULT_KEK_V1` and the Stripe secrets are Vercel environment variables. Anyone with project access can read them back unless they are marked Sensitive.
- go-live §11(a) still lists the staging service role key rotation as pending "before any real client data lands on staging".

**Fix:** Renan's settings 8 and 9, plus a KEK rotation task before the first real client: rewrap each data key with V2, then retire V1.

### SL11. Info: the app's own limits trust the first X-Forwarded-For entry

**Evidence:** in SL4's burst, a spoofed `X-Forwarded-For` gave each of 4 made-up addresses its own budget on `next start`. These read the header:
- the apply limit (src/app/(public)/apply/[client]/send/route.ts:24)
- the booking limits (src/lib/booking/server.ts:230)
- the partner limits (src/lib/partners/auth.ts:64)
- the connect-invite limit (src/lib/connectors/invites.ts:107)
- the signer IP recorded on authorizations (src/app/(public)/d/[token]/authorizations/route.ts:29)

Vercel overwrites the header with the caller's real address, so the limits hold on Vercel only. go-live §6 already says so.

**Fix:** none while the app stays on Vercel; keep the go-live note.

### SL12. Info: what reaches the host's logs

**Evidence:**
- The app's own logs hold codes and ids only. I reviewed 322 `console.*` calls by pattern.
- `debug-queries.ts` prints only under `next dev`.
- QA-1's `app-logs/err.log` holds only the start-up connector notices and "could not count the ready-made workflows { code: 'Error' }".

Two things reach Vercel's logs outside that rule:
- Next prints an unhandled server error with its message. The app's scrubbed copy in `app_errors` drops the message, but the Vercel log keeps it.
- Request paths carry link tokens (`/d/`, `/p/`, `/c/`). Ruling FR57 accepts this while only Renan can read the logs.

**Fix:** Renan's settings 13.

### SL13. Info: the C487 statement-read log line is acceptable

**Evidence (main 8ca795f0):**
- src/lib/funding/statement-server.ts:122 logs `{ read, step, name, message }` for a failed PDF check.
- :138 logs `{ read, step: "call", name, message }` for a failed model call. `callFailure` (:72) builds that message from the code, Anthropic's request id and the API's own error text.
- src/lib/funding/statement-scan.ts:47-58 caps the name at 80 characters and the message at 200, and strips control characters.
- The worker sends back no page text with a failure.
- A pdf.js error message can quote a structural token from the file, such as a filter or operator name, but never page text.

**Fix:** none needed.

## Checklist: every area checked

| Area | What was done | Result |
| --- | --- | --- |
| Client bundles, local | Searched 184 JS files and 1 map in `.next/static` (9.7 MB) for `sb_secret_`, `sk-ant`, `sk_`/`rk_` live and test keys, `whsec_`, private keys, JWTs, `AIza…`, Twilio SIDs, Postgres URLs, `service_role` and every server-only variable name in src | Pass. Only the publishable key and the Supabase URL appear, as expected. `sb_secret_` appears only in supabase-js's prefix check. The one `.map` is empty |
| Client bundles, staging | `/login` HTML and its 13 chunks, same patterns; one chunk's `.map` | Pass. Publishable key only; maps answer 403 |
| Payloads, app pages | 29 routes as staff (HVAC and Funding, no grants) and as admin; HTML with its RSC data saved and diffed by key | Pass. Staff payloads carry no `fee`, `rate_bp`, `commission`, `clawback`, `invoice_*` or `paid_cents`; admin's do. Staff get `canSetFee: false` and no unassigned client's name. Access, Billing, Vault log, Team and the unassigned client answer 404 to staff. Agency members' emails appear in pickers (same agency, by design) |
| Payloads, public pages | 15 pages as a guest: login, set-password, mfa, apply, 4 booking pages, booking confirm and one-time links, the connect result page, 4 portal links (tokens made by this run) | Pass. No member email, user id or staff note. The portal shows only the client's own offers and fee terms. The online application sends identity numbers only as `onFile` booleans |
| Error answers | 19 probes as admin and as a guest: bad ids, a bogus server action, junk sent to the export, portal, signer, pay, unsubscribe and review routes | Pass. No stack trace, file path, SQL or PostgREST text. A bogus action answers 409 "Server Action unavailable." Two soft 404s answer 200 with the not-found view (`/opportunities/abc`, an out-of-range contact id); no leak |
| Logs | App code by pattern; QA-1's app logs; the C487 line | Pass (SL12, SL13) |
| Headers | Local and staging: CSP, X-Frame-Options, HSTS, Permissions-Policy, nosniff, Referrer-Policy, Cache-Control on link pages, no X-Powered-By, http→https 308 | SL1 and SL6; the rest pass |
| Cookies | Supabase session cookie; theme and shell cookies; partner session cookie | SL1 and SL2 for the Supabase cookie. The rest pass: theme and shell are HttpOnly and Secure in production; the partner session is HttpOnly, SameSite=Lax, Secure on https, path-scoped, lasts 7 days and has a CSRF token |
| CORS | OPTIONS with a foreign Origin, locally on `/api/hooks/in` and on staging `/login` | Pass. No `Access-Control-Allow-*` anywhere. `manifest.webmanifest` sends `*`, but it holds no data |
| Webhooks | 13 unsigned or wrongly signed posts (inbound hook, Resend, Stripe platform and connect, Authorize.net, Calendly, Twilio inbound, status, transcript, voice in and out), plus the code of each check | Pass. Each answers 404, 401/403, or a provider-safe 200 with nothing written; Stripe answers 503 while its path key is not set. Stripe: 5-minute tolerance and event-id dedup. Standard Webhooks: 5 minutes plus `webhook-id` dedup. Calendly: tolerance checked. Authorize.net: HMAC-SHA512 compared in constant time, plus notificationId dedup. Twilio: HMAC per client, plus MessageSid dedup |
| Workers | 7 posts with no bearer or a wrong one (`worker`, `engine`, `audit-worker`, `outreach-worker`, `statement-worker`, `vault/dispose`) | Pass. All answer 401; the secret is compared in constant time (src/lib/sync/worker.ts:54-58) |
| Rate limits | Bursts on the local build: `/api/errors` ×30, apply ×10, sign-in ×30, reset ×6, TOTP ×20; code of the booking, partner and connect limits | SL4, SL5 and SL7. The booking (10 an hour per address), partner sign-in (per address, 15 minutes) and connect-link (120 dead links a minute) limits are in SQL or code as documented |
| Secrets handling | Server-only names never `NEXT_PUBLIC_`; `.gitignore` covers `.env*`; only `.env.example` is tracked; git history (3,970 commits) searched for live key shapes | Pass. The `whsec_` hits are the Standard Webhooks spec's example secrets in tests; the `re_` hits are false positives |
| Vault and KEK | src/lib/vault/crypto.ts and server.ts; bucket settings | Pass, with SL10. AES-256-GCM, a separate data key per item wrapped by the KEK, the row bound in the AAD, 60-second signed URLs, both buckets private |
| Anonymous API surface | Local PostgREST root with the publishable key; GraphQL | Pass. Only `/rpc/proposal_view` is listed. pg_graphql is not installed locally; staging still needs checking (Renan's settings 7) |
| Dependencies and licences | `npm audit`, `npm audit --omit=dev`, `npm outdated --omit=dev`, licences of the 89 production packages | SL8. Licences are MIT, Apache-2.0, ISC, BSD, 0BSD, Unlicense, Zlib and CC-BY-4.0 (caniuse data). sharp's libvips binary is LGPL-3.0, used but not changed or redistributed, which is fine for a hosted app |
| Supabase settings | Local `config.toml` (auth), the local Auth container's limit settings (names and numbers only), advisors-staging.md | Renan's settings 1 to 8 |
| Vercel settings | Staging headers and region only; no account access, per the brief | Renan's settings 9 to 13 |
| Backups | Backup folder listing, go-live §11(e), the ledger | SL3 |

## Renan's settings

Do staging first, then production the same way.

**Supabase** (dashboard, open the project):

1. **Authentication → Sign In / Providers → Email:**
   - "Allow new users to sign up": off.
   - "Secure password change": on.
   - "Secure email change": on.
   - Minimum password length: 12.
2. **Authentication → Attack Protection:** "Prevent use of leaked passwords": on (Pro plan). Optional: CAPTCHA with Cloudflare Turnstile. That needs the login page to send a `captchaToken`, so ask for the code change first.
3. **Authentication → Sessions** (Pro plan): "Time-box user sessions": 7 days. "Inactivity timeout": 24 hours. Tell the team they will sign in again weekly.
4. **Authentication → Rate Limits:** keep the hosted defaults (sign-ins about 30 per 5 minutes per IP, token verifications 30 per 5 minutes). Never copy the local values (1000).
5. **Authentication → Hooks** (once the code exists): point "Password verification attempt" and "MFA verification attempt" at the lockout function from SL5. Check that the plan includes these hooks.
6. **Authentication, URL and email:**
   - **URL Configuration:** Site URL `https://<app>`; Redirect URLs only `https://<app>/**`.
   - **Email Templates:** the invite and recovery templates from `supabase/templates/`.
   - **SMTP:** your own mail provider (go-live §2).
7. **Database → Extensions:** turn `pg_graphql` off if it is on; the app does not use GraphQL. Then **Settings → Data API → Exposed schemas:** `public` only (`graphql_public` only while pg_graphql stays on). Never `private`.
8. **Backups, keys and SSL:**
   - **Database → Backups:** Pro daily backups, and Point in Time Recovery on production.
   - **Settings → API Keys:** rotate staging's secret key (go-live §11(a)), then delete the old one.
   - **Settings → Database → SSL Configuration:** "Enforce SSL": on.

**Vercel** (open the project → Settings):

9. **Environment Variables:** for each variable below, click Edit, tick **Sensitive** (you must paste the value again) and set the environment to **Production** only. Preview gets its own test values or none, never production's.
   - `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `LINK_TOKEN_SECRET`, `VAULT_KEK_V1`
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`
   - `GOOGLE_CLIENT_SECRET`, `OUTREACH_GOOGLE_CLIENT_SECRET`, `ANTHROPIC_API_KEY`, `AUDIT_GOOGLE_API_KEY`
10. **Functions → Function Region:** **Portland, USA (West) – pdx1**, then redeploy. To check, `curl -I https://<app>/login` must show `X-Vercel-Id: …::pdx1::…`.
11. **Deployment Protection and team security:**
    - **Deployment Protection:** turn "Vercel Authentication" on, with **Standard Protection** (all preview deployments). Do not share protection-bypass links.
    - **Team → Security:** two-factor on for every member. Do the same on the Supabase and GitHub accounts.
12. **Firewall → Rules:**
    - Rate limit of 60 requests a minute per IP on `/api/hooks/*`, `/api/errors`, `/apply/*`, `/b/*`, `/p/*`, `/d/*`, `/c/*`, `/s/*`, `/i/*`, `/e/*`, `/pay/*`, `/partners/*`, `/u/*` and `/r/*`. go-live §6 already lists most of these.
    - **Bot Protection** on for `/apply/*` and `/b/*`.
13. **Logs:** keep project log access to Renan only (ruling FR57). If a log drain is added, send it only to a place with the same access.

## Cleanup

**Removed:**
- The three test members (`e2e-qa2-leaks-admin`, `-staff`, `-brute`) and their authenticator factors.
- 4 portal tokens, 1 `booking_confirms` row and 1 `booking_once` row.
- 30 `app_errors` rows and 8 `funding_intake_hits` rows.
- The one password-reset email in the local mail catcher.

**Checked afterwards:** 0 users, 0 error rows and 0 limit rows from this run remain.

**Left in place:** Supabase Auth's own audit-log rows for those sign-ins.

No demo record was changed. The harness, the saved payloads and the run log are in this agent's scratchpad only.

**Not checked:**
- Staging's Supabase and Vercel dashboards (outside look-only scope), so Renan's settings are recommendations, not verified current values.
- Hosted Auth's actual rate limits.
- The partner portal live; the demo has no partner program.
- Booking form bursts; they would create appointments.

**Risk to know:** the local Auth stack runs with test limits of 1000, so SL5's local results show that no lockout exists, not what the hosted limits are.

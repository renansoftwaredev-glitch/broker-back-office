# Task 89 part 5: security review of feat/automation-engine vs main (lane 2, 2026-10-14)

Scope: `git diff main...feat/lane2` after the step-0 rebase (= feat/automation-engine 17eb59b + Task 31 + Task 89): 326 files under
`src/` and `supabase/migrations/`, about 56,000 added lines. Method: the `security-review` skill's checklist (secrets, input validation,
SQL injection, authentication and authorization, XSS, CSRF, rate limiting, sensitive data, dependencies), run as targeted searches over
the diff and catalog queries on the lane-2 database after `db reset`. Not a line-by-line read of every file: each engine task already had
its own review; this pass looks for whole-branch patterns.

## Critical

None found.

## Important

**S1 (fixed, deca26c, migration 20261014035944_release_safety_fixes).** Task 89's own `POST /api/errors` takes reports without a session
(public link pages report too), and `app_error_record`'s caps (60 new rows a minute, 1,000 in all) were shared by both sources, so made-up
browser reports could fill them and crowd out the server's own errors until the daily trim. The caps and the trim now count each source on
its own. pgTAP `release_safety.test.sql` 24-25, 27-28 failed before the fix and pass after.

**S2 (fixed, a96d85f, migration 20261014041833_release_safety_stripe_refusal).** Found while checking Task 89's own webhook counting
against each route's answers: Stripe's routes answer **400** to a missing or wrong signature (Stripe's convention; Twilio answers 403,
Resend 401), so a wrong `STRIPE_WEBHOOK_SECRET` or `STRIPE_CONNECT_WEBHOOK_SECRET` (every real delivery refused) was never counted and
never raised "webhooks failing". For Stripe a 400 now counts; for the others a 400 stays an answered bad payload. pgTAP 33 failed before
the migration and passes after; go-live 11 (d) and the problem's "what to do" name Stripe's 400.

**Carry closed (d903979).** Test-only base-URL overrides were trusted in production (ledger l.695 M5, l.761 M1): `GHL_`, `GOOGLE_`,
`TWILIO_`, `RESEND_`, `STRIPE_` and `A2P_SITE_BASE_URL` now go through `testBase()`, which refuses in production (NODE_ENV or VERCEL_ENV)
anything but the vendor's own address, with a plain logged line naming the variable and a permanent step failure; the server logs every
such variable at start (instrumentation `register`).

## Minor (listed, not fixed here)

- **M1 Clickjacking headers on signed-in pages.** `next.config.ts` sets `X-Frame-Options`/`frame-ancestors` only on the link pages
  (`/p/`, `/d/`, `/s/`). The app's own pages can be framed. Supabase's cookies are `SameSite=Lax`, so a cross-site frame is not signed in
  and the impact is low. Fix: one header rule on `/:path*` (`X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`)
  placed before the link rules (the signing document keeps its `SAMEORIGIN`). Owner: Task 92 (polish) or a release task.
- **M2 No Content-Security-Policy (script-src) on app pages.** No `dangerouslySetInnerHTML` exists and React escapes output, so this is
  defence in depth. Owner: Task 92.
- **M3 A GET with a side effect.** `/clients/[clientId]/documents/[requestId]/signed` logs a vault open ("review") on GET. With Lax
  cookies, a cross-site link opened by a member whose MFA is under 5 minutes old logs an open they did not mean and downloads the file to
  their own browser (nothing leaves). Audit noise only. Fix: check `Sec-Fetch-Site: same-origin` or make it a POST form. The two other
  member download routes (voicemail, template PDF) have the same shape; only the signed copy logs an open.
- **M4 Health alert spoofing (final behaviour after fix rounds 1 and 2, EN185/EN186).** A webhook counts as refused only after its route
  has identified the provider account and a real signature check against that account's own secret failed; each account keeps its own
  streak, cleared only by its own accepted delivery. Unsigned posts, anonymous junk, another account's AccountSid and 503 "not set up yet"
  never count. **Twilio and Resend** cannot be raised from outside: a counted Twilio refusal needs the client's AccountSid plus its Messaging
  Service SID, a message id or its number; a Resend one needs the endpoint's public id and a timely signed post. **Stripe's can**: any post
  with a non-empty `stripe-signature` header to `/api/hooks/stripe/platform` or `/connect` fails `constructEvent` and counts (the endpoint is
  the account). Its "what to do" says how to tell: if Stripe's dashboard shows its own deliveries succeeding, the refused posts were not
  Stripe's. Failures inside the app (a 500 or a thrown error) count under the provider's `app` streak, cleared only by a 2xx answer. A
  problem alerts at most once every 6 hours per key (from its last alert), and every owner gets it. Residual: a forged Stripe episode can
  send one alert every 6 hours; the Vercel Firewall rule on `/api/hooks/*` (go-live section 6) limits it.
- **M5 Rate limiting.** No in-app rate limit on the public endpoints (`/api/hooks/*`, `/api/errors`, `/u/`, `/r/`, `/s/`, `/d/`, `/p/`);
  they rely on their signatures or tokens, body caps, database caps, and Vercel Firewall rules (go-live sections 6 and 11 (h)), which need
  a plan that offers them. Before production (Vercel Pro), add the rules.
- **M6 Dependencies.** `npm audit --omit=dev`: 7 high, all through the `shadcn` CLI (braces, fast-glob, ts-morph), which is listed under
  `dependencies` but never imported by the app. Fix: move `shadcn` to `devDependencies`. The branch adds `stripe` 23.0.0, `pdfjs-dist`
  6.3.289 (past CVE-2024-4367's fix) and `@pdfme/pdf-lib` 6.2.1; none has an advisory.
- **M7 Platform health is shown to every agency's owners.** `app_errors` and `health_problems` are platform rows, readable by an owner of
  any agency (one agency today). If the app ever hosts other agencies, limit both to the platform's own agency.
- **M8 The local health check can alert test agencies.** The real `health-check` job runs every 15 minutes on each local stack; a new
  problem (for example 403s from integration tests' forged Twilio posts) sends one alert to owners of any agency that has an alert client
  at that moment. No current test counts alerts on such an agency; watch for it if a test starts to.
- **M9 Staging copies hold personal data.** The pg_dump copies of go-live section 11 (e) sit in the Backups folder; the section says to keep
  them local, never send them and delete all but the last three.

## Checked and found as it should be

- **Secrets:** no key, token or password in the added code (searched for `sk_`, `rk_`, `whsec_`, AWS keys, private keys, literal
  passwords); `.env.local` and `.demo/login.md` are not tracked; every provider secret is in Vault or an environment variable; tests make
  their own keys.
- **SQL injection:** every `execute format(...)` uses `%I`/`%L` for names and values; the contact filter builder whitelists fields,
  operators and casts before it builds SQL; no PostgREST `.or()`/`.filter()` takes user text.
- **Authorization:** every public table has RLS and the policy verbs the schema tests pin; no public view; every `security definer`
  function sets `search_path`; no `private` function is executable by `anon`; the only `anon`-executable function is `proposal_view`
  (the public proposal link, main); every member-callable definer checks access (`enrollment_retry/skip/remove` through
  `private.enrollments_act`, which filters on `admin_client_ids()`); service-role code is held to the files `admin-client-guard.test.ts` lists.
- **Webhooks in:** Stripe events are verified on the raw, capped body with the endpoint's secret; Twilio's HMAC is checked under the
  client's own Auth Token after its AccountSid matches; Resend's Svix signature with a 5-minute window; inbound webhooks check their secret;
  every body is read with a byte cap.
- **SSRF:** outbound webhooks and the A2P website read go through the address guard in `src/lib/automation/net.ts` (private, loopback,
  link-local and reserved ranges refused, the socket pinned to the checked address, no redirects).
- **XSS / injection into other formats:** no `dangerouslySetInnerHTML`; TwiML and the signing email's HTML escape their text; other
  emails are plain text.
- **CSRF:** state changes are Server Actions (Next checks Origin against Host) or token-guarded public POSTs; unsubscribe never acts on a
  GET (mail scanners); OAuth callbacks consume a single-use state bound to the member's session and redirect only to the app's own paths.
- **Sensitive data:** logs carry codes and ids only (every route's catch logs `failureCode`); provider errors carry a code, never a body,
  URL or header; Task 89's error capture keeps no message, request, query, token or email (unit, integration and pgTAP tests).

# Task 92-13 review (security focus: EN285 proxy matcher)

- **Reviewed:** `feat/lane2p` e0e67101..e1e80a42 (lane 2 worktree at e1e80a42, equal to origin), `task-92-13-package.diff`, brief, report, plan §4, progress.md EN285/EN286.
- **Run by the reviewer:** `npx vitest run tests/unit/proxy-matcher.test.ts tests/unit/docs/go-live-lists.test.ts`: 2 files, 90/90 passed. The compiled proxy matcher from `.next/server/functions-config-manifest.json` was tested against 16 path variants. The `/api` order in `.next/routes-manifest.json` was read (build of 06:24, which includes `/api/[...rest]`). No Playwright. No dev server: the app on 3200 was not running, so no live HTTP probe.
- **Verdict:** Spec **met**. Quality **Approved**: 0 Critical, 0 Important, 2 Minor, 4 Nit. **EN285: keep.**

## 1. Every `/api` route without the proxy

Real-route coverage did not change. Before: the old matcher skipped `api/worker`, `api/engine`, `api/errors$`, `api/hooks/` and `api/vault/dispose`, so only `/api/shell` and the two OAuth callbacks went through. After: the same three go through. Only the addresses with no route changed. They now reach the catch-all, where before they got a 307 to `/login` (or, under `/api/hooks/`, Next's not-found page).

| Route | Proxy | How it guards itself |
| --- | --- | --- |
| `/api/[...rest]` | skip | Public by design: a fixed 404 JSON, `no-store`, reads nothing |
| `/api/engine`, `/api/worker`, `/api/vault/dispose` | skip (as before) | `Authorization: Bearer <WORKER_SECRET>`, compared as SHA-256 digests with `timingSafeEqual` (`src/lib/sync/worker.ts:54`); 500 when the secret is unset; GET answers 405 |
| `/api/errors` | skip (as before) | Public by design: same-origin `Origin` check, no personal data, a cap of 1,000 browser rows; the Firewall rule is the rate limit |
| `/api/hooks/authorizenet/[hookKey]` | skip (as before) | Random per-connection key, then `X-ANET-Signature` HMAC with that connection's Signature Key (shape checked before Vault) |
| `/api/hooks/calendly/[hookKey]` | skip (as before) | Random key, then `Calendly-Webhook-Signature`: timestamp within 3 min and HMAC compared in constant time |
| `/api/hooks/in/[publicId]` | skip (as before) | Public id, then the endpoint's key or Standard Webhooks signature; 503 lockout after refused posts |
| `/api/hooks/resend/[publicId]` | skip (as before) | Svix signature with the endpoint's own secret |
| `/api/hooks/stripe/{platform,connect}/[hookKey]` | skip (as before) | `STRIPE_WEBHOOK_PATH_KEY` (404 otherwise), then `stripe.webhooks.constructEvent` on the raw body |
| `/api/hooks/twilio/{inbound,status}`, `/api/hooks/twilio/voice/[step]` | skip (as before) | `X-Twilio-Signature` HMAC under the client's own Auth Token (403 otherwise) |
| `/api/shell` | **through** | The proxy (`getClaims` plus the aal2 redirect), and in the handler: same-origin `Origin` check, then `begin()` → `getUser()` ("Sign in to continue." → 403). Every read is security-invoker under RLS (`accessible_client_ids`, aal2) |
| `/api/oauth/google/callback`, `/api/oauth/stripe/callback` | **through** | The proxy, and in the handler: `getUser()` (303 to `/login` otherwise), then `oauth_state_consume`: a security-definer function bound to `auth.uid()`, single use, 10 minutes, `aal = 'aal2'`, client admin |

No route relies on the proxy alone. The three that go through it check the session themselves too, and RLS/SQL enforce aal2. That follows the Next 16 proxy guide (`proxy.md`, "Execution order": "Always verify authentication and authorization inside each [handler] rather than relying on Proxy alone").

## 2. What the proxy did for `/api`

`src/proxy.ts` does two things: it refreshes the session cookie (`getClaims`, `setAll`), and it redirects to `/login`, `/mfa` or `/mfa/enroll`. It sets no security headers: CSP and `X-Frame-Options` come from `next.config.ts` `headers()` on `/:path*`, which Next applies before the proxy and whether or not it runs. It sets no nonce: the CSP uses `'unsafe-inline'`, a ponytail in the config. It has no rate limit and no logging. For the routes that skip it, nothing is lost: none of them carries a member session, and all of them skipped it before. The three session routes keep the cookie refresh.

**Path variants (compiled matcher, from the build):**
- Gated: `/api/shell`, both callbacks, `/api`, `/API/shell`, `/_next/data/x/api/shell.json`.
- Skipped: `/api/shell/`, `/api/oauth/google/callback/`, `/api//shell`, `/api/shell;x`, `/api/shell.json`, `/api/%73hell`.

These skips are harmless:
- Next's router answers a trailing slash and `//` with a redirect before the proxy runs.
- For `%`-encoded paths, `resolve-routes.js:343-350` runs the proxy when the matcher matches **either** the raw or the decoded pathname. So `/api/%73hell` still runs the proxy on `next start` and `next dev`. Vercel's own router was not checked, but the handlers guard themselves anyway.

## 3. Does the route-list test catch a new route?

Partly. Adding `src/app/api/<x>/route.ts` changes the scanned list, so `toEqual(Object.keys(API_ROUTES))` fails until the route is listed. Listing it as `true` without changing the matcher fails the `gated()` check. That makes the decision forced, as the report claims. Two gaps remain (Minor 1):
- Only files named exactly `route.ts` under `src/app/api` are scanned.
- The app has top-level route groups `(app)`, `(auth)` and `(public)`. A file at `src/app/(public)/api/x/route.ts`, or `src/app/api/x/route.tsx` / `route.js`, would serve `/api/x`, skip the proxy, and not fail the test. None exists today.

## 4. Catch-all precedence; `[...rest]` or `[[...rest]]`

**Precedence:**
- Next's own documentation states the order: proxy, then filesystem routes, then dynamic routes (`proxy.md`, "Execution order"). Inside the dynamic routes, `sorted-routes.js` `_smoosh` puts static children first, then `[slug]`, then `[...rest]`, then `[[...rest]]`.
- The built `routes-manifest.json` confirms it. `/api/[...rest]` is the last `/api` dynamic route, after `authorizenet`, `calendly`, `in`, `resend`, `stripe/connect`, `stripe/platform` and `twilio/voice/[step]`. The other nine `/api` routes are static and match first.
- There is no root-level dynamic route.
- A deeper path than a dynamic route takes, such as `/api/hooks/calendly/k/extra`, falls to the catch-all. That is the intended 404.
- A wrong method on a real route gets that route's 405, not the catch-all.

**`[[...rest]]`:** it would also match `/api`. But the matcher's `api/` needs the slash, so `/api` with no session would still get 307 to `/login`. Covering `/api` needs both `[[...rest]]` and `api(?:/(?!…)|$)` in the matcher. No provider posts to bare `/api`, so keep `[...rest]` (Nit 3).

## 5. HEAD and OPTIONS

The catch-all answers only for paths that no real route matches. Real routes keep Next's automatic OPTIONS (204 with `Allow`) and their own methods. No route sets CORS headers (`Access-Control` appears nowhere in `src`). `/api/shell` and `/api/errors` are same-origin only, and the webhooks are server to server, so no browser sends a preflight to them. Nothing breaks.

## Docs

- **Cron list (C135):** 23 rows equal the migrations, newest `cron.schedule` per name. The drift test passes. The six added rows were checked against their migrations (`state-deadlines` 20261014112206, `invoice-late-fees` and `recurring-invoices` 20261015112610/12, `results-emails` 20261015125258, `estimate-expiry` 20261015160232, `subscription-reminders` 20261015162210). `engine-tick`'s CASE schedule is the only non-literal. No `cron.unschedule` and no `alter_job` in any migration. None of the ten Release 5 migrations schedules a job.
- **Stripe events (C136):**
  - Platform: the 7 events equal `platform.ts`'s switch.
  - Connect: the 17 events equal `CONNECT_EVENTS`. Every event `payments/providers/stripe.ts` acts on is in that list, including `customer.subscription.paused` and `.resumed`. `payment_intent.*` and `charge.dispute.closed` are accepted and ignored, as before.
  - The doc and the test agree.
- **Firewall paths:** `/e/*` and `/pay/*` were already there, as the report says (the plan called them missing). `/i/*`, `/s/*` and `/partners/*` are added. The 10,000-link reset matches `src/lib/rate-limit.ts:21-22`, which `/pay/` and estimates share.
- **Plan §4:** every line is present. Stripe (3 paths, 5 events, EN230). Authorize.net (C1, C4, C7 with BOM/void/refund, the 24-hour Transaction Key note). The click-throughs (Make/n8n/Google Ads, Calendly `t`/C80/card wording, Twilio ×4, GoHighLevel). Redirect URLs (already there). `EST-` (matches `payment_settings_estimate_prefix_own`). `state-deadlines` Health, the new cron jobs, `seed:packs`. `x-forwarded-for`, the production key, the staging rotation. Realtime for Conversations and `pdx1`.
- **Release 5 stub:**
  - Accurate: there are ten migrations after Release 4's last, `20261016175539_invoice_carries`.
  - `20261016214710` really calls `private.inbound_message_activities_backfill()` inside the migration.
  - `20261017082209` drops `workflows.folder` and `private.workflow_folders_from_labels()`.
  - No new jobs.
  - The C137 "POST answered 200" claim matches Release 4 step 11 (staging, `X-Matched-Path: /_not-found`).
- **Secrets:** none. Added lines hold only placeholders (`<WORKER_SECRET>`, `whsec_…`, `ca_…`, `<STRIPE_WEBHOOK_PATH_KEY>`). There is no project ref and no key-like string; the scan's only matches were GoHighLevel help-centre article numbers.
- **C102:** the base doc held 43 SKIP rows, not the brief's 50. 32 rows were re-marked (31 R8 plus P10 R7) and 11 kept = 43. EN286 covers E8 and I12.

## Findings

### Minor

1. **The route-list test misses `/api` routes outside `src/app/api/**/route.ts`** (`tests/unit/proxy-matcher.test.ts:1119-1126`). With the matcher now letting every `api/…` path skip the proxy, a route in a route group (`src/app/(public)/api/x/route.ts`) or a `route.tsx`/`route.js` file would skip the session check with no test failure. Fix: walk `src/app` for `route.(ts|tsx|js|jsx)`, drop `(group)` and `@slot` segments, and keep the URLs that start with `/api`. Today every handler guards itself, so nothing is exposed.
2. **The C34 hosting line names only the partner portal** (`docs/go-live.md:225`). `src/lib/connectors/invites.ts:107` also counts the `/c/` dead-link limit ("Too many tries" after 120 a minute) by `x-forwarded-for`, then `x-real-ip`, then one shared `unknown` bucket. `src/app/(public)/d/[token]/authorizations/route.ts:29` records the IP from the same header (null without it). Add both to the line.

### Nit

3. **The go-live §6 C137 check proves only the skip side on Vercel** (`docs/go-live.md:209`). Add `curl.exe -i -X POST https://<app>/api/shell` with no session → `307` to `/login`. That proves the nested lookahead still gates the session routes on Vercel's router (report concern 3).
4. **The e2e proves precedence for static routes only** (`/api/engine`, `/api/shell`). Add one dynamic hook probe whose answer differs from the catch-all, for example `GET /api/hooks/in/x` → `405 {"error":"Method not allowed"}` (`route.ts:91`). The build manifest already proves the order.
5. **Bare `/api` is still gated:** 307 to `/login` with no session; signed in, Next's not-found page, which answered 200 to a POST on Vercel. Keep `[...rest]`, because `[[...rest]]` alone would not change the no-session answer. Optionally pin `/api` in the matcher test's "goes through" list so the behaviour is deliberate.
6. **The report does not say the brief's "50 SKIP rows" was wrong;** the base doc held 43. No change needed, only a note for the ledger.

## EN285

**Keep.**
- The narrowed matcher changes nothing for the real routes: the same three are gated, and the rest skip it as before.
- Every route authenticates itself, and the proxy carries no headers, limits or logs.
- Next runs the proxy on raw or decoded matches.
- The route-list test forces a decision for new routes under `src/app/api`. Minor 1 closes the route-group gap.
- The cost stays as the ruling states: a new session route needs a matcher entry.

## Re-review: fix round 1 (71731496)

- **Scope:** `git diff e1e80a42..71731496`, 3 files: `docs/go-live.md`, `tests/e2e/api-not-found.spec.ts`, `tests/unit/proxy-matcher.test.ts`. The lane 2 worktree equals 71731496 for `src`, `tests` and `docs`.
- **Run by the reviewer:** `npx vitest run tests/unit/proxy-matcher.test.ts tests/unit/docs`: 4 files, 98/98 passed. Unit only.
- **The new test's pipeline, run on synthetic plants (no file written to the worktree).** Scratch script `plant-sim.cjs` ran the same pipeline on the real `src/app` listing, which gives 17 `/api` routes, equal to the 17 `API_ROUTES` keys. Each plant then added an address that `API_ROUTES` lacks, so the `toEqual` would fail:

| Planted file | Address it added |
| --- | --- |
| `(public)/api/planted/route.ts` | `/api/planted` |
| `(app)/(inner)/api/y/route.jsx` | `/api/y` |
| `api/route.js` | `/api` |
| `api/x/route.tsx` | `/api/x` |
| `@modal/api/z/route.ts` | `/api/z` |
| `(public)/apiish/route.ts` | ignored, correctly |

### Each item

| Item | Verdict | Evidence |
| --- | --- | --- |
| M1 | Fixed | The test walks all of `src/app` for `route.(ts\|tsx\|js\|jsx)`, drops `(group)` and `@slot` segments, and keeps `/api` and `/api/…`. The plants above show it fails on a grouped route. The implementer's own plant check agrees: the old test 87/87, the new one failed. A `_private` folder would be counted wrongly, but that only makes the test fail, which is the safe side. |
| M2 | Fixed | `docs/go-live.md:225-230` names the three readers. Each matches the code: `src/lib/partners/auth.ts:64`; `src/lib/connectors/invites.ts:107` (then `x-real-ip`, then `unknown`); `src/app/(public)/d/[token]/authorizations/route.ts:29` (null without the header). |
| N3 | Fixed | `docs/go-live.md:209` adds `POST /api/shell` with no session → `307` to `/login`. It matches the proxy: `NextResponse.redirect` defaults to 307, and the matcher gates `/api/shell`. |
| N4 | Fixed | The e2e adds `GET /api/hooks/in/x` → `405 {"error":"Method not allowed"}`, the route's own unconditional GET (`route.ts:91-92`), which the catch-all cannot give. |
| N5 | Fixed | `/api` is pinned in "goes through the proxy". The compiled matcher from the build agrees (`/api` → proxy). |
| N6 | Fixed | The report explains the 50 vs 43: the brief counted lines that contain "SKIP". It agrees with my count of the base doc's rows (43). |

### Regressions

None found:
- The matcher and the routes are unchanged (no `src` change).
- The go-live edits sit in §6, outside the slices the doc-list test reads (11 (b) and 11 (d)), and that test passes.
- The e2e probe path skips the proxy, so its answer does not depend on a session.

**Verdict: Approved.** 0 Critical, 0 Important, 0 Minor, 0 Nit.

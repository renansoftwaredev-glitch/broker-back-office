VERDICT: CHANGES REQUIRED

# Task QF-4 review: QA-2 round 1, browser hardening, speed and volume (lane 2)

Reviewer: fresh, read-only. Branch `feat/lane2-qf4`, range `222c4a5d..66acecba` (12 commits), head checked out in lane 2 at `66acecba`.

Two Important items block approval. Both are small fixes. The CSP, the migration and the volume work are sound. The gate is also still
incomplete (the report says so), so approval needs that finished as well.

## Critical

None.

## Important

### I1. The session cookie still lasts 400 days. SL2's 7 days is not delivered.

- **Where:** `src/lib/supabase/cookie-options.ts`, used by `src/proxy.ts`, `src/lib/supabase/server.ts` and `src/lib/supabase/browser.ts`.
- **What is wrong:** `@supabase/ssr` 0.12.7 throws away the caller's `maxAge`. In
  `node_modules/@supabase/ssr/dist/{main,module}/cookies.js` (both the browser path, about line 223, and `applyServerStorage`, about line
  463) it builds `{ ...DEFAULT_COOKIE_OPTIONS, ...cookieOptions, maxAge: DEFAULT_COOKIE_OPTIONS.maxAge }`. The default is
  `400 * 24 * 60 * 60`. `sameSite` and `secure` do get through; `maxAge` never does.
- **Proof:** I ran the library's own storage code with `cookieOptions: { sameSite: "lax", maxAge: 604800, secure: true }`. Both the
  browser path and the server path wrote `{"path":"/","sameSite":"lax","httpOnly":false,"maxAge":34560000,"secure":true}`. 34,560,000
  seconds is 400 days.
- **Why the tests pass:** `proxy-csp.test.ts` and `supabase-cookies.test.ts` mock `@supabase/ssr` and only check the options object passed
  in. No test looks at the cookie the library writes. The comment in `cookie-options.ts` ("7 days (it was @supabase/ssr's 400)") and the
  report's item 2 are therefore wrong.
- **Failure case:** a member signs in on a shared computer and never comes back. The refresh-token cookie stays in that browser for 400
  days, not 7.
- **Fix:** set the lifetime where the cookie is written.
  - Proxy and server client: in each `setAll`, write `{ ...options, maxAge: options.maxAge === 0 ? 0 : WEEK }`. Keep `0` so sign-out and
    chunk removal still delete.
  - Browser client: pass `cookies: { getAll, setAll }` built on `parseCookieHeader` and `serializeCookieHeader` (both exported by
    `@supabase/ssr`), with the same rule.
  - Drop `maxAge` from `sessionCookie()` so nobody thinks it works there.
  - Test against the real library, not a mock. A unit test that drives a real `createServerClient` or `createStorageFromOptions` and reads
    the options handed to `setAll` is enough. It must fail on today's code.

### I2. Ruling EN783: the booking pay page needs `https://buy.stripe.com` in its form-action. `checkout.stripe.com` is the wrong host.

- **Where:** `src/lib/csp.ts`, `/b/pay/<token>` (`src/app/(public)/b/pay/[token]/page.tsx`, `PayForm`, `payDeposit` in
  `src/lib/booking/actions.ts`).
- **What is wrong:** `payDeposit` calls `redirect(outcome.url)`. For Stripe, that URL is a Payment Link, not a Checkout Session.
  `stripeProvider.createLink` calls `paymentLinks.create` and returns `link.url`. With JavaScript, Next turns the action's redirect into a
  plain navigation, so form-action does not apply. Without JavaScript, or on a tap before hydration on a slow phone, the form posts
  natively. The server answers 303 to Stripe, and Chromium checks form-action on that redirect. This is the same mechanism the gate saw on
  `/c/<token>/start`. The policy says `form-action 'self'`, so Chromium blocks the payment. QF-4 introduced this; there was no form-action
  before.
- **What Stripe documents:**
  - The Payment Link object's `url` example is `https://buy.stripe.com/test_…`.
  - `submit_type` `auto` (the default; our code does not set it) uses `pay`, and "URLs use the `buy.stripe.com` hostname"
    (docs.stripe.com/api/payment-link/object).
  - I fetched that example link. It served Stripe's checkout page from `buy.stripe.com` with no redirect to another host. So
    `checkout.stripe.com` is not on this path.
  - The Authorize.net branch redirects to our own `/pay/<token>` (`appUrl`), which `'self'` already covers.
- **Fix:** give `/b/pay/` (and only that page) `form-action 'self' https://buy.stripe.com`. Add a `csp.test` case for it. Note this limit
  in a code comment: a connected account with its own Stripe custom domain gets links on that domain. The Connect table in
  docs.stripe.com/payments/checkout/custom-domains says direct charges, which we use (`stripeAccount`), use the connected account's
  domain. That domain cannot be listed in advance, so a no-JavaScript click stays blocked for that account. Clicks with JavaScript still
  work.

## Before approval (not code findings)

The gate is incomplete, as the report says. Still to run:

- the rest of the e2e suite from `navigation.spec` on;
- `connect-invites.spec` and `funding-money.spec` alone;
- the production CSP and prefetch check in Chromium, Firefox and WebKit, after the partners, pay-icon and invite fixes;
- the `curl -I` header checks;
- `demo:seed` and `demo:reset`, twice.

Run them after I1 and I2 land.

## Minor (do not block)

1. **Pages that skip the proxy now have no CSP at all.**
   - The matcher still skips any path ending in `.png`, `.svg` and so on, plus `/pay` and everything under it.
   - A missing file such as `/x.png`, or `/pay/abc/def`, renders the app's HTML 404 page.
   - Before QF-4 the config gave every path a policy. Now that 404 page has none.
   - I found no injection point on it, so this is low risk. Accept it, or narrow the exclusion to the real static folders
     (`_next/static`, `_next/image`, `brand/`, `favicon.ico`, `apple-icon.png`, the manifest).
2. **`/u/` and `/r/` get the app policy with the dialer's Twilio hosts.** They are link pages: add `u|r` to `LINK` in `csp.ts`.
3. **A stale contacts cursor shows an empty list.**
   - If the contact named in `after=` or `before=` is deleted, `search_contacts` finds no cursor row and returns nothing.
   - The page then shows an empty list with no Previous link.
   - Fall back to the first page when the cursor is not found, or show a "Back to the first page" link.
4. **Board "Show more" can skip a card after a move.**
   - Say a column has had Show more used, and then a card moves into it. After the refresh, the server's newest 20 shift by one.
   - The card that drops out of those 20 is not in `older`, and Show more starts below the oldest loaded card. That card is then never
     shown, and the button stays.
   - Example: column shows 100..81, Show more loads 80..61, a card moves in, the refresh shows the new card and 100..82. Card 81 is lost.
   - A reload fixes it. Simplest fix: on a new `saved`, keep the previous `saved` cards of that pipeline in `older`.
5. **Connect invite redirect chains are only checked on the first hop.**
   - Chromium checks form-action on every redirect of a form post.
   - The code shows the first hops: `accounts.google.com` (googleUrl) and `connect.stripe.com/oauth/authorize`.
   - I could not check Stripe's or Google's later hops without real client ids: a test request with a fake id answered 400.
   - Check the real invite in Chromium on staging once before release.
6. **Pre-hydration clicks on app-page Connect buttons.** `connections.ts`, `my-calendar.ts` and `sending.ts` also `redirect()` off-site
   from server actions. A click before hydration on a full page load would be blocked the same way. This is rare, because app pages are
   usually reached by client navigation. No change asked.
7. **Logging from the proxy.** `inviteForms()` calls `testBase` on every `/c/` request. In a misconfigured production it logs one error
   per page view. That is acceptable, because the connect fails anyway.
8. **Indexes at larger volume.**
   - Both new indexes are created without `concurrently`. That is fine before launch.
   - The deals list's keyset (`client_id, pipeline_id`, ordered by `id`) still sorts. At large volume, an index on
     `(pipeline_id, id desc)` would help.
9. **Segment lists still page by offset.** The reason given is sound: `contacts_in_segment` builds the whole set first. It is not capped.
10. **RowLink prefetches on hover only.** Keyboard users get no prefetch. An `onFocus` that sets `active` would match it. Optional.

## Rulings on the report's concerns

1. **The gate is incomplete.** Required before approval; see above.
2. **Existing users' HttpOnly `theme` cookies.**
   - Accept. There are no production users.
   - The server's next `Set-Cookie` replaces the old cookie.
3. **zod's `__zod_globalConfig`.** Accept.
   - zod is pinned exactly (`"zod": "4.6.7"`).
   - In 4.6.7 the global name is in `v4/core/core.js:135`, and `allowsEval` skips its probe under jitless (`util.js:218`).
   - `zod-jitless.test` pins both the name and the "no `Function` call" behaviour.
   - `Object.assign` writes into the same object even if zod loaded first. Only a schema built before `instrumentation-client` runs would
     be affected, and Next runs that file first.
4. **The booking pay page without JavaScript.** Ruled in I2: add `https://buy.stripe.com`, not `checkout.stripe.com`.
5. **The Funding HQ route-stop circle overflows at 4 digits.** A design question; send it to the design backlog. It does not block.
6. **`funding-money.spec`'s duplicate `id="title"`.** Not QF-4's doing: neither file is in the diff. Run it alone. If it fails twice,
   it is a QF-2 follow-up.
7. **The proxy now runs on public and auth pages.** Accept under EN782. It makes no network call there, only the nonce.
8. **`p_page` is gone.** Accept. A grep of `src`, `scripts`, `tests` and `supabase` finds no caller of the old signature. Ship the
   migration and the app together.
9. **Files outside the listed scope.** Each one is needed by its item.
   - QF-3's files are untouched, except the one import line in `src/app/api/errors/route.ts`. The origin check is unchanged.
   - `bulk-send-form`, `contact-picker`, `dialer` and `test-run` only drop the old `0` page argument. They now get newest-first results,
     which is fine.

## What I checked

**CSP and headers**

- The nonce: 16 bytes from `crypto.getRandomValues`, fresh on every request (unit test). It goes into the response policy and into the
  request's `content-security-policy` and `x-nonce`, as the Next 16.4.2 CSP guide says.
- `script-src` is `'self' 'nonce-…' 'strict-dynamic'`, plus `'unsafe-eval'` only when `NODE_ENV` is `development`. No `'unsafe-inline'` in
  `script-src` on any page kind.
- The only inline scripts in `src` are the theme script (it has the nonce) and the pay route's script (its own nonce).
- Every proxied page renders per request, so Next can nonce its own scripts. There is no `cacheComponents`.
- `form-action` hosts match the connector code exactly:
  - `anetFormUrl()` comes from `hosts()` in `authorizenet.ts`;
  - `googleUrl` comes from `GOOGLE_BASE_URL` via `testBase`;
  - Stripe Connect is `connect.stripe.com`;
  - there are no wildcards.
- The pay route's own policy: `default-src 'none'`, nonce'd style and script, `img-src 'self'`, `form-action 'self'` plus the Authorize.net
  host, `base-uri 'none'`.
- The `/api` policy comes from the config. The signer's PDF keeps `frame-ancestors 'self'`. nosniff and the referrer policy are set on
  every path; `/pay` keeps `no-referrer`.
- `/u/` writes its own HTML through the proxy and gets a policy.
- `NO_SESSION` equals the old matcher's exclusions, so no page lost its session check.

**Cookies**

- I traced `@supabase/ssr` 0.12.7's merge (I1). `secure` and `sameSite` reach the cookie.
- `x-forwarded-proto` and `nextUrl.protocol` agree for `next start` and Vercel.
- Every `createBrowserSupabase()` call runs in an effect or a handler, never during server render, so `location` is safe.
- Sign-out removes with `maxAge: 0` and the same path.

**Migration**

- All four functions are `security invoker` with `search_path = ''`, revoked from public and anon, and granted to authenticated.
- No dynamic SQL. The LIKE escaping is unchanged.
- The `search_contacts` body is identical to `20261015130447` apart from the order and the keyset.
- A cursor from another client reads nothing.
- Ties: the pgTAP fixture's contacts share one `created_at`, so the `id` tie-break is exercised. The row comparison matches the index
  order.
- With the planner pushed to use indexes, EXPLAIN on the lane 2 database (read-only) shows `contacts_newest_idx` used as an index condition
  for the row comparison, in both directions. The planner's own choice at this tiny size is not meaningful.
- `pipeline_board_cards` returns a null contact for a contact the member cannot read.

**Correctness**

- Board totals: SQL plus `boardTotals`. Moves are cleared on refresh, and the answered moves of older cards are kept.
- Show more uses a keyset on `id`.
- Deals-list and contacts paging both ways, including the page-number logic and the `before` page that reaches the newest.
- `count_contacts` caps at 10,001. The search box keeps its cursor stack.
- QF-2's tag filter and `client_tags_in_use` are unchanged.
- RowLink renders the same `<a>`; its prefetch toggle is exactly the docs' "Hover-triggered prefetch".
- The theme script sits in `<head>`, reads only `theme=dark`, and its value is never echoed.
- m1: one shared `refreshedList`, cleared once per list. m2: the `beforeAll` and `afterAll` deletes.

**Tests**

- I read the assertions of `csp.test`, `proxy-csp.test`, `supabase-cookies.test`, `root-layout.test`, `row-link.test`,
  `zod-jitless.test`, pgTAP `deals_at_volume` and `search_contacts`, the pay integration test, and `volume.spec`.
- I ran 10 touched unit files in lane 2: 192 of 192 passed.

## What I did not check

- No e2e, no Playwright, no production build. So I did not see zod leave the first-load chunks, the browsers' CSP consoles, or real
  header output. Lane 2's `.next` is a dev build.
- No `npx tsc`; the report's clean typecheck is taken as given.
- The real Google and Stripe redirect chains past their first hop (Minor 5).
- Accessibility in a screen reader. I only read the markup: the same anchors, the "Show more of <stage>" name, and the `sr-only` texts.
- Screenshots.

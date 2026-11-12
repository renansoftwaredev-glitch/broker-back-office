# Task QF-4 report: QA-2 round 1, browser hardening, speed and volume (lane 2)

**Status: BLOCKED (gate).** All 11 items are built, tested failing first and committed. The gate is partly run: a game (VALORANT, 3 to 5
cores) ran from about 15:20 to 18:51 UTC and again from about 20:15 UTC, so the rest of the gate was stopped and the lock released at 21:29
UTC. What remains is listed under "Gate" below.

Branch `feat/lane2-qf4` (lane 2), base `222c4a5d`, head `66acecba`, pushed to `origin/feat/lane2-qf4` (fast-forward only). Package:
`task-qf4-package.diff` (base..head, `.superpowers` and `.claude` excluded, 252 KB).

## Commits (oldest first)

- `6f52d009` test(security): QF-4 failing first: a nonce per request on every page, the session cookie's options, nosniff and the referrer policy, the pay page's own policy
- `50af100e` fix(security): QF-4 SL1 and SL6: a script nonce per request on every page, the session cookie Lax for 7 days and Secure over https, nosniff, the referrer policy and form-action
- `a0e8a32b` test(qf4): failing first: theme before paint, zod off the client, hover prefetch, deals and contacts at volume, the deals list on a phone, thousands separators, one refresh for two sidebars
- `b0b80565` fix(shell): QF-4 P9, P7, SC10, P2 and m1: the theme before the first paint, zod out of every page, rows prefetch on hover, one refresh for two sidebars
- `903a3622` fix(volume): QF-4 SC1, SC3, SC4, SC9 and SC11: deals totals from SQL with 20 cards a column and Show more, the deals list paged at 50 and stacked on a phone, contacts newest first by keyset with a total, thousands separators
- `331d7ac5` test(security): QF-4 failing first in a production build: no eval on the partners pages, the pay page's tab icon in Firefox
- `94fe3431` fix(security): QF-4 SL1 in a production build: the partner forms no longer bring node:crypto's stand-in and its eval check, the pay page allows the app's own images
- `de50ae91` test(volume): QF-4 failing first: Funding HQ's route stops keep the thousands separator; the phase board keeps an older file past 500 deals
- `1d21404c` fix(volume): QF-4 SC11: Funding HQ's route stops write their counts with thousands separators
- `ed871791` test(contacts): QF-4 the contact edit step waits for the contact's address after the click
- `cc9d4f92` test(security): QF-4 failing first: a connect invite's page may post on to Google's and Stripe's sign-in pages
- `66acecba` fix(security): QF-4 SL6: the connect invite's form may go on to the provider's sign-in page

## Items, evidence and failing-first evidence

### 1. SL1, the CSP nonce

- `src/lib/csp.ts` builds each page kind's policy. `src/proxy.ts` makes a 128-bit nonce per request and puts it in the response's policy
  and in the request the page renders from (`content-security-policy`, `x-nonce`). The root layout reads `x-nonce`.
- `script-src 'self' 'nonce-…' 'strict-dynamic'`, plus `'unsafe-eval'` under `next dev` only. No `'unsafe-inline'` in `script-src`
  (style-src keeps it). `frame-ancestors` stays last.
- The app and auth pages keep the dialer's Twilio hosts; link pages do not. `/d/` keeps `object-src 'self' blob:`; a calendar's own
  booking page keeps `frame-ancestors *`.
- Every public link page gets the nonce: `/p/ /d/ /s/ /i/ /e/ /c/ /partners/ /apply/ /b/`, plus `/u/`, `/r/` and `/auth/confirm`.
  `NO_SESSION` pages pass the proxy for the nonce only, with no cookie read and no session check.
- Not pages: `/s/<token>/document` (the signer's PDF) keeps the config's `frame-ancestors 'self'`. `/api` gets the config's
  `default-src 'none'; frame-ancestors 'none'`.
- `/pay/<token>` is a route that writes its own HTML and skips the proxy as before. It now sends its own policy with a nonce per answer:
  `default-src 'none'; script-src 'nonce-…'; style-src 'nonce-…'; img-src 'self'; form-action 'self' <anetFormUrl origin>;
  base-uri 'none'; frame-ancestors 'none'`. No page was left without a nonce.
- **EN782:** every route renders per request. The production build lists no static (`○`) route. `/login` stays dynamic, and no
  `'unsafe-inline'` was kept to cache it.
- **Found by the production check and fixed:**
  - The partners pages shipped `node:crypto`'s browser stand-in (crypto-browserify, util, vm: a 442 KB chunk), because the client partner
    forms imported constants from `partners/auth.ts`. Its start-up check tries eval, which the policy refuses in Chromium and Firefox. The
    constants moved to `partners/kinds.ts`, which `auth.ts` re-exports.
  - Firefox refused the pay page's tab icon under `default-src 'none'`, so `img-src 'self'` was added.
- **Failing first:**
  - Unit on the old code: 5 files failed, 81 of 115 tests (no `csp.ts`, no policy header, no `NO_SESSION`).
  - Pay-page integration test: failed with no nonce, then again with no `img-src`.
  - Production run 1 in 3 browsers: 7 failed, 8 passed. Two were real (the partners eval, the pay icon). Two were test errors: Firefox's
    X-Frame-Options warning was counted as a refusal (now only error lines count), and the hover check was too strict.
- **Not yet re-run:** the production check after these fixes. See Gate.

### 2. SL1, the cookie

- `src/lib/supabase/cookie-options.ts`: `{ sameSite: "lax", maxAge: 604800, secure: https }`.
  - Proxy: `nextUrl.protocol`.
  - Server client: `x-forwarded-proto`, read as Next reads it.
  - Browser client: `location.protocol`.
- HttpOnly stays off.
- Failing first: `proxy-csp.test` and `supabase-cookies.test` (cookieOptions undefined). Local http e2e works: every spec run on http
  passed sign-in.

### 3. SL6, the headers

- Every page and route sends `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. The link pages keep
  their stricter referrer policy. A `/pay/:token` rule keeps its `no-referrer`, because a config header wins over a route's own.
- `form-action 'self'` is on every page.
  - The pay page adds only `anetFormUrl()`'s host: `https://accept.authorize.net`, or `https://test.authorize.net` in the sandbox, taken
    from `authorizenet.ts` `hosts()`.
  - The gate's e2e found one more: the connect invite's "Continue to Google" posts to `/c/<token>/start`, which answers 303 to Google, and
    Chromium holds that redirect to `form-action`. The `/c/` pages now add exactly what `INVITE_STARTERS` send to: Google's sign-in
    origin (GOOGLE_BASE_URL's stand-in outside production) and `https://connect.stripe.com`. Failing first: `csp.test`.
  - No other app or public form posts to a route that redirects off-site (grep of every `method="post" action=`).
- Failing first: `next-config.test`.
- `curl -I` on a production build: not yet run. See Gate.

### 4. P2, hover prefetch

- `src/components/row-link.tsx`: `prefetch={active ? null : false}`, turned on at the first `onMouseEnter`.
- Used by: the contacts table, the deal board's cards, the deals list (the deal and its contact), the conversation list, tasks (client,
  contact, deal, Replies, Knowledge; `APP_LINK` keeps AppLink's look) and lenders. The sidebar keeps plain `Link`.
- Failing first: `row-link.test` (no component, then callers not wired).
- Production run 1, all three browsers, `/clients/<id>/contacts` at 1440 px with 30 contacts, 8 s after load: 0 row prefetches, and the
  menu still prefetched. QA-2 counted 13 row prefetches out of 49 before. A hover then asks for that row (2 requests: Next's tree and data).
- Side effect: a click on a row is no longer prefetched, so `clients-contacts.spec` had to wait for the URL (`ed871791`; it failed twice
  alone before that fix, 10/10 after).

### 5. P7 and SC10, zod out of the browser

- `browserSchema` and `browserReport` are now in `src/lib/monitoring/browser-report.ts` (`import "server-only"`), imported only by
  `/api/errors`: one import line, origin check untouched (QF-3's).
- No page's first chunks carry zod: the login page's `rootMainFiles` no longer include it.
- zod still ships in one chunk (`11rhfcsrd26tk.js`) on pages whose forms use it (contact, deal, conversations, funding apply, reviews,
  documents, several settings pages, workflows).
  - `src/instrumentation-client.ts` sets zod's own settings global `__zod_globalConfig` to jitless before zod loads, so zod never tries
    eval. `z.config()` there would bring zod back to every page.
  - `zod-jitless.test` pins the global's name and that zod's first schema never calls `Function`.
  - csp.spec no longer sets eval refusals aside.
- Failing first: `scrub.test` (module missing), `zod-jitless.test` ("expected undefined to be true").

### 6. P9, theme before paint

- The root layout reads no cookie. A one-line inline script in `<head>`, with the nonce, sets `dark` while the page is parsed.
  `suppressHydrationWarning` is on `<html>` and on the script.
- `ThemeSync` (a useLayoutEffect) puts the class back when React rebuilds `<html>`. A dev run showed this on a 404, which lost the class.
- The theme cookie is now `httpOnly: false` (it holds only `light` or `dark`). The menu toggles the class itself.
- `/login` is not static (EN782).
- Failing first: `root-layout.test` ("the root layout must not read cookies").
- e2e `design.spec` (42/42 alone): the served HTML has no `dark` whatever the cookie, the script carries the response's nonce, and `dark`
  is set when `<body>` is first parsed.

### 7. SC1 and SC3, deals at volume

- The migration adds:
  - `pipeline_stage_totals` (one `group by stage_id`);
  - `pipeline_board_cards` (newest 20 per column, at most 100, card fields only, keyset `p_before`);
  - an index on `opportunities (stage_id, id desc)`.
- The board:
  - column counts and values come from SQL, with the board's moves laid over them (`boardTotals`);
  - each column shows its newest 20, and "Show more" (`moreDealCards`) loads the next 20 older ones;
  - cards are built on the server (`pipelines/cards.ts`).
- The list shows 50 rows newest first, with keyset `after`/`before` and Previous and Next.
- "Totals cover the newest 500 deals" and the phase cap note are gone. `stageTotals` stays for Home's summary.
- Failing first:
  - pgTAP `deals_at_volume`: 12 of 13 failed;
  - `board.test`: 3 failed; `opportunities.test`: 2 failed;
  - e2e `volume.spec` on the old page: 500 rows where 50 were expected.
- Volume tests:
  - e2e, 600 deals: every column's count and value equal SQL's, 20 cards per column, Show more gives the next 20 in order, and list page
    12 holds "Volume deal 1", the oldest;
  - pgTAP, 1,500 deals: the totals equal SQL's and the last keyset page reaches the oldest.
- `funding-hq.spec` M2 is updated: the stalled file stays on its phase board after 501 newer deals, with no note (9/9 alone).

### 8. SC4, contacts newest first

- `search_contacts` orders by `created_at desc, id desc`, with keyset `p_after`/`p_before` and no offset (`p_page` dropped; all callers
  updated). It has two branches, inlined (`not materialized`), each reading `contacts_newest_idx` and stopping at 51 rows.
- `count_contacts` counts exactly up to 10,000 and returns 10,001 past that. The page shows "120 contacts", or "More than 10,000 contacts"
  (after screenshot at 11,905).
- The search box keeps a stack of cursors.
- Tag (QF-2's tags in use), owner, leads and segment filters all work. A segment's list is newest first, paged by number, because its set is
  built whole first.
- Failing first:
  - pgTAP `search_contacts`: 40/40 failed; `owners`: 7 of 31 failed;
  - `contacts.test`: 8 failed; `segments.test`: 1 failed.
- e2e SC4 (120 contacts, pages both ways, tag total) was written after the code and was not run on the old code, because the old page calls
  the dropped `p_page` signature.

### 9. SC9, the deals list on a phone

- The list is now a `DataList`. Each row stacks the name with the value, then stage, status, contact and owner. "No owner" is
  `whitespace-nowrap max-md:sr-only`.
- Failing first: on the old page the list's box overflowed by 122 px at 390. Now it overflows by 0, the page does not scroll sideways, and
  the stage sits under the name.

### 10. SC11, thousands separators

- `plural()` now uses `formatCount`, so every caller gets separators.
- Also: the CSV import's preview ("First 20 of 2,000 rows"), button, progress and result; Funding HQ's headline ("1,157 files are open",
  "1,112 are stuck") and route stops ("1,157 new", stuck, funded this month); a workflow's run count; the board's column counts.
- Failing first: `format.test`; `hq-page.test` twice ("1157 files", then "1157 new", seen in the after screenshot).

### 11. m1 and m2

- m1: `app-sidebar.tsx` empties `refreshedFor` once per list (module-level `refreshedList`) inside the refresh effect. The e2e test
  revokes `app_shell` and expects one refresh for the two sidebars. Failing first: 4 refreshes (two sidebars, each effect run twice by Strict
  Mode). `navigation.spec`: 17/17 alone.
- m2: `navigation.spec` deletes `"<CLIENT> renamed"` in `beforeAll` and `afterAll`.

## Migrations

`supabase/migrations/20261111120000_qf4_deals_contacts_at_volume.sql`:

- `pipeline_stage_totals`, `pipeline_board_cards`;
- `opportunities_stage_newest_idx` and `contacts_newest_idx`;
- `search_contacts` with a new signature (the old one is dropped, so there is no overload);
- `count_contacts`.

All are `security invoker` with `set search_path = ''`, revoked from public and anon, and granted to authenticated.
`database.types.ts` is regenerated: 14 lines added, 1 changed, all real changes. gen:types after a clean db reset gives no further change.

## Gate (lock held 18:07 to 21:29 UTC, released)

Machine:

- 18:07: Roblox open but idle (0.05 cores), CPU 30 to 35%.
- About 15:20 to 18:51 and from about 20:15 UTC: VALORANT active (3 to 5 cores, CPU 75 to 100%).
- Between those: two Blender processes used about 2 cores, CPU 47 to 60%.

Done:

- **Clean db reset** with seed:packs and demo:seed: all exit 0.
- **Typecheck:** clean. **Lint:** 0 errors; 2 warnings, both pre-existing in tracked `.superpowers/.../design/mock-src/*.mjs`.
  `.next` was cleared first.
- **Whole unit suite:** 451 files, 10,337 tests, all passed.
- **pgTAP:** 234 files, 12,801 tests, PASS.
- **Integration, whole suite:**
  - First run (under the game) was invalid: it hit my 60-minute timeout, with timeouts in `connectors-stripe-platform` and `hooks`.
  - Rerun after the game ended: 126 of 127 files, 1,303 of 1,304 tests passed.
  - The 1 failure: `payments-subscriptions` "the reminder goes 3 days before the renewal" (2 emails where 1 was expected). Alone: 22/22
    passed, so it is a load flake (EN688).
- **Whole e2e suite (`--workers=1`):** stopped by me at test 361 of 639, inside `navigation.spec`, when the game started again. In those
  360 tests, 2 failed:
  - `connect-invites.spec`: a real QF-4 regression (form-action), fixed in `cc9d4f92`/`66acecba`. It has not been re-run since the fix.
  - `funding-money.spec:122`: duplicate element id `title` on the funding deal page. It comes from `contact-forms.tsx:77` and
    `send-for-signature-form.tsx:221`, which QF-4 does not touch; the check is QF-2 fix round M4's. Not re-run alone yet.
- **Single specs run alone before the gate (all pass):** volume 4/4, navigation 17/17, design 42/42, csp main flows, payments 11/11,
  pipelines-tasks 10/10, funding-hq 9/9 (its first try stopped at the warm-up, the second passed), clients-contacts 10/10 (after
  `ed871791`), csv-import 1/1, loading 2/2, crm-flow 5/5, conversations 16/16, lenders 9/9, results 6/6, public-links 2/2,
  booking-after 8/8, booking-page 5/5, document-link 9/9, proposals 18/18, signing-signer 4/4, partners 5/5, funding-apply 5/5.
- **C420:** every rewritten `.png` under `.superpowers/sdd/**/design/built/` was restored one path at a time (99 after the gate run, 19
  earlier). `git status --short -- .superpowers` shows no tracked change.

Not done, still to run under the lock on a quiet machine:

1. The rest of the e2e suite: the spec files from `navigation.spec` on, alphabetically. Then `connect-invites.spec` and `funding-money.spec`
   alone, twice if they fail.
2. `next build`, then `next start -p 3200`. Run `csp.spec` and `prefetch.spec` in Chromium, Firefox and WebKit with `E2E_PRODUCTION=1`
   (the scratch config `tests/e2e/.auth/pw-prod.config.ts` is gitignored). Check headers with `curl -I` on `/login` (twice),
   `/api/nope`, `/s/<t>/document` and `/pay/<t>`.
3. `demo:seed` and `demo:reset`, twice.

## Screenshots

In `LEDGER\design\built\qf-4\`:

- **Before** (QA-2's volume shots of release r8, copied): `before-deals-board-1440/390`, `before-deals-list-1440/390`,
  `before-contacts-1440/390`, `before-csv-preview-1440`, `before-csv-finished-1440`, `before-cap-funding-hq-1440`, `before-funding-hq-390`.
- **After** (`next dev`; 1,500 deals, 11,905 contacts, 1,157 funding files): `after-deals-board-1440/390`, `after-deals-list-1440/390`,
  `after-contacts-1440/390`, `after-contacts-total-1440/390`, `after-csv-preview-1440`, `after-funding-hq-1440/390`.
- SL1, SL6, P2, P7, m1 and m2 change nothing visible; P9 shows no change by design.

## Concerns

1. The gate is incomplete (see above). The production check has not been re-run since the partners, pay-icon and invite fixes.
2. Existing users' `theme` cookies are HttpOnly, so the new script cannot read them. A dark-theme user sees light once, until they choose
   dark again. There is no production client yet.
3. zod is still in one client chunk on some pages (it runs jitless). The jitless switch relies on zod's internal global
   `__zod_globalConfig`, which `zod-jitless.test` pins.
4. `/booking pay` (`/b/pay/<token>`) without JavaScript: its server action's 303 to Stripe would meet `form-action 'self'` in Chromium.
   With JavaScript, the redirect is a navigation, not a form. Stripe's payment-link host comes from Stripe's API, so it was not guessed.
5. Funding HQ's route-stop circle shows the bare number, and at 4 digits it overflows the circle. That is a design question.
6. `funding-money.spec` duplicate `id="title"` (task form and send-for-signature form on the deal page) predates QF-4 (QF-2 M4's check).
7. The proxy now runs on public and auth pages (header only, no Supabase call), which adds a small hop on Vercel.
8. `p_page` is gone from `search_contacts`. Any caller outside this repo (none found) would break.
9. Files outside the brief's listed scope that changed, each because an item needed it:
   - `pay/[token]/route.ts`, `partners/auth.ts` and `kinds.ts`, `partner-forms.tsx` (SL1);
   - `top-bar.tsx` and `actions/theme.ts` (P9);
   - `instrumentation-client.ts` (SC10);
   - `app-link.tsx` (`APP_LINK`), `tasks/page.tsx`, `lender-form.tsx`, `inbox-list.tsx` (P2);
   - `actions/contacts.ts`, `segments.ts`, `workflows.ts`, `contacts/search.ts` and four `searchContacts` callers (SC4);
   - `opportunities.ts` and `pipelines/*` (SC1);
   - `hq/words.ts`, `format.ts`, workflow runs page (SC11);
   - `docs/go-live.md` §6;
   - specs `funding-hq`, `clients-contacts`, `design`, `csp`.
   None of QF-3's files changed beyond the one import line in `/api/errors`.

## Fix round 1 (review `task-qf4-review.md`, CHANGES REQUIRED; ruling EN784)

Commits:

- `2a71bb61` test(qf4): fix round 1 failing first: the session cookie as the library writes it, the booking pay page's Stripe host, the 404 of a file path, link policies for /u/ and /r/, a stale contacts cursor, Show more after a refresh, the deals list index, prefetch on focus
- `cd82b566` fix(security): QF-4 fix round 1 I1, I2, Minors 1 and 2: the session cookie really lasts 7 days, the booking pay page may post on to Stripe's Payment Links, a file-like address's 404 gets a policy, /u/ and /r/ get the link policy
- `13bf88ac` fix(volume): QF-4 fix round 1 Minors 3, 4, 8 and 10: a stale contacts cursor shows the first page, Show more keeps every card after a refresh, the deals list's index, rows prefetch on focus

Failing first on `66acecba` + the new tests: unit 6 files, 17 failed, 178 passed (195); pgTAP `deals_at_volume` 1 of 14. After the fixes:
the 7 touched unit files, 200 of 200 passed; pgTAP `deals_at_volume` and `search_contacts`, 54 of 54. Typecheck clean; lint clean on the touched
files. The backup was pushed as a fast-forward to `13bf88ac`.

- **I1, the session cookie's 7 days.**
  - Red: `tests/unit/supabase-cookies.test.ts` now runs the real `@supabase/ssr` 0.12.7 (no mock). The cookie holds an expired session, a
    stand-in Auth server answers the refresh, and the test reads the cookie the library then writes. The server client, the proxy and the
    browser client all wrote `maxAge` 34,560,000 (400 days).
  - Green: all three write 604,800 (7 days), SameSite=Lax, Secure only over https, and HttpOnly off. In the browser, sign-out still writes
    `Max-Age=0` and the cookie is gone.
  - Where:
    - `src/lib/supabase/cookie-options.ts:10` `weekLong()`, which keeps `maxAge` 0 as a removal; `:4` `sessionCookie()` no longer carries
      `maxAge`;
    - `src/lib/supabase/server.ts:24` (setAll) and `src/proxy.ts:45` (setAll);
    - `src/lib/supabase/browser.ts:16-19`: its own `cookies { getAll, setAll }` on `parseCookieHeader` and `serializeCookieHeader`.
  - `tests/unit/proxy-csp.test.ts` now checks only `sameSite` and `secure` in the options object.
- **I2, the booking pay page's Stripe host (EN783).**
  - Red: `csp.test` "the booking pay page may post on to Stripe's Payment Links" (it had `form-action 'self'` only).
  - Green: `/b/pay/<token>` gets `form-action 'self' https://buy.stripe.com`; the other booking pages still post to the app only.
    `src/lib/csp.ts:78-82`, with the shortcut comment about a connected account's Stripe custom domain.
- **Minor 1, a 404 of a file path.**
  - Red: `proxy-matcher.test` (7 tests) and `csp.test` "the customer's pay page keeps its own policy".
  - Green:
    - The matcher skips only `_next/static`, `_next/image`, `brand/`, `favicon.ico`, `apple-icon.png` and `manifest.webmanifest`
      (`src/proxy.ts:86-88`).
    - `NO_SESSION` now also covers `/pay/` and any address ending in an image extension (`src/proxy.ts:14`), so the session check is the
      same as before.
    - `/pay/<token>` keeps its route's own policy (`src/lib/csp.ts:72`). A missing `/x.png` or `/pay/a/b` now gets a policy.
- **Minor 2, `/u/` and `/r/`.**
  - Red: `csp.test`, link pages.
  - Green: `LINK` includes `pay|u|r` (`src/lib/csp.ts:48`), so these get the link policy, without the dialer's hosts.
- **Minor 3, a stale contacts cursor.**
  - Red: `contacts.test` "a cursor that finds nothing shows the first page" (one call, then an empty page).
  - Green:
    - `searchContacts` reads again with no cursor when a cursor finds nothing, and says `restarted` (`src/lib/actions/contacts.ts:166-176`).
    - The page numbers it page 1, with no Previous (`contacts/(list)/page.tsx:89`).
    - e2e step added to `volume.spec` (`?after=999999999&page=3` opens page 1). It runs in the gate.
- **Minor 4, Show more after a refresh.**
  - Red: `board.test` `olderAfterRefresh` (not exported).
  - Green: `src/lib/pipelines/board.ts:50` keeps the previous newest cards beside Show more's older ones, with answered moves laid on. It
    keeps nothing when Show more brought nothing. `src/components/pipeline-board.tsx:51` uses it.
- **Minor 8, the deals list's index.**
  - Red: pgTAP `deals_at_volume`, test 14.
  - Green: `opportunities_pipeline_newest_idx (pipeline_id, id desc)` in `20261111120000_qf4_deals_contacts_at_volume.sql:36`.
- **Minor 10, prefetch on focus.**
  - Red: `row-link.test` (no `onFocus`).
  - Green: `src/components/row-link.tsx:20` turns prefetch on at a keyboard focus too.
- Not in this round: Minors 5 and 6 (carry C496), 7 and 9 (accepted).

## Gate completion (ruling EN785: the per-task gate after fix round 1; the whole suites move to the QF-3 + QF-4 merge gate)

- **Lock:** taken 2026-11-12 03:20:52Z, with a noclobber holder line "lane2 QF-4 gate completion"; released 03:44:31Z. Lane 1 did not hold
  it in that window.
- **Machine:** VALORANT ran from about 20:15Z on 11 Nov until about 03:21Z on 12 Nov, using 3 to 5 cores and 96 to 100% CPU, so I waited.
  My waiter took the lock once the game used under one core and CPU averaged under 60% for a minute; the game then closed. CPU in the next
  20 s: 56, 17, 41, 40%. No game ran during the gate (checked between runs).
- **Head:** `13bf88ac` (fix round 1); the gate added `6496b1cd`, below.

1. **Typecheck and lint** (`.next` cleared first): typecheck clean. Lint 0 errors, 2 warnings, both pre-existing in tracked
   `.superpowers/.../design/mock-src/*.mjs`.
2. **Whole unit suite:** 451 files, 10,349 tests, all passed.
3. **e2e, each spec alone with `--workers=1`, on `next dev`, 03:24 to 03:36Z:**
   - `volume.spec` 4/4. It includes fix round 1's stale-cursor step: `?after=999999999&page=3` opens page 1 with the newest contact first
     and no Previous link.
   - `csp.spec` 4/4.
   - `booking-pay.spec` 3/3.
   - `clients-contacts.spec` 10/10.
   - `pipelines-tasks.spec` 10/10.
   - `connect-invites.spec` 2/2. This is the gate's earlier QF-4 bug (`form-action`), now fixed and passing.
   - `funding-money.spec`: 1 failed, 1 passed, 6 did not run (the serial describe stops at the failure). The failure is at line 136: a
     duplicate element id `title` on the funding deal page, the same cause as before. Per EN783 this is QF-2's code
     (`contact-forms.tsx:77`, `send-for-signature-form.tsx:221`), already fixed on feat by `437de5c5`, which is not in this base. Not fixed
     in lane 2.
4. **Production build** (`next build`, 03:36:30 to 03:37:31Z):
   - Exit 0, with no static (`○`) route: every route renders per request (EN782).
   - zod is only in chunk `11rhfcsrd26tk.js`, and the login page's `rootMainFiles` do not include it.
   - No chunk carries crypto-browserify or vm-browserify any more: the partners fix holds.
5. **`csp.spec` and `prefetch.spec` on `next start -p 3200` in Chromium, Firefox and WebKit** (03:37:39 to 03:41:50Z):
   - 14 passed and 1 failed. `csp.spec` passed 4 of 4 in each browser, with no CSP refusal on the crawl, the main flows (sign-in, MFA, HQ,
     a client, the funding deal page, booking, apply, pay) or the signer page.
   - The failure was `prefetch.spec` in Firefox: one row prefetched before any hover. A debug run of the events showed why. Sign-in's last
     click leaves the pointer where the first contact row is drawn. Firefox sends `mouseover` and `pointerover` for a row that appears under
     a still pointer, and RowLink prefetches on that, as a hover should. It was not a focus: `document.activeElement` was the body.
   - That is a fault in the test, not in QF-4. Fix `6496b1cd` (test only) moves the pointer to the corner before the list opens.
   - Rerun of `prefetch.spec` in all three browsers: 3/3. No row page was prefetched after load, with 10 rows on screen. Total prefetches
     after 8 s were 38 in Chromium, 39 in Firefox and 30 in WebKit, against QA-2's 49 with 13 rows on screen before. The drop is at least
     the rows on screen, as required.
   - A hover then asks for the hovered row's page.
6. **`curl -I` on the production server:**
   - `/login`, called twice: 200 with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and
     `Referrer-Policy: strict-origin-when-cross-origin`. The policy has
     `script-src 'self' 'nonce-…' 'strict-dynamic'`, with a different nonce each time (`GIFPSIJQk7UDUcMXfsq6Hg==`, then
     `0blLayyTVc+Zey6Is6i6ww==`), no `'unsafe-inline'` in `script-src`, and ends `form-action 'self'; frame-ancestors 'none'`.
   - `/api/nope`: 404 with `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, nosniff and the referrer policy.
   - `/s/<token>/document`: 404 with exactly `Content-Security-Policy: frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`, nosniff and
     `no-referrer`.
   - `/pay/<token>`: 404, with the route's own policy:
     `default-src 'none'; script-src 'nonce-…'; style-src 'nonce-…'; img-src 'self'; form-action 'self' https://accept.authorize.net;
     base-uri 'none'; frame-ancestors 'none'`, plus `Referrer-Policy: no-referrer`.
   - `/x.png`: 404 that now has a policy with a nonce (Minor 1).
   - `/u/tok`: the link policy, with no `media-src` and no Twilio hosts (Minor 2).
   - `/b/pay/<token>`: `form-action 'self' https://buy.stripe.com` (I2).
   - `/c/<token>`: `form-action 'self' https://accounts.google.com https://connect.stripe.com`.
   - `/brand/logo-mark-dark.png`: no policy (it skips the proxy), with nosniff and the referrer policy.
   - In every answer, `script-src` contains no `'unsafe-inline'`.
7. **C420:** I ran `git status --short -- .superpowers` before and after. No tracked `.png` was rewritten by these runs (0 restored). No
   tracked change under `.superpowers`.
8. **Not run here, per EN785:** the whole e2e from `navigation.spec` on, test:db, integration, and `demo:seed` / `demo:reset`. The QF-3 +
   QF-4 merge gate covers them. From the first gate attempt, for the record: whole unit 10,337/10,337; pgTAP 12,801 PASS; integration
   1,303/1,304, the one failure passing alone (a load flake).

New commit in the gate: `6496b1cd` test(shell): QF-4 the prefetch count starts with the pointer away from the list. The backup was pushed as
a fast-forward to `6496b1cd`; the package diff is refreshed.

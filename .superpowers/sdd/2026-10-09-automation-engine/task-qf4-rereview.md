VERDICT: APPROVED

# Task QF-4 re-review: fix round 1 (lane 2)

Reviewer: the same reviewer as `task-qf4-review.md`. Read-only. Branch `feat/lane2-qf4`, range `66acecba..6496b1cd` (4 commits). HEAD is
`6496b1cd` and equals `origin/feat/lane2-qf4`.

Every item that ruling EN784 sent back is fixed as asked: I1, I2, and Minors 1, 2, 3, 4, 8 and 10. Each one has a test that fails on
`66acecba`. Commit `6496b1cd` fixes a real fault in the test; it does not hide a prefetch. Nothing in the fix round blocks.

## I1, the session cookie's 7 days: fixed

- **The fix:** `src/lib/supabase/cookie-options.ts` adds `weekLong(options)`. It returns `maxAge: 0` for a removal and `604800` for
  everything else. `sessionCookie()` no longer carries a `maxAge`.
- **Where it applies:** all three writers.
  - `src/lib/supabase/server.ts`: `setAll` calls `cookieStore.set(name, value, weekLong(options))`.
  - `src/proxy.ts`: `setAll` calls `response.cookies.set(name, value, weekLong(options))`.
  - `src/lib/supabase/browser.ts`: its own `cookies { getAll, setAll }`, built on `parseCookieHeader` and `serializeCookieHeader` from
    `@supabase/ssr`, with `weekLong` in `setAll`. `getAll` maps `value ?? ""`, which is what the library's own default does.
- **No other writer exists:** a grep of `src` finds no other `createServerClient` or `createBrowserClient`.
- **The test now runs the real library.** `tests/unit/supabase-cookies.test.ts` mocks only `next/headers`, `fetch` (a stand-in Auth
  server) and the browser's `document`, `location` and `window`. `@supabase/ssr` itself is not mocked.
  - Each case puts an expired session in the cookie. Reading it makes the library refresh the session and write the cookie again.
  - The test then reads the options the library passed to `setAll`, or the `Set-Cookie` line it wrote.
  - All three cases check `maxAge` 604,800, SameSite Lax, Secure only over https, and HttpOnly off.
  - The browser case also signs out and checks that every write of the session key is `Max-Age=0` and that the cookie is gone.
- **It fails on `66acecba`.** In my first review I ran the library's own storage code the way the old code called it, on both the browser
  path and the server path. Both wrote `maxAge` 34,560,000 (400 days). The old server and proxy `setAll` passed the library's options
  straight through, and the old browser client used the library's default writer. So all three new assertions fail on the old code.
- **Removal:** it is checked end to end only through the browser client. The server and the proxy use the same `weekLong`, and it keeps
  `0` as `0`. That is enough; Minor note 2 below suggests a one-line pin.

## I2, the booking pay page's Stripe host: fixed

- **The fix:** `src/lib/csp.ts` gives `/b/pay`, and only that page, `form-action 'self' https://buy.stripe.com`. It sits before the
  general link rule.
- **The custom-domain limit:** a code comment records it in the `shortcut:` form.
- **The test:** `csp.test` checks that page's whole policy. It also checks that `/b/t/`, `/b/confirm/` and a calendar page still post to
  the app only. On the old code that page had `form-action 'self'` only, so the test fails there.

## Minors

1. **A 404 of a file path now gets a policy.**
   - The matcher skips only `_next/static`, `_next/image`, `brand/`, `favicon.ico`, `apple-icon.png` and `manifest.webmanifest`.
   - `NO_SESSION` now adds `/pay/` and any path ending in an image extension. Those paths keep no session check, exactly as when the
     matcher skipped them.
   - `cspFor` returns null for `/pay/<token>`, so the pay route keeps its own policy and nonce. `/pay/a/b` and a bare `/pay` get the link
     policy.
   - Tests: `proxy-matcher.test` (`/pay`, `/logo.png` and `/file.svg` are proxied; `/brand/…` and `/apple-icon.png` are not) and
     `csp.test` (`/pay/abc.def` gives null). Both fail on the old matcher and the old `cspFor`.
2. **`/u/` and `/r/` get the link policy.** `LINK` now includes `pay|u|r`, so there is no `media-src` and no Twilio host. The `csp.test`
   link list fails on the old code.
3. **A stale contacts cursor shows the first page.**
   - `searchContacts` reads again with no cursor when a cursor finds nothing, and returns `restarted`.
   - The page then shows page 1 with no Previous link, and the Next link counts from page 1.
   - `contacts.test` checks both calls and their payloads, and checks that a read with no cursor never makes a second call. The old code
     made one call, so the test fails there.
   - A `volume.spec` step covers it end to end; the report shows it passed in the gate.
4. **Show more after a refresh.**
   - `olderAfterRefresh` keeps the previous newest cards beside Show more's cards, minus whatever the server now draws, with answered moves
     laid on. It keeps nothing when Show more brought nothing.
   - That closes the "card 81" gap from my first review.
   - `board.test` checks that exact case. It fails on the old code, which had no such export.
5. **The deals list's index.** `opportunities_pipeline_newest_idx (pipeline_id, id desc)` is in the QF-4 migration, which has not shipped.
   pgTAP test 14 checks its definition, so it fails without the index.
6. **RowLink on focus.** RowLink now also turns prefetch on at a keyboard focus, and passes on any `onFocus` it is given. `row-link.test`
   fails on the old code.

## 6496b1cd: a real fault in the test, not a mask

- **What it does:** the spec moves the pointer to (1, 1) before it opens the list. It is test-only.
- **Why the pointer was over a row:** sign-in's last click leaves the pointer where the first contact row is later drawn.
- **Why Firefox prefetched one row:** Firefox fires `mouseover` when an element appears under a pointer that has not moved. React's
  `onMouseEnter` is built from those events. So the browser itself says the pointer is over that row.
- **Why that is a real hover:** one row, the one under the pointer, prefetched. That is the behaviour RowLink is meant to have. The
  report's check found `document.activeElement` was the body, so it was not the new focus handler.
- **What the spec still catches:**
  - The regression it guards is every visible row prefetching on load. That still fails, wherever the pointer starts.
  - (1, 1) is in the page's corner, away from the list.
  - The hover step still checks that one hover asks for at most two row pages.
  - Chromium and WebKit passed both before and after the move.

## Checked

- I read the diff of all four commits and the report's "Fix round 1" and "Gate completion" sections.
- Unit tests in lane 2: `supabase-cookies`, `csp`, `proxy-csp`, `proxy-matcher`, `pipelines/board`, `row-link`, `actions/contacts`,
  `root-layout`: 8 files, 201 of 201 passed.
- pgTAP on the lane 2 database (56322): `deals_at_volume` 14 of 14 and `search_contacts` 40 of 40.
- `npx tsc --noEmit` in lane 2: exit 0, no errors.
- The report's gate evidence: the production build, the three-browser `csp.spec` and `prefetch.spec` runs, and the `curl -I` answers.
  These match the code: `/b/pay` has buy.stripe.com, `/u/` has the link policy, `/x.png` has a policy, and `/pay/<token>` keeps its own.
- `funding-money.spec`'s duplicate `id="title"` is QF-2 code, already fixed on feat (EN783). I did not count it.

## Minor notes (no change needed for approval)

1. The search box's own pager (`contact-list.tsx`) ignores `restarted`. If a contact is deleted between two search pages, it shows the
   first page labelled "page N", with a Previous button. This is harmless and rare.
2. A one-line unit test of `weekLong({ maxAge: 0 })` would pin the server and proxy removal path directly. Today only the browser test
   covers it.
3. Once Show more has been used, cards kept across a refresh can be stale until a reload: a deal that someone else deleted, or moved to
   another stage. The counts stay right because they come from the server.
4. A missing file under `/brand/` still gets a 404 with no policy. That is the one static folder left outside the proxy. Accepted.

## Not checked

- No Playwright or e2e of my own; I did not take the e2e lock. `volume.spec`'s new step and the browser runs are taken from the report.
- I did not run the new test files against a checkout of `66acecba`. That would need a second worktree or edits in lane 2. The
  failing-first claims rest on reading the old code, and for I1 on my earlier run of the library itself.
- The whole unit suite, test:db, integration and the rest of the e2e. EN785 moves them to the combined QF-3 + QF-4 merge gate.

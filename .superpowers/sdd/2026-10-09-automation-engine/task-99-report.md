# Task 99 report: Speed (lane 2, branch feat/lane2h)

Status: DONE_WITH_CONCERNS. Base: aee13304, head df91f098 (14 commits). Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`.
Before I started, the lane-2 stack was reset (`npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`).

## Commits (oldest first)

| Commit | What |
|---|---|
| e71c232f | dev-only Supabase call counter per server render (`DEBUG_QUERIES=1`, never in a production build) |
| 65fad0a9 | fix to the counter: it prints when each call started (for waves) and no longer imports `server-only` (the demo script loads the server client; e71c232f broke `demo-safety.test.ts` until this commit) |
| eab7a7b2 | `app_shell()` SQL function (security invoker): the (app) layout's six reads in one call; getClient, getMemberRoles, getClients, getPackNames and getEntitlements take their answer from it |
| 3ee996b2 | a client's team in one read (members with their assignment to the client embedded) |
| 09087ba8 | clientFacts in one read (location, sending settings, connections, webhooks and payment settings embedded in the client) |
| 9ee0233d | fewer waits in a row on HQ, Home, the contact page and the deal page |
| 31bba1f6 | loading.tsx on every listed page, the skeleton kit, page intros in one place, the e2e check and the test-only slow header |
| 4ad005b9 | the builder's two plain `<a>` links to app pages become next/link |
| 3bf7aa27 | `clients_with_contacts()` SQL function (security invoker) for HQ; Deals board and builder waves; Settings > Locations formats phones on the server |
| 75085631 | the team and saved contracts start first and are awaited last on the contact page, deal page, Deals board and builder |
| e9dc6613 | gated pages answer 404 again under their loading states: gate layouts on 8 Settings tabs and on the Funding pages; a loading state per Settings tab |
| d7e48b5d | e2e: three checks that read a page once right after it loaded now wait for its streamed content (HQ's table, the contacts table header, Settings' fields after a reload) |
| 786bdf86 | a client's team is read through its agency (no client read first); Contacts starts the team and segments first |
| df91f098 | e2e: `hydrated()` also waits for a page's loading state to give way; `axe()` waits for the page title; two layout checks wait for the streamed list |

## What was built, goal by goal

### 1. Instant feedback on every navigation
- Loading states (`loading.tsx`): Agency HQ, Clients, My tasks, a client's Home, Contacts, a contact, the Deals board, a deal, Workflows,
  the workflow builder, Payments, Documents, Results, each of the 17 Settings tabs, Funding HQ, Lenders, a lender, Programs, Broker
  profile, Partners, a partner, Commissions (38 files; each Settings tab's file re-exports `SettingsTabLoading`).
- `src/components/page-skeleton.tsx`: `PageSkeleton` (the real `PageHeader` with the page's title and sentence, then static blocks),
  `PartSkeleton` and `SettingsTabLoading` (inside the Settings layout, which keeps its own header and menu), and `Bar`, `Rows`, `Tiles`,
  `Block`, `Filters`.
  Every skeleton has `aria-busy="true"` and a visually hidden `role="status"` line "Loading <page>". Static blocks, no spinner, no
  shimmer (direction §7: no page-load motion).
- Page titles: the real title where it is fixed. Where the title is the page's own data, the menu's word stands in: "Home" (the greeting
  needs the client's clock), "Contact", "Deal", "Workflow", "Lender", "Partner". The h1 text changes when the page arrives; the layout
  does not move.
- `src/lib/page-intros.ts`: the sentence under the title for the pages with a loading state, used by both the page and its skeleton, so
  the header stays put. Programs uses its existing `PROGRAM_WORDS.intro`.
- Route groups (no URL changes). Next prefetches a dynamic route "down to the first loading boundary", and a `loading.tsx` wraps every page
  below its folder. So a page whose folder also holds other pages moved into a route group, to make its loading state wrap that page only:
  `clients/(list)`, `[clientId]/(home)`, `contacts/(list)`, `documents/(list)`, `documents/templates/(list)`, `funding/(hq)`,
  `funding/lenders/(list)`, `funding/partners/(list)`, `opportunities/[opportunityId]/(deal)`, `workflows/(list)`,
  `workflows/[workflowId]/(builder)`, `packs/(list)`. Without this, a link from HQ to a contact would have shown the Clients skeleton.
  Two tests followed the move: `tests/unit/nav.test.ts` (drops route groups when it builds an address) and the service-role allow-list
  path in `tests/unit/admin-client-guard.test.ts` (`funding/partners/(list)/page.tsx`). `docs/product/GHL-PARITY.md` names the new paths.
- 404 status kept (e9dc6613). A loading state starts the response with 200 (Next: "Calling notFound() before [the stream starts]
  preserves its 404"), so a page's own access check came too late; the first full e2e run caught it (agency-os, authorizations). The
  checks that decide a 404 by role or pack now also run in a layout above the loading state: one on each gated Settings tab (Access,
  Payment providers, Billing, Plan, Authorizations, Fees, State registrations, Vault log; each the same test as its page) and one on the
  Funding pages (the funding pack). The pages keep their own checks. A record that does not exist or is not the caller's (a contact, a
  deal, a workflow, a lender, a partner) still shows the not-found page, now with status 200 and Next's noindex tag (see deviations).
- E2E `tests/e2e/loading.spec.ts`: for 22 loading states (one Settings tab stands for all 17), a click must show the busy region with the page's title (Settings: the
  busy region inside the Settings header) within 300 ms, then the page must replace it. The page's data is held back by a test-only
  header, `x-test-slow-render: <ms>` (in `src/lib/supabase/debug-queries.ts`, called from `createServerSupabase`, once per render,
  capped at 5 s). A production build refuses it: `slowMs` answers 0 when NODE_ENV is production, and the check is compiled away there
  (unit test in `tests/unit/supabase/debug-queries.test.ts`). In `next dev` the skeleton appeared 150 to 190 ms after the click in my
  timing runs (no prefetch in dev; in production a prefetched skeleton shows with no server round trip).

### 2. No request waterfalls
Next 16 docs read first: loading.js, streaming, linking-and-navigating, prefetching, fetching-data (Promise.all, preload). No
`cacheComponents`, so a `loading.tsx` is a Suspense boundary and the prefetch boundary.
- The (app) layout made two waves (clients, packs, roles, then entitlements, approvals, tasks): now one call (`app_shell`).
- HQ: Health and the agency checklist ran after the list (waves 3 and 4): they now start beside it; HQ takes the clients' agencies
  from the shell. 6 waves became 3.
- Home: the "Workflows needing attention" count ran after Home's other reads: it now starts with them (on the same facts read).
- Contact page and deal page: the team, the signing templates and the saved contracts start at once and are awaited only with the
  second round; `withPlanRows` joins the second round.
- Deals board: the team and the deal fields start with the pipeline list and are awaited with the board.
- Builder: the workflow row is read with the 13 other reads (one round, the 404 after it); its live version, split counts and the
  "runs on an older version" count run together (they were two rounds).
- A lesson, fixed in 75085631: putting a deep chain (the team) into a page's first `Promise.all` made the second round wait for it. The
  rule I followed after that: start long chains first, await them last.
- The team (786bdf86): getClientTeam read the client (for its agency), then the members, then their emails, three in a row, on five
  pages. The members now come through the agency in one embedded read that needs only the client's id, so the chain is two reads.
- Contacts: the team and the saved segments start before the page waits for its client (they need no filter).
- `<Suspense>`: page-level streaming through `loading.tsx`. No page has one slow panel left that would stream on its own (the remaining
  tail on five pages is the team's email lookups, which feed several parts of the page).

### 3. One auth check per request
- `src/proxy.ts` calls `getClaims` once; the (app) layout calls `getClaims` once per render through React `cache` (getUserId shares it).
  Locally both verify the JWT on the server with the cached JWKS: the counter shows one `/auth/v1/.well-known/jwks.json` per server
  process and no Auth call per request. `getSession` and the AAL call run only for a password-only session in the proxy.
- Membership: `getMemberRoles` is one read per render, now none on a full load (it comes from `app_shell`). `getClientTeam` was
  already cached per request (the funding-plan carry); it is now one read instead of two, and no longer waits for the client.
- One extra Auth call remains on Contacts only: the page calls the `searchContacts` server action, whose `begin()` asks the Auth server
  (`getUser`). I left it (changing `begin` changes every action's auth check). See concerns.

### 4. Query count per page
- `src/lib/supabase/debug-queries.ts`: with `DEBUG_QUERIES=1` under `next dev`, the server and admin Supabase clients get a counting
  fetch; after the response, the server log prints `[queries] N Supabase calls: +0 POST /rest/v1/rpc/app_shell, +45 GET ...` (method
  and path only, never the query string; each call with its start offset, so waves show). `queryFetch()` answers undefined when NODE_ENV
  is production or the flag is not exactly "1" (unit test).
- New SQL (two migrations, both via `npx supabase migration new`, both security invoker with `search_path=''`, execute revoked from
  public and anon, granted to authenticated; they combine reads only):
  - `20261016050035_app_shell.sql`: `public.app_shell() returns jsonb` (clients with tag_options and the agency's demo flag, pack names,
    the caller's roles, `client_entitlements` of the listed clients, `approvals_waiting`, the caller's open task count). It calls the two
    existing definer functions; it re-creates none.
  - `20261016055605_clients_with_contacts.sql`: `public.clients_with_contacts(bigint[]) returns setof bigint` (HQ's "has a contact" fact,
    one call instead of one probe per client).
  - pgTAP: `supabase/tests/app_shell.test.sql` (20 tests: shape, owner, staff, another agency, no MFA, invoker, grants).
- PostgREST embeds, no SQL: the client's team (agency_members of the client's agency, through `agencies!inner(clients!inner(id))`, with
  client_assignments filtered to the client) and clientFacts (the client with its first location, messaging_settings, connections,
  webhook_endpoints, payment_settings).
- How the shell is shared: `getShell()` keeps one promise per render; `fromShell()` answers from it only when this render's (app) layout
  asked for it. A page rendered on its own (a client-side navigation renders the new page, not the layouts) and a server action make
  their own small reads as before. A failed shell call is logged by code and the helpers fall back to their own reads; the sidebar then
  shows no clients and no counts (the old code degraded per read; `tests/unit/app-layout.test.ts` was rewritten for the one call).

### 5. Prefetch and links
- Sidebar, top bar and client switcher links are all `next/link` (checked `app-sidebar.tsx`, `top-bar.tsx`). The only plain `<a>` to app
  pages were two links in the builder's AI step card (Plan, Sending rules): now `AppLink` (next/link). Other `<a>` tags point outside the
  app, to files or to `#` anchors. `prefetch={false}` appears once (FilterForm's clear link), left as is.
- With the loading states, Next now prefetches every link in view down to its loading boundary, so the skeleton shows with no server
  round trip in production.

### 6. Client bundle
- Heavy libraries are already loaded on demand: pdfjs-dist (1,155 KB and 423 KB chunks) and @pdfme/pdf-lib (557 KB) through `import()`,
  the browser Supabase client through `lazy-browser.ts`.
- One fix: Settings > Locations' client component imported `formatPhone`, which pulled libphonenumber-js (a 120 KB chunk, 30 KB gzipped)
  into that page's bundle. The server page now formats the numbers; after the build, no client chunk contains libphonenumber.
- 5 largest client chunks (raw / gzip), before and after (identical: they are the lazy PDF chunks and the framework):
  1. 30_85pc89_mj9.js (pdfjs, lazy) 1,155.4 KB / 355.1 KB → same
  2. 3vn1_xukreqcv.js (pdf-lib, lazy) 556.6 KB / 225.3 KB → same
  3. 069q9g01n3tb4.js (Next runtime) 438.3 KB / 130.0 KB → same
  4. 317wwq7yfdwbg.js (pdfjs, lazy) 422.9 KB / 125.7 KB → same
  5. 2bfhb2-4k-l44.js (supabase-js, login and MFA pages and CSV import only) 230.3 KB / 59.5 KB → same
  Total client JS 6,032 KB before, 5,928 KB after (the libphonenumber chunk left).

## Measuring

- Query counts: `next dev` with `DEBUG_QUERIES=1`, one warm-up render, then one counted render of each page, signed in as a perf owner of
  the demo agency (Northside Heating & Air (Demo), 31 contacts; Trifecta Funding (Demo) for Funding HQ). Counts include Auth admin calls
  (the team's emails: 3 for the demo team). Waves: calls in the dev log that start 8 ms or more after the previous one (indicative; dev
  timing is noisy).
- Render time: `next build` + `next start` on 3200 against the lane-2 stack; request to last byte of the full HTML (a full page load, not a
  client-side navigation); 1 warm-up + 3 runs per sweep. The before build is aee13304, built from `git archive` into a gitignored folder
  inside lane 2 (`coverage/.before`, deleted afterwards; started with lane 2's `.env.local` loaded by a small wrapper, never read or
  copied), so before and after ran on the same machine at the same time, in turns: before, after, before, after. Two settings:
  - +20 ms per call: both builds point Supabase at a local proxy that holds every request 20 ms (a stand-in for the round trip between
    regions; staging's iad1 to us-west-2 is about three times that). 2 sweeps each, median of 6 runs. This is the meaningful column.
  - 0 ms: Supabase on the same machine. 4 sweeps each, median of 12 runs. This mostly measures CPU on a machine other programs were using:
    single runs of one page varied by 50 ms or more.
  A fresh session was made before each sweep (an expired access token makes the proxy refresh it on every request, which cost 60 ms a
  request in my first after-sweep until I found it).
- Scripts and raw numbers (gitignored, not committed): `tests/e2e/.auth/perf/` (setup, count, waves, time, ab, chunks, latency-proxy),
  `coverage/perf/`.

## Before and after (12 busiest pages first, by queries before; 3 more pages below the line) — ms columns SUPERSEDED: see "Fix round 1" (curl timings); query counts stand

| Page | Queries | Waves (dev) | Render ms, +20 ms per call | First byte ms, +20 ms per call | Render ms, 0 ms |
|---|---|---|---|---|---|
| Contact page | 39 → 31 | 5 → 3 | 238 → 161 | 234 → 72 | 118 → 83 |
| Client Home | 33 → 21 | 5 → 3 | 206 → 138 | 237 → 54 | 55 → 47 |
| Workflow builder | 32 → 19 | 5 → 3 | 267 → 151 | 258 → 67 | 82 → 64 |
| Deal page | 26 → 18 | 4 → 2 | 198 → 154 | 217 → 55 | 77 → 71 |
| Workflows | 26 → 14 | 4 → 2 | 145 → 106 | 151 → 72 | 53 → 38 |
| Agency HQ | 25 → 14 | 6 → 3 | 218 → 120 | 215 → 74 | 83 → 62 |
| Funding HQ | 24 → 16 | 5 → 4 | 241 → 175 | 330 → 40 | 74 → 90 |
| Deals board | 17 → 9 | 4 → 2 | 172 → 142 | 177 → 51 | 79 → 66 |
| Contacts | 16 → 8 | 5 → 3 | 230 → 199 | 237 → 53 | 103 → 86 |
| Payments | 13 → 6 | 4 → 2 | 109 → 76 | 115 → 50 | 33 → 23 |
| Results | 11 → 4 | 3 → 2 | 109 → 98 | 137 → 54 | 27 → 26 |
| Documents | 10 → 3 | 2 → 1 | 101 → 45 | 102 → 44 | 24 → 17 |
| My tasks | 8 → 3 | 2 → 1 | 94 → 55 | 97 → 58 | 31 → 21 |
| Settings | 8 → 1 | 2 → 1 | 118 → 45 | 118 → 44 | 23 → 17 |
| Clients | 7 → 2 | 3 → 2 | 96 → 90 | 107 → 53 | 26 → 23 |

- "First byte" is when the browser gets the page's header and loading state; before, the whole page came at once.
- Funding HQ at 0 ms (74 → 90) is the one page slower in a column: with no round-trip cost, its first reads wait for `app_shell`
  (8.5 ms of database time for 6 clients) where they waited for one client read (2.5 ms), and its new Funding layout check runs first.
  At +20 ms per call it is 66 ms faster.
- Every client page paid 8 calls for the shell on a full load before (6 in the (app) layout, 2 in the client layout); now 1. A client-side
  navigation renders only the new page, whose own reads are as before (its client and plan are 2 small reads there).
- A click on a link in view no longer waits for the server at all before showing something: the loading state is prefetched.

Pages still above 8 after their fix, and why:
- Contact page (31), Home (21), builder (19), deal page (18), Funding HQ (16), Agency HQ (14), Workflows (14), Deals board (9). Their
  remaining reads run in one or two parallel rounds, so more merging would save connections, not time. Home's dashboard (12 parallel
  reads) and the contact page (about 25 parallel reads) could each become one SQL function; I did not build those (large, and Funding
  HQ's reads are money reads gated on the money power by design, FR49). The team's email lookups (one Auth admin call per member, in
  parallel) are the last wave on five pages.

## Tests (the gate, in lane 2)

- `npm run build`: passed (last at 786bdf86; df91f098 changes tests only).
- typecheck (`next typegen && tsc --noEmit`): passed.
- lint: 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`, not mine).
- unit: 228 files, 5,280 tests passed.
- `npm run test:db`: 124 files, 6,072 tests passed.
- `npm run test:int`: 71 files, 652 tests passed.
- e2e, whole suite (385 tests, one worker). It ran four times; each run found what the loading states changed, and I fixed it:
  1. at 3bf7aa27-era code: stopped after 2 real failures (gated pages answered 200 under a loading state, fixed in e9dc6613) and a crash of
     this machine's Playwright workers (`0xC0000142`, 41 specs could not start; environmental).
  2. at e9dc6613: 345 passed, 5 failed, 35 did not run. Real: 3 checks that read a page once right after it loaded (fixed in d7e48b5d).
     Load flakes, passed on rerun: navigation (sign-in stayed on /login for 5 s), signing ("Sending..." for more than 5 s). The 5 spec
     files rerun: 78 passed.
  3. at 786bdf86: 360 passed, 3 failed, 22 did not run. Real: an axe check that ran before the streamed page's title, and two more
     once-only reads (fixed in df91f098, which also makes `hydrated()` wait for a loading state to give way). Flake: partners "sends a
     sign-in link to all active partners" (focus not back on the button within 5 s); it failed twice next to other specs, passed alone
     twice, and passed in run 4.
  4. at df91f098 (final): 385 passed, 0 failed, 0 did not run (33.5 min).
- `tests/e2e/loading.spec.ts` (the new check) passed in every run it reached.
- `npm run demo:reset`: done after the last e2e run (Trifecta Demo: 6 clients, 162 contacts, 159 deals).

## Deviations

- Pages moved into route groups (listed above). URLs did not change.
- Title stand-ins on the six record pages and on Home (above).
- Settings' loading state has no h1 of its own: the Settings layout keeps its header and menu, and the e2e checks that header. The
  Settings home has no loading state (it reads nothing of its own).
- A missing or foreign record page (contact, deal, workflow, lender, partner) answers 200 with the not-found page and noindex, where it
  answered 404. No test checks those statuses; keeping 404 there would need an existence read in a layout above each loading state (one
  more read per record page, and one per prefetched record link). Say if 404 matters there.
- The e2e enters the Funding pages' loading states from inside the Funding pages: entering from outside first runs the Funding layout's
  pack check (prefetched in production, not in `next dev`).
- Unlisted pages (approvals, reviews, proposals, imports, documents' sub-pages, packs, agency pages) got no loading state: the brief lists
  the groups; a generic one at `(app)/loading.tsx` would have no title to show.
- The shell is all-or-nothing: if `app_shell` fails, the sidebar shows no clients and no counts, where before only the failed part went.
- e71c232f alone broke `tests/unit/scripts/demo-safety.test.ts` (5 tests) by importing `server-only`; 65fad0a9 fixed it.
- Streaming changed when a full page load's content appears (React reveals a streamed part a moment after the HTML ends). Six e2e
  checks read the page once right after `goto` and were changed to wait first (d7e48b5d, df91f098), and the shared `hydrated()` and
  `axe()` helpers now wait for a loading state to give way and for the title.

## Concerns for later

- Staging: if the Supabase project still signs tokens with the legacy HS256 secret, `getClaims` cannot verify locally and calls the Auth
  server, twice per request (proxy and layout). Moving the project to asymmetric JWT signing keys keeps it local.
- Contacts: the page calls the `searchContacts` action, whose `begin()` does `auth.getUser()` (one Auth round trip before the search).
- The team's emails are one Auth admin call per member (`usersById`, batches of 10); a per-instance cache or a definer SQL function would
  remove that wave from five pages.
- Lane 1: no hook route, `connections.ts` or `monitoring/webhooks.ts` was touched. `admin-client-guard.test.ts` changed one allow-list
  path (the moved partners page); a merge may need to keep it.
- `app_shell` costs about 8.5 ms of database time with 6 clients and grows with the client count (`client_entitlements` per client); a
  client page's first reads wait for it on a full load. For agencies with hundreds of clients, take the plans out of the shell.
- Seen in the e2e server log, not from this task: a hydration mismatch on the partner portal's public pages (`method="post"` against
  `"POST"`) and a missing React key in WorkflowList's children from WorkflowsPage.
- The partners focus flake above: worth a look if it shows again.
- The perf owner (`perf-owner@example.com`) made for measuring was deleted at the end; the latency proxy was stopped.

## Fix round 1 (review task-99-review.md; ruling EN246)

Commit: f710f435 `fix(speed): Task 99 fix round 1 ...` (one trailer). Head is now f710f435.

**I1. A unit test for the shell helpers.** `tests/unit/data/shell.test.ts`, 6 tests. React's server `cache` is stood in by a per-test memo, so
each test is one render. It uses the fake Supabase client, with `getClaims` added. The six cases:
1. `getClient(id)` answers the listed client with that id (asked for the second of two listed clients), makes no `clients` read, and the
   render makes one `app_shell` call.
2. An unlisted id makes its own read, filtered by that id, and a null row is a 404.
3. With no `getShell()` in the render, `getClient`, `getMemberRoles` (filtered by the user id), `getEntitlements`, `getClients` and
   `getPackNames` each make their own read, and nothing calls `app_shell`.
4. A failed `app_shell` returns null and logs `("could not load the app shell", { code })` with no message. The helpers fall back to their
   own reads.
5. Unknown roles are dropped from `getShell().roles` and from `getMemberRoles()`.
6. `getEntitlements`: a listed client's plan row, a listed client with no row (`noEntitlements`, no read), and an unlisted client's own
   `client_entitlements` read (`p_client_ids: [8]`).

Mutations, each run against the new file and then reverted (`git diff` on `load.ts` empty afterwards):
- M6, `getShell` keeps unknown roles (`roles: shell.roles`): 1 test fails ("a role this code does not know is dropped").
- M7, `getClient` answers `shell.clients[0]`: 2 tests fail (the listed-client case, and the unlisted-client 404 case).

**m1.** The Agency HQ skeleton puts a "Needs you" heading and card above the tiles, as the page does.

**m2.** Accepted, not changed. Home's skeleton keeps the layout of a client that is set up (the tiles, then the 2fr/1fr grid). While
Getting started shows, the page leads with its checklist grid, and the skeleton cannot know which of the two applies.

**m3.** `PageSkeleton` takes `actions`, a 36 px placeholder in the header's actions slot, so the buttons' row keeps its room on a phone.
It is set on Contacts, Clients, Documents, Deals, Home, Funding HQ, Payments and Results. It is left off HQ and Workflows, whose primary
button is pinned to the bottom of the screen on a phone.

**m4 (ruling EN246).** Record-level not-found pages stay at 200 with noindex, as recorded in Deviations.
- New e2e check in `tests/e2e/loading.spec.ts`: a contact id that does not exist, and a contact of another client in the same agency,
  both show "This page could not be found.", carry a noindex robots tag, show nothing of the other contact, and answer the same status.
- The team-email reads go to C132.

**m5. Render times re-measured with curl.** Node `fetch` stalled on this machine.
- Builds: aee13304 (from `git archive`, in a gitignored folder, deleted afterwards) and f710f435.
- Both builds ran at the same time: after on 3200, before on 56331. The before build was checked: proxy URL inlined, no skeleton.
- For each page in turn: before, then after. Each got a warm-up, then 3 runs. 3 sweeps in all.
- Medians: +20 ms per call over 9 runs; 0 ms over 18 runs (two 0 ms passes of 3 sweeps).
- The machine was at 90 to 100% CPU from the other lane, so the 0 ms column mostly measures CPU.
- Query counts: dev counter, unchanged since the first report. This round reorders reads and adds or removes none.

This replaces the "Before and after" table above.

| Page | Queries | Render ms, +20 ms per call (curl) | First byte ms, +20 ms per call (curl) | Render ms, 0 ms (curl) |
|---|---|---|---|---|
| Contact page | 39 → 31 | 158 → 121 | 157 → 63 | 90 → 72 |
| Client Home | 33 → 21 | 157 → 125 | 156 → 51 | 37 → 31 |
| Workflow builder | 32 → 19 | 148 → 116 | 148 → 52 | 62 → 55 |
| Deal page | 26 → 18 | 155 → 118 | 155 → 53 | 65 → 57 |
| Workflows | 26 → 14 | 94 → 82 | 94 → 48 | 35 → 25 |
| Agency HQ | 25 → 14 | 165 → 96 | 164 → 55 | 40 → 28 |
| Funding HQ | 24 → 16 | 182 → 149 | 181 → 55 | 71 → 59 |
| Deals board | 17 → 9 | 136 → 103 | 136 → 44 | 56 → 51 |
| Contacts | 16 → 8 | 139 → 103 | 138 → 45 | 72 → 72 |
| Payments | 13 → 6 | 78 → 73 | 78 → 46 | 19 → 18 |
| Results | 11 → 4 | 85 → 75 | 85 → 44 | 24 → 19 |
| Documents | 10 → 3 | 75 → 47 | 74 → 47 | 20 → 14 |
| My tasks | 8 → 3 | 77 → 46 | 76 → 46 | 16 → 13 |
| Settings | 8 → 1 | 77 → 48 | 76 → 48 | 19 → 15 |
| Clients | 7 → 2 | 80 → 64 | 80 → 41 | 16 → 14 |

Two pages waited for their client for no reason, and the first curl pass showed it. With the code as of df91f098:
- Contacts: 155 → 169 at +20 ms.
- Funding HQ: 171 → 176 at +20 ms.

This round fixes both:
- Contacts reads its client first only when the leads filter needs the client's time zone. Otherwise the search, the team and the
  segments start at once.
- Funding HQ reads the viewer's powers beside the client, not after it.

After the fix, every page is faster at +20 ms per call. At 0 ms, Contacts is level (72 → 72). The other 0 ms differences are within the
noise: the first 0 ms pass had Contacts at 67 → 84, and the second at 72 → 69.

**m6.** No code change. The 300 ms e2e bound is tight in `next dev`.
- This round, `loading.spec.ts` failed twice with the CPU at 100%, at different pages each time (Contacts, then Workflows).
- It passed in the run before, and again at 91% CPU.
- Without a prefetch, client-side navigation to a gated Settings tab, or into the Funding pages from outside, first waits for that gate
  layout's 1 or 2 reads. In production the prefetch covers this.

**m7.** `packs/page.tsx` and `documents/templates/page.tsx` are back in their folders: their route groups had no loading state.
`docs/product/GHL-PARITY.md` names neither path.

**m8.** go-live.md §11(h) now says to read app errors on Agency HQ, not from a 5xx rate. A page that fails after its loading state has
shown answers 200 with the error page.

**Gate (fix round 1).**
- `npm run build`: passed, at the final code.
- typecheck: passed. lint: 0 errors, 2 warnings (`.superpowers` only, not mine).
- Unit: 229 files, 5,285 of 5,286 passed. Load flake: `proposals/what-if.test.ts` hit its 30 s timeout at 100% CPU. On rerun alone: 19/19.
- `npm run test:int`: 651 of 652 passed. Flake: `engine.test.ts` "a run moved onto a split..." expects the 20 contacts to spread over
  more than one path, and its random ids put them all on one. On rerun: 41/41. Not touched by this task.
- e2e, the specs this round touches:
  - First set: `loading`, `settings`, `design`, `navigation`, `signing-write`, `hq`. 79/79 passed.
  - Second set: `clients-contacts`, `funding-hq`, `results`, `lenders`, `loading`. 26 passed, 1 failed: the `loading` 300 ms flake above.
  - `loading` again: failed once more at 100% CPU, then passed 2/2 at 91%.
- `npm run demo:reset`: done (Trifecta Demo: 6 clients, 162 contacts, 159 deals).
- The measurement's perf owner was deleted. The proxy and both servers were stopped. The before copy and its node_modules junction were
  removed (the junction first, so the link was never followed).

# QA-2 agent 4, perf: speed and latency (2026-11-11)

Saved by the controller from the agent's hand-back (the harness refused the agent's write).

Target: the release/r8 production build (a5d1de2f) on http://localhost:3300 with the demo data and its local database (stack 573xx), and staging (https://trifecta-crm.vercel.app) look-only. Test member: `e2e-qa2-perf-admin@example.com` (admin of the demo agency, made with `tests/e2e/users.ts` addMemberToAgency + enrollTotp, as qa-capture.spec.ts does). Removed at the end: 0 auth users, 0 agency_members rows and 0 sessions left (checked with SQL).

## Summary

- **The local server is fast. The cost is in round trips.** With the database on the same machine, every main page's full HTML arrives in 4-159 ms (best of three passes, see the table) and the first byte in 3-68 ms, because every app page streams behind a `loading.tsx`. Database execution per page is small: 6-30 ms on most pages. The heaviest are HQ (47-116 ms), the funding deal page (51-103 ms) and Funding HQ (43-59 ms). What makes pages slow in production is how many Supabase requests they make (2 to 58) and in how many sequential waves (2 to 5), multiplied by the distance to the database.
- **P1 (High): staging's functions run in Washington (iad1), not Portland (pdx1).** Every response's `x-vercel-id` reads `iad1::iad1::...`; Vercel's docs say the second part is the region where the function ran, and iad1 is the default. The database is in us-west-2. So each sequential Supabase wave crosses the country (about 60-70 ms instead of 1-2 ms). On a page with 3-5 waves that is roughly 150-350 ms per page view and per server action. The fix is one setting (docs/go-live.md:237 already lists it as "still pending with Renan"). This is the largest gain available, and it needs no code.
- **P2: viewport prefetch multiplies the server work.** One desktop view of the contacts list sends 29 prefetches that each render the layouts on the server (4 Supabase requests each), about 130 Supabase requests in total against 14 for the page itself.
- **Phones:** 230-260 KB of gzipped JavaScript on public pages and 343-548 KB on signed-in pages, first visit. With real throttling (CPU 4x, 150 ms RTT, 1.6 Mbps) LCP is 1.2-2.3 s (good), but TBT is 86-383 ms and Lighthouse's time to interactive is 5.5-6.7 s. Desktop: LCP 60-1340 ms, INP 16-56 ms, CLS at most 0.047 on every page measured. INP on the throttled phone is under 200 ms except the contacts list (336 ms, typing while it hydrates) and Results (248 ms).
- **Advisors:** the 8 "RLS re-evaluates auth per row" warnings are false positives (the plan shows InitPlans, 0.06 ms). 5 of the 7 "unindexed foreign keys" are covered by other indexes or never used; 2 are queue tables that only matter when a client is deleted. The table without a primary key costs nothing. The 236 "unused" indexes are a weak signal on a staging database with little traffic: keep them.
- **Staging public pages (look-only):** `/login` first byte 958 ms on a cold function, then 341 and 196 ms warm; `/` redirect 894-930 ms cold, 131-193 ms warm; cached static files 93-119 ms.

Conditions: the PC's CPU was at 23-100% (other lanes' gates, and QA-2 agent 5 loading 10,000 contacts and 50,000 messages into the same database during this run). Every slow reading was repeated. Readings taken at 100% CPU were 3-10 times slower than the same page at 30-50% (`/clients/1/workflows` desktop: 13.6 s "ready" at 100%, 194 ms at 48%), so the table keeps the best of three passes and shows the CPU of that pass. The demo data is small (171 contacts, 172 deals, 9 demo messages). These are per-request costs. Agent 5 covers volume.

Controller's note on P1: the Vercel runtime log line for the C454 read (2026-11-11 06:04Z) printed `region=pdx1`, while every `x-vercel-id` on staging reads `iad1::iad1` and the deployment record lists `regions: ["iad1"]`. The function region setting is the thing to check; the `x-vercel-id` answer is the test after the change.

## How it was measured

- **Server time and TTFB:** curl with the member's session cookie, 4 loads per page, median of loads 2-4, three passes. The best pass is kept. "Server time" is the full HTML stream on localhost: proxy, layouts, page and all Supabase calls.
- **Supabase requests:** the release stack's Kong access log between a request's start and 0.9 s after its end. The app reaches PostgREST, Auth and Storage only through Kong. The count is the same on every load of a page (deterministic). The minimum across loads is kept, because other agents' traffic (about 1.4 requests a second) sometimes mixed in. Browser-side calls (the notification bell) are not counted.
- **DB time:** the difference in `pg_stat_statements` (roles authenticated and service_role) around one load, minimum of 3 or 5 loads. PostgREST runs 2 statements per request. A value marked "?" had more statements than the page makes, so other agents' work is mixed in.
- **Browser:** Playwright's Chromium 158 with an empty cache (a first visit). Desktop 1440 px, no throttling. Phone 390 px, CPU 4x slower, 150 ms RTT, 1.6 Mbps down (Lighthouse's mobile profile, applied through DevTools). LCP, CLS and long tasks come from PerformanceObserver. JS is the transfer size of the page's scripts. INP is the worst of three safe interactions: opening the Account menu, Ctrl+K for the command palette, and typing "con" in it.
- **Lighthouse 12.6.1** (`npx`, local cache, Chromium 158): mobile (simulated throttling) and desktop presets on 6 pages, and mobile with `--throttling-method=devtools` on 3. The simulated mobile LCP (3.7-5.9 s) is pessimistic here: Lighthouse attributes 92% of it to "render delay", because on localhost the streamed content lands after the scripts have run and the simulation then ties LCP to all that script work. With applied throttling the same pages show LCP 2.0-2.3 s.
- **SQL:** functions timed 5 times as the member (`set local role authenticated` with its JWT claims, as PostgREST does). Nested plans were read with `auto_explain` (log_nested_statements, analyze, buffers).

## Main pages

Server and TTFB: ms, local. Requests: Supabase requests the page itself makes. DB: ms of execution for those requests. HTML: kB gzipped. JS: kB transferred on a first visit (desktop run). LCP: Playwright desktop / throttled phone. LH mobile: Lighthouse simulated LCP (score) / applied-throttling LCP (score). TBT: throttled phone. INP: desktop / throttled phone (ms; "<16" = no interaction slower than 16 ms). CPU: the PC's load during the kept pass.

| Page | Server | TTFB | Requests | DB | HTML | JS | LCP desk / phone | LH mobile LCP | TBT phone | INP desk / phone | CPU % |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `/hq` | 26 | 18 | 13 | 47-116 | 35.7 | 506 | 164 / 1272 | 5717 (75) / 2275 (88) | 365 | 16 / 48 | 54 |
| `/clients` | 20 | 18 | 2 | 12.5 | 13.5 | 356 | 264 / 1220 |  | 93 | 24 / 24 | 85 |
| `/tasks` | 22 | 19 | 4 | 12.7 | 13.3 | 343.6 | 204 / 1240 |  | 86 | 24 / 40 | 65 |
| `/alerts` | 21 | 20 | 4 | 23.6 | 10.7 |  |  |  |  |  | 54 |
| `/agency/team` | 69 | 68 | 12 | 13.7 | 11.8 |  |  |  |  |  | 48 |
| `/packs` | 40 | 38 | 3 | 48.8 | 16.1 |  |  |  |  |  | 56 |
| `/clients/1` (home) | 38 | 31 | 25 | 18.3 | 23.8 | 358.1 | 748 / 1244 |  | 98 | 32 / 112 | 43 |
| `/clients/1/contacts` | 103 | 33 | 14 | 7.7 | 40.7 | 438.7 | 232 / 1452 | 4515 (76) / 2009 (89) | 317 | 32 / 336 | 46 |
| `/clients/1/contacts/9` | 116 | 36 | 42 | 26.5 | 37.4 | 433.9 | 488 / 1252 | 5678 (72) | 176 | 16 / 120 | 56 |
| `/clients/1/opportunities/14` | 120 | 31 | 29 | 25.1 | 27.7 | 547.5 | 472 / 1268 |  | 201 | 16 / 64 | 48 |
| `/clients/1/conversations` | 159 | 33 | 15 | 20.1 | 19.4 | 442.6 | 564 / 1388 |  | 168 | 32 / 112 | 44 |
| `/clients/1/calendar` | 101 | 21 | 24 | 29.7 | 21.6 | 390.6 | 460 / 1180 |  | 199 | 24 / 104 | 31 |
| `/clients/1/pipelines` | 72 | 24 | 15 | 17-92 | 19.3 | 504.2 | 644 / 1664 | 3900 (81) | 185 | 32 / 136 | 84 |
| `/clients/1/workflows` | 34 | 31 | 18 | 39.7? | 26.3 | 407.5 | 120 / 1296 |  | 129 | 16 / 96 | 43 |
| `/clients/1/workflows/23` (builder) | 67 | 27 | 27 | 21.9 | 24.5 | 444.8 | 160 / 1252 |  | 383 | 16 / 96 | 42 |
| `/clients/1/invoices` | 23 | 21 | 9 | 12.5 | 18.6 | 370 | 844 / 1336 |  | 338 | 40 / 160 | 48 |
| `/clients/1/documents` | 22 | 20 | 6 | 16.3 | 15.9 |  |  |  |  |  | 68 |
| `/clients/1/results` | 25 | 22 | 7 | 19 | 26.3 | 353.3 | 592 / 1352 |  | 286 | 32 / 248 | 77 |
| `/clients/1/reviews` | 21 | 20 | 9 | 9.4 | 12.3 |  |  |  |  |  | 76 |
| `/clients/1/settings` | 24 | 21 | 4 | 6.4 | 19.4 | 353.2 | 328 / 1244 |  | 169 | 48 / 96 | 34 |
| `/clients/1/settings/connections` | 37 | 23 | 17 | 13.7 | 37.1 |  |  |  |  |  | 68 |
| `/clients/2/conversations` | 98 | 26 | 13 | 11.9? | 17.3 |  |  |  |  |  | 57 |
| `/clients/3` (home) | 39 | 31 | 24 | 20.8 | 22 |  |  |  |  |  | 60 |
| `/clients/5` (home) | 50 | 37 | 25 | 17.8 | 23.6 |  |  |  |  |  | 77 |
| `/clients/5/business-audits` | 26 | 25 | 11 | 10.3 | 15.7 |  |  |  |  |  | 27 |
| `/clients/5/business-audits/1` | 64 | 62 | 17 | 11.2 | 30.4 | 516.4 | 1004 / 1332 |  | 241 | 32 / 96 | 35 |
| `/clients/5/prospecting/replies` | 69 | 26 | 18 | 15.9 | 15.7 |  |  |  |  |  | 93 |
| `/clients/5/opportunities/140` (proposal deal) | 88 | 33 | 31 | 17.7 | 28.1 |  |  |  |  |  | 88 |
| `/clients/6` (home) | 38 | 36 | 24 | 18.1 | 23.7 |  |  |  |  |  | 94 |
| `/clients/6/funding` (Funding HQ) | 89 | 29 | 27 | 43-59 | 38.6 | 516.4 | 992 / 1444 |  | 148 | 40 / 24 | 73 |
| `/clients/6/funding/lenders` | 22 | 20 | 7 | 11.9 | 16.7 |  |  |  |  |  | 53 |
| `/clients/6/funding/lenders/1` | 60 | 23 | 17 | 16.2 | 24.5 | 379 | 924 / 1276 |  | 334 | 48 / 56 | 48 |
| `/clients/6/funding/profile` | 55 | 21 | 18 | 13.2 | 17.8 |  |  |  |  |  | 46 |
| `/clients/6/opportunities/171` (funding deal) | 123 | 34 | 57 | 50.6-78.7 | 49.1 | 547.5 | 1340 / 1308 | 5945 (69) / 2286 (93) | 204 | 24 / 40 | 26 |
| `/clients/6/opportunities/142` (funding deal) | 96 | 30 | 58 | 102.9 | 48.9 |  |  |  |  |  | 67 |
| `/clients/6/contacts/145` | 106 | 42 | 51 | 35.7 | 50.2 |  |  |  |  |  | 49 |
| `/clients/6/settings/registrations` | 64 | 22 | 11 | 6.9 | 17.8 |  |  |  |  |  | 71 |
| `/clients/6/settings/vault-log` | 64 | 22 | 12 | 9.8 | 18.4 |  |  |  |  |  | 73 |
| `/login` | 4 | 3 | 0 |  | 5.4 | 259.5 | 416 / 1152 | 3659 (86) | 140 | <16 / 16 | 45 |
| `/apply/trifecta-funding-demo` | 17 | 16 | 4 |  | 8.4 | 230.2 | 136 / 1296 |  | 112 | 16 / <16 | 32 |
| `/b/northside-heating-air-demo/install-estimate` | 20 | 19 | 2 |  | 10.5 | 237.3 | 60 / 1320 |  | 117 | 16 / <16 | 48 |

Lighthouse desktop preset on `/login`, `/hq`, `/clients/1/contacts`, `/clients/1/contacts/9`, `/clients/6/opportunities/171` and `/clients/1/pipelines`: scores 96-100, LCP 729-1366 ms, TBT 0-57 ms. Applied-throttling mobile runs: TTI 5544 ms (`/hq`), 6700 ms (funding deal), 5841 ms (contacts list).

A client-side click costs about the same as the page itself: the contact page's RSC navigation made 44 Supabase requests, returned 51 KB and took 140-180 ms locally. The prefetched part holds only the loading state.

## The ten slowest things

### P1 (High): staging's functions run in iad1, the database in us-west-2

- **Evidence:** `curl -sI https://trifecta-crm.vercel.app/login` at 07:01:14Z, 07:01:23Z and 07:02:57Z: `X-Vercel-Id: iad1::iad1::<id>`. Vercel's request-headers page says this header holds "the region where the function executed". Its project config page says regions default to iad1. The edge-only answers (static files, the proxy's redirect) show `iad1::<id>`. The database is in us-west-2 (brief). docs/go-live.md:237: "Function Region: Portland, USA (West) – pdx1 ... Still pending with Renan: confirm it on each project".
- **Cause:** every Supabase request from a function crosses the country. A page's requests run in 2-5 sequential waves. On every page: the claims check and `app_shell` together, then `trifecta_client_ids` (src/app/(app)/layout.tsx:36-41). Then the page's first round and second round. The team needs the members first, then their emails. The funding deal page has a third round (src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/(deal)/page.tsx:186, :217, :249, with nested chains at :268-270). Every server action calls Auth first (P8), then its reads and writes.
- **Fix:** Vercel, project trifecta-crm, Settings, Functions, Function Region: `pdx1`. Then redeploy. Check that `x-vercel-id` reads `...::pdx1::...` on `/login`. Do the same on the production project before it takes real clients.
- **Expected gain:** about 60-70 ms per sequential wave. That is a typical AWS us-east-1 to us-west-2 round trip; it was not measured from inside Vercel, because signing in on staging is out of scope. So roughly 150-350 ms off every signed-in page view and 70-200 ms off every server action, with no code change. The proxy's JWT check stays local either way: staging's JWKS is ES256, so `getClaims` makes no Auth call.

### P2 (Medium): viewport prefetch renders the layouts again for every visible link

- **Evidence:** Playwright, `/clients/1/contacts` at 1440 px, 8 s after load: 49 prefetch requests. 20 were `/_tree` only (no data). 29 were full loading-boundary prefetches (no `Next-Router-Segment-Prefetch` header): `/hq`, the 13 client menu pages, `/tasks`, `contacts/import`, `contacts/new` and `contacts/1` to `contacts/13` (one per row on screen). One such prefetch, replayed with curl, makes 4 Supabase requests (`app_shell`, `trifecta_client_ids`, `clients`, `user_call_settings`), returns 16 KB and takes about 20 ms locally. At 390 px there were 8. After clicking Conversations there were 12 more. One desktop contacts view therefore costs about 30 server renders and about 130 Supabase requests, against 14 for the page itself. On Vercel each prefetch is a billed function call that pays P1's distance twice. The click then fetches the whole page anyway: with `loading.tsx`, the prefetch holds the layouts and the loading state only, and `staleTimes.dynamic` is off (node_modules/next/dist/docs/01-app/02-guides/prefetching.md, "Prefetching static vs. dynamic routes").
- **Cause:** every `<Link>` prefetches when it scrolls into view. No link in the app sets `prefetch`, except filter-form.tsx:39. Row links: src/components/contact-table.tsx:53 (`<Link href={`${base}/${c.id}`} className="row-link">`), and the same pattern in the deal board cards, the conversation list, tasks and lenders.
- **Fix:** prefetch row links on hover only, the docs' "Hover-triggered prefetch" (`prefetch={active ? null : false}` with `onMouseEnter`), in a shared `RowLink`. Keep the sidebar's prefetch. Later: Partial Prefetching shares one App Shell per route across all its links (adopting-partial-prefetching.md), so 31 contact rows would need one prefetch, not 31.
- **Expected gain:** 15 or more fewer server renders and about 60 fewer Supabase requests per contacts view at 1440 px, more on tall screens and long lists. The same applies to deals and conversations. A hovered row still shows its skeleton at once.

### P3 (Medium): the funding deal page makes 57-58 requests in 3-5 waves; lender-hub row security costs about 1 ms per table read

- **Evidence:** `/clients/6/opportunities/171`: 57 Supabase requests (52 PostgREST, 5 Auth), 106 statements and 51-79 ms of DB time; `/142`: 58 requests and 103 ms. Server time 96-123 ms locally at 26-67% CPU, the slowest page. HTML 49 KB gzipped (296 KB raw, 101 KB of it the RSC payload). Eleven lender-hub tables (lenders, lender_agreements, lender_programs, lender_criteria, lender_commission_rules, submissions, submission_stips, offers, commissions, commission_events, broker_profiles) have a restrictive policy `client_id = any(array(select private.module_client_ids('lender_hub')))`. That calls `client_has_module`, which calls `client_setup`, a plpgsql merge of the offer JSON. Timed as the member: `select count(*) from public.lenders` takes 1.0-1.8 ms warm and 8.9-17 ms as the first call on a connection; `public.contacts` takes 0.2-0.3 ms. `funding_lender_stats(6, ...)` (Funding HQ) reads about 10 of these tables: 20-50 ms warm and 99-220 ms cold. One call of it plus one of `funding_files()` ran 434 nested statements (auto_explain).
- **Cause:** the module rule is computed again for every gated table in every statement. It was already grouped once (migration 20261011050128_perf_module_client_ids.sql:15-24, "about 1 ms"). The page also waits on chained rounds: page.tsx:186, then :217, then :249 and the nested reads at :268-270.
- **Fix:** keep `private.client_modules (client_id, module)` filled by triggers on client_plans, agency_offer and clients.agency_id, and make `module_client_ids` a plain indexed read of it. Keep the existing `query_speed.test.sql` checks for every module key. On the page, start the third round's reads that need only the deal id (lender hub, powers, link) with the first round. Or read the lender-hub part through one `deal_lender_hub(p_deal)` RPC.
- **Expected gain:** about 10-15 ms of DB time per deal page. `funding_lender_stats` drops from 20-50 ms to about 10 ms. The 10-17 ms first-call spikes go. One or two fewer waves (70-140 ms with P1 unfixed, about 5-10 ms in pdx1).

### P4 (Medium): HQ has the most database work of any page

- **Evidence:** `/hq`: 13 requests, 26 statements, 116 ms of DB time in a clean reading at 100% CPU, and 47-65 ms in calmer readings. `agency_hq_summary()` takes 21-61 ms (warm-cold) and `funding_files()` 11-64 ms. Its nested plan ran 59 statements for one call. The RLS helpers `client_ids_of`, `agency_ids_with_role` and `admin_agency_ids` each took 13-14 ms on a connection's first use. For the funding client, `client_powers(c.id)` took 21.7 ms. `pg_stat_statements` over the whole session: `agency_hq_summary` 145 calls, mean 20 ms, max 110 ms; `funding_files` 144 calls, mean 16 ms, max 389 ms. HQ is every member's front door, and both functions scan every client of the agency, so this grows with the client count (agent 5 has the volume numbers).
- **Cause:** `agency_hq_summary` is one SQL function with `set search_path`, so Postgres never inlines it. It runs 8 CTEs under the caller's row security, `client_powers()` for each funding client, `hq_engine_problems()` and a connections subquery per client (migration 20261016205743_deadline_audit_and_hq_setup.sql). The layout then waits for `trifecta_client_ids` after `app_shell` (src/app/(app)/layout.tsx:36-41), one more sequential request on every page and every prefetch for an agency that has an AI-agency account, which includes Trifecta's own agency.
- **Fix:** (a) put `trifecta_client_ids` into `app_shell`'s answer. (b) In `agency_hq_summary`, read the money power once with a join on the money client ids instead of `client_powers(c.id)` per row. (c) Cache the HQ read per member for 30-60 s; it is a dashboard. The key must include the user id, because row security makes the answer per user.
- **Expected gain:** HQ's DB time from about 50-116 ms to about 20-40 ms, and one fewer wave on every page and prefetch (about 70 ms with P1 unfixed).

### P5 (Medium): team emails need one Auth call per member, after the members read

- **Evidence:** the Kong log shows `GET /auth/v1/admin/users/<id>` 6 times on `/clients/1/contacts/9`, `/calendar`, `/conversations`, `/pipelines` and `/workflows/23`, and 5 times on `/clients/6/funding` and both funding deals. It always comes after the `agency_members` read.
- **Cause:** `getClientTeam` (src/lib/data/team.ts:17-30) reads the members, then `emailsById` calls `usersById` (src/lib/team/users.ts:27-38), which makes one `auth.admin.getUserById` per member, 10 at a time. Its own ponytail note says: "fine up to a few dozen members. Past that, a security definer SQL function that returns the emails of the caller's agency members in one call". About 25 pages use it.
- **Fix:** that function: `public.client_team(p_client_id)` returning user_id, role and email for the client's agency members that the caller may see. It is checked through `private.accessible_client_ids()` and replaces the members read plus the Auth calls.
- **Expected gain:** 5 or more fewer requests per page and one fewer wave (about 70 ms with P1 unfixed, about 5 ms in pdx1). An agency with 25 members would otherwise pay 3 waves of Auth calls.

### P6 (Medium): phones download 343-548 KB of JavaScript on signed-in pages

- **Evidence:** first-visit script transfer (gzipped) is 230-260 KB on `/login`, `/apply` and the booking page, and 343-548 KB on signed-in pages (1.1-1.76 MB decoded). The heaviest are the funding deal and deal pages (548 KB), HQ and Funding HQ (506-516 KB) and the pipelines board (504 KB). On the throttled phone, TBT is 86-383 ms and the page is ready (no loading state left) after 2.4-4.6 s. Lighthouse with applied throttling: TTI 5.5-6.7 s. Lighthouse lists 97-192 KB of unused JS per page. The biggest pieces: supabase-js 59 KB (47 KB unused on HQ), react-dom 70 KB (25 KB unused), zod 31 KB (P7), and libphonenumber 28 KB on HQ, all of it unused there. INP on the throttled phone: 336 ms on the contacts list (a keydown waited 223 ms while the page hydrated) and 248 ms on Results; every other page measured was 160 ms or less.
- **Cause:** shared client components pull whole libraries into every page's graph. Part of it is the browser Supabase client on pages where one widget needs it, and phone formatting on HQ.
- **Fix:** P7 first. Load supabase-js lazily wherever one widget needs it, the way `src/lib/supabase/lazy-browser.ts` already does for the notification bell (src/components/notification-bell.tsx:13). Find which HQ component pulls in `src/lib/contacts/phone.ts` and keep libphonenumber out of it. Check the result with a bundle analyzer.
- **Expected gain:** 60-120 KB gzipped less per signed-in first visit, and about 0.5-1 s off time to interactive on a mid-range phone (an estimate from Lighthouse's bootup figures, not measured after a change).

### P7 (Medium): zod ships on every page through the browser error reporter

- **Evidence:** chunk `11rhfcsrd26tk.js` is zod v4 (395 "zod" strings, `BIGINT_FORMAT_RANGES`). It is listed in `rootMainFiles` of every route, for example `.next/server/app/(auth)/login/page/build-manifest.json`. It is 31-32 KB gzipped and 110 KB decoded. Lighthouse: 25-26 KB of it unused on every page measured, and 189 ms of bootup on HQ mobile.
- **Cause:** src/instrumentation-client.ts:3 imports src/lib/monitoring/browser.ts:4, which imports src/lib/monitoring/scrub.ts. scrub.ts:5 has `import { z } from "zod"` for `browserSchema` (:70), and only the server route src/app/api/errors/route.ts:2 uses that schema (through `browserReport`). Its top-level `z.object(...)` keeps zod in the bundle.
- **Fix:** move `browserSchema` and `browserReport` into a server-only file that the route imports. Leave `scrubRoute`, `scrubStack`, `errorShape` and `NOT_THE_APP` in scrub.ts.
- **Expected gain:** 31 KB gzipped and about 100-190 ms less script evaluation on a mid-range phone, on every first visit, including the public pages (login, apply, booking, document links).

### P8 (Low): every server action asks the Auth server who the user is before doing anything

- **Evidence:** src/lib/actions/common.ts:426, in `begin()`: `const { data: auth } = await supabase.auth.getUser();`. The Kong log shows `GET /auth/v1/user` with server actions. Pages and the proxy use `getClaims()`, which checks the ES256 token locally.
- **Cause:** one Auth round trip comes first in every action, before its own reads and writes.
- **Fix:** use `getClaims()` in `begin()`, but only if the security agents agree. `getUser` also refuses a session that was signed out before its access token expired. Row security still accepts that token until it expires, so it is not the only line of defence today.
- **Expected gain:** one fewer sequential request per action (about 70 ms with P1 unfixed, 5-10 ms in pdx1).

Controller's note: sec-access SA2 shows a signed-out token keeps working in the database for up to an hour; `getUser` in actions is the one place that refuses it today. Keep `getUser` until SA2 is fixed.

### P9 (Low): public pages are never cached, and staging's cold start is about 0.8 s

- **Evidence:** src/app/layout.tsx:31 reads the `theme` cookie in the root layout, so every route is dynamic, including `/login`, `/apply/*` and `/b/*`. The local build sends `Cache-Control: private, no-cache, no-store` on `/login`. Staging `/login`: first byte 958 ms cold, then 341 and 196 ms. Staging `/` (the proxy's redirect): 894 ms and 930 ms cold, 131-193 ms warm. A cached static file: 93-119 ms.
- **Cause:** a sign-in or a first visitor to a public page starts a function, and often a cold one. Booking and apply visitors are mostly first-time visitors.
- **Fix:** set the dark class with a small inline script before paint (react-best-practices `rendering-hydration-no-flicker`) and read the cookie in the (app) layout only. Then `/login` can be prerendered and served from the CDN. Booking pages stay dynamic, because they show live slots.
- **Expected gain:** `/login` in about 100 ms from the cache instead of 0.2-1 s.

### P10 (Low): creating a client takes 1.6-2.7 s in the database; an import chunk takes 0.9-1.5 s

- **Evidence:** `pg_stat_statements`, role authenticated: `create_client_with_pack` 13 calls, mean 1629 ms, max 2741 ms; `import_contacts` 6 calls, mean 914 ms, max 1546 ms. These are e2e and QA runs on this stack.
- **Cause:** not traced. Installing the pack (pipelines, workflows, templates) happens inside one call.
- **Fix:** run it once with `auto_explain.log_nested_statements` to find the slow step. Batch its inserts (`insert ... select from jsonb_to_recordset`), or create the workflows and templates after the response (`after()`).
- **Expected gain:** an estimated 1-2 s off the New client button. These are rare actions, hence Low.

## Advisors' performance items, judged on the local database

- **auth_rls_initplan (8 policies on user_call_settings and user_alert_settings): false positive.** The migration (supabase/migrations/20261017212339_calls_outbound.sql:50-51 and the policies after it) already wraps both calls: `user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2'`. Postgres stores that as `( SELECT (auth.jwt() ->> 'aal'))`, and the linter's "select auth.jwt()" pattern misses the parenthesis. As the member: `Index Scan using user_call_settings_pkey ... Index Cond: (user_id = (InitPlan 1).col1)`, both InitPlans run once, 0.06 ms. No speed change is needed. To silence the advisor, write `(select auth.jwt()) ->> 'aal'`.
- **unindexed_foreign_keys (7):** `vault_secrets (client_id, document_id)` and `(client_id, value_id)` are covered by the unique indexes on `document_id` and `value_id`. `clients_calendar_default_fkey (id, calendar_default_id)` is covered by `clients_calendar_default_idx (calendar_default_id, id) where calendar_default_id is not null`. `invoice_send_queue (client_id, invoice_id)` is served by its primary key on `invoice_id`. `state_deadline_skips (state, kind)` points at a reference table that the removed state rules no longer change. That leaves `invoice_send_queue.client_id` and `ai_reply_queue.client_id`. They are only read when a client is deleted (the cascade scans the queue), and both queues are small and short-lived (0 rows locally). Add `(client_id)` indexes only if those queues grow. Verdict: no action.
- **no_primary_key (private.outreach_blocks):** it has an identity `id` and a unique `(kind, value_sha256, client_id, source) nulls not distinct` that serves every lookup. A trigger forbids updates and deletes. No speed cost. `alter table private.outreach_blocks add primary key (id)` is one line of hygiene, for logical replication and tools that need a key.
- **unused_index (236):** a weak signal, since staging has had almost no traffic. Most are foreign-key covering indexes (`*_by_idx`, `*_contact_idx`, `*_opportunity_idx`) that deletes and cascades need, or indexes that serve rare features (the inbox search GIN indexes, booking, outreach). The write cost is small: on `messages` (18 indexes, 50,009 rows locally) the flagged ones are partial and 8-184 KB each. The largest index, `messages_body_search_idx` (7.6 MB), is the inbox search. Keep all of them, and review them again after 30 days of real traffic. Drop only an index that covers no foreign key and serves no query.

## Caching and streaming (checked against node_modules/next/dist/docs, Next 16.4.2)

- Streaming works. Every app page has a `loading.tsx` (50 of them), so the first byte comes in 3-68 ms locally while the data streams (full page up to 159 ms). The LCP text sits inside the streamed part. On real phones it painted at 1.2-2.3 s.
- Per-request deduplication is in place: `getClaims`, `getShell`, `getClient`, `getMemberRoles`, `getClientPowers` and `getClientTeam` are wrapped in React `cache()`. Reads are already started in parallel (the Task 99 comments).
- There is no cross-request cache anywhere: no `unstable_cache`, no `"use cache"`, no `revalidate`. The root layout's cookie read makes every route dynamic (P9).
- Prefetch: dynamic routes with `loading.tsx` prefetch their layouts on every view (P2). The prefetched data is not reused at the click.

## Row security and queries that are fine

- Row security on ordinary tables costs 0.2-0.3 ms per query: `client_id = any(array(select private.accessible_client_ids()))` runs once as an InitPlan, then an index scan.
- No SQL N+1 loop was found in the pages measured. Every page's request count is the same on each load, and reads are parallel. The only per-item loop is the Auth email lookup (P5).
- `app_shell()` is the most-called statement (2,415 calls, mean 4.8 ms). It runs on every page and every full prefetch, so P2 multiplies it.

## Staging public timings (look-only, from this PC, 11 requests spaced 3-20 s apart, 07:01-07:17Z)

| Request | DNS / connect / TLS (ms) | TTFB (ms) | Notes |
|---|---|---|---|
| `GET /login` (cold) | 174 / 186 / 251 | 958 | 200, `x-vercel-cache: MISS`, `x-vercel-id: iad1::iad1::...`, brotli, `private, no-store` |
| `GET /login` (+9 s) | 182 / 195 / 243 | 341 | same |
| `GET /login` (+1.5 min) | 73 / 87 / 130 | 196 | same, 13 scripts in the HTML |
| `GET /` (cold, 2 samples 15 min apart) | | 894, 930 | 307 to `/login` from the proxy, `x-vercel-id: iad1::...` |
| `GET /` (warm, 3 samples 3 s apart) | | 193, 138, 131 | 307 |
| `GET /_next/static/immutable/chunks/0d1bl-9v6kwen.js` (2 samples) | | 116, 93 | `HIT`, `age` 10,684 s, `public, max-age=31536000, immutable` |
| `GET /manifest.webmanifest` | | 119 | `HIT` |
| `GET https://uclvrurgjogbrqejpbxr.supabase.co/auth/v1/.well-known/jwks.json` | 120 / 140 / 188 | 397 | one ES256 key, so `getClaims` verifies locally; Cloudflare IAD to us-west-2 |

Also read-only through the Vercel connector: project trifecta-crm, Node 24.x, SSO protection on deployment URLs (all except custom domains).

## Not measured

- Staging's signed-in pages: signing in on staging is out of scope. P1's gain is estimated from the wave count and a typical cross-region round trip.
- Volume: agent 5 covers it. The DB times here are on the demo data.
- INP on drag-and-drop (the board) and the workflow canvas: only the three safe interactions were timed.
- Fix effects: nothing was changed, so every gain is an estimate.

## Files

- Measurement scripts and raw results: the session scratchpad (measure.mjs, browser.mjs, dbtime.mjs, pf2.mjs, lh/*.json, explain-hq.txt, explain-fls.txt), not committed.

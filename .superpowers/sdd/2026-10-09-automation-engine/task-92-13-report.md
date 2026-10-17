# Task 92-13 report: the docs and go-live doc, plus C135, C136 and C137 (lane 2)

**Status: DONE_WITH_CONCERNS.** Every gate step is green and `feat/lane2p` is pushed. The concerns are listed at the end.

- **Branch:** `feat/lane2p` in `Worktrees\lane2`, from `origin/feat/lane2o` at **e0e67101** (checked before any work). Head **e1e80a42**, pushed (`git push -u origin feat/lane2p`).
- **Stack:** lane 2 (563xx, app 3200). Before the e2e: `supabase db reset` (local), `seed:packs` (13 new), `demo:seed`. After it: `demo:reset`.

## Commits (in order)

| Commit | Subject |
| --- | --- |
| 71f3c07a | docs: GHL-PARITY SKIP rows re-marked LATE (EN180), recipes 503 line (92-13, C102, C77) |
| f694c19d | docs(go-live): every carried go-live line; cron and Stripe event lists pinned to the code (92-13, C135, C136, C28, C34) |
| fed88528 | fix(api): an /api address with no route answers 404 JSON for every method (92-13, C137) |
| e1e80a42 | docs(releases): Release 5 notes stub (92-13) |

## Rows

| Row | What changed | File:line |
| --- | --- | --- |
| C137 | New catch-all route: 404 `{"error":"Not found"}` with `Cache-Control: no-store` for GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS | `src/app/api/[...rest]/route.ts:1-6` |
| C137 | Proxy matcher: among `/api` paths only `/api/shell` and `/api/oauth/{google,stripe}/callback` go through the proxy; every other `/api` path skips it (was: all except worker, engine, errors, hooks, vault/dispose) | `src/proxy.ts:53-65` |
| C137 | Matcher unit test: unknown `/api` paths skip the proxy; new test lists every `/api` route file with its proxy choice, so a new route fails until it is listed | `tests/unit/proxy-matcher.test.ts` |
| C137 | e2e spec (3 tests) | `tests/e2e/api-not-found.spec.ts` |
| C137 | Deploy check: `curl.exe -i -X POST https://<app>/api/nope` answers 404 JSON | `docs/go-live.md:209` |
| C136 | `CONNECT_EVENTS` gains the five `customer.subscription.*` events (17 in all); comments name the test that keeps the doc equal | `src/lib/connectors/stripe/spec.ts:13-15, 113-133` |
| C136 | Unit test pins `CONNECT_EVENTS` (17) and compares go-live 11 (d)'s two destination lists with `PLATFORM_EVENTS` and `CONNECT_EVENTS` | `tests/unit/docs/go-live-lists.test.ts` |
| C136 | 11 (d) steps 2 and 4 print the 7 and 17 events (were "the events in Task 25's/26's notes"); new step 6 says where they come from | `docs/go-live.md:456, 458, 460` |
| C135 | 11 (b) lists all 23 jobs (6 added: `estimate-expiry`, `invoice-late-fees`, `recurring-invoices`, `results-emails`, `state-deadlines`, `subscription-reminders`) and names the drift test | `docs/go-live.md:400-436` |
| C135 | Drift test: every `cron.schedule` in the migrations, in stamp order, newest per name, less `cron.unschedule`; names must equal the doc's rows and plain-string schedules must match | `tests/unit/docs/go-live-lists.test.ts` |
| C28 | Health may flag a new hourly job (e.g. `state-deadlines`) once after deploy, until its first run; clears by itself | `docs/go-live.md:436` |
| C34 | Off Vercel, `x-forwarded-for` must be set, or every partner sign-in and referral-link limit shares one `unknown` count | `docs/go-live.md:225` |
| C77 | 503 line: "a wrong key, or for Google Ads lead forms a body that is not JSON" | `docs/connectors/recipes.md:29-30` |
| C102 | 32 SKIP rows re-marked (list below); legend, totals and section 4 lists updated | `docs/product/GHL-PARITY.md:3, 18, 22, 68-69, 538-548` and each row |
| §4 Stripe sandbox | New section 12 (a): the three subscription calls (`invoices.pay` on a connected renewal with `next_payment_attempt`, `expand` on the cancel DELETE, the five events reaching Connect), no second charge while Stripe retries (EN230), Smart Retries decision | `docs/go-live.md:544-553` |
| §4 Authorize.net sandbox | 12 (b): C1 `duplicateWindow`, C4 E00040 decision, C7 signature, BOM, void id, refund `authAmount`; the Transaction Key 24-hour note | `docs/go-live.md:555-562` |
| §4 click-throughs | 12 (c): Make/n8n/Google Ads (Break's menu path, the 50-character key); Calendly card wording (in 11 (d)); Twilio (recording with the Auth Token, ParentCallSid, "Stop." and "STOP!!!", never one account for staging and production); GoHighLevel (send `status`, export date format) | `docs/go-live.md:466, 564-571` |
| §4 firewall | `/i/*`, `/s/*`, `/partners/*` added; `/e/*` and `/pay/*` were there: added that the in-memory count starts over at 10,000 links a minute | `docs/go-live.md:221, 223` |
| §4 redirect URLs | Already in go-live.md (`/c/callback/google` and `/c/callback/stripe` at §6 and 11 (d)): no change | `docs/go-live.md:199, 217, 457, 463` |
| §4 EST- pre-check | Before the push with `20261015160232_estimates`: `invoice_prefix = 'EST-'` count must be 0 (the new `estimate_prefix <> invoice_prefix` check would stop the push) | `docs/go-live.md:39` |
| §4 deploy checks | `seed:packs` after each pack bump: already 11 (c) ("every release"); the new cron jobs: C135; Health once after deploy: C28 | `docs/go-live.md:448` |
| §4 hosting | Production's own Supabase secret key; rotate staging's service role key before real client data | `docs/go-live.md:398` |
| Conversations | Realtime: check `pg_publication_tables` lists `conversations` after R4a-3's push (section 1, step 4); Function Region `pdx1`, pending with Renan (section 6) | `docs/go-live.md:47, 203` |
| Release 5 notes | Stub: the ten migrations since Release 4 (R4a-1's re-stamped three, the `workflows.folder` drop with an optional pre-count, the inbound-text backfill inside `db push`), the Conversations menu item, Send later placeholder, the C137 change, the after-deploy check | `docs/releases/release-5-notes.md` |

### C102: each row changed

- **LATE (R8), 31:** A12, A21, A36, B16, B20, D3, D8, D25, E19, F11, F14, G3, J8, J11, J14, J17, J18, K11, K13, K14, L1, L2, L3, L4, M18, M19, M23, M24, O5, O14, R3. Decision cell now "LATE (R8): was SKIP: <old reason>", Owner "R8". F11, G3 and M23 (legal risk) are listed as "only once counsel approves".
- **LATE (R7), 1:** P10 SaaS mode and rebilling (EN180 (1): rebilling joins the R7 "Agency reseller" release).
- **Stay SKIP, 11:** vendor-model P5, P8, P9, P12, L5, H6, O17, Q4, F5; E8 (Google ended GBP chat: nothing to build); I12 (review gating).

### C136: kept, not deleted

`CONNECT_EVENTS` is now read: by the unit test that pins it and keeps go-live 11 (d) equal to it. `PLATFORM_EVENTS` (also unread before) is read the same way. Nothing in the app reads either at run time; the webhook routes accept every event and the providers' switches act on the ones they know.

## C137 proof

- **Docs read first:** `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`, `03-api-reference/03-file-conventions/route.md` (methods, OPTIONS, `params`), `dynamic-routes.md` (catch-all `[...x]` needs at least one segment).
- **The proxy (`src/proxy.ts`), before:** its matcher ran on every `/api` path except `api/worker`, `api/engine`, `api/errors` (exact), `api/hooks/`, `api/vault/dispose`. With no session it answers `307` to `/login` (a password-only session to `/mfa`). So an unknown `/api/nope` with no session would have got a redirect to sign in, never the 404; unknown paths under `/api/hooks/` skipped it and got Next's not-found page.
- **After:** the matcher's API part is `api/(?!shell$|oauth/(?:google|stripe)/callback$)`: those three routes keep the session check and refresh; every other `/api` path (the five public route families, unknown addresses) skips the proxy and reaches its route or the catch-all. The route-list test makes a new `/api` route fail `npm test` until it is listed with its choice.
- **RED (before the route and matcher):** `proxy-matcher.test.ts` 12 failed (11 "skips the proxy", the route list). e2e: run 1 stopped in global setup (see concerns); run 2: 2 failed, 1 passed: GET `/api/hooks/stripe-old-path-that-does-not-exist` answered 404 `text/html` (expected `application/json`), signed-in GET `/api/nope` answered the HTML not-found page (`"<!DOCTYPE"... is not valid JSON`); `/api/engine` 401 and `/api/shell` 307 already passed.
- **GREEN (one gate run, alone, no lock):** `tests/e2e/api-not-found.spec.ts` 3/3 in 39.8 s (warm-up 83/83 pages):
  1. With no session, `/api/hooks/stripe-old-path-that-does-not-exist`, `/api/nope`, `/api/hooks/stripe/connect` (no key) and `/api/shell/x`, each with GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS (`maxRedirects: 0`): 404, `application/json`, `{"error":"Not found"}` (HEAD: 404, no body). 28 checks.
  2. `POST /api/engine` without the secret: 401. `POST /api/shell` without a session: 307 to `/login` (still behind the proxy).
  3. Signed in (owner, MFA): `POST /api/shell` with the app's Origin and a body that is not JSON: 400 `{"error":"Not valid."}` (the real route wins over the catch-all); `GET /api/nope`: 404 JSON.
- **Build:** `/api/[...rest]` is a dynamic route (`ƒ`).

## The cron list (from the migrations, newest `cron.schedule` per name; no `cron.unschedule`)

23 jobs: `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds` (a CASE on the pg_cron version: `* * * * *` before 1.5), `estimate-expiry` `13 * * * *`, `health-check` `*/15 * * * *`, `invoice-late-fees` `9 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `recurring-invoices` `11 * * * *`, `results-emails` `7 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *` (scheduled twice, same schedule), `signing-stuck` `47 * * * *`, `stale-deal-sweep` `35 * * * *`, `state-deadlines` `7 * * * *`, `subscription-reminders` `17 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `workflow-purge` `27 3 * * *`. The same 23 as Release 4's report. None of the ten migrations since Release 4 schedules a job.

## Gate (each once)

- **unit:** 5472 passed / 241 files.
- **typecheck:** clean.
- **lint:** 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`, untracked ledger scripts, not this task).
- **build:** OK.
- **C137 e2e:** 3/3 (`tests/e2e/api-not-found.spec.ts` alone; `e2e.lock` checked absent in the same command each time).
- **int:** not run (no integration test added).
- Targeted runs during the work: `tests/unit/docs`, `tests/unit/connectors`, `tests/unit/payments`: 400/400.

## Ruling proposals

- **Ruling proposal: the proxy runs only on the `/api` routes that need a session** (`/api/shell`, the two OAuth callbacks); every other `/api` path skips it, and `tests/unit/proxy-matcher.test.ts` lists every `/api` route with its choice — why: the brief requires that an unknown `/api` address with no session gets the 404, not `/login`, and the proxy cannot know which addresses have a route; the list test keeps "a new route skips the session check" from happening silently — cost: a new `/api` route that needs a session must be added to the matcher and the list (the test fails until it is listed).
- **Ruling proposal: C102 split.** 31 rows LATE (R8); P10 LATE (R7) per EN180 (1); 11 stay SKIP: the vendor-model rows (P5, P8, P9, P12, L5, H6, O17, Q4, F5; the doc's own "GHL-only reseller model" group plus F5, GHL's own SMS ramp), E8 (Google ended it) and I12 (review gating) — why: EN180 keeps vendor-model skips; E8 cannot be built; review gating stays out on legal grounds — cost: the brief said "all except vendor-model"; E8 and I12 are two extra exceptions for the controller to confirm or reverse.
- **Ruling proposal: C136 keep, not delete.** `CONNECT_EVENTS` and `PLATFORM_EVENTS` are the source of go-live 11 (d)'s lists, held equal by a unit test — why: a doc list copied by hand drifted once already (Release 3's five events) — cost: none at run time.
- **Ruling proposal: release notes in `docs/releases/`.** The repo kept none (the ledger's `release-N-report.md` are the controller's working notes, outside the repo) — cost: the controller copies the finished notes into its release report or links this file.
- **Ruling proposal: one-time provider checks live in a new go-live section 12** (sandbox checks and click-throughs), apart from section 11's every-release list — cost: none.

## Concerns

1. **First RED e2e run stopped in global setup, not in the spec:** `next dev` on Windows logged `EPERM: operation not permitted, rename '.next\dev\server\app-paths-manifest.json.tmp…'` (three times) and the warm-up reported `/clients/0/settings/registrations answered 500`. No other node process was running in lane 2. The second run's warm-up passed 83/83 and the spec failed for the expected reasons. A Windows file-lock race in `next dev`'s manifest write; not caused by this task (the route did not exist yet). Worth watching if it recurs in a full run.
2. **`/api` itself (no segment)** is not matched by `[...rest]` (a catch-all needs a segment, per the docs) and still goes through the proxy: 307 to `/login` with no session; signed in it gets Next's not-found page. Not tested. `[[...rest]]` would cover it if wanted.
3. **The matcher's nested lookahead** is proven on `next dev` (e2e: unknown paths with no session got 404, not 307) and compiles in `next build`; not exercised on `next start`. The go-live §6 curl check covers it on the first hosted deploy.
4. **Section 12 states what to check, from the task reports** (T37, T41, T45/47, T48, T27–29/83, T70); none of it is confirmed against a real provider yet, by design.
5. **Release 5 notes stub** will need: R4a-2's migration and Send later; the re-stamp of `20261017082209_workflow_folders_polish` after R4a-2's `20261017085503` at merge (already noted in progress.md); R4a-3's Realtime migration.
6. **GHL-PARITY.md** "Approved in full by Renan on 2026-10-09 (… all SKIPs …)" is left as history; the Priority column of LATE rows stays "—" (Owner carries the release).

## Fix round 1 (review `task-92-13-review.md`: Approved, 2 Minor, 4 Nit; EN285 stands)

**Status: DONE.** One commit, pushed: **71731496** fix(api): route list covers every route file under /api, in a group or not; go-live and e2e probes (92-13 fix round 1). `feat/lane2p` e1e80a42..71731496.

| Item | What changed | File |
| --- | --- | --- |
| M1 | The route-list test walks all of `src/app` for `route.ts`, `route.tsx`, `route.js` and `route.jsx`. It drops `(group)` and `@slot` segments and keeps the addresses that are `/api` or start with `/api/`. Checked once: with a planted `src/app/(public)/api/planted/route.ts`, the old test passed (87/87, the gap) and the new one failed (`+ "/api/planted"`). The plant was then removed, and the test passed 88/88. | `tests/unit/proxy-matcher.test.ts` |
| M2 | The C34 line lists the three readers of `x-forwarded-for`: the partner portal's limits; the `/c/*` "Too many tries" limit (120 dead links a minute; it then tries `x-real-ip`, then one `unknown` bucket; `src/lib/connectors/invites.ts:107`); and the IP recorded with a `/d/*` link's agreed authorizations (none without it; `src/app/(public)/d/[token]/authorizations/route.ts:29`). | `docs/go-live.md:225-231` |
| N3 | The §6 C137 check adds `curl.exe -i -X POST https://<app>/api/shell` with no session: `307` to `/login`. This proves the session routes still go through the proxy on the host's router. | `docs/go-live.md:209` |
| N4 | e2e: `GET /api/hooks/in/x` answers the route's own `405` `{"error":"Method not allowed"}` (`src/app/api/hooks/in/[publicId]/route.ts:91-92`), so a dynamic route also wins over the catch-all. | `tests/e2e/api-not-found.spec.ts` |
| N5 | Bare `/api` is pinned in the "goes through the proxy" list. No route answers it, because a catch-all needs a segment, so with no session it gets a 307 to `/login`. | `tests/unit/proxy-matcher.test.ts` |
| N6 | The brief's "50 SKIP rows" (plan row C102) counted the lines that contain "SKIP", not the rows. The base `GHL-PARITY.md` held **43** SKIP rows (its own totals table and "SKIP items (43)" list say so). The other 7 lines were the legend, the totals and the section 4 text. All 43 were handled: 32 LATE and 11 SKIP. | — |

**Tests:**
- Touched unit files (`tests/unit/proxy-matcher.test.ts` and `tests/unit/docs/*`): 98/98.
- Typecheck: clean.
- Lint: 0 errors, the same 2 warnings in the untracked ledger mock scripts.
- C137 e2e spec, run alone with `e2e.lock` checked absent first: 3/3 in 42.9 s, warm-up 83/83.
- `demo:reset` run after the e2e.

**Concerns:** none new.

# Engine Task 0: report

**Status: DONE.** The worktree is `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, now 2 commits ahead of base 1bebacf. Nothing was pushed. The first attempt stopped with NEEDS_CONTEXT; this run follows ruling EN9 (progress.md:19), which took every recommendation from that report.

## Commits

| SHA | Subject | Keep or revert |
|---|---|---|
| `7312fea` | chore(test): local ports come from the environment, defaults unchanged | permanent, merges to main |
| `dca4a38` | chore(local): engine worktree ports | **temporary: revert before the engine merges to main** |

## Files changed

### `7312fea` (Part A)

- `tests/e2e/app-url.ts` (new)
  - Loads `.env.local` itself, with the same try/catch as before. The load moved here from `playwright.config.ts`, because the config imports `mock-ghl` before its own code runs.
  - Exports `APP_URL` = `process.env.APP_URL ?? "http://localhost:3000"`.
  - Exports `GHL_MOCK_PORT` from `process.env.GHL_MOCK_PORT ?? "4599"`. It must be 1 to 5 digits within 1–65535, otherwise it throws.
- `playwright.config.ts`: imports `APP_URL` first, then uses it for `use.baseURL` and `webServer.url`. Its own `loadEnvFile` block is gone (now in `app-url.ts`). The "port taken" comment now names PORT.
- `tests/e2e/mock-ghl.ts`: imports `GHL_MOCK_PORT` from `./app-url` instead of the literal 4599. `GHL_MOCK_URL` is built from it as before.
- `tests/e2e/design.spec.ts`: the five cookie `url`s now use `APP_URL`.
- `tests/e2e/document-link.spec.ts`:
  - The cookie `url` uses `APP_URL`.
  - The two origin checks use `APP_ORIGIN = new URL(APP_URL).origin`.
  - The `/d/` regex is built from `APP_ORIGIN` with regex escaping. I checked it with a scratch script: it gives the same pattern as before for 3000, matches 3100, and rejects 3000, `localhostX3100`, and a token one character too long.
- `tests/e2e/proposals.spec.ts`: the cookie `url` uses `APP_URL`. The PDF check is now `` not.toContain(`${new URL(APP_URL).host}/p/`) ``.
- `scripts/seed-demo.ts:87`: the demo login note says "sign in at `${process.env.APP_URL ?? "http://localhost:3000"}/login`". In this worktree it printed `http://localhost:3100/login`.

### `dca4a38` (Part B, temporary)

- `supabase/config.toml`: the port list below, plus `[auth] site_url = "http://localhost:3100"` and `additional_redirect_urls = ["https://127.0.0.1:3100", "http://127.0.0.1:3100/**", "http://localhost:3100/**"]` (EN9.2). Nothing else changed. The comment above `site_url` still says 3000, and the revert restores the matching value.
- `tests/unit/scripts/demo-safety.test.ts`: lines 42, 74 and 86 change from 54321 to 55321. **This goes one step past EN9.1, which named only line 42.** Lines 74 and 86 also pin the config's API port:
  - Line 86 is the test "demo script refuses a key that does not belong to the local stack". With only line 42 changed it failed: the script refused on the URL's port before it reached the key check, so the expected "npx supabase start" hint never appeared. The failing run showed exactly that message.
  - Line 74 is "the right port over https"; it still passed, but no longer tested what its comment says.
  - Both lines are in the temporary commit, so the revert restores all three.

### Not committed

- `.env.local`: created from scratch, never copied. `git check-ignore -v .env.local` gives `.gitignore:34:.env*`.
- `.demo/login.md`: written by `demo:reset`. `.gitignore:56:/.demo/` ignores it.
- The working tree is clean.

## config.toml port keys (Part B)

| key | from | to |
|---|---|---|
| `project_id` | AI_CRM_Platform | AI_CRM_Platform_Engine |
| `[api] port` | 54321 | 55321 |
| `[db] port` | 54322 | 55322 |
| `[db] shadow_port` | 54320 | 55320 |
| `[db.pooler] port` (pooler disabled) | 54329 | 55329 |
| `[studio] port` | 54323 | 55323 |
| `[local_smtp] port` (Mailpit) | 54324 | 55324 |
| `[analytics] port` | 54327 | 55327 |
| `[edge_runtime] inspector_port` | 8083 | 8183 (EN9.3) |

The commented `# smtp_port = 54325` and `# pop3_port = 54326` lines were left as they are.

## Grep hits (item 6) and what I did

The search was for `3000|4599|5432[0-9]` in `src/`, `scripts/`, `tests/`, `supabase/migrations`, `supabase/seed*`, plus `playwright.config.ts`, the vitest configs, `next.config.ts` and `package.json`.

- **Changed** (real local addresses): `playwright.config.ts:24,27`, `tests/e2e/design.spec.ts:21,28,193,775,849`, `tests/e2e/document-link.spec.ts:103,117,118,250`, `tests/e2e/proposals.spec.ts:320,328`, `tests/e2e/mock-ghl.ts:16`, `scripts/seed-demo.ts:87`.
- **Left as is:**
  - Unit and integration tests that build `new Request("http://localhost:3000/...")` and make no network call (item 5): `tests/integration/document-link.test.ts:60`, `vault.test.ts:245`, `worker-route.test.ts:11`, `tests/unit/funding/offers.test.ts:515`, `tests/unit/vault/link.test.ts:266,317`.
  - Mailpit fallbacks (item 3): `tests/e2e/users.ts:842`, `tests/integration/invite.test.ts:20`.
  - A comment only: `scripts/add-member.ts:5`.
  - `demo-safety.test.ts` fixture rows for pure functions that take the port as an argument.
  - Numbers that are not addresses: prices in `src/lib/proposals/software-prices.json`, amounts in `scripts/demo-data.ts:626,629`, a sort key in `tests/unit/ghl/client.test.ts:359`, and phone numbers `+15551230001`.
- **No hits** in `supabase/migrations`, `supabase/seed*` or `next.config.ts`.
- **Deferred under EN9:** `scripts/add-member.ts` has no local-only guard (pre-existing). The brief's `LOCAL_SUPABASE_API_PORT` was dropped (EN9.1), because the guard follows the config.toml `[api]` port.

## `.env.local` variable names (values not shown)

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `GHL_BASE_URL` (empty), `APP_URL`, `PORT`, `GHL_MOCK_PORT`, `MAILPIT_URL`.

The two keys came from this worktree's `npx supabase status -o env`: `PUBLISHABLE_KEY` and `SERVICE_ROLE_KEY`. The script that wrote the file first checked that `API_URL` was `http://127.0.0.1:55321`. `WORKER_SECRET` is 24 random bytes in hex, and `VAULT_KEK_V1` is 32 random bytes in base64. `LOCAL_SUPABASE_API_PORT` was left out (EN9.1).

## Docker (`docker ps`, both stacks)

- **Before `supabase start`:** only the funding stack ran, as `supabase_{analytics,auth,db,inbucket,kong,pg_meta,realtime,rest,storage,studio,vector}_AI_CRM_Platform`, on host ports 54321–54324 and 54327. All were "Up 19 minutes". `supabase_vector_AI_CRM_Platform` was already "Restarting", before I did anything.
- **After:** the same set ran a second time with the suffix `_AI_CRM_Platform_Engine`, plus `supabase_edge_runtime_AI_CRM_Platform_Engine`, on host ports 55321–55324 and 55327. imgproxy and pooler were stopped (disabled).
- **At the end:** the funding containers were all "Up 33 minutes", so none were restarted. The engine's own vector container also keeps restarting, the same as the funding one. Logs are not used by any suite.
- **During the e2e run** (by PID check): this worktree's app listened on 3100 and its GHL mock on 4699. At the same moment the **funding checkout's** e2e run had its app on 3000 and its mock on 4599 (`C:\Users\Renan\Desktop\AI CRM Platform\node_modules\playwright` worker). The two suites ran concurrently without colliding.

## Verify (in this worktree, with the funding stack running)

| step | result |
|---|---|
| `npm run gen:types` | output identical to the committed `src/lib/database.types.ts` (only line endings differed; restored). The stack matches the funding one |
| `npm run typecheck` | pass |
| `npm run lint` | pass |
| `npm test` | 116 files, **2811 passed** |
| `npm run test:int` | 9 files, **58 passed** |
| `npm run test:db` | 32 files, **2131 tests, PASS** |
| `npm run test:e2e` | **174 passed** (9.5 min), one worker, app on 3100, mock on 4699 |
| `npm run demo:reset` | exit 0. Seeded the 5 demo clients; the login note names `http://localhost:3100/login` |

The e2e log contains `[WebServer]` error lines saying "could not change the theme". They come from `design.spec.ts:670`, which deliberately aborts every server action and asserts the alert and the log. Every test passed, and no test failed or needed a rerun.

## Next.js 16 and Playwright port behaviour (EN9.5)

- `next dev` takes `-p/--port`, default 3000, env `PORT` (`node_modules/next/dist/docs/01-app/03-api-reference/06-cli/next.md:70`). `PORT` cannot be set in `.env` (lines 349–355), because the server boots before env files load.
- Playwright starts the web server with `{...DEFAULT_ENVIRONMENT_VARIABLES, ...process.env, ...webServer.env}` (`node_modules/playwright/lib/runner/index.js:873-875`). Since `app-url.ts` loads `PORT=3100` into the runner's environment, the e2e dev server ran on 3100 (confirmed with netstat).
- **A manual `npm run dev` in this worktree needs `npm run dev -- -p 3100`,** or `PORT=3100` in the shell. Without it, Next uses 3000, which is the funding app's port.

## Concerns

1. **The Part B revert must be done before the engine merges to main.** Search for "chore(local): engine worktree ports" (`dca4a38`). It touches `supabase/config.toml` and three lines of `tests/unit/scripts/demo-safety.test.ts`. Line 42 was ruled in EN9.1; lines 74 and 86 are my addition, explained above.
2. **Sign-ins in one browser overwrite each other.** Both apps run on localhost with a Supabase cookie name derived from `127.0.0.1`, and cookies are not separated by port. Signing in to both checkouts in the same browser therefore overwrites the other session. This affects manual use only: Playwright isolates each test's context.

## Cleanup round 1

**Status: DONE.** One permanent commit, `fca4d36` chore(test): validate local test URLs and ports. It sits on top of `7a5e815`, the docs-only plan commit, which was not touched. `dca4a38` was not touched either. Nothing was pushed.

### Fixes

- **m1. Port validation now has a committed test.**
  - The check moved into a pure `parsePort(raw, fallback, name = "The port")` in `scripts/shared.ts`. That file is where `isLocalUrl`, `apiPortOf` and `isLocalApiUrl` already live, and `tests/e2e/users.ts` already imports from it.
  - It keeps the requested `(raw, fallback)` shape, plus an optional third argument so the error names the variable (`GHL_MOCK_PORT must be a port number from 1 to 65535, not "…"`).
  - Unset or empty returns the fallback. Otherwise the value must be digits only, from 1 to 65535, or it throws.
  - The unit rows are in `tests/unit/scripts/local-ports.test.ts`:
    - accepted: unset, `""`, `"4699"`, `"1"`, `"65535"`
    - refused: `"0"`, `"65536"`, `"4599x"`, `" 4599"`, `"4599 "`, `"-1"`, `"4599.0"`, `"1e3"`, `"0x10"`
  - I put the helpers in `scripts/shared.ts` rather than in `app-url.ts` so the unit test does not load `.env.local` as a side effect of the import.
- **m2. APP_URL is now validated.** `parseAppUrl(raw, fallback)` treats an empty value as unset. The URL must be http or https with a host, otherwise it throws `APP_URL must be an http or https address with a host, not "…"`. It returns the origin, so a trailing slash or a path is dropped; the default is unchanged at `http://localhost:3000`. The new test file has rows for it, covering 6 accepted values and 6 refused ones: `localhost:3100`, `ftp://…`, `file:///…`, `not a url`, `http://`, `" "`.
- **m3. PORT now always follows APP_URL.**
  - `app-url.ts` exports `APP_PORT = portOf(APP_URL)`. `portOf` takes the port written in the URL, or else the protocol default (80 or 443), and has its own test rows.
  - `playwright.config.ts` passes `PORT: String(APP_PORT)` in `webServer.env`. That entry overrides any PORT in the environment, so the two can no longer differ.
  - I used the protocol default rather than the suggested `|| "3000"`. With `|| "3000"`, `APP_URL=http://localhost` would make the dev server start on 3000, the funding app's port, while Playwright waited on port 80.
  - `PORT=3100` in `.env.local` is now redundant for e2e. It is harmless and was left in place.
- **m4. The demo login note now shows the right dev command.** `seed-demo.ts` reads `parseAppUrl(process.env.APP_URL, …)` right after `localServiceClient()`, which loads `.env.local`, so a bad APP_URL stops the script before anything is deleted or written. The note says `npm run dev -- -p <port>` when the port is not 3000; in this worktree it reads: "Start the app with `npm run dev -- -p 3100`, then sign in at http://localhost:3100/login."

### Verify (this worktree, funding stack untouched)

| step | result |
|---|---|
| `npx vitest run tests/unit/scripts/local-ports.test.ts` | **31 passed** |
| `npm run typecheck` | pass |
| `npm run lint` | pass |
| `npm test` (full unit run) | 117 files, **2842 passed** |
| `PORT=3999 npx playwright test tests/e2e/document-link.spec.ts` | **8 passed** (29.2 s). The dev server listened on **3100**, not on the wrong shell value 3999, which shows m3 works. I used 3999 rather than 3000 so a failure could not try the funding app's port |
| `npm run demo:reset` | OK. The login note line is as quoted above |

### Concerns

None new. The two concerns above still stand: the Part B revert, and the shared cookie when one browser signs in to both checkouts.

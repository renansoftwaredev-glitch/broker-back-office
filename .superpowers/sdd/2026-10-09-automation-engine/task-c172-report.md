# Task C172 + C183 report (lane 2)

Branch `feat/lane2-c172` from `origin/feat/automation-engine` bab3d9d2, worktree `AI CRM Platform Worktrees\lane2` (stack
`AI_CRM_Platform_Lane2`, 563xx, app 3200). **Status: DONE_WITH_CONCERNS** (concern: the lost request itself is not
explained, see "Not known" and "Residual risk"). Full gate green; `feat/lane2-c172` pushed at **674ec8e4** (4 commits on bab3d9d2).

## Commits

| Commit | Subject |
|---|---|
| e0fc2259 | test(e2e): C183 the folder drag waits for the list's refresh after the bulk move |
| 318f2333 | fix(auth): C172 a factors read that got no answer keeps the person on the code page |
| 6226ceba | fix(auth): C172 the setup, set-password and step-up reads treat no answer as no answer too |
| 674ec8e4 | test(e2e): C172 the code-page test's note counts the two runs it explains (the third loss was on the sign-in page) |

Files: `tests/e2e/workflows.spec.ts` (+4), `src/app/(auth)/mfa/page.tsx`, `src/app/(auth)/mfa/enroll/page.tsx`,
`src/app/(auth)/set-password/page.tsx`, `src/components/funding/step-up.tsx`, `src/lib/auth/messages.ts` (`noAnswer`),
`tests/unit/auth-messages.test.ts` (new), `tests/e2e/auth.spec.ts` (2 tests + 1 check). No migration, no config change, no
package change. `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` were not touched or staged.

---

## C172: the full-run sign-in failure

### Root cause (two lines)

A browser request to the local Auth API now and then gets no answer: it never reaches Kong (no line in Kong's or GoTrue's log).
The code page (`/mfa`) treated any failed authenticator read as "not signed in" and sent the person to an empty sign-in form
with no word of why; the sign-in page shows "Could not sign in right now. Try again." for the same loss.

### Evidence

All from the stacks' own logs (`docker logs` of the Auth and Kong containers, read only). Lane 1's logs were read, never written,
because the R5a-1 failure happened in lane 1's stack.

1. **R5a-1 gate, conversations-autopilot.spec:116 (lane 1, 2026-10-23 01:29:06Z).** GoTrue: browser `POST /token`
   (password) 200 in 74 ms, then **one** browser `GET /user` 200 in 32 ms, then nothing from the browser for 21 s (the next
   test). Kong: `OPTIONS /auth/v1/user` x1 and `GET /auth/v1/user` x1. Every passing sign-in shows two of each (the code page's
   read runs twice under React's dev double effect): in lane 1's Auth history 28,918 browser sign-ins go password, `GET /user`,
   `GET /user`, challenge. So one of the two reads never reached Kong; the code page then sent the person to `/login`, which
   matches the report's snapshot (empty form, no error, stuck on `/login`).
2. **C171 gate, grants.spec:51 (lane 2, 2026-10-20).** Kong: `grantAccess` (`POST /rest/v1/client_grants`) at 01:00:51Z, then
   **no browser request at all** (no `OPTIONS` and no `POST /auth/v1/token`) until the afterAll deletes the users at 01:01:11Z.
   The page said "Could not sign in right now. Try again.", which the sign-in page shows for an error that is neither 429 nor
   invalid_credentials: here the fetch itself failed (`AuthRetryableFetchError`, status 0). Same loss, on the sign-in page.
3. **Release 7, design.spec:540** ("the code field never appeared" after `/mfa` was reached): the release stack's containers
   were removed since, so no logs. The shape is the code page's bounce of item 1 (it reached `/mfa`, then left it).
4. **Deterministic reproduction.** A probe dropped only the second of the code page's two `GET /user` reads (connection reset),
   as in item 1. On bab3d9d2: ends on `/login`, h1 "Sign in", `email=empty password=empty`, no error. On the fix: stays on
   `/mfa`, "Enter your code". The new e2e test (every read dropped) failed on bab3d9d2 with the page snapshot "Sign in", empty
   fields; it passes on the fix.

### Candidates ruled out (each with evidence)

| Candidate | Result |
|---|---|
| Local Auth rate limits | **No 429 ever**: lane 1's GoTrue history 754,819 requests (since 2026-10-10), lane 2's 523,525 (since 2026-10-14). No 4xx/5xx at either failure moment. The committed limits stay. |
| Session cookie or refresh racing a redirect | `/login` and `/mfa` are outside the proxy matcher; no `refresh_token` grant near either failure; no `Set-Cookie` on any response of the sign-in path (probe logs every response). |
| `/mfa` compiled on demand under load | The page did render and ran its read (the one `GET /user` came from it); global setup warms `/mfa`. |
| Typing before hydration | In item 1 the form's React handler ran (the `POST /token` comes from `onSubmit`); `hydrated()` guards every form. In item 2 nothing reached Kong at all, also not a plain form post (that would be a `POST /login` to the app, which renders the form again, not the error). |
| CPU load alone | 760 browser sign-ins at 100% CPU (6 busy threads beside the run): **0 failures** (60 in 3.7 min, 700 in 29 min). Node, 4,000 requests on fresh connections to Kong at 100% CPU: 0 errors (slowest 1.9 s). Chromium, 2,000 cross-origin preflighted fetches to Kong from fresh contexts: 0 errors. |
| A run-wide network fault | Full run 2 logged every failed browser request (all pages, all tests): 3,207 `HEAD notifications` aborted by navigation (the bell's poll), the 3 resets the new test makes on purpose, and the planned failures of tests that abort a request; **no** unplanned failure. |

Not known: why a request is lost before Kong. Both recorded losses happened at sign-in, within a second of the page load; in
item 2 it was the context's first request to the Auth port. Docker Desktop's backend log (covers item 1) and the Windows event
logs show nothing at 01:29:06Z. It was not
reproduced on demand. Rate: 2 lost requests in the recorded history (tens of thousands of browser Auth requests).

### Fix

- `src/app/(auth)/mfa/page.tsx`: only an answer moves the person on (no authenticator: `/mfa/enroll`; not signed in:
  `/login`). A read with no answer keeps them on the code page; Verify is no longer disabled until the read is back, and it
  reads again, saying "Could not check the code right now. Try again." if it still cannot. A real person on a weak phone
  signal would have been thrown back to an empty sign-in form after typing their password; that is fixed.
- The same mistake in the siblings (6226ceba): the setup page (`/mfa/enroll`) and `/set-password` sent a lost read to `/login`;
  the vault's step-up said "Your account has no authenticator app set up. Sign in again." One check, `noAnswer()` in
  `lib/auth/messages.ts` (the library's retryable fetch error, by class name, so the lazily loaded step-up imports nothing), is
  used by all four.
- The sign-in page is unchanged: "Could not sign in right now. Try again." is the right words for a lost request.
- No retries and no longer timeouts (brief). No storage-state reuse: many specs need a fresh sign-in (the step-up waits for the
  next TOTP period after it, `ageMfa` edits the session's MFA claim, users are deleted and made again per spec), and with
  refresh-token rotation shared sessions would revoke each other; it would only lower how often a loss is met, not remove it.

**Residual risk:** a lost request on the sign-in page itself (the grants.spec:51 shape) can still fail a test. It is honest UI
for a person, and the brief rules out retries. Seen once in the recorded history.

### `supabase/config.toml`

No change. The committed file on feat already holds the local-only limits (`email_sent = 1000`, `sign_in_sign_ups = 1000`,
`token_verifications = 1000`, `token_refresh = 150`); zero 429 shows they are not the cause. Hosted limits are unaffected (the
file is never config-pushed).

### Tests

- e2e `auth.spec.ts`: "a failed authenticator read keeps the code page, and Verify reads it again" (red on bab3d9d2, green
  after); "a failed authenticator read on the setup page says so, and a reload sets it up" (red on bab3d9d2: landed on
  `/login`; green after); "Sign out on the code page" now also checks a signed-out visit to `/mfa` still lands on `/login`.
  auth.spec 14/14; the code-page test 3/3 with `--repeat-each=3` (39/39 then).
- unit `auth-messages.test.ts`: `noAnswer` against the library's own error classes, 2/2.

---

## C183: the drag-move sentence

### Root cause (two lines)

The bulk move's sentence is said before the list's refresh lands; the refresh adds "In Website form" under the two moved rows
above Speed to lead and moves its row 65 px down (row 77 px). Chrome picks what a drag carries when the pointer starts to move,
at the point it was pressed, so a refresh landing between Playwright's press and move dragged Service due, the row above.

### Evidence

1. **R5a-1 gate (lane 1 Kong, 2026-10-23 01:58:41Z):** the drag's move was `PATCH workflows id=in.(3141)`. 3141 is **Service
   due** (made by test 1309's `newWorkflow`, edited 01:58:10 to :14). The passing alone run moved 3189 = Speed to lead; the two
   runs' ids keep the same offsets (Daily summary 3104/3169, Review ask 3142/3207, Not by hand 3143/3208), so Speed to lead in
   the failing run was 3124, not 3141.
2. **This task's run 1** (whole e2e, 2026-10-24 04:34 EDT, CPU average 73%): the same failure, now with a trace. Page snapshot:
   `paragraph: Moved “Service due” to Leads.` and Service due's row "In Leads". Trace, relative to `dragTo`'s start: the bulk
   move's refresh `GET …/workflows?_rsc` from −96 ms to +70 ms; the press at +50 ms at (982, 469.5); the move to Leads at
   +132 ms. The press was on Speed to lead; the rows moved before the move.
3. **Deterministic reproduction:** the refresh held, the pointer pressed on Speed to lead (y 469.5, the same point as the trace),
   the refresh released (Speed to lead's row: y 431 → 496), then the move: "Moved “Service due” to Leads.", and the original
   assertion fails with the same error. 1/1.
4. Not the product's `moveWorkflows`: it says the sentence, then refreshes; the sentence was there, naming the row that moved.

### Fix

`workflows.spec.ts`: before the drag, wait for "In Website form" under Not by hand (the refreshed list). With the refresh
delayed 1.5 s the file passes 50/50.

A person who drags within a second of a bulk move could grab the row above too; the sentence then names what moved. Not changed:
the folder line is content, and keeping a blank line on every row would change the design.

---

## Runs (before and after)

| Run | Result |
|---|---|
| Probe, 60 sign-ins at 100% CPU | 0 failed |
| Probe, 700 sign-ins at 100% CPU (29 min) | 0 failed |
| Whole e2e run 1, before the fixes (bab3d9d2 + sign-in watch, trace on failure), 43.1 min, CPU avg 73% (84 samples) | 426 passed, 1 failed (workflows.spec:1509, C183, see above), 15 not run (the rest of that serial file); no sign-in failure |
| C183 reproduction (press before the refresh lands) | failed as C183 does, 1/1 |
| workflows.spec, fix, refresh delayed 1.5 s | 50/50 |
| Whole e2e run 2, with e0fc2259 + 318f2333 (+ the temporary run-wide network log), 46.5 min, CPU avg 69% (90 samples) | **443/443** |
| workflows.spec `--repeat-each=5` (fix) | **250/250** (26.5 min) |
| auth.spec (after 6226ceba) | 14/14 |

## Gate (head 674ec8e4, one lock hold 07:48:03 to 08:57:11, each step once, in order)

| Step | Result |
|---|---|
| `supabase db reset`, `seed:packs`, `demo:seed` | done (14 packs seeded; demo seeded) |
| `test:db` | **PASS, 156 files, 7,516 tests** (235 s) |
| unit (`npm test`) | **6,109 / 6,109, 278 files** (+2: `auth-messages.test.ts`) |
| `test:int` | **874 / 874, 83 files** (19.5 min) |
| `typecheck` | clean |
| `lint` | 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`, not code) |
| `build` | compiled (Next.js 16.4.2) |
| `gen:types` | no content diff (line endings only; restored) |
| WHOLE e2e | **444 / 444 passed, 42.5 min**, CPU average 65% (133 samples, 9 at 99–100%); no sign-in failure, no C183 |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `demo:reset` | done |

**The two whole e2e runs after the fixes, under the lock, with no sign-in failure:** run 2 (443/443, 46.5 min, with
e0fc2259 + 318f2333) and the gate's (444/444, 42.5 min, all four commits). Before: run 1 on bab3d9d2, 426/1/15 (C183).

## Lock

`Worktrees\e2e.lock`: taken 02:59:51 (lane 2 C172) after lane 1's R5a-3 fix round 1 released it, held for the probes, run 1,
the C183 runs, run 2 and the repeat run, released 06:26:36; lane 1 (merge R5a-3) took it at 06:26:46. Taken again 07:48:03 for
the gate, released 08:57:11 after `demo:reset`. Unit and e2e never ran at the same time.

## Concerns

1. The lost browser request is not explained below Kong (see "Not known"). The sign-in page shape (grants.spec:51) can still
   fail a full run when a sign-in POST is lost; seen once.
2. Lane 1's Auth and Kong container logs were read (read only, `docker logs`) because the R5a-1 failures happened in its stack;
   nothing of lane 1 was run, written or changed.
3. On a bulk move, the folder line under moved rows moves the rows below; a person who drags within the refresh could grab the
   row above (the sentence names what moved). Left as is.

## Temporary instrumentation (removed, never committed)

`tests/e2e/zz-c172-probe.spec.ts`, `zz-c172-net.spec.ts`, `zz-c172-one.spec.ts`, `zz-c172-watch.ts` and the two-line hook in
`helpers.ts`; the C183 hold/delay block in `workflows.spec.ts`. Copies and logs: scratchpad (`probe*.out`, `e2e-run1.out`,
`e2e-run2.out`, `c172-netfail-run2.log`, `c183-run1/` with the trace, `c183-repro-block.ts`, `lane1-auth-req.log`,
`lane2-auth-req.log`).

---

## Review fixes (EN390 M1–M3, on feat/lane2-c172, pushed 674ec8e4..09bf1bc4)

| Commit | Fix |
|---|---|
| cf504e56 | **M1** `src/app/(auth)/mfa/page.tsx`: Verify is `disabled={busy \|\| !mounted}`, `mounted` from `useSyncExternalStore(noop, () => true, () => false)` (the codebase's idiom, as filter-form and signature-pad): false in the server's HTML and during hydration, so an early press or Enter cannot post the form as plain HTML. Verify still reads the factor again on press. Checked the siblings: `/mfa/enroll` already starts with Verify off (`!enrollment`), `/set-password` with Save off (`!ready`); no change there. e2e "the code page's Verify is off until the page runs" (the server's HTML for `/mfa` has `disabled=""` on Verify). |
| f24ca4d9 | **M2** e2e for the two untested branches, each dropping the browser's `GET /auth/v1/user` (connection reset) as the code-page test does. `auth.spec`: "a failed user read on the set-password page says so and keeps Save off" (owner signed in to aal1, then `/set-password`: the alert "Could not check your sign-in right now. Reload the page to try again.", Save disabled, URL stays). `vault.spec` (inside the existing step-up test, before `stepUp`): a code and Verify with the read dropped show "Could not check the code right now. Try again." in the dialog; then the route is removed and the existing step-up opens the file. |
| 09bf1bc4 | **M3** `tests/e2e/helpers.ts` `signIn`: one `page.on("requestfailed")` line for the page's requests to `/auth/v1/` or `/rest/v1/`: prints `requestfailed <method> <address without query> <browser error>`; navigation aborts (`net::ERR_ABORTED`, the alerts poll on every page change) left out; no headers or bodies. Test-only. |

**Red, then green (lock 10:10:25, holder "lane 2 C172 review fixes"):**
- green, the fixes: `auth.spec` + `vault.spec` **20/20** (2.0 min). The M3 line prints the planned resets, e.g. `requestfailed GET http://127.0.0.1:56321/auth/v1/user net::ERR_CONNECTION_RESET`.
- red, the old pages (674ec8e4's `/mfa`, bab3d9d2's `/set-password` and step-up, swapped in for one run, then restored byte-identical): the three new checks fail: the Verify-off check (no `disabled` in the HTML), the set-password check (alert not found; the old page sends any missing user to `/login`), the vault step-up check (alert not found: the old text). Totals: 15 passed, 3 failed (exactly those three), 2 did not run (the rest of the serial vault group after its failure).

## Merge C172 (EN390 Part B)

The 7 commits were cherry-picked with no conflict onto origin feat c6db351b as `feat/lane2-c172b`, head **c0763c79**. The full
gate ran under the lock, holder "lane 2 merge C172", 10:16:45–11:26:28:

| Step | Result |
|---|---|
| test:db | 7,584 (157 files) PASS |
| unit | 6,140/6,140 |
| int | 875/875 |
| typecheck | clean |
| lint | 0 errors |
| build | OK |
| gen:types | no diff |
| WHOLE e2e | **455/455** (39.6 min, CPU 58%) |
| npm audit --omit=dev | 0 |
| demo:reset | done |

That makes a third whole run after the sign-in fix with no sign-in failure. Its M3 log printed only the 8 planned resets.

Both pushes are done: `feat/lane2-c172b` = c0763c79, and origin feat fast-forwarded c6db351b → c0763c79. Details are in
`merge-c172-report.md`.

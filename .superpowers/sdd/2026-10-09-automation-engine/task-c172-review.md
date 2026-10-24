# Task C172 + C183 review (feat/lane2-c172, bab3d9d2..674ec8e4, 4 commits)

1. **Spec Compliance:** ✅

   ⚠️ What I could not verify:
   - Every e2e claim: whole runs 443/443 and 444/444, workflows `--repeat-each=5` 250/250, auth.spec 14/14, and both new tests failing on bab3d9d2. The dispatch allowed no Playwright. Reading the code, both tests must fail on base: the old `/mfa` and `/mfa/enroll` send any null read to `/login`, and there the code field and the alert do not exist.
   - Item 1 (R5a-1, lane 1's logs): not re-read, because lane 1 is out of bounds. I checked item 2 in lane 2's own logs, read only. A passing sign-in at 01:00:45Z shows `POST /token`, `OPTIONS /user` ×2, `GET /user` ×2, challenge, verify. After `POST /rest/v1/client_grants 201` at 01:00:51Z, Kong and GoTrue log **zero lines** until the afterAll at 01:01:11Z. That matches the report.
   - Kong's log cannot tell "the request was lost on the way" apart from "the read returned without sending a request". In auth-js 2.117.3, `AuthSessionMissingError` returns without a request. That second case is unlikely: the browser client is one shared instance, the session was saved moments before, `/mfa` is outside the proxy and no `Set-Cookie` was seen. If it were the cause, the fix would not help. Two green full runs cannot tell these apart either, since the old rate was about 3 losses in a dozen or more full runs. Only the next gates will show it.
   - The trigger below Kong is still unknown. The sign-in-page shape (grants.spec:51) can still fail a run. The report says so honestly.
   - Gate counts (test:db 7516, unit 6109, int 874, typecheck, lint, build, audit) were not re-run. I ran only `tests/unit/auth-messages.test.ts`: **2/2 passed**. The lane 2 working tree is unchanged.

2. **Strengths.**
   - **Root cause is backed by evidence.** Every brief candidate is ruled out with numbers: no 429 in 1.28M Auth requests, 760 sign-ins at 100% CPU with 0 failures, no refresh or `Set-Cookie` on the path, the `/mfa` render ran, and the form handler fired. The old `/mfa` effect sent *any* null `listFactors()` to `/login`. Under dev's double effect, one lost read out of two was enough to bounce the person to an empty sign-in form. That matches the R5a-1 snapshot exactly. A reproduction that drops one read is deterministic.
   - **Right place, no masking.**
     - One predicate, `noAnswer()`, is used by all four auth reads. It applies the library's own `isAuthRetryableFetchError` test (the name check). In 2.117.3 that covers status 0 and 500–504 / 520–530 only.
     - An answer still moves the person on. No session gives `AuthSessionMissingError`, sent with no request, and the page goes to `/login`; the new check in "Sign out on the code page" pins this. A revoked session or bad JWT gives `AuthApiError` and goes to `/login`; the unit test pins this.
     - An expired session with Auth unreachable stays put. auth-js also keeps the session on a retryable refresh error, so staying is the honest state.
   - **Security while staying.**
     - The `(auth)` group has no server actions, and its layout renders only the logo.
     - `/mfa` renders a code form and Sign out, with no data. Verify goes to GoTrue, which enforces the session.
     - `/mfa/enroll` keeps Verify disabled with no enrollment.
     - `/set-password` keeps Save disabled (`ready` is false), and GoTrue's `insufficient_aal` is still the server check.
     - The step-up never calls `onVerified`. The vault and signing actions check MFA freshness on the server.
   - **No loop or hang introduced.** There is one read per mount and one per Verify press, with no timers and no automatic retry. A fetch that hangs now leaves Verify busy, which is no worse than the old "disabled until factorId".
   - **Messages.** They use plain words and the existing `FormError` (`role="alert"`, linked to the field by `errorId`). No tool names.
   - **No retries or timeout bumps.** `playwright.config.ts`, `helpers.ts`, `users.ts`, `supabase/config.toml` and `package.json` are unchanged. `PAGE_LOAD_MS` in the new test is the same 20 s that `loginWithMfa` already uses for `/hq`. The re-read when Verify is pressed is triggered by the person, not an automatic retry.
   - **C183 waits on a real signal.**
     - The wait is for "In Website form" under Not by hand. That text appears only when `router.refresh()` commits.
     - `moveToFolder` does not call `revalidatePath`, so there is exactly one refresh.
     - The selection survives the refresh (filtered by row), and the bulk bar is always there, so nothing else shifts.
     - The root cause is pinned three ways: trace timings, the Kong row id (3141 = Service due), and a deterministic hold-the-refresh repro.
   - Commits carry the trailer. `origin/feat/lane2-c172` = 674ec8e4, and the package diff equals `git diff bab3d9d2..674ec8e4`.

3. **Issues.**

   **Critical:** none.

   **Important:** none.

   **Minor:**
   - **M1 — `src/app/(auth)/mfa/page.tsx:75`: Verify is enabled before hydration.**
     - What: Verify is now enabled in the server HTML. The root layout reads `cookies()`, so `/mfa` renders per request with the form in the HTML. A press or Enter before hydration posts the form natively. Next treats a URL-encoded POST as "not an action" and renders the page again, so the typed code is gone with no message.
     - Why: before, `!factorId` disabled the button at server render, which also blocked implicit submission. `/login` has the same shape today, so impact is low.
     - Fix: set a `mounted` flag in the existing effect and use `disabled={busy || !mounted}`. This keeps the re-read on Verify.
   - **M2 — `src/app/(auth)/set-password/page.tsx:24` and `src/components/funding/step-up.tsx:31`: two new branches have no test.**
     - What: the e2e tests cover `/mfa` and `/mfa/enroll` only, and the unit test covers only the predicate.
     - Why: an edit that drops `noAnswer` here, or moves it after the `!data.user` redirect, would pass the gate.
     - Fix: one e2e each, with the same `route.abort("connectionreset")` on `GET /auth/v1/user`.
       - set-password: the alert shows, Save stays disabled, and the URL stays.
       - step-up: the new sentence shows in the vault dialog.
   - **M3 — `tests/e2e/helpers.ts:74` (`signIn`) and `playwright.config.ts`: nothing records the next loss.**
     - What: there is no trace, and the temporary `requestfailed` hook was removed.
     - Why: the next sign-in-page loss (the grants.spec:51 shape, still possible) will again carry no browser network error (reset, empty response or refused). That error is the only evidence that could place the drop below Kong.
     - Fix: keep a one-line `page.on("requestfailed", …)` log of the URL and `failure()?.errorText` in `signIn`. Controller's call.

4. **Assessment**

   **Task quality:** Approved

   **Reasoning:** The fix sits where the misreading happened. Only a retryable fetch error (no answer, or a 5xx) keeps a person on an auth page, and that page then grants nothing and calls no server action. Real signed-out answers still go to `/login`, pinned by tests that fail without the fix. C183 waits on the refreshed list, not a sleep. What remains is the unexplained lost request below Kong, which the report states honestly, plus three small follow-ups.

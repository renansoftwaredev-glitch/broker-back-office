# Task 8 report: error classes, retry ladder, provider fetch, content gate

Status: DONE_WITH_CONCERNS (concerns are judgement calls in [A] rules and two small deviations, listed below)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 120e079.
Commit: `b243cf2 feat(engine): error classes, retry ladder with jitter, provider fetch that logs codes only, content gate` (6 new files, nothing else staged; tree clean afterwards). Trailer is `Co-Authored-By: Claude Opus 5.5` as the dispatch asked (this implementer is Sonnet).
Pure TypeScript: no migration, no database change, no `gen:types`, no `demo:seed`.

## Built, file by file

### `src/lib/automation/errors.ts`
Exports: `ProviderError(code, status, reached, retryAfterMs)` (message is the code; `name = "ProviderError"`; no `cause`), `FailureClass`, `PERMANENT_CODES` (`Set(["TWILIO_21610"])`), `RETRY_LADDER_MS`, `RETRY_TOTAL_MS`, `AUTH_WAIT_MS`, `GATE_ERROR_HOLD_MS` (values of the brief), `classify(error, delivery)`, `retryDelayMs(attempt, firstFailedAt, now, random = Math.random)`.
- `classify` order: non-`ProviderError` → unknown/transient; 401/403 auth; 429 rate_limit; a listed code or a 4xx permanent; `reached === false` transient; else (5xx, timeout) unknown when `at_most_once`, otherwise transient.
- `retryDelayMs`: `RETRY_LADDER_MS[attempt]` undefined (6 and up, negative, fraction, NaN) → null. Delay `max(1_000, floor(random() * rung))`; null when `now + delay - (firstFailedAt ?? now) > 72 h` (exactly 72 h is allowed). A null `firstFailedAt` means "this is the first failure".

### `src/lib/connectors/http.ts`
Exports: `providerFetch(provider, url, init, opts?)` and `ProviderFetchOptions` (`timeoutMs` default 10_000, `deadline`, `mapError`, `fetchImpl`).
- Provider tag: `provider.toUpperCase()` with runs of non `[A-Z0-9]` turned into `_`.
- Time limit: `AbortSignal.timeout(min(timeoutMs, deadline - Date.now()))`, joined with `init.signal` through `AbortSignal.any` when the caller passed one. `deadline` is epoch milliseconds (same clock as `retryDelayMs`). The timer stays armed while the body is read, so a stalled error body cannot hang the call.
- Failures leave as `ProviderError` only; the raw fetch error is never kept: abort/timeout → `<P>_TIMEOUT` (status null, reached true); a code in `ECONNREFUSED, ENOTFOUND, EAI_AGAIN, ENETUNREACH, EHOSTUNREACH, UND_ERR_CONNECT_TIMEOUT` found on the error, its `cause` chain or an `AggregateError`'s `errors` (depth 3) → `<P>_UNREACHABLE` (reached false); anything else thrown by fetch → `<P>_NETWORK` (reached true: it may have got through).
- Non-2xx: reads at most 16 KB (a larger chunk is cut), body = parsed JSON, else the text, else null when empty or unreadable. `mapError(status, body)` result is used only if it matches `^[A-Z][A-Z0-9_]{0,63}$` (so a body string can never become the code); a throwing `mapError` is ignored; fallback `<P>_HTTP_<status>`. Throws `ProviderError(code, status, true, retryAfterMs)`. `Retry-After`: digits (seconds) or an IMF-fixdate HTTP date (clamped at 0); anything else null.

### `src/lib/automation/content.ts`
Exports: `STATUS_ONLY_PACKS`, `isStatusOnly(packKey)`, `hasCardNumber(text)` (= `findSensitive(text) !== null`, F's `src/lib/funding/sensitive.ts`), `ContentCheck` type, `contentCheck(text, opts)`, `clientCopyProblem(authored)`.
- `contentCheck` order: `CARD_NUMBER` (every purpose and channel), `REG_Z_TERM` (marketing only), `REVENUE_PROMISE` (every purpose). The regexes run on F's `normalise(text)` (NFKC, zero-width and dash folding, lower case), so a fullwidth `＄99／mo` or a hidden zero-width space cannot slip through. A first SMS then gets `"<name>: "` when the text lacks the name (case-insensitive, blank name skipped) and `" Reply STOP to opt out."` when `/reply\s+stop/i` is absent (trailing whitespace trimmed first). Both additions are made after the checks, so the business name is never read as copy. Email and non-first SMS come back unchanged.
- `REG_Z_TERMS` [A]: the brief's amount-per-month regex verbatim; `\d+ [monthly|weekly|biweekly|bi-weekly|equal|easy|quarterly] payment(s)`; `down payment`; `finance charge(s)`; `month(s) [of] financing`.
- `REVENUE_PROMISES` [A]: guarantee/guaranteed/guarantees/guaranteeing/guaranty/guaranties/guarantied within the same sentence and 60 characters of `revenue|job(s)|lead(s)|sale(s)|saving(s)`, either order (a period inside a number does not end the sentence); `double your`; `we will make you` and `we'll make you` (both apostrophes).
- `clientCopyProblem`: `claimProblems(authored.replace(/\{\{[^{}]*\}\}/g, " ")).length > 0` → `CLIENT_COPY_CLAIM`. F's `claimProblems` is the only list; no second pattern list and no second Luhn.

## Tests (TDD)

- Step 2: the three test files written first; run with the modules missing: 3 files failed (`Cannot find package '@/lib/automation/errors'`, content), no tests ran.
- After implementing, first run: 2 failed of 125 (my test's expectation of the own keys of `ProviderError` forgot `name`; the "default timeout is 10 s" test used fake timers, which cannot drive `AbortSignal.timeout`, so it now spies on `AbortSignal.timeout`). Both were test mistakes, fixed in the tests; then 125 of 125.
- Counts: `errors.test.ts` 25, `http.test.ts` 23, `content.test.ts` 77 (125 new). `tests/unit/automation` + `tests/unit/connectors`: 7 files, 450 passed. Full unit suite: 125 files, 3332 passed. `npm run typecheck` clean, `npm run lint` clean.
- Mutation checks (each reverted afterwards): no `normalise` before the regexes (3 failed), placeholders not stripped (1), proximity window 60 → 10 (1), mapped-code check off (1), `reached` condition flipped (3), 16 KB cut off (1). All caught.
- Not run: `npm run test:db`, `npm run test:int`, e2e. No migration, route, page, layout or shared helper changed, and nothing imports the three new modules yet.

## Carries and brief points

1. Funding copy carry: `clientCopyProblem` reads authored text only. Tests: authored `Hi {{contact.first_name}}` passes; the same text rendered with "Claude" is flagged (shows why callers must not pass rendered text); `contentCheck` of "Hi Claude, we got your request." passes (the gate has no claims check); a claim or "AI" in authored text returns `CLIENT_COPY_CLAIM`; fullwidth and zero-width "AI" are caught through F's folding.
2. One source of truth: `claimProblems` and `findSensitive` imported; read in this worktree: signatures `claimProblems(text, ctx?) => string[]`, `findSensitive(text) => "ssn" | "card" | null`.
3. Twin test: `content.test.ts` lists `supabase/migrations/*.sql`, takes the newest file that holds `create [or replace] function private.status_only_sms(`, reads the `pack_key in (...)` list inside its `$$ ... $$` body and expects exactly `STATUS_ONLY_PACKS`. Today that is `20261010182040_send_gate.sql` (funding, credit-repair). If a later migration reshapes the body (for example `= any(array[...])`), the test fails with a message saying to update the test, never silently passes.
4. No funding-offer copy anywhere.

## Deviations (and why)

1. **Brief test values.** The brief's ladder test calls `retryDelayMs(i, 0, 0, () => 0.999999)` and expects `[59_999, 299_999, 1_799_999, 7_199_999, 28_799_999, 86_399_999]`. With the stated formula `floor(random() * rung)`, 0.999999 gives 59_999, 299_999, 1_799_998, 7_199_992, 28_799_971, 86_399_913. The implementation follows the formula; the test uses `() => 1 - 1e-12`, which gives exactly the brief's values. No code change was needed.
2. **A deadline already past** throws `<P>_TIMEOUT` with `reached: false` and does not call fetch (the brief says a timeout is "reached"; here nothing was sent, so a retry cannot double a send). A timeout while a request is in flight is `reached: true` as the brief says.
3. **`<P>_NETWORK`** (reached true) for a fetch failure that is neither a timeout nor a "never sent" code. The brief names only TIMEOUT and UNREACHABLE; raw fetch errors carry host names, so a wrapped code is needed. The "never sent" set also holds `EAI_AGAIN`, `ENETUNREACH`, `EHOSTUNREACH`, `UND_ERR_CONNECT_TIMEOUT` beside the brief's two.
4. **`mapError` result validated** against a code pattern and a throwing mapper ignored, so nothing from the body can enter the error, as the brief requires.
5. **Placeholders removed before the claims check** in `clientCopyProblem` (the brief says "placeholders unfilled"): a key such as `{{event.crm_id}}` or `{{draft.ai_reply}}` is a name, not copy, and would otherwise read as a tool word.
6. `ProviderError` sets `name`, so it has an own enumerable `name` field besides the four facts.

## Concerns / for later tasks

1. ~~4xx are all permanent~~ superseded by EN40 (see "Pre-review fix (EN40)"): 408 and 425 are now transient.
2. **[A] values to confirm with counsel later** (lawyer-later): the Reg Z patterns and the revenue-promise proximity (60 characters, one sentence, listed nouns only). "We will make you" alone blocks "We will make you a quote"; that is the brief's wording. Number of payments is digits only (ponytail comment in the file).
3. **Task 9/38 callers:** run `clientCopyProblem(<authored text>)` first, then `renderText`, then `contentCheck(<rendered text>, ...)`. `contentCheck` may lengthen a first SMS (name and STOP line); the caller's length limit (1600 for `send_sms`) is not enforced here.
4. `hasCardNumber` flags an SSN too (F's `findSensitive`); the code stays `CARD_NUMBER`.
5. Housekeeping: while running mutation checks a shell redirect briefly created a stray file `10` in the worktree root; it was deleted before staging (only the six files are in the commit). Git prints CRLF warnings for the three source files (the repo's autocrlf); no change needed.

## Pre-review fix (EN40)

Commit: `fix(engine): 408 and 425 retry as transient`. HTTP 408 and 425 mean the server did not process the request, so `classify` in `src/lib/automation/errors.ts` now returns `transient` for both, for every delivery mode (one line, placed after the 429 check and before the permanent check). Tests first: 5 cases added to the `classify` table in `tests/unit/automation/errors.test.ts` (408 on `at_most_once` and `same_id_resend`; 425 on `at_most_once` and `idempotent_key`; 400 on `same_id_resend` stays permanent; the existing 404 and 422 cases stay permanent); 4 of 30 failed before the change, 30 of 30 after. `tests/unit/automation` + `tests/unit/connectors`: 7 files, 455 passed. Full unit suite: 125 files, 3337 passed. Typecheck and lint clean.

## Fix round 1

Commit: `fix(engine): card check on folded text, finite Retry-After, whole-word business name`. Tests written first (13 failed against the old code, all for the four items below; the new abort and multi-chunk tests cover branches that already worked, so they passed at once and were mutation-checked instead), then the code.

1. **EN41 (Important), `content.ts`:** `hasCardNumber` is now `findSensitive(fold(text)) !== null`, with `fold` from `@/lib/proposals/modules` beside `normalise`. `contentCheck` goes through `hasCardNumber`, so the check and the exported helper agree. Tests (8, all four purposes each): a card with en-dash separators (`4111–1111–1111–1111`), em-dash separators, one fullwidth digit, a fully fullwidth number, a zero-width space inside a group and between groups, an SSN with en-dashes, an SSN with a zero-width space: all `CARD_NUMBER`. A folded phone number and a folded Luhn-failing number stay clean.
2. **`http.ts` Retry-After:** `retryAfterMs` is null unless the result is `Number.isFinite`, and is clamped to `[0, RETRY_TOTAL_MS]` (72 h; imported from `errors.ts`). Tests: `"9"` repeated 400 times is null; `Sun, 31 Zzz 2026 08:00:00 GMT` and `Mon, 31 Feb 2026 99:99:99 GMT` are null; seconds `259200` is 72 h, `259201` and `999999999999` are cut to 72 h, `259199` stays 259_199_000; a date 10 days ahead and one exactly 72 h ahead are 72 h, one second under is 72 h minus 1 s.
3. **`content.ts` business name:** the "name already there" check is a whole-word match: the name escaped (`[\^$.*+?()[\]{}|/]`), then `(?<![\p{L}\p{N}])name(?![\p{L}\p{N}])` with flags `iu`. Tests: "Ace" + "Your place is booked." gets `Ace: `; "ACE here." does not; "Ace's team" counts as present; "Cafe" is not found in "Cafeteria"; "Café" matches "café" in any case; a name made of regex characters (`A+B (Pty) Ltd.`) is matched as plain text and `A+B` is not found in "AAB".
4. **`http.test.ts` coverage:** a caller signal aborted before the call and one aborted during it (both `<P>_TIMEOUT`, reached true; the second returns long before the timeout); `timeoutMs` firing while the caller's signal stays idle (caller signal not aborted, the signal given to fetch is a different, aborted signal); an error body in several chunks: 10 chunks of 5000 bytes cut at exactly 16 384 characters inside the chunk that crosses the limit, 2-byte characters split by an odd chunk size read whole (stream decoding), and a small JSON body in three pieces parsed. The `hangs` fake now also rejects when the signal was aborted before the call, like fetch.

Counts: `errors.test.ts` 30, `http.test.ts` 33, `content.test.ts` 88 (151 in the three files); `tests/unit/automation` + `tests/unit/connectors` 7 files, 476 passed; full unit suite 125 files, 3358 passed; typecheck and lint clean. Mutation check: using the timeout signal alone (no `AbortSignal.any`) fails both caller-abort tests. Not run: test:db, test:int, e2e (no migration, route or shared helper changed).

Note (not changed): a caller signal already aborted before the call still reaches `fetch` and is reported as `<P>_TIMEOUT` with `reached: true` (conservative: a send becomes `unknown`, never doubled). It could be `reached: false` since nothing was sent; say so if you want that.

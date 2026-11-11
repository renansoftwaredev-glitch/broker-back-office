# Task C487 review (fresh reviewer)

**Verdict: APPROVED** for staging tonight as a diagnostic release. No Critical or Major findings; 5 Minor findings, none of which blocks.

Reviewed: 90c021c8..01825336 (fd29effd, 7a224e10, 01825336), the same as origin/feat/lane1-c487. `git diff 90c021c8 01825336` is
byte-identical to `task-c487-package.diff` (5 files, +139 -31). The local ledger commit 41456873 touches no src or test file.

## 1. Is the cause right?

The code path supports it. The staging row (`unreadable`, usage null, page_count and file_sha256 null, `failed` and not `retry`) after an
`ai_step_facts` request can only be an HTTP 400 or 413 from the API:

- Between `check.ok` and `ai_step_facts` (statement-server.ts:125-127) there is only pure code. Before this task, every scan refusal returned
  at :123, before `ai_step_facts`.
- After it: a facts error throws, and the route then answers 500 (staging answered 200). `statementReaderBlocked` returns only PL001, FN005 or
  AI_NOT_CONFIGURED. In `readStatement`, `anthropic()` and the zero-time guard throw AI_NOT_CONFIGURED or AI_NO_ANSWER with status null.
  `apiFailure` (step.ts:153-159) gives AI_NO_ANSWER for a non-APIError or one with no status, and AI_NOT_CONFIGURED for 401 and 403.
  AI_REFUSED and AI_BAD_OUTPUT carry usage, so `record()` would have set page_count and file_sha256. `failureCode` → `readFailureWords`
  (statements.ts:32-35) turns only status 400 or 413 into `unreadable`, and neither is retryable, which matches `failed` with no retry_at.
- A 413 is ruled out by size (4,653-byte file, about 6.2 KB as base64), so it was a 400.

Limit: the `ai_step_facts` request is tied to this run by order and timing only. The RPC body holds `p_client_id`, which edge logs do not show,
and seven other features call `ai_step_facts`. The rest of the evidence points the same way: pdfjs-dist loaded in the same Vercel request at
02.779, `ai_step_facts` followed 184 ms later, the read failed about 1.0 s after that, and the worker code reads the fixture under Node 24.x
on Linux and in the Lambda image. The cause is very likely right, though not airtight. That does not matter for shipping: the release logs
both a failed scan and a failed call, so the next read on staging settles it either way.

## 2. The new log line

- **One line per failure.** Every `unreadable` and `scanner` answer from the worker or from `openInWorker` now carries `failed` (load, open,
  no pages, TooMuchText, the outer catch, deadline, both memory guards, the worker's error and exit), so a failed scan always logs
  (statement-server.ts:122). Every AiError from the call logs (:138) before `spend` and `fail`, so a later DB error cannot drop it. A photo,
  a locked PDF and over 60 pages carry no `failed` and stay silent (worker :73 and :77, checkPdf :171). The tests cover all three (scan test,
  plus the photo and locked cases in the server test).
- **Content.** The line holds the read id, the step, and the error's name and message. It never holds bytes, page text, keys or the request
  body. `APIError` holds only the status, the response headers, the request id and the response body (SDK core/error.js), never the request.
  The call line takes only `body.error.message`, not `APIError.message`. Anthropic's 400 messages name the request's fault (a field path, a
  header value, a limit) and do not echo the document. Even if one did, the 200-character cap holds at most about 150 base64 characters of the
  PDF's first bytes (its header and first object). pdfjs-dist messages can carry a crafted file's own structure tokens (implementer concern
  3); that is accepted, because the line goes to server logs only, is capped, and names no client.
- **Capping and newlines.** I ran the shipped `failureOf` string from the source file through a template-literal eval, as the worker gets it.
  Its regex is `/[\u0000-\u001f\u007f]+/g`; it turns "line1\nline2\r\u0007x" into "line1 line2 x" and caps at 200. The parent `failure` and
  `callFailure` use the same expression. `name` is only sliced, not stripped (see m4).
- **Placement in the bundle.** `callFailure`'s `instanceof APIError` uses the same `@anthropic-ai/sdk` import as step.ts `apiFailure`. Staging
  producing `unreadable` already shows that check passes in the deployed bundle, so `cause` will be recognised too.

## 3. Worker guards and reader.cancel

Unchanged: `LIMITS` (256/32/4 MB), the 20 s deadline timer, the external-memory and RSS guards (25 ms), `env: {}`, `eval: true` for the Worker
only, `isEvalSupported: false`, `enableXfa: false`, `disableFontFace`, `useSystemFonts: false`. pdf-pages.test.ts (the EN645 guard) and the
scan's options test pass. `end()` is still idempotent and terminates on every path.

The `reader.cancel()` removal is right. pdfjs-dist 6.3.289 has `assert(reason instanceof Error, "cancel must have a valid reason")`
(legacy/build/pdf.mjs:15339), so the old cap path answered `unreadable` only through the outer catch. Now it answers directly with
`TooMuchText`, and the parent terminates the worker on that message, so nothing is left running. If the cancel were put back, the two cap
tests would fail on `name`.

## 4. Tests

The failing-first tests prove the behaviour:

- The 400 test runs the real `readStatement` → `apiFailure` → `cause` path through a fake client and asserts the exact staging row and the
  exact line. It would fail if the statement.ts line were dropped (name "AiError", no message).
- The cap test checks the 200 limit and the newline strip on the call line.
- The scan-line test asserts the step, the name and the message, and checks that a fake account number in the file never reaches the log.
- The eight scan assertions check each failure's step and name.
- The success test (statement-server.test.ts:164-200) still asserts that nothing is logged.

Gaps are in m3.

## 5. Anything stopping tonight's diagnostic release

Nothing. Still to happen per EN775: the merge gate (whole unit, integration, typecheck, lint, build, demo seed and reset). I did not re-run
those.

Operational note for the exact check: `console.error(label, object)` goes through `util.inspect`, which spreads an object this long over
several lines. That is one console call, as the other workers' lines are, so the query `statement read failed` should still find the entry. If
the entry looks cut, read the lines that follow it.

## Findings

**m1 (Minor): the call line's 200-character cap includes the code and the request id.** statement-server.ts:76-77. "AI_HTTP_400: request
req_…: " takes about 50 characters, which leaves about 150 for the API's own message. A long 400 can be cut, for example an `anthropic-beta`
rejection or a schema-limit message (about 190 characters). The decisive words usually come first. If they do not, it costs one more read and
one more 1-hour log window. Fix: log `request` as its own field and cap the API's message alone (300 to 500 characters; it names the request,
never the file). Take it in the merge only if it needs no re-review; otherwise ship as is.

**m2 (Minor): a failure with no answer logs no reason.** statement.ts:282 throws a new AiError without `cause`, so AI_NO_ANSWER (a timeout,
an abort or a reset) logs `{ name: "AiError", message: "AI_NO_ANSWER" }` only. That is not the staging failure, but it is the next likely one
once the 400 is fixed. Fix later: attach `cause: error` there too, and let `callFailure` log the cause's name (for example
APIConnectionTimeoutError or AbortError).

**m3 (Minor): test gaps.**
- The worker's control-character strip is never driven by a message with a line break. The "one line" test's import error has none, so
  `not.toMatch(/[\r\n]/)` holds without the strip; the report says so too. I checked the shipped string by hand (section 2).
- The worker `error` event path (`failure("worker", …)`) and the `exit` path are not asserted.
- The AI_REFUSED and AI_BAD_OUTPUT tests (statement-server.test.ts:216, 222) do not assert their line (`name: "AiError"`, message = code).

Fix: add the log assertion to one bad-output test, and add a scan case whose error message holds "\n".

**m4 (Minor): `name` is capped but not stripped.** statement-scan.ts:47 and :50 slice to 80. statement-server.ts:77 `api.type` is neither
capped nor stripped. The values come from pdfjs-dist class names, Node, or the API's `error.type`, so there is no practical risk, and
`util.inspect` escapes newlines inside strings anyway. Fix (optional): apply the same replace and slice to `name`.

**m5 (Minor, ledger): the progress.md entry is wrong about the cancel.** The "Task C487 implementer" entry says "reader.cancel() now has a
reason". The code removes the call (statement-scan.ts:99-101), and the report says so correctly. Correct the ledger line.

Not findings, noted:
- Concern 2 (any 400 shows "This file could not be read") is carry C405 and not this task.
- `scripts/statement-eval.ts:214-218` has the same blind spot: a 400 prints only "words: …". If the paid eval is ever used to diagnose this,
  it will not show the API's reason.

## What I ran (lane 1, HEAD 41456873, code = 01825336)

- `git diff 90c021c8 01825336` against the package: identical. `git diff 01825336 HEAD -- src tests next.config.ts`: empty.
- `npx vitest run tests/unit/funding/statement-scan.test.ts tests/unit/funding/statement-server.test.ts tests/unit/funding/statement-server-scan.test.ts tests/unit/ai/statement.test.ts tests/unit/signing/pdf-pages.test.ts`:
  **5 files, 74/74 passed** (15.7 s).
- `npx eslint` on the 5 touched files: clean.
- A node check of the shipped `failureOf` string (section 2), and a grep of the pdfjs-dist cancel assert.
- Not run: whole unit suite, integration, typecheck, build (the EN775 merge gate does these); a failing-first replay on fd29effd (it needs a
  checkout, and no git changes are allowed); the mutants; any staging or Vercel log query.

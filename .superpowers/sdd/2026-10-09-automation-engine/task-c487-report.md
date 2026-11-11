# Task C487 report: the statement read on staging failed in the model call, not the PDF check

**Status: DONE_WITH_CONCERNS.** The failing step is found with evidence and the read now logs it. The API's own reason for the 400 is
not known yet: it was never logged, and finding it here would need a real model call (not allowed). One more read on staging shows it
(the exact check is under "What is left").

Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`, base 90c021c8 (= origin feat).

## The cause, with evidence

The brief's premise was that `checkPdf` refused the file. It did not. The PDF check read the file; the read failed about one second later,
in the model call, with an HTTP 400 or 413 from the API. `failureCode` (statement-server.ts) turns any 400 or 413 into `unreadable`, and a
failed call with no usage records nothing, so `page_count` and `file_sha256` stay null. That row looks the same as a scan refusal, and no
line was logged.

1. **Supabase's edge log for staging** (read-only `query_logs`, project uclvrurgjogbrqejpbxr), the worker's requests for read 1:
   `rpc/statement_read_claim` 04:11:01.288Z, `rpc/statement_read_key` 01.455, `GET storage/v1/object/vault/3/…` 01.636,
   **`rpc/ai_step_facts` 02.963**, `rpc/statement_read_fail` 03.974. In `readOne`, `ai_step_facts` runs only after `check.ok` is true.
   After it, `statementReaderBlocked` can only return PL001, FN005 or AI_NOT_CONFIGURED, so the code `unreadable` can only come from
   `readStatement` throwing an AiError with status 400 or 413 (`readFailureWords`). The 1.0 s gap is one quick API round trip. No
   `rpc/ai_usage_add` call appears for staging in the last 24 hours.
2. **Vercel's runtime log** (read-only, Hobby keeps 1 hour) for request 7hvt6-1794370260503-fc9605e686da (POST /api/statement-worker,
   dpl_FqrtCBrAvVZVie42UyKfucF5Lez5, main a5d1de2f, runtime nodejs24.x): only pdfjs-dist's three load warnings at 04:11:02.779Z
   ("Cannot load @napi-rs/canvas … /var/task/node_modules/pdfjs-dist/legacy/build/pdf.mjs", DOMMatrix, Path2D). So the worker's import
   of pdfjs-dist worked on Vercel, as the brief's controller check said.
3. **The scan reads the fixture on Vercel's runtime.** statement-scan.ts's exact WORKER string, run with the exact Worker options
   (eval, `env: {}`, the same resourceLimits) in a folder holding only the traced files (`pdfjs-dist/package.json`,
   `legacy/build/*.mjs`), reads `basic-table.pdf` (2 pages, 377 and 71 text items) under: the official `node:24` image (v24.22.2, Linux);
   `node:24.0.0`, `24.4.1`, `24.8.0`, `24.11.1`, `24.13.0` (slim); AWS Lambda's `public.ecr.aws/lambda/nodejs:24` image with its
   bootstrap's flags (`--expose-gc --max-http-header-size 81920 --no-experimental-detect-module --no-experimental-require-module
   --max-semi-space-size=34 --max-old-space-size=1844`); and at `--cpus=0.1` (3.96 s, inside 20 s). The worker's `external_memory` is per
   isolate (a parent holding 300 MB leaves the worker at 3 MB), so the memory guard cannot fire from the Next process's own memory.
4. **The staging row is reproduced locally** (statement-server.test.ts "C487: a 400 from the API …"): a 400 from the model gives
   exactly `statement_read_fail(p_code "unreadable", p_usage null, p_retry_at null)` after `ai_step_facts`. Before this task it logged
   nothing.

**Why it "passes locally":** every local test of the reader uses a fake model, and the paid eval was never run (F1-3a fix round 2: no
`ANTHROPIC_API_KEY` in lane 2's `.env.local`). The staging read was the first real call with this request shape and this key.

**What the 400 is: not known.** The request body was built with a fake fetch (nothing sent): `claude-sonnet-5-5`, max_tokens 32,000,
the PDF as a base64 document block, `thinking: {type: "adaptive"}`, `output_config: {effort: "low", format: {type: "json_schema", …}}`,
beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`. Checked against the claude-api skill's reference, I found no
parameter it rejects. Candidates that only the API's message can separate: an account-level 400 (for example a credit balance too low,
which is a 400 invalid_request_error), the key's organization lacking a feature (fallbacks, structured outputs under CMEK or ZDR), or a
request-shape problem in the schema.

## What changed (3 commits)

- `fd29effd` test(funding): C487 failing first: a failed statement read says which step failed
- `7a224e10` fix(funding): C487 a failed statement read logs its step, the error's name and message
- `01825336` fix(funding): C487 checkPdf builds a refusal with its failure in one place (typecheck)

Files: `src/lib/funding/statement-scan.ts`, `src/lib/funding/statement-server.ts`, `src/lib/ai/statement.ts` (one line, see concern 1),
`tests/unit/funding/statement-scan.test.ts`, `tests/unit/funding/statement-server.test.ts`. No route or next.config.ts change (the
trace was not the cause).

Bar by bar:
1. **Cause with evidence:** above.
2. **The read says what failed.** The worker posts the failing step (`load`, `open`, `metadata`, `page N`) with the error's name and
   message, one line (control characters replaced), capped at 200 characters, never bytes or page text. The parent adds `deadline`
   ("no answer in N ms"), `memory` (the worker's memory outside its heap, or the process growth fallback) and `worker` (an error event or
   an exit before the answer). `checkPdf` returns it as `failed` on the refusal (server-only; never shown, never stored). statement-server.ts
   logs one `console.error("statement read failed", { read, step, name, message })` line for a failed scan that carries a failure, and for
   every failed call (`step: "call"`, name = the API's error type, message = the AiError code, the API's request id and the API's own
   message, capped at 200). A photo, a locked PDF and over 60 pages log nothing. Reads keep their codes and words. A successful read still
   logs nothing (the existing test holds).
3. **Fix the cause:** the 400's reason cannot be fixed until it is known; the logging makes the next read say it. Found on the way and
   fixed: the text caps (`maxItems`, `maxChars`) called `reader.cancel()` with no reason, which pdfjs-dist rejects ("cancel must have a
   valid reason"), so the caps only answered "unreadable" through the outer catch; the cancel is gone (the worker is terminated on its
   answer). Every guard kept: heap limits, the 20 s deadline, the external-memory and RSS guards, `env: {}`, `isEvalSupported: false`,
   `enableXfa: false`.
4. **Tests:** below.

## Failing first

On fd29effd (tests only, src at 90c021c8): statement-server.test.ts 2 of 22 failed (the 400 line and the scan line: "expected error to be
called 1 times, but got 0 times"; the staging-row assertions before them passed, which is the reproduction); statement-scan.test.ts 8 of 29
failed (load, open, the 200-character line, deadline, the character cap, no pages, both memory guards).

## Mutants (each applied alone, then restored)

Killed 8 of 8 applied: the cause not kept on the AiError; the scan's log line removed; scan refusals all logged; the worker's 200 cap removed;
the call line's cap removed; the call line's newline strip removed; the page step not tracked; the deadline without its failure.
Not applied: the worker's newline strip (no pdfjs-dist error with a line break found to drive it; it stays as log-line hygiene).

## Gate

- Own files: statement-scan 29/29, statement-server 23/23, statement-server-scan 1/1; also pdf-pages (the EN645 guard), statement-eval,
  statements and ai/statement: 85/85.
- Under the lock (`e2e.lock`, taken 04:46:20Z after a quiet minute at 42% CPU average, released 04:48:02Z; Roblox Studio and Player were
  open, not mine): whole unit suite once **443 files, 10,273/10,273** (61.6 s), on 01825336; integration
  `tests/integration/funding-statements.test.ts` **9/9** (NODE_OPTIONS=--max-old-space-size=4096).
- Typecheck (`.next` cleared first): clean. Lint: 0 errors (2 warnings, both in `.superpowers/.../mock-src/partners.mjs`, not mine).
- Not run: e2e (no screen changed), test:db (no migration).
- Backup: `origin/feat/lane1-c487` = 01825336 (new branch, not forced). Package: `task-c487-package.diff` (5 files, +139 -31).
- The new worker code was also run in AWS Lambda's nodejs:24 image with the bootstrap flags: the fixture reads (2 pages), and a broken
  PDF answers `{ step: "open", name: "InvalidPDFException", message: "Invalid PDF structure." }`.

## Concerns

1. **Scope:** one line outside the brief's file list, `src/lib/ai/statement.ts` (`throw Object.assign(failed, { cause: error })`), so
   the log line can carry the API's error type, request id and message. Lane 2 (feat/lane2-f1-11) does not touch `src/lib/ai` or
   `src/lib/funding`.
2. **The client-facing words mislead for this failure:** any 400 shows "This file could not be read as it is…", although here the file
   was fine. The brief said to keep the words; C405 (keep the API's error type so a PDF 400 can be told from a request or account 400) is
   the open carry for this.
3. **Messages in logs:** pdfjs-dist's messages name PDF structure (a filter or dictionary name, numbers), never page text; a crafted file
   could put up to 200 characters of its own name tokens into the log line. The API's messages name the request's fault, never the file.
4. Hobby keeps Vercel runtime logs for 1 hour: read the log within the hour of the next read.

## What is left (the exact check)

After this ships to staging (Release 8.1): one more Read statements on the same deal (a 400 bills nothing). Within the hour, Vercel
runtime logs for project trifecta-crm, path `/api/statement-worker`, query `statement read failed`. The line reads
`{ read: <id>, step: "call", name: "<API error type>", message: "AI_HTTP_400: request req_…: <the API's message>" }`. That message
decides the fix: an account matter (credits, the key's organization or workspace) is Renan's in the Claude Console; a request matter is a
change to `src/lib/ai/statement.ts`. If the line names a scan step instead, the step and pdfjs-dist's error say where.

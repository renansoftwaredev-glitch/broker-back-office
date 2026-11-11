# Task C487: the statement reader's PDF check fails on Vercel (LANE 1; S; review: fresh reviewer; re-review: yes)

**Why.** Release 8's C454 read on staging (2026-11-11, `progress.md` "Release 8 step 11") failed before any model call: `statement_reads` 1
`failed`, `error_code` `unreadable`, `page_count` and `file_sha256` null, 0 tokens. The file was the synthetic
`tests/fixtures/statements/basic-table.pdf` (4,653 bytes, stored intact). The worker answered 200 `{"read":1,"outcome":"failed"}` and
logged nothing. Until this is fixed, Read statements fails for every file on staging and production.

**What the controller ruled out.** The route's trace (`.next/server/app/api/statement-worker/route.js.nft.json`) carries
`pdfjs-dist/package.json` and `legacy/build/*.mjs`. Running `statement-scan.ts`'s WORKER code in a folder holding only those traced files
reads the fixture (2 pages) under Node 26 on Windows. A failed import would have answered `scanner`, not `unreadable`. The PDF begins
`%PDF-` (otherwise `photo`).

**Left to find** (`src/lib/funding/statement-scan.ts`): `unreadable` comes from `openInWorker` resolving null (the worker's `error` or
`exit` event, the 20 s deadline, or the memory guard: `getHeapStatistics().external_memory` over 256 MB, or the RSS rise), from
`getDocument` rejecting, from `numPages < 1`, from the item caps, or from the worker's outer `.catch`. Vercel runs Node 24.x on Linux
(project setting `nodeVersion` 24.x; region iad1) inside a function with `resourceLimits` on the worker thread.

**The bar:**
1. **Find the cause with evidence, not a guess** (`systematic-debugging`). Reproduce it where you can: for example the official
   `node:24` Docker image running the scan on the fixture with only the traced files, or the production build's
   `/api/statement-worker` route under Node 24. Say exactly what failed and why it passes locally.
2. **Make the scan say what failed:** the worker posts the failing step and the error's name and message (never file content, never
   bytes, message capped), and the server logs one line with the read id, the step and that name and message (`console.error`, as the
   other workers do). Statement reads keep the client-facing words they have.
3. **Fix the cause** so the fixture reads on Vercel's runtime. Failing first: a test that fails without the fix in the reproduced
   runtime (or, if only an end-to-end check on Vercel can show it, say so and give the exact check). Keep every guard: the worker's heap
   limits, the deadline, the memory guard, `env: {}`, eval off in pdfjs, XFA off.
4. Unit and integration for the statement scan and the worker route green; the whole unit suite once.

**Scope (lane 1):** `src/lib/funding/statement-scan.ts`, `src/lib/funding/statement-server.ts`, `src/app/api/statement-worker/route.ts`,
`next.config.ts` if the trace needs a file, their tests. Nothing in lane 2's files. Never call the real model, never run the paid statement
eval.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup `origin/feat/lane1-c487`.
Gate (EN501): own files green; under the lock the whole unit suite once and the funding statement integration files (EN688; a setup error
is not a test failure); typecheck and lint clean. Lock, never-rules, commits, report (`task-c487-report.md`, `task-c487-package.diff`):
exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch". Do not write tracked ledger files while you run; hand the report back
if the harness refuses the write.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.

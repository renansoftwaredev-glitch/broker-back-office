# Task F1-3b report: the reader's data and worker (lane 1, ruling EN713)

Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine` from 1b9406b1 (origin feat e0270135 plus the
controller's ledger commit). Supabase stack AI_CRM_Platform_Engine (553xx). Package: `LEDGER\task-f1-3b-package.diff`
(`git diff e0270135..HEAD -- . ':!.superpowers' ':!.claude'`).

**Status: DONE, code head `b55f80d1` (the local branch's head is the controller's ledger commit 752b03fb above it); every gate step green except one pgTAP test that fails on today's date only (outreach_gate M7, EN714, fixed on feat by Merge F1-4, not in this base).**

## Commits

- `8bfdc40c` test(funding): F1-3b failing first: the statement reader's data, worker and actions
- `0ff1afbd` feat(funding): F1-3b the bank-statement reader's data, worker and actions
- `9bfd9995` test(funding): F1-3b the statement tests hold on a used database, and the race needs the save's own lock
- `b55f80d1` fix(funding): F1-3b the reader's tables in the catalogue guards: updated_at, fixtures, grants and policies

Backup: `origin/feat/lane1-f1-3b` (a new branch, then fast-forwarded once: 0ff1afbd, then 752b03fb, which holds b55f80d1 and the controller's ledger commits; no force). Nothing pushed to feat, main or staging. No real model
call anywhere: every test uses a fake client (unit) or the HTTP mock with a test key (integration); the paid eval was not run.

## The bar

**(a) Migration `supabase/migrations/20261109055929_funding_f1_statements.sql`** (from `npx supabase migration new`, sorting after feat's
newest `20261109031926_funding_f1_stips_fix_3`), **plus `20261109063049_funding_f1_statements_stamps.sql`**: the whole pgTAP run found
`statement_periods` and `statement_flags` without `updated_at` (schema.test.sql's guard over every public table); the first migration
was already committed and pushed to the backup, so by the never-edit rule a second, 4-line migration adds the column and the
`set_updated_at` trigger to both. The bar said one migration: this is the one deviation (concern 10).
- The four tables of §18.3 (`statement_reads`, `statement_periods`, `statement_flags`, `statement_figures`), composite foreign keys to
  `(client_id, id)` with indexes, RLS on all four with select for `private.vault_client_ids()` (G1), `revoke all` from every API role, the
  service role included, and `grant select` only: no member writes, no service-role writes; definers only.
- Members (`authenticated` only; revoked from public, anon, service_role):
  - `statement_read_request(p_opportunity_id, p_document_ids bigint[]) returns jsonb`: client access (42501), lender hub (PL001), every file
    a stored `bank_statement` of this deal (FN004; at most 60 [A]); then as a vault open: no vault grant `{ok:false, code:"NO_ACCESS"}`, no
    MFA in the last 5 minutes `{ok:false, code:"STEP_UP"}`, each file's `failed_attempt` logged and kept (it returns, never raises, so the
    log row stays: "logs first"); then FN005 (the month's `ai_usage` at the cap, the worker checks again with the file's most), a file with a
    live read refused ("Use Read again", 22023), FN007 (12 reads of a file in 30 days); then each file's `machine_read` row (reason
    `review`, the person) before its read is queued; one `audit_log` row (`statement.read_requested`).
  - `statement_figure_confirm(p_opportunity_id, p_key, p_value bigint, p_proposed bigint, p_corrected boolean, p_note, p_seen_at)`: access,
    the vault grant (CR007), lender hub, one of the six keys, bounds (money within $1,000,000,000 either way, counts 0 to 10,000), a note
    with no identity number (CR020); then `select … for update` on the opportunity; CR033 on a funded deal (commissions or deal fees, as
    `private.lock_funded_figures` decides); FN008 when any read of the deal was saved or discarded after `p_seen_at`; the one figures row
    (upsert, `read_ids` = the deal's saved reads), the deal's field in `custom`, an audit row with the proposal the server worked out.
  - `statement_read_discard(p_read_id)`: access, the vault grant (CR007), the deal's lock, periods and flags deleted, status `discarded`,
    audited; a discarded read stays as it is.
- Worker (`service_role` only; revoked from public, anon, authenticated):
  - `statement_read_claim()`: first a read whose lease ran out while `reading` goes back to the queue once, and fails with `unreadable`
    (the "could not be read" words) the second time (C404: 2 claims with no result); then one `queued` read past its retry time, never a
    client in Deleted, `for update of r skip locked`, a 6-minute lease, `attempts + 1`; answers the read with its client, deal, file,
    tries and whether the client has the lender hub.
  - `statement_read_key(p_read_id)`: the wrapped key (base64), KEK version, path and class of the file of the read it holds (`reading`,
    lease running) while the file is `stored`; nothing for any other read.
  - `statement_read_save(p_read_id, p_periods, p_flags, p_usage) returns boolean`: lists checked, the opportunity's lock, the read held
    (else false, nothing written), its own periods and flags only, the run's record, `read`.
  - `statement_read_fail(p_read_id, p_code, p_usage, p_retry_at) returns boolean`: a plain-word code, the read held, the run's record;
    queued again at `p_retry_at` only for tries 1 to 3 and within the hour, else `failed`.
  - `private.statement_read_record` (no API role): model, tokens and cost added per try, `cost_estimated` kept once set, the file's
    SHA-256, page count and scanned pages.
- `vault_access_log`: the action check re-created from its newest list (`20261015185740_partner_carries_fixes.sql`) plus `machine_read`.
  The reason list needs no new value, so it is not re-created; a new check `vault_access_log_machine_read_check` holds every `machine_read`
  to the reason `review` and a person. `public.vault_open_bursts` counts only `download` and `reveal`, so machine reads stay out of the
  20-an-hour alert without a change (pgTAP proves it).
- Retention: `private.statement_reads_disposed`, after `update of status` on `vault_documents` when it becomes `disposed`: the deals'
  locks, the reads' periods and flags deleted, the reads `discarded`; confirmations stay.
- pg_cron `statement-worker` every minute: `private.call_statement_worker()` posts to the Vault secret `statement_worker_url` with
  `worker_secret` (trimmed), as the audit worker, and only while a read is due.
- Every definer `search_path = ''`, explicit revoke and grant (pgTAP checks all of them).

**(b) `src/lib/funding/statement-server.ts`** (`src/lib/ai/statement.ts` and `step.ts` are F1-3a's and unchanged: their exports were
already there): `runStatementWorker` claims one read; `statement_read_key`; the sealed file downloaded (after `checkPath`) and unsealed in
memory with `documentContext(document, class)`, as signing's store does; `checkPdf` with one scan at a time in the process (C404);
`statementReaderBlocked` (lender hub, the limit with the file's most, the key); one `readStatement` call with the run's time left
(`WORKER_BUDGET_MS` 290 s minus 15 s for the save [A]); the cost added with `ai_usage_add` right after the call (C404), a timed-out call's
estimate included (M8); `summarizeRead`; the client-wide "Same file twice" flag (a `read` read of another deal with the same SHA-256, C404);
`statement_read_save`; or `statement_read_fail` with the code (`photo`, `locked`, `unreadable` (also a 413 or a too-dense 400), `FN006`,
`FN005`, `PL001`, `AI_NOT_CONFIGURED`, `AI_REFUSED`, `AI_BAD_OUTPUT`, `AI_NO_ANSWER`, `AI_HTTP_<n>`, `STORAGE`, `VAULT_KEY`) and the retry
rule (`retryAt`: only retryable errors and a file store that did not answer, at 1, 5 and 15 minutes). `dealPeriods(db, deal)`: the deal's
saved periods with their reads, read with the caller's client (G1). Logs: codes and ids only.

**(c)**
- `src/app/api/statement-worker/route.ts`: POST with the worker secret (500 without it, 401 for a wrong one), `maxDuration = 300`, GET 405;
  the code only in its log.
- Allow-list: `tests/unit/admin-client-guard.test.ts` lists the route and `statement-server.ts`, and pins their direct service-role
  uses (`STATEMENT_WORKER_DIRECT_CALLS`: the claim, key, save, fail, the vault download, the hand-off to `readOne`); the actions file must
  never hold the service role. Proxy matcher: `src/proxy.ts` already leaves every `api/` path out, so only
  `tests/unit/proxy-matcher.test.ts` gains `/api/statement-worker` (skipped, and in `API_ROUTES`).
- `src/lib/actions/statements.ts`: `readStatements` (every stored statement with no live read, or the ones chosen; `stepUp` as
  `openVaultItem`), `readStatementAgain` (discard, then request), `discardStatementRead`, `confirmStatementFigure` (the browser sends value,
  note, `seen_at`; the proposal is `proposeFigures(dealPeriods(...))` on the server, `p_corrected` is set here, m6). CR007 from these
  definers reads "Only owners, admins and staff with the vault grant can do this."
- `CODE_MESSAGES`: FN004 to FN008 in §18.4's words (FN010 untouched; FN006 equals `READ_WORDS.pages`, pinned by a test).
- `src/lib/funding/hq.ts`: `figuresWaitingFrom` (pure) and `figuresWaiting(db, clientId)` (open deals with a saved read whose six numbers
  are not all confirmed since the newest save or discard; paged past PostgREST's 1,000 rows); the card is F1-10's.
- `docs/go-live.md`: the worker, its staging Vault step (§27 step 2), the 300-second function, what to check; the cron table row; the
  `ANTHROPIC_API_KEY` row names the reader.
- Outside the scope list (C404 carry, lane 1 file): `next.config.ts` gains `outputFileTracingIncludes` for `/api/statement-worker`
  (`node_modules/pdfjs-dist/package.json` and `legacy/build/*.mjs`), since the scan's worker thread imports pdfjs-dist from a string.
- `tests/integration/mocks/anthropic.ts` (lane 1's integration file): a request with `stream: true` gets its 200 message as server-sent
  events (the reader streams); everything else unchanged.

**(d)** Every file read is a person's logged act (machine_read before the read; refusals logged); the file is unsealed in memory only
(integration: the vault bucket's objects and the temp folder unchanged after a read); one destination (the reader's call); no file, text
or
number in a log, URL or error (unit: no console call on a read; route and server log codes only); the test-only `ANTHROPIC_BASE_URL`
refuses in production (unit: the worker fails the read `AI_NOT_CONFIGURED`, nothing called).

**(e)** No real model call in any test or gate; the paid eval was not run.

## Tests

All runs on this branch's own stack (553xx); no game was named, CPU not sampled.

- **Own files, single runs (outside the lock, allowed):** `supabase/tests/funding_statements.test.sql` **110/110**;
  `tests/unit/funding/statement-server.test.ts` **19/19**, `statement-server-scan.test.ts` **1/1**, `figures-waiting.test.ts` **4/4**,
  `admin-client-guard.test.ts` **33/33**, `proxy-matcher.test.ts` **107/107**, `tests/unit/docs` **10/10**, `next-config` and
  `outreach/jobs` **27/27**; `tests/integration/funding-statements.test.ts` **8/8**.
- **db reset then seed:packs** (06:31:42Z): exit 0, "Seeded 14 new pack(s)". **gen:types**: no diff beyond the two committed migrations
  (141 lines added for the first, 6 changed for the stamps; checked again after the reset: clean).
- **test:db**: the 20 funding, vault and lender files **1,481 / 1,481** (06:23Z, before the stamps migration); then the WHOLE suite after
  the reset (06:32:20Z-06:36:16Z): **214 files, 12,435 tests, 1 failed**: `outreach_gate.test.sql` 161 (M7), which fails on 2026-11-09
  only (its earlier sends take today's caps lock); the ledger's EN714 names it and Merge F1-4 fixed it on feat (14b95d51), which this
  base (e0270135) does not hold. Before the stamps fix the whole run also failed `access.test.sql` 5, 7, 10, 12, `rls.test.sql` 7, 12, 68
  and `schema.test.sql` 27, 29 (the catalogue guards: commit b55f80d1); after it those four files with funding_statements: **260/260**.
- **Under the lock** (`Worktrees\e2e.lock`, holder "lane1 F1-3b 2026-11-09T07:39:14Z", taken atomically by noclobber when lane 2's
  Merge F1-4 released it; held without a gap; released 07:42:56Z after checking the holder line was mine):
  - the WHOLE unit suite (07:39:26Z-07:40:08Z): **429 files, 9,941 / 9,941**;
  - the funding, vault and worker integration files (NODE_OPTIONS=--max-old-space-size=4096; `funding-hq-files`, `funding-hq-reads`,
    `funding-intake`, `funding-messages`, `funding-money`, `funding-signing`, `funding-statements`, `vault`, `worker`, `worker-route`,
    `audit-worker`; 07:40:15Z-07:42:52Z): **11 files, 98 / 98**.
- **typecheck** (`.next` cleared first): exit 0. **lint**: 0 errors, 2 warnings (the untracked `.superpowers` mock files).
- Not run (EN501): e2e, build.

## Failing first (8bfdc40c, with stubs that export every name and throw)

- `supabase/tests/funding_statements.test.sql`: the file stops at its first call (`statement_read_request` does not exist): 0 of 110 run.
- `tests/unit/funding/statement-server.test.ts` **19 of 19** failed; `tests/unit/funding/figures-waiting.test.ts` **4 of 4**;
  `tests/unit/admin-client-guard.test.ts` **1 of 33**; `tests/unit/proxy-matcher.test.ts` **1 of 107**.
- `tests/integration/funding-statements.test.ts`: the file fails to load (no route yet), 0 of 8 run.
- Changed after that commit, each said in its commit: the pgTAP fixture's file names (the vault's `class-n.pdf` check), booleans read as
  `t`, ids in file order, the claim's id taken first, the `search_path` array form, and the two log assertions scoped to the fixture's
  client (the log outlives deleted clients); the unit test's `Blob` and tuple typing; the integration's set-aside (every due read, by
  superuser: no API role writes reads) and the race's save payload (see the mutants). Added after the code: the one-scan-at-a-time test
  (`statement-server-scan.test.ts`, 1 test) and the integration's same-file assertion.

## Mutants (each applied alone, the named file run, the source restored and checked)

SQL (applied with `create or replace` on the local database, the original re-applied after; `supabase/tests/funding_statements.test.sql`
unless said): all killed.

| Rule | Mutant | Killed (failed / total) |
|---|---|---|
| vault grant | request without it | 93/110 |
| fresh MFA | request without it | 92/110 |
| lender hub | request without it | 48/110 |
| FN004 | any deal's statement | 53/110 |
| FN005 | the limit $10 higher | 91/110 |
| FN007 | 13 reads | 86/110 |
| G2 | no machine_read row | 1/110 |
| G2 | refusals not logged | 2/110 |
| M10 | no live-read check | 2/110 |
| skip locked | `for update of r` | 2/110 |
| lease | 5 minutes | 2/110 |
| C404 | a lost run never fails | 4/110 |
| Deleted | a client in Deleted claimed | 2/110 |
| retry time | a retry claimed before its time | 8/110 |
| key | any read's key | 3/110 |
| save | a read not held saved | 5/110 |
| I5 | save without the deal's lock | 2/110; integration race 1/8 (see below) |
| retry rule | a fourth retry | 2/110 |
| fail | a read not held failed | 4/110 |
| confirm | no vault grant | 2/110 |
| FN008 | none | 5/110 |
| FN008 | discards ignored | 1/110 |
| CR033 | no funded lock | 3/110 |
| I5 | confirm without the deal's lock | 2/110; integration race 1/8 |
| bounds | counts unchecked | 4/110 |
| confirm | the deal's field not written | 3/110 |
| discard | periods kept | 2/110 |
| discard | no vault grant | 2/110 |
| retention | summaries kept on disposal | 2/110 |
| M12 | the hourly alert counts machine reads | 3/110 |
| G1 | reads for every member (policy) | 2/110 |
| G1 | figures for every member (policy) | 2/110 |
| machine_read | no reason check | 3/110 |
| grants | a member may claim | 8/110 |
| grants | a member writes figures | 2/110 |
| search_path | save with `public` | 2/110 |
| cron | job unscheduled | 2/110 |

The integration race (`a confirm waits for a save of the same deal in flight`) first did not kill "save without the deal's lock": its save
wrote a run record, and the read row's second update re-checks its foreign keys, which takes a key-share lock on the deal and made the
confirm wait anyway. With no periods and no record (commit 9bfd9995) only the save's own lock can make the confirm wait; then both lock
mutants fail it (1/8 each with `-t`), and the restored code passes.

TypeScript (each edit alone, the file restored with `git checkout`): all killed.

| Rule | Mutant | Killed by |
|---|---|---|
| retry rule | a fourth retry (`[1, 5, 15, 30]`) | statement-server 2/19 |
| retry rule | a refusal retried | statement-server 4/19 |
| C404 | no cost added after a read | statement-server 1/19 |
| M8 | no estimate on a call with no answer | statement-server 1/19 |
| 413 | no plain words' code | statement-server 2/19 |
| Same file twice | not flagged | statement-server 1/19 |
| block rule | skipped | statement-server 2/19 |
| nothing logged | an info log of the read | statement-server 1/19 |
| C404 | two scans at once | statement-server-scan 1/1 |
| HQ waiting | old confirmations counted | figures-waiting 1/4 |
| m6 | the proposal from the browser's value | integration 1/8 (`-t`) |
| Read statements | read files asked again | integration 1/8 |
| M10 | Read again without the discard | integration 1/8 |
| run's time | the call ignores it | integration 1/8 |
| route | no secret check | integration 1/8 |

## Flakes

None: every file passed on its first run under the lock; no rerun was needed. (Outside the gate: the pgTAP date failure above is not a flake.)

## Untested or not done

- C404's "a failed pdfjs import gets its own signal" needs a change to `src/lib/funding/statement-scan.ts` (F1-3a's lane 2 core): not done.
  Today a deployment without pdfjs-dist fails every read `unreadable`; `docs/go-live.md` says to stop and ask if every file is
  `unreadable`. C404's "READ_WORDS.pages not repeating FN006" is lane 2's `statements.ts`: not changed (a test pins the two equal).
- `outputFileTracingIncludes` is not proven on Vercel: the staging check after §27 step 2 is the proof (one read).
- No e2e (EN501); no screen (F1-6b draws Review, F1-10 the HQ card).
- The worker is not run on a real Vercel function; its time budget (290 s of 300) is [A].

## Concerns for the controller

1. **FN007 per file, not per deal.** §16.7's table says "per deal: at most 12 reads in 30 days", FN007's words say "This file was read 12
   times in 30 days". I counted per file (the words): a per-deal count would block Read again on any deal with 12 monthly statements after
   one press. The monthly AI limit stays the spend backstop. A ruling may want per deal.
2. **Read again is two calls** (discard, then request), since §18.3's `statement_read_request` takes no read to replace: with a sign-in
   code older than 5 minutes the discard is done and the request answers `stepUp`; the browser's second press reads the file again. The
   earlier numbers are gone in between.
3. **`p_seen_at`** is compared with the database's clock (`read_at`, `discarded_at` from `clock_timestamp()`); F1-6b should send the time
   the page read the periods (the app server's clock, which matched the database's to the millisecond here).
4. **`read_ids`** on a confirmation are all the deal's saved reads, not only the figure's own sources (the signature has no read list).
5. **One read per run.** The cron starts one run a minute and runs overlap, so a press of 12 files starts its last read about 12 minutes
   later. A loop inside a run is the upgrade if that is too slow.
6. **A demo agency's reads are claimed** (the audit worker skips demo agencies; a press here is a person's act).
7. **A process killed mid-call loses that call's cost** (it is added when the call returns or times out). The call's own timeout ends
   15 s before the run's budget, so only a crash (out of memory) can do it; the lost-run rule then fails the read on its second loss.
8. **The race test is timing-based**: it holds a save open 6 seconds through the Supabase CLI and finds it in `pg_stat_activity`, and the
   confirm then waits under PostgREST's 8-second statement limit. Under heavy load it could flake; it passed every run here.
9. The integration test sets aside every due read in the local database before each test (as the audit worker's test does).
10. **Two migrations, not one** (see (a)): `20261109063049_funding_f1_statements_stamps` adds `updated_at` and its trigger to
    `statement_periods` and `statement_flags`. If the controller prefers one migration, it can be folded only by editing a committed one
    (a ruling).
11. **Merge needs a rebase**: origin feat moved to 14b95d51 (Merge F1-4) while this ran; the branch is on e0270135. No file of F1-4 is
    touched here as far as the diffs show (not checked by a rebase).
12. The catalogue guards (`access.test.sql`, `rls.test.sql`, `schema.test.sql`) now name the four reader tables; any later task that adds
    a table to them edits the same lists.

## Fix round 1 (EN716)

From b55f80d1, on `LEDGER\task-f1-3b-review.md` (I1, M1, M2; M3, M4 and concern 1's C404 items are C455 to C457 for F1-6b). Package:
`LEDGER\task-f1-3b-package-fix-1.diff` (`git diff b55f80d1..HEAD -- . ':!.superpowers' ':!.claude'`: 6 files, +341 / -5). Head **`b76556b3`**;
backup `origin/feat/lane1-f1-3b` fast-forwarded 752b03fb..b76556b3 (no force; it carries the controller's ledger commits too). Nothing
pushed to feat, main or staging. No rebase (the merge gate does it). No real model call; no paid eval.

### Commits

- `4088351d` test(funding): F1-3b fix round 1 (EN716) failing first
- `b76556b3` fix(funding): F1-3b fix round 1 (EN716): Read again keeps the earlier read on a refusal; machine_read in words; no cron for Deleted

### Items

- **I1: closed.** One new migration, `20261109080316_funding_f1_statements_fix.sql` (from `npx supabase migration new
  funding_f1_statements_fix`), re-creates `statement_read_request` from its newest body with the live-read refusal ("already read",
  22023) moved after FN007, so it is the last answer; grants restated (authenticated only). `readStatementAgain`
  (`src/lib/actions/statements.ts`) asks for the file first and discards the earlier read only on that exact answer, then asks once more.
  A stale code returns `stepUp`; FN004, FN005, FN007 and PL001 return their words; the earlier read, its periods and flags are untouched.
  A failed or discarded earlier read is queued by the first call with no discard.
  - pgTAP `supabase/tests/funding_statements_fix.test.sql` (22): a stale code, FN005, FN007 (12 reads in 30 days with the live one) and
    PL001, each answered before "already read" with the earlier read's period and flag still there; the request never discards; the
    discard then the request (the success path); a failed earlier read queued at once.
  - Integration `funding-statements.test.ts` "a refused Read again keeps the earlier read": through the action, a stale code (a session
    that gets the database's STEP_UP answer: a member's code cannot be aged in a test; the database side is pgTAP's), FN005, FN007 and
    PL001, each leaving the earlier read's status, periods and flags as they were (a doctored fixture, so it has flags), then the success
    path (earlier discarded with no periods or flags, the file queued again).
- **M1: closed** (named exception EN716). `src/lib/vault/access-log.ts`: `machine_read: "Statement read"`; unit test
  `tests/unit/vault/access-log.test.ts` (the words, the reason "Review", and `claimProblems` finds no AI, tool or vendor word).
- **M2: closed.** `private.statement_reads_due()` (new; no API role) is the claim's own rule: a queued read past its retry time, or a run
  whose lease ran out, of a client not in Deleted. `private.call_statement_worker` (re-created from its newest body) asks it, so a read of a
  client in Deleted no longer wakes the worker. The claim already skipped Deleted. Demo agencies stay claimable (each read is a person's
  press; the review agreed). pgTAP: D's queued read is due, then not once D is in Deleted, the claim takes nothing, the helper's grants,
  and the cron asks the helper.
- Also, from the review's concern 5: the I5 race test now asserts the confirm waited more than 1 second for the save.
- gen:types: no change (the request's signature is the same; the helper is private).

### Failing first (4088351d)

- `funding_statements_fix.test.sql`: FN007 failed (the live-read refusal came first), and the file stopped at the missing
  `private.statement_reads_due`: **1 failed of the 17 run, 22 planned**.
- `funding-statements.test.ts`: **1 of 9** failed (the earlier read discarded on the stale code).
- `access-log.test.ts`: **1 of 7** failed.

### Mutants (each alone, restored and checked)

| Rule | Mutant | Killed by |
|---|---|---|
| I1 (SQL) | the live-read refusal before FN007 (the first migration's body) | funding_statements_fix 1/22 |
| I1 (action) | Read again discards first | integration 1/9 (`-t "a refused Read again"`) |
| M2 | a client in Deleted counts as due | funding_statements_fix 1/22 |
| M1 | no words for machine_read | access-log 1/7 |

After restoring: funding_statements_fix 22/22.

### Gate

- Own files (single runs): `funding_statements_fix.test.sql` **22/22**, `funding_statements.test.sql` **110/110**;
  `funding-statements.test.ts` **9/9**; `access-log.test.ts` **7/7**.
- db reset (08:07:56Z, 424 migrations), then seed:packs ("Seeded 14 new pack(s)"); gen:types: no diff.
- test:db, every funding, vault and lender file plus access, rls and schema (08:08:35Z-08:08:48Z): **24 files, 1,653 / 1,653**.
- typecheck (`.next` cleared first): exit 0. lint: 0 errors, 2 warnings (the untracked `.superpowers` mock files).
- Under the lock (`Worktrees\e2e.lock`, holder "lane1 F1-3b fix 1 2026-11-09T08:20:46Z", taken atomically when lane 2's F1-9 released
  it; held without a gap; released 08:24:50Z after checking the holder line was mine):
  - the WHOLE unit suite (08:20:53Z-08:21:39Z): **429 files, 9,941 passed, 2 failed (9,943)**: `tests/unit/funding/statement-scan.test.ts`
    "a small file whose stream inflates to 512 MB is refused quickly" (7,836 ms) and "where the worker cannot report its memory, the
    process's own growth stops it" (16,174 ms). Rerun alone at once (08:21:42Z): **27/27**. Load flakes (C451, known).
  - the funding, vault and worker integration files (`funding-hq-files`, `funding-hq-reads`, `funding-intake`, `funding-messages`,
    `funding-money`, `funding-signing`, `funding-statements`, `vault`, `worker`, `worker-route`, `audit-worker`;
    NODE_OPTIONS=--max-old-space-size=4096; 08:21:58Z-08:24:47Z): **11 files, 99 / 99**.

### Flakes

- `tests/unit/funding/statement-scan.test.ts`, the two memory tests above, in the whole unit run at 08:21Z; 27/27 alone at 08:21:42Z (C451).

### Concerns

- Read again's second request runs right after the discard; if something changed between the two calls (the limit reached by another
  read at that instant), the second answer is returned with the earlier read already discarded. The window is two round trips; a single
  definer that checks, discards and queues in one transaction would close it (outside §18.3's list, a ruling).
- The stale-code integration case stubs the request's answer for that one call (the database's STEP_UP is pgTAP's); everything else in it
  is the real definers.

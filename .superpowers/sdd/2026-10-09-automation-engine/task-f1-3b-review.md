# Task F1-3b review (fresh reviewer, 2026-11-09)

Lane 1, local `feat/automation-engine`, base e0270135, code head b55f80d1 (8bfdc40c, 0ff1afbd, 9bfd9995, b55f80d1; 21 files, +2,348 -20).
Read: the brief, the report, the package; spec revision 1.7 §16, §18.3, §18.4, §18.5, §19, §21, §23; every changed file in full; read only:
`src/lib/funding/statements.ts`, `statement-scan.ts`, `src/lib/ai/statement.ts`, `step.ts` (client, `apiFailure`, `AiError.retryable`),
`src/lib/vault/server.ts`, `src/lib/vault/access-log.ts`, `/api/audit-worker` and `private.call_audit_worker`, `bearerMatches`,
`scopedDb`, `ai_step_facts`, `ai_usage_add`, `vault_access_log`'s check history, `vault_open_bursts`, `private.lock_funded_figures`,
`private.vault_client_ids`, the funding pack's six fields and `deal-facts.ts` (money is stored in cents, so the confirm's units are right).

## Verdict

**Fix round needed: one Important finding (I1), in lane 1's own action and definer.** Everything else is Minor. The rest is well built:
every vault open is a person's logged act, the key definer gives a key only for a held, leased read of a stored file, the file stays in
memory, logs carry codes and ids only, the four tables are select-only under `vault_client_ids()`, every definer has `search_path ''` with
explicit grants (checked in the local database), and the code's answer checks match every table check, so a valid answer cannot fail the
save.

## Findings

### Important

**I1. Read again discards the earlier read before the request is accepted, so a refused Read again leaves the file with no numbers.**
- Where: `src/lib/actions/statements.ts:75-76` (`discard`, then `request`); the request's refusals at
  `supabase/migrations/20261109055929_funding_f1_statements.sql:189-211` (STEP_UP at 190, FN005 at 199-202, FN007 at 207-211; PL001 at 181).
- What is wrong: the discard is its own committed call. Any refusal of the request after it leaves the file's periods and flags deleted
  and nothing queued. The report names the stale-code case (concern 4). The same happens with the monthly AI limit (FN005), with 12 reads
  of the file in 30 days (FN007; the read just discarded is one of the 12) and with a client that lost the lender hub (PL001; the discard
  does not check the hub).
- Failure: a funding client is at its $20 limit. Staff press Read again on one statement to retry a poor read. The old read is
  discarded, the request says "The monthly AI limit for this client is reached", and that month's numbers drop out of the deal's six
  numbers until someone raises the limit and pays for the read again. With FN007 the file cannot be read again for up to 30 days. Open
  pages also start getting FN008.
- Fix (lane 1, no new definer): a fix migration re-creates `statement_read_request` from its body with the live-read check (22023) moved
  after FN007, so every other refusal comes first. `readStatementAgain` then calls the request first: STEP_UP returns `stepUp`, and FN004,
  FN005, FN007 or PL001 return their words, with nothing discarded. Only the "already read or waiting" 22023 leads to discard, then the
  request again. A failed or discarded earlier read is queued by the first call with no discard. (Or one member definer that checks, discards
  and queues in one transaction, but that is outside §18.3's list and needs a ruling.) Tests, failing first: integration "Read again at the
  monthly limit keeps the earlier read" and "Read again with a stale code keeps the earlier read"; pgTAP: FN007 is answered before the
  live-read refusal. Mutant: discard first, killed.

### Minor

**M1. The vault access log screen shows the raw word "machine_read".**
- Where: `src/lib/vault/access-log.ts:43-52` (`ACTIONS` has no `machine_read`); `action()` at :77-80 falls back to `row.action`. Shown on
  Settings → Vault access log (`src/app/(app)/clients/[clientId]/settings/vault-log/page.tsx:35`).
- Failure: an owner checks who opened a client's bank statements. Each Read statements press adds one row per file whose action reads
  "machine_read". It is the compliance record, and every other action there is in plain words.
- Fix: one label, for example `machine_read: "Read for the statement numbers"`, and one line in the access-log unit test. The file is in
  neither lane's list in §23, so the controller names it in the fix round.

**M2. The cron wakes the worker every minute for a queued read of a client in Deleted.**
- Where: the migration's `private.call_statement_worker`, :503-507 (the due check has no client filter), against the claim's
  `c.deleted_at is null` at :336.
- Failure: a client with a queued read is moved to Deleted. The claim never takes the read, but the due check stays true, so pg_cron posts
  to the route every minute until the client is purged after 30 days (`20261012170749_client_trash.sql:752`): about 43,000 calls that each
  claim nothing. The comment at :494-495 says an idle minute wakes no function.
- Fix: in the next fix migration, join `public.clients` with `deleted_at is null` in the due check, as the claim does.

**M3. FN008 compares the database's clock with a time the browser sends.**
- Where: `src/lib/actions/statements.ts:93` and :108 (`seen_at`, any ISO time); the definer compares it with `read_at` and `discarded_at`
  from `clock_timestamp()` (migration :289-292).
- Failure: if F1-6b sends the browser's own time, a laptop clock 10 minutes slow makes every confirm fail with FN008 for 10 minutes after a
  read is saved. A clock that is fast lets a confirm through after a newer read, which is the case FN008 exists to stop.
- Fix: say in the action's comment, and in F1-6b's brief, that `seen_at` must be a database time the page received: the newest `read_at` or
  `discarded_at` among the reads it loaded, or a server-rendered stamp from the database. No SQL change.

**M4. A connection that never reached Anthropic is charged the full timed-out estimate, up to 4 times a file.**
- Where: `src/lib/ai/statement.ts:265-268` (lane 2: every `AI_NO_ANSWER` gets `timeoutUsage`); `step.ts:153-155` maps any non-API error,
  a refused or failed connection included, to `AI_NO_ANSWER`, which is retryable; the worker adds it at `statement-server.ts:122-125`.
  The unit test "a call with no answer..." shows it with a plain `socket hang up`.
- Failure: a DNS or network failure between Vercel and Anthropic during a press of 12 files. Each try adds about 40 cents for a 6-page
  file (the 32,000-token output cap alone is 32 cents), and each file is tried 4 times. That is about $20, the default monthly limit,
  with nothing billed. After that, every read fails with FN005 until someone raises the limit. §16.3 meant the estimate for a timed-out
  call, which is billed.
- Fix (lane 2, F1-3a's file): add the estimate only when the request may have reached Anthropic (a timeout, an abort, or a stream that
  dropped), not for a connection that failed to open. Or accept the over-count as the spec's rule. The controller decides.

## Concerns 1-6

1. **The two C404 items that need lane 2 files.** Leaving them alone was right: the brief says to stop rather than edit F1-3a's core. Today
   a deployment where the scan cannot load pdfjs-dist fails every file as `unreadable`. Those are words that tell staff to ask the client
   for a new PDF. No client sees them before F1-6b draws the card, and `docs/go-live.md` now says to stop and ask if every file is
   `unreadable`. So this is safe to carry. Carry both items to lane 2's next task on these files (F1-6b owns `statements.ts`): a separate
   refusal when pdfjs does not load, and `READ_WORDS.pages` taken from one source. Until then the test that pins FN006 to
   `READ_WORDS.pages` catches any drift.
2. **`outputFileTracingIncludes` in `next.config.ts`.** It is needed. The scan's worker thread imports pdfjs-dist from code held in a
   string, which file tracing cannot follow. The route key and the globs match Next 16.4.2's own docs (`output.md`). I checked pdfjs-dist
   6.3.289: `pdf.mjs` loads `pdf.worker.mjs`, which the `*.mjs` glob covers. It only tries `@napi-rs/canvas` for drawing, which logs a
   warning and is not needed for text. `next.config.ts` is lane 1's file (§23), so no lane exception is needed. But it is outside the
   brief's scope list, so the controller should accept it as a stated scope addition. It is unproven on Vercel. One read in §27 step 2 is
   the proof, and the go-live text says what to do if it fails.
3. **FN007 per file.** Agree. A per-deal count would block any deal with 12 monthly statements after a single press (one press is 12
   reads), and then every Read again for 30 days. FN007's own words say "This file", and the monthly AI limit is still the spend backstop.
   The controller should rule on it and fix §16.7's "Per deal" row in the next revision. The same row says a second read needs "Read
   again with a reason". The build asks for no reason (every `machine_read` is `review`), so the ruling should cover that too.
4. **Read again is two calls.** Real, and wider than the report says: see I1 (FN005, FN007 and PL001 lose the earlier read too, not only a
   stale code). I1's fix covers this concern.
5. **One file a run; demo reads; a crash's cost; the timed race test.**
   - One file a run is fine for a first version. If 12 minutes for 12 files is too slow, the cheap upgrade is in SQL:
     `call_statement_worker` posts one request per due read, up to a small cap. A loop inside a run would not help, since one read can
     take 255 s. Worth a `shortcut:` comment.
   - Claiming demo agencies' reads is right. Each read is a person's press, the files are synthetic, and the client's monthly limit bounds
     the spend. The audit worker skips demo agencies because nobody pressed anything there.
   - The lost cost after a crash is bounded. The second loss fails the read, so at most two calls per file go uncounted, and the scan's
     memory limits make a crash unlikely. Accept. The opposite risk, counting too much, is M4.
   - The race test can do more than flake. If the confirm only starts after the 6-second hold ends, it gets FN008 without waiting, so it
     would also pass with the lock removed. pgTAP's static `locks_deal` checks still catch a removed `for update`, so this is not a gap
     today. Cheap hardening: time the confirm and assert that it waited (for example, more than 1 s). A late start then fails loudly
     instead of passing quietly.
6. **A second migration for `updated_at`.** Accept. A committed migration is never edited (§18), and F1-2a and F1-2d set the precedent
   with fix migrations. It sorts straight after the first, and origin feat (14b95d51) added no migration after it. The next spec revision's
   §18 list should name it. I1 and M2 add one more fix migration under the same rule.

## Lane rules

All the files asked about are lane 1's in §23's table, so none needs a lane exception. `next.config.ts` is lane 1's but outside the
brief's scope list (concern 2). `src/lib/actions/common.ts` (CODE_MESSAGES), `tests/unit/admin-client-guard.test.ts` (the allow-list) and
`supabase/tests/access.test.sql`, `rls.test.sql` and `schema.test.sql` (pgTAP; the catalogue guards cover every public table, so the four
tables had to join them) are in scope. `tests/integration/mocks/anthropic.ts` is lane 1's integration file. Lane 2's e2e specs import
it, but its non-streamed path behaves as before: only a reply with no body or no status differs, and no caller sends one. So no lane 2
test changes. Fixing M1 touches `src/lib/vault/access-log.ts`, which is in neither list.

## Checked and fine

- Security: G2 (each file's `machine_read` before its read, refusals logged and kept because the definer returns instead of raising,
  one audit row); the key only for a `reading` read with a running lease and a `stored` file; the file only in memory (a copy to the scan
  thread, base64 to the call); codes only in the route's, the worker's and the cost's logs; `dbError` keeps the code and never PostgREST's
  details; the test-only base URL refuses in production before any call; constant-time bearer check as the audit worker; RLS on all
  four tables with no API role writing them (service role included); member definers revoked from `service_role`, worker definers from
  `authenticated`, private ones from every API role. Grants and `search_path` were read from the local database.
- Correctness: the lease (6 minutes, longer than `maxDuration` 300) and `for update of r skip locked`; a lost run goes back once, then
  fails; save writes only its own read's rows after `select … for update` on the deal, and returns false once the read is discarded or
  its file disposed; FN008 on `read_at` or `discarded_at` after `p_seen_at`; the funded lock is the same rule as
  `private.lock_funded_figures`; the retention trigger (deals locked, periods and flags deleted, reads discarded, confirmations kept);
  `vault_open_bursts` counts only downloads and reveals; the retry rule (`retryable` only, 1, 5 and 15 minutes; SQL allows attempts 1 to 3
  within the hour); the timeout estimate added and marked `cost_estimated`; cost through `ai_usage_add` (scoped) right after the call;
  `statementReaderBlocked` with the claim's lender hub and `ai_step_facts`; `checkAnswer`'s bounds against every `statement_periods`,
  `statement_flags` and `statement_reads` check (dates, 62 days, 24 periods, amounts, flag kinds and pages, 20 positions, detail length).
- `vault_access_log`: the action check is re-created from its newest list (`20261015185740`; nothing later touches it), plus
  `machine_read`. The reason list needs no new value, and a new check ties `machine_read` to the reason `review` and a person.
- §16.3's call (lane 2's `readStatement`, unchanged): Sonnet 5.5, `low` effort, adaptive thinking, the fallback beta, streaming with
  `finalMessage`, `max_tokens` 32,000, 240 s capped by the run's time, `maxRetries: 0`, the PDF as a base64 document block before the
  text, and never the Files API.
- Tests and mutants: the unit tests pin the call shape, the order "cost before summary", and that nothing is logged; the integration
  tests cover the route, the plaintext checks (Storage and the temp folder), the 413, the refusal's cost, the estimate, m6 and the
  parallel saves. Both lock mutants are killed by the race test, backed by pgTAP's static checks.

## Tests run here

Unit: `statement-server.test.ts`, `statement-server-scan.test.ts`, `figures-waiting.test.ts`, `admin-client-guard.test.ts`: 4 files,
**57/57 passed** at b55f80d1. Read-only SQL on the lane 1 stack (55322): `vault_access_log`'s checks, the definers' `prosecdef` and
`search_path`, the four policies, and each function's execute grants for anon, authenticated and service_role. All as described above.

## Not checked

- No pgTAP, integration, e2e, typecheck or lint run (not allowed, or they write to the shared stack). I relied on the report: pgTAP
  110/110, integration 98/98 under the lock, whole unit 9,941/9,941, the whole pgTAP suite with one date-only failure (EN714, fixed on
  feat).
- Nothing on Vercel: file tracing, the 300-second function, Node's `Worker.getHeapStatistics` there.
- `database.types.ts` beyond the new functions' signatures; the mutants were not re-applied here.

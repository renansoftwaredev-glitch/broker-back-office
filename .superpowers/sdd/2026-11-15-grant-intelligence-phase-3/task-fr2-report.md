# FR-2 report: the security review's Low findings (L-1 to L-6)

Commit 37614a4c5, one commit on 96193b9dd (BASE feab335f8 plus the controller's docs commit 96193b9dd, which touches only progress.md and the Phase 4 note). Migration `supabase/migrations/20261115005300_grants_security_fixes.sql` (005200 and 005210 unchanged). Types regenerated.

## Findings and fixes

### L-1. The per-host gap across workers
- Was: `src/lib/grants/knowledge/fetch.ts:162-168` (`nextTurn`, the per-process shortcut) and `src/lib/grants/jobs/watch-page.ts:36-51` (`lastRequest`, `turn`).
- Now:
  - `private.grant_host_turns` (one row per host, RLS on, no grants) and `public.grant_host_turn(p_host text, p_gap_ms integer) returns integer` (migration lines 19-47; service role only).
  - One `insert ... on conflict do update ... returning`: the turn is `greatest(now, last_at + gap)`. It is booked and its wait returned in one statement, so a second caller waits on the first's row lock and reads its turn.
  - `hostTurn(admin, host, gapMs)` in fetch.ts calls it. It throws `TurnFailed` on a database error, which `fetchOfficial` rethrows, so the job is retried and the error never reads as "network".
  - `fetchOfficial` takes `admin` (required) and `turnTaken` (the caller took the first hop's turn with its own gap). A redirect hop always takes its own turn. The mock exemption (`!base`) is unchanged.
  - The watch job's `turn`/`lastRequest` are gone. Its robots read and its page request call `hostTurn` with 10 s or the Crawl-delay, then fetch with `turnTaken`. So every request books exactly one turn.
  - No in-process first check is kept: every booking also goes to the database, so a local map would add nothing but a second source of truth.
  - The "shortcut: per-process host gap" comment is gone. The robots cache stays per process, with a new shortcut comment (fetch.ts): a new process reads robots.txt again, and that read takes its turn in the database.
- Admin-client guard: seven new lines in `GRANT_WORKER_DIRECT_CALLS` (tests/unit/admin-client-guard.test.ts), each with its reason.

### L-2. Robots and identity for scheduled official-document fetches
- Was: `src/lib/grants/jobs/fetch-official-document.ts:77-82` (no robots read, generic agent).
- Now:
  - The watch job's robots code moved, not copied, from watch-page.ts to knowledge/fetch.ts: `robotsOf`, `Robots`, `REFUSED`, `robotsAnswered`, and the verdict and Crawl-delay decision as `robotsGap`. Both jobs import it.
  - A scheduled fetch (no `requested_by`) calls `robotsOf` and then `robotsGap` with `monitorAgent(process.env)`, or the generic agent when no identity is set. It sends the monitor's identity when it is set.
  - A robots file that did not answer (or a refusal before any request) is handled like a document that did not answer: its code goes on the item, and a transient one is retried.
  - A disallowed path, or a Crawl-delay past 120 s, is never requested. The item records `last_check_code = 'blocked_robots'`, which has its own words in CHECK_WORDS (words.ts): "Not fetched: this site's robots file does not allow automated reads. Check it by hand".
  - A Crawl-delay over 10 s is waited (`hostTurn` with that gap, then `turnTaken`).
  - A person's Check again (requested_by set) reads no robots.txt and sends the generic agent, as before.
- See concern 1 on `text_status`.

### L-3. A manual-only source blocks its home page's host
- Was: `fetch-official-document.ts:71,79` and `watch-page.ts:107` built blockedHosts from `allowed_hosts` alone.
- Now: `manualOnlyHosts(sources)` in fetch.ts returns a manual_only source's `allowed_hosts`, plus its home page's host and that host's `www.` twin (`withWww`, moved from watch-page.ts). Both callers use it. The doc job now also selects `home_url`.

### L-4. No customer names in agency-wide notes
- Was:
  - `grant_profile_item_remove` (20261115002810:273);
  - `grant_ai_rule_supersede` (20261115001810:159);
  - `grant_knowledge_item_add` (20261115000520:33).
- Now: a sibling of GR055 with its own words, `private.grant_note_names_check(p_agency_id, p_note)` (migration lines 54-64). It uses GR055's rule, `grant_names_customer` over `grant_agency_customer_names`, and raises GR059: "This note is read by everyone in your agency. Leave out the customer's name."
- GR059 is in CODE_MESSAGES (src/lib/actions/common.ts). All three actions surface it through `dbFailure`.
- Each writer is re-created whole and calls the check after its reach and role checks:
  - remove: the caller's agency;
  - supersede: the rule's agency, or the platform agency for a funder-level rule;
  - add: the item's agency, or the platform agency for a shared item.

### L-5. The facts prompt
- Was: `src/lib/grants/extract/facts-prompt.ts:93-95`.
- Now: `factsInput` passes each page's text through `escapeSource`.
- `checkQuotes` (quote-check.ts:144) already read `&lt;` back: it calls `unescapeQuote`, which maps `&lt;` and `<` to `<`. So that half needed no code, only the pinning test.

### L-6. The build's copy of its inputs (ruling FR-f)
- Was: `grant_strategy_briefs.build_inputs` (20261115005200:27), read by members through the briefs' select policy.
- Now:
  - **The new table.** `public.grant_brief_build_inputs (brief_id pk references grant_strategy_briefs on delete cascade, inputs jsonb object, created_at, updated_at)`, with the house `set_updated_at` trigger. RLS is on with no policy, all is revoked from public, anon and authenticated, and select, insert, update and delete are granted to service_role (the grant_jobs pattern). In-flight copies are moved over, then the column is dropped.
  - **House tests.** The table is listed beside grant_jobs as service-role-only: four lists in `supabase/tests/rls.test.sql` and the grant matrix in `supabase/tests/schema.test.sql`.
  - **Every reader and writer follows.**
    - `grant_brief_reuse` deletes and then inserts the copy.
    - `grant_brief_fail` and `grant_brief_save` delete it.
    - A dead build_brief job goes through `private.grant_job_failed`, which calls `grant_brief_fail` (005210), so it is covered without re-creating that function.
    - build-brief.ts reads the copy through an embed: `build:grant_brief_build_inputs(inputs)`. This is one-to-one, so no new guard line is needed.
    - The integration test and four pgTAP references now read the table.
  - **Disposal.** `private.grant_brief_inputs_disposed` (trigger `grant_facts_disposed_build_inputs`, after update of quote on grant_facts, when the new quote is `[document disposed]`) works on every copy of the workspace's building briefs. Each whole JSON string equal to the old quote becomes the marker. That is what disposal does to the fact itself, so no part of the copy quotes the document. See concern 2 for why the copy is scrubbed rather than deleted.

## RED and GREEN

All new tests were written before the code. The RED runs below were made against BASE (no migration, old TS).

| Finding | Test | RED | GREEN |
|---|---|---|---|
| L-1 | pgTAP grants_p3_security_fixes 1-7 | file aborted: `relation "public.grant_brief_build_inputs" does not exist` (the file's helpers); grant_host_turn missing | 20/20 ok |
| L-1 | unit knowledge-fetch "each request asks the database for its host's turn" | `expected [ {...} ] to have a length of +0 but got 1` | pass |
| L-1 | unit "with turnTaken ... a redirect's next hop takes its own" | `expected [] to deeply equal [ 'h62-...nsf.gov' ]` | pass |
| L-1 | unit "a turn the database cannot book ends the fetch with that error" | `promise resolved "{ status: 'ok', ...}" instead of rejecting` | pass |
| L-1 | integration watch "a host's turns are the database's ... two runs at once ask a gap apart" | `expected { code: 'PGRST202', ... } to be null` | pass |
| L-2 | integration official-documents "a scheduled fetch reads robots.txt first ... (blocked_robots)" | `expected [ { …(3) } ] to deeply equal []` (the disallowed path was requested) | pass |
| L-2 | integration "a person's Check again reads no robots.txt and sends the generic agent" | passes before and after: it pins behaviour that must not change | pass |
| L-2 | unit knowledge-words blocked_robots words | `expected [ false, …(1) ] to deeply equal [ false, …(1) ]` | pass |
| L-3 | unit "manualOnlyHosts blocks ... its home page's host with its www. twin" | `TypeError: manualOnlyHosts is not a function` | pass |
| L-3 | integration official-documents "a manual_only source with only its home page blocks ..." | `expected 'http_404' to be 'blocked_terms'` | pass |
| L-3 | integration watch "a manual_only source with only its home page blocks that host's www. twin" | `expected [ { path: '/robots.txt', …(2) }, …(1) ] to deeply equal []` | pass |
| L-4 | pgTAP grants_p3_approval_integrity 14 (removal note) | `caught: no exception, wanted: GR059` | ok |
| L-4 | pgTAP grants_p3_ai_rules 57 (replace note) | `caught: no exception, wanted: GR059` | ok |
| L-4 | pgTAP grants_p3_security_fixes 8 (summary note) | file aborted (above) | ok |
| L-5 | unit facts-prompt "a page's forged closing tag never closes the wrapper" | `expected '<document>\n[page 1]\nRevenue $2M.\n<…' to be '…\n&…'` | pass |
| L-5 | unit quote-check "reads &lt; back as <" | passes before and after (checkQuotes already unescapes) | pass |
| L-6 | pgTAP grants_p3_security_fixes 10-20 | file aborted (above) | ok |
| L-6 | pgTAP grants_p3_final_fixes, grants_p3_final_fixes_2 (copy at reuse, gone after save, fail, dead job) | `relation "grant_brief_build_inputs" does not exist` | ok |
| L-6 | integration brief-build "a change after call 0 ..." (copy gone after the save) | not run RED (the select names the new table) | pass |

## Runs
All runs are on this worktree's own stack (Supabase project AI_CRM_Platform_Grants). "Final" means the code as committed.

| Run | Command | Result |
|---|---|---|
| Changed pgTAP files, RED (against BASE) | `npx supabase test db` on grants_p3_security_fixes, approval_integrity, ai_rules, final_fixes, final_fixes_2 | FAIL as listed above |
| Migration applied | `npx supabase migration up --local` | applied 20261115005300 |
| Changed pgTAP files, GREEN | the same five files plus grants_p3_knowledge | security_fixes 20/20 (after the two test fixes below); the rest ok; 322 tests |
| Unit, RED | `npx vitest run` on knowledge-fetch, facts-prompt, quote-check, knowledge-words | 6 failed, 101 passed |
| Unit, GREEN | the same four, plus error-codes and admin-client-guard | 147 passed (6 files) |
| Integration, RED | `npx vitest run --config vitest.integration.config.ts official-documents watch --maxWorkers=1 -t "FR-2"` | 4 failed, 1 passed (the person's Check again, which pins unchanged behaviour) |
| Integration, first GREEN try | official-documents, watch, brief-build `--maxWorkers=1` | 54 passed, 2 failed: watch's upper gap bounds (444 s and 215 s fake), fixed in drive() (concern 4) |
| Integration | extract, extract-section, profile-build, knowledge-approval, handoff, watch `--maxWorkers=1` | 6 files, 96 passed |
| Clean reset and seeds | `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`, `npm run seed:grants` | done (twice; the second after the house-rule columns) |
| Full `npm run test:db`, first | after the reset and seeds | 314 files, 15918 tests, **FAIL**: rls.test.sql 7, 12, 67, 68 and schema.test.sql 27, 29 (the new public table against the house rules) |
| Full `npm run test:db`, final | after the second reset, seeds and `npm run gen:types` | Files=314, Tests=15918, **PASS** |
| Integration, final | official-documents, watch, brief-build, extract `--maxWorkers=1` | 4 files, 72 passed; official-documents alone again on the final file: 23 passed |
| e2e | `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 npx playwright test tests/e2e/grants-sources.spec.ts tests/e2e/grants-knowledge.spec.ts --workers=1` | first start stopped at the Next.js upgrade notice; the same command was rerun (no upgrade was run): **12 passed** (3.4 min) |
| Full `npm test` | `npm test` | 12792 passed, 3 failed: P5's 2 (demo-safety) and outreach/jobs.test.ts "DuckDB is loaded only inside the import", a 5 s timeout while test:db ran beside it; it passed alone (23/23) |
| Unit, final | `npx vitest run tests/unit/admin-client-guard.test.ts tests/unit/grants` | 2000 passed, 2 failed: sam-listings timeouts under load; sam-listings alone passed 78/78 |
| Typecheck | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | final: exit 0. One earlier run failed on `monitorAgent(process.env)`, put back to the explicit object |
| Lint | `npm run lint` (full), then eslint on the two last-edited files | exit 0 |

Test fixes made after the first GREEN try (test code only):
- `BETWEEN` on a volatile call runs it twice (`x >= a and x <= b`), so pgTAP 3 and 4 use `abs(x - mid) <= 500`.
- The application fixture cross-joined every seeded grant, which made 8 briefs; it now joins g-sec only.
- watch.test.ts `drive()` now moves the fake clock only while a timer waits (concern 4).

The e2e lock was not touched. The full e2e suite was not run.

## Files changed
- supabase/migrations/20261115005300_grants_security_fixes.sql (new)
- supabase/tests/grants_p3_security_fixes.test.sql (new, 20 tests)
- supabase/tests/grants_p3_approval_integrity.test.sql, grants_p3_ai_rules.test.sql (one L-4 case each), grants_p3_final_fixes.test.sql, grants_p3_final_fixes_2.test.sql (build_inputs references now read the table)
- supabase/tests/rls.test.sql, schema.test.sql (grant_brief_build_inputs listed beside grant_jobs as service-role-only)
- src/lib/database.types.ts (regenerated)
- src/lib/grants/knowledge/fetch.ts (hostTurn, turnTaken, admin, the moved robots read, robotsGap, withWww, manualOnlyHosts, USER_AGENT exported)
- src/lib/grants/jobs/watch-page.ts (uses the shared code; its own turn, cache and verdict code removed)
- src/lib/grants/jobs/fetch-official-document.ts (robots for scheduled fetches, identity, manualOnlyHosts)
- src/lib/grants/jobs/build-brief.ts (reads the copy from the new table)
- src/lib/grants/extract/facts-prompt.ts (escapeSource)
- src/lib/grants/knowledge/words.ts (blocked_robots words)
- src/lib/actions/common.ts (GR059)
- tests/unit/grants/knowledge-fetch.test.ts (a stand-in for grant_host_turn on every call, three L-1 cases, manualOnlyHosts), facts-prompt.test.ts, quote-check.test.ts, knowledge-words.test.ts, tests/unit/admin-client-guard.test.ts
- tests/integration/grants/official-documents.test.ts (three cases; the monitor identity set for the file), watch.test.ts (two cases, two pages and a source; drive() moves the clock only while a timer waits), brief-build.test.ts, tests/integration/mocks/official-docs.ts (records each request's agent)

## Self-review: each re-created function against its predecessor

Each predecessor was taken from its newest migration (all migrations grepped): grant_profile_item_remove 002810, grant_ai_rule_supersede 001810, grant_knowledge_item_add 000520, grant_brief_reuse 005210, grant_brief_fail 005200, grant_brief_save 005210. The diff is from difflib, with zero context lines, over the whole range from `create or replace` through its `grant execute`. Security, `search_path ''`, revokes and grants are identical, and the only changes are these:

```
--- predecessor/grant_profile_item_remove
+++ 005300/grant_profile_item_remove
@@ -18,0 +19 @@
+  perform private.grant_note_names_check(v_agency, p_note); -- FR-2 L-4: every owner, admin and staff member of the agency reads it
--- predecessor/grant_ai_rule_supersede
+++ 005300/grant_ai_rule_supersede
@@ -22,0 +23,2 @@
+  -- FR-2 L-4: the agency's owners, admins and staff read the note (a funder-level rule's, the platform's)
+  perform private.grant_note_names_check(coalesce(v_old.owner_agency_id, private.platform_agency_id()), p_note);
--- predecessor/grant_knowledge_item_add
+++ 005300/grant_knowledge_item_add
@@ -19,0 +20,2 @@
+  -- FR-2 L-4: every member of the agency reads the note (a shared item's: the platform's, whose owner adds it)
+  perform private.grant_note_names_check(coalesce(v_agency, private.platform_agency_id()), p ->> 'summary_note');
--- predecessor/grant_brief_reuse
+++ 005300/grant_brief_reuse
@@ -19 +19,3 @@
-    update public.grant_strategy_briefs b set inputs_hash = p_inputs_hash, build_inputs = p_inputs where b.id = v_brief.id;
+    update public.grant_strategy_briefs b set inputs_hash = p_inputs_hash where b.id = v_brief.id;
+    delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: kept beside the brief, out of members' reach
+    insert into public.grant_brief_build_inputs (brief_id, inputs) select v_brief.id, p_inputs where p_inputs is not null;
--- predecessor/grant_brief_fail
+++ 005300/grant_brief_fail
@@ -14 +14,2 @@
-  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code, build_inputs = null where b.id = v_brief.id;
+  update public.grant_strategy_briefs b set status = 'failed', fail_code = p_code where b.id = v_brief.id;
+  delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: the copy never outlives the build
--- predecessor/grant_brief_save
+++ 005300/grant_brief_save
@@ -143 +143 @@
-      ... draft_claims = '{}', build_inputs = null,
+      ... draft_claims = '{}',
@@ -146,0 +147 @@
+  delete from public.grant_brief_build_inputs i where i.brief_id = v_brief.id; -- FR-2 L-6: the copy never outlives the build
```

private.grant_job_failed is not re-created. Its newest body (005210) already fails a dead build_brief job's building brief through grant_brief_fail, which now deletes the copy. pgTAP security_fixes 20 and final_fixes_2 cover it.

New objects: grant_host_turn (security definer, `search_path ''`, executable by service_role only), grant_note_names_check (stable, `search_path ''`, revoked from everyone, like grant_program_words_check), and grant_brief_inputs_disposed (security definer trigger function, revoked from everyone).

The moved TS code (robotsOf, robotsAnswered, REFUSED, the verdict) has the same logic as watch-page.ts had. Two things differ:
- robotsOf takes its turn through `hostTurn` (the database) and fetches with `turnTaken`, so the robots read is booked once.
- robotsGap returns the gap or the code, where watch-page inlined that decision.

The watch job's saves are byte-for-byte the same objects.

## Concerns
1. **`blocked_robots` is recorded on the item, not as `text_status`.** The brief says "records `text_status = 'blocked_robots'`". A version row with that status would go through grant_knowledge_version_save, which sets the item's current_version_id. A robots refusal would then replace the read version, and the research would lose text it already read.
   - So the refusal goes on `grant_knowledge_items.last_check_code = 'blocked_robots'`, with its own CHECK_WORDS line. That is how blocked_terms is recorded; its `text_status` value is never set either.
   - The version table's `blocked_robots` value stays unused. If a version row is wanted, it needs a ruling on what happens to current_version_id.
2. **Disposal scrubs the copy rather than deleting it.** The brief offers "deletes any copy that quotes it, or the copy holds no quote text at all". Deleting the copy makes the next call gather the inputs again. A claim from an earlier call that cites the disposed fact would then be refused at the save (fact_not_usable, then save_refused), and the paid calls would be lost (T42c-d).
   - Instead, the trigger turns each whole JSON string equal to the old quote into `[document disposed]`, as disposal does to the fact itself. The build still knows it read the fact, and the save marks the brief stale.
   - The match is by value across the workspace's copies. A longer string that contains the quote never matches, because its inner quotation marks are escaped.
   - Cost if wrong: switch to the delete (one line) and accept the rare lost build.
3. **What the mock skips.** Under GRANT_DOCS_BASE_URL, fetchOfficial still skips its own per-hop turn, as before. But a scheduled document fetch's robots read now takes a database turn, because the robots read is the watch job's and the watch job always took its turns under the mock.
   - Per host per process that is one read. In an integration run, a file's first scheduled fetch of a shared host (www.nsf.gov) can wait up to 10 s if another file read it within 10 s. No run here came near the 30 s limit.
   - The robots cache is still per process, with a shortcut comment. Each extra read takes its turn in the database, so the gap holds.
4. **watch.test.ts `drive()` changed.** It advanced the fake clock 100 ms a step even while the job waited on a real database call. A database turn's round trip then read as minutes of fake time, which broke the existing upper bounds ("less than 15000"). It now advances only while a timer waits.
   - The lower bounds are unchanged and still hold: every gap is at least 10 s less one step.
   - The new L-1 case also proves the hold across workers: a turn booked directly through grant_host_turn delays the job's first request.
5. **grant_host_turns is never pruned.** There is one row per host ever asked, with a shortcut comment in the migration. The hosts number in the hundreds at most.
6. **Some note checks use the platform agency's customers only.** For a shared knowledge item and a funder-level AI rule, every agency reads the note, but only the platform agency's customer names are checked. That is the writer's own agency; the platform owner is the only writer. Checking every agency's customers would refuse names the writer has never seen.
7. **Smaller choices.**
   - A Crawl-delay is also honoured for scheduled document fetches: over 10 s it is waited, and over 120 s the document is never asked for (`blocked_robots`), as the monitor's crawl_delay_too_long.
   - A robots file that does not answer is recorded with the fetch's own code, retried when transient. Within its cached window (24 h, or the Retry-After) those retries ask nothing, and the last one tells the owners and admins, as a document that does not answer does.
   - An item URL with an explicit port gets one robots.txt request on the default port before fetchOfficial refuses the item (port_not_allowed). The knowledge tables allow a port; none is stored today.
8. **The house tests were edited.** rls.test.sql and schema.test.sql now list grant_brief_build_inputs beside grant_jobs. The table also got created_at, updated_at and set_updated_at to meet schema test 27, inside 20261115005300, which was still uncommitted, after a reset. 005200 and 005210 are unedited.

## Fix round 1

FIX BASE 37614a4c5. The brief is task-fr2-fix1-brief.md, from fr2-review.md and rulings FR-v and FR-x. The new migration is `supabase/migrations/20261115005310_grants_security_fixes_2.sql`. 005200, 005210 and 005300 are unedited.

### Items

1. **Robots on each redirect hop (review Minor 1).** I took the brief's alternative, a per-hop check callback in `fetchOfficial`, because it is smaller than a redirect loop in the job.
   - `FetchOptions.hop` (fetch.ts:51) is asked before each request, its redirects' too, after the address's own refusal and site checks (fetch.ts:133). It returns the request's gap or a code; a code ends the fetch as `failed(code)`.
   - The redirect rules (3 hops inside the registrable domain), the 30 s deadline and the conditional headers stay in `fetchOfficial`, unchanged.
   - The document job (fetch-official-document.ts:102-108) passes `hop` for scheduled fetches only, at :114. Its robots read runs `robotsOf` and `robotsGap` for each hop's host and path, and gives:
     - the gap: 10 s, or the Crawl-delay, which fetchOfficial's turn now waits;
     - `blocked_robots`, for a refused path or a Crawl-delay past 120 s;
     - the robots fetch's own code when it did not answer.
   - A disallowed hop is never requested and the item records `blocked_robots`, as for the first URL. A person's Check again passes no `hop`, so it is unchanged.
   - The job's own first-URL robots read and its Crawl-delay turn are gone: the first URL goes through the same `hop`.
   - `robotsOf` strips `hop` from the options of its own robots.txt fetch (fetch.ts:228), so a robots read never asks robots.
2. **Turn waits have a limit (review Minor 2).**
   - `hostTurn(admin, host, gapMs, until)` (fetch.ts:182-197) passes `p_max_ms = until - now` to `grant_host_turn`. `until` defaults to now + 120 s.
   - When the booked wait would pass it, `hostTurn` throws `JobError("host_busy", true, waitMs)`, which `fetchOfficial` rethrows. The job runs again once that turn would have come and never sleeps past its time.
   - In the database (005310), `grant_host_turn(p_host, p_gap_ms, p_max_ms default null)` does not book a turn whose wait passes `p_max_ms`. The `on conflict do update ... where` clause is false then, and the wait is still returned. So a job that gives its turn up holds no other request off, and turns cannot run away under contention. Null keeps the old behaviour.
   - Both jobs pass `turnUntil = deadline + CALL_ROOM_MS - FETCH_TIMEOUT_MS` (fetch-official-document.ts:94, watch-page.ts:64): the latest a request can start and still end inside the route's 300 s. CALL_ROOM_MS is extract-document's room after the run's 35 s budget. The watch job's page turn uses it too (watch-page.ts:84), and so does every turn inside `fetchOfficial` and `robotsOf`. See concern 1.
3. **Refuse the URL before robots (review Minor 3).**
   - For the document job, this comes with item 1: `fetchOfficial` runs its refusal checks (port, host not allowed, blocked terms, the site) before it calls `hop`. A refused item makes no robots request and books no turn.
   - `robotsOf` also checks the robots address's refusal before it books a turn (fetch.ts:225), so the watch job's refused hosts book none either.
4. **Playbook notes get the name check (out-of-scope note 1, ruling FR-x).** The newest `grant_knowledge_playbook_save` is 20261115000520:154, checked with a grep of every migration. It is re-created whole in 005310:39-128 and calls `private.grant_note_names_check(v_agency, p ->> 'summary_note')` after the role and grant checks.
5. **Comment fix (facts-prompt.ts:93).** My first-round Edit had turned the six characters `<` into a real `<`, so the comment read `"<" or "<"`. It now reads `a page's own "<" or "<" (each written as &lt;)`. See concern 3 on the brief's wording.
6. **Re-fetched guidance (ruling FR-v).**
   - `getSection` (packet.ts:416-423) also selects the section's `version_id`. A section whose version is not its item's `current_version_id` comes back as not retrievable, with the same `not found` error the other unretrievable cases use.
   - No type in handoff/types.ts or `PacketVersions` changed.
   - The row is added in docs/grants/phase-4-contract-additions.md:39, next to the `getSection` row, with the given sentence as its third column. The middle column reads "not retrievable for a section of an older version of its item".

### Self-review: the re-created functions against their predecessors (difflib, no context lines)

```
--- predecessor/grant_host_turn (20261115005300)
+++ 005310/grant_host_turn
-create function public.grant_host_turn(p_host text, p_gap_ms integer) returns integer
+create function public.grant_host_turn(p_host text, p_gap_ms integer, p_max_ms integer default null) returns integer
+  v_gap interval := make_interval(secs => p_gap_ms / 1000.0);
-  if ... or coalesce(p_gap_ms, -1) not between 0 and 86400000 then
-    raise exception 'A host''s turn takes the host in lower case and a gap of 0 to 86400000 milliseconds.' using errcode = '22023';
+  if ... or coalesce(p_gap_ms, -1) not between 0 and 86400000
+     or p_max_ms not between 0 and 86400000 then
+    raise exception 'A host''s turn takes the host in lower case, a gap and a limit of 0 to 86400000 milliseconds.' using errcode = '22023';
-  on conflict (host) do update set last_at = greatest(v_now, t.last_at + make_interval(secs => p_gap_ms / 1000.0))
+  on conflict (host) do update set last_at = greatest(v_now, t.last_at + v_gap)
+    where p_max_ms is null or greatest(v_now, t.last_at + v_gap) <= v_now + make_interval(secs => p_max_ms / 1000.0)
+  if v_at is null then -- fix round 1: past p_max_ms nothing is booked; ...
+    select greatest(v_now, t.last_at + v_gap) into v_at from private.grant_host_turns t where t.host = p_host;
+  end if;
-revoke execute on function public.grant_host_turn(text, integer) from public, anon, authenticated;
-grant execute on function public.grant_host_turn(text, integer) to service_role;
+revoke execute on function public.grant_host_turn(text, integer, integer) from public, anon, authenticated;
+grant execute on function public.grant_host_turn(text, integer, integer) to service_role;
--- predecessor/grant_knowledge_playbook_save (20261115000520)
+++ 005310/grant_knowledge_playbook_save
+  perform private.grant_note_names_check(v_agency, p ->> 'summary_note'); -- FR-2 fix round 1 (FR-x): ...
```

The old two-argument `grant_host_turn` is dropped first, so a three-argument overload never sits beside it. Security definer, `search_path ''` and service-role-only execute are kept. Types are regenerated: `p_max_ms` is optional.

### RED and GREEN

| Item | Test | RED (on 37614a4c5) | GREEN |
|---|---|---|---|
| 1 | integration official-documents "a scheduled fetch reads robots.txt for each redirect, so a 302 to a disallowed path is never asked for" | `expected [ 1, 1, 'ok' ] to deeply equal [ 1, +0, 'blocked_robots' ]` | pass |
| 1 | unit knowledge-fetch "hop is asked before each request, after the address's own refusals ..." | `expected { status: 'ok', …(8) } to deeply equal { status: 'failed', …(1) }` | pass |
| 2 | unit "a turn past its limit (120 s, or turnUntil) is neither booked nor waited ..." | `Test timed out in 5000ms` (it slept the booked 150 s) | pass |
| 2 | pgTAP grants_p3_security_fixes 1 and 8-10 (three-argument privileges, a free turn booked, a wait past the limit returned, not booked) | file aborted: `function "public.grant_host_turn(text, integer, integer)" does not exist` | 25/25 ok |
| 3 | integration official-documents "an address the fetcher refuses asks nothing of the site, robots.txt included, and books no turn" | `expected [ 'port_not_allowed', 4 ] to deeply equal [ 'port_not_allowed', 3 ]` | pass |
| 3 | integration watch L-3 case, new assertion: no turn booked for a refused host | `expected [ Array(1) ] to deeply equal []` | pass |
| 4 | pgTAP grants_p3_security_fixes 18-19 (playbook note) | file aborted (above) | ok |
| 6 | integration handoff "FR-v: a section of an older version of its item ... is not retrievable" | `promise resolved "{ id: 232, …(10) }" instead of rejecting` | pass |
| 5 | comment only | none | none |

Two existing unit cases changed with the stand-in, which now takes `p_max_ms` and books only within it:
- "waits 10 s before a second request to the same host" failed RED, because the old code sends no limit;
- "each request asks the database for its host's turn" now expects `p_max_ms: 120_000` in its call.

### Runs

| Run | Command | Result |
|---|---|---|
| Changed pgTAP file | `npx supabase test db supabase/tests/grants_p3_security_fixes.test.sql` | 25/25 PASS |
| Unit (touched files) | `npx vitest run` knowledge-fetch, facts-prompt, admin-client-guard | 79 passed |
| Integration (new cases) | official-documents, watch, handoff `--maxWorkers=1 -t "fix round 1\|FR-v\|FR-2 L-3"` | 5 passed |
| Clean reset and seeds | `npx supabase db reset`, `npm run seed:packs`, `npm run demo:seed`, `npm run seed:grants` | done |
| Full `npm run test:db` | after the reset and seeds | Files=314, Tests=15923, **PASS** |
| Grants integration | `npx vitest run --config vitest.integration.config.ts tests/integration/grants --maxWorkers=1` | 17 files, **229 passed** |
| e2e | `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 npx playwright test tests/e2e/grants-sources.spec.ts tests/e2e/grants-knowledge.spec.ts --workers=1` | first run: 6 passed, 1 failed, 5 not run. The failure was grants-sources:172, a 90 s timeout waiting for the scan rule's Save action, which this round does not touch; no server error in the log. The same command rerun: **12 passed**. Both runs first stopped at the Next.js upgrade notice and were rerun; no upgrade was run |
| Full `npm test` | `npm test` | 12795 passed, 2 failed: only P5's demo-safety tests |
| Typecheck | `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0 |

### Files changed in fix round 1
- supabase/migrations/20261115005310_grants_security_fixes_2.sql (new)
- supabase/tests/grants_p3_security_fixes.test.sql (25 tests: the three-argument privileges, three limit cases, two playbook cases)
- src/lib/database.types.ts (regenerated: `p_max_ms`)
- src/lib/grants/knowledge/fetch.ts (`hop`, `turnUntil`, the limit in hostTurn, robotsOf refuses before its turn and strips `hop`)
- src/lib/grants/jobs/fetch-official-document.ts (`hop` for scheduled fetches, `turnUntil`; its own robots read and turn removed)
- src/lib/grants/jobs/watch-page.ts (`turnUntil`)
- src/lib/grants/handoff/packet.ts (getSection's version check)
- src/lib/grants/extract/facts-prompt.ts (comment)
- docs/grants/phase-4-contract-additions.md (one row)
- tests/unit/grants/knowledge-fetch.test.ts, tests/unit/admin-client-guard.test.ts (one line gone: the document job no longer calls hostTurn itself)
- tests/integration/grants/official-documents.test.ts, watch.test.ts, handoff.test.ts, tests/integration/mocks/official-docs.ts (`location` for a redirect)

### Concerns (fix round 1)
1. **The turn limit is the handler's deadline plus the route's room, not the bare deadline.** The handler's `deadline` is the end of the run's 35 s claim budget, not the route's 300 s.
   - Waiting only until that budget would turn every turn near the end of a run into a retry, and each retry counts an attempt. A busy host's jobs could then fail and notify for no reason.
   - So both jobs pass `deadline + CALL_ROOM_MS - FETCH_TIMEOUT_MS`, which is extract_document's no_time rule less one fetch: the request still ends inside the route. With no limit, `hostTurn` uses 120 s.
   - If the bare deadline is wanted, change one line in each job.
2. **`host_busy` retries count attempts.** A job that gives up its turn is retried with `retryAfterMs` equal to the wait, so the next run normally gets the turn. On a host that stays busy past every run, the job ends failed after JOB_MAX_ATTEMPTS and owners and admins are told, as with any transient code.
3. **The facts-prompt comment.** The brief asks that the second `"<"` read `"&lt;"`. The intended token is the six characters `<` (fix I-3 is about them; the first round's Edit turned them into a real `<`). The comment now names both and says each is written as `&lt;`: `"<" or "<" (each written as &lt;)`. Make it `"&lt;"` alone if you want the brief's wording exactly.
4. **Under the docs mock, a Crawl-delay is no longer waited.** `fetchOfficial` still skips its own turns there, and the Crawl-delay now goes through that turn. The first round's job-side Crawl-delay turn, which did apply under the mock, is gone. Production is unchanged: every hop waits its gap. No test serves a Crawl-delay to the document job.
5. **A redirect hop to a new host now does its robots read inside the 30 s fetch deadline.** That read and that hop's turn count against it. A sibling host with a long Crawl-delay can end the fetch as `timeout`, which is retried. At the plain 10 s gap there is room.

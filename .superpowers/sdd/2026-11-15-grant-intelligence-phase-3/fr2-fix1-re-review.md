# FR-2 fix round 1: re-review (79f6e418f..39e0fafca)

Read-only review of the fix diff. No test was run; checks were by reading the diff, the migrations and the callers.

### Finding Verdicts

1. **Redirect hops read robots (Minor 1): ADDRESSED.**
   - `fetchOfficial` asks `opts.hop` for every hop, after `refusal(...)` and the registrable-domain check and before `hostTurn` and `send` (src/lib/grants/knowledge/fetch.ts:131-134).
   - The 3-hop limit (:145) and the registrable-domain limit (:130) are unchanged.
   - The job's `hop` runs `robotsOf` and `robotsGap` for that hop's host and path (src/lib/grants/jobs/fetch-official-document.ts:101-107).
   - A refused hop returns `blocked_robots`; it is recorded through `unread` and is not retried.
   - `hop` is passed only when `requestedBy === null` (:114), so a person's "Check again" is unchanged.
   - A Crawl-delay is now waited inside `fetchOfficial` through `hostTurn(gap)`. This matches the old `turnTaken` behaviour.
   - The robots read does not pass `hop` (fetch.ts `robotsOf`: `hop: undefined`), so there is no recursion.
   - Test: official-documents.test.ts, 302 to a disallowed path, expects [1, 0, "blocked_robots"].
   - Unit test: knowledge-fetch.test.ts, hop order and gaps.
2. **Bounded turn waits (Minor 2): ADDRESSED.**
   - `hostTurn` computes `maxMs` from `until`, with a 120 s cap when there is no deadline, and passes it as `p_max_ms` (fetch.ts:190-196).
   - A wait above the limit throws `JobError("host_busy", true, waitMs)`, and `fetchOfficial` rethrows it (:170).
   - The same call is used by `robotsOf`, by the per-hop turn, and by watch-page.ts:84.
   - Both jobs pass `turnUntil = deadline + CALL_ROOM_MS - FETCH_TIMEOUT_MS` (fetch-official-document.ts:94, watch-page.ts:62).
   - Final failure: after `JOB_MAX_ATTEMPTS`, `worker.ts:66` finishes the job as `failed`, and `grant_job_finish` calls `grant_job_failed` (migration 20261114000500:130). Owners and admins are still told.
   - `retryAfterMs` is `waitMs`, which is above `maxMs` and so above 0, so the backoff is replaced as intended.
   - The migration does not book a turn past the limit. A pgTAP case checks that the next caller still waits one gap.
   - Unit test: knowledge-fetch.test.ts.
3. **Refuse before robots (Minor 3): ADDRESSED.**
   - `robotsOf` runs `refusal(new URL(url), opts)` first and returns the code with no `hostTurn` and no request (fetch.ts:228-230).
   - In the scheduled job, `fetchOfficial` reaches `hop` only after `refusal`, so a port or a refused host makes no robots read and books no turn.
   - Tests: official-documents.test.ts (port case: no request, no row in `private.grant_host_turns`), watch.test.ts (manual_only home host: no row), and the unit port case.
4. **Playbook note check (out-of-scope 1, FR-x): ADDRESSED.**
   - Migration 20261115005310:
     - `grant_knowledge_playbook_save` differs from its newest body (20261115000520:154-242) by exactly one added line, `perform private.grant_note_names_check(...)`, after the role and grant checks.
     - It keeps `security definer`, `set search_path = ''`, the revoke from `public, anon, service_role` and the grant to `authenticated`.
     - No later migration re-defines it.
   - `grant_host_turn` was dropped and re-created with the same host and gap validation, `security definer`, `search_path ''`, and revoke from `public, anon, authenticated`. It has an added `p_max_ms` and keeps the `to service_role` grant. The 2-argument body is 20261115005300.
   - Nothing was lost. pgTAP: 2 cases for the playbook note and 3 for the limit.
5. **Comment fix: ADDRESSED.** facts-prompt.ts:93. The wording was already accepted.
6. **Re-fetched guidance (FR-v): ADDRESSED.**
   - `getSection` selects `version_id` and refuses unless `s.version_id === k.current_version_id` (packet.ts:~417-424).
   - The error is the existing "not found" shape.
   - `ITEM_LICENCE` already carries `current_version_id` (packet.ts:190).
   - `handoff/types.ts` and `PacketVersions` are unchanged (0 diff lines).
   - The contract row is in docs/grants/phase-4-contract-additions.md, directly after the `getSection` row, with the final sentence.
   - Integration test: handoff.test.ts, old section rejected, new one returned, state restored in `finally`.

### New Breakage in the Fix Diff

None found at Critical or Important.

- `database.types.ts` has the optional `p_max_ms`. The existing 2-argument callers (watch.test.ts rpc) still work through the SQL default.
- The admin-client-guard allowlist entry for `handed to hostTurn` was removed with its call in fetch-official-document.ts. The `ShorthandPropertyAssignment` entry still matches `admin` in `opts`.
- `fetch-official-document.ts` and `watch-page.ts` import `CALL_ROOM_MS` from extract-document.ts. That file does not import either job, so there is no cycle.
- Client-facing words: none added (the contract and comments mention no AI vendor, promise or odds).

### Out-of-Scope Observations

- Minor: `host_busy` uses a job attempt. A host that stays busy for six tries ends as `failed` and tells owners and admins. This is the intended path, but it is not covered by an integration test (unit only).
- Minor: the new `hop` check has one integration test (the redirect to a disallowed path in the same host). A redirect to a second host in the same registrable domain is covered only by the unit test with a fake `hop`.

### Verdict

APPROVED. All 6 items ADDRESSED. Open: Critical 0, Important 0, Minor 0 (2 out-of-scope notes).

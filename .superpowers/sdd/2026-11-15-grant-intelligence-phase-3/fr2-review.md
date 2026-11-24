# FR-2 review: security review Low items L-1 to L-6 (96193b9dd..37614a4c5)

Read: task-fr2-brief.md, security-review.md "## Low", task-fr2-report.md, review-96193b9dd..37614a4c5.diff, spec §5.5 and §5.7. No test was run.

Migration check: each of the six re-created functions was extracted from its newest predecessor (grant_profile_item_remove 002810, grant_ai_rule_supersede 001810, grant_knowledge_item_add 000520, grant_brief_reuse 005210, grant_brief_fail 005200, grant_brief_save 005210; every migration grepped) and from 005300, then diffed from `create or replace` to `grant execute`. The only differences are the added name-check lines and the build_inputs lines. Security definer, `set search_path = ''`, revokes and grants are identical. private.grant_job_failed (005210:586) is not re-created and still fails a dead build_brief job through public.grant_brief_fail (005210:616). The only bodies that named `build_inputs` were reuse, fail and save (005200, 005210), and all three are re-created. No other code or SQL reads the dropped column (repo grep).

### Finding Verdicts

- **L-1: ADDRESSED.**
  - `public.grant_host_turn` (20261115005300_grants_security_fixes.sql:30-47) books the turn in one `insert ... on conflict (host) do update ... returning` (:41). The conflict path takes the row lock, so a second caller waits for the first and reads the first caller's turn. That is equivalent to a row taken `for update`.
  - It is executable by service_role only (:46-47). `private.grant_host_turns` has RLS on and no grants (:19-24).
  - `fetchOfficial` takes each hop's turn through it (src/lib/grants/knowledge/fetch.ts:126, `hostTurn` at :177). The watch job uses it for the robots read (fetch.ts:209) and for the page (src/lib/grants/jobs/watch-page.ts:80).
  - The in-process maps (`nextTurn`, `lastRequest`, `turn`) are gone, so no local gap adds a wait. The per-process shortcut comment is removed.
  - A database error throws `TurnFailed` and is rethrown rather than read as `network` (fetch.ts:161).
  - The allowlist is updated (tests/unit/admin-client-guard.test.ts:665, 795, 802-804, plus the two ShorthandPropertyAssignment lines).
  - Tests: pgTAP grants_p3_security_fixes 1-7. The watch integration case "two runs at once ask a gap apart" covers parallel requests to one mock host.
- **L-2: ADDRESSED, with a residual gap on redirects (Minor 1 below).**
  - `robotsOf`, `robotsGap`, `robotsAnswered` and `REFUSED` moved out of watch-page.ts into fetch.ts (:191-239). The watch job imports them (watch-page.ts:14), so the code is moved, not copied.
  - A scheduled fetch (no `requested_by`) reads robots first (src/lib/grants/jobs/fetch-official-document.ts:94-104). A refused path or a Crawl-delay over 120 s records `blocked_robots` on the item with no request (:100), as ruled. A Crawl-delay over 10 s is waited (:102-103).
  - The monitor identity is sent when it is set (:84-86, :91).
  - A person's Check again skips robots and sends the generic agent. Both cases are pinned in official-documents.test.ts.
- **L-3: ADDRESSED.** `manualOnlyHosts` (fetch.ts:242) adds a manual_only source's home-page host and its `www.` twin. Both callers use it (fetch-official-document.ts:90, with `home_url` now selected at :77; watch-page.ts:67). Unit and integration cases cover both callers.
- **L-4: ADDRESSED.**
  - `private.grant_note_names_check` (migration:54-64) uses GR055's own rule, with the same call shape as grant_program_words_check (20261115004310:58-59), and raises GR059.
  - All three writers call it after their reach checks: remove at :86, supersede at :131, add at :182. Each is re-created whole, as checked above.
  - GR059 is in CODE_MESSAGES (src/lib/actions/common.ts:473), and each action's error path ends in `dbFailure`.
  - Each writer has a pgTAP case: approval_integrity, ai_rules, and security_fixes 8.
- **L-5: ADDRESSED.**
  - `factsInput` escapes each page (src/lib/grants/extract/facts-prompt.ts:96). `escapeSource` rewrites both `<` and a literal `<` to `&lt;`.
  - step.ts writes the wrapper's own `<` as `<` (src/lib/ai/step.ts:234), so a forged tag now reads `&lt;/document>` and no longer matches the wrapper's tag.
  - `checkQuotes` reads `&lt;` back through `unescapeQuote` (quote-check.ts:144, quote-rule.ts:10).
  - The unit case proves only one `</document>` is left, the wrapper's own.
- **L-6: ADDRESSED.**
  - `public.grant_brief_build_inputs` (migration:211-224) has RLS on and no policy. All privileges are revoked from public, anon and authenticated, and service_role is granted select, insert, update and delete. The house tests list it beside grant_jobs.
  - Readers and writers moved:
    - reuse writes it (:246-247);
    - fail deletes it (:274), and so a dead job deletes it too, through grant_job_failed;
    - save deletes it (:436);
    - the column is dropped (:505);
    - build-brief.ts reads it through the one-to-one embed (:67, :83).
  - Disposal scrubs the copy (:511-526), as ruled.
  - A building brief leaves `building` only through save, fail or the reuse delete (cascade), per a grep of every status writer. So the copy never outlives the build.
  - pgTAP covers: staff and owner get 42501; the copy is gone after fail and after a dead job (security_fixes), and after save (final_fixes).

### New Breakage in the Fix Diff

1. **Minor: a scheduled fetch's redirect hops skip robots.**
   - Where: fetch-official-document.ts:94-112, fetch.ts:126.
   - Scenario: robots is read for the item's first URL only, and `fetchOfficial` then follows up to 3 redirects inside the registrable domain. If `https://www.nsf.gov/a.pdf` answers 302 to `/private/a.pdf`, a path that robots.txt disallows, the disallowed path is requested. A redirect to a sibling host (`nsf.gov`) is requested without reading that host's robots.txt. Those hops also keep the 10 s gap, not the Crawl-delay. The watch job is not affected, because it uses `noFollow`.
   - Fix: for scheduled fetches, use `noFollow` and loop in the job, running robotsOf and robotsGap on each Location before asking for it. Or give `fetchOfficial` a per-hop check callback.
2. **Minor: turn waits add up across workers with no limit.**
   - Where: fetch.ts:177-180, watch-page.ts:80, fetch-official-document.ts:103.
   - Scenario: `hostTurn` waits whatever the database books. Across instances, the waits on one host add up to k × gap. On a host with an allowed Crawl-delay of 100 s, take three doc jobs in three instances. The robots reads and documents queue at t0, t0+100, t0+110, t0+210, t0+220 and t0+320. The third job waits about 320 s, longer than the route's 300 s maxDuration, so the run is killed mid-wait and the job is reclaimed only after its 6-minute lock. Ruling T50-d's 120 s cap assumed one in-process wait, and that no longer bounds the wait. At the plain 10 s gap the effect is harmless.
   - Fix: pass the handler's `deadline` (or a fixed cap such as 120 s) to `hostTurn`. When the booked wait would pass it, end with a transient JobError, so the job runs again later instead of sleeping.
3. **Minor: robots is read before the item URL's own refusal checks.**
   - Where: fetch-official-document.ts:96-97, robotsOf at fetch.ts:206-210.
   - Scenario: the knowledge URL rule allows a port (20261115000520:19). An item such as `https://www.nsf.gov:8443/x.pdf` gets one real robots.txt request on port 443 before `fetchOfficial` refuses the item (`port_not_allowed`). Any refused host (blocked_terms, host_not_allowed) also books a database turn and waits up to 10 s for a request that is never made. The implementer disclosed the port case (concern 7).
   - Fix: refuse the item URL first: skip robots when `url.port !== ""`, or export and call fetchOfficial's `refusal` check before `robotsOf`.

No Critical or Important breakage. Client-facing words are clean: GR059 and the `blocked_robots` line in words.ts:121 contain no AI vendor names, no promises, no odds, and none of the banned words.

### Out-of-Scope Observations

- `public.grant_knowledge_playbook_save` (20261115000520_grants_knowledge_fix2.sql:154, :190) writes an agency playbook's `summary_note`, which agency staff read like other knowledge items. It has no GR059 check. It is a sibling of L-4's `grant_knowledge_item_add` and was not in the finding. The newest `grant_profile_review_save` (20261115002820:100-103) refuses any `removed` list, so it writes no removal notes and is not a gap.
- facts-prompt.ts:93: the comment reads `"<" or "<"`; the second should be `"<"`. This affects the comment only.
- `grant_host_turn`'s host pattern (migration:37) is stricter than the knowledge URL rule. A label that starts with `-`, or a host longer than 253 characters, raises 22023, which becomes `TurnFailed` and a retried job instead of a refusal code. This is an edge case only.
- A robots.txt that does not answer is kept per process for 24 hours or its Retry-After. Retries of that doc job in the same process therefore never ask again and end failed, with owners and admins told (report concern 7). This follows RFC 9309, but the retries are wasted.
- The `drive()` change in watch.test.ts:72 holds. The fake clock still moves through every `setTimeout` wait (host turns, deadlines), so the lower bounds still prove each gap and a missing wait would still fail them. Only database round trips stop counting as fake time. Because the database books in real time and the test reads fake time, a slow machine can only make a gap read shorter, which would fail the test. It cannot hide a missing wait.

### Verdict

**Approved.** L-1 to L-6 are ADDRESSED. All six re-created functions keep their whole newest bodies, security settings, search paths, revokes and grants. Open: 0 Critical, 0 Important, 3 Minor (redirect hops skip robots, cross-worker waits unbounded, robots read before the URL's own refusal), plus the observations above.

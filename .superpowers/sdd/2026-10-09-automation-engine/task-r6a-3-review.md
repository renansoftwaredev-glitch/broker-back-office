# Task R6a-3 review: audit light mode and the finding contract v2 (EN414; EN428 C2, C22, C28)

**Reviewed:** `feat/lane2-r6a-3` at 923c994b (on feat 5f5ca3b9), lane 2, migration `20261026035730_business_audit_light.sql`.
**Reviewer:** independent review, 2026-10-26. No commits, no branch switch, no db reset.

## What I checked and ran

- Diffed every re-created function against its newest earlier body (grep of `supabase/migrations/` today):
  `business_audit_start` (20261024153716) into `private.business_audit_start_impl`, `business_audit_check_save` (20261024203747),
  `business_audit_findings_replace` (20261024192246), `business_audit_findings_for_company` (20261024225552), `private.business_audit_open`
  (20261024010200), `private.business_audit_settle` (20261024010300). Each diff holds only the intended change; grants restated. No
  later migration touches them. In the lane 2 db, `pg_proc` has exactly one signature per name (no overloads); the two private
  implementations are not definers, every entry point is.
- v1 equivalence: the new v1 is v2's rows with the audit `status = 'done'`; v2's `reviewed` CTE is the old v1 subquery verbatim
  (`status = 'done' order by reviewed_at desc, id desc limit 1`), same filters (`kind = 'lack'`, `status = 'open'`), same `stale`, same
  order. A light audit is never `done` (table check). Equivalent.
- Access: `business_audit_start` and `business_audit_findings_for_company` call `require_client_access` first, then the private
  implementation; the private functions are revoked from everyone; the three new entry points are revoked from `public, anon,
  authenticated` and granted to `service_role` only. Every people's add-on (`test_log`, `observe`, `finding_dismiss`, `test_follow_up`,
  `findings_replace`) goes through `private.business_audit_open`, which now refuses a light audit. No path lets a people's call skip
  `require_client_access`.
- Ran (lane 2, 563xx, single files): `business_audit_light.test.sql` 36/36; existing `business_audit_contract` 31/31,
  `business_audit_functions` 62/62, `business_audit_usage` 18/18, `business_audit_worker` 31/31, `business_audits` 27/27,
  `business_audit_person_gaps` 4/4, `audit_team` 81/81, `proposal_functions` 44/44; vitest `light`, `load`, `costs`,
  `admin-client-guard`, `demo-data` 151/151; integration `audit-worker.test.ts` 14/14.
- Mutants on `business_audit_light.test.sql` (each function re-created inside the test's transaction, rolled back):

  | Mutant | Result |
  |---|---|
  | v2: a newer reviewed audit no longer hides the light one | killed (test 20) |
  | v1 wrapper: `where f.status = 'done'` removed | killed (tests 17, 22) |
  | BA003 counts light audits too (`a.mode = 'full'` removed) | killed (test 27) |
  | BA008 at 1,001 instead of 1,000 | killed (test 26) |
  | check_save makes the test-text task for a light audit | killed (test 11) |
  | reply start: owner check `or` changed to `and` | killed (test 28) |
  | light start makes person tasks (early return removed) | killed (tests 3, 11) |
  | `business_audit_open`: light refusal removed | **survived** (Minor 1) |

- Existing tests unedited: `for-proposal.ts`, `report.ts` and their tests are untouched; the only edited existing test is the exclusion
  list in `business_audit_functions.test.sql` (concern 6). The other edited test files only add tests (the integration file also swaps
  one import line and adds two module mocks the earlier tests do not use).
- Shown on the db: a person's full audit started after two light audits waits behind them (Important 1).

## Findings

### Important 1: a person's full audit now waits behind the engine's light audits in the worker queue

- **Where:** `supabase/migrations/20261024013922_business_audit_claim_skip_locked.sql:68-69` (`picked ... order by min(d.id)`, oldest first),
  with `src/lib/business-audit/server.ts:46-47` (`SITE_AUDITS = 2`, `SLOW_AUDITS = 1` a run; the cron runs every minute) and the kick at
  `server.ts:376-379` ("so its first results show within the minute").
- **Failure:** R6a-5's `findDay` starts the day's light audits together (about 45 a working day at the 1,000 cap; a preview starts up to
  50). The claim takes the oldest audits first, so a person who starts a full audit then gets nothing from the kick: it claims two light
  audits instead. The person's site checks wait about 23 minutes (45 ÷ 2 a minute) and its speed test about 45 minutes (1 a minute).
  Before this task they ran within the minute. Shown on lane 2's db: two light starts, then a person's `business_audit_start`, then
  `business_audit_claim(site checks, 2)` returned `light:https://lumen.example/, light:https://other.example/`, and the slow claim
  returned `light:https://lumen.example/`. This breaks the rule that the full audit behaves exactly as before. No test covers it, and
  R6a-5's brief does not mention it.
- **Fix:** put full audits first in `business_audit_claim`, re-created from 20261024013922 with only this change and its grants restated:
  join `public.business_audits a` in `picked` and order by `bool_or(a.mode = 'full') desc, min(d.id)` (or `min(case a.mode when 'full'
  then 0 else 1 end), min(d.id)`). Add a pgTAP test: a light audit queued before a full one, then `business_audit_claim(site checks, 1)`
  claims the full one. If this waits for R6a-5, record it as a named carry on R6a-5's brief.

### Minor 1: the light refusal in `business_audit_open` has a test that cannot fail

- **Where:** `supabase/tests/business_audit_light.test.sql:118-119`; the logic is at migration `:144-146`.
- **Failure:** the test dismisses a finding on an `auto_done` light audit, which the old status check already refuses, so the mutant
  without the mode check passes 36/36. A later task that re-creates `business_audit_open` from the older body (the risk EN428 C24 guards
  against) would drop the refusal, and nothing would fail. A member could then log a test call or an observation on a *running* light
  audit and give it `person` findings, which EN414 point 5 says a light audit never has.
- **Fix:** while a light audit is still `running` (for example a second light start on `co_fresh`), call `business_audit_observe` or
  `business_audit_test_log` as a member and expect 22023 with "A light check takes no additions; run a full check."

### Minor 2: v2 returns duplicate keys, and a gap a person dismissed can come back from a newer light audit (concern 2)

- **Where:** migration `:429-444` (`reviewed union all light`), and the check_save dismissal guard at `:106`, which reads the same audit only.
- **Failure:** the reviewed audit R has `no_online_booking` dismissed ("Not true"), and a newer light audit L (the stale re-check in
  R6a-5) finds it again. v2 returns L's open row, and the person's dismissal does not carry over. When R's row is still open, both rows
  come back under one key. The consumer (R6a-5, R6a-7) has no stated rule for this, so a draft could quote a gap twice, or quote one a
  person rejected. This matches EN414's "also returns", and it is rare (the finder cleans out companies already in the CRM).
- **Fix:** write the rule into the `ContractFindingV2` doc comment and R6a-7's brief: one row per key, the newest `measured_at` wins, and
  a key dismissed on the reviewed audit is dropped. Or apply the dismissal in v2 itself: `and not exists` a dismissed row with the same
  key on the reviewed audit when `a.mode = 'light'`.

### Minor 3: a light audit that could not read the site ends `auto_done` with no gaps, which looks like a clean site in v2

- **Where:** migration `:50` (settle: `auto_done` whatever the checks' outcomes) and `:433-436` (the newest `auto_done` wins).
- **Failure:** the site is down during the light audit (every check `failed`, `READER_HTTP_503`). The audit ends `auto_done` with zero
  findings, and v2 cannot tell it from a site with no gaps. It is also the newest light audit, so an older light audit's valid findings
  disappear from v2 (R6a-5's stale re-check path).
- **Fix:** settle a light audit to `failed` when none of its checks is `done` (the table check already allows `failed`), so v2 skips it.
  Or carry to R6a-5: read the audit's check statuses before treating an empty v2 as "no gaps".

### Minor 4: a light audit deleted through the people's API counts against the 200 full audits and shows in the cost panel (concern 7)

- **Where:** `supabase/migrations/20261024011745_business_audit_cap_counts_deleted.sql:134-137` (log row `{started_at}` only), counted at
  migration `:268-271` and by `src/lib/business-audit/costs.ts:60`.
- **Failure:** an owner calls `deleteBusinessAudit` with a light audit's id (it is readable through row-level security). The audit-log
  row then counts toward BA003 and the panel's "deleted" figure, although light audits have their own cap. It is reachable only through
  the API, and its effect is small.
- **Fix:** the smallest fix is to refuse it in `business_audit_delete` (`and a.mode = 'full'`, else 22023): people never see a light
  audit, and the engine's clean-up deletes through the company or lead, not this function. Otherwise, store `mode` in the log row and
  count `before ->> 'mode' is distinct from 'light'`.

### Minor 5: a hidden running light audit blocks a person's start with words that do not match the screen

- **Where:** unique index `business_audits_one_running` (`20261024010100_business_audit_tables.sql:43`), the BA004 raise at migration
  `:306`, and `src/lib/actions/business-audits.ts:153-158` (`openAudit` reads status only).
- **Failure:** while a light audit of a company is running, which Important 1's queue can stretch to an hour, a person's start or a
  future "Run full check" answers "An audit of this business is still running.", but the audit list shows nothing running. Separately,
  `openAudit` passes a running light audit, so `beginEvidenceUpload` signs an upload address into its folder. The database then refuses
  the record, and the orphan pass removes the file a day later.
- **Fix:** accept it once Important 1 is fixed (the light audit then finishes within minutes), or word BA004 for the light case
  ("A quick check of this business is still running; try again in a few minutes."). Add `mode` to `openAudit`'s read and refuse `light`.

### Minor 6: the deal section's `mode = full` filter has no test (concern 5)

- **Where:** `src/components/business-audit/audit-section.tsx:20`.
- **Failure:** if the filter is removed, a deal whose company had a newer light audit shows that light audit in its Audit section, with a
  link to an audit page that answers 404, and no test fails.
- **Fix:** add one small test in the style of `load.test.ts`: mock `createServerSupabase`, `getClient` and `getEntitlements`, render
  `AuditSection`, and assert the `business_audits.select` filters contain `["eq", "mode", "full"]`.

## The implementer's concerns

1. **No `p_version`; v1 is a thin wrapper; no people's v2 reader.** Accepted. One function cannot return two column sets: a
   `p_version` would change v1's return type, which `business_audit_contract.test.sql` and the generated types pin. The brief and EN428
   C2 name the separate entry points. I verified the wrapper is equivalent to the old v1. A people's v2 reader is not in this brief; it
   belongs to R6a-7 if the Leads drawer reads with a member's session.
2. **v2 returns the union, so one key can appear twice.** It matches EN414's "also returns", and `audit_id`, `mode` and `measured_at` tell
   the rows apart. But the dedupe rule and the case where a person dismissed the gap must be written down for the consumer (Minor 2).
3. **A third service-role entry `business_audit_reply_start` and `tasks_optional`.** Accepted. The brief's interface asks for
   `startFullAuditForReply`, which runs as the service role, and the plan's table assigns C28 to R6a-3. The owner check
   (`private.client_ids_of`, as `business_audit_review` does it) comes before any work and is mutant-tested. Note for R6d-2: the reply
   audit and its tasks carry no `opportunity_id`. The deal section still finds the audit through `company_id`, but the tasks are not on
   the deal. R6d-2 may want the deal passed in.
4. **Light audits hidden from the audit screens and the cost count.** Accepted and needed: EN414 says a light audit has no report, review
   or freeze, and up to 1,000 a month would otherwise push people's audits out of the list's newest 100. `listAudits`, `getAudit` (and
   with it the audit page, the print route and `freezeAuditReport`) and `costs.ts` all filter on `mode = 'full'`. BA008's own count is
   not shown anywhere yet; R6's budgets screen covers that.
5. **The print-route 404 test never failed first; the `audit-section.tsx` filter has no test.** The first part is accepted: the route
   already answered 404 unless the audit is `done` with a report, and the table check makes that impossible for a light audit, so the
   test pins behaviour and could not fail first. The missing filter test is Minor 6.
6. **An existing pgTAP exclusion list was edited.** Accepted. It lists the service role's functions so that the "people functions are
   member-only definers" check skips them, as Task 15 did for its own. It is not a v1 caller's test, and the new file pins the three
   functions' grants.
7. **A light audit deleted through the API counts against the 200.** Real, but small and reachable only through the API. Minor 4 gives
   the one-line fix. The reverse case (the engine's clean-up freeing light-cap room) does not arise within a month, because R6a-5 expires
   uncontacted leads after 90 days.

## Spec compliance

The brief and EN414 points 1 to 7 are met: `mode` with `full` as the default; exactly the 7 light checks (pgTAP, integration, and a TS
parity test with the SQL); no person tasks, at the start or from the worker; `auto_done`; `origin` set by every writer; v1 unchanged and v2
for the worker; `AUDIT_LIGHT_MONTHLY_CAP = 1000` with BA008 and its exact words; BA001, BA002 and BA004 apply; a light audit cannot be
reviewed, frozen or printed (a table check plus the existing status checks). The private implementations, thin people's wrappers and
service-role entry points follow EN428 C2. `unique (client_id, id)` was not added again. Point 8 (clean-up) is R6a-5's `expire`, per the
plan. The deviations (no `p_version`, the print route not modified, the reply start) are justified and sanctioned by the plan. Nothing is
missing or extra against the brief.

Spec: ✅
Quality: changes needed (Important 1; Minors 1 to 6 are optional, though Minor 1 is a cheap test fix)

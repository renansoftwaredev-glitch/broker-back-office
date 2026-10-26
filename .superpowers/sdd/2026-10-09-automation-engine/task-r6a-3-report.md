# Task R6a-3: audit light mode and the finding contract v2 (Ruling EN414; EN428 C2, C22, C28): report

**Status:** DONE. Merged to origin feat at 8a446a0e after fix round 1 (EN440); see "Fix round 1" below and `merge-r6a-3-report.md`.
(The first gate, below, had one known night failure, C184, which is not this task's code; the merge gate was fully green.)

**Where:** lane 2, `Worktrees\lane2`, branch `feat/lane2-r6a-3` from origin `feat/automation-engine` 5f5ca3b9. Supabase 563xx, app 3200.

## Commits

- `923c994b` feat(audit): R6a-3 light audits and the finding contract v2 (EN414; EN428 C2, C22, C28)

## What it does

**Database** (migration `20261026035730_business_audit_light`, made with `npx supabase migration new business_audit_light </dev/null`):

- `business_audits.mode` (`full` default, `light`) and `business_audits.tasks_optional` (EN428 C28). Status gains `auto_done`. A new table
  check `business_audits_mode_status_check`: a light audit is only `running`, `auto_done` or `failed`, with no report and no `reviewed_at`;
  only a light audit can be `auto_done`. So a light audit can never be reviewed, frozen or printed, whatever writes it.
- `business_audit_findings.origin` (`automatic` default, `person`). Each writer sets it: `business_audit_check_save` automatic,
  `business_audit_findings_replace` and Not on Google person. The rows kept from before are classified once by where they came from
  (response, reviews, ads, profile, competitors; social except `no_social_links`; booking's `after_hours_not_answered` are person).
- `private.business_audit_start_impl(...)` is the one start implementation (not a definer; only definers call it). Entry points:
  - `public.business_audit_start` (people; signature unchanged): `require_client_access`, then the impl as `full` with `auth.uid()`;
  - `public.business_audit_light_start(p_client_id, p_company_id, p_url, p_pack_key)` (service role only): exactly the 7 checks
    (`speed, search, booking, tools, offers, basics, industry`), no tasks, no evidence or finding of a person, no deal note. A demo
    agency's ends `auto_done` at once with its checks skipped `DEMO`;
  - `public.business_audit_reply_start(p_client_id, p_company_id, p_owner_user_id)` (service role only; for `startFullAuditForReply`):
    the owner must reach the client (`private.client_ids_of`, as `business_audit_review`), else 42501; the URL, pack and city come from
    the company's newest audit, else `https://<domain>`; a full audit whose tasks are the owner's, titled `Audit (optional): ...`.
- Caps: light audits count only against `AUDIT_LIGHT_MONTHLY_CAP` 1,000 a calendar month (UTC) per agency (`BA008`, "This month's light
  check limit is reached."); the 200 full audits (BA003) now count `mode = 'full'` only. BA001, BA002 and BA004 apply to both.
- `private.business_audit_settle`: a light audit settles to `auto_done`, a full one to `review` as before.
- `business_audit_check_save`: findings `origin = 'automatic'`; the test-text task only for a full audit, `(optional)` when
  `tasks_optional`.
- `private.business_audit_open` refuses a light audit (22023, "A light check takes no additions; run a full check."), so people's test
  logs, observations, follow-ups, dismissals and person findings never land on one.
- Contract: `private.business_audit_findings_v2(p_client_id, p_company_id)` (not a definer) returns the open gaps of the newest reviewed
  audit (exactly version 1's rows) plus those of the newest `auto_done` light audit when no reviewed audit started after it
  (`(started_at, id)`), with `v = 2`, `mode`, `origin` and the audit's `status`. `public.business_audit_findings_for_company` (v1,
  signature and return unchanged) is now a thin wrapper: `require_client_access`, then v2's rows with `status = 'done'`.
  `public.business_audit_findings_v2_for_worker` (service role only) returns all of v2.

**Code:**

- `src/lib/business-audit/server.ts`: `startLightAudit(db, {companyId, url, packKey})`, `findingsV2(db, companyId)`,
  `startFullAuditForReply(db, companyId, ownerUserId)`, and the types `ContractFinding` (v1's row, from the generated types) and
  `ContractFindingV2 = ContractFinding & {mode; origin; status}`. A refusal throws `DbError` with its code (BA001, BA002, BA004, BA008,
  42501). No change to `runAuditWorker`: a light audit has only its 7 check rows, so the claim never sees social or answers for it.
- `checks.ts` `LIGHT_CHECKS`; `thresholds.ts` `AUDIT_LIGHT_MONTHLY_CAP = 1000`; `common.ts` `BA008`.
- The audit screens read full audits only: `listAudits` and `getAudit` (`load.ts`), the deal's Audit section (`audit-section.tsx`) and
  the cost panel's count (`costs.ts`). A light audit has no audit page and no printed report (404), and up to 1,000 a month never push
  the people's audits out of the list's newest 100.
- The demo audit's findings carry their origin (`scripts/demo-data.ts`, `scripts/seed-demo.ts`).
- `tests/unit/admin-client-guard.test.ts`: the three service-role entry points are called only in `server.ts`, through `db.rpc`.

## Newest-body pins (EN428 C24), checked at dispatch by grepping `supabase/migrations/`

| Re-created | From |
|---|---|
| `public.business_audit_start` (body moved into `private.business_audit_start_impl`) | `20261024153716_business_audit_usage.sql` |
| `public.business_audit_check_save` | `20261024203747_business_audit_check_save_person_gaps.sql` |
| `public.business_audit_findings_replace` | `20261024192246_business_audit_person_finding_checks.sql` |
| `public.business_audit_findings_for_company` | `20261024225552_business_audit_contract.sql` |
| `private.business_audit_open` | `20261024010200_business_audit_functions.sql` (only body) |
| `private.business_audit_settle` | `20261024010300_business_audit_worker.sql` (only body) |

Not re-created: `business_audit_claim` (newest `20261024013922`; no change needed), `business_audit_review` (`20261024161945`; already
refuses anything not in `review`, which a light audit never reaches), `business_audit_delete` (`20261024011745`). `unique (client_id, id)`
on `business_audit_findings` (R6a-1) was not added again. The migration sorts after feat's newest (`20261025230225_outbound_imports`).

## Tests and failing-first evidence

| Test | First run | Now |
|---|---|---|
| `supabase/tests/business_audit_light.test.sql` (new, 36) | 0 of 36 ran: `business_audit_light_start` did not exist | 36/36 |
| `tests/unit/business-audit/light.test.ts` (new, 2), `load.test.ts` (+1), `costs.test.ts` (+1) | 4 failed (no `LIGHT_CHECKS`, cap, BA008; no `mode = full` filter) | pass |
| `tests/integration/audit-worker.test.ts` (+2) | 2 failed: `startLightAudit is not a function` | 14/14 |
| `tests/unit/scripts/demo-data.test.ts` (+1) | failed: no finding had an origin | pass |
| `tests/unit/admin-client-guard.test.ts` (+1) | written after `server.ts`; shown to catch a stray call with a probe file (`admin.rpc("business_audit_light_start"` in `src/lib/zz-guard-probe.ts`: failed, probe deleted) | pass |

The pgTAP file covers: exactly 7 queued checks; requested by no person; no tasks at the start and none after the worker (even with
texting); the demo agency's light audit; BA004, BA002, BA001; members refused (42501); the 7 claimed and saved end `auto_done`; findings
automatic; `business_audit_review` refuses it (22023); the table check refuses done/report on a light audit and `auto_done` on a full one
(23514); people cannot dismiss on it; v1 returns nothing for a company with only a light audit; v2 for the worker refused to members and
returns the light rows (`light:automatic:auto_done:2`); a newer reviewed audit hides the light one; a newer light audit is returned beside
the reviewed one; v1 still returns only the reviewed rows; Not on Google and person-check findings are `person`; the 1,001st light audit
raises BA008 with its words; a full start still works with 1,000 light audits that month; the reply start (owner must reach the client,
members refused, full, URL and pack from the newest audit, 14 checks, four optional tasks for the owner, the optional test-text task);
grants (entry points service role only, private implementations nobody) and definers with `search_path=''`.

The integration tests cover: a light audit against the site mock ends `auto_done` with exactly the 7 checks done and none of `answers`,
`response`, `reviews`, `ads`, `social`, `profile`, `competitors`, no task, its findings in `findingsV2` as light, automatic,
`auto_done`, v2; the printed report's page answers 404 for it (`digest NEXT_HTTP_ERROR_FALLBACK;404`, read with an owner's session); and
`startFullAuditForReply`'s audit and optional tasks for the owner.

v1 callers unchanged: `for-proposal.ts` and the report are untouched, and their tests pass unedited (`tests/unit/business-audit/*`,
`tests/unit/proposals/*`, `tests/unit/actions/business-audits.test.ts`: 43 files, 718 tests, before the gate).

## Gate (lane 2, 563xx, app 3200, on 923c994b)

Lock `Worktrees\e2e.lock` ("lane 2 Task R6a-3 (audit light mode and contract v2) gate"): waited while lane 1 held it (R6a-4 gate, from
23:45:41), taken atomically at 00:25:45 when free, released at 00:56:22. Step logs are in the session scratchpad `gate\`; the integration
log is `LEDGER\task-r6a-3-int.log`.

| Step | Result |
|---|---|
| db reset, a 15 s wait, seed:packs | pass (34 s; seed 1 s) |
| demo:seed | pass (13 s): "Audit: Lumen Aesthetics (Demo): a reviewed audit (6 gaps on the page, 2 test calls, 2 tools seen) and a proposal draft that uses it" |
| test:db | **PASS: 169 files, 8,335 tests** (166 s) |
| unit | **308 files, 6,494 passed** (21 s) |
| int (verbose) | **91 files, 942 passed, 1 failed** (1,337 s). The failure is `reply-suggest.test.ts:223`, the known carry **C184** (reply-suggest after midnight: the test moves the send time 2 hours on, into quiet hours). The run was 00:29 to 00:52 Eastern; the file alone at 00:56 fails the same way (6/7), as C184 records. This diff touches no conversations or scheduled-message code. Both new audit-worker tests passed |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the known `.superpowers/…/mock-src` ones) |
| build | pass |
| gen:types | no diff after the commit (ignoring line endings) |
| e2e `business-audits.spec.ts`, `proposals.spec.ts` | **29 passed** (2.6 min) |
| npm audit --omit=dev | **0 vulnerabilities** |
| demo:reset | pass (the demo audit reseeded) |

One `MaxListenersExceededWarning` (TLS `secureConnect` listeners) shows once in the integration log. It is a warning, not a failure, and
this report does not trace it.

## Decisions and deviations

1. **No `p_version` argument.** EN414 point 4 names `business_audit_findings_for_company(client, company, p_version int default 1)`, but
   a function returns one column set, `business_audit_contract.test.sql` pins v1's `(bigint, bigint)` signature, and EN428 C2 (the plan)
   names the separate entry points. So v1 keeps its exact signature and columns, and v2 is `business_audit_findings_v2_for_worker`.
   No people's v2 reader was made (no screen reads it yet; R6a-7 can add a thin wrapper on `private.business_audit_findings_v2`).
2. **v2 is the union** ("also returns"): the reviewed audit's rows plus a newer light audit's, so a person finding from an older reviewed
   audit stays available for the person tiers. The same key can appear twice (from each audit); `audit_id`, `mode` and `measured_at` tell
   them apart. "Newer" compares `started_at` (when the site was measured), then the id.
3. **A third service-role entry point**, `business_audit_reply_start`, because `startFullAuditForReply` runs as the service role and the
   brief names only the light start. EN428 C28's "marked optional" is the task title `Audit (optional): ...` (the tasks table has no
   flag), kept on the audit as `tasks_optional` so the worker's test-text task is marked too. R6d-2 may want another marking.
4. **The print route is unchanged.** It already answers 404 unless the audit is `done` with a report, which the table check makes
   impossible for a light audit; `getAudit` now also reads full audits only. The integration test pins the 404; it passes on the old
   route too, so it shows no failing first.
5. **`audit-section.tsx` filter has no test of its own** (a server component with no unit test today); it is the same `mode = full`
   filter as `listAudits`, which has one.
6. **`supabase/tests/business_audit_functions.test.sql` edited** (not a v1 caller's test): its "people functions are definers for members
   only" check lists the service role's functions by name; the three new ones were added to that list, as Task 15 did for its own.
7. ponytail: a deleted audit's log row keeps only when it started, so a deleted light audit (only reachable through the API; the screens
   never show one) would still count against the 200 full audits. Add the mode to the log row if that ever matters.
8. The origin backfill ran on the local database's 15 findings before the gate's reset; no test exercises it on old rows (the tests make
   their rows after the migration).
9. `src/lib/business-audit/reader.ts` is not changed (lane 1's R6a-4 reuses it).

## Open items

- R6a-7 (lane 1) or later: a people's v2 reader if the Leads drawer reads findings with the member's session.
- R6d-2: confirm the `(optional)` marking is what its test means by "optional".
- EN414 point 8 (clean-up with the lead) belongs to the retention task.
- Nothing needs a real account.

## Fix round 1 (Ruling EN440; review `task-r6a-3-review.md`)

**Commit:** `4fdef834` fix(audit): R6a-3 fix round 1 (EN440): full audits claimed first, light audits never block or mislead. The
migration `20261026035730_business_audit_light.sql` was edited in place (it was never on feat).

| Finding | Fix | Test (new) |
|---|---|---|
| I1: a person's full audit waited behind the day's light audits | `business_audit_claim` re-created from its newest body (`20261024013922`) with one change: `picked` orders by `(mode = 'full') desc, min(id)`; grants restated | pgTAP `business_audit_light_rules` 1 to 3: a person's audit started after two light ones is claimed first (site and slow checks); the light ones next, oldest first |
| m1: the light refusal's test could not fail | test only | pgTAP 4: `business_audit_observe` on a **running** light audit raises 22023 with "A light check takes no additions; run a full check." |
| m2: duplicate keys in v2, and a dismissal undone by a light re-check | v2 keeps one row per key (`distinct on (key)`, newest `measured_at`, then id) and drops a key a person dismissed on any reviewed audit of the company. **v1 is no longer re-created**: `business_audit_findings_for_company` keeps its body from `20261024225552` exactly, so its every reviewed gap is untouched by v2's de-duplication | pgTAP 11 (one row per key, the newest), 12 (a dismissed key never returns), 13 (v1 unchanged) |
| m3: a light audit that read nothing looked like a clean site | `business_audits.reason_code` (a code); `private.business_audit_settle` ends a light audit `auto_failed` when none of its checks is `done`, with the search check's reason (else the first check's, else `NO_CHECK_DONE`); v2 reads `auto_done` only. The table check allows `auto_failed` (and a reason) for light audits only | pgTAP 8 (`auto_failed:READER_HTTP_503`), 9 (v2 shows the older light audit's gaps), 10 (a full audit cannot be `auto_failed`) |
| m4: a deleted light audit counted against the 200 | `business_audit_delete` re-created from `20261024011745`: the log row keeps `mode`; BA003's deleted count skips `before ->> 'mode' = 'light'` (a row from before still counts); `loadAuditCosts` the same | pgTAP 14 to 16 (the log's mode; the 200th full audit starts beside 199 full and one deleted light); unit `costs.test.ts` |
| m5: a hidden running light audit blocked a person's start; uploads into one were signed | a full start stops the company's running light audit (`auto_failed:FULL_AUDIT_STARTED`, its queued and running checks skipped with that reason, so `check_save` keeps nothing from them); a light start still waits for a running full one (BA004). `openAudit` reads `mode` and refuses a light audit | pgTAP 5 to 7; unit `business-audits.test.ts` "no upload is signed into a light audit" |
| m6: the deal section's filter had no test | test only | unit `tests/unit/business-audit/audit-section.test.ts` |

**Failing first (EN413), on 923c994b's code:**

- pgTAP `business_audit_light_rules.test.sql` (16 planned): tests 1 to 3 failed (`have: {light id}`, `want: {full id}`); test 5 died
  `BA004: An audit of this business is still running.`; the file then stopped at `column "reason_code" does not exist`. A copy without
  the two `reason_code` reads ran on: test 6 (`have: running …:running`), 8 (`have: auto_done`), 9 (`have: NULL`), 11 (`have:
  no_title:light,no_web_form:full,no_web_form:light`), 12 (`have: no_online_booking,no_title`), 15 (`have: NULL`, `want: light`) failed,
  and 16 died `BA003: This month's audit limit is reached.`
- Test 4 (m1) passed on 923c994b, which already had the refusal. Under the reviewer's mutant (`business_audit_open` re-created without
  it, in a throwaway copy) it fails: `Failed test 4 … wanted: 22023`.
- Unit: `costs.test.ts` "a deleted light audit is not counted" (`expected 3 to be 2`) and `business-audits.test.ts` "no upload is signed
  into a light audit" (`expected { ok: true, … } to deeply equal { ok: false, … }`) failed. `audit-section.test.ts` passed on the code
  (the filter was there); with the `.eq("mode", "full")` line removed it fails (`expected [ [ 'eq', 'client_id', 7 ], …(4) ] to deeply
  equal ArrayContaining{…}`), and the file was restored.

**After the fixes (lane 2, single files):** pgTAP `business_audit_light_rules` 16/16, `business_audit_light` 36/36 and the other audit
files (contract, functions, worker, usage, audits, person_gaps, audit_team) all pass, 306 tests; unit (business-audit, the audit actions,
the guard, demo-data, proposals) 44 files, 749 tests; integration `audit-worker`, `audit-answers`, `audit-google` 25/25; typecheck pass.

**Newest-body pins added:** `business_audit_claim` from `20261024013922_business_audit_claim_skip_locked.sql`, `business_audit_delete`
from `20261024011745_business_audit_cap_counts_deleted.sql` (grep of `supabase/migrations/` at the fix: no later body of either).
`business_audit_findings_for_company` is no longer re-created.

**Notes for the consumers.** v2 is now one row per key with dismissals applied, so R6a-5 and R6a-7 need no dedupe of their own. A light
audit that ended `auto_failed` shows its reason in `business_audits.reason_code` (`FULL_AUDIT_STARTED` when a person's audit replaced
it). The reviewer's note for R6d-2 stands: the reply audit and its tasks carry no `opportunity_id`.

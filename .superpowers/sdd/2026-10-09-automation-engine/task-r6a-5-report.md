# Task R6a-5 report: the daily finding pipeline (lane 1, Ruling EN447)

Status: **DONE_WITH_CONCERNS** (gate green; concerns at the end)

- Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`. Dispatched at BASE 2933274b; rebased under
  the lock onto origin 69a82733 (R6b-1, the writing core) before the gate: no conflict, `package-lock.json` unchanged (no `npm install`), and
  `20261026103745_outbound_pipeline` already sorts after feat's newest (`20261026094548_outbound_place_id`), so no re-stamp (EN13).
- Stack: Supabase 553xx, app 3100. Committed locally, not pushed. No subagents, no reports to other sessions. `.env.local`, `.demo/login.md`
  and `client-audits/` not read; the uncommitted ledger files and the plan were left as they were (the rebase's autostash put them back).

## Commits (after the rebase)

| Commit | Subject |
|---|---|
| 1d74e298 | feat(outreach): R6a-5 daily finding pipeline: pull, clean, dedupe, pre-screen, own site, licence, light audit, address, tiers, the yield gates, the coverage plan and the 90-day expiry |
| 770ad7bd | perf(outreach): R6a-5 the candidates' licence match by name reads an index per state and trade |
| 9077e8bb | test(audit): R6a-5 gate fix: the service role's business_audit_light_claim in the people-function check's list (outbound_pipeline.test.sql pins it) |

(Before the rebase the first two were 0a16312e and an uncommitted index change, committed just before the rebase.)

## What was built

### Migration `supabase/migrations/20261026103745_outbound_pipeline.sql` (`npx supabase migration new outbound_pipeline </dev/null`)

No function is re-created: every existing one is called (newest bodies at dispatch, grep of `supabase/migrations/`):
`private.require_trifecta_account`, `is_trifecta_account`, `require_texas_allowed`, `outbound_seen_hash`, `outreach_blocked`,
`email_canonical`, `free_mail_domains` (`20261025192817_outbound_core.sql`), `public.notification_add` (`20261013094433_team_alerts_fixes.sql`).
Table constraints changed (dropped and added): `outbound_leads_state_check`, `outbound_seen_reason_check`.

- `outbound_runs` gains `yield_gate` (`ok` | `low_yield` | `low_address`), `find_counts` (jsonb: the day whose pull was set, what is left of
  it, today's pulled/finished/"Didn't make it" by reason, `skipped` (OB017), `supply_weeks`, and per area: candidates, qualified, addressed,
  finished and "Didn't make it" by reason), and the lease (`find_lease`, `find_lease_until`).
- `outbound_leads.state` gains `finding` (the finder confirmed the site and the light audit runs; qualified when it is done). Index on
  `expires_at` for the leads not yet contacted.
- `outbound_seen.reason` gains `offered` (the business became a lead, any state). The pipeline writes `offered` when it adds a lead and
  `not_finished` when a candidate or lead does not make it; a person's skip reason is never overwritten by the pipeline. A key older than 12
  months [A] starts again.
- Index `licence_records_name_key_idx` on `(state, trade, private.business_name_key(business_name))` for the licence match by name.
- Private helpers (no API role): `business_name_key(text)` (R6a-2's live-check normaliser: upper case, & as AND, letters and digits, a
  trailing LLC/INC/CO/CORP/COMPANY/LTD/LLP/PA/PLLC dropped), `outbound_place_seen(...)` (seen within 12 months by domain, number, or name and
  postal code), `outbound_seen_put(...)`, `outbound_lead_remove(client, lead)`.
- Service-role entry points (security definer, `search_path = ''`, revoked from public, anon and authenticated, granted to service_role; one
  signature each):
  - `outbound_run_lease(client, run, token, seconds)`: take (at most 600 s) or let go (0); the account's zone when held, else null.
  - `outbound_find_runs()`: running prospecting runs of Trifecta's own account; never a client in Deleted (EN100) or a demo agency.
  - `outbound_supply(client, run)`: not-yet-seen candidates per area of the plan from the current one on (OB018 first).
  - `outbound_candidates(client, run, limit)`: the next (at most 200) not-seen candidates of the current area and the run's trades, oldest
    first, each with its `drop_reason` (closed, chain, opted_out, blocked, client, in_crm) and its `licences` (state and trade, current, by its
    number or its exact name key, at most 10). Texas rows are never returned while Texas is off; a Texas area raises OB017; a used-up plan
    returns nothing.
  - `outbound_seen_add(client, place_record_ids, lead)`: `not_finished`.
  - `outbound_leads_add(client, run, lead jsonb)`: under a per-client advisory lock: null when the business is seen already (another worker
    added it); otherwise the finder's company, the lead (`company_created_by_finder`, 90 days to live), its facts and its `offered` seen keys.
    A blocked address is never stored (the lead keeps reason `blocked`). A `place_id` longer than 255 characters is stored as null, never a
    failed lead (R6b-1 re-review).
  - `lead_signal_add(client, lead, kind, strength, finding)`: the finding must be of the lead's company (22023).
  - `outbound_run_notice(client, run, kind, key)`: each owner of the agency once per event (`low_yield`, `low_address`, `area_moved`,
    `plan_used_up`), link `/clients/{id}/prospecting/runs/{run}` (R6a-7's page).
  - `business_audit_light_claim(client, audit, keys, until)` (review m9): claims a running light audit's queued site checks for the
    pipeline's own reader and holds the audit's other queued checks (speed) until then; with no keys it lets them go.
  - `outbound_expire()`: leads not contacted whose 90 days are over (at most 1,000 a run), with facts and signals; the finder's company (and
    its light audits) unless a contact, a deal, a full audit or another lead points at it. Blocks are never touched; seen keys stay, unlinked.

### TypeScript

- `src/lib/outreach/pipeline.ts`: `findDay(db, runId, now, hooks?)` (below), `DIDNT_MAKE_IT`, `DidntMakeItReason`, `FindDayResult` (the
  interface's fields plus an optional `skipped: "OB017"`), `FindHooks` (`draftFirstEmail` as the interface says, plus `deadline`, `reader` and
  `dns` for the job and the tests).
- `src/lib/outreach/tiers.ts`: `tierOf(findings, person)`, `PersonEvidence`, `personEvidence(facts)` (the lead's `test_call` and
  `call_back` facts, EN442), `signalsOf(findings, person)`.
- `src/lib/outreach/dedupe.ts`: `dedupeKey(r)`, `dedupe(records)` (domain via `registrableDomain`, then the phone's last 10 digits; records
  sharing either key, chained, are one business; the richest record first; free-mail domains never a key).
- `src/lib/outreach/coverage.ts`: `nextArea(plan, supplyLeft)`, `weeksOf`, `pullSize`, `yieldGate`, `YIELD_FINISHED = 0.125`, the gate
  constants (8 per 100 candidates; 40 per 100 qualified after 100).
- `src/lib/outreach/jobs/find.ts` (due every minute; at most 150 s [A] of the worker's budget; one run's failure is its own) and
  `jobs/expire.ts` (03:15 UTC), registered in `jobs/index.ts`.
- `src/lib/business-audit/server.ts`: `runLightAuditSite(db, auditId, reader, notAfter, zone)`: claims the light audit's site checks,
  runs the audit's own `runSite` with the caller's reader and saves them; then lets the speed check go to the worker.
- `src/lib/outreach/types.ts`: `LEAD_STATES` gains `finding`.
- `src/lib/database.types.ts` regenerated.

### How findDay works (one run, under its lease)

1. **Settle** (each call): leads in `kept` (a person kept them in Check these) or `finding` without an audit get their light audit (BA002 skips
   the lead as `opted_out`; BA008 stops audits for the call and the leads wait). A `finding` lead whose audit ended `auto_failed` is skipped as
   `dead_site`; one whose audit is `auto_done` is qualified: findings through `findingsV2`; **stale findings get a new light audit first**; the
   person's evidence from the lead's facts; `tierOf` against `min_strength` (3 by default). Below it: skipped `below_tier`. At or above: a
   qualified lead; with no usable address it is skipped with its address reason (`no_address`, `notice`, `no_mx`, `blocked`) and keeps its
   strength and hook (R6a-9's "qualified leads without an address"); with one it goes to **Ready** (`strength`, `tier` = the hook or `fits`,
   `verdict` `fits`), its signals are written (`lead_signal_add`) and `hooks.draftFirstEmail(db, leadId)` is called once (a throw is logged with
   its code; the lead stays in Ready). Every skipped lead's keys become `not_finished`.
2. **The day's pull** (once a weekday from 05:00 in the account's zone): shortfall = weekly target (36 [A] when the run has none) - leads of
   the week that finished - leads in Check these, kept or being checked; candidates = shortfall / 0.125. The supply of each area (in weeks at the
   run's target) moves the plan past used-up areas (`nextArea`), warns under 4 weeks (`coverage_plan.warn`, "Add areas or trades to this run"),
   and tells the owners when the run moved on or used up its plan. The plan is merged into the run's current plan (only `current` and `warn`
   are written), so a person's edit of the areas is kept.
3. **Pull and check** in batches of 20, deduped, 4 businesses at a time [A] (different sites, each with its own gap): cleaned out (SQL's reason,
   then no website `no_site`, a name or domain with a word outreach never uses `restricted_word`); `prescreen` (national brand, dead or parked
   `dead_site`, a refusing site `refused_reader`); `readSitePages` (never after a phone-only pre-screen); `confirmOwnSite` with the records'
   numbers and licences (`wrong_site`); the licence fact (one of the record's licence numbers on its own pages, or a TSBPE number for its
   phone; no match drops nothing); `findAddresses` (a no-transfer notice for email refuses; SMS-only does not; role addresses first; **MX
   mandatory**); a published main line (the record's number, else the site's own `tel:` number as a fact with `source_kind = 'site'`, R6a-6
   M1; none: `no_phone`). A lead-generation-looking site with no confirmed licence goes to **Check these** (state `check`, a `site_flag` fact)
   when it could finish; one that could not is counted, never shown to a person. Otherwise the lead (`finding`), its company, its facts (trade,
   area, location for R6b-1's fact sheet; website; phone; licence; where the address was found, `personal` when it looks like a person's) and
   its light audit, whose site checks are read at once through **the same reader** (review m9).
4. **Count and gate**: `find_counts` after each batch and at the end; `yield_gate` from the run's totals (settled = finished + every "Didn't
   make it"): `low_yield` at fewer than 8 finished per 100 settled candidates (from 100), `low_address` at fewer than 40 with an address per
   100 qualified (from 100); a change to a low state tells the owners once that day ("Free sources are running low for the run ..."). Nothing is
   bought.

The run never moves by itself: a run that is not `running` is left as it is (findDay returns zeros). A Texas area while Texas is off: the day
records `skipped: "OB017"` and pulls nothing; the area is not treated as used up (its rows count as supply), so the plan does not move past it.

## The fixture day's funnel (integration test, Tampa fixture, Monday 2026-10-26 10:00 New York)

The 12 rows of `tests/fixtures/outreach/overture-tampa.json` through R6a-2's `overtureRowToPlace` (9 kept: 3 skipped by the parser), plus a
lead-generation-looking business and a stored row with almost every field missing; the run's trades hvac and plumbing.

| Business (fixture) | Step reached | Outcome |
|---|---|---|
| Cool Breeze Air Conditioning | own site (phone), office@ address with MX, light audit: no booking, no form, no chat | **Ready**, strength 3, hook `only_phone` (after its findings were made 40 days old: re-audited first, then Ready) |
| Gulf Air Systems | own site, licence `CAC18…` on its page (licence fact), info@ address, light audit: no booking (it has a form and a text link) | **Ready**, strength 3, hook `no_booking` |
| Backflow Pros | own site, service@ address, light audit: books online, form, text link | Didn't make it: `below_tier` (strength 1) |
| Tampa AC Repair Pros | keyword domain, no licence: flagged; own site, jobs@ address | **Check these**; once kept: its light audit, then Ready (`only_phone`) |
| Woodlawn Plumbing | 403: robots.txt and the home page asked once, never again | Didn't make it: `refused_reader` |
| Bayside Comfort | a brand | Didn't make it: `chain` |
| Harbor Drain & Plumbing, Ybor HVAC (ftp only), Bare Bones Plumbing (no fields) | no website | Didn't make it: `no_site` (3) |

The run's counts after the day (`find_counts`, from the gate's integration log):
`{"day":"2026-10-26","left":0,"today":{"pulled":9,"finished":2,"didnt":{"chain":1,"no_site":3,"below_tier":1,"refused_reader":1}},
"areas":{"<area>":{"candidates":9,"qualified":2,"addressed":2,"finished":2,"didnt":{"chain":1,"no_site":3,"below_tier":1,"refused_reader":1}}},
"skipped":null,"supply_weeks":0}`: 9 candidates, 2 finished (22 per 100; the gates judge from 100), 1 waiting in Check these, 6 didn't make
it. The day's pull was 288 (36 / 0.125); the area held 9, so the plan was used up the same day, warned and told the owner.

## Tests and failing-first evidence

| Test | First run | Now |
|---|---|---|
| `tests/unit/outreach/{tiers,dedupe,coverage}.test.ts` (14) | all three files failed: `Cannot find package '@/lib/outreach/tiers'` (and `dedupe`, `coverage`) | 14/14 |
| `supabase/tests/outbound_pipeline.test.sql` (58) | before the migration: died at `function "private.business_name_key(text)" does not exist`, test 1 failed (`have: NULL`) | 58/58 |
| its release case (no keys lets the waiting checks go), added after the first green run | with the earlier body: test 46 failed (`have: {"speed:queued:2026-10-26 10:49:40+00"}`, `want: {speed:queued:free}`) | pass |
| its supply case after the Texas change (below) | the expectation changed from `harris:0` to `harris:1` with the change | pass |
| `tests/integration/outreach-pipeline.test.ts` (7) | **written after `pipeline.ts`** (deviation from the brief's order). Its first full run passed 7/7, so its failing-first evidence is the mutants below. One design bug was found while writing its Texas case, before that first run (by reading, not by a failing run): a Texas area's supply read as 0 while Texas is off, so the plan would have moved past the area instead of skipping it with OB017 (fixed in `outbound_supply`) | 7/7 |
| `tests/unit/outreach/jobs.test.ts` (registry keys, the find and expire timing, one run's failure is its own) | the registry test failed on the new keys (`expected [ 'import', 'callback', 'dnc', …(2) ] to deeply equal [ 'import', 'callback', 'dnc' ]`); the find-job test first failed on the logged code (fixed: the registry's `codeOf`) | 11/11 |
| `tests/unit/admin-client-guard.test.ts` | the outreach worker's pin failed with the two new uses (`expected [ …(35) ] to deeply equal [ …(33) ]`); `business_audit_light_claim` added to the audit entry points (called once, from `server.ts`, through `db.rpc`) | pass |
| `supabase/tests/business_audit_functions.test.sql` | the gate's first `test:db` (8580/8581): test 62, its list of the service role's `business_audit_*` functions, did not know `business_audit_light_claim` | pass |

Mutants of the integration test (each reverted; SQL ones replaced inside the local database, then restored):

| Mutant | Killed by |
|---|---|
| the light audit reads with its own reader (`auditServices().reader`) instead of the finder's | the fixture day: robots.txt asked twice (`expected [ …(2) ] to have a length of 1`) |
| no stale re-check before qualifying | the fixture day: `expected { below_tier: 2 } to deeply equal { below_tier: 1 }` |
| `GATE_MIN_PER_100 = 7` | the yield gate test: gate `ok` where `low_yield` was expected |
| findDay ignores the lease and `outbound_leads_add` has no seen check | `two concurrent findDay calls create each lead once` |
| `outbound_lead_remove` never deletes the finder's company | the expiry test: `expected [ 218, 221 ] to deeply equal [ 218 ]` |

What the tests cover:
- Unit: the brief's literals (`tierOf` 3/only_phone for `no_online_booking` + `no_web_form`; 2 for `speed_poor_field` alone; never 4 from an
  automatic finding or a light audit's person finding; `dedupeKey` prefers the domain and ignores free-mail domains; `nextArea` advances at 0
  and warns under 4 weeks), plus person evidence (4 and 5), stale findings, signals, chained dedupe keys, the plan used up, `pullSize`, both
  gates at their thresholds.
- pgTAP: grants and definers of the ten entry points and four helpers; the lease (taken, refused, renewed, only the holder lets go, run out);
  the runs the job works (not paused, not a deleted client's, not a demo agency's); candidates with each drop reason, licences by name and by
  number (never an expired one or another trade's), the limit, supply, Texas rows only while on, OB017 for a Texas area, a used-up plan, OB018,
  42501; the seen ledger (keys, a row with no postal code, no candidate again, again after 12 months); a lead with its company, canonical
  address, 90 days, a 256-character `place_id` stored as null, facts, `offered` keys; the same business refused; a blocked address; states;
  `not_finished` and a person's reason kept; signals (another business's finding refused); the light claim (site checks claimed, speed held
  as long, released, not twice, not a finished or another client's audit); notices (owners once, never an admin, plain words); expiry (the
  expired uncontacted leads, a contacted lead and one still in its 90 days kept, the finder's company and light audit gone, a company with a
  deal kept, every block kept, the seen keys kept).
- Integration: the fixture day (above), each finished lead's facts, light audit and signals; a stale finding re-audited; the
  `draftFirstEmail` hook once per finished lead; the funnel in `find_counts`; a kept lead from Check these audited and qualified; a skipped
  lead does not return the next day (and the plan used up tells the owner); two concurrent calls on one run plus one on another run of the same
  account create each lead and light audit once; a Texas area skipped with OB017 and no site read; the yield gate at 7 per 100 with the
  owner's alert; expiry.

## Gate

Lock `Worktrees\e2e.lock` ("lane 1 Task R6a-5 (daily finding pipeline) gate"): waited while lane 2 held it (R6b-1 merge gate, from 06:25:17),
taken atomically at 07:35:33 when free, released at 08:09:11. The rebase onto 69a82733 was done under the lock.

| Step | Result |
|---|---|
| db reset, seed:packs, demo:seed | ok (`20261026103745_outbound_pipeline` applied last; 14 new pack versions seeded) |
| test:db | first run 174 files, 8580/8581: `business_audit_functions.test.sql` test 62 (above); fixed (9077e8bb) and rerun under the lock: **8581/8581** |
| unit | 329 files, **7319/7319** |
| int (verbose: `LEDGER	ask-r6a-5-int.log`) | 95 files, **963/963** (1,444 s); `outreach-pipeline.test.ts` 7/7 |
| typecheck | pass |
| lint | 0 errors, 2 warnings (the two existing `.superpowers` mock-src files) |
| build | pass (`/api/outreach-worker` listed) |
| gen:types | no diff after the commits (line endings only; restored) |
| npm audit --omit=dev | 0 vulnerabilities |
| e2e | none (per the brief) |
| demo:reset | ok |

The integration log shows the known `MaxListenersExceededWarning` (TLS `secureConnect` listeners) from the reader against the site mock, as
earlier gates' logs do.

## Decisions and deviations

1. **Two phases per lead.** A light audit's speed check runs in the audit worker (Google's test takes 20-60 s), so a lead is qualified by a
   later findDay call once its audit is `auto_done`. The new lead state `finding` holds it meanwhile; the find job runs every minute.
2. **Review m9, one reader per site:** the pipeline claims the light audit's site checks itself (`business_audit_light_claim`) and runs them
   through the finder's reader (the reader keeps robots.txt per origin and the per-host gap), while the speed check is held until the read is
   done. The speed check's own permission read (robots.txt and the home page, `runSlow`) later uses the worker's reader, minutes later.
3. **Spec order kept: the light audit before the address verdict.** A lead with a confirmed own site gets its light audit even when no address
   was found, so the address gate can count qualified leads with and without one, and R6a-9 can find "qualified leads without an address"
   (state `skipped`, reason `no_address`/`no_mx`/`notice`, strength at or above the minimum). This uses the light-audit cap as the spec's
   forecast assumes (about 2.5 a sendable lead).
4. **Not-finished leads stay as `skipped` leads** (decided by nobody, the reason one of "Didn't make it"), with their company and light audit,
   until expiry. Deleting them at once would also delete their light audits, and the cap (BA008) counts the month's audit rows: the cap would
   undercount. Candidates that never became leads leave only seen keys.
5. **A lead-generation-looking site** is checked fully first (own site, licence, address) and goes to Check these only when it could finish; a
   confirmed licence clears the flag (the spec's pattern includes "no licence-file match"). Its light audit starts once a person keeps it.
6. **Seen ledger:** a new reason `offered` (written when a lead is made, any state) so the ledger also covers leads in progress and finished
   ones; reads count only rows from the last 12 months [A]. Purging older rows is not built (no job deletes them; the reads ignore them).
7. **Shortfall:** the week's finished leads count by `created_at` from Monday 00:00 in the account's zone, and leads in progress count as
   finished (pulls less, never more); the next day corrects it. The day's pull is set once per weekday at or after 05:00.
8. **Current client** = an agency account whose name has the same name key (accounts carry no domain or phone); "in the CRM" = a company with
   the domain, a contact with the number's last 10 digits, or a contact address at the domain (never a free-mail domain).
9. **Phone-only leads and Phone first tasks are not created** (no task of either kind exists yet; until the SAN, phone-only leads wait, spec):
   a refusing site is counted `refused_reader`. So R6a-6 review M3 (a phone block closes those tasks) has nothing to close here.
10. **The hook test's alternation** (only_phone vs no_booking) is not built: `tier` keeps the strongest hook; the gates task can alternate.
11. **after_hours_not_answered from facts:** a dialer test call's fact does not say whether it was placed after hours, so the facts give
    `call_not_answered`; `after_hours_not_answered` comes from a full audit's person finding (ponytail note in `tiers.ts`).
12. **No new error code** (OB024 stays free): OB017 and OB018 are reused; the notices are plain words.
13. Files outside the brief's list: `src/lib/business-audit/server.ts` (`runLightAuditSite`), `src/lib/outreach/types.ts`,
    `src/lib/database.types.ts`, `tests/unit/admin-client-guard.test.ts`, `tests/unit/outreach/jobs.test.ts`,
    `supabase/tests/business_audit_functions.test.sql`.

## Verify-first

No outside fact was used: no site, no DNS and no data file was read (the tests use the site mock, a fake resolver and the Tampa fixture).

## Concerns

1. **The integration test was written after `pipeline.ts`** (the brief's step 3 before step 4); its failing-first evidence is the five mutants
   above, each killed. The unit and pgTAP tests were seen failing first.
2. **Time per business on real sites is unmeasured.** With the shared reader a business costs about 10 requests a second apart on the mock
   (prescreen, the address pages, the light audit's read); real sites add their own latency. The find job takes at most 150 s [A] of the
   worker's 240 s and starts no business with under 45 s [A] left; 4 businesses run at once [A]. A day's 288 candidates (ramp week 3) should
   fit in the morning's minutes, but this is to be confirmed on the first real day.
3. **Expired-lead clean-up and the light-audit cap:** expiry deletes the finder's company and, with it, the lead's light audits, as the spec
   says. BA008 counts the month's light-audit rows, so a deleted audit frees room under the cap only when it started this month: for an
   expiring lead that is only a light audit started again for stale findings shortly before its 90 days ended (rare). Not-finished leads are
   kept (decision 4) for the same reason.
4. **R6a-7 must wire** `hooks.draftFirstEmail` and the kick after Start (the plan's job table), show `yield_gate` ("Free sources are running
   low for this run"), `coverage_plan.warn` ("Add areas or trades to this run"), `find_counts.supply_weeks`, `find_counts.skipped` (OB017's
   words) and Didn't make it by reason; and read the new lead state `finding` (leads being checked) and system-skipped leads (`decided_by`
   null, reason one of `DIDNT_MAKE_IT`).
5. **R6a-9:** qualified leads without an address are `skipped` leads with reason `no_address`, `no_mx` or `notice` and a strength at or
   above the run's minimum; a paid address must still pass MX, blocks and the notice rule.
6. The seen ledger's rows older than 12 months are ignored by every read but not deleted (no purge job).

## What still needs a real account or a person

- `private.platform_settings.own_agency_id` (R6a-1's go-live step) and the outreach worker's Vault URL (R6a-2) before the find job does
  anything on staging or production.
- A first real day on real sites: the time per business (the fixture's mock sites answer in milliseconds; real ones took 3.3 s a site on
  average in the sample), the light-audit cap's use, and the yield and address shares against the gates.

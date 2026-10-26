# Task R6a-5 review: the daily finding pipeline

Reviewed: commits 1d74e298, 770ad7bd, 9077e8bb on 69a82733 (`feat/automation-engine`, worktree `AI CRM Platform Automations`), against
`task-r6a-5-brief.md`, the report and the spec sections "What runs, every weekday", the yield gates, "Evidence tiers" and "Retention and
clean-up". Read: the migration, `pipeline.ts`, `tiers.ts`, `coverage.ts`, `dedupe.ts`, both jobs, `runLightAuditSite`, the three test files,
and the newest bodies of `business_audit_claim`, `business_audit_start_impl`, `business_audit_settle`, `business_audit_findings_v2`,
`outbound_lead_decide`, `outbound_run_save`, `require_texas_allowed`, `outbound_seen_hash` and the reader.

Runs (lane 1's stack 553xx, nothing reset, no full suite, no Playwright):
- `tests/integration/outreach-pipeline.test.ts` as committed: 7/7.
- Same file with four mutants of `pipeline.ts` applied together (notice ignored; MX not checked; restricted word not checked; `lead.reason`
  ignored in `qualify`, so a lead without an address goes to Ready): **7/7, all four survive**. Source restored; `git status` clean for `src/`.
- `supabase/tests/outbound_pipeline.test.sql` in its own rolled-back transaction: 58/58; with `private.outbound_lead_remove` re-created
  without the contact, full-audit and other-lead guards (only the deal guard kept): **58/58, survives**. The function body was unchanged
  afterwards (rollback; md5 checked).

## Findings

### Critical

**C1. The time budget is not enforced per business, and a light audit read cut by the deadline becomes a verdict.**
`src/lib/outreach/pipeline.ts:358-385`, `:191`, `:267`; `src/lib/business-audit/server.ts:380-392`.
- `timeLeft` (45 s margin) is checked once per batch of 20 candidates (`pull`, line 358) and once per lead in `settle`, never between the
  chunks of 4 inside a batch (lines 375-383). `readSitePages` gets no deadline at all (line 191). `runLightAuditSite` always gets
  `ctx.deadline - 10_000` (line 267), even when that moment has already passed.
- The reader defers any request whose turn is after `notAfter` (`READER_DEFERRED`, `reader.ts:124`). `readSite` then returns that code,
  `runSite` marks every site check `failed`, and `runLightAuditSite` saves them. The released speed check is then done by the worker, so
  `business_audit_settle` makes the audit `auto_done` (any check done). `qualify` sees only speed findings: strength 1 or 2, skipped
  `below_tier`, and its keys go `not_finished` for 12 months. With no speed key the audit ends `auto_failed` and the lead is skipped `dead_site`.
  A read cut part way judges the absences on fewer pages, so `no_web_form` / `only_phone` can be claimed for a site whose unread contact page
  has a form.
- Scenario (real sites, 1 s per-host gap, about 20-30 requests per business across pre-screen, address pages and light audit): a call starts
  a batch with 60 s left; 12 businesses survive the SQL clean-out = 3 chunks of about 25-40 s each. The third chunk's light audits start
  after `deadline - 10 s`: 4 good businesses per call are skipped as `below_tier`, never shown, locked out for a year. Their skips also count
  toward the yield gate, which can trip "Free sources are running low" and push the owner toward paid data. Nothing is logged. The mock sites
  answer in milliseconds, so no test can see this. The report's concern 2 ("starts no business with under 45 s left") does not match the code.
- Fix: check `timeLeft` before each chunk. Groups not started stay unseen and are not subtracted from `left`. Give `readSitePages` and
  `prescreen` the same `notAfter`. In `runLightAuditSite`, claim nothing when less than a full read's time is left (about 30 s [A]); leave the
  site checks queued for the worker or for the next call's `settle`. Never save a `READER_DEFERRED` outcome: put the claimed checks back to
  `queued`. Test: `findDay` with a deadline that ends inside a batch leaves the cut businesses unseen, or in `finding` with their site checks
  still queued, and never skipped.

### Important

**I1. One permanent error stops the whole run.** `pipeline.ts:317-331` (settle), `:376-384` (pull).
- `settle` has no per-lead `try/catch`, and it runs before `pull`. `startAudit` re-throws everything except BA002 and BA008. Example: a site
  whose host has an underscore, or whose final URL is longer than 2,048 characters. The reader accepts it, but `business_audit_light_start`
  answers 22023. In `pull` that error is caught per group, so the lead stays in `finding` with no audit. From then on, every call's `settle`
  reaches that lead (lowest id) and throws, so the call ends before `pull`. The run never pulls or qualifies again. The only trace is "find run
  failed DB_22023" every minute. BA004 does the same, for a while, after a call is killed between `startLightAudit` and the link update
  (likely under C1).
- In `pull`, a group whose check throws is never marked seen but is still subtracted from `left`. It comes back first in every batch
  (`order by p.id`). If 20 rows fail this way (for example a `source_ref` over 2,048 characters, or an address the table's email check
  refuses), every batch returns the same 20. The area never runs out of rows, so the plan never moves on.
- Fix: wrap each lead in `settle` like the groups in `pull`. After a permanent code (22023, 23503), skip the lead with a reason. Mark a failed
  group seen (`not_finished`) after one failure, or count attempts.

**I2. Dedupe joins every business that lists a shared platform as its website, and the group's website is the leader's.**
`src/lib/outreach/dedupe.ts:17-20`; `pipeline.ts:182`.
- Overture's website is cut to its origin (`overture.ts:63`). So facebook.com/joesplumbing becomes `domain = facebook.com`, and the same
  happens for instagram.com, yelp.com and sites.google.com. `domainKey` excludes free mail only, so all such records in a batch become one
  "business". Phone chaining then pulls in the real-site record of any of them (Overture duplicates: 4-8% repeat a phone).
- `checkBusiness` takes `group.map(r => r.website).find(...)`, the leader's website. When the Facebook record ties on richness and has the
  lower id, the reader refuses the platform host, the pre-screen fails (`dead_site`) and `dropped()` marks every record seen. That includes
  the business's real site, which is never read and stays hidden for 12 months. Unrelated phone-only businesses are also counted as one
  "Didn't make it", which undercounts the gate.
- Fix: treat `isPlatformHost(domain)` (plus the site-builder parents if needed) like free mail in `domainKey`. In `checkBusiness`, take the
  website from the first record whose domain is not a platform host. Unit test: a Facebook record and a real-site record with the same phone
  give one group whose website is the real one; two Facebook-only businesses stay two groups.

**I3. Phone-only businesses are dropped, not kept waiting (spec step 5; "Phone-only leads"; "Until the SAN exists ... phone-only leads
wait").** `pipeline.ts:189`, `:162`.
- A site that refuses the reader leaves no lead, only `not_finished` keys for 12 months. A no-transfer notice leaves a skipped lead that
  expiry deletes at 90 days. Both carry the generic `not_finished` seen reason. When phone-only tasks arrive (SAN, R6a-6 M3), nothing can find
  these businesses for a year. Report decision 9 says this, but it is a spec deviation that loses the data the later feature needs.
- Fix (smallest): store refusing-site businesses like the notice case, as a skipped lead with reason `refused_reader` and its phone fact (no
  light audit). Or write a distinct seen reason (`phone_only`) that a later task can query. Either way, record the deviation in the plan.

**I4. The tests do not cover the spec's address gates or the expiry guards, so the mutant-based substitute for failing-first is
incomplete.** `tests/integration/outreach-pipeline.test.ts:50-66`; `supabase/tests/outbound_pipeline.test.sql:275-301`.
- Every fixture business has an address on an MX domain, no notice and no restricted word. The four mutants above (notice refuses, MX
  mandatory, `restricted_word`, no-address leads never Ready) all survive. The SQL mutant that drops three of the four company guards in
  `outbound_lead_remove` also survives. Only the deal guard is tested.
- Fix: add fixture businesses with an email no-transfer notice on the privacy page, an address on a domain without MX, no address at all,
  and a restricted word in the name. Assert their reasons, that each stays out of Ready, and the `addressed` count. In pgTAP, add a finder
  company with a contact, one with a full audit, and one shared by another lead.

### Minor

- **m1. A run paused mid-call keeps finding.** `pipeline.ts:407`; migration `:258-261`. The status is read once. A pause lands while a call
  has up to 150 s left, and the call goes on adding leads and starting light audits (cap). `outbound_leads_add` does not check the status.
  Fix: re-read the status before each batch, or add `status = 'running'` to `outbound_candidates` and `outbound_leads_add`.
- **m2. An area edited mid-run.** `pipeline.ts:129-135`, `:151-152`.
  - `savePlan` reads and then writes the whole `coverage_plan`. A person's `outbound_run_save` that lands between the read and the write is
    lost.
  - `current` and the `area_moved` notice key are indexes. Removing an earlier area shifts `current` past the next one (that area is never
    worked). A later legitimate move to the same index is deduplicated away.
  - Fix: one SQL update, `coverage_plan || jsonb_build_object('current', ..., 'warn', ...)`, through a small RPC. Key the notice by the area's
    key.
- **m3. A person's skip can be undone.** `pipeline.ts:266`. The link update `{state: 'finding', audit_id}` has no state guard. A Skip of a
  `kept` lead made while its light audit starts is overwritten to `finding`, and the lead can reach Ready. Fix: `.in("state", ["kept",
  "finding"])` and check the row count.
- **m4. Signals are written after the lead is in Ready.** `pipeline.ts:289-298`. If a `lead_signal_add` call fails, the lead stays in Ready
  without its signals, the count and the draft hook. Fix: write the signals first (they can be removed on a skip), or move both in one RPC.
- **m5. Stale re-check loop.** `pipeline.ts:277-282`. A stale finding from a reviewed full audit (for example a person's finding) cannot be
  refreshed by a light audit. `findingsV2` keeps returning it stale, so each `settle` starts another light audit against the 1,000 cap. Fix:
  re-check only when a stale finding comes from a light audit, or at most once per lead in 30 days.
- **m6. `find_counts` can outgrow its 20,000-byte check.** Migration `:29`; `pipeline.ts:93-96`, `:139`. Per-area counts are never pruned,
  even for areas removed from the plan. After about 50 worked areas the update fails (23514), `saveCounts` throws on every call, and `left` is
  never saved, so pulling goes past the day's quota. Fix: drop entries for areas no longer in the plan, raise the limit, and keep `day` and
  `left` in their own columns.
- **m7. Expiry can miss a day.** `src/lib/outreach/jobs/expire.ts:9`. It is due only at exactly 03:15 UTC and runs after `find` in the
  registry; `find` may use 150 s or more. A late or missed minute skips a day. Fix: due "after 03:15 UTC and not yet run today", or register
  it before `find`.
- **m8. Pulls run at weekends.** `pipeline.ts:357-358`. The loop pulls whenever `left > 0`, so Friday's remainder is pulled on Saturday and
  Sunday (spec: weekdays). Fix: apply the weekday test to the loop too.
- **m9. Personal addresses are kept with no use.** `pipeline.ts:241`. A system-skipped lead keeps its address, including a personal one
  (for example `below_tier`), for 90 days. Fix: null `email` and `email_personal` on a system skip; keep strength and reason.
- **m10. A person's skip blocks for less than 12 months.** Migration `:61`. The window runs from `first_seen`, and `outbound_lead_decide`
  keeps the `offered` row's `first_seen`. A business skipped on day 80 can be found again about 9 months after the skip. Fix: reset
  `first_seen` when a person's reason is written, or read `greatest(first_seen, updated_at)`.
- **m11. A small window before the light claim.** Migration `:354-379`. The light audit's checks are created queued and unlocked. Between
  `business_audit_light_start` and `business_audit_light_claim`, the audit worker can claim the site checks and read the site with its own
  reader. Fix: have the light start create them already held (a `p_hold_until`).
- **m12. A Texas area stalls the whole run.** `pipeline.ts:360-365`. While Texas is off, a Texas current area makes every call return
  OB017, and nothing is pulled from later areas. A defensible reading, visible to the owner. Optional: pull from the next non-Texas area for
  the day without moving `current`.
- **m13. "Lead-gen" is never counted.** The spec's "Didn't make it" list has a lead-gen reason that is never counted. A flagged site that
  cannot finish is counted under its address reason; a person's skip in Check these is not counted at all.

## Checked and sound

- **Seen ledger.** One SQL helper (`outbound_place_seen`) reads domain, number, and name with postal code, through `outbound_seen_hash`
  (www stripped, last 10 digits). A person's skip reason is never overwritten by the pipeline. Keys come back after 12 months. The same
  business across overlapping areas, across runs and across two concurrent workers is added once (per-client advisory lock plus a seen check
  in `outbound_leads_add`; the concurrent integration case passes). Contacts and companies in Trifecta's CRM (domain, last-10 phone, address
  domain, free mail excluded) and the agency's live clients (name key) are cleaned out.
- **Gates.** OB017: Texas rows are never returned while Texas is off, and a Texas area raises it (pgTAP and integration). The restricted-word
  check runs before any site read. A no-transfer notice for email refuses; SMS-only does not. MX is checked per domain. Free mail is allowed
  and never a dedupe, CRM or block key. Personal-looking addresses are flagged on the lead and its fact only. A blocked address is never
  stored.
- **Tiers.** Strength comes from contract-v2 findings plus the lead's `test_call` and `call_back` facts only (EN442). Tier 4 only from a
  person's evidence or a person's finding on a full audit. Stale findings never count. Signals name the finding behind each tier
  (`only_phone` writes its form or chat gap only beside `no_online_booking`). The unit tests pin the brief's literals.
- **Yield gates and coverage.** `low_yield` under 8 finished per 100 settled (from 100); `low_address` under 40 per 100 qualified (from 100).
  One notice per change per day, owners only, plain words. Auto-advance past used-up areas, the "used up" and "moved on" notices, and the
  under-4-weeks warning all work; the plan is merged rather than replaced, apart from m2. Nothing is bought.
- **Cap.** BA008 comes from the light start (per agency, calendar month UTC). The pipeline stops pulling on it and leads wait in `finding`.
  The pre-screen does not count.
- **Expiry.** Only leads not contacted (never `contacted` or `done`), at most 1,000 a run, with facts and signals (cascade). The finder's
  company and its light audits go unless a contact, deal, full audit or another lead points at it (activities hang off contacts and deals, so
  they are covered). Blocks live in `private.outreach_blocks` with no foreign key, so nothing can cascade into them. Seen keys stay, unlinked.
  Evidence files of deleted audits are picked up by the existing orphan sweep (`business_audit_retention`).
- **No real network in tests.** The site mock is reached through `AUDIT_SITE_BASE_URL` and the real reader, with a fake resolver. Every fetch
  in the pipeline goes through `ctx.reader` (pre-screen, address pages, light audit). The speed check's later home-page read uses the worker's
  reader, as the report says.
- **Migration.** No function is re-created. All 14 new names are single signatures (grep and `pg_proc`: no overloads). Every definer has
  `search_path = ''`. Entry points are revoked from public, anon and authenticated and granted to service_role. Private helpers are revoked
  from every API role. No new table; the changed tables keep select-only RLS. The state and seen-reason constraints are the old lists plus
  `finding` and `offered` (no later migration had changed them).

## Verdicts on the implementer's choices

1. **State `finding` while the speed check runs: sound, keep it.** The speed check is asynchronous (20-60 s in the worker), so a state for
   "being checked" is needed. People cannot decide on it (`outbound_lead_decide` refuses), and it counts as in-progress in the shortfall.
   Needs the m3 guard. R6a-7 must show it.
2. **Unfinished leads kept as `skipped` until the 90-day expiry: sound.** Deleting them would delete their light audits and let the BA008
   count fall under the real number started. R6a-9 needs the qualified-but-addressless ones. Clear the address on a system skip (m9).
3. **`business_audit_light_claim`: right idea, one reader per site.** Holding the speed check while the finder's reader reads the site keeps
   the per-host gap and one robots.txt read. Small window before the claim (m11). The real defect is in its caller: deferred reads are saved
   as failed (C1).
4. **Time budget (150 s of 240 s, 4 at once): the numbers are reasonable; the enforcement is not.** The budget is checked per batch, not per
   business; the address read has no deadline; the light read gets a deadline that may already have passed. Changes needed (C1).
5. **Integration test written after the code, 5 mutants killed instead: acceptable in principle, not sufficient as delivered.** The five
   mutants were meaningful, but the spec's address gates and the expiry guards were never exercised. Five more mutants survive (I4). Add the
   cases.

## Verdict

Spec: ❌ (C1 breaks steps 7 and 9 under real timings; I3 drops phone-only businesses that the spec says wait)

Quality: changes needed

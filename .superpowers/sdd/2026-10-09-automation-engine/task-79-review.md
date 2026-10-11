# Task 79 review: "Deal has not moved" (a26b905..356facb)

1. **Spec Compliance:** ✅ Everything in the brief and carries 1–9 is built. One plan-mandated conflict between carry 3 (one shared event per deal, stage visit and number of days) and carry 5 / EN39 (the help text promise) is reported as Important I1 below.

   ⚠️ What I could not verify (local Supabase not running: `npx supabase status` → "No such container: supabase_db_AI_CRM_Platform_Engine"; per the cloud rules I did not start it, so I ran no SQL selects; Playwright's chromium is missing in this container):
   - The pgTAP counts (stale_deals 26/26, test:db 3380/57), the integration count (176/21), the e2e count (31) and its axe pass, and `npm run demo:reset`. I did not re-run them.
   - The EXPLAIN in the report (67 ms over 100k deals; `opportunities_stage_idx`, not `opportunities_stale_idx`) and the mutation table.
   - The trigger order on a live catalog. I checked it from every migration instead (see "Checked outside the diff").
   - That the migration came from `npx supabase migration new`. The stamp `20261011191726` has the CLI's form.

2. **Strengths**
   - The sweep is what carry 3 asks for. It is one `insert … select … on conflict do nothing` for all clients, with no loop and no row locks, so deal edits never wait for it. It is a definer with `search_path=''`, and every name is schema-qualified. It is revoked from public, anon, authenticated and service_role. It reads only the current versions of enabled workflows with `deleted_at is null`. It casts a bad stored `days` to nothing, so one bad value cannot stop the sweep for everyone.
   - Dedupe across filters is done properly. `payload.match` always carries the deal's own pipeline key, stage key and stage kind, plus the days, so one event matches every workflow with those days. The test (wb1 `{days:14}`, wb2 `{days:14, pipeline_key:"sales"}`) proves one event and two runs. It also proves that another number of days gets its own event, and that a trigger naming another stage adds nothing.
   - Skipping paused and archived clients is safe, and a test proves it. The clock does not move while a client is skipped, so the first sweep after resume or unarchive adds what was skipped. The sweep's paused check is the same as the claim's (`messaging_settings.paused_reason is not null`). Clients can only be `active` or `archived`, and deals have no trash.
   - The implementer saw that maintenance's 7-day delete would re-nudge every 7 days, and fixed it. `engine_maintenance` was re-created from its newest body (20261011005114). The two bodies differ only in the event-queue delete, and the revoke is restated. Tests 23–24 check both sides: the current stage visit's event stays, the older visit's event goes, and the next sweep adds nothing.
   - The keep-trigger does what carry 1 asks: `now()` on insert, `now()` on a stage change, and the old value otherwise. The backfill skips both the keep-trigger and `set_updated_at`. Tests cover a member's update, a member's insert with an old clock and a member's stage move. As a member, a funding guard still refuses with CR024.
   - The trigger name was chosen with care. `stage_entered_at` sorts after every before-row trigger on opportunities, and the comment's list of those triggers is accurate (verified below).
   - The catalog uses names, never keys. Its sentences cover a deleted pipeline or stage ("… no longer exists") and the case with no names ("one chosen pipeline"). It follows EN17 (a stage needs its pipeline). Days must be a whole number from 1 to 365, with one message. Subjects are `opportunity` only, and publishing for the whole business is refused (SUBJECT_MISMATCH test). The EN39 help text is copied word for word.
   - The trigger card reads its trigger back as one sentence the same way step cards do (`<p className="text-sm break-words">`, shown when it differs from the label). The existing `opportunity.stage_entered` sentences are unchanged when no names are given.
   - The mutation testing has real teeth. A survivor (a wrong-stage trigger with the same days) was found, and the fixture was fixed. The EXPLAIN result is reported honestly ("does not use the stale index, and why").
   - Ride-along 9: the comment is in place, and no test changed.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1 (plan-mandated: carry 3 vs carry 5/EN39).** `src/lib/automation/catalog.ts:399` (help text), `supabase/migrations/20261011191726_stale_deals.sql:81` (external id) and `:149` (maintenance keeps it).
     - **What:** the help text says "Deals that are already past the days count start at the next hourly check." That is false whenever another enabled workflow with the same days already produced the event for that deal's stage visit.
       - The external id is shared across workflows (carry 3).
       - The matcher handles each event once and skips any event created before a workflow's `enabled_at` (EN39, `20261011133619_engine_waits.sql:206,215`).
       - The new maintenance keeps that event for the whole stage visit.
       - So a second 14-day workflow, turned on later, never starts for deals that the first one already swept, for as long as those deals sit in that stage. Example: the client's own "Quote nudge" and a Task 80 pack template with the same days. The same workflow does start for deals that cross day 14 later. It also starts for already-stale deals the first workflow's filter never covered.
       - The report does not mention this.
     - **Why:** a workflow's behaviour now depends on unrelated workflows. The words the owner reads promise something that does not happen ("Facts only"). The new maintenance makes it permanent for each stage visit, where before it lasted 7 days.
     - **Fix (needs a ruling):**
       - (a) Accept the limit. Make the help truthful, for example: "Deals already past the days count start at the next hourly check, unless a workflow with the same number of days already started for them in this stage." Add a pgTAP test that pins the behaviour.
       - (b) Keep the shared event. Have the sweep also add a catch-up event for any tuple whose workflow was enabled after the existing event. That event is targeted at that workflow, the way the matcher already targets `manual` events (`match.workflow_id`). This takes one matcher re-creation from its newest body, and older workflows never fire twice.
       - (c) Give each workflow its own event. This drops carry 3's dedupe and still needs targeting.

   **Minor**

   - **M1** `supabase/migrations/20261011191726_stale_deals.sql:72-73`.
     - **What:** the comment says "The workflows' GIN index on trigger_kinds finds the triggers, opportunities_stale_idx the deals." Both halves are false. EN62 dropped `workflows_trigger_kinds` (20261011080303). The report's EXPLAIN shows the sweep uses `opportunities_stage_idx`.
     - **Fix:** the migration is committed, so correct it with `comment on function private.stale_deal_sweep()` in the next migration (fix round), or note it in the ledger.
   - **M2** `supabase/tests/stale_deals.test.sql:195`.
     - **What:** the description says "after the other row triggers (by name)", but the test only compares `pg_get_triggerdef`. Nothing guards carry 2's order. A future before-trigger named, for example, `sync_…` or `tz_…` would sort after the keep-trigger, and no test would fail.
     - **Fix:** assert that `stage_entered_at` is the last non-internal BEFORE ROW trigger on `public.opportunities` by name.
   - **M3** `src/lib/automation/describe.ts:203` (`triggerSummary`), used by the workflows list (`load.ts:121`) and the run log (`describe.ts:250`).
     - **What:** the new trigger shows as "Deal has not moved: 14, sales, quote_sent", with keys and an unlabelled number ("every number … labelled"). The stage select for a deleted stage shows "Choose a stage" (`step-card.tsx:294`) while the sentence says "a stage that no longer exists". The same rule also has two wordings: "Use a whole number from 1 to 365" on the field (`step-card.tsx:206`) and "Use a whole number of days from 1 to 365" from the schema.
     - **Why:** the brief only binds `describe`, and the first two problems already existed for `opportunity.stage_entered`. They are flagged in the report.
     - **Fix:** follow-up. Use `describe` with `describeNames(…, pipelines)` in the list and the run log, and add a "no longer exists" option to the stage select.
   - **M4** The reported e2e run printed `[WebServer] ⨯ Error: The destination stream errored while writing data`. No test failed, and it was not tied to a cause ("an aborted response" is a guess).
     - **Fix:** reproduce it on `workflows.spec.ts` and name the request, or show that it also happens at a26b905.
   - **M5** `supabase/migrations/20261011191726_stale_deals.sql:40-60`.
     - **What:** `private.backfill_stage_entered_at()` stays installed. It disables two triggers (ACCESS EXCLUSIVE) and rewrites every live clock from activities. Run once more by the owner, or replaced by a later `create or replace` and called, it would push clocks back for deals moved without a `stage_change` activity (sync, import), and mass-fire "Deal has not moved".
     - **Fix:** drop it at the end of a later migration and test the rule another way, or add a guard such as "only when called from the migration" or "fill only rows still at the column default".
   - **M6** `tests/integration/engine.test.ts:571`.
     - **What:** `expect(fx.staleSweep()).toBe(1)` asserts the sweep's global return value on a shared local database. The scheduled `stale-deal-sweep` (`:35`) or any leftover enabled stale workflow can add the event first, and then the test reads 0. Each `runLocal` call starts the CLI, so the window is about a second.
     - **Fix:** assert the events of this client (`fx.eventsOf(c)`, or a count by `client_id`) rather than the global count.

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** The SQL, the grants, the trigger order, the maintenance copy and the tests are solid and match the brief and carries. But the EN39 help text the owner reads is false under the shared-event design that carry 3 requires, and that needs a ruling, then either truthful words or a targeted catch-up event, before the task can be trusted.

---

## Checked outside the diff (risk → check → result)

- **`engine_maintenance` copied from an old body.** I grepped every migration for `function private.engine_maintenance`. The newest prior body is in 20261011005114. Compared line by line, the bodies differ only in the event-queue delete. The revoke is restated, and the prior body had no grants. No migration after 20261011191726 exists.
- **Trigger order vs the funding guards.**
  - I grepped every `create trigger … on public.opportunities`, including the dynamic loops (core_schema's `set_updated_at` loop; lender_hub's `module_row_guard` is not on opportunities).
  - The before-row triggers are `funding_won_guard`, `lock_attested_figures`, `lock_funded_figures`, `reject_sensitive` and `set_updated_at`, plus `guard_deal_delete`, which is before delete only. `stage_entered_at` sorts last.
  - The newest `funding_won_guard` (20261010164225) reads `stage_id`/`status` and raises CR024, but never writes `stage_id`.
  - The after triggers `engine_stage_entered`/`engine_stage_changed` and `vault_deal_retain` are unaffected.
- **Sweep predicates vs matcher and claim.**
  - The newest `engine_match_events` (20261011133619) has no client-status or pause filter (EN34). It has `wf.deleted_at is null` and `e.created_at >= wf.enabled_at`, and it targets only `manual` events by `match.workflow_id`. That is the basis of I1.
  - The claim's pause predicate (20261010235721:342) equals the sweep's.
  - `clients.status` can only be `active` or `archived` (core_schema:45).
  - `opportunities` has no `deleted_at`.
- **Dedupe key.** `private.automation_events` has `unique (client_id, source, external_id)` (engine_tables:233). `engine_event_add` is the same `insert … on conflict do nothing`, so the direct insert loses nothing.
- **Backfill source.** The `stage_change` activity type is real: it is written by move_opportunity, program_submit, submissions and funding_money.
- **Comment on the GIN index.** EN62 dropped `workflows_trigger_kinds` (20261011080303:16), which is M1.
- **Kept stale events inflating HQ counts.** HQ reads `automation_events` with a 24-hour window (20261011073329:32), so they do not.
- **Other e2e specs broken by the new sentence on every trigger card.** Only `workflows.spec.ts` opens the builder. `connections.spec.ts`, `agency-os.spec.ts` and `hq.spec.ts` visit only the list.
- **pgTAP header.** It matches `rls.test.sql` and `tests/unit/scripts/pgtap-guard.test.ts`: `begin;`, the pgtap extension line, `plan(26)`, then the guard. The fixture clients are back-dated, `fx` has `grant select … to authenticated`, and the user is `1111…`.
- **EN12 names.** `.superpowers/sdd/pipelines-carries.md` §1 consumes `stage_entered_at`, `private.keep_stage_entered_at()` and the backfill rule, and the migration uses exactly those names.
- **Locks taken by the integration helper `ageDeal`.** `vitest.integration.config.ts` has `fileParallelism: false`, so no finding.

## Ran

- `npx supabase status`: not running, so I ran no SQL selects.
- `npx vitest run tests/unit/automation/registry.test.ts tests/unit/automation/publish-check.test.ts`: 2 files, 334 passed, no warnings.

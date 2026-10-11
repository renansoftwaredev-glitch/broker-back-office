### Task 79: Trigger "Deal has not moved"

Runs after Task 78 (Amendments B10). GHL's opportunity triggers include stale opportunities: no movement for a set number of days (seen live 2026-10-10, `docs/research/ghl/builder-observed.md`, "Trigger picker"). Trifecta counts "movement" as a stage change, on a clock the database keeps, and fires once per stage visit per threshold.

**Used by:** a workflow that nudges the owner and the customer when a quote sits for 14 days, in any pack.

**Files:**
- Create: `supabase/migrations/<stamp>_stale_deals.sql`, `supabase/tests/stale_deals.test.sql`
- Modify: `src/lib/automation/catalog.ts` (the trigger), `tests/unit/automation/registry.test.ts`, `tests/integration/engine.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 3 (`workflows.trigger_kinds`, `current_version_id`), Task 6 (`private.automation_events`, containment matching).
- Produces (SQL):
  - (EN12: the engine owns this column, its backfill and its keep-trigger; the pipelines upgrade drops its own add and backfill and consumes them, carry in `.superpowers/sdd/pipelines-carries.md`; EF16) `opportunities.stage_entered_at timestamptz not null default now()`, backfilled from each deal's newest `stage_change` activity, else `created_at`; a `before update` trigger `private.keep_stage_entered_at()` sets it to `now()` when `stage_id` changes and otherwise keeps the old value, so no member can move the clock; index `opportunities_stale_idx on public.opportunities (client_id, stage_entered_at) where status = 'open'`.
  - `private.stale_deal_sweep() returns int`, scheduled `stale-deal-sweep` at `'35 * * * *'`: for each distinct `(client, days, pipeline_key, stage_key)` among the `opportunity.stale` triggers of enabled workflows' current versions, each open deal of that client (in that pipeline and stage when named) with `stage_entered_at <= now() - days` gets one event `opportunity.stale` (source `db`, subject `opportunity`, its contact, external id `stale:<deal id>:<epoch of stage_entered_at>:<days>`, so once per stage visit and threshold), `payload.match = { pipeline_key, stage_key, stage_kind, days }`. Returns the number of events added.
- Produces (catalog): trigger `opportunity.stale` "Deal has not moved" (subjects `opportunity`; params `{ days: number /* whole, 1–365 [A] */; pipeline_key?: string; stage_key?: string }`; `describe`: "No stage change for 14 days in Sales · Quote sent").
- **Usability acceptance:** the trigger card is a number of days and optional pipeline and stage selects, and it reads back as one sentence.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/stale_deals.test.sql (guard block; client A; pipeline sales with stages quote (open) and won; workflow ws on with trigger opportunity.stale {days: 14, pipeline_key: "sales"};
-- open deals d15 (15 days in quote) and d13 (13 days, its stage_entered_at kept in fx.d13_entered), dwon (won, 30 days), dother (another pipeline, 30 days); pg_temp.sweep_after_move() moves d15 to won and back to quote, ages stage_entered_at by 15 days as superuser, and returns the sweep's count; pg_temp.entered_after_member_update(id) runs, as M, update opportunities set stage_entered_at = '2000-01-01' for that deal and returns the stored value)
select is(private.stale_deal_sweep(), 1, 'one stale deal makes one event');
select is((select array_agg(subject_id) from private.automation_events where kind = 'opportunity.stale'), array[(select d15 from fx)], 'only the open sales deal past 14 days is stale: not the 13-day one, the won one or the other pipeline''s');
select is((select payload -> 'match' from private.automation_events where kind = 'opportunity.stale'), '{"pipeline_key": "sales", "stage_key": "quote", "stage_kind": "open", "days": 14}', 'the event carries keys and the threshold, not names');
select is(private.stale_deal_sweep(), 0, 'a second sweep adds nothing');
select is(pg_temp.sweep_after_move(), 1, 'a move starts a new stage visit, which can go stale again');
-- M, aal2
select is(pg_temp.entered_after_member_update((select d13 from fx)), (select d13_entered from fx), 'members cannot move the clock');
select is((select count(*) from cron.job where jobname = 'stale-deal-sweep'), 1::bigint, 'the sweep is scheduled hourly');
```

```ts
// tests/unit/automation/registry.test.ts (added)
test("opportunity.stale describes its days, pipeline and stage in words", ...)
// tests/integration/engine.test.ts (added)
test("a stale deal starts the follow-up workflow with the deal as its subject", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm test -- tests/unit/automation/registry.test.ts` and `npm run test:int -- tests/integration/engine.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_stale_deals.sql supabase/tests/stale_deals.test.sql src/lib/automation/catalog.ts tests/unit/automation/registry.test.ts tests/integration/engine.test.ts src/lib/database.types.ts`, then `git commit -m "feat(engine): Deal has not moved trigger on a stage clock members cannot change"`.

---


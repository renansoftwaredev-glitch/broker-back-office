-- Engine Task 79: the trigger "Deal has not moved". A deal's stage clock (opportunities.stage_entered_at) that only a stage change moves,
-- and an hourly sweep that adds one opportunity.stale event per deal, stage visit and number of days for the enabled workflows that ask.
-- EN12: the engine owns the column, its backfill and its keep-trigger; the pipelines upgrade consumes them by these names
-- (.superpowers/sdd/pipelines-carries.md §1). EN13: re-stamped before the engine merges; nothing depends on the stamp.

-- ---------------------------------------------------------------- the stage clock

alter table public.opportunities add column stage_entered_at timestamptz not null default now();
comment on column public.opportunities.stage_entered_at is
  'When the deal entered its current stage. Set by the stale-deal keep-trigger only: now() on insert and on a stage change; any other '
  'write keeps the old value, so no member can move the clock (engine Task 79).';

-- On insert the clock is now(), whatever the insert sent, so a member cannot add a deal with an old clock and fire it at once; on update it
-- is now() when stage_id changes and the old value otherwise. Invoker: it reads and writes only the row.
create function private.keep_stage_entered_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then
    new.stage_entered_at := now();
  else
    new.stage_entered_at := old.stage_entered_at;
  end if;
  return new;
end;
$$;
revoke execute on function private.keep_stage_entered_at() from public, anon, authenticated, service_role;

-- Row triggers of one timing fire in name order. The before-triggers on opportunities are funding_won_guard, guard_deal_delete,
-- lock_attested_figures, lock_funded_figures, reject_sensitive and set_updated_at; none reads stage_entered_at or changes stage_id, and the
-- guards still refuse first. "stage_entered_at" sorts after all of them, so the clock follows the stage_id the row is finally written
-- with, including one an earlier trigger set (the pipelines upgrade's deal_stage_rules, which may set the clock too: this one has the
-- last word, with the same value).
create trigger stage_entered_at before insert or update on public.opportunities
  for each row execute function private.keep_stage_entered_at();

-- The backfill: each deal's newest stage_change activity (one dated in the future or at infinity does not count, as in
-- funding_hq), else when the deal was made. It bypasses the keep-trigger, and set_updated_at so no deal looks edited by it. The
-- migration runs it once; stale_deals.test.sql runs it on fixtures. No API role runs it.
create function private.backfill_stage_entered_at() returns int
language plpgsql set search_path = ''
as $$
declare
  v_n int;
begin
  alter table public.opportunities disable trigger stage_entered_at;
  alter table public.opportunities disable trigger set_updated_at;
  update public.opportunities o
  set stage_entered_at = coalesce(
    (select max(a.created_at) from public.activities a
     where a.client_id = o.client_id and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at <= now() and isfinite(a.created_at)),
    o.created_at);
  get diagnostics v_n = row_count;
  alter table public.opportunities enable trigger set_updated_at;
  alter table public.opportunities enable trigger stage_entered_at;
  return v_n;
end;
$$;
revoke execute on function private.backfill_stage_entered_at() from public, anon, authenticated, service_role;
select private.backfill_stage_entered_at();

create index opportunities_stale_idx on public.opportunities (client_id, stage_entered_at) where status = 'open';

-- ---------------------------------------------------------------- the sweep

-- For each distinct (client, days, pipeline_key, stage_key) among the opportunity.stale triggers of the current versions of enabled,
-- not deleted workflows, every open deal of that client (in that pipeline and stage when named) whose clock is at least that many days
-- old gets one event. The external id stale:<deal>:<epoch of the clock>:<days> makes it once per stage visit and number of days, and
-- shared by every workflow that wants it: payload.match always carries the deal's own keys, its stage kind and the days, so containment
-- (params <@ match) starts each of them. A client archived or paused gets none: the clock does not move while it waits, so the first
-- sweep after it is active again adds them, and nothing is lost. A deleted deal is gone (deals have no trash).
-- One statement for all clients, no row locks: deal edits never wait for it. The workflows' GIN index on trigger_kinds finds the
-- triggers, opportunities_stale_idx the deals. ponytail: one sweep an hour across all clients; split it by client if one run gets slow.
create function private.stale_deal_sweep() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_added int;
begin
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  select d.client_id, 'opportunity.stale', 'db', format('stale:%s:%s:%s', d.id, extract(epoch from d.stage_entered_at), d.days),
         'opportunity', d.id, d.contact_id,
         jsonb_build_object('match', jsonb_build_object('pipeline_key', d.pipeline_key, 'stage_key', d.stage_key, 'stage_kind', d.stage_kind, 'days', d.days))
  from (
    select distinct o.client_id, o.id, o.contact_id, o.stage_entered_at, t.days, p.key as pipeline_key, s.key as stage_key, s.kind as stage_kind
    from (
      select distinct wf.client_id,
             -- a version holds days as published (a whole number from 1 to 365); anything else is skipped, never cast into an error
             case when tr.value #>> '{params,days}' ~ '^[0-9]{1,3}$' then (tr.value #>> '{params,days}')::int end as days,
             tr.value #>> '{params,pipeline_key}' as pipeline_key,
             tr.value #>> '{params,stage_key}' as stage_key
      from public.workflows wf
      join public.workflow_versions v on v.id = wf.current_version_id
      join public.clients c on c.id = wf.client_id
      cross join lateral jsonb_array_elements(v.definition -> 'triggers') tr (value)
      where wf.enabled and wf.deleted_at is null and wf.trigger_kinds @> array['opportunity.stale']
        and tr.value ->> 'kind' = 'opportunity.stale'
        and c.status = 'active'
        and not exists (select 1 from public.messaging_settings m where m.client_id = wf.client_id and m.paused_reason is not null)
    ) t
    join public.opportunities o
      on o.client_id = t.client_id and o.status = 'open' and o.stage_entered_at <= now() - make_interval(days => t.days)
    join public.pipelines p on p.client_id = o.client_id and p.id = o.pipeline_id
    join public.pipeline_stages s on s.pipeline_id = o.pipeline_id and s.id = o.stage_id
    where t.days between 1 and 365
      and (t.pipeline_key is null or p.key = t.pipeline_key)
      and (t.stage_key is null or s.key = t.stage_key)
  ) d
  on conflict (client_id, source, external_id) do nothing;
  get diagnostics v_added = row_count;
  return v_added;
end;
$$;
revoke execute on function private.stale_deal_sweep() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('stale-deal-sweep', '35 * * * *', 'select private.stale_deal_sweep()');

-- ---------------------------------------------------------------- maintenance keeps what stops a second nudge

-- As in 20261011005114_webhook_endpoints.sql, with one change to the event queue's delete: an opportunity.stale event stays while its deal
-- is still in that stage visit (its external id starts with the deal's current stale:<deal>:<epoch>:, as the sweep writes it). Its
-- external id is all that stops the hourly sweep from adding it again, and so starting the workflow again, every 7 days.
create or replace function private.engine_maintenance() returns void
language plpgsql set search_path = ''
as $$
declare
  v_name text;
  v_timeout text := current_setting('lock_timeout');
begin
  perform private.ensure_event_partitions(2);

  -- run history, 13 months (Decision 5): rows that landed in the default partition (a month that had none yet) go by their own date;
  -- whole monthly partitions go last (below)
  delete from private.enrollment_events_default d where d.created_at < now() - interval '13 months';

  -- messages, 13 months; a status-only (funding, credit-repair) client's, 5 years
  delete from public.messages m
  where m.created_at < now() - interval '13 months'
    and (m.created_at < now() - interval '5 years' or not private.status_only_sms(m.client_id));

  -- the event queue (spec §4.7): matched or set-aside events go 7 days after, except a stale-deal event of the stage visit its deal is
  -- still in (Task 79); one still waiting keeps only its match keys after 7 days
  delete from private.automation_events a
  where a.processed_at < now() - interval '7 days'
    and not (a.kind = 'opportunity.stale'
             and exists (select 1 from public.opportunities o
                         where o.client_id = a.client_id and o.id = a.subject_id
                           and a.external_id like format('stale:%s:%s:%%', o.id, extract(epoch from o.stage_entered_at))));
  update private.automation_events a set payload = jsonb_build_object('match', coalesce(a.payload -> 'match', '{}'::jsonb))
  where a.processed_at is null and a.created_at < now() - interval '7 days' and a.payload - 'match' <> '{}'::jsonb;

  -- pg_cron's own run history, which it never cleans (a 30-second tick adds 2,880 rows a day)
  delete from cron.job_run_details d where d.end_time < now() - interval '7 days';

  -- Last, so its lock is held for the shortest time: a monthly partition goes once its whole month is older than 13 months. Dropping one
  -- takes an ACCESS EXCLUSIVE lock on enrollment_events, which every step's history line needs; when the table is busy for 5 seconds, or
  -- the drop deadlocks with a step, the drops wait for the next night and the work above is kept.
  perform set_config('lock_timeout', '5s', true);
  begin
    for v_name in
      select c.relname
      from pg_catalog.pg_inherits i
      join pg_catalog.pg_class c on c.oid = i.inhrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where i.inhparent = 'public.enrollment_events'::regclass and n.nspname = 'private' and c.relname ~ '^enrollment_events_[0-9]{4}_[0-9]{2}$'
        and ((to_date(right(c.relname, 7), 'YYYY_MM') + interval '1 month') at time zone 'UTC') <= now() - interval '13 months'
    loop
      execute format('drop table private.%I', v_name);
    end loop;
  exception when lock_not_available or deadlock_detected then
    raise warning 'engine_maintenance: run history was busy; old partitions are dropped another night';
  end;
  perform set_config('lock_timeout', v_timeout, true);
end;
$$;
revoke execute on function private.engine_maintenance() from public, anon, authenticated, service_role;

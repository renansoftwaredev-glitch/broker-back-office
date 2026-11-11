begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(41);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- "Deal has not moved" (Task 79): the stage clock members cannot change, the hourly sweep and its events. Fixtures (superuser; rolled
-- back at the end): M = owner of agency 1. Clients of agency 1 (back-dated one day): A, B, C, X (archived), Q (paused) and F (funding).
-- A: pipelines sales (quote open, won won) and other (start open). Open deals d15 (15 days and 2 hours in quote, contact ka) and d13
--    (13 days in quote, its clock kept in fx.d13_entered), dwon (won, 30 days) and dother (other pipeline, 30 days). Workflows: ws (on,
--    {days: 14, pipeline_key: sales}), and three that must add nothing: woff (off, {days: 1}), wdel (on but deleted, {days: 1}) and wold
--    ({days: 1} in version 1 only; version 2, the current one, says {days: 200}).
-- B: pipeline sales (quote, won), deal b15 (15 days in quote, contact kb); its workflows are made later.
-- C: pipeline sales (quote, won), deals c15 (15 days in quote) and c20 (5 days, aged later), contact kc; its workflows are made later.
-- X and Q: pipeline sales (quote, won), one deal 30 days in quote and a workflow on with {days: 14}.
-- F: pipeline business_funding (applied open, funded won), deal fd in applied.
-- Every workflow runs for deals and ends at once (an exit). pg_temp.age moves a clock back as the superuser, with the keep-trigger off.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into clients (agency_id, name, timezone, pack_key, status, created_at)
  select a.id, v.n, 'America/Chicago', v.pack, v.status, now() - interval '1 day'
  from agencies a cross join (values ('A', null, 'active'), ('B', null, 'active'), ('C', null, 'active'), ('X', null, 'archived'), ('Q', null, 'active'),
                                     ('F', 'funding', 'active')) v (n, pack, status);
insert into messaging_settings (client_id, paused_reason) select id, 'Paused by the agency' from clients where name = 'Q';
set local engine.bulk = on;
insert into contacts (client_id, first_name) select id, 'k' || lower(name) from clients where name in ('A', 'B', 'C');
set local engine.bulk = off;
insert into pipelines (client_id, key, name)
  select c.id, v.k, v.n from clients c join (values ('A', 'sales', 'Sales'), ('A', 'other', 'Other'), ('B', 'sales', 'Sales'), ('C', 'sales', 'Sales'),
                                                   ('X', 'sales', 'Sales'), ('Q', 'sales', 'Sales'), ('F', 'business_funding', 'Business funding')) v (c, k, n)
    on c.name = v.c;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, v.k, v.n, v.pos, v.kind
  from pipelines p join (values ('sales', 'quote', 'Quote sent', 0, 'open'), ('sales', 'won', 'Won', 1, 'won'), ('other', 'start', 'Start', 0, 'open'),
                                ('business_funding', 'applied', 'Applied', 0, 'open'), ('business_funding', 'funded', 'Funded', 1, 'won')) v (p, k, n, pos, kind)
    on p.key = v.p;

create function pg_temp.stage(p_client text, p_pipeline text, p_stage text) returns bigint language sql as $$
  select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id join clients c on c.id = p.client_id
  where c.name = p_client and p.key = p_pipeline and s.key = p_stage
$$;
create function pg_temp.deal(p_client text, p_pipeline text, p_stage text, p_name text, p_status text default 'open') returns bigint
language sql as $$
  insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
  select c.id, s.pipeline_id, s.id, (select k.id from contacts k where k.client_id = c.id), p_name, p_status
  from clients c, pipeline_stages s
  where c.name = p_client and s.id = pg_temp.stage(p_client, p_pipeline, p_stage)
  returning id
$$;
create function pg_temp.age(p_deal bigint, p_by interval) returns void language plpgsql as $$
begin
  alter table public.opportunities disable trigger stage_entered_at;
  update public.opportunities set stage_entered_at = stage_entered_at - p_by where id = p_deal;
  alter table public.opportunities enable trigger stage_entered_at;
end $$;
create function pg_temp.wf(p_client text, p_name text, p_triggers jsonb, p_enabled boolean default true) returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = p_client);
  v_def jsonb := jsonb_build_object('schema', 1, 'triggers', p_triggers, 'settings', '{"subject": "opportunity"}'::jsonb, 'goals', '[]'::jsonb,
                                    'nodes', '[{"id": "n_first1", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows
  set current_version_id = v_v, enabled = p_enabled, trigger_kinds = array(select t ->> 'kind' from jsonb_array_elements(p_triggers) t)
  where id = v_w;
  return v_w;
end $$;
create function pg_temp.stale(p_params text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('id', 't_stale01', 'kind', 'opportunity.stale', 'params', p_params::jsonb))
$$;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'X') as x,
  (select id from clients where name = 'Q') as q,
  (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
  (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'B') as kb,
  pg_temp.stage('A', 'sales', 'quote') as squote,
  pg_temp.stage('A', 'sales', 'won') as swon,
  pg_temp.stage('F', 'business_funding', 'funded') as sfunded,
  pg_temp.deal('A', 'sales', 'quote', 'd15') as d15,
  pg_temp.deal('A', 'sales', 'quote', 'd13') as d13,
  pg_temp.deal('A', 'sales', 'won', 'dwon', 'won') as dwon,
  pg_temp.deal('A', 'other', 'start', 'dother') as dother,
  pg_temp.deal('B', 'sales', 'quote', 'b15') as b15,
  pg_temp.deal('C', 'sales', 'quote', 'c15') as c15,
  pg_temp.deal('C', 'sales', 'quote', 'c20') as c20,
  pg_temp.deal('X', 'sales', 'quote', 'x30') as x30,
  pg_temp.deal('Q', 'sales', 'quote', 'q30') as q30,
  pg_temp.deal('F', 'business_funding', 'applied', 'fd') as fd,
  pg_temp.wf('A', 'ws', pg_temp.stale('{"days": 14, "pipeline_key": "sales"}')) as ws,
  pg_temp.wf('A', 'woff', pg_temp.stale('{"days": 1}'), false) as woff,
  pg_temp.wf('A', 'wdel', pg_temp.stale('{"days": 1}')) as wdel,
  pg_temp.wf('A', 'wold', pg_temp.stale('{"days": 1}')) as wold,
  pg_temp.wf('X', 'wx', pg_temp.stale('{"days": 14}')) as wx,
  pg_temp.wf('Q', 'wq', pg_temp.stale('{"days": 14}')) as wq;
do $$ begin
  perform pg_temp.age(d15, interval '15 days 2 hours'), pg_temp.age(d13, interval '13 days'), pg_temp.age(dwon, interval '30 days'),
          pg_temp.age(dother, interval '30 days'), pg_temp.age(b15, interval '15 days'), pg_temp.age(x30, interval '30 days'),
          pg_temp.age(q30, interval '30 days'), pg_temp.age(c15, interval '15 days'), pg_temp.age(c20, interval '5 days')
  from fx;
end $$;
update workflows set deleted_at = now() where id = (select wdel from fx);
with v as (
  insert into workflow_versions (client_id, workflow_id, version, definition)
  select w.client_id, w.id, 2, jsonb_set(w.draft, '{triggers}', pg_temp.stale('{"days": 200}')) from workflows w where w.id = (select wold from fx)
  returning id, workflow_id)
update workflows w set current_version_id = v.id from v where w.id = v.workflow_id;
alter table fx add column d15_entered timestamptz, add column d13_entered timestamptz;
update fx set d15_entered = (select stage_entered_at from opportunities where id = fx.d15),
              d13_entered = (select stage_entered_at from opportunities where id = fx.d13);
grant select on fx to authenticated;

-- pg_temp.sweep_after_move(): d15 moves to won and back to quote, its clock goes back 15 days, then the sweep runs
create function pg_temp.sweep_after_move() returns int language plpgsql as $$
begin
  update opportunities set stage_id = (select swon from fx) where id = (select d15 from fx);
  update opportunities set stage_id = (select squote from fx) where id = (select d15 from fx);
  perform pg_temp.age((select d15 from fx), interval '15 days');
  return private.stale_deal_sweep();
end $$;
-- run by M: a member sets a deal's clock to 2000-01-01, and the stored clock comes back
create function pg_temp.entered_after_member_update(p_deal bigint) returns timestamptz language plpgsql as $$
begin
  update opportunities set stage_entered_at = '2000-01-01' where id = p_deal;
  return (select stage_entered_at from opportunities where id = p_deal);
end $$;
create function pg_temp.entered_after_member_insert() returns timestamptz language sql as $$
  insert into opportunities (client_id, pipeline_id, stage_id, name, stage_entered_at)
  select s.client_id, s.pipeline_id, s.id, 'old clock', '2000-01-01' from pipeline_stages s where s.id = (select squote from fx)
  returning stage_entered_at
$$;
create function pg_temp.entered_after_member_move(p_deal bigint, p_stage bigint) returns timestamptz language plpgsql as $$
begin
  update opportunities set stage_id = p_stage where id = p_deal;
  return (select stage_entered_at from opportunities where id = p_deal);
end $$;

-- ---------------------------------------------------------------- the sweep

select is(private.stale_deal_sweep(), 1, 'one stale deal makes one event');
select is((select array_agg(subject_id) from private.automation_events where kind = 'opportunity.stale'), array[(select d15 from fx)], 'only the open sales deal past 14 days is stale: not the 13-day one, the won one or the other pipeline''s');
select is((select payload -> 'match' from private.automation_events where kind = 'opportunity.stale'), '{"pipeline_key": "sales", "stage_key": "quote", "stage_kind": "open", "days": 14}', 'the event carries keys and the threshold, not names');
select is(private.stale_deal_sweep(), 0, 'a second sweep adds nothing');
select is((select jsonb_build_object('source', source, 'subject_type', subject_type, 'contact_id', contact_id, 'external_id', external_id)
           from private.automation_events where kind = 'opportunity.stale'),
          (select jsonb_build_object('source', 'db', 'subject_type', 'opportunity', 'contact_id', ka,
                                     'external_id', format('stale:%s:%s:14', d15, extract(epoch from d15_entered))) from fx),
          'the event is the database''s, about the deal and its contact, once per stage visit and number of days');
select is((select count(*) from private.automation_events where kind = 'opportunity.stale' and client_id in (select x from fx union all select q from fx)),
          0::bigint, 'a client that is archived or paused gets no event');
select is((select count(*) from private.automation_events where kind = 'opportunity.stale' and payload #>> '{match,days}' in ('1', '200')),
          0::bigint, 'a workflow that is off, deleted, or has the trigger only in an older version adds nothing');
select is(pg_temp.sweep_after_move(), 1, 'a move starts a new stage visit, which can go stale again');

-- ---------------------------------------------------------------- the clock (M, aal2)

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(pg_temp.entered_after_member_update((select d13 from fx)), (select d13_entered from fx), 'members cannot move the clock');
select is(pg_temp.entered_after_member_insert(), now(), 'a deal a member adds starts its clock now, whatever clock it was sent with');
select is(pg_temp.entered_after_member_move((select d13 from fx), (select swon from fx)), now(), 'a member''s stage move starts the clock again');
select throws_ok($$update opportunities set stage_id = (select sfunded from fx) where id = (select fd from fx)$$, 'CR024', null,
                 'the funding guard still refuses to close a funding deal by a stage move');
reset role;

-- ---------------------------------------------------------------- schedule, grants, index, trigger

select is((select count(*) from cron.job where jobname = 'stale-deal-sweep'), 1::bigint, 'the sweep is scheduled hourly');
select is((select schedule || ' ' || command from cron.job where jobname = 'stale-deal-sweep'), '35 * * * * select private.stale_deal_sweep()', 'at 35 minutes past every hour');
select is((select array_agg(p.proname::text || ':' || p.prosecdef::text || ':' || coalesce(array_to_string(p.proconfig, ','), '') order by p.proname)
           from pg_proc p
           where p.pronamespace = 'private'::regnamespace and p.proname in ('stale_deal_sweep', 'keep_stage_entered_at')
             and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('service_role', p.oid, 'execute')),
          array['keep_stage_entered_at:false:search_path=""', 'stale_deal_sweep:true:search_path=""'],
          'no API role runs the two functions; the sweep is a definer, and both have an empty search_path');
-- the backfill ran once, in 20261011191726_stale_deals.sql; it disabled triggers and rewrote every clock, so it is not kept (review M5)
select hasnt_function('private', 'backfill_stage_entered_at', 'the one-time backfill is gone, so it can never rewrite the clocks again');
select is(pg_get_indexdef('public.opportunities_stale_idx'::regclass),
          'CREATE INDEX opportunities_stale_idx ON public.opportunities USING btree (client_id, stage_entered_at) WHERE (status = ''open''::text)',
          'open deals are indexed by client and clock');
select is((select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid = 'public.opportunities'::regclass and t.tgname = 'stage_entered_at'),
          'CREATE TRIGGER stage_entered_at BEFORE INSERT OR UPDATE ON public.opportunities FOR EACH ROW EXECUTE FUNCTION private.keep_stage_entered_at()',
          'the clock is kept on every insert and update');
-- Row triggers of one timing fire in name order. The keep-trigger must be the last before-row trigger that runs on insert or update, so it
-- sees the stage_id the row is finally written with (carry 2); a before-delete trigger never meets it.
select is((select t.tgname::text from pg_trigger t
           where t.tgrelid = 'public.opportunities'::regclass and not t.tgisinternal
             and t.tgtype & 1 = 1 and t.tgtype & 2 = 2 and t.tgtype & (4 | 16) <> 0  -- row, before, insert or update
           order by t.tgname collate "C" desc limit 1),
          'stage_entered_at', 'and it runs after the other before-row triggers on deals (they fire in name order), so it sees the final stage');

-- ---------------------------------------------------------------- one event for every workflow that wants it (B)

create temp table fb as
select pg_temp.wf('B', 'wb1', pg_temp.stale('{"days": 14}')) as wb1,
       pg_temp.wf('B', 'wb2', pg_temp.stale('{"days": 14, "pipeline_key": "sales"}')) as wb2,
       pg_temp.wf('B', 'wb3', pg_temp.stale('{"days": 12, "pipeline_key": "sales", "stage_key": "won"}')) as wb3,
       pg_temp.wf('B', 'wb4', pg_temp.stale('{"days": 10, "pipeline_key": "sales", "stage_key": "quote"}')) as wb4;
select is(private.stale_deal_sweep(), 2, 'two workflows on the same days share one event, and another number of days has its own');
select is((select array_agg((payload #>> '{match,days}')::int order by (payload #>> '{match,days}')::int) from private.automation_events
           where kind = 'opportunity.stale' and subject_id = (select b15 from fx)),
          array[10, 14], 'a trigger that names another stage adds nothing');
do $$ begin perform public.engine_match_events(50); end $$;
select is((select array_agg(workflow_id order by workflow_id) from enrollments where subject_type = 'opportunity' and subject_id = (select b15 from fx)),
          (select array[wb1, wb2, wb4] from fb), 'both 14-day workflows start from the one event, and the 10-day one from its own');
select is((select count(*) from enrollments where subject_type = 'opportunity' and subject_id = (select b15 from fx) and contact_id = (select kb from fx)),
          3::bigint, 'each run is about the deal and its contact');

-- ---------------------------------------------------------------- nothing is lost, nothing comes twice

update clients set status = 'active' where id = (select x from fx);
update messaging_settings set paused_reason = null where client_id = (select q from fx);
select is(private.stale_deal_sweep(), 2, 'once the client is active again, the next sweep adds what it skipped');
update private.automation_events set processed_at = now() - interval '8 days' where kind = 'opportunity.stale' and subject_id = (select d15 from fx);
do $$ begin perform private.engine_maintenance(); end $$;
select is((select array_agg(external_id) from private.automation_events where kind = 'opportunity.stale' and subject_id = (select d15 from fx)),
          (select array[format('stale:%s:%s:14', o.id, extract(epoch from o.stage_entered_at))] from opportunities o where o.id = (select d15 from fx)),
          'after 7 days the event of the stage visit the deal is still in stays, and the older visit''s goes');
select is(private.stale_deal_sweep(), 0, 'so the sweep never adds the same stage visit again');

-- ---------------------------------------------------------------- a workflow switched on later catches up (EN83)

-- C: wa ({days: 14}) has been on for 3 hours. The sweep made c15's shared event 2 hours ago, and wa started from it (that run has ended
-- since, so a second start of wa would not be refused). wb ({days: 14} in sales, the same days) is switched on an hour ago, after that
-- event. c20 goes stale only now, after wb was switched on.
create temp table fc as select pg_temp.wf('C', 'wa', pg_temp.stale('{"days": 14}')) as wa, null::bigint as wb, null::bigint as catch_up;
update workflows set enabled_at = now() - interval '3 hours' where id = (select wa from fc);
select is(private.stale_deal_sweep(), 1, 'C: workflow A''s sweep makes the deal''s shared event');
update private.automation_events set created_at = now() - interval '2 hours' where kind = 'opportunity.stale' and subject_id = (select c15 from fx);
do $$ begin for i in 1 .. 4 loop perform public.engine_match_events(50); end loop; end $$;
select is((select array_agg(workflow_id) from enrollments where subject_type = 'opportunity' and subject_id = (select c15 from fx)),
          (select array[wa] from fc), 'and A starts from it');
update enrollments set status = 'completed', ended_at = now() where workflow_id = (select wa from fc);
update fc set wb = pg_temp.wf('C', 'wb', pg_temp.stale('{"days": 14, "pipeline_key": "sales"}'));
update workflows set enabled_at = now() - interval '1 hour' where id = (select wb from fc);
do $$ begin perform pg_temp.age(c20, interval '10 days') from fx; end $$;

select is(private.stale_deal_sweep(), 2, 'B switched on later: the next sweep adds a catch-up event for B, and the shared event of the deal that has just gone stale');
select is((select array_agg(external_id order by id) from private.automation_events
           where kind = 'opportunity.stale' and client_id = (select c from fx) and payload #> '{match,workflow_id}' is not null),
          (select array[format('stale:%s:%s:14:w%s:%s', o.id, extract(epoch from o.stage_entered_at), w.id, extract(epoch from w.enabled_at))]
           from opportunities o, workflows w where o.id = (select c15 from fx) and w.id = (select wb from fc)),
          'one catch-up event, for B, only for the deal whose shared event was made before B was switched on');
update fc set catch_up = (select id from private.automation_events
                          where kind = 'opportunity.stale' and client_id = (select c from fx) and payload #> '{match,workflow_id}' is not null);
select is((select payload -> 'match' from private.automation_events where id = (select catch_up from fc)),
          (select jsonb_build_object('pipeline_key', 'sales', 'stage_key', 'quote', 'stage_kind', 'open', 'days', 14, 'workflow_id', wb) from fc),
          'it carries the deal''s keys and the days, as the shared event does, and the workflow it is for');
do $$ begin for i in 1 .. 4 loop perform public.engine_match_events(50); end loop; end $$;
select is((select array_agg(workflow_id order by id) from enrollments where subject_type = 'opportunity' and subject_id = (select c15 from fx)),
          (select array[wa, wb] from fc), 'B starts for that deal from its catch-up event, and A does not start again from it');
select is((select r.caused_by_event_id = f.catch_up from enrollments r, fc f where r.workflow_id = f.wb and r.subject_id = (select c15 from fx)),
          true, 'B''s run is the catch-up event''s');
select is((select array_agg(workflow_id order by workflow_id) from enrollments where subject_type = 'opportunity' and subject_id = (select c20 from fx)),
          (select array[wa, wb] from fc), 'the deal that went stale after B was switched on starts both from its shared event');
select is(private.stale_deal_sweep(), 0, 'a further sweep adds nothing: one catch-up per switch-on');
update private.automation_events set processed_at = now() - interval '8 days' where kind = 'opportunity.stale' and client_id = (select c from fx);
do $$ begin perform private.engine_maintenance(); end $$;
select is(private.stale_deal_sweep(), 0, 'after 7 days maintenance keeps the catch-up event of the stage visit too, so it is never added again');
-- B's runs end; B is switched off and on again while a sweep runs: its enabled_at is after the sweep's own now(), so the shared events of
-- both deals are older than the switch-on
update enrollments set status = 'completed', ended_at = now() where workflow_id = (select wb from fc);
update workflows set enabled = false where id = (select wb from fc);
update workflows set enabled = true where id = (select wb from fc);
update workflows set enabled_at = now() + interval '1 second' where id = (select wb from fc);
select is(private.stale_deal_sweep(), 2, 'switched off and on again, B catches up once more for each deal still in its stage visit (EN83)');
do $$ begin for i in 1 .. 4 loop perform public.engine_match_events(50); end loop; end $$;
select is((select array_agg(subject_id order by subject_id, id) from enrollments where workflow_id = (select wb from fc)),
          (select array[c15, c15, c20, c20] from fx), 'and starts from them, though it was switched on after the sweep began');

-- ---------------------------------------------------------------- set-aside events count where the matcher would start them

-- A set-aside shared stale event of C (no workflow named) and a set-aside catch-up for B. HQ, the workflow list (hq_engine_problems) and
-- a workflow's set-aside list follow the matcher's targeting (EN51 attribution): the catch-up counts on B only, as a manual start does.
alter table fc add column set_shared bigint, add column set_target bigint;
with e as (
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload, processed_at, error_code)
  select c, 'opportunity.stale', 'db', v.x, 'opportunity', c15, null::bigint,
         jsonb_build_object('match', jsonb_build_object('pipeline_key', 'sales', 'stage_key', 'quote', 'stage_kind', 'open', 'days', 14) || v.target),
         now(), '22023'
  from fx cross join (select 'set-aside:shared' as x, '{}'::jsonb as target
                      union all select 'set-aside:target', jsonb_build_object('workflow_id', wb) from fc) v
  returning id, external_id)
update fc set set_shared = (select id from e where external_id = 'set-aside:shared'), set_target = (select id from e where external_id = 'set-aside:target');
grant select on fc to authenticated;
set local role authenticated;
select is((select array_agg(workflow_id::text || ':' || problems order by workflow_id) from public.hq_engine_problems()
           where client_id = (select c from fx) and reason = 'set_aside'),
          (select array[wa || ':1', wb || ':2'] from fc),
          'HQ counts a set-aside shared stale event on every workflow with the trigger, and a set-aside catch-up on its own workflow only');
select is((select array_agg(id order by id) from public.workflow_set_aside_events((select wa from fc))), (select array[set_shared] from fc),
          'workflow A lists the shared event, not B''s catch-up');
select is((select array_agg(id order by id) from public.workflow_set_aside_events((select wb from fc))), (select array[set_shared, set_target] from fc),
          'workflow B lists both');
reset role;

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(114);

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

-- The step functions (Task 7). Fixtures (superuser; rolled back at the end): agency 1 with M (owner), S (staff assigned to A) and S0
-- (staff with no assignment); D is an admin with no email address; O belongs to no agency. Clients A, C and FD (pack funding), back-dated one day, in America/Chicago.
-- A: contacts k (email, transactional email consent), k2 and kn (no email); pipeline sales (new, won); deal d of k at sales/new.
-- C: contact kc, pipeline sales, deal dc. FD: contact kf, pipeline business_funding (new, funded = won), deal dfd at new.
-- X: texts approved through Twilio, at most 1 text a day per contact; contact kx with a number, transactional text consent, and a zone
-- where it is 12:00-18:59 now (so the quiet window is open whenever the file runs).
-- Every run is inserted at the node and visit its test names and leased with pg_temp.lease, as engine_claim leases it. Each workflow is
-- on, published, with one manual trigger; a run's workflow matters only where a test says so.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'o@example.test'),
  ('44444444-4444-4444-4444-444444444444', 's@example.test'),
  ('77777777-7777-7777-7777-777777777777', 's0@example.test'),
  ('55555555-5555-5555-5555-555555555555', null);
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                     ('77777777-7777-7777-7777-777777777777', 'staff'), ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r);
insert into clients (agency_id, name, timezone, pack_key, created_at)
  select a.id, v.n, 'America/Chicago', v.pack, now() - interval '1 day'
  from agencies a cross join (values ('A', null), ('C', null), ('FD', 'funding'), ('X', null)) v (n, pack);
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

-- fixture records start nothing: engine.bulk is on while they are made
set local engine.bulk = on;
insert into contacts (client_id, first_name, email)
  select c.id, v.n, v.e
  from (values ('A', 'k', 'k@example.test'), ('A', 'k2', 'k2@example.test'), ('A', 'kn', null), ('C', 'kc', null), ('FD', 'kf', null)) v (c, n, e)
  join clients c on c.name = v.c;
insert into consents (client_id, contact_id, channel, purpose, status)
  select client_id, id, 'email', 'transactional', 'granted' from contacts where first_name = 'k';
insert into contacts (client_id, first_name, phone, timezone)
  select c.id, 'kx', '+13125550199',
         (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/New_York', 'Europe/London', 'Europe/Moscow',
                                     'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Auckland']) z
          where extract(hour from now() at time zone z) between 12 and 18 limit 1)
  from clients c where c.name = 'X';
insert into consents (client_id, contact_id, channel, purpose, status)
  select client_id, id, 'sms', 'transactional', 'granted' from contacts where first_name = 'kx';
insert into messaging_settings (client_id, a2p_status, a2p_provider, sms_provider, sms_per_day)
  select id, 'approved', 'twilio', 'twilio', 1 from clients where name = 'X';
insert into pipelines (client_id, key, name) select id, case when name = 'FD' then 'business_funding' else 'sales' end, 'Deals' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind)
  select p.client_id, p.id, case when p.key = 'business_funding' and v.k = 'won' then 'funded' else v.k end, v.k, v.pos, v.kind
  from pipelines p cross join (values ('new', 0, 'open'), ('won', 1, 'won')) v (k, pos, kind);
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, 'deal-' || c.name
  from pipeline_stages s
  join clients c on c.id = s.client_id
  join contacts k on k.client_id = c.id and k.first_name in ('k', 'kc', 'kf')
  where s.key = 'new';
set local engine.bulk = off;

-- a published workflow that is on
create function pg_temp.wf(p_client text, p_name text, p_settings jsonb default '{}') returns bigint
language plpgsql as $$
declare
  v_client bigint := (select id from clients where name = p_client);
  v_def jsonb := jsonb_build_object('schema', 1, 'settings', p_settings, 'goals', '[]'::jsonb,
                                    'triggers', '[{"id": "t_manual01", "kind": "manual", "params": {}}]'::jsonb,
                                    'nodes', '[{"id": "n_step01", "type": "exit"}]'::jsonb);
  v_w bigint;
  v_v bigint;
begin
  insert into workflows (client_id, name, draft) values (v_client, p_name, v_def) returning id into v_w;
  insert into workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_w, 1, v_def) returning id into v_v;
  update workflows set current_version_id = v_v, enabled = true, trigger_kinds = '{manual}' where id = v_w;
  return v_w;
end $$;
-- a live run of a workflow, at a node and visit
create function pg_temp.run(p_workflow bigint, p_contact bigint, p_subject_type text, p_subject_id bigint, p_node text, p_visit int default 1)
returns bigint language sql as $$
  insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at)
  select w.client_id, w.id, w.current_version_id, p_contact, p_subject_type, p_subject_id, p_node, p_visit, now() from workflows w where w.id = p_workflow
  returning id;
$$;
-- a new lease on a run, as engine_claim takes one (each lease is a new value); the run's current lease
create function pg_temp.lease(p_run bigint) returns timestamptz language sql as $$
  update enrollments set locked_until = clock_timestamp() + interval '120 seconds' where id = p_run returning locked_until;
$$;
create function pg_temp.lock(p_run bigint) returns timestamptz language sql as $$ select locked_until from enrollments where id = p_run $$;
-- puts a run back at a node and visit (what a test repeats)
create function pg_temp.at(p_run bigint, p_node text, p_visit int) returns void language sql as $$
  update enrollments set status = 'active', node_id = p_node, visit_no = p_visit, error_code = null, ended_at = null where id = p_run;
$$;
-- engine_apply at the run's own node and visit, on a fresh lease
create function pg_temp.apply(p_run bigint, p_effect jsonb, p_next jsonb default '{"node_id": "n_next01"}') returns jsonb
language plpgsql as $$
declare
  r enrollments;
begin
  select * into r from enrollments where id = p_run;
  return engine_apply(r.client_id, r.id, pg_temp.lease(r.id), r.node_id, r.visit_no, p_effect, p_next);
end $$;
-- results kept for later assertions
create temp table kept (name text primary key, v jsonb);
create function pg_temp.keep(p_name text, p_v jsonb) returns jsonb language sql as $$
  insert into kept values (p_name, p_v) on conflict (name) do update set v = excluded.v returning v;
$$;
create function pg_temp.kept(p_name text) returns jsonb language sql as $$ select v from kept where name = p_name $$;

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'FD') as fd,
  (select id from contacts where first_name = 'k') as k,
  (select id from contacts where first_name = 'k2') as k2,
  (select id from contacts where first_name = 'kn') as kn,
  (select id from contacts where first_name = 'kf') as kf,
  (select id from opportunities where name = 'deal-A') as d,
  (select id from opportunities where name = 'deal-C') as dc,
  (select id from opportunities where name = 'deal-FD') as dfd,
  pg_temp.wf('A', 'w') as w,
  pg_temp.wf('A', 'wo') as wo,
  pg_temp.wf('A', 'wx') as wx,
  pg_temp.wf('A', 'wq', '{"reentry": "queue"}') as wq,
  pg_temp.wf('C', 'wc') as wc,
  pg_temp.wf('FD', 'wfd') as wfd,
  pg_temp.wf('A', 'wr1', '{"stop_on_reply": true}') as wr1,
  pg_temp.wf('A', 'wr2', '{"stop_on_reply": true}') as wr2,
  pg_temp.wf('A', 'wr3', '{"stop_on_reply": true}') as wr3,
  pg_temp.wf('A', 'wq2', '{"reentry": "queue"}') as wq2,
  pg_temp.wf('A', 'wq3', '{"reentry": "queue"}') as wq3;
grant select on fx, kept to service_role, authenticated;
alter table fx
  add column r bigint, add column rf bigint, add column r2 bigint, add column rq bigint, add column r3 bigint, add column ro bigint,
  add column rx bigint, add column s bigint, add column s2 bigint, add column s3 bigint, add column sc bigint, add column sd bigint,
  add column sdm bigint, add column sn bigint, add column re bigint, add column rst bigint, add column rv bigint, add column rl1 bigint,
  add column rl2 bigint, add column ri bigint, add column ri2 bigint, add column rh bigint, add column rdt bigint, add column rl3 bigint,
  add column rq2 bigint, add column rq3 bigint, add column sct bigint, add column sr bigint, add column sw bigint, add column sf bigint,
  add column rnd bigint, add column rex bigint, add column ri3 bigint, add column wsw bigint, add column srf bigint, add column sl bigint,
  add column sx bigint, add column sx2 bigint, add column kx bigint;
update fx set
  r = pg_temp.run(w, k, 'opportunity', d, 'n_step01', 3),
  rf = pg_temp.run(wfd, kf, 'opportunity', dfd, 'n_step01'),
  r2 = pg_temp.run(pg_temp.wf('A', 'wg'), k, 'contact', k, 'n_goto01'),
  rq = pg_temp.run(wq, k, 'contact', k, 'n_last01'),
  r3 = pg_temp.run(w, k, 'contact', k, 'n_start01'),
  ro = pg_temp.run(wo, k, 'contact', k, 'n_any01'),
  rx = pg_temp.run(wx, k, 'contact', k, 'n_any01'),
  s = pg_temp.run(pg_temp.wf('A', 'ws'), k, 'contact', k, 'n_mail01'),
  s2 = pg_temp.run(pg_temp.wf('A', 'ws2'), k, 'contact', k, 'n_mail01'),
  s3 = pg_temp.run(pg_temp.wf('A', 'ws3'), k, 'contact', k, 'n_cond01'),
  sc = pg_temp.run(pg_temp.wf('A', 'wsc'), k, 'contact', k, 'n_mail01'),
  sd = pg_temp.run(pg_temp.wf('A', 'wsd'), k, 'contact', k, 'n_mail01'),
  sdm = pg_temp.run(pg_temp.wf('A', 'wsdm'), k, 'contact', k, 'n_mail01'),
  sn = pg_temp.run(pg_temp.wf('A', 'wsn'), kn, 'contact', kn, 'n_mail01'),
  re = pg_temp.run(pg_temp.wf('A', 'wre'), k, 'contact', k, 'n_hook01'),
  rst = pg_temp.run(pg_temp.wf('A', 'wst'), k, 'contact', k, 'n_wait01'),
  rv = pg_temp.run(pg_temp.wf('A', 'wv'), k, 'contact', k, 'n_mail01', 500),
  rl1 = pg_temp.run(wr1, k2, 'contact', k2, 'n_wait01'),
  rl2 = pg_temp.run(wr2, k2, 'contact', k2, 'n_wait01'),
  ri = pg_temp.run(pg_temp.wf('A', 'wi'), k, 'contact', k, 'n_note01'),
  ri2 = pg_temp.run(pg_temp.wf('A', 'wi2'), k, 'contact', k, 'n_note01'),
  rh = pg_temp.run(pg_temp.wf('A', 'wh'), k, 'contact', k, 'n_mail01'),
  rdt = pg_temp.run(pg_temp.wf('A', 'wdt'), k, 'contact', k, 'n_wait01'),
  rl3 = pg_temp.run(wr3, k2, 'contact', k2, 'n_wait01'),
  rq2 = pg_temp.run(wq2, k, 'contact', k, 'n_last01'),
  rq3 = pg_temp.run(wq3, k, 'contact', k, 'n_last01'),
  sct = pg_temp.run(pg_temp.wf('A', 'wsct'), k, 'contact', k, 'n_mail01'),
  sr = pg_temp.run(pg_temp.wf('A', 'wsr'), k, 'contact', k, 'n_mail01'),
  sf = pg_temp.run(pg_temp.wf('A', 'wsf'), k, 'contact', k, 'n_mail01'),
  rnd = pg_temp.run(pg_temp.wf('A', 'wnd'), k, 'contact', k, 'n_wait01'),
  rex = pg_temp.run(pg_temp.wf('A', 'wex'), k, 'contact', k, 'n_mail01'),
  srf = pg_temp.run(pg_temp.wf('A', 'wsrf'), k, 'contact', k, 'n_mail01'),
  sl = pg_temp.run(pg_temp.wf('A', 'wsl'), k, 'contact', k, 'n_mail01'),
  ri3 = pg_temp.run(pg_temp.wf('A', 'wi3'), k, 'contact', k, 'n_note01');
update fx set wsw = pg_temp.wf('A', 'wsw'), kx = (select id from contacts where first_name = 'kx');
update fx set sx = pg_temp.run(pg_temp.wf('X', 'wsx'), kx, 'contact', kx, 'n_sms01'), sx2 = pg_temp.run(pg_temp.wf('X', 'wsx2'), kx, 'contact', kx, 'n_sms01');
update fx set sw = pg_temp.run(wsw, k, 'contact', k, 'n_mail01');
update enrollments set reentry_pending = true where id in ((select rq from fx), (select rq2 from fx), (select rq3 from fx));
update enrollments set reentry_vars = '{"code": "Q-7"}' where id = (select rq from fx);
update enrollments set attempt = 2 where id = (select s2 from fx);

-- ---------------------------------------------------------------- the lease and the step key
select is((engine_apply((select a from fx), (select r from fx), '2000-01-01', 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'reason'), 'STALE', 'engine_apply with a stale lock changes nothing');
select is((engine_apply((select c from fx), (select r from fx), pg_temp.lease((select r from fx)), 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'reason'), 'STALE',
  'a run of another client is not found (STALE)');
select is((engine_apply((select a from fx), (select r from fx), pg_temp.lease((select r from fx)), 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'applied'), 'true', 'the first apply adds the tag');
-- the same key again (lease re-taken, run reset to n_step01 visit 3 by superuser)
select pg_temp.at((select r from fx), 'n_step01', 3);
select pg_temp.keep('repeat', engine_apply((select a from fx), (select r from fx), pg_temp.lease((select r from fx)), 'n_step01', 3, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}'));
select is((select array_length(tags, 1) from contacts where id = (select k from fx)), 1, 'a second engine_apply of the same visit changes nothing');
select is((select row(node_id, visit_no)::text from enrollments where id = (select r from fx)), '(n_step02,4)', 'apply advances to the next node and visit');
select is(pg_temp.kept('repeat'), '{"applied": true, "repeat": true}', 'and says the step had already happened');
-- a task with no key of its own, applied twice at one step key
select pg_temp.apply((select r from fx), '{"kind":"task_create","title":"Once only"}');
select pg_temp.at((select r from fx), 'n_step02', 4);
select pg_temp.apply((select r from fx), '{"kind":"task_create","title":"Once only"}');
select is((select count(*) from tasks where title = 'Once only'), 1::bigint, 'an effect is made once per step key');

-- ---------------------------------------------------------------- effects
select lives_ok($$select pg_temp.apply((select r from fx), '{"kind":"stage_move","pipeline_key":"sales","stage_key":"won"}')$$, 'a stage move by keys');
select is((select status from opportunities where id = (select d from fx)), 'won', 'moving to the won stage closes the deal as move_opportunity does');
select is((select row(o.closed_at is not null, a.body = jsonb_build_object('from_stage_id', n.id, 'to_stage_id', o.stage_id), a.actor_user_id is null)::text
           from opportunities o
           join activities a on a.opportunity_id = o.id and a.type = 'stage_change'
           join pipeline_stages n on n.pipeline_id = o.pipeline_id and n.key = 'new'
           where o.id = (select d from fx)), '(t,t,t)', 'with closed_at and one stage_change activity');
select throws_ok($$select pg_temp.apply((select r from fx), ('{"kind":"task_create","title":"x","opportunity_id":' || (select dc from fx) || '}')::jsonb)$$, '23503', null, 'an effect naming another client''s record is refused (23503)');
select throws_ok($$select pg_temp.apply((select r from fx), '{"kind":"owner_assign","user_id":"33333333-3333-3333-3333-333333333333"}')$$, 'EN001', null, 'an owner who is not a member is refused');
select throws_ok($$select pg_temp.apply((select r from fx), '{"kind":"owner_assign","user_id":"77777777-7777-7777-7777-777777777777"}')$$, 'EN001', null, 'staff not assigned to the client cannot become the owner');
select throws_ok($$select pg_temp.apply((select r from fx), '{"kind":"task_create","title":"Owned","assignee_user_id":"77777777-7777-7777-7777-777777777777"}')$$, 'EN001', null,
  'a task cannot go to someone who does not work on the client');
select throws_ok($$select pg_temp.apply((select rf from fx), '{"kind":"stage_move","pipeline_key":"business_funding","stage_key":"funded"}')$$, 'CR024', null, 'a stage move to won on a funding pipeline is refused with CR024 and changes nothing');
select throws_ok($$select pg_temp.apply((select rf from fx), '{"kind":"deal_create","pipeline_key":"business_funding","stage_key":"funded","name":"Funded deal"}')$$, 'CR024', null,
  'a deal made in a won funding stage is refused with CR024');
select is((select row(o.status, s.key, (select count(*) from step_runs where enrollment_id = (select rf from fx)),
                      (select node_id from enrollments where id = (select rf from fx)))::text
           from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select dfd from fx)),
  '(open,new,0,n_step01)', 'the funding deal stays where it was and the step is not written');
select is((select count(*) from opportunities where name = 'Funded deal'), 0::bigint, 'and no funding deal is made');
select is((select caused_by_enrollment_id from private.automation_events where kind = 'contact.tag_added' order by id desc limit 1), (select r from fx), 'a step''s own writes carry its run id');
select is(current_setting('engine.enrollment_id', true), '', 'and the run id is cleared after the effect');

select pg_temp.apply((select r from fx), '{"kind":"owner_assign","user_id":"44444444-4444-4444-4444-444444444444"}');
select is((select owner_user_id from opportunities where id = (select d from fx)), '44444444-4444-4444-4444-444444444444'::uuid,
  'assigned staff can own the run''s deal');
select pg_temp.apply((select r from fx), '{"kind":"field_set","object":"contact","key":"plan","value":"gold"}');
select pg_temp.apply((select r from fx), '{"kind":"field_set","object":"opportunity","key":"source","value":"web"}');
select is(array[(select custom ->> 'plan' from contacts where id = (select k from fx)), (select custom ->> 'source' from opportunities where id = (select d from fx))],
  array['gold', 'web'], 'a field is set on the run''s contact or deal');
select pg_temp.apply((select r from fx), '{"kind":"note_add","text":"Called, no answer"}');
select is((select count(*) from activities where type = 'note' and body ->> 'text' = 'Called, no answer' and contact_id = (select k from fx)
             and opportunity_id = (select d from fx)), 1::bigint, 'a note is added to the run''s contact and deal');
select pg_temp.apply((select r from fx), '{"kind":"checklist_add","rows":[{"title":"Call","due_at":"2026-10-20T23:59:00Z","checklist_item":0},{"title":"Send","due_at":"2026-10-21T23:59:00Z","checklist_item":1}]}');
select pg_temp.apply((select r from fx), '{"kind":"checklist_add","rows":[{"title":"Call","due_at":"2026-10-20T23:59:00Z","checklist_item":0},{"title":"Send","due_at":"2026-10-21T23:59:00Z","checklist_item":1}]}');
select is((select count(*) from tasks t join opportunities o on o.id = t.opportunity_id
           where o.id = (select d from fx) and t.checklist_stage_id = o.stage_id and t.assignee_user_id = o.owner_user_id), 2::bigint,
  'a stage checklist is added once per deal, to the deal''s owner');
update opportunities set owner_user_id = '77777777-7777-7777-7777-777777777777' where id = (select d from fx);
select pg_temp.apply((select r from fx), '{"kind":"checklist_add","rows":[{"title":"Third","due_at":"2026-10-22T23:59:00Z","checklist_item":2}]}');
select is((select row(count(*), count(assignee_user_id))::text from tasks where title = 'Third'), '(1,0)',
  'a checklist task goes to nobody when the deal''s owner no longer works on the client');
select pg_temp.apply((select r from fx), '{"kind":"deal_create","name":"Auto deal"}');
select is((select row(p.key, s.key, o.contact_id = f.k, o.value_cents, o.status)::text
           from opportunities o join pipelines p on p.id = o.pipeline_id join pipeline_stages s on s.id = o.stage_id, fx f where o.name = 'Auto deal'),
  '(sales,new,t,0,open)', 'a deal made without keys goes in the first pipeline''s first open stage, on the run''s contact');
select pg_temp.apply((select r from fx), '{"kind":"tag_remove","tag":"vip"}');
select is((select tags from contacts where id = (select k from fx)), '{}'::text[], 'a tag is removed');
select throws_ok($$select pg_temp.apply((select r from fx), '{"kind":"explode"}')$$, '22023', null, 'an effect the engine does not know is refused');
select throws_ok($$select pg_temp.apply((select r3 from fx), '{"kind":"stage_move","pipeline_key":"sales","stage_key":"new"}')$$, '23514', null,
  'a deal step on a run with no deal is refused (23514)');

-- ---------------------------------------------------------------- the loop guard (visit_no set to 500)
select pg_temp.at((select r from fx), 'n_step01', 500);
select is((engine_apply((select a from fx), (select r from fx), pg_temp.lease((select r from fx)), 'n_step01', 500, '{"kind":"tag_add","tag":"vip"}', '{"node_id":"n_step02"}') ->> 'reason'), 'LOOP_NODE_VISITS', 'the 501st node visit pauses the run');
select is((select row(e.status, e.error_code, e.locked_until is null, (select count(*) from enrollment_events h where h.enrollment_id = e.id and h.kind = 'paused'
                                                                       and h.reason_code = 'LOOP_NODE_VISITS'))::text
           from enrollments e where e.id = (select r from fx)), '(paused,LOOP_NODE_VISITS,t,1)', 'with its reason in the run and its history');
select is((select enabled from workflows where id = (select w from fx)), true, 'the workflow stays on');
select is((engine_begin((select a from fx), (select rv from fx), pg_temp.lease((select rv from fx)), 'n_mail01', 500, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'reason'),
  'LOOP_NODE_VISITS', 'a send at the 501st visit pauses the run too');

-- ---------------------------------------------------------------- go_to counts and the queued re-entry
select pg_temp.apply((select r2 from fx), '{"kind":"none"}', '{"node_id":"n_goto01","goto":{"node":"n_goto01","count":1}}');
select pg_temp.apply((select r2 from fx), '{"kind":"none"}', '{"node_id":"n_after1","goto":{"node":"n_goto01","count":2}}');
select is((select goto_counts from enrollments where id = (select r2 from fx)), '{"n_goto01": 2}', 'go_to counts are kept per node');
select pg_temp.apply((select rq from fx), '{"kind":"none"}', '{"node_id":null}');
select is((select count(*) from enrollments where workflow_id = (select wq from fx) and status = 'active'), 1::bigint, 'completing a run with a queued re-entry starts the next run');
select is((select array_agg(row(status, ended_at is not null, node_id, visit_no)::text order by id) from enrollments where workflow_id = (select wq from fx)),
  array['(completed,t,n_last01,1)', '(active,f,n_step01,1)'], 'the old run is completed and the new one starts at the first step');
select is((select vars from enrollments where workflow_id = (select wq from fx) and status = 'active'), '{"code": "Q-7"}'::jsonb,
  'the queued run starts with the vars of the event that queued it');
select engine_stop((select a from fx), (select rq2 from fx), pg_temp.lease((select rq2 from fx)), 'exited', 'GOAL', '{}');
select is((select count(*) from enrollments where workflow_id = (select wq2 from fx) and status = 'active'), 1::bigint, 'a run that exits starts its queued re-entry too');
update workflows set enabled = false where id = (select wq3 from fx);
select pg_temp.apply((select rq3 from fx), '{"kind":"none"}', '{"node_id":null}');
select is((select array_agg(status) from enrollments where workflow_id = (select wq3 from fx)), array['completed'], 'a workflow switched off starts no queued re-entry');

-- ---------------------------------------------------------------- sends
select is((engine_begin((select a from fx), (select s from fx), pg_temp.lease((select s from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"marketing","body":"Hi"}') ->> 'reason'), 'NO_CONSENT', 'engine_begin for a send runs the gate');
select is((select count(*) from messages) + (select count(*) from step_runs where enrollment_id = (select s from fx)), 0::bigint, 'a blocked send inserts no step run and no message');
select is((pg_temp.keep('s', engine_begin((select a from fx), (select s from fx), pg_temp.lease((select s from fx)), 'n_mail01', 1, 'gmail',
                                          '{"channel":"email","purpose":"transactional","subject":"Hello","body":"Hi Ana"}')) ->> 'go'), 'true', 'a send that passes the gate begins');
select is((select v - 'step_run_id' - 'message_id' from kept where name = 's'), '{"go": true, "to": "k@example.test", "first_sms": true}',
  'and names the address the gate checked, to send to that one only');
select is((engine_begin((select a from fx), (select s from fx), pg_temp.lock((select s from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","subject":"Hello","body":"Hi Ana"}') ->> 'existing'), 'started', 'engine_begin of a started visit reports it, never a second message');
select is((select count(*) from messages where enrollment_id = (select s from fx)), 1::bigint, 'still one message');
select lives_ok($$select engine_finish((select a from fx), (select s from fx), pg_temp.lock((select s from fx)), (pg_temp.kept('s') ->> 'step_run_id')::bigint, 'unknown', null, 'GMAIL_TIMEOUT', '{"node_id":"n_next01"}')$$, 'a lost outcome is finished as unknown');
select is((select status from messages where enrollment_id = (select s from fx)), 'unknown', 'the message is unknown and the run moved on');
select is((select row(e.node_id, e.visit_no, e.locked_until is null, s.status, s.error_code)::text from enrollments e join step_runs s on s.enrollment_id = e.id
           where e.id = (select s from fx)), '(n_next01,2,t,unknown,GMAIL_TIMEOUT)', 'the step run says unknown and the run is at the next step');
select is((engine_begin((select a from fx), (select sn from fx), pg_temp.lease((select sn from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'reason'), 'NO_EMAIL',
  'an email to a contact with no address is blocked');
select is((select count(*) from step_runs where enrollment_id = (select sn from fx)), 0::bigint, 'and begins nothing');

-- a send the provider refused (a rate limit) frees its step: the next begin runs the gate again and makes a new message (I1)
select pg_temp.keep('sr', engine_begin((select a from fx), (select sr from fx), pg_temp.lease((select sr from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}'));
select engine_hold((select a from fx), (select sr from fx), pg_temp.lock((select sr from fx)), now() + interval '1 minute', 'RATE_LIMIT', '{}', 0);
select is((engine_begin((select a from fx), (select sr from fx), pg_temp.lease((select sr from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'go'),
  'true', 'a send the provider refused begins again');
select is((select row((select count(*) from step_runs where enrollment_id = f.sr),
                      (select array_agg(status || ':' || coalesce(error_code, '') order by id) from messages where enrollment_id = f.sr))::text from fx f),
  '(1,"{failed:RATE_LIMIT,sending:}")', 'with one step run: the refused message failed (caps do not count it) and a new one is sending');
select engine_begin((select a from fx), (select srf from fx), pg_temp.lease((select srf from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}');
select engine_hold((select a from fx), (select srf from fx), pg_temp.lock((select srf from fx)), now() + interval '5 minutes', 'TRANSIENT', '{}', 1, false, true);
select is((engine_begin((select a from fx), (select srf from fx), pg_temp.lease((select srf from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'go'),
  'true', 'any hold the caller marks as a refusal (p_release) frees the step too');
-- a step begun under an earlier lease (that executor crashed: its outcome is lost) is never freed by a later lease's hold (EN38)
select engine_begin((select a from fx), (select sl from fx), pg_temp.lease((select sl from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}');
select pg_temp.lease((select sl from fx));
select engine_hold((select a from fx), (select sl from fx), pg_temp.lock((select sl from fx)), now() + interval '1 minute', 'RATE_LIMIT', '{}', 0, false, true);
select is((engine_begin((select a from fx), (select sl from fx), pg_temp.lease((select sl from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'existing'),
  'started', 'a hold under a later lease does not free a step an earlier lease began');
select is((select array_agg(status order by id) from messages where enrollment_id = (select sl from fx)), array['sending'], 'so its message is never made twice');
-- the cap (1 text a day for kx) does not count a text the provider refused
select engine_begin(e.client_id, e.id, pg_temp.lease(e.id), 'n_sms01', 1, 'twilio', '{"channel":"sms","purpose":"transactional","body":"Hi"}')
  from enrollments e where e.id = (select sx from fx);
select engine_hold(e.client_id, e.id, pg_temp.lock(e.id), now() + interval '1 minute', 'RATE_LIMIT', '{}', 0) from enrollments e where e.id = (select sx from fx);
select is((select engine_begin(e.client_id, e.id, pg_temp.lease(e.id), 'n_sms01', 1, 'twilio', '{"channel":"sms","purpose":"transactional","body":"Hi"}') ->> 'go'
           from enrollments e where e.id = (select sx from fx)), 'true', 'a text the provider refused does not count toward the daily cap');
select is((select engine_begin(e.client_id, e.id, pg_temp.lease(e.id), 'n_sms01', 1, 'twilio', '{"channel":"sms","purpose":"transactional","body":"Hi"}') ->> 'reason'
           from enrollments e where e.id = (select sx2 from fx)), 'CAP_SMS', 'while the text now sending does');
-- a step finished after its workflow was switched off: the outcome is kept, the run is not moved (EN37)
select pg_temp.keep('sw', engine_begin((select a from fx), (select sw from fx), pg_temp.lease((select sw from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}'));
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select workflow_set_enabled((select wsw from fx), false);
reset role;
select is(engine_finish((select a from fx), (select sw from fx), pg_temp.lock((select sw from fx)), (pg_temp.kept('sw') ->> 'step_run_id')::bigint, 'done', 'gm-9', null, '{"node_id":"n_next01"}'),
  false, 'a step finished after a switch-off does not move the run');
select is((select row(m.status, m.provider_id, x.status, e.status, e.node_id, (select count(*) from enrollment_events h where h.enrollment_id = e.id and h.kind = 'step_done'))::text
           from messages m join step_runs x on x.id = m.step_run_id join enrollments e on e.id = x.enrollment_id where e.id = (select sw from fx)),
  '(sent,gm-9,done,paused,n_mail01,0)', 'but its message is recorded as sent with its provider id');
-- a message the provider refused for good
select pg_temp.keep('sf', engine_begin((select a from fx), (select sf from fx), pg_temp.lease((select sf from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}'));
select engine_finish((select a from fx), (select sf from fx), pg_temp.lock((select sf from fx)), (pg_temp.kept('sf') ->> 'step_run_id')::bigint, 'failed', null, 'GMAIL_REFUSED', '{"node_id":"n_next01"}');
select is((select row(m.status, m.error_code, m.sent_at is null, (select count(*) from activities a where a.body = jsonb_build_object('message_id', m.id)))::text
           from messages m where m.id = (pg_temp.kept('sf') ->> 'message_id')::bigint), '(failed,GMAIL_REFUSED,t,0)', 'a failed message is not on the timeline');
update enrollments set locked_until = now() - interval '1 minute' where id = (select rex from fx);
select is((engine_begin((select a from fx), (select rex from fx), pg_temp.lock((select rex from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'reason'),
  'STALE', 'no step begins on an expired lease');

-- sent and demo
select pg_temp.keep('sd', engine_begin((select a from fx), (select sd from fx), pg_temp.lease((select sd from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","subject":"Hello","body":"Hi"}'));
select engine_finish((select a from fx), (select sd from fx), pg_temp.lock((select sd from fx)), (pg_temp.kept('sd') ->> 'step_run_id')::bigint, 'done', 'gm-1', null, '{"node_id":"n_next01"}');
select pg_temp.keep('sdm', engine_begin((select a from fx), (select sdm from fx), pg_temp.lease((select sdm from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","subject":"Hello","body":"Hi"}'));
select engine_finish((select a from fx), (select sdm from fx), pg_temp.lock((select sdm from fx)), (pg_temp.kept('sdm') ->> 'step_run_id')::bigint, 'done', 'demo', null, '{"node_id":"n_next01"}');
select is((select array_agg(row(m.status, m.provider_id, m.sent_at is not null, a.type, a.contact_id = m.contact_id)::text order by m.id)
           from messages m join activities a on a.body = jsonb_build_object('message_id', m.id)
           where m.id in ((pg_temp.kept('sd') ->> 'message_id')::bigint, (pg_temp.kept('sdm') ->> 'message_id')::bigint)),
  array['(sent,gm-1,t,email,t)', '(demo,,t,email,t)'], 'a sent or demo message is on the contact''s timeline by its id only');
select is(engine_finish((select a from fx), (select sd from fx), pg_temp.lease((select sd from fx)), (pg_temp.kept('sd') ->> 'step_run_id')::bigint, 'done', 'gm-1', null, '{"node_id":"n_next01"}'),
  false, 'a step run finished already cannot be finished again');

-- an outside step that failed, then its on_fail task at the same step key
select pg_temp.keep('re', engine_begin((select a from fx), (select re from fx), pg_temp.lease((select re from fx)), 'n_hook01', 1, 'webhook', null));
select is(engine_finish((select a from fx), (select re from fx), pg_temp.lock((select re from fx)), (pg_temp.kept('re') ->> 'step_run_id')::bigint, 'failed', null, 'WEBHOOK_HTTP_410', null),
  true, 'a failed step is recorded without moving the run');
select engine_apply((select a from fx), (select re from fx), pg_temp.lock((select re from fx)), 'n_hook01', 1, '{"kind":"task_create","title":"Webhook failed","engine_key":"fail:re"}', '{"node_id":"n_next01"}');
select is((select row((select count(*) from tasks where engine_key = 'fail:re'), e.node_id, s.status, s.error_code)::text
           from enrollments e join step_runs s on s.enrollment_id = e.id where e.id = (select re from fx)),
  '(1,n_next01,failed,WEBHOOK_HTTP_410)', 'then its on_fail task is made once and the run goes on');

-- ---------------------------------------------------------------- holds and stops
select is((engine_hold((select a from fx), (select s2 from fx), pg_temp.lease((select s2 from fx)), now() + interval '1 minute', 'RATE_LIMIT', '{}', 2) and (select attempt from enrollments where id = (select s2 from fx)) = 2), true, 'a rate-limit hold keeps the attempt the caller passes');
select is((select row(attempt, next_run_at = now() + interval '1 minute', error_code, locked_until is null, first_failed_at is null)::text from enrollments where id = (select s2 from fx)),
  '(2,t,RATE_LIMIT,t,f)', 'it waits until the given time, unleased, and a rate limit starts the 72-hour total (Task 92 C114)');
select engine_hold((select a from fx), (select s3 from fx), pg_temp.lease((select s3 from fx)), now() + interval '1 hour', 'CONDITION_WAIT', '{}', 0, true);
select is((select count(*) from enrollment_events where enrollment_id = (select s3 from fx) and kind = 'held'), 0::bigint, 'a quiet hold writes no history row');
select is((select next_run_at = now() + interval '1 hour' from enrollments where id = (select s3 from fx)), true, 'and still holds the run');
select engine_hold((select a from fx), (select sc from fx), pg_temp.lease((select sc from fx)), now() + interval '72 hours', 'CONNECTION_INVALID', '{"provider": "google"}', 1);
select engine_hold((select a from fx), (select sct from fx), pg_temp.lease((select sct from fx)), now() + interval '72 hours', 'CONNECTION_INVALID', '{"provider": "twilio"}', 1);
select is((select row(attempt, first_failed_at is not null, wait ->> 'provider')::text from enrollments where id = (select sc from fx)), '(1,t,google)',
  'a connection hold counts as a failure and names its provider');
select is(engine_stop((select a from fx), (select rst from fx), '2000-01-01', 'failed', 'X', '{}'), false, 'engine_stop with a stale lock changes nothing');
select engine_stop((select a from fx), (select rst from fx), pg_temp.lease((select rst from fx)), 'exited', 'WAIT_MAX', '{"note": "card 4111 1111 1111 1111"}');
select is((select row(e.status, e.error_code, e.ended_at is not null, e.locked_until is null, h.reason_code, h.detail ->> 'note')::text
           from enrollments e join enrollment_events h on h.enrollment_id = e.id and h.kind = 'exited' where e.id = (select rst from fx)),
  '(exited,WAIT_MAX,t,t,WAIT_MAX,"card [number removed]")', 'engine_stop ends the run with its reason (detail masked)');
select engine_hold((select a from fx), (select rdt from fx), pg_temp.lease((select rdt from fx)), now() + interval '5 minutes', 'TRANSIENT',
                   jsonb_build_object('note', 'SSN 123-45-6789', 'long', repeat('x', 3000), 'body', 'Hi Ana'), 1);
select is((select row(position('[number removed]' in detail ->> 'note') > 0, detail ? 'body', octet_length(detail::text) <= 2000, length(detail ->> 'long'))::text
           from enrollment_events where enrollment_id = (select rdt from fx) and kind = 'held'), '(t,f,t,200)',
  'step detail is masked, keeps no body and fits in 2000 bytes');

select throws_ok($$select engine_hold((select a from fx), (select rnd from fx), pg_temp.lease((select rnd from fx)), now(), 'not a code', '{}', 0)$$, '22023', null,
  'a hold reason must be a code');
select throws_ok($$select engine_finish((select a from fx), (select sf from fx), pg_temp.lease((select sf from fx)), 1, 'failed', null, 'call +12125550123', null)$$, '22023', null,
  'an error code must be a code, never free text');
select throws_ok($$select engine_stop((select a from fx), (select rnd from fx), pg_temp.lease((select rnd from fx)), 'failed', 'x y', '{}')$$, '22023', null,
  'and so must a stop reason');
select engine_hold((select a from fx), (select rnd from fx), pg_temp.lease((select rnd from fx)), now() + interval '5 minutes', 'TRANSIENT',
                   '{"a": {"Body": "x", "n": 1}, "list": [{"phone": "+12125550123", "k": 2}], "keep": "y"}', 1);
select is((select detail from enrollment_events where enrollment_id = (select rnd from fx) and kind = 'held'), '{"a": {"n": 1}, "list": [{"k": 2}], "keep": "y"}'::jsonb,
  'message and contact fields are taken out of step detail at any depth');

-- ---------------------------------------------------------------- a reply while the step runs (wait.fired is merged, not dropped)
-- rl1 and rl3 are leased (a step is running), rl2 is not; the three workflows stop on a reply
select pg_temp.lease((select rl1 from fx));
select pg_temp.lease((select rl3 from fx));
select engine_event_add(a, 'message.replied', 'test', 'reply-1', 'contact', k2, k2, '{"match": {}}') from fx;
select count(*) from engine_match_events(50);
select engine_apply((select a from fx), (select rl1 from fx), pg_temp.lock((select rl1 from fx)), 'n_wait01', 1, '{"kind":"none"}', '{"node_id":"n_next01","next_run_at":"2030-01-01T00:00:00Z"}');
select pg_temp.apply((select rl2 from fx), '{"kind":"none"}', '{"node_id":"n_next01","next_run_at":"2030-01-01T00:00:00Z"}');
select is((select row(wait - 'event_id', wait ? 'event_id', next_run_at <= now())::text from enrollments where id = (select rl1 from fx)),
  '("{""stop"": ""REPLIED"", ""fired"": ""message.replied""}",t,t)', 'a reply that came while the step ran is kept, and the run is due now');
select is((select row(wait, next_run_at)::text from enrollments where id = (select rl2 from fx)), row('{}'::jsonb, '2030-01-01T00:00:00Z'::timestamptz)::text,
  'a reply the step had already seen is not kept');
select engine_hold((select a from fx), (select rl3 from fx), pg_temp.lock((select rl3 from fx)), now() + interval '1 hour', 'QUIET_HOURS', '{}', 0);
select is((select row(next_run_at <= now(), wait ? 'late', wait ->> 'stop')::text from enrollments where id = (select rl3 from fx)), '(t,f,REPLIED)',
  'a hold keeps a late reply for the next claim and makes the run due now');
select pg_temp.apply((select rl3 from fx), '{"kind":"none"}', '{"node_id":"n_next01"}');
select is((select wait from enrollments where id = (select rl3 from fx)), '{}'::jsonb, 'which then sees it, so the step after drops it');

-- ---------------------------------------------------------------- staff notices (a counsel hold on every message of A)
insert into messaging_settings (client_id, holds) select a, '{"all": true, "workflows": []}' from fx;
select is((engine_begin((select a from fx), (select rh from fx), pg_temp.lease((select rh from fx)), 'n_mail01', 1, 'gmail', '{"channel":"email","purpose":"transactional","body":"Hi"}') ->> 'reason'),
  'COUNSEL_HOLD', 'a customer message is held');
select is((engine_begin((select a from fx), (select ri from fx), pg_temp.lease((select ri from fx)), 'n_note01', 1, 'gmail',
                        '{"channel":"email","purpose":"internal","subject":"New lead","body":"A new lead came in","to_user_ids":["11111111-1111-1111-1111-111111111111"]}') - 'step_run_id' - 'message_id'),
  '{"go": true, "to": ["m@example.test"], "first_sms": false}', 'an internal notice is never held, and goes to the member named');
select throws_ok($$select engine_begin((select a from fx), (select ri2 from fx), pg_temp.lease((select ri2 from fx)), 'n_note01', 1, 'gmail',
                                       '{"channel":"email","purpose":"internal","body":"x","to_user_ids":["77777777-7777-7777-7777-777777777777"]}')$$,
  'EN001', null, 'a staff notice goes only to members who work on the client');
select throws_ok($$select engine_begin((select a from fx), (select ri3 from fx), pg_temp.lease((select ri3 from fx)), 'n_note01', 1, 'gmail',
                                       '{"channel":"email","purpose":"internal","body":"x","to_user_ids":["55555555-5555-5555-5555-555555555555"]}')$$,
  '22023', null, 'a staff notice to members with no email address is refused, not sent to nobody');

-- ---------------------------------------------------------------- run_start and runs_exit (Task 76): r3 of w for k; k is also in wo (ro) and wx (rx)
select pg_temp.apply((select r3 from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select wo from fx)));
select pg_temp.at((select r3 from fx), 'n_start01', 1);
select pg_temp.apply((select r3 from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select wo from fx)));
select is((select count(*) from private.automation_events where kind = 'manual' and source = 'engine' and (payload #>> '{match,workflow_id}')::bigint = (select wo from fx)), 1::bigint, 'run_start queues one manual start for the named workflow, once per step key');
select is((select row(contact_id = f.k, subject_type, subject_id = f.k, caused_by_enrollment_id = f.r3, external_id = f.r3 || ':n_start01:1')::text
           from private.automation_events, fx f where kind = 'manual' and source = 'engine'), '(t,contact,t,t,t)',
  'about the run''s contact, caused by the run, keyed by the step');
select throws_ok($$select pg_temp.apply((select r3 from fx), jsonb_build_object('kind', 'run_start', 'workflow_id', (select wc from fx)))$$, '23503', null,
  'a workflow of another client cannot be started');
select pg_temp.apply((select r3 from fx), jsonb_build_object('kind', 'runs_exit', 'workflow_ids', jsonb_build_array((select wo from fx))));
select is((select status || ':' || error_code from enrollments where id = (select ro from fx)), 'exited:REMOVED_BY_WORKFLOW', 'runs_exit ends the contact''s run in the other workflow');
select is((select detail ->> 'by_workflow' from enrollment_events where enrollment_id = (select ro from fx) and kind = 'removed'), (select w from fx)::text, 'and its history says which workflow removed it');
select is((select status from enrollments where id = (select rx from fx)), 'active', 'a workflow it does not name keeps its run');
select is(engine_connection_restored((select a from fx), 'google'), 1, 'reconnecting wakes runs held for that connection');
select pg_temp.apply((select r3 from fx), '{"kind":"runs_exit","all_others":true}');
select is((select array_agg(e.status order by e.id) from enrollments e, fx f where e.id in (f.r, f.r3, f.rx, f.sc)),
  array['paused', 'active', 'exited', 'exited'], 'all_others ends the contact''s runs in every other workflow, not its own');

-- the claim takes the late mark off: the executor it hands the run to reads the reply as its own (a crashed step left the mark)
update enrollments set next_run_at = now() + interval '1 day' where status = 'active';
update enrollments set wait = '{"fired": "message.replied", "event_id": 1, "stop": "REPLIED", "late": true}', next_run_at = now() - interval '1 minute',
                       locked_until = now() - interval '1 minute'
where id = (select rl1 from fx);
select is((select array_agg(row(id = f.rl1, wait)::text) from engine_claim(5), fx f), array[row(true, '{"fired": "message.replied", "event_id": 1, "stop": "REPLIED"}'::jsonb)::text],
  'a new claim takes the late mark off, so the step it starts does not keep the reply again');

-- ---------------------------------------------------------------- history and grants
select is((select count(*) from enrollment_events where detail ?| array['body', 'subject', 'text', 'phone', 'email']), 0::bigint, 'run history holds no message body or contact data');
select is((select array_agg(p.proname::text || ':' || (has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
                                                  and not has_function_privilege('anon', p.oid, 'execute') and p.prosecdef and p.proowner = 'postgres'::regrole
                                                  and p.proconfig = array['search_path=""']) order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('engine_apply', 'engine_begin', 'engine_connection_restored', 'engine_finish', 'engine_hold', 'engine_stop')),
  array['engine_apply:true', 'engine_begin:true', 'engine_connection_restored:true', 'engine_finish:true', 'engine_hold:true', 'engine_stop:true'],
  'the step functions are postgres-owned definers for the service role only, with an empty search_path');
select is((select count(*) from pg_proc p where p.pronamespace = 'private'::regnamespace
             and p.proname in ('engine_lease', 'engine_effect', 'engine_advance', 'engine_start_queued', 'engine_detail', 'engine_strip_keys')
             and not has_function_privilege('service_role', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('anon', p.oid, 'execute') and p.proconfig = array['search_path=""']), 6::bigint,
  'their helpers are for no API role');
set local role service_role;
select lives_ok($$select engine_apply(e.client_id, e.id, pg_temp.lease(e.id), e.node_id, e.visit_no, '{"kind":"tag_add","tag":"svc"}', '{"node_id":null}')
                  from enrollments e where e.id = (select r3 from fx)$$,
  'the engine role applies a step');
reset role;
select is((select status from enrollments where id = (select r3 from fx)), 'completed', 'through the definer');

-- ---------------------------------------------------------------- Task 92-8 (EN245 a; fix round 1: I-1, M-1, M-5): a message's tag

reset role;
alter table fx add column tg bigint, add column tf bigint, add column tu bigint, add column t49 bigint, add column t50 bigint, add column k49 bigint, add column k50 bigint;
insert into contacts (client_id, first_name, email, tags)
  select f.a, v.n, v.n || '@example.test', array(select 'tag_' || i from generate_series(1, v.t) i) from fx f cross join (values ('k49', 49), ('k50', 50)) v (n, t);
insert into consents (client_id, contact_id, channel, purpose, status)
  select client_id, id, 'email', 'transactional', 'granted' from contacts where first_name in ('k49', 'k50');
update fx set k49 = (select id from contacts where first_name = 'k49'), k50 = (select id from contacts where first_name = 'k50');
update fx set tg = pg_temp.run(pg_temp.wf('A', 'wtg'), k, 'contact', k, 'n_mail01'), tf = pg_temp.run(pg_temp.wf('A', 'wtf'), k, 'contact', k, 'n_mail01'),
              tu = pg_temp.run(pg_temp.wf('A', 'wtu'), k, 'contact', k, 'n_mail01'),
              t49 = pg_temp.run(pg_temp.wf('A', 'wt49'), k49, 'contact', k49, 'n_mail01'), t50 = pg_temp.run(pg_temp.wf('A', 'wt50'), k50, 'contact', k50, 'n_mail01');
update messaging_settings set holds = '{}' where client_id = (select a from fx); -- the counsel hold set above
create function pg_temp.mail(p_run bigint, p_send text) returns jsonb language sql as $$
  select engine_begin(e.client_id, e.id, pg_temp.lease(e.id), 'n_mail01', 1, 'gmail', p_send::jsonb) from enrollments e where e.id = p_run;
$$;
create function pg_temp.tagged(p_contact bigint, p_tag text) returns boolean language sql as $$
  select p_tag = any (tags) from contacts where id = p_contact;
$$;
-- a hold (a closed day) and refusals: nothing tagged
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Closed', current_date - 1, current_date + 1 from fx;
select is(pg_temp.mail((select tg from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_92"}') ->> 'reason', 'CLOSED_DAY',
  'a closed day holds the message');
select is(pg_temp.tagged((select k from fx), 'asked_92'), false, 'and adds no tag');
select throws_ok($$select pg_temp.mail((select tg from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"  "}')$$, '22023', null,
  'a blank tag is refused');
select throws_ok($$select pg_temp.mail((select tg from fx), '{"channel":"email","purpose":"internal","body":"Hi","to_user_ids":["11111111-1111-1111-1111-111111111111"],"tag":"asked_92"}')$$,
  '22023', null, 'a staff notice cannot tag (M-5)');
delete from client_closed_days where client_id = (select a from fx);
select is(pg_temp.mail((select sn from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_92"}') ->> 'reason', 'NO_EMAIL',
  'a gate block sends nothing (M-5)');
select is(pg_temp.tagged((select kn from fx), 'asked_92'), false, 'and tags nothing');
-- it goes: the tag rides on the step row and is added when the outcome is recorded (M-1), with the run as the tag event's cause (M-5)
select pg_temp.keep('tg', pg_temp.mail((select tg from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_92"}'));
select is((select row(x.tag_when_sent, pg_temp.tagged(f.k, 'asked_92'))::text from step_runs x, fx f where x.id = (pg_temp.kept('tg') ->> 'step_run_id')::bigint),
  '(asked_92,f)', 'once the gate lets it go the step row keeps the tag, and the contact has none yet');
select ok(engine_finish(e.client_id, e.id, e.locked_until, (pg_temp.kept('tg') ->> 'step_run_id')::bigint, 'done', 'p-1', null, null), 'the provider took it')
  from enrollments e where e.id = (select tg from fx);
select is(pg_temp.tagged((select k from fx), 'asked_92'), true, 'and the tag is added');
select is((select array_agg(caused_by_enrollment_id) from private.automation_events
           where kind = 'contact.tag_added' and contact_id = (select k from fx) and payload #>> '{match,tag}' = 'asked_92'), array[(select tg from fx)],
  'its event names the run as its cause');
-- a refused send adds none
select pg_temp.keep('tf', pg_temp.mail((select tf from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_fail"}'));
select engine_finish(e.client_id, e.id, e.locked_until, (pg_temp.kept('tf') ->> 'step_run_id')::bigint, 'failed', null, 'GMAIL_REFUSED', null)
  from enrollments e where e.id = (select tf from fx);
select is(pg_temp.tagged((select k from fx), 'asked_fail'), false, 'a message the provider refused adds no tag (M-1)');
-- a lost outcome may have gone, so it counts as asked (EN45b; R1-m1)
select pg_temp.keep('tu', pg_temp.mail((select tu from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_unknown"}'));
select engine_finish(e.client_id, e.id, e.locked_until, (pg_temp.kept('tu') ->> 'step_run_id')::bigint, 'unknown', null, 'GMAIL_TIMEOUT', null)
  from enrollments e where e.id = (select tu from fx);
select is(pg_temp.tagged((select k from fx), 'asked_unknown'), true, 'a message whose outcome is unknown still adds its tag (R1-m1)');
-- I-1: room for the tag. 49 tags: it goes and is tagged; 50 without it: held, nothing sent
select pg_temp.keep('t49', pg_temp.mail((select t49 from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_92"}'));
select engine_finish(e.client_id, e.id, e.locked_until, (pg_temp.kept('t49') ->> 'step_run_id')::bigint, 'done', 'p-2', null, null)
  from enrollments e where e.id = (select t49 from fx);
select is((select row(pg_temp.kept('t49') ->> 'go', pg_temp.tagged(k49, 'asked_92'), (select cardinality(tags) from contacts where id = k49))::text from fx),
  '(true,t,50)', 'a contact with 49 tags gets the message and the tag');
select is(pg_temp.mail((select t50 from fx), '{"channel":"email","purpose":"transactional","body":"Hi","tag":"asked_92"}') - 'until',
  '{"go": false, "reason": "TAGS_FULL", "decision": "hold", "fallback": "task"}'::jsonb, 'a contact with 50 tags is held (TAGS_FULL, a task)');
select is((select row((select count(*) from step_runs where enrollment_id = f.t50), (select count(*) from messages where contact_id = f.k50),
                      pg_temp.tagged(f.k50, 'asked_92'))::text from fx f),
  '(0,0,f)', 'and nothing is begun, sent or tagged');

select * from finish();
rollback;

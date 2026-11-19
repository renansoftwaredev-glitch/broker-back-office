begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions); every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(37);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant platform Phase 5 Task 12 (spec §8, §10; rulings T11-c, T1-a, T2-b, T3-b, T11-a, C-8): the board, the deadlines and my grant work,
-- each one set-based read of only what the caller reaches. Every date counts from now() (ruling T5-b). Fixtures (superuser; rolled
-- back): agency 1: O owner, A admin, S1 staff on workspace Wx (Xylo Farms) and on Ww (Willow Farms, archived at the end of the set-up),
-- S2 staff on Wy (Yew Mills) and, until the end of the set-up, on Wx too; both assigned to client F. U (5…) staff of agency 1 not assigned to F; P (7…) signed in, member of no agency. Agency 2: O2 owner of client G (Zinnia Foods, workspace Wg). Grants g1 to g13 state their deadlines at
-- 17:00 New York 3, 6, ... 39 days from today; gu states its day (20 days out) and no time; gfx is a fixture (test data), 50 days out.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('88888888-8888-8888-8888-888888888888'),
  ('55555555-5555-5555-5555-555555555555'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
  (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
          ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '88888888-8888-8888-8888-888888888888', 'staff'),
          ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
  on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('88888888-8888-8888-8888-888888888888')) v (u) where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'Xylo Farms'), ('F', 'Yew Mills'), ('F', 'Willow Farms'), ('G', 'Zinnia Foods')) v (c, n) on v.c = c.name;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || left(name, 1) from companies;

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from companies where name = 'Xylo Farms') as x, (select id from companies where name = 'Yew Mills') as y,
       (select id from companies where name = 'Zinnia Foods') as z, (select id from companies where name = 'Willow Farms') as w,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from contacts where first_name = 'cZ') as cz, (select id from contacts where first_name = 'cW') as cw;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.name(p_id bigint) returns text language sql stable as $$ select name from ids where id = p_id and name like 'app\_%' $$;
grant execute on function pg_temp.id(text), pg_temp.name(bigint) to authenticated, service_role;
create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(text, text) to authenticated;
-- ny(n) is 17:00 in New York n days after today there; d(n) that day
create function pg_temp.ny(p_days int) returns timestamptz language sql stable as $$
  select ((now() at time zone 'America/New_York')::date + p_days + time '17:00') at time zone 'America/New_York' $$;
create function pg_temp.d(p_days int) returns date language sql stable as $$ select (now() at time zone 'America/New_York')::date + p_days $$;
grant execute on function pg_temp.ny(int), pg_temp.d(int) to authenticated, service_role;
create function pg_temp.rec(p_id text, p jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.',
           'attachments', '[]'::jsonb) || p
$$;
create function pg_temp.stated(p_at timestamptz) returns jsonb language sql stable as $$
  select jsonb_build_object('close_at', to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'close_date', (p_at at time zone 'America/New_York')::date,
           'close_tz', 'America/New_York', 'close_time_basis', 'stated') $$;
grant execute on function pg_temp.rec(text, jsonb), pg_temp.stated(timestamptz) to service_role;
-- each reader's rows as the given user, as "kind:application" (and the milestone's kind), sorted
create function pg_temp.deadlines(p_user text, p_from interval, p_to interval) returns text[] language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return (select coalesce(array_agg(k order by k collate "C"), '{}')
          from public.grant_ops_deadlines((select f from fx), now() + p_from, now() + p_to) d,
               lateral (select d.kind || ':' || pg_temp.name(d.application_id) || coalesce(':' || d.milestone_kind, '') as k) l);
end $$;
create function pg_temp.work(p_user text) returns table (n bigint, kind text, application_id bigint, task_id bigint, overdue boolean) language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return query select row_number() over (), w.kind, w.application_id, w.task_id, w.overdue from public.grant_ops_my_work((select f from fx)) w;
end $$;
grant execute on function pg_temp.deadlines(text, interval, interval), pg_temp.work(text) to authenticated;
create function pg_temp.task(p_milestone text) returns bigint language sql stable as $$
  select task_id from grant_milestones where id = pg_temp.id(p_milestone) $$;
grant execute on function pg_temp.task(text) to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx,
  array['44444444-4444-4444-4444-444444444444', '88888888-8888-8888-8888-888888888888']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array['88888888-8888-8888-8888-888888888888']::uuid[]) from fx;
insert into ids select 'Ww', grant_workspace_create(f, w, cw, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'Wg', grant_workspace_create(g, z, cz, '{}'::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'g' || n, id from generate_series(1, 13) n, grant_opportunity_upsert(pg_temp.rec('g' || n, pg_temp.stated(pg_temp.ny(3 * n))));
insert into ids select 'gu', id from grant_opportunity_upsert(pg_temp.rec('gu', jsonb_build_object('close_date', pg_temp.d(20), 'close_time_basis', 'unknown')));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'gfx', id from grant_opportunity_upsert(pg_temp.rec('gfx', pg_temp.stated(pg_temp.ny(50))
  || '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant gfx"}'));
select set_config('app.grants_seed', '', true);

-- applications: s1 to s13 and su in Wx; aw in Ww; ay and afx in Wy; ag in Wg
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_s' || n, grant_application_start(pg_temp.id('Wx'), pg_temp.id('g' || n)) from generate_series(1, 13) n;
insert into ids select 'app_su', grant_application_start(pg_temp.id('Wx'), pg_temp.id('gu'));
insert into ids select 'app_aw', grant_application_start(pg_temp.id('Ww'), pg_temp.id('g1'));
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
insert into ids select 'app_ay', grant_application_start(pg_temp.id('Wy'), pg_temp.id('g1'));
insert into ids select 'app_afx', grant_application_start(pg_temp.id('Wy'), pg_temp.id('gfx'));
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'app_ag', grant_application_start(pg_temp.id('Wg'), pg_temp.id('g1'));
-- leads: A leads s1, S1 leads s2 and aw
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_application_lead_set(pg_temp.id('app_s1'), '33333333-3333-3333-3333-333333333333');
select grant_application_lead_set(pg_temp.id(a), '44444444-4444-4444-4444-444444444444') from unnest(array['app_s2', 'app_aw']) a;

-- milestones on s1: one 2 days overdue, one due in 5 days, one due tomorrow and done (S1's), one due in 4 days (A's); on s10, which is
-- submitted below, a planned kind due in 2 days (left out after the submission, ruling T11-a) and a funder follow-up due in 3 days (S1's);
-- on s2 one due in 2 days for S2, who is then taken off Wx; on ay one due in 3 days (S2's)
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'm_' || v.n, grant_milestone_add(pg_temp.id(v.app), v.kind, now() + v.due, 'America/New_York', v.who::uuid)
  from (values ('over', 'app_s1', 'client_documents', interval '-2 days', '44444444-4444-4444-4444-444444444444'),
               ('soon', 'app_s1', 'internal', interval '5 days', '44444444-4444-4444-4444-444444444444'),
               ('done', 'app_s1', 'client_approval', interval '1 day', '44444444-4444-4444-4444-444444444444'),
               ('a', 'app_s1', 'submit_by', interval '4 days', '33333333-3333-3333-3333-333333333333'),
               ('after', 'app_s10', 'internal', interval '2 days', '44444444-4444-4444-4444-444444444444'),
               ('follow', 'app_s10', 'follow_up', interval '3 days', '44444444-4444-4444-4444-444444444444'),
               ('x2', 'app_s2', 'internal', interval '2 days', '88888888-8888-8888-8888-888888888888'),
               ('w', 'app_aw', 'internal', interval '2 days', '44444444-4444-4444-4444-444444444444')) v (n, app, kind, due, who);
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
insert into ids select 'm_y', grant_milestone_add(pg_temp.id('app_ay'), 'internal', now() + interval '3 days', 'America/New_York',
  '88888888-8888-8888-8888-888888888888');
-- the checklist of s1: two required items, one waived, and one optional
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'i_' || v.n, grant_package_item_add(pg_temp.id('app_s1'), v.title, 'other', v.required)
  from (values ('a', 'Project budget', true), ('b', 'Business license', true), ('c', 'Letter of support', false)) v (n, title, required);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_package_item_waive(pg_temp.id('i_b'), 'The funder does not ask for it from farms.');
-- S2 is taken off Wx and still reaches the client account (Review Focus 5)
select grant_workspace_staff_set(pg_temp.id('Wx'), array['44444444-4444-4444-4444-444444444444']::uuid[]);
reset role;
update tasks set done_at = now() where id = pg_temp.task('m_done');

-- the final files of s6, s13 (withdrawn below) and aw, each registered and waiting for the agency's approval
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, 'business_document', v.name, 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid()
  from fx, lateral (values (x, 'x-six-1.pdf'), (x, 'x-thirteen-1.pdf'), (w, 'w-aw-1.pdf')) v (company, name);
insert into ids select 'd_' || regexp_replace(file_name, '-1.pdf$', ''), id from vault_documents;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select f, d.company_id, case when d.company_id = fx.x then pg_temp.id('Wx') else pg_temp.id('Ww') end, d.id, 'other' from fx, vault_documents d;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'v_' || v.a, grant_version_begin(pg_temp.id('app_' || v.a), pg_temp.id('d_' || v.d), 'outside_upload', null)
  from (values ('s6', 'x-six'), ('s13', 'x-thirteen'), ('aw', 'w-aw')) v (a, d);
reset role;
set local role service_role;
select grant_version_fingerprint_set(pg_temp.id('v_' || a), repeat('a', 64), 100) from unnest(array['s6', 's13', 'aw']) a;
reset role;

-- the 13 stages, one per application s1 to s13, set past every trigger, as a fixture; s6 is prepared outside the platform
set local session_replication_role = replica;
update grant_applications a set stage = v.stage, prep_track = case when v.n = 6 then 'outside' end
from (select n::int, s from unnest(array['discovered', 'eligibility_review', 'client_information_needed', 'strategy_in_progress', 'strategy_approval',
                                          'drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined', 'withdrawn'])
        with ordinality v (s, n)) v (n, stage)
where a.id = pg_temp.id('app_s' || v.n);
set local session_replication_role = origin;

-- Ww is archived: its customer is no longer worked on (the daily reminders skip it too)
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_workspace_archive(pg_temp.id('Ww'));
reset role;

-- ---------------------------------------------------------------- who may call them

select is(
  (select array_agg(array[has_function_privilege('anon', f, 'execute'), has_function_privilege('authenticated', f, 'execute'),
                          (select p.prosecdef from pg_proc p where p.oid = f::regprocedure),
                          (select p.proconfig = array['search_path=""'] from pg_proc p where p.oid = f::regprocedure)] order by f)
   from unnest(array['public.grant_ops_board(bigint)', 'public.grant_ops_deadlines(bigint, timestamptz, timestamptz)', 'public.grant_ops_my_work(bigint)']) f),
  array[array[false, true, true, true], array[false, true, true, true], array[false, true, true, true]],
  'members (not anon) call the three readers: definers with an empty search path that answer only for what the caller reaches (below)');

-- ---------------------------------------------------------------- the board

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_ops_board((select f from fx))), 16::bigint, 'the owner sees every application of the client');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_ops_board((select f from fx))), 16::bigint, 'an admin sees every application of the client');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select array[count(*), count(*) filter (where b.workspace_id = pg_temp.id('Wx'))] from grant_ops_board((select f from fx)) b),
  array[14, 14]::bigint[], 'staff see only the workspace they are assigned to');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is((select array_agg(n order by n collate "C") from grant_ops_board((select f from fx)) b, lateral (select pg_temp.name(b.application_id) as n) l),
  array['app_afx', 'app_ay'], 'staff taken off a workspace see only the one they are still on');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_ops_board((select f from fx))), 0::bigint, 'a member of another agency sees nothing');
-- stage 2 (T12 M8): staff of the agency not assigned to the client, and a signed-in person of no agency (the nearest a partner comes)
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_ops_board((select f from fx))) + (select count(*) from pg_temp.work('55555555-5555-5555-5555-555555555555')),
  0::bigint, 'unassigned staff of the agency see no card and no work');
select is(pg_temp.deadlines('55555555-5555-5555-5555-555555555555', '-10 days', '60 days'), '{}'::text[], 'nor any date');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_ops_board((select f from fx))) + (select count(*) from pg_temp.work('77777777-7777-7777-7777-777777777777')),
  0::bigint, 'a signed-in person of no agency (a partner) sees no card and no work');
select is(pg_temp.deadlines('77777777-7777-7777-7777-777777777777', '-10 days', '60 days'), '{}'::text[], 'nor any date');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
create temp table b as select * from grant_ops_board((select f from fx));
select is((select array_agg(b.column_key order by substr(pg_temp.name(b.application_id), 6)::int) from b where pg_temp.name(b.application_id) ~ '^app_s\d+$'),
  array['finding', 'finding', 'finding', 'strategy', 'strategy', 'writing', 'writing', 'client_review', 'ready', 'submitted', 'decided', 'decided', 'withdrawn'],
  'the 13 stages map to the 7 columns of the board, withdrawn on its own');
select is((select array[b.company, b.grant_title, b.stage] from b where b.application_id = pg_temp.id('app_s1')),
  array['Xylo Farms', 'Rural business grant g1', 'discovered'], 'a card names the customer, the grant and its stage');
select ok((select b.close_at = pg_temp.ny(3) and b.close_tz = 'America/New_York' and b.close_date = pg_temp.d(3) and b.close_basis = 'stated'
           from b where b.application_id = pg_temp.id('app_s1')), 'a stated deadline keeps its instant and its zone (ruling T2-b)');
select ok((select b.close_at is null and b.close_tz is null and b.close_date = pg_temp.d(20) and b.close_basis = 'unknown'
           from b where b.application_id = pg_temp.id('app_su')), 'a deadline with no stated time has its day only, basis unknown');
select is((select array[b.next_milestone_kind, (b.next_milestone_due_at = (select t.due_at from tasks t where t.id = pg_temp.task('m_over')))::text, b.next_milestone_tz]
           from b where b.application_id = pg_temp.id('app_s1')),
  array['client_documents', 'true', 'America/New_York'], 'the next milestone is the earliest open one, an overdue one included');
select is((select b.next_milestone_kind from b where b.application_id = pg_temp.id('app_s10')), 'follow_up',
  'after the submission a planned milestone is no longer next; a follow-up is (ruling T11-a)');
select is((select array[b.checklist_required, b.checklist_ready] from b where b.application_id = pg_temp.id('app_s1')), array[2, 1],
  'the checklist counts required items, ready meaning accepted or waived');
select is((select array_agg(pg_temp.name(b.application_id)) from b where b.test_data), array['app_afx'], 'only the fixture grant''s card is test data');
select is((select array_agg(n order by n collate "C") from b, lateral (select pg_temp.name(b.application_id) || ':' || b.lead_user_id as n) l where b.lead_user_id is not null),
  array['app_s1:33333333-3333-3333-3333-333333333333', 'app_s2:44444444-4444-4444-4444-444444444444'], 'each card has its lead');

-- ---------------------------------------------------------------- the deadlines

select is(pg_temp.deadlines('11111111-1111-1111-1111-111111111111', '0', '10 days'),
  array['deadline:app_ay', 'deadline:app_s1', 'deadline:app_s2', 'deadline:app_s3', 'milestone:app_ay:internal', 'milestone:app_s10:follow_up',
        'milestone:app_s1:client_approval', 'milestone:app_s1:internal', 'milestone:app_s1:submit_by', 'milestone:app_s2:internal'],
  'the next 10 days: funder deadlines and milestones in the window only, not the planned one after a submission');
select is(pg_temp.deadlines('11111111-1111-1111-1111-111111111111', '10 days', '60 days'),
  array['deadline:app_afx', 'deadline:app_s4', 'deadline:app_s5', 'deadline:app_s6', 'deadline:app_s7', 'deadline:app_s8', 'deadline:app_s9',
        'deadline:app_su'],
  'later deadlines, a day with no time included; none of an application submitted, decided or withdrawn');
select is(pg_temp.deadlines('44444444-4444-4444-4444-444444444444', '0', '10 days'),
  array['deadline:app_s1', 'deadline:app_s2', 'deadline:app_s3', 'milestone:app_s10:follow_up', 'milestone:app_s1:client_approval',
        'milestone:app_s1:internal', 'milestone:app_s1:submit_by', 'milestone:app_s2:internal'],
  'staff see only their workspace''s deadlines');
select is(pg_temp.deadlines('88888888-8888-8888-8888-888888888888', '0', '10 days'), array['deadline:app_ay', 'milestone:app_ay:internal'],
  'staff taken off a workspace no longer see its dates');
select is(pg_temp.deadlines('22222222-2222-2222-2222-222222222222', '0', '60 days'), '{}'::text[], 'a member of another agency sees no dates');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select array_agg(d.done::text || ':' || coalesce(d.at = (select t.due_at from tasks t where t.id = pg_temp.task('m_done')), false)::text)
           from public.grant_ops_deadlines((select f from fx), now(), now() + interval '10 days') d
           where d.application_id = pg_temp.id('app_s1') and d.milestone_kind = 'client_approval'),
  array['true:true'], 'a milestone done early is listed as done, at its due time');

-- ---------------------------------------------------------------- my grant work

select is((select array_agg(w.task_id order by w.n) from pg_temp.work('44444444-4444-4444-4444-444444444444') w where w.kind = 'task'),
  array[pg_temp.task('m_over'), pg_temp.task('m_follow'), pg_temp.task('m_soon')], 'my open milestone tasks, overdue first, then by due time');
select is((select array_agg(w.overdue order by w.n) from pg_temp.work('44444444-4444-4444-4444-444444444444') w where w.kind = 'task'),
  array[true, false, false], 'the overdue one says so');
select is((select array_agg(w.kind || ':' || pg_temp.name(w.application_id) order by w.n) from pg_temp.work('44444444-4444-4444-4444-444444444444') w where w.kind <> 'task'),
  array['lead:app_s2'], 'the applications I lead; no approvals wait on staff');
select is((select array_agg(w.kind || ':' || pg_temp.name(w.application_id) order by w.kind) from pg_temp.work('33333333-3333-3333-3333-333333333333') w),
  array['approval:app_s6', 'lead:app_s1', 'task:app_s1'], 'an admin: their task, the application they lead and the version waiting for the agency''s approval');
select is((select count(*) from pg_temp.work('33333333-3333-3333-3333-333333333333') w where w.application_id = pg_temp.id('app_s13')), 0::bigint,
  'a version of a withdrawn application waits for no one (the application page offers no approval there)');
select is((select count(*) from pg_temp.work('44444444-4444-4444-4444-444444444444') w where w.application_id = pg_temp.id('app_aw'))
          + (select count(*) from pg_temp.work('33333333-3333-3333-3333-333333333333') w where w.application_id = pg_temp.id('app_aw'))
          + (select count(*) from b where b.application_id = pg_temp.id('app_aw'))
          + (select count(*) from unnest(pg_temp.deadlines('11111111-1111-1111-1111-111111111111', '-10 days', '60 days')) k where k like '%app\_aw%'),
  0::bigint, 'an archived customer''s task, lead, waiting version, card and dates are left out (as the daily reminders skip it)');
select is((select array_agg(w.task_id) from pg_temp.work('88888888-8888-8888-8888-888888888888') w), array[pg_temp.task('m_y')],
  'staff taken off a workspace no longer see its tasks here, though the CRM task is still theirs');
select is((select count(*) from pg_temp.work('22222222-2222-2222-2222-222222222222')), 0::bigint, 'a member of another agency has no work here');
select is((select count(*) from pg_temp.work('11111111-1111-1111-1111-111111111111') w where w.kind <> 'approval'), 0::bigint,
  'the owner has no task and leads nothing');

-- the lead rows leave out a declined, withdrawn or closed-out application (stage 2, T12 M8)
reset role;
update grant_applications set lead_user_id = '44444444-4444-4444-4444-444444444444'
  where id in (pg_temp.id('app_s11'), pg_temp.id('app_s12'), pg_temp.id('app_s13'));
set local role authenticated;
select is((select array_agg(w.kind || ':' || pg_temp.name(w.application_id) order by pg_temp.name(w.application_id) collate "C")
           from pg_temp.work('44444444-4444-4444-4444-444444444444') w where w.kind = 'lead'),
  array['lead:app_s11', 'lead:app_s2'], 'an award not closed out is still the lead''s work; a declined or withdrawn application is not');
reset role;
insert into grant_closeouts (client_id, workspace_id, application_id, closed_out_on, test_data)
  select f, pg_temp.id('Wx'), pg_temp.id('app_s11'), current_date, false from fx;
set local role authenticated;
select is((select array_agg(w.kind || ':' || pg_temp.name(w.application_id)) from pg_temp.work('44444444-4444-4444-4444-444444444444') w where w.kind = 'lead'),
  array['lead:app_s2'], 'nor is it once the award is closed out');

-- ---------------------------------------------------------------- a lead who no longer reaches the workspace (ruling T1-a)

reset role;
update agency_members set role = 'staff' where user_id = '33333333-3333-3333-3333-333333333333';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select b.lead_user_id from grant_ops_board((select f from fx)) b where b.application_id = pg_temp.id('app_s1')), null::uuid,
  'a lead who no longer reaches the workspace shows as no lead');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(109);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6a-1 (lead engine spec rev 8 "Data", "RLS"; EN416, EN419, EN428 C1, C7, C9, C12, C29, C30): the outreach tables and their
-- access rules, the run moves, lead decisions, the single block writer, erasure, the state settings and Trifecta's own open map data.
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account,
-- client B, a client account, and client X, an ai-agency account that is not an own account. Agency 2 is another agency: client C, its own ai-agency account. M owner, D admin, S staff assigned to A,
-- U staff with no assignment (agency 1); M2 owner of agency 2. Areas, businesses and licences are made up; Texas appears only as a
-- state setting and an area's state (EN416).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version)
  select a.id, v.n, v.p, case when v.p is null then null else 1 end from agencies a
  join (values ('agency-1', 'A', 'ai-agency'), ('agency-1', 'B', null), ('agency-1', 'X', 'ai-agency'), ('agency-2', 'C', 'ai-agency')) v (an, n, p) on v.an = a.name;
insert into client_plans (client_id, internal) select id, name in ('A', 'C') from clients
  on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into companies (client_id, name, domain) select id, 'Lumen Plumbing', 'lumen.example' from clients where name in ('A', 'B', 'C');
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'business_document', 'registration-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients where name in ('A', 'C');
insert into private.place_records (source, source_id, release, area, name, state, postal, phone_e164)
  values ('overture', 'gers-1', '2026-10-21.0', 'area-1', 'Lumen Plumbing', 'GA', '30000', '+12125550199');

create temp table fx as
select
  (select id from clients where name = 'A') as a,
  (select id from clients where name = 'B') as b,
  (select id from clients where name = 'C') as c,
  (select id from clients where name = 'X') as x,
  (select id from agencies where name = 'agency-1') as agency1,
  (select id from agencies where name = 'agency-2') as agency2,
  (select id from private.place_records where source_id = 'gers-1') as place,
  private.outbound_seen_hash('name_postal', 'Lumen Plumbing|30000') as name_postal_hash,
  (select d.id from vault_documents d join clients k on k.id = d.client_id where k.name = 'A') as doc_a,
  (select d.id from vault_documents d join clients k on k.id = d.client_id where k.name = 'C') as doc_c,
  private.outbound_seen_hash('domain', 'LUMEN.example.') as lumen_hash;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
-- the lead engine tables that show the current role at least one row of p_client
create function pg_temp.tables_with(p_client bigint) returns text language sql as $$
  select concat_ws(',',
    case when exists (select 1 from public.outbound_runs where client_id = p_client) then 'runs' end,
    case when exists (select 1 from public.outbound_leads where client_id = p_client) then 'leads' end,
    case when exists (select 1 from public.lead_facts where client_id = p_client) then 'facts' end,
    case when exists (select 1 from public.lead_signals where client_id = p_client) then 'signals' end,
    case when exists (select 1 from public.outbound_seen where client_id = p_client) then 'seen' end);
$$;
-- a lead of a run, as the finding pipeline (R6a-5) will write it
create function pg_temp.lead(p_k text, p_run text, p_state text, p_email text) returns void language sql as $$
  with l as (
    insert into public.outbound_leads (client_id, run_id, company_id, state, email)
    select r.client_id, r.id, (select k.id from public.companies k where k.client_id = r.client_id), p_state, p_email
    from public.outbound_runs r where r.id = pg_temp.id(p_run)
    returning id)
  insert into ids select p_k, id from l;
$$;
-- every (from, to) pair as the current claims' member meets it: 'ok' or the code it is refused with; a move that works is rolled back
create function pg_temp.move_matrix(p_run bigint) returns text language plpgsql as $$
declare
  v_from text;
  v_to text;
  v_code text;
  v_out text[] := '{}';
begin
  foreach v_from in array array['draft', 'review', 'running', 'paused', 'done'] loop
    foreach v_to in array array['draft', 'review', 'running', 'paused', 'done'] loop
      begin
        update public.outbound_runs set status = v_from, paused_reason = null where id = p_run;
        perform public.outbound_run_move((select client_id from public.outbound_runs where id = p_run), p_run, v_to);
        raise exception 'moved' using errcode = 'P0099';
      exception when others then
        v_code := case sqlstate when 'P0099' then 'ok' else sqlstate end;
      end;
      v_out := v_out || (v_from || '>' || v_to || ':' || v_code);
    end loop;
  end loop;
  return array_to_string(v_out, ',');
end $$;

-- ---------------------------------------------------------------- catalog
select is(
  (select count(*) from unnest(array['private.platform_settings', 'private.place_records', 'private.licence_records', 'private.outreach_blocks']) t,
                        unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'select,insert,update,delete')),
  0::bigint, 'the platform tables (settings, open map data, licence files, blocks) have no API grant');
select is(
  (select count(*) from unnest(array['private.email_canonical(text)', 'private.free_mail_domains()', 'private.outreach_block_write(text, bigint, text, text, text)',
                                     'private.outreach_blocked(bigint, text, text, text)', 'private.outbound_start_problems(bigint, bigint)',
                                     'private.outbound_seen_hash(text, text)']) f,
                        unnest(array['anon', 'authenticated', 'service_role']) r
   where has_function_privilege(r, f, 'execute')),
  0::bigint, 'the private outreach helpers are executable by no API role');
select is(
  (select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ',' || has_function_privilege('authenticated', p.oid, 'execute')
                    || ',' || p.prosecdef || ',' || coalesce(p.proconfig @> array['search_path=""'], false) order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('outbound_block_add', 'outbound_lead_decide', 'outbound_lead_erase', 'outbound_run_move', 'outbound_run_save', 'place_records_for_area',
                       'state_setting_save')),
  array['outbound_block_add:false,true,true,true', 'outbound_lead_decide:false,true,true,true', 'outbound_lead_erase:false,true,true,true',
        'outbound_run_move:false,true,true,true', 'outbound_run_save:false,true,true,true', 'place_records_for_area:false,true,true,true',
        'state_setting_save:false,true,true,true'],
  'the people''s functions: one each, members only, security definer with an empty search_path');
select is(has_column_privilege('authenticated', 'public.messaging_settings', 'state_settings', 'insert')
          or has_column_privilege('authenticated', 'public.messaging_settings', 'state_settings', 'update'),
  false, 'state_settings has no authenticated column grant (EN428 C7)');

select is(
  (select array_agg(has_function_privilege(r, p.oid, 'execute') order by r) || array[bool_and(p.prosecdef), bool_and(coalesce(p.proconfig @> array['search_path=""'], false))]
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r where p.oid = to_regprocedure('public.platform_owner_set(bigint)')),
  array[false, false, true, true, true], 'platform_owner_set is the service role''s only, security definer with an empty search_path (EN434)');
set local role service_role;
select lives_ok($$ select public.platform_owner_set((select agency2 from fx)) $$, 'the service role names the platform owner');
reset role;
select is((select own_agency_id from private.platform_settings), (select agency2 from fx), 'and the setting holds it');
set local role service_role;
select lives_ok($$ select public.platform_owner_set((select agency1 from fx)) $$, 'and names Trifecta''s agency again');
reset role;

-- ---------------------------------------------------------------- one canonical form and one free-mail list (EN428 C9)
-- tests/unit/outreach/parity.test.ts reads the two JSON literals below and compares them with tests/fixtures/outreach/*.json.
select is(private.free_mail_domains(),
  (select array_agg(d order by n) from jsonb_array_elements_text($free_mail$["gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "aol.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com", "mac.com", "comcast.net", "att.net", "sbcglobal.net", "bellsouth.net", "verizon.net", "cox.net", "charter.net", "earthlink.net", "proton.me", "protonmail.com", "gmx.com", "zohomail.com"]$free_mail$::jsonb) with ordinality t (d, n)),
  'private.free_mail_domains() is free-mail.json''s list, in order');
select is(
  (select count(*) from jsonb_array_elements($addresses$[{"input": "Joe@Example.COM.", "canonical": "joe@example.com"}, {"input": "  joe@example.com  ", "canonical": "joe@example.com"}, {"input": "\tJoe+Quotes@Acme-Plumbing.COM.\n", "canonical": "joe+quotes@acme-plumbing.com"}, {"input": "first.last@sub.example.org", "canonical": "first.last@sub.example.org"}, {"input": "OFFICE@EXAMPLE.NET", "canonical": "office@example.net"}, {"input": "Acme-Plumbing.example.", "canonical": "acme-plumbing.example"}, {"input": "joe@example.com. ", "canonical": "joe@example.com"}, {"input": "\u00a0Joe@Example.com\u00a0", "canonical": "joe@example.com"}, {"input": "\u3000Ana@Example.org\u2003", "canonical": "ana@example.org"}, {"input": "\ufeffBo@Example.org\u202f", "canonical": "bo@example.org"}, {"input": "JOS\u00c9@EXAMPLE.COM", "canonical": "jos\u00e9@example.com"}, {"input": "   ", "canonical": null}]$addresses$::jsonb) a
   where private.email_canonical(a ->> 'input') is distinct from a ->> 'canonical'),
  0::bigint, 'private.email_canonical gives addresses.json''s canonical form (lower case, trimmed, no trailing dot)');

-- ---------------------------------------------------------------- saving runs
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outbound_run_save((select b from fx), '{"kind":"prospecting"}'::jsonb) $$, 'OB001', null,
  'a prospecting run in a client account is refused (OB001)');
select lives_ok($$ insert into ids select 'run', public.outbound_run_save((select a from fx),
    '{"kind": "prospecting", "name": "Pilot", "trades": ["hvac", "plumbing"], "sources": ["overture", "state_record"], "weekly_target": 36,
      "coverage_plan": {"areas": [{"key": "area-1", "name": "Area One", "state": "GA"}], "current": 0}}') $$,
  'the owner saves a prospecting run in Trifecta''s own account');
select is(
  (select array[kind, name, status, min_strength::text, email_mode, created_by::text, array_to_string(trades, ','), coverage_plan -> 'areas' -> 0 ->> 'key']
   from outbound_runs where id = pg_temp.id('run')),
  array['prospecting', 'Pilot', 'draft', '3', 'by_hand', '11111111-1111-1111-1111-111111111111', 'hvac,plumbing', 'area-1'],
  'a new run is a draft in the saver''s name, minimum strength 3 and by-hand email by default');
select throws_ok($$ select public.outbound_run_save((select a from fx),
    '{"kind": "prospecting", "name": "Texas", "coverage_plan": {"areas": [{"key": "area-tx", "name": "Area TX", "state": "TX"}], "current": 0}}') $$,
  'OB017', null, 'a Texas area is refused while the Texas setting is off (EN416)');
select throws_ok($$ select public.outbound_run_save((select x from fx), '{"kind": "prospecting", "name": "X"}') $$, 'OB001', null,
  'nor does an ai-agency account of Trifecta''s agency that is not an own account');
select throws_ok($$ select public.outbound_run_save((select a from fx),
    '{"kind": "prospecting", "name": "Bad", "coverage_plan": {"areas": [{"key": "area-1", "name": "Area One", "state": "Georgia"}], "current": 0}}') $$,
  '22023', null, 'an area needs a two-letter state');
select throws_ok($$ select public.outbound_run_save((select a from fx),
    '{"kind": "prospecting", "name": "Bad", "coverage_plan": {"areas": [{"key": "area-1", "name": "Area One", "state": "GA"}], "current": "x"}}') $$,
  '22023', null, 'the current area is a number');
select throws_ok($$ select public.outbound_run_save((select a from fx),
    '{"kind": "prospecting", "name": "Bad", "coverage_plan": {"areas": [{"key": "area-1", "name": "Area One", "state": "GA"}], "current": 99}}') $$,
  '22023', null, 'and one of the plan''s areas');
select throws_ok($$ select public.outbound_run_save((select a from fx),
    '{"kind": "prospecting", "name": "Reviewed", "reviewers": ["22222222-2222-2222-2222-222222222222"]}') $$,
  'CR038', null, 'a reviewer must work on the client');
select throws_ok($$ select public.outbound_run_save((select b from fx), '{"kind": "winback", "name": "Win back"}') $$, 'PL001', null,
  'a win-back run needs the campaigns module');
select lives_ok($$ insert into ids select 'winback', public.outbound_run_save((select a from fx), '{"kind": "winback", "name": "Win back"}') $$,
  'a win-back run is saved where campaigns are on');

reset role;
update outbound_runs set coverage_plan = coverage_plan || '{"current": 1}' where id = pg_temp.id('run'); -- as the finding pipeline moves on
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$ select public.outbound_run_save((select a from fx), jsonb_build_object('id', pg_temp.id('run'), 'kind', 'prospecting', 'name', 'Pilot two',
    'trades', array['hvac'], 'coverage_plan', '{"areas": [{"key": "area-1", "name": "Area One", "state": "GA"}]}'::jsonb)) $$,
  'assigned staff edit a draft run');
select is((select name || ':' || array_to_string(trades, ',') || ':' || (coverage_plan ->> 'current') from outbound_runs where id = pg_temp.id('run')), 'Pilot two:hvac:1',
  'the save replaces the run''s settings and keeps the plan''s current area');

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.outbound_run_save((select a from fx), '{"kind": "prospecting", "name": "x"}') $$, '42501', null,
  'staff not assigned to the client cannot save a run');

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.outbound_run_save((select c from fx), '{"kind": "prospecting", "name": "Theirs"}') $$, 'OB001', null,
  'another agency''s own account does not prospect: Trifecta''s own account only (OB001, EN434)');
select throws_ok($$ select public.outbound_run_save((select a from fx), '{"kind": "prospecting", "name": "x"}') $$, '42501', null,
  'nobody saves a run in another agency''s client');

-- ---------------------------------------------------------------- moving runs (EN429: OB002-OB005)
reset role;
-- client B's win-back run, as a plan with campaigns would let it be saved
with r as (insert into outbound_runs (client_id, kind, name) select b, 'winback', 'Theirs' from fx returning id) insert into ids select 'run_b', id from r;
-- client C's run (another agency's own account; written as the service role would, since OB001 refuses it its own save)
with r as (insert into outbound_runs (client_id, kind, name) select c, 'prospecting', 'Theirs' from fx returning id) insert into ids select 'run_c', id from r;
with r as (insert into outbound_runs (client_id, kind, name) select a, 'prospecting', 'Matrix' from fx returning id) insert into ids select 'matrix', id from r;
select pg_temp.lead('check1', 'run', 'check', 'joe@lumen.example');
select pg_temp.lead('check2', 'run', 'check', null);
select pg_temp.lead('ready', 'run', 'ready', 'pat@lumen.example');
select pg_temp.lead('sent', 'run', 'contacted', 'sam@lumen.example');
select pg_temp.lead('erase', 'run', 'ready', 'Pat.Doe@Lumen.example');
select pg_temp.lead('lead_b', 'run_b', 'ready', null);
select pg_temp.lead('lead_c', 'run_c', 'ready', null);
select pg_temp.lead('from_place', 'run', 'ready', null);
update outbound_leads set place_record_ids = array[(select place from fx)] where id = pg_temp.id('from_place');
insert into lead_facts (client_id, lead_id, kind, value, source_kind)
  select client_id, id, 'site', '{"label": "Site", "value": "lumen.example"}', 'site' from outbound_leads where id in (pg_temp.id('erase'), pg_temp.id('lead_b'), pg_temp.id('lead_c'));
insert into lead_signals (client_id, lead_id, kind, strength)
  select client_id, id, 'no_booking', 3 from outbound_leads where id in (pg_temp.id('check1'), pg_temp.id('lead_b'), pg_temp.id('lead_c'));
insert into outbound_seen (client_id, key_kind, key_hash, lead_id, reason, note)
  select client_id, 'name_postal', private.outbound_seen_hash('name_postal', 'seen ' || id), id, 'other', 'Asked us by phone'
  from outbound_leads where id in (pg_temp.id('erase'), pg_temp.id('lead_b'), pg_temp.id('lead_c'));
insert into outbound_runs (client_id, kind, name, status, coverage_plan)
  select a, 'prospecting', 'Texas', 'review', '{"areas": [{"key": "area-tx", "name": "Area TX", "state": "TX"}], "current": 0}' from fx;
insert into ids select 'texas', id from outbound_runs where name = 'Texas';

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'review') $$, 'assigned staff send a draft to Review');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'CR007', null, 'staff cannot Start a run');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('winback'), 'running') $$, 'OB002', null, 'a draft cannot skip Review');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'OB003', null,
  'Start waits until Check these is empty');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('check1'), 'keep', null, null, null, null) $$, 'assigned staff keep a flagged lead');
select is((select state || ':' || decided_by from outbound_leads where id = pg_temp.id('check1')), 'kept:44444444-4444-4444-4444-444444444444',
  'a kept lead goes on, in the decider''s name');
select lives_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('check2'), 'keep', null, null, ' State board ', 'PL-1234') $$,
  'staff keep a flagged lead after checking its licence');
select is((select string_agg(kind || ':' || source_kind || ':' || recorded_by || ':' || value::text, ';') from lead_facts where lead_id = pg_temp.id('check2')),
  'licence:person:44444444-4444-4444-4444-444444444444:{"board": "State board", "label": "Licence", "number": "PL-1234"}',
  'the checked licence is a fact sourced to the person (Screen decision 11)');

reset role;
create or replace function private.outbound_start_problems(p_client bigint, p_run bigint) returns text[]
language sql stable set search_path = '' as $$ select '{postal_address}'::text[] $$;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'OB004', null,
  'Start is refused while lane 1''s start problems are not empty (EN428 C12)');
reset role;
create or replace function private.outbound_start_problems(p_client bigint, p_run bigint) returns text[]
language sql stable set search_path = '' as $$ select '{}'::text[] $$;
select is(private.outbound_start_problems((select a from fx), pg_temp.id('run')), '{}'::text[], 'start problems empty until lane 1 fills it');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'the owner presses Start');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'paused') $$, 'CR007', null, 'staff cannot pause a running run');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'done') $$, 'CR007', null, 'nor stop it');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'paused') $$, 'and pauses');
select is((select status || ':' || paused_reason from outbound_runs where id = pg_temp.id('run')), 'paused:manual', 'a person''s pause has its reason');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'CR007', null, 'staff cannot resume a run');
select throws_ok($$ select public.outbound_run_save((select a from fx), jsonb_build_object('id', pg_temp.id('run'), 'name', 'x')) $$, 'CR007', null,
  'staff cannot change a run that has started');

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'an admin resumes');
select is((select status || ':' || coalesce(paused_reason, 'none') from outbound_runs where id = pg_temp.id('run')), 'running:none', 'resuming clears the reason');
select lives_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'done') $$, 'an admin stops the run');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('run'), 'running') $$, 'OB005', null, 'a finished run never moves again');
select throws_ok($$ select public.outbound_run_save((select a from fx), jsonb_build_object('id', pg_temp.id('run'), 'name', 'x')) $$, 'OB005', null,
  'nor is it changed');
select throws_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('texas'), 'running') $$, 'OB017', null,
  'a run with a Texas area does not start while the Texas setting is off');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move_matrix(pg_temp.id('matrix')),
  'draft>draft:OB002,draft>review:ok,draft>running:OB002,draft>paused:OB002,draft>done:OB002,'
  || 'review>draft:ok,review>review:OB002,review>running:ok,review>paused:OB002,review>done:OB002,'
  || 'running>draft:OB002,running>review:OB002,running>running:OB002,running>paused:ok,running>done:ok,'
  || 'paused>draft:OB002,paused>review:OB002,paused>running:ok,paused>paused:OB002,paused>done:ok,'
  || 'done>draft:OB005,done>review:OB005,done>running:OB005,done>paused:OB005,done>done:OB005',
  'the owner''s moves follow the diagram exactly: every other move is OB002, and a finished run never moves (OB005)');
set local role authenticated;

-- ---------------------------------------------------------------- state settings (EN416, EN419, EN428 C1, C7)
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ update public.messaging_settings set state_settings = '{"texas_prospecting":true}' where client_id = (select a from fx) $$, '42501', null,
  'state settings are never written directly');
select throws_ok($$ select public.state_setting_save((select a from fx), 'texas_prospecting', true, null) $$, '22023', null,
  'turning a state setting on needs the document');
select throws_ok($$ select public.state_setting_save((select a from fx), 'texas_prospecting', true, (select doc_c from fx)) $$, '22023', null,
  'a document of another client is not this client''s proof');
select throws_ok($$ select public.state_setting_save((select a from fx), 'ohio_prospecting', true, (select doc_a from fx)) $$, '22023', null,
  'only the two state settings exist');

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.state_setting_save((select a from fx), 'texas_prospecting', true, (select doc_a from fx)) $$, 'CR007', null,
  'an admin cannot change a state setting: owners only');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.state_setting_save((select a from fx), 'texas_prospecting', true, (select doc_a from fx)) $$,
  'the owner turns Texas on with the registration attached');
select is((select state_settings from messaging_settings where client_id = (select a from fx)),
  jsonb_build_object('texas_prospecting', true, 'florida_sales_calls', false, 'documents', jsonb_build_object('texas_prospecting', (select doc_a from fx))),
  'Texas is on, with its document');
select lives_ok($$ select public.outbound_run_move((select a from fx), pg_temp.id('texas'), 'running') $$, 'with the setting on, a Texas run starts');
select lives_ok($$ select public.state_setting_save((select a from fx), 'texas_prospecting', false, null) $$, 'the owner turns Texas off again');
select lives_ok($$ select public.state_setting_save((select a from fx), 'florida_sales_calls', true, (select doc_a from fx)) $$,
  'and Florida sales calls on with counsel''s letter');
select is((select state_settings from messaging_settings where client_id = (select a from fx)),
  jsonb_build_object('texas_prospecting', false, 'florida_sales_calls', true, 'documents', jsonb_build_object('florida_sales_calls', (select doc_a from fx))),
  'a setting turned off drops its document');

-- ---------------------------------------------------------------- lead decisions (Screen decisions 11 and 13)
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('ready'), 'skip', 'weak_finding', null, null, null) $$,
  'assigned staff skip a lead with a reason');
select is(
  (select l.state || ':' || s.key_kind || ':' || s.reason || ':' || (s.key_hash = (select lumen_hash from fx))
   from outbound_leads l join outbound_seen s on s.lead_id = l.id where l.id = pg_temp.id('ready')),
  'skipped:domain:weak_finding:true', 'a skip writes the seen ledger with its reason, keyed by the domain');
select lives_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('from_place'), 'skip', 'not_our_kind', null, null, null) $$,
  'staff skip a lead found in the open map data');
select is(
  (select string_agg(s.key_kind || ':' || s.reason, ',' order by s.key_kind) || ':' || bool_or(s.key_hash = (select name_postal_hash from fx))
   from outbound_seen s where s.lead_id = pg_temp.id('from_place')),
  'domain:not_our_kind,name_postal:not_our_kind,phone:not_our_kind:true', 'the skip keys the business by domain, number, and name and postal code');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('erase'), 'skip', 'other', ' ', null, null) $$, '22023', null,
  '"Other" needs a note');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('erase'), 'skip', 'too_far', null, null, null) $$, '22023', null,
  'a skip reason is one of the six');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('erase'), 'keep', null, null, 'State board', null) $$, '22023', null,
  'a checked licence needs its board and number');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('sent'), 'skip', 'weak_finding', null, null, null) $$, '55000', null,
  'a contacted lead cannot be skipped');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('ready'), 'keep', null, null, null, null) $$, '55000', null,
  'a skipped lead cannot be kept');

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('lead_c'), 'skip', 'weak_finding', null, null, null) $$, '42501', null,
  'a lead of another agency''s client is not decided through one''s own client');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.outbound_lead_decide((select a from fx), pg_temp.id('erase'), 'skip', 'weak_finding', null, null, null) $$, '42501', null,
  'unassigned staff decide nothing');

-- ---------------------------------------------------------------- blocks: one writer, canonical form inside (EN428 C29)
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.outbound_block_add((select a from fx), 'email', 'joe@example.com') $$, 'the owner blocks an address');
select lives_ok($$ select public.outbound_block_add((select a from fx), 'domain', 'joe@gmail.com') $$, 'and asks to block a free-mail address''s domain');
select throws_ok($$ select public.outbound_block_add((select a from fx), 'domain', 'GMAIL.com.') $$, '22023', null, 'a free-mail domain is never blocked whole');
select throws_ok($$ select public.outbound_block_add((select a from fx), 'email', 'joe at example') $$, '22023', null, 'an address needs an @ and a domain');
select throws_ok($$ select public.outbound_block_add((select a from fx), 'phone', '212-555-0100') $$, '22023', null, 'a number needs its country code');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$ select public.outbound_block_add((select a from fx), 'domain', 'Acme.example.'), public.outbound_block_add((select a from fx), 'phone', '+12125550100') $$,
  'assigned staff block a domain and a number');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.outbound_block_add((select a from fx), 'email', 'x@example.com') $$, '42501', null, 'nobody blocks in a client they do not reach');

reset role;
select is(private.outreach_blocked((select a from fx), 'Joe@Example.COM.', null, null), 'manual', 'outreach_blocked matches any case and a trailing dot');
select is((select kind from private.outreach_blocks where value_sha256 = private.email_hash('joe@gmail.com')), 'email', 'free-mail domain block becomes an address block');
select is(array[private.outreach_blocked((select a from fx), 'sam@ACME.example', null, null), private.outreach_blocked((select a from fx), null, 'acme.example', null),
                private.outreach_blocked((select a from fx), null, null, ' +12125550100 '), coalesce(private.outreach_blocked((select a from fx), 'ann@gmail.com', 'gmail.com', null), 'none')],
  array['manual', 'manual', 'manual', 'none'], 'a domain block covers its addresses; a number block its number; gmail.com stays open');
select is(private.outreach_blocked((select c from fx), 'joe@example.com', 'acme.example', '+12125550100'), null, 'a client''s blocks stay in that client');
select throws_ok($$ select private.outreach_blocked((select a from fx), null, null, '212-555-0100') $$, '22023', null,
  'a number that is not E.164 is an error, never "not blocked"');
select throws_ok($$ delete from private.outreach_blocks $$, '42501', null, 'blocks are never deleted');
select throws_ok($$ truncate private.outreach_blocks $$, '42501', null, 'not even by a truncate');

-- ---------------------------------------------------------------- erasure
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$ select public.outbound_lead_erase((select a from fx), pg_temp.id('erase')) $$, 'CR007', null, 'staff cannot erase a lead');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.outbound_lead_erase((select a from fx), pg_temp.id('lead_c')) $$, '42501', null,
  'an owner cannot erase another agency''s lead through their own client');
select lives_ok($$ select public.outbound_lead_erase((select a from fx), pg_temp.id('erase')) $$, 'the owner erases a lead');
select throws_ok($$ select public.outbound_lead_erase((select a from fx), pg_temp.id('erase')) $$, '42501', null, 'an erased lead is gone');

reset role;
-- this lead's own address only: blocks are never deleted, so other erasures (an e2e run before this file) must not count (R6a-7 review R10)
select is((select count(*) from private.outreach_blocks where scope = 'platform' and source = 'erasure' and kind = 'email'
             and value_sha256 = private.email_hash('pat.doe@lumen.example')), 1::bigint, 'erasure writes a platform address block');
select is((select count(*) from outbound_leads where id = pg_temp.id('lead_c')), 1::bigint, 'the other agency''s lead is still there');
select is(private.outreach_blocked((select c from fx), 'pat.doe@lumen.example', null, null), 'erasure', 'the platform block reaches every client');
select is((select count(*) from outbound_leads where id = pg_temp.id('erase')) + (select count(*) from lead_facts where lead_id = pg_temp.id('erase')), 0::bigint,
  'the lead and its facts are deleted');
select is((select count(*) from outbound_seen where client_id = (select a from fx) and lead_id is null and note is null and reason = 'other'), 1::bigint,
  'the seen ledger keeps only the hash: no lead, no note');

-- ---------------------------------------------------------------- open map data: Trifecta's own account only (OB018)
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select throws_ok($$ select public.place_records_for_area((select c from fx), 'tampa-bay') $$, 'OB018', null,
  'another agency''s own account reads no open map data');
select throws_ok($$ select public.place_records_for_area((select a from fx), 'area-1') $$, '42501', null, 'nor through Trifecta''s account id');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.place_records_for_area((select a from fx), 'area-1') $$, '42501', null, 'nor do staff not assigned to it');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.place_records_for_area((select b from fx), 'area-1') $$, 'OB018', null, 'nor does a client account of Trifecta''s agency');
select is((select string_agg(name, ',') from public.place_records_for_area((select a from fx), 'area-1')), 'Lumen Plumbing', 'Trifecta''s own account reads its area');

-- ---------------------------------------------------------------- row-level security
select is(array[pg_temp.tables_with((select a from fx)), pg_temp.tables_with((select b from fx)), pg_temp.tables_with((select c from fx))],
  array['runs,leads,facts,signals,seen', 'runs,leads,facts,signals,seen', ''], 'the owner reads every client of the agency, nothing of another agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[pg_temp.tables_with((select a from fx)), pg_temp.tables_with((select b from fx)), pg_temp.tables_with((select c from fx))],
  array['runs,leads,facts,signals,seen', '', ''], 'assigned staff read the client they work on only');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(array[pg_temp.tables_with((select a from fx)), pg_temp.tables_with((select b from fx)), pg_temp.tables_with((select c from fx))],
  array['', '', ''], 'unassigned staff read nothing');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(array[pg_temp.tables_with((select a from fx)), pg_temp.tables_with((select b from fx)), pg_temp.tables_with((select c from fx))],
  array['', '', 'runs,leads,facts,signals,seen'], 'the other agency reads its own client only');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$ insert into outbound_runs (client_id, kind, name) select a, 'prospecting', 'x' from fx $$, '42501', null, 'no member writes a run directly');
select throws_ok($$ update outbound_leads set state = 'ready' $$, '42501', null, 'nor a lead');
select throws_ok($$ select count(*) from private.outreach_blocks $$, '42501', null, 'and no member reads the blocks');

-- ---------------------------------------------------------------- blocks outlive their client
reset role;
create temp table blocks_before as select count(*) as n from private.outreach_blocks;
delete from clients where id = (select a from fx);
select is((select count(*) from private.outreach_blocks), (select n from blocks_before), 'blocks survive a client purge');
select is((select count(*) from private.outreach_blocks where client_id = (select a from fx)), 4::bigint, 'the purged client''s own blocks are kept');

select * from finish();
rollback;

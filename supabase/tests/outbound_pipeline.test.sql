begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(100);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the platform tables too, under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from private.place_records;
  delete from private.licence_records;
end $$;

-- Task R6a-5 (spec "What runs, every weekday", yield gates, "Retention and clean-up"; EN414, EN415, EN416; EN428 C2, C22): the finding
-- pipeline's database side. Fixtures (superuser; rolled back): agency 1 is Trifecta's (the platform setting names it), with its owner and an
-- admin: client A its own ai-agency account (a running run over Tampa Bay then a Texas area, and a paused run), client B a client account
-- of the agency named like a business, client D a deleted own account; agency 2 is a demo agency. Areas, businesses and licences are made up.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-demo', true);
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies where name = 'agency-1';
insert into agency_members (agency_id, user_id, role) select id, '22222222-2222-2222-2222-222222222222', 'admin' from agencies where name = 'agency-1';
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.n, 'ai-agency', 1, 'America/New_York' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'Gulf Coast Plumbing LLC'), ('agency-1', 'D'),
                                                                                    ('agency-demo', 'Dm')) v (g, n) on v.g = a.name;
insert into client_plans (client_id, internal) select id, name in ('A', 'D', 'Dm') from clients on conflict (client_id) do update set internal = excluded.internal;
update clients set deleted_at = now() where name = 'D';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into outbound_runs (client_id, kind, name, status, trades, coverage_plan)
  select c.id, 'prospecting', v.n, v.s, '{hvac,plumbing}', v.plan::jsonb
  from clients c join (values
    ('A', 'Tampa', 'running', '{"areas": [{"key": "tampa-bay", "name": "Tampa Bay", "state": "FL"}, {"key": "harris", "name": "Harris County", "state": "TX"}], "current": 0}'),
    ('A', 'Paused', 'paused', '{"areas": [{"key": "tampa-bay", "name": "Tampa Bay", "state": "FL"}], "current": 0}'),
    ('D', 'Deleted', 'running', '{"areas": [{"key": "tampa-bay", "name": "Tampa Bay", "state": "FL"}], "current": 0}'),
    ('Dm', 'Demo', 'running', '{"areas": [{"key": "tampa-bay", "name": "Tampa Bay", "state": "FL"}], "current": 0}')) v (c, n, s, plan) on v.c = c.name;
update outbound_runs set paused_reason = 'manual' where status = 'paused';
insert into companies (client_id, name, domain) select id, 'Known Co', 'www.known-co.example' from clients where name = 'A';
insert into contacts (client_id, first_name, phone) select id, 'Pat', '+18135550107' from clients where name = 'A';
insert into business_audit_optouts (agency_id, domain) select id, 'opted.example' from agencies where name = 'agency-1';
select private.outreach_block_write('client', (select id from clients where name = 'A'), 'phone', '+18135550106', 'manual');

-- the area's open map data: a business to keep, then one per reason it is cleaned out, a Texas row, another trade, and a row with almost
-- nothing in it
insert into private.place_records (source, source_id, release, area, name, category, city, state, postal, phone_e164, website, domain, brand, operating_status)
values ('overture', 'p1', 'r1', 'tampa-bay', 'Cool Breeze Air Conditioning', 'hvac', 'Tampa', 'FL', '33602', '+18135550101', 'https://coolbreeze.example', 'coolbreeze.example', null, 'open'),
       ('overture', 'p2', 'r1', 'tampa-bay', 'Shut Air', 'hvac', 'Tampa', 'FL', '33602', '+18135550102', 'https://shut.example', 'shut.example', null, 'closed'),
       ('overture', 'p3', 'r1', 'tampa-bay', 'Big Brand Air', 'hvac', 'Tampa', 'FL', '33602', '+18135550103', 'https://bigbrand.example', 'bigbrand.example', 'Big Brand', 'open'),
       ('overture', 'p4', 'r1', 'tampa-bay', 'Opted Air', 'hvac', 'Tampa', 'FL', '33602', '+18135550104', 'https://www.opted.example', 'www.opted.example', null, 'open'),
       ('overture', 'p5', 'r1', 'tampa-bay', 'Known Co', 'plumbing', 'Tampa', 'FL', '33602', '+18135550105', 'https://known-co.example', 'known-co.example', null, null),
       ('overture', 'p6', 'r1', 'tampa-bay', 'Blocked Pipes', 'plumbing', 'Tampa', 'FL', '33602', '+18135550106', 'https://blocked.example', 'blocked.example', null, null),
       ('overture', 'p7', 'r1', 'tampa-bay', 'Pat Plumbing', 'plumbing', 'Tampa', 'FL', '33602', '+18135550107', 'https://pat.example', 'pat.example', null, null),
       ('overture', 'p8', 'r1', 'tampa-bay', 'Gulf Coast Plumbing', 'plumbing', 'Tampa', 'FL', '33602', '+18135550108', null, null, null, null),
       ('overture', 'p9', 'r1', 'tampa-bay', 'Lone Star Air', 'hvac', 'Tampa', 'TX', '77001', '+17135550109', 'https://lonestar.example', 'lonestar.example', null, null),
       ('overture', 'p10', 'r1', 'tampa-bay', 'Peak Roofing', 'roofing', 'Tampa', 'FL', '33602', '+18135550110', 'https://peak.example', 'peak.example', null, null),
       ('overture', 'p11', 'r1', 'tampa-bay', 'Bare Bones', 'plumbing', null, null, null, null, null, null, null, null),
       ('overture', 'h1', 'r1', 'harris', 'Houston Air', 'hvac', 'Houston', 'TX', '77002', '+17135550111', 'https://houston-air.example', 'houston-air.example', null, null);
insert into private.licence_records (state, board, licence_type, licence_number, business_name, trade, phone_e164, expires_on)
values ('FL', 'dbpr_construction', 'CAC', 'CAC1810001', 'COOL BREEZE AIR CONDITIONING, LLC', 'hvac', null, current_date + 300),
       ('FL', 'dbpr_construction', 'CAC', 'CAC1810002', 'Someone Else Air', 'hvac', '+18135550101', current_date + 300),
       ('FL', 'dbpr_construction', 'CAC', 'CAC1810003', 'Cool Breeze Air Conditioning', 'hvac', null, current_date - 1),
       ('FL', 'dbpr_construction', 'CFC', 'CFC1810004', 'Cool Breeze Air Conditioning', 'plumbing', null, current_date + 300);

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'Gulf Coast Plumbing LLC') as b,
  (select id from outbound_runs where name = 'Tampa') as run, (select id from outbound_runs where name = 'Paused') as paused;
grant select on fx to service_role, authenticated;
create temp table pl as select source_id, id from private.place_records;
grant select on pl to service_role;
create function pg_temp.place(p_source_id text) returns bigint language sql as $$ select id from pl where source_id = p_source_id $$;
create function pg_temp.lead(p_name text, p_ids bigint[], p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('name', p_name, 'domain', p_name || '.example', 'place_record_ids', to_jsonb(p_ids), 'state', 'finding',
                            'source_refs', '[{"source": "overture", "id": "x"}]'::jsonb,
                            'facts', '[{"kind": "trade", "value": {"label": "Trade", "trade": "hvac"}, "source_kind": "overture"}]'::jsonb) || p_extra;
$$;

-- ---------------------------------------------------------------- catalog
select is(
  (select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ',' || has_function_privilege('authenticated', p.oid, 'execute')
                    || ',' || has_function_privilege('service_role', p.oid, 'execute') || ',' || p.prosecdef || ',' || coalesce(p.proconfig @> array['search_path=""'], false)
                    order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('outbound_run_lease', 'outbound_find_runs', 'outbound_supply', 'outbound_candidates', 'outbound_seen_add', 'outbound_leads_add',
                       'lead_signal_add', 'outbound_run_notice', 'business_audit_light_claim', 'outbound_expire', 'outbound_lead_ready', 'outbound_run_plan_set')),
  array['business_audit_light_claim:false,false,true,true,true', 'lead_signal_add:false,false,true,true,true', 'outbound_candidates:false,false,true,true,true',
        'outbound_expire:false,false,true,true,true', 'outbound_find_runs:false,false,true,true,true', 'outbound_lead_ready:false,false,true,true,true',
        'outbound_leads_add:false,false,true,true,true', 'outbound_run_lease:false,false,true,true,true', 'outbound_run_notice:false,false,true,true,true',
        'outbound_run_plan_set:false,false,true,true,true', 'outbound_seen_add:false,false,true,true,true', 'outbound_supply:false,false,true,true,true'],
  'the pipeline''s entry points: one each, the service role''s only, security definer with an empty search_path');
select is((select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r,
                                unnest(array['private.business_name_key(text)', 'private.outbound_place_seen(bigint,text,text,text,text)',
                                             'private.outbound_seen_put(bigint,bigint[],bigint,text)', 'private.outbound_lead_remove(bigint,bigint)']) f
           where has_function_privilege(r, f, 'execute')),
  0::bigint, 'the private helpers are executable by no API role');
select is((select yield_gate || ':' || find_counts::text from outbound_runs where id = (select run from fx)), 'ok:{}', 'a run''s yield gate starts ok, its counts empty');
select is(private.business_name_key('Cool Breeze Air & Heat, L.L.C.'), 'COOLBREEZEAIRANDHEATLLC', 'a name key: upper case, & as AND, letters and digits');
select is(private.business_name_key('Gulf Coast Plumbing LLC'), private.business_name_key('Gulf Coast Plumbing'), 'a trailing LLC is dropped');

-- ---------------------------------------------------------------- the lease
set local role service_role;
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000a', 300), 'America/New_York',
  'a free run''s lease is taken: the account''s time zone');
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000b', 300), null,
  'a second worker does not get it');
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000a', 300), 'America/New_York', 'the holder renews it');
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000b', 0), null, 'only the holder lets go');
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000b', 300), null, 'so it is still held');
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000a', 0), null, 'the holder lets go');
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000b', 300), 'America/New_York', 'and another takes it');
reset role;
update outbound_runs set find_lease_until = now() - interval '1 second' where id = (select run from fx);
set local role service_role;
select is(public.outbound_run_lease((select a from fx), (select run from fx), '00000000-0000-0000-0000-00000000000c', 300), 'America/New_York',
  'a lease that ran out is taken over');
select is((select array_agg(run_id) from public.outbound_find_runs()), array[(select run from fx)],
  'the find job works the running run of Trifecta''s own account only: not a paused run, a deleted client''s or a demo agency''s');

-- ---------------------------------------------------------------- candidates
select is((select array_agg(c.name || ':' || coalesce(c.drop_reason, '-') order by c.id) from public.outbound_candidates((select a from fx), (select run from fx), 50) c),
  array['Cool Breeze Air Conditioning:-', 'Shut Air:closed', 'Big Brand Air:chain', 'Opted Air:opted_out', 'Known Co:in_crm', 'Blocked Pipes:blocked',
        'Pat Plumbing:in_crm', 'Gulf Coast Plumbing:client', 'Bare Bones:-'],
  'the area''s candidates of the run''s trades, each with what cleans it out; no Texas row while Texas is off, no other trade');
select is((select c.licences from public.outbound_candidates((select a from fx), (select run from fx), 1) c),
  jsonb_build_array(jsonb_build_object('board', 'dbpr_construction', 'type', 'CAC', 'number', 'CAC1810001', 'expires_on', current_date + 300, 'by', 'name'),
                    jsonb_build_object('board', 'dbpr_construction', 'type', 'CAC', 'number', 'CAC1810002', 'expires_on', current_date + 300, 'by', 'phone')),
  'its licences: the trade''s current ones matched by its name or its number, never an expired one or another trade''s');
select is((select count(*) from public.outbound_candidates((select a from fx), (select run from fx), 2)), 2::bigint, 'the limit holds');
select is((select array_agg(s.area || ':' || s.candidates order by s.area desc) from public.outbound_supply((select a from fx), (select run from fx)) s),
  array['tampa-bay:10', 'harris:1'], 'the supply of each area from the current one on; a Texas area is skipped while Texas is off, never used up');
reset role;
update messaging_settings set state_settings = state_settings || '{"texas_prospecting": true}' where client_id = (select a from fx);
insert into messaging_settings (client_id, state_settings) select a, '{"texas_prospecting": true}' from fx on conflict (client_id) do nothing;
set local role service_role;
select is((select count(*) from public.outbound_candidates((select a from fx), (select run from fx), 50)), 10::bigint, 'with Texas on, the Texas row is a candidate too');
reset role;
update messaging_settings set state_settings = state_settings || '{"texas_prospecting": false}' where client_id = (select a from fx);
update outbound_runs set coverage_plan = jsonb_set(coverage_plan, '{current}', '1') where id = (select run from fx);
set local role service_role;
select throws_ok($$ select * from public.outbound_candidates((select a from fx), (select run from fx), 50) $$, 'OB017', null,
  'a Texas area is refused while Texas is off (EN416)');
reset role;
update outbound_runs set coverage_plan = jsonb_set(coverage_plan, '{current}', '2') where id = (select run from fx);
set local role service_role;
select is((select count(*) from public.outbound_candidates((select a from fx), (select run from fx), 50)), 0::bigint, 'a plan used up has no candidates');
reset role;
update outbound_runs set coverage_plan = jsonb_set(coverage_plan, '{current}', '0') where id = (select run from fx);
set local role service_role;
select throws_ok($$ select * from public.outbound_candidates((select b from fx), (select run from fx), 50) $$, 'OB018', null,
  'open map data is Trifecta''s own account''s only');
select throws_ok($$ select * from public.outbound_candidates((select a from fx), (select paused from fx) + 1000, 50) $$, '42501', null, 'a run of the account only');

-- ---------------------------------------------------------------- the seen ledger
select lives_ok($$ select public.outbound_seen_add((select a from fx), array[pg_temp.place('p2'), pg_temp.place('p11')], null) $$,
  'what did not make it is seen');
reset role;
select is((select array_agg(key_kind || ':' || reason order by key_kind) from outbound_seen where client_id = (select a from fx)),
  array['domain:not_finished', 'name_postal:not_finished', 'name_postal:not_finished', 'phone:not_finished'],
  'by its domain, number, and name and postal code (a row with no postal code still has a key)');
set local role service_role;
select is((select array_agg(c.name order by c.id) from public.outbound_candidates((select a from fx), (select run from fx), 50) c where c.name in ('Shut Air', 'Bare Bones')),
  null, 'and is no candidate again');
reset role;
update outbound_seen set first_seen = now() - interval '13 months' where client_id = (select a from fx);
set local role service_role;
select is((select count(*) from public.outbound_candidates((select a from fx), (select run from fx), 50) c where c.name in ('Shut Air', 'Bare Bones')), 2::bigint,
  'after 12 months it is a candidate again');

-- ---------------------------------------------------------------- adding a lead
create temp table added (what text, id bigint);
grant all on added to service_role;
insert into added select 'cool', public.outbound_leads_add((select a from fx), (select run from fx),
  pg_temp.lead('coolbreeze', array[pg_temp.place('p1')], '{"email": " Office@CoolBreeze.example. ", "email_personal": false, "place_id": "x"}'
                || jsonb_build_object('place_id', repeat('a', 256))));
reset role;
select is((select l.state || ':' || l.email || ':' || l.email_status || ':' || l.address_source || ':' || l.company_created_by_finder || ':' || coalesce(l.place_id, 'none')
                  || ':' || (l.expires_at between now() + interval '89 days' and now() + interval '91 days') || ':' || c.name || ':' || c.domain
           from outbound_leads l join companies c on c.id = l.company_id where l.id = (select id from added where what = 'cool')),
  'finding:office@coolbreeze.example:mx_ok:site:true:none:true:coolbreeze:coolbreeze.example',
  'a lead: the finder''s company, the canonical address, 90 days to live; a Google id longer than 255 characters is kept as none');
select is((select array_agg(kind || ':' || source_kind) from lead_facts where lead_id = (select id from added where what = 'cool')), array['trade:overture'], 'its facts');
select is((select array_agg(distinct reason || ':' || (lead_id = (select id from added where what = 'cool'))) from outbound_seen s
           where s.client_id = (select a from fx) and s.first_seen > now() - interval '1 day'),
  array['offered:true'], 'its keys are seen as offered, with the lead');
set local role service_role;
select is(public.outbound_leads_add((select a from fx), (select run from fx), pg_temp.lead('again', array[pg_temp.place('p1')])), null,
  'the same business again is not added: another worker had it');
select is((select count(*) from public.outbound_candidates((select a from fx), (select run from fx), 50) c where c.name = 'Cool Breeze Air Conditioning'), 0::bigint,
  'and it is no candidate any more');
reset role;
select private.outreach_block_write('client', (select a from fx), 'email', 'office@bigbrand.example', 'manual');
set local role service_role;
insert into added select 'blocked', public.outbound_leads_add((select a from fx), (select run from fx),
  pg_temp.lead('bigbrand', array[pg_temp.place('p3')], '{"email": "office@bigbrand.example"}'));
reset role;
select is((select coalesce(email, 'none') || ':' || reason || ':' || email_status from outbound_leads where id = (select id from added where what = 'blocked')),
  'none:blocked:none', 'a blocked address is never stored: the lead keeps the reason blocked');
set local role service_role;
select throws_ok($$ select public.outbound_leads_add((select a from fx), (select run from fx), pg_temp.lead('x', array[pg_temp.place('p4')], '{"state": "ready"}')) $$,
  '22023', null, 'a lead starts in Check these or being checked only');
select throws_ok($$ select public.outbound_leads_add((select b from fx), (select run from fx), pg_temp.lead('x', array[pg_temp.place('p4')])) $$, 'OB018', null,
  'Trifecta''s own account only');

-- ---------------------------------------------------------------- not finished, signals
select lives_ok($$ select public.outbound_seen_add((select a from fx), array[pg_temp.place('p1')], (select id from added where what = 'cool')) $$, 'a lead that did not make it');
reset role;
select is((select array_agg(distinct reason) from outbound_seen s where s.lead_id = (select id from added where what = 'cool')), array['not_finished'],
  'its keys are not_finished now');
update outbound_seen set reason = 'not_our_kind' where lead_id = (select id from added where what = 'blocked');
set local role service_role;
select lives_ok($$ select public.outbound_seen_add((select a from fx), array[pg_temp.place('p3')], (select id from added where what = 'blocked')) $$, 'a lead a person skipped');
reset role;
select is((select array_agg(distinct reason) from outbound_seen s where s.lead_id = (select id from added where what = 'blocked')), array['not_our_kind'],
  'keeps the person''s reason');

insert into business_audits (client_id, company_id, url, mode, status) select l.client_id, l.company_id, 'https://coolbreeze.example/', 'light', 'auto_done'
  from outbound_leads l where l.id = (select id from added where what = 'cool');
insert into business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at)
  select client_id, id, 'booking', 'page', url, now() from business_audits where url = 'https://coolbreeze.example/';
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select e.client_id, e.audit_id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online.', array[e.id], now()
  from business_audit_evidence e join business_audits a on a.id = e.audit_id where a.url = 'https://coolbreeze.example/';
set local role service_role;
select isnt(public.lead_signal_add((select a from fx), (select id from added where what = 'cool'), 'no_online_booking', 3::smallint,
                                   (select f.id from business_audit_findings f join business_audits a on a.id = f.audit_id where a.url = 'https://coolbreeze.example/')),
  null, 'a signal names its finding');
select throws_ok($$ select public.lead_signal_add((select a from fx), (select id from added where what = 'blocked'), 'no_online_booking', 3::smallint,
                                                (select f.id from business_audit_findings f join business_audits a on a.id = f.audit_id where a.url = 'https://coolbreeze.example/')) $$,
  '22023', null, 'never another business''s finding');

-- ---------------------------------------------------------------- the light audit's site, claimed for the finder's reader (review m9)
reset role;
insert into business_audits (client_id, company_id, url, mode, status) select l.client_id, l.company_id, 'https://blocked.example/', 'light', 'running'
  from outbound_leads l where l.id = (select id from added where what = 'blocked');
insert into business_audit_checks (client_id, audit_id, check_key, status)
  select a.client_id, a.id, k, 'queued' from business_audits a, unnest(array['speed', 'search', 'booking']) k where a.url = 'https://blocked.example/';
set local role service_role;
select is((select array_agg(c.check_key || ':' || c.url order by c.check_key)
           from public.business_audit_light_claim((select a from fx), (select id from business_audits where url = 'https://blocked.example/'), array['search', 'booking'],
                                                  now() + interval '3 minutes') c),
  array['booking:https://blocked.example/', 'search:https://blocked.example/'], 'the light audit''s site checks are claimed for the pipeline');
reset role;
select is((select array_agg(check_key || ':' || status || ':' || (locked_until between now() + interval '170 seconds' and now() + interval '190 seconds') order by check_key)
           from business_audit_checks where audit_id = (select id from business_audits where url = 'https://blocked.example/')),
  array['booking:running:true', 'search:running:true', 'speed:queued:true'], 'and the speed check waits as long, so the worker never reads the site beside it');
set local role service_role;
select is((select count(*) from public.business_audit_light_claim((select a from fx), (select id from business_audits where url = 'https://blocked.example/'),
                                                                  array['search', 'booking'], now())), 0::bigint, 'a check claimed already is not claimed twice');
select is((select count(*) from public.business_audit_light_claim((select a from fx), (select id from business_audits where url = 'https://blocked.example/'),
                                                                  '{}', null)), 0::bigint, 'with no keys the pipeline lets the waiting checks go');
reset role;
select is((select array_agg(check_key || ':' || status || ':' || coalesce(locked_until::text, 'free') order by check_key)
           from business_audit_checks where audit_id = (select id from business_audits where url = 'https://blocked.example/') and status = 'queued'),
  array['speed:queued:free'], 'so the worker may take the speed check now');
set local role service_role;
select is((select count(*) from public.business_audit_light_claim((select a from fx), (select id from business_audits where url = 'https://coolbreeze.example/'),
                                                                  array['search'], now())), 0::bigint, 'an audit that is not running has nothing to claim');
select is((select count(*) from public.business_audit_light_claim((select b from fx), (select id from business_audits where url = 'https://blocked.example/'),
                                                                  array['speed'], now())), 0::bigint, 'nor another client''s audit');

-- ---------------------------------------------------------------- notices
select lives_ok($$ select public.outbound_run_notice((select a from fx), (select run from fx), 'low_yield', '2026-10-26') $$, 'the yield gate tells the owners');
select lives_ok($$ select public.outbound_run_notice((select a from fx), (select run from fx), 'low_yield', '2026-10-26') $$, 'again the same day');
reset role;
select is((select array_agg(user_id::text || ':' || text) from notifications where client_id = (select a from fx)),
  array['11111111-1111-1111-1111-111111111111:Free sources are running low for the run Tampa: few new businesses make it. Add areas or trades, or turn on paid contact data.'],
  'each owner once, never an admin, in plain words');
set local role service_role;
select throws_ok($$ select public.outbound_run_notice((select a from fx), (select run from fx), 'bogus', 'x') $$, '22023', null, 'only the notices it knows');

-- ---------------------------------------------------------------- expiry
reset role;
update outbound_leads set expires_at = now() - interval '1 day' where id = (select id from added where what = 'cool'); -- found 91 days ago
update outbound_leads set expires_at = now() - interval '1 day' where id = (select id from added where what = 'blocked');
insert into pipelines (client_id, key, name) select a, 'sales', 'Sales' from fx;
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines where client_id = (select a from fx);
insert into opportunities (client_id, name, pipeline_id, stage_id, company_id)
  select l.client_id, 'A deal', p.id, s.id, l.company_id from outbound_leads l
  join pipelines p on p.client_id = l.client_id join pipeline_stages s on s.pipeline_id = p.id
  where l.id = (select id from added where what = 'blocked');
insert into outbound_leads (client_id, run_id, company_id, state, expires_at)
  select a, run, (select id from companies where name = 'Known Co'), 'contacted', now() - interval '1 day' from fx;
insert into outbound_leads (client_id, run_id, state, expires_at) select a, run, 'ready', now() + interval '1 day' from fx;
create temp table before as select count(*) as blocks from private.outreach_blocks;
create temp table cool as select company_id from outbound_leads where id = (select id from added where what = 'cool');
create temp table kept as select company_id from outbound_leads where id = (select id from added where what = 'blocked');
set local role service_role;
select is(public.outbound_expire(), 2, 'the leads never contacted whose 90 days are over go');
reset role;
select is((select array_agg(state order by state) from outbound_leads where client_id = (select a from fx)), array['contacted', 'ready'],
  'a contacted lead and a lead still in its 90 days stay');
select is((select count(*) from companies where id = (select company_id from cool)) + (select count(*) from business_audits where company_id = (select company_id from cool)),
  0::bigint, 'the finder''s company goes with its lead, and its light audit with it');
select is((select count(*) from companies where id = (select company_id from kept)), 1::bigint, 'a finder''s company with a deal stays');
select is((select count(*) from private.outreach_blocks), (select blocks from before), 'every block stays');
select is((select count(*) from outbound_seen where client_id = (select a from fx) and lead_id is null and reason = 'not_finished'), 7::bigint,
  'the seen keys stay, unlinked, so the business is not offered again');

-- ---------------------------------------------------------------- fix round 1 (EN448)
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
create temp table guard (what text, id bigint);
grant all on guard to service_role, authenticated;

-- I4: expiry keeps a finder's company that a contact, a full audit or another lead points at (the deal is above); alone it goes
set local role service_role;
insert into guard select v.w, public.outbound_leads_add((select a from fx), (select run from fx), pg_temp.lead(v.w, array[pg_temp.place(v.p)]))
  from (values ('withcontact', 'p4'), ('withfull', 'p5'), ('shared', 'p6'), ('alone', 'p7')) v (w, p);
reset role;
insert into contacts (client_id, first_name, company_id) select l.client_id, 'Kim', l.company_id from outbound_leads l where l.id = (select id from guard where what = 'withcontact');
insert into business_audits (client_id, company_id, url, mode, status)
  select l.client_id, l.company_id, 'https://withfull.example/', 'full', 'review' from outbound_leads l where l.id = (select id from guard where what = 'withfull');
insert into outbound_leads (client_id, run_id, company_id, state, expires_at)
  select l.client_id, l.run_id, l.company_id, 'ready', now() + interval '30 days' from outbound_leads l where l.id = (select id from guard where what = 'shared');
update outbound_leads set expires_at = now() - interval '1 day' where id in (select id from guard);
create temp table guarded as select g.what, l.company_id from guard g join outbound_leads l on l.id = g.id;
set local role service_role;
select is(public.outbound_expire(), 4, 'the four expired leads go');
reset role;
select is((select array_agg(g.what order by g.what) from guarded g where exists (select 1 from companies c where c.id = g.company_id)),
  array['shared', 'withcontact', 'withfull'], 'a finder''s company stays while a contact, a full audit or another lead points at it; alone it goes (I4)');

-- m10: a person's skip starts the 12 months again
set local role service_role;
insert into guard select 'personskip', public.outbound_leads_add((select a from fx), (select run from fx),
  pg_temp.lead('personskip', array[pg_temp.place('p10')]) || '{"state": "check"}');
reset role;
update outbound_seen set first_seen = now() - interval '11 months' where lead_id = (select id from guard where what = 'personskip');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ select public.outbound_lead_decide((select a from fx), (select id from guard where what = 'personskip'), 'skip', 'not_our_kind', null, null, null) $$,
  'a person skips a lead whose keys were first offered 11 months ago');
reset role;
select is((select bool_and(first_seen = now()) from outbound_seen where lead_id = (select id from guard where what = 'personskip')), true,
  'its 12 months start at the skip (m10)');

-- m1: a run that is not running adds no lead; I3: a phone-only lead
set local role service_role;
select is(public.outbound_leads_add((select a from fx), (select paused from fx), pg_temp.lead('paused', array[pg_temp.place('h1')])), null,
  'a paused run adds no lead (m1)');
insert into guard select 'phoneonly', public.outbound_leads_add((select a from fx), (select run from fx),
  pg_temp.lead('phoneonly', array[pg_temp.place('h1')]) || '{"state": "skipped", "reason": "refused_reader"}');
reset role;
select is((select state || ':' || reason || ':' || coalesce(decided_by::text, 'nobody') || ':' || email_status || ':' || company_created_by_finder
           from outbound_leads where id = (select id from guard where what = 'phoneonly')),
  'skipped:refused_reader:nobody:none:true', 'a site that refuses our reader stays a phone-only lead, skipped by nobody (I3)');
set local role service_role;
select throws_ok($$ select public.outbound_leads_add((select a from fx), (select run from fx), pg_temp.lead('x', array[pg_temp.place('p8')], '{"state": "skipped"}')) $$,
  '22023', null, 'a phone-only lead has its reason');

-- m11: a light audit's checks start held; C1: letting go with the claim's lock puts a cut read's checks back as they were
reset role;
insert into companies (client_id, name, domain) select a, 'Hold Co', 'hold.example' from fx;
set local role service_role;
insert into guard select 'held', public.business_audit_light_start((select a from fx), (select id from companies where name = 'Hold Co'), 'https://hold.example/', 'hvac',
                                                                 now() + interval '2 minutes');
reset role;
select is((select array_agg(distinct status || ':' || (locked_until = now() + interval '2 minutes')) from business_audit_checks where audit_id = (select id from guard where what = 'held')),
  array['queued:true'], 'a light audit''s checks can start held, so the worker never takes them before the finder''s claim (m11)');
set local role service_role;
select is((select count(*) from public.business_audit_light_claim((select a from fx), (select id from guard where what = 'held'), array['search', 'booking'],
                                                                  now() + interval '3 minutes')), 2::bigint, 'the finder claims the held site checks');
select is((select count(*) from public.business_audit_light_claim((select a from fx), (select id from guard where what = 'held'), '{}', now() + interval '3 minutes')),
  0::bigint, 'a read cut short lets go with the claim''s lock');
reset role;
select is((select array_agg(check_key || ':' || status || ':' || attempts || ':' || coalesce(locked_until::text, 'free') order by check_key)
           from business_audit_checks where audit_id = (select id from guard where what = 'held') and check_key in ('booking', 'search', 'speed')),
  array['booking:queued:0:free', 'search:queued:0:free', 'speed:queued:0:free'], 'its claimed checks are queued again as they were, for the worker (C1)');

-- m4: a qualified lead goes to Ready with its signals in one step
set local role service_role;
insert into guard select v.w, public.outbound_leads_add((select a from fx), (select run from fx), pg_temp.lead(v.w, array[pg_temp.place(v.p)]))
  from (values ('readyme', 'p8'), ('readyother', 'p9')) v (w, p);
reset role;
insert into business_audits (client_id, company_id, url, mode, status)
  select l.client_id, l.company_id, 'https://readyme.example/', 'light', 'auto_done' from outbound_leads l where l.id = (select id from guard where what = 'readyme');
insert into business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at)
  select client_id, id, 'booking', 'page', url, now() from business_audits where url = 'https://readyme.example/';
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select e.client_id, e.audit_id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online.', array[e.id], now()
  from business_audit_evidence e join business_audits a on a.id = e.audit_id where a.url = 'https://readyme.example/';
create temp table rf as select f.id from business_audit_findings f join business_audits a on a.id = f.audit_id where a.url = 'https://readyme.example/';
grant select on rf to service_role;
set local role service_role;
select is(public.outbound_lead_ready((select a from fx), (select id from guard where what = 'readyme'), 3::smallint, 'only_phone',
                                     jsonb_build_array(jsonb_build_object('kind', 'no_online_booking', 'strength', 3, 'finding_id', (select id from rf)))),
  true, 'a qualified lead goes to Ready');
reset role;
select is((select l.state || ':' || l.strength || ':' || l.tier || ':' || l.verdict || ':'
                  || (select string_agg(s.kind || ':' || s.strength, ',') from lead_signals s where s.lead_id = l.id)
           from outbound_leads l where l.id = (select id from guard where what = 'readyme')),
  'ready:3:only_phone:fits:no_online_booking:3', 'with its signals, in one step (m4)');
set local role service_role;
select is(public.outbound_lead_ready((select a from fx), (select id from guard where what = 'readyme'), 3::smallint, 'only_phone',
                                     jsonb_build_array(jsonb_build_object('kind', 'no_online_booking', 'strength', 3, 'finding_id', (select id from rf)))),
  false, 'a lead no longer being checked is not moved');
select throws_ok($$ select public.outbound_lead_ready((select a from fx), (select id from guard where what = 'readyother'), 3::smallint, 'only_phone',
                                                      jsonb_build_array(jsonb_build_object('kind', 'no_online_booking', 'strength', 3, 'finding_id', (select id from rf)))) $$,
  '22023', null, 'never with another business''s finding');
reset role;
select is((select l.state || ':' || (select count(*) from lead_signals s where s.lead_id = l.id) from outbound_leads l where l.id = (select id from guard where what = 'readyother')),
  'finding:0', 'and then nothing of it is written');
select is((select count(*) from lead_signals s where s.lead_id = (select id from guard where what = 'readyme')), 1::bigint, 'nor a second signal for the lead already in Ready');

-- m2: the plan moves by an area's key, merged into the plan as it is now
set local role service_role;
select lives_ok($$ select public.outbound_run_plan_set((select a from fx), (select run from fx), 'harris', true) $$, 'the pipeline moves the plan on');
reset role;
select is((select (coverage_plan ->> 'current') || ':' || (coverage_plan ->> 'warn') || ':' || jsonb_array_length(coverage_plan -> 'areas') from outbound_runs where id = (select run from fx)),
  '1:true:2', 'to the area named, with its warning (m2)');
update outbound_runs set coverage_plan = jsonb_set(coverage_plan, '{areas}', '[{"key": "pasco", "name": "Pasco", "state": "FL"}]'::jsonb || (coverage_plan -> 'areas'))
where id = (select run from fx); -- a person adds an area before it
set local role service_role;
select public.outbound_run_plan_set((select a from fx), (select run from fx), 'harris', false);
select public.outbound_run_plan_set((select a from fx), (select run from fx), 'gone', true); -- an area a person removed meanwhile: no move
reset role;
select is((select (coverage_plan ->> 'current') || ':' || (coverage_plan ->> 'warn') || ':' || (coverage_plan -> 'areas' -> 0 ->> 'key') from outbound_runs where id = (select run from fx)),
  '2:true:pasco', 'by its key, never an index a person''s edit moved; the person''s areas kept');
set local role service_role;
select public.outbound_run_plan_set((select a from fx), (select run from fx), null, true);
reset role;
select is((select coverage_plan ->> 'current' from outbound_runs where id = (select run from fx)), '3', 'no area: the plan is used up');

-- m12: while a Texas area is skipped, a later area of the plan is pulled without moving the plan
insert into private.place_records (source, source_id, release, area, name, category, city, state, postal, phone_e164, website, domain)
values ('overture', 'x1', 'r1', 'pasco', 'Pasco Air', 'hvac', 'Dade City', 'FL', '33523', '+13525550112', 'https://pasco-air.example', 'pasco-air.example');
update outbound_runs set coverage_plan = '{"areas": [{"key": "harris", "name": "Harris County", "state": "TX"}, {"key": "pasco", "name": "Pasco", "state": "FL"}], "current": 0}'
where id = (select run from fx);
set local role service_role;
select throws_ok($$ select * from public.outbound_candidates((select a from fx), (select run from fx), 50) $$, 'OB017', null, 'the current Texas area is refused');
select is((select array_agg(c.name || ':' || c.area) from public.outbound_candidates((select a from fx), (select run from fx), 50, 'pasco') c), array['Pasco Air:pasco'],
  'a later area of the plan is pulled by its key (m12)');
select throws_ok($$ select * from public.outbound_candidates((select a from fx), (select run from fx), 50, 'harris') $$, 'OB017', null, 'a Texas area named is refused too');
select throws_ok($$ select * from public.outbound_candidates((select a from fx), (select run from fx), 50, 'tampa-bay') $$, '22023', null,
  'only an area of the plan from the current one on');
reset role;
select is((select coverage_plan ->> 'current' from outbound_runs where id = (select run from fx)), '0', 'the plan did not move');

-- m6: room for the counts of 50 areas, and the day's pull in its own columns
select lives_ok($$ update outbound_runs set find_counts = jsonb_build_object('pad', repeat('x', 30000)), find_day = current_date, find_left = 12 where id = (select run from fx) $$,
  'the counts have room for 50 areas, and the day''s pull has its own columns (m6)');

-- ---------------------------------------------------------------- fix round 2 (EN451)
-- M4, M5: one shared-host list; tests/unit/outreach/parity.test.ts keeps these literals equal to tests/fixtures/outreach/shared-hosts.json
-- and to src/lib/business-audit/hosts.ts
select is(private.shared_hosts(), (select array_agg(d order by n) from jsonb_array_elements_text(($shared_hosts$["facebook.com", "fb.com", "fb.me", "fb.watch", "m.me", "messenger.com", "instagram.com", "instagr.am", "ig.me", "tiktok.com", "youtube.com", "youtu.be", "google.com", "goo.gl", "goo.gle", "g.page", "g.co", "linkedin.com", "twitter.com", "x.com", "pinterest.com", "threads.net", "linktr.ee", "yelp.com", "nextdoor.com", "angi.com", "angieslist.com", "homeadvisor.com", "thumbtack.com", "bbb.org", "yellowpages.com", "yp.com", "superpages.com", "houzz.com", "porch.com", "manta.com", "mapquest.com", "bark.com", "networx.com", "buildzoom.com", "alignable.com", "wix.com", "godaddy.com", "squareup.com"]$shared_hosts$)::jsonb) with ordinality t (d, n)),
  'private.shared_hosts() is shared-hosts.json''s list, in order');
select is(private.site_builders(), (select array_agg(d order by n) from jsonb_array_elements_text(($site_builders$["wixsite.com", "godaddysites.com", "business.site", "square.site", "myshopify.com", "github.io", "weebly.com", "wordpress.com", "blogspot.com", "webflow.io", "carrd.co", "squarespace.com"]$site_builders$)::jsonb) with ordinality t (d, n)),
  'private.site_builders() is shared-hosts.json''s builders, in order');
select is((select array_agg(private.outbound_shared_domain(d) order by n)
           from unnest(array['facebook.com', 'WWW.Facebook.com.', 'm.facebook.com', 'sites.google.com', 'linktr.ee', 'angi.com', 'wixsite.com', 'joes.wixsite.com',
                             'joes.weebly.com', 'notfacebook.com', 'coolbreeze.example', null]) with ordinality t (d, n)),
  array[true, true, true, true, true, true, true, false, false, false, false, false], 'a shared host: itself and its subdomains, a builder''s bare domain only');
select is((select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r,
                                unnest(array['private.shared_hosts()', 'private.site_builders()', 'private.outbound_shared_domain(text)', 'private.outbound_plan_current(jsonb)']) f
           where has_function_privilege(r, f, 'execute')),
  0::bigint, 'the new private helpers are executable by no API role');

-- a run of its own: Lee, then the twins' area, then one more
insert into outbound_runs (client_id, kind, name, status, trades, coverage_plan)
select a, 'prospecting', 'Round two', 'running', '{hvac,plumbing}',
       '{"areas": [{"key": "lee", "name": "Lee", "state": "FL"}, {"key": "twins", "name": "Twins", "state": "FL"}, {"key": "extra", "name": "Extra", "state": "FL"}], "current": 0}'
from fx;
create temp table fx2 as select id as run from outbound_runs where name = 'Round two';
grant select on fx2 to service_role, authenticated;
-- the twins' area: a no-site record and its own-site twin (one number), a site and its www. twin (one domain), two Facebook-only businesses
insert into private.place_records (source, source_id, release, area, name, category, city, state, postal, phone_e164, website, domain)
values ('overture', 't1', 'r1', 'twins', 'Twin Air', 'hvac', 'Sarasota', 'FL', '34230', '+19415559001', null, null),
       ('overture', 't2', 'r1', 'twins', 'Twin Bee', 'hvac', 'Sarasota', 'FL', '34231', '+19415559002', 'https://twin-b.example', 'twin-b.example'),
       ('overture', 't3', 'r1', 'twins', 'Face One', 'hvac', 'Sarasota', 'FL', '34232', '+19415559003', 'https://www.facebook.com', 'facebook.com'),
       ('overture', 't4', 'r1', 'twins', 'Twin Air', 'hvac', 'Sarasota', 'FL', '34236', '+19415559001', 'https://twin-a.example', 'twin-a.example'),
       ('overture', 't5', 'r1', 'twins', 'Twin Bee Heating', 'plumbing', 'Sarasota', 'FL', '34237', '+19415559004', 'https://www.twin-b.example', 'www.twin-b.example'),
       ('overture', 't6', 'r1', 'twins', 'Face Two', 'hvac', 'Sarasota', 'FL', '34238', '+19415559005', 'https://www.facebook.com', 'facebook.com');
insert into pl select source_id, id from private.place_records where source_id in ('t1', 't2', 't3', 't4', 't5', 't6');

-- m2: the plan's current area by its key, so a person's edit of the areas before it never moves the work
set local role service_role;
select public.outbound_run_plan_set((select a from fx), (select run from fx2), 'twins', null);
reset role;
select is((select (coverage_plan ->> 'current') || ':' || (coverage_plan ->> 'current_key') from outbound_runs where id = (select run from fx2)), '1:twins',
  'the pipeline writes the current area with its key (m2)');
update outbound_runs set coverage_plan = jsonb_set(coverage_plan, '{areas}', (coverage_plan -> 'areas') - 0) where id = (select run from fx2); -- a person removes Lee
select is((select private.outbound_plan_current(coverage_plan) || ':' || (coverage_plan ->> 'current') from outbound_runs where id = (select run from fx2)), '0:1',
  'the current area is still Twins by its key, though its number now names Extra');
set local role service_role;
select is((select array_agg(s.area order by s.area) from public.outbound_supply((select a from fx), (select run from fx2)) s), array['extra', 'twins'],
  'the supply counts from the current area by its key (m2)');

-- N3: with the next candidates come their twins (a number's last 10 digits, an own domain), never a shared host's
select is((select array_agg(c.name || ':' || c.area order by c.id) from public.outbound_candidates((select a from fx), (select run from fx2), 3) c),
  array['Twin Air:twins', 'Twin Bee:twins', 'Face One:twins', 'Twin Air:twins', 'Twin Bee Heating:twins'],
  'the next three candidates of the current area by its key, with their unseen twins; another Facebook-only business is no twin (N3, m2)');

-- M4: a shared host's domain is never a seen key, so one Facebook-only business never hides another
select lives_ok($$ select public.outbound_seen_add((select a from fx), array[pg_temp.place('t3')], null) $$, 'a Facebook-only business is dropped');
reset role;
select is((select count(*) from outbound_seen where client_id = (select a from fx) and key_kind = 'domain' and key_hash = private.outbound_seen_hash('domain', 'facebook.com')),
  0::bigint, 'and its domain is no seen key (M4)');
insert into outbound_seen (client_id, key_kind, key_hash, reason) select a, 'domain', private.outbound_seen_hash('domain', 'facebook.com'), 'not_finished' from fx;
select is(private.outbound_place_seen((select a from fx), 'facebook.com', '+19415559005', 'Face Two', '34238'), false,
  'nor read as one, even when an older row holds it');
set local role service_role;
insert into guard select 'facetwo', public.outbound_leads_add((select a from fx), (select run from fx2), pg_temp.lead('facetwo', array[pg_temp.place('t6')]) || '{"state": "check"}')
  from fx2;
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$ select public.outbound_lead_decide((select a from fx), (select id from guard where what = 'facetwo'), 'skip', 'not_our_kind', null, null, null) $$,
  'a person skips the other Facebook-only business');
reset role;
select is((select count(*) from outbound_seen s where s.client_id = (select a from fx) and s.key_kind = 'domain' and s.key_hash = private.outbound_seen_hash('domain', 'facebook.com')
           and s.lead_id is not null), 0::bigint, 'and its Facebook domain is no key of the skip either (M4)');
select is((select count(*) from outbound_seen s where s.lead_id = (select id from guard where what = 'facetwo') and s.key_kind = 'phone'), 1::bigint,
  'its number is');

-- m2: used up, the plan keeps no current key
set local role service_role;
select public.outbound_run_plan_set((select a from fx), (select run from fx2), null, true);
reset role;
select is((select (coverage_plan ->> 'current') || ':' || (coverage_plan ? 'current_key')::text from outbound_runs where id = (select run from fx2)), '2:false',
  'a used-up plan has no current key');

select * from finish();
rollback;

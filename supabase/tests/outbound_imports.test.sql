begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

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
  delete from private.import_chunks;
  delete from private.place_records;
  delete from private.licence_records;
end $$;

-- Task R6a-2 (spec "The import runner", "Data", "Jobs"; EN416, EN430; EN428 C13, C19, C22): the import runner's database side. The service
-- role's entry points, the chunks (one running chunk per source, a lease, three tries), the upserts by Overture id and by licence, an area's
-- rows replaced per release, a licence file's rows replaced per import, place_records_for_area re-created (its access check first) and the
-- worker's cron job. Fixtures (superuser; rolled back): agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency
-- account, client B a client account, client Z an own account in Deleted. Areas and businesses are made up.
insert into agencies (name) values ('agency-1');
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version)
  select a.id, v.n, 'ai-agency', 1 from agencies a, (values ('A'), ('B'), ('Z')) v (n);
insert into client_plans (client_id, internal) select id, name in ('A', 'Z') from clients on conflict (client_id) do update set internal = excluded.internal;
update clients set deleted_at = now() where name = 'Z';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');
insert into outbound_runs (client_id, kind, name, status, trades, coverage_plan)
  select c.id, 'prospecting', v.n, v.s, v.t::text[],
         jsonb_build_object('areas', v.areas::jsonb, 'current', 0)
  from clients c join (values
    ('A', 'Tampa', 'draft', '{hvac,plumbing,bogus}', '[{"key": "tampa-bay", "name": "Tampa Bay", "state": "FL"}, {"key": "seminole", "name": "Seminole County", "state": "FL"}]'),
    ('A', 'Finished', 'done', '{roofing}', '[{"key": "orlando", "name": "Orlando", "state": "FL"}]'),
    ('B', 'Client run', 'draft', '{law}', '[{"key": "jacksonville", "name": "Jacksonville", "state": "FL"}]'),
    ('Z', 'Deleted', 'draft', '{electrical}', '[{"key": "jacksonville", "name": "Jacksonville", "state": "FL"}]')) v (c, n, s, t, areas) on v.c = c.name;

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b;
grant select on fx to authenticated;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- a place row as the import's TS sends it
create function pg_temp.place(p_id text, p_name text, p_site text) returns jsonb language sql as $$
  select jsonb_build_object('source_id', p_id, 'name', p_name, 'website', p_site, 'domain', null, 'emails', '[]'::jsonb, 'licence_lines', '["meta: CDLA-Permissive-2.0"]'::jsonb,
                            'phone_e164', '+18135550101', 'state', 'FL', 'confidence', 0.9);
$$;
create function pg_temp.licence(p_type text, p_trade text, p_number text) returns jsonb language sql as $$
  select jsonb_build_object('state', 'FL', 'licence_type', p_type, 'trade', p_trade, 'licence_number', p_number, 'business_name', 'Made Up Co', 'county', 'HILLSBOROUGH',
                            'phone_personal', false, 'expires_on', '2026-08-31');
$$;
create function pg_temp.chunk(p_source text, p_area text, p_trade text, p_release text) returns private.import_chunks language sql as $$
  select * from private.import_chunks where source = p_source and area = p_area and trade = p_trade and release = p_release;
$$;

-- ---------------------------------------------------------------- catalog
select is((select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['private.import_chunks', 'private.import_runner']) t
           where has_table_privilege(r, t, 'select,insert,update,delete')),
  0::bigint, 'the import chunks and the import lease have no API grant');
select is(
  (select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ',' || has_function_privilege('authenticated', p.oid, 'execute')
                    || ',' || has_function_privilege('service_role', p.oid, 'execute') || ',' || p.prosecdef || ',' || coalesce(p.proconfig @> array['search_path=""'], false)
                    order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('import_due', 'import_overture_wanted', 'import_chunks_plan', 'import_chunk_claim', 'import_chunk_stop', 'place_records_import', 'licence_records_import',
                       'import_run_take', 'import_run_release')),
  array['import_chunk_claim:false,false,true,true,true', 'import_chunk_stop:false,false,true,true,true', 'import_chunks_plan:false,false,true,true,true',
        'import_due:false,false,true,true,true', 'import_overture_wanted:false,false,true,true,true', 'import_run_release:false,false,true,true,true',
        'import_run_take:false,false,true,true,true', 'licence_records_import:false,false,true,true,true', 'place_records_import:false,false,true,true,true'],
  'the import''s entry points: one each, the service role''s only, security definer with an empty search_path');
select is((select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, 'private.call_outreach_worker()', 'execute')),
  0::bigint, 'the cron call is executable by no API role');
select is((select schedule || ' ' || command from cron.job where jobname = 'outreach-worker'), '* * * * * select private.call_outreach_worker()',
  'pg_cron calls the outreach worker every minute');
select is(private.call_outreach_worker(), null, 'while the Vault has no outreach_worker_url the cron call does nothing');
select ok((select position('perform private.require_client_access(p_client_id)' in prosrc) between 1 and position('perform private.require_trifecta_account' in prosrc)
                  and prosrc ~ '^\s*begin\s*perform private\.require_client_access\(p_client_id\);'
           from pg_proc where oid = to_regprocedure('public.place_records_for_area(bigint, text)')),
  'place_records_for_area checks access first, then Trifecta''s own account (R6a-1''s pins)');
select is((select pg_get_function_result(to_regprocedure('public.place_records_for_area(bigint, text)'))),
  'TABLE(id bigint, name text, category text, address text, city text, state text, postal text, website text, domain text, phone_e164 text, brand text, confidence real, operating_status text, release text, licence_lines text[])',
  'and lists what the import fills, with the sources'' licence lines for the credits');
select col_not_null('private', 'licence_records', 'trade', 'every licence row has its trade');

-- ---------------------------------------------------------------- what is wanted and due
select is((select array_agg((area ->> 'key') || ':' || trade order by area ->> 'key', trade) from public.import_overture_wanted()),
  array['seminole:hvac', 'seminole:plumbing', 'tampa-bay:hvac', 'tampa-bay:plumbing'],
  'wanted: the areas and our trades of Trifecta''s own prospecting runs, not a done run, a client account''s or a deleted client''s');
update agencies set is_demo = true where name = 'agency-1';
select is((select count(*) from public.import_overture_wanted()), 0::bigint, 'nor a demo agency''s');
update agencies set is_demo = false where name = 'agency-1';
select is(public.import_due(), '{"chunks": false, "licences": true, "overture": true}'::jsonb, 'nothing planned: the licence files and the wanted areas are due');
select public.import_chunks_plan('[{"source": "overture", "area": "orlando", "trade": "roofing", "release": "2026-10-21.0"}]');
select is((public.import_due() ->> 'licences')::boolean, true, 'an Overture chunk planned this week is not the licence files planned (M8a)');
delete from private.import_chunks where area = 'orlando';

select is(public.import_chunks_plan(jsonb_build_array(
  jsonb_build_object('source', 'overture', 'area', 'tampa-bay', 'trade', 'hvac', 'release', '2026-10-21.0', 'spec', '{"state": "FL", "counties": ["Hillsborough County"]}'::jsonb),
  jsonb_build_object('source', 'overture', 'area', 'tampa-bay', 'trade', 'plumbing', 'release', '2026-10-21.0'),
  jsonb_build_object('source', 'overture', 'area', 'seminole', 'trade', 'hvac', 'release', '2026-10-21.0'),
  jsonb_build_object('source', 'overture', 'area', 'seminole', 'trade', 'plumbing', 'release', '2026-10-21.0'),
  jsonb_build_object('source', 'dbpr_construction', 'release', '2026-10-25'),
  jsonb_build_object('source', 'dbpr_electrical', 'release', '2026-10-25'),
  jsonb_build_object('source', 'tdlr', 'trade', 'hvac', 'release', '2026-10-25'),
  jsonb_build_object('source', 'tdlr', 'trade', 'electrical', 'release', '2026-10-25'))), 8, 'planning queues each chunk');
update private.import_chunks set status = 'done', planned_at = now() - interval '40 days' where source = 'overture' and area = 'seminole';
select is(public.import_chunks_plan('[{"source": "overture", "area": "seminole", "trade": "hvac", "release": "2026-10-21.0"}]'), 0,
  'planning a chunk again queues nothing new');
select is((select status || ':' || (planned_at = now()) from pg_temp.chunk('overture', 'seminole', 'hvac', '2026-10-21.0')), 'done:true',
  'it only notes when it was planned: a done chunk stays done');
select is(public.import_due(), '{"chunks": true, "licences": false, "overture": true}'::jsonb,
  'due: chunks to run; the licence files planned this week; one wanted pair not planned for 30 days');
update private.import_chunks set status = 'failed', failures = 3, error_code = 'OVERTURE_READ', planned_at = now(), done_at = now() - interval '2 hours'
  where source = 'overture' and area = 'seminole' and trade = 'plumbing';
select is((public.import_due() ->> 'overture')::boolean, false, 'a chunk that failed less than a day ago waits ...');
update private.import_chunks set done_at = now() - interval '25 hours' where source = 'overture' and area = 'seminole' and trade = 'plumbing';
select is((public.import_due() ->> 'overture')::boolean, true, '... one that failed more than a day ago is due again, not after 30 days (M2)');
select is(public.import_chunks_plan('[{"source": "overture", "area": "seminole", "trade": "plumbing", "release": "2026-10-21.0"}]'), 0, 'planning it again ...');
select is((select status || ':' || failures || ':' || (locked_until is null) from pg_temp.chunk('overture', 'seminole', 'plumbing', '2026-10-21.0')), 'queued:0:true',
  '... queues it again, its tries counted afresh');
update private.import_chunks set status = 'done' where source = 'overture' and area = 'seminole';

-- ---------------------------------------------------------------- claims
create temp table claimed as select * from public.import_chunk_claim(array['overture']);
select is((select area || ':' || trade || ':' || (locked_until = now() + interval '6 minutes') from claimed), 'tampa-bay:hvac:true',
  'a claim takes the oldest queued chunk of the sources asked for, leased for 6 minutes (longer than the route''s 300 s)');
select is((select status from private.import_chunks where id = (select id from claimed)), 'running', 'and marks it running');
select is((select count(*) from public.import_chunk_claim(array['overture'])), 0::bigint, 'one running chunk per source: no second Overture chunk at once');
select is((select source from public.import_chunk_claim(array['overture', 'tdlr'])), 'tdlr', 'another source''s chunk is claimed meanwhile');
select is((select count(*) from public.import_chunk_claim(array['tdlr'])), 0::bigint, 'and only one TDLR chunk at a time (its 1-second crawl delay)');

-- ---------------------------------------------------------------- places
insert into private.place_records (source, source_id, release, area, name, category, website, prescreen, prescreened_at)
values ('overture', 'old-hvac', '2026-09-23.0', 'tampa-bay', 'Gone Cooling', 'hvac', null, null, null),
       ('overture', 'kept-site', '2026-09-23.0', 'tampa-bay', 'Same Site Air', 'hvac', 'https://same.example', '{"http": 200}', now()),
       ('overture', 'new-site', '2026-09-23.0', 'tampa-bay', 'Moved Site Air', 'hvac', 'https://old.example', '{"http": 200}', now()),
       ('overture', 'old-plumbing', '2026-09-23.0', 'tampa-bay', 'Old Plumbing', 'plumbing', null, null, null),
       ('overture', 'other-area', '2026-09-23.0', 'orlando', 'Orlando Air', 'hvac', null, null, null);
select is(public.place_records_import((select id from claimed), now(), jsonb_build_array(pg_temp.place('a-1', 'Air One', null)), 1, false), null,
  'a write without the claim''s lease is refused (null) ...');
select is((select count(*) from private.place_records where source_id = 'a-1'), 0::bigint, '... and writes nothing');
select is(public.place_records_import((select id from claimed), (select locked_until from claimed),
  jsonb_build_array(pg_temp.place('a-1', 'Air One', null), pg_temp.place('kept-site', 'Same Site Air', 'https://same.example'), pg_temp.place('a-1', 'Air One', null)), 2, false), 2,
  'under the lease a batch is upserted by Overture id (an id twice in a batch counts once)');
select is((select release || ':' || area || ':' || category || ':' || (prescreen is not null) from private.place_records where source_id = 'kept-site'), '2026-10-21.0:tampa-bay:hvac:true',
  'the chunk gives the release, the area and the trade; the same site keeps its pre-screen');
select is((select progress || ':' || written || ':' || status from private.import_chunks where id = (select id from claimed)), '2:2:running', 'the chunk notes how far it got');
select is(public.place_records_import((select id from claimed), (select locked_until from claimed), jsonb_build_array(pg_temp.place('new-site', 'Moved Site Air', 'https://new.example')), 3, true), 1,
  'the last batch ...');
select is((select string_agg(source_id || ':' || release, ',' order by source_id) from private.place_records),
  'a-1:2026-10-21.0,kept-site:2026-10-21.0,new-site:2026-10-21.0,old-plumbing:2026-09-23.0,other-area:2026-09-23.0',
  '... replaces the area''s rows of that trade from an earlier release; another trade''s and another area''s stay');
select is((select (prescreen is null) || ':' || (prescreened_at is null) from private.place_records where source_id = 'new-site'), 'true:true', 'a new site drops its old pre-screen');
select is((select status || ':' || (locked_until is null) from private.import_chunks where id = (select id from claimed)), 'done:true', 'and the chunk is done');
insert into private.import_chunks (source, area, trade, release, status, locked_until) values ('overture', 'pinellas', 'hvac', '2026-10-21.0', 'running', now() + interval '6 minutes');
select is(public.place_records_import((select id from pg_temp.chunk('overture', 'pinellas', 'hvac', '2026-10-21.0')), now() + interval '6 minutes',
  jsonb_build_array(pg_temp.place('kept-site', 'Same Site Air', 'https://same.example')), 1, true), 1, 'another area''s chunk writes its own row of a place ...');
select is((select string_agg(area || ':' || release, ',' order by area) from private.place_records where source_id = 'kept-site'), 'pinellas:2026-10-21.0,tampa-bay:2026-10-21.0',
  '... and the first area keeps its row: a place is keyed per area (I1; R6a-5 dedupes across areas)');

-- ---------------------------------------------------------------- tries
select public.import_chunk_stop(id, locked_until, 'IMPORT_HTTP_503') from private.import_chunks where source = 'tdlr' and status = 'running';
select is((select status || ':' || failures || ':' || error_code || ':' || (locked_until = now() + interval '10 minutes') from private.import_chunks where source = 'tdlr' and trade = 'hvac'),
  'queued:1:IMPORT_HTTP_503:true', 'a failed try goes back to the queue, counted, and waits 10 minutes');
create temp table tdlr_e as select * from public.import_chunk_claim(array['tdlr']);
select is((select trade from tdlr_e), 'electrical', 'a waiting chunk is passed over: the next one is claimed');
create temp table elec as select * from public.import_chunk_claim(array['dbpr_electrical']);
update private.import_chunks set failures = 2 where id = (select id from elec);
select public.import_chunk_stop((select id from elec), (select locked_until from elec), 'IMPORT_BAD_FILE');
select is((select status || ':' || failures || ':' || error_code || ':' || (done_at = now()) from private.import_chunks where id = (select id from elec)), 'failed:3:IMPORT_BAD_FILE:true',
  'the third failed try fails the chunk, noting when');
create temp table plumb as select * from public.import_chunk_claim(array['overture']);
select public.import_chunk_stop((select id from plumb), (select locked_until from plumb), null);
select is((select area || ':' || trade || ':' || status || ':' || failures || ':' || (locked_until is null) from private.import_chunks where id = (select id from plumb)),
  'tampa-bay:plumbing:queued:0:true', 'a paused chunk (the run''s time is up) is queued again at once, not counted');
update private.import_chunks set status = 'running', locked_until = now() - interval '1 minute', progress = 500 where id = (select id from plumb);
select is((select (c.id = (select id from plumb)) || ':' || c.progress from public.import_chunk_claim(array['overture']) c), 'true:500',
  'a chunk whose lease ran out (a lost run) is claimed again and goes on from where it got');
select is((select failures from private.import_chunks where id = (select id from plumb)), 1, 'the lost run counts as a failed try');
update private.import_chunks set locked_until = now() - interval '1 minute', failures = 2 where id = (select id from plumb);
select is((select count(*) from public.import_chunk_claim(array['overture'])), 0::bigint, 'a third lost run ...');
select is((select status || ':' || error_code || ':' || (done_at = now()) from private.import_chunks where id = (select id from plumb)), 'failed:CHUNK_LOST:true', '... fails the chunk');

-- ---------------------------------------------------------------- licences (EN416: Texas rows import while Texas prospecting is off)
insert into private.licence_records (state, board, licence_type, trade, licence_number, imported_at) values
  ('FL', 'dbpr_construction', 'CAC', 'hvac', 'CAC-OLD', now() - interval '7 days'),
  ('FL', 'dbpr_construction', 'CAC', 'hvac', 'CAC-KEPT', now() - interval '7 days'),
  ('TX', 'tdlr', 'Electrical Contractor', 'electrical', 'E-OLD', now() - interval '7 days'),
  ('TX', 'tdlr', 'A/C Contractor', 'hvac', 'AC-OLD', now() - interval '7 days'),
  ('TX', 'tsbpe', 'RMP', 'plumbing', '40001', now() - interval '7 days');
create temp table dbpr as select * from public.import_chunk_claim(array['dbpr_construction']);
select is(public.licence_records_import((select id from dbpr), (select locked_until from dbpr),
  jsonb_build_array(pg_temp.licence('CAC', 'hvac', 'CAC-KEPT'), pg_temp.licence('CFC', 'plumbing', 'CFC-NEW')), 2, true), 2,
  'a licence file''s rows are upserted by licence, under the chunk''s board');
select is((select string_agg(board || ':' || licence_number, ',' order by board, licence_number) from private.licence_records),
  'dbpr_construction:CAC-KEPT,dbpr_construction:CFC-NEW,tdlr:AC-OLD,tdlr:E-OLD,tsbpe:40001',
  'the finished file replaces its board''s rows: a licence no longer in the file goes, other boards'' stay');
select is((select imported_at = now() and business_name = 'Made Up Co' and expires_on = '2026-08-31' and county = 'HILLSBOROUGH' from private.licence_records where licence_number = 'CAC-KEPT'),
  true, 'a licence seen again is updated');
select is(public.licence_records_import((select id from tdlr_e), (select locked_until from tdlr_e), jsonb_build_array(
  jsonb_build_object('state', 'TX', 'licence_type', 'Electrical Contractor', 'trade', 'electrical', 'licence_number', 'E-NEW', 'county', 'DALLAS'),
  jsonb_build_object('state', 'TX', 'licence_type', 'A/C Contractor', 'trade', 'hvac', 'licence_number', 'AC-STRAY')), 5000, true), 1,
  'a TDLR chunk writes its own licence type''s rows only');
select is((select string_agg(licence_number, ',' order by licence_number) from private.licence_records where board = 'tdlr'), 'AC-OLD,E-NEW',
  'and replaces only that type''s rows');
insert into private.licence_records (state, board, licence_type, trade, licence_number, imported_at)
  select 'TX', 'tsbpe', 'RMP', 'plumbing', n::text, now() - interval '7 days' from generate_series(40002, 40005) n;
insert into private.import_chunks (source, release, status, locked_until) values ('tsbpe', '2026-11-01', 'running', now() + interval '6 minutes');
select is(public.licence_records_import((select id from pg_temp.chunk('tsbpe', '', '', '2026-11-01')), now() + interval '6 minutes',
  jsonb_build_array(jsonb_build_object('state', 'TX', 'licence_type', 'RMP', 'trade', 'plumbing', 'licence_number', '40001')), 1, true, 'sha-a'), -1,
  'a file with fewer than half of the board''s rows does not replace them (-1, M3) ...');
select is((select count(*) from private.licence_records where board = 'tsbpe'), 5::bigint, '... every row of the board is kept ...');
select is((select status || ':' || file_sha256 from pg_temp.chunk('tsbpe', '', '', '2026-11-01')), 'running:sha-a',
  '... the chunk is not done, and it keeps the file''s hash (a re-downloaded file that differs starts over)');

-- ---------------------------------------------------------------- one import anywhere at a time (M4)
create temp table lease as select public.import_run_take(330) as token;
select isnt((select token from lease), null, 'the import lease is taken ...');
select is(public.import_run_take(330), null, '... and while it holds nobody else takes it');
select public.import_run_release(gen_random_uuid());
select is(public.import_run_take(330), null, 'another token does not let it go');
select public.import_run_release((select token from lease));
select isnt(public.import_run_take(330), null, 'once let go it is taken again');
update private.import_runner set locked_until = now() - interval '1 second';
select isnt(public.import_run_take(330), null, 'and a lease that ran out (a run that died) is taken over');

-- ---------------------------------------------------------------- who reads and runs it
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies where name = 'agency-1';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select string_agg(name || ':' || release || ':' || array_to_string(licence_lines, ';'), ',' order by name) from public.place_records_for_area((select a from fx), 'tampa-bay')),
  'Air One:2026-10-21.0:meta: CDLA-Permissive-2.0,Moved Site Air:2026-10-21.0:meta: CDLA-Permissive-2.0,Old Plumbing:2026-09-23.0:,Same Site Air:2026-10-21.0:meta: CDLA-Permissive-2.0',
  'Trifecta''s own account reads its area with the import''s fields');
select throws_ok($$ select public.place_records_for_area((select b from fx), 'tampa-bay') $$, 'OB018', null, 'a client account still may not');
reset role;
set local role service_role;
select lives_ok($$ select public.import_due() $$, 'the service role runs the import''s entry points');
reset role;

select * from finish();
rollback;

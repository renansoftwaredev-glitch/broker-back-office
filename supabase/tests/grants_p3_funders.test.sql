begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(19);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 4 (spec §4.1; ruling P7): funders and funder codes. Fixtures (superuser; rolled back): agency A with member A1 (owner).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies where name = 'agency-a';
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

-- ---------------------------------------------------------------- seed

select is((select array_agg(funder_key || ' ' || kind || ' ' || data_origin || ' ' || coalesce((select p.funder_key from grant_funders p where p.id = f.parent_funder_id), '-')
                            order by funder_key) from grant_funders f where funder_key in ('us:nsf', 'us:hhs', 'us:hhs-nih')),
  array['us:hhs federal_agency live -', 'us:hhs-nih federal_subagency live us:hhs', 'us:nsf federal_agency live -'],
  'NSF, HHS and NIH (under HHS) are seeded live');
select is((select array_agg(c.source_key || '/' || c.code || ' ' || f.funder_key order by c.source_key, c.code) from grant_funder_codes c
           join grant_funders f on f.id = c.funder_id where f.funder_key in ('us:nsf', 'us:hhs', 'us:hhs-nih')),
  array['grants_gov/HHS us:hhs', 'grants_gov/HHS-NIH11 us:hhs-nih', 'grants_gov/NSF us:nsf', 'usaspending/National Institutes of Health us:hhs-nih',
        'usaspending/National Science Foundation us:nsf'], 'the five seeded funder codes');
select ok((select bool_and(retrieved_from ~ '^https://www\.(nsf|hhs|nih)\.gov$') from grant_funders where funder_key in ('us:nsf', 'us:hhs', 'us:hhs-nih')),
  'each seeded funder was retrieved from the agency''s own site');

-- ---------------------------------------------------------------- checks and constraints

select throws_ok($$insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('US:NSF', 'x', 'other', 'live', 'https://x.gov')$$,
  '23514', null, 'an upper-case funder key is refused');
select throws_ok($$insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:zzz', 'x', 'club', 'live', 'https://x.gov')$$,
  '23514', null, 'an unknown kind is refused');
select throws_ok($$insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:zzz', 'x', 'other', null, 'https://x.gov')$$,
  '23502', null, 'data_origin is required');
select throws_ok($$insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:zzz', 'x', 'other', 'live', null)$$,
  '23502', null, 'retrieved_from is required');
select throws_ok($$update grant_funders set parent_funder_id = id where funder_key = 'us:nsf'$$, '23514', null, 'a funder cannot be its own parent');
select throws_ok($$update grant_funders set parent_funder_id = (select id from grant_funders where funder_key = 'us:hhs-nih') where funder_key = 'us:hhs'$$,
  '23514', null, 'a two-row cycle is refused');
select throws_ok($$insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:zzz', 'x', 'other', 'fixture', 'tests')$$,
  'GR008', null, 'a fixture funder without the seed flag raises GR008');

-- ---------------------------------------------------------------- chain, descendants, of

select is(public.grant_funder_chain((select id from grant_funders where funder_key = 'us:hhs-nih')),
  array[(select id from grant_funders where funder_key = 'us:hhs-nih'), (select id from grant_funders where funder_key = 'us:hhs')],
  'the chain of NIH is NIH then HHS');
select is(public.grant_funder_chain((select id from grant_funders where funder_key = 'us:nsf')), array[(select id from grant_funders where funder_key = 'us:nsf')],
  'a top-level funder''s chain is itself');
select is(public.grant_funder_descendants((select id from grant_funders where funder_key = 'us:hhs')),
  array[(select id from grant_funders where funder_key = 'us:hhs'), (select id from grant_funders where funder_key = 'us:hhs-nih')],
  'the descendants of HHS hold HHS and NIH');
select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "p3f-1", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
  "title": "A grant", "funder_code": "HHS-NIH11", "official_url": "https://grants.gov/search-results-detail/1", "source_status": "posted"}'::jsonb);
select is(public.grant_funder_of((select id from grant_opportunities where source_id = 'p3f-1')), (select id from grant_funders where funder_key = 'us:hhs-nih'),
  'a grant''s funder is found by its source and funder code');

-- ---------------------------------------------------------------- who reads and writes

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select ok((select count(*) from grant_funders) >= 3, 'an agency member reads the funders');
select throws_ok($$insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:zzz', 'x', 'other', 'live', 'https://x.gov')$$,
  '42501', null, 'a member cannot insert a funder');
select throws_ok($$select public.grant_funder_upsert('{"funder_key": "us:zzz", "name": "x", "kind": "other", "data_origin": "live", "retrieved_from": "https://x.gov"}'::jsonb)$$,
  '42501', null, 'a member cannot call the service-role writer');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_funders$$, '42501', null, 'anonymous cannot read the funders');
reset role;
set local role service_role;
select is(public.grant_funder_upsert('{"funder_key": "us:zzz", "name": "Zed", "kind": "federal_agency", "data_origin": "live", "retrieved_from": "https://x.gov"}'::jsonb) > 0,
  true, 'the service role upserts a funder');
reset role;

select * from finish();
rollback;

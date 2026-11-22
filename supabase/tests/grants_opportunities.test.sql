begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(140);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
end $$;

-- Grant intelligence Task 13 (spec §4.4, §6, §8; F2, F4, R2): the shared grant data (sources, records, changes, source-field rules), the
-- agency's staff-entered grants and rules, and the completeness review. Fixtures (superuser; rolled back at the end):
-- agency 1: O1 owner, A1 admin, S1 staff. Agency 2: O2 owner. P: signed in with a live session, member of no agency.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;

create temp table fx as
select (select id from agencies where name = 'agency-1') as ag1, (select id from agencies where name = 'agency-2') as ag2;
grant select on fx to authenticated, service_role;
-- ids the tests keep, by name, and the upserts' results
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create temp table res (k text, id bigint, changed text[], created boolean);
grant select, insert on res to service_role;
create temp table h (k text, hash text);
grant select, insert on h to service_role;

create function pg_temp.as_user(p_id text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', p_aal)::text, true);
$$;
-- a Grants.gov record as the worker sends it, with p's keys replacing the base ones
create function pg_temp.rec(p jsonb default '{}') returns jsonb language sql immutable as $$
  select '{"source_key": "grants_gov", "source_id": "9001", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
           "record_type": "opportunity", "backend": "legacy", "opportunity_number": "USDA-26-001", "title": "Rural business grant",
           "funder_name": "Department of Agriculture", "funder_code": "USDA", "official_url": "https://grants.gov/search-results-detail/9001",
           "instruments": ["grant"], "source_status": "posted", "open_date": "2026-10-01", "close_date": "2026-12-01",
           "close_date_text": "Dec 1, 2026", "close_time_basis": "unknown", "award_floor_cents": 1000000, "award_ceiling_cents": 50000000,
           "cost_sharing": true, "applicant_codes": ["22", "23"], "eligibility_text": "For-profit businesses in rural areas.",
           "description": "Helps rural small businesses grow.", "attachments": [], "raw": {"id": 9001}}'::jsonb || p
$$;
-- a staff-entered grant of agency 1, with p's keys replacing the base ones
create function pg_temp.staff(p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('agency_id', (select ag1 from fx), 'title', 'Texas small business fund', 'funder_name', 'Texas Commerce',
           'official_url', 'https://www.example.org/grants/fund', 'source_status', 'open', 'close_date', '2026-12-15',
           'close_time_basis', 'unknown', 'instruments', array['grant'], 'eligibility_text', 'Small businesses based in Texas.') || p
$$;
-- a staff rule for agency p_agency, with p's keys replacing the base ones
create function pg_temp.rule(p_agency bigint, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('agency_id', p_agency, 'kind', 'max_employees', 'rule', '{"max": 500}'::jsonb,
           'requirement_text', 'Applicants must have fewer than 500 employees.', 'citation_url', 'https://www.example.org/nofo.pdf',
           'citation_section', 'NOFO p. 3, C.1') || p
$$;
-- a requirement review by agency 1 of p_opportunity's current version (the one the caller reads), with p's keys replacing the base ones:
-- its one sentence resolved as "no requirement" (fix wave A, F-A5: the database derives what is resolved and complete)
create function pg_temp.review(p_opportunity bigint, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('agency_id', (select ag1 from fx), 'opportunity_id', p_opportunity,
           'content_hash', (select content_hash from grant_opportunities where id = p_opportunity),
           'sources_read', '[{"url": "https://grants.gov/search-results-detail/9001", "retrieved_on": "2026-11-14"}]'::jsonb,
           'missing_sources', '[{"name": "NOFO", "reason": "The link returns an error."}]'::jsonb,
           'sentences', '["For-profit businesses in rural areas."]'::jsonb, 'no_requirement', '[{"quote": "For-profit businesses in rural areas."}]'::jsonb) || p
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- ---------------------------------------------------------------- the sources, as seeded

-- Phase 3 Task 3 (20261115000300_grants_sources.sql) seeds seven more beside the three
select is((select array_agg(key order by key) from grant_sources),
  array['ca_grants_portal', 'fac', 'grants_gov', 'licensed_database', 'nih_reporter', 'nsf_awards', 'official_documents', 'sam_listings', 'staff', 'usaspending'],
  'three sources are seeded, and Phase 3''s seven');
select is((select jsonb_build_object('needs_key', needs_key, 'backend', backend, 'coverage', coverage, 'retrieval', retrieval, 'terms_url', terms_url)
           from grant_sources where key = 'grants_gov'),
  '{"needs_key": false, "backend": "legacy", "coverage": "federal", "retrieval": "official_api", "terms_url": "https://www.grants.gov/api"}'::jsonb,
  'Grants.gov: keyless, legacy backend, federal, official API, its terms page');
select is((select needs_key from grant_sources where key = 'sam_listings'), true, 'SAM.gov needs a key');
select is((select count(*) from grant_sources
           where default_close_time is not null or default_close_tz is not null or default_close_citation_url is not null),
  0::bigint, 'no source has a default close time until its official instructions are cited (F2)');

-- ---------------------------------------------------------------- the worker's upsert (service role)

set local role service_role;
select lives_ok($$insert into res select 'first', u.* from grant_opportunity_upsert(pg_temp.rec()) u$$, 'the worker upserts a new record');
select is((select row(created, changed)::text from res where k = 'first'), '(t,{})', 'a new record: created, nothing changed');
insert into ids select 'g', id from res where k = 'first';
select is((select array_agg(kind || ':' || severity || ':' || review_state || ':' || origin order by kind) from grant_requirements
           where opportunity_id = pg_temp.id('g')),
  array['applicant_type:hard:approved:source_field', 'cost_share:hard:approved:source_field', 'request_range:adjustable:approved:source_field'],
  'its source fields become approved rules: applicant codes, cost sharing, and the award range (adjustable)');
select is((select jsonb_build_object('a', (select rule from grant_requirements where opportunity_id = o.id and kind = 'applicant_type'),
                                     'r', (select rule from grant_requirements where opportunity_id = o.id and kind = 'request_range'),
                                     'url', (select array_agg(distinct citation_url) from grant_requirements where opportunity_id = o.id))
           from grant_opportunities o where o.id = pg_temp.id('g')),
  '{"a": {"codes": ["22", "23"]}, "r": {"floor_cents": 1000000, "ceiling_cents": 50000000}, "url": ["https://grants.gov/search-results-detail/9001"]}'::jsonb,
  'each rule carries the field''s values and cites the record''s official page');
insert into ids select 'req:' || kind, id from grant_requirements where opportunity_id = pg_temp.id('g');
select is((select row(data_origin, last_verified_at is not null, retrieved_at is not null, owner_agency_id is null, is_grant)::text
           from grant_opportunities where id = pg_temp.id('g')),
  '(live,t,t,t,t)', 'a live record is verified now, public and a grant');

select lives_ok($$insert into res select 'same', u.* from grant_opportunity_upsert(pg_temp.rec()) u$$, 'the same record again');
select is((select row(created, changed)::text from res where k = 'same'), '(f,{})', 'the same record changes nothing');
select is((select count(*) from grant_opportunity_changes), 0::bigint, 'and writes no change');

select lives_ok($$insert into res select 'moved', u.* from grant_opportunity_upsert(pg_temp.rec('{"close_date": "2026-11-20"}')) u$$,
  'the record comes back with its close date moved');
select is((select row(created, changed)::text from res where k = 'moved'), '(f,{close_date})', 'changed = {close_date}');
select is((select array_agg(fields::text || ' ' || (before ->> 'close_date') || ' ' || (after ->> 'close_date')) from grant_opportunity_changes
           where opportunity_id = pg_temp.id('g')),
  array['{close_date} 2026-12-01 2026-11-20'], 'one change row, with the field and its value before and after');
select is((select count(*) from grant_requirements r join grant_opportunities o on o.id = r.opportunity_id
           where o.id = pg_temp.id('g') and r.derived_from_hash = o.content_hash and r.id in (select id from ids where name like 'req:%')),
  3::bigint, 'the rules are rebuilt from the new version, the unchanged ones keeping their ids');

select lives_ok($$insert into res select 'partial', u.* from grant_opportunity_upsert(pg_temp.rec('{"close_date": "2026-11-20"}') - 'description' - 'raw') u$$,
  'a record without its description (a search page, not the detail)');
select is((select row(r.changed, o.description, o.raw)::text from res r join grant_opportunities o on o.id = r.id where r.k = 'partial'),
  '({},"Helps rural small businesses grow.","{""id"": 9001}")', 'a field the worker leaves out keeps its stored value: nothing is blanked');

select lives_ok($$insert into res select 'codes', u.* from grant_opportunity_upsert(pg_temp.rec('{"close_date": "2026-11-20", "applicant_codes": ["23"]}')) u$$,
  'the applicant codes change');
select is((select row(r.changed, (select rule from grant_requirements where opportunity_id = r.id and kind = 'applicant_type'))::text
           from res r where r.k = 'codes'),
  '({applicant_codes},"{""codes"": [""23""]}")', 'the change is recorded and the applicant rule follows it');
select is((select id from grant_requirements where opportunity_id = pg_temp.id('g') and kind = 'cost_share'), pg_temp.id('req:cost_share'),
  'an unchanged rule keeps its id');

select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"titel": "x"}'))$$, '22023', null, 'an unknown field is refused');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_key": "staff"}'))$$, '22023', null,
  'the worker never writes a staff-entered grant');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec() - 'data_origin')$$, '22023', null, 'every upsert says where its data came from (F4)');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec() - 'retrieved_from')$$, '22023', null, 'and the origin it was fetched from');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "applicant_codes": null}'))$$, '23502', null,
  'an explicit null on a list that is never null is refused');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9009", "data_origin": "fixture"}'))$$, 'GR008',
  'Test data can only be written by the seed scripts.', 'a fixture without the seed setting raises GR008');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9001", "data_origin": "fixture"}'))$$, 'GR008', null,
  'and no live record becomes a fixture outside the seed');

select lives_ok($$insert into res select 'sim', u.* from grant_opportunity_upsert(pg_temp.rec('{"source_id": "9002", "data_origin": "simulated", "retrieved_from": "http://127.0.0.1:4010"}')) u$$,
  'a record from a mock server');
select is((select row(data_origin, last_verified_at)::text from grant_opportunities where source_id = '9002'), '(simulated,)',
  'a simulated record is never verified (F4)');

-- T13-k: a change of origin replaces the whole row; nothing of the other origin survives
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9006", "data_origin": "simulated", "retrieved_from": "http://127.0.0.1:4010", "detail": true}'))$$,
  'a detailed record from a mock server');
insert into h select 'sim', content_hash from grant_opportunities where source_id = '9006';
select lives_ok($$insert into res select 'flip', u.* from grant_opportunity_upsert(pg_temp.rec('{"source_id": "9006"}') - 'description' - 'eligibility_text' - 'raw') u$$,
  'then the same record live, from a search page without the detail');
select is((select row(data_origin, description, eligibility_text, raw, retrieved_from, last_verified_at is not null, detail_retrieved_at)::text
           from grant_opportunities where source_id = '9006'),
  '(live,,,,https://api.grants.gov,t,)', 'the live row keeps none of the mock''s text, and its detail is fetched again');
select is((select changed from res where k = 'flip'), array['data_origin', 'eligibility_text', 'description'],
  'changed names the origin and every field that differs');
select is((select row((select count(*) from grant_opportunity_changes c where c.opportunity_id = o.id), o.content_hash <> (select hash from h where k = 'sim'),
                      (select bool_and(r.derived_from_hash = o.content_hash) from grant_requirements r where r.opportunity_id = o.id))::text
           from grant_opportunities o where o.source_id = '9006'),
  '(1,t,t)', 'one change row, a new hash (a review of the mock''s version no longer matches) and rebuilt rules');
select lives_ok($$insert into res select 'unflip', u.* from grant_opportunity_upsert(pg_temp.rec('{"source_id": "9006", "data_origin": "simulated", "retrieved_from": "http://127.0.0.1:4010"}')) u$$,
  'and back to the mock');
select is((select row(o.data_origin, o.last_verified_at, o.retrieved_from, r.changed[1])::text
           from grant_opportunities o join res r on r.id = o.id and r.k = 'unflip'),
  '(simulated,,http://127.0.0.1:4010,data_origin)', 'a live row upserted from the mock is a simulated, unverified row');
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9003", "instruments": ["loan"]}'))$$, 'a loan');
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9004", "instruments": ["cooperative_agreement"]}'))$$,
  'a cooperative agreement');
select is((select array_agg(source_id || ':' || is_grant order by source_id) from grant_opportunities where source_id in ('9001', '9003', '9004')),
  array['9001:true', '9003:false', '9004:true'], 'is_grant: true for a grant or a cooperative agreement, false for {loan}');

-- F2: the deadline columns
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "stated", "close_tz": "America/New_York"}'))$$,
  '23514', null, 'a stated time with no close_at is refused');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_at": "2026-12-01T22:00:00Z"}'))$$,
  '23514', null, 'a close_at with an unknown time is refused');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "stated", "close_at": "2026-12-01T22:00:00Z"}'))$$,
  '23514', null, 'a stated time needs its zone');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "stated", "close_at": "2026-12-01T22:00:00Z", "close_tz": "Mars/Olympus"}'))$$,
  '23514', null, 'a zone that does not exist is refused');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "stated", "close_at": "2026-12-01T22:00:00Z", "close_tz": "PST"}'))$$,
  '23514', null, 'an abbreviation is not an IANA name');
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9011", "close_time_basis": "stated", "close_at": "2026-12-01T22:00:00Z", "close_tz": "America/New_York"}'))$$,
  'a stated time with its IANA zone is kept');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "stated", "close_at": "2026-12-02T22:00:00Z", "close_tz": "America/New_York"}'))$$,
  '23514', null, 'the deadline falls on the close date in its zone');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "stated", "close_at": "2026-12-01T17:00:00", "close_tz": "America/New_York"}'))$$,
  '22023', null, 'an instant without its offset is refused, never read in the session''s zone');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "close_time_basis": "source_default", "close_at": "2026-12-01T23:59:00-05:00", "close_tz": "America/New_York"}'))$$,
  '22023', null, 'a source default time is refused while the source has no cited default (F2)');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "official_url": "http://grants.gov/x"}'))$$,
  '23514', null, 'the official link is https only');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9010", "source_status": "open"}'))$$,
  '23514', null, 'a Grants.gov record takes Grants.gov''s statuses');
reset role;

-- the seed scripts (superuser here) set app.grants_seed for their transaction
select set_config('app.grants_seed', 'on', true);
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9005", "data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'))$$,
  'the seed scripts write a fixture');
select set_config('app.grants_seed', '', true);
select is((select last_verified_at from grant_opportunities where source_id = '9005'), null, 'a fixture is never verified (F4)');
-- Task 15 sets a cited default when Grants.gov's own instructions state one
update grant_sources set default_close_time = '23:59', default_close_tz = 'America/New_York',
  default_close_citation_url = 'https://www.grants.gov/applicants/encountering-problems' where key = 'grants_gov';
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"source_id": "9012", "close_time_basis": "source_default", "close_at": "2026-12-01T23:59:00-05:00", "close_tz": "America/New_York"}'))$$,
  'with a cited default, a record may use it');
update grant_sources set default_close_time = null, default_close_tz = null, default_close_citation_url = null where key = 'grants_gov';
select throws_ok($$update grant_opportunities set last_verified_at = now() where source_id = '9002'$$, '23514', null,
  'a simulated record with last_verified_at is refused, whoever writes');
select throws_ok($$update grant_opportunities set last_verified_at = now() where source_id = '9005'$$, '23514', null,
  'and so is a fixture with last_verified_at');

-- ---------------------------------------------------------------- members read; no member writes

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
                   values ('grants_gov', 'x', 'live', 'x', 'https://x.example', 'posted', 'x')$$, '42501', null, 'authenticated cannot insert a record');
select throws_ok($$update grant_opportunities set title = 'x'$$, '42501', null, 'nor update one');
select throws_ok($$select grant_opportunity_upsert(pg_temp.rec())$$, '42501', null, 'nor call the worker''s upsert');
select throws_ok($$update grant_sources set status = 'failing'$$, '42501', null, 'nor change a source');
select is((select count(*) from grant_opportunities), 8::bigint, 'staff read every public record');
select is((select count(*) from grant_requirements where opportunity_id = pg_temp.id('g')), 3::bigint, 'and its source-field rules');
select is((select count(*) from grant_opportunity_changes), 4::bigint, 'and its change history');
select is((select count(*) from grant_sources), 0::bigint, 'staff do not read the sources');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_sources), 10::bigint, 'admins read the sources');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_opportunities), 8::bigint, 'another agency''s owner reads the same public records');
select is((select count(*) from grant_sources), 10::bigint, 'and the sources');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_opportunities) + (select count(*) from grant_requirements) + (select count(*) from grant_opportunity_changes),
  0::bigint, 'a person in no agency reads nothing');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select is((select count(*) from grant_opportunities) + (select count(*) from grant_sources), 0::bigint, 'an owner without MFA reads nothing');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_opportunities$$, '42501', null, 'anon reads nothing');
reset role;

-- ---------------------------------------------------------------- staff-entered grants

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'staff1', grant_opportunity_add_staff(pg_temp.staff())$$, 'staff add a grant by hand');
select is((select row(source_key, owner_agency_id = (select ag1 from fx), review_state, data_origin, retrieved_from, created_by, last_verified_at)::text
           from grant_opportunities where id = pg_temp.id('staff1')),
  '(staff,t,pending,live,https://www.example.org,44444444-4444-4444-4444-444444444444,)',
  'it is the agency''s, pending review, entered from the official page, and not yet verified');
select is((select count(*) from grant_requirements where opportunity_id = pg_temp.id('staff1')), 0::bigint,
  'a staff-entered grant gets no automatic approved rules');
select throws_ok($$select grant_opportunity_add_staff(pg_temp.staff(jsonb_build_object('agency_id', (select ag2 from fx))))$$, '42501', null,
  'staff cannot add a grant to another agency');
select throws_ok($$select grant_opportunity_add_staff(pg_temp.staff('{"close_time_basis": "source_default", "close_at": "2026-12-15T23:00:00Z", "close_tz": "UTC"}'))$$,
  '22023', null, 'a staff-entered grant has no source default time');
select throws_ok($$select grant_opportunity_add_staff(pg_temp.staff('{"raw": {}}'))$$, '22023', null, 'an unknown field is refused');
select throws_ok($$select grant_opportunity_add_staff(pg_temp.staff('{"close_time_basis": "stated", "close_at": "2026-12-15T17:00", "close_tz": "America/Chicago"}'))$$,
  '22023', null, 'a time typed without its offset is refused');
select throws_ok($$select grant_opportunity_add_staff(pg_temp.staff('{"official_url": "http://www.example.org/x"}'))$$, '23514', null,
  'the official link is https only');
select throws_ok($$select grant_opportunity_add_staff(pg_temp.staff('{"source_status": "posted"}'))$$, '23514', null,
  'a staff-entered grant is open, upcoming or closed');
select throws_ok($$select grant_opportunity_review(pg_temp.id('staff1'), 'approved', 'Checked the page.')$$, 'GR004',
  'Only owners and admins can do this for grants.', 'staff cannot approve a grant (GR004)');

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_opportunities where source_key = 'staff'), 0::bigint, 'agency 2 cannot see agency 1''s staff row');
select throws_ok($$select grant_opportunity_review(pg_temp.id('staff1'), 'approved', 'x')$$, '42501', null, 'nor review it');

select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*) from grant_opportunities where source_key = 'staff'), 1::bigint, 'agency 1''s admin sees it');
select throws_ok($$select grant_opportunity_review(pg_temp.id('staff1'), 'approved', ' ')$$, '22023', null, 'a review needs its note');
select throws_ok($$select grant_opportunity_review(pg_temp.id('staff1'), 'pending', 'x')$$, '22023', null, 'a review approves or rejects');
select throws_ok($$select grant_opportunity_review(pg_temp.id('g'), 'approved', 'x')$$, '42501', null, 'a public record is not reviewed');
-- Task 43b (ruling T43b-c): an Open staff grant is approved only with staff's check of its official page: its verification row, a fixture
reset role;
insert into grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
  select owner_agency_id, id, 'open', jsonb_build_array(jsonb_build_object('url', official_url, 'quote', 'Applications are open until December 15, 2026.',
    'seen_at', now() - interval '1 hour')), 'Small businesses based in Texas may apply.', '44444444-4444-4444-4444-444444444444'
  from grant_opportunities where id = pg_temp.id('staff1');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_opportunity_review(pg_temp.id('staff1'), 'approved', 'Checked against the funder''s page.')$$, 'the admin approves it');
reset role;
select is((select row(review_state, reviewed_by, review_note,
                      recheck_due = private.grant_program_recheck_due('open', now() - interval '1 hour', close_date, open_date), last_verified_at is not null)::text
           from grant_opportunities where id = pg_temp.id('staff1')),
  '(approved,55555555-5555-5555-5555-555555555555,"Checked against the funder''s page.",t,t)',
  'approved by the admin, verified now, re-check due by its check''s window (Task 43b: 7 days after the page was seen, 1 day near the close date)');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_opportunity_review(pg_temp.id('staff1'), 'rejected', 'The funder closed this program.')$$, 'the admin rejects it later');
select is((select row(review_state, recheck_due, last_verified_at)::text from grant_opportunities where id = pg_temp.id('staff1')),
  '(rejected,,)', 'a rejected grant is no longer verified and has no re-check due');

-- ---------------------------------------------------------------- staff rules

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'rule1', grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag1 from fx)))$$,
  'staff add a rule to a public record');
select is((select row(origin, review_state, owner_agency_id = (select ag1 from fx), created_by, severity)::text
           from grant_requirements where id = pg_temp.id('rule1')),
  '(staff,pending,t,44444444-4444-4444-4444-444444444444,hard)', 'it is the agency''s, pending approval');
select throws_ok($$select grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag1 from fx)) - 'citation_section')$$, '23514', null,
  'a staff rule needs its section');
select throws_ok($$select grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag1 from fx), '{"citation_url": "http://www.example.org/x"}'))$$,
  '23514', null, 'and an https citation');
select throws_ok($$select grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag1 from fx), '{"kind": "size"}'))$$, '23514', null,
  'and a known kind');
select throws_ok($$select grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag2 from fx)))$$, '42501', null,
  'staff cannot add a rule for another agency');
select throws_ok($$select grant_requirement_add(-1, pg_temp.rule((select ag1 from fx)))$$, '42501', null, 'nor to a record that does not exist');

select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select array_agg(origin order by id) filter (where origin = 'staff') from grant_requirements), null,
  'agency 2 does not see agency 1''s rule');
select throws_ok($$select grant_requirement_add(pg_temp.id('staff1'), pg_temp.rule((select ag2 from fx)))$$, '42501', null,
  'nor adds a rule to agency 1''s staff-entered grant');
select throws_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('staff1'), jsonb_build_object('agency_id', (select ag2 from fx))))$$,
  '42501', null, 'nor reviews it');
select lives_ok($$insert into ids select 'rule_ag2', grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag2 from fx)))$$,
  'agency 2 adds its own rule to the same public record');

-- T13-l: an owner or admin approves or rejects each staff rule
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'rule2', grant_requirement_add(pg_temp.id('g'), pg_temp.rule((select ag1 from fx), '{"kind": "location", "rule": {"states": ["TX"]}, "requirement_text": "Applicants must be located in Texas."}'))$$,
  'staff add a second rule');
select throws_ok($$select grant_requirement_decide(pg_temp.id('rule1'), true, null)$$, 'GR004', null, 'staff cannot decide a rule (GR004)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_requirement_decide(pg_temp.id('rule1'), true, null)$$, '42501', null, 'nor another agency');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_requirement_decide(pg_temp.id('rule2'), false, ' ')$$, '22023', null, 'a rejection needs its note');
select throws_ok($$select grant_requirement_decide(pg_temp.id('req:cost_share'), true, null)$$, '22023', null,
  'a source-field rule is not decided');
select lives_ok($$select grant_requirement_decide(pg_temp.id('rule2'), false, 'The NOFO allows every state.')$$, 'the admin rejects one rule');
select is((select row(review_state, reviewed_by)::text from grant_requirements where id = pg_temp.id('rule2')),
  '(rejected,55555555-5555-5555-5555-555555555555)', 'rejected by the admin');
select throws_ok($$select grant_requirement_decide(pg_temp.id('rule2'), true, null)$$, '22023', null, 'a decided rule is not decided again');

-- ---------------------------------------------------------------- the requirement review (R2)

-- the detail fetch reads the record in full (fix wave A, F-A1: a search hit alone is never reviewed complete), and the rejection above
-- happened before the review below (one transaction shares now(): Minor 3's belt counts a tie as after)
reset role;
update grant_opportunities set detail_retrieved_at = now() where id = pg_temp.id('g');
update grant_requirements set reviewed_at = now() - interval '1 minute' where id = pg_temp.id('rule2');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$insert into ids select 'rv', grant_requirement_review_save(pg_temp.review(pg_temp.id('g')))$$,
  'staff prepare a review with the NOFO missing');
select is((select row(r.content_hash = o.content_hash, r.reviewed_by, r.approved_at)::text
           from grant_requirement_reviews r join grant_opportunities o on o.id = r.opportunity_id where r.id = pg_temp.id('rv')),
  '(t,44444444-4444-4444-4444-444444444444,)', 'it covers the record''s current version and waits for approval');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'GR004', null, 'staff cannot approve it (GR004)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_requirement_reviews), 0::bigint, 'agency 2 does not see agency 1''s review');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, '42501', null, 'nor approves it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'GR007',
  'This review cannot be approved while official documents are missing.', 'approving with missing_sources raises GR007');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"missing_sources": [], "sentences": []}')),
  pg_temp.id('rv'), 'saving again keeps one row per agency, record and version');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'GR007', null,
  'approving with the eligibility text unresolved raises GR007');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"missing_sources": [], "sources_read": []}'))$$,
  'a review that read no source');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'GR007', null, 'is not approved either (at least the record page)');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"deadline_at": "2026-11-20T17:00:00", "deadline_tz": "America/New_York", "deadline_citation": {"quote": "5:00 PM ET", "url": "https://www.example.org/nofo.pdf"}}'))$$,
  '22023', null, 'a reviewed deadline without its offset is refused');
select throws_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"deadline_at": "2026-11-20T22:00:00Z", "deadline_tz": "America/New_York"}'))$$,
  '23514', null, 'a reviewed deadline needs its citation (F2)');
select throws_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"deadline_at": "2026-11-20T22:00:00Z", "deadline_citation": {"quote": "5:00 PM ET", "url": "https://www.example.org/nofo.pdf"}}'))$$,
  '23514', null, 'and its zone');
select throws_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"deadline_at": "2026-11-20T22:00:00Z", "deadline_tz": "EST5EDT", "deadline_citation": {"quote": "5:00 PM ET", "url": "https://www.example.org/nofo.pdf"}}'))$$,
  '23514', null, 'an IANA zone');
select throws_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"sources_read": {}}'))$$, '22023', null,
  'the sources read are a list');
select lives_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'),
    '{"missing_sources": [], "no_requirement": [{"quote": "For-profit businesses in rural areas."}, {"quote": "Applications are scored on merit."}],
      "deadline_at": "2026-11-20T22:00:00Z", "deadline_tz": "America/New_York",
      "deadline_citation": {"quote": "Applications are due by 5:00 PM Eastern Time.", "url": "https://www.example.org/nofo.pdf"}}'))$$,
  'staff complete the review, with the funder''s stated deadline and its quote');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'GR012',
  'Approve or reject each staff or drafted rule on this grant before approving the review.', 'a pending staff rule of the agency blocks approval (GR012)');
select lives_ok($$select grant_requirement_decide(pg_temp.id('rule1'), true, null)$$, 'the admin approves the other rule');
select lives_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'the admin approves the complete review');
select is((select row(r.approved_by, r.approved_at is not null, q.review_state, q.reviewed_by)::text
           from grant_requirement_reviews r, grant_requirements q where r.id = pg_temp.id('rv') and q.id = pg_temp.id('rule1')),
  '(55555555-5555-5555-5555-555555555555,t,approved,55555555-5555-5555-5555-555555555555)',
  'the review is approved, and the rule by its own decision');
reset role;
select is((select review_state from grant_requirements where id = pg_temp.id('rule_ag2')), 'pending',
  'agency 2''s pending rule on the same record is untouched and did not block agency 1');
set local role authenticated;

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_requirement_review_save(pg_temp.review(pg_temp.id('g'), '{"missing_sources": []}'))$$,
  'staff edit the approved review');
select is((select approved_at from grant_requirement_reviews where id = pg_temp.id('rv')), null, 'an edited review needs approval again');
reset role;

set local role service_role;
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"close_date": "2026-11-21", "applicant_codes": ["23"]}'))$$, 'the record changes again');
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select isnt(grant_requirement_review_save(pg_temp.review(pg_temp.id('g'))), pg_temp.id('rv'), 'a new version takes a new review');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('rv'))$$, 'GR013',
  'This grant changed after the review was saved. Save the review again before approving it.',
  'the review of the old version is not approved (GR013)');
reset role;

-- ---------------------------------------------------------------- audit, indexes, privileges

select is((select array_agg(distinct action collate "C" order by action collate "C") from audit_log where agency_id = (select ag1 from fx) and action like 'grant_%'),
  array['grant_opportunity.add', 'grant_opportunity.review', 'grant_requirement.add', 'grant_requirement.decide',
        'grant_requirement_review.approve', 'grant_requirement_review.save'], 'every staff-side write is audited');
select is((select array_agg(indexdef order by indexdef) from pg_indexes
           where schemaname = 'public' and tablename = 'grant_opportunities' and (indexdef like '%gin (search)%' or indexdef like '%(source_key, source_id)%')),
  array['CREATE INDEX grant_opportunities_search_idx ON public.grant_opportunities USING gin (search)',
        'CREATE UNIQUE INDEX grant_opportunities_source_key ON public.grant_opportunities USING btree (source_key, source_id)'],
  'a GIN index on search and a b-tree on (source_key, source_id)');
select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_opportunity_upsert(jsonb)', 'public.grant_opportunity_add_staff(jsonb)',
                             'public.grant_opportunity_review(bigint, text, text)', 'public.grant_requirement_add(bigint, jsonb)',
                             'public.grant_requirement_review_save(jsonb)', 'public.grant_requirement_review_approve(bigint)',
                             'public.grant_requirement_decide(bigint, boolean, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_opportunity_add_staff(jsonb) authenticated', 'public.grant_opportunity_review(bigint, text, text) authenticated',
        'public.grant_opportunity_upsert(jsonb) service_role', 'public.grant_requirement_add(bigint, jsonb) authenticated',
        'public.grant_requirement_decide(bigint, boolean, text) authenticated',
        'public.grant_requirement_review_approve(bigint) authenticated', 'public.grant_requirement_review_save(jsonb) authenticated'],
  'the upsert is the service role''s only (ruling P7); the staff functions are for signed-in members only');
select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['private.grant_requirements_rebuild(bigint)', 'private.grant_opportunity_fields()', 'private.grant_opportunity_insert(public.grant_opportunities)',
                             'private.grant_opportunity_hash(public.grant_opportunities)', 'private.grant_opportunity_origin_guard()',
                             'private.grant_opportunity_new(jsonb)', 'private.grant_instants_check(jsonb, text[])', 'private.grant_tz_valid(text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['private.grant_tz_valid(text) service_role'],
  'no API role calls this migration''s private functions, but the service role runs the zone check its source updates meet');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_opportunity_upsert', 'grant_opportunity_add_staff', 'grant_opportunity_review', 'grant_requirement_add',
                               'grant_requirement_review_save', 'grant_requirement_review_approve', 'grant_requirement_decide',
                               'grant_requirements_rebuild')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  8::bigint, 'every writer is security definer with an empty search_path');

select * from finish();
rollback;

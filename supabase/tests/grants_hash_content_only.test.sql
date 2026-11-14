begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
end $$;

-- Grant intelligence Task 16, ruling T16-a: the content hash covers content only. A backend switch (backend, simpler_id) or a source's own
-- update stamp (source_updated_at) records its change rows but never moves the hash, so it does not void a requirement review by itself.
create temp table h (k text, hash text);
grant select, insert, update on h to service_role;
create function pg_temp.rec(p jsonb default '{}') returns jsonb language sql immutable as $$
  select '{"source_key": "grants_gov", "source_id": "9101", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
           "record_type": "opportunity", "backend": "legacy", "opportunity_number": "USDA-26-001", "title": "Rural business grant",
           "funder_name": "Department of Agriculture", "funder_code": "USDA", "official_url": "https://grants.gov/search-results-detail/9101",
           "instruments": ["grant"], "source_status": "posted", "open_date": "2026-10-01", "close_date": "2026-12-01",
           "close_time_basis": "unknown", "applicant_codes": ["22", "23"], "eligibility_text": "For-profit businesses in rural areas.",
           "description": "Helps rural small businesses grow.", "attachments": [], "source_updated_at": "2026-10-01T15:00:00Z"}'::jsonb || p
$$;
create function pg_temp.hash() returns text language sql stable as $$ select content_hash from public.grant_opportunities where source_id = '9101' $$;
grant execute on all functions in schema pg_temp to service_role;

set local role service_role;
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec())$$, 'the worker upserts a record');
insert into h select 'base', pg_temp.hash();

select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"backend": "simpler", "simpler_id": "123e4567-e89b-12d3-a456-426614174000"}'))$$,
  'the same record from the other backend');
select is((select pg_temp.hash() = hash from h where k = 'base'), true, 'a backend and simpler_id change keeps the hash');
select is((select count(*) from grant_opportunity_changes c join grant_opportunities o on o.id = c.opportunity_id
           where o.source_id = '9101' and c.fields @> array['backend', 'simpler_id']), 1::bigint, 'but is still recorded as a change');

select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"backend": "simpler", "source_updated_at": "2026-11-01T09:00:00Z"}'))$$,
  'the source stamps the record updated');
select is((select pg_temp.hash() = hash from h where k = 'base'), true, 'a source_updated_at change keeps the hash');

-- content still moves it: each change below is compared with the hash just before it
insert into h select 'before', pg_temp.hash();
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"backend": "simpler", "close_date": "2026-12-15"}'))$$, 'the close date moves');
select is((select pg_temp.hash() <> hash from h where k = 'before'), true, 'a close_date change moves the hash');

update h set hash = pg_temp.hash() where k = 'before';
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"backend": "simpler", "close_date": "2026-12-15", "title": "Rural business grant, round 2"}'))$$, 'the title moves');
select is((select pg_temp.hash() <> hash from h where k = 'before'), true, 'a title change moves the hash');

update h set hash = pg_temp.hash() where k = 'before';
select lives_ok($$select grant_opportunity_upsert(pg_temp.rec('{"backend": "simpler", "close_date": "2026-12-15", "title": "Rural business grant, round 2", "data_origin": "simulated", "retrieved_from": "http://127.0.0.1:4010"}'))$$,
  'the same record from a mock');
select is((select pg_temp.hash() <> hash from h where k = 'before'), true, 'an origin change moves the hash (T13-n)');

select * from finish();
rollback;

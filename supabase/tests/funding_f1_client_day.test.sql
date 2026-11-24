begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds. Deleting every agency deletes
-- all client data with it (on delete cascade); the rollback at the end puts it back. The guard refuses to run outside this transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task F1-2h, C469 (merge-f1-2g-report.md): the portal's steps 2 and 3 are checked on the client's calendar, as the page and the answers
-- route check them, never on UTC's (current_date, now()'s month). Two clients far either side of UTC: East (Pacific/Kiritimati, UTC+14)
-- and West (Etc/GMT+12, UTC-12). Between them their dates differ from UTC's at every hour of a run (East's from 10:00Z, West's until
-- 12:00Z), so a check on UTC's calendar fails here whenever the run happens. Each has an open funding file whose link asks the application.
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, pack_key) select a.id, v.n, v.z, 'funding' from agencies a, (values ('East', 'Pacific/Kiritimati'), ('West', 'Etc/GMT+12')) v (n, z);
insert into pipelines (client_id, key, name) select id, 'business_funding', 'Business funding' from clients;
insert into pipeline_stages (client_id, pipeline_id, key, name, position, kind) select client_id, id, 'docs_needed', 'Docs needed', 3, 'open' from pipelines;
insert into contacts (client_id, first_name, email) select id, name, lower(name) || '@example.test' from clients;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, k.first_name from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
  select o.client_id, o.contact_id, o.id, sha256(convert_to('own-' || o.name, 'UTF8')), now() + interval '14 days', now() from opportunities o;
insert into document_requests (client_id, link_id, kind, position, title) select client_id, id, 'application', 1, 'Review and sign' from document_links;

create function pg_temp.c(p_name text) returns bigint language sql stable as $$ select id from public.clients where name = p_name $$;
create function pg_temp.today(p_name text) returns date language sql stable as $$
  select (now() at time zone c.timezone)::date from public.clients c where c.name = p_name
$$;
create function pg_temp.step3(p_name text, p_needed_by date) returns void language sql as $$
  select public.link_application_answers(pg_temp.c(p_name), sha256(convert_to('own-' || p_name, 'UTF8')), 3,
    jsonb_build_object('amount_cents', 5000000, 'use_of_funds', 'A second oven', 'needed_by', p_needed_by::text, 'product', 'Term loan', 'business_purpose', true))
$$;
create function pg_temp.step2(p_name text, p_started text) returns void language sql as $$
  select public.link_application_answers(pg_temp.c(p_name), sha256(convert_to('own-' || p_name, 'UTF8')), 2,
    jsonb_build_object('legal_name', p_name || ' Bakery LLC', 'entity_type', 'LLC', 'industry', 'Bakery', 'state', 'IL', 'started', p_started,
                       'monthly_sales_cents', 4200000, 'has_advances', false, 'credit_range', '700-749', 'owners', '[]'::jsonb,
                       'business_street', '1 Main St', 'business_city', 'Chicago', 'business_zip', '60601', 'incorporation_state', 'IL', 'annual_sales_cents', 50400000,
                       'property_type', 'Neither', 'seasonal', false)) -- F2-C1: the questions step 2 now requires
$$;

select ok(pg_temp.today('East') > current_date or pg_temp.today('West') < current_date,
  'at this hour at least one of the two clients'' todays is not UTC''s');

-- step 3: "needed by" from the client's today on
select lives_ok($$select pg_temp.step3('East', pg_temp.today('East'))$$, 'East: needed by its own today is taken');
select throws_ok($$select pg_temp.step3('East', pg_temp.today('East') - 1)$$, '22023', 'an answer out of bounds: step 3', 'East: its own yesterday is refused');
select lives_ok($$select pg_temp.step3('West', pg_temp.today('West'))$$, 'West: needed by its own today is taken');
select throws_ok($$select pg_temp.step3('West', pg_temp.today('West') - 1)$$, '22023', 'an answer out of bounds: step 3', 'West: its own yesterday is refused');
select is((select string_agg(o.name || ':' || (o.custom ->> 'needed_by'), ',' order by o.name) from opportunities o),
  'East:' || pg_temp.today('East') || ',West:' || pg_temp.today('West'), 'each file keeps the day its applicant chose');

-- step 2: the month the business started, up to the client's own month; months in business counted to it
select lives_ok(format('select pg_temp.step2(%L, %L)', 'East', to_char(pg_temp.today('East'), 'YYYY-MM')), 'East: a business started this month (its own) is taken');
select throws_ok(format('select pg_temp.step2(%L, %L)', 'East', to_char(pg_temp.today('East') + interval '1 month', 'YYYY-MM')), '22023',
  'an answer out of bounds: step 2', 'East: its own next month is refused');
select lives_ok(format('select pg_temp.step2(%L, %L)', 'West', to_char(pg_temp.today('West'), 'YYYY-MM')), 'West: a business started this month (its own) is taken');
select throws_ok(format('select pg_temp.step2(%L, %L)', 'West', to_char(pg_temp.today('West') + interval '1 month', 'YYYY-MM')), '22023',
  'an answer out of bounds: step 2', 'West: its own next month is refused');
select lives_ok(format('select pg_temp.step2(%L, %L)', 'West', to_char(pg_temp.today('West') - interval '13 months', 'YYYY-MM')), 'West started 13 months ago');
select is((select (o.custom ->> 'months_in_business')::int from opportunities o where o.client_id = pg_temp.c('West')), 13, 'and has 13 months in business on its own calendar');

-- the one helper both rules read (private.client_today): the client's date in its own zone, no API role's
select is(array[private.client_today(pg_temp.c('East')), private.client_today(pg_temp.c('West'))],
  array[(now() at time zone 'Pacific/Kiritimati')::date, (now() at time zone 'Etc/GMT+12')::date], 'client_today is each client''s own date');
select ok(not has_function_privilege('anon', 'private.client_today(bigint)', 'execute')
          and not has_function_privilege('authenticated', 'private.client_today(bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.client_today(bigint)', 'execute'), 'client_today is no API role''s');
select is((select p.proconfig from pg_proc p where p.oid = 'private.client_today(bigint)'::regprocedure), array['search_path=""'], 'it runs with an empty search path');

-- A month's edge at any hour of the run: the helper answers a day 40 days on (a month UTC has not reached), so a check that read UTC's
-- calendar (current_date, now()'s month) instead of the client's would refuse what follows. Rolled back with the file.
create or replace function private.client_today(p_client_id bigint) returns date language sql stable set search_path = '' as $$ select current_date + 40 $$;
select lives_ok($$select pg_temp.step3('East', current_date + 40)$$, 'the client''s today 40 days on: needed by that day is taken');
select throws_ok($$select pg_temp.step3('East', current_date + 39)$$, '22023', 'an answer out of bounds: step 3', 'and the day before it is refused');
select lives_ok(format('select pg_temp.step2(%L, %L)', 'East', to_char(current_date + 40, 'YYYY-MM')), 'a business started in the client''s month is taken');
select lives_ok(format('select pg_temp.step2(%L, %L)', 'East', to_char(current_date + 40 - interval '2 years', 'YYYY-MM')), 'one started two years before it');
select is((select (o.custom ->> 'months_in_business')::int from opportunities o where o.client_id = pg_temp.c('East')), 24, 'has 24 months in business, counted to the client''s month');

select * from finish();
rollback;

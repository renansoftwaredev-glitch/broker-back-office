begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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
  delete from public.grant_jobs;
end $$;

-- Grant intelligence final review, fix wave B (F-B1, I-5): the daily sync's last page queues a detail fetch for the records its search saw
-- that were never read in full, or changed in the search after their last full read, oldest first seen first, within a budget of 300 detail
-- fetches a UTC day (every fetch_detail job made that day counts, whoever queued it), and never a second one for a record that already has
-- one queued or running. A record whose fetch finished without a full record (Grants.gov has none) waits until the search changes it, so such
-- records never take the oldest places every day; a fetch that failed is tried again. Records of another origin and records the run did not
-- see are left to the not-seen step.
-- Fixtures (superuser; rolled back): Grants.gov records written through the worker's own upsert, as a simulated sync writes them.
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'simulated', 'retrieved_from', 'http://127.0.0.1:1',
           'title', 'Rural grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id, 'source_status', 'posted') || p
$$;
create function pg_temp.id(p_source text) returns bigint language sql stable as $$
  select id from public.grant_opportunities where source_key = 'grants_gov' and source_id = p_source
$$;
create function pg_temp.queued() returns text[] language sql stable as $$
  select coalesce(array_agg(o.source_id order by j.id), '{}') from public.grant_jobs j
  join public.grant_opportunities o on j.dedupe_key = 'fetch_detail:' || o.id
  where j.kind = 'fetch_detail' and j.status = 'queued' and j.payload = jsonb_build_object('opportunity_id', o.id)
$$;

-- old: never read, first seen three days ago; new: never read, first seen today; read: read in full, a change before that read only;
-- changed: read in full an hour ago, then changed in the search; waiting: never read, its fetch already queued; gone: never read, not seen by
-- this run; live: never read, another origin; none: never read, a fetch finished since with no full record; none2: the same, then changed in
-- the search; failed: never read, its fetch failed
select grant_opportunity_upsert(pg_temp.rec(s)) from unnest(array['new', 'waiting', 'gone', 'old', 'none', 'none2', 'failed']) s;
update grant_opportunities set created_at = now() - interval '5 hours' where source_id in ('none', 'none2', 'failed');
insert into grant_jobs (kind, payload, dedupe_key, status, created_at)
  select 'fetch_detail', jsonb_build_object('opportunity_id', pg_temp.id(s)), 'fetch_detail:' || pg_temp.id(s), st, now() - interval '4 hours'
  from (values ('none', 'done'), ('none2', 'done'), ('failed', 'failed')) v (s, st);
select grant_opportunity_upsert(pg_temp.rec('none2', '{"title": "Rural grant none2, renamed"}'));
select grant_opportunity_upsert(pg_temp.rec('live', '{"data_origin": "live", "retrieved_from": "https://api.grants.gov"}'));
select grant_opportunity_upsert(pg_temp.rec('read', '{"detail": true, "eligibility_text": "Small businesses may apply."}'));
select grant_opportunity_upsert(pg_temp.rec('changed', '{"detail": true}'));
update grant_opportunities set detail_retrieved_at = now() - interval '1 hour' where source_id = 'changed';
select grant_opportunity_upsert(pg_temp.rec('read', '{"title": "Rural grant read, renamed"}'));
update grant_opportunity_changes set detected_at = now() - interval '2 hours' where opportunity_id = pg_temp.id('read');
update grant_opportunities set detail_retrieved_at = now() - interval '1 hour' where source_id = 'read';
select grant_opportunity_upsert(pg_temp.rec('changed', '{"title": "Rural grant changed, renamed"}'));
update grant_opportunities set created_at = now() - interval '3 days' where source_id = 'old';
update grant_opportunities set created_at = now() - interval '2 days' where source_id = 'changed';
update grant_opportunities set retrieved_at = now() - interval '2 days' where source_id = 'gone';
select private.grant_job_enqueue('fetch_detail', jsonb_build_object('opportunity_id', pg_temp.id('waiting')), null, 'fetch_detail:' || pg_temp.id('waiting'), null);

select is(grant_detail_fetches_queue('simulated', now() - interval '1 minute'), 5,
  'the last page queues five: the records never read, the one changed in the search since its full read, and the two to try again');
select is(pg_temp.queued(), array['waiting', 'old', 'changed', 'none2', 'failed', 'new'],
  'oldest first seen first, after the fetch already waiting; nothing for a record read in full and unchanged since, one not seen, or another origin');
select is((select count(*) from grant_jobs where dedupe_key = 'fetch_detail:' || pg_temp.id('none') and status = 'queued'), 0::bigint,
  'a record Grants.gov had no full record of waits until the search changes it');
select is((select count(*) from grant_jobs where dedupe_key = 'fetch_detail:' || pg_temp.id('waiting')), 1::bigint,
  'a record whose fetch already waits gets no second one');
select is(grant_detail_fetches_queue('simulated', now() - interval '1 minute'), 0, 'running again the same day queues nothing more');
select is(grant_detail_fetches_queue('live', now() - interval '1 minute'), 1, 'the live origin''s run queues its own record');

-- the budget: every fetch_detail job made today counts, done, failed or queued; yesterday's do not
delete from grant_jobs;
insert into grant_jobs (kind, payload, status, created_at)
  select 'fetch_detail', jsonb_build_object('opportunity_id', 0), 'done', now() from generate_series(1, 297);
insert into grant_jobs (kind, payload, status, created_at)
  select 'fetch_detail', jsonb_build_object('opportunity_id', 0), 'failed', date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '1 second'
  from generate_series(1, 50);
select is(grant_detail_fetches_queue('simulated', now() - interval '1 minute'), 3, '297 made today leave 3 of the day''s 300');
select is(pg_temp.queued(), array['old', 'changed', 'none'], 'the oldest three first seen (the same time: the first made)');
select is(grant_detail_fetches_queue('simulated', now() - interval '1 minute'), 0, 'the day''s 300 are spent');
select is((select count(*) from grant_jobs where kind = 'fetch_detail' and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'),
  300::bigint, 'never more than 300 in a day');

-- a record read in full now is no longer due
delete from grant_jobs;
select grant_opportunity_upsert(pg_temp.rec(s, '{"detail": true}')) from unnest(array['new', 'waiting', 'old', 'changed', 'none', 'none2', 'failed']) s;
select is(grant_detail_fetches_queue('simulated', now() - interval '1 minute'), 0, 'every record seen is read in full and unchanged since');

-- privileges (ruling P7): the worker's, through the service role only
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_detail_fetches_queue(text, timestamptz)', 'execute')),
  array['service_role'], 'the service role alone calls it');
select is((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.proname = 'grant_detail_fetches_queue'), true,
  'security definer with an empty search_path');

select * from finish();
rollback;

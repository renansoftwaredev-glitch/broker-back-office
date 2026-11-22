begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 24 fix round 1 (rulings T24-a, T24-b): an assembly job ends and queues its copy in one transaction (grant_job_requeue); one
-- assembly of a grant runs at a time, and a final or refresh that has begun gives up its dedupe key, so a request made while it runs is
-- queued after it (grant_infer_begin); a version may carry the current version's patterns forward although the linked award set grew.
-- Fixtures (superuser; rolled back): agency A and its client FA; grant if-pub is public with three linked award records and one NOFO section.
insert into agencies (name) values ('agency-a');
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'if-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A public grant', 'official_url', 'https://grants.gov/search-results-detail/if-pub',
  'source_status', 'posted'));
insert into grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin)
  select 'if-aw-' || g, 'https://www.usaspending.gov/award/if-aw-' || g, 'x', 'https://api.usaspending.gov', 'live' from generate_series(1, 4) g;
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id in ('if-aw-1', 'if-aw-2', 'if-aw-3') and o.source_id = 'if-pub';
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'IF NOFO', 'https://grants.gov/if-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://grants.gov'
  from grant_opportunities where source_id = 'if-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title = 'IF NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'IF NOFO';

create function pg_temp.g() returns bigint language sql as $$ select id from public.grant_opportunities where source_id = 'if-pub' $$;
create function pg_temp.job(p_key text, p_final boolean, p_status text) returns bigint language sql as $$
  insert into public.grant_jobs (kind, payload, client_id, dedupe_key, status, attempts, locked_until, started_at)
  values ('infer_profile', jsonb_build_object('opportunity_id', pg_temp.g(), 'final', p_final, 'requested_by', null), (select id from public.clients where name = 'FA'),
          p_key, p_status, case when p_status = 'running' then 1 else 0 end, case when p_status = 'running' then now() + interval '6 minutes' end,
          case when p_status = 'running' then now() end)
  returning id;
$$;
-- a pattern over the given awards, as code writes it
create function pg_temp.pattern(p_sources text[]) returns jsonb language sql as $$
  select jsonb_build_object('position', 0, 'origin', 'code', 'part', 'historical_award', 'claim_type', 'historical_pattern',
    'text', 'In the award records retrieved, 2 had a recipient recorded as a nonprofit organization.', 'n', 2,
    'award_ids', (select jsonb_agg(id order by id) from public.grant_awards where source_id = any (p_sources)),
    'value', jsonb_build_object('pattern_kind', 'recipient_class_share', 'query', jsonb_build_object('listings', '[]'::jsonb, 'fiscal_years', '[]'::jsonb, 'filters', '{}'::jsonb),
                                'm', cardinality(p_sources), 'n', 2, 'numbers', '{}'::jsonb, 'capped', false));
$$;
create function pg_temp.research(p_items jsonb) returns jsonb language sql as $$
  select jsonb_build_object('opportunity_id', pg_temp.g(), 'data_origin', 'live', 'items', p_items,
    'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'IF NOFO')));
$$;

select ok(has_function_privilege('service_role', 'public.grant_job_requeue(bigint, text, timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'public.grant_job_requeue(bigint, text, timestamptz)', 'execute')
          and has_function_privilege('service_role', 'public.grant_infer_begin(bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.grant_infer_begin(bigint)', 'execute'),
  'the worker''s functions are the service role''s only');

-- grant_job_requeue: the job ends and its copy is queued, in one transaction
create temp table j (name text, id bigint);
insert into j select 'waits', pg_temp.job('infer:wait', true, 'running');
update grant_jobs set payload = payload || '{"began": true}' where id = (select id from j where name = 'waits');
insert into j select 'copy', public.grant_job_requeue((select id from j where name = 'waits'), 'awards_pending', now() + interval '5 minutes');
select is((select (status, last_error_code)::text from grant_jobs where id = (select id from j where name = 'waits')), '(done,awards_pending)', 'the job ends done with its code');
select is((select (kind, status, dedupe_key, client_id = (select id from clients where name = 'FA'))::text from grant_jobs where id = (select id from j where name = 'copy')),
  '(infer_profile,queued,infer:wait,t)', 'and its copy is queued under the same key, for the same client');
select is((select payload from grant_jobs where id = (select id from j where name = 'copy')),
  (select payload - 'began' from grant_jobs where id = (select id from j where name = 'waits')), 'with the same payload, not marked as begun');
select ok((select run_after > now() + interval '4 minutes' and attempts = 0 from grant_jobs where id = (select id from j where name = 'copy')), 'at the time asked; the claim that only waited is not a try');
select is(public.grant_job_requeue((select id from j where name = 'waits'), 'awards_pending', now()), null, 'a job that is not running is not queued again');
-- fix round 2 (N-2): a job that already made tries keeps them, and its queued time, so its retry bounds never restart
insert into j select 'tried', pg_temp.job('infer:tried', true, 'running');
update grant_jobs set attempts = 3, created_at = now() - interval '2 hours' where id = (select id from j where name = 'tried');
insert into j select 'tried copy', public.grant_job_requeue((select id from j where name = 'tried'), 'assembly_running', now() + interval '1 minute');
select is((select attempts from grant_jobs where id = (select id from j where name = 'tried copy')), 2, 'a copy keeps the tries made (this claim only waited)');
select is((select created_at from grant_jobs where id = (select id from j where name = 'tried copy')),
  (select created_at from grant_jobs where id = (select id from j where name = 'tried')), 'and the time its job was first queued');
select is((select count(*)::int from grant_jobs where dedupe_key = 'infer:wait'), 2, 'and nothing more is queued');

-- grant_infer_begin: one assembly of a grant at a time; a final gives up its key once it begins
insert into j select 'a', pg_temp.job('infer:if:final', true, 'running');
insert into j select 'b', pg_temp.job('infer:if:batch', false, 'running');
select ok(public.grant_infer_begin((select id from j where name = 'a')), 'the first assembly of the grant begins');
select is((select dedupe_key from grant_jobs where id = (select id from j where name = 'a')), null, 'a final that begins gives up its key');
select isnt(public.grant_job_enqueue('infer_profile', jsonb_build_object('opportunity_id', pg_temp.g(), 'final', true), (select id from clients where name = 'FA'),
  'infer:if:final', null), (select id from j where name = 'a'), 'so a final asked for while it runs is a job of its own');
select ok(not public.grant_infer_begin((select id from j where name = 'b')), 'a second assembly of the grant waits while the first runs');
update grant_jobs set status = 'done', locked_until = null where id = (select id from j where name = 'a');
select ok(public.grant_infer_begin((select id from j where name = 'b')), 'and begins once it ended');
select is((select dedupe_key from grant_jobs where id = (select id from j where name = 'b')), 'infer:if:batch', 'a batch''s assembly keeps its key (the batch check reads it)');
update grant_jobs set status = 'done', locked_until = now() - interval '1 minute' where id = (select id from j where name = 'b');

-- the save: patterns carried from the current version stand although the linked award set grew (spec §8.3.5)
select public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.pattern(array['if-aw-1', 'if-aw-2', 'if-aw-3']))));
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id = 'if-aw-4' and o.source_id = 'if-pub';
select lives_ok($$select public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.pattern(array['if-aw-1', 'if-aw-2', 'if-aw-3']))))$$,
  'a pattern equal to one of the current version is carried forward');
select is((select count(*)::int from grant_funder_profiles where opportunity_id = pg_temp.g()), 1, 'and, saying the same, writes no version');
select throws_ok($$select public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.pattern(array['if-aw-1', 'if-aw-2', 'if-aw-4']))))$$,
  '23514', 'A pattern is computed over every award record linked to the grant, never a selection.', 'a selection that is no current pattern is refused');
select lives_ok($$select public.grant_profile_save(pg_temp.research(jsonb_build_array(pg_temp.pattern(array['if-aw-1', 'if-aw-2', 'if-aw-3', 'if-aw-4']))))$$,
  'a pattern computed again over the whole linked set is saved');

select * from finish();
rollback;

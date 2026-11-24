begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Grant writer Phase 4 Task FW-f (fix round 1, review M5): migration 20261120003600. grant_writing_runs.error_type holds 1 to 100 characters
-- and error_message 1 to 500 (code points, as char_length counts them), each nullable; grant_writing_run_add takes both keys and still
-- refuses an unknown one (22023); the three request columns take too_large (ruling FW-f-d). Fixtures (superuser; rolled back): one agency,
-- client, company, workspace and application.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
insert into agencies (name) values ('fwf-agency');
insert into clients (agency_id, name, pack_key) select id, 'fwf-client', 'funding' from agencies where name = 'fwf-agency';
insert into companies (client_id, name) select id, 'fwf-company' from clients where name = 'fwf-client';
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name = 'fwf-company';
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'fwf-error-detail-1', 'live', 'A grant', 'https://grants.gov/search-results-detail/1', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name = 'fwf-company' and o.source_id = 'fwf-error-detail-1';
create temp table fx as
select a.client_id as c, a.workspace_id as w, a.id as a from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
where o.source_id = 'fwf-error-detail-1';
-- a run of the plan with the given extra keys
create function pg_temp.run(p jsonb) returns bigint language sql as $$
  select grant_writing_run_add(jsonb_build_object('client_id', c, 'workspace_id', w, 'application_id', a, 'workflow', 'plan', 'outcome', 'http_error',
                                                  'error_code', 'AI_HTTP_400') || p) from fx
$$;

select lives_ok($$select pg_temp.run('{"error_type": "invalid_request_error", "error_message": "You have reached your specified workspace API usage limits."}')$$,
  'both new keys are taken');
select is((select array[r.error_type, r.error_message] from grant_writing_runs r where r.workspace_id = (select w from fx) order by r.id desc limit 1),
  array['invalid_request_error', 'You have reached your specified workspace API usage limits.'], 'and kept on the run');
select lives_ok($$select pg_temp.run('{"error_type": "APIConnectionTimeoutError", "error_message": null}')$$, 'a fixed name with no message is taken');
select lives_ok($$select pg_temp.run('{}')$$, 'a run with neither is taken, both null');
select throws_ok($$select pg_temp.run('{"error_type": ""}')$$, '23514', null, 'an empty type is refused');
select throws_ok($$select pg_temp.run('{"error_message": ""}')$$, '23514', null, 'an empty message is refused');
select throws_ok($$select pg_temp.run(jsonb_build_object('error_type', repeat('a', 101)))$$, '23514', null, 'a type of 101 characters is refused');
select lives_ok($$select pg_temp.run(jsonb_build_object('error_message', repeat('é', 500)))$$, 'a message of 500 code points is taken (1,000 bytes)');
select throws_ok($$select pg_temp.run(jsonb_build_object('error_message', repeat('é', 501)))$$, '23514', null, 'a message of 501 code points is refused');
select throws_ok($$select pg_temp.run('{"error_detail": "x"}')$$, '22023', null, 'an unknown key is still refused');

-- FW-f-d: too_large is a request's end in all three request columns
select is((select count(*)::int from pg_constraint where conname in ('grant_proposal_sections_notes_error_check', 'grant_proposal_sections_write_error_check',
                                                                     'grant_budgets_proposal_error_check')
           and pg_get_constraintdef(oid) like '%''too_large''%'), 3, 'notes_error, write_error and proposal_error take too_large');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_writer_outline_failed', 'grant_writer_section_failed', 'grant_writer_budget_failed')
             and p.prosrc like '%input_too_large%'), 3, 'the three job-failed triggers end a request too_large for input_too_large');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(25);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 final fix wave part 2, FR-2 (security-review.md Low L-1 to L-5, ruling FR-f's L-6; task-fr2-brief.md;
-- 20261115005300_grants_security_fixes.sql):
--  * L-1: grant_host_turn books one host's turns for every worker: the first request waits for nothing, the next one about the gap, a longer
--    gap (a Crawl-delay) counts from the turn booked last; service role only;
--  * L-4: grant_knowledge_item_add's summary note names none of the agency's customers (GR059). The removal note and the AI rule's replace note
--    are tested beside their writers (grants_p3_approval_integrity, grants_p3_ai_rules);
--  * L-6: the inputs call 0 read live beside the brief in grant_brief_build_inputs, which no member reads; grant_brief_fail and a dead
--    build_brief job delete them (the save: grants_p3_final_fixes); disposing of a document takes its quote out of every copy.
--  * Fix round 1 (fr2-review.md Minor 2, ruling FR-x; 20261115005310_grants_security_fixes_2.sql): a turn whose wait would pass the caller's
--    limit (p_max_ms) is not booked, so a job that gives it up never holds the host for others; grant_knowledge_playbook_save's summary note
--    names no customer (GR059).
-- Fixtures (superuser; rolled back): agency A (AA admin, AO owner, AS staff assigned to client FA and its workspace for Acme Plumbing), the
-- grant g-sec with an application at strategy_in_progress, and a stored document of the workspace with one fact read from it.

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('22222222-2222-2222-2222-222222222222', 'admin'), ('33333333-3333-3333-3333-333333333333', 'owner'),
                     ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;
insert into companies (client_id, name) select id, 'Acme Plumbing' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '55555555-5555-5555-5555-555555555555' from grant_workspaces;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'g-sec', 'live', 'https://api.grants.gov', 'Grant g-sec', 'https://grants.gov/search-results-detail/g-sec', 'posted', 'h-g-sec');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'strategy_in_progress', 'needs_verification' from grant_workspaces w join grant_opportunities o on o.source_id = 'g-sec';
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', 'payroll-1.pdf', 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, w.id, d.id, 'other' from vault_documents d join grant_workspaces w on w.client_id = d.client_id;
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note)
  select w.client_id, w.id, 'employees', 'Twelve staff', '{"count": 12, "basis": "payroll"}', 'document', d.id, 'page 1', 'We employ 12 people at our shop.',
         'confirmed', '55555555-5555-5555-5555-555555555555', now(), 'Seen on the payroll'
  from grant_workspaces w join vault_documents d on d.client_id = w.client_id;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.agency() returns bigint language sql security definer as $$ select id from public.agencies $$;
grant execute on function pg_temp.agency() to authenticated;
create function pg_temp.fact() returns bigint language sql security definer as $$ select id from public.grant_facts $$;
-- a building brief of version p_version, as grant_brief_request leaves it (no inputs hash yet)
create function pg_temp.brief(p_version int) returns bigint language sql security definer as $$
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, recommendation_cap, requested_by)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, p_version, 'building', 'investigate', '55555555-5555-5555-5555-555555555555'
  from public.grant_applications a
  returning id $$;
create function pg_temp.b(p_version int) returns bigint language sql security definer as $$
  select id from public.grant_strategy_briefs where version = p_version $$;
-- the copy of brief p_version's inputs, as text (null: none)
create function pg_temp.copy(p_version int) returns text language sql security definer as $$
  select i.inputs::text from public.grant_brief_build_inputs i where i.brief_id = pg_temp.b(p_version) $$;
-- the inputs call 0 reads: the fact with its quote, as gatherBriefInputs carries it
create function pg_temp.inputs() returns jsonb language sql security definer as $$
  select jsonb_build_object('applicationId', 1, 'facts', jsonb_build_array(jsonb_build_object('id', f.id, 'claim', f.claim, 'quote', f.quote)),
                            'unconfirmed', '[]'::jsonb, 'evidenceGone', '[]'::jsonb)
  from public.grant_facts f $$;

-- ---------------------------------------------------------------- L-1: one host's turns, for every worker

select is(array[has_function_privilege('service_role', 'public.grant_host_turn(text, integer, integer)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_host_turn(text, integer, integer)', 'execute'),
                has_function_privilege('anon', 'public.grant_host_turn(text, integer, integer)', 'execute')],
  array[true, false, false], 'L-1: only the service role (the worker) takes a host''s turn');
set local role service_role;
select is(public.grant_host_turn('turns.example.gov', 10000), 0, 'the first request to a host waits for nothing');
select ok(abs(public.grant_host_turn('turns.example.gov', 10000) - 9500) <= 500, -- 9000 to 10000 (between would call it twice)
  'two calls in a row for one host, as two workers make them: the second waits about the 10-second gap');
select ok(abs(public.grant_host_turn('turns.example.gov', 30000) - 39500) <= 500, -- 39000 to 40000
  'a longer gap (the site''s Crawl-delay) counts from the turn booked last, so the turns queue a gap apart');
select is(public.grant_host_turn('other.example.gov', 10000), 0, 'another host waits for nothing');
select throws_ok($$select public.grant_host_turn('Turns.Example.gov', 10000)$$, '22023', null, 'a host is named in lower case, as the URL parser writes it');
select throws_ok($$select public.grant_host_turn('turns.example.gov', -1)$$, '22023', null, 'a gap is never negative');
-- fix round 1 (Minor 2): the caller's limit on the wait
select is(public.grant_host_turn('capped.example.gov', 10000, 5000), 0, 'fix round 1: a free turn is booked whatever the limit');
select ok(public.grant_host_turn('capped.example.gov', 10000, 5000) > 5000, 'a wait past the caller''s limit is returned, so the caller gives it up');
select ok(abs(public.grant_host_turn('capped.example.gov', 10000) - 9500) <= 500,
  'and it was not booked: the next request still waits one gap, not two, so a job that gave up holds nobody off');
reset role;

-- ---------------------------------------------------------------- L-4: an agency-wide note names no customer

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency(), 'scope', 'global', 'doc_type', 'other',
  'title', 'A guide', 'source_url', 'https://www.example.org/l4-guide', 'evidence_label', 'verified', 'summary_note', 'Acme Plumbing asked for this guide.'))$$,
  'GR059', 'This note is read by everyone in your agency. Leave out the customer''s name.',
  'L-4: a knowledge item''s summary note, read across the agency, may not name one of its customers (GR059)');
select ok(public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency(), 'scope', 'global', 'doc_type', 'other',
  'title', 'A guide', 'source_url', 'https://www.example.org/l4-guide', 'evidence_label', 'verified', 'summary_note', 'Covers budgets for plumbers.')) > 0,
  'a note that names none is kept');
-- fix round 1 (ruling FR-x): an agency playbook's summary note, read by the agency's staff as any knowledge item's
select throws_ok($$select public.grant_knowledge_playbook_save(jsonb_build_object('agency_id', pg_temp.agency(), 'title', 'A playbook',
  'summary_note', 'What worked for Acme Plumbing.', 'sections', jsonb_build_array(jsonb_build_object('text', 'Lead with the jobs the grant makes.'))))$$,
  'GR059', 'This note is read by everyone in your agency. Leave out the customer''s name.',
  'fix round 1: a playbook''s summary note may not name one of the agency''s customers (GR059)');
select ok(public.grant_knowledge_playbook_save(jsonb_build_object('agency_id', pg_temp.agency(), 'title', 'A playbook',
  'summary_note', 'What worked for plumbers.', 'sections', jsonb_build_array(jsonb_build_object('text', 'Lead with the jobs the grant makes.')))) > 0,
  'a playbook note that names none is kept');
reset role;

-- ---------------------------------------------------------------- L-6: the copy of the build's inputs

select hasnt_column('public', 'grant_strategy_briefs', 'build_inputs', 'L-6: the brief row, which members read, holds no copy of its inputs');
select pg_temp.brief(1);
set local role service_role;
select is(grant_brief_reuse(pg_temp.b(1), repeat('e', 64), pg_temp.inputs()), null::bigint, 'call 0 finds no earlier brief built from its inputs');
reset role;
select is(pg_temp.copy(1)::jsonb, pg_temp.inputs(), 'the inputs call 0 read are kept beside the brief, by its id');
select is(array[(select c.relrowsecurity from pg_class c where c.oid = 'public.grant_brief_build_inputs'::regclass),
                exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'grant_brief_build_inputs')],
  array[true, false], 'row-level security is on, with no policy');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_strategy_briefs where id = pg_temp.b(1)), 1, 'the staff who asked for the brief read it');
select throws_ok($$select count(*) from public.grant_brief_build_inputs$$, '42501', null, 'but never the copy of its inputs');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select count(*) from public.grant_brief_build_inputs$$, '42501', null, 'nor does an owner');
reset role;

-- disposing of the document: grant_dispose_confirm writes its facts' quotes as the marker, and the copy loses the quote too
update grant_facts set quote = '[document disposed]' where id = pg_temp.fact();
select is(pg_temp.copy(1)::jsonb #>> '{facts,0,quote}', '[document disposed]',
  'disposing of a customer''s document takes its quote out of the copy, as out of the fact, so the build still knows the fact it read');
select is(strpos(pg_temp.copy(1), 'We employ 12 people'), 0, 'and no part of the copy quotes the document any more');

set local role service_role;
select grant_brief_fail(pg_temp.b(1), 'job_failed');
reset role;
select is(pg_temp.copy(1), null, 'a brief that could not be built keeps no copy');

-- a build_brief job that dies with its brief still building (private.grant_job_failed fails it as grant_brief_fail does)
select pg_temp.brief(2);
set local role service_role;
select grant_brief_reuse(pg_temp.b(2), repeat('f', 64), '{"applicationId": 1}');
reset role;
delete from grant_jobs;
insert into grant_jobs (kind, payload, client_id, status, attempts, last_error_code)
  select 'build_brief', jsonb_build_object('brief_id', pg_temp.b(2), 'call', 1), client_id, 'failed', 6, 'db_error' from grant_strategy_briefs where version = 2;
select private.grant_job_failed(j) from grant_jobs j;
select is(array[(select status from grant_strategy_briefs where id = pg_temp.b(2)), pg_temp.copy(2)], array['failed', null],
  'a dead build_brief job fails its brief, and the copy goes with the build');

select * from finish();
rollback;

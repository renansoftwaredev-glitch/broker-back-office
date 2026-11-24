begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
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

-- Phase 3 Task 42c (gate-3c-review.md M-1, M-2; eval gaps 1 and 4; ruling G3C-d; 20261124100137_grants_gate_fix_three.sql): a code pattern
-- cites exactly the award records linked to the grant (never a selection, as grant_profile_save holds the research's patterns), and its
-- computed value is the one private.grant_pattern_value gives over grant_award_pattern_numbers for its kind and filters, or
-- private.grant_claim_valid refuses it (pattern_sources). checkBrief holds the same rule (tests/unit/grants/check-brief.test.ts), and the two
-- value functions answer one shared case table (grants_p3_twin_cases.test.sql).
-- Part 4 (20261124100138_grants_gate_fix_three_b.sql): the consent check fits Task 51's invoker packet without telling a caller about a
-- workspace they do not reach (M-6); a rule a brief cites, rejected or decided again, makes the brief stale (M-7); and the daily run tells
-- owners and admins once when a rule that opens drafting has a source whose licence term ended by date (carry T32).
-- Fixtures (superuser; rolled back): agency A (AA admin, AS staff on the workspace, AU staff assigned to the client but not the workspace)
-- with its funding client FA and one workspace; agency B (BA admin); one live grant g-pat with four linked award records (three small
-- businesses, one nonprofit; three in Kansas), an application at strategy_in_progress and its ready brief.

insert into agencies (name) values ('agency-a');
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, assistance_listings)
  values ('grants_gov', 'g-pat', 'live', 'https://api.grants.gov', 'Grant g-pat', 'https://grants.gov/search-results-detail/g-pat', 'posted', 'h-pat', '{10.351}');
insert into grant_awards (source_id, recipient_name, recipient_state, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url,
                          retrieved_from, data_origin, content_hash)
  select 'g-pat-' || i, 'Recipient ' || i, case when i < 4 then 'KS' else 'NE' end, case when i < 4 then '{small_business}' else '{nonprofit}' end::text[],
         1000000 * i, 2024 + i % 2, '{10.351}', 'https://www.usaspending.gov/award/g-pat-' || i, 'https://api.usaspending.gov', 'live', 'x'
  from generate_series(1, 4) i;
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id like 'g-pat-%' and o.source_id = 'g-pat';
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'strategy_in_progress', 'needs_verification' from grant_workspaces w, grant_opportunities o where o.source_id = 'g-pat';
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('b', 64), now(), 'investigate' from grant_applications a;

create function pg_temp.grant_id() returns bigint language sql as $$ select id from public.grant_opportunities where source_id = 'g-pat' $$;
create function pg_temp.numbers() returns jsonb language sql as $$ select public.grant_award_pattern_numbers(pg_temp.grant_id()) $$;
create function pg_temp.value(p_kind text, p_filters jsonb) returns jsonb language sql as $$ select private.grant_pattern_value(pg_temp.numbers(), p_kind, p_filters) $$;
-- a code pattern of this file's brief citing these award records (by their number 1 to 4), with this computed value
create function pg_temp.pattern(p_awards int[], p_computed jsonb) returns text language sql as $$
  select private.grant_claim_valid(
    jsonb_build_object('brief_id', (select b.id from public.grant_strategy_briefs b where b.opportunity_id = pg_temp.grant_id() and b.version = 1), 'claim_type', 'historical_pattern',
                       'origin', 'code', 'computed', p_computed),
    (select jsonb_agg(jsonb_build_object('kind', 'award', 'award_id', a.id) order by n.o)
     from unnest(p_awards) with ordinality n (i, o) join public.grant_awards a on a.source_id = 'g-pat-' || n.i),
    (select id from public.agencies where name = 'agency-a')) $$;

select is(pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}'),
  jsonb_build_object('pattern_kind', 'recipient_class_share', 'query', jsonb_build_object('listings', '["10.351"]'::jsonb, 'fiscal_years', '[2024, 2025]'::jsonb,
                     'filters', '{"recipient_class": "small_business"}'::jsonb), 'm', 4, 'n', 3, 'numbers', '{"no_class": 0, "with_class": 4}'::jsonb, 'capped', false),
  'grant_pattern_value reads the grant''s numbers: 3 of the 4 linked records had a small business');
select is(array[pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}')),
                pg_temp.pattern('{4,2,3,1}', pg_temp.value('state_share', '{"state": "KS"}')),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('amount_range', '{}'))],
  array[null, null, null]::text[], 'a code pattern over every linked record, in any order, with the value SQL computes over them, stands');
-- gap 1: three of the four, with their own count as m, as the E2 control hand-picks them
select is(pg_temp.pattern('{1,2,3}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') || '{"m": 3, "n": 3, "numbers": {"no_class": 0, "with_class": 3}}'),
  'pattern_sources', 'gap 1: a pattern over hand-picked records is refused, even when its m is their count');
select is(pg_temp.pattern('{1,2,3,4,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}')), 'pattern_sources',
  'a record cited twice is refused');
-- gap 4: the count or the numbers invented with m right
select is(array[pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') || '{"n": 4}'),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('state_share', '{"state": "KS"}') || '{"numbers": {"no_state": 0, "with_state": 3}}'),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') || '{"capped": true}'),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}')
                                             || '{"pattern_kind": "recipient_class_share", "query": {"listings": ["10.351"], "fiscal_years": [2024, 2025], "filters": {"recipient_class": "tribal"}}}')],
  array['pattern_sources', 'pattern_sources', 'pattern_sources', 'pattern_sources'],
  'gap 4: a count, numbers or a cap invented with m right, or a class the records do not hold, is refused');
-- a record linked since the pattern was computed: the set and m no longer agree, so the save refuses it and the brief is built again
insert into grant_awards (source_id, recipient_name, recipient_state, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url,
                          retrieved_from, data_origin, content_hash)
  values ('g-pat-5', 'Recipient 5', 'KS', '{small_business}', 5000000, 2025, '{10.351}', 'https://www.usaspending.gov/award/g-pat-5', 'https://api.usaspending.gov', 'live', 'x');
create temp table before_link as select pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') as v;
insert into grant_award_links (award_id, opportunity_id, match_level) select id, pg_temp.grant_id(), 'program' from grant_awards where source_id = 'g-pat-5';
select is(pg_temp.pattern('{1,2,3,4}', (select v from before_link)), 'pattern_sources', 'a pattern computed before another record was linked no longer stands');

-- ---------------------------------------------------------------- M-6: the consent check and Task 51's invoker packet

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'), ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'FA';
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '55555555-5555-5555-5555-555555555555' from grant_workspaces;
-- two stored documents of the workspace: a past application with the client's permission for future applications, and its signed form
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', v.f, 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w cross join (values ('past-1.pdf'), ('form-1.pdf')) v (f);
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, w.id, d.id, case d.file_name when 'past-1.pdf' then 'past_application' else 'other' end
  from vault_documents d join grant_workspaces w on w.company_id = d.company_id where d.file_name in ('past-1.pdf', 'form-1.pdf');
create temp table docs as
  select g.id, d.file_name from grant_documents g join vault_documents d on d.id = g.vault_document_id where d.file_name in ('past-1.pdf', 'form-1.pdf');
grant select on docs to authenticated;
insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on, applicant_not_reviewer,
                                     evidence_document_id)
  select g.client_id, g.workspace_id, g.id, 'past_application_reuse', 'future_applications', 'Sam Lee', 'Owner', current_date, true,
         (select id from docs where file_name = 'form-1.pdf')
  from grant_documents g where g.id = (select id from docs where file_name = 'past-1.pdf');

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true) $$;
-- the packet's call as Task 51 makes it (plan: grant_packet_flags, security invoker, granted to authenticated): an invoker body bound when
-- it is made, run as the member, who has no usage on private
create function pg_temp.packet_consent() returns boolean language sql stable security invoker
begin atomic
  select private.grant_consent_in_force((select d.id from docs d where d.file_name = 'past-1.pdf'), 'past_application_reuse');
end;
grant execute on function pg_temp.as_user(text), pg_temp.packet_consent() to authenticated;

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.packet_consent(), true, 'M-6: staff on the workspace get the answer through an invoker packet, as Task 51 calls it');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.packet_consent(), true, '... and so does the agency''s admin');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.packet_consent(), false, 'staff assigned to the client but not to the workspace are told nothing of its consents');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.packet_consent(), false, 'nor is another agency''s admin');
reset role;
select is(array[has_function_privilege('authenticated', 'private.grant_consent_in_force(bigint, text, bigint)', 'execute'),
                has_function_privilege('anon', 'private.grant_consent_in_force(bigint, text, bigint)', 'execute'),
                has_function_privilege('service_role', 'private.grant_consent_in_force(bigint, text, bigint)', 'execute')],
  array[true, false, false], 'members may call it (it answers only for workspaces they reach); anonymous and the service role never');

-- ---------------------------------------------------------------- M-7: a cited rule rejected or decided again

-- three rules approved for the grant as it is: the ready brief (version 1) cites the first, an approved brief (version 2) the second, none the third
insert into grant_requirements (opportunity_id, owner_agency_id, kind, requirement_text, citation_url, citation_section, origin, review_state, approved_hash)
  select pg_temp.grant_id(), a.id, 'applicant_type', v.t, 'https://grants.gov/g-pat', 'Section 3', 'staff', 'approved', 'h-pat'
  from agencies a cross join (values ('Small businesses may apply'), ('Nonprofits may apply'), ('Only Kansas applicants may apply')) v (t) where a.name = 'agency-a';
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 2, 'approved', repeat('c', 64), now(), 'investigate' from grant_applications a;
create function pg_temp.req(p_text text) returns bigint language sql as $$ select id from public.grant_requirements where requirement_text = p_text $$;
create function pg_temp.brief_of(p_version int) returns public.grant_strategy_briefs language sql as $$
  select b.* from public.grant_strategy_briefs b where b.opportunity_id = pg_temp.grant_id() and b.version = p_version $$;
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
  select b.client_id, b.workspace_id, b.id, 'criteria', 0, 'official_requirement', v.t || '.', 'code'
  from (values (1, 'Small businesses may apply'), (2, 'Nonprofits may apply')) v (n, t) cross join lateral pg_temp.brief_of(v.n) b;
insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, requirement_id)
  select c.client_id, c.workspace_id, c.brief_id, c.id, 'requirement', pg_temp.req(rtrim(c.text, '.')) from grant_brief_claims c where c.section = 'criteria';
create function pg_temp.st(p_version int) returns text language sql as $$
  select b.status || coalesce(': ' || b.stale_reason, '') from pg_temp.brief_of(p_version) b $$;

update grant_requirements set review_state = 'rejected', review_note = 'Not in the NOFO.' where id = pg_temp.req('Small businesses may apply');
select is(array[pg_temp.st(1), pg_temp.st(2)], array['stale: A rule this brief cites is no longer approved.', 'approved'],
  'M-7: a cited rule rejected marks the brief citing it stale, and no other');
select is((select count(*)::int from notifications where engine_key like 'grant_brief_stale:rule:' || pg_temp.req('Small businesses may apply') || ':%'
           and user_id = '55555555-5555-5555-5555-555555555555'), 1, 'the workspace''s assigned staff are told once, linking to the Strategy page');
update grant_requirements set approved_hash = 'h-next' where id = pg_temp.req('Nonprofits may apply');
select is(pg_temp.st(2), 'stale: A rule this brief cites was decided again.', 'an approved brief whose cited rule was approved again for another version is stale');
update grant_requirements set requirement_text = 'Only Kansas or Nebraska applicants may apply' where id = pg_temp.req('Only Kansas applicants may apply');
select is((select count(*)::int from notifications where engine_key like 'grant_brief_stale:rule:%'), 2, 'a change to a rule no brief cites marks nothing and tells no one');

-- ---------------------------------------------------------------- carry T32: a licence term that ended by date

-- documents of g-pat whose licences let us store and quote them: two whose term ended yesterday (time passed: no row changed), one in term
insert into grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                                   licence_scope, licence_expires_on, evidence_label, data_origin, retrieved_from)
  select a.id, 'program', pg_temp.grant_id(), 'nofo', v.t, 'https://lic.example.gov/' || v.k, 'licensed', 'A test agreement', 'Kept in a test',
         '{store,quote}', current_date + v.d, 'verified', 'live', 'https://lic.example.gov'
  from agencies a cross join (values ('Ended guide', 'ended', -1), ('Strict guide', 'strict', -1), ('Current guide', 'current', 30)) v (t, k, d)
  where a.name = 'agency-a';
create function pg_temp.item(p_title text) returns bigint language sql as $$ select id from public.grant_knowledge_items where title = p_title $$;
insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select i.id, i.owner_agency_id, md5(i.title) || md5(i.title), 'read', true, '{0}', 'https://lic.example.gov', 'live' from grant_knowledge_items i
  where i.title like '% guide';
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, v.owner_agency_id, 1, 'AI tools', 0, 100, md5(v.id::text) || md5(v.id::text),
         'Applicants may use AI tools to help draft the narrative sections of the application, and must say so.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title like '% guide';
-- agency A's approved rules, recorded while each source was in term: drafting allowed on the ended and current guides, prohibited on the strict one
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, recorded_by, approved_by, approved_at)
  select pg_temp.grant_id(), a.id, v.r, i.id, s.id, 'Applicants may use AI tools to help draft the narrative sections of the application', i.source_url,
         '22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', now()
  from agencies a cross join (values ('Ended guide', 'allowed'), ('Strict guide', 'prohibited'), ('Current guide', 'allowed')) v (t, r)
  join grant_knowledge_items i on i.title = v.t join grant_knowledge_sections s on s.item_id = i.id where a.name = 'agency-a';
create function pg_temp.told() returns text language sql as $$
  select coalesce(string_agg(n.user_id || ' ' || n.text || ' ' || n.repeats, '; ' order by n.user_id), '') from public.notifications n
  where n.engine_key like 'grant_ai_rule_licence:%' $$;

select private.grant_research_daily();
select is(array(select i.title || ' ' || (r.source_changed_at is not null) from grant_ai_use_rules r join grant_knowledge_items i on i.id = r.item_id order by i.title),
  array['Current guide false', 'Ended guide true', 'Strict guide false'],
  'carry T32: the daily run marks a rule that opens drafting once its source''s licence term ended by date; a strict rule only limits, and a term not ended stays');
select is(pg_temp.told(), '22222222-2222-2222-2222-222222222222 An AI rule needs checking: its source document''s license has ended. 1',
  'the agency''s owners and admins are told, in these words (one notice each: repeats 1)');
select private.grant_research_daily();
select is(pg_temp.told(), '22222222-2222-2222-2222-222222222222 An AI rule needs checking: its source document''s license has ended. 1',
  '... once: the next day''s run tells no one again (no repeat)');
select is((select link from notifications where engine_key like 'grant_ai_rule_licence:%'),
  '/clients/' || (select id from clients where name = 'FA') || '/grants/' || pg_temp.grant_id() || '/research', 'the notice opens the grant''s Funder research');

select * from finish();
rollback;

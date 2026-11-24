begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(11);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 42d fix round 1 (task-42d-review.md I-3, M-1, M-2, M-4; 20261124100141_grants_gate_fix_seven.sql):
--  * M-1: a newer confirmed value of a fact a code or model claim cites, arriving while the brief is built, never refuses the save: the brief
--    is saved and marked stale; a person's claim on an older value is still refused at once;
--  * I-3: a save made stale in the same call sends each person one notice, the same story (built, already out of date, build it again), and
--    no "ready"; a clean save still tells the requester it is ready;
--  * M-4: the reason a rule was marked is stored with the mark (the daily run's licence_ended, the source check's source_changed), so a
--    licence moved later keeps its story, and a source that holds the rule again clears both;
--  * M-2: grant_known_fact_ids' comment names every path a value its key's schema refuses can come from.
-- Fixtures (superuser; rolled back): agency A (AA admin, who asks for the briefs; AS staff on the workspace) with its funding client FA, one
-- workspace W and its two confirmed head counts; one live grant g-seven; an application at strategy_in_progress and two building briefs.

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a cross join (values ('22222222-2222-2222-2222-222222222222', 'admin'), ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '55555555-5555-5555-5555-555555555555' from grant_workspaces;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'g-seven', 'live', 'https://api.grants.gov', 'Grant g-seven', 'https://grants.gov/search-results-detail/g-seven', 'posted', 'h-seven');
create function pg_temp.grant_id() returns bigint language sql as $$ select id from public.grant_opportunities where source_id = 'g-seven' $$;
-- the head count the build read (11, Nov 1) and the one confirmed while it ran (12, Nov 5)
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note, created_at)
  select w.client_id, w.id, 'employees', v.claim, v.value::jsonb, 'staff_entry', 'confirmed', '55555555-5555-5555-5555-555555555555', now(), 'Seen on the payroll', v.at::timestamptz
  from grant_workspaces w cross join (values ('The customer has 11 employees.', '{"count": 11, "basis": "employees"}', '2026-11-01'),
                                             ('The customer has 12 employees.', '{"count": 12, "basis": "employees"}', '2026-11-05')) v (claim, value, at);
create function pg_temp.fact(p_claim text) returns bigint language sql as $$ select id from public.grant_facts where claim = p_claim $$;
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, pg_temp.grant_id(), 'strategy_in_progress', 'needs_verification' from grant_workspaces w;
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap, requested_by)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, v.n, 'building', repeat(v.h, 64), 'investigate', '22222222-2222-2222-2222-222222222222'
  from grant_applications a cross join (values (1, 'b'), (2, 'c')) v (n, h);
create function pg_temp.brief(p_version int) returns bigint language sql as $$ select id from public.grant_strategy_briefs where version = p_version $$;
create function pg_temp.valid(p_origin text, p_fact text) returns text language sql as $$
  select private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.brief(1), 'claim_type', 'verified_fact', 'origin', p_origin, 'text', 'The customer has its staff.',
                                                      'computed', null, 'needed_fact_key', null, 'needed_doc_kind', null, 'needed_other', null),
                                   jsonb_build_array(jsonb_build_object('kind', 'fact', 'fact_id', pg_temp.fact(p_fact))), (select id from public.agencies)) $$;
-- a save of one code verified fact on this head count, and a note for each of the other eleven sections
create function pg_temp.save_p(p_fact text) returns jsonb language sql as $$
  select jsonb_build_object('claims', jsonb_build_array(jsonb_build_object('key', 'e1', 'section', 'eligibility', 'claim_type', 'verified_fact', 'origin', 'code',
      'text', 'The customer has its staff.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact(p_fact))))),
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses',
                                                                                       'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation']) s),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1') $$;
create function pg_temp.told(p_user text) returns text language sql as $$
  select coalesce(string_agg(n.text, ' | ' order by n.id), '') from public.notifications n where n.user_id = p_user::uuid and n.engine_key like 'grant_brief_%' $$;

-- ---------------------------------------------------------------- M-1: a value confirmed during the build

select is(array[pg_temp.valid('code', 'The customer has 11 employees.'), pg_temp.valid('model', 'The customer has 11 employees.'),
                pg_temp.valid('staff', 'The customer has 11 employees.'), pg_temp.valid('staff', 'The customer has 12 employees.')],
  array[null, null, 'fact_not_usable', null]::text[],
  'M-1: a code or model claim on the value its build read is checked at the save, not refused; a person''s claim on an older value is refused at once');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(1), pg_temp.save_p('The customer has 11 employees.')),
  'the save keeps the paid work though a newer head count was confirmed while it ran');
select is((select b.status || ': ' || b.stale_reason from grant_strategy_briefs b where b.version = 1), 'stale: A fact it cites changed while it was built.',
  'and the brief is out of date, so it is built again before it is approved');

-- ---------------------------------------------------------------- I-3: one notice each, one story

select is(pg_temp.told('22222222-2222-2222-2222-222222222222'),
  'The strategy brief for Grant g-seven was built, but it is already out of date: a fact it cites changed while it was built. Build it again on the Strategy page before it is approved.',
  'I-3: the requester is told once that the brief was built and is already out of date, and who builds it again: never "ready"');
select is(pg_temp.told('55555555-5555-5555-5555-555555555555'), pg_temp.told('22222222-2222-2222-2222-222222222222'),
  'the workspace''s staff are told the same, once');
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(2), pg_temp.save_p('The customer has 12 employees.')),
  'a save on the newest value');
select is(array[(select status from grant_strategy_briefs where version = 2), (pg_temp.told('22222222-2222-2222-2222-222222222222') like '% | The strategy brief for Grant g-seven is ready')::text,
                (pg_temp.told('55555555-5555-5555-5555-555555555555') not like '%is ready%')::text],
  array['ready', 'true', 'true'], 'is ready, and only its requester is told so, as before');

-- ---------------------------------------------------------------- M-4: the reason a rule was marked

insert into grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                                   licence_scope, licence_expires_on, evidence_label, data_origin, retrieved_from)
  select a.id, 'program', pg_temp.grant_id(), 'nofo', v.t, 'https://lic.example.gov/' || v.k, 'licensed', 'A test agreement', 'Kept in a test',
         '{store,quote}', current_date + v.d, 'verified', 'live', 'https://lic.example.gov'
  from agencies a cross join (values ('Ended guide', 'ended', -1), ('Current guide', 'current', 30)) v (t, k, d);
insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select i.id, i.owner_agency_id, md5(i.title) || md5(i.title), 'read', true, '{0}', 'https://lic.example.gov', 'live' from grant_knowledge_items i where i.title like '% guide';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title like '% guide';
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, v.owner_agency_id, 1, 'AI tools', 0, 100, md5(v.id::text) || md5(v.id::text),
         'Applicants may use AI tools to help draft the narrative sections of the application, and must say so.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title like '% guide';
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, recorded_by, approved_by, approved_at)
  select pg_temp.grant_id(), a.id, 'allowed', i.id, s.id, 'Applicants may use AI tools to help draft the narrative sections of the application', i.source_url,
         '22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', now()
  from agencies a cross join grant_knowledge_items i join grant_knowledge_sections s on s.item_id = i.id where i.title like '% guide';
create function pg_temp.marks() returns text[] language sql as $$
  select array(select i.title || ': ' || coalesce(r.source_changed_reason, '-') || ' ' || (r.source_changed_at is not null)
               from public.grant_ai_use_rules r join public.grant_knowledge_items i on i.id = r.item_id order by i.title) $$;
select private.grant_research_daily();
update grant_knowledge_items set licence_expires_on = current_date + 365 where title = 'Ended guide'; -- the term moved later: its text is gone
update grant_knowledge_items set current_version_id = null where title = 'Current guide'; -- its current version no longer holds the quote
select is(pg_temp.marks(), array['Current guide: source_changed true', 'Ended guide: licence_ended true'],
  'M-4: the daily run stores licence_ended with its mark, kept when the term moves later; the source check stores source_changed');
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'Current guide';
select is(pg_temp.marks(), array['Current guide: - false', 'Ended guide: licence_ended true'], 'a source that holds the rule again clears the mark and its reason');
select throws_ok($$update grant_ai_use_rules set source_changed_reason = 'expired'$$, '23514', null, 'a reason is one of the two the writers store');

-- ---------------------------------------------------------------- M-2

select ok(obj_description('private.grant_known_fact_ids(jsonb, date)'::regprocedure, 'pg_proc') like '%grant_fact_add%grant_fact_edit%',
  'M-2: the shortcut names the member writers a value its key''s schema refuses can come through');

select * from finish();
rollback;

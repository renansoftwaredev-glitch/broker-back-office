begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_briefs.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(65);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 33 (spec §4.7, §10.4, §13.2, §13.3, §15.3; ruling P3-12; I20, I21, I22; task-33-carries.md): stage moves into and out of strategy
-- work, step sign-offs, and the guards on submitting and approving a strategy brief.
-- Fixtures (superuser; rolled back): agency A has AA (admin), AS (staff, on workspace W1 of the funding client FA), AU (staff, assigned to
-- nothing) and A2 (staff, assigned to FA, on its second workspace W2 only); agency B has BA (admin) and the client FB; NP is signed in and in no
-- agency (the nearest a partner comes). Grants, all live: g-el (researched, research approved by A, the rules reviewed: W1's application E is
-- saved ELIGIBLE through grant_check_save), g-nv (W1's application N at strategy_approval, NEEDS VERIFICATION, with a ready brief), g-in (W1's
-- application I, INELIGIBLE), g-cl (closed at the source, W1's application C) and g-un (W1's application U, never checked: no decision).

-- ---------------------------------------------------------------- fixtures

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('88888888-8888-8888-8888-888888888888'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FA', '88888888-8888-8888-8888-888888888888')) v (n, u) on v.n = c.name;
insert into companies (client_id, name)
  select id, v.k from clients c join (values ('FA', 'K1'), ('FA', 'K2'), ('FB', 'KB')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K1', 'K2', 'KB');
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('K1', '55555555-5555-5555-5555-555555555555'), ('K2', '88888888-8888-8888-8888-888888888888')) v (k, u) on v.k = k.name;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, detail_retrieved_at)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', v.t, 'https://grants.gov/search-results-detail/' || v.s, v.status, 'h-' || v.s, now()
  from (values ('g-el', 'Eligible grant', 'posted'), ('g-nv', 'Unverified grant', 'posted'), ('g-in', 'Ineligible grant', 'posted'),
               ('g-cl', 'Closed grant', 'closed'), ('g-un', 'Unchecked grant', 'posted')) v (s, t, status);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, v.stage, v.decision
  from (values ('g-el', 'eligibility_review', null), ('g-nv', 'strategy_approval', 'needs_verification'), ('g-in', 'eligibility_review', 'ineligible'),
               ('g-cl', 'eligibility_review', 'needs_verification'), ('g-un', 'eligibility_review', null)) v (g, stage, decision)
  join grant_opportunities o on o.source_id = v.g
  cross join grant_workspaces w join companies k on k.id = w.company_id where k.name = 'K1';

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.ws(p_company text) returns bigint language sql security definer as $$
  select w.id from public.grant_workspaces w join public.companies k on k.id = w.company_id where k.name = p_company $$;
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a where a.workspace_id = pg_temp.ws('K1') and a.opportunity_id = pg_temp.grant_id(p_grant) $$;
create function pg_temp.stage(p_grant text) returns text language sql security definer as $$
  select stage from public.grant_applications where id = pg_temp.app(p_grant) $$;
create function pg_temp.claim(p_text text) returns bigint language sql security definer as $$ select id from public.grant_brief_claims where text = p_text $$;
-- the re-checks queued for an application
create function pg_temp.rechecks(p_grant text) returns int language sql security definer as $$
  select count(*)::int from public.grant_jobs j where j.kind = 'recheck' and (j.payload ->> 'application_id')::bigint = pg_temp.app(p_grant) $$;
-- the people told under keys that start so
create function pg_temp.notes(p_key text) returns text language sql security definer as $$
  select coalesce(string_agg(u.name, ', ' order by u.name), '')
  from public.notifications n
  join (values ('22222222-2222-2222-2222-222222222222', 'AA'), ('55555555-5555-5555-5555-555555555555', 'AS'),
               ('88888888-8888-8888-8888-888888888888', 'A2')) u (id, name) on u.id::uuid = n.user_id
  where n.engine_key like p_key || '%' $$;
-- a sign-off as the Strategy page sends it
create function pg_temp.so(p_grant text, p_step text, p_kind text default 'client_confirmed', p_points jsonb default '[]',
                           p_note text default 'Confirmed on a call with the owner.') returns jsonb language sql as $$
  select jsonb_build_object('application_id', pg_temp.app(p_grant), 'step_key', p_step, 'kind', p_kind, 'person_name', 'Ines Rivera',
    'person_role', 'Owner of the business', 'note', p_note, 'points_acknowledged', p_points) $$;
-- a check as runCheck saves it
create function pg_temp.chk(p_decision text, p_review bigint, p_hash text) returns jsonb language sql stable as $$
  select jsonb_build_object('decision', p_decision, 'reasons', '[]'::jsonb, 'opportunity_status', 'open', 'readiness', 'on_track', 'days_left', 100,
           'requirement_review_id', p_review, 'opportunity_hash', p_hash, 'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1',
           'trigger', 'manual', 'checked_by', null, 'checked_at', now(), 'findings', '[]'::jsonb) $$;
-- each later stage tried from where the application stands: how many were refused (22023)
create function pg_temp.refused_past(p_app bigint) returns int language plpgsql as $$
declare
  s text;
  n int := 0;
begin
  foreach s in array array['drafting', 'internal_review', 'client_review', 'ready_to_submit', 'submitted', 'awarded', 'declined'] loop
    begin
      perform public.grant_application_stage_move(p_app, s, null);
    exception when sqlstate '22023' then
      n := n + 1;
    end;
  end loop;
  return n;
end $$;

-- g-el's NOFO, its research (version 1, approved by agency A) and its rules' review for this version; then E's check, saved Eligible
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin,
                                   retrieved_from)
  values ('program', pg_temp.grant_id('g-el'), 'nofo', 'El NOFO', 'https://grants.gov/g-el/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified',
          'live', 'https://grants.gov');
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(title, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title = 'El NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id and i.title = 'El NOFO'
  cross join (values ('Only small businesses located in the United States may apply. Projects must serve rural communities in the region.')) t (body);
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'El NOFO';
set local role service_role;
select pg_temp.as_service();
select grant_profile_save((select jsonb_build_object('opportunity_id', pg_temp.grant_id('g-el'), 'data_origin', 'live',
  'items', jsonb_build_array(jsonb_build_object('position', 0, 'origin', 'extract', 'part', 'mission', 'claim_type', 'official_requirement',
    'text', 'Small businesses in the United States may apply.', 'section_id', s.id,
    'quote', 'Only small businesses located in the United States may apply.', 'char_start', 0, 'char_end', 61, 'page', 1, 'occurrences', 1,
    'support', 'code')),
  'source_version_ids', jsonb_build_array(s.version_id), 'source_text_hashes', jsonb_build_array(repeat('1', 64)), 'sections_read', 1,
  'sections_total', 1, 'client_id', (select id from public.clients where name = 'FA'))
  from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'El NOFO'));
reset role;
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select a.id, f.id, f.inputs_hash, true, now(), now() from agencies a, grant_funder_profiles f where a.name = 'agency-a';
insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome, reviewed_by,
                                       reviewed_at, approved_by, approved_at)
  select a.id, o.id, o.content_hash, jsonb_build_array(jsonb_build_object('url', o.official_url, 'retrieved_on', current_date::text)), true, 'complete',
         '22222222-2222-2222-2222-222222222222', now(), '22222222-2222-2222-2222-222222222222', now()
  from agencies a, grant_opportunities o where a.name = 'agency-a' and o.source_id = 'g-el';
set local role service_role;
select pg_temp.as_service();
select grant_check_save(pg_temp.app('g-el'), pg_temp.chk('eligible', (select id from public.grant_requirement_reviews where opportunity_id = pg_temp.grant_id('g-el')), 'h-g-el'));
reset role;

-- N's ready brief (superuser, as the worker saves one): cap proceed, no point for a professional, and one missing item
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_proposed,
                                   recommendation_cap, requested_by)
  select client_id, workspace_id, id, opportunity_id, 1, 'ready', repeat('b', 64), now(), 'proceed', 'proceed', '55555555-5555-5555-5555-555555555555'
  from grant_applications where id = pg_temp.app('g-nv');
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needed_doc_kind)
  select client_id, workspace_id, id, 'missing_evidence', 0, 'missing_evidence', 'A letter of support is needed.', 'code', 'support_letter'
  from grant_strategy_briefs where application_id = pg_temp.app('g-nv');
insert into ids select 'bn', id from grant_strategy_briefs where application_id = pg_temp.app('g-nv');
delete from grant_jobs;

-- ---------------------------------------------------------------- moving into strategy work (ruling P3-12)

set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'strategy_in_progress', null)$$, '42501', null,
  'staff of another workspace of the client cannot move the application');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'drafting', null)$$, '22023', null, 'a move to drafting is refused (22023)');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'strategy_approval', null)$$, '22023', null,
  'strategy_approval is reached only by submitting a brief');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'strategy_in_progress', 'We guarantee this award')$$, 'GR044',
  'Remove the promise or the odds. We never promise an award or state a chance of winning.', 'a promise in the move''s note is refused (GR044)');
select lives_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'strategy_in_progress', 'Starting the strategy')$$,
  'staff of the workspace move an ELIGIBLE application to strategy_in_progress');
reset role;
select is(pg_temp.stage('g-el'), 'strategy_in_progress', 'it is in strategy work');
select is((select count(*)::int from grant_application_events where application_id = pg_temp.app('g-el') and to_stage = 'strategy_in_progress'
             and from_stage = 'eligibility_review' and actor = '55555555-5555-5555-5555-555555555555' and note = 'Starting the strategy'), 1,
  'one event row is written, with who moved it and the note');
select is((select count(*)::int from audit_log where action = 'grant_application.stage_move' and object_id = pg_temp.app('g-el')::text), 1, 'the move is audited');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-in'), 'strategy_in_progress', null)$$, 'GR034',
  'This customer is not eligible for this grant, so strategy work cannot start.', 'an INELIGIBLE application cannot start strategy work (GR034)');
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-cl'), 'strategy_in_progress', null)$$, 'GR006', null,
  'nor one on a Closed grant (GR006)');
-- fix round 1 (I-2; spec §15.1): only an ELIGIBLE or NEEDS VERIFICATION application starts strategy work
select throws_ok($$select grant_application_stage_move(pg_temp.app('g-un'), 'strategy_in_progress', null)$$, '22023',
  'Check eligibility before starting strategy work.', 'nor one with no eligibility decision yet (22023)');

-- ---------------------------------------------------------------- submitting the brief

insert into ids select 'b1', grant_brief_request(pg_temp.app('g-el'));
reset role;
-- B1 as the worker saves it (superuser): cap proceed, two points for a grant professional, an objectives claim and one missing item
update grant_strategy_briefs set status = 'ready', inputs_hash = repeat('a', 64), built_at = now(), recommendation_proposed = 'proceed',
  recommendation_cap = 'proceed', professional_points = '["cost_share", "federal_award"]'
where id = pg_temp.id('b1');
insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_doc_kind)
  select b.client_id, b.workspace_id, b.id, v.section, 0, v.type, v.body, 'model', v.needs, v.doc
  from grant_strategy_briefs b
  cross join (values ('objectives', 'reasonable_analysis', 'Two new staff in the first year look realistic.', 'ask_client', null),
                     ('missing_evidence', 'missing_evidence', 'A project budget is needed.', 'none', 'project_budget')) v (section, type, body, needs, doc)
  where b.id = pg_temp.id('b1');
update grant_strategy_briefs set status = 'stale', stale_reason = 'A fact was edited.' where id = pg_temp.id('b1');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_brief_submit(pg_temp.id('b1'))$$, 'GR035', 'This brief is out of date. Build it again before approving it.',
  'submitting a stale brief raises GR035');
reset role;
update grant_strategy_briefs set status = 'ready', stale_reason = null where id = pg_temp.id('b1');
delete from notifications;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_submit(pg_temp.id('b1'))$$, 'staff submit the ready brief');
reset role;
select is(pg_temp.stage('g-el'), 'strategy_approval', 'the application waits for approval');
select is((select count(*)::int from grant_application_events where application_id = pg_temp.app('g-el') and from_stage = 'strategy_in_progress'
             and to_stage = 'strategy_approval'), 1, 'with its event');
select is((select row(submitted_by, submitted_at is not null)::text from grant_strategy_briefs where id = pg_temp.id('b1')),
  '(55555555-5555-5555-5555-555555555555,t)', 'the brief records who submitted it');
select is(pg_temp.notes('grant_brief_submitted:' || pg_temp.id('b1')), 'AA', 'the owners and admins are told it waits for approval (spec §15.3)');

-- ---------------------------------------------------------------- sign-offs

delete from grant_jobs;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'evidence:' || pg_temp.claim('A letter of support is needed.')))$$, '22023', null,
  'a sign-off evidence:<id> for a claim of another brief is refused');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'professional', 'professional_waived', '["cost_share", "federal_award"]'))$$, 'GR040',
  'Record who confirmed this, and how, before going on.', 'a staff member recording a waiver raises GR040');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'objectives') || '{"person_name": " "}')$$, 'GR040', null,
  'a sign-off names the person who confirmed it (GR040)');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'objectives', p_note => 'Too short'))$$, 'GR040', null,
  'and says how, in at least 10 characters');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'objectives', p_note => 'The client says we will win this one.'))$$, 'GR044', null,
  'a sign-off note with a promise is refused (GR044)');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'budget', 'professional_reviewed'))$$, '22023', null,
  'a client step takes a client confirmation only');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'professional', 'professional_reviewed', '["services_federal"]'))$$, '22023', null,
  'a review acknowledges only points the brief lists');
select lives_ok($$select grant_signoff_add(pg_temp.so('g-el', 'objectives'))$$, 'staff record the client''s confirmation of the objectives');
select lives_ok($$select grant_signoff_add(pg_temp.so('g-el', 'evidence:' || pg_temp.claim('A project budget is needed.'),
                                                      p_note => 'The client accepts applying without a separate budget file.'))$$,
  'and a missing item the client accepted with a note (ruling P3-12)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_signoff_add(pg_temp.so('g-el', 'professional', 'professional_waived', '["cost_share"]'))$$, 'GR040',
  'Record who confirmed this, and how, before going on.', 'with points cost_share and federal_award, a waiver acknowledging one of them raises GR040');
select lives_ok($$select grant_signoff_add(pg_temp.so('g-el', 'professional', 'professional_waived', '["federal_award", "cost_share"]',
                                                      'No grant professional is on hand; the owner read both points.'))$$,
  'an admin waives the professional review, acknowledging both points');
reset role;
select is(pg_temp.rechecks('g-el'), 1, 'the sign-offs queue one recheck of the application, so readiness updates (carry 1)');
select is((select count(*)::int from audit_log where action = 'grant_signoff.add'), 3, 'each sign-off is audited');

-- ---------------------------------------------------------------- approval (spec §10.4, §13.3)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', null)$$, 'GR004', null, 'staff cannot approve (GR004)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', null)$$, 'GR040', 'Record who confirmed this, and how, before going on.',
  'approving proceed without the budget sign-off raises GR040');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_signoff_add(pg_temp.so('g-el', 'budget'))$$, 'staff record the client''s confirmation of the budget');
reset role;
update grant_step_signoffs set recorded_at = now() - interval '1 hour' where application_id = pg_temp.app('g-el');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', null)$$, 'GR040', null,
  'sign-offs recorded before this build of the brief do not count (Review Focus 5)');
reset role;
update grant_step_signoffs set recorded_at = now() where application_id = pg_temp.app('g-el');
update grant_strategy_briefs set recommendation_cap = 'investigate' where id = pg_temp.id('b1');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', null)$$, 'GR036',
  'This brief cannot be approved as Proceed yet. The page lists what is still open.', 'approving proceed with cap investigate raises GR036');
reset role;
update grant_strategy_briefs set recommendation_cap = 'proceed', test_data = true where id = pg_temp.id('b1');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', null)$$, 'GR036', null, 'test data never becomes a Proceed (carry 2)');
reset role;
update grant_strategy_briefs set test_data = false where id = pg_temp.id('b1');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('bn'), 'proceed', null)$$, 'GR036', null,
  'nor a brief whose customer is not ELIGIBLE for the grant as it is now');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'investigate', 'we guarantee this award')$$, 'GR044',
  'Remove the promise or the odds. We never promise an award or state a chance of winning.', 'a note "we guarantee this award" raises GR044');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'maybe', null)$$, '22023', null, 'a recommendation is proceed, investigate or decline');
reset role;
delete from grant_jobs;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select grant_brief_approve(pg_temp.id('bn'), 'investigate', null)$$, 'approving investigate needs no sign-off');
reset role;
select is((select row(status, recommendation, professional_review)::text from grant_strategy_briefs where id = pg_temp.id('bn')), '(approved,investigate,)',
  'N''s brief is approved as Investigate, with no professional review recorded');
select is(pg_temp.rechecks('g-nv'), 1, 'approving queues one recheck job');
-- fix round 1 (I-1; spec §10.3): the grant closes after the brief was submitted, with every sign-off in place: only Decline is recorded
update grant_opportunities set source_status = 'closed' where source_id = 'g-el';
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', null)$$, 'GR006', 'This grant is closed.',
  'once the grant closes after submission, approving proceed raises GR006');
select throws_ok($$select grant_brief_approve(pg_temp.id('b1'), 'investigate', null)$$, 'GR006', 'This grant is closed.', 'and so does investigate');
select lives_ok($$select grant_brief_approve(pg_temp.id('b1'), 'decline', null)$$, 'decline succeeds');
reset role;
select is((select row(status, recommendation)::text from grant_strategy_briefs where id = pg_temp.id('b1')), '(approved,decline)',
  'the brief is approved as Decline');
-- the grant open again and B1 back to ready, for the rest of the file
update grant_opportunities set source_status = 'posted' where source_id = 'g-el';
update grant_strategy_briefs set status = 'ready', recommendation = null, recommendation_note = null, professional_review = null, approved_by = null,
  approved_at = null
where id = pg_temp.id('b1');
delete from grant_jobs;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select grant_brief_approve(pg_temp.id('b1'), 'proceed', 'Worth the work for this customer.')$$,
  'with both client sign-offs and a full waiver, Proceed is approved');
reset role;
select is((select row(status, recommendation, recommendation_note, professional_review, approved_by, approved_at is not null)::text
           from grant_strategy_briefs where id = pg_temp.id('b1')),
  '(approved,proceed,"Worth the work for this customer.",waived,22222222-2222-2222-2222-222222222222,t)',
  'the brief is approved as Proceed, with professional_review = waived');
select is(pg_temp.rechecks('g-el'), 1, 'and one recheck is queued, so the assessment reads the approved brief (I22)');
select is(pg_temp.stage('g-el'), 'strategy_approval', 'approval moves nothing else: the stage stays strategy_approval (spec §10.4)');
select is((select count(*)::int from audit_log where action = 'grant_brief.approve'), 3, 'each approval is audited');

-- ---------------------------------------------------------------- back to strategy work, and nothing past strategy_approval

update grant_strategy_briefs set status = 'stale', stale_reason = 'A fact was edited.' where id = pg_temp.id('b1');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'strategy_in_progress', 'Rebuild the brief')$$,
  'a brief gone stale at strategy_approval: the application moves back to strategy_in_progress');
-- final review I-1 (b): the approval's re-check has run by now (no brief is asked for while one waits, GR058)
reset role;
update grant_jobs set status = 'done' where kind = 'recheck';
set local role authenticated;
select lives_ok($$insert into ids select 'b2', grant_brief_request(pg_temp.app('g-el'))$$, 'and a new brief can be requested');
reset role;
select is((select version from grant_strategy_briefs where id = pg_temp.id('b2')), 2, 'its next version');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_application_stage_move(pg_temp.app('g-el'), 'eligibility_review', null)$$, 'strategy work can go back to eligibility review');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.refused_past(pg_temp.app('g-nv')), 7, 'from strategy_approval, every later stage is refused, even for an admin');
reset role;
select is(pg_temp.stage('g-nv'), 'strategy_approval', 'and the application stays where it was');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.prosrc ~ 'update public\.grant_applications'
             and p.prosrc ~ '''(drafting|internal_review|client_review|ready_to_submit|submitted|awarded|declined)'''
             -- Phase 4's contract §7 gives the writer these two moves; they exist only once Phase 4 is merged
             and p.proname not in ('grant_writing_start', 'grant_writing_stage_move')
             -- Phase 5 owns the later moves (contract C-1): its outside track moves an application it prepares outside the platform
             and p.proname <> 'grant_application_outside_move'), 0,
  'no function that updates an application names a stage past strategy_approval (Phase 5 owns them; Phase 4 owns its two writing moves)');

-- ---------------------------------------------------------------- who reads sign-offs (the five-role read test)

create temp table seen_w1 as select count(*)::int as n from grant_step_signoffs where workspace_id = pg_temp.ws('K1');
grant select on seen_w1 to authenticated;
select ok((select n from seen_w1) = 4, 'W1 holds the four sign-offs');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_step_signoffs), (select n from seen_w1), 'the assigned staff member reads the workspace''s sign-offs');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from grant_step_signoffs), 0, 'unassigned staff of the agency read none');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is((select count(*)::int from grant_step_signoffs where workspace_id = pg_temp.ws('K1')), 0,
  'staff assigned to another workspace of the same client account read none of it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_step_signoffs), 0, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*)::int from grant_step_signoffs), 0, 'a signed-in person in no agency (as a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_step_signoffs$$, '42501', null, 'anonymous cannot read sign-offs');
reset role;

select * from finish();
rollback;

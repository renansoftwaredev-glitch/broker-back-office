begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_stage_moves.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(76);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 47 (spec §4.7, §12.6, §13.3; task-47-brief.md, task-47-carries.md): grants that may cover our services, the client disclosure
-- and its second review, and the one strategy guard (Task 42a, Gate 3C I-3) that refuses strategy work without them.
-- Fixtures (superuser; rolled back): agency A has AA (admin), AS and AT (staff, both on workspace W1 of the funding client FA), AU (staff,
-- assigned to nothing) and A2 (staff, assigned to FA, on its second workspace W2 only), and sells crm and website; agency B has BA (admin);
-- agency S has one member, SO (owner), the funding client FS and its workspace WS, and sells website; NP is signed in and in no agency (the
-- nearest a partner comes). Grants, public and live: g-sv, whose program pays for websites and training (so it may cover A's and S's
-- services), researched and the research approved by A; g-no, whose program pays for equipment only. Applications: W1's E on g-sv and N on
-- g-no, WS's S on g-sv, all NEEDS VERIFICATION at eligibility_review. Documents: D1 of W1, D2 of W2.

-- ---------------------------------------------------------------- fixtures

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('33333333-3333-3333-3333-333333333333'), ('66666666-6666-6666-6666-666666666666'), ('88888888-8888-8888-8888-888888888888'),
  ('44444444-4444-4444-4444-444444444444'), ('99999999-9999-9999-9999-999999999999'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b'), ('agency-s');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'staff'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin'),
               ('agency-s', '99999999-9999-9999-9999-999999999999', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select id, case name when 'agency-a' then 'FA' when 'agency-b' then 'FB' else 'FS' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FA', '33333333-3333-3333-3333-333333333333'),
               ('FA', '88888888-8888-8888-8888-888888888888')) v (n, u) on v.n = c.name;
insert into companies (client_id, name)
  select id, v.k from clients c join (values ('FA', 'K1'), ('FA', 'K2'), ('FS', 'KS')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K1', 'K2', 'KS');
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('K1', '55555555-5555-5555-5555-555555555555'), ('K1', '33333333-3333-3333-3333-333333333333'),
               ('K2', '88888888-8888-8888-8888-888888888888')) v (k, u) on v.k = k.name;
insert into grant_settings (agency_id, service_expense_types)
  select a.id, v.t from agencies a join (values ('agency-a', '{crm,website}'::text[]), ('agency-s', '{website}'::text[])) v (n, t) on v.n = a.name;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, detail_retrieved_at)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', v.t, 'https://grants.gov/search-results-detail/' || v.s, 'posted', 'h-' || v.s, now()
  from (values ('g-sv', 'Main Street website grant'), ('g-no', 'Equipment grant')) v (s, t);
insert into grant_program_details (opportunity_id, eligible_expense_types)
  select o.id, v.t from grant_opportunities o join (values ('g-sv', '{website,training}'::text[]), ('g-no', '{equipment}'::text[])) v (s, t) on v.s = o.source_id;
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'eligibility_review', 'needs_verification'
  from (values ('K1', 'g-sv'), ('K1', 'g-no'), ('KS', 'g-sv')) v (k, g)
  join companies k on k.name = v.k join grant_workspaces w on w.company_id = k.id join grant_opportunities o on o.source_id = v.g;

-- D1 (W1) and D2 (W2): a stored document of each workspace's company
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'grant_evidence', 'grant-evidence-1.pdf', 'application/pdf', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from companies k where k.name in ('K1', 'K2');
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select w.client_id, w.company_id, w.id, d.id, 'other' from grant_workspaces w join vault_documents d on d.company_id = w.company_id;

create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
-- D3 (W1): a client package made here, stored as grant_export_store leaves it (Phase 5 bridge B4, S M-2)
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select k.client_id, k.id, 'grant_evidence', 'grant-package-1.zip', 'application/zip', 10, 'stored', 'staff', k.client_id || '/' || gen_random_uuid()
  from companies k where k.name = 'K1';
select set_config('app.grant_export_storing', 'on', true);
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status)
  select w.client_id, w.company_id, w.id, d.id, 'platform_export', 'no_text' from vault_documents d join grant_workspaces w on w.company_id = d.company_id
  where d.file_name = 'grant-package-1.zip';
select set_config('app.grant_export_storing', '', true);
insert into ids select 'package', id from grant_documents where kind = 'platform_export';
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
create function pg_temp.app(p_company text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a where a.workspace_id = pg_temp.ws(p_company) and a.opportunity_id = pg_temp.grant_id(p_grant) $$;
create function pg_temp.stage(p_company text, p_grant text) returns text language sql security definer as $$
  select stage from public.grant_applications where id = pg_temp.app(p_company, p_grant) $$;
create function pg_temp.doc(p_company text) returns bigint language sql security definer as $$
  select d.id from public.grant_documents d where d.workspace_id = pg_temp.ws(p_company) and d.kind = 'other' $$;
-- a disclosure as the application page sends it
create function pg_temp.told(p_company text, p_grant text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('workspace_id', pg_temp.ws(p_company), 'opportunity_id', pg_temp.grant_id(p_grant), 'client_person_name', 'Ines Rivera',
    'told_how', 'phone', 'told_at', (now() - interval '1 hour')::text) || p_more $$;
-- the people told under keys that start so
create function pg_temp.notes(p_key text) returns text language sql security definer as $$
  select coalesce(string_agg(u.name, ', ' order by u.name), '')
  from public.notifications n
  join (values ('22222222-2222-2222-2222-222222222222', 'AA'), ('55555555-5555-5555-5555-555555555555', 'AS'),
               ('33333333-3333-3333-3333-333333333333', 'AT'), ('88888888-8888-8888-8888-888888888888', 'A2')) u (id, name) on u.id::uuid = n.user_id
  where n.engine_key like p_key || '%' $$;
-- E's place in strategy work, set as the brief functions leave it (superuser): its stage and its brief B1's status
create function pg_temp.place(p_stage text, p_brief text) returns void language sql security definer as $$
  update public.grant_applications set stage = p_stage where id = pg_temp.app('K1', 'g-sv');
  update public.grant_strategy_briefs set status = p_brief, stale_reason = case when p_brief = 'stale' then 'A fact was edited.' end where id = pg_temp.id('b1');
$$;
-- the four ways into strategy work on E (Task 42a: each goes through private.grant_strategy_guard), each tried from where it starts: the
-- codes they raised, in order (ok for none)
create function pg_temp.ways_in() returns text language plpgsql as $$
declare
  v text[] := '{}';
  w text;
begin
  foreach w in array array['move', 'request', 'submit', 'request_back', 'move_back'] loop
    perform pg_temp.place(case w when 'move' then 'eligibility_review' when 'request' then 'strategy_in_progress' when 'submit' then 'strategy_in_progress'
                                 else 'strategy_approval' end, case when w in ('request_back', 'move_back') then 'stale' else 'ready' end);
    begin
      case w
        when 'move', 'move_back' then perform public.grant_application_stage_move(pg_temp.app('K1', 'g-sv'), 'strategy_in_progress', null);
        when 'request', 'request_back' then perform public.grant_brief_request(pg_temp.app('K1', 'g-sv'));
        else perform public.grant_brief_submit(pg_temp.id('b1'));
      end case;
      v := v || (w || ':ok');
      raise exception 'undo' using errcode = 'P0099'; -- nothing a way in wrote stays: the next starts from its own place
    exception when sqlstate 'P0099' then null;
              when others then v := v || (w || ':' || sqlstate);
    end;
  end loop;
  return array_to_string(v, ' ');
end $$;
grant execute on function pg_temp.ways_in() to authenticated;

-- g-sv's NOFO, its research (version 1) and agency A's approval of it, so a brief request passes every other guard once the disclosure does
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin,
                                   retrieved_from)
  values ('program', pg_temp.grant_id('g-sv'), 'nofo', 'Sv NOFO', 'https://grants.gov/g-sv/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified',
          'live', 'https://grants.gov');
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(title, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live' from grant_knowledge_items where title = 'Sv NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Allowable costs', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id and i.title = 'Sv NOFO'
  cross join (values ('Small businesses may use the award for a new website and for staff training. Recipients follow 2 CFR 200.')) t (body);
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'Sv NOFO';
insert into ids select 'sec', s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'Sv NOFO';
set local role service_role;
select pg_temp.as_service();
select grant_profile_save((select jsonb_build_object('opportunity_id', pg_temp.grant_id('g-sv'), 'data_origin', 'live',
  'items', jsonb_build_array(jsonb_build_object('position', 0, 'origin', 'extract', 'part', 'mission', 'claim_type', 'official_requirement',
    'text', 'Small businesses may spend the award on a website and training.', 'section_id', s.id,
    'quote', 'Small businesses may use the award for a new website and for staff training.', 'char_start', 0, 'char_end', 77, 'page', 1,
    'occurrences', 1, 'support', 'code')),
  'source_version_ids', jsonb_build_array(s.version_id), 'source_text_hashes', jsonb_build_array(repeat('1', 64)), 'sections_read', 1,
  'sections_total', 1, 'client_id', (select id from public.clients where name = 'FA'))
  from public.grant_knowledge_sections s where s.id = pg_temp.id('sec')));
reset role;
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
  select a.id, f.id, f.inputs_hash, true, now(), now() from agencies a, grant_funder_profiles f where a.name = 'agency-a';
-- E's ready brief B1, as the worker saves one (superuser)
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_proposed,
                                   recommendation_cap, requested_by)
  select client_id, workspace_id, id, opportunity_id, 1, 'ready', repeat('b', 64), now(), 'investigate', 'investigate', '55555555-5555-5555-5555-555555555555'
  from grant_applications where id = pg_temp.app('K1', 'g-sv');
insert into ids select 'b1', id from grant_strategy_briefs where application_id = pg_temp.app('K1', 'g-sv');
delete from grant_jobs;

-- ---------------------------------------------------------------- may it cover our services (spec §12.6)

select is(private.grant_may_cover_services(pg_temp.grant_id('g-sv'), (select id from agencies where name = 'agency-a')), true,
  'a program paying for websites may cover the services of an agency that sells websites');
select is(private.grant_may_cover_services(pg_temp.grant_id('g-no'), (select id from agencies where name = 'agency-a')), false,
  'one paying for equipment only does not');
select is(private.grant_may_cover_services(pg_temp.grant_id('g-sv'), (select id from agencies where name = 'agency-b')), false,
  'nor any program, for an agency that has not said what it sells (the list starts empty)');
select is((select count(*)::int from information_schema.columns where table_name like 'grant_%' and column_name ~ 'pct_of_award|award_share|contingen'), 0,
  'no column anywhere in Phase 3 holds a percentage of an award (spec §12.6)');

-- ---------------------------------------------------------------- no disclosure: GR037 on every way into strategy work

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.ways_in(), 'move:GR037 request:GR037 submit:GR037 request_back:GR037 move_back:GR037',
  'with no disclosure, the move into strategy work, the brief request on both of its paths, the submit and the move back all raise GR037');
select throws_ok($$select grant_application_stage_move(pg_temp.app('K1', 'g-sv'), 'strategy_in_progress', null)$$, 'GR037',
  'Tell the client that this grant may pay for our services, and record it, before this step.', 'GR037 says its words (global constraints)');
select lives_ok($$select grant_application_stage_move(pg_temp.app('K1', 'g-no'), 'strategy_in_progress', null)$$,
  'a grant whose program does not overlap what we sell needs no disclosure');
reset role;
select is(pg_temp.stage('K1', 'g-no'), 'strategy_in_progress', 'and its application is in strategy work');

-- ---------------------------------------------------------------- recording it (spec §4.7, §12.6)

set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv'))$$, '42501', null, 'unassigned staff of the agency cannot record one');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv'))$$, '42501', null, 'nor staff of another workspace of the same client');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv'))$$, '42501', null, 'nor a member of another agency');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-no'))$$, '22023', null,
  'a grant that does not overlap what we sell takes no disclosure');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', jsonb_build_object('evidence_document_id', pg_temp.doc('K2'))))$$, '22023',
  null, 'an evidence document of another workspace is refused');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', jsonb_build_object('evidence_document_id', pg_temp.id('package'))))$$, '22023',
  'A client package made here is not evidence that the client was told.', 'nor a client package made here (Phase 5 bridge B4, S M-2)');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', '{"told_how": "letter"}'))$$, '22023', null,
  'how the client was told is in person, by phone, by email or a signed document');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', '{"client_person_name": " "}'))$$, '22023', null,
  'it names the client''s person who was told');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', jsonb_build_object('told_at', (now() + interval '1 day')::text)))$$, '22023',
  null, 'and when, never in the future');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', '{"told_at": "soon"}'))$$, '22023', null, 'a time that does not parse is refused');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', '{"disclosure_version": 2}'))$$, '22023', null,
  'the version is the current one, set by the database, never by the caller');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv', '{"client_person_name": "SSN 123-45-6789"}'))$$, 'CR020', null,
  'an ID number in a name is refused (CR020)');
select lives_ok($$insert into ids select 'd1', grant_disclosure_record(pg_temp.told('K1', 'g-sv', jsonb_build_object('evidence_document_id', pg_temp.doc('K1'))))$$,
  'staff on the workspace record that the client was told, with this customer''s document as the evidence');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-sv'))$$, '23505', null, 'the same version is recorded once per customer and grant');
reset role;
select is((select row(d.client_id = c.id, d.disclosure_version, d.client_person_name, d.told_how, d.recorded_by, d.second_reviewer, d.second_reviewed_at,
                      d.evidence_document_id = pg_temp.doc('K1'), d.owner_agency_id)::text
           from grant_service_disclosures d, clients c where d.id = pg_temp.id('d1') and c.name = 'FA'),
  '(t,1,"Ines Rivera",phone,55555555-5555-5555-5555-555555555555,,,t,)',
  'the row holds the workspace''s client, version 1, who was told, how, who recorded it and the evidence, not yet reviewed');
select is(pg_temp.notes('grant_disclosure_review:' || pg_temp.id('d1')), 'AA, AT',
  'the workspace''s other staff and the owners and admins are told a second person must review it; the recorder is not');
select is((select count(*)::int from audit_log where action = 'grant_disclosure.record' and object_id = pg_temp.id('d1')::text), 1, 'the record is audited');

-- ---------------------------------------------------------------- recorded, not reviewed: GR038

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.ways_in(), 'move:GR038 request:GR038 submit:GR038 request_back:GR038 move_back:GR038',
  'recorded and not reviewed, every way into strategy work raises GR038');
select throws_ok($$select grant_application_stage_move(pg_temp.app('K1', 'g-sv'), 'strategy_in_progress', null)$$, 'GR038',
  'A second person must review this before it goes to the client.', 'GR038 says its words');

-- ---------------------------------------------------------------- the second review

select throws_ok($$select grant_disclosure_review(pg_temp.id('d1'), null)$$, 'GR038', 'A second person must review this before it goes to the client.',
  'the recorder reviewing their own record raises GR038 in an agency of several members');
select throws_ok($$select grant_disclosure_review(pg_temp.id('d1'), 'I checked it myself very carefully.')$$, 'GR038', null, 'with a note too');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_disclosure_review(pg_temp.id('d1'), null)$$, '42501', null, 'unassigned staff cannot review it');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select throws_ok($$select grant_disclosure_review(pg_temp.id('d1'), 'Too short')$$, '22023', null, 'a note says how it was checked, in 10 to 1,000 characters');
select throws_ok($$select grant_disclosure_review(pg_temp.id('d1'), 'This grant will win for sure, we guarantee it.')$$, 'GR044', null,
  'a promise in the note is refused (GR044)');
reset role;
delete from notifications;
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select lives_ok($$select grant_disclosure_review(pg_temp.id('d1'), null)$$, 'a second staff member of the workspace reviews it');
select throws_ok($$select grant_disclosure_review(pg_temp.id('d1'), null)$$, '22023', null, 'a reviewed disclosure is not reviewed again');
reset role;
select is((select row(second_reviewer, second_reviewed_at is not null, review_note)::text from grant_service_disclosures where id = pg_temp.id('d1')),
  '(33333333-3333-3333-3333-333333333333,t,)', 'the row records the second reviewer and when');
select is(pg_temp.notes('grant_disclosure_reviewed:' || pg_temp.id('d1')), 'AS', 'the person who recorded it is told it was reviewed');
select is((select count(*)::int from audit_log where action = 'grant_disclosure.review' and object_id = pg_temp.id('d1')::text), 1, 'the review is audited');

-- ---------------------------------------------------------------- reviewed: every way in passes

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.ways_in(), 'move:ok request:ok submit:ok request_back:ok move_back:ok',
  'reviewed, the move into strategy work, the brief request on both paths, the submit and the move back all pass the guard');
reset role;
-- the guard reads the current version (DISCLOSURE_VERSION, 1): a row of another version does not count
update grant_service_disclosures set disclosure_version = 2 where id = pg_temp.id('d1');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_application_stage_move(pg_temp.app('K1', 'g-sv'), 'strategy_in_progress', null)$$, 'GR037', null,
  'a disclosure of another version than the current one does not count');
reset role;
update grant_service_disclosures set disclosure_version = 1 where id = pg_temp.id('d1');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_application_stage_move(pg_temp.app('K1', 'g-sv'), 'strategy_in_progress', 'The client was told')$$,
  'and with the current version reviewed, the stage moves');
reset role;
select is(pg_temp.stage('K1', 'g-sv'), 'strategy_in_progress', 'E is in strategy work');
-- a grant that later stops overlapping what we sell needs none: the owner drops websites from the list
update grant_settings set service_expense_types = '{crm}' where agency_id = (select id from agencies where name = 'agency-a');
delete from grant_service_disclosures where id = pg_temp.id('d1');
update grant_applications set stage = 'eligibility_review' where id = pg_temp.app('K1', 'g-sv');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_application_stage_move(pg_temp.app('K1', 'g-sv'), 'strategy_in_progress', null)$$,
  'once the agency no longer sells what the program pays for, no disclosure is needed (computed, never stored)');
reset role;
update grant_settings set service_expense_types = '{crm,website}' where agency_id = (select id from agencies where name = 'agency-a');

-- ---------------------------------------------------------------- an agency of one member (spec §12.6, §22 Q9)

set local role authenticated;
select pg_temp.as_user('99999999-9999-9999-9999-999999999999');
select throws_ok($$select grant_application_stage_move(pg_temp.app('KS', 'g-sv'), 'strategy_in_progress', null)$$, 'GR037', null,
  'the one-member agency''s owner is refused too before recording it (GR037)');
select lives_ok($$insert into ids select 'ds', grant_disclosure_record(pg_temp.told('KS', 'g-sv', '{"told_how": "in_person"}'))$$,
  'the owner records it');
select throws_ok($$select grant_disclosure_review(pg_temp.id('ds'), null)$$, '22023', null,
  'reviewing their own record with no note is refused: the only member says how they checked it');
select throws_ok($$select grant_disclosure_review(pg_temp.id('ds'), '   ')$$, '22023', null, 'a blank note is no note');
select lives_ok($$select grant_disclosure_review(pg_temp.id('ds'), 'I am the agency''s only member; I read it again against the program''s page.')$$,
  'with a note, the only member reviews their own record');
select lives_ok($$select grant_application_stage_move(pg_temp.app('KS', 'g-sv'), 'strategy_in_progress', null)$$, 'and strategy work starts');
reset role;
select is((select row(second_reviewer = recorded_by, review_note)::text from grant_service_disclosures where id = pg_temp.id('ds')),
  '(t,"I am the agency''s only member; I read it again against the program''s page.")',
  'the row says the same person reviewed it, with the note');
-- a second member joins agency S: a self-review is a second review no more
insert into agency_members (agency_id, user_id, role) select id, '77777777-7777-7777-7777-777777777777', 'staff' from agencies where name = 'agency-s';
update grant_service_disclosures set second_reviewer = null, second_reviewed_at = null, review_note = null where id = pg_temp.id('ds');
set local role authenticated;
select pg_temp.as_user('99999999-9999-9999-9999-999999999999');
select throws_ok($$select grant_disclosure_review(pg_temp.id('ds'), 'I am the agency''s only member; I read it again against the program''s page.')$$,
  'GR038', null, 'once the agency has two members, the same self-review raises GR038');
reset role;
delete from agency_members where user_id = '77777777-7777-7777-7777-777777777777';

-- ---------------------------------------------------------------- the table holds the rules too

select throws_ok($$insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at,
                                                          recorded_by, second_reviewer, second_reviewed_at)
                   select w.client_id, w.id, pg_temp.grant_id('g-no'), 1, 'Ines Rivera', 'phone', now(), '55555555-5555-5555-5555-555555555555',
                          '55555555-5555-5555-5555-555555555555', now() from grant_workspaces w where w.id = pg_temp.ws('K1')$$, '23514', null,
  'a review by the recorder with no note is refused by the table');
select throws_ok($$insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at,
                                                          evidence_document_id)
                   select w.client_id, w.id, pg_temp.grant_id('g-no'), 1, 'Ines Rivera', 'phone', now(), pg_temp.doc('K2')
                   from grant_workspaces w where w.id = pg_temp.ws('K1')$$, '23503', null,
  'and an evidence document of another workspace by its workspace-bound key');

-- ---------------------------------------------------------------- the services risk claim passes the label rules (carry 7)

-- servicesRiskClaim's shape (src/lib/grants/discovery/services.ts): code's missing-evidence claim, its need in words, caused by the research's
-- first section, held to the brief's grant as agency A sees it
select is(private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.id('b1'), 'claim_type', 'missing_evidence', 'origin', 'code',
    'text', 'This grant may pay for services we sell. Federal buying rules may apply: 2 CFR 200.318(c)(1) and 200.319(b).',
    'needed_other', 'The client''s choice of vendor, made knowing these buying rules'),
  jsonb_build_array(jsonb_build_object('kind', 'section', 'section_id', pg_temp.id('sec'))), (select id from agencies where name = 'agency-a')), null,
  'grant_claim_valid accepts the services risk: code''s missing evidence, its need in words, caused by the research''s section');

-- ---------------------------------------------------------------- who reads disclosures (the five-role read test)

insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at, recorded_by)
  select w.client_id, w.id, pg_temp.grant_id('g-sv'), 1, 'Ines Rivera', 'email', now(), '55555555-5555-5555-5555-555555555555'
  from grant_workspaces w where w.id = pg_temp.ws('K1');
create temp table seen_w1 as select count(*)::int as n from grant_service_disclosures where workspace_id = pg_temp.ws('K1');
grant select on seen_w1 to authenticated;
select ok((select n from seen_w1) = 1, 'W1 holds one disclosure');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from grant_service_disclosures), (select n from seen_w1), 'staff on the workspace read its disclosures');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*)::int from grant_service_disclosures), (select n from seen_w1), 'and so do the agency''s owners and admins');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from grant_service_disclosures), 0, 'unassigned staff of the agency read none');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is((select count(*)::int from grant_service_disclosures where workspace_id = pg_temp.ws('K1')), 0,
  'staff assigned to another workspace of the same client account read none of it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_service_disclosures), 0, 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*)::int from grant_service_disclosures), 0, 'a signed-in person in no agency (as a partner) reads none');
select throws_ok($$insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at)
                   values (1, 1, 1, 1, 'x', 'phone', now())$$, '42501', null, 'no member writes the table directly');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_service_disclosures$$, '42501', null, 'anonymous cannot read disclosures');
reset role;
-- a private grant of another agency stays private: g-pb, agency B's own program for websites, with a disclosure on W1 (superuser)
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                 review_state)
  select 'staff', 'g-pb', id, 'live', 'https://www.example.gov', 'Agency B''s own program', 'https://www.example.gov/g-pb', 'open', 'h-g-pb', 'pending'
  from agencies where name = 'agency-b';
insert into grant_program_details (opportunity_id, eligible_expense_types) values (pg_temp.grant_id('g-pb'), '{website}');
insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, owner_agency_id, disclosure_version, client_person_name, told_how, told_at)
  select w.client_id, w.id, pg_temp.grant_id('g-pb'), (select id from agencies where name = 'agency-b'), 1, 'Ines Rivera', 'email', now()
  from grant_workspaces w where w.id = pg_temp.ws('K1');
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from grant_service_disclosures where opportunity_id = pg_temp.grant_id('g-pb')), 0,
  'a disclosure on a grant the reader cannot see is not read, though its workspace is theirs');
select throws_ok($$select grant_disclosure_record(pg_temp.told('K1', 'g-pb'))$$, '42501', null, 'and none is recorded on such a grant');
reset role;

-- ---------------------------------------------------------------- built briefs go stale when the services inputs change (fix round 1, I-1)

-- B1 (E, agency A, on g-sv) ready again; B2 ready on N (agency A, g-no: equipment only); BS ready on S (agency S, g-sv). A sells crm and website, S
-- website. No session acts (the people told are all of each workspace's staff).
select set_config('request.jwt.claims', '', true);
update grant_strategy_briefs set status = 'ready', stale_reason = null where id = pg_temp.id('b1');
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_proposed,
                                   recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('c', 64), now(), 'investigate', 'investigate'
  from grant_applications a where a.id in (pg_temp.app('K1', 'g-no'), pg_temp.app('KS', 'g-sv'));
insert into ids select case when application_id = pg_temp.app('K1', 'g-no') then 'b2' else 'bs' end, id from grant_strategy_briefs
  where application_id in (pg_temp.app('K1', 'g-no'), pg_temp.app('KS', 'g-sv'));
delete from notifications;
create function pg_temp.briefs() returns text language sql security definer as $$
  select string_agg(i.name || ':' || b.status, ' ' order by i.name) from ids i join public.grant_strategy_briefs b on b.id = i.id where i.name in ('b1', 'b2', 'bs') $$;
create function pg_temp.ready() returns void language sql security definer as $$
  update public.grant_strategy_briefs set status = 'ready', stale_reason = null where id in (pg_temp.id('b1'), pg_temp.id('b2'), pg_temp.id('bs')) $$;
select is(pg_temp.briefs(), 'b1:ready b2:ready bs:ready', 'three ready briefs');
-- a write that changes no value
update grant_settings set service_expense_types = service_expense_types, updated_at = now() where agency_id = (select id from agencies where name = 'agency-a');
update grant_program_details set eligible_expense_types = eligible_expense_types, quotes_required = quotes_required,
  approved_provider_required = approved_provider_required, updated_at = now() where opportunity_id in (pg_temp.grant_id('g-sv'), pg_temp.grant_id('g-no'));
select is(pg_temp.briefs(), 'b1:ready b2:ready bs:ready', 'an update that changes no value marks nothing stale');
-- the program's buying rules
update grant_program_details set quotes_required = 3 where opportunity_id in (pg_temp.grant_id('g-sv'), pg_temp.grant_id('g-no'));
select is(pg_temp.briefs(), 'b1:stale b2:ready bs:stale',
  'a change of a program''s buying rules marks its briefs stale where it may cover the agency''s services (A''s and S''s on g-sv), not on g-no, which no one sells');
select is((select stale_reason from grant_strategy_briefs where id = pg_temp.id('b1')), 'The program''s expense types or buying rules changed since it was built.',
  'with its reason');
select is(pg_temp.notes('grant_brief_stale:program_buying:' || pg_temp.grant_id('g-sv')), 'AS, AT', 'and the workspace''s staff are told');
-- what the agency sells
select pg_temp.ready();
update grant_settings set service_expense_types = '{crm}' where agency_id = (select id from agencies where name = 'agency-a');
select is(pg_temp.briefs(), 'b1:stale b2:ready bs:ready',
  'dropping a type marks stale the agency''s briefs on grants that pay for it; another agency''s and an unrelated grant''s stay ready');
select is((select stale_reason from grant_strategy_briefs where id = pg_temp.id('b1')), 'What we sell changed since it was built.', 'with its reason');
select pg_temp.ready();
update grant_settings set service_expense_types = '{crm,equipment}' where agency_id = (select id from agencies where name = 'agency-a');
select is(pg_temp.briefs(), 'b1:ready b2:stale bs:ready', 'adding a type a program pays for marks its briefs stale too');
-- the first save of an agency's list inserts its row
select pg_temp.ready();
delete from grant_settings where agency_id = (select id from agencies where name = 'agency-s');
insert into grant_settings (agency_id, service_expense_types) select id, '{website}' from agencies where name = 'agency-s';
select is(pg_temp.briefs(), 'b1:ready b2:ready bs:stale', 'and so does the first list an agency saves');

-- ---------------------------------------------------------------- the writers' grants (ruling P7)

select is((select string_agg(p.proname || ':' || has_function_privilege('authenticated', p.oid, 'execute') || ',' || has_function_privilege('anon', p.oid, 'execute')
                             || ',' || has_function_privilege('service_role', p.oid, 'execute'), ' ' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('grant_disclosure_record', 'grant_disclosure_review')),
  'grant_disclosure_record:true,false,false grant_disclosure_review:true,false,false', 'the writers are the members'' only (P7)');
select is((select string_agg(p.proname || ':' || has_function_privilege('authenticated', p.oid, 'execute') || ',' || has_function_privilege('service_role', p.oid, 'execute'), ' ' order by p.proname)
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_may_cover_services', 'grant_program_details_services_stale', 'grant_settings_services_stale',
                                                          'grant_strategy_guard')),
  'grant_may_cover_services:false,false grant_program_details_services_stale:false,false grant_settings_services_stale:false,false grant_strategy_guard:false,false',
  'and the private helpers and trigger functions no API role calls');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.proname in ('grant_application_stage_move', 'grant_brief_submit', 'grant_brief_request')
             and p.prosrc ~ 'grant_service_disclosures'), 0,
  'none of the three ways in writes the check inline: it lives in the guard alone (Task 42a, Gate 3C I-3)');

select * from finish();
rollback;

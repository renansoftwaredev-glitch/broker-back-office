begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(126);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 23 (spec §5.5, §16.1, §16.5; contract §12 C-1; rulings T10-c, T12-d, T14-b, T14-c, T22-a; Task 4 M1 to M4):
-- sign-offs, professional points and every guard of grant_writing_stage_move. Fixtures (superuser; rolled back): agency 1 with O owner, S
-- staff assigned to client F (funding) and its workspace X, S2 staff assigned to F and its workspace Y, U staff not assigned; agency 2
-- with O2 owner of client G; P signed in, member of no agency (the nearest a partner comes). Funder us:t-p4a (a federal agency, grants_gov
-- code T-P4A) with an approved "allowed" AI rule citing a stored notice. In X: Al (a live grant with cost sharing; research I0, superseded,
-- and I1, current, written as the database owner past the GR120 take), Af (a fixture grant and input) and Ab (a live grant, no input).
-- Al's plan: Narrative (required, at most 50 words, its text a model version) and Summary (required, at most 2 pages), with one rule the
-- plan does not apply (a hand check); its research names a format rule (another hand check).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'X'), ('F', 'Y'), ('G', 'Z')) v (c, n) on v.c = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('X', '44444444-4444-4444-4444-444444444444'), ('Y', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = k.name;
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t-p4a', 'Test Funder', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'T-P4A', id from grant_funders where funder_key = 'us:t-p4a';
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash, funder_code)
  values ('grants_gov', 'p4-app-live', 'live', 'A live grant', 'https://grants.gov/search-results-detail/p4a', 'posted', 'h1', 'T-P4A'),
         ('grants_gov', 'p4-app-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4a', 'posted', 'h2', 'T-P4A'),
         ('grants_gov', 'p4-app-bare', 'live', 'A bare grant', 'https://grants.gov/search-results-detail/p4b', 'posted', 'h3', 'T-P4A');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'strategy_approval' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name = 'X' and o.source_id like 'p4-app-%';
-- the research as the database owner: I0 and I1 for Al (live: no take before Task 26), one fixture input for Af
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule,
                                 superseded_at)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', v.origin, o.data_origin, '{}', v.packet::jsonb, repeat('a', 64), 'full_drafting', 'allowed', v.gone
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
  join (values ('p4-app-live', 'phase3', now() - interval '1 day',
                '{"opportunity": {"funderName": "Test Funder", "costSharing": true}, "packet": {"requirements": {"budgetRules": [{"id": -31, "value": {"kind": "cost_share", "amount_cents": null, "pct": 25}}], "submission": [{"id": -21, "value": {"kind": "format", "number": 12, "unit": "pt", "name": null, "doc_kind": null}}]}, "aiUse": {"rule": "allowed", "disclosureText": null}, "strategy": {"professionalReview": "recorded"}}}'),
               ('p4-app-live', 'phase3', null,
                '{"opportunity": {"funderName": "Test Funder", "costSharing": true}, "packet": {"requirements": {"budgetRules": [{"id": -31, "value": {"kind": "cost_share", "amount_cents": null, "pct": 25}}], "submission": [{"id": -21, "value": {"kind": "format", "number": 12, "unit": "pt", "name": null, "doc_kind": null}}]}, "aiUse": {"rule": "allowed", "disclosureText": null}, "strategy": {"professionalReview": "recorded"}}}'),
               ('p4-app-fixture', 'fixture', null,
                '{"opportunity": {"funderName": "Test Funder", "costSharing": null}, "packet": {"requirements": {"budgetRules": [], "submission": []}, "aiUse": {"rule": "allowed", "disclosureText": null}, "strategy": {"professionalReview": "waived"}}}'))
    v (source_id, origin, gone, packet) on v.source_id = o.source_id;
select set_config('app.grants_seed', 'off', true);
-- the funder's notice an AI rule cites: live, public domain, with stored text
insert into grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'funder', id, 'notice', 'P4A AI notice', 'https://example.org/p4a/ai-notice', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests'
  from grant_funders where funder_key = 'us:t-p4a';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('e', 64), 'read', true, '{0}', 'tests', 'live' from grant_knowledge_items where title = 'P4A AI notice';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 90, repeat('f', 64), 'Applicants may use AI tools to prepare any part of this application and stay responsible for it.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'P4A AI notice';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'P4A AI notice';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- what a call is refused with: its SQLSTATE and its hint, or none; and its detail
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ' ' || coalesce(nullif(v_hint, ''), 'no hint');
end $$;
create function pg_temp.detail(p_sql text) returns text language plpgsql as $$
declare
  v_detail text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
end $$;
grant execute on function pg_temp.as_user(text), pg_temp.refusal(text), pg_temp.detail(text) to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql as $$ select max(id) from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create temp table fx as
select max(a.id) filter (where o.source_id = 'p4-app-live') as al,
       max(a.id) filter (where o.source_id = 'p4-app-fixture') as af,
       max(a.id) filter (where o.source_id = 'p4-app-bare') as ab,
       (select i.id from grant_writer_inputs i join grant_opportunities o2 on o2.source_id = 'p4-app-live' join grant_applications a2 on a2.opportunity_id = o2.id
        where i.application_id = a2.id and i.superseded_at is not null) as i0,
       (select i.id from grant_writer_inputs i join grant_opportunities o2 on o2.source_id = 'p4-app-live' join grant_applications a2 on a2.opportunity_id = o2.id
        where i.application_id = a2.id and i.superseded_at is null) as i1,
       (select id from grant_funders where funder_key = 'us:t-p4a') as fu,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'P4A AI notice') as ks
from grant_applications a join grant_opportunities o on o.id = a.opportunity_id;
grant select on fx to authenticated, service_role;
-- the rule the gate reads: one approved funder-level rule, as the database owner writes it
create function pg_temp.rule(p_rule text) returns bigint language sql as $$
  insert into public.grant_ai_use_rules (funder_id, rule, item_id, section_id, quote, source_url, approved_at)
  select fx.fu, p_rule, s.item_id, s.id, 'Applicants may use AI tools to prepare any part of this application', 'https://example.org/p4a/ai-notice', now()
  from fx join public.grant_knowledge_sections s on s.id = fx.ks
  returning id
$$;
insert into ids select 'rule', pg_temp.rule('allowed');
create function pg_temp.supersede(p_rule text) returns void language sql as $$
  insert into ids select 'next', pg_temp.rule(p_rule);
  update public.grant_ai_use_rules set superseded_by = pg_temp.id('next'), superseded_at = now(), superseded_note = 'Changed in a test' where id = pg_temp.id('rule');
  insert into ids select 'rule', pg_temp.id('next');
$$;
-- a move as the signed-in member, refused or not; p_export: the client package the release names (fix round 1, ruling T23-a)
create function pg_temp.move(p_app bigint, p_to text, p_note text, p_export bigint default null) returns text language sql as $$
  select pg_temp.refusal(format('select grant_writing_stage_move(%s, %L, %L, %s)', p_app, p_to, p_note, coalesce(p_export::text, 'null')))
$$;
create function pg_temp.move_detail(p_app bigint, p_to text, p_note text, p_export bigint default null) returns text language sql as $$
  select pg_temp.detail(format('select grant_writing_stage_move(%s, %L, %L, %s)', p_app, p_to, p_note, coalesce(p_export::text, 'null')))
$$;
-- a sign-off as the signed-in member
create function pg_temp.signoff(p_proposal bigint, p_kind text, p_covers text[], p_note text default 'Checked each listed point against the text.') returns text
language sql as $$
  select pg_temp.refusal(format('insert into ids select %L, grant_writer_signoff_add(%s, %L::jsonb)', p_kind, p_proposal,
    jsonb_build_object('kind', p_kind, 'personName', 'Pat Reviewer', 'personRole', 'Grant professional', 'covers', to_jsonb(p_covers), 'note', p_note)))
$$;
grant execute on function pg_temp.move(bigint, text, text, bigint), pg_temp.move_detail(bigint, text, text, bigint), pg_temp.signoff(bigint, text, text[], text)
  to authenticated, service_role;
-- delta review M3: p_sql run and rolled back: 'none' when it passes, else its SQLSTATE and hint (nothing it writes is kept)
create function pg_temp.dry(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  raise exception 'dry run' using errcode = 'P0001', hint = 'dry_run';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return case when v_hint = 'dry_run' then 'none' else sqlstate || ' ' || coalesce(nullif(v_hint, ''), 'no hint') end;
end $$;
grant execute on function pg_temp.dry(text) to authenticated, service_role;

-- Task 26c: the approvals ask whether the research is current (private.grant_writer_input_current). Its cases are grants_p4_live.test.sql's,
-- on live Phase 3 rows; Al's research here is hand-built, with no such rows. So a stand-in (rolled back with the file) answers as the
-- function did for every input before Task 26c, current while nothing supersedes it, unless test.research_stale is on; every guard below
-- then runs as before, in its order.
create or replace function private.grant_writer_input_current(p_input_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce((select i.superseded_at is null and current_setting('test.research_stale', true) is distinct from 'on'
                   from public.grant_writer_inputs i where i.id = p_input_id), false)
$$;

-- ---------------------------------------------------------------- the table and its functions

select has_table('public', 'grant_writer_signoffs', 'grant_writer_signoffs exists');
select is((select relrowsecurity from pg_class where oid = 'public.grant_writer_signoffs'::regclass), true, 'row-level security is on');
select is(array(select grantee || ':' || privilege_type from information_schema.role_table_grants
                where table_schema = 'public' and table_name = 'grant_writer_signoffs' and grantee in ('anon', 'authenticated', 'service_role') order by 1),
  array['authenticated:SELECT', 'service_role:SELECT'], 'members and the service role may only select');
select is(array[has_function_privilege('authenticated', 'public.grant_writer_signoff_add(bigint, jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_writer_signoff_add(bigint, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_writer_signoff_add(bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_writing_stage_move(bigint, text, text, bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_writing_stage_move(bigint, text, text, bigint)', 'execute')],
  array[true, false, false, true, false], 'members record sign-offs and move stages; anonymous and the service role do neither');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_writer_points', 'grant_writer_hand_checks', 'grant_writer_binding', 'grant_writer_signoffs_counting',
                                                          'grant_writer_ready_check', 'grant_writer_release_check', 'grant_writer_package_current', 'grant_writer_signoff_live')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  array['grant_writer_binding', 'grant_writer_hand_checks', 'grant_writer_package_current', 'grant_writer_points', 'grant_writer_ready_check',
        'grant_writer_release_check', 'grant_writer_signoff_live', 'grant_writer_signoffs_counting']::text[],
  'the SQL helpers exist and no API role calls them');

-- ---------------------------------------------------------------- start (Task 4 M3: a live input's data origin is copied)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'pl', grant_writing_start(al) from fx;
insert into ids select 'pf', grant_writing_start(af) from fx;
reset role;
select is(array(select p.data_origin || ':' || (p.input_id = case p.data_origin when 'live' then (select i1 from fx) else p.input_id end)::text
                from grant_proposals p order by p.data_origin),
  array['fixture:true', 'live:true'], 'the start copies a live input''s data origin and names the current input (Task 4 M3)');

-- the plan (as the database owner): Narrative and Summary for Al, Narrative for Af; Al's plan leaves one rule to check by hand
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys, limit_kind, limit_value, limit_ref_key)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, array['item:-1'], v.lk, v.lv, v.lr from grant_proposals p
  join (values (1, 'narrative', 'Narrative', 'words', 50, 'item:-1'), (2, 'summary', 'Summary', 'pages', 2, 'item:-2')) v (pos, k, t, lk, lv, lr)
    on p.data_origin = 'live' or v.pos = 1;
update grant_proposals set plan_hand_checks = '[{"refKey": "item:-22", "reason": "unknown_unit"}]' where data_origin = 'live';
insert into ids select 's1', s.id from grant_proposal_sections s where s.proposal_id = pg_temp.id('pl') and s.position = 1;
insert into ids select 's2', s.id from grant_proposal_sections s where s.proposal_id = pg_temp.id('pl') and s.position = 2;
insert into ids select 'sf', s.id from grant_proposal_sections s where s.proposal_id = pg_temp.id('pf');
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome)
  select p.client_id, p.workspace_id, p.application_id, p.id, pg_temp.id('s1'), 'section_write', 'write-1', 'ok' from grant_proposals p where p.id = pg_temp.id('pl');
-- a new current version of a section, as the database owner: staff's by hand, or the model's (AI-derived)
create function pg_temp.put(p_section bigint, p_body jsonb, p_flags jsonb default '[]', p_over boolean default false, p_input bigint default null,
                            p_model boolean default false) returns bigint language plpgsql as $$
declare
  s public.grant_proposal_sections;
  v bigint;
begin
  select x.* into s from public.grant_proposal_sections x where x.id = p_section;
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, run_id, body, body_hash,
                                             word_count, char_count, flags, over_limit, ai_derived)
  values (s.client_id, s.workspace_id, s.id, (select coalesce(max(x.version_no), 0) + 1 from public.grant_section_versions x where x.section_id = s.id),
          s.current_version_id, coalesce(p_input, (select p.input_id from public.grant_proposals p where p.id = s.proposal_id)),
          case when p_model then 'draft' else 'manual_edit' end, case when p_model then 'model' else 'staff' end,
          case when p_model then (select max(r.id) from public.grant_writing_runs r where r.section_id = s.id) end,
          p_body, repeat('c', 64), 6, 31, p_flags, p_over, p_model)
  returning id into v;
  update public.grant_proposal_sections set current_version_id = v where id = s.id;
  return v;
end $$;
create temp table bd (name text primary key, j jsonb);
insert into bd values
  ('good', '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section sets out the work.", "kind": "framing", "cites": []}]}]}'),
  ('again', '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section sets out the work again.", "kind": "framing", "cites": []}]}]}'),
  ('gap', '{"paragraphs": [{"sentences": [{"id": 1, "text": "Information needed: the number of staff.", "kind": "gap", "cites": [], "gap": {"factKey": "employees"}}]}]}');
create function pg_temp.b(p_name text) returns jsonb language sql as $$ select j from bd where name = p_name $$;
-- a finished review round over the proposal's current text (p_hash: another versions_hash), as the database owner
create function pg_temp.round(p_proposal bigint, p_hash text default null) returns bigint language sql as $$
  insert into public.grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status, open_critical_major, done_at)
  select p.client_id, p.workspace_id, p.id, coalesce((select max(r.round_no) from public.grant_reviews r where r.proposal_id = p.id), 0) + 1, p.input_id,
         v.ids, coalesce(p_hash, encode(sha256(convert_to(array_to_string(v.ids, ','), 'UTF8')), 'hex')), 'full_drafting', 'done', 0, now()
  from public.grant_proposals p,
       lateral (select array_agg(s.current_version_id order by s.current_version_id) as ids from public.grant_proposal_sections s
                where s.proposal_id = p.id and s.current_version_id is not null) v
  where p.id = p_proposal
  returning id
$$;
-- the manifest of a client package of the proposal's current text, budget and counting sign-offs (as buildExport's caller writes it)
create function pg_temp.manifest(p_proposal bigint, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('purpose', 'client_package', 'format', 'zip', 'proposalId', p.id, 'inputId', p.input_id,
    'versionIds', (select coalesce(jsonb_agg(s.current_version_id order by s.current_version_id), '[]') from public.grant_proposal_sections s
                   where s.proposal_id = p.id and s.current_version_id is not null),
    'budgetId', (select b.id from public.grant_budgets b where b.proposal_id = p.id and b.current),
    'signoffIds', (select coalesce(jsonb_agg(c.id order by c.id), '[]') from private.grant_writer_signoffs_counting(p.id) c
                   where c.kind in ('professional_reviewed', 'professional_waived', 'hand_checks_done')),
    'dataOrigin', p.data_origin, 'createdAt', '2026-11-19T15:00:00.000Z', 'rendererVersion', 'grants-export-1') || over
  from public.grant_proposals p where p.id = p_proposal
$$;
create temp table mf (m jsonb);
grant select on mf to authenticated, service_role;
-- the package made by O (the manifest worked out as the database owner first) and stored by the service role, its ids kept
create function pg_temp.made() returns text language sql as $$
  select pg_temp.refusal($q$insert into ids select 'package', grant_export_create((select (m ->> 'proposalId')::bigint from mf), (select m from mf), repeat('e', 64))$q$)
$$;
grant execute on function pg_temp.made() to authenticated;
create function pg_temp.stored() returns void language plpgsql as $$
begin
  insert into ids select 'vault', b.id from public.grant_export_store_begin(pg_temp.id('package'), repeat('e', 64), 100, '\x01', 'v1') b;
  perform public.grant_export_store(pg_temp.id('package'), pg_temp.id('vault'));
end $$;
grant execute on function pg_temp.stored() to service_role;

-- ---------------------------------------------------------------- the move: Phase 4's targets and stages only (C-1, Task 4 M1, M4)

update grant_applications set stage = 'drafting' where id = (select ab from fx); -- writing without a proposal
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'ready_to_submit', 'Needs another pass'), '22023 target', 'ready_to_submit is refused as a target (C-1)');
select is(pg_temp.move((select al from fx), 'strategy_approval', 'Needs another pass'), '22023 target', 'and so is strategy_approval');
select is(pg_temp.move((select ab from fx), 'internal_review', null), '22023 no_proposal', 'a move needs a proposal (Task 4 M4)');
select is(pg_temp.move((select al from fx), 'client_review', 'Release it now please'), '22023 stage', 'drafting never goes straight to client review');
select is(pg_temp.move((select al from fx), 'drafting', 'Needs another pass'), '22023 stage', 'nor to drafting again');
reset role;
update grant_applications set stage = 'strategy_approval' where id = (select ab from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select ab from fx), 'drafting', 'Needs another pass'), '22023 not_writing', 'a move from outside Phase 4''s stages is refused in its own words');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(pg_temp.move((select al from fx), 'internal_review', null), '42501 no hint', 'unassigned staff: 42501');
reset role;

-- ---------------------------------------------------------------- drafting -> internal review: one guard at a time

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR103 no hint', 'an unconfirmed plan: GR103');
reset role;
update grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '44444444-4444-4444-4444-444444444444', plan_hash = repeat('d', 64) where id = pg_temp.id('pl');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR105 missing', 'required sections with no text: GR105');
select is(pg_temp.move_detail((select al from fx), 'internal_review', null), pg_temp.id('s1') || ',' || pg_temp.id('s2'), 'listing the missing sections');
reset role;
insert into ids select 'v', pg_temp.put(pg_temp.id('s1'), pg_temp.b('good'), p_model => true);
insert into ids select 'v', pg_temp.put(pg_temp.id('s2'), pg_temp.b('good'), '[{"sentenceId": 1, "rule": "cite_missing", "detail": "This sentence needs a source."}]');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR105 flags', 'a flagged sentence: GR105');
reset role;
insert into ids select 'v', pg_temp.put(pg_temp.id('s2'), pg_temp.b('gap'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR106 no hint', 'a gap: GR106');
reset role;
insert into ids select 'v', pg_temp.put(pg_temp.id('s2'), pg_temp.b('good'));
insert into ids select 'v', pg_temp.put(pg_temp.id('s1'), pg_temp.b('good'), p_over => true, p_model => true);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
-- fix wave FW-a (WB-I1): the limit is counted now, against the version's own counts, never by the over_limit it stored when it was saved
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR107 no_budget', 'a stored over_limit within the limit now does not decide (FW-a)');
reset role;
insert into ids select 'v', pg_temp.put(pg_temp.id('s1'), pg_temp.b('good'), p_model => true);
update grant_proposal_sections set limit_value = 5 where id = pg_temp.id('s1');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR104 no hint', 'a limit lowered under the current text: GR104 (FW-a)');
select is(pg_temp.move_detail((select al from fx), 'internal_review', null), pg_temp.id('s1')::text, 'listing it');
reset role;
update grant_proposal_sections set limit_value = 50 where id = pg_temp.id('s1');
insert into ids select 'v', pg_temp.put(pg_temp.id('s2'), pg_temp.b('good'), p_input => (select i0 from fx));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR101 sections', 'a section on other research: GR101 (T12-d)');
reset role;
insert into ids select 'v', pg_temp.put(pg_temp.id('s2'), pg_temp.b('good'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR107 no_budget', 'no budget where the funder states budget rules: GR107');
reset role;
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods)
  select client_id, workspace_id, id, 1, input_id, 1 from grant_proposals where id = pg_temp.id('pl');
insert into ids select 'budget', id from grant_budgets where proposal_id = pg_temp.id('pl');
insert into grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_hundredths, unit_cost_cents, funding_source, basis_kind)
  select client_id, workspace_id, id, 1, 1, 'personnel', 'Project lead', 100, 5000000, 'request', 'staff_entry' from grant_budgets where id = pg_temp.id('budget');
insert into ids select 'line', id from grant_budget_lines where budget_id = pg_temp.id('budget');
insert into grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
  select client_id, workspace_id, id, pg_temp.id('s1'), 9 from grant_budget_lines where id = pg_temp.id('line');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR107 not_confirmed', 'a budget not confirmed: GR107');
reset role;
update grant_budgets set status = 'confirmed', confirmed_at = now() - interval '1 hour', confirmed_by = '44444444-4444-4444-4444-444444444444' where id = pg_temp.id('budget');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR107 links', 'a line whose sentence is gone, with no note: GR107 (T14-b)');
select is(pg_temp.move_detail((select al from fx), 'internal_review', null), pg_temp.id('line')::text, 'listing the line');
reset role;
update grant_budget_links set sentence_id = 1 where line_id = pg_temp.id('line');
update grant_budgets set input_id = (select i0 from fx) where id = pg_temp.id('budget');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR101 budget', 'a budget on other research: GR101 (T14-b)');
reset role;
update grant_budgets set input_id = (select i1 from fx) where id = pg_temp.id('budget');
update grant_writer_inputs set superseded_at = now() where id = (select i1 from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), 'GR101 input', 'research a newer input replaced: GR101');
reset role;
update grant_writer_inputs set superseded_at = null where id = (select i1 from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_writing_stage_move(al, 'internal_review', null) from fx$$, 'assigned staff move it to internal review');
reset role;
select is((select array[a.stage, e.from_stage, coalesce(e.note, 'no note')] from grant_applications a
           join grant_application_events e on e.application_id = a.id and e.to_stage = 'internal_review' where a.id = (select al from fx)),
  array['internal_review', 'drafting', 'no note'], 'the stage and its event');
select is((select array[count(*)::text, min(n.text), min(n.link)] from notifications n where n.user_id = '11111111-1111-1111-1111-111111111111'
           and n.engine_key like 'grant_writing_release_waits:%'),
  array['1', 'A live grant is ready for release to the client.',
        '/clients/' || (select client_id from grant_applications where id = (select al from fx)) || '/grants/applications/' || (select al from fx) || '/writing/approve'],
  'the owners and admins are told a release waits');
select is((select count(*) from audit_log where action = 'grant_writing.stage_move' and object_id = (select al from fx)::text), 1::bigint, 'one audit row');

-- the way back needs a note in its own words (Task 4 M1, M2)
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'drafting', null), '22023 note', 'no note to go back: refused');
select is(pg_temp.move((select al from fx), 'drafting', 'Too short'), '22023 note', 'a note under 10 characters: refused');
select is(pg_temp.move((select al from fx), 'drafting', repeat('A long note. ', 39)), '22023 note_long', 'a note over 500 characters: refused in its own words');
select is(pg_temp.move((select al from fx), 'drafting', 'The SSN on file is 123-45-6789, check it.'), '22023 note_sensitive', 'a sensitive note: refused in its own words');
reset role;

-- ---------------------------------------------------------------- professional points and sign-offs (spec §5.5, §16.5)

select is(private.grant_writer_points(pg_temp.id('pl')), array['budget', 'federal', 'cost_share', 'hand_checks'],
  'the points (code, the twin of professionalPoints): a budget, a federal funder, cost sharing, items to check by hand');
select is(private.grant_writer_hand_checks(pg_temp.id('pl')), array['plan:item:-22', 'format:item:-21', 'pages:' || pg_temp.id('s2')],
  'the Check by hand items: the plan''s, the format rule''s, the page limit''s');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_waived', array['budget', 'federal', 'cost_share', 'hand_checks']), 'GR113 no hint', 'a staff waiver is refused: GR113');
select is(pg_temp.signoff(pg_temp.id('pl'), 'internal_review_passed', array['budget']), '22023 kind', 'internal_review_passed is the release''s own');
select is(pg_temp.signoff(pg_temp.id('pl'), 'client_release_approved', array['budget']), '22023 kind', 'and client_release_approved');
select is(pg_temp.signoff(pg_temp.id('pl'), 'hand_checks_done', array['plan:item:-99']), '22023 covers', 'a hand check this proposal does not have is refused');
select is(pg_temp.signoff(pg_temp.id('pl'), 'hand_checks_done', array['plan:item:-22'], 'Fine.'), '22023 note', 'a note under 10 characters is refused');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_reviewed', array['budget', 'nih_nsf']), '22023 covers', 'and a point it does not have');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_waived', array['budget', 'federal']), 'GR112 no hint', 'a waiver must acknowledge every point: GR112');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_reviewed', array['budget', 'federal', 'cost_share', 'hand_checks']), 'GR113 no hint',
  'staff cannot record a grant professional''s review: GR113 (FW-c)');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
-- delta review M3: a sign-off asks the twin now (the stand-in above: current while nothing supersedes it, as for a fixture input), so it
-- passes as before
select is(pg_temp.dry(format('select grant_writer_signoff_add(%s, %L::jsonb)', pg_temp.id('pl'), jsonb_build_object('kind', 'professional_reviewed',
            'personName', 'Pat Reviewer', 'personRole', 'Grant professional', 'covers', to_jsonb(array['budget', 'federal', 'cost_share', 'hand_checks']),
            'note', 'Checked each listed point against the text.'))), 'none', 'delta M3: on fixture research a sign-off passes as before');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_reviewed', array['budget', 'federal', 'cost_share', 'hand_checks']), 'none',
  'an owner records that the named grant professional reviewed the points (FW-c)');
reset role;
select is((select array[s.kind, s.person_name, s.person_role, s.covers::text, s.recorded_by::text, (s.budget_id = pg_temp.id('budget'))::text,
                        (s.budget_confirmed_at = b.confirmed_at)::text,
                        (s.versions_hash = private.grant_versions_hash(private.grant_proposal_versions(s.proposal_id)))::text]
           from grant_writer_signoffs s join grant_budgets b on b.id = s.budget_id where s.id = pg_temp.id('professional_reviewed')),
  array['professional_reviewed', 'Pat Reviewer', 'Grant professional', '["budget", "federal", "cost_share", "hand_checks"]', '11111111-1111-1111-1111-111111111111',
        'true', 'true', 'true'],
  'the sign-off is bound to the current versions and to the budget by its id and its confirmation (T14-c)');
select is((select s.plan_hash from grant_writer_signoffs s where s.id = pg_temp.id('professional_reviewed')), repeat('d', 64),
  'and to the plan as confirmed when it was given (FW-e M3)');
select is((select count(*) from audit_log where action = 'grant_writer_signoff.add' and object_id = pg_temp.id('professional_reviewed')::text), 1::bigint,
  'one audit row');

-- ---------------------------------------------------------------- internal review -> client review: one guard at a time

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR113 no hint', 'staff releasing: GR113');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', null), '22023 note', 'the release needs a note');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR109 no hint', 'no review round: GR109');
reset role;
insert into ids select 'v', pg_temp.round(pg_temp.id('pl'), repeat('0', 64));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR109 no hint', 'the latest round''s versions_hash is old: GR109');
reset role;
insert into ids select 'round', pg_temp.round(pg_temp.id('pl'));
insert into grant_review_findings (client_id, workspace_id, review_id, severity, kind, section_id, text, advice, origin, code_rule)
  select client_id, workspace_id, id, 'critical', 'compliance', pg_temp.id('s1'), 'A required part is missing.', 'Add it.', 'code', 'section_missing'
  from grant_reviews where id = pg_temp.id('round');
-- fix wave FW-e M6: an open critical finding of the code pass is the release action's, which runs the pass again and refuses one it still
-- raises (T17-a), so SQL goes on to the next guard (here: the hand checks)
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR119 no hint',
  'an open critical finding of the code pass is left to the release action (FW-e M6)');
reset role;
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, review_id, workflow, prompt_version, outcome)
  select r.client_id, r.workspace_id, p.application_id, p.id, r.id, 'review', 'review-1', 'ok'
  from grant_reviews r join grant_proposals p on p.id = r.proposal_id where r.id = pg_temp.id('round');
insert into grant_review_findings (client_id, workspace_id, review_id, severity, kind, section_id, text, advice, origin, run_id)
  select r.client_id, r.workspace_id, r.id, 'critical', 'alignment', pg_temp.id('s1'), 'The work plan contradicts the timeline.', 'Make them agree.',
         'model', (select max(w.id) from grant_writing_runs w where w.review_id = r.id)
  from grant_reviews r where r.id = pg_temp.id('round');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR110 critical', 'an open critical finding of the reviewer''s: GR110');
reset role;
update grant_review_findings set status = 'rejected', status_note = 'The part is in the form itself.', status_by = '11111111-1111-1111-1111-111111111111', status_at = now()
  where review_id = pg_temp.id('round');
-- a finding of the model's that needs a person's judgement: open, and a point for a grant professional while it exists
insert into grant_review_findings (client_id, workspace_id, review_id, severity, kind, section_id, text, advice, origin, run_id)
  select r.client_id, r.workspace_id, r.id, 'human_judgement', 'alignment', pg_temp.id('s2'), 'Whether this fits the priority is a judgement.', 'Decide it.',
         'model', (select max(w.id) from grant_writing_runs w where w.review_id = r.id)
  from grant_reviews r where r.id = pg_temp.id('round');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR110 human_judgement', 'a judgement finding not noted: GR110');
reset role;
update grant_review_findings set status = 'noted', status_note = 'It fits the second priority.', status_by = '44444444-4444-4444-4444-444444444444', status_at = now()
  where review_id = pg_temp.id('round') and severity = 'human_judgement';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR112 no hint', 'one point no review or waiver covers: GR112');
select is(pg_temp.move_detail((select al from fx), 'client_review', 'Released after the review'), 'human_judgement', 'listing it');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_reviewed', array['human_judgement']), 'none', 'a second review covers it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.signoff(pg_temp.id('pl'), 'hand_checks_done', array['plan:item:-22', 'format:item:-21']), 'none', 'two of the three hand checks are ticked');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR119 no hint', 'an unticked hand check: GR119');
select is(pg_temp.move_detail((select al from fx), 'client_review', 'Released after the review'), 'pages:' || pg_temp.id('s2'), 'listing it');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.signoff(pg_temp.id('pl'), 'hand_checks_done', array['pages:' || pg_temp.id('s2')]), 'none', 'the third is ticked');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR111 package_other', 'no client package named: GR111');
reset role;

-- a client package needs the release checks and names the counting sign-offs (T22-a)
insert into mf select pg_temp.manifest(pg_temp.id('pl'), '{"signoffIds": []}');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.made(), 'GR111 signoffs', 'a package that leaves out the sign-offs that count: GR111');
reset role;
update mf set m = pg_temp.manifest(pg_temp.id('pl')) || jsonb_build_object('versionIds', jsonb_build_array(
  (select min(v.id) from grant_section_versions v where v.section_id = pg_temp.id('s1')), (select current_version_id from grant_proposal_sections where id = pg_temp.id('s2'))));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.made(), 'GR111 not_current', 'a package of an earlier version: GR111');
reset role;
update mf set m = pg_temp.manifest(pg_temp.id('pl'));
update grant_reviews set versions_hash = repeat('0', 64) where id = pg_temp.id('round');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.made(), 'GR109 no hint', 'a package while a release check fails: that check''s code');
reset role;
update grant_reviews set versions_hash = private.grant_versions_hash(version_ids) where id = pg_temp.id('round');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.made(), 'none', 'an owner makes the client package of the current text');
reset role;
set local role service_role;
do $$ begin perform pg_temp.stored(); end $$;
reset role;

-- the AI rule is asked again at the release (contract §8.1, T10-c); fix round 1 (T23-b): the budget's AI-derived lines too
update grant_budget_lines set ai_derived = true where id = pg_temp.id('line'); -- as a line the model proposed and a person then priced
do $$ begin perform pg_temp.supersede('no_substantial_ai'); end $$;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR114 no hint',
  'an allowed rule superseded by no_substantial_ai while AI-derived text is current: GR114');
select is(pg_temp.move_detail((select al from fx), 'client_review', 'Released after the review'), 'section:' || pg_temp.id('s1') || ',line:' || pg_temp.id('line'),
  'listing the AI-derived sections and budget lines');
reset role;
-- fix round 1 (M4): with no rule recorded the gate's own GR046 stands, listing the same text
update grant_ai_use_rules set approved_at = null where id = pg_temp.id('rule');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR046 no hint', 'no rule recorded: GR046, in its own words');
select is(pg_temp.move_detail((select al from fx), 'client_review', 'Released after the review'), 'section:' || pg_temp.id('s1') || ',line:' || pg_temp.id('line'),
  'listing the same text');
reset role;
update grant_ai_use_rules set approved_at = now() where id = pg_temp.id('rule');
do $$ begin perform pg_temp.supersede('allowed'); end $$;
-- Task 26c (ruling S3-h): where fix round 1 (T23-c) compared the research's AI rule and wording with the gate rule's own, the release asks
-- whether the research is current (a rule, its wording or another row of it changed since: grants_p4_live.test.sql), in the same place:
-- after the gate's GR114, before the round's GR109. Here the stand-in says it is not.
select set_config('test.research_stale', 'on', true);
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR101 versions', 'research that is not current now: GR101 (S3-h)');
select is(pg_temp.made(), 'GR101 versions', 'and a client package of it: the same release check (S3-h)');
reset role;
select set_config('test.research_stale', 'off', true);

-- T14-c: a budget confirmed again needs new sign-offs
update grant_budgets set confirmed_at = confirmed_at + interval '1 minute' where id = pg_temp.id('budget');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR112 no hint', 'sign-offs of the earlier confirmation stop counting');
reset role;
update grant_budgets set confirmed_at = confirmed_at - interval '1 minute' where id = pg_temp.id('budget');

-- fix wave FW-e M3: the plan confirmed again with other titles, order or sections: the round and the sign-offs on the earlier plan stop counting
update grant_proposals set plan_hash = repeat('e', 64) where id = pg_temp.id('pl');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR109 no hint', 'a round on the earlier plan: GR109 (FW-e M3)');
reset role;
select is((select count(*) from private.grant_writer_signoffs_counting(pg_temp.id('pl'))), 0::bigint, 'and no sign-off of the earlier plan counts (FW-e M3)');
update grant_proposals set plan_hash = repeat('d', 64) where id = pg_temp.id('pl');

-- fix wave FW-e M5: whether the grant is closed, for the compliance pass's deadline_passed (private.grant_application_closed)
select is(array[has_function_privilege('authenticated', 'public.grant_writer_grant_closed(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_writer_grant_closed(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_writer_grant_closed(bigint)', 'execute')],
  array[true, false, false], 'members read whether the grant is closed; anonymous and the service role do not (FW-e M5)');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_writer_grant_closed(pg_temp.id('pl')), false, 'a posted grant with no deadline is not closed');
reset role;
update grant_opportunities set close_date = current_date - 3 where source_id = 'p4-app-live';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_writer_grant_closed(pg_temp.id('pl')), true, 'past its closing date it is closed (FW-e M5)');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(grant_writer_grant_closed(pg_temp.id('pl')), null, 'a proposal the caller does not reach reads as nothing');
reset role;
update grant_opportunities set close_date = null where source_id = 'p4-app-live';

-- a waiver recorded before a new version stops counting
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_waived', array['budget', 'federal', 'cost_share', 'human_judgement', 'hand_checks']), 'none',
  'an owner waives every point');
reset role;
insert into ids select 'v', pg_temp.put(pg_temp.id('s2'), pg_temp.b('again'));
insert into ids select 'round', pg_temp.round(pg_temp.id('pl'));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review'), 'GR112 no hint', 'the waiver stops counting once a new version is saved');
select is(pg_temp.signoff(pg_temp.id('pl'), 'professional_waived', array['budget', 'federal', 'cost_share', 'hand_checks']), 'none', 'an owner waives again');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.signoff(pg_temp.id('pl'), 'hand_checks_done', array['plan:item:-22', 'format:item:-21', 'pages:' || pg_temp.id('s2')]), 'none', 'and staff tick them again');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR111 no hint',
  'the stored package was built before the last version: GR111');
reset role;
insert into ids select 'old_package', pg_temp.id('package');
update mf set m = pg_temp.manifest(pg_temp.id('pl'));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.made(), 'none', 'a package of the current text');
reset role;
set local role service_role;
do $$ begin perform pg_temp.stored(); end $$;
reset role;

-- fix round 1 (T23-a): the move takes only the package this release just made
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('old_package')), 'GR111 package_other',
  'an earlier package, a newer one made since: GR111');
reset role;
update grant_exports set created_at = now() - interval '20 minutes' where id = pg_temp.id('package');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR111 package_old',
  'a stored package made more than 15 minutes ago: GR111');
reset role;
update grant_exports set created_at = now() where id = pg_temp.id('package');
-- Task 24 (carried from Task 23's re-review): a package another owner or admin made is not this release's either; and the note is counted
-- in characters, as releaseToClient now counts it (six emoji are six characters, twelve UTF-16 units)
insert into auth.users (id) values ('88888888-8888-8888-8888-888888888888');
insert into agency_members (agency_id, user_id, role) select id, '88888888-8888-8888-8888-888888888888', 'admin' from agencies where name = 'agency-1';
set local role authenticated;
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR111 package_old',
  'a stored package made by another owner or admin: GR111');
select is(pg_temp.move((select al from fx), 'client_review', repeat('😀', 6), pg_temp.id('package')), '22023 note', 'a note of six emoji is under 10 characters');
reset role;
delete from agency_members where user_id = '88888888-8888-8888-8888-888888888888';
-- fix round 1 (M7): a simulated proposal is test data too
update grant_proposals set data_origin = 'simulated' where id = pg_temp.id('pl');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR102 no hint', 'a simulated proposal: GR102');
reset role;
update grant_proposals set data_origin = 'live' where id = pg_temp.id('pl');
-- Task 28 fix round 1 (I1, eval W8): the release check's other two branches, fixture research and a fixture grant, each row restored after
select set_config('app.grants_seed', 'on', true);
update grant_writer_inputs set origin = 'fixture', data_origin = 'fixture' where id = (select p.input_id from grant_proposals p where p.id = pg_temp.id('pl'));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR102 no hint',
  'a live proposal over fixture research is never released: GR102');
reset role;
update grant_writer_inputs set origin = 'phase3', data_origin = 'live' where id = (select p.input_id from grant_proposals p where p.id = pg_temp.id('pl'));
update grant_opportunities set data_origin = 'fixture' where id = (select a.opportunity_id from grant_applications a where a.id = (select al from fx));
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR102 no hint',
  'a live proposal on a fixture grant is never released: GR102');
reset role;
update grant_opportunities set data_origin = 'live' where id = (select a.opportunity_id from grant_applications a where a.id = (select al from fx));
select set_config('app.grants_seed', 'off', true);

-- ---------------------------------------------------------------- the release

-- fix wave FW-e S-Low L6: the account's name, with bidi controls in it, as a person can type it into their profile
update auth.users set raw_user_meta_data = jsonb_build_object('full_name', U&' Olive \202EOwner\200F ') where id = '11111111-1111-1111-1111-111111111111';
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_writing_stage_move(al, 'client_review', 'Released after the review', pg_temp.id('package')) from fx$$, 'an owner releases it to the client');
reset role;
select is((select array_agg(e.id || ':' || (e.consumed_at is not null)::text order by e.id) from grant_exports e
           where e.id in (pg_temp.id('old_package'), pg_temp.id('package'))),
  array[pg_temp.id('old_package') || ':false', pg_temp.id('package') || ':true'], 'the released package is marked consumed, and only it');
select is((select array[a.stage, e.from_stage, e.note] from grant_applications a
           join grant_application_events e on e.application_id = a.id and e.to_stage = 'client_review' where a.id = (select al from fx)),
  array['client_review', 'internal_review', 'Released after the review'], 'the stage and its event');
select is((select array_agg(s.kind || ':' || s.recorded_by || ':' || s.person_role || ':' || s.note
                            || ':' || (s.versions_hash = private.grant_versions_hash(private.grant_proposal_versions(s.proposal_id)))::text order by s.kind)
           from grant_writer_signoffs s where s.proposal_id = pg_temp.id('pl') and s.kind in ('internal_review_passed', 'client_release_approved')),
  array['client_release_approved:11111111-1111-1111-1111-111111111111:Owner:Released after the review:true',
        'internal_review_passed:11111111-1111-1111-1111-111111111111:Owner:Released after the review:true'],
  'the same call records internal_review_passed and client_release_approved, bound to the released text');
select is((select array_agg(distinct s.person_name) from grant_writer_signoffs s where s.proposal_id = pg_temp.id('pl')
           and s.kind in ('internal_review_passed', 'client_release_approved')),
  array['Olive Owner'], 'they record the account''s name with its bidi controls taken out (FW-e S-Low L6)');
select is((select array[count(*)::text, min(a.after ->> 'export_id')] from audit_log a where a.action = 'grant_writing.release' and a.object_id = (select al from fx)::text),
  array['1', pg_temp.id('package')::text], 'one audit row naming the released package');
select is((select array[count(*)::text, min(n.text)] from notifications n where n.user_id = '44444444-4444-4444-4444-444444444444'
           and n.engine_key like 'grant_writing_release:%'),
  array['1', 'A live grant was released to the client.'], 'the workspace''s staff are told');

-- client review -> drafting ("changes needed", contract §12 R-a)
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.move((select al from fx), 'internal_review', null), '22023 stage', 'client review never goes back to internal review');
select lives_ok($$select grant_writing_stage_move(al, 'drafting', 'The client asked for a shorter summary.') from fx$$,
  'assigned staff send it back to drafting from client review, with a note');
reset role;
select is((select array[a.stage, e.from_stage, e.note] from grant_applications a
           join grant_application_events e on e.application_id = a.id and e.from_stage = 'client_review' where a.id = (select al from fx)),
  array['drafting', 'client_review', 'The client asked for a shorter summary.'], 'the stage and its event');
select is((select array[count(*)::text, max(a.after ->> 'stage')] from audit_log a where a.action = 'grant_writing.stage_move' and a.object_id = (select al from fx)::text),
  array['2', 'internal_review'], 'its audit row (after the one into internal review)');
select is((select min(n.text) from notifications n where n.user_id = '44444444-4444-4444-4444-444444444444' and n.engine_key like 'grant_writing_back:%'),
  'A live grant went back to drafting: The client asked for a shorter summary.', 'the workspace''s staff are told why');
select is((select count(*) from grant_writer_signoffs where proposal_id = pg_temp.id('pl')), 9::bigint, 'every sign-off stays recorded');
-- fix round 1 (T23-a): the same package is never released twice
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_writing_stage_move(al, 'internal_review', null) from fx$$, 'back at internal review, the text unchanged');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.move((select al from fx), 'client_review', 'Released after the review', pg_temp.id('package')), 'GR111 package_used',
  'a second move with the same package: GR111');
reset role;

-- ---------------------------------------------------------------- test data never reaches the client (GR102, spec §6.3)

update grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '44444444-4444-4444-4444-444444444444', plan_hash = repeat('d', 64) where id = pg_temp.id('pf');
insert into ids select 'v', pg_temp.put(pg_temp.id('sf'), pg_temp.b('good'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_writing_stage_move(af, 'internal_review', null) from fx$$, 'a fixture proposal reaches internal review');
reset role;
insert into ids select 'v', pg_temp.round(pg_temp.id('pf'));
select is(private.grant_writer_points(pg_temp.id('pf')), array['federal', 'strategy_waived'], 'its points: a federal funder, a waived strategy review');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.signoff(pg_temp.id('pf'), 'professional_waived', array['federal', 'strategy_waived']), 'none', 'sign-offs are recorded on test data');
select is(pg_temp.move((select af from fx), 'client_review', 'Released after the review'), 'GR102 no hint', 'with every sign-off, test data is never released: GR102');
reset role;
select throws_ok($$insert into grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, covers, versions_hash, note)
                   select client_id, workspace_id, id, 'client_release_approved', 'Olive Owner', 'Owner', '[]', repeat('a', 64), 'Released by hand here.'
                   from grant_proposals where id = pg_temp.id('pf')$$,
  'GR102', 'Test data cannot be released to the client or exported as a client package.', 'nor approved for the client, by the database owner either');
select is((select a.stage from grant_applications a where a.id = (select af from fx)), 'internal_review', 'it stays at internal review');

-- ---------------------------------------------------------------- Task 26b fix round 1 (ruling T26b-c): a rule with no typed value

-- Af's research with one budget rule and one submission rule the research stored no typed value for (as the database owner)
update grant_writer_inputs set packet = jsonb_set(jsonb_set(packet, '{packet,requirements,budgetRules}',
    '[{"id": -32, "text": "Applicants must match one quarter of the amount asked for.", "value": null}]'),
  '{packet,requirements,submission}', '[{"id": -23, "text": "Use one-inch margins on every page.", "value": null}]')
where id = (select input_id from grant_proposals where id = pg_temp.id('pf'));
select is(private.grant_writer_hand_checks(pg_temp.id('pf')), array['format:item:-23'],
  'T26b-c: a submission rule with no typed value is a hand check, as exportFormat makes it (the twin)');
select is(private.grant_writer_points(pg_temp.id('pf')), array['federal', 'cost_share', 'hand_checks', 'strategy_waived'],
  'T26b-c: a budget rule with no typed value raises the point its statement names (cost share), as professionalPoints does');

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((select count(*) from grant_writer_signoffs), 10::bigint, 'an owner reads every sign-off');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*) from grant_writer_signoffs), 10::bigint, 'staff on the workspace read its sign-offs');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_writer_signoffs), 0::bigint, 'staff on another workspace of the client read none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_writer_signoffs), 0::bigint, 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_writer_signoffs), 0::bigint, 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_writer_signoffs), 0::bigint, 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_writer_signoffs$$, '42501', null, 'anonymous reads none');
reset role;

select * from finish();
rollback;

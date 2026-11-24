begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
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

-- Grant writer Phase 4 Task 17 (spec §5.4, §13): review rounds, their criterion results and findings, the review_proposal job's save,
-- people resolving findings, "Use this wording" behind the AI gate, and the round's notice. Fixtures (superuser; rolled back): agency 1
-- with O owner, S staff assigned to client F (funding) and its workspace X, S2 staff assigned to F and its workspace Y, U staff not
-- assigned; agency 2 with O2 owner of client G; P signed in, member of no agency (the nearest a partner comes). Funder us:t-p4r and a
-- fixture grant of it; an application at drafting in X with a fixture input I whose rubric publishes item:-10 and item:-11 and whose refs
-- are fact:-1 (a client fact), item:-3 (an official requirement), item:-10 and item:-11; a confirmed proposal P with sections Narrative
-- (criterion item:-10; current text: sentences 1 and 2), Plan (item:-11; sentence 1) and Summary (no text). The funder's AI rules are
-- written as the database owner, as in grants_p4_budget_model.test.sql; runs are written as the owner too.
--
-- The literal tagged score is the shared case table of the internal practice score: tests/unit/grants/writer/review.test.ts reads it and
-- runs practiceScore on it, so private.grant_practice_score (the SQL twin grant_review_save uses) is tested on exactly the cases the
-- TypeScript half is.
create temp table sc as select $score${
  "cases": [
    {"name": "meets 30, partly 20, cannot_judge 15, does_not_meet 20", "results": [{"weightPoints": 30, "level": "meets"}, {"weightPoints": 20, "level": "partly"},
      {"weightPoints": 15, "level": "cannot_judge"}, {"weightPoints": 20, "level": "does_not_meet"}], "score": {"points": 40, "possible": 70, "notJudged": 15}},
    {"name": "half points round down to whole points", "results": [{"weightPoints": 15, "level": "partly"}, {"weightPoints": 5, "level": "partly"}],
      "score": {"points": 9, "possible": 20, "notJudged": 0}},
    {"name": "no results", "results": [], "score": {"points": 0, "possible": 0, "notJudged": 0}},
    {"name": "fractional weights are kept whole, and half of one still rounds down to whole points", "results": [{"weightPoints": 12.5, "level": "meets"},
      {"weightPoints": 7.5, "level": "partly"}, {"weightPoints": 2.25, "level": "cannot_judge"}, {"weightPoints": 0.5, "level": "partly"}],
      "score": {"points": 15.5, "possible": 20.5, "notJudged": 2.25}},
    {"name": "every criterion out of judgement", "results": [{"weightPoints": 50, "level": "cannot_judge"}, {"weightPoints": 50, "level": "cannot_judge"}],
      "score": {"points": 0, "possible": 0, "notJudged": 100}},
    {"name": "odd weights met in part", "results": [{"weightPoints": 1, "level": "partly"}, {"weightPoints": 3, "level": "partly"}, {"weightPoints": 33, "level": "meets"}],
      "score": {"points": 34, "possible": 37, "notJudged": 0}}
  ]
}$score$::jsonb as j;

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
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t-p4r', 'Test Funder', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'T-P4R', id from grant_funders where funder_key = 'us:t-p4r';
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash, funder_code)
  values ('grants_gov', 'p4-reviews-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4r', 'posted', 'h1', 'T-P4R');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name = 'X' and o.source_id = 'p4-reviews-fixture';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}',
         '{"packet": {"rubric": {"published": true, "criteria": [{"id": -10, "text": "Merit"}, {"id": -11, "text": "Impact"}]}}}', repeat('a', 64),
         'full_drafting', 'allowed'
  from grant_applications a;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, v.kind, v.ct, v.k, v.k, repeat('b', 64), v.u from grant_writer_inputs i,
    (values ('fact:-1', 'fact', 'verified_fact', 'fact'), ('item:-3', 'item', 'official_requirement', 'fact'),
            ('item:-10', 'item', 'official_requirement', 'fact'), ('item:-11', 'item', 'official_requirement', 'fact')) v (k, kind, ct, u);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, plan_confirmed_at)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture', now() from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys, criterion_ref_keys)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, array['item:-3'], v.c from grant_proposals p,
    (values (1, 'narrative', 'Narrative', array['item:-10']), (2, 'plan', 'Plan', array['item:-11']), (3, 'summary', 'Summary', array[]::text[])) v (pos, k, t, c);
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                    ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff',
         case s.position
           when 1 then '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section sets out the work.", "kind": "framing", "cites": []},
                                                      {"id": 2, "text": "The company builds soil sensors.", "kind": "fact", "cites": ["fact:-1"]}]}]}'::jsonb
           else '{"paragraphs": [{"sentences": [{"id": 1, "text": "The team tests the sensors on two farms.", "kind": "plan", "cites": []}]}]}'::jsonb end,
         repeat('c', 64), 10, 60, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id where s.position in (1, 2);
update grant_proposal_sections s set current_version_id = v.id from grant_section_versions v where v.section_id = s.id;
-- the funder's notice an AI rule cites: live, public domain, with stored text
insert into grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'funder', id, 'notice', 'P4R AI notice', 'https://example.org/p4r/ai-notice', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests'
  from grant_funders where funder_key = 'us:t-p4r';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('e', 64), 'read', true, '{0}', 'tests', 'live' from grant_knowledge_items where title = 'P4R AI notice';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 90, repeat('f', 64), 'Applicants may use AI tools to prepare any part of this application and stay responsible for it.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'P4R AI notice';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'P4R AI notice';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- what a call is refused with: its SQLSTATE and its hint, or none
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
create temp table fx as
select p.id as px, p.client_id as cx, p.application_id as ax, p.input_id as ix, p.workspace_id as wx,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 1) as sa,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 2) as sb,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 3) as sc,
       (select v.id from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id where s.proposal_id = p.id and s.position = 1) as va1,
       (select v.id from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id where s.proposal_id = p.id and s.position = 2) as vb1,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'P4R AI notice') as ks,
       (select id from grant_funders where funder_key = 'us:t-p4r') as fu
from grant_proposals p;
grant select on fx, sc to authenticated, service_role, anon;
-- the code compliance findings the Review action sends (compliance(), src/lib/grants/writer/review/compliance.ts), as JSON
create function pg_temp.code(p_over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('origin', 'code', 'severity', 'critical', 'kind', 'compliance', 'rule', 'attachment_missing', 'sectionId', null, 'sentenceIds', '[]'::jsonb,
                       'evidenceRefKeys', '["item:-3"]'::jsonb, 'text', 'The funder asks for "Letter of support". There is no support letter document in the workspace.',
                       'advice', 'Add a current document of that kind on the Documents page.'),
    jsonb_build_object('origin', 'code', 'severity', 'major', 'kind', 'compliance', 'rule', 'deadline_unknown', 'sectionId', null, 'sentenceIds', '[]'::jsonb,
                       'evidenceRefKeys', '[]'::jsonb, 'text', 'Deadline: time unknown. The source gives no closing date or time.',
                       'advice', 'Confirm the closing date, time and time zone with the funder before the client submits.'),
    jsonb_build_object('origin', 'code', 'severity', 'critical', 'kind', 'limit', 'rule', 'limit', 'sectionId', (select sa from fx), 'sentenceIds', '[]'::jsonb,
                       'evidenceRefKeys', '["item:-3"]'::jsonb, 'text', '"Narrative" has 9 words; the funder''s limit is 5.', 'advice', 'Shorten it before going on.') || p_over)
$$;
-- fix round 1 (M3): with the current version ids the action's compliance pass read (as the caller reads them)
create function pg_temp.request(p_findings jsonb) returns bigint language sql as $$
  select public.grant_review_request((select px from fx), p_findings,
    array(select s.current_version_id from public.grant_proposal_sections s where s.proposal_id = (select px from fx) and s.current_version_id is not null order by 1))
$$;
-- one criterion's result as the review_proposal job sends it, with `over` laid on top
create function pg_temp.result(p_key text, p_run bigint, p_over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('criterionRefKey', p_key, 'sectionId', null, 'weightPoints', 30, 'level', 'meets', 'reason', 'The narrative answers the criterion.',
                            'runId', p_run, 'findings', '[]'::jsonb) || p_over
$$;
create function pg_temp.finding(p_section bigint, p_over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('severity', 'major', 'kind', 'alignment', 'sectionId', p_section, 'sentenceIds', '[2]'::jsonb, 'evidenceRefKeys', '["item:-10"]'::jsonb,
                            'text', 'The sentence does not say how the sensors answer the criterion.', 'advice', 'Say what the sensors measure.',
                            'suggestedText', null) || p_over
$$;
create function pg_temp.run(p_review bigint, p_key text, p_outcome text default 'ok') returns bigint language sql as $$
  insert into public.grant_writing_runs (client_id, workspace_id, application_id, proposal_id, review_id, criterion_ref_key, workflow, prompt_version, outcome)
  select fx.cx, fx.wx, fx.ax, fx.px, p_review, p_key, 'review', 'review-1', p_outcome from fx
  returning id
$$;
-- the rule the gate reads: one approved funder-level rule, as the database owner writes it
create function pg_temp.rule(p_rule text) returns bigint language sql as $$
  insert into public.grant_ai_use_rules (funder_id, rule, item_id, section_id, quote, source_url, approved_at)
  select fx.fu, p_rule, s.item_id, s.id, 'Applicants may use AI tools to prepare any part of this application', 'https://example.org/p4r/ai-notice', now()
  from fx join public.grant_knowledge_sections s on s.id = fx.ks
  returning id
$$;
create function pg_temp.told(p_user text) returns text language sql as $$
  select n.text from public.notifications n where n.engine_key = 'grant_review:' || (select px from fx) || ':' || p_user
$$;
grant execute on function pg_temp.as_user(text), pg_temp.refusal(text), pg_temp.code(jsonb), pg_temp.request(jsonb), pg_temp.result(text, bigint, jsonb),
  pg_temp.finding(bigint, jsonb) to authenticated, service_role;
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
create temp table rl as select pg_temp.rule('allowed') as allowed;

-- ---------------------------------------------------------------- the tables and who may call

select is((select array_agg(c.relrowsecurity order by c.relname) from pg_class c
           where c.oid in ('public.grant_reviews'::regclass, 'public.grant_review_criteria'::regclass, 'public.grant_review_findings'::regclass)),
  array[true, true, true], 'row-level security is on for the three tables');
select is(array(select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
                where table_schema = 'public' and table_name in ('grant_reviews', 'grant_review_criteria', 'grant_review_findings')
                  and grantee in ('anon', 'authenticated', 'service_role') order by 1),
  array['grant_review_criteria:authenticated:SELECT', 'grant_review_criteria:service_role:SELECT', 'grant_review_findings:authenticated:SELECT',
        'grant_review_findings:service_role:SELECT', 'grant_reviews:authenticated:SELECT', 'grant_reviews:service_role:SELECT'],
  'members and the service role may only select');
select is(array(select has_function_privilege(r, 'public.' || f, 'execute')
                from unnest(array['authenticated', 'anon', 'service_role']) with ordinality x (r, n),
                     unnest(array['grant_review_request(bigint, jsonb, bigint[])', 'grant_finding_set(bigint, text, text, bigint)', 'grant_finding_apply(bigint, jsonb)',
                                  'grant_review_save(bigint, jsonb)']) with ordinality y (f, m)
                order by x.n, y.m),
  array[true, true, true, false, false, false, false, false, false, false, false, true],
  'members request reviews and resolve findings; only the service role saves a criterion''s result');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_practice_score', 'grant_proposal_versions', 'grant_versions_hash', 'grant_review_ended',
                                                         'grant_writer_review_failed', 'grant_review_suggestion_check')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  array['grant_practice_score', 'grant_proposal_versions', 'grant_review_ended', 'grant_review_suggestion_check', 'grant_versions_hash',
        'grant_writer_review_failed']::text[], 'the SQL helpers exist and no API role calls them');

-- ---------------------------------------------------------------- the practice score's SQL twin (spec §13.3)

select is((select jsonb_agg(private.grant_practice_score(c -> 'results') order by n) from sc, jsonb_array_elements(sc.j -> 'cases') with ordinality x (c, n)),
          (select jsonb_agg(c -> 'score' order by n) from sc, jsonb_array_elements(sc.j -> 'cases') with ordinality x (c, n)),
  'private.grant_practice_score gives every score of the case table, as practiceScore does');

-- ---------------------------------------------------------------- asking for a review

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select pg_temp.request(pg_temp.code())$$, '42501', null, 'unassigned staff cannot ask for a review: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select pg_temp.request(jsonb_build_array(pg_temp.code() -> 0 || '{"severity": "minor"}'))$$), '22023 code_findings',
  'a code finding that is not critical or major: 22023 code_findings');
select is(pg_temp.refusal($$select pg_temp.request(jsonb_build_array(pg_temp.code() -> 0 || '{"sectionId": 999999}'))$$), '22023 code_findings',
  'a code finding on a section of another proposal: 22023 code_findings');
select throws_ok($$select pg_temp.request(jsonb_build_array(pg_temp.code() -> 0 || '{"advice": "This guarantees the award."}'))$$, 'GR044', null,
  'a promise in a code finding: GR044');
-- fix round 1 (M3): the compliance pass read other versions than the current ones (a section was saved in between)
select throws_ok($$select grant_review_request((select px from fx), pg_temp.code(), array[(select va1 from fx)])$$, '40001', null,
  'versions other than the current ones, as when a section is saved after the compliance pass read it: 40001');
create temp table r1 as select pg_temp.request(pg_temp.code()) as id;
reset role;
grant select on r1 to authenticated, service_role;
select is((select jsonb_build_object('round', r.round_no, 'status', r.status, 'scope', r.scope, 'input', r.input_id = fx.ix, 'by', r.requested_by,
                                     'versions', r.version_ids = array[least(fx.va1, fx.vb1), greatest(fx.va1, fx.vb1)],
                                     'hash', r.versions_hash = encode(sha256(convert_to(least(fx.va1, fx.vb1) || ',' || greatest(fx.va1, fx.vb1), 'UTF8')), 'hex'),
                                     'points', r.points, 'open', r.open_critical_major)
           from grant_reviews r, fx where r.id = (select id from r1)),
  '{"round": 1, "status": "running", "scope": "full_drafting", "input": true, "by": "44444444-4444-4444-4444-444444444444", "versions": true, "hash": true,
    "points": null, "open": null}'::jsonb,
  'the round: number 1, running, the AI scope at the request, the current versions sorted and their sha-256');
select is((select jsonb_agg(jsonb_build_array(c.criterion_ref_key, c.section_id, c.level) order by c.criterion_ref_key) from grant_review_criteria c
           where c.review_id = (select id from r1)),
  '[["item:-10", null, null], ["item:-11", null, null]]'::jsonb, 'one result to come per published criterion');
select is((select jsonb_agg(jsonb_build_object('payload', j.payload, 'status', j.status, 'client', j.client_id = (select cx from fx)) order by j.id)
           from grant_jobs j where j.kind = 'review_proposal'),
  (select jsonb_build_array(jsonb_build_object('payload', jsonb_build_object('reviewId', id, 'criterionRefKey', 'item:-10', 'sectionId', null), 'status', 'queued', 'client', true),
                            jsonb_build_object('payload', jsonb_build_object('reviewId', id, 'criterionRefKey', 'item:-11', 'sectionId', null), 'status', 'queued', 'client', true))
   from r1),
  'one review_proposal job per criterion');
select is((select jsonb_agg(jsonb_build_array(f.origin, f.code_rule, f.severity, f.kind, f.status, f.section_id = (select sa from fx)) order by f.id)
           from grant_review_findings f where f.review_id = (select id from r1)),
  '[["code", "attachment_missing", "critical", "compliance", "open", null], ["code", "deadline_unknown", "major", "compliance", "open", null],
    ["code", "limit", "critical", "limit", "open", true]]'::jsonb,
  'the code compliance findings are saved, open');
select is((select count(*) from audit_log a where a.action = 'grant_review.request' and a.object_id = (select id from r1)::text), 1::bigint, 'the request is audited');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select pg_temp.request(pg_temp.code())$$, '55000', null, 'a second review while one is running: 55000');
reset role;

-- ---------------------------------------------------------------- a criterion's result (the service role)

create temp table rn as
select pg_temp.run((select id from r1), 'item:-10') as r10, pg_temp.run((select id from r1), 'item:-11') as r11,
       pg_temp.run((select id from r1), 'item:-10', 'refused') as rbad;
grant select on rn to authenticated, service_role;
set local role service_role;
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select rbad from rn)))$$, '22023', null, 'a run that did not answer: 22023');
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r11 from rn)))$$, '22023', null, 'another criterion''s run: 22023');
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-12', (select r10 from rn)))$$, '22023', null, 'a criterion the round does not judge: 22023');
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn),
                   jsonb_build_object('findings', jsonb_build_array(pg_temp.finding((select sa from fx), '{"sentenceIds": [9]}')))))$$, '22023', null,
  'a finding on a sentence the reviewed text does not hold: 22023');
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn),
                   jsonb_build_object('findings', jsonb_build_array(pg_temp.finding((select sa from fx), '{"evidenceRefKeys": ["fact:-999"]}')))))$$, 'GR117', null,
  'a finding citing a source the research does not hold: GR117');
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn), '{"reason": "Its odds are high."}'))$$, 'GR044', null,
  'odds in the reason: GR044');
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn), '{"level": "great"}'))$$, '22023', null,
  'a level that is not one of the four: 22023');
-- delta review M3: the save asks the SQL twin now; a fixture input is current while nothing supersedes it, so it passes as before
select is(pg_temp.dry($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn)))$$), 'none',
  'delta M3: on fixture research the result''s save passes as before');
select lives_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn), jsonb_build_object('findings', jsonb_build_array(
                   pg_temp.finding((select sa from fx), '{"suggestedText": "The company designs and builds soil sensors."}'),
                   pg_temp.finding((select sa from fx), '{"severity": "minor", "kind": "clarity", "sentenceIds": [1], "text": "The opening says little.", "advice": "Name the work."}')))))$$,
  'the first criterion''s result is saved');
reset role;
select is((select r.status from grant_reviews r where r.id = (select id from r1)), 'running', 'the round runs on while a criterion has no result');
set local role service_role;
select throws_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-10', (select r10 from rn)))$$, '22023', null, 'a result saved twice: 22023');
select lives_ok($$select grant_review_save((select id from r1), pg_temp.result('item:-11', (select r11 from rn), jsonb_build_object('weightPoints', 20, 'level', 'partly',
                   'findings', jsonb_build_array(
                     pg_temp.finding((select sb from fx), '{"severity": "human_judgement", "kind": "consistency", "sentenceIds": [1], "evidenceRefKeys": [], "text": "Whether two farms are enough is a choice for the team.", "advice": "Decide how many farms to name."}'),
                     pg_temp.finding((select sb from fx), '{"sentenceIds": [1], "evidenceRefKeys": ["item:-11"], "suggestedText": "The team tests the sensors on two farms in the first year."}')))))$$,
  'the last criterion''s result is saved');
reset role;
select is((select jsonb_agg(jsonb_build_array(c.criterion_ref_key, c.weight_points, c.level, c.points, c.run_id = case c.criterion_ref_key when 'item:-10' then rn.r10 else rn.r11 end)
                            order by c.criterion_ref_key) from grant_review_criteria c, rn where c.review_id = (select id from r1)),
  '[["item:-10", 30, "meets", 30, true], ["item:-11", 20, "partly", 10, true]]'::jsonb, 'each result keeps its weight, level, points and run');
select is((select jsonb_build_object('status', r.status, 'points', r.points, 'possible', r.points_possible, 'notJudged', r.not_judged_points, 'open', r.open_critical_major)
           from grant_reviews r where r.id = (select id from r1)),
  '{"status": "done", "points": 40, "possible": 50, "notJudged": 0, "open": 5}'::jsonb,
  'every job reported: the round is done, its points from the SQL twin, and its open critical and major findings counted');
select is((select jsonb_agg(jsonb_build_array(f.origin, f.criterion_ref_key, f.severity, f.kind, f.sentence_ids, f.suggested_text is not null, f.run_id is not null) order by f.id)
           from grant_review_findings f where f.review_id = (select id from r1) and f.origin = 'model'),
  '[["model", "item:-10", "major", "alignment", [2], true, true], ["model", "item:-10", "minor", "clarity", [1], false, true],
    ["model", "item:-11", "human_judgement", "consistency", [1], false, true], ["model", "item:-11", "major", "alignment", [1], true, true]]'::jsonb,
  'the model''s findings are saved with their criterion and run');
select is(array[pg_temp.told('44444444-4444-4444-4444-444444444444'), pg_temp.told('11111111-1111-1111-1111-111111111111')],
  array['Review round 1 is done: 2 critical, 3 major findings.', 'Review round 1 is done: 2 critical, 3 major findings.'],
  'the requester and the owners and admins are told');
select is((select link from notifications where engine_key like 'grant_review:%' limit 1),
  (select '/clients/' || cx || '/grants/applications/' || ax || '/writing/review' from fx), 'the notice opens the Review page');

-- ---------------------------------------------------------------- people resolve findings (spec §13.6)

create temp table fd as
select (select id from grant_review_findings where review_id = (select id from r1) and code_rule = 'attachment_missing') as attach,
       (select id from grant_review_findings where review_id = (select id from r1) and code_rule = 'deadline_unknown') as deadline,
       (select id from grant_review_findings where review_id = (select id from r1) and code_rule = 'limit') as lim,
       (select id from grant_review_findings where review_id = (select id from r1) and origin = 'model' and kind = 'alignment' and criterion_ref_key = 'item:-10') as align,
       (select id from grant_review_findings where review_id = (select id from r1) and origin = 'model' and kind = 'clarity') as clarity,
       (select id from grant_review_findings where review_id = (select id from r1) and origin = 'model' and kind = 'alignment' and criterion_ref_key = 'item:-11') as align_b;
grant select on fd to authenticated;
set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_finding_set((select attach from fd), 'rejected', 'The letter is on its way.', null)$$, '42501', null, 'unassigned staff: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_finding_set((select attach from fd), 'rejected', 'The letter is not needed for this round.', null)$$, 'GR113', null,
  'staff rejecting a critical finding: GR113');
-- fix round 1 (M6): noting closes a critical finding without a fix too
select throws_ok($$select grant_finding_set((select attach from fd), 'noted', 'The letter is checked by hand with the client.', null)$$, 'GR113', null,
  'staff noting a critical finding: GR113');
select is(pg_temp.refusal($$select grant_finding_set((select deadline from fd), 'noted', 'Too short', null)$$), '22023 note',
  'a note of fewer than 10 characters: 22023 note');
select lives_ok($$select grant_finding_set((select deadline from fd), 'noted', 'The funder confirmed 5 p.m. Eastern by email.', null)$$, 'staff note a major finding with a note');
select is(pg_temp.refusal($$select grant_finding_set((select lim from fd), 'fixed', null, (select va1 from fx))$$), '22023 version',
  'fixed with the version the round reviewed: 22023 version');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.refusal($$select grant_finding_set((select attach from fd), 'rejected', null, null)$$), '22023 note', 'a rejection with no note: 22023 note');
select lives_ok($$select grant_finding_set((select attach from fd), 'rejected', 'The funder waived the letter for small firms.', null)$$,
  'an owner rejects a critical finding with a note');
select throws_ok($$select grant_finding_set((select deadline from fd), 'open', null, null)$$, '22023', null, 'a finding is never set back to open by hand: 22023');
reset role;
select is((select jsonb_agg(jsonb_build_array(f.status, f.status_note, f.status_by) order by f.id) from grant_review_findings f where f.id in ((select attach from fd), (select deadline from fd))),
  '[["rejected", "The funder waived the letter for small firms.", "11111111-1111-1111-1111-111111111111"],
    ["noted", "The funder confirmed 5 p.m. Eastern by email.", "44444444-4444-4444-4444-444444444444"]]'::jsonb,
  'each finding keeps its status, note and who set it');
select is((select count(*) from audit_log a where a.action = 'grant_finding.set'), 2::bigint, 'each change is audited');

-- ---------------------------------------------------------------- "Use this wording" (spec §13.6)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_finding_apply((select clarity from fd), '[]')$$), '22023 no_suggestion', 'a finding with no wording to use: 22023 no_suggestion');
create temp table ap as select grant_finding_apply((select align from fd), '[]') as v;
reset role;
select is((select jsonb_build_object('action', v.action, 'author', v.author_kind, 'run', v.run_id = (select r10 from rn), 'parent', v.parent_version_id = (select va1 from fx),
                                     'ai', v.ai_derived, 'by', v.created_by, 'text', v.body #>> '{paragraphs,0,sentences,1,text}',
                                     'cites', v.body #> '{paragraphs,0,sentences,1,cites}', 'current', s.current_version_id = v.id)
           from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id where v.id = (select v from ap)),
  '{"action": "review_suggestion", "author": "model", "run": true, "parent": true, "ai": true, "by": "44444444-4444-4444-4444-444444444444",
    "text": "The company designs and builds soil sensors.", "cites": ["fact:-1"], "current": true}'::jsonb,
  'the wording is a model version of the run that wrote it, on top of the version reviewed, its sentence keeping its sources');
select is((select jsonb_build_array(f.status, f.fixed_version_id = (select v from ap), f.status_by) from grant_review_findings f where f.id = (select align from fd)),
  '["fixed", true, "44444444-4444-4444-4444-444444444444"]'::jsonb, 'and the finding is fixed by that version');
select is((select count(*) from audit_log a where a.action = 'grant_finding.apply'), 1::bigint, 'the use is audited');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_finding_apply((select align from fd), '[]')$$), '22023 not_open', 'a finding already fixed: 22023 not_open');
select lives_ok($$select grant_finding_set((select lim from fd), 'fixed', null, (select v from ap))$$, 'fixed with a version newer than the one reviewed');
reset role;
-- fix round 1 (M7): Plan saved by hand since the review, so its wording no longer fits the text
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, body, body_hash, word_count,
                                    char_count, ai_derived)
  select v.client_id, v.workspace_id, v.section_id, 2, v.id, v.input_id, 'manual_edit', 'staff', v.body, v.body_hash, v.word_count, v.char_count, false
  from grant_section_versions v where v.id = (select vb1 from fx);
update grant_proposal_sections s set current_version_id = v.id from grant_section_versions v where v.section_id = s.id and s.id = (select sb from fx) and v.version_no = 2;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_finding_apply((select align_b from fd), '[]')$$, '40001', null, '"Use this wording" on a section changed since the review: 40001');
reset role;

-- ---------------------------------------------------------------- the next round (ruling T16-d)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
create temp table r2 as select pg_temp.request(pg_temp.code()) as id;
reset role;
grant select on r2 to authenticated, service_role;
select is((select jsonb_agg(jsonb_build_array(f.code_rule, f.status, f.status_note, f.status_by) order by f.id) from grant_review_findings f where f.review_id = (select id from r2)),
  '[["attachment_missing", "rejected", "The funder waived the letter for small firms.", "11111111-1111-1111-1111-111111111111"],
    ["deadline_unknown", "noted", "The funder confirmed 5 p.m. Eastern by email.", "44444444-4444-4444-4444-444444444444"],
    ["limit", "open", null, null]]'::jsonb,
  'a rejected or noted code finding that recurs keeps its status, note and who set it; a fixed one comes back open');
select is((select array[r.round_no::text, (r.version_ids @> array[(select v from ap)])::text] from grant_reviews r where r.id = (select id from r2)),
  array['2', 'true'], 'round 2 reviews the current versions');

-- a job that fails for good ends its round, and the requester is told
update grant_jobs set status = 'failed', last_error_code = 'lock_expired' where kind = 'review_proposal' and status = 'queued';
select is((select array[r.status, r.error] from grant_reviews r where r.id = (select id from r2)), array['failed', 'lock_expired'], 'a failed job fails its round');
select is(pg_temp.told('44444444-4444-4444-4444-444444444444'), 'Review round 2 could not be finished. Ask for a new review.', 'and the requester is told');

-- ---------------------------------------------------------------- a funder rule that bars AI-written text

update grant_ai_use_rules set superseded_by = pg_temp.rule('no_substantial_ai'), superseded_at = now(), superseded_note = 'Replaced in a test'
  where id = (select allowed from rl);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_finding_apply((select align_b from fd), '[]')$$, 'GR043', null, 'no_substantial_ai: "Use this wording" is refused (GR043)');
create temp table r3 as select pg_temp.request(jsonb_set(pg_temp.code(), '{1,text}', '"Deadline: time unknown. The source says: \"Rolling, until funds run out\""')) as id;
reset role;
grant select on r3 to authenticated, service_role;
select is((select r.scope from grant_reviews r where r.id = (select id from r3)), 'strategy_outline_review_only', 'a review runs under a strict rule, with that scope');
select is((select jsonb_agg(jsonb_build_array(f.code_rule, f.status) order by f.id) from grant_review_findings f where f.review_id = (select id from r3)),
  '[["attachment_missing", "rejected"], ["deadline_unknown", "open"], ["limit", "open"]]'::jsonb,
  'a deadline line whose words changed is a new subject: its note does not carry (the rejection of the same attachment still does)');
create temp table rn3 as select pg_temp.run((select id from r3), 'item:-10') as r10;
grant select on rn3 to service_role;
set local role service_role;
select throws_ok($$select grant_review_save((select id from r3), pg_temp.result('item:-10', (select r10 from rn3), jsonb_build_object('findings', jsonb_build_array(
                   pg_temp.finding((select sa from fx), '{"sentenceIds": [2], "suggestedText": "The company designs and builds soil sensors for farms."}')))))$$, '23514', null,
  'a suggested_text on a review with scope strategy_outline_review_only fails');
select lives_ok($$select grant_review_save((select id from r3), pg_temp.result('item:-10', (select r10 from rn3), jsonb_build_object('findings', jsonb_build_array(
                   pg_temp.finding((select sa from fx))))))$$, 'its advice with no replacement text is saved');
reset role;
select throws_ok($$update grant_review_findings set suggested_text = 'New words for the sentence.' where review_id = (select id from r3)$$, '23514', null,
  'and no replacement text can be added to it later, by any role');

-- ---------------------------------------------------------------- no published rubric (spec §13.2)

update grant_reviews set status = 'failed', error = 'test_set_aside' where id = (select id from r3);
update grant_writer_inputs set packet = '{"packet": {"rubric": {"published": false}}}';
-- fix round 1 (M5): Summary started over by hand: a current version with no words
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count, ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff', '{"paragraphs": []}', repeat('c', 64), 0, 0, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id where s.id = (select sc from fx);
update grant_proposal_sections s set current_version_id = v.id from grant_section_versions v where v.section_id = s.id and s.id = (select sc from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
create temp table r4 as select pg_temp.request('[]') as id;
reset role;
grant select on r4 to authenticated, service_role;
select is((select jsonb_agg(jsonb_build_array(c.criterion_ref_key, c.section_id) order by c.id) from grant_review_criteria c where c.review_id = (select id from r4)),
  (select jsonb_build_array(jsonb_build_array(null, sa), jsonb_build_array(null, sb)) from fx),
  'with no published rubric, one result to come per section with text, in the plan''s order');
select is((select array[(select count(*) from grant_review_criteria c where c.review_id = r4.id and c.section_id = fx.sc), cardinality(x.version_ids)::bigint]
           from r4, fx, grant_reviews x where x.id = r4.id),
  array[0, 3]::bigint[], 'a section whose current version has no words gets no result and no paid call, but its version is still in the round');
select is((select jsonb_agg(j.payload order by j.id) from grant_jobs j where j.kind = 'review_proposal' and j.payload ->> 'reviewId' = (select id from r4)::text),
  (select jsonb_build_array(jsonb_build_object('reviewId', r4.id, 'criterionRefKey', null, 'sectionId', fx.sa),
                            jsonb_build_object('reviewId', r4.id, 'criterionRefKey', null, 'sectionId', fx.sb)) from r4, fx),
  'and one review_proposal job per section');
create function pg_temp.section_run(p_review bigint) returns bigint language sql as $$
  insert into public.grant_writing_runs (client_id, workspace_id, application_id, proposal_id, review_id, section_id, workflow, prompt_version, outcome)
  select fx.cx, fx.wx, fx.ax, fx.px, p_review, fx.sa, 'review', 'review-1', 'ok' from fx
  returning id
$$;
create temp table rn4 as select pg_temp.section_run((select id from r4)) as ra;
grant select on rn4 to service_role;
set local role service_role;
select throws_ok($$select grant_review_save((select id from r4), pg_temp.result(null, (select ra from rn4), jsonb_build_object('sectionId', (select sa from fx), 'weightPoints', 10)))$$,
  '22023', null, 'a section''s result carries no weight: 22023');
select lives_ok($$select grant_review_save((select id from r4), pg_temp.result(null, (select ra from rn4), jsonb_build_object('sectionId', (select sa from fx), 'weightPoints', null)))$$,
  'a section''s result is saved against its instruction, with no weight');
reset role;

-- ---------------------------------------------------------------- research replaced: GR101

update grant_writer_inputs set superseded_at = now();
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select pg_temp.request('[]')$$, 'GR101', null, 'no review on research a newer input replaced: GR101');
reset role;
update grant_writer_inputs set superseded_at = null;

-- fix round 1 (M11): the monthly limit stops the round; the owners and admins who can raise it are told too
update grant_jobs set status = 'failed', last_error_code = 'cap_reached' where kind = 'review_proposal' and status = 'queued' and payload ->> 'reviewId' = (select id from r4)::text;
select is(array[pg_temp.told('44444444-4444-4444-4444-444444444444'), pg_temp.told('11111111-1111-1111-1111-111111111111')],
  array['Review round 4 could not be finished: this month''s AI allowance is used up. An owner or admin can raise it.',
        'Review round 4 could not be finished: this month''s AI allowance is used up. An owner or admin can raise it.'],
  'a round stopped by the monthly limit tells the requester and the client''s owners and admins');

-- ---------------------------------------------------------------- who reads (the five-role read test)

create function pg_temp.seen() returns bigint[] language sql as $$
  select array[(select count(*) from public.grant_reviews where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_review_criteria where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_review_findings where workspace_id = (select wx from fx))]
$$;
grant execute on function pg_temp.seen() to authenticated, anon;
create temp table seen_all as select pg_temp.seen() as n;
grant select on seen_all to authenticated;
select ok((select n[1] > 0 and n[2] > 0 and n[3] > 0 from seen_all), 'the workspace has rounds, results and findings to read');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.seen(), (select n from seen_all), 'an owner reads every round, result and finding of the agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.seen(), (select n from seen_all), 'staff on the workspace read them all');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'staff on another workspace of the client read none of them');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_review_findings$$, '42501', null, 'anonymous reads none');
reset role;

select * from finish();
rollback;

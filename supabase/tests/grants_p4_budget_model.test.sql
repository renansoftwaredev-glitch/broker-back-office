begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(52);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 15 (spec §5.3, §7.1, §12.1): the model's budget proposal behind Phase 3's AI-use gate, asking for one, and
-- ending a request without one. Fixtures (superuser; rolled back): agency 1 with O owner, S staff assigned to client F (funding) and its
-- workspace W, U staff not assigned; funder us:t-p4b and a fixture grant of it; an application at drafting with a fixture input I whose
-- client facts are fact:-1 (matching_funds, $135,000), fact:-2 (desired_amount, $400,000) and fact:-5 (matching_funds past what one line
-- holds), and whose refs are those facts and item:-3 (a budget rule); a proposal P with sections Narrative (current text: sentences 1 and 2)
-- and Other (no text). The funder's AI rules are written as the database owner, as in grants_p4_model_save.test.sql. Runs are written as
-- the owner.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
            ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'X' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t-p4b', 'Test Funder', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'T-P4B', id from grant_funders where funder_key = 'us:t-p4b';
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash, funder_code)
  values ('grants_gov', 'p4-budget-model-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4b', 'posted', 'h1', 'T-P4B');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w, grant_opportunities o where o.source_id = 'p4-budget-model-fixture';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}',
         '{"opportunity": {"awardFloorCents": null, "awardCeilingCents": null},
           "packet": {"client": {"facts": [
             {"id": -1, "claim_type": "verified_fact", "fieldKey": "matching_funds", "value": 13500000, "claim": "Matching funds available: $135,000.00"},
             {"id": -2, "claim_type": "verified_fact", "fieldKey": "desired_amount", "value": 40000000, "claim": "Amount wanted: $400,000.00"},
             {"id": -5, "claim_type": "verified_fact", "fieldKey": "matching_funds", "value": 2000000000, "claim": "Matching funds available: $20,000,000.00"},
             {"id": -6, "claim_type": "verified_fact", "fieldKey": "matching_funds", "value": 1234.5, "claim": "Matching funds available: $12.345"}]}}}',
         repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, v.kind, v.ct, v.k, v.k, repeat('b', 64), v.u from grant_writer_inputs i,
    (values ('fact:-1', 'fact', 'verified_fact', 'fact'), ('fact:-2', 'fact', 'verified_fact', 'fact'), ('fact:-5', 'fact', 'verified_fact', 'fact'), ('fact:-6', 'fact', 'verified_fact', 'fact'),
            ('item:-3', 'item', 'official_requirement', 'fact')) v (k, kind, ct, u);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture' from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, array['fact:-1'] from grant_proposals p,
    (values (1, 'narrative', 'Narrative'), (2, 'other', 'Other')) v (pos, k, t);
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                    ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff',
         '{"paragraphs": [{"sentences": [{"id": 1, "text": "Staff run the outreach.", "kind": "plan", "cites": []},
                                         {"id": 2, "text": "The team travels to each county.", "kind": "plan", "cites": []}]}]}',
         repeat('c', 64), 10, 56, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id where s.position = 1;
update grant_proposal_sections s set current_version_id = v.id from grant_section_versions v where v.section_id = s.id;
-- the funder's notice an AI rule cites: live, public domain, with stored text
insert into grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'funder', id, 'notice', 'P4B AI notice', 'https://example.org/p4b/ai-notice', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests'
  from grant_funders where funder_key = 'us:t-p4b';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('e', 64), 'read', true, '{0}', 'tests', 'live' from grant_knowledge_items where title = 'P4B AI notice';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 90, repeat('f', 64), 'Applicants may use AI tools to prepare any part of this application and stay responsible for it.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'P4B AI notice';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'P4B AI notice';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- S's budget of one period on P, started through the staff writer (S's claims; the writer reads the caller from them)
create function pg_temp.new_budget() returns bigint language sql as $$
  select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
  select public.grant_budget_new((select id from public.grant_proposals), 1);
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
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 1) as s1,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 2) as s2,
       (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.title = 'P4B AI notice') as ks,
       (select id from grant_funders where funder_key = 'us:t-p4b') as fu,
       pg_temp.new_budget() as b1
from grant_proposals p;
grant select on fx to authenticated, service_role;
-- runs: two answered budget runs of P, a refused one, and a section run
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome, error_code)
  select fx.cx, fx.wx, fx.ax, fx.px, v.s, v.w, v.pv, v.o, v.c from fx,
    lateral (values (null::bigint, 'budget', 'budget-1', 'ok', null), (null, 'budget', 'budget-1', 'ok', null), (null, 'budget', 'budget-1', 'refused', 'AI_REFUSED'),
                    (fx.s1, 'section_write', 'write-1', 'ok', null)) v (s, w, pv, o, c);
create temp table rn as
select (select min(id) from grant_writing_runs where workflow = 'budget' and outcome = 'ok') as r1,
       (select max(id) from grant_writing_runs where workflow = 'budget' and outcome = 'ok') as r2,
       (select id from grant_writing_runs where outcome = 'refused') as rbad,
       (select id from grant_writing_runs where workflow = 'section_write') as rsec;
grant select on rn to authenticated, service_role;
-- a proposed line as the build_budget job sends it, with `over` laid on top
create function pg_temp.l(p_over jsonb default '{}') returns jsonb language sql as $$
  select '{"category": "personnel", "period": 1, "description": "Project engineer", "quantityUnit": "months of effort",
           "justification": "The engineer runs the work.", "amountFrom": "client_to_provide", "links": []}'::jsonb || p_over
$$;
create function pg_temp.save(p_lines jsonb, p_run text default 'r1') returns int language plpgsql as $$
declare v int;
begin
  execute format('select public.grant_budget_proposal_save((select b1 from fx), $1, (select %I from rn))', p_run) into v using p_lines;
  return v;
end $$;
-- the rule the gate reads: one approved funder-level rule, as the database owner writes it
create function pg_temp.rule(p_rule text) returns bigint language sql as $$
  insert into public.grant_ai_use_rules (funder_id, rule, item_id, section_id, quote, source_url, approved_at)
  select fx.fu, p_rule, s.item_id, s.id, 'Applicants may use AI tools to prepare any part of this application', 'https://example.org/p4b/ai-notice', now()
  from fx join public.grant_knowledge_sections s on s.id = fx.ks
  returning id
$$;
create function pg_temp.told(p_budget bigint) returns text language sql as $$
  select n.text from public.notifications n where n.engine_key = 'grant_budget_proposal:' || p_budget || ':44444444-4444-4444-4444-444444444444'
$$;
grant execute on function pg_temp.as_user(text), pg_temp.l(jsonb), pg_temp.save(jsonb, text), pg_temp.refusal(text) to authenticated, service_role;

-- ---------------------------------------------------------------- who may call

select is(array[has_function_privilege('service_role', 'public.grant_budget_proposal_save(bigint, jsonb, bigint)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_budget_proposal_save(bigint, jsonb, bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_budget_proposal_save(bigint, jsonb, bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_budget_proposal_end(bigint, bigint, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_budget_proposal_end(bigint, bigint, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_budget_proposal_request(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_budget_proposal_request(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_budget_proposal_request(bigint)', 'execute')],
  array[true, false, false, true, false, true, false, false],
  'the proposal save and the request end are the service role''s only; members ask for a proposal');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_budget_proposal_ended', 'grant_writer_budget_failed')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  array['grant_budget_proposal_ended', 'grant_writer_budget_failed']::text[], 'the SQL helpers exist and no API role calls them');

-- ---------------------------------------------------------------- no rule recorded (not_stated): GR046

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_budget_proposal_request(b1) from fx$$, 'GR046', null, 'no AI rule (not_stated): asking for a proposal is refused (GR046)');
reset role;
set local role service_role;
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l()))$$, 'GR046', null, 'no AI rule (not_stated): the proposal save is refused (GR046)');
reset role;
select is(array[(select count(*) from grant_jobs where kind = 'build_budget'), (select count(*) from grant_budget_lines),
                (select count(*) from grant_budgets where proposal_requested_at is not null)], array[0, 0, 0]::bigint[],
  'a refused request queues nothing, saves nothing and marks nothing');

-- ---------------------------------------------------------------- an approved no_substantial_ai funder rule: GR043

create temp table rl as select pg_temp.rule('no_substantial_ai') as strict;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_budget_proposal_request(b1) from fx$$, 'GR043', null, 'no_substantial_ai: asking for a proposal is refused (GR043)');
reset role;
set local role service_role;
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l()))$$, 'GR043', null, 'no_substantial_ai: the proposal save is refused (GR043)');
reset role;

-- ---------------------------------------------------------------- the rule replaced by an approved allowed one: the request

update grant_ai_use_rules set superseded_by = pg_temp.rule('allowed'), superseded_at = now(), superseded_note = 'Replaced in a test'
  where id = (select strict from rl);
set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_budget_proposal_request(b1) from fx$$, '42501', null, 'unassigned staff cannot ask: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_budget_proposal_request(b1) from fx$$, 'allowed: assigned staff ask for a proposal');
reset role;
select is((select jsonb_agg(jsonb_build_object('payload', j.payload, 'status', j.status, 'client', j.client_id = (select cx from fx), 'dedupe', j.dedupe_key))
           from grant_jobs j where j.kind = 'build_budget'),
  (select jsonb_build_array(jsonb_build_object('payload', jsonb_build_object('proposalId', px, 'budgetId', b1), 'status', 'queued', 'client', true,
                                               'dedupe', null)) from fx),
  'one build_budget job, its payload the proposal''s and budget''s ids only');
select is((select array[b.proposal_requested_by::text, (b.proposal_requested_at is not null)::text,
                        (select count(*) from audit_log a where a.action = 'grant_budget.proposal_request' and a.object_id = b.id::text)::text]
           from grant_budgets b where b.id = (select b1 from fx)),
  array['44444444-4444-4444-4444-444444444444', 'true', '1'], 'the budget is marked asked by the requester, and the request is audited');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_budget_proposal_request(b1) from fx$$, '55000', null, 'a second request while one is open: 55000');
reset role;

-- ---------------------------------------------------------------- the save: refusals

set local role service_role;
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l()), 'rbad')$$, '22023', null, 'a run that did not answer: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l()), 'rsec')$$, '22023', null, 'a section''s run: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"amountFrom": {"factKey": "fact:-999"}}')))$$, 'GR117', null,
  'an amountFrom fact key the input does not hold: GR117');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"amountFrom": {"factKey": "item:-3"}}')))$$, '22023', null,
  'an amountFrom key that is not a client fact: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"amountCents": 500000}')))$$, '22023', null, 'a line with an amount of its own: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"amountFrom": {"factKey": "fact:-1", "amountCents": 1}}')))$$, '22023', null,
  'an amount beside the fact key: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"justification": "Each set costs $2,500."}')))$$, '22023', null,
  'an amount written in a line''s words: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"period": 2}')))$$, '22023', null, 'a period the budget does not have: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"category": "lunch"}')))$$, '22023', null, 'a category that is not a budget category: 22023');
select throws_ok($$select pg_temp.save('[]')$$, '22023', null, 'no line: 22023');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l('{"justification": "This line guarantees the award."}')))$$, 'GR044', null,
  'a promise in a line''s words: GR044');
reset role;
select is((select count(*) from grant_budget_lines), 0::bigint, 'no refused save wrote a line');

-- ---------------------------------------------------------------- the save

set local role service_role;
select is(pg_temp.save(jsonb_build_array(
  pg_temp.l('{"category": "equipment", "description": "Cost share from the matching funds", "quantityUnit": "lump sum", "amountFrom": {"factKey": "fact:-1"}}'),
  pg_temp.l('{"description": "The same fact named again", "amountFrom": {"factKey": "fact:-1"}}'),
  pg_temp.l('{"description": "The amount wanted is not a line", "amountFrom": {"factKey": "fact:-2"}}'),
  pg_temp.l('{"description": "Matching funds past what a line holds", "amountFrom": {"factKey": "fact:-5"}}'),
  pg_temp.l('{"description": "Matching funds that are not a number", "amountFrom": {"factKey": "fact:-6"}}'),
  pg_temp.l(jsonb_build_object('category', 'travel', 'description', 'Site visits', 'quantityUnit', null, 'justification', null,
            'links', jsonb_build_array(jsonb_build_object('sectionId', (select s1 from fx), 'sentenceId', 2),
                                       jsonb_build_object('sectionId', (select s1 from fx), 'sentenceId', 9),
                                       jsonb_build_object('sectionId', (select s2 from fx), 'sentenceId', 1))))
)), 6, 'the proposal saves its six lines');
reset role;
-- ruling T15-a: no proposed line has a quantity; fix round 1 (M3): a matching_funds value that is not a whole number is not copied
select is((select jsonb_agg(jsonb_build_object('pos', l.position, 'category', l.category, 'q', l.quantity_hundredths, 'u', l.unit_cost_cents,
                                               'amount', l.amount_cents, 'source', l.funding_source, 'basis', l.basis_kind, 'ref', l.basis_ref_key,
                                               'unit', l.quantity_unit) order by l.position)
           from grant_budget_lines l where l.budget_id = (select b1 from fx)),
  '[{"pos": 1, "category": "equipment", "q": 100, "u": 13500000, "amount": 13500000, "source": "cost_share", "basis": "fact", "ref": "fact:-1", "unit": "lump sum"},
    {"pos": 2, "category": "personnel", "q": null, "u": null, "amount": null, "source": "request", "basis": "client_to_provide", "ref": null, "unit": "months of effort"},
    {"pos": 3, "category": "personnel", "q": null, "u": null, "amount": null, "source": "request", "basis": "client_to_provide", "ref": null, "unit": "months of effort"},
    {"pos": 4, "category": "personnel", "q": null, "u": null, "amount": null, "source": "request", "basis": "client_to_provide", "ref": null, "unit": "months of effort"},
    {"pos": 5, "category": "personnel", "q": null, "u": null, "amount": null, "source": "request", "basis": "client_to_provide", "ref": null, "unit": "months of effort"},
    {"pos": 6, "category": "travel", "q": null, "u": null, "amount": null, "source": "request", "basis": "client_to_provide", "ref": null, "unit": null}]'::jsonb,
  'only the first line naming the matching funds fact gets its amount, as a cost-share line; every other line is for the client to provide, with no quantity');
select is((select array[count(*) filter (where l.author_kind = 'model'), count(*) filter (where l.run_id = (select r1 from rn)),
                        count(*) filter (where l.created_by = '44444444-4444-4444-4444-444444444444')]
           from grant_budget_lines l), array[6, 6, 6]::bigint[], 'every line is the model''s, of its run, made for the person who asked');
select is((select jsonb_agg(jsonb_build_array(l.position, k.section_id = (select s1 from fx), k.sentence_id) order by l.position)
           from grant_budget_links k join grant_budget_lines l on l.id = k.line_id),
  '[[6, true, 2]]'::jsonb, 'only the link to a sentence of a section''s current text is kept');
select is((select array[(b.proposal_requested_at is null)::text, coalesce(b.proposal_error, 'none'), b.status] from grant_budgets b where b.id = (select b1 from fx)),
  array['true', 'none', 'draft'], 'the request is over and the budget is a draft');
select is(pg_temp.told((select b1 from fx)), 'A budget structure is ready. Fill in the amounts marked for the client.', 'the requester is told');
select is((select link from notifications where engine_key like 'grant_budget_proposal:%'),
  (select '/clients/' || cx || '/grants/applications/' || ax || '/writing/budget' from fx), 'the notice opens the Budget page');
set local role service_role;
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.l()), 'r2')$$, '40001', null, 'a budget that has lines: 40001');
reset role;

-- fix round 1 (I2): a person's save of a proposed line makes it theirs, with the unit they give (set, changed or cleared: a line is
-- replaced whole)
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_budget_line_save(b1, jsonb_build_object('id', l.id, 'updatedAt', l.updated_at, 'period', 1, 'category', 'personnel',
                                                'description', 'Project engineer', 'quantityUnit', ' hours ', 'quantityHundredths', 104000,
                                                'unitCostCents', 4500, 'fundingSource', 'request', 'basisKind', 'staff_entry'))
                 from fx, grant_budget_lines l where l.position = 2$$, 'staff fill in a proposed line''s amount and change its unit');
select lives_ok($$select grant_budget_line_save(b1, jsonb_build_object('id', l.id, 'updatedAt', l.updated_at, 'period', 1, 'category', 'personnel',
                                                'description', 'Project engineer', 'fundingSource', 'request', 'basisKind', 'client_to_provide'))
                 from fx, grant_budget_lines l where l.position = 3$$, 'staff save a proposed line with no unit');
select lives_ok($$select grant_budget_line_save(b1, '{"period": 1, "category": "travel", "description": "Mileage", "quantityUnit": "miles",
                                                      "fundingSource": "request", "basisKind": "client_to_provide"}') from fx$$,
  'staff add a line counted in a unit of their own');
select is(pg_temp.refusal($$select grant_budget_line_save(b1, jsonb_build_object('period', 1, 'category', 'travel', 'description', 'Mileage',
                                                          'quantityUnit', repeat('x', 101), 'fundingSource', 'request', 'basisKind', 'client_to_provide')) from fx$$),
  '22023 quantityUnit', 'a unit of more than 100 characters: 22023 quantityUnit');
select is(pg_temp.refusal('select grant_budget_proposal_request(b1) from fx'), '22023 has_lines', 'a proposal for a budget that has lines: 22023 has_lines');
reset role;
select is((select jsonb_agg(jsonb_build_array(l.author_kind, coalesce(l.run_id::text, 'none'), l.quantity_unit, l.amount_cents) order by l.position)
           from grant_budget_lines l where l.position in (2, 3, 7)),
  '[["staff", "none", "hours", 4680000], ["staff", "none", null, null], ["staff", "none", "miles", null]]'::jsonb,
  'each saved line is staff''s, of no run, with the unit given (trimmed) or none, and its amount worked out');
-- Task 23 fix round 1 (ruling T23-b): a proposed line is AI-derived for good; only a line a person adds is not
select is((select jsonb_agg(jsonb_build_array(l.position, l.ai_derived) order by l.position) from grant_budget_lines l where l.budget_id = (select b1 from fx)),
  '[[1, true], [2, true], [3, true], [4, true], [5, true], [6, true], [7, false]]'::jsonb,
  'a proposed line stays AI-derived through a person''s save; the line a person added is not');
select throws_ok($$update grant_budget_lines set ai_derived = false, author_kind = 'model', run_id = (select r1 from rn) where position = 7$$, '23514', null,
  'a model line is always AI-derived, the database owner''s write too');

-- ---------------------------------------------------------------- a new budget, ended without a proposal

create temp table b2 as select pg_temp.new_budget() as id;
grant select on b2 to authenticated, service_role;
set local role service_role;
select throws_ok($$select grant_budget_proposal_save((select id from b2), jsonb_build_array(pg_temp.l()), (select r1 from rn))$$, '22023', null,
  'a run whose lines are saved already: 22023');
-- ruling T15-a: a proposed line carries no quantity
select throws_ok($$select grant_budget_proposal_save((select id from b2), jsonb_build_array(pg_temp.l('{"quantityHundredths": 1200}')), (select r2 from rn))$$,
  '22023', null, 'a proposed line with a quantity: 22023');
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_budget_proposal_request((select id from b2))$$, 'staff ask again on the new budget');
reset role;
set local role service_role;
select throws_ok($$select grant_budget_proposal_end((select cx from fx), (select id from b2), 'lunch')$$, '22023', null, 'another end: 22023');
select lives_ok($$select grant_budget_proposal_end((select cx from fx), (select id from b2), 'cap_reached')$$, 'the job ends the request at the limit');
reset role;
select is((select array[(b.proposal_requested_at is null)::text, b.proposal_error] from grant_budgets b where b.id = (select id from b2)),
  array['true', 'cap_reached'], 'the request is over, and says why');
select is(pg_temp.told((select id from b2)),
  'A budget structure could not be proposed: this month''s AI allowance is used up. An owner or admin can raise it.', 'the requester is told what to do next');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_budget_proposal_request((select id from b2))$$, 'staff ask once more');
reset role;
update grant_jobs set status = 'failed', last_error_code = 'lock_expired' where kind = 'build_budget' and status = 'queued';
select is((select array[(b.proposal_requested_at is null)::text, b.proposal_error] from grant_budgets b where b.id = (select id from b2)),
  array['true', 'failed'], 'a job that failed for good ends its request');
select is(pg_temp.told((select id from b2)), 'A budget structure could not be proposed. Open the budget to try again, or add the lines by hand.',
  'and the requester is told');

-- ---------------------------------------------------------------- research replaced: GR101

update grant_writer_inputs set superseded_at = now();
set local role service_role;
select throws_ok($$select grant_budget_proposal_save((select id from b2), jsonb_build_array(pg_temp.l()), (select r2 from rn))$$, 'GR101', null,
  'research replaced since: GR101');
reset role;
select is((select count(*) from grant_budget_lines where budget_id = (select id from b2)), 0::bigint, 'nothing saved on the new budget');

select * from finish();
rollback;

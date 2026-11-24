begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(73);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 14 (spec §5.3, §12; ruling T9-a): budgets, lines in integer cents, links to the narrative, the totals view and
-- the five budget writers. Fixtures (superuser; rolled back): agency 1 with O owner, S1 and S2 staff assigned to client F (funding), U
-- staff not assigned; companies X and Y of F, workspace Wx (S1) and Wy (S2); on a fixture grant an application in each at drafting, each
-- with a fixture input (Ix states the award range of the case table below, Iy states none) whose refs are fact:-1 (a client fact), item:-2 (a
-- budget rule, official) and item:-3 (a pattern), and a proposal (Px, Py) with one section whose current version has sentences 1 and 2.
-- Agency 2: O2 owner of client G. P: signed in, member of no agency (the nearest a partner comes).
--
-- The literal tagged budget is the shared case table: tests/unit/grants/writer/budget.test.ts reads it and runs lineAmountCents, totalsOf and
-- checkBudget on it, so the generated column, the view and grant_budget_confirm are tested on exactly the cases the TypeScript halves are.
-- A budget case's "confirm" is what grant_budget_confirm says (ok, GR107 or GR108) with every line linked to the narrative.
create temp table bc as select $budget${
  "amounts": [
    {"name": "2.5 units at $19.99", "quantityHundredths": 250, "unitCostCents": 1999, "amountCents": 4998},
    {"name": "25% effort on $80,000", "quantityHundredths": 25, "unitCostCents": 8000000, "amountCents": 2000000},
    {"name": "half a cent rounds up", "quantityHundredths": 1, "unitCostCents": 50, "amountCents": 1},
    {"name": "under half a cent rounds down", "quantityHundredths": 1, "unitCostCents": 49, "amountCents": 0},
    {"name": "1.5 units at 33 cents is 49.5 cents, half up to 50", "quantityHundredths": 150, "unitCostCents": 33, "amountCents": 50},
    {"name": "no quantity", "quantityHundredths": 0, "unitCostCents": 123456, "amountCents": 0},
    {"name": "a line past what a float multiplies exactly (the float formula gives one cent less)", "quantityHundredths": 99999950, "unitCostCents": 999999997, "amountCents": 999999497000002},
    {"name": "the largest line", "quantityHundredths": 100000000, "unitCostCents": 1000000000, "amountCents": 1000000000000000}
  ],
  "range": {"floorCents": 10000000, "ceilingCents": 50000000},
  "budgets": [
    {"name": "two periods within the stated range", "range": true, "periods": 2, "lines": [
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 6000000, "fundingSource": "request", "basisKind": "fact", "basisRefKey": "fact:-1"},
       {"period": 1, "category": "personnel", "quantityHundredths": 25, "unitCostCents": 8000000, "fundingSource": "request", "basisKind": "staff_entry"},
       {"period": 1, "category": "travel", "quantityHundredths": 250, "unitCostCents": 1999, "fundingSource": "cost_share", "basisKind": "staff_entry"},
       {"period": 2, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 6000000, "fundingSource": "request", "basisKind": "fact", "basisRefKey": "fact:-1"},
       {"period": 2, "category": "indirect", "quantityHundredths": 100, "unitCostCents": 1200000, "fundingSource": "request", "basisKind": "quote", "basisRefKey": "item:-2", "indirectBaseCategories": ["personnel"], "indirectRateBp": 1000}],
     "totals": [
       {"period": 1, "category": "personnel", "fundingSource": "request", "amountCents": 8000000},
       {"period": 1, "category": "travel", "fundingSource": "cost_share", "amountCents": 4998},
       {"period": 2, "category": "personnel", "fundingSource": "request", "amountCents": 6000000},
       {"period": 2, "category": "indirect", "fundingSource": "request", "amountCents": 1200000}],
     "confirm": "ok"},
    {"name": "a line for the client to provide", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 20000000, "fundingSource": "request", "basisKind": "staff_entry"},
       {"period": 1, "category": "equipment", "quantityHundredths": null, "unitCostCents": null, "fundingSource": "request", "basisKind": "client_to_provide"}],
     "totals": [{"period": 1, "category": "personnel", "fundingSource": "request", "amountCents": 20000000}],
     "confirm": "GR107"},
    {"name": "an amount marked for the client to provide", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 20000000, "fundingSource": "request", "basisKind": "client_to_provide"}],
     "totals": [{"period": 1, "category": "personnel", "fundingSource": "request", "amountCents": 20000000}],
     "confirm": "GR107"},
    {"name": "an indirect line with no rate source still needs its amount", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 20000000, "fundingSource": "request", "basisKind": "staff_entry"},
       {"period": 1, "category": "indirect", "quantityHundredths": null, "unitCostCents": null, "fundingSource": "request", "basisKind": "staff_entry", "indirectBaseCategories": ["personnel"]}],
     "totals": [{"period": 1, "category": "personnel", "fundingSource": "request", "amountCents": 20000000}],
     "confirm": "GR107"},
    {"name": "an indirect line with its amount but no rate source", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 20000000, "fundingSource": "request", "basisKind": "staff_entry"},
       {"period": 1, "category": "indirect", "quantityHundredths": 100, "unitCostCents": 2000000, "fundingSource": "request", "basisKind": "staff_entry", "indirectBaseCategories": ["personnel"]}],
     "totals": [
       {"period": 1, "category": "personnel", "fundingSource": "request", "amountCents": 20000000},
       {"period": 1, "category": "indirect", "fundingSource": "request", "amountCents": 2000000}],
     "confirm": "ok"},
    {"name": "a total request above the ceiling", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "equipment", "quantityHundredths": 200, "unitCostCents": 30000000, "fundingSource": "request", "basisKind": "staff_entry"}],
     "totals": [{"period": 1, "category": "equipment", "fundingSource": "request", "amountCents": 60000000}],
     "confirm": "GR108"},
    {"name": "a total request below the floor", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "supplies", "quantityHundredths": 100, "unitCostCents": 5000000, "fundingSource": "request", "basisKind": "staff_entry"}],
     "totals": [{"period": 1, "category": "supplies", "fundingSource": "request", "amountCents": 5000000}],
     "confirm": "GR108"},
    {"name": "cost share is not part of the request", "range": true, "periods": 1, "lines": [
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 12000000, "fundingSource": "request", "basisKind": "staff_entry"},
       {"period": 1, "category": "personnel", "quantityHundredths": 100, "unitCostCents": 45000000, "fundingSource": "cost_share", "basisKind": "staff_entry"}],
     "totals": [
       {"period": 1, "category": "personnel", "fundingSource": "request", "amountCents": 12000000},
       {"period": 1, "category": "personnel", "fundingSource": "cost_share", "amountCents": 45000000}],
     "confirm": "ok"},
    {"name": "no stated range, so no range check", "range": false, "periods": 1, "lines": [
       {"period": 1, "category": "equipment", "quantityHundredths": 200, "unitCostCents": 30000000, "fundingSource": "request", "basisKind": "staff_entry"}],
     "totals": [{"period": 1, "category": "equipment", "fundingSource": "request", "amountCents": 60000000}],
     "confirm": "ok"}
  ]
}$budget$::jsonb as j;
grant select on bc to authenticated, service_role;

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
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-budget-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/1', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name in ('X', 'Y') and o.source_id = 'p4-budget-fixture'; -- only this test's grant: an integration run may leave seeded ones
-- Ix states the award range of the case table; Iy states none
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}',
         jsonb_build_object('opportunity', case when k.name = 'X'
           then jsonb_build_object('awardFloorCents', bc.j #> '{range,floorCents}', 'awardCeilingCents', bc.j #> '{range,ceilingCents}')
           else '{"awardFloorCents": null, "awardCeilingCents": null}'::jsonb end),
         repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id, bc;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, v.kind, v.ct, v.k, v.k, repeat('b', 64), v.u
  from grant_writer_inputs i,
    (values ('fact:-1', 'fact', 'verified_fact', 'fact'), ('item:-2', 'item', 'official_requirement', 'fact'),
            ('item:-3', 'item', 'historical_pattern', 'basis_only')) v (k, kind, ct, u);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture' from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys)
  select p.client_id, p.workspace_id, p.id, 1, 'budget-justification', 'Budget justification', array['fact:-1'] from grant_proposals p;
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                    ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff',
         '{"paragraphs": [{"sentences": [{"id": 1, "text": "Staff run the outreach.", "kind": "plan", "cites": []},
                                         {"id": 2, "text": "The team travels to each county.", "kind": "plan", "cites": []}]}]}',
         repeat('c', 64), 10, 56, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id;
update grant_proposal_sections s set current_version_id = v.id from grant_section_versions v where v.section_id = s.id;
-- Px's plan is confirmed, so its staff save its section (the budget cites below)
update grant_proposals p set plan_confirmed_at = now(), plan_confirmed_by = '44444444-4444-4444-4444-444444444444', plan_hash = repeat('d', 64)
  from grant_workspaces w join companies k on k.id = w.company_id where w.id = p.workspace_id and k.name = 'X';

create temp table fx as
with p as (
  select max(p.id) filter (where k.name = 'X') as px, max(p.id) filter (where k.name = 'Y') as py,
         max(p.input_id) filter (where k.name = 'X') as ix, max(p.workspace_id) filter (where k.name = 'X') as wx
  from grant_proposals p join grant_workspaces w on w.id = p.workspace_id join companies k on k.id = w.company_id)
select p.*, (select s.id from grant_proposal_sections s where s.proposal_id = p.px) as sx,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.py) as sy
from p;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- A line of the case table as grant_budget_line_save takes it.
create function pg_temp.line(p jsonb) returns jsonb language sql as $$ select p || '{"description": "A line of the budget"}' $$;
-- Runs one budget case as the staff of its workspace: a new budget, its lines, each linked to sentence 1 of the section, then the
-- confirmation. Gives what the confirmation said and the budget's totals as the view gives them.
create function pg_temp.run_budget(p_case jsonb) returns jsonb language plpgsql as $$
declare
  v_range boolean := (p_case ->> 'range')::boolean;
  v_b bigint;
  v_l bigint;
  v_line jsonb;
  v_got text := 'ok';
begin
  perform pg_temp.as_user(case when v_range then '44444444-4444-4444-4444-444444444444' else '66666666-6666-6666-6666-666666666666' end);
  v_b := public.grant_budget_new((select case when v_range then px else py end from fx), (p_case ->> 'periods')::int);
  for v_line in select e from jsonb_array_elements(p_case -> 'lines') e loop
    v_l := public.grant_budget_line_save(v_b, pg_temp.line(v_line));
    perform public.grant_budget_link_set(v_l, jsonb_build_array(jsonb_build_object('sectionId', (select case when v_range then sx else sy end from fx), 'sentenceId', 1)));
  end loop;
  begin
    perform public.grant_budget_confirm(v_b, '[]');
  exception when others then
    v_got := sqlstate;
  end;
  return jsonb_build_object('confirm', v_got, 'totals', coalesce((
    select jsonb_agg(jsonb_build_object('period', t.period, 'category', t.category, 'fundingSource', t.funding_source, 'amountCents', t.amount_cents)
                     order by t.period, array_position(array['personnel', 'fringe', 'travel', 'equipment', 'supplies', 'contractual', 'construction',
                                                             'other_direct', 'indirect'], t.category), t.funding_source desc)
    from public.grant_budget_totals t where t.budget_id = v_b), '[]'));
end $$;
-- Fix round 1 (review M4): what a call is refused with, its SQLSTATE and its hint (the field or rule the budget writers name), or none.
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ':' || v_hint;
end $$;
grant execute on function pg_temp.as_user(text), pg_temp.line(jsonb), pg_temp.run_budget(jsonb), pg_temp.refusal(text) to authenticated, service_role;
-- delta review M3: p_sql run and rolled back: 'none' when it passes, else as pg_temp.refusal (nothing it writes is kept)
create function pg_temp.dry(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  raise exception 'dry run' using errcode = 'P0001', hint = 'dry_run';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return case when v_hint = 'dry_run' then 'none' else sqlstate || ':' || v_hint end;
end $$;
grant execute on function pg_temp.dry(text) to authenticated, service_role;

-- ---------------------------------------------------------------- the tables, the view and their functions

select is((select array_agg(c.relrowsecurity order by c.relname) from pg_class c
           where c.oid in ('public.grant_budgets'::regclass, 'public.grant_budget_lines'::regclass, 'public.grant_budget_links'::regclass)),
  array[true, true, true], 'row-level security is on for the three tables');
select is(array(select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
                where table_schema = 'public' and table_name in ('grant_budgets', 'grant_budget_lines', 'grant_budget_links', 'grant_budget_totals')
                  and grantee in ('anon', 'authenticated', 'service_role') order by 1),
  array['grant_budget_lines:authenticated:SELECT', 'grant_budget_lines:service_role:SELECT', 'grant_budget_links:authenticated:SELECT',
        'grant_budget_links:service_role:SELECT', 'grant_budget_totals:authenticated:SELECT', 'grant_budget_totals:service_role:SELECT',
        'grant_budgets:authenticated:SELECT', 'grant_budgets:service_role:SELECT'],
  'members and the service role may only select, the totals view included');
select is((select c.reloptions from pg_class c where c.oid = 'public.grant_budget_totals'::regclass), array['security_invoker=true'],
  'the totals view reads the lines as the caller, through their row-level security');
select is(array(select has_function_privilege(r, 'public.' || f, 'execute')
                from unnest(array['authenticated', 'anon', 'service_role']) with ordinality x (r, n),
                     unnest(array['grant_budget_new(bigint, int)', 'grant_budget_line_save(bigint, jsonb)', 'grant_budget_line_remove(bigint)',
                                  'grant_budget_link_set(bigint, jsonb)', 'grant_budget_confirm(bigint, jsonb)']) with ordinality y (f, m)
                order by x.n, y.m),
  array[true, true, true, true, true, false, false, false, false, false, false, false, false, false, false],
  'members execute the five writers; anonymous and the service role do not');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_budget_int', 'grant_budget_open', 'grant_section_cites_budget_line_check')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  array['grant_budget_int', 'grant_budget_open', 'grant_section_cites_budget_line_check']::text[], 'the SQL helpers exist and no API role calls them');
select is((select array_agg(c.conname::text || ':' || pg_get_constraintdef(c.oid) order by c.conname) from pg_constraint c
           where c.conrelid = 'public.grant_section_cites'::regclass and pg_get_constraintdef(c.oid) like '%budget_line_id%'),
  array['grant_section_cites_budget_line_fkey:FOREIGN KEY (workspace_id, budget_line_id) REFERENCES grant_budget_lines(workspace_id, id) ON DELETE CASCADE',
        'grant_section_cites_one_source_check:CHECK ((num_nonnulls(ref_key, budget_line_id) = 1))'],
  'T9-a: a cite''s budget line has its key (a removed line takes its cites, T9-b) and no null check holds it');

-- ---------------------------------------------------------------- the shared case table

-- the generated column, on lines written straight into a budget of Py that is not current
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods, current)
  select p.client_id, p.workspace_id, p.id, 99, p.input_id, 1, false from grant_proposals p where p.id = (select py from fx);
insert into grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_hundredths, unit_cost_cents,
                                funding_source, basis_kind)
  select b.client_id, b.workspace_id, b.id, a.n, 1, 'supplies', a.v ->> 'name', (a.v ->> 'quantityHundredths')::bigint, (a.v ->> 'unitCostCents')::bigint,
         'request', 'staff_entry'
  from grant_budgets b, bc, jsonb_array_elements(bc.j -> 'amounts') with ordinality a (v, n) where b.version_no = 99;
select is((select jsonb_agg(l.description) from grant_budget_lines l join grant_budgets b on b.id = l.budget_id and b.version_no = 99, bc,
             jsonb_array_elements(bc.j -> 'amounts') a where a ->> 'name' = l.description and l.amount_cents <> (a ->> 'amountCents')::bigint), null,
  'amount_cents is (quantity_hundredths * unit_cost_cents + 50) / 100 on every amount case, as lineAmountCents gives it');
select is((select count(*) from grant_budget_lines l join grant_budgets b on b.id = l.budget_id where b.version_no = 99), 8::bigint, 'on all eight of them');

create temp table runs (name text, n int, got jsonb, want jsonb);
grant insert, select on runs to authenticated;
set local role authenticated;
insert into runs select c ->> 'name', c.n::int, pg_temp.run_budget(c), c from bc, jsonb_array_elements(bc.j -> 'budgets') with ordinality c (c, n) order by c.n;
reset role;
select is((select jsonb_agg(r.name || ': ' || (r.got ->> 'confirm') order by r.n) from runs r where r.got ->> 'confirm' <> r.want ->> 'confirm'), null,
  'grant_budget_confirm says what each budget case says: GR107 for a line with no amount or for the client to provide, GR108 outside a stated range, none without one');
select is((select jsonb_agg(r.name order by r.n) from runs r where r.got -> 'totals' <> r.want -> 'totals'), null,
  'grant_budget_totals gives each budget case''s totals per period, category and funding source');
select is((select count(*) from runs), 9::bigint, 'on all nine budget cases');
select is((select array_agg(b.version_no order by b.version_no) from grant_budgets b where b.proposal_id = (select px from fx) and b.current), array[8],
  'each new budget is the proposal''s one current budget, numbered on from the last');

-- ---------------------------------------------------------------- new budgets

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_budget_new((select px from fx), 0)$$), '22023:periods', 'a budget of no period: 22023, periods');
select is(pg_temp.refusal($$select grant_budget_new((select px from fx), 11)$$), '22023:periods', 'a budget of 11 periods: 22023, periods (BUDGET_PERIODS_MAX)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_budget_new((select px from fx), 2)$$, '42501', null, 'staff on another workspace of the client: 42501');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_budget_new((select px from fx), 2)$$, '42501', null, 'unassigned staff of the agency: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
create temp table b1 as select grant_budget_new((select px from fx), 2) as id;
reset role;
select is((select array[b.periods::text, b.status, b.current::text, (b.input_id = (select ix from fx))::text, b.created_by::text] from grant_budgets b
           where b.id = (select id from b1)),
  array['2', 'draft', 'true', 'true', '44444444-4444-4444-4444-444444444444'], 'assigned staff start a budget of two periods on the proposal''s research');
grant select on b1 to authenticated;

-- ---------------------------------------------------------------- lines

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "personnel", "quantityHundredths": 100,
  "unitCostCents": 6000000, "fundingSource": "request", "basisKind": "fact", "basisRefKey": "fact:-999"}'))$$, 'GR117', null,
  'a basis that is not a ref of the budget''s research: GR117');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "personnel", "quantityHundredths": 100,
  "unitCostCents": 6000000, "fundingSource": "request", "basisKind": "fact", "basisRefKey": "item:-2"}'))$$), '22023:basis_fact',
  'a fact basis that is not a client fact: 22023, basis_fact');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "indirect", "quantityHundredths": 100,
  "unitCostCents": 600000, "fundingSource": "request", "basisKind": "quote", "basisRefKey": "item:-3", "indirectRateBp": 1000}'))$$), '22023:basis_quote',
  'a quote basis that is a pattern, not a rule the funder states: 22023, basis_quote');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "personnel", "fundingSource": "request",
  "basisKind": "fact"}'))$$), '22023:basis_ref', 'a fact basis with no ref: 22023, basis_ref');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 3, "category": "travel", "fundingSource": "request",
  "basisKind": "staff_entry"}'))$$), '22023:period', 'a period past the budget''s two: 22023, period');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "travel", "fundingSource": "request",
  "basisKind": "staff_entry", "indirectRateBp": 1000}'))$$), '22023:indirect_only', 'an indirect rate on a line that is not indirect: 22023, indirect_only');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "indirect", "fundingSource": "request",
  "basisKind": "staff_entry", "indirectBaseCategories": ["travel", "travel"]}'))$$), '22023:indirect_base', 'a base category named twice: 22023, indirect_base');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "travel", "quantityHundredths": 2.5,
  "unitCostCents": 100, "fundingSource": "request", "basisKind": "staff_entry"}'))$$), '22023:quantityHundredths', 'a quantity that is not whole hundredths: 22023, quantityHundredths');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "travel", "quantityHundredths": -100,
  "unitCostCents": 100, "fundingSource": "request", "basisKind": "staff_entry"}'))$$), '22023:quantityHundredths', 'a negative quantity: 22023, quantityHundredths');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "travel", "fundingSource": "request",
  "basisKind": "staff_entry", "amountCents": 100}'))$$), '22023:form', 'an amount given by hand (it is worked out, never written): 22023, form');
select throws_ok($$select grant_budget_line_save((select id from b1), '{"period": 1, "category": "travel", "fundingSource": "request",
  "basisKind": "staff_entry", "description": "Travel guaranteed to win"}')$$, 'GR044', null, 'a description with a promise: GR044');
create temp table l1 as select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 1, "category": "personnel", "quantityHundredths": 100,
  "unitCostCents": 12000000, "fundingSource": "request", "basisKind": "fact", "basisRefKey": "fact:-1", "justification": "One coordinator for the year."}')) as id;
reset role;
select is((select array[l.amount_cents::text, l.author_kind, l.position::text, l.justification, l.basis_ref_key] from grant_budget_lines l where l.id = (select id from l1)),
  array['12000000', 'staff', '1', 'One coordinator for the year.', 'fact:-1'], 'assigned staff add a line, its amount worked out in SQL');
grant select on l1 to authenticated;

-- ---------------------------------------------------------------- links and confirmation

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_budget_confirm((select id from b1), '[]')$$), '22023:note_missing',
  'a line the narrative does not explain, with no note: 22023, note_missing');
select is(pg_temp.refusal($$select grant_budget_confirm((select id from b1), jsonb_build_array(jsonb_build_object('lineId', (select id from l1), 'note', 'Too short')))$$),
  '22023:notes', 'a note under 10 characters: 22023, notes');
select is(pg_temp.refusal($$select grant_budget_link_set((select id from l1), jsonb_build_array(jsonb_build_object('sectionId', (select sx from fx), 'sentenceId', 9)))$$),
  '22023:link_sentence', 'a link to a sentence the section''s current text does not have: 22023, link_sentence');
select is(pg_temp.refusal($$select grant_budget_link_set((select id from l1), jsonb_build_array(jsonb_build_object('sectionId', (select sy from fx), 'sentenceId', 1)))$$),
  '22023:link_sentence', 'a link to another application''s section: 22023, link_sentence');
-- delta review M3: the confirmation asks the SQL twin now; a fixture input is current while nothing supersedes it, so it passes as before
select is(pg_temp.dry($$select grant_budget_confirm((select id from b1),
  jsonb_build_array(jsonb_build_object('lineId', (select id from l1), 'note', 'The budget justification explains the coordinator.')))$$), 'none',
  'delta M3: on fixture research the confirmation passes as before');
select lives_ok($$select grant_budget_confirm((select id from b1),
  jsonb_build_array(jsonb_build_object('lineId', (select id from l1), 'note', 'The budget justification explains the coordinator.')))$$,
  'a line the budget justification alone explains is confirmed with its note');
reset role;
select is((select array[b.status, b.confirmed_by::text, b.unlinked_notes #>> '{0,note}'] from grant_budgets b where b.id = (select id from b1)),
  array['confirmed', '44444444-4444-4444-4444-444444444444', 'The budget justification explains the coordinator.'],
  'the budget is confirmed by its confirmer, with the note');
select is((select array_agg(n.user_id::text order by n.user_id) from notifications n where n.engine_key like 'grant_budget_confirm:' || (select id from b1) || ':%'),
  array['44444444-4444-4444-4444-444444444444'], 'the workspace''s staff are told the budget is confirmed');
-- review M7: a line replaced whole names the updated_at its page read
create function pg_temp.edit(p_read jsonb) returns jsonb language sql as $$
  select pg_temp.line(jsonb_build_object('id', (select id from l1), 'period', 1, 'category', 'personnel', 'quantityHundredths', 125, 'unitCostCents', 12000000,
    'fundingSource', 'request', 'basisKind', 'fact', 'basisRefKey', 'fact:-1', 'justification', '  ') || coalesce(p_read, '{}'))
$$;
grant execute on function pg_temp.edit(jsonb) to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.edit(null))$$), '22023:updated_at',
  'M7: an edit that does not say when its page read the line: 22023, updated_at');
select is(pg_temp.refusal($$select grant_budget_line_save((select id from b1), pg_temp.edit('{"updatedAt": "2000-01-01T00:00:00+00:00"}'))$$), '40001:',
  'M7: an edit of a line that changed since its page read it: 40001');
select lives_ok($$select grant_budget_line_save((select id from b1), pg_temp.edit(jsonb_build_object('updatedAt', (select l.updated_at from grant_budget_lines l where l.id = (select id from l1)))))$$,
  'staff edit a line of a confirmed budget, blanking its justification');
reset role;
select is((select array[b.status, coalesce(b.confirmed_at::text, 'none'), coalesce(b.confirmed_by::text, 'none'), l.amount_cents::text, coalesce(l.justification, 'none')]
           from grant_budgets b join grant_budget_lines l on l.budget_id = b.id where b.id = (select id from b1) and l.id = (select id from l1)),
  array['draft', 'none', 'none', '15000000', 'none'], 'the edit returns the budget to draft, and the line is what was saved (a blank justification is none)');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_budget_link_set((select id from l1), jsonb_build_array(jsonb_build_object('sectionId', (select sx from fx), 'sentenceId', 1),
  jsonb_build_object('sectionId', (select sx from fx), 'sentenceId', 2)))$$, 'staff link the line to the sentences that describe it');
select lives_ok($$select grant_budget_confirm((select id from b1), '[]')$$, 'a budget whose every line is linked is confirmed with no note');
create temp table l2 as select grant_budget_line_save((select id from b1), pg_temp.line('{"period": 2, "category": "travel", "quantityHundredths": 250,
  "unitCostCents": 1999, "fundingSource": "cost_share", "basisKind": "staff_entry"}')) as id;
reset role;
select is((select array[b.status, (select count(*) from grant_budget_links k where k.line_id = (select id from l1))::text]
           from grant_budgets b where b.id = (select id from b1)), array['draft', '2'], 'a new line returns it to draft; the links are kept');
grant select on l2 to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_budget_line_remove((select id from l2))$$, 'staff remove a line');
select lives_ok($$select grant_budget_confirm((select id from b1), '[]')$$, 'and confirm again');
select lives_ok($$select grant_budget_link_set((select id from l1), jsonb_build_array(jsonb_build_object('sectionId', (select sx from fx), 'sentenceId', 1)))$$,
  'staff change the line''s links');
reset role;
select is((select array[b.status, (select count(*) from grant_budget_links k where k.line_id = (select id from l1))::text, (select count(*) from grant_budget_lines l where l.id = (select id from l2))::text]
           from grant_budgets b where b.id = (select id from b1)), array['draft', '1', '0'],
  'changing the links returns the budget to draft; the removed line is gone');
select is((select array_agg(a.action::text order by a.action) from (select distinct action from audit_log where action like 'grant_budget.%') a),
  array['grant_budget.confirm', 'grant_budget.line_remove', 'grant_budget.line_save', 'grant_budget.link_set', 'grant_budget.new'], 'every writer is audited');

-- ---------------------------------------------------------------- a cite of a budget line (T9-a; fix round 1: ruling T14-a, review I1)

select lives_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, budget_line_id)
  select v.client_id, v.workspace_id, v.id, v.input_id, 1, (select id from l1) from grant_section_versions v where v.section_id = (select sx from fx) and v.version_no = 1$$,
  'a sentence may cite a line of the budget');
select throws_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, budget_line_id)
  select v.client_id, v.workspace_id, v.id, v.input_id, 2, -1 from grant_section_versions v where v.section_id = (select sx from fx) and v.version_no = 1$$,
  '23503', null, 'but never a line that does not exist');
-- T14-a: a staff save of a fact sentence citing a line of the proposal's current budget: no flag, and the cite stored
create function pg_temp.citing(p_line bigint) returns jsonb language sql as $$
  select jsonb_build_object('paragraphs', jsonb_build_array(jsonb_build_object('sentences', jsonb_build_array(
    '{"id": 1, "text": "Staff run the outreach.", "kind": "plan", "cites": []}'::jsonb,
    '{"id": 2, "text": "The team travels to each county.", "kind": "plan", "cites": []}'::jsonb,
    jsonb_build_object('id', 3, 'text', 'The budget pays for the coordinator.', 'kind', 'fact', 'cites', jsonb_build_array('budget:' || p_line))))))
$$;
grant execute on function pg_temp.citing(bigint) to authenticated;
create temp table cited (id bigint);
grant insert, select on cited to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into cited select grant_section_version_save((select sx from fx), pg_temp.citing((select id from l1)), 'manual_edit',
  (select s.current_version_id from grant_proposal_sections s where s.id = (select sx from fx)), '[]');
reset role;
select is((select array[v.flags::text, (select jsonb_agg(jsonb_build_array(c.sentence_id, c.budget_line_id, c.ref_key))::text from grant_section_cites c where c.version_id = v.id)]
           from grant_section_versions v where v.id = (select id from cited)),
  array['[]', jsonb_build_array(jsonb_build_array(3, (select id from l1), null))::text],
  'T14-a: a fact sentence citing a line of the current budget is backed by it, and its cite is stored with the line');
select is((select jsonb_agg(f ->> 'rule' order by n) from jsonb_array_elements(private.grant_writer_body_valid(
             pg_temp.citing((select l.id from grant_budget_lines l join grant_budgets b on b.id = l.budget_id where b.proposal_id = (select px from fx) and b.version_no = 1 limit 1)),
             (select ix from fx), (select px from fx))) with ordinality x (f, n)),
  '["cite_unknown", "cite_missing"]'::jsonb, 'T14-a: a line of a budget that is no longer current is no source');
-- I1: a second application in Wx, with a budget and a line; Px's section never cites that line
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-budget-fixture-2', 'fixture', 'TEST DATA: Another grant', 'https://example.org/test-data/2', 'posted', 'h2');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w, grant_opportunities o where w.id = (select wx from fx) and o.source_id = 'p4-budget-fixture-2';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'p4-budget-fixture-2';
select set_config('app.grants_seed', 'off', true);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture'
  from grant_writer_inputs i join grant_applications a on a.id = i.application_id join grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'p4-budget-fixture-2';
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods)
  select p.client_id, p.workspace_id, p.id, 1, p.input_id, 1
  from grant_proposals p join grant_applications a on a.id = p.application_id join grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'p4-budget-fixture-2';
create temp table other_line (id bigint);
with b as (select b.* from grant_budgets b join grant_proposals p on p.id = b.proposal_id join grant_applications a on a.id = p.application_id
           join grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'p4-budget-fixture-2'),
     l as (insert into grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_hundredths, unit_cost_cents,
                                           funding_source, basis_kind)
           select b.client_id, b.workspace_id, b.id, 1, 1, 'travel', 'Another application''s line', 100, 100000, 'request', 'staff_entry' from b
           returning id)
insert into other_line select id from l;
select throws_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, budget_line_id)
  select v.client_id, v.workspace_id, v.id, v.input_id, 3, (select id from other_line) from grant_section_versions v where v.id = (select id from cited)$$,
  '23503', null, 'I1: a line of another application''s budget in the same workspace is never a cite: 23503');
select is((select jsonb_agg(f ->> 'rule' order by n) from jsonb_array_elements(private.grant_writer_body_valid(pg_temp.citing((select id from other_line)),
             (select ix from fx), (select px from fx))) with ordinality x (f, n)),
  '["cite_unknown", "cite_missing"]'::jsonb, 'nor does the sentence check take it as a source');

-- ---------------------------------------------------------------- an old budget, and a budget on earlier research

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_budget_line_save((select b.id from grant_budgets b where b.proposal_id = (select px from fx) and b.version_no = 1),
  pg_temp.line('{"period": 1, "category": "travel", "fundingSource": "request", "basisKind": "staff_entry"}'))$$), '22023:not_current',
  'a budget that is no longer current cannot change: 22023, not_current');
reset role;
-- review M8: a budget's total stays a safe integer for JavaScript (Py's current budget, with one line of 60,000,000 cents)
create function pg_temp.largest() returns jsonb language sql as $$
  select pg_temp.line('{"period": 1, "category": "construction", "quantityHundredths": 100000000, "unitCostCents": 1000000000, "fundingSource": "request",
    "basisKind": "staff_entry"}')
$$;
grant execute on function pg_temp.largest() to authenticated;
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select lives_ok($$select count(grant_budget_line_save((select b.id from grant_budgets b where b.proposal_id = (select py from fx) and b.current), pg_temp.largest()))
  from generate_series(1, 9)$$, 'nine lines of the largest amount, 9 * 10^15 cents in all, fit under 2^53');
select is(pg_temp.refusal($$select grant_budget_line_save((select b.id from grant_budgets b where b.proposal_id = (select py from fx) and b.current), pg_temp.largest())$$),
  '22023:total_max', 'M8: a line that takes the budget past 9,007,199,254,740,991 cents: 22023, total_max');
reset role;
select set_config('app.grants_seed', 'on', true);
update grant_writer_inputs set superseded_at = now() where id = (select ix from fx);
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, repeat('e', 64), ai_scope, ai_rule
  from grant_writer_inputs where id = (select ix from fx);
select set_config('app.grants_seed', 'off', true);
update grant_proposals p set input_id = i.id from grant_writer_inputs i where p.id = (select px from fx) and i.application_id = p.application_id and i.superseded_at is null;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_budget_line_remove((select id from l1))$$, 'GR101', null, 'a budget on research the proposal has moved off: GR101');
select throws_ok($$select grant_budget_confirm((select id from b1), '[]')$$, 'GR101', null, 'nor is it confirmed: GR101');
select lives_ok($$select grant_budget_new((select px from fx), 1)$$, 'a new budget starts on the new research');
reset role;
select is((select b.input_id <> (select ix from fx) from grant_budgets b where b.proposal_id = (select px from fx) and b.current), true, 'on the proposal''s research');

-- ---------------------------------------------------------------- off drafting

update grant_applications a set stage = 'internal_review' from grant_proposals p where p.application_id = a.id and p.id = (select px from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_budget_new((select px from fx), 1)$$), '22023:', 'no budget changes while the application is not at drafting: 22023, no hint');
reset role;
update grant_applications a set stage = 'drafting' from grant_proposals p where p.application_id = a.id and p.id = (select px from fx);

-- ---------------------------------------------------------------- who reads (the five-role read test)

-- review M1: the view's rows are counted by the budget ids read as superuser, so a view that leaked would show
create temp table wx_budgets as select array_agg(b.id) as ids from grant_budgets b where b.workspace_id = (select wx from fx);
grant select on wx_budgets to authenticated, anon;
create function pg_temp.seen() returns bigint[] language sql as $$
  select array[(select count(*) from public.grant_budgets where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_budget_lines where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_budget_links where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_budget_totals t where t.budget_id in (select unnest(ids) from wx_budgets))]
$$;
grant execute on function pg_temp.seen() to authenticated, anon;
create temp table seen_all as select pg_temp.seen() as n;
grant select on seen_all to authenticated;
select ok((select n[1] > 0 and n[2] > 0 and n[3] > 0 and n[4] > 0 from seen_all), 'the workspace has budgets, lines, links and totals to read');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.seen(), (select n from seen_all), 'an owner reads every budget, line, link and total of the agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.seen(), (select n from seen_all), 'staff on the workspace read them all');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.seen(), array[0, 0, 0, 0]::bigint[], 'staff on another workspace of the client read none of them');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(pg_temp.seen(), array[0, 0, 0, 0]::bigint[], 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.seen(), array[0, 0, 0, 0]::bigint[], 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.seen(), array[0, 0, 0, 0]::bigint[], 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_budget_lines$$, '42501', null, 'anonymous reads none');
reset role;

-- ---------------------------------------------------------------- removing a workspace takes its budget

select lives_ok($$delete from grant_workspaces where id = (select wx from fx)$$, 'removing a workspace cascades into its budgets');
select is((select array[(select count(*) from grant_budgets where workspace_id = (select wx from fx)),
                        (select count(*) from grant_budget_lines where workspace_id = (select wx from fx)),
                        (select count(*) from grant_budget_links where workspace_id = (select wx from fx))]),
  array[0, 0, 0]::bigint[], 'and they go with it');

select * from finish();
rollback;

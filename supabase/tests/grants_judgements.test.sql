begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(33);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the public records and the queue too (agencies' delete takes only their own), under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant intelligence Task 23b (spec §7.1, §8, §9.6; rulings T23-c, T23-e): the staff judgement of an `other` rule is a grant fact (staff
-- entry, no key, {"outcome": ...}) linked to its requirement. Staff record it (grant_judgement_add), owners and admins alone confirm or
-- reject it (GR004 otherwise), and that queues the re-check of the workspace's open applications through the existing fact triggers, never
-- of a certainly closed grant's. No other writer makes one, and a judgement is never edited.
-- Fixtures (superuser; rolled back): agency 1 with O (owner), S (staff, on W) and S2 (staff, on no workspace), client F (funding), company
-- Xylo Farms (W, contact cX); records "open" (an approved `other` rule "rural", an applicant rule and a rejected `other` rule) and "other"
-- (its own `other` rule), both posted, closing in 2027; "closing" closes at its source after its application starts.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
  (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
          ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, u.id::uuid from clients c,
  (values ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555')) u (id);
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
create temp table fx as
select (select id from clients) as f, (select id from companies) as x, (select id from contacts) as cx, (select id from agencies) as ag;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', '2027-06-01', 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'attachments', '[]'::jsonb) || p
$$;
create function pg_temp.rule(p_record text, p_kind text, p_state text) returns bigint language sql as $$
  insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state)
  select pg_temp.id(p_record), (select ag from fx), p_kind, case when p_kind = 'applicant_type' then '{"codes": ["22", "23"]}'::jsonb else '{}' end,
         'The project must be in a rural area.', 'https://grants.gov/nofo.pdf', 'NOFO p. 4', 'hard', 'staff', p_state
  returning id
$$;
-- the re-check jobs queued for applications, by name
create function pg_temp.queued() returns text[] language sql security definer as $$
  select coalesce(array_agg(a.name order by a.name), '{}') from public.grant_jobs j join ids a on a.id = (j.payload ->> 'application_id')::bigint
  where j.kind = 'recheck' and j.status = 'queued' and a.name in ('appO', 'appC');
$$;
create function pg_temp.clear_jobs() returns void language plpgsql security definer as $$ begin
  if statement_timestamp() = transaction_timestamp() then raise exception 'run inside the test file''s transaction'; end if;
  delete from public.grant_jobs;
end $$;
grant execute on function pg_temp.queued(), pg_temp.clear_jobs() to authenticated, service_role;
create function pg_temp.fact(p_name text) returns text language sql stable security definer as $$
  select row(f.field_key, f.source, f.state, f.value, f.claim, f.requirement_id = pg_temp.id('rural'), f.document_id, f.created_by)::text
  from public.grant_facts f where f.id = pg_temp.id(p_name)
$$;
grant execute on function pg_temp.fact(text) to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'W', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select 'open', id from grant_opportunity_upsert(pg_temp.rec('j1'));
insert into ids select 'other', id from grant_opportunity_upsert(pg_temp.rec('j2'));
insert into ids select 'closing', id from grant_opportunity_upsert(pg_temp.rec('j3'));
reset role;
insert into ids values ('rural', pg_temp.rule('open', 'other', 'approved')), ('applicant', pg_temp.rule('open', 'applicant_type', 'approved')),
  ('rejected', pg_temp.rule('open', 'other', 'rejected')), ('elsewhere', pg_temp.rule('other', 'other', 'approved')),
  ('closingRule', pg_temp.rule('closing', 'other', 'approved'));
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'appO', grant_application_start(pg_temp.id('W'), pg_temp.id('open'));
insert into ids select 'appC', grant_application_start(pg_temp.id('W'), pg_temp.id('closing'));
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('j3', '{"source_status": "closed"}')); -- the grant closes at its source
reset role;
select pg_temp.clear_jobs();

-- ---------------------------------------------------------------- the column
select col_type_is('public', 'grant_facts', 'requirement_id', 'bigint', 'grant_facts.requirement_id links a judgement to its requirement');
select is((select confdeltype::text from pg_constraint where conname = 'grant_facts_requirement_id_fkey'), 'n', 'on delete set null');

-- ---------------------------------------------------------------- staff record a judgement
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'j', grant_judgement_add(pg_temp.id('appO'), pg_temp.id('rural'), 'met', '  The site is in Lake County, rural on the USDA map  ');
select is(pg_temp.fact('j'), '(,staff_entry,unconfirmed,"{""outcome"": ""met""}","The site is in Lake County, rural on the USDA map",t,,44444444-4444-4444-4444-444444444444)',
  'a judgement is an unconfirmed staff fact with no key, its outcome as its value and the note as its claim, linked to the rule');
reset role;
select is(pg_temp.queued(), '{}'::text[], 'recording an unconfirmed judgement queues no re-check (T20-c)');
select is((select array_agg(row(user_id, link)::text) from notifications where engine_key like 'grant_judgement:%'),
  array[format('(11111111-1111-1111-1111-111111111111,/clients/%s/grants/applications/%s#judge-%s)', (select f from fx), pg_temp.id('appO'), pg_temp.id('rural'))],
  'the agency''s owners and admins are told, with a link to the application''s finding; the staff member who recorded it is not');
select is((select text from notifications where engine_key like 'grant_judgement:%'),
  'A staff judgement on Rural business grant j1 waits for an owner or admin to confirm it.', 'the notice names the grant, and no fact');
select is((select after - 'requirement_id' - 'application_id' - 'workspace_id' from audit_log where action = 'grant_fact.judge'), '{"state": "unconfirmed"}'::jsonb,
  'recording is audited with ids and the state only');

-- ---------------------------------------------------------------- what cannot be judged
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_judgement_add(pg_temp.id('appO'), pg_temp.id('applicant'), 'met', 'A note')$$, 'GR023', 'requirement not found',
  'only an other rule is judged by hand');
select throws_ok($$select grant_judgement_add(pg_temp.id('appO'), pg_temp.id('elsewhere'), 'met', 'A note')$$, 'GR023', 'requirement not found',
  'only a rule of the application''s own grant');
select throws_ok($$select grant_judgement_add(pg_temp.id('appO'), pg_temp.id('rejected'), 'met', 'A note')$$, 'GR023', 'requirement not found',
  'never a rejected rule');
select throws_ok($$select grant_judgement_add(pg_temp.id('appO'), pg_temp.id('rural'), 'maybe', 'A note')$$, '23514', null, 'an outcome is met or not_met');
select throws_ok($$select grant_judgement_add(pg_temp.id('appO'), pg_temp.id('rural'), 'met', '   ')$$, 'GR022', 'Say what the judgement rests on.',
  'a judgement needs its note');
select throws_ok($$select grant_judgement_add(pg_temp.id('appC'), pg_temp.id('closingRule'), 'met', 'A note')$$, 'GR024',
  'This application has ended or its grant is closed, so its judgements no longer change.', 'never on a certainly closed grant (T23-c; fix round 1, M-2; GR024 since fix wave C)');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select grant_judgement_add(pg_temp.id('appO'), pg_temp.id('rural'), 'met', 'A note')$$, '42501', 'application not found',
  'staff not assigned to the workspace reach no application (R1)');

-- no other writer makes one, and a judgement is never edited
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_fact_add(pg_temp.id('W'), null, 'A free claim', '{"outcome": "met"}', 'staff_entry', false, null)$$, '23514', null,
  'a free claim cannot carry a judgement''s value');
select throws_ok($$select grant_fact_edit(pg_temp.id('j'), 'Changed my mind', null, 'A note', false)$$, '22023', 'A judgement is not edited: record a new one.',
  'a judgement is not edited');
select throws_ok($$select grant_fact_edit(pg_temp.id('j'), 'Changed my mind', '{"outcome": "not_met"}', 'A note', true)$$, '22023', 'A judgement is not edited: record a new one.',
  'not even with a value');
reset role;
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, value, source, requirement_id)
  values ((select f from fx), pg_temp.id('W'), 'x', '{"outcome": "met"}', 'client_statement', pg_temp.id('rural'))$$, '23514', null,
  'a judgement is a staff entry''s only (the value check)');

-- ---------------------------------------------------------------- only owners and admins confirm or reject it
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_fact_confirm(pg_temp.id('j'), 'Looked at the map')$$, 'GR004', 'Only owners and admins can do this for grants.',
  'staff cannot confirm a judgement');
select throws_ok($$select grant_fact_reject(pg_temp.id('j'), 'Wrong county')$$, 'GR004', 'Only owners and admins can do this for grants.',
  'nor reject one');
-- a fact with a key is still the workspace's staff's to confirm
select lives_ok($$select grant_fact_add(pg_temp.id('W'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$, 'staff still add a fact');
select lives_ok($$select grant_fact_confirm((select max(id) from grant_facts where field_key = 'state'), 'Checked the state filing')$$,
  'and confirm one: only judgements are owners'' and admins''');
reset role;
select pg_temp.clear_jobs();

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_fact_confirm(pg_temp.id('j'), 'Checked the USDA eligibility map')$$, 'an owner confirms the judgement');
reset role;
select is((select row(state, confirmed_by, confirm_note)::text from grant_facts where id = pg_temp.id('j')),
  '(confirmed,11111111-1111-1111-1111-111111111111,"Checked the USDA eligibility map")', 'confirmed with who and what it was checked against');
select is(pg_temp.queued(), array['appO'], 'confirming it re-checks the open application, never the closed grant''s (T23-c)');

-- a second judgement, rejected by the owner: re-checked, and its author told
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'j2', grant_judgement_add(pg_temp.id('appO'), pg_temp.id('rural'), 'not_met', 'The project moved into the city');
reset role;
select pg_temp.clear_jobs();
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_fact_reject(pg_temp.id('j2'), 'The move is not final')$$, 'an owner rejects a judgement');
reset role;
select is(pg_temp.queued(), array['appO'], 'rejecting it re-checks the open application');
select is((select array_agg(row(user_id, link, text)::text) from notifications where engine_key like 'grant_judgement_rejected:%'),
  array[format('(44444444-4444-4444-4444-444444444444,/clients/%s/grants/applications/%s#judge-%s,"A judgement you recorded on Rural business grant j1 was rejected. Its application shows why.")',
    (select f from fx), pg_temp.id('appO'), pg_temp.id('rural'))],
  'its author is told, pointed to the application');

-- ---------------------------------------------------------------- the rule rebuilt: the judgement stays as history
delete from grant_requirements where id = pg_temp.id('rural');
select is((select row(requirement_id, state, value ->> 'outcome')::text from grant_facts where id = pg_temp.id('j')), '(,confirmed,met)',
  'deleting the rule leaves the judgement, linked to nothing');

-- ---------------------------------------------------------------- who calls what
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_judgement_add(bigint, bigint, text, text)', 'execute')),
  array['authenticated'], 'only a signed-in member records a judgement');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_fact_confirm(bigint, text)', 'execute') or has_function_privilege(r, 'public.grant_fact_reject(bigint, text)', 'execute')),
  array['authenticated'], 'confirm and reject keep their grants');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'private.grant_judgement_guard()', 'execute')),
  null, 'no API role calls the guard');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('grant_judgement_add', 'grant_fact_confirm', 'grant_fact_reject') and p.prosecdef
             and p.proconfig @> array['search_path=""']), 3::bigint, 'each runs as definer with an empty search path');

select * from finish();
rollback;

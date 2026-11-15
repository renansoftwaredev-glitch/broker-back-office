begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(22);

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

-- Grant intelligence Task 23b fix round 1 (spec §3.3, §8, §10; review 1 M-1, M-2; ruling T23-e):
--  * M-2: a judgement is recorded, confirmed or rejected only on an application still open whose grant is not certainly closed; otherwise
--    GR024 (22023 before fix wave C), "This application has ended or its grant is closed, so its judgements no longer change." (the UI hides what the database refuses).
--  * M-1: grant_judgements_waiting(client, workspace) lists the judgements waiting for an owner or admin (unconfirmed, on a rule not rejected,
--    on an open application of an active workspace whose grant is not certainly closed), each with its application and rule, through the
--    caller's reach (staff: their workspaces); grant_review_counts counts them as `judgements`.
-- Fixtures (superuser; rolled back): agency 1 with O (owner), S (staff, on W1) and S2 (staff, on W2), client F (funding); companies Xylo
-- Farms (W1) and Yarrow Mill (W2); records open (j1), ended (j4) and closing (j3) with W1's applications appO, appE and appC, and other (j2)
-- with W2's appY; each record has one approved `other` rule.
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
insert into companies (client_id, name) select id, n from clients, unnest(array['Xylo Farms', 'Yarrow Mill']) n;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies;
create temp table fx as
select (select id from clients) as f, (select id from agencies) as ag,
       (select id from companies where name = 'Xylo Farms') as x, (select id from contacts where first_name = 'cXylo Farms') as cx,
       (select id from companies where name = 'Yarrow Mill') as y, (select id from contacts where first_name = 'cYarrow Mill') as cy;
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
create function pg_temp.rule(p_record text) returns bigint language sql as $$
  insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state)
  select pg_temp.id(p_record), (select ag from fx), 'other', '{}', 'The project must be in a rural area (' || p_record || ').', 'https://grants.gov/nofo.pdf',
         'NOFO p. 4', 'hard', 'staff', 'approved'
  returning id
$$;
-- the waiting judgements the caller reads, by fact name
create function pg_temp.waiting(p_workspace bigint default null) returns text[] language plpgsql as $$ begin
  return (select coalesce(array_agg(n.name order by n.name), '{}')
          from public.grant_judgements_waiting((select f from fx), p_workspace) w join ids n on n.id = w.fact_id);
end $$;
grant execute on function pg_temp.waiting(bigint) to authenticated;
create temp table ended_words (t text);
insert into ended_words values ('This application has ended or its grant is closed, so its judgements no longer change.');
grant select on ended_words to authenticated;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'W1', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'W2', grant_workspace_create(f, y, cy, array['55555555-5555-5555-5555-555555555555']::uuid[]) from fx;
reset role;
set local role service_role;
insert into ids select n, id from unnest(array['open', 'other', 'closing', 'ended']) n, grant_opportunity_upsert(pg_temp.rec(
  case n when 'open' then 'j1' when 'other' then 'j2' when 'closing' then 'j3' else 'j4' end));
reset role;
insert into ids select n || 'Rule', pg_temp.rule(n) from unnest(array['open', 'other', 'closing', 'ended']) n;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'appO', grant_application_start(pg_temp.id('W1'), pg_temp.id('open'));
insert into ids select 'appE', grant_application_start(pg_temp.id('W1'), pg_temp.id('ended'));
insert into ids select 'appC', grant_application_start(pg_temp.id('W1'), pg_temp.id('closing'));
insert into ids select 'jO', grant_judgement_add(pg_temp.id('appO'), pg_temp.id('openRule'), 'met', 'Lake County is rural');
insert into ids select 'jE', grant_judgement_add(pg_temp.id('appE'), pg_temp.id('endedRule'), 'met', 'Lake County is rural');
insert into ids select 'jC', grant_judgement_add(pg_temp.id('appC'), pg_temp.id('closingRule'), 'met', 'Lake County is rural');
select grant_application_withdraw(pg_temp.id('appE'), 'The customer chose another program');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
insert into ids select 'appY', grant_application_start(pg_temp.id('W2'), pg_temp.id('other'));
insert into ids select 'jY', grant_judgement_add(pg_temp.id('appY'), pg_temp.id('otherRule'), 'not_met', 'The mill is inside city limits');
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('j3', '{"source_status": "closed"}')); -- the closing grant closes at its source
reset role;

-- ---------------------------------------------------------------- M-2: nothing changes on an ended application or a closed grant
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_judgement_add(pg_temp.id('appE'), pg_temp.id('endedRule'), 'met', 'A note')$$, 'GR024', (select t from ended_words),
  'no judgement is recorded on a withdrawn application');
select throws_ok($$select grant_judgement_add(pg_temp.id('appC'), pg_temp.id('closingRule'), 'met', 'A note')$$, 'GR024', (select t from ended_words),
  'nor on a certainly closed grant (T23-c), in the same words');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_fact_confirm(pg_temp.id('jE'), 'Checked the map')$$, 'GR024', (select t from ended_words),
  'a judgement on a withdrawn application is not confirmed');
select throws_ok($$select grant_fact_reject(pg_temp.id('jE'), 'Wrong county')$$, 'GR024', (select t from ended_words), 'nor rejected');
select throws_ok($$select grant_fact_confirm(pg_temp.id('jC'), 'Checked the map')$$, 'GR024', (select t from ended_words),
  'a judgement on a closed grant is not confirmed');
select throws_ok($$select grant_fact_reject(pg_temp.id('jC'), 'Wrong county')$$, 'GR024', (select t from ended_words), 'nor rejected');
reset role;
select is((select array_agg(state order by id) from grant_facts where id in (pg_temp.id('jE'), pg_temp.id('jC'))), array['unconfirmed', 'unconfirmed'],
  'both stay as they were');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_fact_confirm(pg_temp.id('jO'), 'Checked the map')$$, 'GR004', 'Only owners and admins can do this for grants.',
  'staff are still refused first on an open one (GR004)');
-- a fact with a key is unaffected
select lives_ok($$select grant_fact_add(pg_temp.id('W1'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$, 'staff still add a fact');
select lives_ok($$select grant_fact_confirm((select max(id) from grant_facts where field_key = 'state'), 'Checked the state filing')$$,
  'and confirm it, whatever the applications');

-- ---------------------------------------------------------------- M-1: the judgements waiting for an owner or admin
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.waiting(), array['jO', 'jY'], 'the owner reads every waiting judgement of the client: never one on an ended application or a closed grant');
select is(pg_temp.waiting(pg_temp.id('W1')), array['jO'], 'or one workspace''s');
select is((select row(w.application_id = pg_temp.id('appO'), w.requirement_id = pg_temp.id('openRule'), w.workspace_id = pg_temp.id('W1'), w.requirement_text,
                     w.title, w.claim, w.created_by)::text
           from grant_judgements_waiting((select f from fx), null) w where w.fact_id = pg_temp.id('jO')),
  '(t,t,t,"The project must be in a rural area (open).","Rural business grant j1","Lake County is rural",44444444-4444-4444-4444-444444444444)',
  'each with its application, rule, grant, note and author');
select is((grant_review_counts((select f from fx)) ->> 'judgements')::int, 2, 'the Review menu''s count counts them');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.waiting(), array['jO'], 'staff read their own workspaces'' only (R1)');
select is(pg_temp.waiting(pg_temp.id('W2')), '{}'::text[], 'and nothing of a workspace they do not reach');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_fact_confirm(pg_temp.id('jO'), 'Checked the USDA map')$$, 'the owner confirms the open one');
select is(pg_temp.waiting(), array['jY'], 'a confirmed judgement waits no longer');
reset role;
select throws_ok($$select grant_judgements_waiting((select f from fx) + 1000, null)$$, '42501', 'client not found', 'a client the caller does not reach is refused');

-- ---------------------------------------------------------------- who calls what
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_judgements_waiting(bigint, bigint)', 'execute')),
  array['authenticated'], 'only a signed-in member reads the waiting judgements');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_review_counts(bigint)', 'execute')),
  array['authenticated'], 'the count keeps its grants');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('grant_judgement_add', 'grant_fact_confirm', 'grant_fact_reject', 'grant_judgements_waiting', 'grant_review_counts')
             and p.prosecdef and p.proconfig @> array['search_path=""']), 5::bigint, 'each runs as definer with an empty search path');

select * from finish();
rollback;

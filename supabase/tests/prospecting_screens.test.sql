begin;
create extension if not exists pgtap with schema extensions;
select plan(63);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6a-7 (lead engine spec rev 8 "Screens"; EN428 C3, C14; EN434 M1; EN458): what the prospecting screens and the first-email wiring
-- add to the database. A finished lead's CRM contact (outbound_lead_contact, so its first email can be written and its main line test-called),
-- which never starts the account's own workflows; the 90-day clean-up removing that contact with its lead; Erase with the offer to remove the
-- contact and company the lead created, recorded in the audit log with no address; why a run cannot start; a lead's Google place; and
-- whether a lead's address or number is blocked.
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account; client B,
-- a client account. M owner, D admin, S staff assigned to A, U staff with no assignment.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a cross join (values
    ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin'),
    ('44444444-4444-4444-4444-444444444444', 'staff'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version)
  select a.id, v.n, v.p, case when v.p is null then null else 1 end from agencies a cross join (values ('A', 'ai-agency'), ('B', null)) v (n, p);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
  (select id from agencies where name = 'agency-1') as agency;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
-- a lead of the run in A, as the pipeline leaves it: its finder's company "<k> Air", its address and its phone fact from the site
create function pg_temp.lead(p_k text, p_state text, p_email text, p_phone text) returns void language sql as $$
  with c as (insert into public.companies (client_id, name, domain) select fx.a, p_k || ' Air', lower(p_k) || '-air.example' from fx returning id),
  l as (insert into public.outbound_leads (client_id, run_id, company_id, company_created_by_finder, state, email)
        select fx.a, pg_temp.id('run'), c.id, true, p_state, p_email from fx, c returning id),
  f as (insert into public.lead_facts (client_id, lead_id, kind, value, source_kind)
        select fx.a, l.id, 'phone', jsonb_build_object('label', 'Phone', 'phone', p_phone), 'site' from fx, l where p_phone is not null)
  insert into ids select p_k, id from l;
$$;
create function pg_temp.erase(p_k text, p_remove boolean) returns jsonb language sql as $$
  select public.outbound_lead_erase((select a from fx), pg_temp.id(p_k), p_remove);
$$;

insert into public.outbound_runs (client_id, kind, name, trades, coverage_plan, created_by)
  select a, 'prospecting', 'Tampa HVAC', '{hvac}', '{"areas":[{"key":"tampa-bay","name":"Tampa Bay","state":"FL"}],"current":0}', '11111111-1111-1111-1111-111111111111' from fx;
insert into ids select 'run', id from public.outbound_runs;
select pg_temp.lead('L1', 'ready', 'office@l1-air.example', '+18135550101');
select pg_temp.lead('L2', 'ready', 'Hello@L2-air.example', null);
select pg_temp.lead('L3', 'finding', 'office@l3-air.example', null);
select pg_temp.lead('L4', 'ready', null, '+18135550104');
select pg_temp.lead('L5', 'approved', 'office@l5-air.example', '+18135550105');
select pg_temp.lead('E1', 'ready', 'owner@e1-air.example', '+18135550111');
select pg_temp.lead('E2', 'ready', 'owner@e2-air.example', '+18135550112');
select pg_temp.lead('E3', 'ready', 'owner@e3-air.example', null);
select pg_temp.lead('E4', 'ready', 'owner@e4-air.example', null);
insert into public.contacts (client_id, first_name, email) select a, 'Known', 'hello@l2-air.example' from fx;
insert into ids select 'known', id from public.contacts where first_name = 'Known';
insert into public.contacts (client_id, first_name, email) select a, 'Known4', 'owner@e4-air.example' from fx;
insert into ids select 'known4', id from public.contacts where first_name = 'Known4';

-- ---------------------------------------------------------------- the finished lead's contact (step 10)

select has_function('public', 'outbound_lead_contact', array['bigint', 'bigint'], 'outbound_lead_contact(client, lead)');
select ok(not has_function_privilege('authenticated', 'public.outbound_lead_contact(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.outbound_lead_contact(bigint, bigint)', 'execute')
          and has_function_privilege('service_role', 'public.outbound_lead_contact(bigint, bigint)', 'execute'), 'the service role only');
select ok((select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where proname = 'outbound_lead_contact'), 'a definer with an empty search path');

set local role service_role;
insert into ids select 'c1', public.outbound_lead_contact((select a from fx), pg_temp.id('L1'));
reset role;
select is((select row(k.email, k.phone, k.company_id, k.source)::text from contacts k where k.id = pg_temp.id('c1')),
          (select row('office@l1-air.example', '+18135550101', l.company_id, 'Prospecting')::text from outbound_leads l where l.id = pg_temp.id('L1')),
          'a contact with the address, the main line, the finder''s company and the source Prospecting');
select is((select row(contact_id, contact_created_by_finder)::text from outbound_leads where id = pg_temp.id('L1')), row(pg_temp.id('c1'), true)::text,
          'the lead holds it, made by the finder');
select is((select count(*)::int from private.automation_events e where e.contact_id = pg_temp.id('c1')), 0,
          'a prospect''s contact starts none of the account''s workflows: no contact.created');
select is((select count(*)::int from private.automation_events e where e.contact_id = pg_temp.id('known') and e.kind = 'contact.created'), 1,
          'a contact made any other way still has its contact.created');
set local role service_role;
select is(public.outbound_lead_contact((select a from fx), pg_temp.id('L1')), pg_temp.id('c1'), 'asked again: the same contact');
insert into ids select 'c2', public.outbound_lead_contact((select a from fx), pg_temp.id('L2'));
insert into ids select 'c5', public.outbound_lead_contact((select a from fx), pg_temp.id('L5'));
insert into ids select 'ce1', public.outbound_lead_contact((select a from fx), pg_temp.id('E1'));
insert into ids select 'ce2', public.outbound_lead_contact((select a from fx), pg_temp.id('E2'));
insert into ids select 'ce3', public.outbound_lead_contact((select a from fx), pg_temp.id('E3'));
insert into ids select 'ce4', public.outbound_lead_contact((select a from fx), pg_temp.id('E4'));
reset role;
select is(pg_temp.id('c2'), pg_temp.id('known'), 'an address already a contact (any case): that contact');
select is((select contact_created_by_finder from outbound_leads where id = pg_temp.id('L2')), false, 'not made by the finder');
select is((select count(*)::int from contacts where email_key = 'hello@l2-air.example'), 1, 'no second contact for it');
select isnt(pg_temp.id('c5'), null, 'an approved lead gets one too');
set local role service_role;
select throws_ok(format('select public.outbound_lead_contact(%s, %s)', (select a from fx), pg_temp.id('L3')), '22023', null, 'a lead still being checked: refused');
select throws_ok(format('select public.outbound_lead_contact(%s, %s)', (select a from fx), pg_temp.id('L4')), '22023', null, 'a lead with no address: refused');
select throws_ok(format('select public.outbound_lead_contact(%s, %s)', (select b from fx), pg_temp.id('L1')), 'OB001', null, 'another account: OB001');
reset role;
select is((select count(*)::int from contacts where client_id = (select a from fx)), 7, 'the refusals made nothing');

-- ---------------------------------------------------------------- the 90-day clean-up takes the finder's contact with its lead

select private.outbound_lead_remove((select a from fx), pg_temp.id('L1'));
select is((select count(*)::int from contacts where id = pg_temp.id('c1')), 0, 'the finder''s contact goes with its lead');
select is((select count(*)::int from companies where name = 'L1 Air'), 0, 'and then its company, which nothing else points at');
select private.outbound_lead_remove((select a from fx), pg_temp.id('L2'));
select is((select count(*)::int from contacts where id = pg_temp.id('known')), 1, 'a contact the finder did not make stays');
-- L5's contact was sent an email: it stays (the send records count for the caps and gates), and so does its company
insert into public.messages (client_id, contact_id, channel, direction, status, body) select a, pg_temp.id('c5'), 'email', 'out', 'sent', 'Hello' from fx;
select private.outbound_lead_remove((select a from fx), pg_temp.id('L5'));
select is((select count(*)::int from contacts where id = pg_temp.id('c5')), 1, 'a finder''s contact with an email on record stays');
select is((select count(*)::int from companies where name = 'L5 Air'), 1, 'so its company stays too');

-- ---------------------------------------------------------------- Erase (EN434 M1)

select has_function('public', 'outbound_lead_erase', array['bigint', 'bigint', 'boolean'], 'outbound_lead_erase(client, lead, remove the CRM records)');
select hasnt_function('public', 'outbound_lead_erase', array['bigint', 'bigint'], 'one signature: a two-argument call takes the default');
select ok(has_function_privilege('authenticated', 'public.outbound_lead_erase(bigint, bigint, boolean)', 'execute')
          and not has_function_privilege('anon', 'public.outbound_lead_erase(bigint, bigint, boolean)', 'execute'), 'members, never anon');
select ok((select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where proname = 'outbound_lead_erase'), 'a definer with an empty search path');

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok('select pg_temp.erase(''E1'', true)', 'CR007', null, 'staff cannot erase: CR007');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok('select pg_temp.erase(''E1'', true)', '42501', null, 'a member who does not reach the account: 42501');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.erase('E1', false), '{"company_removed": false, "contact_removed": false}'::jsonb, 'an admin erases, keeping the CRM records');
select is(pg_temp.erase('E2', true), '{"company_removed": true, "contact_removed": true}'::jsonb, 'and erases with them');
reset role;
select is((select count(*)::int from outbound_leads where id in (pg_temp.id('E1'), pg_temp.id('E2'))), 0, 'both leads gone');
select is((select count(*)::int from contacts where id = pg_temp.id('ce1')), 1, 'kept: the contact');
select is((select count(*)::int from companies where name = 'E1 Air'), 1, 'kept: the company');
select is((select count(*)::int from contacts where id = pg_temp.id('ce2')), 0, 'removed: the contact the lead made');
select is((select count(*)::int from companies where name = 'E2 Air'), 0, 'removed: the company the lead made');
select is(private.outreach_blocked(null, 'owner@e2-air.example', null, null), 'erasure', 'the address is blocked for every account');
select is((select count(*)::int from audit_log where action = 'outreach.lead_erased'), 2, 'each erasure is in the audit log');
select is((select row(l.client_id, l.object_type, l.object_id, l.actor_user_id)::text from audit_log l where l.action = 'outreach.lead_erased' and l.object_id = pg_temp.id('E2')::text),
          row((select a from fx), 'outbound_lead', pg_temp.id('E2')::text, '55555555-5555-5555-5555-555555555555'::uuid)::text, 'who erased which lead, and when (the row''s time)');
select is((select count(*)::int from audit_log l where l.action = 'outreach.lead_erased' and (l.after::text ~* 'air\.example' or coalesce(l.before::text, '') ~* 'air\.example')),
          0, 'no address in it');
-- a finder's contact that was emailed stays, even when asked
insert into public.messages (client_id, contact_id, channel, direction, status, body) select a, pg_temp.id('ce3'), 'email', 'out', 'sent', 'Hello' from fx;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is(pg_temp.erase('E3', true), '{"company_removed": false, "contact_removed": false}'::jsonb, 'an emailed contact is kept, and so its company');
select throws_ok('select pg_temp.erase(''E3'', true)', '42501', null, 'an erased lead is gone');
select is(pg_temp.erase('E4', true), '{"company_removed": true, "contact_removed": false}'::jsonb, 'a contact the finder did not make is never removed');
reset role;
select is((select count(*)::int from contacts where id = pg_temp.id('known4')), 1, 'it is still there');

-- ---------------------------------------------------------------- why a run cannot start (the Start refused state)

select has_function('public', 'outbound_run_start_problems', array['bigint', 'bigint'], 'outbound_run_start_problems(client, run)');
select ok(has_function_privilege('authenticated', 'public.outbound_run_start_problems(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.outbound_run_start_problems(bigint, bigint)', 'execute'), 'members, never anon');
create temp table problems as select private.outbound_start_problems(fx.a, pg_temp.id('run')) as p from fx;
grant select on problems to authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is(public.outbound_run_start_problems((select a from fx), pg_temp.id('run')), (select p from problems), 'assigned staff read the run''s start problems');
select throws_ok(format('select public.outbound_run_start_problems(%s, %s)', (select a from fx), 0), '42501', null, 'no such run: 42501');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok(format('select public.outbound_run_start_problems(%s, %s)', (select b from fx), pg_temp.id('run')), 'OB001', null, 'another account of the agency: OB001');
select throws_ok(format('select public.outbound_lead_place_set(%s, %s, null)', (select b from fx), pg_temp.id('L4')), 'OB001', null, 'a place id in another account: OB001');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.outbound_run_start_problems(%s, %s)', (select a from fx), pg_temp.id('run')), '42501', null, 'unassigned staff: 42501');
reset role;

-- ---------------------------------------------------------------- a lead's Google place (match only) and its blocks

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok(format('select public.outbound_lead_place_set(%s, %s, %L)', (select a from fx), pg_temp.id('L4'), 'ChIJ_test-Place1'), 'staff on the account keep a lead''s place id');
reset role;
select is((select place_id from outbound_leads where id = pg_temp.id('L4')), 'ChIJ_test-Place1', 'only the id is kept');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok(format('select public.outbound_lead_place_set(%s, %s, %L)', (select a from fx), pg_temp.id('L4'), 'not an id!'), '22023', null, 'not a place id: 22023');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.outbound_lead_place_set(%s, %s, null)', (select a from fx), pg_temp.id('L4')), '42501', null, 'unassigned staff: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(public.outbound_lead_blocked((select a from fx), pg_temp.id('L4')), '{"call": null, "contact": null}'::jsonb, 'nothing blocked yet');
select public.outbound_block_add((select a from fx), 'phone', '+18135550104');
select is(public.outbound_lead_blocked((select a from fx), pg_temp.id('L4')), '{"call": "manual", "contact": null}'::jsonb, 'Do not call: the number');
select public.outbound_block_add((select a from fx), 'domain', 'l4-air.example');
select is(public.outbound_lead_blocked((select a from fx), pg_temp.id('L4')) ->> 'contact', 'manual', 'Do not contact: its website''s domain, with no address');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.outbound_lead_blocked(%s, %s)', (select a from fx), pg_temp.id('L4')), '42501', null, 'unassigned staff: 42501');
reset role;

-- ---------------------------------------------------------------- the state settings, for the screens (no column grant for people)

select ok(has_function_privilege('authenticated', 'public.outbound_state_settings(bigint)', 'execute')
          and not has_function_privilege('anon', 'public.outbound_state_settings(bigint)', 'execute'), 'outbound_state_settings: members, never anon');
update messaging_settings set state_settings = '{"texas_prospecting": true, "documents": {"texas_prospecting": 9}}' where client_id = (select a from fx);
insert into messaging_settings (client_id, state_settings) select a, '{"texas_prospecting": true, "documents": {"texas_prospecting": 9}}' from fx
  where not exists (select 1 from messaging_settings m where m.client_id = (select a from fx));
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is(public.outbound_state_settings((select a from fx)), '{"texas_prospecting": true, "florida_sales_calls": false}'::jsonb,
          'staff on the account read whether Texas and Florida are on, and nothing else (no document)');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok(format('select public.outbound_state_settings(%s)', (select a from fx)), '42501', null, 'unassigned staff: 42501');
reset role;

-- ---------------------------------------------------------------- which of the member's accounts is Trifecta's own (the menu's one read)

select ok(has_function_privilege('authenticated', 'public.trifecta_client_ids()', 'execute')
          and not has_function_privilege('anon', 'public.trifecta_client_ids()', 'execute'), 'trifecta_client_ids: members, never anon');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is(public.trifecta_client_ids(), array[(select a from fx)], 'the owner reaches A and B: only A is Trifecta''s own');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(public.trifecta_client_ids(), '{}'::bigint[], 'unassigned staff reach no account: none');
reset role;

select * from finish();
rollback;

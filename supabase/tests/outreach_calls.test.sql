begin;
create extension if not exists pgtap with schema extensions;
select plan(77);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
-- the platform's do-not-call lists too, under the same guard
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from private.dnc_lists;
  delete from private.dnc_imports;
end $$;

-- Task R6a-6 (lead engine spec "Phone rules"; Rulings EN416, EN419, EN425; EN428 C1, C13, C14): call_start's purpose (test or sales), the
-- Do not call outcome and its phone block (OB013), Texas (OB016 for sales, OB017 for a test call) and Florida (OB019, booked or not) while
-- their settings are off, the national do-not-call registry for sales calls (OB021 a registered number, OB022 no current list), calling
-- hours 8 a.m. to 9 p.m. in the contact's zone (OB023), a test call never recorded and its outcome logged on the lead's audit
-- (business_audit_test_log) and facts, the call-back watch and the list's staleness alerts.
-- Fixtures (superuser; rolled back). Agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account, and
-- client B, a client account. M owns agency 1, D is its admin. Every number, business and place is made up; Texas and Florida appear as
-- area codes (214; 813 and 727), a contact's address state and a place record's state.
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'admin@a.example');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select id, v.u::uuid, v.r from agencies cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'admin')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version) select id, 'A', 'ai-agency', 1 from agencies;
insert into clients (agency_id, name) select id, 'B' from agencies;
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
update private.platform_settings set own_agency_id = (select id from agencies);
insert into phone_numbers (client_id, provider, e164, provider_ref, record_calls) select id, 'twilio', '+13125550100', 'PN' || md5(name), true from clients where name = 'A';
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'twilio', 'approved', 'twilio' from clients;
insert into user_call_settings (user_id, mode, cell_e164) values ('11111111-1111-1111-1111-111111111111', 'phone', '+13125550190');
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select id, 'business_document', 'counsel-letter-1.pdf', 'application/pdf', 1, 'stored', 'staff', id || '/' || gen_random_uuid() from clients where name = 'A';
-- open: a zone where it is afternoon now (one of these ten always is); shut: one where it is 10 p.m. to 7 a.m.
create temp table zones as
select (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Europe/Moscow',
                                   'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Pacific/Auckland']) z
        where extract(hour from now() at time zone z) between 12 and 17 limit 1) as open,
       (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London', 'Europe/Moscow',
                                   'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Pacific/Auckland']) z
        where extract(hour from now() at time zone z) not between 7 and 21 limit 1) as shut;
insert into contacts (client_id, first_name, phone, address_state, timezone)
  select c.id, v.f, v.p, v.s, case when v.f in ('Late', 'PlainLate') then (select shut from zones) else (select open from zones) end
  from clients c cross join (values
    ('Fl', '+18135550142', null), ('Booked', '+17275550142', null), ('Tx', '+12145550142', null), ('TxHome', '+14045550143', 'Texas'),
    ('TxPlace', '+14045550144', null), ('Ga', '+14045550145', null), ('Ga2', '+14045550146', null), ('Late', '+14045550147', null),
    ('Plain', '+14045550148', null), ('PlainLate', '+14045550149', null)) v (f, p, s)
  where c.name = 'A';
insert into companies (client_id, name) select id, 'Bayside Comfort' from clients where name = 'A';
insert into business_audits (client_id, company_id, url) select client_id, id, 'https://bayside.example' from companies;
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Tampa Bay' from clients where name = 'A';
insert into private.place_records (source, source_id, release, area, name, state, phone_e164)
  values ('overture', 'gers-tx', '2026-10-21.0', 'area-tx', 'Lone Star Air', 'TX', '+14045550144');
insert into outbound_leads (client_id, run_id, company_id, contact_id, state, audit_id, place_record_ids)
  select k.client_id, r.id, co.id, k.id, 'ready', case when k.first_name = 'Fl' then (select id from business_audits) end,
         case when k.first_name = 'TxPlace' then array[(select id from private.place_records where source_id = 'gers-tx')] else '{}' end
  from contacts k join outbound_runs r on r.client_id = k.client_id join companies co on co.client_id = k.client_id
  where k.first_name not in ('Plain', 'PlainLate');
-- the booked prospect's business has a light audit (R6a-3: it takes no person's additions)
insert into companies (client_id, name) select id, 'Gulf Air' from clients where name = 'A';
insert into business_audits (client_id, company_id, url, mode) select client_id, id, 'https://gulfair.example', 'light' from companies where name = 'Gulf Air';
update outbound_leads set audit_id = (select id from business_audits where mode = 'light')
  where contact_id = (select id from contacts where first_name = 'Booked');
insert into appointments (client_id, contact_id, title, starts_at, ends_at)
  select client_id, id, 'Discovery call', now() + interval '1 day', now() + interval '1 day 30 minutes' from contacts where first_name = 'Booked';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from phone_numbers) as num, (select id from business_audits where mode = 'full') as audit,
       (select id from business_audits where mode = 'light') as light,
       (select id from vault_documents) as doc,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as d;
create temp table ids (k text primary key, id bigint);
grant select on fx, zones to authenticated, service_role;
grant all on ids to authenticated, service_role;

create function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', 'aal2', 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;
create function pg_temp.start(p_first text, p_purpose text, p_anyway boolean default false) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.call_start((select a from fx), (select id from contacts where first_name = p_first), (select num from fx), repeat('ab', 32),
                           p_anyway, 'phone', p_purpose);
end;
$$;
-- a started call, ended: the next one is not held back by "a call is ringing" (CL008)
create function pg_temp.ended(p_k text, p_started jsonb) returns boolean language plpgsql as $$
begin
  reset role;
  insert into ids values (p_k, (p_started ->> 'call_id')::bigint);
  update calls set status = 'ended', created_at = now() - interval '2 minutes' where id = (p_started ->> 'call_id')::bigint;
  return p_started ? 'call_id';
end;
$$;
create function pg_temp.outcome(p_call text, p_outcome text) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.call_outcome_set((select id from ids where k = p_call), p_outcome);
end;
$$;
create function pg_temp.dnc(p_user uuid, p_client bigint, p_on date, p_numbers text[]) returns jsonb language plpgsql as $$
declare
  v bigint;
begin
  perform pg_temp.as_user(p_user);
  v := public.dnc_import_start(p_client, p_on);
  perform public.dnc_import_add(p_client, v, p_numbers);
  return public.dnc_import_finish(p_client, v);
end;
$$;
create function pg_temp.status() returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.dnc_list_status((select a from fx));
end;
$$;
create function pg_temp.setting(p_setting text) returns void language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  perform public.state_setting_save((select a from fx), p_setting, true, (select doc from fx));
end;
$$;
create function pg_temp.grants(p_fn text) returns text language sql as $$
  select (p.prosecdef, coalesce(p.proconfig @> array['search_path=""'], false), has_function_privilege('anon', p.oid, 'execute'),
          has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'))::text
  from pg_proc p where p.oid = p_fn::regprocedure;
$$;

-- ---------------------------------------------------------------- shapes and grants

select is((select array_agg(pg_get_function_identity_arguments(p.oid)) from pg_proc p where p.proname = 'call_start' and p.pronamespace = 'public'::regnamespace),
  array['p_client_id bigint, p_contact_id bigint, p_phone_number_id bigint, p_key_sha256 text, p_anyway boolean, p_way text, p_purpose text'],
  'one call_start, with p_purpose (no second overload)');
select is(pg_temp.grants('public.call_start(bigint, bigint, bigint, text, boolean, text, text)'), '(t,t,f,t,f)', 'call_start: members, definer, empty search path');
select is(array[pg_temp.grants('public.dnc_import_start(bigint, date)'), pg_temp.grants('public.dnc_import_add(bigint, bigint, text[])'),
                pg_temp.grants('public.dnc_import_finish(bigint, bigint)'), pg_temp.grants('public.dnc_list_status(bigint)')],
  array_fill('(t,t,f,t,f)'::text, array[4]), 'the list''s people functions: members (an owner of Trifecta''s own account, checked inside), never anon');
select is(array[pg_temp.grants('public.dnc_check(date)'), pg_temp.grants('public.outreach_callback_watch()'),
                pg_temp.grants('public.outreach_callback_set(bigint, bigint, timestamptz, timestamptz)')],
  array_fill('(t,t,f,f,t)'::text, array[3]), 'the jobs'' functions: the service role only');
select is((select count(*)::int from information_schema.role_table_grants g
           where g.table_schema = 'private' and g.table_name in ('dnc_imports', 'dnc_numbers', 'dnc_lists') and g.grantee in ('anon', 'authenticated', 'service_role')),
  0, 'no API role reads or writes the registry tables');
select throws_ok($$select pg_temp.start('Plain', 'cold')$$, '22023', null, 'a purpose is test or sales');
reset role;
select throws_ok($$select pg_temp.start('Plain', 'test')$$, '22023', null, 'a test call is for a prospect only (no unrecorded calls elsewhere)');
reset role;

-- ---------------------------------------------------------------- Texas (EN416): sales OB016, a test call OB017, while the setting is off

select throws_ok($$select pg_temp.start('Tx', 'sales')$$, 'OB016', 'Sales calls to Texas need registration first.', 'a sales call to a Texas number (214)');
reset role;
select throws_ok($$select pg_temp.start('TxHome', 'sales')$$, 'OB016', null, 'a Georgia number with a Texas address');
reset role;
select throws_ok($$select pg_temp.start('TxPlace', 'sales')$$, 'OB016', null, 'a Georgia number whose lead''s place is in Texas');
reset role;
select throws_ok($$select pg_temp.start('Tx', null)$$, 'OB016', null, 'a prospect called with no purpose is a sales call');
reset role;
select throws_ok($$select pg_temp.start('Tx', 'test')$$, 'OB017',
  'Texas is off: prospecting in Texas needs Trifecta''s Texas registration or counsel''s written confirmation first.', 'no Texas test call either');
reset role;

-- ---------------------------------------------------------------- Florida (EN419, EN425, EN428 C1): every sales call, booked or not

select throws_ok($$select pg_temp.start('Fl', 'sales')$$, 'OB019', 'Sales calls into Florida wait for counsel''s written answer.', 'an unbooked Florida prospect');
reset role;
select throws_ok($$select pg_temp.start('Booked', 'sales')$$, 'OB019', null, 'a booked Florida prospect (a discovery call on the calendar)');
reset role;
select throws_ok($$select pg_temp.start('Booked', null)$$, 'OB019', null, 'a booked prospect called from the thread, with no purpose');
reset role;
select ok(pg_temp.ended('fl_test', pg_temp.start('Fl', 'test')), 'a test call to Florida starts: a genuine question, no offer');
reset role;
select is((select purpose from calls where id = (select id from ids where k = 'fl_test')), 'test', 'and is kept as a test call');
update calls set status = 'ringing_agent' where id = (select id from ids where k = 'fl_test');
select is((public.call_connect((select a from fx), (select id from ids where k = 'fl_test'), 'CA' || repeat('1', 32)) ->> 'record_calls')::boolean, false,
  'a test call is never recorded, though the number records its calls');
update calls set status = 'ended' where id = (select id from ids where k = 'fl_test');

-- ---------------------------------------------------------------- the national registry (sales calls only)

select throws_ok($$select pg_temp.start('Ga', 'sales')$$, 'OB022', null, 'no list for 404 yet: no sales call');
reset role;
select ok(pg_temp.ended('plain', pg_temp.start('Plain', null)), 'a contact who is no prospect is called as before, with no list');
reset role;
select throws_ok($$select pg_temp.dnc((select d from fx), (select a from fx), current_date, array['4045550145'])$$, 'CR007', null, 'an admin does not upload the list');
reset role;
select throws_ok($$select pg_temp.dnc((select m from fx), (select b from fx), current_date, array['4045550145'])$$, 'OB001', null, 'nor any account but Trifecta''s own');
reset role;
select throws_ok($$select pg_temp.dnc((select m from fx), (select a from fx), current_date + 1, array['4045550145'])$$, '22023', null, 'a download date in the future');
reset role;
select throws_ok($$select pg_temp.dnc((select m from fx), (select a from fx), current_date - 32, array['4045550145'])$$, '22023', null, 'a list downloaded over 31 days ago');
reset role;
select throws_ok($$select pg_temp.dnc((select m from fx), (select a from fx), current_date, array['404555014'])$$, '22023', null, 'a number that is not 10 digits');
reset role;
select is(pg_temp.dnc((select m from fx), (select a from fx), current_date - 3, array['4045550145', '8135550199', '7275550100', '2145550100', '4045550145']),
  '{"numbers": 4, "area_codes": ["214", "404", "727", "813"]}'::jsonb, 'the owner uploads the list: its area codes and numbers');
reset role;
select is((select jsonb_agg(e ->> 'area_code') from jsonb_array_elements(pg_temp.status()) e), '["214", "404", "727", "813"]'::jsonb, 'the page reads the lists');
reset role;
select throws_ok($$select pg_temp.start('Ga', 'sales')$$, 'OB021', null, 'a number on the registry is not called for sales');
reset role;
select ok(pg_temp.ended('ga2_sales', pg_temp.start('Ga2', 'sales')), 'one that is not is called');
reset role;
select is((select purpose from calls where id = (select id from ids where k = 'ga2_sales')), 'sales', 'as a sales call');
update private.dnc_lists set downloaded_on = current_date - 32 where area_code = '404';
select throws_ok($$select pg_temp.start('Ga2', 'sales')$$, 'OB022', null, 'a list over 31 days old stops sales calls');
reset role;
update private.dnc_lists set downloaded_on = current_date - 31 where area_code = '404';
select ok(pg_temp.ended('ga2_sales_2', pg_temp.start('Ga2', 'sales')), 'on its 31st day it still counts');
reset role;
select is(pg_temp.dnc((select m from fx), (select a from fx), current_date, array['4045550146']), '{"numbers": 1, "area_codes": ["404"]}'::jsonb,
  'a new list for 404');
reset role;
select ok(pg_temp.ended('ga_sales', pg_temp.start('Ga', 'sales')), 'replaces 404''s numbers: Ga is called now');
reset role;
select throws_ok($$select pg_temp.start('Ga2', 'sales')$$, 'OB021', null, 'and Ga2 is not');
reset role;
select is((select count(*)::int from private.dnc_numbers where phone10 = '8135550199'), 1, 'another area code''s numbers stay');

-- ---------------------------------------------------------------- calling hours: 8 a.m. to 9 p.m. where the contact is, never "anyway"

select throws_ok($$select pg_temp.start('Late', 'test')$$, 'OB023', null, 'a test call outside 8 a.m. to 9 p.m. in the contact''s zone');
reset role;
select throws_ok($$select pg_temp.start('Late', 'sales', true)$$, 'OB023', null, 'a sales call too, even with Call anyway');
reset role;
select is(pg_temp.start('PlainLate', null) ->> 'ask', 'true', 'a call that is neither still asks first, as before');
reset role;

-- ---------------------------------------------------------------- the state settings turned on with a document

select lives_ok($$select pg_temp.setting('florida_sales_calls')$$, 'the owner turns Florida sales calls on with counsel''s letter');
reset role;
select ok(pg_temp.ended('fl_sales', pg_temp.start('Fl', 'sales')), 'then an unbooked Florida prospect is called');
reset role;
select ok(pg_temp.ended('booked_sales', pg_temp.start('Booked', 'sales')), 'and a booked one');
reset role;
select lives_ok($$select pg_temp.setting('texas_prospecting')$$, 'the owner turns Texas on with the registration');
reset role;
select ok(pg_temp.ended('tx_sales', pg_temp.start('Tx', 'sales')), 'then Texas sales calls start');
reset role;

-- ---------------------------------------------------------------- Do not call (OB013): a phone block through the single writer

select is(pg_temp.outcome('plain', 'do_not_call'), null, 'the Do not call outcome on an ordinary call');
reset role;
select is((select array_agg((b.scope, b.kind, b.source, b.client_id = (select a from fx))::text) from private.outreach_blocks b
           where b.value_sha256 = private.phone_hash('+14045550148')),
  array['(client,phone,do_not_call,t)'], 'writes one phone block for this client, through outreach_block_write');
select is(private.outreach_blocked((select b from fx), null, null, '+14045550148'), null, 'another client is not blocked by it');
select throws_ok($$select pg_temp.start('Plain', null)$$, 'OB013', 'This number asked not to be called.', 'that number is never called again');
reset role;
select is(pg_temp.outcome('ga2_sales', 'do_not_call'), null, 'Do not call on a prospect''s sales call');
reset role;
select throws_ok($$select pg_temp.start('Ga2', 'test')$$, 'OB013', null, 'no test call either: blocks apply to every purpose');
reset role;
select is((select payload -> 'vars' ->> 'outcome' from private.automation_events where kind = 'call.outcome' and payload -> 'vars' ->> 'call_id' = (select id from ids where k = 'plain')::text),
  'Do not call', 'After a call workflows see the outcome in words');

-- ---------------------------------------------------------------- a test call's outcome: the lead's audit and facts

select is(pg_temp.outcome('fl_test', 'no_answer'), (select jsonb_build_object('client_id', a, 'audit_id', audit) from fx), 'the outcome names the audit it logged on');
reset role;
select is((select array_agg((t.channel, t.outcome, t.to_number, t.call_id = (select id from ids where k = 'fl_test'), t.evidence_id is not null, t.placed_by)::text)
           from business_audit_tests t),
  array['(call,rang_out,+18135550142,t,t,11111111-1111-1111-1111-111111111111)'], 'a test call writes business_audit_tests through business_audit_test_log');
select is((select count(*)::int from business_audit_evidence where kind = 'person' and check_key = 'response'), 1, 'with its evidence row');
select is((select array_agg(f.value ->> 'outcome') from lead_facts f where f.kind = 'test_call'), array['no_answer'], 'and the lead''s fact');
select is(pg_temp.outcome('fl_test', 'connected') ->> 'audit_id', (select audit from fx)::text, 'the outcome changed within 15 minutes');
reset role;
select is((select array_agg(t.outcome) from business_audit_tests t), array['answered_live'], 'changes the same row');
select is((select array_agg(f.value ->> 'outcome') from lead_facts f where f.kind = 'test_call'), array['connected'], 'and the same fact');
select is(pg_temp.outcome('fl_test', 'wrong_number'), (select jsonb_build_object('client_id', a, 'audit_id', audit) from fx), 'a wrong number');
reset role;
select is((select count(*)::int from business_audit_tests), 0, 'is no test of the business: its row goes');
select is(pg_temp.outcome('fl_sales', 'connected'), null, 'a sales call logs nothing on the audit');
reset role;
select ok(pg_temp.ended('booked_test', pg_temp.start('Booked', 'test')), 'a test call to a lead whose audit is a light one');
reset role;
select is(pg_temp.outcome('booked_test', 'no_answer'), null, 'logs nothing on it: a light audit takes no additions (R6a-3)');
reset role;
select is((select count(*)::int from business_audit_tests where audit_id = (select light from fx)), 0, 'no test row on the light audit');
select is((select count(*)::int from lead_facts f join outbound_leads l on l.id = f.lead_id join contacts k on k.id = l.contact_id
           where f.kind = 'test_call' and k.first_name = 'Booked'), 1, 'the lead''s fact all the same');

-- ---------------------------------------------------------------- the call-back watch (service role)

select is(pg_temp.outcome('fl_test', 'no_answer') ->> 'audit_id', (select audit from fx)::text, 'the test call rang out after all');
reset role;
insert into ids select 'test_row', id from business_audit_tests;
set local role service_role;
select is((select array_agg((w.test_id = (select id from ids where k = 'test_row'), w.phone10, w.calls)::text) from public.outreach_callback_watch() w),
  array['(t,8135550142,[])'], 'the watch lists the missed test call and its main line');
reset role;
insert into calls (client_id, contact_id, provider, provider_call_id, direction, started_at, answered)
  select client_id, id, 'twilio', 'CA' || repeat('3', 32), 'in', now() + interval '1 minute', false from contacts where first_name = 'Fl';
set local role service_role;
select is((select w.calls -> 0 ->> 'phone10' from public.outreach_callback_watch() w), '8135550142', 'with the calls in from that line');
select is(public.outreach_callback_set((select a from fx), (select id from ids where k = 'test_row'), now() + interval '1 minute', null), (select audit from fx),
  'a call back is recorded on the test');
select is(public.outreach_callback_set((select a from fx), (select id from ids where k = 'test_row'), null, now()), null, 'once');
reset role;
select is((select (reply_at is not null, checked_until is null)::text from business_audit_tests), '(t,t)', 'the test has its reply time');
select is((select (f.value ->> 'called_back') from lead_facts f where f.kind = 'call_back'), 'true', 'and the lead its fact');
set local role service_role;
select is((select count(*)::int from public.outreach_callback_watch()), 0, 'and it is watched no more');
reset role;

-- ---------------------------------------------------------------- the list's age (the dnc job, service role)

update private.dnc_lists set downloaded_on = current_date - 1;
update private.dnc_lists set downloaded_on = current_date - 32 where area_code = '813';
update private.dnc_lists set downloaded_on = current_date - 29 where area_code = '727';
set local role service_role;
select is(public.dnc_check(current_date), '{"soon": ["727"], "stale": ["813"]}'::jsonb, 'the daily check finds the stale list and the one about to be');
select is(public.dnc_check(current_date), '{"soon": ["727"], "stale": ["813"]}'::jsonb, 'and finds them again');
reset role;
select is((select array_agg(n.text order by n.text) from notifications n where n.user_id = (select m from fx) and n.client_id = (select a from fx)),
  array['The do-not-call list for area code 727 stops counting on ' || to_char(current_date + 3, 'FMMon FMDD') || '. Upload a new one before then, or sales calls to it stop.',
        'The do-not-call list for area code 813 is over 31 days old. Sales calls to it are stopped until an owner uploads a new one.'],
  'the owner is told once each, with the page to fix it');
select is((select count(*)::int from notifications n where n.user_id = (select d from fx)), 0, 'an admin is not told (owners upload the list)');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(119);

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

-- Task R6a-6 (lead engine spec "Phone rules"; Rulings EN416, EN419, EN425, EN442, EN443; EN428 C1, C13, C14): call_start's purpose (test
-- or sales), who is a prospect (EN443: a contact of Trifecta's own account whose company, phone or email matches an outbound lead or the
-- seen ledger, unless a customer), the Do not call outcome and its phone block (OB013), Texas (OB016 for sales, OB017 for a test call) and
-- Florida (OB019, booked or not) while their settings are off, the national do-not-call registry for sales calls (OB021 a registered
-- number, OB022 no current list; a full list only), calling hours 8 a.m. to 9 p.m. in the contact's zone (OB023), test calls to the
-- published main line only and never recorded, call_connect checking it all again, the outcome on the lead's facts (and a full audit),
-- the call-back watch over the facts (EN442) and the list's staleness alerts.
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
-- the leads (each its own business and place record: phone and state) and the contacts that are not leads
create temp table people (f text primary key, phone text, home text, place_phone text, place_state text, lead boolean, email text);
insert into people values
  ('Fl', '+18135550142', null, '+18135550142', 'FL', true, 'owner@bayside.example'), ('Booked', '+17275550142', null, '+17275550142', 'FL', true, null),
  ('Tx', '+12145550142', null, '+12145550142', 'TX', true, null), ('TxHome', '+14045550143', 'Texas', '+14045550143', 'GA', true, null),
  ('TxPlace', '+14045550144', null, '+14045550144', 'TX', true, null), ('Ga', '+14045550145', null, '+14045550145', 'GA', true, null),
  ('Ga2', '+14045550146', null, '+14045550146', 'GA', true, null), ('Late', '+14045550147', null, '+14045550147', 'GA', true, null),
  ('Owner', '+14045550183', null, '+14045550184', 'GA', true, null), -- the owner's cell on the lead's contact; the business's line differs
  ('Site', '+14045550185', null, null, null, true, null),                -- no place record; the business's own site shows this number
  ('Plain', '+14045550148', null, null, null, false, null), ('PlainLate', '+14045550149', null, null, null, false, null),
  ('FlCell', '+14045550177', null, null, null, false, null),             -- a second contact of the Florida prospect's business
  ('FlDup', '+18135550142', null, null, null, false, null),              -- a duplicate contact with the Florida prospect's main line
  ('Mail', '+14045550178', null, null, null, false, 'OWNER@Bayside.example.'), -- the Florida prospect's address
  ('Gone', '+17275550160', null, null, null, false, null),               -- a prospect whose lead expired (the seen ledger keeps its number)
  ('Payer', '+14045550179', null, null, null, false, null),              -- of the Florida business, and a customer: a paid invoice
  ('Winner', '+14045550180', null, null, null, false, null),             -- of the Florida business, and a customer: a won deal
  ('Winback', '+14705550181', null, null, null, false, null);            -- a lead of a win-back run, not a prospect
insert into companies (client_id, name, domain)
  select c.id, p.f || ' Co', case p.f when 'Fl' then 'bayside.example' end from clients c cross join people p where c.name = 'A' and (p.lead or p.f = 'Winback');
insert into contacts (client_id, first_name, phone, address_state, email, timezone, company_id)
  select c.id, p.f, p.phone, p.home, p.email, case when p.f in ('Late', 'PlainLate') then (select shut from zones) else (select open from zones) end,
         (select co.id from companies co where co.client_id = c.id and co.name = case when p.f in ('FlCell', 'Payer', 'Winner') then 'Fl Co' else p.f || ' Co' end)
  from clients c cross join people p where c.name = 'A';
update contacts set email = null where first_name = 'Fl'; -- the address is the lead's, not the contact's
insert into private.place_records (source, source_id, release, area, name, state, phone_e164)
  select 'overture', 'gers-' || f, '2026-10-21.0', 'area-1', f || ' Co', place_state, place_phone from people where place_phone is not null;
insert into outbound_runs (client_id, kind, name) select id, 'prospecting', 'Tampa Bay' from clients where name = 'A';
insert into outbound_runs (client_id, kind, name) select id, 'winback', 'Old customers' from clients where name = 'A';
insert into outbound_leads (client_id, run_id, company_id, contact_id, state, email, place_record_ids)
  select k.client_id, r.id, k.company_id, k.id, 'ready', p.email,
         coalesce(array(select pr.id from private.place_records pr where pr.source_id = 'gers-' || p.f), '{}')
  from people p join contacts k on k.first_name = p.f join outbound_runs r on r.client_id = k.client_id
  where (p.lead and r.kind = 'prospecting') or (p.f = 'Winback' and r.kind = 'winback');
insert into lead_facts (client_id, lead_id, kind, value, source_kind)
  select l.client_id, l.id, 'phone', '{"phone": "+14045550185"}', 'site' from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name = 'Site';
insert into outbound_seen (client_id, key_kind, key_hash, reason) select id, 'phone', private.outbound_seen_hash('phone', '+17275550160'), 'not_finished' from clients where name = 'A';
insert into invoices (client_id, contact_id, provider, status, total_cents) select client_id, id, 'manual', 'paid', 50000 from contacts where first_name = 'Payer';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select client_id, id, 'won', 'Won', 'won' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
  select k.client_id, s.pipeline_id, s.id, k.id, 'Website', 'won' from contacts k cross join pipeline_stages s where k.first_name = 'Winner';
-- the Florida prospect's business has a full audit running; the booked one's a light audit (R6a-3: it takes no person's additions)
insert into business_audits (client_id, company_id, url) select client_id, id, 'https://bayside.example' from companies where name = 'Fl Co';
insert into business_audits (client_id, company_id, url, mode) select client_id, id, 'https://gulfair.example', 'light' from companies where name = 'Booked Co';
update outbound_leads l set audit_id = a.id from business_audits a where a.company_id = l.company_id;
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
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2', 'role', 'authenticated')::text, true);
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
-- a started call, kept by name; `done`: ended, so the next one is not held back by "a call is ringing" (CL008)
create function pg_temp.ended(p_k text, p_started jsonb, p_done boolean default true) returns boolean language plpgsql as $$
begin
  reset role;
  insert into ids values (p_k, (p_started ->> 'call_id')::bigint);
  if p_done then
    update calls set status = 'ended' where id = (p_started ->> 'call_id')::bigint;
  end if;
  update calls set created_at = now() - interval '2 minutes' where id = (p_started ->> 'call_id')::bigint and p_done;
  return p_started ? 'call_id';
end;
$$;
create function pg_temp.connect(p_call text) returns jsonb language sql as $$
  select public.call_connect((select a from fx), (select id from ids where k = p_call), 'CA' || md5(p_call)); -- a Twilio call id of its own
$$;
create function pg_temp.outcome(p_call text, p_outcome text) returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.call_outcome_set((select id from ids where k = p_call), p_outcome);
end;
$$;
-- an upload as the browser sends it: start, the numbers, the check, then each area code's own finish
create function pg_temp.dnc(p_user uuid, p_client bigint, p_on date, p_numbers text[]) returns jsonb language plpgsql as $$
declare
  v bigint;
  v_check jsonb;
  v_out jsonb := '[]';
  v_area jsonb;
begin
  perform pg_temp.as_user(p_user);
  v := public.dnc_import_start(p_client, p_on);
  perform public.dnc_import_add(p_client, v, p_numbers);
  v_check := public.dnc_import_check(p_client, v);
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;
  for v_area in select * from jsonb_array_elements(v_check -> 'areas') loop
    v_out := v_out || jsonb_build_array(public.dnc_import_finish(p_client, v, v_area ->> 'area_code'));
  end loop;
  return v_out;
end;
$$;
create function pg_temp.status() returns jsonb language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  return public.dnc_list_status((select a from fx));
end;
$$;
create function pg_temp.setting(p_setting text, p_on boolean default true) returns void language plpgsql as $$
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  perform public.state_setting_save((select a from fx), p_setting, p_on, case when p_on then (select doc from fx) end);
end;
$$;
create function pg_temp.grants(p_fn text) returns text language sql as $$
  select (p.prosecdef, coalesce(p.proconfig @> array['search_path=""'], false), has_function_privilege('anon', p.oid, 'execute'),
          has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('service_role', p.oid, 'execute'))::text
  from pg_proc p where p.oid = to_regprocedure(p_fn);
$$;
create function pg_temp.purpose(p_call text) returns text language sql as $$ select purpose from calls where id = (select id from ids where k = p_call) $$;

-- ---------------------------------------------------------------- shapes and grants

select is((select array_agg(pg_get_function_identity_arguments(p.oid)) from pg_proc p where p.proname = 'call_start' and p.pronamespace = 'public'::regnamespace),
  array['p_client_id bigint, p_contact_id bigint, p_phone_number_id bigint, p_key_sha256 text, p_anyway boolean, p_way text, p_purpose text'],
  'one call_start, with p_purpose (no second overload)');
select is(pg_temp.grants('public.call_start(bigint, bigint, bigint, text, boolean, text, text)'), '(t,t,f,t,f)', 'call_start: members, definer, empty search path');
select is(array[pg_temp.grants('public.dnc_import_start(bigint, date)'), pg_temp.grants('public.dnc_import_add(bigint, bigint, text[])'),
                pg_temp.grants('public.dnc_import_check(bigint, bigint)'), pg_temp.grants('public.dnc_import_finish(bigint, bigint, text)'),
                pg_temp.grants('public.dnc_list_status(bigint)')],
  array_fill('(t,t,f,t,f)'::text, array[5]), 'the list''s people functions: members (an owner of Trifecta''s own account, checked inside), never anon');
select is(array[pg_temp.grants('public.dnc_check(date)'), pg_temp.grants('public.outreach_callback_watch()'),
                pg_temp.grants('public.outreach_callback_set(bigint, bigint, bigint, timestamptz, timestamptz)'),
                pg_temp.grants('public.outreach_callback_rebuilds()'), pg_temp.grants('public.outreach_callback_rebuilt(bigint, bigint)')],
  array_fill('(t,t,f,f,t)'::text, array[5]), 'the jobs'' functions: the service role only');
select is((select count(*)::int from information_schema.role_table_grants g
           where g.table_schema = 'private' and g.table_name in ('dnc_imports', 'dnc_numbers', 'dnc_lists') and g.grantee in ('anon', 'authenticated', 'service_role')),
  0, 'no API role reads or writes the registry tables');
select throws_ok($$select pg_temp.start('Plain', 'cold')$$, '22023', null, 'a purpose is test or sales');
reset role;
select throws_ok($$select pg_temp.start('Plain', 'test')$$, '22023', null, 'a test call is for a prospect only (no unrecorded calls elsewhere)');
reset role;

-- ---------------------------------------------------------------- calling hours: 8 a.m. to 9 p.m. where the contact is (review I4)

select is(array[
    private.call_hours_open('America/Chicago', '+14045550101', '2026-10-31 12:59:00+00'), -- Saturday 07:59 CDT
    private.call_hours_open('America/Chicago', '+14045550101', '2026-10-31 13:00:00+00'), -- 08:00
    private.call_hours_open('America/Chicago', '+14045550101', '2026-11-01 01:59:00+00'), -- 20:59
    private.call_hours_open('America/Chicago', '+14045550101', '2026-11-01 02:00:00+00'), -- 21:00
    private.call_hours_open('America/Chicago', '+14045550101', '2026-11-02 13:59:00+00'), -- Monday 07:59 CST, after the clocks went back
    private.call_hours_open('America/Chicago', '+14045550101', '2026-11-02 14:00:00+00'), -- 08:00
    private.call_hours_open('America/Chicago', '+14045550101', '2026-11-03 02:59:00+00'), -- 20:59
    private.call_hours_open('America/Chicago', '+14045550101', '2026-11-03 03:00:00+00')], -- 21:00
  array[false, true, true, false, false, true, true, false], 'in the contact''s zone: from 8:00, before 21:00, either side of the clock change');
select is(array[
    private.call_hours_open(null, '+14045550101', '2026-10-30 15:30:00+00'), -- 11:30 in New York, 08:30 in Los Angeles
    private.call_hours_open(null, '+14045550101', '2026-10-30 14:30:00+00'), -- 10:30 in New York, 07:30 in Los Angeles
    private.call_hours_open(null, '+14045550101', '2026-10-31 01:30:00+00'), -- 21:30 in New York, 18:30 in Los Angeles
    private.call_hours_open('Mars/Base', '+14045550101', '2026-10-30 15:30:00+00'), -- a zone that is not one: the same rule
    private.call_hours_open('Mars/Base', '+14045550101', '2026-10-31 01:30:00+00')],
  array[true, false, false, true, false], 'no zone: inside the hours in both New York and Los Angeles');
select is(array[
    private.call_hours_open(null, '+18085550101', '2026-10-30 20:00:00+00'), -- Hawaii, 10:00 there
    private.call_hours_open(null, '+19075550101', '2026-10-30 20:00:00+00'), -- Alaska
    private.call_hours_open(null, '+14165550101', '2026-10-30 15:30:00+00')], -- Toronto
  array[false, false, false], 'no zone and a number whose zone cannot be told: never');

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
select ok(pg_temp.ended('fl_test', pg_temp.start('Fl', 'test'), false), 'a test call to Florida starts: a genuine question, no offer');
reset role;
select is(pg_temp.purpose('fl_test'), 'test', 'and is kept as a test call');
select is((pg_temp.connect('fl_test') ->> 'record_calls')::boolean, false, 'a test call is never recorded, though the number records its calls');
update calls set status = 'ended' where id = (select id from ids where k = 'fl_test');

-- ---------------------------------------------------------------- who is a prospect (EN443): every other contact of the business too

select throws_ok($$select pg_temp.start('FlCell', null)$$, 'OB019', null, 'a second contact of the Florida prospect''s business');
reset role;
select throws_ok($$select pg_temp.start('FlDup', null)$$, 'OB019', null, 'a duplicate contact with its main line');
reset role;
select throws_ok($$select pg_temp.start('Mail', null)$$, 'OB019', null, 'a contact with its address (any case, a trailing dot)');
reset role;
select throws_ok($$select pg_temp.start('Gone', null)$$, 'OB019', null, 'a prospect whose lead expired: the seen ledger keeps its number');
reset role;
select ok(pg_temp.ended('payer', pg_temp.start('Payer', null)), 'a customer of that business (a paid invoice) is called as before');
reset role;
select is(pg_temp.purpose('payer'), null, 'as an ordinary call');
select ok(pg_temp.ended('winner', pg_temp.start('Winner', null)), 'and one with a won deal');
reset role;
select ok(pg_temp.ended('winback', pg_temp.start('Winback', null)), 'a win-back lead is no prospect: called with no list for its area code');
reset role;
select is(pg_temp.purpose('winback'), null, 'as an ordinary call');

-- ---------------------------------------------------------------- test calls go to the business's published main line only (review M1)

select throws_ok($$select pg_temp.start('Owner', 'test')$$, '22023', null, 'a lead''s contact holding the owner''s cell: no test call');
reset role;
select throws_ok($$select pg_temp.start('FlCell', 'test')$$, '22023', null, 'nor to a second contact of the business');
reset role;
select ok(pg_temp.ended('site_test', pg_temp.start('Site', 'test')), 'the number the business''s own site shows');
reset role;

-- ---------------------------------------------------------------- call_connect checks it all again (review I2)

select ok(pg_temp.ended('stale', pg_temp.start('Payer', null), false), 'a call started');
reset role;
update calls set created_at = now() - interval '3 minutes' where id = (select id from ids where k = 'stale');
select is(pg_temp.connect('stale'), null, 'is not connected 3 minutes later (a browser holds its key for hours)');
select is((select status from calls where id = (select id from ids where k = 'stale')), 'ringing_agent', 'and stays as it was');
update calls set status = 'ended' where id = (select id from ids where k = 'stale');
select ok(pg_temp.ended('moved', pg_temp.start('Payer', null), false), 'a call started');
reset role;
update contacts set phone = '+14045550198' where first_name = 'Payer';
select is(pg_temp.connect('moved'), null, 'is not connected to a number other than the one checked at Call');
update contacts set phone = '+14045550179' where first_name = 'Payer';
select is(pg_temp.connect('moved') ->> 'to', '+14045550179', 'the number checked is dialled');
update calls set status = 'ended' where id = (select id from ids where k = 'moved');
select ok(pg_temp.ended('blocked', pg_temp.start('Winner', null), false), 'a call started');
reset role;
select private.outreach_block_write('client', (select a from fx), 'phone', '+14045550180', 'manual');
select is(pg_temp.connect('blocked'), null, 'is not connected once the number is blocked');
update calls set status = 'ended' where id = (select id from ids where k = 'blocked');

-- ---------------------------------------------------------------- Do not call (OB013): the number called, through the single writer

select ok(pg_temp.ended('plain', pg_temp.start('Plain', null)), 'a contact who is no prospect is called as before, with no list');
reset role;
update contacts set phone = '+14045550199' where first_name = 'Plain'; -- edited after the call, within the outcome's day (review M2)
select is(pg_temp.outcome('plain', 'do_not_call'), null, 'the Do not call outcome on an ordinary call');
reset role;
select is((select array_agg((b.scope, b.kind, b.source, b.client_id = (select a from fx))::text) from private.outreach_blocks b
           where b.value_sha256 = private.phone_hash('+14045550148')),
  array['(client,phone,do_not_call,t)'], 'blocks the number that was called, for this client, through outreach_block_write');
select is(private.outreach_blocked((select a from fx), null, null, '+14045550199'), null, 'not the number the contact has now');
update contacts set phone = '+14045550148' where first_name = 'Plain';
select is(private.outreach_blocked((select b from fx), null, null, '+14045550148'), null, 'another client is not blocked by it');
select throws_ok($$select pg_temp.start('Plain', null)$$, 'OB013', 'This number asked not to be called.', 'that number is never called again');
reset role;
select is((select payload -> 'vars' ->> 'outcome' from private.automation_events where kind = 'call.outcome' and payload -> 'vars' ->> 'call_id' = (select id from ids where k = 'plain')::text),
  'Do not call', 'After a call workflows see the outcome in words');

-- ---------------------------------------------------------------- a test call on a light audit's lead: the facts and the watch (EN442)

select ok(pg_temp.ended('booked_test', pg_temp.start('Booked', 'test')), 'a test call to a lead whose audit is a light one');
reset role;
select is(pg_temp.outcome('booked_test', 'no_answer'), null, 'logs nothing on it: a light audit takes no additions (R6a-3)');
reset role;
select is((select count(*)::int from business_audit_tests where audit_id = (select light from fx)), 0, 'no test row on the light audit');
select is((select f.value - 'placed_at' from lead_facts f where f.kind = 'test_call'),
  (select jsonb_build_object('call_id', id, 'outcome', 'no_answer', 'phone10', '7275550142') from ids where k = 'booked_test'), 'the lead''s fact, with the number called');
set local role service_role;
select is((select array_agg((w.lead_id = l.id, w.call_id = (select id from ids where k = 'booked_test'), w.phone10, w.calls)::text)
           from public.outreach_callback_watch() w join outbound_leads l on l.id = w.lead_id),
  array['(t,t,7275550142,[])'], 'the watch reads the lead''s test_call fact, light audit or not');
reset role;
insert into calls (client_id, contact_id, provider, provider_call_id, direction, started_at, answered)
  select client_id, id, 'twilio', 'CA' || repeat('4', 32), 'in', now() + interval '1 minute', false from contacts where first_name = 'Booked';
set local role service_role;
select is((select w.calls -> 0 ->> 'phone10' from public.outreach_callback_watch() w), '7275550142', 'with the calls in from that line');
select is(public.outreach_callback_set((select a from fx), (select lead_id from public.outreach_callback_watch()), (select id from ids where k = 'booked_test'),
                                       now() + interval '1 minute', null), null, 'the call back goes on the lead''s facts (no audit row to change)');
reset role;
select is((select (f.value ->> 'called_back', f.value ->> 'call_id' = (select id from ids where k = 'booked_test')::text)::text from lead_facts f where f.kind = 'call_back'),
  '(true,t)', 'the lead''s call_back fact');
set local role service_role;
select is(public.outreach_callback_set((select a from fx), (select lead_id from lead_facts where kind = 'call_back'), (select id from ids where k = 'booked_test'), null, now()),
  null, 'once');
select is((select count(*)::int from public.outreach_callback_watch()), 0, 'and it is watched no more');
reset role;
select is((select count(*)::int from lead_facts where kind = 'call_back'), 1, 'one call_back fact');

-- ---------------------------------------------------------------- the national registry (sales calls only; a full list only)

select throws_ok($$select pg_temp.start('Ga', 'sales')$$, 'OB022', null, 'no list for 404 yet: no sales call');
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
select is(pg_temp.dnc((select m from fx), (select a from fx), current_date - 3,
                      array['4045550145', '2145550100', '7275550100', '4045550145'] || array(select '81355501' || n from generate_series(90, 99) n)),
  '[{"area_code": "214", "numbers": 1}, {"area_code": "404", "numbers": 1}, {"area_code": "727", "numbers": 1}, {"area_code": "813", "numbers": 10}]'::jsonb,
  'the owner uploads the lists: each area code finished on its own');
reset role;
select is((select count(*)::int from private.dnc_imports where finished_at is null), 0, 'and the upload is done');
select is((select jsonb_agg(e ->> 'area_code') from jsonb_array_elements(pg_temp.status()) e), '["214", "404", "727", "813"]'::jsonb, 'the page reads the lists');
reset role;
select is(pg_temp.dnc((select m from fx), (select a from fx), current_date, array(select '81355501' || n from generate_series(90, 97) n)),
  '{"ok": false, "areas": [{"area_code": "813", "numbers": 8, "previous": 10}]}'::jsonb, 'a list under 90% of the one before is refused whole (a change file, a cut file)');
reset role;
select is((select (l.numbers, l.downloaded_on = current_date - 3)::text from private.dnc_lists l where l.area_code = '813'), '(10,t)', 'the old list stays');
select is((select count(*)::int from private.dnc_imports where finished_at is null), 0, 'and the refused upload is gone');
select is(pg_temp.dnc((select m from fx), (select a from fx), current_date, array(select '81355501' || n from generate_series(90, 98) n)),
  '[{"area_code": "813", "numbers": 9}]'::jsonb, 'one of 90% replaces it');
reset role;
create function pg_temp.short_finish() returns jsonb language plpgsql as $$
declare
  v bigint;
begin
  perform pg_temp.as_user('11111111-1111-1111-1111-111111111111');
  v := public.dnc_import_start((select a from fx), current_date);
  perform public.dnc_import_add((select a from fx), v, array['8135550190']);
  return public.dnc_import_finish((select a from fx), v, '813');
end;
$$;
select throws_ok($$select pg_temp.short_finish()$$, '22023', null, 'and an area code''s own finish refuses a short list too');
reset role;
select throws_ok($$select pg_temp.start('Ga', 'sales')$$, 'OB021', null, 'a number on the registry is not called for sales');
reset role;
select ok(pg_temp.ended('ga2_sales', pg_temp.start('Ga2', 'sales')), 'one that is not is called');
reset role;
select is(pg_temp.purpose('ga2_sales'), 'sales', 'as a sales call');
update private.dnc_lists set downloaded_on = current_date - 32 where area_code = '404';
select throws_ok($$select pg_temp.start('Ga2', 'sales')$$, 'OB022', null, 'a list over 31 days old stops sales calls');
reset role;
update private.dnc_lists set downloaded_on = current_date - 31 where area_code = '404';
select ok(pg_temp.ended('ga2_sales_2', pg_temp.start('Ga2', 'sales')), 'on its 31st day it still counts');
reset role;
select is(pg_temp.dnc((select m from fx), (select a from fx), current_date, array['4045550146']), '[{"area_code": "404", "numbers": 1}]'::jsonb, 'a new list for 404');
reset role;
select ok(pg_temp.ended('ga_sales', pg_temp.start('Ga', 'sales')), 'replaces 404''s numbers: Ga is called now');
reset role;
select throws_ok($$select pg_temp.start('Ga2', 'sales')$$, 'OB021', null, 'and Ga2 is not');
reset role;
select is((select count(*)::int from private.dnc_numbers where phone10 = '8135550198'), 1, 'another area code''s numbers stay');

-- ---------------------------------------------------------------- calling hours at Call: never "anyway"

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
select ok(pg_temp.ended('fl_cell', pg_temp.start('FlCell', null)), 'and the business''s other contacts, as sales calls');
reset role;
select is(pg_temp.purpose('fl_cell'), 'sales', 'kept as sales calls');
select lives_ok($$select pg_temp.setting('texas_prospecting')$$, 'the owner turns Texas on with the registration');
reset role;
select ok(pg_temp.ended('tx_sales', pg_temp.start('Tx', 'sales'), false), 'then Texas sales calls start');
reset role;
select lives_ok($$select pg_temp.setting('texas_prospecting', false)$$, 'Texas is turned off again before the call connects');
reset role;
select is(pg_temp.connect('tx_sales'), null, 'and call_connect refuses it (the rules again)');
select lives_ok($$select pg_temp.setting('texas_prospecting')$$, 'on again');
reset role;
select is(pg_temp.connect('tx_sales') ->> 'to', '+12145550142', 'and it connects');
update calls set status = 'ended' where id = (select id from ids where k = 'tx_sales');
select is(pg_temp.outcome('ga2_sales', 'do_not_call'), null, 'Do not call on a prospect''s sales call');
reset role;
select throws_ok($$select pg_temp.start('Ga2', 'test')$$, 'OB013', null, 'no test call either: blocks apply to every purpose');
reset role;

-- ---------------------------------------------------------------- a test call's outcome on a full audit's lead

select is(pg_temp.outcome('fl_test', 'no_answer'), (select jsonb_build_object('client_id', a, 'audit_id', audit) from fx), 'the outcome names the audit it logged on');
reset role;
select is((select array_agg((t.channel, t.outcome, t.to_number, t.call_id = (select id from ids where k = 'fl_test'), t.evidence_id is not null, t.placed_by)::text)
           from business_audit_tests t),
  array['(call,rang_out,+18135550142,t,t,11111111-1111-1111-1111-111111111111)'], 'a test call writes business_audit_tests through business_audit_test_log');
select is((select count(*)::int from business_audit_evidence where kind = 'person' and check_key = 'response'), 1, 'with its evidence row');
select is((select f.value ->> 'outcome' from lead_facts f where f.kind = 'test_call' and f.value ->> 'call_id' = (select id from ids where k = 'fl_test')::text),
  'no_answer', 'and the lead''s fact');
select is(pg_temp.outcome('fl_test', 'connected') ->> 'audit_id', (select audit from fx)::text, 'the outcome changed within 15 minutes');
reset role;
select is((select array_agg(t.outcome) from business_audit_tests t), array['answered_live'], 'changes the same row');
select is((select array_agg(f.value ->> 'outcome') from lead_facts f where f.kind = 'test_call' and f.value ->> 'call_id' = (select id from ids where k = 'fl_test')::text),
  array['connected'], 'and the same fact');
select is(pg_temp.outcome('fl_test', 'wrong_number'), (select jsonb_build_object('client_id', a, 'audit_id', audit) from fx), 'a wrong number');
reset role;
select is((select count(*)::int from business_audit_tests), 0, 'is no test of the business: its row goes');
select is(pg_temp.outcome('fl_sales', 'connected'), null, 'a sales call logs nothing on the audit');
reset role;
select is(pg_temp.outcome('fl_test', 'no_answer') ->> 'audit_id', (select audit from fx)::text, 'the test call rang out after all');
reset role;
set local role service_role;
select is((select count(*)::int from public.outreach_callback_watch() where call_id = (select id from ids where k = 'fl_test')), 1, 'it is watched');
select is(public.outreach_callback_set((select a from fx), (select lead_id from public.outreach_callback_watch() where call_id = (select id from ids where k = 'fl_test')),
                                       (select id from ids where k = 'fl_test'), null, now() + interval '48 hours'),
  (select audit from fx), 'no call back in 48 hours: the end goes on the full audit''s row too');
reset role;
select is((select (reply_at is null, checked_until is not null)::text from business_audit_tests), '(t,t)', 'the test has its end');
set local role service_role;
select is((select array_agg((r.audit_id, r.call_id = (select id from ids where k = 'fl_test'))::text) from public.outreach_callback_rebuilds() r),
  (select array[(audit, true)::text] from fx), 'its findings wait to be rebuilt');
select lives_ok($$select public.outreach_callback_rebuilt((select a from fx), (select id from ids where k = 'fl_test'))$$, 'the job rebuilt them');
select is((select count(*)::int from public.outreach_callback_rebuilds()), 0, 'and nothing waits');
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

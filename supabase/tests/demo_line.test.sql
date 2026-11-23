begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(98);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task DS-2 (demo-sprint-spec.md §2 D-a to D-h, §4.3, §4.4, §9 DS-2): the demo line's data.
--  * demo_prospects: agency owners read their agency's rows (clients in Deleted left out); only definers write them; one live per agency.
--  * demo_prospect_save and demo_prospect_live (owners, MFA, require_client_access first): the row, then with a calendar the receptionist
--    settings and live (the others in the agency not live); a client marked as Trifecta's own, never in the demo workspace.
--  * demo_chat_begin (service role): the contact (555-0100 to 0199, "Typed demo", a lead), the answered call of provider demo (no call.missed,
--    no consent), the live session at generation 1 with its key spent; DM002 without a prospect or in the demo workspace, DM004 after 100.
--  * receptionist_text_save, receptionist_session_end, receptionist_message_take (service role): the session's generation, not ended (RC023);
--    the end once (an ended session answers null) with the transcript and the call's outcome; one message a session (DM003).
-- Fixtures (superuser, C296; rolled back):
-- M = first owner of agency 1   A = admin of agency 1   S = staff of agency 1, assigned to P   O = owner of agency 2 (the demo workspace)
-- Agency 1: P and Q (marked as Trifecta's own by M below), N (a client's own account), R (own, no prospect), Z (own, a prospect, then
-- Deleted). Agency 2 (is_demo): D (own, a prospect). Calendars: P's "Service visits" (service menu) and an inactive one, Q's and R's.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('44444444-4444-4444-4444-444444444444'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', true);
insert into agency_members (agency_id, user_id, role, created_at)
  select a.id, v.u::uuid, v.r, now() - v.age from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner', interval '2 days'),
               ('agency-1', '22222222-2222-2222-2222-222222222222', 'admin', interval '1 day'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff', interval '1 day'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner', interval '1 day')) v (n, u, r, age) on v.n = a.name;
insert into clients (agency_id, name, timezone)
  select a.id, v.c, 'America/New_York' from agencies a
  join (values ('agency-1', 'P'), ('agency-1', 'Q'), ('agency-1', 'N'), ('agency-1', 'R'), ('agency-1', 'Z'), ('agency-2', 'D')) v (n, c) on v.n = a.name;
insert into client_plans (client_id, internal) select id, true from clients where name in ('R', 'Z', 'D');
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'P';
insert into calendars (client_id, name, slug, type, duration_min, slot_interval_min, min_notice_min, max_days_ahead, active)
  select c.id, 'Service visits', v.slug, 'service_menu', 60, 60, 0, 60, v.active from clients c
  join (values ('P', 'visits-p', true), ('P', 'off-p', false), ('Q', 'visits-q', true), ('R', 'visits-r', true)) v (n, slug, active) on v.n = c.name;
insert into demo_prospects (agency_id, client_id, business_name, trade)
  select agency_id, id, name || ' Heating', 'hvac' from clients where name in ('Z', 'D');
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'Z';

create temp table fx as
select (select id from clients where name = 'P') as p, (select id from clients where name = 'Q') as q, (select id from clients where name = 'N') as n,
       (select id from clients where name = 'R') as r, (select id from clients where name = 'Z') as z, (select id from clients where name = 'D') as d,
       (select id from calendars where slug = 'visits-p') as cal_p, (select id from calendars where slug = 'off-p') as off_p,
       (select id from calendars where slug = 'visits-q') as cal_q, (select id from calendars where slug = 'visits-r') as cal_r,
       null::jsonb as b1, null::jsonb as b2, null::jsonb as b3, null::jsonb as b4, null::bigint as task1, null::bigint as task2, null::bigint as task3, null::timestamptz as ended1;
grant select, update on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"%s","role":"authenticated"}', p_user, p_user, p_aal), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_m() returns void language sql as $$ select pg_temp.as_user('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.as_a() returns void language sql as $$ select pg_temp.as_user('22222222-2222-2222-2222-222222222222') $$;
create function pg_temp.as_s() returns void language sql as $$ select pg_temp.as_user('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.as_o() returns void language sql as $$ select pg_temp.as_user('33333333-3333-3333-3333-333333333333') $$;
-- the owner's form (DS-4): step 1 without a calendar, Save with the "Service visits" calendar
create function pg_temp.save(p_client bigint, p_calendar bigint default null, p_name text default 'Comfort Air', p_trade text default 'hvac',
                             p_words text[] default array['no heat', ' heat is out ', ''], p_phone text default '+16105551234',
                             p_zone text default 'America/New_York') returns bigint language sql as $$
  select public.demo_prospect_save(p_client, p_name, p_phone, 'https://comfortair.example.com', p_trade, 'Allentown, PA', 8900, 'diagnostic',
                                   p_words, '+16105559876', p_zone, p_calendar);
$$;
create function pg_temp.sess(p_begin jsonb) returns uuid language sql as $$ select (p_begin ->> 'session')::uuid $$;
create function pg_temp.turns() returns jsonb language sql as $$
  select '[{"who": "caller", "text": "My furnace   stopped,\ncard 4111 1111 1111 1111"}, {"who": "receptionist", "text": "I can find a time."}]'::jsonb
$$;

-- ---------------------------------------------------------------- the table, the column and the grants

select ok((select relrowsecurity from pg_class where oid = 'public.demo_prospects'::regclass), 'row-level security is on for demo_prospects');
select is((select array_agg(has_table_privilege(r, 'public.demo_prospects', p) order by r, p)
           from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['delete', 'insert', 'select', 'update']) p),
  array[false, false, false, false, false, false, true, false, false, false, true, false], 'members and the service role read it; only definers write it');
select is((select array_agg(cmd::text) from pg_policies where tablename = 'demo_prospects'), array['SELECT'], 'its only policy reads');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.demo_prospect_live(bigint)',
                             'public.demo_prospect_save(bigint, text, text, text, text, text, integer, text, text[], text, text, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, true, false, false, true, false], 'members run save and live (each checks who they are); anon and the service role neither');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.demo_chat_begin(bigint, text)', 'public.receptionist_message_take(bigint, uuid, integer, text)',
                             'public.receptionist_session_end(bigint, uuid, integer, jsonb)',
                             'public.receptionist_text_save(bigint, uuid, integer, jsonb, jsonb)', 'private.receptionist_turns(jsonb)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, true, false, false, true, false, false, true, false, false, true],
  'begin, text save, end and message take are the service role''s only; the turns helper no API role''s');
select is((select count(*) from pg_proc p where p.oid in ('public.demo_prospect_live(bigint)'::regprocedure,
             'public.demo_prospect_save(bigint, text, text, text, text, text, integer, text, text[], text, text, bigint)'::regprocedure,
             'public.demo_chat_begin(bigint, text)'::regprocedure, 'public.receptionist_message_take(bigint, uuid, integer, text)'::regprocedure,
             'public.receptionist_session_end(bigint, uuid, integer, jsonb)'::regprocedure,
             'public.receptionist_text_save(bigint, uuid, integer, jsonb, jsonb)'::regprocedure)
             and p.prosecdef and p.proconfig @> array['search_path=""']), 6::bigint, 'the six are security definers with search_path ''''');
select is((select count(*) from pg_proc where proname in ('demo_prospect_save', 'demo_prospect_live', 'demo_chat_begin', 'receptionist_text_save',
                                                         'receptionist_session_end', 'receptionist_message_take', 'receptionist_turns')),
  7::bigint, 'one signature each (no overload)');
select is(array[has_column_privilege('authenticated', 'public.receptionist_sessions', 'brain', 'select'),
                has_column_privilege('service_role', 'public.receptionist_sessions', 'brain', 'select')],
  array[false, true], 'members never read a session''s brain state; the service role does');
select throws_ok($$insert into receptionist_sessions (client_id, kind, brain) select p, 'test_text', jsonb_build_object('x', repeat('a', 60000)) from fx$$,
  '23514', null, 'a brain state over 60,000 characters is refused');
select throws_ok($$insert into receptionist_sessions (client_id, kind, brain) select p, 'test_text', '[1]' from fx$$,
  '23514', null, 'a brain state is an object');

-- ---------------------------------------------------------------- the client: Trifecta's own, with the AI tier (D-a)

select pg_temp.as_m();
select lives_ok($$select client_internal_set((select p from fx), true), client_internal_set((select q from fx), true),
                         client_plan_set((select p from fx), 'starter', '{}', 'growth', false)$$,
  'an owner marks P and Q as Trifecta''s own, and client_plan_set gives the internal P the AI tier (it accepts an internal client)');
reset role;
select is((select array[ai_step_facts(p) ->> 'addon', ai_step_facts(p) ->> 'tier', ai_step_facts(q) ->> 'addon'] from fx), array['true', 'growth', 'false'],
  'ai_step_facts(the demo client).addon is true with the tier (Q has none yet)');
-- C608: the demo line is Trifecta's own agency's only (platform_settings.own_agency_id); agency 1 is ours from here on
-- (c608_demo_own_agency.test.sql has the other agencies and the unset case)
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-1');

-- ---------------------------------------------------------------- save: who, and what is refused

select pg_temp.as_s();
select throws_ok(format('select pg_temp.save(%s)', (select p from fx)), 'DM001', 'Only an agency owner can set up the demo line.', 'staff on the client are refused');
select pg_temp.as_a();
select throws_ok(format('select pg_temp.save(%s)', (select p from fx)), 'DM001', 'Only an agency owner can set up the demo line.', 'an admin is refused');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok(format('select pg_temp.save(%s)', (select p from fx)), '42501', 'client not found', 'an owner without MFA reaches nothing');
select pg_temp.as_o();
select throws_ok(format('select pg_temp.save(%s)', (select p from fx)), '42501', 'client not found', 'another agency''s owner reaches nothing');
select throws_ok(format('select pg_temp.save(%s)', (select d from fx)), '22023', null, 'never in the demo workspace');
select pg_temp.as_m();
select throws_ok(format('select pg_temp.save(%s)', (select n from fx)), '22023', null, 'never on a client that is not Trifecta''s own');
select throws_ok(format('select pg_temp.save(%s, p_zone => %L)', (select p from fx), 'Mars/Olympus'), '22023', 'not a time zone', 'a time zone that does not exist');
select throws_ok(format('select pg_temp.save(%s, %s)', (select p from fx), (select cal_r from fx)), 'P0002', 'calendar not found', 'another client''s calendar');
select throws_ok(format('select pg_temp.save(%s, %s)', (select p from fx), (select off_p from fx)), 'P0002', 'calendar not found', 'an inactive calendar');
select throws_ok(format('select pg_temp.save(%s, p_words => %L)', (select p from fx), (select array_agg('word ' || i) from generate_series(1, 21) i)),
  '23514', null, 'at most 20 urgent phrases');
select throws_ok(format('select pg_temp.save(%s, p_words => %L)', (select p from fx), array['ok', E'a\tb']), '23514', null, 'a phrase holds no control character');
select throws_ok(format('select pg_temp.save(%s, p_phone => %L)', (select p from fx), '610-555-1234'), '23514', null, 'the business phone is E.164');
select throws_ok(format('select pg_temp.save(%s, p_trade => %L)', (select p from fx), 'pool'), '23514', null, 'a trade from the list');
reset role;
select is((select count(*) from demo_prospects), 2::bigint, 'the refusals wrote nothing');

-- ---------------------------------------------------------------- save: step 1, then Save (D-e)

select pg_temp.as_m();
select lives_ok(format('select pg_temp.save(%s)', (select p from fx)), 'step 1: the owner saves the row');
reset role;
select is((select format('%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s', agency_id = (select agency_id from clients where name = 'P'), business_name, business_phone,
                         website, trade, area, fee_cents, fee_label, urgent_words, on_call_phone, timezone, live)
           from demo_prospects where client_id = (select p from fx)),
  't|Comfort Air|+16105551234|https://comfortair.example.com|hvac|Allentown, PA|8900|diagnostic|{"no heat","heat is out"}|+16105559876|America/New_York|f',
  '... the row as typed, the phrases trimmed and blanks dropped, not live');
select is((select created_by::text from demo_prospects where client_id = (select p from fx)), '11111111-1111-1111-1111-111111111111', '... made by the owner');
select is((select count(*) from receptionist_settings where client_id = (select p from fx)), 0::bigint, '... and no receptionist settings yet');
select pg_temp.as_m();
select lives_ok(format('select pg_temp.save(%s, %s)', (select p from fx), (select cal_p from fx)), 'Save: with the calendar');
reset role;
select is((select live from demo_prospects where client_id = (select p from fx)), true, '... the row is live');
select is((select format('%s|%s|%s|%s|%s|%s', status, template_key, allowed_calendars = array[(select cal_p from fx)], allowed_fields, on_call, message_to)
           from receptionist_settings where client_id = (select p from fx)),
  'draft|hvac|t|{contact.first_name,contact.last_name}|{11111111-1111-1111-1111-111111111111}|11111111-1111-1111-1111-111111111111',
  '... and the settings: draft, the trade''s template, the one calendar, the names, the owner on call and taking messages');
select pg_temp.as_m();
select lives_ok(format('select pg_temp.save(%s, %s, %L, %L)', (select p from fx), (select cal_p from fx), 'Comfort Air Pros', 'plumbing'), 'Edit: Save again');
reset role;
select is((select array[count(*)::text, min(business_name), min(trade), min(r.template_key), (select count(*)::text from receptionist_settings x where x.client_id = d.client_id)]
           from demo_prospects d join receptionist_settings r on r.client_id = d.client_id where d.client_id = (select p from fx) group by d.client_id),
  array['1', 'Comfort Air Pros', 'plumbing', 'plumbing', '1'], '... updates in place: one row, one settings row');
select pg_temp.as_m();
select lives_ok(format('select pg_temp.save(%s, %s, %L, %L)', (select q from fx), (select cal_q from fx), 'Bright Electric', 'electrical'),
  'a second prospect saved');
reset role;
select is((select template_key from receptionist_settings where client_id = (select q from fx)), 'generic', '... a trade without its own pack has the generic template');
select is((select array_agg(business_name || ' ' || live order by business_name) from demo_prospects where agency_id = (select agency_id from clients where name = 'P')),
  array['Bright Electric true', 'Comfort Air Pros false', 'Z Heating false'], '... and is the one live: the switch');

-- ---------------------------------------------------------------- Make live (D-e 4)

select pg_temp.as_a();
select throws_ok(format('select demo_prospect_live(%s)', (select p from fx)), 'DM001', 'Only an agency owner can set up the demo line.', 'Make live: an admin is refused');
select pg_temp.as_s();
select throws_ok(format('select demo_prospect_live(%s)', (select p from fx)), 'DM001', 'Only an agency owner can set up the demo line.', 'staff on the client are refused');
select throws_ok(format('select demo_prospect_live(%s)', (select q from fx)), '42501', 'client not found', 'staff not on the client reach nothing');
select pg_temp.as_m();
select throws_ok(format('select demo_prospect_live(%s)', (select r from fx)), 'DM002', 'This client has no demo line.', 'a client with no prospect');
select lives_ok(format('select demo_prospect_live(%s), demo_prospect_live(%1$s)', (select p from fx)), 'the owner makes P live again (twice)');
reset role;
select is((select array_agg(business_name || ' ' || live order by business_name) from demo_prospects where agency_id = (select agency_id from clients where name = 'P')),
  array['Bright Electric false', 'Comfort Air Pros true', 'Z Heating false'], '... P is the one live; nothing else changed');
select throws_ok($$update demo_prospects set live = true where client_id = (select q from fx)$$, '23505', null, 'the table keeps one live per agency');

-- ---------------------------------------------------------------- who reads the rows

select pg_temp.as_m();
create temp table seen as select 'M' as who, array_agg(business_name order by business_name) as names from demo_prospects;
select pg_temp.as_a();
insert into seen select 'A', array_agg(business_name order by business_name) from demo_prospects;
select pg_temp.as_s();
insert into seen select 'S', array_agg(business_name order by business_name) from demo_prospects;
select pg_temp.as_o();
insert into seen select 'O', array_agg(business_name order by business_name) from demo_prospects;
reset role;
select is((select array_agg(who || ': ' || coalesce(array_to_string(names, ', '), '-') order by who) from seen),
  array['A: -', 'M: Bright Electric, Comfort Air Pros', 'O: D Heating', 'S: -'],
  'owners read their agency''s prospects (a client in Deleted left out); admins and staff none');

-- ---------------------------------------------------------------- begin (D-f)

set local role service_role;
select throws_ok(format('select demo_chat_begin(%s, null)', (select r from fx)), 'DM002', 'This client has no demo line.', 'begin: a client with no prospect');
select throws_ok(format('select demo_chat_begin(%s, null)', (select d from fx)), 'DM002', 'This client has no demo line.', 'begin: never in the demo workspace');
select is(demo_chat_begin((select z from fx), null), null::jsonb, 'begin: a client in Deleted gets nothing');
select throws_ok(format('select demo_chat_begin(%s, %L)', (select p from fx), 'Ana1'), '22023', null, 'a first name of letters only');
update fx set b1 = demo_chat_begin(p, ' Ana ');
reset role;
select is((select count(*) from calls where client_id in (select z from fx union select d from fx union select r from fx)), 0::bigint, '... the refusals wrote nothing');
select is((select array[b1 ->> 'gen', (b1 ? 'session')::text, (b1 ? 'call')::text, (b1 ? 'contact')::text] from fx), array['1', 'true', 'true', 'true'],
  'the service role begins a chat: the session, its generation 1, the call and the contact');
select is((select format('%s|%s|%s|%s|%s', first_name, phone, source, imported_at is null, email is null) from contacts where id = (select (b1 ->> 'contact')::bigint from fx)),
  'Ana|+16105550100|Typed demo|t|t', '... the contact: the typed name, the first fictional number, "Typed demo", a lead, no email');
select is((select format('%s|%s|%s|%s|%s|%s|%s', provider, direction, answered, handled_by, contact_new, contact_id = (select (b1 ->> 'contact')::bigint from fx), outcome is null)
           from calls where id = (select (b1 ->> 'call')::bigint from fx)),
  'demo|in|t|receptionist|t|t|t', '... the call: provider demo, in, answered, the receptionist''s, its contact new');
select is((select format('%s|%s|%s|%s|%s|%s|%s|%s|%s', kind, socket_gen, key_used_at is not null, key_sha256 is not null, notice_sent_at is not null, caller_verified,
                         socket_open_at is null, call_id = (select (b1 ->> 'call')::bigint from fx), contact_id = (select (b1 ->> 'contact')::bigint from fx))
           from receptionist_sessions where id = (select pg_temp.sess(b1) from fx)),
  'live|1|t|t|t|f|t|t|t', '... the session: live at generation 1, its key spent, the notice sent, the caller unverified');
select is((select count(*) from private.automation_events where client_id = (select p from fx) and kind = 'call.missed'), 0::bigint, '... no call.missed event');
select is((select count(*) from consents where client_id = (select p from fx)), 0::bigint, '... and no consent row');
select is((select count(*) from activities where contact_id = (select (b1 ->> 'contact')::bigint from fx) and type = 'call'), 1::bigint,
  '... the call is on the contact''s timeline');
set local role service_role;
update fx set b2 = demo_chat_begin(p, null), b3 = demo_chat_begin(p, 'Bo');
reset role;
select is((select array_agg(k.first_name || ' ' || k.phone order by k.phone) from contacts k where k.client_id = (select p from fx)),
  array['Ana +16105550100', 'Demo caller +16105550101', 'Bo +16105550102'], 'each chat takes the next free number; no name is "Demo caller"');

-- ---------------------------------------------------------------- each line saved

set local role service_role;
select lives_ok(format('select receptionist_text_save(%s, %L, 1, pg_temp.turns(), %L)', (select p from fx), (select pg_temp.sess(b1) from fx), '{"asks": 2}'),
  'text save: the turns and the brain state');
reset role;
select is((select array[turns::text, brain::text] from receptionist_sessions where id = (select pg_temp.sess(b1) from fx)),
  array[jsonb_build_array(jsonb_build_object('who', 'caller', 'text', 'My furnace stopped, card ' || private.mask_sensitive('4111 1111 1111 1111')),
                          jsonb_build_object('who', 'receptionist', 'text', 'I can find a time.'))::text, '{"asks": 2}'],
  '... stored masked, each line on one line');
select isnt((select turns::text from receptionist_sessions where id = (select pg_temp.sess(b1) from fx)) ~ '4111 1111 1111 1111', true, '... the card number is not kept');
set local role service_role;
select throws_ok(format('select receptionist_text_save(%s, %L, 2, %L, null)', (select p from fx), (select pg_temp.sess(b1) from fx), '[]'), 'RC023', 'This call has ended.',
  'an older or other generation is refused');
select throws_ok(format('select receptionist_text_save(%s, %L, 1, %L, null)', (select q from fx), (select pg_temp.sess(b1) from fx), '[]'), 'RC023', 'This call has ended.',
  'another client''s session is refused');
select throws_ok(format('select receptionist_text_save(%s, %L, 1, %L, null)', (select p from fx), (select pg_temp.sess(b1) from fx), '[{"who": "model", "text": "x"}]'),
  '22023', null, 'a turn is the caller''s or the receptionist''s');
select throws_ok(format('select receptionist_text_save(%s, %L, 1, %L, null)', (select p from fx), (select pg_temp.sess(b1) from fx), '{"who": "caller"}'),
  '22023', null, 'turns are a list');

-- ---------------------------------------------------------------- a message (§4.4)

update fx set task1 = receptionist_message_take(p, pg_temp.sess(b1), 1, E'Call me back about the furnace,\n card 4111 1111 1111 1111');
reset role;
select is((select format('%s|%s|%s|%s|%s', t.title, t.assignee_user_id, t.contact_id = (select (b1 ->> 'contact')::bigint from fx), t.due_at is null, t.done_at is null)
           from tasks t where t.id = (select task1 from fx)),
  'Call back Ana: left a message with the receptionist|11111111-1111-1111-1111-111111111111|t|t|t',
  'message take: a task for message_to on the contact');
select is((select array_agg(body ->> 'text') from activities where contact_id = (select (b1 ->> 'contact')::bigint from fx) and type = 'note'),
  array['Message for the team: Call me back about the furnace, card ' || private.mask_sensitive('4111 1111 1111 1111')], '... the message masked on the contact''s timeline');
select is((select format('%s|%s|%s', jsonb_array_length(actions), actions -> 0 ->> 'tool', actions #>> '{0,ids,task_id}' = (select task1 from fx)::text)
           from receptionist_sessions where id = (select pg_temp.sess(b1) from fx)),
  '1|take_message|t', '... and the action on the session');
set local role service_role;
select throws_ok(format('select receptionist_message_take(%s, %L, 1, null)', (select p from fx), (select pg_temp.sess(b1) from fx)), 'DM003', 'This call already took a message.',
  'a second message on the session is refused');
select throws_ok(format('select receptionist_message_take(%s, %L, 0, null)', (select p from fx), (select pg_temp.sess(b2) from fx)), 'RC023', 'This call has ended.',
  'an older generation is refused');
reset role;
select is((select count(*) from tasks where client_id = (select p from fx)), 1::bigint, '... one task in all');
update receptionist_settings set message_to = '22222222-2222-2222-2222-222222222222' where client_id = (select p from fx);
set local role service_role;
update fx set task2 = receptionist_message_take(p, pg_temp.sess(b2), 1, null);
select is((select t.assignee_user_id::text from tasks t where t.id = (select task2 from fx)), '22222222-2222-2222-2222-222222222222', 'the task goes to message_to');
reset role;
update receptionist_settings set message_to = '33333333-3333-3333-3333-333333333333' where client_id = (select p from fx);
set local role service_role;
update fx set task3 = receptionist_message_take(p, pg_temp.sess(b3), 1, null);
select is((select t.assignee_user_id::text from tasks t where t.id = (select task3 from fx)), '11111111-1111-1111-1111-111111111111', '... else, when message_to cannot reach the client, the agency''s first owner');
reset role;
select is((select array_agg(t.title order by t.id) from tasks t where t.client_id = (select p from fx) and t.id <> (select task1 from fx)),
  array['Call back Demo caller: left a message with the receptionist', 'Call back Bo: left a message with the receptionist'], '... each with the caller''s name');

-- ---------------------------------------------------------------- the end (§4.3)

set local role service_role;
select is(receptionist_session_end((select p from fx), (select pg_temp.sess(b1) from fx), 1,
                                   jsonb_build_object('outcome', 'message_taken', 'next', jsonb_build_object('kind', 'hang_up'), 'handover_reason', null,
                                                      'life_safety', false, 'turns', pg_temp.turns(), 'ai_cost_microcents', 1234)),
  (select (b1 ->> 'call')::bigint from fx), 'end: answers the call');
reset role;
update fx set ended1 = (select ended_at from receptionist_sessions where id = (select pg_temp.sess(b1) from fx));
select is((select format('%s|%s|%s|%s|%s|%s|%s|%s', ended_at is not null, seconds >= 0, outcome, next, life_safety, ai_cost_microcents, brain is null, jsonb_array_length(actions))
           from receptionist_sessions where id = (select pg_temp.sess(b1) from fx)),
  't|t|message_taken|{"kind": "hang_up"}|f|1234|t|1', '... the session ended with its outcome, next and cost; the brain state dropped, the actions kept');
select is((select format('%s|%s', c.outcome, c.duration_seconds = s.seconds) from calls c join receptionist_sessions s on s.call_id = c.id
           where s.id = (select pg_temp.sess(b1) from fx)),
  'message_taken|t', '... the call''s outcome and length');
select is((select format('%s|%s|%s|%s', origin, status, source_ref is null, body) from call_transcripts where call_id = (select (b1 ->> 'call')::bigint from fx)),
  E'receptionist|done|t|Caller: My furnace stopped, card ' || private.mask_sensitive('4111 1111 1111 1111') || E'\nReceptionist: I can find a time.',
  '... and one transcript of the masked turns, the receptionist''s, done');
set local role service_role;
select is(receptionist_session_end((select p from fx), (select pg_temp.sess(b1) from fx), 1, '{"outcome": "booked"}'), null::bigint, 'end again answers null');
reset role;
select is((select format('%s|%s|%s', (select count(*) from call_transcripts where client_id = (select p from fx)), s.outcome, s.ended_at = (select ended1 from fx))
           from receptionist_sessions s where s.id = (select pg_temp.sess(b1) from fx)),
  '1|message_taken|t', '... and changes nothing');
set local role service_role;
select throws_ok(format('select receptionist_text_save(%s, %L, 1, %L, null)', (select p from fx), (select pg_temp.sess(b1) from fx), '[]'), 'RC023', 'This call has ended.',
  'text save on an ended session is refused');
select throws_ok(format('select receptionist_session_end(%s, %L, 2, %L)', (select p from fx), (select pg_temp.sess(b2) from fx), '{}'), 'RC023', 'This call has ended.',
  'end at an older generation is refused');
select throws_ok(format('select receptionist_session_end(%s, %L, 1, %L)', (select p from fx), (select pg_temp.sess(b2) from fx), '{"outcome": "great"}'), '23514', null,
  'an outcome off the list is refused');
reset role;
select is((select ended_at from receptionist_sessions where id = (select pg_temp.sess(b2) from fx)), null::timestamptz, '... and writes nothing');
set local role service_role;
select lives_ok(format('select receptionist_session_end(%s, %L, 1, %L)', (select p from fx), (select pg_temp.sess(b2) from fx),
                       '{"outcome": "emergency", "life_safety": true, "handover_reason": "life_safety", "actions": [], "turns": []}'),
  'a gas chat ends');
reset role;
select is((select format('%s|%s|%s|%s|%s', s.outcome, s.life_safety, s.handover_reason, c.outcome, t.body = '') from receptionist_sessions s
           join calls c on c.id = s.call_id join call_transcripts t on t.call_id = c.id where s.id = (select pg_temp.sess(b2) from fx)),
  'emergency|t|life_safety|emergency|t', '... with life_safety, the call''s outcome emergency, and its (empty) transcript');
-- DS-2 review I1 (D-g): nothing sends: begin, text save, message take and end queue no engine event of any kind and no message
select is((select count(*) from private.automation_events where client_id = (select p from fx)), 0::bigint,
  'no engine event of any kind for the demo client: begin, text save, message take, end');
select is((select count(*) from messages where client_id = (select p from fx)), 0::bigint, '... and no message of any channel');

-- ---------------------------------------------------------------- 100 chats (D-f)

insert into contacts (client_id, first_name, phone) select (select p from fx), 'Filler', '+1610555' || lpad(i::text, 4, '0') from generate_series(103, 199) i;
set local role service_role;
select throws_ok(format('select demo_chat_begin(%s, null)', (select p from fx)), 'DM004', 'This demo has used its 100 chats. Start a new prospect for more.',
  'the 101st chat is refused');
reset role;
select is((select array[(select count(*) from calls where client_id = (select p from fx)), (select count(*) from receptionist_sessions where client_id = (select p from fx))]),
  array[3::bigint, 3::bigint], '... and writes nothing');
delete from contacts where client_id = (select p from fx) and phone = '+16105550150';
set local role service_role;
update fx set b4 = demo_chat_begin(p, null);
reset role;
select is((select k.phone from contacts k where k.id = (select (b4 ->> 'contact')::bigint from fx)), '+16105550150', 'a freed number is taken again');
reset role;

-- ---------------------------------------------------------------- DS-2 review I2: another client's session, and a client in Deleted

set local role service_role;
select throws_ok(format('select receptionist_session_end(%s, %L, 1, %L)', (select q from fx), (select pg_temp.sess(b3) from fx), '{}'),
  'RC023', 'This call has ended.', 'end: another client''s session is refused');
select throws_ok(format('select receptionist_message_take(%s, %L, 1, null)', (select q from fx), (select pg_temp.sess(b3) from fx)),
  'RC023', 'This call has ended.', 'message take: another client''s session is refused');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where id = (select p from fx);
set local role service_role;
select is(receptionist_session_end((select p from fx), (select pg_temp.sess(b4) from fx), 1, '{}'), null::bigint, 'end: a client in Deleted gets null');
select throws_ok(format('select receptionist_text_save(%s, %L, 1, %L, null)', (select p from fx), (select pg_temp.sess(b4) from fx), '[]'),
  'RC023', 'This call has ended.', 'text save: a client in Deleted is refused');
select throws_ok(format('select receptionist_message_take(%s, %L, 1, null)', (select p from fx), (select pg_temp.sess(b4) from fx)),
  'RC023', 'This call has ended.', 'message take: a client in Deleted is refused');
reset role;
select is((select array[(s.ended_at is null)::text, (select count(*) from call_transcripts t where t.call_id = s.call_id)::text]
           from receptionist_sessions s where s.id = (select pg_temp.sess(b4) from fx)), array['true', '0'], '... and nothing was written');

select * from finish();
rollback;

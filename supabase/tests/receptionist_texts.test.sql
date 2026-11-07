begin;
create extension if not exists pgtap with schema extensions;
select plan(85);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task RXb-2 (spec rx-receptionist-spec.md revision 2.2, §8.4 text_link, §10.8, §15.1, §15.3, §15.4; C2, NI2, NI3, Nm2, Nm4, Nm5): texts on
-- a call.
--  * receptionist_text_begin (service role): only a live session of this client at its socket's generation (RC023), never a funding or
--    healthcare client (RC001), the call's own contact (RC021), a caller verified exactly (TN-Validation-Passed-A) whose contact's phone is
--    the call's From (RC027), on a number whose texting campaign lists phone-call sign-ups (RC019), a link to send (RC028). The yes goes to
--    private.receptionist_text_consents (plain ids, masked words, one row a call), never to public.consents.
--  * the send: message_begin takes the session only from server code (never with a person, Auto-pilot or a system mark), as a transactional
--    text from the number the call came in on; send_gate gate 3 accepts the call's yes only for a send naming that same live session, to
--    the same contact and phone, at most 3 (counted by message_begin after a send, never on a hold); a workflow never carries it.
--  * receptionist_text_held: the team task with the request on any hold or block, once a call and kind.
--  * receptionist_texts_page (service role, the booking page's way): the public page by the client's booking slug shows the business name and nothing else.
-- Fixtures (superuser, C296; rolled back at the end): agency 1 (owner O, staff M who takes the receptionist's messages, staff P who owns Ann).
-- Harbor Air (A; texting approved): numbers PN1 (+13125550100, the campaign lists phone-call sign-ups) and PN2 (+13125550109, not listed);
-- Ann +13125550111 (P's), Bea +13125550122, both in a zone where texts may go now; calendars general (no service, made first) and visit
-- (Furnace tune-up); Ann's visits in 2 hours (too soon to move), in 3 days (reschedule; its deposit paid) and in 5 days waiting for its
-- deposit (pay); a third number PN5 (+13125550105, listed). Bay Plumbing (B), Fund Co (F, a funding pack), Gone Co (Z, in Deleted).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333');
insert into agencies (name, is_demo) values ('agency-1', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, u.u::uuid, u.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('22222222-2222-2222-2222-222222222222', 'staff'),
            ('33333333-3333-3333-3333-333333333333', 'staff')) u (u, r);
insert into clients (agency_id, name, pack_key, timezone)
  select a.id, v.n, v.p, 'America/Chicago' from agencies a, (values ('Harbor Air', null), ('Bay Plumbing', null), ('Fund Co', 'funding'), ('Gone Co', null)) v (n, p);
-- a place's zone where it is now between p_from and p_to o'clock (contacts take Area/Location zones only): 13 to 18 is inside the quiet
-- window every day (9 to 20, Sunday from 12), 1 to 6 outside it
create function pg_temp.zone_at(p_from int, p_to int) returns text language sql as $$
  select z.name from pg_timezone_names z
  where z.name ~ '^(America|Europe|Asia|Africa|Australia|Pacific|Atlantic)/[A-Za-z_]+$' and extract(hour from now() at time zone z.name) between p_from and p_to
  order by z.name limit 1
$$;
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'twilio', 'approved', 'twilio' from clients;
insert into phone_numbers (client_id, provider, e164, provider_ref, voice_on, text_optin_listed)
  select c.id, 'twilio', v.e, v.r, true, v.l from clients c
  join (values ('Harbor Air', '+13125550100', 'PN1', true), ('Harbor Air', '+13125550109', 'PN2', false), ('Bay Plumbing', '+13125550200', 'PN3', true),
               ('Fund Co', '+13125550300', 'PN4', true), ('Harbor Air', '+13125550105', 'PN5', true)) v (n, e, r, l) on v.n = c.name;
insert into contacts (client_id, first_name, phone, timezone, owner_user_id)
  select c.id, v.f, v.p, pg_temp.zone_at(13, 18), v.o::uuid from clients c
  join (values ('Harbor Air', 'Ann', '+13125550111', '33333333-3333-3333-3333-333333333333'), ('Harbor Air', 'Bea', '+13125550122', null),
               ('Fund Co', 'Fred', '+13125550144', null)) v (n, f, p, o) on v.n = c.name;
insert into services (client_id, name, duration_min, price_cents, deposit_cents)
  select id, 'Furnace tune-up', 60, 12900, 2500 from clients where name = 'Harbor Air';
insert into availability_schedules (client_id, owner_user_id, name, timezone)
  select id, '11111111-1111-1111-1111-111111111111', 'S', 'America/Chicago' from clients where name = 'Harbor Air';
insert into calendars (client_id, name, slug, type, owner_user_id, service_id, duration_min)
  select c.id, v.n, v.n, 'personal', '11111111-1111-1111-1111-111111111111', (select s.id from services s where s.client_id = c.id and v.svc), 60
  from clients c, (values ('general', false), ('visit', true)) v (n, svc) where c.name = 'Harbor Air' order by v.n;
insert into calendar_members (client_id, calendar_id, user_id, schedule_id)
  select k.client_id, k.id, '11111111-1111-1111-1111-111111111111', s.id from calendars k join availability_schedules s on s.client_id = k.client_id;
insert into receptionist_settings (client_id, status, record, message_to)
  select id, 'live', false, '22222222-2222-2222-2222-222222222222' from clients where name in ('Harbor Air', 'Fund Co', 'Gone Co');

create temp table fx as
select (select id from clients where name = 'Harbor Air') as a, (select id from clients where name = 'Bay Plumbing') as b,
       (select id from clients where name = 'Fund Co') as f, (select id from clients where name = 'Gone Co') as z,
       (select booking_slug from clients where name = 'Harbor Air') as slug,
       (select booking_slug from clients where name = 'Fund Co') as f_slug, (select booking_slug from clients where name = 'Gone Co') as z_slug,
       (select booking_slug from clients where name = 'Bay Plumbing') as b_slug,
       (select id from contacts where first_name = 'Ann') as ann, (select id from contacts where first_name = 'Bea') as bea,
       (select id from contacts where first_name = 'Fred') as fred, (select id from services where name = 'Furnace tune-up') as tune;
insert into appointments (client_id, contact_id, calendar_id, title, starts_at, ends_at, assigned_user_id)
  select x.a, x.ann, k.id, v.t, now() + v.d, now() + v.d + interval '1 hour', '11111111-1111-1111-1111-111111111111'
  from fx x join calendars k on k.client_id = x.a and k.slug = 'visit', (values ('Soon', interval '2 hours'), ('Tune-up', interval '3 days'), ('Deposit visit', interval '5 days')) v (t, d);
insert into booking_payments (appointment_id, client_id, price_cents, deposit_cents, state)
  select a.id, a.client_id, 12900, 2500, case a.title when 'Deposit visit' then 'pending' else 'paid' end from appointments a where a.title in ('Deposit visit', 'Tune-up');

-- a call in on a number for a contact, and its live session with its socket's claim at generation 1 (fixtures, C296): the caller's number,
-- and whether Twilio attested it exactly (calls.caller_verified, copied by begin)
create function pg_temp.session(p_client bigint, p_sid text, p_contact bigint, p_number text, p_from text, p_verified boolean) returns uuid
language sql as $$
  with c as (
    insert into calls (client_id, contact_id, phone_number_id, provider, provider_call_id, direction, caller_verified, started_at)
    select p_client, p_contact, (select n.id from phone_numbers n where n.e164 = p_number), 'twilio', p_sid, 'in', p_verified, now()
    returning id, client_id, contact_id
  )
  insert into receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at, socket_open_at, socket_gen, notice_sent_at)
  select c.client_id, c.id, c.contact_id, 'live', private.phone_hash(p_from), p_verified, sha256(convert_to(gen_random_uuid()::text, 'UTF8')), now(), now(), 1, now()
  from c
  returning id;
$$;
create temp table s as
select pg_temp.session((select a from fx), 'CA1', (select ann from fx), '+13125550100', '+13125550111', true) as s1,
       pg_temp.session((select a from fx), 'CA2', (select ann from fx), '+13125550100', '+13125550111', true) as s2,
       pg_temp.session((select a from fx), 'CA3', (select ann from fx), '+13125550100', '+13125550111', false) as s3,
       pg_temp.session((select a from fx), 'CA4', (select ann from fx), '+13125550100', '+13125550199', true) as s4,
       pg_temp.session((select a from fx), 'CA5', (select ann from fx), '+13125550109', '+13125550111', true) as s5,
       pg_temp.session((select a from fx), 'CA6', (select bea from fx), '+13125550100', '+13125550122', true) as s6,
       pg_temp.session((select a from fx), 'CA7', (select ann from fx), '+13125550100', '+13125550111', true) as s7,
       pg_temp.session((select f from fx), 'CAF', (select fred from fx), '+13125550300', '+13125550144', true) as sf,
       pg_temp.session((select a from fx), 'CA8', (select ann from fx), '+13125550105', '+13125550111', true) as s8,
       pg_temp.session((select a from fx), 'CA9', (select ann from fx), '+13125550100', '+13125550111', true) as s9;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'Gone Co';

create function pg_temp.begin(p_session uuid, p_kind text default 'booking', p_service bigint default null, p_answer text default 'Yes, please.',
                              p_gen int default 1, p_client bigint default null) returns jsonb language sql as $$
  select public.receptionist_text_begin(coalesce(p_client, (select a from fx)), p_session, p_gen, p_kind, p_service,
                                        'Can I text that to the number you''re calling from? Message and data rates may apply.', p_answer);
$$;
-- a text as the receptionist's live text tool asks message_begin for it (sendOneOff): the call's session and its number
create function pg_temp.text(p_contact bigint, p_send jsonb) returns jsonb language sql as $$
  select public.message_begin((select a from fx), p_contact,
    jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'body', 'Harbor Air: here is the booking page you asked for: https://app.example.test/b/x',
                       'request_id', gen_random_uuid(), 'provider', 'twilio', 'send_anyway', true, 'from', '+13125550100') || p_send);
$$;
create function pg_temp.went(p jsonb) returns text language sql as $$
  select case when (p ->> 'go')::boolean then 'go' else coalesce(p ->> 'reason', p ->> 'decision', 'none') end $$;
create function pg_temp.sent(p_session uuid) returns int language sql as $$
  select texts_sent from private.receptionist_text_consents where session_id = p_session $$;
grant select on fx, s to service_role, anon, authenticated;

-- ---------------------------------------------------------------- the table, who may call what

select is((select relrowsecurity from pg_class where oid = 'private.receptionist_text_consents'::regclass), true, 'the text consents have row-level security');
select is((select array_agg(has_table_privilege(r, 'private.receptionist_text_consents', p) order by r, p)
           from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p),
  array_fill(false, array[12]), 'no API role reads or writes them');
select is((select count(*) from pg_constraint where conrelid = 'private.receptionist_text_consents'::regclass and contype = 'f'), 0::bigint,
  'plain ids, no foreign keys: erase, purge and contact deletion never touch the evidence (Nm2)');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_text_begin(bigint, uuid, integer, text, bigint, text, text)',
                             'public.receptionist_text_held(bigint, uuid, integer, text, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'the two text definers are the service role''s only');
select is((select array_agg(has_function_privilege(r, 'public.receptionist_texts_page(text)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'the public page''s read is the service role''s only, as the booking page''s (anon runs proposal_view only, Ruling 52)');
select is((select array_agg(has_function_privilege(r, 'private.receptionist_text_ok(bigint, bigint, text, uuid)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'the gate''s session check is no API role''s');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname, p.proname) in (('public', 'receptionist_text_begin'), ('public', 'receptionist_text_held'), ('public', 'receptionist_texts_page'),
                                            ('private', 'receptionist_text_ok'), ('private', 'send_gate'), ('public', 'message_begin'),
                                            ('public', 'receptionist_find_times'), ('public', 'receptionist_book'))
             and p.proconfig @> array['search_path=""']), 9::bigint,
  'each new or re-made function runs with an empty search_path (send_gate''s 9-argument wrapper too)');
select is((select array_agg(p.proname::text || ':' || p.pronargs order by p.proname, p.pronargs) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname, p.proname) in (('private', 'send_gate'), ('public', 'message_begin'), ('public', 'receptionist_find_times'), ('public', 'receptionist_book'))),
  array['message_begin:3', 'receptionist_book:8', 'receptionist_find_times:5', 'send_gate:9', 'send_gate:11'], -- Task F1-1: the template key, 11th
  'no overloads: send_gate keeps only its 9-argument wrapper');
select is((select array_agg(has_function_privilege(r, 'public.message_begin(bigint, bigint, jsonb)', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'message_begin stays the service role''s only');

-- ---------------------------------------------------------------- the yes (receptionist_text_begin)

create temp table consents_before as select count(*) as n from consents;
select is(pg_temp.begin((select s1 from s), p_answer => 'Yes, and my card is 4111 1111 1111 1111.'),
  jsonb_build_object('contact_id', (select ann from fx), 'from', '+13125550100', 'business', 'Harbor Air', 'timezone', 'America/Chicago', 'pack_key', null,
                     'demo', false, 'path', '/b/' || (select slug from fx) || '/general', 'appointment_id', null),
  'a verified caller on a listed number: the call''s number to text from, and the default booking page');
select is((select row(t.client_id, t.contact_id, t.phone_sha256, t.call_sid, t.stir_verstat, t.question, t.texts_sent)::text
           from private.receptionist_text_consents t where t.session_id = (select s1 from s)),
  (select row(x.a, x.ann, private.phone_hash('+13125550111'), 'CA1', 'TN-Validation-Passed-A',
              'Can I text that to the number you''re calling from? Message and data rates may apply.', 0)::text from fx x),
  'the yes is kept privately: the session, the contact, the caller''s number''s hash, the call, the attestation, code''s question, no text yet');
select ok((select translate(answer, ' -', '') !~ '[0-9]{13}' and answer like 'Yes, and my card is %' from private.receptionist_text_consents where session_id = (select s1 from s)),
  'the answer is kept masked');
select is((select count(*) from consents), (select n from consents_before), 'nothing is written to public.consents (C2)');
select is(pg_temp.begin((select s1 from s), p_answer => 'Sure.') ->> 'from', '+13125550100', 'a second yes on the call ...');
select is((select count(*) from private.receptionist_text_consents where session_id = (select s1 from s)), 1::bigint, '... keeps the one row of the call');
select is(pg_temp.begin((select s1 from s), 'booking', (select tune from fx)) ->> 'path', '/b/' || (select slug from fx) || '/visit',
  'a service named: its own booking page');
select is((pg_temp.begin((select s1 from s), 'reschedule') ->> 'appointment_id')::bigint,
  (select id from appointments where title = 'Tune-up'), 'reschedule: the caller''s next visit that can still move (not one too soon to change)');
select is((pg_temp.begin((select s1 from s), 'pay') ->> 'appointment_id')::bigint,
  (select id from appointments where title = 'Deposit visit'), 'pay: the caller''s visit waiting for its deposit (a paid one is not)');
select is(pg_temp.begin((select s8 from s)) ->> 'from', '+13125550105', 'a call on another listed number texts from that number (Nm4)');
select throws_ok(format('select pg_temp.begin(%L, ''reschedule'')', (select s6 from s)), 'RC028', 'There is no link to send for that request.',
  'nothing to move: no link, and nothing kept');
select is((select count(*) from private.receptionist_text_consents where session_id = (select s6 from s)), 0::bigint, '... no yes is kept for it');
select throws_ok(format('select pg_temp.begin(%L)', (select s3 from s)), 'RC027', 'Texts go only to a caller whose number is confirmed.',
  'a caller Twilio did not attest exactly (TN-Validation-Passed-A) is never texted (NI2)');
select throws_ok(format('select pg_temp.begin(%L)', (select s4 from s)), 'RC027', 'Texts go only to a caller whose number is confirmed.',
  'nor one whose contact''s phone is not the number the call came from');
select throws_ok(format('select pg_temp.begin(%L)', (select s5 from s)), 'RC019', 'Texts need the texting campaign to list phone-call sign-ups first.',
  'nor on a number whose texting campaign does not list phone-call sign-ups (text_optin_listed off)');
select is((select count(*) from private.receptionist_text_consents where session_id in ((select s3 from s), (select s4 from s), (select s5 from s))), 0::bigint,
  '... and none of them keeps a yes');
-- Fix round 1 (EN556 I1): the text goes from the number the call came in on, so only through that number's own phone account (Twilio): a
-- client that texts through GoHighLevel would send it from another number, under a campaign nobody checked lists phone-call sign-ups
update messaging_settings set sms_provider = 'ghl', a2p_provider = 'ghl' where client_id = (select a from fx);
select throws_ok(format('select pg_temp.begin(%L)', (select s9 from s)), 'RC029',
  'Texts on a call go only through the phone account the call came in on.', 'I1: a client texting through GoHighLevel is not texted on a call');
select is((select count(*) from private.receptionist_text_consents where session_id = (select s9 from s)), 0::bigint, '... and keeps no yes');
update messaging_settings set sms_provider = 'twilio', a2p_provider = 'twilio' where client_id = (select a from fx);
select throws_ok(format('select pg_temp.begin(%L, p_gen => 0)', (select s2 from s)), 'RC023', 'This call has ended.', 'a socket the reconnect replaced records nothing');
select throws_ok(format('select pg_temp.begin(%L, p_client => %s)', (select s1 from s), (select b from fx)), 'RC023', 'This call has ended.', 'nor another client''s session');
select throws_ok(format('select pg_temp.begin(%L, p_client => %s)', (select sf from s), (select f from fx)), 'RC001',
  'The receptionist isn''t available for this kind of business.', 'funding is never texted by the receptionist');
select throws_ok(format('select pg_temp.begin(%L, ''invoice'')', (select s2 from s)), '22023', null, 'only a booking, reschedule or pay link');
select throws_ok(format('select pg_temp.begin(%L, ''pay'', %s)', (select s2 from s), (select tune from fx)), '22023', null, 'a service names a booking page only');
select throws_ok(format('select pg_temp.begin(%L, p_answer => %L)', (select s2 from s), '  '), '22023', null, 'never without the caller''s answer');

-- ---------------------------------------------------------------- the send: message_begin and send_gate gate 3

select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s1 from s)))), 'go',
  'the call''s own text goes under the call''s yes (Ann has no consent row)');
select is(pg_temp.sent((select s1 from s)), 1, '... counted once it may go');
select is(pg_temp.went(pg_temp.text((select ann from fx), '{}')), 'NO_CONSENT', 'the same text with no session: the normal rule, no consent');
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s7 from s)))), 'NO_CONSENT',
  'another live call with no yes of its own: refused (a later call)');
select is(pg_temp.went(pg_temp.text((select bea from fx), jsonb_build_object('receptionist_session', (select s1 from s)))), 'NO_CONSENT',
  'another contact with this call''s yes: refused');
insert into contacts (client_id, first_name, phone, timezone) select a, 'Ann Two', '+13125550111', pg_temp.zone_at(13, 18) from fx;
select is(pg_temp.went(pg_temp.text((select id from contacts where first_name = 'Ann Two'), jsonb_build_object('receptionist_session', (select s1 from s)))), 'NO_CONSENT',
  '... even one with the same phone (the yes is the contact''s own)');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', gen_random_uuid()))$$, (select ann from fx)),
  '22023', 'a receptionist''s text goes from the number the call came in on', 'a session that is no call''s: refused');
-- Fix round 1 (EN556 N1): a test call's session never texts, even with a yes written for it (a superuser fixture, C296: no definer writes
-- one for a test session)
create temp table tc as
with c as (insert into calls (client_id, contact_id, phone_number_id, provider, provider_call_id, direction, caller_verified, started_at)
           select x.a, x.ann, (select n.id from phone_numbers n where n.e164 = '+13125550100'), 'twilio', 'CAT', 'in', true, now() from fx x returning id),
     t as (insert into receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at, socket_gen, notice_sent_at)
           select x.a, c.id, x.ann, 'test_call', private.phone_hash('+13125550111'), true, sha256('test'::bytea), now(), 1, now() from fx x, c returning id)
select id from t;
insert into private.receptionist_text_consents (client_id, session_id, contact_id, phone_sha256, call_sid, stir_verstat, question, answer)
  select x.a, t.id, x.ann, private.phone_hash('+13125550111'), 'CAT', 'TN-Validation-Passed-A', 'Can I text that?', 'Yes.' from fx x, tc t;
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select id from tc)))), 'NO_CONSENT',
  'N1: a test call''s session never texts, even with a yes written for it');
-- the gate itself: a send naming a session is held to the call's yes, which covers a transactional text only
select is(array[private.send_gate((select a from fx), (select ann from fx), 'email', 'transactional', null, null, null, true, now(),
                                  jsonb_build_object('receptionist_session', (select s1 from s))) ->> 'reason',
                private.send_gate((select a from fx), (select ann from fx), 'sms', 'marketing', null, null, null, true, now(),
                                  jsonb_build_object('receptionist_session', (select s1 from s))) ->> 'reason'],
  array['NO_CONSENT', 'NO_CONSENT'], 'the gate takes the call''s yes for a transactional text only, never an email or a marketing text');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L, 'user_id', '11111111-1111-1111-1111-111111111111'))$$,
                        (select ann from fx), (select s1 from s)), '22023', 'a receptionist''s text is the call''s own, from server code only',
  'a person''s send never carries a session');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L, 'ai_assist', 'auto', 'ai_sources', '{}'::jsonb, 'reply_to', '999999999999'))$$,
                        (select ann from fx), (select s1 from s)), '22023', 'a receptionist''s text is the call''s own, from server code only', 'nor Auto-pilot''s');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L, 'system', 'invoice'))$$, (select ann from fx), (select s1 from s)),
  '22023', 'a receptionist''s text is the call''s own, from server code only', 'nor a system send');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L, 'purpose', 'marketing'))$$, (select ann from fx), (select s1 from s)),
  '22023', 'a receptionist''s text is the call''s own, from server code only', 'it is a transactional text');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L, 'channel', 'email', 'subject', 'Hi'))$$, (select ann from fx), (select s1 from s)),
  '22023', 'a receptionist''s text is the call''s own, from server code only', '... never an email');
select throws_ok(format($$select pg_temp.text(%s, '{"receptionist_session": "not-a-session"}')$$, (select ann from fx)),
  '22023', 'a receptionist''s text is the call''s own, from server code only', '... and names a session');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L, 'from', '+13125550109'))$$, (select ann from fx), (select s1 from s)),
  '22023', 'a receptionist''s text goes from the number the call came in on', 'it goes from the number the call came in on, never another (Nm4)');
select throws_ok(format($$select pg_temp.text(%s, jsonb_build_object('receptionist_session', %L) || '{"from": null}')$$, (select ann from fx), (select s1 from s)),
  '22023', 'a receptionist''s text goes from the number the call came in on', '... and names it');
-- a workflow's text: engine_begin calls the gate with its own last argument, so a session in its send is never read
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Texts', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select w.client_id, w.id, 1, '{"nodes": [{"id": "n_text01", "type": "action", "kind": "send_sms", "purpose": "transactional", "params": {}}]}'
  from workflows w where w.name = 'Texts';
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id and w.name = 'Texts';
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, locked_until)
  select w.client_id, w.id, w.current_version_id, x.ann, 'contact', x.ann, 'n_text01', 1, now(), clock_timestamp() + interval '120 seconds'
  from workflows w, fx x where w.name = 'Texts';
select is(pg_temp.went(public.engine_begin((select a from fx), (select id from enrollments where node_id = 'n_text01'),
                                           (select locked_until from enrollments where node_id = 'n_text01'), 'n_text01', 1, 'twilio',
                                           jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'body', 'Hi', 'receptionist_session', (select s2 from s)))),
  'NO_CONSENT', 'a workflow''s text never counts the call''s yes, whatever its send says');
-- quiet hours hold it: never counted, never sent later
select lives_ok(format('select pg_temp.begin(%L)', (select s2 from s)), 'the second call''s yes');
update contacts set timezone = pg_temp.zone_at(1, 6) where id = (select ann from fx);
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'QUIET_HOURS',
  'quiet hours hold the call''s text (never skipped)');
select is(pg_temp.sent((select s2 from s)), 0, '... and a hold is never counted (NI3)');
update contacts set timezone = pg_temp.zone_at(13, 18) where id = (select ann from fx);
-- a STOP, Do not disturb or a revoke still blocks
insert into private.sms_suppressions (client_id, phone_sha256, source) select a, private.phone_hash('+13125550111'), 'stop' from fx;
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'OPTED_OUT', 'a STOP still blocks it');
delete from private.sms_suppressions;
insert into contact_dnd (client_id, contact_id, channel, source) select a, ann, 'sms', 'manual' from fx;
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'DND', 'so does Do not disturb');
delete from contact_dnd;
insert into consents (client_id, contact_id, channel, purpose, status, source, evidence) select a, ann, 'sms', 'transactional', 'revoked', 'staff', 'asked' from fx;
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'OPTED_OUT', 'and a revoked consent');
update consents set status = 'granted' where contact_id = (select ann from fx);
select is(pg_temp.sent((select s2 from s)), 0, 'none of those is counted');
-- a standing consent does not widen the call's: an ended call's text is refused even so
update receptionist_sessions set ended_at = now() where id = (select s2 from s);
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'NO_CONSENT',
  'once the session ended, its texts stop, even for a contact with a standing consent');
delete from consents where contact_id = (select ann from fx);
update receptionist_sessions set ended_at = null where id = (select s2 from s);
update calls set duration_seconds = 60 where provider_call_id = 'CA2';
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'NO_CONSENT',
  'and once its call ended (the status step recorded it)');
update calls set duration_seconds = null where provider_call_id = 'CA2';
-- a changed phone
update contacts set phone = '+13125550177' where id = (select ann from fx);
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s1 from s)))), 'NO_CONSENT',
  'a contact whose phone changed since the yes: refused (the text goes only to the number the call came from)');
update contacts set phone = '+13125550111' where id = (select ann from fx);
-- at most 3 a call
select is(array[pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s1 from s)))),
                pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s1 from s)))),
                pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s1 from s))))],
  array['go', 'go', 'NO_CONSENT'], 'three texts a call: the fourth is refused');
select is(pg_temp.sent((select s1 from s)), 3, '... and the count stops at 3');
-- the same request again is the same message, counted once
create temp table req as select gen_random_uuid() as id;
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s), 'request_id', (select id from req)))), 'go',
  'a text of the second call');
select is(public.message_begin((select a from fx), (select ann from fx),
            jsonb_build_object('channel', 'sms', 'purpose', 'transactional', 'body', 'B', 'request_id', (select id from req), 'provider', 'twilio',
                               'from', '+13125550100', 'receptionist_session', (select s2 from s))) ->> 'existing', 'sending',
  'asked again with its request id: the same message');
select is(pg_temp.sent((select s2 from s)), 1, '... counted once');
select is((select count(*) from consents), (select n from consents_before), 'still nothing in public.consents');

-- ---------------------------------------------------------------- a hold: the team task (NI3)

create temp table held (n int, id bigint);
insert into held select 1, public.receptionist_text_held((select a from fx), (select s1 from s), 1, 'booking', (select tune from fx));
select is((select row(t.contact_id, t.assignee_user_id, t.title, t.due_at, t.done_at)::text from tasks t where t.id = (select id from held where n = 1)),
  (select row(x.ann, '33333333-3333-3333-3333-333333333333'::uuid,
              'Follow up with Ann: on a call, they asked for a text with the booking page for Furnace tune-up, and it could not be sent.',
              null::timestamptz, null::timestamptz)::text from fx x),
  'a held text: a task for the contact''s owner naming the request, no due date');
insert into held select 2, public.receptionist_text_held((select a from fx), (select s1 from s), 1, 'booking', null);
select is((select id from held where n = 2), (select id from tasks where engine_key = 'receptionist_text:' || (select s1 from s) || ':booking'),
  'asked again on the call: the same task');
select is((select count(*) from tasks where engine_key like 'receptionist_text:%'), 1::bigint, '... one a call and kind');
insert into held select 3, public.receptionist_text_held((select a from fx), (select s6 from s), 1, 'pay', null);
select is((select row(assignee_user_id, title)::text from tasks where id = (select id from held where n = 3)),
  row('22222222-2222-2222-2222-222222222222'::uuid, 'Follow up with Bea: on a call, they asked for a text with the link to pay for their visit, and it could not be sent.')::text,
  'a contact with no owner: the person who takes the receptionist''s messages');
update receptionist_settings set message_to = null where client_id = (select a from fx);
insert into held select 4, public.receptionist_text_held((select a from fx), (select s6 from s), 1, 'reschedule', null);
select is((select row(assignee_user_id, title)::text from tasks where id = (select id from held where n = 4)),
  row('11111111-1111-1111-1111-111111111111'::uuid, 'Follow up with Bea: on a call, they asked for a text with the link to change their visit, and it could not be sent.')::text,
  'nobody set: the agency''s first owner');
select throws_ok(format('select public.receptionist_text_held(%s, %L, 0, ''booking'', null)', (select a from fx), (select s1 from s)), 'RC023', 'This call has ended.',
  'a socket the reconnect replaced makes no task');
select throws_ok(format('select public.receptionist_text_held(%s, %L, 1, ''invoice'', null)', (select a from fx), (select s1 from s)), '22023', null, 'only the three kinds');
-- Fix round 1 (EN556 M3): the caller said yes and the call ended before the text could go: the gate refuses it (the yes counts only while the
-- session is live), and the team task is still made for that call, at whatever generation; a session that ended with no yes makes none
update receptionist_sessions set ended_at = now() where id in ((select s2 from s), (select s7 from s));
select is(pg_temp.went(pg_temp.text((select ann from fx), jsonb_build_object('receptionist_session', (select s2 from s)))), 'NO_CONSENT',
  'M3: a call that ended after its yes sends nothing ...');
insert into held select 5, public.receptionist_text_held((select a from fx), (select s2 from s), 0, 'booking', null);
select is((select row(contact_id, engine_key)::text from tasks where id = (select id from held where n = 5)),
  (select row(x.ann, 'receptionist_text:' || y.s2 || ':booking')::text from fx x, s y), '... and its team task is made');
select throws_ok(format('select public.receptionist_text_held(%s, %L, 1, ''booking'', null)', (select a from fx), (select s7 from s)), 'RC023', 'This call has ended.',
  'a call that ended with no yes makes no task');

-- ---------------------------------------------------------------- the public page by the booking slug (Nm5)

set local role service_role;
select is(public.receptionist_texts_page((select slug from fx)), '{"business": "Harbor Air"}'::jsonb, 'the page shows the business''s name and nothing else');
select is(public.receptionist_texts_page('no-such-business'), null, 'an unknown slug shows nothing');
select is(public.receptionist_texts_page((select f_slug from fx)), null, 'a funding client has no page (the receptionist never texts for it)');
select is(public.receptionist_texts_page((select z_slug from fx)), null, 'nor a client in Deleted');
select is(public.receptionist_texts_page(''), null, 'nor an empty slug');
select is(public.receptionist_texts_page((select b_slug from fx)), null, 'M2 (EN556): nor a client with no receptionist set up');
reset role;
set local role authenticated;
select throws_ok(format('select public.receptionist_texts_page(%L)', (select slug from fx)), '42501', null, 'a signed-in caller cannot call it');
reset role;
set local role anon;
select throws_ok(format('select public.receptionist_texts_page(%L)', (select slug from fx)), '42501', null, 'nor anon (Ruling 52)');
reset role;

select * from finish();
rollback;

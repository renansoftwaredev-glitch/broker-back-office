begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(185);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6c-4 (lead engine spec rev 8 "Deliverability plan", "Today's sends"; EN417, EN420; EN428 C9, C12, C13, C22, C32; carries C224, C226):
-- the seed tests, Google's spam rate, the health job's reads and writes (cap_today, paused_reason; never send_gate), a held prospecting
-- step that ends after 5 business days, moving a paused mailbox's leads, the gates' reads and writes, the start problem "a readable
-- mailbox with a passed seed test", the Health problem of a paused mailbox, Sending today's read and the person-time rate.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's: client A, its own ai-agency account (New York), and client X, an ai-agency account
-- that is not an own account. M owner, D admin, S staff assigned to A. A's outreach domains t1 (dana@t1 M's, priya@t1 D's, jordan@t1 S's) and
-- t2 (dana@t2 M's); X's x1 (dana@x1). Every mailbox connected on Sep 1, readable, cap 25. T is Tuesday 2026-10-27, 10:00 in New York.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values
    ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select id, v.n, 'ai-agency', 1, 'America/New_York' from agencies, (values ('A'), ('X')) v (n);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies);
insert into messaging_settings (client_id, email_provider, postal_address, outreach_email_mode) select id, 'gmail', '100 Main St, Tampa, FL 33602', 'automatic' from clients where name = 'A';
insert into companies (client_id, name, domain) select id, 'Harbor Air', 'harborair.example' from clients where name = 'A';
insert into sender_domains (client_id, domain, records)
  select c.id, v.d, '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients c join (values ('A', 't1.example'), ('A', 't2.example'), ('X', 'x1.example')) v (n, d) on v.n = c.name;
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at)
  select d.client_id, d.id, v.p::uuid, v.f, v.l, v.a, 'connected', true, 25, 25, '2026-09-01 14:00+00' from sender_domains d join (values
    ('t1.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t1.example'),
    ('t1.example', '55555555-5555-5555-5555-555555555555', 'Priya', 'Nand', 'priya@t1.example'),
    ('t1.example', '44444444-4444-4444-4444-444444444444', 'Jordan', 'Hale', 'jordan@t1.example'),
    ('t2.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t2.example'),
    ('x1.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@x1.example')) v (dn, p, f, l, a) on v.dn = d.domain;
insert into outbound_runs (client_id, kind, name, status, email_mode) select id, 'prospecting', 'run', 'running', 'automatic' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'X') as x,
       (select id from outbound_runs where name = 'run') as run,
       (select id from companies) as company,
       (select id from sender_domains where domain = 't1.example') as t1,
       (select id from sender_domains where domain = 't2.example') as t2,
       '2026-10-27 14:00:00+00'::timestamptz as t,
       -- C297: the account's zone and this week's Monday there, as the app counts weeks and days (never UTC's)
       (select timezone from clients where name = 'A') as tz,
       (select date_trunc('week', now() at time zone timezone)::date from clients where name = 'A') as monday;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
insert into ids select 'x1box', id from sender_mailboxes where address = 'dana@x1.example';
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
create function pg_temp.box(p_address text) returns bigint language sql as $$ select id from public.sender_mailboxes where address = p_address $$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- every seed in the inbox, but those named in p_spam (Spam) and p_promo (Promotions)
create function pg_temp.seeds(p_spam text[] default '{}', p_promo text[] default '{}') returns jsonb language sql as $$
  select jsonb_object_agg(s, case when s = any (p_spam) then 'spam' when s = any (p_promo) then 'promotions' else 'inbox' end)
  from unnest(array['gmail_1', 'gmail_2', 'google_workspace', 'outlook_1', 'outlook_2', 'microsoft_365', 'godaddy', 'yahoo']) s
$$;
-- C297: the start of p_at's day in the account's zone
create function pg_temp.day_start(p_at timestamptz) returns timestamptz language sql as $$
  select date_trunc('day', p_at at time zone tz) at time zone tz from fx
$$;
-- a contact at harborair.example
create function pg_temp.contact(p_k text) returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into public.contacts (client_id, first_name, email, timezone, company_id) select a, p_k, p_k || '@harborair.example', 'America/New_York', company from fx returning id into v;
  insert into ids values (p_k, v);
  return v;
end $$;
-- p_n outreach sends of mailbox p_box, one a minute back from p_at (newest first), to contact p_contact (else a fresh one each); C297: never
-- before the start of p_at's day in the account's zone, so sends made just after its midnight still fall on that day
create function pg_temp.sent(p_box bigint, p_n int, p_at timestamptz, p_status text default 'sent', p_code text default null, p_contact bigint default null,
                             p_source text default 'site') returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, error_code, subject, body, mailbox_id, content_sha256, address_source, created_at)
  select (select a from fx), coalesce(p_contact, pg_temp.contact('c' || p_box || '_' || extract(epoch from p_at)::bigint || '_' || g || '_' || coalesce(p_code, p_status))),
         'email', 'out', 'outreach', p_status, p_code, 'S', 'B', p_box, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), p_source,
         greatest(p_at - g * interval '1 minute', pg_temp.day_start(p_at))
  from generate_series(1, p_n) g
$$;
-- Fix round 1 (EN463 D2): p_n outreach sends of mailbox p_box that bounced (the bounce recorded on the send, which stays sent)
create function pg_temp.bounced(p_box bigint, p_n int, p_at timestamptz, p_code text default 'GMAIL_BOUNCED', p_source text default 'site') returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, address_source, created_at,
                               bounced_at, bounce_code)
  select (select a from fx), pg_temp.contact('b' || p_box || '_' || extract(epoch from p_at)::bigint || '_' || g || '_' || p_code || '_' || p_source),
         'email', 'out', 'outreach', 'sent', 'S', 'B', p_box, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), p_source,
         greatest(p_at - g * interval '1 minute', pg_temp.day_start(p_at)), p_at, p_code
  from generate_series(1, p_n) g
$$;
-- an inbound reply to mailbox p_box from p_contact, labelled
create function pg_temp.reply(p_box bigint, p_contact bigint, p_label text, p_at timestamptz) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, body, mailbox_id, reply_label, label_by, created_at)
  select (select a from fx), p_contact, 'email', 'in', 'transactional', 'received', 'R', p_box, p_label, case when p_label is null then null else 'rule' end, p_at
$$;
create function pg_temp.signals(p_box bigint, p_at timestamptz default null) returns jsonb language sql as $$
  select r.signals from public.outreach_health_read(coalesce(p_at, (select t from fx)), (select a from fx)) r where r.mailbox_id = p_box
$$;

-- ---------------------------------------------------------------- catalog

select is((select array_agg(c.relname::text || ':' || c.relrowsecurity order by c.relname) from pg_class c
           where c.oid in ('public.seed_tests'::regclass, 'public.postmaster_entries'::regclass, 'public.outreach_gates'::regclass, 'public.outreach_source_stops'::regclass)),
          array['outreach_gates:true', 'outreach_source_stops:true', 'postmaster_entries:true', 'seed_tests:true'], 'the four new tables, row-level security on');
select is(
  (select array_agg(t || ':' || r || ':' || has_table_privilege(r, t, 'select') || ',' || has_table_privilege(r, t, 'insert,update,delete') order by t, r)
   from unnest(array['public.outreach_gates', 'public.postmaster_entries', 'public.seed_tests']) t, unnest(array['anon', 'authenticated']) r),
  array['public.outreach_gates:anon:false,false', 'public.outreach_gates:authenticated:true,false', 'public.postmaster_entries:anon:false,false',
        'public.postmaster_entries:authenticated:true,false', 'public.seed_tests:anon:false,false', 'public.seed_tests:authenticated:true,false'],
  'members read them and write them only through the definers');
select is(
  (select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ',' || has_function_privilege('authenticated', p.oid, 'execute')
                    || ',' || has_function_privilege('service_role', p.oid, 'execute') || ',' || p.prosecdef || ',' || coalesce(p.proconfig @> array['search_path=""'], false)
                    order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('seed_test_record', 'postmaster_entry_save', 'sender_mailbox_resume', 'outbound_leads_move', 'outreach_rate_set', 'outreach_sending_today',
                       'outreach_health_read', 'sender_health_apply', 'outbound_held_end', 'outreach_gates_read', 'outreach_gate_apply', 'outbound_waiting',
                       'postmaster_weeks', 'outreach_source_stops_apply', 'outreach_warning_fallback', 'outreach_source_lift', 'outreach_domain_keep',
                       'outreach_domain_retire')),
  array['outbound_held_end:false,false,true,true,true', 'outbound_leads_move:false,true,false,true,true', 'outbound_waiting:false,true,false,true,true',
        'outreach_domain_keep:false,true,false,true,true', 'outreach_domain_retire:false,true,false,true,true', 'outreach_gate_apply:false,false,true,true,true', 'outreach_gates_read:false,false,true,true,true', 'outreach_health_read:false,false,true,true,true',
        'outreach_rate_set:false,true,false,true,true',
        'outreach_sending_today:false,true,false,true,true', 'outreach_source_lift:false,true,false,true,true', 'outreach_source_stops_apply:false,false,true,true,true', 'outreach_warning_fallback:false,false,true,true,true',
        'postmaster_entry_save:false,true,false,true,true', 'postmaster_weeks:false,true,false,true,true',
        'seed_test_record:false,true,false,true,true', 'sender_health_apply:false,false,true,true,true', 'sender_mailbox_resume:false,true,false,true,true'],
  'the people''s functions are members'' only, the health and gates jobs'' the service role''s only; definers with an empty search_path; grants restated');
select is((select array_agg(has_function_privilege(r, p.oid, 'execute'))
           from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname in ('mailbox_signals', 'sender_mailbox_paused', 'outbound_lead_movable',
                                                                              'outbound_start_problems', 'health_check', 'outreach_hold_ends', 'outreach_mailbox_room',
                                                                              'postmaster_week_ok', 'outreach_source_stop', 'gate1_counts', 'outreach_seed_required')),
          array_fill(false, array[33]), 'the private helpers are no API role''s');

-- ---------------------------------------------------------------- seed tests (8 inboxes; only Spam fails)

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$insert into ids select 'seed1', seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() - interval '1 day', pg_temp.seeds())$$,
                'assigned staff record a seed test');
reset role;
select is((select array[spam, major_spam]::int[] || array[passed::int] from seed_tests where id = pg_temp.id('seed1')), array[0, 0, 1], 'every seed in the inbox: passed');
select is((select recorded_by::text from seed_tests where id = pg_temp.id('seed1')), '44444444-4444-4444-4444-444444444444', 'who recorded it is kept');
select is((select count(*) from audit_log where action = 'outreach.seed_recorded'), 1::bigint, 'recording a seed test is audited');
set local role authenticated;
insert into ids select 'seed_promo', seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() - interval '4 minutes', pg_temp.seeds('{}', array['gmail_1', 'gmail_2', 'outlook_1']));
insert into ids select 'seed_gmail', seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() - interval '3 minutes', pg_temp.seeds(array['gmail_2']));
insert into ids select 'seed_yahoo', seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() - interval '2 minutes', pg_temp.seeds(array['yahoo']));
insert into ids select 'seed_two', seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() - interval '1 minutes', pg_temp.seeds(array['godaddy', 'yahoo']));
reset role;
select is((select passed from seed_tests where id = pg_temp.id('seed_promo')), true, 'a seed in Promotions passes (Screen decision 10)');
select is((select array[spam, major_spam]::int[] || array[passed::int] from seed_tests where id = pg_temp.id('seed_gmail')), array[1, 1, 0], 'one Gmail seed in Spam: not passed');
select is((select array[spam, major_spam]::int[] || array[passed::int] from seed_tests where id = pg_temp.id('seed_yahoo')), array[1, 0, 1], 'one Yahoo seed in Spam alone still passes');
select is((select array[spam, major_spam]::int[] || array[passed::int] from seed_tests where id = pg_temp.id('seed_two')), array[2, 0, 0], 'two seeds in Spam: not passed');
set local role authenticated;
select throws_ok($$select seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now(), pg_temp.seeds() - 'yahoo')$$, 'OB040', null, 'a seed left out is refused');
select throws_ok($$select seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now(), pg_temp.seeds() || '{"hotmail": "inbox"}')$$, 'OB040', null, 'a ninth seed is refused');
select throws_ok($$select seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now(), pg_temp.seeds() || '{"yahoo": "junk"}')$$, 'OB040', null, 'a place that is not one of the four is refused');
select throws_ok($$select seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() + interval '1 hour', pg_temp.seeds())$$, 'OB041', null, 'a seed test sent in the future is refused');
select throws_ok($$select seed_test_record((select a from fx), pg_temp.box('dana@t1.example'), now() - interval '15 days', pg_temp.seeds())$$, 'OB041', null, 'and one sent more than 14 days ago');
select throws_ok($$select seed_test_record((select a from fx), pg_temp.id('x1box'), now(), pg_temp.seeds())$$, 'OB041', null, 'and one for another account''s mailbox');
reset role;
update sender_mailboxes set status = 'connecting', readable = false, address = null where address = 'jordan@t1.example';
set local role authenticated;
select throws_ok($$select seed_test_record((select a from fx), (select id from sender_mailboxes where first_name = 'Jordan'), now(), pg_temp.seeds())$$, 'OB041', null,
                 'and one for a mailbox not connected');
reset role;
update sender_mailboxes set status = 'connected', readable = true, address = 'jordan@t1.example' where first_name = 'Jordan';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select seed_test_record((select x from fx), pg_temp.box('dana@x1.example'), now(), pg_temp.seeds())$$, 'OB001', null, 'never in an account that is not Trifecta''s own');
reset role;
delete from seed_tests;

-- ---------------------------------------------------------------- Google's spam rate, weekly

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select postmaster_entry_save((select a from fx), (select t1 from fx), (select monday from fx) - 7, 0.04)$$, 'a member enters last week''s spam rate');
select lives_ok($$select postmaster_entry_save((select a from fx), (select t1 from fx), (select monday from fx) - 7, 0.12)$$, 'and enters it again (the same week)');
select lives_ok($$select postmaster_entry_save((select a from fx), (select t2 from fx), (select monday from fx) - 7, null)$$, 'Google shows no number: none');
reset role;
select is((select array_agg(coalesce(e.rate::text, 'none') order by d.domain) from postmaster_entries e join sender_domains d on d.id = e.domain_id), array['0.120', 'none'], 'one entry per domain and week, the newest number');
set local role authenticated;
select throws_ok($$select postmaster_entry_save((select a from fx), (select t1 from fx), (select monday from fx) - 6, 0.04)$$, 'OB042', null, 'a week starts on a Monday');
select throws_ok($$select postmaster_entry_save((select a from fx), (select t1 from fx), (select monday from fx), 0.04)$$, 'OB042', null, 'this week has not ended yet');
select throws_ok($$select postmaster_entry_save((select a from fx), (select t1 from fx), (select monday from fx) - 63, 0.04)$$, 'OB042', null, 'nor more than 8 weeks back');
select throws_ok($$select postmaster_entry_save((select a from fx), (select t1 from fx), (select monday from fx) - 7, 101)$$, 'OB042', null, 'a rate is 0 to 100');
select throws_ok($$select postmaster_entry_save((select a from fx), (select id from sender_domains where domain = 'x1.example'), (select monday from fx) - 7, 0)$$, 'OB042', null,
                 'and for this account''s domain');
reset role;
select is((select count(*) from audit_log where action = 'outreach.spam_rate_saved'), 3::bigint, 'each entry is audited');
delete from postmaster_entries;

-- ---------------------------------------------------------------- the person-time rate (EN417; EN428 C21)

select is((select rate_cents_per_hour from messaging_settings where client_id = (select a from fx)), 2500, 'the person-time rate defaults to $25 an hour, in cents');
set local role authenticated;
select throws_ok($$select outreach_rate_set((select a from fx), 3000)$$, 'CR007', null, 'staff do not set it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select outreach_rate_set((select a from fx), 3000)$$, 'an admin sets it');
select throws_ok($$select outreach_rate_set((select a from fx), -1)$$, '22023', null, 'never below 0');
reset role;
select is((select rate_cents_per_hour from messaging_settings where client_id = (select a from fx)), 3000, 'kept in cents');

-- ---------------------------------------------------------------- the health job's read: the signals of each mailbox

set local role service_role;
select is((select array_agg(r.mailbox_id order by r.mailbox_id) from outreach_health_read((select t from fx)) r),
          array(select id from sender_mailboxes where address in ('dana@t1.example', 'priya@t1.example', 'jordan@t1.example', 'dana@t2.example') order by id),
          'the connected mailboxes of Trifecta''s own account, never another account''s');
reset role;
-- dana@t2: 60 sends (the newest first): 4 hard bounces among the newest 50, one more before them, a soft bounce, Gmail's daily limit and a rate
-- limit (neither went), one may have gone
select pg_temp.bounced(pg_temp.box('dana@t2.example'), 4, (select t from fx));
select pg_temp.sent(pg_temp.box('dana@t2.example'), 2, (select t from fx) - interval '1 hour', 'failed', 'GMAIL_DAILY_LIMIT');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 1, (select t from fx) - interval '1 hour', 'failed', 'RATE_LIMIT');
select pg_temp.bounced(pg_temp.box('dana@t2.example'), 1, (select t from fx) - interval '2 hours', 'GMAIL_BOUNCED_SOFT');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 1, (select t from fx) - interval '2 hours', 'unknown');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 44, (select t from fx) - interval '3 hours');
select pg_temp.bounced(pg_temp.box('dana@t2.example'), 1, (select t from fx) - interval '1 day');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 9, (select t from fx) - interval '2 days');
select is((pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'sends')::int, 60, 'sends count what went or may have; a daily or rate limit is no send');
select is((pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'bounces')::int, 4, 'hard bounces in the last 50 sends: a soft bounce, a limit and an older bounce do not count');
select is((pg_temp.signals(pg_temp.box('dana@t2.example'), (select t from fx) - interval '12 hours') ->> 'sends')::int, 10, 'only sends before the time read');
-- stops: an unsubscribe on a window email, a stop reply, both from one person; a stop reply from someone outside the window
insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256, unsubscribed_at)
  select sha256(convert_to('tok' || m.id, 'UTF8')), m.client_id, m.id, sha256(convert_to('e' || m.id, 'UTF8')), (select t from fx) - interval '10 minutes'
  from messages m where m.mailbox_id = pg_temp.box('dana@t2.example') and m.status = 'sent' and m.bounced_at is null order by m.created_at desc limit 2;
select pg_temp.reply(pg_temp.box('dana@t2.example'), (select contact_id from messages m join private.outreach_links k on k.message_id = m.id order by m.created_at desc limit 1),
                     'stop', (select t from fx) - interval '5 minutes');
select pg_temp.reply(pg_temp.box('dana@t2.example'), (select contact_id from messages where mailbox_id = pg_temp.box('dana@t2.example') and status = 'sent' and bounced_at is null order by created_at desc offset 5 limit 1),
                     'stop', (select t from fx) - interval '5 minutes');
select pg_temp.reply(pg_temp.box('dana@t2.example'), pg_temp.contact('stranger'), 'stop', (select t from fx) - interval '5 minutes');
select is((pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'stops')::int, 3,
          'stop replies plus unsubscribes in the window, one per person (C226: unsubscribes counted per mailbox)');
select pg_temp.reply(pg_temp.box('dana@t2.example'), pg_temp.contact('spammy'), 'spam', (select t from fx) - interval '5 minutes');
select pg_temp.reply(pg_temp.box('dana@t2.example'), pg_temp.contact('glad'), 'interested', (select t from fx) - interval '5 minutes');
select is(array[(pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'spam_replies')::int, (pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'replies150')::int,
                (pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'sends150')::int],
          array[1, 5, 60], 'spam replies; replies of any kind since the oldest of the last 150 sends');
-- seeds and the spam rate, the newest only; a warning from Google in another mailbox of the account; the domain's records
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('dana@t2.example'), t - interval '3 days', pg_temp.seeds(array['gmail_1', 'yahoo']) from fx;
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('dana@t2.example'), t - interval '2 days', pg_temp.seeds(array['outlook_1']) from fx;
select is((pg_temp.signals(pg_temp.box('dana@t2.example')) -> 'seed') - 'sent_at', '{"spam": 1, "major_spam": 1, "passed": false}'::jsonb, 'the newest seed test');
insert into postmaster_entries (client_id, domain_id, week_start, rate, created_at, updated_at)
  select a, t2, v.w::date, v.r, t - interval '1 day', t - interval '1 day' from fx, (values ('2026-10-12', 0.31), ('2026-10-19', 0.11), ('2026-09-28', 0.50)) v (w, r);
select is((pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'spam_rate')::numeric, 0.11, 'Google''s spam rate: the newest week''s');
select is((pg_temp.signals(pg_temp.box('dana@t2.example'), '2026-11-20 14:00+00') ->> 'spam_rate'), null, 'none once the newest entry is over 2 weeks old');
select is(array[(pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'google_warning')::boolean, (pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'dns_failing')::boolean],
          array[false, false], 'no warning, the records pass');
update sender_mailboxes set google_warning_at = (select t from fx) - interval '1 hour' where address = 'priya@t1.example';
update sender_domains set records = '{"mx": true, "spf": true, "dkim": false, "dmarc": "none"}' where domain = 't2.example';
select is(array[(pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'google_warning')::boolean, (pg_temp.signals(pg_temp.box('dana@t2.example')) ->> 'dns_failing')::boolean],
          array[true, true], 'a Google warning in any of the account''s mailboxes; the domain''s records failing');
-- a resumed mailbox counts only what came after (the person read the signals and resumed it)
update sender_mailboxes set resumed_at = (select t from fx) - interval '30 minutes' where address = 'dana@t2.example';
select is(pg_temp.signals(pg_temp.box('dana@t2.example')) - 'dns_failing',
          '{"sends": 4, "bounces": 4, "stops": 0, "spam_replies": 1, "sends150": 4, "replies150": 0, "seed": null, "spam_rate": null, "google_warning": false}'::jsonb,
          'after a resume: only the sends, replies, seeds, entries and warnings that came after it');
update sender_mailboxes set resumed_at = null, google_warning_at = null;
update sender_domains set records = '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' where domain = 't2.example';
set local role service_role;
select is((select gate_failed from outreach_health_read((select t from fx)) where mailbox_id = pg_temp.box('dana@t2.example')), false, 'no gate failed');
reset role;

-- ---------------------------------------------------------------- the health job's write (EN428 C9, C32: cap_today and paused_reason only)

create function pg_temp.apply(p_box text, p_health jsonb) returns void language sql as $$
  select public.sender_health_apply((select a from fx), pg_temp.box(p_box), '{"cap_today": 12, "ramp_cap": 25, "ramp_at": null, "ramp_held": null, "slowed_until": null,
                                                                            "slowed_reason": null, "signals": {"sends": 60}}'::jsonb || p_health)
$$;
set local role service_role;
select lives_ok($$select pg_temp.apply('dana@t2.example', '{"slowed_until": "2026-11-03T14:00:00Z", "slowed_reason": "bounces"}')$$, 'the job writes a slowed mailbox''s cap');
reset role;
select is((select array[cap_today::text, ramp_cap::text, slowed_reason, (slowed_until = '2026-11-03 14:00+00')::text, signals ->> 'sends', (health_checked_at is not null)::text]
           from sender_mailboxes where address = 'dana@t2.example'),
          array['12', '25', 'bounces', 'true', '60', 'true'], 'cap_today, the ramp, the slow, the signals and when it was checked');
set local role service_role;
select pg_temp.apply('dana@t2.example', '{"cap_today": 0, "pause": {"kind": "spam_reply", "reason": "A reply called our email spam."}}');
select pg_temp.apply('dana@t2.example', '{"cap_today": 0, "pause": {"kind": "bounces", "reason": "6 hard bounces in the last 50 sends."}}');
reset role;
select is((select array[paused_reason, paused_kind, (paused_at is not null)::text] from sender_mailboxes where address = 'dana@t2.example'),
          array['A reply called our email spam.', 'spam_reply', 'true'], 'a pause names its reason and when; a later one keeps the first');
set local role service_role;
select pg_temp.apply('dana@t2.example', '{"clear": true}');
reset role;
select is((select paused_kind from sender_mailboxes where address = 'dana@t2.example'), 'spam_reply', 'the job clears no pause a person must resume');
set local role service_role;
select pg_temp.apply('dana@t1.example', '{"pause": {"kind": "dns", "reason": "The domain''s records stopped passing."}}');
select pg_temp.apply('dana@t1.example', '{"clear": true}');
reset role;
select is((select array[paused_reason, paused_kind, paused_at::text] from sender_mailboxes where address = 'dana@t1.example'), array[null, null, null]::text[],
          'it clears a pause of the domain''s records once they pass again');
set local role service_role;
select pg_temp.apply('priya@t1.example', '{"cap_today": 0, "pause": {"kind": "google_warning", "reason": "Google sent a warning."}}');
reset role;
-- fix round 1 (EN463 D8): the fallback to by hand is its own step, once per warning, audited
update sender_mailboxes set google_warning_at = (select t from fx) where address = 'priya@t1.example';
set local role service_role;
select outreach_warning_fallback((select a from fx));
reset role;
select is(array[(select outreach_email_mode from messaging_settings where client_id = (select a from fx)), (select email_mode from outbound_runs where id = (select run from fx))],
          array['by_hand', 'by_hand'], 'a Google warning: the account and its runs fall back to by hand');
set local role service_role;
select throws_ok($$select pg_temp.apply('dana@t1.example', '{"cap_today": 26}')$$, '23514', null, 'never above 25');
select throws_ok($$select sender_health_apply((select x from fx), pg_temp.box('dana@t1.example'), '{"cap_today": 1}')$$, '42501', null, 'only for the mailbox''s own account');
reset role;
set local role authenticated;
select throws_ok($$select sender_health_apply((select a from fx), pg_temp.box('dana@t1.example'), '{"cap_today": 25}')$$, '42501', null, 'never a member''s');
reset role;
-- a paused mailbox's pause time follows its reason, whoever writes it (sendFromMailbox writes a restricted name's pause)
update sender_mailboxes set paused_reason = 'The sender''s name holds a word.' where address = 'jordan@t1.example';
select isnt((select paused_at from sender_mailboxes where address = 'jordan@t1.example'), null, 'a pause written by any writer gets its time');
update sender_mailboxes set paused_reason = null where address = 'jordan@t1.example';
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
update outbound_runs set email_mode = 'automatic';

-- ---------------------------------------------------------------- Resume (a person)

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select sender_mailbox_resume((select a from fx), pg_temp.box('dana@t2.example'))$$, 'CR007', null, 'staff do not resume a mailbox');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select sender_mailbox_resume((select a from fx), pg_temp.box('dana@t2.example'))$$, 'an admin resumes it');
reset role;
select is((select array[paused_reason, paused_kind, paused_at::text, (resumed_at is not null)::text] from sender_mailboxes where address = 'dana@t2.example'),
          array[null, null, null, 'true']::text[], 'the pause is gone, and the signals count from now');
select is((select count(*) from audit_log where action = 'outreach.mailbox_resumed'), 1::bigint, 'resuming is audited');

-- ---------------------------------------------------------------- C226: a prospecting step held more than 5 business days ends

insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Prospecting, 3 emails', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select a, (select id from workflows), 1, '{"nodes": [{"id": "n_pdraft01", "type": "action", "kind": "ai_draft", "params": {"name": "first", "mode": "outreach", "step": 1}},
    {"id": "n_psend001", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}},
    {"id": "n_pwait001", "type": "wait", "wait": {"kind": "business_days", "days": 3}},
    {"id": "n_pdraft02", "type": "action", "kind": "ai_draft", "params": {"name": "second", "mode": "outreach", "step": 2}},
    {"id": "n_pappr002", "type": "approval", "approver": {"role": "owner_or_admin"}, "reviews": ["second"]},
    {"id": "n_psend002", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}}]}' from fx;
update workflows set current_version_id = (select id from workflow_versions);
update outbound_runs set workflow_id = (select id from workflows);
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Not prospecting', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select a, (select id from workflows where name = 'Not prospecting'), 1, '{"nodes": [{"id": "n_psend002", "type": "action", "kind": "send_email", "params": {}}]}' from fx;
update workflows set current_version_id = (select v.id from workflow_versions v where v.workflow_id = workflows.id) where name = 'Not prospecting';
-- a lead of the run with its contact, state p_state, mailbox p_box, and its contact's run at p_node held p_code since p_since (a held event then)
create function pg_temp.held(p_k text, p_state text, p_box text, p_node text, p_code text, p_since timestamptz, p_workflow text default 'Prospecting, 3 emails')
returns void language plpgsql as $$
declare v_contact bigint := pg_temp.contact(p_k); v_lead bigint; v_run bigint;
begin
  insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, mailbox_id, released_at)
  select a, run, company, v_contact, p_state, p_k || '@harborair.example', pg_temp.box(p_box), p_since - interval '1 day' from fx returning id into v_lead;
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, visit_no, error_code, next_run_at)
  select w.client_id, w.id, w.current_version_id, v_contact, 'contact', v_contact, 'active', p_node, 6, p_code, (select t from fx) + interval '1 hour'
  from public.workflows w where w.name = p_workflow returning id into v_run;
  insert into public.enrollment_events (client_id, enrollment_id, workflow_id, node_id, kind, created_at)
  select client_id, id, workflow_id, p_node, 'step_done', p_since - interval '1 hour' from public.enrollments where id = v_run;
  if p_code is not null then
    insert into public.enrollment_events (client_id, enrollment_id, workflow_id, node_id, kind, reason_code, created_at)
    select client_id, id, workflow_id, p_node, 'held', p_code, s from public.enrollments, unnest(array[p_since, (select t from fx) - interval '1 hour']) s where id = v_run;
  end if;
  insert into ids values (p_k || '.lead', v_lead), (p_k || '.run', v_run);
end $$;
-- held since Monday Oct 19, 10:00 New York: 5 business days end Monday Oct 26 at 10:00
select pg_temp.held('h_paused', 'contacted', 'priya@t1.example', 'n_psend002', 'OB011', '2026-10-19 14:00+00');
select pg_temp.held('h_waiting', 'approved', 'dana@t1.example', 'n_psend001', 'WAITING_FOR_SEND', '2026-10-19 14:00+00');
select pg_temp.held('h_recent', 'contacted', 'priya@t1.example', 'n_psend002', 'OB011', '2026-10-21 14:00+00');
select pg_temp.held('h_wait', 'contacted', 'priya@t1.example', 'n_pwait001', null, '2026-10-12 14:00+00');
select pg_temp.held('h_other', 'contacted', 'priya@t1.example', 'n_psend002', 'OB011', '2026-10-12 14:00+00', 'Not prospecting');
select pg_temp.held('h_locked', 'contacted', 'priya@t1.example', 'n_psend002', 'OB011', '2026-10-12 14:00+00');
select pg_temp.held('h_winback', 'contacted', 'priya@t1.example', 'n_psend002', 'OB011', '2026-10-12 14:00+00');
-- Task R6d-2: a follow-up waiting for the date the prospect's reply gave (OB054) is a wait they asked for, never a stuck hold
select pg_temp.held('h_ooo', 'contacted', 'priya@t1.example', 'n_psend002', 'OB054', '2026-10-12 14:00+00');
insert into outbound_runs (client_id, kind, name, status, email_mode, workflow_id) select a, 'winback', 'winback', 'running', 'by_hand', (select id from workflows where name = 'Prospecting, 3 emails') from fx;
update outbound_runs set workflow_id = (select id from workflows where name = 'Not prospecting') where name = 'winback';
update outbound_leads set run_id = (select id from outbound_runs where name = 'winback') where id = pg_temp.id('h_winback.lead');
update enrollments set workflow_id = (select id from workflows where name = 'Not prospecting'), version_id = (select current_version_id from workflows where name = 'Not prospecting')
  where id = pg_temp.id('h_winback.run');
update enrollments set locked_until = now() + interval '5 minutes' where id = pg_temp.id('h_locked.run');
-- an account that is not Trifecta's own, with a prospecting run held as long: never ended
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select x, 'X prospecting', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select x, (select id from workflows where name = 'X prospecting'), 1, '{"nodes": [{"id": "n_psend002", "type": "action", "kind": "send_email", "params": {}}]}' from fx;
update workflows set current_version_id = (select v.id from workflow_versions v where v.workflow_id = workflows.id) where name = 'X prospecting';
insert into outbound_runs (client_id, kind, name, status, email_mode, workflow_id) select x, 'prospecting', 'x-run', 'running', 'by_hand', (select id from workflows where name = 'X prospecting') from fx;
insert into contacts (client_id, first_name, email) select x, 'xlead', 'xlead@harborair.example' from fx;
insert into outbound_leads (client_id, run_id, contact_id, state, email, released_at)
  select x, (select id from outbound_runs where name = 'x-run'), (select id from contacts where first_name = 'xlead'), 'approved', 'xlead@harborair.example', '2026-10-01' from fx;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, error_code)
  select w.client_id, w.id, w.current_version_id, k.id, 'contact', k.id, 'active', 'n_psend002', 'OB011' from workflows w, contacts k where w.name = 'X prospecting' and k.first_name = 'xlead';
insert into enrollment_events (client_id, enrollment_id, workflow_id, node_id, kind, reason_code, created_at)
  select client_id, id, workflow_id, node_id, 'held', 'OB011', '2026-10-05 14:00+00' from enrollments where contact_id = (select id from contacts where first_name = 'xlead');
set local role service_role;
select is(outbound_held_end('2026-10-26 13:59+00'), 0, 'held 5 business days but a minute (Monday to Monday: the weekend does not count): nothing ends');
select is(outbound_held_end((select t from fx)), 2, 'held more than 5 business days: the step ends');
reset role;
select is((select array_agg(k || ':' || e.status || ':' || coalesce(e.error_code, '') order by k) from ids join enrollments e on e.id = ids.id where k like 'h\_%.run'),
          array['h_locked.run:active:OB011', 'h_ooo.run:active:OB054', 'h_other.run:active:OB011', 'h_paused.run:exited:HELD_TOO_LONG', 'h_recent.run:active:OB011', 'h_wait.run:active:',
                'h_waiting.run:exited:HELD_TOO_LONG', 'h_winback.run:active:OB011'],
          'any hold (a paused mailbox, waiting for Send); never one held less, a wait, the wait a reply asked for, another workflow, a win-back run, or a run the engine holds now');
delete from enrollments where id = pg_temp.id('h_ooo.run'); -- Task R6d-2: out of the way of the moves below
delete from outbound_leads where id = pg_temp.id('h_ooo.lead');
-- R6d-2 fix round (EN479 I1): the wait a reply asked for is a boundary. Held by the window on Sep 27, then OB054 from Sep 27 for 30 days,
-- then by the window from Oct 27 00:00 New York once the wait lifted: its hold counts from Oct 27, so it is not ended now and ends 5
-- business days after the wait
select pg_temp.held('h_after', 'contacted', 'priya@t1.example', 'n_psend002', 'OUTREACH_WINDOW', '2026-10-27 04:00+00');
update enrollment_events set created_at = '2026-09-27 13:00+00' where enrollment_id = pg_temp.id('h_after.run') and kind = 'step_done';
insert into enrollment_events (client_id, enrollment_id, workflow_id, node_id, kind, reason_code, created_at)
  select client_id, id, workflow_id, node_id, 'held', v.code, v.at from enrollments,
         (values ('OUTREACH_WINDOW', '2026-09-27 13:30+00'::timestamptz), ('OB054', '2026-09-27 14:00+00'), ('OB054', '2026-10-26 14:00+00')) v (code, at)
  where id = pg_temp.id('h_after.run');
set local role service_role;
select is(outbound_held_end((select t from fx)), 0, 'held 30 days for the wait a reply asked for, then by the window: nothing ends');
reset role;
select is(private.outreach_hold_ends((select a from fx), pg_temp.id('h_after.run'), null), '2026-11-03 05:00+00'::timestamptz, -- 00:00 New York (EST by then)
          'it ends 5 business days after the wait lifted, not after the wait began');
delete from enrollments where id = pg_temp.id('h_after.run');
delete from outbound_leads where id = pg_temp.id('h_after.lead');
select is((select array_agg(l.state || ':' || coalesce(l.reason, '') order by k) from ids join outbound_leads l on l.id = ids.id where k in ('h_paused.lead', 'h_waiting.lead', 'h_recent.lead')),
          array['ended:held_too_long:ob011', 'contacted:', 'ended:held_too_long:waiting_for_send'], 'its lead ends, with the hold in its reason');
select is((select reason_code || ':' || (detail ->> 'held') from enrollment_events where enrollment_id = pg_temp.id('h_paused.run') and kind = 'exited'), 'HELD_TOO_LONG:OB011',
          'the run''s history says why');
select is((select status from enrollments where contact_id = (select id from contacts where first_name = 'xlead')), 'active', 'never a run of an account that is not Trifecta''s own');

-- ---------------------------------------------------------------- moving a paused mailbox's leads (Screen decision 12)

update outbound_leads set mailbox_id = pg_temp.box('dana@t1.example') where id in (pg_temp.id('h_recent.lead'), pg_temp.id('h_wait.lead'), pg_temp.id('h_locked.lead'), pg_temp.id('h_other.lead'),
                                                                               pg_temp.id('h_winback.lead'));
-- dana@t2 (another domain) can take leads today: not slowed, with room
update sender_mailboxes set slowed_until = null, slowed_reason = null, cap_today = 25 where address = 'dana@t2.example';
delete from messages where mailbox_id = pg_temp.box('dana@t2.example');

-- priya@t1 paused; m_send's run waits at the step-2 send with an approved email written as Priya (run visit 6, the draft's visit 4); m_wait's
-- run waits between steps; m_replied replied; m_new was never emailed
update sender_mailboxes set paused_reason = 'A reply called our email spam.', paused_kind = 'spam_reply' where address = 'priya@t1.example';
update outbound_runs set email_mode = 'by_hand';
select pg_temp.held('m_send', 'contacted', 'priya@t1.example', 'n_psend002', 'OB011', (select t from fx) - interval '1 day');
select pg_temp.held('m_wait', 'contacted', 'priya@t1.example', 'n_pwait001', null, (select t from fx) - interval '1 day');
select pg_temp.held('m_replied', 'contacted', 'priya@t1.example', 'n_pwait001', null, (select t from fx) - interval '1 day');
select pg_temp.held('m_new', 'approved', 'priya@t1.example', 'n_psend001', 'OB011', (select t from fx) - interval '1 day');
update enrollments set error_code = null where id = pg_temp.id('m_replied.run');
select pg_temp.reply(pg_temp.box('priya@t1.example'), pg_temp.id('m_replied'), 'not_now', (select t from fx) - interval '2 hours');
insert into outreach_checks (client_id, lead_id, kind, enrollment_id, node_id, visit_no, revision, content_sha256, structure, company_name, sender_id, rules_result,
                             fact_result, approved_by, approved_at, subject, body)
  select a, pg_temp.id('m_send.lead'), 'draft', pg_temp.id('m_send.run'), 'n_pdraft02', 4, 1, encode(sha256(convert_to('S' || E'\n\n' || 'B', 'UTF8')), 'hex'), '{}', 'Trifecta', '55555555-5555-5555-5555-555555555555',
         'passed', 'supported', '55555555-5555-5555-5555-555555555555', now(), 'S', 'B' from fx;
update sender_mailboxes set cap_today = 25 where address = 'jordan@t1.example';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select count(*) from outbound_waiting((select a from fx)) w where w.lead_id = pg_temp.id('m_send.lead')), 1::bigint, 'before the move, its email waits for Send');
select is((select ends_at from outbound_waiting((select a from fx)) w where w.lead_id = pg_temp.id('m_send.lead')), '2026-11-02 15:00+00'::timestamptz,
          'D6: Waiting for Send says when its held run ends, as the job computes it (held Monday Oct 26, 10 AM; 5 business days on, across the clock change)');
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('dana@t2.example'), null)$$, 'OB043', null,
                 'never to a mailbox on another domain');
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('dana@t1.example'), pg_temp.box('jordan@t1.example'), null)$$, 'OB044', null,
                 'only the leads of a paused or unreadable mailbox');
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), array[pg_temp.id('m_replied.lead')])$$, 'OB044', null,
                 'never a lead that replied');
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), array[pg_temp.id('m_new.lead')])$$, 'OB044', null,
                 'nor one never emailed');
reset role;
update sender_mailboxes set slowed_until = now() + interval '3 days', slowed_reason = 'bounces' where address = 'jordan@t1.example';
set local role authenticated;
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), null)$$, 'OB043', null, 'nor to a slowed mailbox');
reset role;
update sender_mailboxes set slowed_until = null, slowed_reason = null, cap_today = 2 where address = 'jordan@t1.example';
select pg_temp.sent(pg_temp.box('jordan@t1.example'), 1, now());
set local role authenticated;
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), null)$$, 'OB043', null,
                 'nor to one without room today for every lead');
reset role;
update sender_mailboxes set cap_today = 25 where address = 'jordan@t1.example';
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), null)$$, 'CR007', null, 'staff do not move leads');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is((outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), array[pg_temp.id('m_wait.lead')]) ->> 'moved')::int, 1, 'one lead moves');
select is((outbound_leads_move((select a from fx), pg_temp.box('priya@t1.example'), pg_temp.box('jordan@t1.example'), null) ->> 'moved')::int, 1, 'in bulk, the rest that can');
reset role;
select is((select array_agg(k || ':' || b.address order by k) from ids join outbound_leads l on l.id = ids.id join sender_mailboxes b on b.id = l.mailbox_id where k like 'm\_%.lead'),
          array['m_new.lead:priya@t1.example', 'm_replied.lead:priya@t1.example', 'm_send.lead:jordan@t1.example', 'm_wait.lead:jordan@t1.example'],
          'the moved leads go out from the new mailbox');
select is((select array[node_id, visit_no::text, coalesce(error_code, ''), (next_run_at <= now())::text] from enrollments where id = pg_temp.id('m_send.run')),
          array['n_pdraft02', '7', '', 'true'], 'a run waiting on an email written for the paused mailbox goes back to its draft step, a new visit, due now');
select is((select array[node_id, visit_no::text] from enrollments where id = pg_temp.id('m_wait.run')), array['n_pwait001', '6'], 'a run between steps stays where it is');
select is((select count(*) from enrollment_events where enrollment_id = pg_temp.id('m_send.run') and kind = 'moved' and reason_code = 'MAILBOX_MOVED'), 1::bigint, 'the run''s history says so');
select is((select count(*) from outbound_waiting((select a from fx)) w where w.lead_id = pg_temp.id('m_send.lead')), 0::bigint,
          'the email written for the old mailbox no longer waits for Send');
select is((select count(*) from audit_log where action = 'outreach.leads_moved'), 2::bigint, 'each move is audited');

-- ---------------------------------------------------------------- Sending today's read

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select (held -> 0 ->> 'code') || ':' || (held -> 0 ->> 'n') from outreach_sending_today((select a from fx)) where mailbox_id = pg_temp.box('priya@t1.example')),
          'OB011:1', 'each mailbox''s held leads, by reason');
select is((select sent_today from outreach_sending_today((select a from fx)) where mailbox_id = pg_temp.box('jordan@t1.example')), 1, 'what it sent today');
select is((select jsonb_array_length(movable) from outreach_sending_today((select a from fx)) where mailbox_id = pg_temp.box('priya@t1.example')), 0, 'nothing left to move');
select throws_ok($$select * from outreach_sending_today((select x from fx))$$, '42501', null, 'members of the account only');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select * from outreach_sending_today((select x from fx))$$, 'OB001', null, 'Sending today: Trifecta''s own account only');
select throws_ok($$select sender_mailbox_resume((select x from fx), pg_temp.box('dana@x1.example'))$$, 'OB001', null, 'Resume too');
select throws_ok($$select outbound_leads_move((select x from fx), pg_temp.box('dana@x1.example'), pg_temp.box('dana@x1.example'), null)$$, 'OB001', null, 'and Move');
select throws_ok($$select outreach_rate_set((select x from fx), 3000)$$, 'OB001', null, 'and the person-time rate');
select throws_ok($$select postmaster_entry_save((select x from fx), (select id from sender_domains where domain = 'x1.example'), (select monday from fx) - 7, 0)$$, 'OB001', null,
                 'and Google''s spam rate');
reset role;

-- ---------------------------------------------------------------- the gates: the read

-- t2: 205 sends; in the first 200, 11 bounced from paid addresses and 3 from site ones; a spam reply from one of them
delete from messages where mailbox_id = pg_temp.box('dana@t2.example');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 186, '2026-10-01 14:00+00');
select pg_temp.bounced(pg_temp.box('dana@t2.example'), 11, '2026-10-02 14:00+00', 'GMAIL_BOUNCED', 'paid');
select pg_temp.bounced(pg_temp.box('dana@t2.example'), 3, '2026-10-02 18:00+00');
select pg_temp.bounced(pg_temp.box('dana@t2.example'), 5, '2026-10-05 14:00+00');
select pg_temp.reply(pg_temp.box('dana@t2.example'), (select contact_id from messages where mailbox_id = pg_temp.box('dana@t2.example') order by created_at limit 1), 'spam', '2026-10-03 14:00+00');
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('dana@t2.example'), '2026-10-20 14:00+00', pg_temp.seeds(array['microsoft_365']) from fx;
set local role service_role;
select is((select gate1 - 'spam_rate' from outreach_gates_read((select t from fx)) where domain_id = (select t2 from fx)),
          '{"sends": 200, "bounces": {"paid": 11, "site": 3}, "last_at": "2026-10-02T17:59:00+00:00", "spam_replies": 1, "major_seed_spam": 1}'::jsonb,
          'gate 1 reads the first 200 sends: bounces by address source, spam replies, the newest seeds, when the 200th went (Q5)');
select is((select sends from outreach_gates_read((select t from fx)) where domain_id = (select t2 from fx)), 205, 'and every send so far');
select is((select count(*) from outreach_gates_read((select t from fx)) where client_id = (select x from fx)), 0::bigint, 'never a domain of an account that is not Trifecta''s own');
reset role;
-- gate 2's cohort: a lead whose run is live, one whose run ended, one with a positive reply and a booked call (and a cancelled one)
delete from messages where mailbox_id = pg_temp.box('dana@t2.example');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 1, '2026-10-05 14:00+00', 'sent', null, pg_temp.id('h_recent'));
select pg_temp.sent(pg_temp.box('dana@t2.example'), 1, '2026-10-05 14:00+00', 'sent', null, pg_temp.id('h_paused'));
select pg_temp.sent(pg_temp.box('dana@t2.example'), 1, '2026-10-06 14:00+00', 'sent', null, pg_temp.id('m_replied'));
select pg_temp.reply(pg_temp.box('dana@t2.example'), pg_temp.id('m_replied'), 'wants_time', '2026-10-07 14:00+00');
select pg_temp.reply(pg_temp.box('dana@t2.example'), pg_temp.id('h_paused'), 'not_now', '2026-10-07 14:00+00'); -- not a positive reply
update enrollments set status = 'completed', ended_at = '2026-10-09 14:00+00' where id = pg_temp.id('m_replied.run');
insert into appointments (client_id, contact_id, title, starts_at, ends_at, status, created_at)
  select a, pg_temp.id('m_replied'), 'Discovery', '2026-10-12 14:00+00'::timestamptz, '2026-10-12 14:30+00'::timestamptz, 'booked', '2026-10-07 15:00+00'::timestamptz from fx
  union all
  select a, pg_temp.id('h_paused'), 'Discovery', '2026-10-12 14:00+00', '2026-10-12 14:30+00', 'cancelled', '2026-10-07 15:00+00' from fx;
set local role service_role;
select is((select jsonb_agg(c - 'contact_id' order by (c ->> 'contact_id')::bigint) from outreach_gates_read((select t from fx)) r, jsonb_array_elements(r.cohort) c where r.domain_id = (select t2 from fx)),
          (select jsonb_agg(v order by k) from (values
            (pg_temp.id('h_recent'), '{"last_at": null, "positive": false, "booked": false}'::jsonb),
            (pg_temp.id('h_paused'), jsonb_build_object('last_at', (select ended_at from enrollments where id = pg_temp.id('h_paused.run')), 'positive', false, 'booked', false)),
            (pg_temp.id('m_replied'), '{"last_at": "2026-10-09T14:00:00+00:00", "positive": true, "booked": true}'::jsonb)) x (k, v)),
          'gate 2''s cohort: each lead''s last step or stop (none while its sequence runs: C226 a held lead''s comes when its hold ended it), a positive reply, a booked call');
reset role;

-- ---------------------------------------------------------------- the gates: the write

set local role service_role;
select lives_ok($$select outreach_gate_apply((select a from fx), (select t2 from fx), 2::smallint, 1::smallint, 'pending', '{"cohort": 3, "waiting": 1}')$$, 'the job writes gate 2 pending with its counts');
select outreach_gate_apply((select a from fx), (select t2 from fx), 1::smallint, 1::smallint, 'fail', '{"sends": 200}');
select outreach_gate_apply((select a from fx), (select t2 from fx), 1::smallint, 1::smallint, 'pass', '{"sends": 200}');
reset role;
select is((select array_agg(gate || ':' || result || ':' || (decided_at is not null) order by gate) from outreach_gates where domain_id = (select t2 from fx)),
          array['1:fail:true', '2:pending:false'], 'a decided gate never changes; a pending one is not decided');
set local role service_role;
select is((select array[gate_failed::text, (select decided::text || ':' || gate1_round from outreach_gates_read((select t from fx)) where domain_id = (select t2 from fx))]
           from outreach_health_read((select t from fx)) where mailbox_id = pg_temp.box('dana@t2.example')),
          array['true', '{}:2'], 'the health job sees the domain''s failed gate (its ramp holds); gate 1 is judged again, in its round 2 (EN463 D3)');
reset role;
set local role authenticated;
select throws_ok($$select outreach_gate_apply((select a from fx), (select t2 from fx), 2::smallint, 1::smallint, 'pass', '{}')$$, '42501', null, 'never a member''s');
reset role;

-- ---------------------------------------------------------------- H12: Start needs a readable mailbox with a passed seed test

delete from seed_tests;
update sender_mailboxes set paused_reason = null;
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['mailbox'], 'no mailbox has passed a seed test: Start refuses');
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('dana@t1.example'), now() - interval '2 days', pg_temp.seeds() from fx;
select is(private.outbound_start_problems((select a from fx), (select run from fx)), '{}'::text[], 'one readable mailbox whose newest seed test passed: no problem');
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('dana@t1.example'), now() - interval '1 day', pg_temp.seeds(array['gmail_1']) from fx;
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['mailbox'], 'its newest seed test failed: Start refuses');
delete from seed_tests where (results ->> 'gmail_1') = 'spam';
update sender_mailboxes set readable = false where address = 'dana@t1.example';
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['mailbox'], 'a mailbox we cannot read does not count');
update outbound_runs set email_mode = 'off';
select is(private.outbound_start_problems((select a from fx), (select run from fx)), '{}'::text[], 'a run that sends no email needs no mailbox');
update outbound_runs set email_mode = 'by_hand';
update sender_mailboxes set readable = true where address = 'dana@t1.example';

-- ---------------------------------------------------------------- Health: a paused mailbox needs a person

update sender_mailboxes set paused_reason = 'A reply called our email spam.' where address in ('priya@t1.example', 'dana@x1.example');
select private.health_check();
select is((select array_agg(key) from health_problems where key like 'outreach\_paused:%' and resolved_at is null),
          array['outreach_paused:' || pg_temp.box('priya@t1.example')], 'a paused mailbox of Trifecta''s own account is a Health problem; another account''s is not');
select ok((select words like 'Prospecting email from priya@t1.example is paused: A reply called our email spam%' from health_problems where key like 'outreach\_paused:%'),
          'it names the mailbox and the reason');
update sender_mailboxes set paused_reason = null;
select private.health_check();
select is((select count(*) from health_problems where key like 'outreach\_paused:%' and resolved_at is null), 0::bigint, 'it clears once the mailbox is resumed');

-- ---------------------------------------------------------------- the lead's reason holds a hold's code (C226)

select lives_ok($$update outbound_leads set state = 'ended', reason = 'held_too_long:outreach_window' where id = pg_temp.id('h_recent.lead')$$,
                'an ended lead''s reason may name the hold that ended it');
select throws_ok($$update outbound_leads set reason = 'held:too:long' where id = pg_temp.id('h_recent.lead')$$, '23514', null, 'one code after the colon at most');

-- ---------------------------------------------------------------- fix round 1 (Ruling EN463)

-- t3: three mailboxes of M's for the round's cases (Dana, as the drafts are written)
insert into sender_domains (client_id, domain, records) select a, 't3.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from fx;
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at)
  select a, (select id from sender_domains where domain = 't3.example'), '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', v.addr, 'connected', true, 25, 25, '2026-09-01 14:00+00'
  from fx, (values ('f1@t3.example'), ('f2@t3.example'), ('f3@t3.example')) v (addr);
insert into ids select 't3', id from sender_domains where domain = 't3.example';

-- D2: a bounce recorded on a send keeps it a send: the caps count it, the signals read the bounce from its own field
select pg_temp.sent(pg_temp.box('f2@t3.example'), 24, now());
select pg_temp.bounced(pg_temp.box('f2@t3.example'), 1, now());
set local role service_role;
select is(sender_mailbox_take(pg_temp.box('f2@t3.example'), now()), false, 'D2: 25 sent today, one of them bounced: the mailbox''s 25 is reached');
select is((select (signals ->> 'sends') || ':' || (signals ->> 'bounces') from outreach_health_read(now() + interval '1 minute') where mailbox_id = pg_temp.box('f2@t3.example')),
          '25:1', 'D2: the bounced send is a send and a hard bounce');
reset role;
select throws_ok($$insert into messages (client_id, contact_id, channel, direction, purpose, status, body, bounced_at, bounce_code)
                   select a, pg_temp.id('stranger'), 'email', 'out', 'transactional', 'sent', 'B', now(), 'GMAIL_BOUNCED' from fx$$, '23514', null,
                 'D2: only an outreach email carries a bounce');
delete from messages where mailbox_id = pg_temp.box('f2@t3.example');

-- D1: lifting a records pause hands over to the pause the signals call for, in the same write (the cap stays 0)
update sender_mailboxes set paused_reason = 'The domain''s records stopped passing.', paused_kind = 'dns' where address = 'f1@t3.example';
update sender_mailboxes set paused_at = now() - interval '2 days' where address = 'f1@t3.example'; -- paused 2 days ago (the trigger stamps only a new reason)
set local role service_role;
select pg_temp.apply('f1@t3.example', '{"cap_today": 0, "clear": true, "pause": {"kind": "bounces", "reason": "6 hard bounces in the last 50 sends."}}');
reset role;
select is((select array[paused_kind, paused_reason, cap_today::text, (paused_at > now() - interval '1 minute')::text] from sender_mailboxes where address = 'f1@t3.example'),
          array['bounces', '6 hard bounces in the last 50 sends.', '0', 'true'], 'D1: the records pause is lifted and the bounces pause takes its place, stamped now');

-- D14: Resume refuses a mailbox that is not paused (its signals stay)
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$select sender_mailbox_resume((select a from fx), pg_temp.box('f3@t3.example'))$$, 'OB045', null, 'D14: Resume refuses a mailbox that is not paused');
select lives_ok($$select sender_mailbox_resume((select a from fx), pg_temp.box('f1@t3.example'))$$, 'and resumes a paused one');
reset role;

-- D10: a job write read before a Resume never overwrites it
update sender_mailboxes set cap_today = 25 where address = 'f1@t3.example';
set local role service_role;
select is(sender_health_apply((select a from fx), pg_temp.box('f1@t3.example'),
            jsonb_build_object('cap_today', 0, 'ramp_cap', 25, 'ramp_at', null, 'ramp_held', null, 'slowed_until', null, 'slowed_reason', null, 'signals', '{}'::jsonb,
                               'pause', jsonb_build_object('kind', 'bounces', 'reason', 'Stale.'), 'read_at', now() - interval '1 minute')),
          false, 'D10: a write read before the Resume is skipped');
reset role;
select is((select array[cap_today::text, coalesce(paused_reason, '')] from sender_mailboxes where address = 'f1@t3.example'), array['25', ''], 'the resumed mailbox keeps its cap and stays resumed');
-- D10: a seed test recorded twice (a retried save) is one row
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
insert into ids select 'seed_a', seed_test_record((select a from fx), pg_temp.box('f3@t3.example'), date_trunc('minute', now()), pg_temp.seeds());
insert into ids select 'seed_b', seed_test_record((select a from fx), pg_temp.box('f3@t3.example'), date_trunc('minute', now()), pg_temp.seeds());
reset role;
select is(array[pg_temp.id('seed_a') = pg_temp.id('seed_b'), (select count(*) = 1 from seed_tests where mailbox_id = pg_temp.box('f3@t3.example'))], array[true, true],
          'D10: the same seed test saved again answers the saved one and records nothing more');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
insert into ids select 'seed_c', seed_test_record((select a from fx), pg_temp.box('f3@t3.example'), date_trunc('minute', now()), pg_temp.seeds(array['gmail_1', 'yahoo']));
reset role;
select is((select array[(pg_temp.id('seed_c') = pg_temp.id('seed_a'))::text, count(*)::text, min(spam)::text, bool_and(passed)::text]
           from seed_tests where mailbox_id = pg_temp.box('f3@t3.example')), array['true', '1', '2', 'false'],
          'N5: saved again with other results, the same seed test takes them (a correction)');
select is((select count(*) from audit_log where action = 'outreach.seed_updated' and object_id = pg_temp.id('seed_a')::text), 1::bigint, 'N5: the correction is audited');

-- D5 and D6: Resume restarts the 5-business-day clock for the mailbox's held leads; the end shown is the job's own (one function)
select pg_temp.held('r5', 'contacted', 'f1@t3.example', 'n_psend002', 'OB011', '2026-10-19 14:00+00');
update enrollment_events set created_at = '2026-10-19 14:00+00' where enrollment_id = pg_temp.id('r5.run') and kind = 'held';
update sender_mailboxes set resumed_at = '2026-10-23 14:00+00' where address = 'f1@t3.example'; -- resumed on Friday Oct 23: held leads end Oct 30
select is(private.outreach_hold_ends((select a from fx), pg_temp.id('r5.run'), pg_temp.box('f1@t3.example')), '2026-10-30 14:00+00'::timestamptz,
          'D5: the hold counts from the Resume');
set local role service_role;
select is(outbound_held_end('2026-10-30 13:59+00'), 0, 'D5: not ended a minute before (without the Resume it would have ended on Oct 26)');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select (held -> 0 ->> 'ends')::timestamptz from outreach_sending_today((select a from fx)) where mailbox_id = pg_temp.box('f1@t3.example')),
          '2026-10-30 14:00+00'::timestamptz, 'D6: Sending today shows the job''s own end');
reset role;
set local role service_role;
select is(outbound_held_end('2026-10-30 14:00+00'), 1, 'D6: and the job ends it then');
reset role;

-- D4: a lead whose run the engine holds now, or whose run is paused, is not moved, and is listed with why
update sender_mailboxes set paused_reason = 'A reply called our email spam.', paused_kind = 'spam_reply' where address = 'f2@t3.example';
select pg_temp.held('mv1', 'contacted', 'f2@t3.example', 'n_pwait001', null, now() - interval '1 day');
select pg_temp.held('mv2', 'contacted', 'f2@t3.example', 'n_pwait001', null, now() - interval '1 day');
select pg_temp.held('mv3', 'contacted', 'f2@t3.example', 'n_pwait001', null, now() - interval '1 day');
update enrollments set error_code = null where id in (pg_temp.id('mv1.run'), pg_temp.id('mv2.run'), pg_temp.id('mv3.run'));
update enrollments set locked_until = now() + interval '5 minutes' where id = pg_temp.id('mv2.run');
update enrollments set status = 'paused' where id = pg_temp.id('mv3.run');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select (r ->> 'moved') || ':' || (select string_agg(n ->> 'why', ',' order by n ->> 'why') from jsonb_array_elements(r -> 'not_moved') n)
           from (select outbound_leads_move((select a from fx), pg_temp.box('f2@t3.example'), pg_temp.box('f3@t3.example'), null) r) x),
          '1:busy,paused', 'D4: one lead moves; the one whose run is busy and the one whose run is paused do not, each with why');
reset role;
select is((select array_agg(k || ':' || b.address order by k) from ids join outbound_leads l on l.id = ids.id join sender_mailboxes b on b.id = l.mailbox_id where k like 'mv_.lead'),
          array['mv1.lead:f3@t3.example', 'mv2.lead:f2@t3.example', 'mv3.lead:f2@t3.example'], 'D4: the leads not moved stay on their mailbox');

-- D11: Sending today shows each mailbox's room under its caps, as Move counts it (25, less one sent today)
select pg_temp.sent(pg_temp.box('f3@t3.example'), 1, now());
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select room from outreach_sending_today((select a from fx)) where mailbox_id = pg_temp.box('f3@t3.example')), 24, 'D11: the room Move would accept');
-- D7: the spam-rate weeks offered are exactly those the database accepts
select lives_ok(format($$select postmaster_entry_save((select a from fx), (select t1 from fx), %L, 0.01)$$, (select min(w) from postmaster_weeks((select a from fx)) w)),
                'D7: the oldest week offered is accepted');
select throws_ok(format($$select postmaster_entry_save((select a from fx), (select t1 from fx), %L, 0.01)$$, (select min(w) - 7 from postmaster_weeks((select a from fx)) w)),
                 'OB042', null, 'and the week before it is not offered because it is refused');
reset role;
select is(array[private.postmaster_week_ok('2026-09-07', '2026-10-27'), private.postmaster_week_ok('2026-08-31', '2026-10-27'), private.postmaster_week_ok('2026-10-19', '2026-10-27'),
                private.postmaster_week_ok('2026-10-26', '2026-10-27'), private.postmaster_week_ok('2026-10-20', '2026-10-27')],
          array[true, false, true, false, false], 'D7: the one rule: a Monday whose week has ended, within the last 8 weeks');

-- D8: a Google warning lowers the account and its runs to by hand, audited, once per warning, even when every mailbox is paused already
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
update outbound_runs set email_mode = 'automatic' where name = 'run';
update sender_mailboxes set google_warning_at = (select t from fx) + interval '1 day' where address = 'f2@t3.example';
set local role service_role;
select is(outreach_warning_fallback((select a from fx)), true, 'D8: a new warning lowers the modes');
select is(outreach_warning_fallback((select a from fx)), false, 'and only once');
reset role;
select is(array[(select outreach_email_mode from messaging_settings where client_id = (select a from fx)), (select email_mode from outbound_runs where name = 'run'),
                (select count(*)::text from audit_log where action = 'outreach.mode_lowered')], array['by_hand', 'by_hand', '2'], 'D8: by hand, audited (each warning once)');
update sender_mailboxes set google_warning_at = null;

-- D3: gate 1 failing on bounces stops that address source; gate 1 is judged again on the next 200 sends; a second failure stops the domain
update sender_mailboxes set paused_reason = null where domain_id = pg_temp.id('t3');
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t3'), 1::smallint, 1::smallint, 'fail',
  '{"sends": 200, "bounces": {"paid": 11, "site": 10}, "spam_replies": 0, "spam_rate": null, "major_seed_spam": 0}');
reset role;
select is((select array_agg(address_source || ':' || reason order by address_source) from outreach_source_stops where client_id = (select a from fx)), array['paid:gate_1'],
          'D3: the source above 10 bounces of 200 stops; the other does not');
select pg_temp.sent(pg_temp.box('f3@t3.example'), 5, now() + interval '1 hour');
set local role service_role;
select is((select gate1_round || ':' || (gate1 ->> 'sends') || ':' || coalesce(gate1 ->> 'last_at', 'none') from outreach_gates_read(now() + interval '2 hours')
            where domain_id = pg_temp.id('t3')), '2:5:none',
          'D3: round 2 counts only the sends after the first failure (no 200th send yet: Q5 waits from it)');
reset role;
-- N2: f1 was paused already (a spam reply) when round 2 fails
update sender_mailboxes set paused_reason = 'A reply called our email spam.', paused_kind = 'spam_reply' where address = 'f1@t3.example';
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t3'), 1::smallint, 2::smallint, 'fail',
  '{"sends": 200, "bounces": {}, "spam_replies": 1, "spam_rate": null, "major_seed_spam": 0}');
reset role;
select is((select array_agg(distinct coalesce(paused_kind, 'none')) from sender_mailboxes where domain_id = pg_temp.id('t3')), array['gate_stop'],
          'D3, N2: a second gate 1 failure stops prospecting email on the domain: every mailbox on it, the one paused already too, takes the gate_stop pause');
select is((select array[(gate_stopped_at = now())::text, coalesce(retired_at::text, 'none')] from sender_domains where id = pg_temp.id('t3')), array['true', 'none'],
          'N2: the domain itself is marked stopped');
select is((select array_agg(distinct paused_reason) from sender_mailboxes where domain_id = pg_temp.id('t3')),
          array['Gate 1 failed twice, so prospecting email from this domain stopped until an owner keeps or retires it.'], 'N3: the stored words say an owner');
-- N2: gate_stop outranks every pause; only an owner's decision lifts it
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$select sender_mailbox_resume((select a from fx), pg_temp.box('f1@t3.example'))$$, 'OB046', null, 'N2: Resume refuses a gate_stop pause');
reset role;
select throws_ok($$update sender_mailboxes set paused_reason = null where address = 'f1@t3.example'$$, 'OB046', null, 'N2: nothing else clears it while the domain is stopped');
select throws_ok($$update sender_mailboxes set paused_reason = 'Six bounces.', paused_kind = 'bounces' where address = 'f1@t3.example'$$, 'OB046', null, 'N2: or replaces it');
set local role service_role;
select pg_temp.apply('f1@t3.example', '{"cap_today": 0, "clear": true, "pause": {"kind": "bounces", "reason": "6 hard bounces in the last 50 sends."}}');
reset role;
select is((select paused_kind from sender_mailboxes where address = 'f1@t3.example'), 'gate_stop', 'N2: the health job never lifts or replaces it');
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at)
  select a, pg_temp.id('t3'), '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'f4@t3.example', 'connected', true, 25, 25, now() from fx;
select is((select paused_kind from sender_mailboxes where address = 'f4@t3.example'), 'gate_stop', 'N2: a mailbox added to the stopped domain is paused too');
set local role service_role;
select is((select coalesce(gate1_round::text, 'settled') || ':' || decided::text from outreach_gates_read(now() + interval '2 hours') where domain_id = pg_temp.id('t3')), 'settled:{1}',
          'D3: gate 1 is settled after a second failure');
reset role;
select private.health_check();
select ok((select words like '%t3.example%' and words like '%An owner decides by ' || to_char((now() + interval '14 days') at time zone 'America/New_York', 'Mon FMDD') || '%'
                  and words not like '%Renan%' and todo not like '%Renan%'
           from health_problems where key = 'outreach_gate_stop:' || pg_temp.id('t3') and resolved_at is null),
          'D3: Health asks an owner to decide, naming the domain and a decision date 14 days on');
-- N2: the marker and the Health problem stand when every mailbox on the domain was paused already
insert into sender_domains (client_id, domain, records) select a, 't5.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from fx;
insert into ids select 't5', id from sender_domains where domain = 't5.example';
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at, paused_reason, paused_kind)
  select a, pg_temp.id('t5'), '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'h1@t5.example', 'connected', true, 0, 25, '2026-09-01 14:00+00',
         '6 hard bounces in the last 50 sends.', 'bounces' from fx;
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t5'), 1::smallint, 1::smallint, 'fail', '{"sends": 200, "bounces": {"site": 4}, "spam_replies": 1}');
select outreach_gate_apply((select a from fx), pg_temp.id('t5'), 1::smallint, 2::smallint, 'fail', '{"sends": 200, "bounces": {"site": 4}, "spam_replies": 1}');
reset role;
select private.health_check();
select is(array[(select paused_kind from sender_mailboxes where address = 'h1@t5.example'),
                (select count(*)::text from health_problems where key = 'outreach_gate_stop:' || pg_temp.id('t5') and resolved_at is null)], array['gate_stop', '1'],
          'N2: with every mailbox paused already, the domain still stops and Health still asks for the decision');

-- N3 + R2: an owner decides. Keep this domain: gate_stop lifts and gate 1 is judged again on the next 200 sends
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$select outreach_domain_keep((select a from fx), pg_temp.id('t3'))$$, 'CR007', null, 'N3: an admin does not decide; owners do');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select outreach_domain_keep((select a from fx), pg_temp.id('t3'))$$, 'N3: an owner keeps the domain');
select throws_ok($$select outreach_domain_keep((select a from fx), pg_temp.id('t3'))$$, 'OB048', null, 'N3: a domain not stopped is not kept again');
reset role;
select is((select array[coalesce(d.gate_stopped_at::text, 'none'), (select string_agg(distinct coalesce(b.paused_kind, 'none'), ',') from sender_mailboxes b where b.domain_id = d.id)]
           from sender_domains d where d.id = pg_temp.id('t3')), array['none', 'none'], 'N3: Keep lifts the stop from the domain and every mailbox on it');
select is((select count(*) from audit_log where action = 'outreach.domain_kept' and object_id = pg_temp.id('t3')::text), 1::bigint, 'N3: Keep is audited');
set local role service_role;
select is((select gate1_round from outreach_gates_read(now() + interval '2 hours') where domain_id = pg_temp.id('t3')), 3,
          'N3: gate 1 is judged again: round 3');
-- a decided gate never acts again: writing the decided round 2 failure again stops nothing
select outreach_gate_apply((select a from fx), pg_temp.id('t3'), 1::smallint, 2::smallint, 'fail', '{"sends": 200, "bounces": {}, "spam_replies": 1}');
reset role;
select is((select array[coalesce(gate_stopped_at::text, 'none'), (select coalesce(paused_reason, 'none') from sender_mailboxes where address = 'f3@t3.example')]
           from sender_domains where id = pg_temp.id('t3')), array['none', 'none'], 'D3: a decided gate never changes or acts again');
-- round 3 fails: gate_stop again, with a new decision date
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t3'), 1::smallint, 3::smallint, 'fail', '{"sends": 200, "bounces": {}, "spam_replies": 1}');
reset role;
select is((select array[(d.gate_stopped_at is not null)::text, (select string_agg(distinct b.paused_kind, ',') from sender_mailboxes b where b.domain_id = d.id)]
           from sender_domains d where d.id = pg_temp.id('t3')), array['true', 'gate_stop'], 'N3: a failure after Keep stops the domain again');
-- Retire this domain: prospecting email from it stays off for good
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$select outreach_domain_retire((select a from fx), pg_temp.id('t3'))$$, 'N3: an owner retires the domain');
select throws_ok($$select outreach_domain_keep((select a from fx), pg_temp.id('t3'))$$, 'OB048', null, 'N3: a retired domain is never kept');
select throws_ok($$select outreach_domain_retire((select a from fx), pg_temp.id('t3'))$$, 'OB048', null, 'N3: nor retired twice');
select throws_ok($$select sender_mailbox_resume((select a from fx), pg_temp.box('f2@t3.example'))$$, 'OB046', null, 'N3: no mailbox on it resumes');
reset role;
select is((select array_agg(distinct paused_reason) from sender_mailboxes where domain_id = pg_temp.id('t3')),
          array['An owner retired this domain, so prospecting email from it is off for good.'], 'N3: its mailboxes say so');
select private.health_check();
select is(array[(select count(*) from audit_log where action = 'outreach.domain_retired' and object_id = pg_temp.id('t3')::text),
                (select count(*) from health_problems where key = 'outreach_gate_stop:' || pg_temp.id('t3') and resolved_at is null)], array[1::bigint, 0::bigint],
          'N3: Retire is audited, and the decision clears the Health problem');
-- Keep, then a passing round: the ramp steps up again
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select outreach_domain_keep((select a from fx), pg_temp.id('t5'));
reset role;
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t5'), 1::smallint, 3::smallint, 'pass', '{"sends": 200}');
select is((select gate_failed from outreach_health_read(now() + interval '1 minute') where mailbox_id = pg_temp.box('h1@t5.example')), false,
          'N3: a passing round after Keep lets the ramp step up again');
reset role;
-- t4: a spam failure needs a new seed test; round 2 passing lifts the hold
insert into sender_domains (client_id, domain, records) select a, 't4.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from fx;
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at)
  select a, (select id from sender_domains where domain = 't4.example'), '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'g1@t4.example', 'connected', true, 25, 25,
         '2026-09-01 14:00+00' from fx;
insert into ids select 't4', id from sender_domains where domain = 't4.example';
-- a seed test that passed before the failure does not answer it
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('g1@t4.example'), now() - interval '1 day', pg_temp.seeds() from fx;
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t4'), 1::smallint, 1::smallint, 'fail', '{"sends": 200, "bounces": {}, "spam_replies": 1, "spam_rate": null, "major_seed_spam": 0}');
select is((select gate_failed::text || ':' || seed_required from outreach_health_read(now() + interval '1 minute') where mailbox_id = pg_temp.box('g1@t4.example')), 'true:true',
          'D3: a gate failing on a spam signal holds the ramp and asks a new seed test');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select seed_required from outreach_sending_today((select a from fx)) where mailbox_id = pg_temp.box('g1@t4.example')), true,
          'D3: Sending today asks the same seed test (one rule)');
reset role;
insert into seed_tests (client_id, mailbox_id, sent_at, results) select a, pg_temp.box('g1@t4.example'), now() + interval '30 seconds', pg_temp.seeds() from fx;
set local role service_role;
select outreach_gate_apply((select a from fx), pg_temp.id('t4'), 1::smallint, 2::smallint, 'pass', '{"sends": 200}');
select is((select gate_failed::text || ':' || seed_required from outreach_health_read(now() + interval '1 minute') where mailbox_id = pg_temp.box('g1@t4.example')), 'false:false',
          'D3: a new passed seed test and gate 1 passing on its round 2 lift the hold');
-- the standing rule: more than 10 of a domain's last 200 sends bouncing from one address source stops that source
reset role;
select pg_temp.sent(pg_temp.box('g1@t4.example'), 179, now() - interval '1 day');
select pg_temp.bounced(pg_temp.box('g1@t4.example'), 10, now() - interval '1 day', 'GMAIL_BOUNCED', 'site');
select pg_temp.bounced(pg_temp.box('g1@t4.example'), 11, now() - interval '1 day', 'GMAIL_BOUNCED', 'upload');
select pg_temp.bounced(pg_temp.box('g1@t4.example'), 5, now() - interval '2 days', 'GMAIL_BOUNCED', 'site'); -- older than the last 200: not counted
set local role service_role;
select is(outreach_source_stops_apply(now()), 1, 'D3: 11 of 200 from uploads stops uploads; 10 from sites does not');
reset role;
select is((select reason from outreach_source_stops where client_id = (select a from fx) and address_source = 'upload'), 'bounces', 'the stop names its rule');
-- N1: a stopped source's leads stay Ready and are not released until an owner or admin lifts the stop
insert into contacts (client_id, first_name, email, company_id) select a, v.k, v.k || '@upload.example', company from fx, (values ('up1'), ('up2')) v (k);
insert into outbound_leads (client_id, run_id, company_id, contact_id, state, email, address_source)
  select a, run, company, k.id, 'approved', k.email, 'upload' from fx, contacts k where k.first_name in ('up1', 'up2');
insert into ids select 'up' || right(k.first_name, 1), l.id from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name in ('up1', 'up2');
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, approved_by, approved_at, subject, body)
  select a, l.id, 'draft', 1, 1, encode(sha256(convert_to('S' || chr(10) || chr(10) || 'B' || l.id, 'UTF8')), 'hex'),
         '{"sentences": [{"phrase": "intro", "slots": [{"name": "sender_first_name", "value": "Dana"}]}]}', 'Trifecta', '11111111-1111-1111-1111-111111111111',
         'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'S', 'B' || l.id
  from fx, outbound_leads l where l.id in (pg_temp.id('up1'), pg_temp.id('up2'));
update outbound_runs set status = 'running', email_mode = 'automatic' where name = 'run';
update messaging_settings set outreach_email_mode = 'automatic', outreach_stopped = false where client_id = (select a from fx);
set local role service_role;
select is(outbound_release(now()), 0, 'N1: a stopped source''s leads are not released');
reset role;
select is((select count(*) from outbound_leads where id in (pg_temp.id('up1'), pg_temp.id('up2')) and state = 'approved' and released_at is null), 2::bigint,
          'N1: they stay Ready');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select outreach_source_lift((select a from fx), 'upload')$$, 'CR007', null, 'N1: staff do not lift a stop');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select outreach_source_lift((select a from fx), 'upload')$$, 'N1: an admin lifts it');
select throws_ok($$select outreach_source_lift((select a from fx), 'upload')$$, 'OB047', null, 'N1: a source not stopped is not lifted');
reset role;
select is((select count(*) from audit_log where action = 'outreach.source_lifted'), 1::bigint, 'N1: the lift is audited');
set local role service_role;
select is(outbound_release(now()), 2, 'N1: after the lift its leads are released');
select is(outreach_source_stops_apply(now()), 0, 'N1: the bounces from before the lift do not stop it again');
reset role;
select pg_temp.bounced(pg_temp.box('g1@t4.example'), 11, now() + interval '15 minutes', 'GMAIL_BOUNCED', 'upload');
set local role service_role;
select is(outreach_source_stops_apply(now() + interval '20 minutes'), 1, 'N1: more than 10 after the lift stop it again');
reset role;
select is((select lifted_at from outreach_source_stops where client_id = (select a from fx) and address_source = 'upload'), null, 'N1: stopped again until lifted again');
-- P1 (fix round 3, EN466): a lead released before its source stopped gets no first email either: the gate holds it (and retries), and it
-- goes once the stop is lifted; a lead already emailed is not held
select is((select array[private.send_gate((select a from fx), l.contact_id, 'email', 'outreach', null, null, null, false, now() + interval '20 minutes',
                                          jsonb_build_object('check_id', c.id, 'mailbox_id', pg_temp.box('g1@t4.example'))) ->> 'decision',
                        private.send_gate((select a from fx), l.contact_id, 'email', 'outreach', null, null, null, false, now() + interval '20 minutes',
                                          jsonb_build_object('check_id', c.id, 'mailbox_id', pg_temp.box('g1@t4.example'))) ->> 'reason']
           from outbound_leads l join outreach_checks c on c.lead_id = l.id and c.kind = 'draft' where l.id = pg_temp.id('up1')),
          array['hold', 'OB049'], 'P1: a released lead of a stopped source: its first email holds (OB049) and is tried again');
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, address_source)
  select a, (select contact_id from outbound_leads where id = pg_temp.id('up2')), 'email', 'out', 'outreach', 'sent', 'S', 'B', pg_temp.box('g1@t4.example'),
         encode(sha256(convert_to('up2 first', 'UTF8')), 'hex'), 'upload' from fx;
select isnt((select private.send_gate((select a from fx), l.contact_id, 'email', 'outreach', null, null, null, false, now() + interval '20 minutes',
                                      jsonb_build_object('check_id', c.id, 'mailbox_id', pg_temp.box('g1@t4.example'))) ->> 'reason'
             from outbound_leads l join outreach_checks c on c.lead_id = l.id and c.kind = 'draft' where l.id = pg_temp.id('up2')),
            'OB049', 'P1: a lead already emailed is not held by the stop');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select outreach_source_lift((select a from fx), 'upload');
reset role;
select isnt((select private.send_gate((select a from fx), l.contact_id, 'email', 'outreach', null, null, null, false, now() + interval '20 minutes',
                                      jsonb_build_object('check_id', c.id, 'mailbox_id', pg_temp.box('g1@t4.example'))) ->> 'reason'
             from outbound_leads l join outreach_checks c on c.lead_id = l.id and c.kind = 'draft' where l.id = pg_temp.id('up1')),
            'OB049', 'P1: once the stop is lifted, its first email is no longer held by it');

-- C234 (the merge gate; R6a-7's review N2): a lead whose only outreach emails failed or were blocked never reached anyone, so it expires at
-- 90 days as any lead not contacted; one whose email went (or may have) is kept with its sends
insert into contacts (client_id, first_name, email) select a, v.k, v.k || '@expire.example' from fx, (values ('ex_failed'), ('ex_blocked'), ('ex_sent'), ('ex_unknown')) v (k);
insert into outbound_leads (client_id, run_id, contact_id, state, email, expires_at)
  select a, run, k.id, 'ended', k.email, now() - interval '1 day' from fx, contacts k where k.first_name like 'ex\_%';
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, address_source)
  select a, k.id, 'email', 'out', 'outreach', substr(k.first_name, 4), 'S', 'B', pg_temp.box('g1@t4.example'), encode(sha256(convert_to(k.first_name, 'UTF8')), 'hex'), 'site'
  from fx, contacts k where k.first_name like 'ex\_%';
set local role service_role;
select outbound_expire();
reset role;
select is((select array_agg(k.first_name order by k.first_name) from outbound_leads l join contacts k on k.id = l.contact_id where k.first_name like 'ex\_%'),
          array['ex_sent', 'ex_unknown'], 'C234: a lead whose only email failed or was blocked expires; one whose email went or may have is kept');

select * from finish();
rollback;

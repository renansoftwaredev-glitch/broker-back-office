begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(195);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6c-3 (lead engine spec rev 8 "The one gate", "Footer", "Stops and blocks", Screen decisions 3 and 6; EN424, EN453; EN428 C7, C12,
-- C29, C32; carries C217, C220, C225): the gate's outreach branch in the spec's order, its three caps, the exact footer with the message's
-- token, the unsubscribe link, Stop all, the account's mode, the postal address, Send by hand, Waiting for Send, the release, the start
-- problems, expiry and the Health problem for links not aligned.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's (the platform setting names it): client A, its own ai-agency account (New York),
-- and client X, an ai-agency account that is not an own account. M owner, D admin, S staff assigned to A, R staff assigned to A and a
-- reviewer of the run. A's outreach domains t1 (three mailboxes of M's: Dana, Dana 2, Dana 3; and Priya's, D's), t2 (two of M's) and t3 (one
-- of M's), each mailbox connected, readable, cap 25. The account and the run send automatically; every lead is a contact at harborair.example.
-- T is Tuesday 2026-10-27, 10:00 in New York, inside the window.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values
    ('11111111-1111-1111-1111-111111111111', 'owner'), ('55555555-5555-5555-5555-555555555555', 'admin'),
    ('44444444-4444-4444-4444-444444444444', 'staff'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select id, v.n, 'ai-agency', 1, 'America/New_York' from agencies, (values ('A'), ('X')) v (n);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies);
insert into messaging_settings (client_id, email_provider, postal_address, outreach_email_mode) select id, 'gmail', '100 Main St, Tampa, FL 33602', 'automatic' from clients where name = 'A';
insert into companies (client_id, name, domain) select id, 'Harbor Air', 'harborair.example' from clients where name = 'A';
insert into outbound_runs (client_id, kind, name, status, email_mode, reviewers)
  select id, 'prospecting', v.n, 'running', 'automatic', array['66666666-6666-6666-6666-666666666666']::uuid[] from clients, (values ('run'), ('other')) v (n)
  where name = 'A';
insert into sender_domains (client_id, domain, records)
  select id, v.d, '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients, (values ('t1.example'), ('t2.example'), ('t3.example')) v (d)
  where name = 'A';
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today)
  select d.client_id, d.id, v.p::uuid, v.f, v.l, v.a, 'connected', true, 25 from sender_domains d join (values
    ('t1.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t1.example'),
    ('t1.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana2@t1.example'),
    ('t1.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana3@t1.example'),
    ('t1.example', '55555555-5555-5555-5555-555555555555', 'Priya', 'Nand', 'priya@t1.example'),
    ('t1.example', '55555555-5555-5555-5555-555555555555', 'Dana', 'Reyes', 'other-dana@t1.example'),
    ('t2.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t2.example'),
    ('t2.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana2@t2.example'),
    ('t3.example', '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t3.example')) v (dn, p, f, l, a) on v.dn = d.domain;

-- fix round 1 (EN457 M1): the day we read Harbor Air's site (a light audit's site finding, yesterday) and the app's own origin
insert into business_audits (client_id, company_id, url, mode, status) select client_id, id, 'https://harborair.example/', 'light', 'auto_done' from companies;
insert into business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
  select client_id, id, 'booking', 'pages_read', array['https://harborair.example/'], now() - interval '1 day' from business_audits;
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a.client_id, a.id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online on the pages we read.', array[e.id], now() - interval '1 day'
  from business_audits a join business_audit_evidence e on e.audit_id = a.id;
do $$ begin
  execute 'update private.platform_settings set app_origin = ''https://app.example.test''';
exception when undefined_column then null; -- before fix round 1's column (its failing-first run)
end $$;
-- client X, a client account of the agency, has an outreach domain with a connected mailbox too (the release and Health leave it alone)
insert into sender_domains (client_id, domain, records) select id, 'x-outreach.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients where name = 'X';
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today)
  select client_id, id, '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@x-outreach.example', 'connected', true, 25 from sender_domains where domain = 'x-outreach.example';

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from clients where name = 'X') as x,
       (select id from outbound_runs where name = 'run') as run,
       (select id from outbound_runs where name = 'other') as other,
       (select id from companies) as company,
       '2026-10-27 14:00:00+00'::timestamptz as t;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
create function pg_temp.box(p_address text) returns bigint language sql as $$ select id from public.sender_mailboxes where address = p_address $$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.token(p_k text) returns text language sql as $$ select rpad(p_k, 43, 'x') $$;
create function pg_temp.subject() returns text language sql as $$ select 'About the Harbor Air website' $$;
create function pg_temp.above() returns text language sql as $$
  select E'Hi Maria,\n\nI''m Dana at Trifecta. Your site has no way to book online.\n\nIf it would help, just reply to this email.' $$;
-- the footer as the renderer writes it, from mailbox dana@t1.example, with this token's link on the app's address
-- the day we read the site: yesterday, because a fact older than 30 days of the real clock holds every email (a fixed date expires)
create function pg_temp.read_on(p_days int default 1) returns text language sql as $$ select to_char((now() - make_interval(days => p_days)) at time zone 'America/New_York', 'Mon FMDD, YYYY') $$;
create function pg_temp.footer(p_token text, p_link text default null) returns text language sql as $$
  select 'Dana Reyes, Trifecta, 100 Main St, Tampa, FL 33602. This is a sales email from Trifecta. Why you got it: we looked at harborair.example '
         || 'on ' || pg_temp.read_on() || '. Not interested? Reply "stop" or use this link and we will not email you again: '
         || coalesce(p_link, 'https://app.example.test/u/' || p_token) || '.'
$$;
-- a lead of the run (or p_run), its contact at harborair.example, and its first email approved with both checks passed (as M wrote it)
create function pg_temp.lead(p_k text, p_run bigint default null, p_company_name text default 'Trifecta', p_first_name text default 'Dana') returns void
language plpgsql as $$
declare
  v_contact bigint;
  v_lead bigint;
begin
  insert into public.contacts (client_id, first_name, email, timezone, company_id)
  select a, p_k, p_k || '@harborair.example', 'America/New_York', company from fx returning id into v_contact;
  insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, address_source)
  select a, coalesce(p_run, run), company, v_contact, 'approved', p_k || '@harborair.example', 'site' from fx returning id into v_lead;
  insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result,
                                      fact_result, approved_by, approved_at, subject, body)
  select a, v_lead, 'draft', 1, 1, encode(sha256(convert_to(pg_temp.subject() || E'\n\n' || pg_temp.above(), 'UTF8')), 'hex'),
         jsonb_build_object('subject', '{"phrase": "subject_site", "slots": []}'::jsonb, 'sentences', jsonb_build_array(
           jsonb_build_object('phrase', 'intro', 'slots', jsonb_build_array(jsonb_build_object('name', 'sender_first_name', 'value', p_first_name),
                                                                            jsonb_build_object('name', 'company_name', 'value', p_company_name))))),
         p_company_name, '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(),
         pg_temp.subject(), pg_temp.above()
  from fx;
  insert into ids values (p_k, v_lead), (p_k || '.contact', v_contact),
    (p_k || '.check', (select id from public.outreach_checks where lead_id = v_lead));
end;
$$;
-- the gate for lead p_k's email (an outreach email of its approved check, from dana@t1.example, the footer with its own token), at T unless
-- p_at, with p_extra over the outreach part
create function pg_temp.gate(p_k text, p_extra jsonb default '{}', p_at timestamptz default null) returns jsonb language sql as $$
  select private.send_gate((select a from fx), pg_temp.id(p_k || '.contact'), 'email', 'outreach', null, null, null, false, coalesce(p_at, (select t from fx)),
    jsonb_build_object('check_id', pg_temp.id(p_k || '.check'), 'mailbox_id', pg_temp.box('dana@t1.example'), 'subject', pg_temp.subject(),
                       'footer', pg_temp.footer(pg_temp.token(p_k)), 'token', pg_temp.token(p_k), 'user_id', null, 'extra', false) || p_extra)
$$;
create function pg_temp.said(p_k text, p_extra jsonb default '{}', p_at timestamptz default null) returns text language sql as $$
  select concat_ws(':', g ->> 'decision', g ->> 'reason') from (select pg_temp.gate(p_k, p_extra, p_at) g) x
$$;
-- p_n outreach emails that went from mailbox p_box at p_at (another contact's, each its own text)
create function pg_temp.sent(p_box bigint, p_n int, p_at timestamptz, p_status text default 'sent', p_hash text default null) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, created_at)
  select (select a from fx), pg_temp.id('filler.contact'), 'email', 'out', 'outreach', p_status, 'S', 'B', p_box,
         coalesce(p_hash, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex')), p_at
  from generate_series(1, p_n)
$$;
select pg_temp.lead('maria');
select pg_temp.lead('filler');

-- ---------------------------------------------------------------- catalog and grants

select is((select array_agg(pg_get_function_identity_arguments(p.oid) order by p.pronargs) from pg_proc p where p.proname = 'send_gate' and p.pronamespace = 'private'::regnamespace),
          array['p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint, p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamp with time zone',
                'p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint, p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamp with time zone, p_outreach jsonb, p_template text'],
          'send_gate keeps its nine arguments for every other caller and gains the outreach email (and, Task F1-1, the template key last)');
select is((select bool_or(has_function_privilege(r, p.oid, 'execute')) from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
           where p.pronamespace = 'private'::regnamespace and p.proname in ('send_gate', 'outreach_window_opens', 'outreach_day', 'outreach_name_restricted', 'outbound_start_problems')),
          false, 'the gate and its helpers are no API role''s');
select is((select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || has_function_privilege('authenticated', p.oid, 'execute')
                            || has_function_privilege('service_role', p.oid, 'execute') || coalesce(p.proconfig @> array['search_path=""'], false) || p.prosecdef
                            order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('outreach_stop_set', 'outreach_mode_set', 'outreach_postal_set', 'outbound_send_now', 'outbound_waiting', 'sender_mailbox_take',
                               'outbound_release', 'outreach_unsubscribe', 'sender_domain_links_checked', 'outbound_expire', 'message_begin', 'engine_begin')),
          array['engine_begin:falsefalsetruetruetrue', 'message_begin:falsefalsetruetruetrue', 'outbound_expire:falsefalsetruetruetrue',
                'outbound_release:falsefalsetruetruetrue', 'outbound_send_now:falsetruefalsetruetrue', 'outbound_waiting:falsetruefalsetruetrue',
                'outreach_mode_set:falsetruefalsetruetrue', 'outreach_postal_set:falsetruefalsetruetrue', 'outreach_stop_set:falsetruefalsetruetrue',
                'outreach_unsubscribe:falsefalsetruetruetrue', 'sender_domain_links_checked:falsefalsetruetruetrue', 'sender_mailbox_take:falsefalsetruetruetrue'],
          'the people''s functions are authenticated''s, the rest the service role''s; every one a definer with an empty search path');
select is((select array_agg(has_column_privilege('authenticated', 'public.messaging_settings', c, 'UPDATE') or has_column_privilege('authenticated', 'public.messaging_settings', c, 'INSERT'))
           from unnest(array['outreach_stopped', 'outreach_email_mode', 'postal_address']) c),
          array[false, false, false], 'H7 (EN428 C7): no member writes Stop all, the mode or the postal address straight into the table');
select is((select bool_or(has_table_privilege(r, 'private.outreach_links', 'select')) from unnest(array['anon', 'authenticated', 'service_role']) r), false,
          'the unsubscribe links are no API role''s');

-- ---------------------------------------------------------------- the branch, in order

select is(pg_temp.said('maria'), 'send', 'a valid outreach email passes the gate');
select is((select count(*) from consents where contact_id = pg_temp.id('maria.contact')), 0::bigint, 'with no consent row at all: no consent row does not block outreach');
-- 1 Stop all, then the counsel holds
update messaging_settings set outreach_stopped = true where client_id = (select a from fx);
select is(pg_temp.said('maria'), 'hold:OUTREACH_STOPPED', 'Stop all holds every outreach email');
select is((pg_temp.gate('maria') ->> 'until')::timestamptz, (select t from fx) + interval '1 hour', 'an hour at a time');
update messaging_settings set outreach_stopped = false, holds = '{"all": true}' where client_id = (select a from fx);
select is(pg_temp.said('maria'), 'block:COUNSEL_HOLD', 'a counsel hold on every message blocks outreach too');
update messaging_settings set holds = '{}' where client_id = (select a from fx);
-- 2 Do not disturb for email
insert into contact_dnd (client_id, contact_id, channel, source) select a, pg_temp.id('maria.contact'), 'email', 'manual' from fx;
select is(pg_temp.said('maria'), 'block:DND', 'Do not disturb for email blocks');
delete from contact_dnd;
insert into contact_dnd (client_id, contact_id, channel, source) select a, pg_temp.id('maria.contact'), 'sms', 'manual' from fx;
select is(pg_temp.said('maria'), 'send', 'Do not disturb for texts does not');
delete from contact_dnd;
-- 3 a revoked email consent (either purpose's newest row)
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select a, pg_temp.id('maria.contact'), 'email', 'marketing', 'revoked', 'test', now() - interval '2 days' from fx;
select is(pg_temp.said('maria'), 'block:OPTED_OUT', 'a revoked email consent blocks');
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select a, pg_temp.id('maria.contact'), 'email', 'marketing', 'granted', 'test', now() - interval '1 day' from fx;
select is(pg_temp.said('maria'), 'send', 'one granted again since passes (the newest row)');
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select a, pg_temp.id('maria.contact'), 'email', 'transactional', 'revoked', 'test', now() - interval '1 hour' from fx;
select is(pg_temp.said('maria'), 'block:OPTED_OUT', 'a revoked transactional email consent blocks outreach as well');
delete from consents;
-- 4 bounces and blocks
insert into private.email_suppressions (client_id, email_sha256, source) select a, private.email_hash('maria@harborair.example'), 'bounce' from fx;
select is(pg_temp.said('maria'), 'block:EMAIL_BOUNCED', 'an address that bounced is blocked');
delete from private.email_suppressions;
select pg_temp.lead('blocked');
select private.outreach_block_write('client', (select a from fx), 'email', 'BLOCKED@harborair.example.', 'manual');
select is(pg_temp.said('blocked'), 'block:OUTREACH_BLOCKED', 'a client block of the address blocks (canonical form)');
select pg_temp.lead('domainblock');
update contacts set email = 'domainblock@blockedco.example' where id = pg_temp.id('domainblock.contact');
select private.outreach_block_write('platform', null, 'domain', 'blockedco.example', 'complaint');
select is(pg_temp.said('domainblock'), 'block:OUTREACH_BLOCKED', 'a platform block of the address''s domain blocks');
-- 5 the mode: the account's is a ceiling; by hand needs the person's Send
update messaging_settings set outreach_email_mode = 'off' where client_id = (select a from fx);
select is(pg_temp.said('maria'), 'hold:OB015', 'the account''s mode off holds every email (OB015)');
update messaging_settings set outreach_email_mode = 'by_hand' where client_id = (select a from fx);
select is(pg_temp.said('maria'), 'hold:WAITING_FOR_SEND', 'the account''s mode by hand caps a run set to automatic: it waits for a person''s Send');
update outreach_checks set sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('maria.check');
select is(pg_temp.said('maria', '{"user_id": "55555555-5555-5555-5555-555555555555"}'), 'hold:WAITING_FOR_SEND', 'a send by someone other than who pressed Send waits');
select is(pg_temp.said('maria', '{"user_id": "11111111-1111-1111-1111-111111111111"}'), 'send', 'the send of the person who pressed Send passes');
update outreach_checks set sent_by = null where id = pg_temp.id('maria.check');
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
update outbound_runs set email_mode = 'by_hand' where id = (select run from fx);
select is(pg_temp.said('maria'), 'hold:WAITING_FOR_SEND', 'and a run set to by hand waits under an automatic account');
update outbound_runs set email_mode = 'off' where id = (select run from fx);
select is(pg_temp.said('maria'), 'hold:OB015', 'a run set to off sends nothing');
update outbound_runs set email_mode = 'automatic' where id = (select run from fx);
-- 6 a readable mailbox (OB015), not paused (OB011)
select is(pg_temp.said('maria', jsonb_build_object('mailbox_id', 999999999)), 'hold:OB015', 'no mailbox: OB015');
update sender_mailboxes set readable = false where address = 'dana@t1.example';
select is(pg_temp.said('maria'), 'hold:OB015', 'a mailbox the app cannot read: OB015');
-- R6d-1 fix round 1 (EN468, review Y11): a reconnected mailbox sends again only once the poll read the mail it missed
update sender_mailboxes set readable = true, backlog_pending = true where address = 'dana@t1.example';
select is(pg_temp.said('maria'), 'hold:OB052', 'a mailbox reading the mail it missed first holds with its own words (fix round 2, EN470 Z5: OB052)');
-- fix round 2 (EN470 Z6): a mailbox whose poll has failed for 30 minutes is held from sending, still readable, until a poll succeeds
update sender_mailboxes set backlog_pending = false, poll_failing_since = (select t from fx) - interval '30 minutes' where address = 'dana@t1.example';
select is(pg_temp.said('maria'), 'hold:OB015', 'a readable mailbox whose poll has failed for 30 minutes: OB015');
update sender_mailboxes set poll_failing_since = (select t from fx) - interval '29 minutes' where address = 'dana@t1.example';
select isnt(pg_temp.said('maria'), 'hold:OB015', 'failing for less than 30 minutes: not held by it');
update sender_mailboxes set poll_failing_since = null where address = 'dana@t1.example';
update sender_mailboxes set readable = true, paused_reason = 'A reply called our email spam.' where address = 'dana@t1.example';
select is(pg_temp.said('maria'), 'hold:OB011', 'EN428 C32: a paused mailbox holds with OB011');
select is((pg_temp.gate('maria') ->> 'until')::timestamptz, (select t from fx) + interval '1 hour', 'an hour at a time, until a person resumes it');
update sender_mailboxes set paused_reason = null where address = 'dana@t1.example';
-- 7 closed days, then the window in the lead's zone
insert into client_closed_days (client_id, label, starts_on, ends_on) select a, 'Office closed', '2026-10-27', '2026-10-27' from fx;
select is(pg_temp.said('maria'), 'hold:CLOSED_DAY', 'a closed day holds');
select is((pg_temp.gate('maria') ->> 'until')::timestamptz, '2026-10-28 00:00'::timestamp at time zone 'America/New_York', 'to the next open day');
delete from client_closed_days;
select is(pg_temp.said('maria', '{}', '2026-10-31 14:00+00'), 'hold:OUTREACH_WINDOW', 'on a Saturday it waits for the window');
select is((pg_temp.gate('maria', '{}', '2026-10-31 14:00+00') ->> 'until')::timestamptz, '2026-11-02 09:00'::timestamp at time zone 'America/New_York',
          'Monday 9:00 in the lead''s zone');
select is((pg_temp.gate('maria', '{}', '2026-10-27 12:30+00') ->> 'until')::timestamptz, '2026-10-27 09:00'::timestamp at time zone 'America/New_York',
          'at 8:30 it waits for 9:00 the same day');
select is((pg_temp.gate('maria', '{}', '2026-10-30 21:30+00') ->> 'until')::timestamptz, '2026-11-02 09:00'::timestamp at time zone 'America/New_York',
          'at 17:30 on a Friday it waits for Monday');
update contacts set timezone = 'America/Los_Angeles' where id = pg_temp.id('maria.contact');
select is((pg_temp.gate('maria') ->> 'until')::timestamptz, '2026-10-27 09:00'::timestamp at time zone 'America/Los_Angeles',
          'the window is the lead''s: 10:00 in New York is 7:00 in Los Angeles');
update contacts set timezone = null where id = pg_temp.id('maria.contact');
select is(pg_temp.said('maria'), 'send', 'a contact with no zone is read in the account''s');
update contacts set timezone = 'America/New_York' where id = pg_temp.id('maria.contact');

-- ---------------------------------------------------------------- 8 the three caps under the lock, reading cap_today

select pg_temp.sent(pg_temp.box('dana@t1.example'), 24, (select t from fx) - interval '1 hour');
select is(pg_temp.said('maria'), 'send', 'the 25th of a mailbox''s day passes');
select ok(exists (select 1 from pg_locks l, (select hashtextextended('outreach_caps:' || (select a from fx) || ':' || '2026-10-27', 0) as k) h
                  where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted
                    and l.objid = (h.k & 4294967295)::oid and l.classid = ((h.k >> 32) & 4294967295)::oid),
          'and its take holds the account''s caps lock for that day to the end of the transaction');
select pg_temp.sent(pg_temp.box('dana@t1.example'), 1, (select t from fx) - interval '1 hour');
select is(pg_temp.said('maria'), 'hold:OUTREACH_CAP', 'the 26th waits: 25 a day per mailbox');
select is((pg_temp.gate('maria') ->> 'until')::timestamptz, '2026-10-28 00:00'::timestamp at time zone 'America/New_York', 'for tomorrow in the account''s zone');
select is(public.sender_mailbox_take(pg_temp.box('dana@t1.example'), (select t from fx) + interval '1 day'), true, 'yesterday''s emails do not count tomorrow');
select is(public.sender_mailbox_take(pg_temp.box('dana2@t1.example'), (select t from fx)), true, 'another mailbox of the domain has its own 25');
select pg_temp.sent(pg_temp.box('dana2@t1.example'), 25, (select t from fx) - interval '1 hour');
select is(public.sender_mailbox_take(pg_temp.box('dana3@t1.example'), (select t from fx)), false, 'a third mailbox of a domain that sent 50 today sends none: 50 per domain');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 25, (select t from fx) - interval '1 hour');
select pg_temp.sent(pg_temp.box('dana2@t2.example'), 24, (select t from fx) - interval '1 hour');
select is(public.sender_mailbox_take(pg_temp.box('dana@t3.example'), (select t from fx)), true, 'the account''s 100th passes');
select pg_temp.sent(pg_temp.box('dana2@t2.example'), 1, (select t from fx) - interval '1 hour');
select is(public.sender_mailbox_take(pg_temp.box('dana@t3.example'), (select t from fx)), false, 'its 101st does not, from a domain that sent none: 100 for the account');
select pg_temp.sent(pg_temp.box('dana@t3.example'), 3, (select t from fx) - interval '1 day', 'sent');
update messages set status = 'failed' where mailbox_id = pg_temp.box('dana2@t2.example') and created_at >= (select t from fx) - interval '2 hours';
select is(public.sender_mailbox_take(pg_temp.box('dana@t3.example'), (select t from fx)), true, 'failed emails do not count');
update sender_mailboxes set cap_today = 3 where address = 'dana@t3.example';
select pg_temp.sent(pg_temp.box('dana@t3.example'), 3, (select t from fx) - interval '1 hour', 'unknown');
select is(public.sender_mailbox_take(pg_temp.box('dana@t3.example'), (select t from fx)), false, 'the cap is cap_today (3 here), and an email that may have gone counts');
update sender_mailboxes set cap_today = 25 where address = 'dana@t3.example';
delete from messages where purpose = 'outreach';

-- ---------------------------------------------------------------- 9 the content

select is(pg_temp.said('maria', '{"extra": true}'), 'block:OUTREACH_RECIPIENTS', 'a send that names a To, CC or BCC of its own is refused: one recipient');
update contacts set email = 'maria@harborair.example, ben@harborair.example' where id = pg_temp.id('maria.contact');
select is(pg_temp.said('maria'), 'block:OUTREACH_RECIPIENTS', 'and so is an address that names two');
update contacts set email = 'maria@harborair.example' where id = pg_temp.id('maria.contact');
select pg_temp.sent(pg_temp.box('dana@t1.example'), 1, (select t from fx) - interval '1 hour', 'sent', (select content_sha256 from outreach_checks where id = pg_temp.id('maria.check')));
select is(pg_temp.said('maria'), 'hold:OUTREACH_DUPLICATE', 'the same words as an email this mailbox sent today wait');
select is((pg_temp.gate('maria') ->> 'until')::timestamptz, '2026-10-28 00:00'::timestamp at time zone 'America/New_York', 'for tomorrow');
select is(pg_temp.said('maria', jsonb_build_object('mailbox_id', pg_temp.box('dana2@t1.example'), 'footer', pg_temp.footer(pg_temp.token('maria')))), 'send',
          'from another mailbox they go');
select is(pg_temp.said('maria', '{}', (select t from fx) + interval '1 day'), 'send', 'and from this one tomorrow');
delete from messages where purpose = 'outreach';
-- C225: the sender the draft was written for is the mailbox's person, with the mailbox's first name
select is(pg_temp.said('maria', jsonb_build_object('mailbox_id', pg_temp.box('priya@t1.example'),
                                                   'footer', replace(pg_temp.footer(pg_temp.token('maria')), 'Dana Reyes', 'Priya Nand'))),
          'block:OB029', 'C225: an email written as Dana from Priya''s mailbox is refused (OB029)');
select is(pg_temp.said('maria', jsonb_build_object('mailbox_id', pg_temp.box('other-dana@t1.example'))), 'block:OB029',
          'C225: and so is one from another person''s mailbox of the same name');
select pg_temp.lead('jordan', null, 'Trifecta', 'Jordan');
select is(pg_temp.said('jordan'), 'block:OB029', 'C225: and so is one whose intro names another first name than the mailbox''s');
-- C217: the exact footer, with this message's token
select is(pg_temp.said('maria', jsonb_build_object('footer', replace(pg_temp.footer(pg_temp.token('maria')), 'Dana Reyes', 'Dana Rees'))), 'block:OUTREACH_FOOTER',
          'a footer whose person is not the mailbox''s is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', replace(pg_temp.footer(pg_temp.token('maria')), '100 Main St', '101 Main St'))), 'block:OUTREACH_FOOTER',
          'one whose postal address is not the account''s is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', replace(pg_temp.footer(pg_temp.token('maria')), 'at harborair.example', 'at coolbreeze.example'))), 'block:OUTREACH_FOOTER',
          'one naming another site than the lead''s is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', replace(pg_temp.footer(pg_temp.token('maria')), pg_temp.read_on(), 'yesterday'))), 'block:OUTREACH_FOOTER',
          'one whose day is not a day is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', pg_temp.footer(pg_temp.token('ben')))), 'block:OUTREACH_FOOTER',
          'one whose link carries another token than this message''s is refused');
select is(pg_temp.said('maria', jsonb_build_object('token', 'short', 'footer', pg_temp.footer('short'))), 'block:OUTREACH_FOOTER', 'a token that is not one is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', pg_temp.footer(pg_temp.token('maria'), 'http://app.example.test/u/' || pg_temp.token('maria')))), 'block:OUTREACH_FOOTER',
          'a link that is not https is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', pg_temp.footer(pg_temp.token('maria')) || ' Thanks.')), 'block:OUTREACH_FOOTER', 'words after the link are refused');
update messaging_settings set postal_address = null where client_id = (select a from fx);
select is(pg_temp.said('maria'), 'block:OUTREACH_FOOTER', 'with no postal address set, no footer is right');
update messaging_settings set postal_address = '100 Main St, Tampa, FL 33602' where client_id = (select a from fx);
update sender_domains set links_aligned_at = now() where domain = 't1.example';
select is(pg_temp.said('maria'), 'block:OUTREACH_FOOTER', 'once u.<domain> answers, a link on the app''s address is refused');
select is(pg_temp.said('maria', jsonb_build_object('footer', pg_temp.footer(pg_temp.token('maria'), 'https://u.t1.example/u/' || pg_temp.token('maria')))), 'send',
          'and the link on u.<domain> passes');
update sender_domains set links_aligned_at = null where domain = 't1.example';
-- no "Re:" on a first message
select is(pg_temp.said('maria', '{"subject": "Re: About the Harbor Air website"}'), 'block:OUTREACH_RE_FIRST', 'a first message never says "Re:"');
select is(pg_temp.said('maria', '{"subject": "FWD:About the Harbor Air website"}'), 'block:OUTREACH_RE_FIRST', 'nor "Fwd:"');
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, created_at)
  select a, pg_temp.id('maria.contact'), 'email', 'out', 'outreach', 'sent', 'S', 'B', pg_temp.box('dana@t1.example'), repeat('a', 64), t - interval '5 days' from fx;
select is(pg_temp.said('maria', '{"subject": "Re: About the Harbor Air website"}'), 'send', 'a follow-up after an email that went may');
delete from messages where purpose = 'outreach';
-- 10 the sending name (EN424, OB020)
select pg_temp.lead('funding', null, 'Trifecta Funding');
select is(pg_temp.said('funding', jsonb_build_object('footer', replace(pg_temp.footer(pg_temp.token('funding')), 'Trifecta', 'Trifecta Funding'))), 'block:OB020',
          'EN424: a sending name with a restricted word is refused (OB020)');
select is(array[private.outreach_name_restricted('Trifecta'), private.outreach_name_restricted('Trifecta Credit Solutions'), private.outreach_name_restricted('Trifecta Fúnding'),
                private.outreach_name_restricted('Earnest Air'), private.outreach_name_restricted('Return-on-Investment Co'), private.outreach_name_restricted('Refunds Inc'),
                private.outreach_name_restricted(''), private.outreach_name_restricted(null)],
          array[false, true, true, false, true, false, true, true],
          'the name rule: Trifecta passes; Credit Solutions, an accented Funding and a split phrase do not; Earnest and Refunds pass; none recorded does not');
-- a text with purpose outreach is never sent: the gate errors, which holds, then blocks
select is(private.send_gate((select a from fx), pg_temp.id('maria.contact'), 'sms', 'outreach', null, null, null, false, (select t from fx), '{}') ->> 'reason', 'GATE_ERROR',
          'an outreach text is refused (a gate error)');
select is(private.send_gate((select a from fx), pg_temp.id('maria.contact'), 'email', 'outreach', null, null, null, false, (select t from fx)) ->> 'reason', 'GATE_ERROR',
          'and so is an outreach email without its check and mailbox (the nine-argument gate)');
select is(private.send_gate((select a from fx), pg_temp.id('maria.contact'), 'email', 'marketing', null, null, null, false, (select t from fx)) ->> 'reason', 'NO_CONSENT',
          'the other purposes are unchanged: marketing email still needs its consent');

-- ---------------------------------------------------------------- the order (spec "The one gate": each step before the next)

update messaging_settings set outreach_stopped = true where client_id = (select a from fx);
select is(pg_temp.said('maria', '{}', '2026-10-31 14:00+00'), 'hold:OUTREACH_STOPPED', 'order: Stop all comes before the window');
update messaging_settings set outreach_stopped = false where client_id = (select a from fx);
insert into contact_dnd (client_id, contact_id, channel, source) select a, pg_temp.id('maria.contact'), 'email', 'manual' from fx;
insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  select a, pg_temp.id('maria.contact'), 'email', 'marketing', 'revoked', 'test', now() - interval '1 hour' from fx;
select is(pg_temp.said('maria'), 'block:DND', 'order: Do not disturb before a revoked consent');
delete from contact_dnd;
select is(pg_temp.said('maria', jsonb_build_object('mailbox_id', 999999999)), 'block:OPTED_OUT', 'order: a revoked consent before the mailbox');
delete from consents;
update messaging_settings set outreach_email_mode = 'off' where client_id = (select a from fx);
select is(pg_temp.said('blocked'), 'block:OUTREACH_BLOCKED', 'order: the blocks before the mode');
update messaging_settings set outreach_email_mode = 'by_hand' where client_id = (select a from fx);
update sender_mailboxes set readable = false where address = 'dana@t1.example';
select is(pg_temp.said('maria'), 'hold:WAITING_FOR_SEND', 'order: the mode (and a person''s Send) before a readable mailbox');
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
update sender_mailboxes set readable = true, paused_reason = 'Paused.' where address = 'dana@t1.example';
select is(pg_temp.said('maria', '{}', '2026-10-31 14:00+00'), 'hold:OB011', 'order: a paused mailbox before the window');
update sender_mailboxes set paused_reason = null where address = 'dana@t1.example';
select pg_temp.sent(pg_temp.box('dana@t1.example'), 25, (select t from fx) - interval '1 hour', 'sent', (select content_sha256 from outreach_checks where id = pg_temp.id('maria.check')));
select is(pg_temp.said('maria', '{}', '2026-10-27 12:30+00'), 'hold:OUTREACH_WINDOW', 'order: the window before the caps');
select is(pg_temp.said('maria', '{"extra": true}'), 'hold:OUTREACH_CAP', 'order: the caps before the content (a second recipient, the same words)');
delete from messages where purpose = 'outreach';
select is(pg_temp.said('funding'), 'block:OUTREACH_FOOTER', 'order: the footer before the sending name');

-- ---------------------------------------------------------------- the window helper

select is(array[private.outreach_window_opens('2026-10-27 13:00+00', 'America/New_York'), private.outreach_window_opens('2026-10-27 20:59+00', 'America/New_York')],
          array[null, null]::timestamptz[], 'open from 9:00 to 17:00 on a weekday');
select is(private.outreach_window_opens('2026-10-27 21:00+00', 'America/New_York'), ('2026-10-28 09:00'::timestamp at time zone 'America/New_York'),
          'closed at 17:00, open again at 9:00 the next weekday');
select is(private.outreach_window_opens('2026-11-01 14:00+00', 'America/New_York'), ('2026-11-02 09:00'::timestamp at time zone 'America/New_York'),
          'a Sunday waits for Monday, across the clock change');

-- ---------------------------------------------------------------- message_begin and the unsubscribe link (the window stood in for: open)

create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select null::timestamptz $$;
create function pg_temp.send(p_k text, p_request text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('channel', 'email', 'purpose', 'outreach', 'subject', pg_temp.subject(),
                            'body', pg_temp.above() || E'\n\n' || pg_temp.footer(pg_temp.token(p_request)), 'provider', 'gmail',
                            'request_id', p_request, 'check_id', pg_temp.id(p_k || '.check'), 'mailbox_id', pg_temp.box('dana@t1.example'),
                            'unsubscribe_token', pg_temp.token(p_request)) || p_extra
$$;
grant execute on function pg_temp.send(text, text, jsonb) to service_role;
set local role service_role;
create temp table begun as select message_begin((select a from fx), pg_temp.id('maria.contact'), pg_temp.send('maria', 'aaaaaaaa-0000-4000-8000-000000000001')) as r;
select is((select (r ->> 'go')::boolean from begun), true, 'message_begin passes a valid outreach email through the gate''s branch');
reset role;
select is((select array[(l.message_id = (select (r ->> 'message_id')::bigint from begun))::text, to_jsonb(l) ->> 'email_sha256', (to_jsonb(l) ? 'email')::text,
                        (l.unsubscribed_at is null)::text]
           from private.outreach_links l where l.token_sha256 = sha256(convert_to(pg_temp.token('aaaaaaaa-0000-4000-8000-000000000001'), 'UTF8'))),
          array['true', '\x' || encode(private.email_hash('maria@harborair.example'), 'hex'), 'false', 'true'],
          'fix round 1 (EN457 I2): the message keeps its unsubscribe token as a hash, with the block hash of the address it goes to (never the address)');
select is((select state from outbound_leads where id = pg_temp.id('maria')), 'approved', 'fix round 1 (EN457 M10): begun is not sent: the lead is not contacted yet');
update messages set status = 'failed' where id = (select (r ->> 'message_id')::bigint from begun);
select is((select state from outbound_leads where id = pg_temp.id('maria')), 'approved', 'nor when its email failed');
update messages set status = 'sent' where id = (select (r ->> 'message_id')::bigint from begun);
select is((select state from outbound_leads where id = pg_temp.id('maria')), 'contacted', 'C217: once it went, the lead is contacted');
set local role service_role;
select is(message_begin((select a from fx), pg_temp.id('maria.contact'), pg_temp.send('maria', 'aaaaaaaa-0000-4000-8000-000000000002')) - 'until',
          '{"go": false, "decision": "hold", "reason": "OUTREACH_DUPLICATE", "first_sms": false}'::jsonb, 'the same email again today waits (the gate''s answer, nothing written)');
reset role;
select is((select count(*) from messages where purpose = 'outreach'), 1::bigint, 'one outreach email written');
-- the unsubscribe: a client address block at once, never an error, the same for an unknown token
set local role service_role;
select lives_ok($$select outreach_unsubscribe(pg_temp.token('aaaaaaaa-0000-4000-8000-000000000001'))$$, 'the link''s POST writes its block');
select lives_ok($$select outreach_unsubscribe(pg_temp.token('aaaaaaaa-0000-4000-8000-000000000001'))$$, 'twice is the same');
select lives_ok($$select outreach_unsubscribe(pg_temp.token('nobody'))$$, 'an unknown token answers the same, writing nothing');
select lives_ok($$select outreach_unsubscribe('../../etc')$$, 'and so does one that is not a token');
reset role;
select is((select array_agg(scope || ':' || kind || ':' || source) from private.outreach_blocks
           where source = 'unsubscribe' and (client_id = (select a from fx) or (client_id is null and created_at = now()))),
          array['client:email:unsubscribe'], 'one client block of the address, from the unsubscribe (blocks outlive their clients, so only this file''s count)');
select ok((select unsubscribed_at is not null from private.outreach_links where message_id = (select (r ->> 'message_id')::bigint from begun)), 'the link''s use is noted');
update outbound_leads set state = 'approved' where id = pg_temp.id('maria');
select is(pg_temp.said('maria', '{}', (select t from fx) + interval '1 day'), 'block:OUTREACH_BLOCKED', 'and the next email to that address is blocked, before any tick');

-- ---------------------------------------------------------------- Stop all, the mode and the postal address (owners and admins)

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$select outreach_stop_set((select a from fx), true)$$, 'the owner turns Stop all on');
-- the sending-rules save (connections.ts writeSettings): its columns only
update messaging_settings set holds = '{"all": false, "workflows": []}', quiet_start = '09:00', quiet_end = '20:00' where client_id = (select a from fx);
reset role;
select is((select outreach_stopped from messaging_settings where client_id = (select a from fx)), true, 'H7: Stop all survives a sending-rules save');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$update messaging_settings set outreach_stopped = false where client_id = (select a from fx)$$, '42501', null, 'no member writes it straight');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select outreach_stop_set((select a from fx), false)$$, 'CR007', null, 'staff cannot turn Stop all off');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select outreach_stop_set((select a from fx), false)$$, 'an admin turns it off');
select throws_ok($$select outreach_stop_set((select x from fx), true)$$, 'OB001', null, 'only in Trifecta''s own account');
reset role;
update outbound_runs set email_mode = 'automatic' where client_id = (select a from fx);
update outbound_runs set email_mode = 'by_hand' where id = (select other from fx);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$select outreach_mode_set((select a from fx), 'by_hand')$$, 'the owner lowers the account''s mode to by hand');
reset role;
select is((select array_agg(name || ':' || email_mode order by name) from outbound_runs), array['other:by_hand', 'run:by_hand'], 'lowering it lowers every run at once');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$select outreach_mode_set((select a from fx), 'automatic')$$, 'and raises it again');
reset role;
select is((select array_agg(name || ':' || email_mode order by name) from outbound_runs), array['other:by_hand', 'run:by_hand'], 'raising it raises none');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select outreach_mode_set((select a from fx), 'blast')$$, '22023', null, 'a mode is off, by hand or automatic');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select outreach_mode_set((select a from fx), 'off')$$, 'CR007', null, 'staff cannot change it');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select outreach_postal_set((select a from fx), '  PO Box 2210, Tampa, FL 33601 ')$$, 'the owner sets the postal address');
select throws_ok($$select outreach_postal_set((select a from fx), E'PO Box 1\nTampa')$$, '22023', null, 'one line');
reset role;
select is((select postal_address from messaging_settings where client_id = (select a from fx)), 'PO Box 2210, Tampa, FL 33601', 'kept trimmed');
update messaging_settings set postal_address = '100 Main St, Tampa, FL 33602', outreach_email_mode = 'by_hand' where client_id = (select a from fx);
update outbound_runs set email_mode = 'automatic';

-- ---------------------------------------------------------------- Send by hand, Waiting for Send

-- R6d-1 (clock): the email message_begin wrote above is dated at the real now(); this file's sends run on its own clock (t), so it is dated
-- there too, or from 2026-10-28 on (the day after t) it reads as the same day's duplicate of the by-hand send below
update messages set created_at = (select t from fx) where id = (select (r ->> 'message_id')::bigint from begun);
select pg_temp.lead('hand');
update outbound_leads set released_at = (select t from fx), mailbox_id = pg_temp.box('dana@t1.example') where id = pg_temp.id('hand');
select pg_temp.lead('unreleased');
select pg_temp.lead('unapproved');
update outreach_checks set approved_at = null, approved_by = null where id = pg_temp.id('unapproved.check');
update outbound_leads set released_at = (select t from fx) where id = pg_temp.id('unapproved');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select array_agg(business || ':' || step || ':' || coalesce(mailbox, '-') || ':' || (sent_by is null) || ':' || can_send order by lead_id)
           from outbound_waiting((select a from fx)) where lead_id in (pg_temp.id('hand'), pg_temp.id('unreleased'), pg_temp.id('unapproved'))),
          array['Harbor Air:1:dana@t1.example:true:false'], 'Waiting for Send: an approved first email of a released lead, by hand, not sent yet (staff read it, and may not send it)');
select throws_ok($$select outbound_send_now((select a from fx), pg_temp.id('hand.check'))$$, 'CR007', null, 'staff who are not the run''s reviewers cannot press Send');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select can_send from outbound_waiting((select a from fx)) where lead_id = pg_temp.id('hand')), true, 'the run''s reviewer may');
select lives_ok($$select outbound_send_now((select a from fx), pg_temp.id('hand.check'))$$, 'the run''s reviewer presses Send');
select is((select sent_by::text from outbound_waiting((select a from fx)) where lead_id = pg_temp.id('hand')), '66666666-6666-6666-6666-666666666666',
          'the list says who pressed it');
select throws_ok($$select outbound_send_now((select a from fx), pg_temp.id('unapproved.check'))$$, 'OB030', null, 'EN453: Send never stands in for the approval');
reset role;
update outreach_checks set fact_result = 'unsupported' where id = pg_temp.id('unreleased.check');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok($$select outbound_send_now((select a from fx), pg_temp.id('unreleased.check'))$$, 'OB010', null, 'an email that has not passed is never sent');
select throws_ok($$select outbound_send_now((select a from fx), pg_temp.id('maria.check'))$$, '55000', null, 'an email that went already is not sent again');
select throws_ok($$select outbound_send_now((select x from fx), pg_temp.id('hand.check'))$$, 'OB001', null, 'only in Trifecta''s own account');
reset role;
select is(pg_temp.said('hand', jsonb_build_object('user_id', '66666666-6666-6666-6666-666666666666'), (select t from fx) + interval '1 day'), 'send',
          'with Send pressed, that person''s send passes the by-hand rule');
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
select is((select count(*) from outbound_waiting((select a from fx))), 0::bigint, 'an account and runs that send automatically wait for no one');

-- ---------------------------------------------------------------- the release

insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Prospecting, 3 emails', '{}', true, '{manual}' from fx;
update outbound_runs set workflow_id = (select id from workflows) where id = (select run from fx);
delete from outbound_leads where id in (pg_temp.id('hand'), pg_temp.id('unapproved'), pg_temp.id('jordan'), pg_temp.id('funding'), pg_temp.id('blocked'),
                                        pg_temp.id('domainblock'), pg_temp.id('filler'));
update outbound_leads set state = 'contacted' where id = pg_temp.id('maria');
select pg_temp.lead('r1');
select pg_temp.lead('r2');
select pg_temp.lead('r3');
update outreach_checks set approved_at = now() - interval '3 hours' where id = pg_temp.id('r3.check');
update outbound_runs set daily_cap = 2 where id = (select run from fx);
set local role service_role;
select is(outbound_release((select t from fx)), 2, 'the release puts approved leads into the run''s sequence up to the run''s daily cap');
reset role;
select is((select array_agg(k.first_name order by k.first_name) from outbound_leads l join contacts k on k.id = l.contact_id where l.released_at is not null),
          array['r1', 'r3'], 'oldest approval first');
select is((select array_agg(distinct b.person_id::text) from outbound_leads l join sender_mailboxes b on b.id = l.mailbox_id where l.released_at is not null),
          array['11111111-1111-1111-1111-111111111111'], 'each with a mailbox of the person its email was written for');
select is((select count(*) from private.automation_events where source = 'outreach' and kind = 'manual'
           and payload -> 'match' ->> 'workflow_id' = (select workflow_id::text from outbound_runs where id = (select run from fx))), 2::bigint,
          'each released lead''s contact starts the run''s workflow');
set local role service_role;
select is(outbound_release((select t from fx) + interval '1 hour'), 0, 'again the same day: the run''s cap is used');
reset role;
-- fix round 1 (EN457 M5): the two released went (the lead is contacted once its email went); the next day the rest goes
update outbound_leads set state = 'contacted' where id in (pg_temp.id('r1'), pg_temp.id('r3'));
set local role service_role;
select is(outbound_release((select t from fx) + interval '1 day'), 1, 'the next day the rest goes');
reset role;
select pg_temp.lead('r4');
update outbound_runs set daily_cap = null where id = (select run from fx);
update messaging_settings set outreach_stopped = true where client_id = (select a from fx);
set local role service_role;
select is(outbound_release((select t from fx) + interval '2 days'), 0, 'nothing is released while Stop all is on');
reset role;
update messaging_settings set outreach_stopped = false, outreach_email_mode = 'off' where client_id = (select a from fx);
set local role service_role;
select is(outbound_release((select t from fx) + interval '2 days'), 0, 'nor while the account''s email is off');
reset role;
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
update sender_mailboxes set paused_reason = 'Paused.' where person_id = '11111111-1111-1111-1111-111111111111';
set local role service_role;
select is(outbound_release((select t from fx) + interval '2 days'), 0, 'nor without a mailbox of the sender that can send');
reset role;
update sender_mailboxes set paused_reason = null;
set local role service_role;
select is(outbound_release((select t from fx) + interval '2 days'), 1, 'then it goes');
reset role;

-- ---------------------------------------------------------------- H12: the start problems

-- Task R6c-4 adds 'mailbox' (a readable mailbox whose newest seed test passed; outreach_deliverability.test.sql tests it): one passed here
insert into seed_tests (client_id, mailbox_id, sent_at, results)
  select a, pg_temp.box('dana@t1.example'), now(), '{"gmail_1": "inbox", "gmail_2": "inbox", "google_workspace": "inbox", "outlook_1": "inbox", "outlook_2": "inbox", "microsoft_365": "inbox", "godaddy": "inbox", "yahoo": "inbox"}'
  from fx;

select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['sequence'], 'a workflow with no published version is not a valid sequence');
insert into workflow_versions (client_id, workflow_id, version, definition)
  select a, (select id from workflows), 1, '{"nodes": [{"id": "n1", "type": "action", "kind": "ai_draft", "params": {"name": "first", "mode": "outreach", "step": 1}},
                                                 {"id": "n2", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}}]}' from fx;
update workflows set current_version_id = (select id from workflow_versions);
select is(private.outbound_start_problems((select a from fx), (select run from fx)), '{}'::text[], 'with a postal address and a valid sequence: no problem');
update messaging_settings set postal_address = null where client_id = (select a from fx);
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['postal_address'], 'Start refuses without a postal address');
update messaging_settings set postal_address = '100 Main St, Tampa, FL 33602' where client_id = (select a from fx);
update workflows set trigger_kinds = '{form.submitted}';
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['sequence'], 'a workflow not started by hand is not one');
update workflows set trigger_kinds = '{manual}';
update workflow_versions set definition = jsonb_set(definition, '{nodes,0,params,step}', '2');
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['sequence'], 'nor one without a first email');
update workflow_versions set definition = jsonb_set(definition, '{nodes,0,params,step}', '1');
select pg_temp.lead('bad', null, 'Trifecta Credit Solutions');
select is(private.outbound_start_problems((select a from fx), (select run from fx)), array['company_name'], 'nor an approved email with a restricted sending name');
delete from outbound_leads where id = pg_temp.id('bad');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
update outbound_runs set status = 'review' where id = (select run from fx);
update messaging_settings set postal_address = null where client_id = (select a from fx);
set local role authenticated;
select throws_ok($$select outbound_run_move((select a from fx), (select run from fx), 'running')$$, 'OB004', null, 'outbound_run_move''s Start refuses it (OB004)');
reset role;
update messaging_settings set postal_address = '100 Main St, Tampa, FL 33602' where client_id = (select a from fx);

-- ---------------------------------------------------------------- C220: expiry keeps an emailed lead

select pg_temp.lead('old');
select pg_temp.lead('emailed');
update outbound_leads set expires_at = now() - interval '1 day' where id in (pg_temp.id('old'), pg_temp.id('emailed'));
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256)
  select a, pg_temp.id('emailed.contact'), 'email', 'out', 'outreach', 'sent', 'S', 'B', pg_temp.box('dana@t1.example'), repeat('b', 64) from fx; -- C234: one that went (a failed one never left)
set local role service_role;
select ok(outbound_expire() >= 1, 'expiry runs');
reset role;
select is((select array_agg(k.first_name order by k.first_name) from contacts k join outbound_leads l on l.contact_id = k.id where k.first_name in ('old', 'emailed')),
          array['emailed'], 'C220: a lead whose contact was sent an outreach email is never expired (one never emailed is)');

-- ---------------------------------------------------------------- the link address and Health

set local role service_role;
select lives_ok($$select sender_domain_links_checked((select a from fx), (select id from sender_domains where domain = 't2.example'), true)$$, 'a domain''s link address answered');
select throws_ok($$select sender_domain_links_checked((select x from fx), (select id from sender_domains where domain = 't2.example'), true)$$, '42501', null,
                 'only for the domain''s own client');
reset role;
select ok((select links_aligned_at is not null from sender_domains where domain = 't2.example'), 'it is noted');
select private.health_check();
select is((select array_agg(words order by words) from health_problems where key like 'links_not_aligned:%' and resolved_at is null),
          array['Links not aligned yet: unsubscribe links in prospecting email from t1.example use the app''s own address.',
                'Links not aligned yet: unsubscribe links in prospecting email from t3.example use the app''s own address.'],
          'Health says "Links not aligned yet" for each domain with a connected mailbox whose link address does not answer yet');
update sender_domains set links_aligned_at = now();
select private.health_check();
select is((select count(*) from health_problems where key like 'links_not_aligned:%' and resolved_at is null), 0::bigint, 'and clears once they answer');

-- ---------------------------------------------------------------- fix round 1 (Ruling EN457)

update sender_domains set links_aligned_at = null;
update outbound_runs set status = 'running' where id = (select run from fx);
update messaging_settings set outreach_email_mode = 'automatic', holds = '{}' where client_id = (select a from fx);
select pg_temp.lead('m1');
create function pg_temp.via(p_box text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('mailbox_id', pg_temp.box(p_box)) || p_extra $$;
select is(pg_temp.said('m1', pg_temp.via('dana3@t1.example')), 'send', 'fix round 1: a lead''s email from a mailbox that sent nothing today passes');
-- M1: the footer's day is the day we read the site; the link's host is the app's own or the aligned u.<domain>
select is(pg_temp.said('m1', pg_temp.via('dana3@t1.example', jsonb_build_object('footer', replace(pg_temp.footer(pg_temp.token('m1')), pg_temp.read_on(), pg_temp.read_on(2))))),
          'block:OUTREACH_FOOTER', 'M1: a footer whose day is not the day we read the site is refused');
select is(pg_temp.said('m1', pg_temp.via('dana3@t1.example', jsonb_build_object('footer', pg_temp.footer(pg_temp.token('m1'), 'https://evil.example/u/' || pg_temp.token('m1'))))),
          'block:OUTREACH_FOOTER', 'M1: a link on a host that is not the app''s is refused');
-- M6 A: a counsel hold on the run's own workflow
update messaging_settings set holds = jsonb_build_object('workflows', jsonb_build_array((select workflow_id from outbound_runs where id = (select run from fx))))
where client_id = (select a from fx);
select is(pg_temp.said('m1', pg_temp.via('dana3@t1.example')), 'block:COUNSEL_HOLD', 'M6: a counsel hold on the run''s own workflow blocks its outreach');
update messaging_settings set holds = '{}' where client_id = (select a from fx);
-- M3: OB011 carries the pause's reason
update sender_mailboxes set paused_reason = 'A reply called our email spam.' where address = 'dana3@t1.example';
select is(pg_temp.gate('m1', pg_temp.via('dana3@t1.example')) #>> '{detail,reason}', 'A reply called our email spam.', 'M3: OB011 says why the mailbox is paused');
update sender_mailboxes set paused_reason = null where address = 'dana3@t1.example';
-- M2: the business's own website domain blocked, the address on another domain
insert into companies (client_id, name, domain) select a, 'Gulf Air', 'gulfair.example' from fx;
select pg_temp.lead('m2');
update outbound_leads set company_id = (select id from companies where domain = 'gulfair.example') where id = pg_temp.id('m2');
update contacts set email = 'owner@freemail-m2.example' where id = pg_temp.id('m2.contact');
select private.outreach_block_write('client', (select a from fx), 'domain', 'gulfair.example', 'manual');
select is(pg_temp.said('m2', pg_temp.via('dana3@t1.example')), 'block:OUTREACH_BLOCKED', 'M2: "Do not contact this business" blocks an address on another domain too');
-- M7: the caps' day is the account's, whatever the session's TimeZone. Its day is New York's today + 400, from the transaction's own
-- time, so never a real day whose lock this file's sends at now() (message_begin) already hold (EN714).
set local timezone = 'America/Los_Angeles';
create function pg_temp.caps_lock(p_day text) returns boolean language sql as $$
  select exists (select 1 from pg_locks l, (select hashtextextended('outreach_caps:' || (select a from fx) || ':' || p_day, 0) as k) h
                 where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted
                   and l.objid = (h.k & 4294967295)::oid and l.classid = ((h.k >> 32) & 4294967295)::oid) $$;
-- 1:00 in New York on that day: 22:00 the day before in the Los Angeles session
create function pg_temp.m7_at() returns timestamptz language sql as $$
  select ((now() at time zone 'America/New_York')::date + 400 + time '01:00') at time zone 'America/New_York' $$;
select public.sender_mailbox_take(pg_temp.box('dana@t3.example'), pg_temp.m7_at());
select is(array[pg_temp.caps_lock(to_char((pg_temp.m7_at() at time zone 'America/New_York')::date, 'YYYY-MM-DD')),
                pg_temp.caps_lock(to_char(pg_temp.m7_at()::date, 'YYYY-MM-DD'))], array[true, false],
          'M7: 1:00 in New York takes that day''s caps lock under a Los Angeles session too (never the session''s day)');
reset timezone;
-- M11: the postal address's change is audited, as Stop all and the mode are
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select outreach_postal_set((select a from fx), '100 Main St, Tampa, FL 33602');
reset role;
select is((select count(*) from audit_log where action = 'outreach.postal_set' and client_id = (select a from fx) and after ->> 'postal_address' = '100 Main St, Tampa, FL 33602'),
          1::bigint, 'M11: the postal address''s change is audited');
-- M4: a failed send stays waiting, with its error, and Send may be pressed again
update messaging_settings set outreach_email_mode = 'by_hand' where client_id = (select a from fx);
select pg_temp.lead('m4');
update outbound_leads set released_at = (select t from fx), mailbox_id = pg_temp.box('dana@t1.example') where id = pg_temp.id('m4');
insert into messages (client_id, contact_id, channel, direction, purpose, status, error_code, subject, body, check_id, mailbox_id, content_sha256)
  select a, pg_temp.id('m4.contact'), 'email', 'out', 'outreach', 'failed', 'MAILBOX_PAUSED', 'S', 'B', pg_temp.id('m4.check'), pg_temp.box('dana@t1.example'), repeat('d', 64) from fx;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select is((select to_jsonb(w) ->> 'failed' from outbound_waiting((select a from fx)) w where w.lead_id = pg_temp.id('m4')), 'MAILBOX_PAUSED',
          'M4: an email whose send failed stays in Waiting for Send, with its error');
select lives_ok($$select outbound_send_now((select a from fx), pg_temp.id('m4.check'))$$, 'M4: and Send may be pressed again (it never went)');
reset role;
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
-- the release: its own account only (M6 B), the domain's and the account's room (M6 C), today's and earlier days' unsent (M6 D, M5), the
-- draft's person and first name (M12)
update outbound_runs set status = 'paused', paused_reason = 'manual' where client_id = (select a from fx);
update outbound_leads set state = 'done' where state = 'approved';
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select x, 'Prospecting, 3 emails', '{}', true, '{manual}' from fx;
insert into outbound_runs (client_id, kind, name, status, email_mode, workflow_id)
  select x, 'prospecting', 'x-run', 'running', 'automatic', (select id from workflows where client_id = (select x from fx)) from fx;
insert into companies (client_id, name, domain) select x, 'X Air', 'x-air.example' from fx;
with k as (insert into contacts (client_id, first_name, email) select x, 'Xena', 'xena@x-air.example' from fx returning id, client_id),
     l as (insert into outbound_leads (client_id, run_id, contact_id, state, email)
           select k.client_id, (select id from outbound_runs where name = 'x-run'), k.id, 'approved', 'xena@x-air.example' from k returning id, client_id)
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, approved_at, subject, body)
  select l.client_id, l.id, 'draft', 1, 1, encode(sha256(convert_to('S' || E'\n\n' || 'B', 'UTF8')), 'hex'), '{}', 'Trifecta', '11111111-1111-1111-1111-111111111111',
         'passed', 'supported', now(), 'S', 'B' from l;
insert into outbound_runs (client_id, kind, name, status, email_mode, workflow_id, daily_cap)
  select a, 'prospecting', 'r457', 'running', 'automatic', (select workflow_id from outbound_runs where id = (select run from fx)), 1 from fx;
select pg_temp.lead('d1', (select id from outbound_runs where name = 'r457'));
select pg_temp.lead('d2', (select id from outbound_runs where name = 'r457'));
set local role service_role;
select is(outbound_release('2026-11-02 14:00+00'), 1, 'the release: one lead (the run''s daily cap of 1)');
reset role;
select is((select count(*) from outbound_leads where run_id = (select id from outbound_runs where name = 'x-run') and released_at is not null), 0::bigint,
          'M6: a run outside Trifecta''s own account is never released, though its account has a mailbox');
-- fix round 2 (EN460 I3): a run of the lead's run's workflow started for lead p_k's contact (p_status), at the send step
create function pg_temp.started(p_k text, p_run text, p_status text default 'active') returns void language sql as $$
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id)
  select o.client_id, o.workflow_id, w.current_version_id, pg_temp.id(p_k || '.contact'), 'contact', pg_temp.id(p_k || '.contact'), p_status, 'n2'
  from public.outbound_runs o join public.workflows w on w.id = o.workflow_id where o.name = p_run $$;
select pg_temp.started('d1', 'r457'); -- its run started and has not ended
set local role service_role;
select is(outbound_release('2026-11-03 14:00+00'), 0, 'M5: the next day the lead released and not sent yet still uses the run''s room');
reset role;
update outbound_runs set daily_cap = 10 where name = 'r457';
update outbound_leads set state = 'done' where run_id = (select id from outbound_runs where name = 'r457');
-- M6 C: the domain's 50 and the account's 100 (t2 and t3 paused; t1 sent 50 today from two of its mailboxes)
select pg_temp.lead('c1', (select id from outbound_runs where name = 'r457'));
update sender_mailboxes set paused_reason = 'Paused.' where address in ('dana@t2.example', 'dana2@t2.example', 'dana@t3.example');
select pg_temp.sent(pg_temp.box('dana@t1.example'), 25, '2026-11-04 13:30+00');
select pg_temp.sent(pg_temp.box('dana2@t1.example'), 25, '2026-11-04 13:30+00');
set local role service_role;
select is(outbound_release('2026-11-04 14:00+00'), 0, 'M6: a mailbox with room on a domain that sent its 50 today takes no lead');
reset role;
update sender_mailboxes set paused_reason = null where address in ('dana@t2.example', 'dana2@t2.example');
select pg_temp.sent(pg_temp.box('dana@t2.example'), 25, '2026-11-04 13:30+00');
select pg_temp.sent(pg_temp.box('dana2@t2.example'), 25, '2026-11-04 13:30+00');
update sender_mailboxes set paused_reason = null where address = 'dana@t3.example';
set local role service_role;
select is(outbound_release('2026-11-04 14:00+00'), 0, 'M6: nor one on another domain once the account sent its 100 today');
reset role;
delete from messages where purpose = 'outreach' and created_at >= '2026-11-04';
-- M6 D: a lead released today and not sent yet uses its mailbox's room (one mailbox left, a cap of 1)
update sender_mailboxes set paused_reason = 'Paused.' where person_id = '11111111-1111-1111-1111-111111111111' and address <> 'dana@t3.example';
update sender_mailboxes set cap_today = 1 where address = 'dana@t3.example';
select pg_temp.lead('c2', (select id from outbound_runs where name = 'r457'));
set local role service_role;
select is(outbound_release('2026-11-05 14:00+00'), 1, 'M6: one mailbox with a cap of 1 takes one of two leads');
reset role;
-- M12: a mailbox of the same person under another first name is never chosen
update outbound_leads set state = 'done' where run_id = (select id from outbound_runs where name = 'r457');
update sender_mailboxes set cap_today = 25, paused_reason = null where address = 'dana@t3.example';
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today)
  select client_id, id, '11111111-1111-1111-1111-111111111111', 'Danielle', 'Reyes', 'danielle@t3.example', 'connected', true, 25 from sender_domains where domain = 't3.example';
update sender_mailboxes set cap_today = 1 where address = 'dana@t3.example';
select pg_temp.lead('n1', (select id from outbound_runs where name = 'r457'));
set local role service_role;
select is(outbound_release('2026-11-06 14:00+00'), 1, 'the release takes the lead');
reset role;
select is((select b.first_name from outbound_leads l join sender_mailboxes b on b.id = l.mailbox_id where l.id = pg_temp.id('n1')), 'Dana',
          'M12: with the mailbox of the draft''s first name, not the roomier one under another first name');
-- I2: the link outlives its message and contact, and still blocks
update sender_mailboxes set paused_reason = null, cap_today = 25;
select pg_temp.lead('erased');
set local role service_role;
create temp table erased_begun as
  select message_begin((select a from fx), pg_temp.id('erased.contact'),
                       pg_temp.send('erased', 'aaaaaaaa-0000-4000-8000-000000000457', jsonb_build_object('mailbox_id', pg_temp.box('dana@t2.example')))) as r;
reset role;
select is((select (r ->> 'go')::boolean from erased_begun), true, 'I2: an email goes');
delete from contacts where id = pg_temp.id('erased.contact');
select is((select count(*) from private.outreach_links where token_sha256 = sha256(convert_to(pg_temp.token('aaaaaaaa-0000-4000-8000-000000000457'), 'UTF8'))), 1::bigint,
          'I2: its unsubscribe link stays when the contact (and its message) is deleted');
set local role service_role;
select outreach_unsubscribe(pg_temp.token('aaaaaaaa-0000-4000-8000-000000000457'));
reset role;
select is(private.outreach_blocked((select a from fx), 'erased@harborair.example', null, null), 'unsubscribe', 'I2: and its use still blocks the address');

-- ---------------------------------------------------------------- fix round 2 (Ruling EN460)

-- R3: every arm of the contacted trigger (EN457 M10): an email recorded at once as delivered, one begun and then unknown or demo, and a lead
-- whose run ended that a person's retry then sent
create function pg_temp.msg(p_k text, p_status text) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, subject, body, check_id, mailbox_id, content_sha256)
  select a, pg_temp.id(p_k || '.contact'), 'email', 'out', 'outreach', p_status, 'S', 'B', pg_temp.id(p_k || '.check'), pg_temp.box('dana@t1.example'),
         repeat('e', 64) from fx $$;
create function pg_temp.state(p_k text) returns text language sql as $$
  select concat_ws(':', l.state, l.reason) from public.outbound_leads l where l.id = pg_temp.id(p_k) $$;
select pg_temp.lead('k1');
select pg_temp.lead('k2');
select pg_temp.lead('k3');
select pg_temp.lead('k4');
select pg_temp.msg('k1', 'delivered');
select is(pg_temp.state('k1'), 'contacted', 'R3: an outreach email recorded as delivered when it is written marks its lead contacted');
select pg_temp.msg('k2', 'sending');
update messages set status = 'unknown' where check_id = pg_temp.id('k2.check');
select is(pg_temp.state('k2'), 'contacted', 'R3: one begun and then unknown (it may have gone) marks it contacted');
select pg_temp.msg('k3', 'sending');
update messages set status = 'demo' where check_id = pg_temp.id('k3.check');
select is(pg_temp.state('k3'), 'contacted', 'R3: one begun and then recorded as a demo send marks it contacted');
update outbound_leads set state = 'ended', reason = 'failed' where id = pg_temp.id('k4');
select pg_temp.msg('k4', 'sent');
select is(pg_temp.state('k4'), 'contacted:failed', 'R3: a lead whose run ended, sent once a person retried the run, is contacted');

-- I3: a released lead whose run ended before its email went ends too, with the run's reason, and leaves the release's room; a lead
-- released on an earlier day uses the room only while its run is live (active or paused)
update outbound_runs set status = 'paused', paused_reason = 'manual' where name = 'r457';
update sender_mailboxes set paused_reason = null, cap_today = 25;
insert into outbound_runs (client_id, kind, name, status, email_mode, workflow_id, daily_cap)
  select a, 'prospecting', 'r460', 'running', 'automatic', (select workflow_id from outbound_runs where id = (select run from fx)), 1 from fx;
create function pg_temp.ended(p_k text, p_status text, p_code text) returns void language sql as $$
  update public.enrollments set status = p_status, error_code = p_code where contact_id = pg_temp.id(p_k || '.contact') $$;
select pg_temp.lead('e1', (select id from outbound_runs where name = 'r460'));
select pg_temp.lead('e2', (select id from outbound_runs where name = 'r460'));
select pg_temp.lead('e3', (select id from outbound_runs where name = 'r460'));
select pg_temp.lead('e4', (select id from outbound_runs where name = 'r460'));
select pg_temp.lead('e5', (select id from outbound_runs where name = 'r460'));
select pg_temp.lead('e6', (select id from outbound_runs where name = 'r460'));
set local role service_role;
select is(outbound_release('2026-11-16 14:00+00'), 1, 'I3: the release takes one lead (a daily cap of 1)');
reset role;
select pg_temp.started('e1', 'r460');
set local role service_role;
select is(outbound_release('2026-11-17 14:00+00'), 0, 'I3: the next day, its run live and its email not gone yet, it still uses the run''s room');
reset role;
select pg_temp.ended('e1', 'exited', 'OUTREACH_BLOCKED');
select is(pg_temp.state('e1'), 'ended:outreach_blocked', 'I3: its run stopped (the address is blocked): the lead ends, with the reason');
set local role service_role;
select is(outbound_release('2026-11-17 15:00+00'), 1, 'I3: and the release fills its slot');
reset role;
select pg_temp.started('e2', 'r460');
select pg_temp.msg('e2', 'failed');
select pg_temp.ended('e2', 'exited', 'GMAIL_BAD_RECIPIENT');
select is(pg_temp.state('e2'), 'ended:gmail_bad_recipient', 'I3: its run stopped because Gmail refused the address for good: the lead ends');
set local role service_role;
select is(outbound_release('2026-11-18 14:00+00'), 1, 'I3: and no longer uses the room (it keeps its failed email, so expiry keeps it: C220)');
reset role;
select pg_temp.started('e3', 'r460');
select pg_temp.ended('e3', 'completed', null);
select is(pg_temp.state('e3'), 'ended:completed', 'I3: its run reached its end with no email sent: the lead ends, the run''s status its reason');
set local role service_role;
select is(outbound_release('2026-11-19 14:00+00'), 1, 'I3: and its slot is filled');
-- e4 was released and its run never started (nothing ends it): from the next day it uses no room
select is(outbound_release('2026-11-20 14:00+00'), 1, 'I3: a lead released on an earlier day whose run never started uses none of the run''s room');
reset role;
-- the mailbox's room: e5 (released, its run never started) on the one mailbox with room, a cap of 1
update outbound_runs set daily_cap = null where name = 'r460';
update sender_mailboxes set paused_reason = 'Paused.' where address <> 'dana@t3.example';
update sender_mailboxes set cap_today = 1 where address = 'dana@t3.example';
update outbound_leads set mailbox_id = pg_temp.box('dana@t3.example') where id = pg_temp.id('e5');
set local role service_role;
select is(outbound_release('2026-11-23 14:00+00'), 1, 'I3: nor any of its mailbox''s room');
reset role;
update sender_mailboxes set paused_reason = null, cap_today = 25;
select pg_temp.started('e5', 'r460');
select pg_temp.ended('e5', 'failed', 'OB015');
select is(pg_temp.state('e5'), 'ended:failed', 'I3: a run that failed ends its lead too (a code with digits gives the run''s status as the reason)');
create function pg_temp.live_as(p_k text, p_status text) returns boolean language sql as $$
  update public.enrollments set status = p_status where contact_id = pg_temp.id(p_k || '.contact');
  select private.outbound_lead_live(l.client_id, l.run_id, l.contact_id) from public.outbound_leads l where l.id = pg_temp.id(p_k) $$;
select pg_temp.started('e6', 'r460');
select is(array[pg_temp.live_as('e6', 'active'), pg_temp.live_as('e6', 'paused'), pg_temp.live_as('e6', 'failed'), pg_temp.live_as('e6', 'completed'),
                pg_temp.live_as('e6', 'exited')], array[true, true, false, false, false], 'I3: a lead''s run is live while it is active or paused');
-- Waiting for Send lists no ended lead
update messaging_settings set outreach_email_mode = 'by_hand' where client_id = (select a from fx);
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select is((select array_agg(w.lead_id order by w.lead_id) from outbound_waiting((select a from fx)) w where w.lead_id in (pg_temp.id('e1'), pg_temp.id('e4'))),
          array[pg_temp.id('e4')], 'I3: Waiting for Send lists a released lead, never one that ended');
reset role;
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);

-- R2: runs that write prospecting email never move onto a version with no prospecting email step (OB031)
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Move test', '{}', false, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select a, (select id from workflows where name = 'Move test'), v.n, v.d::jsonb from fx, (values
    (1, '{"nodes": [{"id": "n1", "type": "action", "kind": "ai_draft", "params": {"name": "first", "mode": "outreach", "step": 1}}, {"id": "n2", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}}]}'),
    (2, '{"nodes": [{"id": "n2", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}}]}'),
    (3, '{"nodes": [{"id": "n1", "type": "action", "kind": "ai_draft", "params": {"name": "first", "mode": "outreach", "step": 1}}, {"id": "n2", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}}]}')) v (n, d);
create function pg_temp.move_to(p_version int) returns void language sql as $$
  update public.workflows w set current_version_id = (select v.id from public.workflow_versions v where v.workflow_id = w.id and v.version = p_version)
  where w.name = 'Move test' $$;
select pg_temp.move_to(2);
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id)
  select a, w.id, v.id, pg_temp.id('k1.contact'), 'contact', pg_temp.id('k1.contact'), 'active', 'n2'
  from fx, workflows w join workflow_versions v on v.workflow_id = w.id and v.version = 1 where w.name = 'Move test';
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is(workflow_move_runs((select id from workflows where name = 'Move test'), false), 1, 'R2: the count of runs that could move still answers');
select throws_ok($$select workflow_move_runs((select id from workflows where name = 'Move test'), true)$$, 'OB031', null,
                 'R2: runs that write prospecting email never move onto a version with no prospecting email step');
reset role;
select pg_temp.move_to(3);
set local role authenticated;
select is(workflow_move_runs((select id from workflows where name = 'Move test'), true), 1, 'R2: onto a version with one they move');
reset role;

select * from finish();
rollback;

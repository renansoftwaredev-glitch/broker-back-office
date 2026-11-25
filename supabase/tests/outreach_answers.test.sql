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

-- Task R6d-2 (lead engine spec rev 8 R6d "The yes flow" and "Booking", Screen decisions 7 and 8; EN425; EN428 C1, C28; carries C227, C236;
-- R6d-1 concern 5 and not built 3): the deal a positive reply makes, a person's Send on an answer and its one-time link, the gate's path for
-- answers (the reply's own contact, mailbox and thread; no caps; every block still), a first email or answer quoting a fact no longer
-- current, the wait a reply asked for, a person's own email to a prospect, the editor opening an answer, the booked call on the deal and
-- after, and no sales call to a booked Florida prospect while the setting is off.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's: client A, its own ai-agency account (New York), with Sales (replied, discovery
-- held) and client X, not an own account. M owner (the run's owner), S staff assigned to A, R staff assigned to A and the mailbox priya@'s
-- person. A's run sends automatically from dana@t1.example (M's) and priya@t1.example (R's), cap 25, its calendar M's personal "cal".
-- Maria (a Florida number) is a lead of the run with a first email sent from dana@ in Gmail thread th1, and replied in it. T is Tuesday
-- 2026-10-27, 10:00 in New York, inside the window.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values
    ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'), ('66666666-6666-6666-6666-666666666666', 'staff')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, v.n, 'ai-agency', 1, 'America/New_York' from agencies, (values ('A'), ('X')) v (n);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, u::uuid from clients, (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies), app_origin = 'https://app.example.test';
insert into messaging_settings (client_id, email_provider, postal_address, outreach_email_mode) select id, 'gmail', '100 Main St, Tampa, FL 33602', 'automatic' from clients where name = 'A';
insert into pipelines (client_id, key, name, position) select id, 'sales', 'Sales', 0 from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position)
  select p.client_id, p.id, v.k, v.n, v.kind, v.o from pipelines p, (values ('contacted', 'Contacted', 'open', 1), ('replied', 'Replied / Interested', 'open', 2),
    ('discovery_held', 'Discovery held', 'open', 4), ('proposal_sent', 'Proposal sent', 'open', 6), ('won', 'Won', 'won', 8)) v (k, n, kind, o);
insert into availability_schedules (client_id, owner_user_id, name, timezone) select id, '11111111-1111-1111-1111-111111111111', 'm', 'America/New_York' from clients where name = 'A';
insert into calendars (client_id, name, slug, type, owner_user_id, duration_min, location_kind, location_text)
  select id, 'Discovery call', 'cal', 'personal', '11111111-1111-1111-1111-111111111111', 30, 'video', 'https://meet.example.test/trifecta' from clients where name = 'A';
insert into calendar_members (client_id, calendar_id, user_id, schedule_id) select k.client_id, k.id, s.owner_user_id, s.id from calendars k, availability_schedules s;
insert into companies (client_id, name, domain) select id, 'Harbor Air', 'harborair.example' from clients where name = 'A';
insert into outbound_runs (client_id, kind, name, status, email_mode, created_by, calendar_id)
  select c.id, 'prospecting', 'run', 'running', 'automatic', '11111111-1111-1111-1111-111111111111', k.id from clients c join calendars k on k.client_id = c.id;
insert into sender_domains (client_id, domain, records) select id, 't1.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients where name = 'A';
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today)
  select d.client_id, d.id, v.p::uuid, v.f, v.l, v.a, 'connected', true, 25 from sender_domains d, (values
    ('11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', 'dana@t1.example'), ('66666666-6666-6666-6666-666666666666', 'Priya', 'Nand', 'priya@t1.example')) v (p, f, l, a);
-- the day we read Harbor Air's site (yesterday): a fresh finding, and one measured 40 days ago
insert into business_audits (client_id, company_id, url, mode, status) select client_id, id, 'https://harborair.example/', 'light', 'auto_done' from companies;
insert into business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
  select client_id, id, 'booking', 'pages_read', array['https://harborair.example/'], now() - interval '1 day' from business_audits;
insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
  select a.client_id, a.id, a.company_id, v.c, v.k, 'lack', 3, v.s, array[e.id], v.at::timestamptz
  from business_audits a join business_audit_evidence e on e.audit_id = a.id, (values
    ('booking', 'no_online_booking', 'We did not find a way to book online on the pages we read.', (now() - interval '1 day')::text),
    ('tools', 'no_chat_or_text', 'We did not find a chat or text option on the pages we read.', (now() - interval '40 days')::text)) v (c, k, s, at);

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'X') as x, (select id from outbound_runs) as run,
       (select id from companies) as company, (select id from calendars) as cal,
       (select id from sender_mailboxes where address = 'dana@t1.example') as dana, (select id from sender_mailboxes where address = 'priya@t1.example') as priya,
       (select id from business_audit_findings where key = 'no_online_booking') as fresh, (select id from business_audit_findings where key = 'no_chat_or_text') as old,
       '2026-10-27 14:00:00+00'::timestamptz as t;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- the day we read the site: yesterday, because a fact older than 30 days of the real clock holds every email (a fixed date expires)
create function pg_temp.read_on(p_days int default 1) returns text language sql as $$ select to_char((now() - make_interval(days => p_days)) at time zone 'America/New_York', 'Mon FMDD, YYYY') $$;
create function pg_temp.footer(p_token text) returns text language sql as $$
  select 'Dana Reyes, Trifecta, 100 Main St, Tampa, FL 33602. This is a sales email from Trifecta. Why you got it: we looked at harborair.example '
         || 'on ' || pg_temp.read_on() || '. Not interested? Reply "stop" or use this link and we will not email you again: https://app.example.test/u/' || p_token || '.'
$$;
create function pg_temp.token(p_k text) returns text language sql as $$ select rpad(p_k, 43, 'x') $$;
-- a lead p_k of the run (its contact at harborair.example, number p_phone), its first email sent from p_box in thread th_<p_k> a day before T,
-- and its reply in that mailbox an hour before T, labelled p_label
create function pg_temp.lead(p_k text, p_label text default 'interested', p_box bigint default null, p_phone text default '+18135550100') returns void
language plpgsql as $$
declare
  v_contact bigint;
  v_lead bigint;
  v_send bigint;
  v_reply bigint;
begin
  insert into public.contacts (client_id, first_name, email, phone, timezone, company_id)
  select a, p_k, p_k || '@harborair.example', p_phone, 'America/New_York', company from fx returning id into v_contact;
  insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, address_source, mailbox_id)
  select a, run, company, v_contact, 'contacted', p_k || '@harborair.example', 'site', coalesce(p_box, dana) from fx returning id into v_lead;
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
  select a, v_contact, 'email', 'out', 'outreach', 'sent', 'gmail', 'g_' || p_k, 'About the Harbor Air website', 'B', coalesce(p_box, dana),
         encode(sha256(convert_to('first ' || p_k, 'UTF8')), 'hex'), t - interval '1 day' from fx returning id into v_send;
  insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256, thread_id)
  select sha256(convert_to('tok_' || p_k, 'UTF8')), a, v_send, private.email_hash(private.email_canonical(p_k || '@harborair.example')), 'th_' || p_k from fx;
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, v_contact, 'email', 'in', 'received', 'gmail', 'r_' || p_k, 'Re: About the Harbor Air website', 'Sure, what did you find?', coalesce(p_box, dana),
         p_label, case when p_label is not null then 'model' end, t - interval '1 hour' from fx returning id into v_reply;
  -- Task R6f-1 (carries C247, C248): what the poll keeps of a reply: its Gmail thread and its sender's address hash
  insert into private.outreach_reply_origin (client_id, message_id, thread_id, email_sha256)
  select a, v_reply, 'th_' || p_k, private.email_hash(private.email_canonical(p_k || '@harborair.example')) from fx;
  insert into ids values (p_k, v_lead), (p_k || '.contact', v_contact), (p_k || '.send', v_send), (p_k || '.reply', v_reply);
end;
$$;
-- an answer check to p_k's reply (revision p_rev), bound to finding p_finding, passed unless p_passed is false
create function pg_temp.answer(p_k text, p_finding bigint default null, p_passed boolean default true, p_rev int default 1) returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into public.outreach_checks (client_id, lead_id, kind, reply_message_id, revision, content_sha256, structure, company_name, sender_id, rules_result,
                                      fact_result, subject, body)
  select a, pg_temp.id(p_k), 'answer', pg_temp.id(p_k || '.reply'), p_rev, encode(sha256(convert_to('Re: About the Harbor Air website' || E'\n\n' || 'Hi ' || p_k || ',', 'UTF8')), 'hex'),
         jsonb_build_object('subject', jsonb_build_object('text', 'About the Harbor Air website', 'facts', '[]'::jsonb),
                            'sentences', jsonb_build_array(jsonb_build_object('text', 'Thanks for getting back to me.', 'facts',
                              case when p_finding is null then '[]'::jsonb else jsonb_build_array('finding:' || p_finding) end))),
         'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', case when p_passed then 'supported' else 'unsupported' end,
         'Re: About the Harbor Air website', 'Hi ' || p_k || ','
  from fx returning id into v;
  insert into ids values (p_k || '.answer' || p_rev, v) on conflict (k) do update set id = excluded.id;
  return v;
end;
$$;
-- the gate for p_k's answer (check p_check) from p_box, its own thread unless p_extra says otherwise, pressed by M, at T
create function pg_temp.gate(p_k text, p_check bigint, p_extra jsonb default '{}', p_at timestamptz default null, p_box bigint default null) returns text language sql as $$
  select concat_ws(':', g ->> 'decision', g ->> 'reason') from (select private.send_gate((select a from fx), pg_temp.id(p_k || '.contact'), 'email', 'outreach', null, null, null, false,
    coalesce(p_at, (select t from fx)),
    jsonb_build_object('check_id', p_check, 'mailbox_id', coalesce(p_box, (select dana from fx)), 'subject', 'Re: About the Harbor Air website',
                       'footer', pg_temp.footer(pg_temp.token(p_k)), 'token', pg_temp.token(p_k), 'user_id', '11111111-1111-1111-1111-111111111111', 'extra', false,
                       'thread_id', 'th_' || p_k) || p_extra) g) x
$$;
select pg_temp.lead('maria');

-- ---------------------------------------------------------------- catalog

select has_column('public', 'messages', 'waits_until', 'a reply keeps the day it asked us to wait until');
select ok(has_function_privilege('service_role', 'public.outreach_yes_start(bigint, bigint)', 'execute')
          and not has_function_privilege('authenticated', 'public.outreach_yes_start(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.outreach_yes_start(bigint, bigint)', 'execute'), 'the deal step is the service role''s');
select ok(has_function_privilege('authenticated', 'public.outreach_answer_send(bigint, bigint, bytea)', 'execute')
          and not has_function_privilege('anon', 'public.outreach_answer_send(bigint, bigint, bytea)', 'execute'), 'a person sends an answer');
select ok(has_function_privilege('service_role', 'public.outreach_reply_wait(bigint, bigint, date)', 'execute')
          and not has_function_privilege('authenticated', 'public.outreach_reply_wait(bigint, bigint, date)', 'execute'), 'the wait is the service role''s');
select ok(not has_function_privilege('authenticated', 'private.outreach_answered_only(bigint, bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.outreach_lead_of(bigint, bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.outreach_answer_went(bigint, bigint)', 'execute')
          and not has_function_privilege('service_role', 'private.outreach_answer_thread(bigint, bigint)', 'execute'), 'the helpers are no role''s');
-- fix round (EN479 M4): whether Send adds a link, from the database, for people
select ok(has_function_privilege('authenticated', 'public.outreach_answer_link(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.outreach_answer_link(bigint, bigint)', 'execute'), 'a person asks whether Send adds a link');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.proname in ('outreach_yes_start', 'outreach_answer_send', 'outreach_reply_wait', 'outreach_draft_revise',
             'message_begin', 'send_gate', 'outreach_lead_of', 'outreach_answered_only', 'outreach_answer_went', 'outreach_answer_thread', 'outreach_appointment_deal',
             'outreach_appointment_after', 'outbound_held_end', 'outreach_hold_ends', 'outreach_answer_link') -- fix round (EN479 M14)
             and not (coalesce(p.proconfig, '{}') @> array['search_path=""'])), 0, 'every function here pins an empty search path');

-- ---------------------------------------------------------------- the deal (spec R6d 1)

select is((public.outreach_yes_start((select a from fx), pg_temp.id('maria.reply')) ->> 'made')::boolean, true, 'an interested reply makes the deal');
select is((select s.key || ':' || o.owner_user_id || ':' || o.contact_id || ':' || o.name from opportunities o join pipeline_stages s on s.id = o.stage_id
           where o.id = (select opportunity_id from outbound_leads where id = pg_temp.id('maria'))),
          'replied:11111111-1111-1111-1111-111111111111:' || pg_temp.id('maria.contact') || ':Harbor Air', 'in Sales at Replied / Interested, the run owner''s, on the lead');
select is((public.outreach_yes_start((select a from fx), pg_temp.id('maria.reply')) ->> 'made')::boolean, false, 'a second read makes none');
select is((select count(*)::int from opportunities), 1, 'one deal for the lead');
select pg_temp.lead('nadia', 'not_interested');
select is(public.outreach_yes_start((select a from fx), pg_temp.id('nadia.reply')), null, 'a reply that is not positive makes none');
select throws_ok($$select public.outreach_yes_start((select x from fx), pg_temp.id('maria.reply'))$$, 'OB001', null, 'only in Trifecta''s own account');

-- ---------------------------------------------------------------- the gate's path for answers (carry C227)

select pg_temp.answer('maria', (select fresh from fx));
update outreach_checks set approved_by = '11111111-1111-1111-1111-111111111111', approved_at = now(), sent_by = '11111111-1111-1111-1111-111111111111'
where id = pg_temp.id('maria.answer1');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'send', 'an answer to the reply, from its mailbox, in its thread, goes');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), '{"thread_id": "th_other"}'), 'block:OUTREACH_ANSWER', 'never in another thread');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), '{"thread_id": null}'), 'block:OUTREACH_ANSWER', 'nor with no thread');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), '{}', null, (select priya from fx)), 'block:OUTREACH_ANSWER', 'never from another mailbox');
update outreach_checks set reply_message_id = pg_temp.id('maria.send') where id = pg_temp.id('maria.answer1');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'block:OUTREACH_ANSWER', 'only to a reply (not our own email)');
update outreach_checks set reply_message_id = pg_temp.id('nadia.reply') where id = pg_temp.id('maria.answer1');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'block:OUTREACH_ANSWER', 'only to this contact''s reply');
update private.outreach_links set thread_id = 'th_maria' where message_id = pg_temp.id('nadia.send');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'block:OUTREACH_ANSWER', 'never another contact''s reply, even one in its thread');
update private.outreach_links set thread_id = 'th_nadia' where message_id = pg_temp.id('nadia.send');
update outreach_checks set reply_message_id = pg_temp.id('maria.reply') where id = pg_temp.id('maria.answer1');
-- the booking link: one of the run's calendar, for this contact, unused and unexpired
insert into private.booking_once (token_hash, client_id, calendar_id, contact_id, expires_at)
select sha256(convert_to(pg_temp.token('good'), 'UTF8')), a, cal, pg_temp.id('maria.contact'), t + interval '7 days' from fx
union all select sha256(convert_to(pg_temp.token('used'), 'UTF8')), a, cal, pg_temp.id('maria.contact'), t + interval '7 days' from fx
union all select sha256(convert_to(pg_temp.token('late'), 'UTF8')), a, cal, pg_temp.id('maria.contact'), t - interval '1 minute' from fx
union all select sha256(convert_to(pg_temp.token('nadia'), 'UTF8')), a, cal, pg_temp.id('nadia.contact'), t + interval '7 days' from fx;
update private.booking_once set used_at = now() where token_hash = sha256(convert_to(pg_temp.token('used'), 'UTF8'));
create function pg_temp.link(p_k text) returns jsonb language sql as $$ select jsonb_build_object('booking_link', 'https://app.example.test/b/t/' || pg_temp.token(p_k)) $$;
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), pg_temp.link('good')), 'send', 'with its one-time link');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), jsonb_build_object('booking_link', 'https://elsewhere.example.test/b/t/' || pg_temp.token('good'))),
          'block:OUTREACH_ANSWER', 'never a link on another address');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), jsonb_build_object('booking_link', 'https://app.example.test/x/b/t/' || pg_temp.token('good'))),
          'block:OUTREACH_ANSWER', 'nor on another path of ours');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), pg_temp.link('used')), 'block:OUTREACH_ANSWER', 'never a used link');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), pg_temp.link('late')), 'block:OUTREACH_ANSWER', 'nor an expired one');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), pg_temp.link('nadia')), 'block:OUTREACH_ANSWER', 'nor one made for someone else');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), '{"booking_link": "https://app.example.test/b/t/unknown"}'), 'block:OUTREACH_ANSWER', 'nor one nobody made');
-- never held by the caps (Screen decision 7), while a cold email is
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, created_at)
select a, pg_temp.id('nadia.contact'), 'email', 'out', 'outreach', 'sent', 'S', 'B', dana, encode(sha256(convert_to(g::text, 'UTF8')), 'hex'), t - interval '30 minutes'
from fx, generate_series(1, 25) g;
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'send', 'an answer goes past a full day''s cap');
select pg_temp.lead('olga');
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, approved_by, approved_at, subject, body)
select a, pg_temp.id('olga'), 'draft', 2, 1, encode(sha256(convert_to('Re: About the Harbor Air website' || E'\n\n' || 'x', 'UTF8')), 'hex'), '{"subject": {"text": "S", "facts": []}, "sentences": []}', 'Trifecta',
       '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'Re: About the Harbor Air website', 'x' from fx;
insert into ids select 'olga.step2', id from outreach_checks where lead_id = pg_temp.id('olga');
update messages set reply_label = null, label_by = null where id = pg_temp.id('olga.reply');
select is(pg_temp.gate('olga', pg_temp.id('olga.step2')), 'hold:OUTREACH_CAP', 'a follow-up waits for room');
-- a person sends it whatever the mode; the mode's "by hand" Send is theirs
update messaging_settings set outreach_email_mode = 'off' where client_id = (select a from fx);
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'send', 'an answer goes with prospecting email off (Phone first answers who wrote)');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), '{"user_id": "44444444-4444-4444-4444-444444444444"}'), 'hold:WAITING_FOR_SEND', 'only as the person who pressed Send');
update outreach_checks set sent_by = null where id = pg_temp.id('maria.answer1');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'hold:WAITING_FOR_SEND', 'never with nobody''s Send');
update outreach_checks set sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('maria.answer1');
update messaging_settings set outreach_email_mode = 'automatic' where client_id = (select a from fx);
-- every block, Do not disturb and the window still apply
insert into contact_dnd (client_id, contact_id, channel, source) select a, pg_temp.id('maria.contact'), 'email', 'manual' from fx;
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'block:DND', 'Do not disturb blocks an answer');
delete from contact_dnd;
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1'), '{}', '2026-10-27 23:30:00+00'), 'hold:OUTREACH_WINDOW', 'the window holds an answer');
update messaging_settings set outreach_stopped = true where client_id = (select a from fx);
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'hold:OUTREACH_STOPPED', 'Stop all holds an answer');
update messaging_settings set outreach_stopped = false where client_id = (select a from fx);
select private.outreach_block_write('client', (select a from fx), 'email', 'maria@harborair.example', 'stop_reply');
select is(pg_temp.gate('maria', pg_temp.id('maria.answer1')), 'block:OUTREACH_BLOCKED', 'a stop blocks an answer');

-- ---------------------------------------------------------------- facts no longer current (carry C236)

select pg_temp.lead('paula');
select pg_temp.answer('paula', (select old from fx));
update outreach_checks set approved_by = '11111111-1111-1111-1111-111111111111', approved_at = now(), sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('paula.answer1');
select is(pg_temp.gate('paula', pg_temp.id('paula.answer1')), 'hold:OB033', 'an answer quoting a finding over 30 days old waits');
select pg_temp.lead('quinn');
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, approved_by, approved_at, subject, body)
select a, pg_temp.id('quinn'), 'draft', 1, 1, encode(sha256(convert_to('About the Harbor Air website' || E'\n\n' || 'x', 'UTF8')), 'hex'),
       jsonb_build_object('subject', jsonb_build_object('text', 'S', 'facts', '[]'::jsonb), 'sentences', jsonb_build_array(jsonb_build_object('text', 'x', 'facts', jsonb_build_array('finding:' || old)))),
       'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'About the Harbor Air website', 'x' from fx;
insert into ids select 'quinn.first', id from outreach_checks where lead_id = pg_temp.id('quinn');
delete from messages where id in (pg_temp.id('quinn.send'), pg_temp.id('quinn.reply'));
select is(pg_temp.gate('quinn', pg_temp.id('quinn.first'), '{"subject": "About the Harbor Air website"}'), 'hold:OB033', 'a first email quoting it waits at send time');
update outreach_checks set structure = jsonb_set(structure, '{sentences,0,facts}', jsonb_build_array('finding:' || (select fresh from fx))) where id = pg_temp.id('quinn.first');
select isnt(pg_temp.gate('quinn', pg_temp.id('quinn.first'), '{"subject": "About the Harbor Air website"}'), 'hold:OB033', 'not with a current finding');

-- ---------------------------------------------------------------- a person sends an answer

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, 999999999, null)', (select a from fx)), '42501', null, 'no answer, nothing sent');
reset role;
select pg_temp.lead('sara');
select pg_temp.answer('sara', (select fresh from fx));
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('sara.answer1')), 'CR007', null, 'staff who are no reviewer and not the mailbox''s person send no answer');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, %L::bytea)', (select a from fx), pg_temp.id('sara.answer1'), '\x00'), '22023', null, 'a token hash is 32 bytes');
select is((outreach_answer_send((select a from fx), pg_temp.id('sara.answer1'), sha256(convert_to('sara-link', 'UTF8'))) ->> 'link')::boolean, true, 'the owner sends it, with a link');
reset role;
select is((select approved_by || ':' || sent_by from outreach_checks where id = pg_temp.id('sara.answer1')),
          '11111111-1111-1111-1111-111111111111:11111111-1111-1111-1111-111111111111', 'recorded as approved and sent by them');
select is((select calendar_id || ':' || contact_id || ':' || (expires_at - now() > interval '6 days 23 hours') from private.booking_once where token_hash = sha256(convert_to('sara-link', 'UTF8'))),
          (select cal from fx) || ':' || pg_temp.id('sara.contact') || ':true', 'the link books the run''s calendar once, for them, for 7 days');
-- fix round (EN479 M9): the audit says Send was pressed (the gate decides whether it went)
select is((select count(*)::int from audit_log where action = 'outreach.answer_send_pressed' and object_id = pg_temp.id('sara.answer1')::text), 1, 'audited as Send pressed');
-- fix round (EN479 M4): whether Send adds a link is the database's answer: while the run's calendar books, and not when its page is off
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is(outreach_answer_link((select a from fx), pg_temp.id('sara.answer1')), true, 'Send adds a link while the run''s calendar books');
reset role;
update calendars set active = false where id = (select cal from fx);
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is(outreach_answer_link((select a from fx), pg_temp.id('sara.answer1')), false, 'and none while its page is off');
reset role;
-- fix round 2 (EN482, Q8): Send makes no link while the page is off, whatever hash it is given
select pg_temp.lead('gina');
select pg_temp.answer('gina', (select fresh from fx));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((outreach_answer_send((select a from fx), pg_temp.id('gina.answer1'), sha256(convert_to('gina-link', 'UTF8'))) ->> 'link')::boolean, false, 'Send makes no link while the page is off');
reset role;
select is((select count(*)::int from private.booking_once where token_hash = sha256(convert_to('gina-link', 'UTF8'))), 0, 'and keeps no link');
update calendars set active = true where id = (select cal from fx);
select pg_temp.answer('sara', (select fresh from fx), false, 2);
update outreach_checks set superseded_by = pg_temp.id('sara.answer2') where id = pg_temp.id('sara.answer1');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('sara.answer1')), '55000', null, 'only the newest version');
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('sara.answer2')), 'OB024', null, 'a failed check blocks the send');
reset role;
update outreach_checks set fact_result = 'supported' where id = pg_temp.id('sara.answer2');
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, check_id)
select a, pg_temp.id('sara.contact'), 'email', 'out', 'outreach', 'sent', 'Re: S', 'B', dana, encode(sha256(convert_to('sara answer', 'UTF8')), 'hex'), pg_temp.id('sara.answer1') from fx;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('sara.answer2')), '55000', null, 'one answer to a reply');
select throws_ok(format('select outreach_draft_revise(%s, %s, %L::jsonb)', (select a from fx), pg_temp.id('sara.answer2'), '{}'), '55000', null, 'and it is no longer edited');
reset role;
select pg_temp.lead('tara', 'question', (select priya from fx));
select pg_temp.answer('tara', (select fresh from fx));
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select is((outreach_answer_send((select a from fx), pg_temp.id('tara.answer1'), null) ->> 'mailbox_id')::bigint, (select priya from fx), 'the mailbox''s own person sends its answer');
select is((outreach_draft_revise((select a from fx), pg_temp.id('tara.answer1'), '{}') ->> 'kind'), 'answer', 'the editor opens an answer that has not gone');
select is(outreach_answer_send((select a from fx), pg_temp.id('tara.answer1'), null) ->> 'thread_id', 'th_tara', 'Send answers the thread the answer goes in');
reset role;
select pg_temp.answer('paula', (select old from fx), true, 2);
update outreach_checks set superseded_by = pg_temp.id('paula.answer2') where id = pg_temp.id('paula.answer1');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('paula.answer2')), 'OB033', null, 'nor one quoting an old finding');
reset role;

-- ---------------------------------------------------------------- the wait a reply asked for (R6d-1 not built 3)

select pg_temp.lead('uma', 'not_now');
-- C591: the day uma asks to wait until counts from today (it was 2027-02-01, which would pass), and a follow-up held for it waits until
-- the start of the next day in their zone (computed, not written out: the zone's offset depends on the day)
create function pg_temp.uma_day() returns date language sql stable as $$ select (now() at time zone 'America/New_York')::date + 60 $$;
create function pg_temp.uma_after() returns timestamptz language sql stable as $$ select (pg_temp.uma_day() + 1)::timestamp at time zone 'America/New_York' $$;
select public.outreach_reply_wait((select a from fx), pg_temp.id('uma.reply'), pg_temp.uma_day());
select is((select waits_until from messages where id = pg_temp.id('uma.reply')), pg_temp.uma_day(), 'a not-now reply keeps its day');
select is((select assignee_user_id || ':' || (due_at at time zone 'America/New_York')::text from tasks where engine_key = 'outreach_wait:' || pg_temp.id('uma.reply')),
          '11111111-1111-1111-1111-111111111111:' || pg_temp.uma_day() || ' 09:00:00', 'and the run owner writes again that day');
select throws_ok(format('select public.outreach_reply_wait(%s, %s, %L)', (select a from fx), pg_temp.id('uma.reply'), '2026-10-01'), '22023', null, 'never a day before the reply');
insert into outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, approved_by, approved_at, subject, body)
select a, pg_temp.id('uma'), 'draft', 2, 1, encode(sha256(convert_to('Re: About the Harbor Air website' || E'\n\n' || 'x', 'UTF8')), 'hex'), '{"subject": {"text": "S", "facts": []}, "sentences": []}', 'Trifecta',
       '11111111-1111-1111-1111-111111111111', 'passed', 'supported', '11111111-1111-1111-1111-111111111111', now(), 'Re: About the Harbor Air website', 'x' from fx;
insert into ids select 'uma.step2', id from outreach_checks where lead_id = pg_temp.id('uma');
select is((private.send_gate((select a from fx), pg_temp.id('uma.contact'), 'email', 'outreach', null, null, null, false, (select t from fx),
          jsonb_build_object('check_id', pg_temp.id('uma.step2'), 'mailbox_id', (select dana from fx))) ->> 'until')::timestamptz,
          pg_temp.uma_after(), 'a follow-up waits until the day after, in their zone');
-- fix round (EN479 I2): a changed or cleared wait wakes the contact's prospecting follow-up held for it (OB054); nothing else, and the same
-- day again wakes nothing
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Prospecting', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition) select a, (select id from workflows where name = 'Prospecting'), 1, '{"nodes": []}' from fx;
update workflows set current_version_id = (select v.id from workflow_versions v where v.workflow_id = workflows.id) where name = 'Prospecting';
update outbound_runs set workflow_id = (select id from workflows where name = 'Prospecting');
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, error_code, next_run_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.id(v.k || '.contact'), 'contact', pg_temp.id(v.k || '.contact'), 'active', 'n_send2', v.code, pg_temp.uma_after()
  from workflows w, (values ('uma', 'OB054'), ('olga', 'OB054'), ('paula', 'OUTREACH_WINDOW')) v (k, code) where w.name = 'Prospecting';
-- and uma held by the window in a second prospecting run's workflow: never woken (only a wait's hold is)
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Prospecting 2', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition) select a, (select id from workflows where name = 'Prospecting 2'), 1, '{"nodes": []}' from fx;
update workflows set current_version_id = (select v.id from workflow_versions v where v.workflow_id = workflows.id) where name = 'Prospecting 2';
insert into outbound_runs (client_id, kind, name, status, email_mode, created_by, workflow_id)
  select a, 'prospecting', 'run 2', 'running', 'automatic', '11111111-1111-1111-1111-111111111111', (select id from workflows where name = 'Prospecting 2') from fx;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, error_code, next_run_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.id('uma.contact'), 'contact', pg_temp.id('uma.contact'), 'active', 'n_send2', 'OUTREACH_WINDOW', pg_temp.uma_after()
  from workflows w where w.name = 'Prospecting 2';
-- and uma in a workflow no prospecting run uses, held with the same code: never woken
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Other', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition) select a, (select id from workflows where name = 'Other'), 1, '{"nodes": []}' from fx;
update workflows set current_version_id = (select v.id from workflow_versions v where v.workflow_id = workflows.id) where name = 'Other';
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, error_code, next_run_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.id('uma.contact'), 'contact', pg_temp.id('uma.contact'), 'active', 'n_send2', 'OB054', pg_temp.uma_after()
  from workflows w where w.name = 'Other';
create function pg_temp.woken(p_k text) returns boolean language sql as $$
  select e.next_run_at <= now() from enrollments e join workflows w on w.id = e.workflow_id where e.contact_id = pg_temp.id(p_k || '.contact') and w.name = 'Prospecting'
$$;
create function pg_temp.window_woken() returns boolean language sql as $$
  select e.next_run_at <= now() from enrollments e join workflows w on w.id = e.workflow_id where e.contact_id = pg_temp.id('uma.contact') and w.name = 'Prospecting 2'
$$;
create function pg_temp.other_woken() returns boolean language sql as $$
  select e.next_run_at <= now() from enrollments e join workflows w on w.id = e.workflow_id where e.contact_id = pg_temp.id('uma.contact') and w.name = 'Other'
$$;
-- fix round (EN479 M3): a task the owner finished stays done when the same day is kept again; a new day opens it again
update tasks set done_at = now() where engine_key = 'outreach_wait:' || pg_temp.id('uma.reply');
select public.outreach_reply_wait((select a from fx), pg_temp.id('uma.reply'), pg_temp.uma_day());
select is(pg_temp.woken('uma'), false, 'the same day again wakes nothing');
select is((select done_at is not null from tasks where engine_key = 'outreach_wait:' || pg_temp.id('uma.reply')), true, 'and a finished task stays done');
-- fix round (EN479 I3): an answer to a not-now reply goes only once its day has come; a reply with no answer's label gets none
select pg_temp.answer('uma', (select fresh from fx));
select pg_temp.answer('nadia', (select fresh from fx));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('uma.answer1')), 'OB055', null, 'never before the day a not-now reply gave');
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('nadia.answer1')), 'OB055', null, 'never to a reply that asks for no answer');
reset role;
-- fix round 2 (EN482 R2): a not-now reply with no day kept (its wait not written), or a reply with no label, gets no answer either
select pg_temp.lead('xena', 'not_now');
select pg_temp.answer('xena', (select fresh from fx));
select pg_temp.lead('yuri', null);
select pg_temp.answer('yuri', (select fresh from fx));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('xena.answer1')), 'OB055', null, 'never to a not-now reply with no day kept');
select throws_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('yuri.answer1')), 'OB055', null, 'never to a reply with no label');
reset role;
select public.outreach_reply_wait((select a from fx), pg_temp.id('uma.reply'), (now() at time zone 'America/New_York')::date);
select is(pg_temp.woken('uma'), true, 'a changed day wakes their follow-up held for the wait');
select is(pg_temp.woken('olga') or pg_temp.woken('paula'), false, 'and no one else''s, nor a hold of another kind');
select is(pg_temp.other_woken(), false, 'nor theirs in a workflow no prospecting run uses');
select is(pg_temp.window_woken(), false, 'nor theirs held by something other than the wait');
select is((select done_at is null and (due_at at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date from tasks
           where engine_key = 'outreach_wait:' || pg_temp.id('uma.reply')), true, 'and opens its task again on the new day');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok(format('select outreach_answer_send(%s, %s, null)', (select a from fx), pg_temp.id('uma.answer1')), 'from that day, the answer to a not-now reply goes');
reset role;
update enrollments set next_run_at = pg_temp.uma_after() where contact_id = pg_temp.id('uma.contact') and workflow_id = (select id from workflows where name = 'Prospecting');
update messages set reply_label = 'interested' where id = pg_temp.id('uma.reply');
select public.outreach_reply_wait((select a from fx), pg_temp.id('uma.reply'), null);
select is((select waits_until is null and (select done_at is not null from tasks where engine_key = 'outreach_wait:' || pg_temp.id('uma.reply'))
           from messages where id = pg_temp.id('uma.reply')), true, 'another label clears the wait and its task');
select is(pg_temp.woken('uma'), true, 'and a cleared wait wakes the follow-up too');

-- fix round 2 (EN482, Q8): the wait a reply asked for holds follow-ups only: an answer to an earlier positive reply of a contact whose newest
-- reply asks to wait still goes
select pg_temp.lead('dora');
select pg_temp.answer('dora', (select fresh from fx));
update outreach_checks set approved_by = '11111111-1111-1111-1111-111111111111', approved_at = now(), sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('dora.answer1');
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at, waits_until)
select a, pg_temp.id('dora.contact'), 'email', 'in', 'received', 'gmail', 'r_dora_away', 'Automatic reply', 'Away until next month.', dana, 'out_of_office', 'model',
       t - interval '30 minutes', (now() + interval '30 days')::date from fx;
select is(pg_temp.gate('dora', pg_temp.id('dora.answer1')), 'send', 'an answer is never held for the wait a later reply asked for');
-- and a follow-up's body never carries a booking paragraph outside its check: only an answer's is read apart
select throws_ok(format('select public.message_begin(%s, %s, %L)', (select a from fx), pg_temp.id('olga.contact'),
  jsonb_build_object('channel', 'email', 'purpose', 'outreach', 'provider', 'gmail', 'subject', 'Re: About the Harbor Air website', 'request_id', gen_random_uuid(),
    'check_id', pg_temp.id('olga.step2'), 'mailbox_id', (select dana from fx), 'unsubscribe_token', pg_temp.token('olga'),
    'body', 'x' || E'\n\n' || 'If it helps to talk it through, pick a time that suits you: https://app.example.test/b/t/' || pg_temp.token('olgalink')
            || '. The link works for one booking within 7 days.' || E'\n\n' || pg_temp.footer(pg_temp.token('olga')))), 'OB010', null,
  'a follow-up with a booking paragraph is not the text it was checked as');

-- ---------------------------------------------------------------- Task R6f-1: the reply's thread and sender (C247, C248)

-- the poll's store of a reply (outreach_reply_record) from p_from in Gmail thread p_thread, received at p_at: its message id
create function pg_temp.record(p_gmail text, p_thread text, p_from text, p_at timestamptz) returns bigint language sql as $$
  select (public.outreach_reply_record((select a from fx), (select dana from fx), jsonb_build_object('provider_id', p_gmail, 'thread_id', p_thread, 'from', p_from,
          'subject', 'Re: About the Harbor Air website', 'body', 'Yes, tell me more.', 'received_at', p_at)) ->> 'message_id')::bigint
$$;
select has_column('public', 'messages', 'answered_id', 'a reply keeps the email it answers');
select ok(not has_function_privilege('service_role', 'private.outreach_wait_of(bigint, bigint)', 'execute'), 'the wait the gate reads is no role''s');
-- C247: ivy's email 1 went in thread th_ivy a day ago, email 2 in th_ivy2 two hours ago; she answers email 1
select pg_temp.lead('ivy');
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
select a, pg_temp.id('ivy.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_ivy2', 'Re: About the Harbor Air website', 'B2', dana,
       encode(sha256(convert_to('second ivy', 'UTF8')), 'hex'), t - interval '2 hours' from fx;
insert into ids select 'ivy.send2', id from messages where provider_id = 'g_ivy2';
insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256, thread_id)
select sha256(convert_to('tok_ivy2', 'UTF8')), a, pg_temp.id('ivy.send2'), private.email_hash(private.email_canonical('ivy@harborair.example')), 'th_ivy2' from fx;
insert into ids select 'ivy.r1', pg_temp.record('r_ivy_1', 'th_ivy', 'ivy@harborair.example', (select t from fx) - interval '30 minutes');
select is((select answered_id from messages where id = pg_temp.id('ivy.r1')), pg_temp.id('ivy.send'), 'C247: a reply in email 1''s thread after email 2 went answers email 1');
select is(private.outreach_answer_thread((select a from fx), pg_temp.id('ivy.r1')), 'th_ivy', 'and its answer goes in email 1''s thread');
select is((select thread_id || ':' || (email_sha256 = private.email_hash('ivy@harborair.example')) from private.outreach_reply_origin where message_id = pg_temp.id('ivy.r1')),
          'th_ivy:true', 'the reply keeps its Gmail thread and its sender''s address hash');
insert into ids select 'ivy.r2', pg_temp.record('r_ivy_2', 'th_elsewhere', 'ivy@harborair.example', (select t from fx) - interval '20 minutes');
select is((select answered_id from messages where id = pg_temp.id('ivy.r2')), pg_temp.id('ivy.send2'), 'a reply in a thread with no email of ours answers the newest email to its address');
select is(private.outreach_answer_thread((select a from fx), pg_temp.id('ivy.r2')), 'th_ivy2', 'and is answered in that email''s thread, as before');
insert into ids select 'ivy.r3', pg_temp.record('r_ivy_3', 'th_maria', 'ivy@harborair.example', (select t from fx) - interval '10 minutes');
select is(private.outreach_answer_thread((select a from fx), pg_temp.id('ivy.r3')), 'th_ivy2', 'never in the thread of another contact''s email');
select is(pg_temp.record('r_ivy_1', 'th_ivy2', 'someone@else.example', (select t from fx) - interval '5 minutes'), pg_temp.id('ivy.r1'), 'a reply read again is the one stored');
select is((select thread_id || ':' || (email_sha256 = private.email_hash('ivy@harborair.example')) from private.outreach_reply_origin where message_id = pg_temp.id('ivy.r1')),
          'th_ivy:true', 'and keeps what it was stored with');
-- the answer to ivy's reply to email 1 (its check as pg_temp.answer makes one, keyed ivy1)
insert into ids select 'ivy1', pg_temp.id('ivy') union all select 'ivy1.reply', pg_temp.id('ivy.r1') union all select 'ivy1.contact', pg_temp.id('ivy.contact');
select pg_temp.answer('ivy1', (select fresh from fx));
update outreach_checks set approved_by = '11111111-1111-1111-1111-111111111111', approved_at = now(), sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('ivy1.answer1');
select is(pg_temp.gate('ivy1', pg_temp.id('ivy1.answer1'), '{"thread_id": "th_ivy"}'), 'send', 'C247: the answer goes in the thread of the email they answered');
select is(pg_temp.gate('ivy1', pg_temp.id('ivy1.answer1'), '{"thread_id": "th_ivy2"}'), 'block:OUTREACH_ANSWER', 'never in the newest email''s thread');
-- C248: only to the address that wrote
update contacts set email = 'ivy.new@harborair.example' where id = pg_temp.id('ivy.contact');
select is(pg_temp.gate('ivy1', pg_temp.id('ivy1.answer1'), '{"thread_id": "th_ivy"}'), 'block:OB059', 'C248: never to an address edited after they wrote');
update contacts set email = 'Ivy@HarborAir.example' where id = pg_temp.id('ivy.contact');
select is(pg_temp.gate('ivy1', pg_temp.id('ivy1.answer1'), '{"thread_id": "th_ivy"}'), 'send', 'the same address in other capitals is the same address');
update contacts set email = 'ivy@harborair.example' where id = pg_temp.id('ivy.contact');
-- fix round (EN491 M4): someone else at the business wrote it (the contact's address is still the one we emailed): told apart
update private.outreach_reply_origin set email_sha256 = private.email_hash('boss@harborair.example') where message_id = pg_temp.id('ivy.r1');
select is(pg_temp.gate('ivy1', pg_temp.id('ivy1.answer1'), '{"thread_id": "th_ivy"}'), 'block:OB062', 'M4: a reply someone else at the business wrote is told apart (OB062)');
delete from private.outreach_reply_origin where message_id = pg_temp.id('ivy.r1');
select is(pg_temp.gate('ivy1', pg_temp.id('ivy1.answer1'), '{"thread_id": "th_ivy"}'), 'block:OB059', 'nor to a reply whose sender was not kept');

-- ---------------------------------------------------------------- Task R6f-1: a later reply voids a wait (C252)

-- zoe's newest reply (an hour before T) asked us to wait 29 days from today: her follow-up is held for it; olga's OB054 hold is another
-- contact's. EN961: the waits and holds count from now(), because "woken" means next_run_at <= now() and a fixed date passes.
select pg_temp.lead('zoe', 'out_of_office');
update messages set waits_until = (now() + interval '29 days')::date where id = pg_temp.id('zoe.reply');
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, error_code, next_run_at)
  select w.client_id, w.id, w.current_version_id, pg_temp.id('zoe.contact'), 'contact', pg_temp.id('zoe.contact'), 'active', 'n_send2', v.code, now() + interval '30 days'
  from workflows w, (values ('Prospecting', 'OB054'), ('Prospecting 2', 'OUTREACH_WINDOW')) v (n, code) where w.name = v.n;
update enrollments set next_run_at = now() + interval '90 days' where contact_id = pg_temp.id('olga.contact');
create function pg_temp.zoe_woken(p_workflow text) returns boolean language sql as $$
  select e.next_run_at <= now() from enrollments e join workflows w on w.id = e.workflow_id where e.contact_id = pg_temp.id('zoe.contact') and w.name = p_workflow
$$;
insert into ids select 'zoe.r0', pg_temp.record('r_zoe_0', 'th_zoe', 'zoe@harborair.example', (select t from fx) - interval '2 hours');
select public.outreach_reply_settle((select a from fx), pg_temp.id('zoe.r0'), 'auto_reply', 'model');
select is(pg_temp.zoe_woken('Prospecting'), false, 'C252: an automatic reply read late, older than the newest, leaves the wait the gate reads, so nothing wakes');
-- fix round (EN491 I1): a newer reply wakes nothing until its label lands
insert into ids select 'zoe.r1', pg_temp.record('r_zoe_1', 'th_zoe', 'zoe@harborair.example', (select t from fx) - interval '5 minutes');
select is(pg_temp.zoe_woken('Prospecting'), false, 'I1: a newer reply kept but not labelled yet wakes nothing');
select public.outreach_reply_settle((select a from fx), pg_temp.id('zoe.r1'), 'auto_reply', 'model');
select is(pg_temp.zoe_woken('Prospecting'), true, 'C252: labelled an automatic reply, the newest voids the wait the gate read, so the follow-up held for it wakes');
select is(pg_temp.zoe_woken('Prospecting 2') or pg_temp.woken('olga'), false, 'and nothing else: a hold of another kind, another contact''s wait');
select is(private.outreach_wait_of((select a from fx), pg_temp.id('zoe.contact')), null, 'the gate now reads no wait');
update enrollments set next_run_at = now() + interval '30 days' where contact_id = pg_temp.id('zoe.contact');
insert into ids select 'zoe.r2', pg_temp.record('r_zoe_2', 'th_zoe', 'zoe@harborair.example', (select t from fx) - interval '1 minute');
select public.outreach_reply_settle((select a from fx), pg_temp.id('zoe.r2'), 'interested', 'model');
select is(pg_temp.zoe_woken('Prospecting'), false, 'I1: a newer reply labelled interested wakes nothing: message.replied ends the sequence');

-- ---------------------------------------------------------------- Task R6f-1: a held answer sent once it may go (C244)

select has_column('public', 'outreach_checks', 'send_at', 'a held answer keeps when it goes by itself');
select ok(has_function_privilege('service_role', 'public.outreach_answers_due(timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'public.outreach_answers_due(timestamptz)', 'execute')
          and has_function_privilege('service_role', 'public.outreach_answer_send_later(bigint, bigint, bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.outreach_answer_send_later(bigint, bigint, bytea)', 'execute')
          and has_function_privilege('authenticated', 'public.outreach_answer_send_cancel(bigint, bigint)', 'execute')
          and not has_function_privilege('anon', 'public.outreach_answer_send_cancel(bigint, bigint)', 'execute')
          and has_function_privilege('service_role', 'public.outreach_answer_later_set(bigint, bigint, timestamptz, text, text, bytea)', 'execute')
          and not has_function_privilege('authenticated', 'public.outreach_answer_later_set(bigint, bigint, timestamptz, text, text, bytea)', 'execute'),
          'the later send and what a Send leaves for it are the service role''s; a person cancels it');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.proname in ('outreach_answers_due', 'outreach_answer_send_later', 'outreach_answer_send_cancel', 'outreach_wait_of', 'outreach_answer_later_set', 'outreach_reply_settle',
             'outreach_reply_record', 'outreach_answer_thread', 'send_gate', 'outreach_gate2_choose')
             and not (coalesce(p.proconfig, '{}') @> array['search_path=""'])), 0, 'every function here pins an empty search path');
-- lena's answer was held at the window (M pressed Send) and its time has come
create function pg_temp.held(p_k text, p_finding bigint, p_by text default '11111111-1111-1111-1111-111111111111') returns bigint language plpgsql as $$
declare v bigint;
begin
  perform pg_temp.lead(p_k);
  v := pg_temp.answer(p_k, p_finding);
  update public.outreach_checks set approved_by = p_by::uuid, approved_at = now(), sent_by = p_by::uuid, send_at = now() - interval '1 minute', send_code = 'OUTREACH_WINDOW',
         send_until = now() + interval '3 days'
  where id = v;
  return v;
end $$;
select pg_temp.held('lena', (select fresh from fx));
select is((select array_agg(check_id) from public.outreach_answers_due(now()) where client_id = (select a from fx)), array[pg_temp.id('lena.answer1')], 'C244: a held answer whose time came is due');
select is((select count(*)::int from public.outreach_answers_due(now() - interval '2 minutes')), 0, 'not before its time');
update outreach_checks set sent_by = null where id = pg_temp.id('lena.answer1');
select is((select count(*)::int from public.outreach_answers_due(now())), 0, 'nor with nobody''s Send');
update outreach_checks set sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('lena.answer1');
update private.platform_settings set own_agency_id = null;
select is((select count(*)::int from public.outreach_answers_due(now())), 0, 'only in Trifecta''s own account');
update private.platform_settings set own_agency_id = (select id from agencies);
update clients set deleted_at = now() where id = (select a from fx);
select is((select count(*)::int from public.outreach_answers_due(now())), 0, 'never in a deleted account');
update clients set deleted_at = null where id = (select a from fx);
select is((select x ->> 'user_id' || ':' || (x ->> 'link') || ':' || (x ->> 'thread_id')
           from (select public.outreach_answer_send_later((select a from fx), pg_temp.id('lena.answer1'), sha256(convert_to('lena-later', 'UTF8'))) x) s),
          '11111111-1111-1111-1111-111111111111:true:th_lena', 'it goes as the person who pressed Send, with a link, in the reply''s thread');
select is((select send_at is null and send_code = 'OUTREACH_WINDOW' from outreach_checks where id = pg_temp.id('lena.answer1')), true, 'taken once: no longer due');
select is(public.outreach_answer_send_later((select a from fx), pg_temp.id('lena.answer1'), null), null, 'a second take finds nothing');
select is((select contact_id from private.booking_once where token_hash = sha256(convert_to('lena-later', 'UTF8'))), pg_temp.id('lena.contact'), 'with its one-time link, for them');
-- fix round (EN491 M2, M3): the try's outcome is kept by the service role's definer: held again it waits again, its unused link is gone, and
-- the try is audited with its outcome (the take alone is not)
select is((select count(*)::int from audit_log where action like 'outreach.answer_sen%later%' and object_id = pg_temp.id('lena.answer1')::text), 0, 'M2: the take alone is not audited');
select public.outreach_answer_later_set((select a from fx), pg_temp.id('lena.answer1'), now() + interval '1 hour', 'OUTREACH_STOPPED', 'later', sha256(convert_to('lena-later', 'UTF8')));
select is((select send_code || ':' || (send_at > now()) from outreach_checks where id = pg_temp.id('lena.answer1')), 'OUTREACH_STOPPED:true', 'M3: a try held again waits again');
select is((select send_until > now() + interval '2 days' from outreach_checks where id = pg_temp.id('lena.answer1')), true, 'M2: a later try keeps the press''s deadline');
select is((select count(*)::int from private.booking_once where token_hash = sha256(convert_to('lena-later', 'UTF8'))), 0, 'M2: and its unused link is gone');
select is((select after ->> 'outcome' from audit_log where action = 'outreach.answer_send_later_tried' and object_id = pg_temp.id('lena.answer1')::text order by id desc limit 1),
          'OUTREACH_STOPPED', 'M2: the try is audited with its outcome');
insert into private.booking_once (token_hash, client_id, calendar_id, contact_id, expires_at, used_at)
select sha256(convert_to('lena-used', 'UTF8')), a, cal, pg_temp.id('lena.contact'), now() + interval '7 days', now() from fx;
select public.outreach_answer_later_set((select a from fx), pg_temp.id('lena.answer1'), null, null, 'later', sha256(convert_to('lena-used', 'UTF8')));
select is((select count(*)::int from private.booking_once where token_hash = sha256(convert_to('lena-used', 'UTF8'))), 1, 'M2: a link someone booked with stays');
select is((select after ->> 'outcome' from audit_log where action = 'outreach.answer_send_later_tried' and object_id = pg_temp.id('lena.answer1')::text order by id desc limit 1),
          'sent', 'M2: a try that went is audited as sent');
select throws_ok(format('select public.outreach_answer_later_set(%s, %s, null, null, %L, null)', (select a from fx), pg_temp.id('lena.answer1'), 'soon'), '22023', null,
                 'M3: a press or a later try, nothing else');
select pg_temp.lead('tess');
select pg_temp.answer('tess', (select fresh from fx));
select public.outreach_answer_later_set((select a from fx), pg_temp.id('tess.answer1'), now() + interval '1 hour', 'OUTREACH_WINDOW', 'press', null);
select is((select send_at is null and send_code is null from outreach_checks where id = pg_temp.id('tess.answer1')), true, 'M3: nothing is kept on an answer nobody pressed Send on');
update outreach_checks set sent_by = '11111111-1111-1111-1111-111111111111' where id = pg_temp.id('tess.answer1');
select public.outreach_answer_later_set((select a from fx), pg_temp.id('tess.answer1'), now() + interval '1 hour', 'OUTREACH_WINDOW', 'press', null);
select is((select send_code || ':' || (send_until > now() + interval '2 days') from outreach_checks where id = pg_temp.id('tess.answer1')), 'OUTREACH_WINDOW:true',
          'M3: a press is kept with its deadline, 3 business days on');
select is((select count(*)::int from audit_log where action = 'outreach.answer_send_later_tried' and object_id = pg_temp.id('tess.answer1')::text), 0,
          'M2: a press is no later try (outreach_answer_send audits the press)');
-- fold (EN492 N3): a hold time past the deadline is stored as back in Needs you with OB060, and the try audited so
select public.outreach_answer_later_set((select a from fx), pg_temp.id('tess.answer1'), now() + interval '30 days', 'OUTREACH_STOPPED', 'later', null);
select is((select coalesce(send_at::text, 'none') || ':' || send_code from outreach_checks where id = pg_temp.id('tess.answer1')), 'none:OB060',
          'N3: never a hold time past the deadline: back in Needs you');
select is((select after ->> 'outcome' from audit_log where action = 'outreach.answer_send_later_tried' and object_id = pg_temp.id('tess.answer1')::text order by id desc limit 1),
          'OB060', 'N3: and the try is audited so');
update outreach_checks set send_at = now() + interval '1 hour' where id = pg_temp.id('lena.answer1');
select is(public.outreach_answer_send_later((select a from fx), pg_temp.id('lena.answer1'), null), null, 'never before its time');
update outreach_checks set send_at = null where id = pg_temp.id('lena.answer1');
-- the same checks as a person's Send, each refused (its caller puts the answer back in Needs you with the code)
select pg_temp.held('mona', (select old from fx));
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('mona.answer1')), 'OB033', null, 'never quoting a fact no longer current');
select is((select send_at is not null from outreach_checks where id = pg_temp.id('mona.answer1')), true, 'a refusal takes nothing');
select pg_temp.held('nell', (select fresh from fx), '44444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('nell.answer1')), 'CR007', null,
                 'never for a person who may not send it (staff who are no reviewer and not the mailbox''s person)');
select pg_temp.held('opal', (select fresh from fx));
update messages set reply_label = 'not_interested' where id = pg_temp.id('opal.reply');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('opal.answer1')), 'OB055', null, 'never to a reply relabelled since');
select pg_temp.held('pia', (select fresh from fx));
update outreach_checks set fact_result = 'unsupported' where id = pg_temp.id('pia.answer1');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('pia.answer1')), 'OB024', null, 'never once a check fails');
select pg_temp.answer('pia', (select fresh from fx), true, 2);
update outreach_checks set superseded_by = pg_temp.id('pia.answer2') where id = pg_temp.id('pia.answer1');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('pia.answer1')), '55000', null, 'never an older version');
select public.outreach_answer_later_set((select a from fx), pg_temp.id('pia.answer1'), now() + interval '1 hour', 'OUTREACH_CAP', 'later', null);
select is((select send_code from outreach_checks where id = pg_temp.id('pia.answer1')), 'OUTREACH_WINDOW', 'M3: nothing is kept on an older version');
select is((select count(*)::int from public.outreach_answers_due(now()) where check_id = pg_temp.id('pia.answer1')), 0, 'and an older version is never due');
select pg_temp.held('quin', (select fresh from fx));
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256, check_id)
select a, pg_temp.id('quin.contact'), 'email', 'out', 'outreach', 'sent', 'Re: S', 'B', dana, encode(sha256(convert_to('quin answer', 'UTF8')), 'hex'), pg_temp.id('quin.answer1') from fx;
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('quin.answer1')), '55000', null, 'never one that went');
-- R (the mailbox priya@'s person) pressed Send on a reply to priya@, then left the account
select pg_temp.held('rhea', (select fresh from fx), '66666666-6666-6666-6666-666666666666');
update messages set mailbox_id = (select priya from fx) where id = pg_temp.id('rhea.reply');
select lives_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('rhea.answer1')), 'the mailbox''s own person''s held answer goes');
update outreach_checks set send_at = now() - interval '1 minute' where id = pg_temp.id('rhea.answer1');
delete from client_assignments where user_id = '66666666-6666-6666-6666-666666666666';
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('rhea.answer1')), 'CR007', null,
                 'but not once they no longer work on the account');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select x from fx), pg_temp.id('lena.answer1')), 'OB001', null, 'only in Trifecta''s own account');
-- fix round (EN491 M2): a later send waits at most 3 business days [A] after the press
select pg_temp.held('uli', (select fresh from fx));
update outreach_checks set send_until = now() - interval '1 hour' where id = pg_temp.id('uli.answer1');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('uli.answer1')), 'OB060', null, 'M2: never after waiting 3 business days');
update outreach_checks set send_until = null where id = pg_temp.id('uli.answer1');
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('uli.answer1')), 'OB060', null, 'M2: nor with no press kept');
-- fix round (EN491 M5): never once they wrote again (their newer reply is answered instead)
select pg_temp.held('vera', (select fresh from fx));
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
select a, pg_temp.id('vera.contact'), 'email', 'in', 'received', 'gmail', 'r_vera_2', 'Re: About the Harbor Air website', 'One more question.', dana, 'question', 'model', t - interval '10 minutes' from fx;
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('vera.answer1')), 'OB061', null, 'M5: never once they wrote again');
-- fold (EN492 N2): an out-of-office or automatic reply since is no one writing again; a reply not labelled yet counts
create function pg_temp.newer(p_k text, p_label text) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id(p_k || '.contact'), 'email', 'in', 'received', 'gmail', 'r_' || p_k || '_2', 'Re: About the Harbor Air website', 'Later.', dana, p_label,
         case when p_label is not null then 'model' end, t - interval '10 minutes' from fx
$$;
select pg_temp.held('wynn', (select fresh from fx));
select pg_temp.newer('wynn', 'auto_reply');
select lives_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('wynn.answer1')), 'N2: an automatic reply since does not stop it');
select pg_temp.held('yael', (select fresh from fx));
select pg_temp.newer('yael', 'out_of_office');
select lives_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('yael.answer1')), 'N2: nor an out-of-office reply');
select pg_temp.held('xia', (select fresh from fx));
select pg_temp.newer('xia', null);
select throws_ok(format('select public.outreach_answer_send_later(%s, %s, null)', (select a from fx), pg_temp.id('xia.answer1')), 'OB061', null, 'N2: a reply not labelled yet stops it');
-- a person cancels it: those who may send it
select pg_temp.held('sky', (select fresh from fx));
update outreach_checks set send_at = now() + interval '1 hour' where id = pg_temp.id('sky.answer1');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok(format('select outreach_answer_send_cancel(%s, %s)', (select a from fx), pg_temp.id('sky.answer1')), 'CR007', null, 'staff who may not send it do not cancel it');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok(format('select outreach_answer_send_cancel(%s, %s)', (select a from fx), pg_temp.id('sky.answer1')), 'the owner cancels the later send');
reset role;
select is((select send_at is null and send_code is null from outreach_checks where id = pg_temp.id('sky.answer1')), true, 'it no longer goes by itself');
select is((select count(*)::int from audit_log where action = 'outreach.answer_send_cancelled' and object_id = pg_temp.id('sky.answer1')::text), 1, 'audited');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select outreach_answer_send_cancel(%s, %s)', (select a from fx), pg_temp.id('sky.answer1')), '55000', null, 'once it is not waiting, there is nothing to cancel');
reset role;

-- ---------------------------------------------------------------- a person's own email to a prospect (R6d-1 concern 5)

create function pg_temp.member_email(p_contact bigint, p_purpose text default 'transactional') returns jsonb language sql as $$
  select public.message_begin((select a from fx), p_contact, jsonb_build_object('channel', 'email', 'purpose', p_purpose, 'subject', 'Hi', 'body', 'Hello',
    'request_id', gen_random_uuid(), 'user_id', '11111111-1111-1111-1111-111111111111', 'provider', 'gmail'))
$$;
select throws_ok(format('select pg_temp.member_email(%s)', pg_temp.id('maria.contact')), 'OB053', null, 'a prospect is answered from Replies, not the composer');
insert into contacts (client_id, first_name, email) select a, 'Vic', 'vic@elsewhere.example' from fx;
select lives_ok(format('select pg_temp.member_email(%s)', (select id from contacts where first_name = 'Vic')), 'anyone else is written to as before');
-- fix round 2 (EN482, Q8): a prospect who became a customer (a won deal) is written to as anyone; one who booked and then cancelled is not
-- yet (carry C250)
select pg_temp.lead('wanda');
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, status)
select s.client_id, s.pipeline_id, s.id, pg_temp.id('wanda.contact'), 'Wanda', 'won' from pipeline_stages s where s.key = 'won';
select lives_ok(format('select pg_temp.member_email(%s)', pg_temp.id('wanda.contact')), 'a prospect who became a customer is written to as before');
select pg_temp.lead('carl');
insert into appointments (client_id, contact_id, calendar_id, title, starts_at, ends_at, status)
select a, pg_temp.id('carl.contact'), cal, 'Discovery call', t + interval '1 day', t + interval '1 day 30 minutes', 'cancelled' from fx;
select throws_ok(format('select pg_temp.member_email(%s)', pg_temp.id('carl.contact')), 'OB053', null, 'a prospect who booked and then cancelled is still answered from Replies');
-- Task R6f-3 (carry C249): the send gate keeps the same rule for every email to such a prospect that is not the prospecting engine's own:
-- a workflow's email step or any other send with no person is refused with OB053 too, and a person is asked to act (a task); fix round
-- (EN503): except the system emails the prospect's own action or a sales step starts (below)
create function pg_temp.gate_email(p_contact bigint, p_channel text default 'email') returns jsonb language sql as $$
  select private.send_gate((select a from fx), p_contact, p_channel, 'transactional', null, null, null, false, now(), null) $$;
select is((select (b ->> 'decision') || ':' || (b ->> 'reason') || ':' || (b ->> 'fallback')
           from (select public.message_begin((select a from fx), pg_temp.id('maria.contact'),
                   jsonb_build_object('channel', 'email', 'purpose', 'transactional', 'subject', 'Your visit', 'body', 'B', 'request_id', gen_random_uuid())) b) x),
          'block:OB053:task', 'C249: an email with no person to a prospect is refused too');
select is(array[pg_temp.gate_email(pg_temp.id('maria.contact')) ->> 'reason', pg_temp.gate_email(pg_temp.id('carl.contact')) ->> 'reason'],
          array['OB053', 'OB053'], 'C249: so is a workflow''s email step, to one who booked no call or booked and then cancelled');
-- (Maria agreed to texts about her booking, so a text gets past the consent check to where this rule would stand)
insert into consents (client_id, contact_id, channel, purpose, status, captured_at)
  select a, pg_temp.id('maria.contact'), 'sms', 'transactional', 'granted', now() - interval '1 day' from fx;
select is(array[coalesce(pg_temp.gate_email((select id from contacts where first_name = 'Vic')) ->> 'reason', 'none') <> 'OB053',
                coalesce(pg_temp.gate_email(pg_temp.id('wanda.contact')) ->> 'reason', 'none') <> 'OB053',
                coalesce(pg_temp.gate_email(pg_temp.id('maria.contact'), 'sms') ->> 'reason', 'none') <> 'OB053'],
          array[true, true, true], 'C249: never to anyone else, to a prospect who became a customer, or by text');

-- Fix round (Ruling EN503): C249 refuses the email a person or a workflow starts; a system email that the prospect's own action or a sales
-- step starts still reaches them. Only trusted code says which one an email is: the signing emails themselves, the engine's invoice send
-- (message_begin's "system": "invoice", which only server code writes and never with a person or Auto-pilot), and a run that the
-- contact's own form (lead.received) or a booking event started (its event, which only the engine records); never a step's own send.
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'EN503 runs', '{}', true, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select a, w.id, 1, '{"nodes": [{"id": "n_mail01", "type": "action", "kind": "send_email", "purpose": "transactional", "params": {}}]}'
  from fx, workflows w where w.name = 'EN503 runs';
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id and w.name = 'EN503 runs';
-- a run of that workflow for p_contact started by an event of p_kind about p_about (the engine's record), at its email step: what
-- engine_begin answers for the step's email (p_send added to it)
create function pg_temp.run_email(p_contact bigint, p_kind text, p_send jsonb default '{}', p_about bigint default null) returns jsonb
language plpgsql as $$
declare
  v_event bigint;
  v_run bigint;
  v_begun jsonb;
begin
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values ((select a from fx), p_kind, 'test', gen_random_uuid()::text, 'contact', coalesce(p_about, p_contact), coalesce(p_about, p_contact), '{}')
  returning id into v_event;
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at,
                                  caused_by_event_id, locked_until)
  select w.client_id, w.id, w.current_version_id, p_contact, 'contact', p_contact, 'n_mail01', 1, now(), v_event, clock_timestamp() + interval '120 seconds'
  from public.workflows w where w.name = 'EN503 runs'
  returning id into v_run;
  v_begun := public.engine_begin((select a from fx), v_run, (select e.locked_until from public.enrollments e where e.id = v_run), 'n_mail01', 1, 'gmail',
                                 '{"channel": "email", "purpose": "transactional", "subject": "Hello", "body": "Hi", "send_anyway": true}'::jsonb || p_send);
  update public.enrollments e set status = 'completed', ended_at = now() where e.id = v_run; -- one live run per contact: the next one may start
  return v_begun;
end $$;
create function pg_temp.went(p_begun jsonb) returns text language sql as $$
  select case when (p_begun ->> 'go')::boolean then 'go' else coalesce(p_begun ->> 'reason', 'none') end $$;
-- a signing request to Maria (the document, the request, Maria its one signer)
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select a, 'contract', 'agreement-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', a || '/' || gen_random_uuid() from fx;
insert into signing_requests (client_id, contact_id, title, source, original_document_id, original_sha256, page_count)
  select a, pg_temp.id('maria.contact'), 'Service agreement', 'upload', (select id from vault_documents where file_name = 'agreement-1.pdf'), sha256('agreement'::bytea), 1 from fx;
insert into signing_signers (client_id, request_id, contact_id, email, role, expires_at)
  select a, (select id from signing_requests where title = 'Service agreement'), pg_temp.id('maria.contact'), 'maria@harborair.example', 'Client', now() + interval '7 days' from fx;
create function pg_temp.signing(p_kind text) returns text language sql as $$
  select pg_temp.went(public.signing_message_begin((select a from fx), (select id from public.signing_signers where email = 'maria@harborair.example'),
                                                   p_kind, 'Please sign', 'B')) $$;
create function pg_temp.system_email(p_contact bigint, p_send jsonb) returns text language sql as $$
  select pg_temp.went(public.message_begin((select a from fx), p_contact,
    jsonb_build_object('channel', 'email', 'purpose', 'transactional', 'subject', 'Invoice 7', 'body', 'B', 'request_id', gen_random_uuid()) || p_send)) $$;
select is(array[pg_temp.signing('signing_request'), pg_temp.signing('signing_reminder')], array['go', 'go'],
          'EN503: the signing request and its reminder reach a prospect');
select is(pg_temp.system_email(pg_temp.id('maria.contact'), '{"system": "invoice"}'), 'go', 'EN503: so does the engine''s invoice send');
select is(pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'lead.received')), 'go', 'EN503: and a form''s auto-confirmation (a run the prospect''s own form started)');
select is(pg_temp.went(pg_temp.run_email(pg_temp.id('carl.contact'), 'appointment.cancelled')), 'go',
          'EN503: and the cancellation confirmation (a run the booking''s cancellation started)');
-- still refused: a workflow's step (a run a person or anything else started), with or without words claiming to be a system email
select is(array[pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'manual')), pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'tag.added')),
                pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'manual', '{"system": "invoice"}')),
                pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'manual', '{"system": true}')),
                pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'lead.received', '{}', (select id from contacts where first_name = 'Vic')))],
          array['OB053', 'OB053', 'OB053', 'OB053', 'OB053'],
          'EN503: a workflow''s email step to a prospect is refused, whatever its send says, and so is one another contact''s form started');
-- a person's own send and an Auto-pilot reply, the invoice's words added or not
select throws_ok(format($$select public.message_begin(%s, %s, jsonb_build_object('channel', 'email', 'purpose', 'transactional', 'subject', 'Invoice 7',
                   'body', 'B', 'request_id', gen_random_uuid(), 'user_id', '11111111-1111-1111-1111-111111111111', 'system', 'invoice'))$$,
                 (select a from fx), pg_temp.id('maria.contact')), 'OB053', 'This prospect is answered from Prospecting, Replies.',
                 'EN503: a person''s own email is refused in OB053''s words, the invoice''s words added too');
-- AIO-1 fix round 1: Auto-pilot on for the account, as it is for every Auto-pilot answer (message_begin refuses AI002 otherwise)
insert into client_ai_replies (client_id, auto_pilot, auto_suggest) values ((select a from fx), true, false) on conflict (client_id) do update set auto_pilot = true;
select is(array[pg_temp.system_email(pg_temp.id('maria.contact'), '{"ai_assist": "auto", "ai_sources": {}, "reply_to": "999999999999"}'),
                pg_temp.system_email(pg_temp.id('maria.contact'), '{"ai_assist": "auto", "ai_sources": {}, "reply_to": "999999999999", "system": "invoice"}'),
                pg_temp.system_email(pg_temp.id('maria.contact'), '{"system": "signing"}')],
          array['OB053', 'OB053', 'OB053'], 'EN503: an Auto-pilot reply is refused (the prospecting engine answers prospects), and only the invoice is a system email here');

-- Task R5d-1 (Ruling EN505 (6)): a booking's own lifecycle email (its refund; its deposit link, a member's Ask included) reaches a prospect
-- too, for the contact's own appointment that holds a deposit only; never another contact's booking, never a workflow step, never Auto-pilot
-- (cancelled bookings, so she stays a prospect who has booked no call: a refund for a cancelled booking is this email's case)
insert into appointments (client_id, contact_id, title, starts_at, ends_at, booked_via, status)
  select a, pg_temp.id('maria.contact'), x.t, now() + interval '2 days', now() + interval '2 days 1 hour', 'staff', 'cancelled'
  from fx, (values ('Consult'), ('Free call')) x (t);
insert into booking_payments (appointment_id, client_id, price_cents, deposit_cents, state)
  select id, client_id, 10000, 2500, 'pending' from appointments where title = 'Consult' and contact_id = pg_temp.id('maria.contact');
create temp table mb as select (select id from appointments where title = 'Consult') as paid, (select id from appointments where title = 'Free call') as free;
select is(pg_temp.system_email(pg_temp.id('maria.contact'), jsonb_build_object('system', 'booking', 'appointment_id', (select paid from mb))), 'go',
          'EN505 (6): a booking''s refund email reaches a prospect (her own appointment holds a deposit)');
select is(pg_temp.system_email(pg_temp.id('maria.contact'),
                               jsonb_build_object('system', 'booking', 'appointment_id', (select paid from mb), 'user_id', '11111111-1111-1111-1111-111111111111')), 'go',
          'EN505 (6): and so does its deposit link a member asks for (a booking''s lifecycle, not a person''s own email)');
select throws_ok(format($$select pg_temp.system_email(%s, jsonb_build_object('system', 'booking', 'appointment_id', %s))$$,
                        (select id from contacts where first_name = 'Vic'), (select paid from mb)), '22023', null, 'never for another contact''s booking');
select throws_ok(format($$select pg_temp.system_email(%s, jsonb_build_object('system', 'booking', 'appointment_id', %s))$$,
                        pg_temp.id('maria.contact'), (select free from mb)), '22023', null, 'nor for her booking that holds no deposit');
select throws_ok(format($$select pg_temp.system_email(%s, '{"system": "booking"}')$$, pg_temp.id('maria.contact')), '22023', null, 'nor without its booking');
select is(pg_temp.went(pg_temp.run_email(pg_temp.id('maria.contact'), 'manual', jsonb_build_object('system', 'booking', 'appointment_id', (select paid from mb)))), 'OB053',
          'a workflow step that claims the booking mark is still refused');
select is(pg_temp.system_email(pg_temp.id('maria.contact'), jsonb_build_object('system', 'booking', 'appointment_id', (select paid from mb), 'ai_assist', 'auto',
                                                                               'ai_sources', '{}'::jsonb, 'reply_to', '999999999999')), 'OB053',
          'and so is Auto-pilot''s, whatever its send says');
delete from booking_payments where appointment_id = (select paid from mb);
delete from appointments where id in ((select paid from mb), (select free from mb)); -- the booked call below is her only one

-- Fix round 2 (Ruling EN504, re-review R1): only a run's first customer email is the system email (the auto-confirmation, the cancellation
-- confirmation); every later email of the run is a workflow step again. A staff notice of the run does not count, nor a send that did not
-- go (its retry is still the first), nor a text.
update auth.users set email = 'dana@t1.example' where id = '11111111-1111-1111-1111-111111111111'; -- the staff notice's recipient
-- the gallery's Speed to lead (packs/shared/workflows.json speed_to_lead, started by lead.received): its message steps in the engine's order
insert into workflows (client_id, name, draft, enabled, trigger_kinds) select a, 'Speed to lead', '{}', true, '{lead.received}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition)
  select a, w.id, 1, '{"nodes": [{"id": "n_alert01", "type": "action", "kind": "internal_notice", "params": {}},
                                 {"id": "n_mail01", "type": "action", "kind": "send_email", "purpose": "transactional", "params": {}},
                                 {"id": "n_nudge01", "type": "action", "kind": "send_sms", "purpose": "transactional", "params": {}},
                                 {"id": "n_mail02", "type": "action", "kind": "send_email", "purpose": "transactional", "params": {}}]}'
  from fx, workflows w where w.name = 'Speed to lead';
update workflows w set current_version_id = v.id from workflow_versions v where v.workflow_id = w.id and w.name = 'Speed to lead';
-- a run of workflow p_name for p_contact, started by an event of p_kind about them (the engine's record)
create function pg_temp.new_run(p_name text, p_contact bigint, p_kind text) returns bigint language plpgsql as $$
declare
  v_event bigint;
  v_run bigint;
begin
  insert into private.automation_events (client_id, kind, source, external_id, subject_type, subject_id, contact_id, payload)
  values ((select a from fx), p_kind, 'test', gen_random_uuid()::text, 'contact', p_contact, p_contact, '{}') returning id into v_event;
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, caused_by_event_id)
  select w.client_id, w.id, w.current_version_id, p_contact, 'contact', p_contact, 'n_start', 1, now(), v_event from public.workflows w where w.name = p_name
  returning id into v_run;
  return v_run;
end $$;
-- the run at p_node (visit p_visit) begins its message on a fresh lease, as the engine does; a message it begins ends p_status
create function pg_temp.step(p_run bigint, p_node text, p_subject text, p_purpose text default 'transactional', p_visit int default 1, p_status text default 'sent')
returns text language plpgsql as $$
declare
  v_begun jsonb;
begin
  update public.enrollments e set node_id = p_node, visit_no = p_visit, locked_until = clock_timestamp() + interval '120 seconds' where e.id = p_run;
  v_begun := public.engine_begin((select a from fx), p_run, (select e.locked_until from public.enrollments e where e.id = p_run), p_node, p_visit, 'gmail',
               jsonb_build_object('channel', 'email', 'purpose', p_purpose, 'subject', p_subject, 'body', 'B', 'send_anyway', true)
               || case when p_purpose = 'internal' then '{"to_user_ids": ["11111111-1111-1111-1111-111111111111"]}'::jsonb else '{}'::jsonb end);
  update public.messages m set status = p_status where m.id = (v_begun ->> 'message_id')::bigint;
  return pg_temp.went(v_begun);
end $$;
create temp table speed (n int, went text);
insert into speed select 0, pg_temp.new_run('Speed to lead', pg_temp.id('maria.contact'), 'lead.received');
insert into speed select 1, pg_temp.step((select went::bigint from speed where n = 0), 'n_alert01', 'New lead: Maria', 'internal');
insert into speed select 2, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail01', 'Trifecta got your request');
insert into speed select 3, pg_temp.step((select went::bigint from speed where n = 0), 'n_nudge01', 'Still want help with your request?'); -- the text's email fallback
insert into speed select 4, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail02', 'Still need help, Maria?');
select is((select array_agg(went order by n) from speed where n > 0), array['go', 'go', 'OB053', 'OB053'],
          'EN504: Speed to lead for a prospect''s form: its staff notice and its auto-confirmation go, its two follow-ups are refused');
update enrollments set status = 'completed', ended_at = now() where id = (select went::bigint from speed where n = 0);
-- a first email that did not go: its retry is still the first
delete from speed;
insert into speed select 0, pg_temp.new_run('Speed to lead', pg_temp.id('maria.contact'), 'lead.received');
insert into speed select 1, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail01', 'Trifecta got your request', 'transactional', 1, 'failed');
insert into speed select 2, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail01', 'Trifecta got your request', 'transactional', 2);
insert into speed select 3, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail02', 'Still need help, Maria?');
select is((select array_agg(went order by n) from speed where n > 0), array['go', 'go', 'OB053'],
          'EN504: a first email that failed leaves the mark for its retry, and the run''s next email is refused');
update enrollments set status = 'completed', ended_at = now() where id = (select went::bigint from speed where n = 0);
-- a run the cancellation started (Carl booked, then cancelled): a text it sent first, then its cancellation confirmation, then another email
delete from speed;
insert into speed select 0, pg_temp.new_run('EN503 runs', pg_temp.id('carl.contact'), 'appointment.cancelled');
insert into step_runs (client_id, enrollment_id, node_id, visit_no, status) select a, (select went::bigint from speed where n = 0), 'n_text01', 1, 'done' from fx;
insert into messages (client_id, contact_id, enrollment_id, step_run_id, channel, direction, purpose, status, provider, body)
  select x.client_id, pg_temp.id('carl.contact'), x.enrollment_id, x.id, 'sms', 'out', 'transactional', 'sent', 'twilio', 'B'
  from step_runs x where x.enrollment_id = (select went::bigint from speed where n = 0) and x.node_id = 'n_text01';
update step_runs x set message_id = m.id from messages m
where m.step_run_id = x.id and x.enrollment_id = (select went::bigint from speed where n = 0) and x.node_id = 'n_text01';
insert into speed select 1, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail01', 'Your booking is cancelled');
insert into speed select 2, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail02', 'Book again?');
select is((select array_agg(went order by n) from speed where n > 0), array['go', 'OB053'],
          'EN504: its cancellation confirmation goes (a text before it does not count), a later email in that run is refused');
update enrollments set status = 'completed', ended_at = now() where id = (select went::bigint from speed where n = 0);
-- C279 (EN550; the R6f-3 re-review's re-check 2 fold): a first email that went and then did not arrive (undelivered: a soft bounce) still
-- counts, so the run's follow-up is refused; so does a failed email of another step. Only a failed send's own retry, at the same step, is
-- still the first (the case above).
delete from speed;
insert into speed select 0, pg_temp.new_run('Speed to lead', pg_temp.id('maria.contact'), 'lead.received');
insert into speed select 1, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail01', 'Trifecta got your request', 'transactional', 1, 'undelivered');
insert into speed select 2, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail02', 'Still need help, Maria?');
select is((select array_agg(went order by n) from speed where n > 0), array['go', 'OB053'],
          'C279: an auto-confirmation that went and then bounced still counts: the run''s follow-up is refused');
update enrollments set status = 'completed', ended_at = now() where id = (select went::bigint from speed where n = 0);
delete from speed;
insert into speed select 0, pg_temp.new_run('Speed to lead', pg_temp.id('maria.contact'), 'lead.received');
insert into speed select 1, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail01', 'Trifecta got your request', 'transactional', 1, 'failed');
insert into speed select 2, pg_temp.step((select went::bigint from speed where n = 0), 'n_mail02', 'Still need help, Maria?');
select is((select array_agg(went order by n) from speed where n > 0), array['go', 'OB053'],
          'C279: a first email that failed counts for every other step of the run: its follow-up is refused');
update enrollments set status = 'completed', ended_at = now() where id = (select went::bigint from speed where n = 0);

-- ---------------------------------------------------------------- the booked call and after (spec R6d "Booking")

insert into appointments (client_id, contact_id, calendar_id, title, starts_at, ends_at, assigned_user_id)
select a, pg_temp.id('maria.contact'), cal, 'Discovery call', t + interval '2 days', t + interval '2 days 30 minutes', '11111111-1111-1111-1111-111111111111' from fx;
insert into ids select 'maria.call', id from appointments where contact_id = pg_temp.id('maria.contact');
select is((select opportunity_id from appointments where id = pg_temp.id('maria.call')), (select opportunity_id from outbound_leads where id = pg_temp.id('maria')),
          'the booking goes on the prospect''s deal');
select is((select assignee_user_id::text from tasks where engine_key = 'outreach_prep:' || pg_temp.id('maria.call')), '11111111-1111-1111-1111-111111111111',
          'with a prep task for the deal''s owner');
select lives_ok(format('select pg_temp.member_email(%s)', pg_temp.id('maria.contact')), 'once they booked, the composer writes to them');
select is(coalesce(pg_temp.gate_email(pg_temp.id('maria.contact')) ->> 'reason', 'none') <> 'OB053', true, 'C249: and so does a workflow');
update appointments set status = 'completed' where id = pg_temp.id('maria.call');
select is((select s.key from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = (select opportunity_id from outbound_leads where id = pg_temp.id('maria'))),
          'discovery_held', 'a completed call moves the deal to Discovery held');
select is((select count(*)::int from tasks where title like 'Send the proposal to Harbor Air%' and opportunity_id = (select opportunity_id from outbound_leads where id = pg_temp.id('maria'))),
          1, 'with "Send the proposal"');
update appointments set status = 'confirmed' where id = pg_temp.id('maria.call');
update appointments set status = 'completed' where id = pg_temp.id('maria.call');
select is((select count(*)::int from tasks where title like 'Send the proposal to Harbor Air%'), 1, 'once');
insert into appointments (client_id, contact_id, title, starts_at, ends_at) select a, (select id from contacts where first_name = 'Vic'), 'Visit', t, t + interval '1 hour' from fx;
select is((select opportunity_id from appointments where title = 'Visit'), null, 'anyone else''s booking is left alone');

-- ---------------------------------------------------------------- no sales call to a booked Florida prospect (EN425, EN428 C1)

select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select throws_ok(format('select call_start(%s, %s, null, %L)', (select a from fx), pg_temp.id('maria.contact'), repeat('a', 64)), 'OB019', null,
                 'Trifecta never dials the booked Florida prospect while Florida sales calls are off');
reset role;
update messaging_settings set state_settings = state_settings || '{"florida_sales_calls": true}' where client_id = (select a from fx);
create function pg_temp.call_code() returns text language plpgsql as $$
begin
  perform call_start((select a from fx), pg_temp.id('maria.contact'), null, repeat('b', 64));
  return 'none';
exception when others then
  return sqlstate;
end $$;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select isnt(pg_temp.call_code(), 'OB019', 'with the setting on, Florida is no reason (the next rule decides: hours, the do-not-call list)');
reset role;

select * from finish();
rollback;

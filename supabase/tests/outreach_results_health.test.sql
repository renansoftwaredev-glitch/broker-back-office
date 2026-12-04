begin;
create extension if not exists pgtap with schema extensions;
select plan(44);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6f-2 (lead engine spec rev 8 R6d, R6e, "HQ tile and Health"; carries C251, C260, C262): the later job's read of the not-now replies
-- whose day came.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's: client A, its own ai-agency account (New York), and client X, an ai-agency
-- account that is not an own account. M owner. A's run R sends from dana@t1.example; X's from xi@x1.example. Each case is a contact with a
-- lead of a prospecting run, its own company (with its newest audit: the site and pack), and a reply from it.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone) select id, v.n, 'ai-agency', 1, 'America/New_York' from agencies, (values ('A'), ('X')) v (n);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
update private.platform_settings set own_agency_id = (select id from agencies);
insert into outbound_runs (client_id, kind, name, status, email_mode, created_by)
  select id, 'prospecting', 'run', 'running', 'automatic', '11111111-1111-1111-1111-111111111111' from clients;
insert into sender_domains (client_id, domain, records)
  select id, case name when 'A' then 't1.example' else 'x1.example' end, '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients;
insert into sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, cap_today)
  select d.client_id, d.id, '11111111-1111-1111-1111-111111111111', 'Dana', 'Reyes', case d.domain when 't1.example' then 'dana@t1.example' else 'xi@x1.example' end,
         'connected', true, 25 from sender_domains d;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'X') as x,
       (select id from sender_mailboxes where address = 'dana@t1.example') as dana, (select id from sender_mailboxes where address = 'xi@x1.example') as xi,
       (now() at time zone 'America/New_York')::date as today,
       (now() at time zone 'America/New_York')::date::timestamp at time zone 'America/New_York' as day_start;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
-- case p_k in client p_client: its company (its site read 40 days ago by a light audit, pack hvac), contact, lead, and a reply labelled
-- p_label that waits until p_wait, received two days ago
create function pg_temp.reply(p_k text, p_client text, p_label text, p_wait date) returns bigint language plpgsql as $$
declare
  v_client bigint := case p_client when 'A' then (select a from fx) else (select x from fx) end;
  v_company bigint;
  v_contact bigint;
  v_reply bigint;
begin
  insert into public.companies (client_id, name, domain) values (v_client, p_k, p_k || '.example') returning id into v_company;
  insert into public.business_audits (client_id, company_id, url, pack_key, mode, status, started_at)
  values (v_client, v_company, 'https://' || p_k || '.example/', 'hvac', 'light', 'auto_done', now() - interval '40 days');
  insert into public.contacts (client_id, first_name, email, company_id) values (v_client, p_k, p_k || '@' || p_k || '.example', v_company) returning id into v_contact;
  insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email)
  select v_client, r.id, v_company, v_contact, 'contacted', p_k || '@' || p_k || '.example' from public.outbound_runs r where r.client_id = v_client;
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, waits_until, created_at)
  select v_client, v_contact, 'email', 'in', 'received', 'gmail', 'r_' || p_k, 'Re: S', 'Not now', case p_client when 'A' then dana else xi end, p_label, 'model', p_wait,
         now() - interval '2 days' from fx
  returning id into v_reply;
  insert into ids values (p_k, v_reply), (p_k || '.company', v_company), (p_k || '.contact', v_contact);
  return v_reply;
end $$;
-- an answer to case p_k's reply, drafted at p_at
create function pg_temp.answer(p_k text, p_at timestamptz) returns bigint language sql as $$
  insert into public.outreach_checks (client_id, lead_id, kind, reply_message_id, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                                      subject, body, created_at)
  select l.client_id, l.id, 'answer', pg_temp.id(p_k), 1, encode(sha256(convert_to('S' || E'\n\n' || 'Answer', 'UTF8')), 'hex'), '{"sentences": []}', 'Trifecta',
         '11111111-1111-1111-1111-111111111111', 'passed', 'supported', 'S', 'Answer', p_at
  from public.outbound_leads l where l.contact_id = pg_temp.id(p_k || '.contact')
  returning id;
$$;
-- a later reply from case p_k's contact, labelled p_label, received an hour ago
create function pg_temp.again(p_k text, p_label text) returns void language sql as $$
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
  select a, pg_temp.id(p_k || '.contact'), 'email', 'in', 'received', 'gmail', 'again_' || p_k, 'Re: S', 'Again', dana, p_label, case when p_label is not null then 'model' end,
         now() - interval '1 hour' from fx;
$$;

-- ---------------------------------------------------------------- C251: the not-now replies whose day came

-- due: c_due (today, no audit since); c_running (today, a light audit of its company started today, running); c_before (an answer drafted
-- two days ago, for its earlier label, not sent); c_away (a later out-of-office reply: it still counts as the newest a person wrote)
select pg_temp.reply('c_due', 'A', 'not_now', (select today from fx));
select pg_temp.reply('c_running', 'A', 'not_now', (select today - 3 from fx));
insert into business_audits (client_id, company_id, url, mode, status, started_at)
  select a, pg_temp.id('c_running.company'), 'https://c_running.example/', 'light', 'running', now() from fx;
select pg_temp.reply('c_before', 'A', 'not_now', (select today from fx));
select pg_temp.answer('c_before', now() - interval '2 days');
select pg_temp.reply('c_away', 'A', 'not_now', (select today from fx));
select pg_temp.again('c_away', 'out_of_office');
-- c_sms: a later inbound message that came through no outreach mailbox (a text, say) is no newer reply
select pg_temp.reply('c_sms', 'A', 'not_now', (select today from fx));
select pg_temp.again('c_sms', 'interested');
update messages set mailbox_id = null where provider_id = 'again_c_sms';
-- not due: c_tomorrow (its day is tomorrow); c_drafted (an answer drafted today); c_went (an answer that went, drafted before the day);
-- c_wrote (a newer reply a person wrote); c_new (a newer reply not labelled yet); c_interested (not a not-now reply); c_x (not Trifecta's own
-- account)
select pg_temp.reply('c_tomorrow', 'A', 'not_now', (select today + 1 from fx));
select pg_temp.reply('c_drafted', 'A', 'not_now', (select today from fx));
select pg_temp.answer('c_drafted', now());
select pg_temp.reply('c_went', 'A', 'not_now', (select today from fx));
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id)
  select a, pg_temp.id('c_went.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'went', 'Re: S', 'Answer', dana, encode(sha256(convert_to('went', 'UTF8')), 'hex'),
         pg_temp.answer('c_went', now() - interval '2 days') from fx;
select pg_temp.reply('c_wrote', 'A', 'not_now', (select today from fx));
select pg_temp.again('c_wrote', 'interested');
select pg_temp.reply('c_new', 'A', 'not_now', (select today from fx));
select pg_temp.again('c_new', null);
select pg_temp.reply('c_interested', 'A', 'interested', (select today from fx));
select pg_temp.reply('c_x', 'X', 'not_now', (select today from fx));
-- and c_nobox (an inbound email in no outreach mailbox: no prospecting reply), c_noday (no day kept)
select pg_temp.reply('c_nobox', 'A', 'not_now', (select today from fx));
update messages set mailbox_id = null where id = pg_temp.id('c_nobox');
select pg_temp.reply('c_noday', 'A', 'not_now', null);

set local role service_role;
create temp table due as select * from public.outreach_later_due(now());
reset role;
select is((select string_agg(k, ',' order by k) from due join ids on ids.id = due.message_id), 'c_away,c_before,c_due,c_running,c_sms',
          'C251: due are the not-now replies of the own account whose day came, with no answer drafted on it or sent, still the newest a person wrote');
select results_eq($$ select url, pack_key, day_start = (select day_start from fx), audit_status, audit_started_at is null from due where message_id = pg_temp.id('c_due') $$,
                  $$ values ('https://c_due.example/', 'hvac', true, null::text, true) $$,
                  'its company''s site and pack from the newest audit, its day''s start in the account''s zone, no audit started on its day');
select results_eq($$ select company_id = pg_temp.id('c_running.company'), audit_status, url from due where message_id = pg_temp.id('c_running') $$,
                  $$ values (true, 'running', 'https://c_running.example/') $$,
                  'the audit started on or after its day, running, and its site (the newest audit''s)');
-- C307: three days on the account zone's clock (its midnight three dates back), never 72 hours: across a clock change they differ by an hour
select is((select (day_start = (select (today - 3)::timestamp at time zone 'America/New_York' from fx)) from due where message_id = pg_temp.id('c_running')), true,
          'a day that came three days ago starts then');
-- an audit that started before the day is not the day's
update business_audits set started_at = (select day_start from fx) - interval '1 minute' where client_id = (select a from fx) and company_id = pg_temp.id('c_due.company');
set local role service_role;
select is((select audit_started_at is null from public.outreach_later_due(now()) where message_id = pg_temp.id('c_due')), true, 'an audit from before the day does not count');
select is((select count(*)::int from public.outreach_later_due((select day_start from fx) - interval '1 second') where message_id = pg_temp.id('c_due')), 0,
          'before the day starts in the account''s zone, it is not due');
reset role;
-- a client in Deleted: none of its replies is due
update clients set deleted_at = now() where id = (select a from fx);
set local role service_role;
select is((select count(*)::int from public.outreach_later_due(now())), 0, 'a client in Deleted has nothing due');
reset role;
update clients set deleted_at = null where id = (select a from fx);
select ok(not has_function_privilege('authenticated', 'public.outreach_later_due(timestamptz)', 'execute'), 'members do not read it');
select ok(not has_function_privilege('anon', 'public.outreach_later_due(timestamptz)', 'execute'), 'anon does not read it');
select ok(has_function_privilege('service_role', 'public.outreach_later_due(timestamptz)', 'execute'), 'the later job reads it');
select is((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.outreach_later_due(timestamptz)'::regprocedure), true,
          'a definer with an empty search path');
select is((select count(*)::int from pg_proc p where p.proname = 'outreach_later_due' and p.pronamespace = 'public'::regnamespace), 1, 'no overload');

-- ---------------------------------------------------------------- C260: a client's Resend replies going off

-- K and K2: clients of agency 1 (not the own account), each sending through its own Resend account; K's replies are on. S, staff of the
-- agency assigned to K (no owner: never alerted). K's Google connection holds a scope named "receiving" (only Resend's counts).
insert into clients (agency_id, name, timezone) select id, v.n, 'America/New_York' from agencies, (values ('Kite Plumbing'), ('K2')) v (n);
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'Kite Plumbing';
insert into connections (client_id, provider, status, account_ref, scopes)
  select id, 'resend', 'connected', case name when 'K2' then 'hello@k2.example' else 'hello@kite.example' end, case name when 'K2' then '{}'::text[] else '{receiving}' end
  from clients where name in ('Kite Plumbing', 'K2');
insert into connections (client_id, provider, status, account_ref, scopes) select id, 'google', 'connected', 'k@kite.example', '{gmail,receiving}' from clients where name = 'Kite Plumbing';
insert into ids select 'k', id from clients where name = 'Kite Plumbing';
insert into ids select 'k2', id from clients where name = 'K2';
create function pg_temp.off_at() returns timestamptz language sql as $$
  select replies_off_at from public.connections where client_id = pg_temp.id('k') and provider = 'resend' $$;
create function pg_temp.alerts() returns text language sql as $$
  select string_agg(n.user_id || '|' || n.link || '|' || (n.read_at is not null) || '|' || n.text, ' # ' order by n.id)
  from public.notifications n where n.client_id = pg_temp.id('k') $$;
create function pg_temp.problem() returns text language sql as $$
  select string_agg(h.words || '|' || (h.resolved_at is null), ' # ' order by h.id) from public.health_problems h where h.key = 'resend_replies_off:' || pg_temp.id('k') $$;
select is(pg_temp.off_at(), null, 'C260: replies on: no time they went off');
-- the daily re-check finds the record gone: receiving leaves the scopes, with its code (R6f-3, M2)
update connections set scopes = '{}', last_error_code = 'RESEND_REPLY_RECORD_GONE' where client_id = pg_temp.id('k') and provider = 'resend';
select ok(pg_temp.off_at() between now() and clock_timestamp(), 'C260: the time replies went off is kept');
select is(pg_temp.alerts(),
  '11111111-1111-1111-1111-111111111111|/clients/' || pg_temp.id('k') || '/settings/connections|false|Replies to this business''s email are no longer read: Resend no longer '
  || 'finds the record for replies at its domain host. Its email goes out with no reply address, so replies go to its From address. Open Settings, Connections, the '
  || 'Resend card, and press Check again.',
  'C260: each owner of the client''s agency is alerted in the client, in plain words, with the way to Connections');
select private.health_check();
select is(pg_temp.problem(),
  'Replies to Kite Plumbing''s email are no longer read (since ' || to_char(now() at time zone 'America/New_York', 'Mon FMDD') || '): Resend no longer finds the record '
  || 'for replies at its domain host.|true', 'C260: and Health names it');
select is((select todo from health_problems where key = 'resend_replies_off:' || pg_temp.id('k')),
  'Open the client, Settings, Connections, the Resend card, and press Check again: it shows the record for replies to add at the domain host, or says why replies are '
  || 'read in another business''s account. Until then the client''s email goes out with no reply address, so replies go to its From address. This clears by itself once '
  || 'replies are read again.', 'C260: what to do');
-- still off (a later write of the row): the same time, no second alert
update connections set scopes = '{}', last_error_code = null, next_poll_at = null where client_id = pg_temp.id('k') and provider = 'resend';
select is((select count(*)::int from notifications where client_id = pg_temp.id('k')), 1, 'C260: still off is no new alert');
-- back on: the time clears, the alert is read, and the problem clears
update connections set scopes = '{receiving}' where client_id = pg_temp.id('k') and provider = 'resend';
select is(pg_temp.off_at(), null, 'C260: replies back on clear the time');
select is((select read_at is not null from notifications where client_id = pg_temp.id('k')), true, 'C260: the alert is marked read');
select private.health_check();
select is((select bool_or(resolved_at is null) from health_problems where key = 'resend_replies_off:' || pg_temp.id('k')), false, 'C260: and the Health problem clears');
-- R6f-3 (M2): a person's own Connect to a new sending domain writes the scopes without receiving and no replies code until Check again finds
-- the new record: replies did not go off on their own, so no time, no alert and no Health problem
update connections set scopes = '{}', last_error_code = null, account_ref = 'hello@kite-new.example' where client_id = pg_temp.id('k') and provider = 'resend';
select private.health_check();
select is(array[pg_temp.off_at()::text, (select count(*) from notifications where client_id = pg_temp.id('k') and read_at is null)::text,
                (select count(*) from health_problems where key = 'resend_replies_off:' || pg_temp.id('k') and resolved_at is null)::text],
          array[null, '0', '0'], 'M2: a person''s Connect to a new sending domain keeps no time, alerts nobody and opens no Health problem');
update connections set scopes = '{receiving}', account_ref = 'hello@kite.example' where client_id = pg_temp.id('k') and provider = 'resend';
-- another client reads that domain's replies now; then Resend refused the reply subdomain: each in its own words
update connections set scopes = '{}', last_error_code = 'RESEND_REPLIES_ELSEWHERE' where client_id = pg_temp.id('k') and provider = 'resend';
update connections set scopes = '{receiving}', last_error_code = null where client_id = pg_temp.id('k') and provider = 'resend';
select private.health_check();
update connections set scopes = '{}', last_error_code = 'RESEND_REPLY_DOMAIN_REFUSED' where client_id = pg_temp.id('k') and provider = 'resend';
select is((select string_agg(x.cause, ' # ' order by x.id)
           from (select n.id, substring(n.text from ': (.*?)\. Its email') as cause from notifications n where n.client_id = pg_temp.id('k') order by n.id offset 1) x),
          'another business in the agency reads replies to its sending domain now # Resend did not keep its reply subdomain set up',
          'C260: another holder and a refusal, each in its own words, each its own alert');
select private.health_check();
select is((select words from health_problems where key = 'resend_replies_off:' || pg_temp.id('k') and resolved_at is null),
  'Replies to Kite Plumbing''s email are no longer read (since ' || to_char(now() at time zone 'America/New_York', 'Mon FMDD') || '): Resend did not keep its reply '
  || 'subdomain set up.', 'C260: Health says the refusal');
-- never on (K2), another provider's scopes: nothing; a client in Deleted: no problem
update connections set scopes = '{}', status = 'connected' where client_id = pg_temp.id('k2') and provider = 'resend';
update connections set scopes = '{}' where client_id = pg_temp.id('k') and provider = 'google';
select is((select count(*)::int from connections where replies_off_at is not null), 1, 'C260: replies never on, or another provider, keep no time');
select is((select count(*)::int from notifications where client_id = pg_temp.id('k2')), 0, 'C260: and alert nobody');
update clients set deleted_at = now() where id = pg_temp.id('k');
select private.health_check();
select is((select count(*)::int from health_problems where key like 'resend\_replies\_off:%' and resolved_at is null), 0, 'C260: a client in Deleted is no Health problem');
update clients set deleted_at = null where id = pg_temp.id('k');
select ok(not has_column_privilege('authenticated', 'public.connections', 'replies_off_at', 'select'), 'C260: members do not read the time (the card says it)');
select is((select bool_or(has_function_privilege(r, f, 'execute'))
           from unnest(array['private.resend_replies_set()', 'private.resend_replies_alert()', 'private.resend_replies_off_words(text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r), false, 'C260: its functions are no role''s');

-- ---------------------------------------------------------------- C262: a later gate 2 round with no first email for 10 business days

-- t1's gate 2 round 1 failed and an owner chose a new offer 30 days ago (over 10 business days in New York, whatever the holidays): round 2
-- waits for first emails written without the old offer. A's lead "ready3" (strength 3) is Ready; "sent3" (strength 3) gets first emails.
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at, choice, chosen_by, chosen_at)
  select d.client_id, d.id, 2, 1, 'fail', '{"sends": 1000}', now() - interval '31 days', 'new_offer', '11111111-1111-1111-1111-111111111111', now() - interval '30 days'
  from sender_domains d where d.domain = 't1.example';
insert into ids select 't1', id from sender_domains where domain = 't1.example';
insert into outbound_leads (client_id, run_id, state, strength, email)
  select r.client_id, r.id, 'ready', 3, 'ready3@ready3.example' from outbound_runs r where r.client_id = (select a from fx);
select pg_temp.reply('sent3', 'A', 'interested', null);
update outbound_leads set strength = 3 where contact_id = pg_temp.id('sent3.contact');
-- X's domain x1 has a round like it (X is not Trifecta's own account: never a line)
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at, choice, chosen_by, chosen_at)
  select d.client_id, d.id, 2, 1, 'fail', '{"sends": 1000}', now() - interval '31 days', 'new_offer', '11111111-1111-1111-1111-111111111111', now() - interval '30 days'
  from sender_domains d where d.domain = 'x1.example';
-- a first email to sent3 from dana@t1, sent p_ago
create function pg_temp.first_email(p_ago interval) returns void language sql as $$
  with c as (
    insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result, subject, body)
    select l.client_id, l.id, 'draft', 1, (select coalesce(max(k.revision), 0) + 1 from public.outreach_checks k where k.lead_id = l.id),
           encode(sha256(convert_to('S' || E'\n\n' || 'First', 'UTF8')), 'hex'), '{"sentences": []}', 'Trifecta', '11111111-1111-1111-1111-111111111111', 'passed',
           'supported', 'S', 'First'
    from public.outbound_leads l where l.contact_id = pg_temp.id('sent3.contact') returning client_id, id)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
  select c.client_id, pg_temp.id('sent3.contact'), 'email', 'out', 'outreach', 'sent', 'gmail', 'first_' || p_ago, 'S', 'First', (select dana from fx),
         encode(sha256(convert_to('first' || p_ago, 'UTF8')), 'hex'), c.id, now() - p_ago from c;
$$;
create function pg_temp.stalled() returns text language sql as $$
  select string_agg(h.words, ' # ' order by h.id) from public.health_problems h where h.key = 'outreach_round_stalled:' || pg_temp.id('t1') and h.resolved_at is null $$;
create function pg_temp.stalled_todo() returns text language sql as $$
  select string_agg(h.todo, ' # ' order by h.id) from public.health_problems h where h.key = 'outreach_round_stalled:' || pg_temp.id('t1') and h.resolved_at is null $$;
select private.health_check();
-- R6f-3 (M3): short fixed words, so the line always fits Health's 220 characters; what the round waits for is in what to do
select is(pg_temp.stalled(), 'Gate 2 on t1.example: no first email in 10 business days.',
  'C262: a round with no first email 10 business days after the choice says so');
select is((select count(*)::int from health_problems where key like 'outreach\_round\_stalled:%' and resolved_at is null), 1,
          'C262: only Trifecta''s own account''s rounds');
select is(pg_temp.stalled_todo(),
  'This round waits for first emails written without the old offer: 1 lead ready. Each one approved and sent counts. '
  || 'Open Sending today in the platform''s own account: approve and send first emails to the ready leads (for strength 4, a person''s call or seen reviews makes a lead '
  || 'strength 4), or an owner chooses Stop email on the domain. This clears by itself once a first email goes in this round or the round is decided.',
  'C262: what to do, after what the round waits for');
-- a first email 25 days ago: none since for 10 business days, still stalled; one 2 days ago: it clears
select pg_temp.first_email(interval '25 days');
select private.health_check();
select ok(pg_temp.stalled() is not null, 'C262: the newest first email in the round was over 10 business days ago: still stalled');
select pg_temp.first_email(interval '2 days');
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: a first email in the round in the last 10 business days: no problem');
-- a strength 4 round counts only strength 4 leads' first emails, and only strength 4 leads ready
update outreach_gates set choice = 'strength_4' where domain_id = pg_temp.id('t1') and gate = 2 and round = 1;
select private.health_check();
select is(substring(pg_temp.stalled_todo() from '^(.*?) Open Sending today'), 'This round waits for strength 4 leads: 0 ready. A person''s call or seen reviews makes one.',
  'C262: a strength 4 round: a strength 3 lead''s first email is not in it, in strength 4''s words');
update outbound_leads set strength = 4 where contact_id = pg_temp.id('sent3.contact');
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: a strength 4 lead''s first email 2 days ago is');
-- a new offer chosen 6 days ago (5 business days at most): not yet, whatever went before the choice (a first email 20 days ago)
update outbound_leads set strength = 3 where contact_id = pg_temp.id('sent3.contact');
update outreach_gates set choice = 'new_offer', chosen_at = now() - interval '6 days' where domain_id = pg_temp.id('t1') and gate = 2 and round = 1;
delete from messages where provider_id like 'first\_%';
select pg_temp.first_email(interval '20 days');
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: 6 days after the choice: not yet; a first email from before it is not the round''s');
-- the edge, chosen 30 days ago: the newest first email on the latest day 10 business days back is stalled; one a day later is not
update outreach_gates set chosen_at = now() - interval '30 days' where domain_id = pg_temp.id('t1') and gate = 2 and round = 1;
delete from messages where provider_id like 'first\_%';
create temp table edge as
  select max(d)::date as d from generate_series((select today from fx) - 40, (select today from fx), interval '1 day') d
  where private.add_business_days(d::date, 10) <= (select today from fx);
select pg_temp.first_email(now() - ((select d from edge) + time '12:00') at time zone 'America/New_York');
select private.health_check();
select ok(pg_temp.stalled() is not null, 'C262: no first email for exactly 10 business days: stalled');
delete from messages where provider_id like 'first\_%';
select pg_temp.first_email(now() - ((select d from edge) + 1 + time '12:00') at time zone 'America/New_York');
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: a day later: not yet');
-- the round decided, or the domain retired: no problem
delete from messages where provider_id like 'first\_%';
select private.health_check();
select ok(pg_temp.stalled() is not null, 'C262: (stalled again)');
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at)
  select client_id, id, 2, 2, 'fail', '{"sends": 200}', now() from sender_domains where id = pg_temp.id('t1');
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: a round decided is no longer waiting');
delete from outreach_gates where domain_id = pg_temp.id('t1') and round = 2;
update clients set deleted_at = now() where id = (select a from fx);
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: an account in Deleted has no round to wait for');
update clients set deleted_at = null where id = (select a from fx);
update sender_domains set retired_at = now() where id = pg_temp.id('t1');
select private.health_check();
select is(pg_temp.stalled(), null, 'C262: a retired domain has no round to wait for');
-- R6f-3 (M3): a domain of 63 characters, its round chosen 30 days ago: the whole line, the domain whole, within 220 characters
insert into sender_domains (client_id, domain, records)
  select a, 'tampa-bay-plumbing-heating-and-cooling-services-company.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from fx;
insert into outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at, choice, chosen_by, chosen_at)
  select d.client_id, d.id, 2, 1, 'fail', '{"sends": 1000}', now() - interval '31 days', 'new_offer', '11111111-1111-1111-1111-111111111111', now() - interval '30 days'
  from sender_domains d where d.domain like 'tampa-bay-%';
select private.health_check();
select is((select words from health_problems h join sender_domains d on h.key = 'outreach_round_stalled:' || d.id
           where d.domain like 'tampa-bay-%' and h.resolved_at is null),
  'Gate 2 on tampa-bay-plumbing-heating-and-cooling-services-company.example: no first email in 10 business days.',
  'M3: a 63-character domain''s line is whole');

select * from finish();
rollback;

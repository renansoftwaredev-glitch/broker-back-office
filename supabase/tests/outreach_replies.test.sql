begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(152);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R6d-1 (lead engine spec rev 8 R6d "Reading"; Rulings EN463 (the R6c-4 contract); EN428 C29): what the outreach poll writes. A Gmail
-- bounce on the send it answers (bounced_at, bounce_code; the status never changes) with the address's suppression and client block; a reply
-- stored once with its mailbox and label; each label's blocks, the spam pause and message.replied; a person's label; Auto-pilot's outreach
-- handover; a reconnect keeps the history cursor.
-- Fixtures (superuser; rolled back): agency 1 is Trifecta's: client A, its own ai-agency account, and client X, not an own account. M owner,
-- S staff assigned to A, D admin. A's domain t1 with dana@t1 (mailbox 1) and priya@t1 (mailbox 2); X's x1 with dana@x1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
                                   ('55555555-5555-5555-5555-555555555555', 'admin')) v (u, r);
insert into packs (key, version, archetype, name, definition) values ('ai-agency', 1, 'consult', 'AI agency', '{}') on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version, timezone, created_at)
  select id, v.n, 'ai-agency', 1, 'America/New_York', now() - interval '1 day' from agencies, (values ('A'), ('X')) v (n);
insert into client_plans (client_id, internal) select id, name = 'A' from clients on conflict (client_id) do update set internal = excluded.internal;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update private.platform_settings set own_agency_id = (select id from agencies);
insert into sender_domains (client_id, domain, records)
  select c.id, v.d, '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}' from clients c join (values ('A', 't1.example'), ('X', 'x1.example')) v (n, d) on v.n = c.name;
insert into sender_mailboxes (client_id, domain_id, first_name, last_name, address, status, readable, cap_today, ramp_cap, connected_at, history_id)
  select d.client_id, d.id, v.f, 'Reyes', v.a, 'connected', true, 25, 25, '2026-09-01 14:00+00', '100' from sender_domains d join (values
    ('t1.example', 'Dana', 'dana@t1.example'), ('t1.example', 'Priya', 'priya@t1.example'), ('x1.example', 'Dana', 'dana@x1.example')) v (dn, f, a) on v.dn = d.domain;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'X') as x,
       (select id from sender_mailboxes where address = 'dana@t1.example') as b1, (select id from sender_mailboxes where address = 'priya@t1.example') as b2,
       (select id from sender_mailboxes where address = 'dana@x1.example') as bx;
grant select on fx to authenticated, service_role;
create temp table ids (k text primary key, id bigint);
grant all on ids to authenticated, service_role;
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
-- a contact of A (key p_k, address p_k@<p_domain>) with one outreach send from mailbox p_box, Gmail id 'g_<p_k>', status p_status
create function pg_temp.lead(p_k text, p_box bigint, p_status text default 'sent', p_domain text default 'harborair.example') returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into public.contacts (client_id, first_name, email, timezone) select a, p_k, p_k || '@' || p_domain, 'America/New_York' from fx returning id into v;
  insert into ids values (p_k, v);
  insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, address_source, created_at)
  select a, v, 'email', 'out', 'outreach', p_status, 'gmail', 'g_' || p_k, 'S', 'B', p_box, encode(sha256(convert_to(p_k, 'UTF8')), 'hex'), 'site', now() - interval '1 day' from fx
  returning id into v;
  insert into ids values (p_k || '_send', v);
  insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
  select sha256(convert_to('tok_' || p_k, 'UTF8')), a, v, private.email_hash(private.email_canonical(p_k || '@' || p_domain)) from fx;
  return v;
end $$;
create function pg_temp.send(p_k text) returns public.messages language sql as $$ select * from public.messages where id = pg_temp.id(p_k || '_send') $$;
create function pg_temp.blocks(p_address text) returns text[] language sql as $$
  select coalesce(array_agg(b.scope || ':' || b.source order by b.scope, b.source), '{}') from private.outreach_blocks b
  where b.kind = 'email' and b.value_sha256 = private.email_hash(p_address)
$$;
create function pg_temp.events(p_contact bigint) returns bigint language sql as $$
  select count(*) from private.automation_events e where e.kind = 'message.replied' and e.contact_id = p_contact and e.source = 'gmail'
$$;
-- the poll's two calls for a reply: stored, then labelled
create function pg_temp.reply(p_box bigint, p_from text, p_gmail text, p_label text, p_by text default 'rule', p_thread text default null) returns bigint language plpgsql as $$
declare v jsonb;
begin
  v := public.outreach_reply_record((select a from fx), p_box, jsonb_build_object('provider_id', p_gmail, 'thread_id', p_thread, 'from', p_from, 'subject', 'Re: S',
                                    'body', 'the new text', 'received_at', now() - interval '5 minutes'));
  if v is null then return null; end if;
  perform public.outreach_reply_settle((select a from fx), (v ->> 'message_id')::bigint, p_label, case when p_label is null then null else p_by end);
  return (v ->> 'message_id')::bigint;
end $$;

-- ---------------------------------------------------------------- catalog

select is(
  (select array_agg(p.proname || ':' || has_function_privilege('anon', p.oid, 'execute') || ',' || has_function_privilege('authenticated', p.oid, 'execute')
                    || ',' || has_function_privilege('service_role', p.oid, 'execute') || ',' || p.prosecdef || ',' || coalesce(p.proconfig @> array['search_path=""'], false)
                    order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('outreach_bounce_record', 'outreach_reply_record', 'outreach_reply_settle', 'outreach_reply_relabel', 'ai_reply_handover', 'sender_mailbox_connected', 'outreach_poll_due',
                       'outreach_poll_message_failed', 'outreach_poll_failed', 'outreach_stop_lift', 'outreach_link_thread', 'outreach_stop_blocks')),
  array['ai_reply_handover:false,false,true,true,true', 'outreach_bounce_record:false,false,true,true,true', 'outreach_link_thread:false,false,true,true,true',
        'outreach_poll_due:false,false,true,true,true', 'outreach_poll_failed:false,false,true,true,true', 'outreach_poll_message_failed:false,false,true,true,true',
        'outreach_reply_record:false,false,true,true,true', 'outreach_reply_relabel:false,true,false,true,true', 'outreach_reply_settle:false,false,true,true,true',
        'outreach_stop_blocks:false,true,false,true,true', 'outreach_stop_lift:false,true,false,true,true', 'sender_mailbox_connected:false,false,true,true,true'],
  'the poll''s three functions are the service role''s, a person''s label is a member''s; definers with an empty search path');
select is(
  (select array_agg(p.proname || ':' || has_function_privilege(r, p.oid, 'execute') order by p.proname, r)
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
   where p.pronamespace = 'private'::regnamespace and p.proname in ('outreach_answered_send', 'outreach_reply_effects', 'outreach_block_lift', 'outreach_stop_block')),
  array['outreach_answered_send:false', 'outreach_answered_send:false', 'outreach_answered_send:false', 'outreach_block_lift:false', 'outreach_block_lift:false',
        'outreach_block_lift:false', 'outreach_reply_effects:false', 'outreach_reply_effects:false', 'outreach_reply_effects:false',
        'outreach_stop_block:false', 'outreach_stop_block:false', 'outreach_stop_block:false'],
  'the private helpers are no role''s');

-- ---------------------------------------------------------------- bounces: on the send, never its status (EN463 D2)

select pg_temp.lead('hard', (select b1 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "Hard@HarborAir.example", "thread_id": null, "class": "hard"}'),
          true, 'a hard bounce (5.1.x, 5.2.1) is recorded on the send to that address (its address read in any case)');
reset role;
select is((select array[status, bounce_code] from pg_temp.send('hard')), array['sent', 'GMAIL_BOUNCED'], 'the send stays sent: GMAIL_BOUNCED, a hard bounce');
select ok((select bounced_at between now() - interval '1 minute' and now() from pg_temp.send('hard')), 'bounced_at is when it was read');
select is((select count(*) from private.email_suppressions where client_id = (select a from fx) and email_sha256 = private.email_hash('hard@harborair.example')),
          1::bigint, 'the address is suppressed (the gate''s EMAIL_BOUNCED for every purpose)');
select is(pg_temp.blocks('hard@harborair.example'), array['client:bounce'], 'and its client address block is written through the block writer');
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "hard@harborair.example", "class": "hard"}'), false,
          'the same bounce read again records nothing');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "hard@harborair.example", "class": "soft"}'), false,
          'a weaker reading later (soft, or a rejection) never replaces a hard bounce');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "hard@harborair.example", "class": "rejected"}'), false, 'nor a rejection');
reset role;
select is((select count(*) from private.email_suppressions where client_id = (select a from fx)), 1::bigint, 'and suppresses nothing again');

select pg_temp.lead('soft', (select b1 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "soft@harborair.example", "class": "soft"}'), true, 'a soft bounce is recorded');
reset role;
select is((select array[status, bounce_code] from pg_temp.send('soft')), array['sent', 'GMAIL_BOUNCED_SOFT'], 'as GMAIL_BOUNCED_SOFT on the send, which stays sent');
select is((select count(*) from private.email_suppressions where email_sha256 = private.email_hash('soft@harborair.example')), 0::bigint, 'a temporary bounce suppresses nothing');
select is(pg_temp.blocks('soft@harborair.example'), '{}'::text[], 'and blocks nothing');
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "soft@harborair.example", "class": "soft"}'), false, 'the same temporary bounce again: nothing');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "soft@harborair.example", "class": "hard"}'), true,
          'a hard bounce after a soft one is recorded');
reset role;
select is((select bounce_code from pg_temp.send('soft')), 'GMAIL_BOUNCED', 'the send''s bounce becomes hard');
select is(pg_temp.blocks('soft@harborair.example'), array['client:bounce'], 'and the address is blocked');

select pg_temp.lead('thread', (select b1 from fx));
select pg_temp.lead('failed', (select b1 from fx), 'failed');
select pg_temp.lead('other', (select b2 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": null, "thread_id": "g_thread", "class": "hard"}'), true,
          'a bounce without its address is matched by Gmail''s thread');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "failed@harborair.example", "class": "hard"}'), false,
          'a send that failed never left, so nothing bounced');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "other@harborair.example", "class": "hard"}'), false,
          'a send of another mailbox is not this mailbox''s bounce');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "nobody@harborair.example", "class": "hard"}'), false, 'an address never emailed: nothing');
select throws_ok($$select outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "thread@harborair.example"}')$$, '22023', null,
                 'a bounce without its class (hard, rejected or soft) is refused');
select is(outreach_bounce_record((select x from fx), (select b1 from fx), '{"recipient": "thread@harborair.example", "class": "hard"}'), false,
          'another client''s call never reaches this account''s sends');
reset role;
select is((select bounce_code from pg_temp.send('thread')), 'GMAIL_BOUNCED', 'the thread''s send carries it');
select is((select bounced_at from pg_temp.send('other')), null, 'the other mailbox''s send is untouched');

-- the health job reads it as a hard bounce (R6c-4's signals)
select is((select (r.signals ->> 'bounces')::int from outreach_health_read(now(), (select a from fx)) r where r.mailbox_id = (select b1 from fx)), 3,
          'the mailbox''s signals count the three hard bounces');

-- ---------------------------------------------------------------- replies: stored once, matched by address then thread

select pg_temp.lead('stop', (select b1 from fx));
set local role service_role;
select is(outreach_reply_record((select a from fx), (select b1 from fx), '{"provider_id": "r_none", "from": "stranger@else.example", "thread_id": "t_none", "body": "hi"}'),
          null, 'mail that answers no send of the mailbox is not stored');
insert into ids select 'stop_reply', (outreach_reply_record((select a from fx), (select b1 from fx),
  jsonb_build_object('provider_id', 'r_stop', 'thread_id', 't1', 'from', 'Stop@harborair.example', 'subject', 'Re: S', 'body', 'remove me', 'received_at', now() - interval '2 hours')) ->> 'message_id')::bigint;
reset role;
select is((select array[contact_id::text, mailbox_id::text, direction, channel, status, provider, provider_id, body, reply_label, purpose]
           from messages where id = pg_temp.id('stop_reply')),
          array[pg_temp.id('stop')::text, (select b1 from fx)::text, 'in', 'email', 'received', 'gmail', 'r_stop', 'remove me', null, null],
          'a reply is the contact''s inbound email, with its mailbox, unlabelled until it is settled');
select is((select created_at from messages where id = pg_temp.id('stop_reply')), now() - interval '2 hours', 'at the time Gmail received it'); -- after the send (a day ago): the test's own clock, never a fixed day
set local role service_role;
select is(outreach_reply_record((select a from fx), (select b1 from fx), '{"provider_id": "r_stop", "from": "stop@harborair.example"}') ->> 'message_id',
          pg_temp.id('stop_reply')::text, 'the same reply read again is the stored one');
select is(outreach_reply_settle((select a from fx), pg_temp.id('stop_reply'), 'stop', 'rule'), 'stop', 'the stop words label it stop');
select is(outreach_reply_settle((select a from fx), pg_temp.id('stop_reply'), 'question', 'model'), 'stop', 'and a later label never replaces it');
select is(outreach_reply_record((select a from fx), (select b1 from fx), '{"provider_id": "r_stop", "from": "stop@harborair.example"}') ->> 'label', 'stop',
          'read again, it answers its label (no second model call)');
select throws_ok($$select outreach_reply_settle((select a from fx), pg_temp.id('stop_reply'), 'stop', null)$$, '22023', null, 'a label comes with who gave it');
select throws_ok($$select outreach_reply_settle((select x from fx), pg_temp.id('stop_reply'), null, null)$$, '42501', null, 'another client''s call reaches no reply');
reset role;
select is((select array[reply_label, label_by] from messages where id = pg_temp.id('stop_reply')), array['stop', 'rule'], 'stored: stop, by the rule');
select is(pg_temp.blocks('stop@harborair.example'), array['client:stop_reply'], 'stop blocks the address for the client before the next send');
select is(pg_temp.events(pg_temp.id('stop')), 1::bigint, 'message.replied is queued once (the sequence stops on a reply)');
select is((select count(*) from messages where provider_id = 'r_stop'), 1::bigint, 'and the reply is stored once');

-- a reply from another address in the thread of a send is that lead's
select pg_temp.lead('colleague', (select b2 from fx));
set local role service_role;
select is(pg_temp.reply((select b2 from fx), 'office@harborair.example', 'r_colleague', 'interested', 'model', 'g_colleague') is not null, true,
          'a reply from another address in the send''s own thread is matched by the thread');
reset role;
select is((select contact_id from messages where provider_id = 'r_colleague'), pg_temp.id('colleague'), 'to the lead''s contact');
select is(pg_temp.blocks('colleague@harborair.example'), '{}'::text[], 'interested blocks nothing');
select is(pg_temp.events(pg_temp.id('colleague')), 1::bigint, 'and ends the sequence');

-- ---------------------------------------------------------------- the other labels

select pg_temp.lead('spammy', (select b1 from fx));
select pg_temp.reply((select b1 from fx), 'spammy@harborair.example', 'r_spam', 'spam');
select is(pg_temp.blocks('spammy@harborair.example'), array['client:complaint', 'platform:complaint'], 'spam or abuse blocks the address for the client and the platform');
select is((select array[paused_kind, paused_reason] from sender_mailboxes where id = (select b1 from fx)), array['spam_reply', 'A reply called our email spam.'],
          'and pauses the mailbox in the health job''s words');
select ok((select paused_at is not null from sender_mailboxes where id = (select b1 from fx)), 'the pause trigger stamps when');
select is((select (r.signals ->> 'spam_replies')::int from outreach_health_read(now(), (select a from fx)) r where r.mailbox_id = (select b1 from fx)), 1,
          'the health job''s signals count the spam reply');
select pg_temp.lead('spammy2', (select b1 from fx));
select pg_temp.reply((select b1 from fx), 'spammy2@harborair.example', 'r_spam2', 'spam');
select is((select paused_reason from sender_mailboxes where id = (select b1 from fx)), 'A reply called our email spam.', 'a standing pause keeps its reason');
update sender_mailboxes set paused_reason = 'Six hard bounces.', paused_kind = 'bounces' where id = (select b2 from fx);
select pg_temp.lead('spammy3', (select b2 from fx));
select pg_temp.reply((select b2 from fx), 'spammy3@harborair.example', 'r_spam3', 'spam', 'model');
select is((select array[paused_kind, paused_reason] from sender_mailboxes where id = (select b2 from fx)), array['bounces', 'Six hard bounces.'],
          'a mailbox already paused keeps its first reason (a gate_stop pause is never replaced)');

select pg_temp.lead('nope', (select b1 from fx));
select pg_temp.reply((select b1 from fx), 'nope@harborair.example', 'r_nope', 'not_interested', 'model');
select is(pg_temp.blocks('nope@harborair.example'), array['client:not_interested'], 'not interested: never emailed again by any run of the account');

select pg_temp.lead('away', (select b1 from fx));
select pg_temp.reply((select b1 from fx), 'away@harborair.example', 'r_away', 'out_of_office', 'model');
select pg_temp.lead('robot', (select b1 from fx));
select pg_temp.reply((select b1 from fx), 'robot@harborair.example', 'r_robot', 'auto_reply', 'model');
select is(pg_temp.events(pg_temp.id('away')) + pg_temp.events(pg_temp.id('robot')), 0::bigint, 'an out-of-office or automatic answer is not a person''s reply: the sequence goes on');
select is(pg_temp.blocks('away@harborair.example') || pg_temp.blocks('robot@harborair.example'), '{}'::text[], 'and blocks nothing');

select pg_temp.lead('blank', (select b1 from fx));
insert into ids select 'blank_reply', pg_temp.reply((select b1 from fx), 'blank@harborair.example', 'r_blank', null);
select is((select array[reply_label, label_by] from messages where id = pg_temp.id('blank_reply')), array[null, null]::text[], 'no label from the rule or the model: a person labels it');
select is(pg_temp.events(pg_temp.id('blank')), 1::bigint, 'and it still ends the sequence');

-- ---------------------------------------------------------------- a person's label

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), pg_temp.id('blank_reply'), 'wants_time')$$, 'assigned staff label a reply');
select throws_ok($$select outreach_reply_relabel((select a from fx), pg_temp.id('blank_reply'), 'maybe')$$, '22023', null, 'only a label of the closed list');
select throws_ok($$select outreach_reply_relabel((select a from fx), pg_temp.id('stop_send'), 'stop')$$, 'OB050', null, 'a send is not a reply');
select throws_ok($$select outreach_reply_relabel((select x from fx), pg_temp.id('blank_reply'), 'stop')$$, '42501', null, 'an account they do not reach is refused');
reset role;
select is((select array[reply_label, label_by] from messages where id = pg_temp.id('blank_reply')), array['wants_time', 'person'], 'stored, by a person');
select is((select array[action, before ->> 'label', after ->> 'label'] from audit_log where object_id = pg_temp.id('blank_reply')::text),
          array['outreach.reply_labelled', null, 'wants_time'], 'audited with the labels only');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), pg_temp.id('blank_reply'), 'stop')$$, 'the owner labels it stop');
reset role;
select is(pg_temp.blocks('blank@harborair.example'), array['client:stop_reply'], 'a person''s stop blocks the address');
select is((select count(*) from audit_log where action = 'outreach.reply_labelled' and (before::text ~ '@' or after::text ~ '@')), 0::bigint, 'no address in any audit row');

-- X is not Trifecta's own account
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'X';
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select outreach_reply_relabel((select x from fx), pg_temp.id('blank_reply'), 'stop')$$, 'OB001', null, 'prospecting is Trifecta''s own account''s only');
reset role;

-- ---------------------------------------------------------------- Auto-pilot's handover; a reconnect keeps the cursor

-- the reply made its conversation (the messages trigger)
set local role service_role;
select lives_ok($$select ai_reply_handover((select a from fx), (select id from conversations where contact_id = pg_temp.id('colleague')), 'outreach', 'Reply to colleague', 'k1')$$,
                'Auto-pilot hands an outreach contact over');
reset role;
select is((select ai_pause from conversations where contact_id = pg_temp.id('colleague')), 'outreach', 'its conversation says why');

update sender_mailboxes set history_id = '777' where id = (select b2 from fx);
set local role service_role;
select public.sender_mailbox_connected((select a from fx), (select b2 from fx), 'priya@t1.example', '900', null, 'refresh-token');
reset role;
select is((select history_id from sender_mailboxes where id = (select b2 from fx)), '777', 'a reconnect keeps the cursor, so what came meanwhile is read');
insert into sender_mailboxes (client_id, domain_id, first_name, last_name) select a, (select id from sender_domains where domain = 't1.example'), 'Jo', 'Hale' from fx;
set local role service_role;
select public.sender_mailbox_connected((select a from fx), (select max(id) from sender_mailboxes), 'jo@t1.example', '900', null, 'refresh-token');
reset role;
select is((select history_id from sender_mailboxes where address = 'jo@t1.example'), '900', 'a first connect starts at Gmail''s cursor');

-- ---------------------------------------------------------------- the poll's list

update sender_mailboxes set last_poll_at = now() - interval '10 minutes' where client_id in (select a from fx union select x from fx);
update sender_mailboxes set last_poll_at = now() - interval '4 minutes' where id = (select b2 from fx);
update sender_mailboxes set last_poll_at = now() where address = 'jo@t1.example';
set local role service_role;
select is((select array_agg(mailbox_id order by mailbox_id) from outreach_poll_due(now())), array[(select b1 from fx)],
          'the poll reads the own account''s connected, readable mailboxes not read for 4.5 minutes; never another account''s');
reset role;
update sender_mailboxes set readable = false, poll_leased_until = null where id = (select b1 from fx); -- (its claim let go: only readable decides)
set local role service_role;
select is((select count(*) from outreach_poll_due(now())), 0::bigint, 'a mailbox it cannot read waits for its reconnect');
reset role;

-- ================================================================ fix round 1 (Ruling EN468)

-- ---------------------------------------------------------------- Y2 + Y3 + Q1: the class decides what a bounce writes

update sender_mailboxes set readable = true, last_poll_at = now() - interval '10 minutes', poll_leased_until = null where id = (select b1 from fx);
select pg_temp.lead('policy', (select b1 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "policy@harborair.example", "class": "rejected"}'), true,
          'a policy rejection (5.7.x) is recorded on the send');
reset role;
select is((select array[status, bounce_code] from pg_temp.send('policy')), array['sent', 'GMAIL_REJECTED'], 'as GMAIL_REJECTED; the send stays sent');
select is((select count(*) from private.email_suppressions where email_sha256 = private.email_hash('policy@harborair.example')), 0::bigint,
          'a rejection is about our mail, not the address: nothing is suppressed');
select is(pg_temp.blocks('policy@harborair.example'), '{}'::text[], 'and nothing is blocked');
select is((select (r.signals ->> 'bounces')::int from outreach_health_read(now(), (select a from fx)) r where r.mailbox_id = (select b1 from fx)), 4,
          'the mailbox''s signals count a rejection like a hard bounce');
set local role service_role;
select throws_ok($$select outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "policy@harborair.example", "class": "permanent"}')$$, '22023', null,
                 'only hard, rejected or soft');
reset role;

-- 3 soft bounces of the same address within 30 days are a hard one
select pg_temp.lead('flaky', (select b1 from fx));
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at, bounced_at, bounce_code)
  select a, pg_temp.id('flaky'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_flaky_' || g, 'S', 'B', (select b1 from fx),
         encode(sha256(convert_to('flaky' || g, 'UTF8')), 'hex'), now() - interval '20 days' + g * interval '1 day', now() - interval '20 days' + g * interval '1 day', 'GMAIL_BOUNCED_SOFT'
  from fx, generate_series(1, 2) g;
insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
  select sha256(convert_to('tok_flaky_' || m.id, 'UTF8')), m.client_id, m.id, private.email_hash('flaky@harborair.example') from messages m where m.provider_id like 'g_flaky_%';
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "flaky@harborair.example", "class": "soft"}'), true, 'a third soft bounce in 30 days');
reset role;
select is((select bounce_code from pg_temp.send('flaky')), 'GMAIL_BOUNCED', 'is recorded as hard');
select is(pg_temp.blocks('flaky@harborair.example'), array['client:bounce'], 'and blocks the address, with its suppression');
update messages set bounced_at = now() - interval '40 days' where provider_id = 'g_flaky_1';
select pg_temp.lead('flaky2', (select b1 from fx));
update messages set bounced_at = now() - interval '40 days', bounce_code = 'GMAIL_BOUNCED_SOFT' where provider_id = 'g_flaky2';
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at, bounced_at, bounce_code)
  select a, pg_temp.id('flaky2'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_flaky2_b', 'S', 'B', (select b1 from fx), encode(sha256(convert_to('flaky2b', 'UTF8')), 'hex'),
         now() - interval '2 hours', now() - interval '1 hour', 'GMAIL_BOUNCED_SOFT' from fx;
insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
  select sha256(convert_to('tok_flaky2_b', 'UTF8')), m.client_id, m.id, private.email_hash('flaky2@harborair.example') from messages m where m.provider_id = 'g_flaky2_b';
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
  select a, pg_temp.id('flaky2'), 'email', 'out', 'outreach', 'sent', 'gmail', 'g_flaky2_c', 'S', 'B', (select b1 from fx), encode(sha256(convert_to('flaky2c', 'UTF8')), 'hex'),
         now() - interval '1 minute' from fx;
insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
  select sha256(convert_to('tok_flaky2_c', 'UTF8')), m.client_id, m.id, private.email_hash('flaky2@harborair.example') from messages m where m.provider_id = 'g_flaky2_c';
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "flaky2@harborair.example", "thread_id": "g_flaky2_c", "class": "soft"}'), true,
          'a soft bounce with one other in the last 30 days (and one older)');
reset role;
select is((select bounce_code from messages where provider_id = 'g_flaky2_c'), 'GMAIL_BOUNCED_SOFT', 'stays soft: only 2 within 30 days');

-- review minors: the address the send went to (its link), never the contact's current address; the send before the mail
select pg_temp.lead('moved', (select b1 from fx));
update contacts set email = 'new-moved@harborair.example' where id = pg_temp.id('moved');
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": null, "thread_id": "g_moved", "class": "hard"}'), true,
          'a hard bounce matched by its thread');
reset role;
select is(array[(select count(*) from private.email_suppressions where email_sha256 = private.email_hash('moved@harborair.example')),
                (select count(*) from private.email_suppressions where email_sha256 = private.email_hash('new-moved@harborair.example'))],
          array[1, 0]::bigint[], 'suppresses the address the send went to, not the contact''s new one');
select is(pg_temp.blocks('moved@harborair.example') || pg_temp.blocks('new-moved@harborair.example'), array['client:bounce'], 'and blocks that address only');
select pg_temp.lead('early', (select b1 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), jsonb_build_object('recipient', 'early@harborair.example', 'class', 'hard',
                                 'received_at', now() - interval '2 days')), false, 'mail received before the send never answers it');
select is(outreach_reply_record((select a from fx), (select b1 from fx), jsonb_build_object('provider_id', 'r_early', 'from', 'early@harborair.example',
                                'received_at', now() - interval '2 days')), null, 'nor does a reply');
-- the send's own Gmail thread, stored when it went
select lives_ok($$select outreach_link_thread((select a from fx), 'tok_early', 'th_early_9')$$, 'the send records the thread Gmail put it in');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": null, "thread_id": "th_early_9", "class": "soft"}'), true,
          'and a bounce in that thread is matched to it');
select is(outreach_link_thread((select x from fx), 'tok_early', 'th_other'), false, 'another account''s call records nothing');
reset role;
select is((select bounce_code from pg_temp.send('early')), 'GMAIL_BOUNCED_SOFT', 'the early send carries the thread''s bounce');

-- ---------------------------------------------------------------- Y4: relabelling spam lifts the platform block it wrote

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), (select id from messages where provider_id = 'r_spam'), 'stop')$$, 'a spam reply relabelled stop');
reset role;
select is(pg_temp.blocks('spammy@harborair.example'), array['client:complaint', 'client:stop_reply'], 'its platform block is lifted; its client block stays (and stop writes its own)');
select is((select array[action, before ->> 'scope', before ->> 'source'] from audit_log where action = 'outreach.block_lifted'
           and object_id = (select id from messages where provider_id = 'r_spam')::text), array['outreach.block_lifted', 'platform', 'complaint'], 'and the lift is audited');
select is((select (r.signals ->> 'spam_replies')::int from outreach_health_read(now(), (select a from fx)) r where r.mailbox_id = (select b1 from fx)), 1,
          'the signals count what is still labelled spam (the other reply)');
select throws_ok($$delete from private.outreach_blocks where source = 'complaint'$$, '42501', null, 'blocks are never deleted any other way');
-- the platform block stays while another reply anywhere still says spam about the address (another account's, here)
insert into contacts (client_id, first_name, email) select x, 'twin', 'spammy2@harborair.example' from fx;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, mailbox_id, reply_label, label_by)
  select x, (select id from contacts where client_id = (select x from fx) and first_name = 'twin'), 'email', 'in', 'received', 'gmail', 'r_twin', 'spam', bx, 'spam', 'model' from fx;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), (select id from messages where provider_id = 'r_spam2'), 'not_interested')$$, 'a second spam reply relabelled');
reset role;
select is(pg_temp.blocks('spammy2@harborair.example'), array['client:complaint', 'client:not_interested', 'platform:complaint'], 'its platform block stays: another account''s reply still says spam');

-- ---------------------------------------------------------------- Y6 + Q2: an owner or admin lifts a stop the stop words wrote

select pg_temp.lead('falsestop', (select b1 from fx));
insert into ids select 'falsestop_reply', pg_temp.reply((select b1 from fx), 'falsestop@harborair.example', 'r_falsestop', 'stop', 'rule');
select is(pg_temp.blocks('falsestop@harborair.example'), array['client:stop_reply'], 'the stop words blocked the address');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('falsestop_reply'), 'interested')$$, 'CR007', null, 'staff cannot lift a block');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('falsestop_reply'), 'spam')$$, '22023', null, 'the reply''s new label is not stop or spam');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('blank_reply'), 'interested')$$, 'OB051', null,
                 'only a stop the stop words wrote (a person''s stop stays)');
select lives_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('falsestop_reply'), 'interested')$$, 'an admin lifts it with the reply''s real label');
reset role;
select is(pg_temp.blocks('falsestop@harborair.example'), '{}'::text[], 'the address may be emailed again');
select is((select array[reply_label, label_by] from messages where id = pg_temp.id('falsestop_reply')), array['interested', 'person'], 'the reply has the person''s label');
select is((select array[before ->> 'label', after ->> 'label'] from audit_log where action = 'outreach.stop_lifted' and object_id = pg_temp.id('falsestop_reply')::text),
          array['stop', 'interested'], 'audited');
-- a rule stop a staff member relabelled first can still be lifted by an admin (the label history says the rule wrote it)
select pg_temp.lead('falsestop2', (select b1 from fx));
insert into ids select 'falsestop2_reply', pg_temp.reply((select b1 from fx), 'falsestop2@harborair.example', 'r_falsestop2', 'stop', 'rule');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), pg_temp.id('falsestop2_reply'), 'wants_time')$$, 'staff relabel a rule stop');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('falsestop2_reply'), 'wants_time')$$, 'the owner still lifts its block');
reset role;
select is(pg_temp.blocks('falsestop2@harborair.example'), '{}'::text[], 'lifted');

-- ---------------------------------------------------------------- Y5: the poll claims each mailbox

update sender_mailboxes set readable = true, last_poll_at = now() - interval '10 minutes', poll_leased_until = null, backlog_pending = false where id = (select b1 from fx);
set local role service_role;
select is((select count(*) from outreach_poll_due(now()) d where d.mailbox_id = (select b1 from fx)), 1::bigint, 'the first run claims the mailbox');
select is((select count(*) from outreach_poll_due(now()) d where d.mailbox_id = (select b1 from fx)), 0::bigint, 'an overlapping run does not read it too');
reset role;
select ok((select poll_leased_until > now() from sender_mailboxes where id = (select b1 from fx)), 'the claim holds a lease');

-- ---------------------------------------------------------------- Y1: a message that always fails, a mailbox whose poll keeps failing

set local role service_role;
select is(outreach_poll_message_failed((select a from fx), (select b1 from fx), 'gm_bad', 'DB_22P05'), false, 'a message fails once: the cursor stays');
select is(outreach_poll_message_failed((select a from fx), (select b1 from fx), 'gm_bad', 'DB_22P05'), false, 'twice: still');
select is(outreach_poll_message_failed((select a from fx), (select b1 from fx), 'gm_bad', 'GMAIL_HTTP_500'), true, 'the third poll in a row passes over it');
select is(outreach_poll_message_failed((select a from fx), (select b1 from fx), 'gm_bad', 'GMAIL_HTTP_500'), true, 'and it stays passed over');
reset role;
select is((select array[failures::text, reason, (skipped_at is not null)::text] from private.outreach_poll_failures where gmail_id = 'gm_bad'),
          array['3', 'GMAIL_HTTP_500', 'true'], 'recorded with its Gmail id and reason (no content)');
select private.health_check();
select ok((select words ~ 'dana@t1.example' from health_problems where key = 'outreach_skipped:' || (select b1 from fx) and resolved_at is null),
          'a Health problem names the mailbox');
set local role service_role;
select is(outreach_poll_failed((select a from fx), (select b1 from fx), 'GMAIL_HTTP_500'), false, 'a poll fails: the mailbox is still read');
reset role;
select is((select array[(poll_failing_since is not null)::text, readable::text, (poll_leased_until is null)::text] from sender_mailboxes where id = (select b1 from fx)),
          array['true', 'true', 'true'], 'failing since now, its lease let go for the next minute');
update sender_mailboxes set poll_failing_since = now() - interval '31 minutes' where id = (select b1 from fx);
set local role service_role;
select is(outreach_poll_failed((select a from fx), (select b1 from fx), 'GMAIL_HTTP_500'), true, '30 minutes of failed polls: the mailbox is held from sending (the gate''s OB015)');
reset role;
select is((select array[readable::text, (poll_failing_since is not null)::text] from sender_mailboxes where id = (select b1 from fx)), array['true', 'true'],
          'fix round 2 (EN470 Z6): still readable, so the poll keeps trying and a poll that works lets it send again');
set local role service_role;
select is((select count(*) from outreach_poll_due(now()) d where d.mailbox_id = (select b1 from fx)), 1::bigint, 'and it stays on the poll''s list');
reset role;

-- ---------------------------------------------------------------- Y11: a reconnect reads its backlog before sending resumes

update sender_mailboxes set history_id = '555', last_poll_at = now() - interval '1 hour', poll_failing_since = now() - interval '1 hour' where id = (select b1 from fx);
set local role service_role;
select public.sender_mailbox_connected((select a from fx), (select b1 from fx), 'dana@t1.example', '900', null, 'refresh-token');
reset role;
select is((select array[history_id, (last_poll_at is null)::text, backlog_pending::text, (poll_failing_since is null)::text] from sender_mailboxes where id = (select b1 from fx)),
          array['555', 'true', 'true', 'true'], 'a reconnect keeps the cursor, is due at once, and holds sending until its backlog is read');
select is((select backlog_pending from sender_mailboxes where address = 'jo@t1.example'), false, 'a first connect has no backlog');

-- ================================================================ fix round 2 (Ruling EN470)

-- ---------------------------------------------------------------- Z1: a lift never removes another request to stop

-- each request keeps its own block (one per source): a rule stop, then the address's own unsubscribe link
select pg_temp.lead('linkstop', (select b1 from fx));
insert into ids select 'linkstop_reply', pg_temp.reply((select b1 from fx), 'linkstop@harborair.example', 'r_linkstop', 'stop', 'rule');
insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
  select sha256(convert_to(rpad('linkstop', 43, 'x'), 'UTF8')), a, pg_temp.id('linkstop_send'), private.email_hash('linkstop@harborair.example') from fx;
select outreach_unsubscribe(rpad('linkstop', 43, 'x'));
select is(pg_temp.blocks('linkstop@harborair.example'), array['client:stop_reply', 'client:unsubscribe'], 'a rule stop, then the email''s own link: each keeps its block');
-- a rule stop, then Do not contact; an erasure; another reply asking to stop; another reply saying not interested
select pg_temp.lead('dncstop', (select b1 from fx));
insert into ids select 'dncstop_reply', pg_temp.reply((select b1 from fx), 'dncstop@harborair.example', 'r_dncstop', 'stop', 'rule');
select private.outreach_block_write('client', (select a from fx), 'email', 'dncstop@harborair.example', 'manual');
select pg_temp.lead('erasestop', (select b1 from fx));
insert into ids select 'erasestop_reply', pg_temp.reply((select b1 from fx), 'erasestop@harborair.example', 'r_erasestop', 'stop', 'rule');
select private.outreach_block_write('platform', null, 'email', 'erasestop@harborair.example', 'erasure');
select pg_temp.lead('twostop', (select b1 from fx));
insert into ids select 'twostop_reply', pg_temp.reply((select b1 from fx), 'twostop@harborair.example', 'r_twostop', 'stop', 'rule');
select pg_temp.reply((select b1 from fx), 'twostop@harborair.example', 'r_twostop2', 'stop', 'model');
select pg_temp.lead('nopestop', (select b1 from fx));
insert into ids select 'nopestop_reply', pg_temp.reply((select b1 from fx), 'nopestop@harborair.example', 'r_nopestop', 'stop', 'rule');
update messages set reply_label = 'not_interested', label_by = 'person' where provider_id = 'r_nopestop'; -- (stands in for an older reply's label)
insert into ids select 'nopestop_reply2', pg_temp.reply((select b1 from fx), 'nopestop@harborair.example', 'r_nopestop2', 'stop', 'rule');
-- a link used before each request kept its own row (its block collided with the stop's): the link's use still counts
select pg_temp.lead('oldlink', (select b1 from fx));
insert into ids select 'oldlink_reply', pg_temp.reply((select b1 from fx), 'oldlink@harborair.example', 'r_oldlink', 'stop', 'rule');
update private.outreach_links set unsubscribed_at = now() where message_id = pg_temp.id('oldlink_send');
-- a rule stop a person relabelled, then labelled stop again
select pg_temp.lead('againstop', (select b1 from fx));
insert into ids select 'againstop_reply', pg_temp.reply((select b1 from fx), 'againstop@harborair.example', 'r_againstop', 'stop', 'rule');
-- a rule stop a person relabelled, nothing else asking for its block (the board's lift, Z7)
select pg_temp.lead('relabelstop', (select b1 from fx));
insert into ids select 'relabelstop_reply', pg_temp.reply((select b1 from fx), 'relabelstop@harborair.example', 'r_relabelstop', 'stop', 'rule');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), pg_temp.id('againstop_reply'), 'interested'), outreach_reply_relabel((select a from fx), pg_temp.id('againstop_reply'), 'stop'),
                         outreach_reply_relabel((select a from fx), pg_temp.id('relabelstop_reply'), 'not_now')$$,
                'staff relabel two rule stops; one of them is labelled stop again');
-- Z7: the board reads every reply whose stop-word block stands, and whether it may be lifted; EN472 W3: and what else keeps it (another
-- block's source, the used link, or another reply)
select is((select array_agg(i.k || ':' || s.liftable || ':' || coalesce(s.kept_by, '') order by i.k) from outreach_stop_blocks((select a from fx)) s join ids i on i.id = s.message_id
           where i.k in ('linkstop_reply', 'dncstop_reply', 'erasestop_reply', 'twostop_reply', 'nopestop_reply2', 'againstop_reply', 'relabelstop_reply', 'falsestop_reply',
                         'falsestop2_reply', 'oldlink_reply')),
          array['dncstop_reply:false:manual', 'erasestop_reply:false:erasure', 'linkstop_reply:false:unsubscribe', 'nopestop_reply2:false:reply', 'oldlink_reply:false:link',
                'relabelstop_reply:true:', 'twostop_reply:false:reply'],
          'Z7: the board reads each reply whose stop-word block stands (relabelled or not), whether it may be lifted and what else keeps it; not one a person labelled stop again, nor a lifted one');
select throws_ok($$select outreach_stop_blocks((select x from fx))$$, 'OB001', null, 'Trifecta''s own account''s only');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('linkstop_reply'), 'interested')$$, 'OB051', null, 'Z1: refused while the address''s own unsubscribe link stands');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('dncstop_reply'), 'interested')$$, 'OB051', null, 'refused while Do not contact stands');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('erasestop_reply'), 'interested')$$, 'OB051', null, 'refused while an erasure stands');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('twostop_reply'), 'interested')$$, 'OB051', null, 'refused while another reply asked to stop');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('nopestop_reply2'), 'interested')$$, 'OB051', null, 'refused while another reply said not interested');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('oldlink_reply'), 'interested')$$, 'OB051', null, 'refused while a used link stands, block row or not');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('againstop_reply'), 'interested')$$, 'OB051', null, 'refused for a reply a person labelled stop again');
select throws_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('falsestop2_reply'), 'interested')$$, 'OB051', null, 'refused once its block is gone (lifted before)');
reset role;
select is(pg_temp.blocks('linkstop@harborair.example') || pg_temp.blocks('dncstop@harborair.example') || pg_temp.blocks('erasestop@harborair.example')
          || pg_temp.blocks('twostop@harborair.example') || pg_temp.blocks('againstop@harborair.example'),
          array['client:stop_reply', 'client:unsubscribe', 'client:manual', 'client:stop_reply', 'client:stop_reply', 'platform:erasure', 'client:stop_reply', 'client:stop_reply'],
          'every block stays');
select is((select array[reply_label, label_by] from messages where id = pg_temp.id('linkstop_reply')), array['stop', 'rule'], 'and a refused lift changes no label');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select lives_ok($$select outreach_stop_lift((select a from fx), pg_temp.id('relabelstop_reply'), 'not_now')$$, 'Z7: a relabelled rule stop with nothing else asking for its block is lifted');
reset role;
select is(pg_temp.blocks('relabelstop@harborair.example'), '{}'::text[], 'lifted');

-- relabelling spam keeps the platform block while an erasure of the address stands
select pg_temp.lead('spamerase', (select b1 from fx));
select pg_temp.reply((select b1 from fx), 'spamerase@harborair.example', 'r_spamerase', 'spam');
select private.outreach_block_write('platform', null, 'email', 'spamerase@harborair.example', 'erasure');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select lives_ok($$select outreach_reply_relabel((select a from fx), (select id from messages where provider_id = 'r_spamerase'), 'interested')$$, 'a spam reply relabelled interested');
reset role;
select is(pg_temp.blocks('spamerase@harborair.example'), array['client:complaint', 'platform:complaint', 'platform:erasure'], 'Z1: its platform block stays while an erasure stands');
select is((select count(*) from audit_log where action = 'outreach.block_lifted' and object_id = (select id from messages where provider_id = 'r_spamerase')::text), 0::bigint,
          'and no lift is audited');

-- ---------------------------------------------------------------- Z9: the passed-over message's Health words

select private.health_check();
select is((select array[words ~ 'was passed over on [A-Z][a-z]{2} [0-9]{1,2},', todo ~ 'read its mail from', todo ~ 'before then'] from health_problems
           where key = 'outreach_skipped:' || (select b1 from fx) and resolved_at is null), array[true, false, true],
          'Z9: the date is when the message was passed over, and the mail to read is what came before then');

-- ================================================================ before the merge gate (Ruling EN472)

-- ---------------------------------------------------------------- W2: the block check names a stable source

-- two blocks of one address written in one transaction (the same created_at): the lower id is named, whatever their order on disk
insert into private.outreach_blocks (id, scope, client_id, kind, value_sha256, source) overriding system value
  select 2000000000, 'client', a, 'email', private.email_hash('tie@harborair.example'), 'unsubscribe' from fx;
select private.outreach_block_write('client', (select a from fx), 'email', 'tie@harborair.example', 'manual');
select is(private.outreach_blocked((select a from fx), 'tie@harborair.example', null, null), 'manual', 'W2: a tie on created_at goes to the lower id, never to the order on disk');

-- ---------------------------------------------------------------- W3: a hold that lasts more than 2 hours is a Health problem

update sender_mailboxes set backlog_pending = true where id = (select b2 from fx);
select ok((select backlog_since > now() - interval '1 minute' from sender_mailboxes where id = (select b2 from fx)), 'W3: a backlog hold records when it started');
update sender_mailboxes set backlog_pending = true where id = (select b2 from fx);
update sender_mailboxes set backlog_since = now() - interval '3 hours' where id = (select b2 from fx);
update sender_mailboxes set backlog_pending = true where id = (select b2 from fx);
select ok((select backlog_since < now() - interval '2 hours' from sender_mailboxes where id = (select b2 from fx)), 'and a hold set again keeps its start');
update sender_mailboxes set readable = true, poll_failing_since = now() - interval '3 hours', backlog_pending = false where id = (select b1 from fx);
select private.health_check();
select is((select array_agg(h.words ~ v.address and h.words ~ v.why and h.todo ~ v.does order by v.address)
           from health_problems h join (values ((select b1 from fx), 'dana@t1.example', 'could not be read since', 'tries again every minute'),
                                               ((select b2 from fx), 'priya@t1.example', 'still reading the mail it missed', 'reads the missed mail')) v (id, address, why, does)
             on h.key = 'outreach_held:' || v.id and h.resolved_at is null),
          array[true, true], 'W3: a mailbox held more than 2 hours by failed polls, or by the mail it missed, is a Health problem naming it and why');
update sender_mailboxes set poll_failing_since = now() - interval '2 hours' where id = (select b1 from fx); -- held 1.5 hours
update sender_mailboxes set backlog_since = now() - interval '1 hour' where id = (select b2 from fx);
select private.health_check();
select is((select count(*) from health_problems where key in ('outreach_held:' || (select b1 from fx), 'outreach_held:' || (select b2 from fx)) and resolved_at is null), 0::bigint,
          'held less than 2 hours: no problem, and the earlier ones clear by themselves');
update sender_mailboxes set backlog_pending = false where id = (select b2 from fx);
select is((select backlog_since from sender_mailboxes where id = (select b2 from fx)), null, 'a backlog read ends its start');

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
select plan(70);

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
-- S staff assigned to A. A's domain t1 with dana@t1 (mailbox 1) and priya@t1 (mailbox 2); X's x1 with dana@x1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a, (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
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
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'aal', 'aal2')::text, true);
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
     and p.proname in ('outreach_bounce_record', 'outreach_reply_record', 'outreach_reply_settle', 'outreach_reply_relabel', 'ai_reply_handover', 'sender_mailbox_connected', 'outreach_poll_due')),
  array['ai_reply_handover:false,false,true,true,true', 'outreach_bounce_record:false,false,true,true,true', 'outreach_poll_due:false,false,true,true,true', 'outreach_reply_record:false,false,true,true,true',
        'outreach_reply_relabel:false,true,false,true,true', 'outreach_reply_settle:false,false,true,true,true', 'sender_mailbox_connected:false,false,true,true,true'],
  'the poll''s three functions are the service role''s, a person''s label is a member''s; definers with an empty search path');
select is(
  (select array_agg(p.proname || ':' || has_function_privilege(r, p.oid, 'execute') order by p.proname, r)
   from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
   where p.pronamespace = 'private'::regnamespace and p.proname in ('outreach_answered_send', 'outreach_reply_effects')),
  array['outreach_answered_send:false', 'outreach_answered_send:false', 'outreach_answered_send:false', 'outreach_reply_effects:false', 'outreach_reply_effects:false',
        'outreach_reply_effects:false'],
  'the private helpers are no role''s');

-- ---------------------------------------------------------------- bounces: on the send, never its status (EN463 D2)

select pg_temp.lead('hard', (select b1 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "Hard@HarborAir.example", "thread_id": null, "permanent": true}'),
          true, 'a permanent bounce is recorded on the send to that address (its address read in any case)');
reset role;
select is((select array[status, bounce_code] from pg_temp.send('hard')), array['sent', 'GMAIL_BOUNCED'], 'the send stays sent: GMAIL_BOUNCED, a hard bounce');
select ok((select bounced_at between now() - interval '1 minute' and now() from pg_temp.send('hard')), 'bounced_at is when it was read');
select is((select count(*) from private.email_suppressions where client_id = (select a from fx) and email_sha256 = private.email_hash('hard@harborair.example')),
          1::bigint, 'the address is suppressed (the gate''s EMAIL_BOUNCED for every purpose)');
select is(pg_temp.blocks('hard@harborair.example'), array['client:bounce'], 'and its client address block is written through the block writer');
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "hard@harborair.example", "permanent": true}'), false,
          'the same bounce read again records nothing');
reset role;
select is((select count(*) from private.email_suppressions where client_id = (select a from fx)), 1::bigint, 'and suppresses nothing again');

select pg_temp.lead('soft', (select b1 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "soft@harborair.example", "permanent": false}'), true, 'a temporary bounce is recorded');
reset role;
select is((select array[status, bounce_code] from pg_temp.send('soft')), array['sent', 'GMAIL_BOUNCED_SOFT'], 'as GMAIL_BOUNCED_SOFT on the send, which stays sent');
select is((select count(*) from private.email_suppressions where email_sha256 = private.email_hash('soft@harborair.example')), 0::bigint, 'a temporary bounce suppresses nothing');
select is(pg_temp.blocks('soft@harborair.example'), '{}'::text[], 'and blocks nothing');
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "soft@harborair.example", "permanent": false}'), false, 'the same temporary bounce again: nothing');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "soft@harborair.example", "permanent": true}'), true,
          'a permanent bounce after a temporary one is recorded');
reset role;
select is((select bounce_code from pg_temp.send('soft')), 'GMAIL_BOUNCED', 'the send''s bounce becomes hard');
select is(pg_temp.blocks('soft@harborair.example'), array['client:bounce'], 'and the address is blocked');

select pg_temp.lead('thread', (select b1 from fx));
select pg_temp.lead('failed', (select b1 from fx), 'failed');
select pg_temp.lead('other', (select b2 from fx));
set local role service_role;
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": null, "thread_id": "g_thread", "permanent": true}'), true,
          'a bounce without its address is matched by Gmail''s thread');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "failed@harborair.example", "permanent": true}'), false,
          'a send that failed never left, so nothing bounced');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "other@harborair.example", "permanent": true}'), false,
          'a send of another mailbox is not this mailbox''s bounce');
select is(outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "nobody@harborair.example", "permanent": true}'), false, 'an address never emailed: nothing');
select throws_ok($$select outreach_bounce_record((select a from fx), (select b1 from fx), '{"recipient": "thread@harborair.example"}')$$, '22023', null,
                 'a bounce without permanent true or false is refused');
select is(outreach_bounce_record((select x from fx), (select b1 from fx), '{"recipient": "thread@harborair.example", "permanent": true}'), false,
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
  '{"provider_id": "r_stop", "thread_id": "t1", "from": "Stop@harborair.example", "subject": "Re: S", "body": "remove me", "received_at": "2026-10-27T14:00:00Z"}') ->> 'message_id')::bigint;
reset role;
select is((select array[contact_id::text, mailbox_id::text, direction, channel, status, provider, provider_id, body, reply_label, purpose]
           from messages where id = pg_temp.id('stop_reply')),
          array[pg_temp.id('stop')::text, (select b1 from fx)::text, 'in', 'email', 'received', 'gmail', 'r_stop', 'remove me', null, null],
          'a reply is the contact''s inbound email, with its mailbox, unlabelled until it is settled');
select is((select created_at from messages where id = pg_temp.id('stop_reply')), '2026-10-27T14:00:00Z'::timestamptz, 'at the time Gmail received it');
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
update sender_mailboxes set readable = false where id = (select b1 from fx);
set local role service_role;
select is((select count(*) from outreach_poll_due(now())), 0::bigint, 'a mailbox it cannot read waits for its reconnect');
reset role;

select * from finish();
rollback;

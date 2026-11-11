begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(78);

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

-- Task R4a-1: the conversations inbox's data. Fixtures (superuser; rolled back at the end): agency-1 with its owner (m), staff assigned to
-- client A (s) and staff assigned to nothing (s2); agency-2's owner (m2) with client C. Client A has Ann (owned by m), Bo (owned by s) and
-- Cy (no owner, tagged vip); C has Dee, Eve (the backfill's second contact), Gus and Hal (the EN261 cases).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name) select a.id, v.c from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, last_name, phone, email, owner_user_id, tags)
  select c.id, v.f, v.l, v.p, v.e, v.o::uuid, v.t::text[] from clients c
  join (values ('A', 'Ann', 'Lee', '+13125550111', 'ann@example.com', '11111111-1111-1111-1111-111111111111', '{}'),
               ('A', 'Bo', 'Park', '+13125550112', null, '44444444-4444-4444-4444-444444444444', '{}'),
               ('A', 'Cy', 'Ruiz', '+13125550113', 'cy@example.com', null, '{vip}'),
               ('C', 'Dee', 'Fox', '+13125550114', null, null, '{}'), ('C', 'Eve', 'Hill', '+13125550115', null, null, '{}'),
               ('C', 'Gus', 'Ito', '+13125550116', null, null, '{}'), ('C', 'Hal', 'Jae', '+13125550117', null, null, '{}')) v (c, f, l, p, e, o, t)
    on v.c = c.name;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'Ann') as ann, (select id from contacts where first_name = 'Bo') as bo,
       (select id from contacts where first_name = 'Cy') as cy, (select id from contacts where first_name = 'Dee') as dee,
       (select id from contacts where first_name = 'Eve') as eve, (select id from contacts where first_name = 'Gus') as gus,
       (select id from contacts where first_name = 'Hal') as hal,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '55555555-5555-5555-5555-555555555555'::uuid as s2, '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

create function pg_temp.conv(p_contact bigint) returns conversations language sql as $$ select * from conversations where contact_id = p_contact $$;
-- a call as the voice route writes it: call_record, one write per callback
create function pg_temp.rec(p_sid text, p_call jsonb) returns bigint language sql as $$
  select public.call_record((select a from fx), jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid) || p_call);
$$;
grant execute on function pg_temp.rec(text, jsonb) to service_role;

-- ---------------------------------------------------------------- messages

set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, body, created_at)
  select a, ann, 'sms', 'out', 'transactional', 'sent', 'twilio', 'See you   Tuesday
at 3', now() - interval '3 hours' from fx;
reset role;
select results_eq($$select last_direction, last_channel, preview, unread, last_inbound_at from pg_temp.conv((select ann from fx))$$,
  $$values ('out', 'sms', 'See you Tuesday at 3', 0, null::timestamptz)$$, 'an outbound text starts the conversation: last_* move, unread stays 0');

update conversations set archived_at = now() where contact_id = (select ann from fx);
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select a, ann, 'sms', 'in', 'received', 'twilio', 'SM1', 'Yes, my SSN is 078-05-1120 ' || repeat('x', 200), now() - interval '2 hours' from fx;
reset role;
select results_eq($$select last_direction, unread, last_inbound_at = now() - interval '2 hours', archived_at is null, char_length(preview) from pg_temp.conv((select ann from fx))$$,
  $$values ('in', 1, true, true, 140)$$, 'an inbound text adds 1 to unread, sets last_inbound_at and clears archived_at; the preview is 140 characters at most');
select is((select left(preview, 32) from pg_temp.conv((select ann from fx))), 'Yes, my SSN is [number removed] ', 'the preview is the stored, masked body');

set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, subject, body, created_at)
  select a, ann, 'email', 'out', 'transactional', 'sent', 'resend', 'Your visit', '', now() - interval '1 hour' from fx;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select a, ann, 'sms', 'in', 'received', 'twilio', 'SM0', 'an older one', now() - interval '5 hours' from fx;
reset role;
select results_eq($$select last_direction, last_channel, preview, unread, last_at = now() - interval '1 hour', last_inbound_at = now() - interval '2 hours'
                    from pg_temp.conv((select ann from fx))$$,
  $$values ('out', 'email', 'Your visit', 2, true, true)$$,
  'an outbound email moves last_* only (an empty body shows the subject); an older inbound text still adds to unread but leaves last_* and last_inbound_at alone');

set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body) select a, null, 'sms', 'in', 'received', 'twilio', 'SMx', 'Hi' from fx;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, body)
  select a, null, 'email', 'out', 'internal', 'sent', 'resend', 'Daily summary' from fx;
reset role;
select is((select count(*) from conversations), 1::bigint, 'a message with no contact (a stranger''s text, a staff notice) makes no conversation');
-- a staff notice that names a contact is not part of the contact's conversation either
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, body) select a, ann, 'email', 'out', 'internal', 'sent', 'resend', 'Note about Ann' from fx;
reset role;
select results_eq($$select preview, unread, last_at = now() - interval '1 hour' from pg_temp.conv((select ann from fx))$$, $$values ('Your visit', 2, true)$$,
  'an internal message with a contact changes nothing in the conversation');
select is((pg_temp.conv((select ann from fx))).inbound_seq, 2::bigint, 'inbound_seq counts the two texts in, not the text and email out');

-- ---------------------------------------------------------------- calls

set local role service_role;
select pg_temp.rec('CA1', jsonb_build_object('direction', 'in', 'contact_id', (select bo from fx), 'started_at', now()));
reset role;
select results_eq($$select last_channel, last_direction, preview, unread from pg_temp.conv((select bo from fx))$$, $$values ('call', 'in', 'Call in progress', 0)$$,
  'a ringing call starts the conversation, with nothing unread yet');
set local role service_role;
select pg_temp.rec('CA1', '{"answered": false}');
reset role;
select results_eq($$select preview, unread, last_inbound_at is not null from pg_temp.conv((select bo from fx))$$, $$values ('Missed call', 1, true)$$,
  'a missed call adds 1 to unread and sets last_inbound_at');
set local role service_role;
select pg_temp.rec('CA1', '{"voicemail_ref": "RE1", "voicemail_seconds": 42}');
select pg_temp.rec('CA1', '{"duration_seconds": 50}');
reset role;
select results_eq($$select preview, unread from pg_temp.conv((select bo from fx))$$, $$values ('Voicemail, 0:42', 1)$$,
  'its voicemail changes the words, not the count: one call adds 1 once');

set local role service_role;
select pg_temp.rec('CA2', jsonb_build_object('direction', 'in', 'contact_id', (select cy from fx), 'answered', true, 'duration_seconds', 125));
select pg_temp.rec('CA3', jsonb_build_object('direction', 'in', 'answered', false));
reset role;
select results_eq($$select preview, unread from pg_temp.conv((select cy from fx))$$, $$values ('Call, 3 min', 0)$$, 'an answered call moves last_* only');
select is((select count(*) from conversations), 3::bigint, 'a call with no contact makes no conversation');

select is(array(select private.call_preview(jsonb_populate_record(null::calls, v.j)) from (values
    ('{"direction": "in"}'::jsonb, 1), ('{"direction": "in", "answered": false}', 2), ('{"direction": "out", "answered": false}', 3),
    ('{"direction": "in", "answered": false, "voicemail_ref": "RE", "voicemail_seconds": 5}', 4), ('{"direction": "in", "voicemail_ref": "RE", "voicemail_seconds": 605}', 5),
    ('{"direction": "in", "answered": true}', 6), ('{"direction": "in", "answered": true, "duration_seconds": 45}', 7),
    ('{"direction": "out", "answered": true, "duration_seconds": 60}', 8), ('{"direction": "in", "answered": true, "duration_seconds": 61}', 9)) v (j, n) order by n),
  array['Call in progress', 'Missed call', 'Call, no answer', 'Voicemail, 0:05', 'Voicemail, 10:05', 'Call, answered', 'Call, 45 sec', 'Call, 1 min', 'Call, 2 min'],
  'a call''s preview words (callPreview in src/lib/conversations/words.ts says the same)');

-- a later callback of an older call leaves a newer text's preview alone
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, body, created_at)
  select a, cy, 'sms', 'out', 'transactional', 'sent', 'twilio', 'Thanks for the call', now() + interval '1 minute' from fx;
select pg_temp.rec('CA2', '{"duration_seconds": 300}');
reset role;
select is((select preview from pg_temp.conv((select cy from fx))), 'Thanks for the call', 'a later write to an older call does not take the preview back');

-- ---------------------------------------------------------------- backfill

-- the trigger off, as before R4a-1: Dee's text and missed call are stored with no conversation
alter table messages disable trigger conversation_message;
alter table calls disable trigger conversation_call_insert;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select c, dee, 'sms', 'in', 'received', 'twilio', 'SMd', 'Are you open Saturday?', now() - interval '2 days' from fx;
insert into calls (client_id, contact_id, provider, provider_call_id, direction, answered, created_at)
  select c, dee, 'twilio', 'CAd', 'in', false, now() - interval '1 day' from fx;
insert into messages (client_id, contact_id, channel, direction, purpose, status, provider, body, created_at)
  select c, dee, 'sms', 'out', 'transactional', 'sent', 'twilio', 'Yes, 9 to 1 on Saturday.', now() - interval '12 hours' from fx;
-- a second contact of the same client, with an older inbound only: each contact's newest inbound is its own
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select c, eve, 'sms', 'in', 'received', 'twilio', 'SMe', 'Do you service boilers?', now() - interval '3 days' from fx;
alter table messages enable trigger conversation_message;
alter table calls enable trigger conversation_call_insert;
select is((select count(*) from conversations where contact_id = (select dee from fx)), 0::bigint, 'before the backfill Dee has no conversation');
select is(private.conversations_backfill(), 2, 'the backfill adds the two missing conversations');
select results_eq($$select last_channel, last_direction, preview, unread, last_inbound_at = now() - interval '1 day', last_at = now() - interval '12 hours'
                    from pg_temp.conv((select dee from fx))$$,
  $$values ('sms', 'out', 'Yes, 9 to 1 on Saturday.', 0, true, true)$$,
  'from the newest entry (our reply), with unread 0 and the newest inbound time (the missed call), not the newest entry''s');
select results_eq($$select last_inbound_at = now() - interval '3 days', unread, inbound_seq from pg_temp.conv((select eve from fx))$$, $$values (true, 0, 0::bigint)$$,
  'a second contact of the client keeps its own newest inbound (not the client''s), unread 0 and no inbound counted');
select is(private.conversations_backfill(), 0, 'run again, it adds nothing');
select is(array(select (pg_temp.conv(k)).unread from fx, unnest(array[ann, bo, cy, dee]) with ordinality u (k, n) order by n), array[2, 1, 0, 0],
  'and changes no count');

-- ---------------------------------------------------------------- who reads, who writes

set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from conversations), 3::bigint, 'the agency owner reads client A''s conversations');
select throws_ok($$update conversations set unread = 0$$, '42501', null, 'members never update conversations directly');
select throws_ok($$insert into conversations (client_id, contact_id, last_at, last_direction, last_channel) select a, ann, now(), 'in', 'sms' from fx$$,
  '42501', null, 'nor insert them');
select throws_ok($$delete from conversations$$, '42501', null, 'nor delete them');
select throws_ok($$select private.conversation_touch(1, 1, now(), 'in', 'sms', 'x', true)$$, '42501', null, 'nor reach the trigger''s upsert');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from conversations), 3::bigint, 'staff assigned to A read its conversations');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from conversations), 0::bigint, 'without MFA, none');
reset role;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from conversations), 0::bigint, 'staff not assigned to A read none');
select throws_ok($$select conversation_read((select id from conversations where contact_id = (select ann from fx)), 0)$$, 'CV001', null,
  'and cannot mark one read');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from conversations), 2::bigint, 'another agency reads only its own client''s');
reset role;

-- ---------------------------------------------------------------- read, unread, archive (no oracle)

create temp table ids as select (select id from conversations where contact_id = (select ann from fx)) as ann_c,
  (select id from conversations where contact_id = (select bo from fx)) as bo_c, (select id from conversations where contact_id = (select cy from fx)) as cy_c,
  (select id from conversations where contact_id = (select dee from fx)) as dee_c, (select max(id) + 1000 from conversations) as none;
grant select on ids to authenticated;

set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select conversation_read((select ann_c from ids), 0)$$, 'CV001', 'conversation not found', 'another client''s conversation: CV001');
select throws_ok($$select conversation_read((select none from ids), 0)$$, 'CV001', 'conversation not found', 'an id that does not exist: the same CV001');
select throws_ok($$select conversation_unread((select ann_c from ids))$$, 'CV001', 'conversation not found', 'mark unread refuses it the same way');
select throws_ok($$select conversation_unread((select none from ids))$$, 'CV001', 'conversation not found', '... an unknown id too');
select throws_ok($$select conversation_archive((select ann_c from ids), true)$$, 'CV001', 'conversation not found', 'archive refuses it the same way');
select throws_ok($$select conversation_archive((select none from ids), true)$$, 'CV001', 'conversation not found', '... an unknown id too');
reset role;
select is((select unread from conversations where id = (select ann_c from ids)), 2, 'and nothing changed');

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
-- Ruling EN261: a read clears only what the page showed; an inbound event counted after the page stays unread
select is(conversation_read((select ann_c from ids), (select inbound_seq - 1 from conversations where id = (select ann_c from ids))), 1,
  'a read from a page that showed one inbound event fewer returns 1');
select is((select unread from conversations where id = (select ann_c from ids)), 1, '... and keeps exactly that one unread');
select is(conversation_read((select ann_c from ids), (select inbound_seq from conversations where id = (select ann_c from ids))), 0,
  'staff on the client mark a conversation read, having seen every inbound event: it returns 0');
select is((select unread from conversations where id = (select ann_c from ids)), 0, '... unread is 0');
select lives_ok($$select conversation_unread((select ann_c from ids))$$, 'and mark it unread');
select is((select unread from conversations where id = (select ann_c from ids)), 1, '... unread is 1');
select is(conversation_read((select ann_c from ids), 0), 1, 'a read from a page that showed nothing never raises the count above what it is');
reset role;
update conversations set unread = 2 where id = (select bo_c from ids);
set local role authenticated;
select lives_ok($$select conversation_unread((select bo_c from ids))$$, 'mark unread on one already unread');
select is((select unread from conversations where id = (select bo_c from ids)), 2, '... keeps its count (2, not 1)');
select lives_ok($$select conversation_archive((select cy_c from ids), true)$$, 'archive Cy');
select lives_ok($$select conversation_archive((select cy_c from ids), false)$$, 'and bring Cy back');
select is((select archived_at from conversations where id = (select cy_c from ids)), null, '... not archived');
-- Mark unread on a conversation with no inbound event: opening it, having seen everything, clears it
select lives_ok($$select conversation_unread((select cy_c from ids))$$, 'mark Cy (no inbound event) unread');
select is(conversation_read((select cy_c from ids), (select inbound_seq from conversations where id = (select cy_c from ids))), 0, '... opening it clears it');

-- ---------------------------------------------------------------- stars

select lives_ok($$insert into conversation_stars (conversation_id) select bo_c from ids$$, 'a member stars a conversation they see');
select throws_ok($$insert into conversation_stars (user_id, conversation_id) select m, cy_c from fx, ids$$, '42501', null,
  'never for someone else');
select throws_ok($$insert into conversation_stars (conversation_id) select dee_c from ids$$, '42501', null,
  'never on a conversation they cannot see');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select lives_ok($$insert into conversation_stars (conversation_id) select cy_c from ids$$, 'the owner stars another');
select is((select array_agg(conversation_id) from conversation_stars), array[(select cy_c from ids)], 'each person reads only their own stars');
delete from conversation_stars where conversation_id = (select bo_c from ids);
reset role;
select is((select count(*) from conversation_stars where conversation_id = (select bo_c from ids) and user_id = (select s from fx)), 1::bigint,
  'and nobody deletes someone else''s');

-- ---------------------------------------------------------------- the list

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is(array(select first_name from conversation_list((select a from fx)))::text[], array['Cy', 'Bo', 'Ann'], 'all: newest first');
select is(array(select first_name from conversation_list((select a from fx), 'mine'))::text[], array['Bo'], 'mine: the contacts I own');
select is(array(select first_name from conversation_list((select a from fx), 'unassigned'))::text[], array['Cy'], 'unassigned: no owner');
select is(array(select first_name || ':' || starred from conversation_list((select a from fx), 'all', p_starred => true))::text[], array['Bo:true'],
  'starred: mine only (the owner''s star on Cy does not show)');
select is(array(select first_name from conversation_list((select a from fx), 'all', p_unread => true))::text[], array['Bo', 'Ann'], 'unread');
select is(array(select first_name from conversation_list((select a from fx), 'all', p_awaiting => true))::text[], array['Bo'], 'awaiting reply: last from them');
select is(array(select first_name from conversation_list((select a from fx), 'all', p_channel => 'email'))::text[], array['Ann'], 'by channel');
select is(array(select first_name from conversation_list((select a from fx), 'all', p_tag => 'vip'))::text[], array['Cy'], 'by tag');
select is(array(select first_name from conversation_list((select a from fx), 'all', p_q => 'park'))::text[]
          || array(select first_name from conversation_list((select a from fx), 'all', p_q => '(312) 555-0111'))::text[]
          || array(select first_name from conversation_list((select a from fx), 'all', p_q => 'cy@ex'))::text[]
          || array(select first_name from conversation_list((select a from fx), 'all', p_q => '%'))::text[],
  array['Bo', 'Ann', 'Cy'], 'search by name, phone or email; a wildcard is just a character');
select is(array(select first_name from conversation_list((select a from fx), 'all', p_limit => 2))::text[]
          || array(select first_name from conversation_list((select a from fx), 'all',
                     p_before => (select last_at from conversation_list((select a from fx), 'all', p_limit => 2) order by last_at limit 1),
                     p_before_id => (select id from conversation_list((select a from fx), 'all', p_limit => 2) order by last_at limit 1)))::text[],
  array['Cy', 'Bo', 'Ann'], 'a page of 2, then the next from its last row');
select is((select count(*) from conversation_list((select c from fx))), 0::bigint, 'another agency''s client lists nothing');
select is((select count(*) from conversation_list((select a from fx), 'bogus')), 0::bigint, 'an unknown tab lists nothing');
select lives_ok($$select conversation_archive((select ann_c from ids), true)$$, 'archive');
select is(array(select first_name from conversation_list((select a from fx)))::text[] || array(select first_name from conversation_list((select a from fx), 'archived'))::text[],
  array['Cy', 'Bo', 'Ann'], 'an archived conversation leaves All and shows under Archived only');
select is(conversation_counts((select a from fx)), '{"mine": 1, "unassigned": 0, "all": 1}'::jsonb, 'the unread counts per tab leave archived ones out');
reset role;

-- a new text from Ann brings her back
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body) select a, ann, 'sms', 'in', 'received', 'twilio', 'SM9', 'Hello?' from fx;
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(conversation_counts((select a from fx)), '{"mine": 1, "unassigned": 0, "all": 2}'::jsonb, 'an inbound text unarchives it and it counts again');
reset role;

-- ---------------------------------------------------------------- EN261: what lands between the page and the read stays unread

-- (a) Gus's call rings, he texts while it rings, the page renders (one inbound event), then the no-answer callback lands, then the read
set local role service_role;
select public.call_record(c, jsonb_build_object('provider', 'twilio', 'provider_call_id', 'CAgus', 'direction', 'in', 'contact_id', gus)) from fx;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body) select c, gus, 'sms', 'in', 'received', 'twilio', 'SMgus', 'Calling you now' from fx;
reset role;
create temp table page_gus as select id, inbound_seq from conversations where contact_id = (select gus from fx);
grant select on page_gus to authenticated;
set local role service_role;
select public.call_record(c, '{"provider": "twilio", "provider_call_id": "CAgus", "answered": false}') from fx;
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is(conversation_read((select id from page_gus), (select inbound_seq from page_gus)), 1,
  'a missed call whose callback lands after the page (dated at its ring, before the text) stays unread');
reset role;
select results_eq($$select unread, inbound_seq from pg_temp.conv((select gus from fx))$$, $$values (1, 2::bigint)$$, '... one unread of the two inbound events');

-- (b) Hal's text B is stored, the page renders, then text A, dated before B (its transaction began first and committed last), then the read
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select c, hal, 'sms', 'in', 'received', 'twilio', 'SMhalB', 'Second text', now() from fx;
reset role;
create temp table page_hal as select id, inbound_seq from conversations where contact_id = (select hal from fx);
grant select on page_hal to authenticated;
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, status, provider, provider_id, body, created_at)
  select c, hal, 'sms', 'in', 'received', 'twilio', 'SMhalA', 'First text', now() - interval '1 minute' from fx;
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is(conversation_read((select id from page_hal), (select inbound_seq from page_hal)), 1,
  'a text that commits after the page, dated before the one it showed, stays unread');
reset role;
select results_eq($$select unread, inbound_seq, last_inbound_at = now() from pg_temp.conv((select hal from fx))$$, $$values (1, 2::bigint, true)$$,
  '... one unread, though the newest inbound time did not move');

-- ---------------------------------------------------------------- the functions' security

-- the definers and the invokers, each postgres-owned with an empty search_path; read, unread, archive, the list and the counts for members
-- only (never anon); the private ones closed to every API role
select ok(
  (select count(*) filter (where p.prosecdef = (p.proname not in ('conversation_list', 'conversation_counts', 'conversation_preview', 'call_preview', 'conversations_backfill'))
                             and coalesce(p.proconfig @> array['search_path=""'], false) and pg_get_userbyid(p.proowner) = 'postgres') = 12
   from pg_proc p
   where p.oid in ('public.conversation_read(bigint,bigint)'::regprocedure, 'public.conversation_unread(bigint)'::regprocedure,
                   'public.conversation_archive(bigint,boolean)'::regprocedure, 'public.conversation_counts(bigint)'::regprocedure,
                   'public.conversation_list(bigint,text,boolean,boolean,boolean,text,text,text,timestamptz,bigint,int)'::regprocedure,
                   'private.conversation_touch(bigint,bigint,timestamptz,text,text,text,boolean)'::regprocedure, 'private.conversation_message()'::regprocedure,
                   'private.conversation_call()'::regprocedure, 'private.conversation_mine(bigint)'::regprocedure, 'private.conversations_backfill()'::regprocedure,
                   'private.conversation_preview(text,text)'::regprocedure, 'private.call_preview(public.calls)'::regprocedure))
  and not exists (select 1 from unnest(array['public.conversation_read(bigint,bigint)', 'public.conversation_unread(bigint)', 'public.conversation_archive(bigint,boolean)',
                                             'public.conversation_counts(bigint)', 'public.conversation_list(bigint,text,boolean,boolean,boolean,text,text,text,timestamptz,bigint,int)']) f (fn)
                  where not has_function_privilege('authenticated', f.fn, 'execute') or has_function_privilege('anon', f.fn, 'execute'))
  and not exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) r (role),
                                unnest(array['private.conversation_touch(bigint,bigint,timestamptz,text,text,text,boolean)', 'private.conversation_message()', 'private.conversation_call()',
                                             'private.conversation_mine(bigint)', 'private.conversations_backfill()', 'private.conversation_preview(text,text)',
                                             'private.call_preview(public.calls)']) f (fn)
                  where has_function_privilege(r.role, f.fn, 'execute')),
  'the conversations functions: definers and invokers as meant, each postgres-owned with an empty search_path; members run the public ones, anon none, and no API role the private ones');

select * from finish();
rollback;

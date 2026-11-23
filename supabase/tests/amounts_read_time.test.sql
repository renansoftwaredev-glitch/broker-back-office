begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(44);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C600 (rulings EN994, EN998): on our own agency's funding client a member without the money grant reads "[amount]" for each figure in a
-- stored message (message_texts), a conversation's preview (conversation_previews, conversation_list) and a search's snippet
-- (conversation_search_hits), and a search for the figure finds nothing; members read neither messages.subject, messages.body nor
-- conversations.preview from the tables. A member with the grant, the owner, our other clients and another agency's funding client read
-- the stored words.
-- Fixtures (superuser; rolled back): agency O (ours: owner M, staff S without the money grant, staff G with it), agency X (another: owner
-- N, staff T without the grant). OF funding, OC credit repair, OH hvac (all O); XF funding (X). One contact each, and the same two
-- messages: an invoice email out and a text in.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name, is_demo) values ('O', false), ('X', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values ('O', '11111111-1111-1111-1111-111111111111', 'owner'), ('O', '33333333-3333-3333-3333-333333333333', 'staff'),
    ('O', '44444444-4444-4444-4444-444444444444', 'staff'), ('X', '22222222-2222-2222-2222-222222222222', 'owner'), ('X', '55555555-5555-5555-5555-555555555555', 'staff')) v (a, u, r)
  on v.a = a.name;
insert into clients (agency_id, name, timezone, pack_key)
  select a.id, v.n, 'America/Chicago', v.p from agencies a join (values
    ('O', 'OF', 'funding'), ('O', 'OC', 'credit-repair'), ('O', 'OH', 'hvac'), ('X', 'XF', 'funding')) v (a, n, p) on v.a = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c join (values ('OF', '33333333-3333-3333-3333-333333333333'), ('OC', '33333333-3333-3333-3333-333333333333'),
    ('OH', '33333333-3333-3333-3333-333333333333'), ('OF', '44444444-4444-4444-4444-444444444444'), ('XF', '55555555-5555-5555-5555-555555555555')) v (n, u) on v.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', 'money' from clients where name = 'OF';
insert into contacts (client_id, first_name, phone) select id, 'Pat ' || name, '+1212555' || lpad(id::text, 4, '0') from clients;
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, created_at)
  select k.client_id, k.id, 'email', 'out', 'transactional', 'sent', 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due. Pay $400.00 now.', now() - interval '2 minutes'
  from contacts k;
insert into messages (client_id, contact_id, channel, direction, status, body, created_at)
  select k.client_id, k.id, 'sms', 'in', 'received', 'I can send 50 dollars today, room 101 at 3:30', now() - interval '1 minute' from contacts k;

create temp table fx as
select (select id from agencies where name = 'O') as o, (select id from clients where name = 'OF') as of_, (select id from clients where name = 'OC') as oc,
       (select id from clients where name = 'OH') as oh, (select id from clients where name = 'XF') as xf,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as n, '33333333-3333-3333-3333-333333333333'::uuid as s,
       '44444444-4444-4444-4444-444444444444'::uuid as g, '55555555-5555-5555-5555-555555555555'::uuid as t;
grant select on fx to authenticated, service_role;
update private.platform_settings set own_agency_id = (select o from fx) where id;
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(uuid) to authenticated;
-- what the caller reads of the client's messages (subject | body, oldest first), its conversation's preview, and a search's snippet
create function pg_temp.texts(p_client bigint) returns text[] language sql as $$
  select array_agg(coalesce(t.subject, '') || ' | ' || t.body order by t.id)
  from public.message_texts(p_client, array(select m.id from public.messages m where m.client_id = p_client)) t
$$;
create function pg_temp.preview(p_client bigint) returns text language sql as $$ select l.preview from public.conversation_list(p_client) l $$;
create function pg_temp.hit(p_client bigint, p_q text) returns text language sql as $$ select l.match from public.conversation_list(p_client, p_q => p_q) l $$;
grant execute on function pg_temp.texts(bigint), pg_temp.preview(bigint), pg_temp.hit(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the mask
select is(private.mask_amounts('Your invoice for $1,200.00 is due. Pay $400.00 now.'), 'Your invoice for [amount] is due. Pay [amount] now.', 'a figure with a $ becomes [amount]');
select is(array[private.mask_amounts('$ 50 now'), private.mask_amounts('50 dollars'), private.mask_amounts('1,200.00 USD'), private.mask_amounts('usd 75.10'),
                private.mask_amounts('€20 and £5'), private.mask_amounts('$50k'), private.mask_amounts('$1.5M back'), private.mask_amounts('$2 million total'),
                private.mask_amounts('two bucks, 3 bucks')],
  array['[amount] now', '[amount]', '[amount]', '[amount]', '[amount] and [amount]', '[amount]', '[amount] back', '[amount] total', '[amount], [amount]'],
  '... and each shape of AMOUNT in step.ts, taken whole (fix round 1: a figure in words too)');
select is(private.mask_amounts('Room 101 at 3:30, call 555-1234 on 5/1/2026'), 'Room 101 at 3:30, call 555-1234 on 5/1/2026', 'a bare number (a room, a time, a phone, a date) stays');
select is(private.mask_amounts(null), null, 'nothing stays nothing');

-- ---------------------------------------------------------------- the grants
select is(array[has_column_privilege('authenticated', 'public.messages', 'subject', 'select'), has_column_privilege('authenticated', 'public.messages', 'body', 'select'),
                has_column_privilege('authenticated', 'public.conversations', 'preview', 'select'), has_table_privilege('authenticated', 'public.messages', 'select'),
                has_table_privilege('authenticated', 'public.conversations', 'select')],
  array[false, false, false, false, false], 'members read no message subject or body and no conversation preview from the tables');
select is((select count(*)::int from information_schema.columns c
           where c.table_schema = 'public' and c.table_name in ('messages', 'conversations') and c.column_name not in ('subject', 'body', 'preview', 'amounts_kept')
             and not has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'select')),
  0, '... and every other column as before');
select is(array[has_table_privilege('service_role', 'public.messages', 'select'), has_table_privilege('service_role', 'public.conversations', 'select')],
  array[true, true], 'the service role reads them whole');
select is(array[has_function_privilege('authenticated', 'public.message_texts(bigint, bigint[])', 'execute'),
                has_function_privilege('authenticated', 'public.conversation_previews(bigint, bigint[])', 'execute'),
                has_function_privilege('anon', 'public.message_texts(bigint, bigint[])', 'execute'),
                has_function_privilege('anon', 'public.conversation_previews(bigint, bigint[])', 'execute'),
                has_function_privilege('authenticated', 'private.mask_amounts(text)', 'execute'),
                has_function_privilege('authenticated', 'private.money_reader(bigint)', 'execute'),
                has_function_privilege('service_role', 'private.money_reader(bigint)', 'execute')],
  array[true, true, false, false, false, false, false], 'members call the two readers; anon neither; the mask and its rule are no API role''s');
select is((select count(*)::int from pg_proc p where p.oid in ('public.message_texts(bigint, bigint[])'::regprocedure, 'public.conversation_previews(bigint, bigint[])'::regprocedure,
                                                              'public.conversation_search_hits(bigint, text, bigint[])'::regprocedure)
             and p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)), 3, 'the readers are definers with search_path ''''');

-- ---------------------------------------------------------------- staff without the money grant on our funding client
select pg_temp.as_user((select s from fx));
set local role authenticated;
select throws_ok($$select body from public.messages limit 1$$, '42501', null, 'a member''s select of a body is refused');
select throws_ok($$select preview from public.conversations limit 1$$, '42501', null, '... and of a preview');
select is((select count(*)::int from public.messages where client_id = (select of_ from fx)), 2, '... while the rest of the row reads as before');
select is(pg_temp.texts((select of_ from fx)),
  array['Invoice for [amount] | Your invoice for [amount] is due. Pay [amount] now.', ' | I can send [amount] today, room 101 at 3:30'],
  'staff without the money grant read [amount] in our funding client''s subjects and bodies');
select is(pg_temp.preview((select of_ from fx)), 'I can send [amount] today, room 101 at 3:30', '... and in its conversation''s preview');
select is((select array_agg(v.preview) from public.conversation_previews((select of_ from fx), array(select id from public.conversations where client_id = (select of_ from fx))) v),
  array['I can send [amount] today, room 101 at 3:30'], '... through conversation_previews too');
select is(pg_temp.hit((select of_ from fx), 'invoice'), 'Your invoice for [amount] is due. Pay [amount] now.', '... and in a search''s snippet');
select is(pg_temp.hit((select of_ from fx), '1,200.00'), null, '... and a search for the figure finds nothing');
select is((select count(*)::int from public.conversation_list((select of_ from fx), p_q => '1,200.00')), 0, '... not even the conversation');
select is((select count(*)::int from public.conversation_search_hits((select of_ from fx), '400.00')), 0, '... nor the search helper');
select is(pg_temp.texts((select oh from fx)),
  array['Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.', ' | I can send 50 dollars today, room 101 at 3:30'],
  'our hvac client reads as stored');
select is(pg_temp.preview((select oh from fx)), 'I can send 50 dollars today, room 101 at 3:30', '... its preview too');
select is(pg_temp.hit((select oh from fx), '1,200.00'), 'Your invoice for $1,200.00 is due. Pay $400.00 now.', '... and a search finds the figure');
select is(pg_temp.texts((select oc from fx)),
  array['Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.', ' | I can send 50 dollars today, room 101 at 3:30'],
  'our credit repair client reads as stored (its copies keep [amount] when they are sent)');
select is(pg_temp.texts((select xf from fx)), null, 'another agency''s client: nothing (not reached)');
select is((select count(*)::int from public.message_texts((select of_ from fx), array(select id from public.messages where client_id = (select xf from fx)))), 0,
  'ids of a client not asked for are left out');
select is((select count(*)::int from public.conversation_previews((select xf from fx), array(select id from public.conversations))), 0,
  '... and a client not reached reads no preview');
select throws_ok($$select * from public.message_texts((select of_ from fx), array(select generate_series(1, 1001)::bigint))$$, '22023', null,
  'at most 1,000 messages a call');
select throws_ok($$select * from public.conversation_previews((select of_ from fx), array(select generate_series(1, 1001)::bigint))$$, '22023', null,
  '... and 1,000 conversations');
select is((select count(*)::int from public.message_texts((select of_ from fx), '{}')), 0, 'no ids, no rows');
reset role;

-- ---------------------------------------------------------------- the money grant, the owner, another agency
select pg_temp.as_user((select g from fx));
set local role authenticated;
select is(pg_temp.texts((select of_ from fx)),
  array['Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.', ' | I can send 50 dollars today, room 101 at 3:30'],
  'staff with the money grant read our funding client''s figures');
select is(pg_temp.preview((select of_ from fx)), 'I can send 50 dollars today, room 101 at 3:30', '... its preview');
select is(pg_temp.hit((select of_ from fx), '1,200.00'), 'Your invoice for $1,200.00 is due. Pay $400.00 now.', '... and find the figure in a search');
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select is(pg_temp.texts((select of_ from fx)),
  array['Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.', ' | I can send 50 dollars today, room 101 at 3:30'],
  'the owner reads them');
select is(pg_temp.preview((select of_ from fx)), 'I can send 50 dollars today, room 101 at 3:30', '... and the preview');
reset role;
select pg_temp.as_user((select t from fx));
set local role authenticated;
select is(pg_temp.texts((select xf from fx)),
  array['Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.', ' | I can send 50 dollars today, room 101 at 3:30'],
  'another agency''s staff without the grant read its funding client as stored');
select is(pg_temp.preview((select xf from fx)), 'I can send 50 dollars today, room 101 at 3:30', '... and its preview');
select is(pg_temp.hit((select xf from fx), '1,200.00'), 'Your invoice for $1,200.00 is due. Pay $400.00 now.', '... and its search');
select is(pg_temp.texts((select of_ from fx)), null, '... and nothing of ours');
reset role;

-- ---------------------------------------------------------------- the grant taken away, the switch unset, no session
delete from client_grants where user_id = (select g from fx);
select pg_temp.as_user((select g from fx));
set local role authenticated;
select is((pg_temp.texts((select of_ from fx)))[1], 'Invoice for [amount] | Your invoice for [amount] is due. Pay [amount] now.', 'the grant taken away: [amount] at once');
reset role;
update private.platform_settings set own_agency_id = null where id;
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((pg_temp.texts((select of_ from fx)))[1], 'Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.',
  'with no own agency named, no client is ours: stored words (their copies are sent with [amount] then)');
select is(pg_temp.preview((select of_ from fx)), 'I can send 50 dollars today, room 101 at 3:30', '... the preview too');
reset role;
update private.platform_settings set own_agency_id = (select o from fx) where id;
select set_config('request.jwt.claims', json_build_object('sub', (select s from fx), 'session_id', (select s from fx), 'aal', 'aal1')::text, true);
set local role authenticated;
select is(pg_temp.texts((select of_ from fx)), null, 'without MFA (aal1) a member reaches no client, so reads nothing');
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$select * from public.message_texts(1, '{1}')$$, '42501', null, 'anon cannot call the reader');
reset role;
select is((select count(*)::int from public.message_texts((select of_ from fx), array(select id from public.messages))), 0,
  'no session (the superuser here, the service role in the app) reaches no client through it');

select * from finish();
rollback;

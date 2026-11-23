begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(47);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C600 fix round 1 (ruling EN999). H1: for a member who cannot see amounts a message matches only on its masked words, so a negative term
-- or an "or" never tells a hidden figure. L1/M3: the mask takes funding_offer_match's shapes. L2/M2: a cut preview never shows part of a
-- figure. L3: a row stored with a figure on our own funding client is flagged (amounts_kept), and stays masked when the switch is unset or
-- the client moves. L4: the auto-suggestion store refuses an amount on our own funding client (AR005).
-- Fixtures (superuser; rolled back): agency O (ours: owner M, staff S without the money grant, staff G with it), agency X (owner N, staff T
-- without it). OF funding, OH hvac (O); XF funding (X). Our agency is named before the messages are stored, so the store flags them.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name, is_demo) values ('O', false), ('X', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join (values ('O', '11111111-1111-1111-1111-111111111111', 'owner'), ('O', '33333333-3333-3333-3333-333333333333', 'staff'),
    ('O', '44444444-4444-4444-4444-444444444444', 'staff'), ('X', '22222222-2222-2222-2222-222222222222', 'owner'), ('X', '55555555-5555-5555-5555-555555555555', 'staff')) v (a, u, r)
  on v.a = a.name;
insert into clients (agency_id, name, timezone, pack_key)
  select a.id, v.n, 'America/Chicago', v.p from agencies a join (values ('O', 'OF', 'funding'), ('O', 'OH', 'hvac'), ('X', 'XF', 'funding')) v (a, n, p) on v.a = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c join (values ('OF', '33333333-3333-3333-3333-333333333333'), ('OH', '33333333-3333-3333-3333-333333333333'),
    ('OF', '44444444-4444-4444-4444-444444444444'), ('XF', '55555555-5555-5555-5555-555555555555')) v (n, u) on v.n = c.name;
insert into client_grants (client_id, user_id, kind) select id, '44444444-4444-4444-4444-444444444444', 'money' from clients where name = 'OF';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'O') where id;
-- per client: Ana (the invoice email and her text), Pay (one text with a figure), Cut (a long text whose preview is cut inside "50 dollars"),
-- Usd (one whose preview is cut inside "1,200.00 USD") and Plain (no figure)
insert into contacts (client_id, first_name, phone) select c.id, v.f, '+1212555' || lpad((c.id * 10 + v.k)::text, 4, '0')
  from clients c cross join (values ('Ana', 1), ('Pay', 2), ('Cut', 3), ('Usd', 4), ('Plain', 5)) v (f, k);
insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body, created_at)
  select k.client_id, k.id, 'email', 'out', 'transactional', 'sent', 'Invoice for $1,200.00', 'Your invoice for $1,200.00 is due. Pay $400.00 now.', now() - interval '2 minutes'
  from contacts k where k.first_name = 'Ana';
insert into messages (client_id, contact_id, channel, direction, status, body, created_at)
  select k.client_id, k.id, 'sms', 'in', 'received', case k.first_name
    when 'Ana' then 'I can send 50 dollars today'
    when 'Pay' then 'Pay $400.00 now please'
    when 'Cut' then repeat('x', 127) || ' send 50 dollars today'
    when 'Usd' then repeat('y', 130) || ' 1,200.00 USD today'
    else 'See you Friday at 3:30, room 101' end, now() - interval '1 minute'
  from contacts k;

create temp table fx as
select (select id from agencies where name = 'O') as o, (select id from agencies where name = 'X') as x,
       (select id from clients where name = 'OF') as of_, (select id from clients where name = 'OH') as oh, (select id from clients where name = 'XF') as xf,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as n, '33333333-3333-3333-3333-333333333333'::uuid as s,
       '44444444-4444-4444-4444-444444444444'::uuid as g, '55555555-5555-5555-5555-555555555555'::uuid as t;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(uuid) to authenticated;
-- a search's snippets (each contact's, by name) and how many contacts it finds
create function pg_temp.hits(p_client bigint, p_q text) returns text language sql as $$
  select coalesce(string_agg(k.first_name || ': ' || h.body, ' / ' order by k.first_name), '')
  from public.conversation_search_hits(p_client, p_q) h join public.contacts k on k.id = h.contact_id
$$;
create function pg_temp.found(p_client bigint, p_q text) returns int language sql as $$ select count(*)::int from public.conversation_search_hits(p_client, p_q) $$;
create function pg_temp.preview(p_client bigint, p_name text) returns text language sql as $$
  select l.preview from public.conversation_list(p_client) l where l.first_name = p_name
$$;
create function pg_temp.texts(p_client bigint) returns text[] language sql as $$
  select array_agg(coalesce(t.subject, '') || ' | ' || t.body order by t.id)
  from public.message_texts(p_client, array(select m.id from public.messages m join public.contacts k on k.id = m.contact_id where m.client_id = p_client and k.first_name = 'Ana')) t
$$;
grant execute on function pg_temp.hits(bigint, text), pg_temp.found(bigint, text), pg_temp.preview(bigint, text), pg_temp.texts(bigint) to authenticated;

-- ---------------------------------------------------------------- L1, M3: the shapes
select is(array[private.mask_amounts('$ 50 now'), private.mask_amounts('$  50'), private.mask_amounts('$.50'), private.mask_amounts('$ 5 000'),
                private.mask_amounts('5000$'), private.mask_amounts('5.000 EUR'), private.mask_amounts('EUR 5.000,00'), private.mask_amounts('USD  50000')],
  array['[amount] now', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]'],
  'a symbol or a code before or after the figure, with any spacing and European grouping');
select is(array[private.mask_amounts('50k'), private.mask_amounts('5 grand'), private.mask_amounts('50,000'), private.mask_amounts('50,000.00'),
                private.mask_amounts('50k dollars'), private.mask_amounts('50K USD'), private.mask_amounts('1.5 million dollars'), private.mask_amounts('50 thousand dollars'),
                private.mask_amounts('1.5k dollars'), private.mask_amounts('1.200.000 dollars'), private.mask_amounts('10 mil')],
  array['[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]'],
  'a multiplier before or without a currency word, and a bare grouped figure');
select is(array[private.mask_amounts('$5-10k'), private.mask_amounts('5 to 10k'), private.mask_amounts('$5 - $10'), private.mask_amounts('fifty thousand dollars'),
                private.mask_amounts('five grand'), private.mask_amounts('a hundred bucks'), private.mask_amounts('two bucks')],
  array['[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]', '[amount]'], 'a range whole, and a figure in words with a currency word or grand');
select is(array[private.mask_amounts('＄400.00'), private.mask_amounts(E'$4​00.00'), private.mask_amounts(E'I owe 5­k.')],
  array['[amount]', '[amount]', 'I owe [amount].'], 'NFKC first, and the invisible characters dropped');
select is(array[private.mask_amounts('Room 101 at 3:30, call 555-1234 on 5/1/2026'), private.mask_amounts('(312) 555-0142'), private.mask_amounts('3 trucks'),
                private.mask_amounts('1234 K Street'), private.mask_amounts('1234 Grand Avenue'), private.mask_amounts('100 Grand Ave'), private.mask_amounts('2026-11-22 10:30am'),
                private.mask_amounts('5 miles in 2 weeks'), private.mask_amounts('Suite 200'), private.mask_amounts('a few dollars'),
                private.mask_amounts('two thousand twenty-six'), private.mask_amounts('5km run'), private.mask_amounts('I have 5 kids'), private.mask_amounts('version 1.200.000')],
  array['Room 101 at 3:30, call 555-1234 on 5/1/2026', '(312) 555-0142', '3 trucks', '1234 K Street', '1234 Grand Avenue', '100 Grand Ave', '2026-11-22 10:30am',
        '5 miles in 2 weeks', 'Suite 200', 'a few dollars', 'two thousand twenty-six', '5km run', 'I have 5 kids', 'version 1.200.000'],
  'ordinary numbers stay: dates, times, phone numbers, counts, an address');
select is(private.mask_amounts(E'Café Ａ at 3pm'), E'Café Ａ at 3pm', 'a text with no figure comes back exactly as stored, unnormalized');

-- ---------------------------------------------------------------- L3: the flag
select is((select array_agg(k.first_name || '=' || m.amounts_kept order by k.first_name, m.id) from messages m join contacts k on k.id = m.contact_id where m.client_id = (select of_ from fx)),
  array['Ana=true', 'Ana=true', 'Cut=true', 'Pay=true', 'Plain=false', 'Usd=true'], 'our funding client''s rows with a figure are flagged as they are stored');
select is((select count(*)::int from messages where client_id in ((select oh from fx), (select xf from fx)) and amounts_kept), 0, '... no other client''s');
select is(has_column_privilege('authenticated', 'public.messages', 'amounts_kept', 'select'), false, 'members do not read the flag');
update messages set body = body || ' ' where client_id = (select of_ from fx) and contact_id = (select id from contacts where client_id = (select of_ from fx) and first_name = 'Pay');
update messages set amounts_kept = false where client_id = (select of_ from fx);
select is((select count(*)::int from messages where client_id = (select of_ from fx) and amounts_kept), 5, 'an update never clears it');

-- ---------------------------------------------------------------- H1: staff without the money grant
select pg_temp.as_user((select s from fx));
set local role authenticated;
select isnt(pg_temp.hits((select of_ from fx), 'invoice -400.00'), '', 'a search with a negative term finds the masked words');
select is(pg_temp.hits((select of_ from fx), 'invoice -400.00'), pg_temp.hits((select of_ from fx), 'invoice -300.00'), '... the same whatever figure is excluded');
select is(pg_temp.found((select of_ from fx), '-400.00'), pg_temp.found((select of_ from fx), '-300.00'), '... and a negative term alone finds as many');
select is(pg_temp.found((select of_ from fx), '-400.00'), 5, '... every conversation (no masked words hold 400.00)');
select is(pg_temp.found((select of_ from fx), 'pay -1 -2 -3 -4 -5'), pg_temp.found((select of_ from fx), 'pay -6 -7 -8 -9'), '... and many at once tell nothing');
select is(pg_temp.hits((select of_ from fx), 'amount or 400.00 or zz'), pg_temp.hits((select of_ from fx), 'amount or 300.00 or zz'), 'an "or" query tells nothing');
select is(pg_temp.found((select of_ from fx), 'zz or 400.00 or yy'), 0, '... and the figure alone in an "or" finds nothing');
select is(pg_temp.hits((select of_ from fx), 'invoice due'), 'Ana: Your invoice for [amount] is due. Pay [amount] now.', 'a plain search still finds the masked words');
select is(pg_temp.found((select of_ from fx), 'invoice 1,200.00'), 0, '... and none for the figure');
select is(array[pg_temp.hits((select oh from fx), 'invoice -400.00'), pg_temp.hits((select oh from fx), 'invoice -300.00')],
  array['', 'Ana: Your invoice for $1,200.00 is due. Pay $400.00 now.'], 'our hvac client: matched on the stored words, as before');
reset role;
select pg_temp.as_user((select g from fx));
set local role authenticated;
select is(array[pg_temp.hits((select of_ from fx), 'invoice -400.00'), pg_temp.hits((select of_ from fx), 'invoice -300.00')],
  array['', 'Ana: Your invoice for $1,200.00 is due. Pay $400.00 now.'], 'the money grant: matched on the stored words, as before');
select is(pg_temp.found((select of_ from fx), '-400.00'), 4, '... so a negative term leaves out the conversation whose only message holds the figure (Pay)');
reset role;
-- fix round 2 (EN1002): the masked words' own index replaced the narrowing (amounts_read_time_fix_2.test.sql)
select ok((select p.prosrc !~ 'querytree' and strpos(p.prosrc, 'private.mask_amounts(m.body)) @@ v_tsq') > 0
           from pg_proc p where p.oid = 'public.conversation_search_hits(bigint, text, bigint[])'::regprocedure),
  'a hidden caller''s search matches the masked words, with no narrowing by the stored ones');

-- ---------------------------------------------------------------- L2, M2: cut previews
select is((select preview from conversations c join contacts k on k.id = c.contact_id where k.client_id = (select of_ from fx) and k.first_name = 'Cut'),
  repeat('x', 127) || ' send 50 doll', 'the stored preview is cut inside the figure');
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is(pg_temp.preview((select of_ from fx), 'Cut'), repeat('x', 127) || ' send [amount', 'staff without the grant: the preview is cut from the masked words');
select is(pg_temp.preview((select of_ from fx), 'Usd'), repeat('y', 130) || ' [amount] ', '... "1,200.00 USD" too');
select is(pg_temp.preview((select of_ from fx), 'Plain'), 'See you Friday at 3:30, room 101', '... and a preview with no figure is as stored');
reset role;
select pg_temp.as_user((select g from fx));
set local role authenticated;
select is(pg_temp.preview((select of_ from fx), 'Cut'), repeat('x', 127) || ' send 50 doll', 'the money grant reads the stored preview');
reset role;

-- ---------------------------------------------------------------- L3: the switch unset, the client moved
update private.platform_settings set own_agency_id = null where id;
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is(pg_temp.texts((select of_ from fx)),
  array['Invoice for [amount] | Your invoice for [amount] is due. Pay [amount] now.', ' | I can send [amount] today'],
  'own agency unset: the flagged rows stay masked');
select is(pg_temp.preview((select of_ from fx), 'Ana'), 'I can send [amount] today', '... their preview too');
select is(pg_temp.found((select of_ from fx), 'invoice -400.00'), pg_temp.found((select of_ from fx), 'invoice -300.00'), '... and their search');
select is(pg_temp.preview((select of_ from fx), 'Plain'), 'See you Friday at 3:30, room 101', '... an unflagged row reads as stored');
reset role;
insert into messages (client_id, contact_id, channel, direction, status, body)
  select client_id, id, 'sms', 'in', 'received', 'Can I pay 75 dollars?' from contacts where client_id = (select of_ from fx) and first_name = 'Plain';
select is((select amounts_kept from messages where body = 'Can I pay 75 dollars?'), false, 'a row stored while no client is ours is not flagged');
update private.platform_settings set own_agency_id = (select o from fx) where id;
-- OF moves to agency X: T (X's staff, no grant) is assigned to it there
delete from client_assignments where client_id = (select of_ from fx);
update clients set agency_id = (select x from fx) where id = (select of_ from fx);
insert into client_assignments (agency_id, client_id, user_id) values ((select x from fx), (select of_ from fx), (select t from fx));
select is(private.own_funding_client((select of_ from fx)), false, 'moved to another agency, the client is no longer ours');
select pg_temp.as_user((select t from fx));
set local role authenticated;
select is(pg_temp.texts((select of_ from fx)),
  array['Invoice for [amount] | Your invoice for [amount] is due. Pay [amount] now.', ' | I can send [amount] today'],
  'its new agency''s staff without the grant read the flagged rows masked');
select is(pg_temp.preview((select of_ from fx), 'Ana'), 'I can send [amount] today', '... and the preview');
select is(pg_temp.hits((select of_ from fx), 'can -50'), pg_temp.hits((select of_ from fx), 'can -60'), '... and search them as masked');
reset role;
select pg_temp.as_user((select n from fx));
set local role authenticated;
select is(pg_temp.texts((select of_ from fx)),
  array['Invoice for $1,200.00 | Your invoice for $1,200.00 is due. Pay $400.00 now.', ' | I can send 50 dollars today'], 'its new owner reads the figures');
reset role;

-- ---------------------------------------------------------------- L4: the auto-suggestion store
delete from client_assignments where client_id = (select of_ from fx); -- back to our agency
update clients set agency_id = (select o from fx) where id = (select of_ from fx);
set local role service_role;
select throws_ok(format($$select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s limit 1), 'Sure, 50k works for us.', gen_random_uuid())$$,
                        (select of_ from fx), (select of_ from fx)), 'AR005', null, 'our funding client: a suggestion with 50k is refused');
select throws_ok(format($$select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s limit 1), 'We can do fifty thousand dollars.', gen_random_uuid())$$,
                        (select of_ from fx), (select of_ from fx)), 'AR005', null, '... with fifty thousand dollars');
select throws_ok(format($$select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s limit 1), 'Approved for 50K USD.', gen_random_uuid())$$,
                        (select of_ from fx), (select of_ from fx)), 'AR005', null, '... with 50K USD');
reset role;
select is((select count(*)::int from conversation_suggestions where client_id = (select of_ from fx)), 0, '... and none is stored');
set local role service_role;
select lives_ok(format($$select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s limit 1), 'See you Friday at 3:30.', gen_random_uuid())$$,
                       (select of_ from fx), (select of_ from fx)), 'a suggestion without an amount is stored');
select lives_ok(format($$select public.ai_suggestion_store(%s, (select id from public.conversations where client_id = %s limit 1), 'About 50k dollars of work.', gen_random_uuid())$$,
                       (select oh from fx), (select oh from fx)), 'another client''s store is unchanged');
reset role;
select is((select count(*)::int from conversation_suggestions where client_id in ((select of_ from fx), (select oh from fx))), 2, '... both stored');

-- ---------------------------------------------------------------- grants
select is(array[has_function_privilege('authenticated', 'private.money_reader(bigint)', 'execute'), has_function_privilege('service_role', 'private.money_reader(bigint)', 'execute'),
                has_function_privilege('authenticated', 'private.message_amounts_kept()', 'execute'), has_function_privilege('authenticated', 'private.mask_amounts(text)', 'execute'),
                has_function_privilege('authenticated', 'public.ai_suggestion_store(bigint, bigint, text, uuid, text)', 'execute')],
  array[false, false, false, false, false], 'the new helpers are no API role''s, and members still cannot store a suggestion');
select is((select count(*)::int from pg_proc where proname = 'amounts_hidden'), 0, 'the client-only rule is gone (the readers use the row''s flag too)');

select * from finish();
rollback;

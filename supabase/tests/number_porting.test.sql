begin;
create extension if not exists pgtap with schema extensions;
select plan(88);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration runs, manual use).
-- Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back. The delete sits in a guard
-- block that refuses to run outside this file's transaction.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task RXd-4 (spec rx-receptionist-spec.md revision 2.2, §2 row F2, §5 item 10, §17): the porting checklist ("Bring your own number"). Its
-- table (members read their clients' rows, only definers write it, the service role included), number_port_start and number_port_step_set
-- (owners and admins, aal2; never a funding or credit-repair client, PN002; nothing for a client in Deleted), the cancel step locked until
-- test calls pass (PN003, and test calls not undone under a done cancel, PN004), and every note stored masked: a PIN, a card, a tax id or any
-- run of 4 or more digits never reaches the table.
-- Fixtures (superuser; rolled back):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   U = staff of agency 1, assigned to nothing
-- O = owner of agency 2. Agency 1: A (no pack), F (funding pack), Z (put in Deleted later). Agency 2: C.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555'),
  ('33333333-3333-3333-3333-333333333333');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-2', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key, timezone)
  select a.id, v.c, v.p, 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null), ('agency-1', 'F', 'funding'), ('agency-1', 'Z', null), ('agency-2', 'C', null)) v (n, c, p) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f,
       (select id from clients where name = 'Z') as z, (select id from clients where name = 'C') as c;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","aal":"%s","role":"authenticated"}', p_user, p_aal), true);
  select set_config('role', 'authenticated', true);
$$;
create function pg_temp.as_m() returns void language sql as $$ select pg_temp.as_user('11111111-1111-1111-1111-111111111111') $$;
create function pg_temp.as_d() returns void language sql as $$ select pg_temp.as_user('22222222-2222-2222-2222-222222222222') $$;
create function pg_temp.as_s() returns void language sql as $$ select pg_temp.as_user('44444444-4444-4444-4444-444444444444') $$;
create function pg_temp.as_u() returns void language sql as $$ select pg_temp.as_user('55555555-5555-5555-5555-555555555555') $$;
create function pg_temp.as_o() returns void language sql as $$ select pg_temp.as_user('33333333-3333-3333-3333-333333333333') $$;
-- a step as it is stored: done or not, who marked it, its note
create function pg_temp.step(p_client bigint, p_number text, p_step text) returns text language sql as $$
  select format('%s|%s|%s', (done_at is not null)::text, coalesce(done_by::text, '-'), coalesce(note, '-'))
  from public.number_port_steps where client_id = p_client and number = p_number and step = p_step
$$;
create function pg_temp.note() returns text language sql as $$
  select note from public.number_port_steps where client_id = (select a from fx) and number = '+18135550142' and step = 'carrier'
$$;

-- ---------------------------------------------------------------- the table, its grants and its functions

select is(array[has_table_privilege('anon', 'public.number_port_steps', 'select'), has_table_privilege('authenticated', 'public.number_port_steps', 'select'),
                has_table_privilege('service_role', 'public.number_port_steps', 'select')],
          array[false, true, true], 'members and the service role read the checklists; anon nothing');
select is(array[has_table_privilege('authenticated', 'public.number_port_steps', 'insert'), has_table_privilege('authenticated', 'public.number_port_steps', 'update'),
                has_table_privilege('authenticated', 'public.number_port_steps', 'delete'), has_table_privilege('service_role', 'public.number_port_steps', 'insert'),
                has_table_privilege('service_role', 'public.number_port_steps', 'update'), has_table_privilege('service_role', 'public.number_port_steps', 'delete'),
                has_table_privilege('anon', 'public.number_port_steps', 'insert')],
          array[false, false, false, false, false, false, false], 'only definers write it, the service role included');
select ok((select relrowsecurity from pg_class where oid = 'public.number_port_steps'::regclass), 'row-level security is on');
select is((select array_agg(cmd::text) from pg_policies where tablename = 'number_port_steps'), array['SELECT'], 'its only policy reads');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.number_port_start(bigint, text)', 'public.number_port_step_set(bigint, text, text, boolean, text)',
                             'private.number_port_note(text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, false, false, false, true, false, false, true, false],
          'the note mask is no API role''s; start and step_set members'' only (each checks who they are)');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'number_port%'
             and (proowner <> 'postgres'::regrole or not coalesce(proconfig @> array['search_path=""'], false)
                  or (prosecdef <> (p.proname <> 'number_port_note')))),
          0::bigint, 'postgres-owned, an empty search_path; definers but the note mask');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'number_port%'),
          3::bigint, 'three functions, no overloads');

-- ---------------------------------------------------------------- start

select pg_temp.as_s();
select throws_ok($$select number_port_start((select a from fx), '+18135550142')$$, 'CR007', null, 'staff cannot start a checklist');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select number_port_start((select a from fx), '+18135550142')$$, '42501', null, 'the owner without MFA cannot start one');
select pg_temp.as_o();
select throws_ok($$select number_port_start((select a from fx), '+18135550142')$$, '42501', null, 'another agency''s owner cannot');
select pg_temp.as_m();
select throws_ok($$select number_port_start((select f from fx), '+18135550142')$$, 'PN002', null, 'a funding client has no checklist (it texts through another system)');
select throws_ok($$select number_port_start((select a from fx), '8135550142')$$, '22023', null, 'the number is E.164');
select throws_ok($$select number_port_start((select a from fx), null)$$, '22023', null, '... and given');
select lives_ok($$select number_port_start((select a from fx), '+18135550142')$$, 'the owner starts the checklist for a number');
reset role;
select is((select array_agg(step order by step) from number_port_steps where client_id = (select a from fx) and number = '+18135550142'),
          array['authorization', 'bill', 'bill_details', 'cancel', 'carrier', 'filed', 'forwarding', 'pin', 'port_date', 'test_calls'],
          '... with its ten steps');
select is((select count(*) from number_port_steps where client_id = (select a from fx) and done_at is null and done_by is null and note is null), 10::bigint,
          '... none done, no notes');
select pg_temp.as_m();
select lives_ok($$select number_port_start((select a from fx), '+18135550142')$$, 'starting it again changes nothing');
reset role;
select is((select count(*) from number_port_steps where client_id = (select a from fx)), 10::bigint, '... still ten steps');
select pg_temp.as_d();
select lives_ok($$select number_port_start((select a from fx), '+18135550199')$$, 'an admin starts one too');
reset role;
select is((select count(*) from number_port_steps where client_id = (select a from fx) and number = '+18135550199'), 10::bigint, '... a second number''s');

-- ---------------------------------------------------------------- marking steps

select pg_temp.as_s();
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', true, null)$$, 'CR007', null, 'staff cannot mark a step');
select pg_temp.as_o();
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', true, null)$$, '42501', null, '... nor another agency''s owner');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', true, null)$$, '42501', null, '... nor the owner without MFA');
select pg_temp.as_m();
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', true, null)$$, 'the owner marks forwarding done');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'forwarding'), 'true|11111111-1111-1111-1111-111111111111|-', '... done, by the owner');
select pg_temp.as_d();
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', true, 'Forwards to the main line')$$, 'the admin adds a note to it');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'forwarding'), 'true|11111111-1111-1111-1111-111111111111|Forwards to the main line',
          '... it keeps who marked it first');
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'cancel', true, null)$$, 'PN003', null,
                 'cancelling the old service is locked until test calls pass');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'cancel'), 'false|-|-', '... and stays not done');
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select a from fx), '+18135550199', 'cancel', true, null)$$, 'PN003', null,
                 '... on every checklist (the other number''s test calls are not done either)');
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'cancel', false, 'Ask before cancelling')$$,
                'a note on the locked step is kept');
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'test_calls', true, null)$$, 'test calls pass');
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'cancel', true, 'Ask before cancelling')$$, '... then the old service can be cancelled');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'cancel'), 'true|11111111-1111-1111-1111-111111111111|Ask before cancelling', '... done');
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'test_calls', false, null)$$, 'PN004', null,
                 'test calls are not undone while the cancel step is done');
select throws_ok($$select number_port_step_set((select a from fx), '+18135550199', 'cancel', true, null)$$, 'PN003', null,
                 '... and one number''s test calls never open another number''s cancel step');
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'cancel', false, null)$$, 'the cancel step undone first ...');
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'test_calls', false, null)$$, '... then test calls');
reset role;
select is(array[pg_temp.step((select a from fx), '+18135550142', 'cancel'), pg_temp.step((select a from fx), '+18135550142', 'test_calls')],
          array['false|-|Ask before cancelling', 'false|-|-'], '... both not done, with no one named; the toggles sent no note, so the cancel step keeps its own');
-- fix round 1, M2 (EN553): a toggle sends no note (null) and keeps the stored one, so an admin on an older page never reverts another
-- admin's note; an empty note clears it
select pg_temp.as_m();
select number_port_step_set((select a from fx), '+18135550142', 'bill', false, 'The bill dated Nov 2 is with Ana');
select pg_temp.as_d();
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'bill', true, null)$$,
                'another admin, on a page loaded before that note, marks the step done and sends no note ...');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'bill'), 'true|22222222-2222-2222-2222-222222222222|The bill dated Nov 2 is with Ana',
          '... the first admin''s note stays');
select pg_temp.as_d();
select number_port_step_set((select a from fx), '+18135550142', 'bill', true, '');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'bill'), 'true|22222222-2222-2222-2222-222222222222|-', 'an empty note clears it');
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select a from fx), '+18135550111', 'forwarding', true, null)$$, 'PN001', null, 'a number with no checklist');
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'porting', true, null)$$, 'PN001', null, 'a step that is not on it');
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', null, null)$$, '22023', null, 'done or not is given');
select throws_ok($$select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, repeat('a', 301))$$, '22023', null,
                 'a note is at most 300 characters');
reset role;

-- ---------------------------------------------------------------- notes are stored masked (PINs, cards, tax ids, account numbers)

select pg_temp.as_m();
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, 'Carrier PIN 4821, transfer PIN 773019');
select is(pg_temp.note(), 'Carrier PIN [number removed], transfer PIN [number removed]', 'a PIN of 4 or more digits is stored masked');
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, 'card 4111 1111 1111 1111 exp 12/29');
select is(pg_temp.note(), 'card [number removed] exp [number removed]', 'a pasted card number is stored masked (and a slashed date with it, the safe side)');
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, 'EIN 12-3456789, routing 021000021 acct 0001234567');
select is(pg_temp.note(), 'EIN [number removed], routing [number removed] acct [number removed]', 'a tax id and bank numbers are stored masked');
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, 'SSN 123-45-6789 on the account');
select is(pg_temp.note(), 'SSN [number removed] on the account', 'an SSN too');
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, 'PIN ４８２１ and 4' || chr(8203) || '8' || chr(8203) || '2' || chr(8203) || '1 and 48.21.77');
select is(pg_temp.note(), 'PIN [number removed] and [number removed] and [number removed]', 'other scripts'' digits, hidden characters and dots between digits are no way around it');
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, E'  Acme Phone,\n account in Ana''s name, Suite 210  ');
select is(pg_temp.note(), 'Acme Phone, account in Ana''s name, Suite 210', 'words and short numbers are kept, on one line, trimmed');
select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, '   ');
select is(pg_temp.note(), null, 'a blank note is none');
reset role;
-- fix round 1, I1 (EN553): every separator, invisible character and digit form the review found is no way around the mask
select is(private.number_port_note('PIN 1 - 2 - 3 - 4'), 'PIN [number removed]', 'digits with spaced dashes between them');
select is(private.number_port_note('PIN 1,2,3,4'), 'PIN [number removed]', '... with commas');
select is(private.number_port_note('PIN 1_2_3_4'), 'PIN [number removed]', '... with underscores');
select is(private.number_port_note('PIN 12/34'), 'PIN [number removed]', '... with a slash');
select is(private.number_port_note('SSN 123 - 45 - 6789'), 'SSN [number removed]', 'an SSN with spaced dashes, whole');
select is(private.number_port_note('Acct 1,234,567,890'), 'Acct [number removed]', 'an account number with commas');
select is(private.number_port_note('Acct 123/456/789'), 'Acct [number removed]', '... with slashes');
select is(private.number_port_note('PIN 12' || chr(65293) || '34'), 'PIN [number removed]', 'a fullwidth hyphen');
select is(private.number_port_note('PIN 1' || chr(65039) || '2' || chr(65039) || '3' || chr(65039) || '4'), 'PIN [number removed]', 'a variation selector (invisible) between digits');
select is(private.number_port_note('PIN 1' || chr(847) || '2' || chr(847) || '3' || chr(847) || '4'), 'PIN [number removed]', 'a grapheme joiner');
select is(private.number_port_note('PIN 1' || chr(6158) || '2' || chr(6158) || '3' || chr(6158) || '4'), 'PIN [number removed]', 'a Mongolian vowel separator');
select is(private.number_port_note('PIN 1' || chr(917536) || '2' || chr(917536) || '3' || chr(917536) || '4'), 'PIN [number removed]', 'a tag character');
select is(private.number_port_note('PIN 1' || chr(769) || '2' || chr(769) || '3' || chr(769) || '4'), 'PIN [number removed]', 'a combining mark');
select is(private.number_port_note('PIN 1' || chr(12644) || '2' || chr(12644) || '3' || chr(12644) || '4'), 'PIN [number removed]', 'a Hangul filler');
select is(private.number_port_note('PIN ' || chr(185) || chr(178) || chr(179) || chr(8308)), 'PIN [number removed]', 'superscript digits');
select is(private.number_port_note('PIN ' || chr(9312) || chr(9313) || chr(9314) || chr(9315)), 'PIN [number removed]', 'circled digits');
select is(array[private.number_port_note('Acme Phone, account in Ana''s name, Suite 210'), private.number_port_note('Call 3 to 5 pm')],
          array['Acme Phone, account in Ana''s name, Suite 210', 'Call 3 to 5 pm'], 'a suite number and a time range in words are kept');
-- the hidden characters go before NFKC: a letter and its accent kept apart only by one are joined, so the definer's own write passes the check
select pg_temp.as_m();
select lives_ok(format($$select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, %L)$$, 'Ask Rene' || chr(8203) || chr(769)),
                'a hidden character between a letter and its accent ...');
reset role;
select is(pg_temp.note(), 'Ask Ren' || chr(233), '... is stored as the one letter');
-- fix round 1, M1 (EN553): the table holds every note to the mask's own output, whoever writes it
select throws_ok($$insert into number_port_steps (client_id, number, step, note) values ((select a from fx), '+18135550177', 'pin', 'PIN 4821')$$, '23514', null,
                 'the table itself refuses a note the mask would change: a PIN ...');
select throws_ok(format($$insert into number_port_steps (client_id, number, step, note) values (%s, '+18135550177', 'pin', %L)$$, (select a from fx),
                        'PIN ' || chr(1636) || chr(1640) || chr(1634) || chr(1633)), '23514', null, '... in another script''s digits');
select throws_ok(format($$insert into number_port_steps (client_id, number, step, note) values (%s, '+18135550177', 'pin', %L)$$, (select a from fx),
                        'PIN ' || chr(65300) || chr(65304) || chr(65298) || chr(65297)), '23514', null, '... in fullwidth digits');
select throws_ok(format($$insert into number_port_steps (client_id, number, step, note) values (%s, '+18135550177', 'pin', %L)$$, (select a from fx),
                        'PIN 4' || chr(8203) || '8' || chr(8203) || '2' || chr(8203) || '1'), '23514', null, '... with hidden characters between its digits');
select throws_ok($$insert into number_port_steps (client_id, number, step, note) values ((select a from fx), '+18135550177', 'pin', '')$$, '23514', null,
                 '... an empty note');
select throws_ok($$insert into number_port_steps (client_id, number, step, note) values ((select a from fx), '+18135550177', 'pin', ' Ask Ana')$$, '23514', null,
                 '... an untrimmed one');
select lives_ok($$insert into number_port_steps (client_id, number, step, note) values ((select a from fx), '+18135550177', 'pin', 'PIN [number removed], ask Ana')$$,
                'the mask''s own output is accepted');
delete from number_port_steps where number = '+18135550177';

-- ---------------------------------------------------------------- packs and Deleted

-- a funding client's rows made by hand (it can never start one): it can never be marked either
insert into number_port_steps (client_id, number, step) values ((select f from fx), '+18135550142', 'forwarding');
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select f from fx), '+18135550142', 'forwarding', true, null)$$, 'PN002', null, 'a funding client''s step cannot be marked');
select lives_ok($$select number_port_start((select z from fx), '+18135550142')$$, 'a checklist on Z');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where id = (select z from fx);
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select z from fx), '+18135550142', 'forwarding', true, null)$$, '42501', null,
                 'a client in Deleted: no step is marked');
select throws_ok($$select number_port_start((select z from fx), '+18135550100')$$, '42501', null, '... and no checklist started');
select is((select count(*) from number_port_steps where client_id = (select z from fx)), 0::bigint, '... and its checklist is hidden');
reset role;

-- ---------------------------------------------------------------- who reads what

select pg_temp.as_s();
select is((select count(*) from number_port_steps), 20::bigint, 'staff read the checklists of the clients they are assigned to');
select pg_temp.as_u();
select is((select count(*) from number_port_steps), 0::bigint, 'staff assigned to nothing read none');
select pg_temp.as_o();
select is((select count(*) from number_port_steps), 0::bigint, 'another agency''s owner reads none');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select is((select count(*) from number_port_steps), 0::bigint, 'the owner without MFA reads none');
reset role;

select * from finish();
rollback;

begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(104);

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
-- (owners and admins, aal2; never a credit-repair client, PN002, while funding may since Ruling EN962; nothing for a client in Deleted), the cancel step locked until
-- test calls pass (PN003, and test calls not undone under a done cancel, PN004), and every note stored masked: a PIN, a card, a tax id or any
-- run of 4 or more digits never reaches the table.
-- Fixtures (superuser; rolled back):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   U = staff of agency 1, assigned to nothing
-- O = owner of agency 2. Agency 1: A (no pack), F (credit-repair pack), G (funding pack), Z (put in Deleted later). Agency 2: C.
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
  join (values ('agency-1', 'A', null), ('agency-1', 'F', 'credit-repair'), ('agency-1', 'G', 'funding'), ('agency-1', 'Z', null), ('agency-2', 'C', null)) v (n, c, p) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'G') as g,
       (select id from clients where name = 'Z') as z, (select id from clients where name = 'C') as c;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","session_id":"%s","aal":"%s","role":"authenticated"}', p_user, p_user, p_aal), true);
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
                             'private.number_port_note(text)', 'private.number_port_steps_mask()']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
          array[false, false, false, false, false, false, false, true, false, false, true, false],
          'the note mask and its trigger are no API role''s; start and step_set members'' only (each checks who they are)');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'number_port%'
             and (proowner <> 'postgres'::regrole or not coalesce(proconfig @> array['search_path=""'], false)
                  or (prosecdef <> (p.proname <> 'number_port_note')))),
          0::bigint, 'postgres-owned, an empty search_path; definers but the note mask (its trigger a definer, so any writer is masked)');
select is((select count(*) from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'number_port%'),
          4::bigint, 'four functions, no overloads');
-- fix round 2, R4 (EN557): a trigger masks every write, and no check ties a stored row to the mask's body
select is((select array_agg(tgname::text order by tgname) from pg_trigger where tgrelid = 'public.number_port_steps'::regclass and not tgisinternal),
          array['number_port_steps_mask', 'set_updated_at'], 'the mask is a trigger on the table, beside updated_at');
select is((select count(*) from pg_trigger where tgname = 'number_port_steps_mask' and tgrelid = 'public.number_port_steps'::regclass
             and tgtype & 2 = 2 and tgtype & 4 = 4 and tgtype & 16 = 16 and tgtype & 1 = 1),
          1::bigint, '... before insert or update, for each row');
select is((select count(*) from pg_constraint where conrelid = 'public.number_port_steps'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ~ 'number_port_note'), 0::bigint, '... and no check calls the mask');

-- ---------------------------------------------------------------- start

select pg_temp.as_s();
select throws_ok($$select number_port_start((select a from fx), '+18135550142')$$, 'CR007', null, 'staff cannot start a checklist');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
select throws_ok($$select number_port_start((select a from fx), '+18135550142')$$, '42501', null, 'the owner without MFA cannot start one');
select pg_temp.as_o();
select throws_ok($$select number_port_start((select a from fx), '+18135550142')$$, '42501', null, 'another agency''s owner cannot');
select pg_temp.as_m();
select throws_ok($$select number_port_start((select f from fx), '+18135550142')$$, 'PN002', null, 'a credit-repair client has no checklist (it texts through another system)');
-- Ruling EN962 (F2-N): a funding account texts and calls through its own Twilio, so it brings numbers as every other pack does
select lives_ok($$select number_port_start((select g from fx), '+18135550199')$$, 'a funding client starts a checklist (EN962)');
select lives_ok($$select number_port_step_set((select g from fx), '+18135550199', 'forwarding', true, null)$$, '... and marks its steps');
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
-- fix round 2, R3 (EN557): no done (null) keeps the stored mark, so a note saved from a page loaded earlier never undoes another admin's mark
reset role;
create temp table fx_auth as select done_at from number_port_steps where client_id = (select a from fx) and number = '+18135550142' and step = 'forwarding';
grant select on fx_auth to authenticated;
select pg_temp.as_d();
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'forwarding', null, 'Forwarding checked again')$$,
                'another admin, on a page from before the step was marked, saves a note and sends no done ...');
reset role;
select is((select format('%s|%s', done_by, (done_at = (select done_at from fx_auth))::text) from number_port_steps
           where client_id = (select a from fx) and number = '+18135550142' and step = 'forwarding'),
          '11111111-1111-1111-1111-111111111111|true', '... the step stays done, by its first marker, at the same time');
select is(pg_temp.step((select a from fx), '+18135550142', 'forwarding'), 'true|11111111-1111-1111-1111-111111111111|Forwarding checked again', '... with the new note');
select pg_temp.as_m();
select lives_ok($$select number_port_step_set((select a from fx), '+18135550142', 'pin', null, 'Ana asks the carrier')$$, 'a note on a step not done, with no done ...');
reset role;
select is(pg_temp.step((select a from fx), '+18135550142', 'pin'), 'false|-|Ana asks the carrier', '... leaves it not done');
select pg_temp.as_m();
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
-- fix round 2, R1 (EN557): Unicode's default-ignorable characters dropped, and up to 5 characters between digits
select is(private.number_port_note('PIN 1 -- 2 -- 3 -- 4'), 'PIN [number removed]', 'digits with spaced double dashes between them');
select is(private.number_port_note('SSN 123 -- 45 -- 6789'), 'SSN [number removed]', 'an SSN with spaced double dashes, whole');
select is(private.number_port_note('PIN 1' || repeat(chr(8229), 2) || '2' || repeat(chr(8229), 2) || '3' || repeat(chr(8229), 2) || '4'), 'PIN [number removed]', 'two-dot leaders');
select is(private.number_port_note('PIN 1' || repeat(chr(768), 4) || '2' || repeat(chr(768), 4) || '3' || repeat(chr(768), 4) || '4'), 'PIN [number removed]', 'four stacked combining marks');
select is(private.number_port_note('PIN 1' || repeat(chr(10240), 4) || '2' || repeat(chr(10240), 4) || '3' || repeat(chr(10240), 4) || '4'), 'PIN [number removed]', 'four blank braille patterns');
-- six of each, more than the gap closes, so only the drop list masks them (pins for mutants D3 to D5)
select is(array_agg(private.number_port_note('PIN 1' || repeat(chr(c), 6) || '2' || repeat(chr(c), 6) || '3' || repeat(chr(c), 6) || '4') order by c),
          array_fill('PIN [number removed]'::text, array[9]),
          'six default-ignorable characters between every digit: U+034F, U+061C, U+17B4, U+180B, U+206A, U+FE0F, U+1BCA0, U+1D173, U+E0020')
  from unnest(array[847, 1564, 6068, 6155, 8298, 65039, 113824, 119155, 917536]) c;
select is(private.number_port_note('PIN 1' || chr(8203) || chr(847) || chr(8203) || chr(847) || '2' || chr(8203) || chr(847) || chr(8203) || chr(847) || '3'
                                   || chr(8203) || chr(847) || chr(8203) || chr(847) || '4'), 'PIN [number removed]', 'zero-width spaces and joiners mixed');
select is(private.number_port_note('Love it ' || chr(10084) || chr(65039)), 'Love it ' || chr(10084), 'an emoji''s variation selector is dropped, the emoji kept');
-- fix round 2, R2 (EN557): dingbat and circled digits NFKC leaves alone are read as digits
select is(array_agg(private.number_port_note('PIN ' || chr(c) || chr(c + 1) || chr(c + 2) || chr(c + 3)) order by c),
          array_fill('PIN [number removed]'::text, array[6]),
          'dingbat digits: negative circled, circled sans-serif, negative circled sans-serif, double circled, negative circled 11 to 20, and to 10')
  from unnest(array[10102, 10112, 10122, 9461, 9451, 10108]) c;
select is(private.number_port_note('PIN ' || repeat(chr(9471), 4)), 'PIN [number removed]', 'negative circled zero');
select is(private.number_port_note('Step ' || chr(10102) || ' done'), 'Step 1 done', 'one dingbat digit alone reads as its digit');
select is(private.number_port_note('Port date Nov 20 at 10 am, suite 210, call 3 to 5 pm, $45 deposit'),
          'Port date Nov 20 at 10 am, suite 210, call 3 to 5 pm, $45 deposit', 'an everyday sentence with short numbers is kept');
select is(array[private.number_port_note('Acme Phone, account in Ana''s name, Suite 210'), private.number_port_note('Call 3 to 5 pm')],
          array['Acme Phone, account in Ana''s name, Suite 210', 'Call 3 to 5 pm'], 'a suite number and a time range in words are kept');
-- the hidden characters go before NFKC: a letter and its accent kept apart only by one are joined, so the definer's own write passes the check
select pg_temp.as_m();
select lives_ok(format($$select number_port_step_set((select a from fx), '+18135550142', 'carrier', false, %L)$$, 'Ask Rene' || chr(8203) || chr(769)),
                'a hidden character between a letter and its accent ...');
reset role;
select is(pg_temp.note(), 'Ask Ren' || chr(233), '... is stored as the one letter');
-- fix round 2, R4 (EN557): the table's trigger masks every write, whoever writes it (a superuser here), insert or update
insert into number_port_steps (client_id, number, step, note) select (select a from fx), '+18135550177', s, n
  from (values ('pin', 'PIN 4821'), ('bill', 'PIN ' || chr(1636) || chr(1640) || chr(1634) || chr(1633)), ('carrier', 'PIN ' || chr(65300) || chr(65304) || chr(65298) || chr(65297)),
               ('filed', 'PIN 4' || chr(8203) || '8' || chr(8203) || '2' || chr(8203) || '1'), ('forwarding', ''), ('authorization', '  Ask Ana  ')) v (s, n);
select is((select array_agg(coalesce(note, '-') order by step) from number_port_steps where number = '+18135550177'),
          array['Ask Ana', 'PIN [number removed]', 'PIN [number removed]', 'PIN [number removed]', '-', 'PIN [number removed]'],
          'a raw insert is stored masked: a PIN in any script or with hidden characters, an empty note as none, a padded one trimmed');
update number_port_steps set note = 'Card 4111 1111 1111 1111' where number = '+18135550177' and step = 'pin';
select is((select note from number_port_steps where number = '+18135550177' and step = 'pin'), 'Card [number removed]', 'a raw update too');
delete from number_port_steps where number = '+18135550177';

-- ---------------------------------------------------------------- packs and Deleted

-- a credit-repair client's rows made by hand (it can never start one): it can never be marked either
insert into number_port_steps (client_id, number, step) values ((select f from fx), '+18135550142', 'forwarding');
select pg_temp.as_m();
select throws_ok($$select number_port_step_set((select f from fx), '+18135550142', 'forwarding', true, null)$$, 'PN002', null, 'a credit-repair client''s step cannot be marked');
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

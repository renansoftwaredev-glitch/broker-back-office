begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(59);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4b-4 (Ruling EN345): Settings > Phone numbers. Each number's name (label, at most 60 characters), its type when stored, and the
-- client's one default number (a partial unique index; the first number in becomes it, the oldest left takes over when it goes, the
-- backfill picks each client's oldest). Owners and admins name a number and make it the default through two definer functions; staff are
-- refused; another client's number and a missing id get the same refusal. Members still only read phone_numbers.
-- Fixtures (superuser; rolled back): agency 1 with owner m and staff s (assigned to A), clients A and B; agency 2 with owner m2 (client C).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('44444444-4444-4444-4444-444444444444', 'staff@a.example');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';

create function pg_temp.as_user(p_user uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(uuid, text) to authenticated;
create function pg_temp.num(p_client text, p_e164 text, p_ago interval default '0'::interval) returns bigint language sql as $$
  insert into phone_numbers (client_id, provider, e164, provider_ref, created_at)
  select c.id, 'twilio', p_e164, 'PN' || md5(p_e164), now() - p_ago from clients c where c.name = p_client returning id;
$$;
create function pg_temp.defaults(p_client text) returns text[] language sql as $$
  select coalesce(array_agg(n.e164 order by n.e164), '{}') from phone_numbers n join clients c on c.id = n.client_id where c.name = p_client and n.is_default;
$$;
create function pg_temp.label_as(p_user uuid, p_number bigint, p_label text, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user, p_aal);
  set local role authenticated;
  perform public.phone_number_label_set(p_number, p_label);
end;
$$;
grant execute on function pg_temp.label_as(uuid, bigint, text, text) to authenticated;
create function pg_temp.default_as(p_user uuid, p_number bigint, p_aal text default 'aal2') returns void language plpgsql as $$
begin
  perform pg_temp.as_user(p_user, p_aal);
  set local role authenticated;
  perform public.phone_number_default_set(p_number);
end;
$$;
grant execute on function pg_temp.default_as(uuid, bigint, text) to authenticated;

-- ---------------------------------------------------------------- the columns and their checks

select has_column('public', 'phone_numbers', 'label', 'a number has a name');
select has_column('public', 'phone_numbers', 'is_default', 'and a default flag');
select col_not_null('public', 'phone_numbers', 'is_default', 'never null');
select col_default_is('public', 'phone_numbers', 'is_default', 'false', 'false unless set');
select has_column('public', 'phone_numbers', 'number_type', 'and its type when known');
select hasnt_column('public', 'messaging_settings', 'number_buy_claimed_at', 'the buy claim is not on messaging settings (fix round 1, m3: no audit rows)');
select has_table('private', 'number_buy_claims', 'a buy in progress is claimed in its own private table');
select has_index('public', 'phone_numbers', 'phone_numbers_one_default', 'one default per client, by a partial unique index');

-- the first number in becomes the default; the next does not
create temp table fx as
select pg_temp.num('A', '+13125550101', '3 days') as a1, pg_temp.num('A', '+13125550102', '2 days') as a2, pg_temp.num('A', '+13125550103', '1 day') as a3,
       pg_temp.num('C', '+13125550301') as c1,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2, '44444444-4444-4444-4444-444444444444'::uuid as s;
grant select on fx to authenticated;
select is(pg_temp.defaults('A'), array['+13125550101'], 'the client''s first number becomes its default');
select is(pg_temp.defaults('C'), array['+13125550301'], 'each client has its own');
select is(pg_temp.defaults('B'), '{}'::text[], 'a client with no number has none');
select throws_ok($$update phone_numbers set is_default = true where id = (select a2 from fx)$$, '23505', null, 'never two defaults on one client');

select throws_ok($$update phone_numbers set label = repeat('x', 61) where id = (select a1 from fx)$$, '23514', null, 'a name is at most 60 characters');
select lives_ok($$update phone_numbers set label = repeat('x', 60) where id = (select a1 from fx)$$, '60 is fine');
select throws_ok($$update phone_numbers set label = '' where id = (select a1 from fx)$$, '23514', null, 'an empty name is null, not empty');
select throws_ok($$update phone_numbers set label = ' Front desk' where id = (select a1 from fx)$$, '23514', null, 'a name has no outer spaces');
select throws_ok($$update phone_numbers set label = E'Front desk\t' where id = (select a1 from fx)$$, '23514', null, 'nor an outer tab or new line (fix round 1, n2)');
select throws_ok($$update phone_numbers set number_type = 'pager' where id = (select a1 from fx)$$, '23514', null, 'local, toll_free or mobile');
select lives_ok($$update phone_numbers set number_type = 'toll_free' where id = (select a1 from fx)$$, 'toll_free is a type');
update phone_numbers set label = null, number_type = null where id = (select a1 from fx);

-- ---------------------------------------------------------------- phone_number_label_set

select lives_ok($$select pg_temp.label_as((select m from fx), (select a2 from fx), '  Front desk  ')$$, 'the owner names a number');
reset role;
select is((select label from phone_numbers where id = (select a2 from fx)), 'Front desk', 'trimmed');
select lives_ok($$select pg_temp.label_as((select m from fx), (select a2 from fx), E' \t\n ')$$, 'a blank name (spaces, a tab, a new line)');
reset role;
select is((select label from phone_numbers where id = (select a2 from fx)), null, 'clears it');
select throws_ok($$select pg_temp.label_as((select m from fx), (select a2 from fx), repeat('y', 61))$$, '23514', null, '61 characters: refused');
reset role;
select throws_ok($$select pg_temp.label_as((select s from fx), (select a2 from fx), 'Staff line')$$, 'CR007', 'Only owners and admins can do this.', 'staff cannot name a number');
reset role;
select throws_ok($$select pg_temp.label_as((select m2 from fx), (select a2 from fx), 'Theirs')$$, 'PN001', null, 'another client''s number: not found');
reset role;
select throws_ok($$select pg_temp.label_as((select m from fx), -1, 'Nothing')$$, 'PN001', null, 'a missing id: the same refusal');
reset role;
select throws_ok($$select pg_temp.label_as((select m from fx), (select a2 from fx), 'No MFA', 'aal1')$$, 'PN001', null, 'before MFA (aal1): not found');
reset role;
select is((select label from phone_numbers where id = (select a2 from fx)), null, 'none of those changed it');

-- ---------------------------------------------------------------- phone_number_default_set

select lives_ok($$select pg_temp.default_as((select m from fx), (select a3 from fx))$$, 'the owner makes another number the default');
reset role;
select is(pg_temp.defaults('A'), array['+13125550103'], 'it alone is the default now');
select lives_ok($$select pg_temp.default_as((select m from fx), (select a3 from fx))$$, 'making the default the default again');
reset role;
select is(pg_temp.defaults('A'), array['+13125550103'], 'changes nothing');
select throws_ok($$select pg_temp.default_as((select s from fx), (select a1 from fx))$$, 'CR007', 'Only owners and admins can do this.', 'staff cannot');
reset role;
select throws_ok($$select pg_temp.default_as((select m2 from fx), (select a1 from fx))$$, 'PN001', null, 'another client''s owner: not found');
reset role;
select throws_ok($$select pg_temp.default_as((select m from fx), -1)$$, 'PN001', null, 'a missing id: the same refusal');
reset role;
select is(pg_temp.defaults('A'), array['+13125550103'], 'none of those moved it');
select is(pg_temp.defaults('C'), array['+13125550301'], 'and C''s stays C''s');

-- ---------------------------------------------------------------- the default goes: the oldest left takes over; all go: none

delete from phone_numbers where id = (select a3 from fx);
select is(pg_temp.defaults('A'), array['+13125550101'], 'the default deleted: the oldest number left becomes the default');
delete from phone_numbers where client_id = (select id from clients where name = 'A');
select is(pg_temp.defaults('A'), '{}'::text[], 'every number deleted (Disconnect): none');

-- ---------------------------------------------------------------- the backfill: each client's oldest number, where none is set

alter table phone_numbers disable trigger phone_numbers_default_first;
select pg_temp.num('B', '+13125550201', '1 day'), pg_temp.num('B', '+13125550202', '3 days'), pg_temp.num('B', '+13125550203', '2 days');
alter table phone_numbers enable trigger phone_numbers_default_first;
select is(pg_temp.defaults('B'), '{}'::text[], '(numbers in with no default, as before this task)');
select is(private.phone_numbers_default_backfill(), 1, 'the backfill sets one client''s default');
select is(pg_temp.defaults('B'), array['+13125550202'], 'its oldest number');
select is(pg_temp.defaults('C'), array['+13125550301'], 'a client that has one keeps it');
select is(private.phone_numbers_default_backfill(), 0, 'run again: nothing to do');

-- ---------------------------------------------------------------- the buy claim (fix round 1, m3, Ruling EN352): one buy at a time per client

create temp table claims (n int, at timestamptz);
insert into claims select 1, public.number_buy_claim((select id from clients where name = 'A'));
select ok((select at is not null from claims where n = 1), 'the first buyer claims the client');
select is(public.number_buy_claim((select id from clients where name = 'A')), null, 'a second buyer while it is held: no claim');
select ok(public.number_buy_claim((select id from clients where name = 'C')) is not null, 'another client is claimed on its own');
select lives_ok($$select public.number_buy_release((select id from clients where name = 'A'), now() - interval '1 hour')$$, 'a release with another time');
select is(public.number_buy_claim((select id from clients where name = 'A')), null, 'leaves the claim');
select lives_ok($$select public.number_buy_release((select id from clients where name = 'A'), (select at from claims where n = 1))$$, 'its own release');
select ok(public.number_buy_claim((select id from clients where name = 'A')) is not null, 'frees it');
update private.number_buy_claims set claimed_at = now() - interval '3 minutes' where client_id = (select id from clients where name = 'A');
select ok(public.number_buy_claim((select id from clients where name = 'A')) is not null, 'a claim older than 2 minutes lapses');
select is((select count(*)::int from audit_log where action like 'settings.%' and client_id in (select id from clients)), 0, 'no audit row for a claim');
select is(
  (select array_agg(p.proname::text || ':' || r.rolname::text order by p.proname::text, r.rolname::text) from pg_proc p cross join pg_roles r
    where p.pronamespace = 'public'::regnamespace and p.proname in ('number_buy_claim', 'number_buy_release')
      and r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, p.oid, 'execute')),
  array['number_buy_claim:service_role', 'number_buy_release:service_role'],
  'only the service role claims and releases, after the owner''s or admin''s check in TypeScript');

-- ---------------------------------------------------------------- row-level security unchanged: members read, never write

select pg_temp.as_user((select s from fx));
set local role authenticated;
select is((select count(*) from phone_numbers), 0::bigint, 'staff of A read A''s numbers (none left), never B''s or C''s');
select throws_ok($$update phone_numbers set label = 'x' where true$$, '42501', null, 'members never update numbers directly');
reset role;
select is(
  (select array_agg(p.proname::text || ':' || r.rolname::text order by p.proname::text, r.rolname::text) from pg_proc p cross join pg_roles r
    where p.pronamespace = 'public'::regnamespace and p.proname in ('phone_number_label_set', 'phone_number_default_set')
      and r.rolname in ('anon', 'authenticated', 'service_role') and has_function_privilege(r.rolname, p.oid, 'execute')),
  array['phone_number_default_set:authenticated', 'phone_number_label_set:authenticated'],
  'members call the two functions; anon and the service role do not');
select is((select count(*)::int from pg_proc p where p.proname in ('phone_number_label_set', 'phone_number_default_set') and p.prosecdef), 2, 'both are definers');

select * from finish();
rollback;

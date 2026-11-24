begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(24);

-- Self-contained (as calls.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4c-1: messages.ai_assist (how a message came from a suggestion) and reply_suggest_take (10 suggestions a minute per member [A]).
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- agency 1: owner m (client A), staff s assigned to A, staff s2 assigned to nothing; agency 2: owner m2 (client C).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('44444444-4444-4444-4444-444444444444', 'staff@a.example'), ('55555555-5555-5555-5555-555555555555', 'other@a.example');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name) select id, 'c' || name from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '44444444-4444-4444-4444-444444444444'::uuid as s, '55555555-5555-5555-5555-555555555555'::uuid as s2;
grant select on fx to authenticated, service_role, anon;

create function pg_temp.as_user(p_user uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(uuid, text) to authenticated;
-- reply_suggest_take as `p_user`
create function pg_temp.take(p_user uuid, p_client bigint, p_aal text default 'aal2') returns boolean language plpgsql as $$
declare v boolean;
begin
  perform pg_temp.as_user(p_user, p_aal);
  set local role authenticated;
  v := public.reply_suggest_take(p_client);
  reset role;
  return v;
end;
$$;
grant execute on function pg_temp.take(uuid, bigint, text) to authenticated;
-- the ai_assist values `p_user` reads on messages, sorted
create function pg_temp.assists(p_user uuid) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.as_user(p_user);
  set local role authenticated;
  select string_agg(coalesce(ai_assist, 'none'), ',' order by id) into v from public.messages;
  reset role;
  return v;
end;
$$;
grant execute on function pg_temp.assists(uuid) to authenticated;

-- ---------------------------------------------------------------- messages.ai_assist

select has_column('public', 'messages', 'ai_assist', 'messages has ai_assist');
select col_type_is('public', 'messages', 'ai_assist', 'text', 'ai_assist is text');
select col_is_null('public', 'messages', 'ai_assist', 'ai_assist may be null (most messages came from no suggestion)');

-- the service role writes it with the send, as it writes the rest of the message
set local role service_role;
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, ai_assist)
  select client_id, id, 'sms', 'out', 'transactional', 'sent', 'Hi', v.x from contacts cross join (values ('suggested'), ('edited'), (null)) v (x);
reset role;
select is((select count(*) from messages where ai_assist is not null), 4::bigint, 'suggested and edited are stored');
select throws_ok(
  $$insert into messages (client_id, contact_id, channel, direction, purpose, status, body, ai_assist) select client_id, id, 'sms', 'out', 'transactional', 'sent', 'Hi', 'other' from contacts limit 1$$,
  '23514', null, 'any other value is refused by its check');
select throws_ok(
  $$insert into messages (client_id, contact_id, channel, direction, purpose, status, body, ai_assist) select client_id, id, 'sms', 'out', 'transactional', 'sent', 'Hi', '' from contacts limit 1$$,
  '23514', null, 'an empty value is refused too');

-- row-level security on messages is unchanged: one select policy, members read, only the service role writes
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'messages'), 1, 'messages keep their one policy');
select is((select policyname::text from pg_policies where schemaname = 'public' and tablename = 'messages'), 'messages_select', 'it is the select policy');
-- C600: through column grants, every column but subject and body (their words come through message_texts)
select ok(has_column_privilege('authenticated', 'public.messages', 'ai_assist', 'select') and not has_column_privilege('authenticated', 'public.messages', 'body', 'select'),
  'members read messages (every column but subject and body)');
select ok(not has_table_privilege('authenticated', 'public.messages', 'update') and not has_column_privilege('authenticated', 'public.messages', 'ai_assist', 'update'), 'members never write ai_assist');
select ok(not has_table_privilege('authenticated', 'public.messages', 'insert'), 'members insert no message');
select is(pg_temp.assists((select m from fx)), 'suggested,edited,none', 'the owner of A reads A''s marks');
select is(pg_temp.assists((select s2 from fx)), null, 'staff assigned to nothing read no message');
select is(pg_temp.assists((select m2 from fx)), 'suggested,edited,none', 'the other agency''s owner reads only C''s');

-- ---------------------------------------------------------------- reply_suggest_take

select is((select bool_and(pg_temp.take((select m from fx), (select a from fx))) from generate_series(1, 10)), true, 'ten suggestions in a minute are allowed');
select is(pg_temp.take((select m from fx), (select a from fx)), false, 'the eleventh in the same minute is refused');
select is(pg_temp.take((select s from fx), (select a from fx)), true, 'each member is counted on their own');
update private.reply_suggest_hits set window_start = now() - interval '61 seconds' where user_id = (select m from fx);
select is(pg_temp.take((select m from fx), (select a from fx)), true, 'a minute later the count starts again');
select is((select hits from private.reply_suggest_hits where user_id = (select m from fx)), 1, 'from one');
select throws_ok(format('select pg_temp.take(%L, %s)', (select m2 from fx), (select a from fx)), '42501', 'client not found', 'another agency''s client: the same refusal as none');
select throws_ok(format('select pg_temp.take(%L, %s)', (select m from fx), 999999999), '42501', 'client not found', 'a client that does not exist');
select throws_ok(format('select pg_temp.take(%L, %s, %L)', (select m from fx), (select a from fx), 'aal1'), '42501', 'client not found', 'no MFA, no suggestion');
select ok(not has_function_privilege('anon', 'public.reply_suggest_take(bigint)', 'execute') and not has_function_privilege('service_role', 'public.reply_suggest_take(bigint)', 'execute'), 'only members run it');
select ok(not has_table_privilege('authenticated', 'private.reply_suggest_hits', 'select'), 'members never read the counts');

select * from finish();
rollback;

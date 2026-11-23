begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
select plan(22);

-- Self-contained: every agency deleted inside this file's transaction (own_agency_id goes null with it), put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C600 fix round 2 (ruling EN1002). Item 1: a full GIN index on the masked words serves a hidden caller's search (no narrowing by the stored
-- words, so a fullwidth figure tells nothing); the service role still writes messages (the index needs mask_amounts). Item 2: a conversation
-- a flagged message touched is flagged too, and its preview stays masked once the message is gone and the switch unset. The shapes are
-- amount_shapes.test.sql's.
-- Fixtures (superuser; rolled back): agency O (ours: staff S without the money grant), OF funding, OH hvac. Contacts: Ana (her text with a
-- figure), Rm4 ("Room ４００, pay $400"), Rm3 ("Room ４００, pay $300").
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333');
insert into agencies (name, is_demo) values ('O', false);
insert into agency_members (agency_id, user_id, role) select id, '33333333-3333-3333-3333-333333333333', 'staff' from agencies;
insert into clients (agency_id, name, timezone, pack_key) select a.id, v.n, 'America/Chicago', v.p from agencies a, (values ('OF', 'funding'), ('OH', 'hvac')) v (n, p);
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '33333333-3333-3333-3333-333333333333' from clients;
update private.platform_settings set own_agency_id = (select id from agencies) where id;
insert into contacts (client_id, first_name, phone) select c.id, v.f, '+1212555' || lpad((c.id * 10 + v.k)::text, 4, '0')
  from clients c cross join (values ('Ana', 1), ('Rm4', 2), ('Rm3', 3)) v (f, k);
insert into messages (client_id, contact_id, channel, direction, status, body)
  select k.client_id, k.id, 'sms', 'in', 'received', case k.first_name when 'Ana' then 'I can send 50 dollars today'
    when 'Rm4' then 'Room ４００, pay $400' else 'Room ４００, pay $300' end
  from contacts k;
create temp table fx as
select (select id from clients where name = 'OF') as of_, (select id from clients where name = 'OH') as oh, '33333333-3333-3333-3333-333333333333'::uuid as s;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(uuid) to authenticated;
create function pg_temp.found(p_client bigint, p_q text) returns text language sql as $$
  select coalesce(string_agg(k.first_name, ',' order by k.first_name), '') from public.conversation_search_hits(p_client, p_q) h join public.contacts k on k.id = h.contact_id
$$;
create function pg_temp.preview(p_client bigint, p_name text) returns text language sql as $$
  select l.preview from public.conversation_list(p_client) l where l.first_name = p_name
$$;
grant execute on function pg_temp.found(bigint, text), pg_temp.preview(bigint, text) to authenticated;
-- the plan of a hidden caller's masked match, with sequential scans off
create function pg_temp.masked_plan() returns text language plpgsql as $$
declare line text; plan text := '';
begin
  for line in execute $q$explain (costs off) select 1 from public.messages m
                         where to_tsvector('simple'::regconfig, private.mask_amounts(m.body)) @@ to_tsquery('simple', 'the:*')$q$ loop
    plan := plan || line || E'\n';
  end loop;
  return plan;
end $$;

-- ---------------------------------------------------------------- item 1: the masked words' index
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'messages' and indexname = 'messages_masked_search_idx'
                    and indexdef like '%gin (to_tsvector(''simple''::regconfig, private.mask_amounts(body)))%'),
  'a full GIN index on the masked words');
set local enable_seqscan = off;
select matches(pg_temp.masked_plan(), 'messages_masked_search_idx', 'a match on the masked words reads it');
reset enable_seqscan;
select is((select p.provolatile from pg_proc p where p.oid = 'private.mask_amounts(text)'::regprocedure), 'i', 'the mask is immutable');
select ok(obj_description('private.mask_amounts(text)'::regprocedure, 'pg_proc') ~ 'REINDEX', 'its comment says a change to it re-indexes in the same migration');
select ok((select p.prosrc !~ 'querytree' from pg_proc p where p.oid = 'public.conversation_search_hits(bigint, text, bigint[])'::regprocedure),
  'the search no longer narrows by the stored words');
select is(array[has_function_privilege('service_role', 'private.mask_amounts(text)', 'execute'), has_function_privilege('authenticated', 'private.mask_amounts(text)', 'execute'),
                has_function_privilege('anon', 'private.mask_amounts(text)', 'execute'), has_schema_privilege('service_role', 'private', 'usage')],
  array[true, false, false, false], 'the service role may run the mask (its writes keep the index), by the index only: it has no use of the private schema');
set local role service_role;
select lives_ok(format($$insert into public.messages (client_id, contact_id, channel, direction, status, body)
                         select %s, id, 'sms', 'in', 'received', 'Thanks, $25 sent' from public.contacts where client_id = %s and first_name = 'Ana'$$,
                       (select of_ from fx), (select of_ from fx)), 'the service role stores a message');
reset role;

select pg_temp.as_user((select s from fx));
set local role authenticated;
select is(pg_temp.found((select of_ from fx), '400'), 'Rm3,Rm4', 'a fullwidth figure tells nothing: both rooms are found for "400"');
select is(pg_temp.found((select of_ from fx), 'room'), 'Rm3,Rm4', '... as for a plain word');
select is(pg_temp.found((select of_ from fx), 'thanks'), 'Ana', 'the masked words are searched through the index');
select is(pg_temp.found((select of_ from fx), 'can or zz'), 'Ana', '... an "or" too');
select is(pg_temp.found((select of_ from fx), '-zz'), 'Ana,Rm3,Rm4', '... and a negative term alone');
select is((select string_agg(k.first_name || '=' || coalesce(h.body, '-'), ',' order by k.first_name)
           from public.conversation_search_hits((select of_ from fx), 'room', '{}'::bigint[]) h join public.contacts k on k.id = h.contact_id),
  'Rm3=-,Rm4=-', 'p_snippets empty: the contacts that match, without their words (the inbox''s first call)');
select is((select string_agg(k.first_name || '=' || coalesce(h.body, '-'), ',' order by k.first_name)
           from public.conversation_search_hits((select of_ from fx), 'room', array(select id from public.contacts where client_id = (select of_ from fx) and first_name = 'Rm4')) h
           join public.contacts k on k.id = h.contact_id),
  'Rm3=-,Rm4=Room 400, pay [amount]', '... and the words of the contacts asked for only, masked (the page''s rows)');
reset role;
select is(array[has_function_privilege('authenticated', 'public.conversation_search_hits(bigint, text, bigint[])', 'execute'),
                has_function_privilege('anon', 'public.conversation_search_hits(bigint, text, bigint[])', 'execute')],
  array[true, false], 'members call the search helper; anon does not');

-- ---------------------------------------------------------------- item 2: the conversation's flag
select is((select array_agg(k.first_name || '=' || c.amounts_kept order by k.first_name) from conversations c join contacts k on k.id = c.contact_id where c.client_id = (select of_ from fx)),
  array['Ana=true', 'Rm3=true', 'Rm4=true'], 'a conversation a flagged message touched is flagged');
select is((select count(*)::int from conversations where client_id = (select oh from fx) and amounts_kept), 0, '... no other client''s');
select is(has_column_privilege('authenticated', 'public.conversations', 'amounts_kept', 'select'), false, 'members do not read it');
update conversations set amounts_kept = false where client_id = (select of_ from fx);
select is((select count(*)::int from conversations where client_id = (select of_ from fx) and amounts_kept), 3, 'it is never cleared');
-- retention removes Ana's messages, and own_agency_id is unset
delete from messages where contact_id = (select id from contacts where client_id = (select of_ from fx) and first_name = 'Ana');
update private.platform_settings set own_agency_id = null where id;
select is((select c.preview from conversations c join contacts k on k.id = c.contact_id where k.client_id = (select of_ from fx) and k.first_name = 'Ana'),
  'Thanks, $25 sent', 'the stored preview keeps the figure');
select pg_temp.as_user((select s from fx));
set local role authenticated;
select is(pg_temp.preview((select of_ from fx), 'Ana'), 'Thanks, [amount] sent', 'the message gone and the switch unset: the preview stays masked');
select is(pg_temp.preview((select oh from fx), 'Ana'), 'I can send 50 dollars today', '... our hvac client''s reads as stored');
reset role;

select * from finish();
rollback;

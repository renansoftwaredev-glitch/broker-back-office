begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(10);

-- Self-contained: every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Audit Task 1 (audit spec §13): the med-spa pack serves audits and proposals, but no client account is put on a pack whose
-- compliance_flags hold 'hipaa' until the healthcare cell exists (BA006). Fixtures (superuser; rolled back): agency 1 with owner M and
-- client A on a plain pack; a hipaa pack and a plain one of the test's own; med-spa v1 as seed:packs writes it (kept when seeded).
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'owner@a.example');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
insert into packs (key, version, name, archetype, definition) values
  ('ba006-med', 1, 'BA006 med', 'appointment', '{"compliance_flags": ["review_requests", "hipaa"], "extensions": {}}'),
  ('ba006-plain', 1, 'BA006 plain', 'appointment', '{"compliance_flags": ["review_requests"], "extensions": {}}'),
  -- a pack whose later version gained the flag: any version that carries it makes the pack a healthcare pack (review N3)
  ('ba006-later', 1, 'BA006 later', 'appointment', '{"compliance_flags": ["review_requests"], "extensions": {}}'),
  ('ba006-later', 2, 'BA006 later', 'appointment', '{"compliance_flags": ["review_requests", "hipaa"], "extensions": {}}');
insert into packs (key, version, name, archetype, definition)
  values ('med-spa', 1, 'Med spa', 'appointment', '{"compliance_flags": ["hipaa", "before_after_media"], "extensions": {}}')
  on conflict (key, version) do nothing;
insert into clients (agency_id, name, pack_key, pack_version) select id, 'A', 'ba006-plain', 1 from agencies;

create temp table fx as
select (select id from agencies) as a1, (select id from clients where name = 'A') as a, '11111111-1111-1111-1111-111111111111'::uuid as m;
grant select on fx to authenticated;

select throws_ok($$insert into clients (agency_id, name, pack_key, pack_version) select a1, 'Spa', 'med-spa', 1 from fx$$,
  'BA006', 'This pack needs the healthcare setup first.', 'a client cannot be created on the med-spa pack');
select throws_ok($$update clients set pack_key = 'ba006-med', pack_version = 1 where id = (select a from fx)$$,
  'BA006', 'This pack needs the healthcare setup first.', 'a client cannot be moved to a hipaa pack');
select lives_ok($$insert into clients (agency_id, name, pack_key, pack_version) select a1, 'Shop', 'ba006-plain', 1 from fx$$, 'other packs are unaffected');
select throws_ok($$insert into clients (agency_id, name, pack_key, pack_version) select a1, 'Older', 'ba006-later', 1 from fx$$,
  'BA006', null, 'a version without the flag is refused when another version of the pack carries it');
select lives_ok($$insert into clients (agency_id, name) select a1, 'No pack' from fx$$, 'a client with no pack is unaffected');

-- The API paths an owner has: a direct insert (clients_insert; since QF-3 never with a pack) and the New client RPC (apply_pack sets the pack last).
select set_config('request.jwt.claims', json_build_object('sub', (select m from fx), 'session_id', (select m from fx), 'aal', 'aal2')::text, true);
set local role authenticated;
select throws_ok($$insert into clients (agency_id, name, pack_key, pack_version) select a1, 'Spa 2', 'ba006-med', 1 from fx$$,
  '42501', null, 'an owner cannot insert a client on a hipaa pack through the API (QF-3 fix round 1: no pack on insert at all)');
select throws_ok($$select public.create_client_with_pack((select a1 from fx), 'Spa 3', 'UTC', '{"name": "Main"}', 'med-spa', 1)$$,
  'BA006', null, 'nor create one through create_client_with_pack');
select throws_ok($$select public.apply_pack((select id from clients where name = 'No pack'), 'ba006-med', 1)$$, 'BA006', null,
  'nor apply a hipaa pack to a client with none');
reset role;

select is((select pack_key from clients where id = (select a from fx)), 'ba006-plain', 'the refused moves left client A on its pack');
select is((select bool_or(has_function_privilege(r, 'private.refuse_healthcare_pack()', 'execute')) from unnest(array['anon', 'authenticated', 'service_role']) r),
  false, 'no API role runs the guard function');

select * from finish();
rollback;

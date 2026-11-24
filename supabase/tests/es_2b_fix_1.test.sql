begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(11);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (see signing_expire_batch).
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task ES-2b fix round 1 (ruling EN1019): SG022's words only for those who may save the template (security M3); signing_email_states looks
-- events up by the client too (correctness 6) and names the signers whose email has not gone (correctness 5). Fixtures (superuser; rolled
-- back at the end): M owner, S staff of client A; Ann a contact with an email; cA a stored contract PDF; Bo and Cy sign by name and email.
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'mia@example.com', '{"full_name": "Mia Owner"}'),
  ('44444444-4444-4444-4444-444444444444', 'sam@example.com', '{}');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, created_at, timezone) select id, 'A', now() - interval '1 day', 'America/Chicago' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c;
insert into contacts (client_id, first_name, last_name, email) select id, 'Ann', 'Lee', 'ann@example.com' from clients;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, uploaded_by, storage_path)
  select c.id, 'contract', 'contract-1.pdf', 'application/pdf', 100, 'stored', 'staff', '11111111-1111-1111-1111-111111111111', c.id || '/' || gen_random_uuid() from clients c;
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01', 'v1' from vault_documents;

create temp table fx as
select (select id from clients) as a, (select id from contacts) as ann, (select id from vault_documents) as ca,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s;
grant select on fx to authenticated, service_role;

create function pg_temp.as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.people(g1 int, g2 int, g3 int) returns jsonb language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('position', 1, 'role', 'Owner', 'signer', 'contact', 'group', g1),
    jsonb_build_object('position', 2, 'role', 'Owner', 'signer', jsonb_build_object('name', 'Bo Two', 'email', 'bo@example.com'), 'group', g2),
    jsonb_build_object('position', 3, 'role', 'Client', 'signer', jsonb_build_object('name', 'Cy Three', 'email', 'cy@example.com'), 'group', g3));
$$;
create function pg_temp.boxes() returns jsonb language sql immutable as $$
  select jsonb_agg(jsonb_build_object('signer_position', p, 'kind', 'signature', 'page', 1, 'x', 0.1, 'y', p * 0.2, 'w', 0.3, 'h', 0.05)) from generate_series(1, 3) p;
$$;
grant execute on function pg_temp.people(int, int, int), pg_temp.boxes() to authenticated;

-- ---------------------------------------------------------------- SG022 only for owners and admins (security M3)

select pg_temp.as((select m from fx));
create temp table t as select public.signing_template_save((select a from fx), null, 'Two owners', 'Owners agreement', (select ca from fx), sha256('orig'::bytea), 1,
  pg_temp.people(1, 1, 2), 30, 3, pg_temp.boxes(), true) as id;
grant select on t to authenticated;
create function pg_temp.resave(p_revision int, p_name text) returns bigint language sql as $$
  select public.signing_template_save((select a from fx), (select id from t), p_name, 'Owners agreement', (select ca from fx), sha256('orig'::bytea), 1,
    pg_temp.people(1, 1, 2), 30, 3, pg_temp.boxes(), true, null, null, p_revision);
$$;
grant execute on function pg_temp.resave(int, text) to authenticated;
select pg_temp.resave(1, 'Two owners, saved');

select pg_temp.as((select s from fx));
select throws_ok($$select pg_temp.resave(1, 'Staff, old revision')$$, '42501', null, 'staff naming an old revision get not found, never SG022''s words');
select throws_ok($$select pg_temp.resave(2, 'Staff, this revision')$$, '42501', null, '... nor naming the revision it is at');
select pg_temp.as((select m from fx));
select throws_ok($$select pg_temp.resave(1, 'Owner, old revision')$$, 'SG022', null, 'an owner from an old revision is still told in words');
reset role;
select is((select revision || ':' || name from signing_templates where id = (select id from t)), '2:Two owners, saved', '... and nothing of the three was written');

-- ---------------------------------------------------------------- signing_email_states (correctness 5 and 6)

select is((select count(*)::int from regexp_matches(pg_get_functiondef('public.signing_email_states(bigint, bigint[])'::regprocedure), 'e\.client_id = s\.client_id', 'g')), 3,
  'each of its three looks at the events is by the client too, so the events index is used');
select pg_temp.as((select m from fx));
create temp table d as select public.signing_create((select a from fx), (select ann from fx), null, 'Owners agreement', 'upload', (select ca from fx), sha256('orig'::bytea), 2,
  now() + interval '30 days 1 minute', 3, true, pg_temp.people(1, 1, 2)) as id;
grant select on d to authenticated;
select is((select held_positions from public.signing_email_states((select a from fx), array[(select id from d)])), '{1,2}'::int[],
  'neither owner''s email went: both are named');
reset role;
insert into signing_events (client_id, signer_id, kind, at, email)
  select (select a from fx), s.id, 'email_sent', now() + interval '1 second', s.email from signing_signers s where s.request_id = (select id from d) and s.position = 1;
select pg_temp.as((select m from fx));
select is((select emailed::text || ':' || held_positions::text from public.signing_email_states((select a from fx), array[(select id from d)])), 'false:{2}',
  'Ann''s went, Bo''s did not: the request reads as not sent, naming Bo only');
reset role;
insert into signing_events (client_id, signer_id, kind, at, email)
  select (select a from fx), s.id, 'email_sent', now() + interval '1 second', s.email from signing_signers s where s.request_id = (select id from d) and s.position = 2;
select pg_temp.as((select m from fx));
select is((select emailed::text || ':' || held_positions::text from public.signing_email_states((select a from fx), array[(select id from d)])), 'true:{}',
  '... and as sent, naming no one, once both went');
reset role;
select ok(not has_function_privilege('anon', 'public.signing_email_states(bigint, bigint[])', 'execute'), 'no anonymous caller');
select ok(has_function_privilege('authenticated', 'public.signing_email_states(bigint, bigint[])', 'execute'), 'members call it');
select is((select prosecdef from pg_proc where oid = 'public.signing_email_states(bigint, bigint[])'::regprocedure), false, '... as themselves (row-level security decides)');

select * from finish();
rollback;
